import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, Share, Text, View } from 'react-native';
import type { PluginFile, PluginFilePanelProps } from '@getpaseo/plugin/client';
import { DocumentFrame, Loading, ScrollView } from '@getpaseo/plugin/client/ui';
import { audioMime, canPreview, formatFileSize, previewKind, sanitizeUiErrorMessage, type ClientPlatform } from '../shared/file-actions';
import { WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES } from '../shared/file-actions';
import { createPanelOperations, EMPTY_PANEL_STATE, FILE_DELETED_MESSAGE, getAudioPlaybackSnapshot, subscribeAudioPlayback, type PanelOperationsDeps, type PanelState } from './panel-operations';
import { WebPdfController } from './web-pdf-preview';

/** Null when the client has no `playAudio`, which hides the listen button. */
type Props=PluginFilePanelProps & {playAudio:((audio:{base64:string;mimeType:string})=>Promise<void>)|null};

/** Theme font size with a numeric fallback for hosts without `theme.fontSize`. */
function fontSizeOf(theme: PluginFilePanelProps['theme'], size: 'sm'|'base'|'lg', fallback: number): number {
  const value = theme.fontSize?.[size];
  return typeof value === 'number' ? value : fallback;
}

/**
 * R108 / M1: one plugin-owned controller per exact PluginFile handle for web PDFs.
 * It deliberately never mounts the host `useFileUrl` hook: that hook owns its own
 * `file.watch` listener and calls `file.url()` synchronously on every `changed` event,
 * before React can unmount it. The controller reads the host's freshest public
 * `file.size` first and only calls `file.url()` for an under-limit auto preview or an
 * explicit user approval. A replacement handle gets a fresh controller immediately,
 * so the first committed frame can never show the previous file's URL or approval.
 */
function useWebPdfController(file: PluginFile, enabled: boolean, onDeleted: (deleted: PluginFile) => void) {
  const onDeletedRef = useRef(onDeleted);
  onDeletedRef.current = onDeleted;
  const entryRef = useRef<{ file: PluginFile; enabled: boolean; controller: WebPdfController } | null>(null);
  if (!entryRef.current || entryRef.current.file !== file || entryRef.current.enabled !== enabled) {
    entryRef.current?.controller.stop();
    entryRef.current = {
      file,
      enabled,
      controller: new WebPdfController(file, { onDeleted: () => onDeletedRef.current(file) }),
    };
  }
  const controller = entryRef.current.controller;
  useEffect(() => {
    if (!enabled) return;
    controller.start();
    return () => controller.stop();
  }, [controller, enabled]);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return {
    snapshot: enabled ? snapshot : null,
    approve: () => controller.approve(),
    close: () => controller.close(),
    retry: () => controller.retry(),
    // R135 MFO-1: newest observed size; never the host's rolled-back public stat.
    size: controller.getKnownSize(),
  };
}

export function FilePanel({file,theme,layout,playAudio}:Props){
  const [state,setState]=useState<PanelState>(EMPTY_PANEL_STATE);
  // Deleted flag keyed to the exact file handle so retargeting never inherits it.
  const [deletedFile,setDeletedFile]=useState<PluginFile|null>(null);
  const isDeleted=deletedFile===file||state.deleted;
  const {busy,error,message,previewUrl,previewOwner}=state;
  // 224-B / MFO-03: a native preview URL belongs only to the file handle that produced
  // it; on retarget the very first render already ignores the previous file's URL/controls.
  const ownedPreviewUrl=previewOwner===file?previewUrl:null;
  // Latest state for the operations, which run outside React's render.
  const view=useRef({current:state,set:(patch:Partial<PanelState>)=>setState(previous=>({...previous,...patch}))}); view.current.current=state;
  const mime=audioMime(file.extension);
  // The web DocumentFrame cannot initialize video, image or office documents; see canPreview.
  const candidate=previewKind(file.extension);
  const preview=canPreview(candidate,Platform.OS as ClientPlatform)?candidate:null;
  const nativeShare=Platform.OS==='ios' && typeof Share?.share==='function';
  const deps=():PanelOperationsDeps=>({
    playAudio,
    share:nativeShare?(content,options)=>Share.share(content,options):null,
    dismissedAction:nativeShare?Share.dismissedAction:undefined,
  });
  // The operations are created once and outlive every render, while the host can retarget this
  // panel to another file or the `playAudio` prop can change. They therefore read the dependencies
  // of the current render through a ref, exactly as they read the current state through `view`.
  const latestDeps=useRef(deps()); latestDeps.current=deps();
  const operations=useRef<ReturnType<typeof createPanelOperations>|null>(null);
  if(!operations.current)operations.current=createPanelOperations(view.current,()=>latestDeps.current);
  const {run,reset,dropPreview,handleChanged,handleDeleted,invalidate}=operations.current;
  const markDeleted=()=>{setDeletedFile(file);handleDeleted();};
  // Plugin-controlled refresh for every web PDF (auto <=20MB and manually approved >20MB).
  const webPdf=useWebPdfController(file,Platform.OS==='web'&&preview==='pdf',markDeleted);
  // R135 MFO-3: host playback ownership lives at module level and outlives this panel's reset,
  // invalidation and remount, so every current/new file panel renders the same live status.
  const audioPlayback=useSyncExternalStore(subscribeAudioPlayback,getAudioPlaybackSnapshot);
  const audioPlaying=audioPlayback.active;
  useEffect(()=>{
    reset();
    setDeletedFile(null);
    const unwatch=file.watch((event)=>{
      // A save only retires an open/loading preview; audio and share keep running,
      // and the panel still re-reads the new size even with no preview shown.
      if(event.type==='deleted'){
        setDeletedFile(file);
        handleDeleted();
      }else{
        setDeletedFile(null);
        handleChanged();
      }
    });
    return ()=>{invalidate();unwatch();};
  },[file]);
  const baseSize=fontSizeOf(theme,'base',14);
  const lgSize=fontSizeOf(theme,'lg',18);
  const smSize=fontSizeOf(theme,'sm',13);
  const muted=theme.colors.foregroundMuted;
  const audioPlayingNotice=audioPlaying
    ? <Text style={{color:theme.colors.foreground,fontSize:smSize,lineHeight:20}}>{`音频播放中：${audioPlayback.fileNames.join('、')}（播放结束后可再次试听）`}</Text>
    : null;
  const button=(label:string,kind:'share'|'audio'|'preview',disabled=false)=>(
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      onPress={()=>void run(kind,file)}
      style={{padding:16,borderRadius:10,borderWidth:1,borderColor:theme.colors.border,
        opacity:disabled?0.6:1,minHeight:52,justifyContent:'center'}}>
      <Text style={{color:theme.colors.foreground,fontSize:fontSizeOf(theme,'lg',16),textAlign:'center'}}>{label}</Text>
    </Pressable>
  );
  // Web/desktop PDF renders straight away up to the auto-preview limit; larger
  // PDFs need one explicit click before any relay traffic starts. The plugin-owned
  // controller re-checks the fresh host size on every save before reading anything.
  // Mobile video, large audio and Office documents keep the click-to-load path.
  if(Platform.OS==='web'&&preview==='pdf'){
    const pdf=webPdf.snapshot!;
    return <View style={{flex:1,padding:layout.compact?10:18,gap:10,backgroundColor:theme.colors.surface0}}>
      <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
        <Text numberOfLines={1} selectable style={{flex:1,color:theme.colors.foreground,fontSize:lgSize}}>{file.name}</Text>
        {!isDeleted && pdf.manual && <Pressable accessibilityRole="button" accessibilityLabel="关闭预览" onPress={webPdf.close} style={{padding:12}}>
          <Text style={{color:theme.colors.foreground,fontSize:baseSize}}>关闭预览</Text>
        </Pressable>}
      </View>
        <Text style={{color:muted,fontSize:smSize}}>{formatFileSize(webPdf.size)}</Text>
      {!isDeleted && pdf.status==='gate' && <View style={{gap:10}}>
            <Text style={{color:muted,fontSize:smSize,lineHeight:20}}>此 PDF（{formatFileSize(webPdf.size)}）超过 {formatFileSize(WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES)} 的网页端自动预览上限，加载预览会经中继传输整个文件。</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="加载 PDF 预览" onPress={webPdf.approve}
              style={{padding:16,borderRadius:10,borderWidth:1,borderColor:theme.colors.border,minHeight:52,justifyContent:'center'}}>
              <Text style={{color:theme.colors.foreground,fontSize:fontSizeOf(theme,'lg',16),textAlign:'center'}}>加载 PDF 预览</Text>
            </Pressable>
          </View>}
      {audioPlayingNotice}
      {!isDeleted && pdf.status!=='gate' && pdf.status!=='deleted' && <View style={{flex:1,minHeight:220,borderWidth:1,borderColor:theme.colors.border}}>
        {pdf.status==='loading'
          ? <Loading />
          : pdf.status==='error'
            ? <View style={{padding:12,gap:12}}>
                <Text accessibilityRole="alert" selectable style={{color:theme.colors.statusDanger,fontSize:smSize,lineHeight:20}}>{sanitizeUiErrorMessage(pdf.error)}</Text>
                {/* R135 MFO-2: one-click retry directly from the error state for both automatic and manual reads. */}
                <Pressable accessibilityRole="button" accessibilityLabel="重试" onPress={webPdf.retry}
                  style={{padding:16,borderRadius:10,borderWidth:1,borderColor:theme.colors.border,minHeight:52,justifyContent:'center'}}>
                  <Text style={{color:theme.colors.foreground,fontSize:lgSize,textAlign:'center'}}>重试</Text>
                </Pressable>
              </View>
            : <DocumentFrame url={pdf.url} testID="file-open-preview" />}
      </View>}
      {!!(isDeleted ? FILE_DELETED_MESSAGE : message) && <Text style={{color:muted,fontSize:smSize}}>{isDeleted ? FILE_DELETED_MESSAGE : message}</Text>}
      {!isDeleted && !!error && <Text accessibilityRole="alert" selectable style={{color:theme.colors.statusDanger,fontSize:smSize}}>{error}</Text>}
    </View>;
  }
  if(ownedPreviewUrl)return <View style={{flex:1,padding:layout.compact?10:18,gap:10,backgroundColor:theme.colors.surface0}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
      <Text numberOfLines={1} style={{flex:1,color:theme.colors.foreground,fontSize:baseSize}}>{file.name}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="关闭预览" onPress={dropPreview} style={{padding:12}}>
        <Text style={{color:theme.colors.foreground,fontSize:baseSize}}>关闭预览</Text>
      </Pressable>
    </View>
    <View style={{flex:1,minHeight:220,borderWidth:1,borderColor:theme.colors.border}}>
      <DocumentFrame url={ownedPreviewUrl} testID="file-open-preview" />
    </View>
    {audioPlayingNotice}
    {nativeShare && button(busy.share?'正在准备文件…':'使用其他应用打开','share',busy.share)}
    {!!message && <Text style={{color:muted,fontSize:smSize}}>{message}</Text>}
    {!!error && <Text accessibilityRole="alert" selectable style={{color:theme.colors.statusDanger,fontSize:smSize}}>{error}</Text>}
  </View>;
  return <ScrollView style={{flex:1,backgroundColor:theme.colors.surface0}} contentContainerStyle={{padding:layout.compact?18:28,gap:16}}>
    <Text selectable style={{color:theme.colors.foreground,fontSize:lgSize,fontWeight:'600'}}>{file.name}</Text>
    <Text style={{color:muted,fontSize:baseSize}}>{formatFileSize(file.size)}</Text>
    {preview && button(busy.preview?'正在准备预览…':(preview==='document'?'尝试在 Paseo 内预览':'在 Paseo 内预览'),'preview',busy.preview||busy.audio)}
    {audioPlayingNotice}
    {mime && playAudio && button(busy.audio?'正在读取或播放…':'在 Paseo 内试听','audio',busy.audio||busy.preview||audioPlaying)}
    {preview && <Text style={{color:muted,fontSize:baseSize,lineHeight:22}}>如果当前设备无法显示此格式，可使用其他应用打开。</Text>}
    {nativeShare && <>
      <Text style={{color:muted,fontSize:baseSize,lineHeight:22}}>使用 iOS 系统菜单选择兼容应用，或选择“存储到文件”。</Text>
      {button(busy.share?'正在准备文件…':'使用其他应用打开','share',busy.share)}
    </>}
    {!nativeShare && <Text style={{color:muted,fontSize:baseSize,lineHeight:22}}>
      {Platform.OS==='ios'?'当前客户端未提供系统分享入口，请更新 Paseo 后重试。':'可从文件菜单下载后，用本机应用打开。'}
    </Text>}
    {!!message && <Text style={{color:theme.colors.foreground,fontSize:baseSize}}>{message}</Text>}
    {!!error && <Text accessibilityRole="alert" selectable style={{color:theme.colors.statusDanger,fontSize:smSize}}>{error}</Text>}
  </ScrollView>;
}

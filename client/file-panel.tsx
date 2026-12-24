import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Share, Text, View } from 'react-native';
import type { PluginFile, PluginFilePanelProps } from '@getpaseo/plugin/client';
import { PluginFileDeletedError, useFileUrl } from '@getpaseo/plugin/client';
import { DocumentFrame, Loading, ScrollView } from '@getpaseo/plugin/client/ui';
import { audioMime, canPreview, formatFileSize, previewKind, sanitizeUiErrorMessage, type ClientPlatform } from '../shared/file-actions';
import { shouldAutoLoadWebPdf, WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES } from '../shared/file-actions';
import { createPanelOperations, EMPTY_PANEL_STATE, FILE_DELETED_MESSAGE, type PanelOperationsDeps, type PanelState } from './panel-operations';

/** Null when the client has no `playAudio`, which hides the listen button. */
type Props=PluginFilePanelProps & {playAudio:((audio:{base64:string;mimeType:string})=>Promise<void>)|null};

/** Theme font size with a numeric fallback for hosts without `theme.fontSize`. */
function fontSizeOf(theme: PluginFilePanelProps['theme'], size: 'sm'|'base'|'lg', fallback: number): number {
  const value = theme.fontSize?.[size];
  return typeof value === 'number' ? value : fallback;
}

/**
 * Web/desktop PDF: the DocumentFrame renders a PDF iframe directly, so the panel
 * resolves the file URL on mount instead of asking for an extra click. The host
 * `Loading` covers the transfer.
 *
 * Deletion feedback is deliberately not rendered here and no toast is shown:
 * the panel's single `file.watch` handler calls `handleDeleted()`, which owns
 * the deletion state. The user therefore sees one Chinese
 * `FILE_DELETED_MESSAGE` inline instead of the SDK's English error plus a
 * duplicate notice.
 */
function WebPdfPreview({ file, theme, onDeleted }: { file: PluginFile; theme: PluginFilePanelProps['theme']; onDeleted(): void }) {
  const state = useFileUrl(file);
  const deleted = state.status === 'error' && state.error instanceof PluginFileDeletedError;
  useEffect(() => {
    if (deleted) onDeleted();
  }, [deleted, onDeleted]);
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'error') {
    if (deleted) return null;
    return <Text accessibilityRole="alert" selectable style={{ color: theme.colors.statusDanger, fontSize: fontSizeOf(theme, 'sm', 14), padding: 12 }}>{sanitizeUiErrorMessage(state.error)}</Text>;
  }
  return <DocumentFrame url={state.url} testID="file-open-preview" />;
}

type ManualUrlState = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'error'; error: unknown };

/**
 * 224-B / MFO-01: the manually approved (>20 MB) PDF path. It deliberately does NOT use
 * the host `useFileUrl` hook: that hook owns its own `file.watch` listener and reloads the
 * whole file on `changed` synchronously during the event, before React can commit the
 * parent's approval revocation. Here the URL is fetched once for one approval token and no
 * watcher is registered; the parent FilePanel watcher revokes the token synchronously and
 * unmounts this component, and any late resolution/rejection is discarded.
 */
function ManualWebPdfPreview({
  file,
  approval,
  theme,
  onDeleted,
}: {
  file: PluginFile;
  approval: { revoked: boolean };
  theme: PluginFilePanelProps['theme'];
  onDeleted(): void;
}) {
  const [state, setState] = useState<ManualUrlState>({ status: 'loading' });
  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    void (async () => {
      try {
        const url = await file.url();
        if (!active || approval.revoked) return;
        setState({ status: 'ready', url });
      } catch (error) {
        if (!active || approval.revoked) return;
        setState({ status: 'error', error });
      }
    })();
    return () => { active = false; };
  }, [file, approval]);
  const deleted = state.status === 'error' && state.error instanceof PluginFileDeletedError;
  useEffect(() => {
    if (deleted) onDeleted();
  }, [deleted, onDeleted]);
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'error') {
    if (deleted) return null;
    return <Text accessibilityRole="alert" selectable style={{ color: theme.colors.statusDanger, fontSize: fontSizeOf(theme, 'sm', 14), padding: 12 }}>{sanitizeUiErrorMessage(state.error)}</Text>;
  }
  return <DocumentFrame url={state.url} testID="file-open-preview" />;
}

export function FilePanel({file,theme,layout,playAudio}:Props){
  const [state,setState]=useState<PanelState>(EMPTY_PANEL_STATE);
  // Manual approval for a web PDF above the auto-preview limit, keyed to the exact file
  // handle and carrying a revocable token (224-B / MFO-01): retargeting the panel to
  // another file can never inherit it, and a disk change/deletion revokes the token
  // synchronously so an in-flight one-shot URL result is discarded.
  const [pdfApproval,setPdfApproval]=useState<{file:PluginFile;token:{revoked:boolean}}|null>(null);
  const pdfApprovalRef=useRef<{file:PluginFile;token:{revoked:boolean}}|null>(null);
  // Deleted flag keyed to the exact file handle so retargeting never inherits it.
  const [deletedFile,setDeletedFile]=useState<PluginFile|null>(null);
  const webPdfApproved=pdfApproval?.file===file&&!pdfApproval.token.revoked;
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
  const revokePdfApproval=()=>{
    const current=pdfApprovalRef.current;
    if(current)current.token.revoked=true;
    pdfApprovalRef.current=null;
    setPdfApproval(null);
  };
  const approvePdf=()=>{
    const next={file,token:{revoked:false}};
    pdfApprovalRef.current=next;
    setPdfApproval(next);
  };
  const markDeleted=()=>{revokePdfApproval();setDeletedFile(file);handleDeleted();};
  useEffect(()=>{
    reset();
    revokePdfApproval();
    setDeletedFile(null);
    const unwatch=file.watch((event)=>{
      // A save only retires an open/loading preview; audio and share keep running,
      // and the panel still re-reads the new size even with no preview shown.
      if(event.type==='deleted'){
        revokePdfApproval();
        setDeletedFile(file);
        handleDeleted();
      }else{
        revokePdfApproval();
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
  const button=(label:string,kind:'share'|'audio'|'preview',disabled=false)=>(
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      onPress={()=>void run(kind,file)}
      style={{padding:16,borderRadius:10,borderWidth:1,borderColor:theme.colors.border,
        opacity:disabled?0.6:1,minHeight:52,justifyContent:'center'}}>
      <Text style={{color:theme.colors.foreground,fontSize:fontSizeOf(theme,'lg',16),textAlign:'center'}}>{label}</Text>
    </Pressable>
  );
  // Web/desktop PDF renders straight away up to the auto-preview limit; larger
  // PDFs need one explicit click before useFileUrl starts any relay traffic.
  // Mobile video, large audio and Office documents keep the click-to-load path.
  if(Platform.OS==='web'&&preview==='pdf'){
    const autoLoad=shouldAutoLoadWebPdf(file.size);
    return <View style={{flex:1,padding:layout.compact?10:18,gap:10,backgroundColor:theme.colors.surface0}}>
      <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
        <Text numberOfLines={1} selectable style={{flex:1,color:theme.colors.foreground,fontSize:lgSize}}>{file.name}</Text>
        {!isDeleted && !autoLoad && webPdfApproved && <Pressable accessibilityRole="button" accessibilityLabel="关闭预览" onPress={revokePdfApproval} style={{padding:12}}>
          <Text style={{color:theme.colors.foreground,fontSize:baseSize}}>关闭预览</Text>
        </Pressable>}
      </View>
      <Text style={{color:muted,fontSize:smSize}}>{formatFileSize(file.size)}</Text>
      {!isDeleted && (autoLoad || webPdfApproved
        ? <View style={{flex:1,minHeight:220,borderWidth:1,borderColor:theme.colors.border}}>
            {autoLoad
              ? <WebPdfPreview file={file} theme={theme} onDeleted={markDeleted} />
              : pdfApproval
                ? <ManualWebPdfPreview file={file} approval={pdfApproval.token} theme={theme} onDeleted={markDeleted} />
                : null}
          </View>
        : <View style={{gap:10}}>
            <Text style={{color:muted,fontSize:smSize,lineHeight:20}}>此 PDF 超过 {formatFileSize(WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES)} 的网页端自动预览上限，加载预览会经中继传输整个文件。</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="加载 PDF 预览" onPress={approvePdf}
              style={{padding:16,borderRadius:10,borderWidth:1,borderColor:theme.colors.border,minHeight:52,justifyContent:'center'}}>
              <Text style={{color:theme.colors.foreground,fontSize:fontSizeOf(theme,'lg',16),textAlign:'center'}}>加载 PDF 预览</Text>
            </Pressable>
          </View>)}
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
    {nativeShare && button(busy.share?'正在准备文件…':'使用其他应用打开','share',busy.share)}
    {!!message && <Text style={{color:muted,fontSize:smSize}}>{message}</Text>}
    {!!error && <Text accessibilityRole="alert" selectable style={{color:theme.colors.statusDanger,fontSize:smSize}}>{error}</Text>}
  </View>;
  return <ScrollView style={{flex:1,backgroundColor:theme.colors.surface0}} contentContainerStyle={{padding:layout.compact?18:28,gap:16}}>
    <Text selectable style={{color:theme.colors.foreground,fontSize:lgSize,fontWeight:'600'}}>{file.name}</Text>
    <Text style={{color:muted,fontSize:baseSize}}>{formatFileSize(file.size)}</Text>
    {preview && button(busy.preview?'正在准备预览…':(preview==='document'?'尝试在 Paseo 内预览':'在 Paseo 内预览'),'preview',busy.preview||busy.audio)}
    {mime && playAudio && button(busy.audio?'正在读取或播放…':'在 Paseo 内试听','audio',busy.audio||busy.preview)}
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

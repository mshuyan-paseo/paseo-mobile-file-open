import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Share, Text, View } from 'react-native';
import type { PluginFilePanelProps } from '@getpaseo/plugin/client';
import { DocumentFrame, ScrollView } from '@getpaseo/plugin/client/ui';
import { audioMime, canPreview, previewKind } from '../shared/file-actions';
import { createPanelOperations, EMPTY_PANEL_STATE, type PanelOperationsDeps, type PanelState } from './panel-operations';

/** Null when the client has no `playAudio`, which hides the listen button. */
type Props=PluginFilePanelProps & {playAudio:((audio:{base64:string;mimeType:string})=>Promise<void>)|null};

export function FilePanel({file,theme,layout,playAudio}:Props){
  const [state,setState]=useState<PanelState>(EMPTY_PANEL_STATE);
  const {busy,error,message,previewUrl}=state;
  // Latest state for the operations, which run outside React's render.
  const view=useRef({current:state,set:(patch:Partial<PanelState>)=>setState(previous=>({...previous,...patch}))}); view.current.current=state;
  const mime=audioMime(file.extension);
  // The web DocumentFrame cannot initialize video, image or office documents; see canPreview.
  const candidate=previewKind(file.extension);
  const preview=canPreview(candidate,Platform.OS)?candidate:null;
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
  const {run,reset,dropPreview,invalidate}=operations.current;
  useEffect(()=>{
    reset();
    const unwatch=file.watch(dropPreview);
    return ()=>{invalidate();unwatch();};
  },[file]);
  const button=(label:string,kind:'share'|'audio'|'preview')=>(
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!!busy}
      onPress={()=>void run(kind,file)}
      style={{padding:16,borderRadius:10,borderWidth:1,borderColor:theme.colors.border,
        opacity:busy?.length?0.6:1,minHeight:52,justifyContent:'center'}}>
      <Text style={{color:theme.colors.foreground,fontSize:16,textAlign:'center'}}>{label}</Text>
    </Pressable>
  );
  if(previewUrl)return <View style={{flex:1,padding:layout.compact?10:18,gap:10,backgroundColor:theme.colors.surface0}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
      <Text numberOfLines={1} style={{flex:1,color:theme.colors.foreground,fontSize:14}}>{file.name}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="关闭预览" onPress={dropPreview} style={{padding:12}}>
        <Text style={{color:theme.colors.foreground}}>关闭预览</Text>
      </Pressable>
    </View>
    <View style={{flex:1,minHeight:220,borderWidth:1,borderColor:theme.colors.border}}>
      <DocumentFrame url={previewUrl} testID="file-open-preview" />
    </View>
    {nativeShare && button(busy==='share'?'正在准备文件…':'使用其他应用打开','share')}
    {!!error && <Text accessibilityRole="alert" selectable style={{color:theme.colors.statusDanger}}>{error}</Text>}
  </View>;
  return <ScrollView style={{flex:1,backgroundColor:theme.colors.surface0}} contentContainerStyle={{padding:layout.compact?18:28,gap:16}}>
    <Text selectable style={{color:theme.colors.foreground,fontSize:18,fontWeight:'600'}}>{file.name}</Text>
    <Text style={{color:theme.colors.foreground,fontSize:14}}>{(file.size/1024/1024).toFixed(2)} MB</Text>
    {preview && button(busy==='preview'?'正在准备预览…':(preview==='document'?'尝试在 Paseo 内预览':'在 Paseo 内预览'),'preview')}
    {mime && playAudio && button(busy==='audio'?'正在读取或播放…':'在 Paseo 内试听','audio')}
    {preview && <Text style={{color:theme.colors.foreground,fontSize:14,lineHeight:22}}>如果当前设备无法显示此格式，可使用其他应用打开。</Text>}
    {nativeShare && <>
      <Text style={{color:theme.colors.foreground,fontSize:14,lineHeight:22}}>使用 iOS 系统菜单选择兼容应用，或选择“存储到文件”。</Text>
      {button(busy==='share'?'正在准备文件…':'使用其他应用打开','share')}
    </>}
    {!nativeShare && <Text style={{color:theme.colors.foreground,fontSize:14,lineHeight:22}}>
      {Platform.OS==='ios'?'当前客户端未提供系统分享入口，请更新 Paseo 后重试。':'可从文件菜单下载后，用本机应用打开。'}
    </Text>}
    {!!message && <Text style={{color:theme.colors.foreground}}>{message}</Text>}
    {!!error && <Text accessibilityRole="alert" selectable style={{color:theme.colors.statusDanger}}>{error}</Text>}
  </ScrollView>;
}

import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Share, Text, View } from 'react-native';
import type { PluginFilePanelProps } from '@getpaseo/plugin/client';
import { DocumentFrame, ScrollView } from '@getpaseo/plugin/client/ui';
import { audioMime, canPreview, playbackErrorMessage, previewKind, previewLocalFile, shareOnIOS, toBase64 } from '../shared/file-actions';

type AudioSource={base64:string;mimeType:string};
/** Null when the client has no `playAudio`, which hides the listen button. */
type Props=PluginFilePanelProps & {playAudio:((audio:AudioSource)=>Promise<void>)|null};

export function FilePanel({file,theme,layout,playAudio}:Props){
  const [busy,setBusy]=useState<string|null>(null);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [previewUrl,setPreviewUrl]=useState<string|null>(null);
  const operation=useRef(0);
  const mime=audioMime(file.extension);
  // The web DocumentFrame cannot initialize video, image or office documents; see canPreview.
  const candidate=previewKind(file.extension);
  const preview=canPreview(candidate,Platform.OS)?candidate:null;
  const nativeShare=Platform.OS==='ios' && typeof Share?.share==='function';
  useEffect(()=>{
    operation.current++;
    setPreviewUrl(null);setBusy(null);setError('');setMessage('');
    const unwatch=file.watch(()=>{operation.current++;setPreviewUrl(null);setBusy(null);});
    return ()=>{operation.current++;unwatch();};
  },[file]);
  const run=async(kind:'share'|'audio'|'preview')=>{
    if(busy)return;
    const current=++operation.current;
    const active=()=>operation.current===current;
    setError('');setMessage('');setBusy(kind);
    try{
      if(kind==='preview'){
        const url=await previewLocalFile(file);
        if(active())setPreviewUrl(url);
      }else if(kind==='share'){
        const result=await shareOnIOS(file,(content,options)=>active()?Share.share(content,options):Promise.resolve({action:Share.dismissedAction})) as {action?:string};
        if(active())setMessage(result.action===Share.dismissedAction?'已取消分享':'系统分享菜单已关闭');
      }else{
        if(!mime||!playAudio)throw new Error('此格式或当前客户端不支持应用内试听，请使用其他应用打开。');
        if(file.size>20*1024*1024)throw new Error('文件较大，请使用其他应用打开。');
        const bytes=await file.readBytes();
        if(!active())return;
        await playAudio({base64:toBase64(bytes),mimeType:mime});
        if(active())setMessage('试听结束');
      }
    }catch(e){if(active())setError(kind==='audio'?playbackErrorMessage(e):e instanceof Error?e.message:String(e));}
    finally{if(active())setBusy(null);}
  };
  const button=(label:string,kind:'share'|'audio'|'preview')=>(
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={!!busy}
      onPress={()=>void run(kind)}
      style={{padding:16,borderRadius:10,borderWidth:1,borderColor:theme.colors.border,
        opacity:busy?.length?0.6:1,minHeight:52,justifyContent:'center'}}>
      <Text style={{color:theme.colors.foreground,fontSize:16,textAlign:'center'}}>{label}</Text>
    </Pressable>
  );
  if(previewUrl)return <View style={{flex:1,padding:layout.compact?10:18,gap:10,backgroundColor:theme.colors.surface0}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:12}}>
      <Text numberOfLines={1} style={{flex:1,color:theme.colors.foreground,fontSize:14}}>{file.name}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="关闭预览" onPress={()=>{operation.current++;setPreviewUrl(null);setBusy(null);}} style={{padding:12}}>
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

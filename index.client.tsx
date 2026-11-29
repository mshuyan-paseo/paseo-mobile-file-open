import type { PluginClientContext, PluginFilePanelProps } from '@getpaseo/plugin/client';
import { FilePanel } from './client/file-panel';
import { FILE_EXTENSIONS } from './shared/file-actions';
import { Platform, Share } from 'react-native';
import { clientReady } from './shared/diagnostics';

export default function contribute(client: PluginClientContext) {
  void client.rpc(clientReady,{
    platform:Platform.OS, nativeShare:typeof Share?.share==='function',
    filePanels:typeof client.addFilePanel==='function',audio:typeof client.playAudio==='function',
  }).catch(()=>{});
  return client.addFilePanel({
    id: 'open-share', title: '预览、试听与打开', icon: 'Share2',
    files: { extensions: FILE_EXTENSIONS },
    Component: (props: PluginFilePanelProps) => (
      <FilePanel {...props} playAudio={(audio) => client.playAudio(audio)} />
    ),
  });
}

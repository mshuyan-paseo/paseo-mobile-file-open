import type { PluginClientContext, PluginFilePanelProps } from '@getpaseo/plugin/client';
import { FilePanel } from './client/file-panel';
import { FILE_EXTENSIONS } from './shared/file-actions';

// Client-only plugin: Paseo loads index.client.tsx and, with no index.server.ts, starts no server runtime.
export default function contribute(client: PluginClientContext) {
  // An app without playAudio gets the panel without its listen button.
  const playAudio=typeof client.playAudio==='function'
    ?(audio:{base64:string;mimeType:string})=>client.playAudio(audio)
    :null;
  return client.addFilePanel({
    id: 'open-share', title: '预览、试听与打开', icon: 'Share2',
    files: { extensions: FILE_EXTENSIONS },
    Component: (props: PluginFilePanelProps) => <FilePanel {...props} playAudio={playAudio} />,
  });
}

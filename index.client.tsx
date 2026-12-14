import { Platform } from 'react-native';
import type { PluginClientContext, PluginFilePanelProps } from '@getpaseo/plugin/client';
import { FilePanel } from './client/file-panel';
import { handledExtensions } from './shared/file-actions';

// Client-only plugin: Paseo loads index.client.tsx and, with no index.server.ts, starts no server runtime.
export default function contribute(client: PluginClientContext) {
  // An app without playAudio gets the panel without its listen button.
  const playAudio=typeof client.playAudio==='function'
    ?(audio:{base64:string;mimeType:string})=>client.playAudio(audio)
    :null;
  // Only formats this client can preview or play: others keep the host's default handling.
  return client.addFilePanel({
    id: 'open-share', title: '预览、试听与打开', icon: 'Share2',
    files: { extensions: handledExtensions(Platform.OS, playAudio !== null) },
    // >=0.21.2: keep the preview/share buttons usable in a narrow split pane.
    minWidth: 420,
    Component: (props: PluginFilePanelProps) => <FilePanel {...props} playAudio={playAudio} />,
  });
}

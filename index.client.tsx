import { Platform } from 'react-native';
import type { PluginClientContext, PluginFilePanelProps } from '@getpaseo/plugin/client';
import { FilePanel } from './client/file-panel';
import { handledExtensions } from './shared/file-actions';

// Client-only plugin: Paseo loads index.client.tsx and, with no index.server.ts, starts no server runtime.
export default function contribute(client: PluginClientContext) {
  // >=0.21.5 hosts always provide playAudio (a required member of the SDK client context,
  // anchor-probed on the real 0.21.5 host), so the old capability probe is dead code.
  const playAudio = (audio: { base64: string; mimeType: string }) => client.playAudio(audio);
  // Only formats this client can preview or play: others keep the host's default handling.
  return client.addFilePanel({
    id: 'open-share', title: '预览、试听与打开', icon: 'Share2',
    files: { extensions: handledExtensions(Platform.OS, true) },
    // >=0.21.2: keep the preview/share buttons usable in a narrow split pane.
    minWidth: 420,
    Component: (props: PluginFilePanelProps) => <FilePanel {...props} playAudio={playAudio} />,
  });
}

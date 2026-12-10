import type { PluginFile } from '@getpaseo/plugin/client';
import { audioMime, playbackErrorMessage, previewLocalFile, shareOnIOS, toBase64 } from '../shared/file-actions.ts';

export type AudioSource = { base64: string; mimeType: string };
export type PanelState = { busy: string | null; error: string; message: string; previewUrl: string | null };
export type Operation = 'share' | 'audio' | 'preview';
/**
 * What the operations need from the client. Nothing here may describe the file on show: the
 * operations outlive every render of the panel, which the host can retarget to another file.
 * Each operation takes the file it acts on, and derives from it whatever depends on the file.
 */
export type PanelOperationsDeps = {
  /** The client's `playAudio`; null on a client that does not provide it. */
  playAudio: ((audio: AudioSource) => Promise<void>) | null;
  /** The iOS system share sheet; null where the client has none. */
  share: ((content: { url: string; title: string }, options: { subject: string }) => Promise<unknown>) | null;
  dismissedAction: unknown;
};

export const EMPTY_PANEL_STATE: PanelState = { busy: null, error: '', message: '', previewUrl: null };

/**
 * The file panel's asynchronous operations, kept outside the component so their
 * ordering can be tested without a renderer. Every operation carries a serial
 * number; `reset`, `dropPreview` and `invalidate` move it on, so a result that
 * arrives after its operation was superseded (file switch, closed preview,
 * unmount) is dropped instead of overwriting the current state.
 */
export function createPanelOperations(
  view: { current: PanelState; set(patch: Partial<PanelState>): void },
  deps: () => PanelOperationsDeps,
) {
  let serial = 0;
  /** Another file is shown (or the panel remounts): nothing in flight may update it. */
  function reset(): void { serial++; view.set(EMPTY_PANEL_STATE); }
  /** The file content changed or the user closed the preview. */
  function dropPreview(): void { serial++; view.set({ previewUrl: null, busy: null }); }
  /** Unmount: results of running operations are no longer shown. */
  function invalidate(): void { serial++; }

  async function run(kind: Operation, file: PluginFile): Promise<void> {
    if (view.current.busy) return;
    const current = deps();
    const mine = ++serial;
    const active = () => serial === mine;
    view.set({ error: '', message: '', busy: kind });
    try {
      if (kind === 'preview') {
        const url = await previewLocalFile(file);
        if (active()) view.set({ previewUrl: url });
      } else if (kind === 'share') {
        if (!current.share) throw new Error('当前客户端未提供系统分享入口，请更新 Paseo 后重试。');
        const share = current.share;
        const result = await shareOnIOS(file, (content, options) => active() ? share(content, options) : Promise.resolve({ action: current.dismissedAction })) as { action?: unknown };
        if (active()) view.set({ message: result.action === current.dismissedAction ? '已取消分享' : '系统分享菜单已关闭' });
      } else {
        // The MIME type follows the file being played, not the one the panel showed when its
        // operations were created.
        const mime = audioMime(file.extension);
        if (!mime || !current.playAudio) throw new Error('此格式或当前客户端不支持应用内试听，请使用其他应用打开。');
        if (file.size > 20 * 1024 * 1024) throw new Error('文件较大，请使用其他应用打开。');
        const bytes = await file.readBytes();
        if (!active()) return;
        await current.playAudio({ base64: toBase64(bytes), mimeType: mime });
        if (active()) view.set({ message: '试听结束' });
      }
    } catch (error) {
      if (active()) view.set({ error: kind === 'audio' ? playbackErrorMessage(error) : error instanceof Error ? error.message : String(error) });
    } finally {
      if (active()) view.set({ busy: null });
    }
  }
  return { run, reset, dropPreview, invalidate };
}

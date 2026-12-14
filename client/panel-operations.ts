import type { PluginFile } from '@getpaseo/plugin/client';
import { AUDIO_PREVIEW_LIMIT_BYTES, audioMime, formatFileSize, playbackErrorMessage, previewLocalFile, shareOnIOS, toBase64 } from '../shared/file-actions.ts';

export type AudioSource = { base64: string; mimeType: string };
export type PanelState = { busy: string | null; error: string; message: string; previewUrl: string | null };
export type Operation = 'share' | 'audio' | 'preview';
const OPERATIONS: readonly Operation[] = ['share', 'audio', 'preview'];
export const FILE_DELETED_MESSAGE = '文件已被删除或移动。';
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
 * ordering can be tested without a renderer.
 *
 * Each operation carries its own serial number: a result that arrives after its
 * own operation was superseded (file switch, closed preview, unmount) is
 * dropped, while a running share never cancels a running audio preview or the
 * other way around. `reset`, `dropPreview`, `dropChangedPreview`, `handleDeleted`
 * and `invalidate` supersede every operation, because the panel is no longer
 * describing the same file state.
 */
export function createPanelOperations(
  view: { current: PanelState; set(patch: Partial<PanelState>): void },
  deps: () => PanelOperationsDeps,
) {
  const serials: Record<Operation, number> = { share: 0, audio: 0, preview: 0 };
  const activeOps = new Set<Operation>();
  /** Supersede every in-flight operation and forget what they were doing. */
  function supersedeAll(): void {
    for (const operation of OPERATIONS) serials[operation]++;
    activeOps.clear();
  }
  /** Another file is shown (or the panel remounts): nothing in flight may update it. */
  function reset(): void { supersedeAll(); view.set(EMPTY_PANEL_STATE); }
  /** The user closed the preview: drop it and let a pending preview URL arrive unnoticed. */
  function dropPreview(): void { supersedeAll(); view.set({ previewUrl: null, busy: null }); }
  /**
   * The file changed on disk. Only an open or loading preview is stale; a
   * running audio preview or share is untouched, so its state is never unlocked
   * or invalidated by an unrelated save.
   */
  function dropChangedPreview(): void {
    const state = view.current;
    if (state.previewUrl === null && state.busy !== 'preview') return;
    serials.preview++;
    activeOps.delete('preview');
    const nextBusy = OPERATIONS.find((operation) => activeOps.has(operation)) ?? null;
    view.set({ previewUrl: null, busy: nextBusy });
  }
  /**
   * The file was deleted or moved. Any preview and in-flight operation is no
   * longer meaningful, and the panel says so instead of keeping a stale frame.
   */
  function handleDeleted(): void {
    supersedeAll();
    view.set({ previewUrl: null, busy: null, error: '', message: FILE_DELETED_MESSAGE });
  }
  /** Unmount: results of running operations are no longer shown. */
  function invalidate(): void { supersedeAll(); }

  function blocked(kind: Operation): boolean {
    if (activeOps.has(kind)) return true;
    // Audio and preview both replace the panel body; share is a modal sheet and
    // stays independent so a listen never locks “使用其他应用打开”.
    return kind !== 'share' && (activeOps.has('audio') || activeOps.has('preview'));
  }

  async function run(kind: Operation, file: PluginFile): Promise<void> {
    if (blocked(kind)) return;
    const current = deps();
    const mine = ++serials[kind];
    const active = () => serials[kind] === mine;
    activeOps.add(kind);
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
        if (file.size > AUDIO_PREVIEW_LIMIT_BYTES) {
          throw new Error(`音频 ${formatFileSize(file.size)}，超过 ${formatFileSize(AUDIO_PREVIEW_LIMIT_BYTES)} 的应用内试听上限，请使用“其他应用打开”试听。`);
        }
        const bytes = await file.readBytes();
        if (!active()) return;
        await current.playAudio({ base64: toBase64(bytes), mimeType: mime });
        if (active()) view.set({ message: '试听结束' });
      }
    } catch (error) {
      if (active()) view.set({ error: kind === 'audio' ? playbackErrorMessage(error) : error instanceof Error ? error.message : String(error) });
    } finally {
      if (!active()) {
        activeOps.delete(kind);
        return;
      }
      activeOps.delete(kind);
      const nextBusy = OPERATIONS.find((operation) => activeOps.has(operation)) ?? null;
      view.set({ busy: nextBusy });
    }
  }
  return { run, reset, dropPreview, dropChangedPreview, handleDeleted, invalidate };
}

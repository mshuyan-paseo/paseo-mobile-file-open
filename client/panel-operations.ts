import type { PluginFile } from '@getpaseo/plugin/client';
import { AUDIO_PREVIEW_LIMIT_BYTES, audioMime, formatFileSize, playbackErrorMessage, previewLocalFile, sanitizeUiErrorMessage, shareOnIOS, toBase64 } from '../shared/file-actions.ts';

export type AudioSource = { base64: string; mimeType: string };
/** One independent flag per operation: a running share never masks an audio preview. */
export type Operation = 'share' | 'audio' | 'preview';
export type PanelState = {
  busy: Record<Operation, boolean>;
  deleted: boolean;
  error: string;
  message: string;
  previewUrl: string | null;
  /**
   * 224-B / MFO-03: the exact file handle that produced `previewUrl`. The panel renders
   * the native preview only while this still matches the file it currently shows, so a
   * host retarget never displays the previous file's controls/content even for its first
   * frame (the reset effect runs only after that frame).
   */
  previewOwner: PluginFile | null;
};
const OPERATIONS: readonly Operation[] = ['share', 'audio', 'preview'];
export const FILE_DELETED_MESSAGE = '文件已被删除或移动。';

/**
 * R135 MFO-3 + REV-03: module-level atomic ownership of the single audio playback slot.
 *
 * The host `createPlayAudio` API has no stop/cancel handle and its playback is bound to the
 * installation lifetime, not to this file panel's mount. A file switch / unmount therefore
 * cannot stop audio that is already playing in the host; clearing only the panel's own busy
 * flag would forget that playback and let the next file enqueue another one on top of it.
 *
 * REV-03 closes the preparation window: the unique slot is acquired atomically at `run()`
 * entry, BEFORE `readBytes()` suspends, and covers `prepare/read -> playAudio -> settle`
 * (resolve or reject). It survives `reset()`, `invalidate()`, `handleDeleted()` and even a
 * brand-new panel/operations instance; a concurrent listen from any other panel is rejected
 * immediately with the “音频播放中：…” notice instead of entering its own read. The slot is
 * released once, in the outermost `finally` of the owning `run()` call.
 */
export type AudioPlaybackSnapshot = {
  readonly active: boolean;
  readonly count: number;
  /** Names of the files that own/prepare the slot or whose host playback has not settled yet. */
  readonly fileNames: readonly string[];
  /** Unsettled lifecycle promises (preparation through host playback) for each owner. */
  readonly pending: readonly Promise<void>[];
};

type AudioPlaybackOwner = { token: number; fileName: string; completion: Promise<void>; resolve: () => void };
const EMPTY_AUDIO_PLAYBACK: AudioPlaybackSnapshot = Object.freeze({
  active: false,
  count: 0,
  fileNames: Object.freeze([]) as readonly string[],
  pending: Object.freeze([]) as readonly Promise<void>[],
});
const audioPlaybackOwners = new Map<number, AudioPlaybackOwner>();
const audioPlaybackListeners = new Set<() => void>();
let nextAudioPlaybackToken = 0;
let audioPlaybackSnapshot: AudioPlaybackSnapshot = EMPTY_AUDIO_PLAYBACK;

function refreshAudioPlaybackSnapshot(): void {
  const owners = [...audioPlaybackOwners.values()];
  audioPlaybackSnapshot = owners.length === 0
    ? EMPTY_AUDIO_PLAYBACK
    : {
        active: true,
        count: owners.length,
        fileNames: owners.map((owner) => owner.fileName),
        pending: owners.map((owner) => owner.completion),
      };
  for (const listener of [...audioPlaybackListeners]) listener();
}

/** Stable snapshot for `useSyncExternalStore`: the same object until ownership changes. */
export function getAudioPlaybackSnapshot(): AudioPlaybackSnapshot {
  return audioPlaybackSnapshot;
}

/** Subscribe to cross-panel playback ownership changes. */
export function subscribeAudioPlayback(listener: () => void): () => void {
  audioPlaybackListeners.add(listener);
  return () => { audioPlaybackListeners.delete(listener); };
}

/** Whether any panel currently owns the audio slot (preparing or playing). */
export function hasActiveAudioPlayback(): boolean {
  return audioPlaybackOwners.size > 0;
}

/**
 * R135-REV-03: atomically occupy the single audio slot. Returns null when another panel is
 * still preparing/reading or playing; there is no await between the check and the insert.
 */
function tryAcquireAudioPlayback(fileName: string): number | null {
  if (audioPlaybackOwners.size > 0) return null;
  const token = ++nextAudioPlaybackToken;
  let resolve!: () => void;
  const completion = new Promise<void>((done) => { resolve = done; });
  audioPlaybackOwners.set(token, { token, fileName, completion, resolve });
  refreshAudioPlaybackSnapshot();
  return token;
}

function releaseAudioPlayback(token: number): void {
  const owner = audioPlaybackOwners.get(token);
  if (!owner) return;
  audioPlaybackOwners.delete(token);
  refreshAudioPlaybackSnapshot();
  owner.resolve();
}

/** Visible notice text shared by the panel UI and the synchronous busy rejection. */
function activeAudioBusyNotice(): string {
  return `音频播放中：${audioPlaybackSnapshot.fileNames.join('、')}（播放结束后可再次试听）`;
}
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

export const EMPTY_PANEL_STATE: PanelState = {
  busy: { share: false, audio: false, preview: false },
  deleted: false,
  error: '',
  message: '',
  previewUrl: null,
  previewOwner: null,
};

/**
 * The SDK reports a file that disappears mid-operation as `PluginFileDeletedError`.
 * The operations module cannot import that class as a value: the tests load it
 * without the client runtime, and only its name is needed here. Matching the
 * name structurally keeps the production behaviour and adds no dependency.
 */
function isFileDeletedError(error: unknown): boolean {
  return error !== null && typeof error === 'object' && 'name' in error
    && (error as { name?: unknown }).name === 'PluginFileDeletedError';
}

/**
 * The file panel's asynchronous operations, kept outside the component so their
 * ordering can be tested without a renderer.
 *
 * Each operation carries its own serial number: a result that arrives after its
 * own operation was superseded (file switch, closed preview, unmount) is
 * dropped, while a running share never cancels a running audio preview or the
 * other way around. `reset`, `handleDeleted` and `invalidate` supersede every
 * operation because the panel no longer describes the same file state;
 * `dropPreview` and `handleChanged` retire only the preview, so closing a
 * frame never kills an in-flight share or audio preview.
 */
export function createPanelOperations(
  view: { current: PanelState; set(patch: Partial<PanelState>): void },
  deps: () => PanelOperationsDeps,
) {
  const serials: Record<Operation, number> = { share: 0, audio: 0, preview: 0 };
  const activeOps = new Set<Operation>();
  /**
   * 218-A / MFO-Z2-01: authoritative synchronous memory snapshot of the panel state. React may
   * not have committed an earlier `view.set(...)` yet (`file-panel.tsx` refreshes
   * `view.current.current` only during render), so reading `view.current` inside handleChanged
   * could miss a preview URL that was already queued (or shown) and fail to retire it. Every
   * write below updates this snapshot synchronously before the queued React patch.
   */
  let snapshot: PanelState = { ...view.current, busy: { ...view.current.busy } };
  /** Write one patch through the single authoritative snapshot first, then to the view. */
  function write(patch: Partial<PanelState>): void {
    snapshot = { ...snapshot, ...patch };
    view.set(patch);
  }
  /** The public busy map for the current in-flight set (never shared/mutated in place). */
  function busyState(): Record<Operation, boolean> {
    return { share: activeOps.has('share'), audio: activeOps.has('audio'), preview: activeOps.has('preview') };
  }
  /** Supersede every in-flight operation and forget what they were doing. */
  function supersedeAll(): void {
    for (const operation of OPERATIONS) serials[operation]++;
    activeOps.clear();
  }
  /** Another file is shown (or the panel remounts): nothing in flight may update it. */
  function reset(): void { supersedeAll(); write(EMPTY_PANEL_STATE); }
  /**
   * The user closed the preview: drop that frame and let a pending preview URL
   * arrive unnoticed. A running share or audio preview is untouched — closing
   * the preview must not cancel an unrelated operation.
   */
  function dropPreview(): void {
    serials.preview++;
    activeOps.delete('preview');
    write({ previewUrl: null, previewOwner: null, busy: busyState() });
  }
  /**
   * The file changed on disk: retire a stale preview, clear a leftover deletion
   * notice (the file exists again), and write the state back so the panel
   * re-renders the host's updated size/name — whether a preview is shown or
   * not. A running audio preview or share is untouched, so its state is never
   * unlocked or invalidated by an unrelated save.
   */
  function handleChanged(): void {
    const state = snapshot;
    // The preview URL may be synchronously recorded here while its React commit is still
    // queued; `activeOps.has('preview')` covers the in-flight/loading preview case.
    const retirePreview = state.previewUrl !== null || activeOps.has('preview');
    if (retirePreview) {
      serials.preview++;
      activeOps.delete('preview');
    }
    // Explicitly write previewUrl:null (never merely omit it) when retiring, so a queued
    // `{previewUrl:url}` patch committed later in the same batch cannot leave the old frame on screen.
    write({
      ...(retirePreview ? { previewUrl: null, previewOwner: null } : {}),
      busy: busyState(),
      deleted: false,
      error: '',
      message: '',
    });
  }
  /**
   * The file was deleted or moved. Any preview and in-flight operation is no
   * longer meaningful, and the panel says so instead of keeping a stale frame.
   */
  function handleDeleted(): void {
    supersedeAll();
    write({ previewUrl: null, previewOwner: null, busy: busyState(), deleted: true, error: '', message: FILE_DELETED_MESSAGE });
  }
  /** Unmount: results of running operations are no longer shown. */
  function invalidate(): void { supersedeAll(); }

  function blocked(kind: Operation): boolean {
    if (activeOps.has(kind)) return true;
    // R135 MFO-3: a listen from any panel is refused while a previously started host playback
    // is still unsettled; share stays independent (and preview also keeps its existing rules).
    if (kind === 'audio' && audioPlaybackOwners.size > 0) return true;
    // Audio and preview both replace the panel body; share is a modal sheet and
    // stays independent so a listen never locks “使用其他应用打开”.
    return kind !== 'share' && (activeOps.has('audio') || activeOps.has('preview'));
  }

  async function run(kind: Operation, file: PluginFile): Promise<void> {
    if (kind === 'audio') {
      if (blocked('audio')) {
        // A listen is refused while another owner holds the slot (or this panel's preview is
        // active). If the slot is occupied, tell this panel synchronously who is playing.
        if (hasActiveAudioPlayback()) write({ error: '', message: activeAudioBusyNotice() });
        return;
      }
    } else if (blocked(kind)) {
      return;
    }
    const current = deps();
    const mine = ++serials[kind];
    const active = () => serials[kind] === mine;
    // R135-REV-03: atomically claim the global audio slot at entry, before any readBytes await.
    // The same token is released in this run's outermost finally, covering preparation failure,
    // playAudio rejection/exception, reset/invalidate/handleDeleted supersession and success.
    let audioToken: number | null = null;
    if (kind === 'audio') {
      audioToken = tryAcquireAudioPlayback(file.name);
      if (audioToken === null) {
        write({ error: '', message: activeAudioBusyNotice() });
        return;
      }
    }
    activeOps.add(kind);
    try {
      write({ error: '', message: '', busy: busyState() });
      if (kind === 'preview') {
        const url = await previewLocalFile(file);
        if (active()) write({ previewUrl: url, previewOwner: file });
      } else if (kind === 'share') {
        if (!current.share) throw new Error('当前客户端未提供系统分享入口，请更新 Paseo 后重试。');
        const share = current.share;
        const result = await shareOnIOS(file, (content, options) => active() ? share(content, options) : Promise.resolve({ action: current.dismissedAction })) as { action?: unknown };
        if (active()) write({ message: result.action === current.dismissedAction ? '已取消分享' : '系统分享菜单已关闭' });
      } else {
        // The MIME type follows the file being played, not the one the panel showed when its
        // operations were created.
        const mime = audioMime(file.extension);
        const playAudio = current.playAudio;
        if (!mime || !playAudio) throw new Error('此格式或当前客户端不支持应用内试听，请使用其他应用打开。');
        if (!Number.isFinite(file.size) || file.size < 0) {
          throw new Error('无法确认音频文件大小，已拒绝应用内试听，请使用“其他应用打开”试听。');
        }
        if (file.size > AUDIO_PREVIEW_LIMIT_BYTES) {
          throw new Error(`音频 ${formatFileSize(file.size)}，超过 ${formatFileSize(AUDIO_PREVIEW_LIMIT_BYTES)} 的应用内试听上限，请使用“其他应用打开”试听。`);
        }
        const bytes = await file.readBytes();
        if (!active()) return;
        // Re-check actual byteLength: file.size is cached stat metadata and may lag or grow before readBytes().
        if (bytes.byteLength > AUDIO_PREVIEW_LIMIT_BYTES) {
          throw new Error(`音频 ${formatFileSize(bytes.byteLength)}，超过 ${formatFileSize(AUDIO_PREVIEW_LIMIT_BYTES)} 的应用内试听上限，请使用“其他应用打开”试听。`);
        }
        // R135 MFO-3 + REV-03: the slot acquired at run() entry already covers this host call
        // and is released by the outermost finally when playAudio settles or throws.
        await playAudio({ base64: toBase64(bytes), mimeType: mime });
        if (active()) write({ message: '试听结束' });
      }
    } catch (error) {
      // A file deleted mid-operation is explained by `handleDeleted()` alone:
      // it cancels every operation and writes the single Chinese notice, so the
      // SDK's English "file deleted" never reaches the panel as an error.
      // An operation that was already superseded stays silent, as for any other
      // late result of a panel that no longer describes this file.
      if (active() && isFileDeletedError(error)) {
        handleDeleted();
        return;
      }
      if (active()) write({ error: kind === 'audio' ? playbackErrorMessage(error) : sanitizeUiErrorMessage(error) });
    } finally {
      // R135-REV-03: release the atomic audio slot regardless of outcome or supersession. This
      // runs before the panel busy-state guard below, so a superseded/unmounted/errored
      // preparation can never wedge the global slot.
      if (audioToken !== null) releaseAudioPlayback(audioToken);
      // A superseded operation must not touch the busy lock: whoever superseded
      // it (supersedeAll / dropPreview / handleChanged / handleDeleted) already
      // cleared its entry, and the same kind may now belong to a newer operation
      // on the current file. Deleting here would unlock that newer operation
      // and let a second preview/audio run start while it is still in flight.
      if (!active()) return;
      activeOps.delete(kind);
      write({ busy: busyState() });
    }
  }
  return { run, reset, dropPreview, handleChanged, handleDeleted, invalidate };
}

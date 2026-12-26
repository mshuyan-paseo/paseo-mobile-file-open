import type { PluginFile } from '@getpaseo/plugin/client';
import { shouldAutoLoadWebPdf } from '../shared/file-actions.ts';

/**
 * R108 / M1 + R2 + R135 / MFO-1 + R135 r2 / REV-01 + REV-02 + R135 r3 / R2-REV-01 + R2-REV-02:
 * plugin-owned state machine for a web PDF preview.
 *
 * The installed Paseo 0.22.4 renderer keeps one FileHandle per target. Its
 * `receive(snapshot)` sets `this.stat = snapshot` BEFORE `emit({type:"changed"})`, and
 * `file.size` is a getter over that stat. The public PluginFile contract therefore lets
 * this plugin read the freshest host-known size synchronously inside its own watch
 * callback, before it decides whether to call `file.url()`.
 *
 * The host `useFileUrl` hook cannot make that decision: its `changed` listener calls
 * `file.url()` synchronously and the parent's React unmount/revocation only happens
 * after the event. This controller replaces that hook for every web PDF (auto and
 * manually approved) and only ever reads through the public `file.size`,
 * `file.modifiedAt`, `file.watch`, `file.readBytes()` and `file.url()` members.
 *
 * R2 single-flight: the same host FileHandle has ONE `currentUrl` slot, and
 * `FileHandle.createUrl()` unconditionally releases whichever URL is current when an
 * awaited call finishes — it does not check that the finishing call is still the newest
 * revision. Two overlapping `file.url()` calls (B→C saves, or close + immediate
 * re-approve while a manual load is pending) can therefore let the older slow call
 * revoke the newer Blob URL that is on screen. At most one read is outstanding for a
 * controller; `stop()` makes the eventual settlement inert where appropriate.
 *
 * R135 / MFO-1 (faithful host `adopt` rollback): in the real renderer,
 * `readContents()` does `const t = await session.read(target); this.adopt(t); return t`
 * UNCONDITIONALLY. When slow B settles after C was already saved and announced,
 * `adopt(B)` merges B's `size/modifiedAt/revision` over the public `this.stat`, so
 * `file.size` rolls BACK from C to B, and `createUrl()` installs `currentUrl.key = B`.
 * The next public `file.url()` then sees `currentUrl.key === key(stat)` and returns the
 * cached old `blob:B` without reading C at all. A controller that only checks
 * `file.size <= 20MB` would publish that old URL as a fresh `ready`.
 *
 * R135 r2 / REV-01 (ONE whole-file transfer, never readBytes + url):
 * The stale-cache recovery is the ONLY place that needs to force the real host to
 * re-read after its public stat rolled back. The real `PluginFile` exposes no
 * `refresh()/retry()`; its public `readBytes()` re-enters `readContents()` and
 * `adopt(latest)`. Instead of discarding those bytes and calling `url()` (which would
 * transfer the whole file a second time), the controller consumes the bytes returned by
 * that single public `readBytes()` directly into a plugin-owned local Blob URL
 * (`URL.createObjectURL(new Blob([bytes], { type: mimeType }))`). `file.url()` is not
 * called at all for that recovery, so a 32 MiB over-limit file costs exactly one transfer.
 * The controller strictly tracks every local URL it mints and calls
 * `URL.revokeObjectURL` when the frame is replaced, retired, errors, is cleared by a
 * reset/gate/delete, or when `stop()` unmounts the controller. Those local URLs are
 * never installed in the host `currentUrl` slot and never passed to the host.
 * `readBytes()` recovery runs only for an explicit user retry/approval after a stale
 * diagnostic. It never silently bypasses the over-limit gate: an over-limit PDF stays
 * `gate`/recoverable with zero automatic reads until the user explicitly approves/retries.
 *
 * R135 r2 / REV-02 (module-level FileHandle lease, generations across remounts):
 * A React surface unmount/remount (StrictMode, panel refresh, retarget back) creates a
 * new WebPdfController for the exact same host `PluginFile` object. Per-instance
 * `inFlight` alone cannot see the old controller's still-pending host `file.url()`:
 * the new controller could issue a second concurrent call and publish its URL, then the
 * old call would settle and the host would `release()` the new URL. All controllers for
 * one handle now share a module-level `WeakMap<PluginFile, FileLeaseState>` lease that
 * serializes all host reads (`url()` or `readBytes()`) globally for that handle: at most
 * one outstanding host transfer across any number of controller generations. A new
 * controller that had to wait behind an older/abandoned owner never trusts the host cache
 * or auto-reads on its own: it fails closed (r3) until the user explicitly approves or
 * retries, and only then re-reads the latest bytes through one public `readBytes()` and
 * publishes a plugin-owned local Blob URL (isolated from the host slot), so the old
 * settlement's `adopt(B)`/`release()` can never revoke the new controller's live preview.
 * The lease also carries the shared observation history/generation and discarded-URL set,
 * so a save with the same size and mtime as the rolled-back snapshot is still detected
 * across a remount.
 *
 * R135 r3 / R2-REV-01 (stopped/abandoned host url() always poisons the shared cache):
 * the real host `readContents()` adopts the snapshot it read when it finishes, even if the
 * controller that started it was already stopped/unmounted and therefore observed NO watch
 * advancement. Any host `url()` settled by an abandoned lifecycle (stopped, superseded by a
 * newer save, or no longer active) is now unconditionally remembered in the shared
 * `discardedUrls` set and raises `staleCacheDetected`, independent of the old controller's
 * own observation generation. A later controller for the same handle can therefore never
 * mistake a rolled-back cached host URL for a fresh preview.
 *
 * R135 r3 / R2-REV-02 (unified automatic/manual 20 MiB invariant across lease waits):
 * waiting for another controller's lease or seeing the shared abandoned/stale host-cache
 * marker means the public `file.size` may be a rolled-back old snapshot (e.g. slow B adopted
 * after 32 MiB C was already saved). The automatic path must then perform ZERO host I/O:
 * no `readBytes()`, no (possibly cached) `url()`. It fails closed into the existing
 * recoverable Chinese stale notice; only an explicit user `approve()`/`retry()` may run the
 * single public `readBytes()` → plugin-owned local Blob recovery (one transfer, released as
 * needed). If that explicitly approved read reveals an over-limit latest revision, the
 * already-authorized bytes are shown directly as a manual local preview instead of looping
 * back through the gate and transferring the whole file a second time.
 */

export type WebPdfStatus = 'gate' | 'loading' | 'ready' | 'error' | 'deleted';

export type WebPdfSnapshot =
  | { file: PluginFile; status: 'gate'; manual: false }
  | { file: PluginFile; status: 'deleted'; manual: false }
  | { file: PluginFile; status: 'loading'; manual: boolean }
  | { file: PluginFile; status: 'ready'; manual: boolean; url: string }
  | { file: PluginFile; status: 'error'; manual: boolean; error: unknown };

type SnapshotPatch =
  | { status: 'gate'; manual: false }
  | { status: 'deleted'; manual: false }
  | { status: 'loading'; manual: boolean }
  | { status: 'ready'; manual: boolean; url: string }
  | { status: 'error'; manual: boolean; error: unknown };

/** The latest state the user and the file system want once the in-flight read settles. */
type DesiredState = 'auto' | 'manual' | 'gate' | 'deleted';

/** The public stat fields that identify which host snapshot a read/ticket belongs to. */
type HostMeta = { size: number; modifiedAt: string };

type ReadTicket = {
  /** Matches lifecycle; a stop/restart makes the abandoned read's settlement inert. */
  lifecycle: number;
  /** Host change epoch when the read started; newer saves/deletion make its result stale. */
  epoch: number;
  /** The newest observed host snapshot when the read started. */
  started: HostMeta;
  /** Explicit user retry/approval initiated this read (stale recovery, never automatic). */
  explicitRecovery: boolean;
};

type ReadOutcome =
  | { ok: true; url: string; local: boolean }
  | { ok: false; error: unknown };

/**
 * Module-level state shared by every WebPdfController instance for the same host
 * `PluginFile`/`FileHandle`. A `WeakMap<object, …>` keeps it alive only while the handle
 * is reachable and never exposes/reads private host fields.
 */
type FileLeaseWaiter = { controller: WebPdfController; grant: () => void };
type FileLeaseState = {
  /** Controller currently performing the one allowed host read, or null. */
  holder: WebPdfController | null;
  /** FIFO controllers waiting for the one host-read slot. */
  waiters: FileLeaseWaiter[];
  /** Incremented every time a new holder is granted the lease. */
  generation: number;
  /** Newest host snapshot observed across all controller generations for this handle. */
  observed: HostMeta;
  /** Older observed snapshots kept to recognize a host rollback in the public getters. */
  observedHistory: HostMeta[];
  /** Incremented on every observed change event / silent advance, even when size+mtime are identical. */
  observationSeq: number;
  /** Host URLs returned by reads discarded as belonging to an older snapshot or a stopped controller. */
  discardedUrls: Set<string>;
  /**
   * True after an older/abandoned read's host URL was discarded, a rollback was observed, or an
   * automatic path had to fail closed because the shared host cache became untrusted. Cleared
   * only when a fresh watch event installs a new public stat key; while true no automatic host
   * I/O may run and only explicit user recovery can re-read the latest bytes locally.
   */
  staleCacheDetected: boolean;
};

const fileLeases = new WeakMap<object, FileLeaseState>();
const MAX_OBSERVED_HISTORY = 64;
const MAX_DISCARDED_URLS = 24;

/** Fail-closed, recoverable message shown when the host cache returns a discarded old URL. */
export const WEB_PDF_STALE_ERROR_MESSAGE = '文件已更新，但预览服务仍返回旧缓存内容；请点击“重试”重新读取最新版本。';

export type WebPdfControllerOptions = {
  /** Called when a read reports PluginFileDeletedError or the host announces deletion. */
  onDeleted?: () => void;
};

function isFileDeletedError(error: unknown): boolean {
  return error !== null && typeof error === 'object' && 'name' in error
    && (error as { name?: unknown }).name === 'PluginFileDeletedError';
}

/** Only the public PluginFile stat getters are read; no private host fields are touched. */
function readHostMeta(file: PluginFile): HostMeta {
  const modifiedAt = typeof (file as { modifiedAt?: unknown }).modifiedAt === 'string' ? file.modifiedAt : '';
  return { size: file.size, modifiedAt };
}

function sameMeta(a: HostMeta, b: HostMeta): boolean {
  return Object.is(a.size, b.size) && a.modifiedAt === b.modifiedAt;
}

function fileLeaseFor(file: PluginFile): FileLeaseState {
  let lease = fileLeases.get(file);
  if (!lease) {
    const meta = readHostMeta(file);
    lease = {
      holder: null,
      waiters: [],
      generation: 0,
      observed: { ...meta },
      observedHistory: [{ ...meta }],
      observationSeq: 0,
      discardedUrls: new Set<string>(),
      staleCacheDetected: false,
    };
    fileLeases.set(file, lease);
  }
  return lease;
}

/** Release the one host-read slot and hand it serially to the next waiting controller. */
function releaseFileLease(lease: FileLeaseState, controller: WebPdfController): void {
  if (lease.holder !== controller) return;
  lease.holder = null;
  while (lease.waiters.length > 0) {
    const next = lease.waiters.shift()!;
    lease.holder = next.controller;
    lease.generation += 1;
    next.grant();
    return;
  }
}

export class WebPdfController {
  readonly file: PluginFile;
  private readonly onDeleted: () => void;
  private readonly listeners = new Set<() => void>();
  private snapshot: WebPdfSnapshot;
  private desired: DesiredState;
  private active = false;
  private unwatch: (() => void) | null = null;
  /** Incremented by stop(): settlements of reads from a stopped lifecycle never publish or read again. */
  private lifecycle = 0;
  /** Incremented on every host `changed`/`deleted` notification for this controller. */
  private epoch = 0;
  /** This controller's own single-flight flag (from startRead until its host read settles, including lease wait). */
  private inFlight = false;
  /** Shared per-FileHandle lease: observation history, rollback/discard memory and the global read slot. */
  private readonly lease: FileLeaseState;
  /** R135-REV-01: Blob URLs minted by this controller from public readBytes() bytes; strictly owned. */
  private readonly ownedLocalUrls = new Set<string>();
  /** The local URL currently displayed by the committed `ready` snapshot, if any. */
  private currentLocalUrl: string | null = null;
  /** Set when stop() revoked the displayed local URL, so a same-controller restart never shows it. */
  private revokedLocalForSnapshot = false;

  constructor(file: PluginFile, options: WebPdfControllerOptions = {}) {
    this.file = file;
    this.onDeleted = options.onDeleted ?? (() => {});
    this.lease = fileLeaseFor(file);
    const autoLoad = shouldAutoLoadWebPdf(this.getKnownSize());
    this.desired = autoLoad ? 'auto' : 'gate';
    // First committed frame: loading only when the known size is auto-eligible, otherwise the
    // confirmation gate. No read happens until start() subscribes.
    this.snapshot = autoLoad
      ? { file, status: 'loading', manual: false }
      : { file, status: 'gate', manual: false };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  readonly getSnapshot = (): WebPdfSnapshot => this.snapshot;

  /**
   * R135 MFO-1: size to display for the file (header, gate explanation, limit decision).
   * The host's public stat can roll back to an older snapshot after a slow read settles;
   * when that happens this still reports the newest snapshot observed for this handle,
   * so an over-limit C is never silently displayed as small rolled-back B (and vice versa).
   * Pure read: safe to call during render.
   */
  getKnownSize(): number {
    const lease = this.lease;
    const pub = readHostMeta(this.file);
    const last = lease.observed;
    if (sameMeta(pub, last)) return last.size;
    for (let i = 0; i < lease.observedHistory.length - 1; i += 1) {
      if (sameMeta(lease.observedHistory[i]!, pub)) return last.size;
    }
    // Unknown newer metadata seen only through the public getter (no watch event): trust it.
    return pub.size;
  }

  private publish(patch: SnapshotPatch): void {
    this.snapshot = { file: this.file, ...patch } as WebPdfSnapshot;
    const snapshot = this.snapshot;
    if (snapshot.status === 'ready' && this.ownedLocalUrls.has(snapshot.url)) {
      // A plugin-owned local Blob URL is now on screen: revoke every older local URL and
      // remember this one as the currently displayed local.
      for (const url of [...this.ownedLocalUrls]) {
        if (url !== snapshot.url) this.revokeLocalUrl(url);
      }
      this.currentLocalUrl = snapshot.url;
      this.revokedLocalForSnapshot = false;
    } else {
      // Loading/gate/error/deleted or a host-owned URL no longer displays any local URL.
      // The committed snapshot itself now names a non-local state/URL, so no stale local
      // frame remains on screen; revoke all owned locals and clear restart bookkeeping.
      this.revokeAllLocalUrls();
      this.currentLocalUrl = null;
      this.revokedLocalForSnapshot = false;
    }
    for (const listener of [...this.listeners]) listener();
  }

  /** Mint the one plugin-owned local Blob URL from the bytes returned by public readBytes(). */
  private createLocalBlobUrl(bytes: Uint8Array): string {
    const mimeCandidate = (this.file as { mimeType?: unknown }).mimeType;
    const mimeType = typeof mimeCandidate === 'string' && mimeCandidate !== '' ? mimeCandidate : 'application/pdf';
    // Runtime payload is the Uint8Array bytes; the cast only satisfies the React Native/node
    // mixed Blob typings (standard Blob accepts BufferSource parts in browsers and Node).
    // `lastModified` is ignored by standard Blob constructors; it satisfies the mixed RN typing.
    const blob = new Blob([bytes as unknown as Blob], { type: mimeType, lastModified: Date.now() });
    const url = URL.createObjectURL(blob);
    this.ownedLocalUrls.add(url);
    return url;
  }

  private revokeLocalUrl(url: string): void {
    if (!this.ownedLocalUrls.delete(url)) return;
    if (this.currentLocalUrl === url) this.currentLocalUrl = null;
    URL.revokeObjectURL(url);
  }

  private revokeAllLocalUrls(): void {
    for (const url of [...this.ownedLocalUrls]) this.revokeLocalUrl(url);
  }

  /** Remember a trusted host snapshot, keeping bounded history for rollback detection. */
  private recordObserved(meta: HostMeta, forceAdvance = false): void {
    const lease = this.lease;
    const last = lease.observedHistory[lease.observedHistory.length - 1];
    const changedMeta = !last || !sameMeta(last, meta);
    if (changedMeta) {
      lease.observedHistory.push({ ...meta });
      if (lease.observedHistory.length > MAX_OBSERVED_HISTORY) {
        lease.observedHistory.splice(0, lease.observedHistory.length - MAX_OBSERVED_HISTORY);
      }
    }
    if (changedMeta || forceAdvance) {
      lease.observed = { ...meta };
      lease.observationSeq += 1;
    } else {
      lease.observed = { ...meta };
    }
  }

  /**
   * Compare the public getters with the newest observed snapshot. If the getters show an
   * older snapshot that reappeared, report the newest observed one and flag the rollback.
   * If they show an unknown snapshot (a silent newer stat with no watch event), adopt it.
   */
  private resolveLatestMeta(): { meta: HostMeta; rolledBack: boolean } {
    const lease = this.lease;
    const pub = readHostMeta(this.file);
    const last = lease.observed;
    if (sameMeta(pub, last)) return { meta: last, rolledBack: false };
    for (let i = 0; i < lease.observedHistory.length - 1; i += 1) {
      if (sameMeta(lease.observedHistory[i]!, pub)) return { meta: last, rolledBack: true };
    }
    this.recordObserved(pub);
    return { meta: pub, rolledBack: false };
  }

  private rememberDiscardedUrl(url: string): void {
    const lease = this.lease;
    lease.discardedUrls.add(url);
    if (lease.discardedUrls.size > MAX_DISCARDED_URLS) {
      const oldest = lease.discardedUrls.values().next().value;
      if (oldest !== undefined) lease.discardedUrls.delete(oldest);
    }
    lease.staleCacheDetected = true;
  }

  /** Subscribe to the handle's own watch (never the host hook) and evaluate the initial size. */
  start(): void {
    if (this.active) return;
    this.active = true;
    if (this.revokedLocalForSnapshot) {
      // A same-controller restart after stop() revoked a previously displayed local URL:
      // never show that dead URL again; start from Loading and read through the normal path.
      this.revokedLocalForSnapshot = false;
      this.snapshot = { file: this.file, status: 'loading', manual: false };
    }
    if (!this.unwatch) {
      this.unwatch = this.file.watch((event) => { this.receive(event); });
    }
    // resolveLatestMeta() keeps a newer observed snapshot if a prior read already rolled the
    // public stat back, and adopts a silent newer stat written while the controller was stopped.
    const { meta } = this.resolveLatestMeta();
    if (shouldAutoLoadWebPdf(meta.size)) {
      this.desired = 'auto';
      // If an abandoned read from before stop() is still pending (or another controller for the
      // same handle holds the lease), pump() waits for it: no overlapping host read ever starts.
      this.pump(false);
    } else {
      this.desired = 'gate';
      this.publish({ status: 'gate', manual: false });
    }
  }

  /** Unmount / retarget / platform change: stop listening, make settlements stale, revoke local URLs. */
  stop(): void {
    this.active = false;
    this.lifecycle += 1;
    if (this.unwatch) {
      this.unwatch();
      this.unwatch = null;
    }
    // R135-REV-01: unloading the panel must release every plugin-owned Blob URL. Host URLs are
    // left to the host's own currentUrl lifecycle (we never own or revoke them).
    if (this.currentLocalUrl !== null && this.snapshot.status === 'ready' && this.snapshot.url === this.currentLocalUrl) {
      this.revokedLocalForSnapshot = true;
    }
    this.revokeAllLocalUrls();
    this.currentLocalUrl = null;
  }

  /** Explicit user confirmation at the gate; the only path allowed to read an over-limit PDF. */
  approve(): void {
    if (!this.active) return;
    const atGate = this.snapshot.status === 'gate';
    // R135-R3: a recoverable stale fail-closed prompt (error, automatic) is also an explicit
    // user approval point. Accepting it here keeps approve()/retry() equivalent for the
    // single approved readBytes() recovery; neither is ever triggered automatically.
    const atStaleRecoveryPrompt = this.snapshot.status === 'error'
      && this.snapshot.manual === false && this.lease.staleCacheDetected;
    if (!atGate && !atStaleRecoveryPrompt) return;
    this.desired = 'manual';
    if (this.inFlight) {
      // The previous call is still settling (e.g. close + immediate re-approve, or the
      // user confirming after an over-limit save while an earlier small read is pending).
      // Do NOT start a second read(): show loading and let settle() decide serially.
      this.publish({ status: 'loading', manual: true });
      return;
    }
    // If an older slow read already rolled the host cache back, an explicit approval is an
    // explicit user read: the single public readBytes() becomes the local Blob preview.
    this.pump(this.lease.staleCacheDetected);
  }

  /**
   * R135 MFO-2 + REV-01: one-click retry directly from the `error` state. Automatic errors
   * re-read automatically (and still gate if the newest observed size is over-limit); manual
   * errors retry as a one-shot approved read without first closing back to the gate. After a
   * stale-cache failure the retry consumes ONE public readBytes() as a local Blob URL;
   * ordinary errors only call url() again.
   */
  retry(): void {
    if (!this.active || this.snapshot.status !== 'error') return;
    if (this.snapshot.manual) {
      this.desired = 'manual';
      this.pump(this.lease.staleCacheDetected);
      return;
    }
    const { meta } = this.resolveLatestMeta();
    if (!shouldAutoLoadWebPdf(meta.size)) {
      this.desired = 'gate';
      this.publish({ status: 'gate', manual: false });
      return;
    }
    this.desired = 'auto';
    this.pump(this.lease.staleCacheDetected);
  }

  /** Explicit close of a manually approved preview: drop the frame/approval without overlapping any read. */
  close(): void {
    if (!this.active) return;
    this.desired = 'gate';
    this.publish({ status: 'gate', manual: false });
  }

  private receive(event: { type: string }): void {
    if (!this.active) return;
    const lease = this.lease;
    if (event.type === 'deleted') {
      this.epoch += 1;
      this.desired = 'deleted';
      this.publish({ status: 'deleted', manual: false });
      this.onDeleted();
      return;
    }
    // A save revokes any manual approval synchronously, before React can commit.
    this.epoch += 1;
    // A fresh watch event means the host installed a new public stat. Trust it as the newest
    // observed snapshot (even if size+mtime equal an older revision, the generation advances),
    // and clear the stale-cache recovery flag: the next host url() sees a new stat key.
    lease.staleCacheDetected = false;
    const fresh = readHostMeta(this.file);
    this.recordObserved(fresh, true);
    if (shouldAutoLoadWebPdf(fresh.size)) {
      this.desired = 'auto';
      if (this.inFlight) {
        // Strictly single-flight: only remember that the latest small revision needs a
        // (single) trailing read after the current call settles. A ready auto frame may
        // stay until then; anything manual/error/gated falls back to official Loading.
        const keepReady = this.snapshot.status === 'ready' && !this.snapshot.manual;
        const alreadyLoadingAuto = this.snapshot.status === 'loading' && !this.snapshot.manual;
        if (!keepReady && !alreadyLoadingAuto) this.publish({ status: 'loading', manual: false });
      } else {
        this.pump(false);
      }
    } else {
      // Over the limit / unknown / negative: no file.url() or readBytes() call is made at all.
      this.desired = 'gate';
      this.publish({ status: 'gate', manual: false });
    }
  }

  /**
   * Start the desired read only when this controller's single-flight slot is free. Actual host
   * I/O additionally waits for the shared per-handle lease inside startRead(). `forceRevalidate`
   * is passed only by explicit user recovery after a stale-cache failure and selects the single
   * public readBytes() -> local Blob URL path (never readBytes + url()).
   */
  private pump(forceRevalidate: boolean): void {
    if (!this.active || this.inFlight) return;
    if (this.desired === 'auto') {
      const { meta } = this.resolveLatestMeta();
      if (!shouldAutoLoadWebPdf(meta.size)) {
        this.desired = 'gate';
        this.publish({ status: 'gate', manual: false });
        return;
      }
      // R135-R3 / R2-REV-01: a polluted/stale shared host cache (e.g. a stopped controller's
      // late adopt(B) rolled the shared host stat/currentUrl back) may hide a newer, even
      // over-limit, disk revision behind a small-looking public size. The automatic path never
      // trusts that cache and never speculatively readBytes(): it fails closed with zero I/O.
      if (!forceRevalidate && this.lease.staleCacheDetected) {
        this.failClosedAutoStale();
        return;
      }
      this.startRead(false, forceRevalidate);
    } else if (this.desired === 'manual') {
      this.startRead(true, forceRevalidate);
    }
  }

  /**
   * R135-R3 fail-closed for automatic reads: mark the shared host cache untrusted and show the
   * recoverable Chinese stale notice. No host `url()` or `readBytes()` was or will be called on
   * this path; only an explicit user approve()/retry() may perform the one local recovery read.
   */
  private failClosedAutoStale(): void {
    this.lease.staleCacheDetected = true;
    this.desired = 'gate';
    this.publish({ status: 'error', manual: false, error: new Error(WEB_PDF_STALE_ERROR_MESSAGE) });
  }

  private startRead(manual: boolean, forceRevalidate: boolean): void {
    if (!this.active || this.inFlight) return;
    this.inFlight = true;
    // Record the newest observed snapshot this read is meant to refresh. After a rollback the
    // public getters still say B, but the ticket belongs to the latest observed generation.
    this.resolveLatestMeta();
    const lease = this.lease;
    const ticket: ReadTicket = {
      lifecycle: this.lifecycle,
      epoch: this.epoch,
      started: { ...lease.observed },
      explicitRecovery: forceRevalidate && !manual,
    };
    // Under-limit refreshes of an already-visible auto preview keep that frame until the
    // refresh settles. A manual/re-approved/errored/gated/first read shows Loading now.
    const keepReady = !manual && this.snapshot.status === 'ready' && !this.snapshot.manual;
    if (!keepReady) this.publish({ status: 'loading', manual });
    void (async () => {
      let outcome: ReadOutcome | null = null;
      let invalid = false;
      let failClosedAuto = false;
      try {
        // R135-REV-02: module-level lease per FileHandle. Either take the free slot atomically
        // or queue behind whichever controller (possibly an already-unmounted one) is still
        // reading this handle. No host url()/readBytes() runs until the lease is granted.
        let waitedForOtherController = false;
        if (lease.holder === null) {
          lease.holder = this;
          lease.generation += 1;
        } else {
          waitedForOtherController = lease.holder !== this;
          await new Promise<void>((grant) => { lease.waiters.push({ controller: this, grant }); });
          // releaseFileLease() assigned the slot to this controller before granting.
        }
        if (!this.active || ticket.lifecycle !== this.lifecycle || ticket.epoch !== this.epoch) {
          // Stopped/superseded while waiting in the queue: never perform host I/O; the finally
          // block releases the granted slot to the next waiter and follow-up handles intent.
          invalid = true;
        } else {
          // R135 r3 / R2-REV-02: waiting behind another controller's lease or seeing the shared
          // abandoned/stale host-cache marker means the small-looking public stat may be an old
          // rolled-back snapshot while the latest disk revision is over-limit. The automatic
          // path must then perform ZERO host I/O (neither readBytes() nor cached url()); it
          // fails closed below. Only forceRevalidate (explicit user retry/approval) or a manual
          // approved read may execute the single readBytes() -> local Blob recovery. A normal
          // automatic read of a clean, trusted small snapshot keeps using host url().
          const hostCacheUntrusted = forceRevalidate || waitedForOtherController || lease.staleCacheDetected;
          if (!manual && !forceRevalidate && hostCacheUntrusted) {
            lease.staleCacheDetected = true;
            failClosedAuto = true;
          } else {
            // R135-REV-01: never combine readBytes() with a following url().
            const useLocalRead = hostCacheUntrusted;
            try {
              if (useLocalRead) {
                // Public PluginFile.readBytes() -> host readContents() -> session.read(latest) -> adopt().
                // These bytes ARE the preview payload; they are never discarded for a second read.
                const bytes = await this.file.readBytes();
                const url = this.createLocalBlobUrl(bytes);
                outcome = { ok: true, url, local: true };
              } else {
                outcome = { ok: true, url: await this.file.url(), local: false };
              }
            } catch (error) {
              outcome = { ok: false, error };
            }
          }
        }
      } finally {
        this.inFlight = false;
        releaseFileLease(lease, this);
      }
      if (invalid) {
        if (this.active) this.followLatestAfterStaleSettlement();
        return;
      }
      if (failClosedAuto) {
        this.failClosedAutoStale();
        return;
      }
      if (outcome !== null) this.settle(ticket, outcome);
    })();
  }

  private settle(ticket: ReadTicket, outcome: ReadOutcome): void {
    const lease = this.lease;
    const lifecycleMismatch = ticket.lifecycle !== this.lifecycle;
    const epochMismatch = ticket.epoch !== this.epoch;
    if (!this.active || lifecycleMismatch || epochMismatch) {
      // Unmounted/retargeted, restarted, or superseded by a newer save/deletion. Never publish
      // this abandoned result. A local URL created for an abandoned read is revoked at once.
      // R135-R3 / R2-REV-01: ANY host url() settled from an abandoned/stopped lifecycle is
      // unconditionally remembered as discarded and marks the shared host cache stale, because
      // the real host just adopted that snapshot and may now serve its cached old URL. This must
      // NOT depend on whether the stopped controller observed any watch advancement (it cannot:
      // stop() unsubscribed its watcher before a newer disk revision arrived).
      if (outcome.ok) {
        if (outcome.local) {
          this.revokeLocalUrl(outcome.url);
        } else {
          this.rememberDiscardedUrl(outcome.url);
        }
      }
      if (this.active) this.followLatestAfterStaleSettlement();
      return;
    }
    if (outcome.ok) {
      const url = outcome.url;
      // R135 MFO-1: the real host `adopt(B)` rolls the public stat back; a trailing host url()
      // then returns the cached blob:B that was already discarded (or the stat itself is visibly
      // older than the newest observed snapshot). NEVER publish such an old host URL as ready.
      // A plugin-owned local URL was minted from the fresh bytes of ONE public readBytes(), so
      // it is not subject to the host slot cache; the rollback flag does not reject it.
      const { meta, rolledBack } = this.resolveLatestMeta();
      if (!outcome.local && (lease.discardedUrls.has(url) || rolledBack)) {
        lease.staleCacheDetected = true;
        if (this.desired === 'manual' || this.desired === 'auto') {
          this.publish({ status: 'error', manual: this.desired === 'manual', error: new Error(WEB_PDF_STALE_ERROR_MESSAGE) });
        }
        return;
      }
      if (this.desired === 'manual') {
        // Reuse the just-settled result when the revision did not change and the user still
        // approves (including close + immediate re-approve of the same pending load). A local
        // fallback published here is owned by this controller until replaced/stopped.
        lease.staleCacheDetected = false;
        this.publish({ status: 'ready', manual: true, url });
        return;
      }
      if (this.desired === 'auto') {
        // Defence in depth for a size change observed only through the public getter.
        if (!shouldAutoLoadWebPdf(meta.size)) {
          if (outcome.local && ticket.explicitRecovery) {
            // R135-R3 / R2-REV-02: the user explicitly approved/retried the fail-closed stale
            // prompt. That one already-authorized readBytes() revealed the latest revision is
            // over-limit; honour the approval and show those local bytes directly as a manual
            // preview (never a second read, never the untrusted host cache URL).
            lease.staleCacheDetected = false;
            this.desired = 'manual';
            this.publish({ status: 'ready', manual: true, url });
            return;
          }
          this.desired = 'gate';
          // publish() revokes a just-minted local URL too because gate is not a ready frame.
          this.publish({ status: 'gate', manual: false });
          return;
        }
        lease.staleCacheDetected = false;
        this.publish({ status: 'ready', manual: false, url });
        return;
      }
      // Closed or deleted while pending: the late URL is never displayed. A fresh local URL
      // was created solely for this abandoned result, so release it immediately.
      if (outcome.local) this.revokeLocalUrl(url);
      return;
    }
    const error = outcome.error;
    if (isFileDeletedError(error)) {
      this.desired = 'deleted';
      this.publish({ status: 'deleted', manual: false });
      this.onDeleted();
      return;
    }
    if (this.desired === 'manual') {
      this.publish({ status: 'error', manual: true, error });
      return;
    }
    if (this.desired === 'auto') {
      const { meta } = this.resolveLatestMeta();
      if (!shouldAutoLoadWebPdf(meta.size)) {
        this.desired = 'gate';
        this.publish({ status: 'gate', manual: false });
        return;
      }
      this.publish({ status: 'error', manual: false, error });
      return;
    }
    // Closed/gated/deleted: an error from the abandoned call is silent.
  }

  /**
   * A call that started against an older revision (or a stopped lifecycle) just settled.
   * Its URL must not be shown; the host may also have just released the old displayed URL
   * when committing that call. Drop any retained ready frame to Loading, then follow only
   * the latest desired state — at most one trailing read, after this settlement.
   */
  private followLatestAfterStaleSettlement(): void {
    if (!this.active) return;
    if (this.desired === 'auto') {
      const { meta } = this.resolveLatestMeta();
      if (!shouldAutoLoadWebPdf(meta.size)) {
        this.desired = 'gate';
        this.publish({ status: 'gate', manual: false });
        return;
      }
      if (this.lease.staleCacheDetected) {
        // R135-R3: the abandoned/older read just polluted the shared host cache. Never issue an
        // automatic trailing url()/readBytes() against it; fail closed until explicit user action.
        this.failClosedAutoStale();
        return;
      }
      if (this.snapshot.status === 'ready') this.publish({ status: 'loading', manual: false });
      // Trailing reads only run when the shared host cache is still trusted (no abandoned/stale
      // marker). They never force readBytes(); an explicit user retry performs local recovery.
      this.pump(false);
      return;
    }
    if (this.desired === 'manual') {
      if (this.snapshot.status === 'ready') this.publish({ status: 'loading', manual: true });
      this.pump(false);
    }
    // gate/deleted already have their current published state and need no read.
  }
}

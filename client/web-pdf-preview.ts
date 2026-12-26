import type { PluginFile } from '@getpaseo/plugin/client';
import { shouldAutoLoadWebPdf } from '../shared/file-actions.ts';

/**
 * R108 / M1 + R2 + R135 / MFO-1: plugin-owned state machine for a web PDF preview.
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
 * revoke the newer Blob URL that is on screen. This controller never has more than one
 * outstanding `file.url()` call. Watch events and user intent arriving while a call is
 * in flight only update the desired state; after the one call settles, the controller
 * either reuses its result (unchanged revision, still approved) or starts at most one
 * trailing read for the latest revision. `stop()` makes the eventual settlement inert.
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
 * This controller remembers:
 *  - the newest host snapshot observed from watch events / trusted getters
 *    (`observed`, `observedHistory`), including its size (used for the gate, the
 *    displayed size and the auto-load decision so a rolled-back stat never shrinks or
 *    grows the user-facing limit);
 *  - every URL returned by a read that was discarded because it belonged to an older
 *    snapshot (`discardedUrls`).
 * A trailing/current read whose URL is one of those discarded URLs, or whose settlement
 * observes the public stat rolled back after a newer snapshot, is NEVER published as
 * `ready`. It fails closed into an explicit recoverable error asking the user to retry.
 *
 * The real `PluginFile` exposes no `refresh()`/`retry()` method (the internal
 * FileHandle class has one but the public `file` object does not forward it, and this
 * plugin never touches private fields). It does expose public `readBytes()`, whose
 * `readContents()` re-reads the latest disk snapshot and `adopt()`s it. On an explicit
 * user retry/approval after a stale-cache failure, this controller therefore calls
 * `file.readBytes()` first to let the host advance its rolled-back stat, then calls
 * `file.url()` which can mint the real newest URL. Ordinary errors retry with one plain
 * `file.url()` and never pay for an extra bytes read. If the host still returns the
 * same discarded URL, the controller stays in the fail-closed error state.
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
};

type ReadOutcome = { ok: true; url: string } | { ok: false; error: unknown };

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
  /** Incremented on every host `changed`/`deleted` notification. */
  private epoch = 0;
  /** Single-flight lock: true from immediately before `file.url()` until that exact promise settles. */
  private inFlight = false;
  /** Newest host snapshot observed from a trusted watch event or an advance seen through the public getters. */
  private observed: HostMeta;
  /** Snapshots this controller has observed in order; any earlier entry reappearing in `file.size` is a host rollback. */
  private readonly observedHistory: HostMeta[];
  /** URLs returned by reads discarded as belonging to an older snapshot; never publish these as ready. */
  private readonly discardedUrls = new Set<string>();
  /**
   * True after an older read's URL was discarded (or a rollback was observed). An explicit retry or
   * approval then asks the public readBytes() to force the host to adopt the latest snapshot first.
   */
  private staleCacheDetected = false;
  private static readonly MAX_OBSERVED_HISTORY = 64;
  private static readonly MAX_DISCARDED_URLS = 24;

  constructor(file: PluginFile, options: WebPdfControllerOptions = {}) {
    this.file = file;
    this.onDeleted = options.onDeleted ?? (() => {});
    const initialMeta = readHostMeta(file);
    this.observed = initialMeta;
    this.observedHistory = [initialMeta];
    const autoLoad = shouldAutoLoadWebPdf(file.size);
    this.desired = autoLoad ? 'auto' : 'gate';
    // First committed frame: loading only when the very first stat is auto-eligible,
    // otherwise the confirmation gate. No read happens until start() subscribes.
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
   * when that happens this still reports the newest snapshot the panel actually observed,
   * so an over-limit C is never silently displayed as small rolled-back B (and vice versa).
   * Pure read: safe to call during render.
   */
  getKnownSize(): number {
    const pub = readHostMeta(this.file);
    const last = this.observed;
    if (sameMeta(pub, last)) return last.size;
    for (let i = 0; i < this.observedHistory.length - 1; i += 1) {
      if (sameMeta(this.observedHistory[i]!, pub)) return last.size;
    }
    // Unknown newer metadata seen only through the public getter (no watch event): trust it.
    return pub.size;
  }

  private publish(patch: SnapshotPatch): void {
    this.snapshot = { file: this.file, ...patch } as WebPdfSnapshot;
    for (const listener of [...this.listeners]) listener();
  }

  /** Remember a trusted host snapshot, keeping bounded history for rollback detection. */
  private recordObserved(meta: HostMeta): void {
    const last = this.observedHistory[this.observedHistory.length - 1];
    if (!last || !sameMeta(last, meta)) {
      this.observedHistory.push({ ...meta });
      if (this.observedHistory.length > WebPdfController.MAX_OBSERVED_HISTORY) {
        this.observedHistory.splice(0, this.observedHistory.length - WebPdfController.MAX_OBSERVED_HISTORY);
      }
    }
    this.observed = { ...meta };
  }

  /**
   * Compare the public getters with the newest observed snapshot. If the getters show an
   * older snapshot that reappeared, report the newest observed one and flag the rollback.
   * If they show an unknown snapshot (a silent newer stat with no watch event), adopt it.
   */
  private resolveLatestMeta(): { meta: HostMeta; rolledBack: boolean } {
    const pub = readHostMeta(this.file);
    const last = this.observed;
    if (sameMeta(pub, last)) return { meta: last, rolledBack: false };
    for (let i = 0; i < this.observedHistory.length - 1; i += 1) {
      if (sameMeta(this.observedHistory[i]!, pub)) return { meta: last, rolledBack: true };
    }
    this.recordObserved(pub);
    return { meta: pub, rolledBack: false };
  }

  private rememberDiscardedUrl(url: string): void {
    this.discardedUrls.add(url);
    if (this.discardedUrls.size > WebPdfController.MAX_DISCARDED_URLS) {
      const oldest = this.discardedUrls.values().next().value;
      if (oldest !== undefined) this.discardedUrls.delete(oldest);
    }
    this.staleCacheDetected = true;
  }

  /** Subscribe to the handle's own watch (never the host hook) and evaluate the initial size. */
  start(): void {
    if (this.active) return;
    this.active = true;
    if (!this.unwatch) {
      this.unwatch = this.file.watch((event) => { this.receive(event); });
    }
    // resolveLatestMeta() keeps a newer observed snapshot if a prior read already rolled the
    // public stat back, and adopts a silent newer stat written while the controller was stopped.
    const { meta } = this.resolveLatestMeta();
    if (shouldAutoLoadWebPdf(meta.size)) {
      this.desired = 'auto';
      // If an abandoned read from before stop() is still pending, pump() waits for its
      // settlement: restarting the controller never overlaps a second host file.url().
      this.pump(false);
    } else {
      this.desired = 'gate';
      this.publish({ status: 'gate', manual: false });
    }
  }

  /** Unmount / retarget / platform change: stop listening and make every in-flight settlement stale. */
  stop(): void {
    this.active = false;
    this.lifecycle += 1;
    if (this.unwatch) {
      this.unwatch();
      this.unwatch = null;
    }
  }

  /** Explicit user confirmation at the gate; the only path allowed to read an over-limit PDF. */
  approve(): void {
    if (!this.active || this.snapshot.status !== 'gate') return;
    this.desired = 'manual';
    if (this.inFlight) {
      // The previous call is still settling (e.g. close + immediate re-approve, or the
      // user confirming after an over-limit save while an earlier small read is pending).
      // Do NOT start a second file.url(): show loading and let settle() decide serially.
      this.publish({ status: 'loading', manual: true });
      return;
    }
    // If an older slow read already rolled the host cache back, an explicit approval is an
    // explicit user read: let the public readBytes() advance the host before asking url().
    this.pump(this.staleCacheDetected);
  }

  /**
   * R135 MFO-2: one-click retry directly from the `error` state. Automatic errors re-read
   * automatically (and still gate if the newest observed size is over-limit); manual errors
   * retry as a one-shot approved read without first closing back to the gate. After a
   * stale-cache failure the retry asks the public readBytes() to force the host to re-adopt
   * the latest snapshot before url(); ordinary errors only call url() again.
   */
  retry(): void {
    if (!this.active || this.snapshot.status !== 'error') return;
    if (this.snapshot.manual) {
      this.desired = 'manual';
      this.pump(this.staleCacheDetected);
      return;
    }
    const { meta } = this.resolveLatestMeta();
    if (!shouldAutoLoadWebPdf(meta.size)) {
      this.desired = 'gate';
      this.publish({ status: 'gate', manual: false });
      return;
    }
    this.desired = 'auto';
    this.pump(this.staleCacheDetected);
  }

  /** Explicit close of a manually approved preview: drop the frame/approval without overlapping any read. */
  close(): void {
    if (!this.active) return;
    this.desired = 'gate';
    this.publish({ status: 'gate', manual: false });
  }

  private receive(event: { type: string }): void {
    if (!this.active) return;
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
    // observed snapshot (even if a rolled-back read is still pending), and clear the stale-cache
    // recovery flag: the next url() sees a stat key that cannot match the older cached slot.
    this.staleCacheDetected = false;
    const fresh = readHostMeta(this.file);
    this.recordObserved(fresh);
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
      // Over the limit / unknown / negative: no file.url() call is made at all.
      this.desired = 'gate';
      this.publish({ status: 'gate', manual: false });
    }
  }

  /**
   * Start the desired read only when the single-flight slot is free. `forceRevalidate` is
   * passed only by explicit user recovery (retry/approval) after a stale-cache failure.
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
      this.startRead(false, forceRevalidate);
    } else if (this.desired === 'manual') {
      this.startRead(true, forceRevalidate);
    }
  }

  private startRead(manual: boolean, forceRevalidate: boolean): void {
    if (!this.active || this.inFlight) return;
    this.inFlight = true;
    // Record the newest observed snapshot this read is meant to refresh. After a rollback the
    // public getters still say B, but the ticket belongs to the latest observed C epoch.
    this.resolveLatestMeta();
    const ticket: ReadTicket = { lifecycle: this.lifecycle, epoch: this.epoch, started: { ...this.observed } };
    // Under-limit refreshes of an already-visible auto preview keep that frame until the
    // refresh settles. A manual/re-approved/errored/gated/first read shows Loading now.
    const keepReady = !manual && this.snapshot.status === 'ready' && !this.snapshot.manual;
    if (!keepReady) this.publish({ status: 'loading', manual });
    void (async () => {
      let outcome: ReadOutcome;
      try {
        if (forceRevalidate) {
          // Public PluginFile.readBytes() -> host readContents() -> session.read(latest) -> adopt().
          // This is the only public way to make the real host advance its rolled-back stat; the
          // returned bytes are intentionally discarded (url() below still mints the preview).
          await this.file.readBytes();
        }
        outcome = { ok: true, url: await this.file.url() };
      } catch (error) {
        outcome = { ok: false, error };
      }
      // Release the single-flight lock exactly when this one host call settles.
      this.inFlight = false;
      this.settle(ticket, outcome);
    })();
  }

  private settle(ticket: ReadTicket, outcome: ReadOutcome): void {
    const lifecycleMismatch = ticket.lifecycle !== this.lifecycle;
    const epochMismatch = ticket.epoch !== this.epoch;
    if (!this.active || lifecycleMismatch || epochMismatch) {
      // Unmounted/retargeted, restarted, or superseded by a newer save/deletion. Never publish
      // this abandoned result. A success that genuinely belonged to an older snapshot is also
      // remembered: the real host just adopted it and may now serve its cached old URL.
      if (outcome.ok) {
        const observedAdvanced = !sameMeta(ticket.started, this.observed);
        if (epochMismatch || observedAdvanced) this.rememberDiscardedUrl(outcome.url);
      }
      if (this.active) this.followLatestAfterStaleSettlement();
      return;
    }
    if (outcome.ok) {
      const url = outcome.url;
      // R135 MFO-1: the real host `adopt(B)` rolls the public stat back; a trailing url() then
      // returns the cached blob:B that was already discarded (or the stat itself is visibly
      // older than the newest observed snapshot). NEVER publish such an old URL as ready.
      const { meta, rolledBack } = this.resolveLatestMeta();
      if (this.discardedUrls.has(url) || rolledBack) {
        this.staleCacheDetected = true;
        if (this.desired === 'manual' || this.desired === 'auto') {
          this.publish({ status: 'error', manual: this.desired === 'manual', error: new Error(WEB_PDF_STALE_ERROR_MESSAGE) });
        }
        return;
      }
      if (this.desired === 'manual') {
        // Reuse the just-settled result when the revision did not change and the user still
        // approves (including close + immediate re-approve of the same pending load).
        this.staleCacheDetected = false;
        this.publish({ status: 'ready', manual: true, url });
        return;
      }
      if (this.desired === 'auto') {
        // Defence in depth for a size change observed only through the public getter.
        if (!shouldAutoLoadWebPdf(meta.size)) {
          this.desired = 'gate';
          this.publish({ status: 'gate', manual: false });
          return;
        }
        this.staleCacheDetected = false;
        this.publish({ status: 'ready', manual: false, url });
        return;
      }
      // Closed or deleted while pending: the late URL is never displayed or read again.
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
      if (this.snapshot.status === 'ready') this.publish({ status: 'loading', manual: false });
      // Trailing reads never force readBytes(): they are an automatic consequence of a stale
      // settlement. If the host answers from its rolled-back cache, settle() fails closed with
      // the recoverable stale error and only an explicit user retry performs the forced re-read.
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

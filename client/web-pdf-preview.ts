import type { PluginFile } from '@getpaseo/plugin/client';
import { shouldAutoLoadWebPdf } from '../shared/file-actions.ts';

/**
 * R108 / M1 + R2: plugin-owned state machine for a web PDF preview.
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
 * manually approved) and only ever reads through the public `file.size`, `file.watch`
 * and `file.url()` members.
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

type ReadTicket = {
  /** Matches lifecycle; a stop/restart makes the abandoned read's settlement inert. */
  lifecycle: number;
  /** Host change epoch when the read started; newer saves/deletion make its result stale. */
  epoch: number;
};

type ReadOutcome = { ok: true; url: string } | { ok: false; error: unknown };

export type WebPdfControllerOptions = {
  /** Called when a read reports PluginFileDeletedError or the host announces deletion. */
  onDeleted?: () => void;
};

function isFileDeletedError(error: unknown): boolean {
  return error !== null && typeof error === 'object' && 'name' in error
    && (error as { name?: unknown }).name === 'PluginFileDeletedError';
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

  constructor(file: PluginFile, options: WebPdfControllerOptions = {}) {
    this.file = file;
    this.onDeleted = options.onDeleted ?? (() => {});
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

  private publish(patch: SnapshotPatch): void {
    this.snapshot = { file: this.file, ...patch } as WebPdfSnapshot;
    for (const listener of [...this.listeners]) listener();
  }

  /** Subscribe to the handle's own watch (never the host hook) and evaluate the initial size. */
  start(): void {
    if (this.active) return;
    this.active = true;
    if (!this.unwatch) {
      this.unwatch = this.file.watch((event) => { this.receive(event); });
    }
    if (shouldAutoLoadWebPdf(this.file.size)) {
      this.desired = 'auto';
      // If an abandoned read from before stop() is still pending, pump() waits for its
      // settlement: restarting the controller never overlaps a second host file.url().
      this.pump();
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
    this.pump();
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
    // Public getter over the host's freshest stat: Paseo assigns it before notifying watchers.
    if (shouldAutoLoadWebPdf(this.file.size)) {
      this.desired = 'auto';
      if (this.inFlight) {
        // Strictly single-flight: only remember that the latest small revision needs a
        // (single) trailing read after the current call settles. A ready auto frame may
        // stay until then; anything manual/error/gated falls back to official Loading.
        const keepReady = this.snapshot.status === 'ready' && !this.snapshot.manual;
        const alreadyLoadingAuto = this.snapshot.status === 'loading' && !this.snapshot.manual;
        if (!keepReady && !alreadyLoadingAuto) this.publish({ status: 'loading', manual: false });
      } else {
        this.pump();
      }
    } else {
      // Over the limit / unknown / negative: no file.url() call is made at all.
      this.desired = 'gate';
      this.publish({ status: 'gate', manual: false });
    }
  }

  /** Start the desired read only when the single-flight slot is free. */
  private pump(): void {
    if (!this.active || this.inFlight) return;
    if (this.desired === 'auto') {
      if (!shouldAutoLoadWebPdf(this.file.size)) {
        this.desired = 'gate';
        this.publish({ status: 'gate', manual: false });
        return;
      }
      this.startRead(false);
    } else if (this.desired === 'manual') {
      this.startRead(true);
    }
  }

  private startRead(manual: boolean): void {
    if (!this.active || this.inFlight) return;
    this.inFlight = true;
    const ticket: ReadTicket = { lifecycle: this.lifecycle, epoch: this.epoch };
    // Under-limit refreshes of an already-visible auto preview keep that frame until the
    // refresh settles. A manual/re-approved/errored/gated/first read shows Loading now.
    const keepReady = !manual && this.snapshot.status === 'ready' && !this.snapshot.manual;
    if (!keepReady) this.publish({ status: 'loading', manual });
    void (async () => {
      let outcome: ReadOutcome;
      try {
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
    if (!this.active || ticket.lifecycle !== this.lifecycle) {
      // Unmounted/retargeted (or restarted): never publish this abandoned result. A restarted
      // active controller still follows its current desired state, serially, after settlement.
      if (this.active) this.followLatestAfterStaleSettlement();
      return;
    }
    if (ticket.epoch !== this.epoch) {
      // The file changed/deleted while this call was in flight: discard success AND failure.
      this.followLatestAfterStaleSettlement();
      return;
    }
    if (outcome.ok) {
      const url = outcome.url;
      if (this.desired === 'manual') {
        // Reuse the just-settled result when the revision did not change and the user still
        // approves (including close + immediate re-approve of the same pending load).
        this.publish({ status: 'ready', manual: true, url });
        return;
      }
      if (this.desired === 'auto') {
        // Defence in depth for a size change observed only through the public getter.
        if (!shouldAutoLoadWebPdf(this.file.size)) {
          this.desired = 'gate';
          this.publish({ status: 'gate', manual: false });
          return;
        }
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
      if (!shouldAutoLoadWebPdf(this.file.size)) {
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
      if (!shouldAutoLoadWebPdf(this.file.size)) {
        this.desired = 'gate';
        this.publish({ status: 'gate', manual: false });
        return;
      }
      if (this.snapshot.status === 'ready') this.publish({ status: 'loading', manual: false });
      this.pump();
      return;
    }
    if (this.desired === 'manual') {
      if (this.snapshot.status === 'ready') this.publish({ status: 'loading', manual: true });
      this.pump();
    }
    // gate/deleted already have their current published state and need no read.
  }
}

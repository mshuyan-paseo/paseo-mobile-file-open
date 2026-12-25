import type { PluginFile } from '@getpaseo/plugin/client';
import { shouldAutoLoadWebPdf } from '../shared/file-actions.ts';

/**
 * R108 / M1: plugin-owned state machine for a web PDF preview.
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
  private active = false;
  private unwatch: (() => void) | null = null;
  /** Every read and every invalidation advances this ticket; stale settlements are dropped. */
  private generation = 0;

  constructor(file: PluginFile, options: WebPdfControllerOptions = {}) {
    this.file = file;
    this.onDeleted = options.onDeleted ?? (() => {});
    // First committed frame: loading only when the very first stat is auto-eligible,
    // otherwise the confirmation gate. No read happens until start() subscribes.
    this.snapshot = shouldAutoLoadWebPdf(file.size)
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
    if (shouldAutoLoadWebPdf(this.file.size)) this.beginRead(false);
    else this.publish({ status: 'gate', manual: false });
  }

  /** Unmount / retarget / platform change: stop listening and make every in-flight settlement stale. */
  stop(): void {
    this.active = false;
    this.generation += 1;
    if (this.unwatch) {
      this.unwatch();
      this.unwatch = null;
    }
  }

  /** Explicit user confirmation at the gate; the only path allowed to read an over-limit PDF. */
  approve(): void {
    if (!this.active || this.snapshot.status !== 'gate') return;
    this.beginRead(true);
  }

  /** Explicit close of a manually approved preview: drop the frame/approval without reading. */
  close(): void {
    if (!this.active) return;
    this.generation += 1;
    this.publish({ status: 'gate', manual: false });
  }

  private receive(event: { type: string }): void {
    if (!this.active) return;
    if (event.type === 'deleted') {
      this.generation += 1;
      this.publish({ status: 'deleted', manual: false });
      this.onDeleted();
      return;
    }
    // A save revokes any manual approval synchronously, before React can commit.
    this.generation += 1;
    // Public getter over the host's freshest stat: Paseo assigns it before notifying watchers.
    if (shouldAutoLoadWebPdf(this.file.size)) {
      const keepReady = this.snapshot.status === 'ready' && !this.snapshot.manual;
      this.beginRead(false, keepReady);
    } else {
      // Over the limit / unknown / negative: no file.url() call is made at all.
      this.publish({ status: 'gate', manual: false });
    }
  }

  private beginRead(manual: boolean, keepReady = false): void {
    const ticket = ++this.generation;
    // Under-limit refreshes of an already-visible auto preview keep that frame until the
    // new revision resolves (like the SDK hook); a crossing back to an over-limit state
    // never reaches this branch. Manual/in-flight/gate states publish loading immediately.
    if (!keepReady) this.publish({ status: 'loading', manual });
    void (async () => {
      try {
        const url = await this.file.url();
        if (!this.active || ticket !== this.generation) return;
        // Defence in depth for a size change whose watch event has not been delivered yet:
        // an automatic read must never publish a URL once the fresh host stat exceeds 20MB.
        if (!manual && !shouldAutoLoadWebPdf(this.file.size)) {
          this.publish({ status: 'gate', manual: false });
          return;
        }
        this.publish({ status: 'ready', manual, url });
      } catch (error) {
        if (!this.active || ticket !== this.generation) return;
        if (isFileDeletedError(error)) {
          this.publish({ status: 'deleted', manual: false });
          this.onDeleted();
          return;
        }
        if (!manual && !shouldAutoLoadWebPdf(this.file.size)) {
          this.publish({ status: 'gate', manual: false });
          return;
        }
        this.publish({ status: 'error', manual, error });
      }
    })();
  }
}

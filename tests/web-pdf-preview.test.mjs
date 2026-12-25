/**
 * R108 / M1 + R2 (240-P-r2): determinism tests for the plugin-owned web PDF controller.
 *
 * The fake host below mirrors the installed Paseo 0.22.4 renderer FileHandle:
 *  - `file.size` is a getter over the latest stat; an external write replaces that stat
 *    BEFORE watchers are notified;
 *  - `file.url()` is asynchronous and reads/mints one snapshot;
 *  - one `currentUrl` slot is shared per handle, and `createUrl()` UNCONDITIONALLY releases
 *    whichever URL is current when a call finishes (no revision ownership check). Two
 *    overlapping plugin calls can therefore let an older slow call revoke the newer live
 *    Blob URL. `maxInFlight` and `isLive(url)` expose that host race to the assertions.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { WebPdfController } from '../client/web-pdf-preview.ts';

const LIMIT = 20 * 1024 * 1024;
const OVER = LIMIT + 1;

const flush = async () => {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};

function deletedError() {
  const error = new Error('The file was deleted.');
  error.name = 'PluginFileDeletedError';
  return error;
}

function createHostFile(initialSize) {
  let stat = { size: initialSize, revision: 0 };
  let deleted = false;
  let hold = false;
  let nextCallId = 0;
  let activeInFlight = 0;
  let maxInFlight = 0;
  /** The real FileHandle's single currentUrl slot: { key, url } or null. */
  let currentUrl = null;
  const revokedUrls = [];
  const watchers = new Set();
  const calls = [];
  const pending = [];
  const file = {
    path: '/w/doc.pdf',
    name: 'doc.pdf',
    extension: 'pdf',
    get size() { return stat.size; },
    get modifiedAt() { return `2026-12-25T00:00:0${stat.revision}Z`; },
    get mimeType() { return 'application/pdf'; },
    url() {
      const id = ++nextCallId;
      const invocation = {
        id,
        revision: stat.revision,
        sizeAtStart: stat.size,
        url: `blob:call-${id}`,
        cached: false,
        settled: false,
      };
      calls.push(invocation);
      if (deleted) return Promise.reject(deletedError());
      // FileHandle.url(): reuse only when the slot is already for this exact revision.
      if (currentUrl && currentUrl.key === stat.revision) {
        invocation.cached = true;
        invocation.url = currentUrl.url;
        invocation.settled = true;
        return Promise.resolve(currentUrl.url);
      }
      activeInFlight += 1;
      maxInFlight = Math.max(maxInFlight, activeInFlight);
      // Modelled FileHandle.createUrl(): after awaiting the transfer/cache mint it commits
      // its own URL slot and unconditionally releases whatever is current (no ownership check).
      const commit = () => {
        const previous = currentUrl;
        if (previous) {
          previous.live = false;
          revokedUrls.push(previous.url);
        }
        currentUrl = { key: invocation.revision, url: invocation.url, callId: id, live: true };
        return invocation.url;
      };
      if (!hold) {
        const url = commit();
        activeInFlight -= 1;
        invocation.settled = true;
        return Promise.resolve(url);
      }
      return new Promise((resolve, reject) => {
        const waiter = {
          id,
          revision: invocation.revision,
          resolve: () => {
            if (invocation.settled) return;
            invocation.settled = true;
            const url = commit();
            activeInFlight -= 1;
            pending.splice(pending.indexOf(waiter), 1);
            resolve(url);
          },
          reject: (error) => {
            if (invocation.settled) return;
            invocation.settled = true;
            invocation.rejected = error;
            activeInFlight -= 1;
            pending.splice(pending.indexOf(waiter), 1);
            reject(error);
          },
        };
        pending.push(waiter);
      });
    },
    async readText() { return ''; },
    async readBytes() { return new Uint8Array(); },
    async writeText() {},
    async writeBytes() {},
    watch(listener) {
      watchers.add(listener);
      return () => { watchers.delete(listener); };
    },
  };
  return {
    file,
    calls,
    pending,
    get maxInFlight() { return maxInFlight; },
    get activeInFlight() { return activeInFlight; },
    get currentUrl() { return currentUrl?.url ?? null; },
    get revokedUrls() { return [...revokedUrls]; },
    isLive(url) { return !!url && currentUrl?.url === url && currentUrl.live === true && !revokedUrls.includes(url); },
    watcherCount: () => watchers.size,
    setHold(value) { hold = value; },
    /** External write: FileHandle.receive updates this.stat before emit({type:"changed"}). */
    externalWrite(nextSize) {
      stat = { size: nextSize, revision: stat.revision + 1 };
      for (const watcher of [...watchers]) watcher({ type: 'changed' });
    },
    /** A stat replacement observed by a later size getter without delivering a watch event. */
    setStatSilently(nextSize) {
      stat = { size: nextSize, revision: stat.revision + 1 };
    },
    /** Host confirms deletion, then emits the deleted event. */
    externalDelete() {
      deleted = true;
      for (const watcher of [...watchers]) watcher({ type: 'deleted' });
    },
  };
}

test('R108 M1: exactly 20MB auto-loads through file.url(); over-limit and invalid sizes stay gated with zero reads', async () => {
  const boundary = createHostFile(LIMIT);
  const controller = new WebPdfController(boundary.file);
  assert.deepEqual(controller.getSnapshot(), { file: boundary.file, status: 'loading', manual: false });
  assert.equal(boundary.calls.length, 0, 'constructing the controller performs no read');
  controller.start();
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: boundary.file, status: 'ready', manual: false, url: 'blob:call-1' });
  assert.equal(boundary.calls.length, 1, 'a 20MB PDF reads exactly once');
  assert.equal(boundary.maxInFlight, 1);
  assert.equal(boundary.isLive('blob:call-1'), true);
  controller.stop();
  assert.equal(boundary.watcherCount(), 0, 'stop unsubscribes the plugin watcher');

  for (const size of [OVER, Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    const host = createHostFile(size);
    const gated = new WebPdfController(host.file);
    gated.start();
    await flush();
    assert.deepEqual(gated.getSnapshot(), { file: host.file, status: 'gate', manual: false }, `size ${size} is gated`);
    assert.equal(host.calls.length, 0, `size ${size} performs zero file.url() calls`);
    gated.stop();
  }
});

test('R108 M1: an auto preview crossing the limit saves gate without any new read and retires the old frame', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().status, 'ready');
  const before = host.calls.length;
  host.externalWrite(OVER);
  // Synchronous: the very watch callback must decide from the fresh getter, not React.
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(host.calls.length, before, 'crossing the threshold adds ZERO file.url() calls');
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(host.calls.length, before);
  controller.stop();
});

test('R108 M1: shrinking back under the limit resumes automatic preview with one read and no inherited manual approval', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  host.externalWrite(OVER);
  assert.equal(controller.getSnapshot().status, 'gate');
  assert.equal(host.calls.length, 1);
  host.externalWrite(4096);
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: false });
  assert.equal(host.calls.length, 2, 'the now-small revision starts exactly one automatic refresh read');
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'ready', manual: false, url: 'blob:call-2' });
  assert.equal(host.calls[1].sizeAtStart, 4096, 'the read is chosen from the fresh shrunk size');
  assert.equal(host.maxInFlight, 1);
  assert.equal(host.isLive('blob:call-2'), true);
  controller.stop();
});

test('R108 M1: only explicit approval reads an over-limit PDF; close and any later changed revoke it with zero new reads', async () => {
  const host = createHostFile(OVER);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(host.calls.length, 0);
  controller.approve();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: true });
  assert.equal(host.calls.length, 1, 'the explicit click is the first read');
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'ready', manual: true, url: 'blob:call-1' });
  host.externalWrite(OVER + 10);
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  await flush();
  assert.equal(host.calls.length, 1, 'a changed approved file is not re-read');
  controller.approve();
  assert.equal(controller.getSnapshot().manual, true);
  await flush();
  assert.equal(host.calls.length, 2, 'a fresh user approval reads once again');
  assert.equal(host.isLive('blob:call-2'), true);
  controller.close();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  await flush();
  assert.equal(host.calls.length, 2, 'closing never reads');
  controller.stop();
});

test('R108 R2 T1: rapid small PDF saves B→C (B slower than C) stay strictly single-flight and keep the displayed URL live', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'ready', manual: false, url: 'blob:call-1' });
  assert.equal(host.isLive('blob:call-1'), true);
  // B: the first refresh starts and is held in flight (slow).
  host.setHold(true);
  host.externalWrite(2048);
  assert.equal(host.calls.length, 2, 'B starts the one allowed in-flight file.url()');
  assert.equal(host.activeInFlight, 1);
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'ready', manual: false, url: 'blob:call-1' }, 'the old live preview stays until the refresh settles');
  // C: a newer save arrives while B is still pending, and C could finish immediately.
  host.setHold(false);
  host.externalWrite(3072);
  // Let the slow B call finish; the controller must discard it and then read C once, sequentially.
  host.pending[0].resolve();
  await flush();
  const final = controller.getSnapshot();
  const result = {
    maxInFlight: host.maxInFlight,
    calls: host.calls.map((call) => call.revision),
    final,
    currentUrl: host.currentUrl,
    finalLive: host.isLive(final.status === 'ready' ? final.url : null),
    revokedUrls: host.revokedUrls,
  };
  assert.ok(host.maxInFlight === 1 && host.calls.length === 3 && final.status === 'ready' && host.isLive(final.url),
    `T1 requires maxInFlight=1, sequential [0,1,2] reads and a live displayed URL: ${JSON.stringify(result)}`);
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 1, 2], 'initial read, slow B, then exactly one trailing read of C');
  assert.equal(final.url, 'blob:call-3');
  assert.equal(final.manual, false);
  assert.equal(host.currentUrl, final.url);
  assert.ok(!host.revokedUrls.includes(final.url), 'the displayed final URL was never released by an older late call');
  controller.stop();
});

test('R108 R2: multiple under-limit saves during one in-flight read coalesce into at most one trailing read of the latest revision', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  host.setHold(true);
  host.externalWrite(2048); // revision 1 starts the single in-flight read
  assert.equal(host.calls.length, 2);
  host.externalWrite(3072); // revision 2 while in flight: pending only
  host.externalWrite(4096); // revision 3 while in flight: still pending only, no concurrent calls
  host.setHold(false); // the coalesced trailing read will settle immediately once started
  host.pending[0].resolve();
  await flush();
  const final = controller.getSnapshot();
  const result = { maxInFlight: host.maxInFlight, callRevisions: host.calls.map((call) => call.revision), final, currentUrl: host.currentUrl, finalLive: host.isLive(final.status === 'ready' ? final.url : null), revokedUrls: host.revokedUrls };
  for (const waiter of [...host.pending]) waiter.resolve();
  await flush();
  assert.ok(host.maxInFlight === 1 && final.status === 'ready' && host.isLive(final.url) && JSON.stringify(host.calls.map((call) => call.revision)) === JSON.stringify([0, 1, 3]),
    `coalescing requires maxInFlight=1, reads [0,1,3] (B in flight, C superseded, one trailing D) and a live final URL: ${JSON.stringify(result)}`);
  assert.equal(host.calls.length, 3);
  assert.deepEqual(final, { file: host.file, status: 'ready', manual: false, url: 'blob:call-3' });
  assert.equal(host.isLive(final.url), true);
  controller.stop();
});

test('R108 R2 T2: closing and immediately re-approving a manual load while its URL is in flight stays single-flight and displays a live URL', async () => {
  const host = createHostFile(OVER);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().status, 'gate');
  host.setHold(true);
  controller.approve();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: true });
  assert.equal(host.calls.length, 1);
  assert.equal(host.activeInFlight, 1);
  controller.close();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false }, 'close immediately removes the approved UI while the host call is still pending');
  controller.approve();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: true }, 're-approval shows loading again');
  // Let the only in-flight call settle: the file did not change and the user still approves, so it can be reused.
  // Release newest-first: an unsafe implementation that started a second call can let the
  // newer one install its URL first and then the older one unconditionally releases it.
  host.pending[host.pending.length - 1].resolve();
  await flush();
  for (const waiter of [...host.pending]) waiter.resolve();
  await flush();
  const final = controller.getSnapshot();
  const result = { maxInFlight: host.maxInFlight, calls: host.calls.length, final, currentUrl: host.currentUrl, finalLive: host.isLive(final.status === 'ready' ? final.url : null), revokedUrls: host.revokedUrls };
  assert.ok(host.maxInFlight === 1 && host.calls.length === 1 && final.status === 'ready' && final.manual === true && host.isLive(final.url),
    `T2 requires a single reused in-flight read and a live displayed URL: ${JSON.stringify(result)}`);
  assert.equal(final.url, 'blob:call-1');
  assert.equal(host.currentUrl, 'blob:call-1');
  assert.deepEqual(host.revokedUrls, []);
  controller.stop();
});

test('R108 R2 T2: closing a manual load while it is in flight discards the late URL; a later approval after settlement is serial and live', async () => {
  const host = createHostFile(OVER);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  host.setHold(true);
  controller.approve();
  assert.equal(host.calls.length, 1);
  const inflight = host.pending[0];
  controller.close();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  inflight.resolve();
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false }, 'a closed manual load never resurrects its late URL');
  assert.equal(host.maxInFlight, 1);
  assert.equal(host.calls.length, 1, 'settling the closed call starts no trailing read on its own');
  // The host now has a cached slot for this revision; approving again is still serial (one completed call at a time).
  controller.approve();
  await flush();
  const final = controller.getSnapshot();
  assert.equal(final.status, 'ready');
  assert.equal(final.manual, true);
  assert.equal(host.maxInFlight, 1);
  assert.equal(host.isLive(final.url), true);
  assert.equal(final.url, 'blob:call-1', 'the host reuses its current URL for the same revision');
  controller.stop();
});

test('R108 M1: rapid over-limit transitions never read for over-limit revisions and discard an in-flight small read', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  host.setHold(true);
  host.externalWrite(OVER);
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(host.calls.length, 1, 'the first over-limit save adds zero reads');
  host.externalWrite(3072);
  assert.equal(controller.getSnapshot().status, 'loading');
  assert.equal(host.calls.length, 2, 'only the intervening small revision starts one read');
  host.externalWrite(OVER + 1);
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(host.calls.length, 2, 'the next over-limit save adds zero reads');
  host.pending[0].resolve();
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false }, 'the late URL for the superseded small revision is dropped');
  assert.equal(host.calls.length, 2);
  assert.equal(host.maxInFlight, 1);
  controller.stop();
});

test('R108 R2 T3: growing past the limit while a read is in flight, then shrinking back, never reads the over-limit revision and the final trailing URL stays live', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  host.setHold(true);
  controller.start(); // under-limit read (revision 0, small) is now in flight before any growth
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: false });
  assert.equal(host.calls.length, 1);
  assert.equal(host.activeInFlight, 1);
  host.externalWrite(OVER); // revision 1: over-limit while revision-0 read is still pending
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(host.calls.length, 1, 'the over-limit notification starts ZERO reads');
  host.externalWrite(2048); // revision 2: shrinks back under the limit while the old call is STILL pending
  host.setHold(false);
  // Release newest-first: with overlapping calls the newer small read would install its URL
  // first and the older stale call would then release the displayed URL out from under it.
  host.pending[host.pending.length - 1].resolve();
  await flush();
  for (const waiter of [...host.pending]) waiter.resolve();
  await flush();
  const final = controller.getSnapshot();
  const result = {
    maxInFlight: host.maxInFlight,
    callRevisions: host.calls.map((call) => call.revision),
    final,
    currentUrl: host.currentUrl,
    finalLive: host.isLive(final.status === 'ready' ? final.url : null),
    revokedUrls: host.revokedUrls,
  };
  assert.ok(host.maxInFlight === 1 && final.status === 'ready' && host.isLive(final.url),
    `T3 requires maxInFlight=1 and a live final URL: ${JSON.stringify(result)}`);
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 2], 'reads only the initial small revision and the trailing latest small revision; NEVER revision 1 (over-limit)');
  assert.equal(host.calls.length, 2);
  assert.equal(final.url, 'blob:call-2');
  assert.equal(final.manual, false);
  assert.equal(host.currentUrl, final.url);
  assert.deepEqual(host.revokedUrls, ['blob:call-1'], 'only the old never-displayed initial URL was released; the displayed final URL is live');
  controller.stop();
});

test('R108 M1: a read that grew past the limit while in flight settles into gate, never ready or error', async () => {
  // Late success after the over-limit event.
  const grown = createHostFile(1024);
  grown.setHold(true);
  const success = new WebPdfController(grown.file);
  success.start();
  assert.equal(grown.calls.length, 1);
  assert.equal(success.getSnapshot().status, 'loading');
  grown.externalWrite(OVER);
  assert.deepEqual(success.getSnapshot(), { file: grown.file, status: 'gate', manual: false });
  assert.equal(grown.calls.length, 1, 'the already in-flight read is the only one; no new read starts');
  grown.pending[0].resolve();
  await flush();
  assert.deepEqual(success.getSnapshot(), { file: grown.file, status: 'gate', manual: false }, 'a late success is discarded after crossing the gate');
  assert.equal(grown.calls.length, 1);
  assert.equal(grown.maxInFlight, 1);
  success.stop();

  // Late rejection after the over-limit event must not surface as an error.
  const grownReject = createHostFile(1024);
  grownReject.setHold(true);
  const failure = new WebPdfController(grownReject.file);
  failure.start();
  grownReject.externalWrite(OVER);
  grownReject.pending[0].reject(new Error('transport failed after file grew'));
  await flush();
  assert.deepEqual(failure.getSnapshot(), { file: grownReject.file, status: 'gate', manual: false });
  assert.equal(grownReject.calls.length, 1);
  failure.stop();

  // Defence in depth: even a size change observed only when the URL resolves cannot publish a huge preview.
  const silentGrow = createHostFile(1024);
  silentGrow.setHold(true);
  const silent = new WebPdfController(silentGrow.file);
  silent.start();
  assert.equal(silentGrow.calls.length, 1);
  silentGrow.setStatSilently(OVER + 7); // no watch event; only the public getter reflects the new stat
  silentGrow.pending[0].resolve();
  await flush();
  assert.deepEqual(silent.getSnapshot(), { file: silentGrow.file, status: 'gate', manual: false }, 'resolution re-checks the latest public file.size before publishing');
  assert.equal(silentGrow.calls.length, 1);
  silent.stop();
});

test('R108 M1: stop (unmount or retarget) makes late URL successes and rejections inert and starts no trailing read', async () => {
  for (const outcome of ['resolve', 'reject']) {
    const host = createHostFile(1024);
    host.setHold(true);
    const controller = new WebPdfController(host.file);
    const notifications = [];
    controller.subscribe(() => notifications.push(controller.getSnapshot().status));
    controller.start();
    assert.equal(controller.getSnapshot().status, 'loading');
    assert.equal(host.calls.length, 1);
    notifications.length = 0;
    controller.stop();
    if (outcome === 'resolve') host.pending[0].resolve();
    else host.pending[0].reject(new Error('late failure after unmount'));
    await flush();
    assert.deepEqual(notifications, [], `${outcome}: a late settlement after stop notifies nobody`);
    assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: false }, `${outcome}: late result cannot mutate the stopped controller`);
    assert.equal(host.calls.length, 1, `${outcome}: no extra or trailing read is started after stop`);
    assert.equal(host.maxInFlight, 1);
  }
});

test('R108 R2: re-start after stop while the abandoned URL call is still pending never overlaps a second file.url(); it reads serially after settlement', async () => {
  const host = createHostFile(1024);
  host.setHold(true);
  const controller = new WebPdfController(host.file);
  controller.start();
  assert.equal(host.calls.length, 1);
  controller.stop();
  controller.start(); // same controller restarted (e.g. StrictMode effect re-run) while call 1 is still pending
  host.setHold(false);
  host.pending[0].resolve();
  await flush();
  const final = controller.getSnapshot();
  const result = { maxInFlight: host.maxInFlight, calls: host.calls.length, final, currentUrl: host.currentUrl, finalLive: host.isLive(final.status === 'ready' ? final.url : null) };
  for (const waiter of [...host.pending]) waiter.resolve();
  await flush();
  assert.ok(host.maxInFlight === 1 && host.calls.length === 2 && final.status === 'ready' && host.isLive(final.url),
    `restart must not overlap a new file.url() with the still-pending abandoned call: ${JSON.stringify(result)}`);
  assert.equal(host.calls.length, 2, 'the abandoned settlement releases the lock, then one fresh read starts serially');
  assert.equal(final.status, 'ready');
  assert.equal(final.url, 'blob:call-1', 'the fresh file.url() invocation reuses the host slot the abandoned call installed for the unchanged revision');
  assert.equal(host.calls[1].cached, true);
  assert.equal(host.isLive(final.url), true);
  controller.stop();
});

test('R108 M1: deleted watch or PluginFileDeletedError reports deletion once and invalidates in-flight reads', async () => {
  const watched = createHostFile(1024);
  watched.setHold(true);
  let watchedDeletes = 0;
  const watcher = new WebPdfController(watched.file, { onDeleted: () => { watchedDeletes += 1; } });
  watcher.start();
  watched.externalDelete();
  assert.deepEqual(watcher.getSnapshot(), { file: watched.file, status: 'deleted', manual: false });
  assert.equal(watchedDeletes, 1);
  watched.pending[0].resolve();
  await flush();
  assert.deepEqual(watcher.getSnapshot(), { file: watched.file, status: 'deleted', manual: false });
  assert.equal(watchedDeletes, 1, 'late success after deletion does not report deletion again');
  assert.equal(watched.calls.length, 1);
  watcher.stop();

  const errored = createHostFile(1024);
  errored.setHold(true);
  let erroredDeletes = 0;
  const reader = new WebPdfController(errored.file, { onDeleted: () => { erroredDeletes += 1; } });
  reader.start();
  errored.pending[0].reject(deletedError());
  await flush();
  assert.deepEqual(reader.getSnapshot(), { file: errored.file, status: 'deleted', manual: false });
  assert.equal(erroredDeletes, 1);
  reader.stop();
});

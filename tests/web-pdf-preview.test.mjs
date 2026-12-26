/**
 * R108 / M1 + R2 (240-P-r2): determinism tests for the plugin-owned web PDF controller.
 *
 * The fake host below mirrors the installed Paseo 0.22.4 renderer FileHandle (pane bundle
 * module 6176), including the parts the earlier unfaithful double omitted:
 *  - `file.size` is a getter over the public `this.stat`; an external write replaces
 *    `latest`/`stat` BEFORE watchers are notified;
 *  - `file.url()` is asynchronous and reads/mints one snapshot captured when the read starts;
 *    when it settles, `readContents()` UNCONDITIONALLY `adopt(B)`s that snapshot, rolling the
 *    public `stat` back to the older revision even if newer C already arrived;
 *  - `url()` returns the cached `currentUrl` URL without reading whenever the slot key equals
 *    the current public stat key (the rolled-back B), and `createUrl()` unconditionally
 *    releases whichever URL is current when its own read finishes;
 *  - the public `readBytes()` re-reads the LATEST disk snapshot and `adopt()`s it, which is the
 *    only public way a panel can make the real host refresh its rolled-back stat;
 *  - `readText/readBytes/write*` are the only other public members. The internal class's
 *    `retry()` is NOT exposed on `file`; the plugin must never reach into private fields.
 * `maxInFlight`, `isLive(url)` and the per-call log expose the host contract to assertions.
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
  /** The latest disk snapshot the host has received (real FileHandle.latest). */
  let latest = { size: initialSize, revision: 0 };
  /** Real FileHandle.base, updated by adopt(); writes use it, tests only need it adopted. */
  let base = { size: initialSize, revision: 0 };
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
  let nextUrlError = null;
  let readBytesCalls = 0;
  const modifiedAtOf = (revision) => `2026-12-25T00:00:0${revision}Z`;
  const snapshotOfLatest = () => ({ size: latest.size, modifiedAt: modifiedAtOf(latest.revision), revision: latest.revision });
  const keyOf = (snapshot) => snapshot.revision ?? `${snapshot.size}:${snapshot.modifiedAt}`;
  /** Real FileHandle.adopt(t): always replaces base, and rolls the public stat back/forward when keys differ. */
  const adopt = (snapshot) => {
    base = { size: snapshot.size, modifiedAt: snapshot.modifiedAt, revision: snapshot.revision };
    if (keyOf(stat) !== keyOf(snapshot)) stat = { ...stat, ...base };
  };
  const file = {
    path: '/w/doc.pdf',
    name: 'doc.pdf',
    extension: 'pdf',
    get size() { return stat.size; },
    get modifiedAt() { return modifiedAtOf(stat.revision); },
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
      if (nextUrlError) {
        const error = nextUrlError;
        nextUrlError = null;
        invocation.settled = true;
        invocation.rejected = error;
        return Promise.reject(error);
      }
      // FileHandle.url(): reuse the single slot when it is for the current public stat key.
      if (currentUrl && currentUrl.key === keyOf(stat)) {
        invocation.cached = true;
        invocation.url = currentUrl.url;
        invocation.settled = true;
        return Promise.resolve(currentUrl.url);
      }
      // readContents(): session.read returns the disk snapshot this read was started against.
      const snapshot = snapshotOfLatest();
      activeInFlight += 1;
      maxInFlight = Math.max(maxInFlight, activeInFlight);
      // Modelled FileHandle.createUrl(): after awaiting the transfer/cache mint it adopts its
      // own (possibly older) snapshot, installs its URL slot and unconditionally releases
      // whatever is current (no ownership check).
      const commit = () => {
        adopt(snapshot);
        const n = keyOf(snapshot);
        // createUrl() reuses a slot whose key already equals the snapshot it just read.
        if (currentUrl && currentUrl.key === n) {
          invocation.cached = true;
          invocation.url = currentUrl.url;
          invocation.settled = true;
          return currentUrl.url;
        }
        const previous = currentUrl;
        if (previous) {
          previous.live = false;
          revokedUrls.push(previous.url);
        }
        currentUrl = { key: n, url: invocation.url, callId: id, live: true };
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
          snapshot,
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
    async readBytes() {
      if (deleted) throw deletedError();
      readBytesCalls += 1;
      // readContents() -> await session.read(target) -> adopt(t) -> t.bytes. A public re-read
      // always observes the LATEST disk snapshot, and adopt() advances the public stat to it.
      adopt(snapshotOfLatest());
      return new Uint8Array();
    },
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
    failNextUrl(error = new Error('Transport not connected')) { nextUrlError = error; },
    get readBytesCalls() { return readBytesCalls; },
    /** External write: FileHandle.receive updates this.stat before emit({type:"changed"}). */
    externalWrite(nextSize) {
      latest = { size: nextSize, revision: latest.revision + 1 };
      stat = { size: latest.size, revision: latest.revision };
      for (const watcher of [...watchers]) watcher({ type: 'changed' });
    },
    /**
     * A silent newer disk snapshot: no watch event is delivered, but the pending host read
     * returns this newer snapshot when it settles (adopt advances the public stat).
     */
    setStatSilently(nextSize) {
      latest = { size: nextSize, revision: latest.revision + 1 };
      stat = { size: latest.size, revision: latest.revision };
      for (const waiter of pending) {
        waiter.snapshot.size = latest.size;
        waiter.snapshot.revision = latest.revision;
        waiter.snapshot.modifiedAt = modifiedAtOf(latest.revision);
      }
    },
    /** Host confirms deletion, then emits the deleted event. */
    externalDelete() {
      deleted = true;
      for (const watcher of [...watchers]) watcher({ type: 'deleted' });
    },
    get stat() { return { ...stat }; },
    get latest() { return { ...latest }; },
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

test('R135 MFO-1 T1: faithful adopt rollback B→C stays single-flight, never publishes the discarded B URL, and explicit retry shows C', async () => {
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
  // Let the slow B call finish. The real host adopts B and rolls its public stat back to B.
  host.pending[0].resolve();
  await flush();
  const stale = controller.getSnapshot();
  const staleResult = {
    maxInFlight: host.maxInFlight,
    calls: host.calls.map((call) => call.revision),
    cached: host.calls.map((call) => call.cached),
    stat: host.stat,
    final: stale,
    currentUrl: host.currentUrl,
    revokedUrls: host.revokedUrls,
    knownSize: knownSizeOf(controller, host),
  };
  // RED on 85a72f2b: the old controller publishes {status:'ready', url:'blob:call-2'} — the rolled-back B.
  assert.ok(
    host.maxInFlight === 1
    && stale.status === 'error'
    && stale.manual === false
    && stale.url === undefined
    && host.calls.length === 3
    && JSON.stringify(host.calls.map((call) => call.revision)) === JSON.stringify([0, 1, 1])
    && host.calls[2].cached === true
    && host.stat.size === 2048 && host.stat.revision === 1
    && knownSizeOf(controller, host) === 3072
    && host.revokedUrls.includes('blob:call-1')
    && host.currentUrl === 'blob:call-2',
    `T1 requires maxInFlight=1, one cached trailing read that is refused, a fail-closed error and the observed latest size 3072: ${JSON.stringify(staleResult)}`,
  );
  assert.match(String(stale.error?.message), /文件已更新/, 'the stale-cache error explains that the file changed');
  assert.match(String(stale.error?.message), /重试/, 'the stale-cache error is recoverable via retry');
  // The discarded slow B URL was never published as ready.
  assert.equal(stale.url, undefined);
  // Explicit user retry: only public readBytes() forces the real host to adopt the newest disk
  // snapshot; url() must then mint a fresh C URL instead of the cached B one.
  controller.retry();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: false });
  await flush();
  const final = controller.getSnapshot();
  const result = {
    maxInFlight: host.maxInFlight,
    calls: host.calls.map((call) => call.revision),
    cached: host.calls.map((call) => call.cached),
    stat: host.stat,
    final,
    currentUrl: host.currentUrl,
    finalLive: host.isLive(final.status === 'ready' ? final.url : null),
    revokedUrls: host.revokedUrls,
  };
  assert.ok(
    host.maxInFlight === 1
    && final.status === 'ready'
    && final.manual === false
    && final.url === 'blob:call-4'
    && host.stat.size === 3072 && host.stat.revision === 2
    && host.isLive(final.url)
    && host.currentUrl === final.url
    && JSON.stringify(host.revokedUrls) === JSON.stringify(['blob:call-1', 'blob:call-2']),
    `retry must force a public re-read and publish the live latest C URL: ${JSON.stringify(result)}`,
  );
  assert.equal(host.calls.length, 4);
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 1, 1, 2], 'initial A, slow B, cached old B refused, fresh C after retry');
  assert.deepEqual(host.calls.map((call) => call.cached), [false, false, true, false]);
  assert.equal(knownSizeOf(controller, host), 3072);
  controller.stop();
});

test('R135 MFO-1: coalesced saves during one in-flight read fail closed on the cached old URL and recover the latest revision on retry', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  host.setHold(true);
  host.externalWrite(2048); // revision 1 starts the single in-flight read
  assert.equal(host.calls.length, 2);
  host.externalWrite(3072); // revision 2 while in flight: pending only
  host.externalWrite(4096); // revision 3 while in flight: still pending only, no concurrent calls
  host.setHold(false); // the coalesced trailing read settles immediately once started
  host.pending[0].resolve();
  await flush();
  const stale = controller.getSnapshot();
  const staleResult = { maxInFlight: host.maxInFlight, callRevisions: host.calls.map((call) => call.revision), cached: host.calls.map((call) => call.cached), final: stale, currentUrl: host.currentUrl, knownSize: knownSizeOf(controller, host), revokedUrls: host.revokedUrls };
  for (const waiter of [...host.pending]) waiter.resolve();
  await flush();
  // RED on 85a72f2b: old controller publishes blob:call-2 (the rolled-back B) as ready.
  assert.ok(host.maxInFlight === 1 && stale.status === 'error' && stale.manual === false && stale.url === undefined,
    `coalescing must fail closed instead of publishing the cached B URL: ${JSON.stringify(staleResult)}`);
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 1, 1], 'only one trailing call is allowed and the real host answers it from its rolled-back cache');
  assert.deepEqual(host.calls.map((call) => call.cached), [false, false, true]);
  assert.equal(knownSizeOf(controller, host), 4096, 'the newest observed revision D is 4096 bytes even though the host stat rolled back to B');
  controller.retry();
  await flush();
  const final = controller.getSnapshot();
  const result = { maxInFlight: host.maxInFlight, callRevisions: host.calls.map((call) => call.revision), cached: host.calls.map((call) => call.cached), final, currentUrl: host.currentUrl, finalLive: host.isLive(final.status === 'ready' ? final.url : null), revokedUrls: host.revokedUrls };
  assert.ok(host.maxInFlight === 1 && final.status === 'ready' && host.isLive(final.url) && JSON.stringify(host.calls.map((call) => call.revision)) === JSON.stringify([0, 1, 1, 3]),
    `retry after coalescing requires maxInFlight=1, reads [0,1,1,3] and a live latest D URL: ${JSON.stringify(result)}`);
  assert.equal(host.calls.length, 4);
  assert.deepEqual(final, { file: host.file, status: 'ready', manual: false, url: 'blob:call-4' });
  assert.equal(host.isLive(final.url), true);
  assert.equal(host.stat.size, 4096);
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

test('R135 MFO-1 T3: in-flight read that grew past the limit then shrank fails closed on the rolled-back cached URL; retry shows the latest small revision', async () => {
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
  host.pending[host.pending.length - 1].resolve();
  await flush();
  for (const waiter of [...host.pending]) waiter.resolve();
  await flush();
  const stale = controller.getSnapshot();
  const staleResult = {
    maxInFlight: host.maxInFlight,
    callRevisions: host.calls.map((call) => call.revision),
    cached: host.calls.map((call) => call.cached),
    stat: host.stat,
    final: stale,
    currentUrl: host.currentUrl,
    revokedUrls: host.revokedUrls,
  };
  // RED on 85a72f2b: old controller publishes blob:call-1 (rolled-back revision 0) as ready.
  assert.ok(host.maxInFlight === 1 && stale.status === 'error' && stale.manual === false && stale.url === undefined,
    `T3 must fail closed instead of publishing the rolled-back revision-0 URL: ${JSON.stringify(staleResult)}`);
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 0], 'the initial small read and one cached trailing call returned the rolled-back old URL; over-limit revision 1 is NEVER read');
  assert.deepEqual(host.calls.map((call) => call.cached), [false, true]);
  assert.equal(host.stat.revision, 0, 'real adopt(B) rolled the host stat back to the first read');
  assert.equal(knownSizeOf(controller, host), 2048, 'the panel still knows the newest observed small size');
  controller.retry();
  await flush();
  const final = controller.getSnapshot();
  const result = {
    maxInFlight: host.maxInFlight,
    callRevisions: host.calls.map((call) => call.revision),
    cached: host.calls.map((call) => call.cached),
    stat: host.stat,
    final,
    currentUrl: host.currentUrl,
    finalLive: host.isLive(final.status === 'ready' ? final.url : null),
    revokedUrls: host.revokedUrls,
  };
  assert.ok(host.maxInFlight === 1 && final.status === 'ready' && host.isLive(final.url),
    `T3 retry requires maxInFlight=1 and a live final URL: ${JSON.stringify(result)}`);
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 0, 2], 'after the cached old URL is refused, retry reads only the latest small revision; NEVER revision 1 (over-limit)');
  assert.deepEqual(host.calls.map((call) => call.cached), [false, true, false]);
  assert.equal(host.calls.length, 3);
  assert.equal(final.url, 'blob:call-3');
  assert.equal(final.manual, false);
  assert.equal(host.currentUrl, final.url);
  assert.equal(host.stat.revision, 2);
  assert.equal(host.stat.size, 2048);
  assert.deepEqual(host.revokedUrls, ['blob:call-1'], 'the old never-displayed initial URL was released by the fresh retry URL; the final URL is live');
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

const knownSizeOf = (controller, host) =>
  typeof controller.getKnownSize === 'function' ? controller.getKnownSize() : host.file.size;

test('R135 MFO-1: a rolled-back host stat never regresses the gate/confirmation size and explicit approval refreshes via public readBytes()', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().status, 'ready');
  // Slow under-limit read B is in flight when the saved file jumps over the auto-preview limit.
  host.setHold(true);
  host.externalWrite(2048);
  assert.equal(host.calls.length, 2, 'B starts the single in-flight read');
  host.setHold(false);
  host.externalWrite(OVER);
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false }, 'over-limit C closes the gate synchronously with zero new reads');
  assert.equal(host.calls.length, 2);
  // Slow B settles: the real host adopts B and rolls its public stat back from C (OVER) to B (2048).
  host.pending[0].resolve();
  await flush();
  assert.deepEqual(host.stat, { size: 2048, revision: 1, modifiedAt: '2026-12-25T00:00:01Z' }, 'the faithful host rolled public stat back to B');
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false }, 'the gate survives the rollback and never shows B');
  assert.equal(host.calls.length, 2, 'no automatic trailing read is made for the gated over-limit file');
  // RED on 85a72f2b: no getKnownSize() and the host getter/file label show the rolled-back B size.
  assert.equal(knownSizeOf(controller, host), OVER, 'the gate size uses the newest observed over-limit size, not the rolled-back 2048');
  assert.match(String(controller.getSnapshot().error ?? ''), /^$/, 'the gate is not an error state');
  // Explicit approval is the only path allowed to read a large PDF. Because the host cache is
  // known to be rolled back, the controller first calls public readBytes() (which re-adopts C)
  // and then url() mints a fresh C URL instead of returning cached blob:B.
  controller.approve();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: true });
  await flush();
  const final = controller.getSnapshot();
  assert.deepEqual(final, { file: host.file, status: 'ready', manual: true, url: 'blob:call-3' });
  assert.deepEqual(host.stat, { size: OVER, revision: 2, modifiedAt: '2026-12-25T00:00:02Z' }, 'public readBytes() let the host adopt the newest C snapshot');
  assert.equal(host.readBytesCalls, 1);
  assert.equal(host.maxInFlight, 1);
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 1, 2]);
  assert.deepEqual(host.calls.map((call) => call.cached), [false, false, false]);
  assert.equal(host.isLive(final.url), true);
  assert.ok(!host.revokedUrls.includes(final.url));
  assert.equal(knownSizeOf(controller, host), OVER);
  controller.stop();
});

test('R135 MFO-1: a host that keeps returning the discarded old URL stays fail-closed on retry until its public re-read returns newer content', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  host.setHold(true);
  host.externalWrite(2048);
  assert.equal(host.calls.length, 2);
  host.setHold(false);
  host.externalWrite(3072);
  host.pending[0].resolve();
  await flush();
  const stale = controller.getSnapshot();
  assert.equal(stale.status, 'error');
  assert.equal(stale.url, undefined);
  assert.equal(host.currentUrl, 'blob:call-2');
  // Simulate a host whose explicit public read still cannot advance past the rolled-back cache:
  // readBytes() is a no-op returning bytes, and url() therefore keeps returning blob:call-2.
  const realReadBytes = host.file.readBytes;
  host.file.readBytes = async () => new Uint8Array();
  // First explicit retry still receives the same discarded URL: it must stay fail-closed.
  controller.retry();
  assert.equal(controller.getSnapshot().status, 'loading');
  await flush();
  const stillStale = controller.getSnapshot();
  assert.equal(stillStale.status, 'error', 'the same discarded URL must never be published as ready');
  assert.equal(stillStale.url, undefined);
  assert.match(String(stillStale.error?.message), /文件已更新/);
  assert.match(String(stillStale.error?.message), /重试/);
  assert.equal(host.currentUrl, 'blob:call-2', 'the host never produced a newer URL, so none can be shown');
  assert.ok(host.calls.slice(2).every((call) => call.cached === true), 'every retry call was answered from the stale host cache');
  // Once the public re-read really advances the host (as the real 0.22.4 readBytes does),
  // a further retry publishes the fresh live URL.
  host.file.readBytes = realReadBytes;
  controller.retry();
  await flush();
  const recovered = controller.getSnapshot();
  assert.equal(recovered.status, 'ready');
  assert.equal(recovered.manual, false);
  assert.equal(recovered.url, 'blob:call-5');
  assert.equal(host.isLive(recovered.url), true);
  assert.equal(host.stat.size, 3072);
  controller.stop();
});

test('R135 MFO-2: automatic web PDF error retries with one fresh read and no extra readBytes', async () => {
  const host = createHostFile(1024);
  host.failNextUrl(new Error('Transport not connected'));
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  const failed = controller.getSnapshot();
  assert.equal(failed.status, 'error');
  assert.equal(failed.manual, false);
  assert.equal(String(failed.error?.message), 'Transport not connected');
  assert.equal(host.calls.length, 1);
  assert.equal(host.readBytesCalls, 0);
  controller.retry();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: false });
  await flush();
  const ready = controller.getSnapshot();
  assert.deepEqual(ready, { file: host.file, status: 'ready', manual: false, url: 'blob:call-2' });
  assert.equal(host.calls.length, 2);
  assert.equal(host.calls[1].cached, false);
  assert.equal(host.maxInFlight, 1);
  assert.equal(host.readBytesCalls, 0, 'an ordinary retry only calls url() again; the readBytes recovery path is reserved for a stale cache');
  assert.equal(host.isLive(ready.url), true);
  // retry() is inert outside the error state.
  controller.retry();
  await flush();
  assert.deepEqual(controller.getSnapshot(), ready);
  assert.equal(host.calls.length, 2);
  controller.stop();
  controller.retry();
  assert.equal(controller.getSnapshot().status, 'ready', 'a stopped controller ignores retry');
});

test('R135 MFO-2: manually approved large PDF error retries directly to ready without closing first', async () => {
  const host = createHostFile(OVER);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  host.failNextUrl(new Error('Timeout waiting for message (60000ms)'));
  controller.approve();
  await flush();
  const failed = controller.getSnapshot();
  assert.equal(failed.status, 'error');
  assert.equal(failed.manual, true, 'the manual approval is remembered by the error state');
  assert.equal(String(failed.error?.message), 'Timeout waiting for message (60000ms)');
  assert.equal(host.calls.length, 1);
  assert.equal(host.readBytesCalls, 0);
  // One retry click re-reads manually; no close() to gate, no approve() second click.
  controller.retry();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: true });
  await flush();
  const ready = controller.getSnapshot();
  assert.deepEqual(ready, { file: host.file, status: 'ready', manual: true, url: 'blob:call-2' });
  assert.equal(host.calls.length, 2);
  assert.equal(host.maxInFlight, 1);
  assert.equal(host.readBytesCalls, 0);
  assert.equal(host.isLive(ready.url), true);
  // Existing close/approve semantics remain intact after a recovered manual preview.
  controller.close();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(host.calls.length, 2, 'closing never reads');
  controller.stop();
});

test('R135 MFO-2: an automatic retry that observes a silently over-limit size returns to the gate with zero new reads', async () => {
  const host = createHostFile(1024);
  host.failNextUrl(new Error('File unavailable.'));
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().status, 'error');
  assert.equal(host.calls.length, 1);
  host.setStatSilently(OVER);
  controller.retry();
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false }, 'the fresh over-limit size gates without reading');
  assert.equal(host.calls.length, 1);
  assert.equal(host.readBytesCalls, 0);
  controller.stop();
});

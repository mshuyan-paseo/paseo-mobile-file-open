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

function createHostFile(initialSize, initialBytes) {
  const modifiedAtOf = (revision) => `2026-12-25T00:00:0${revision}Z`;
  const initialModifiedAt = modifiedAtOf(0);
  let stat = { size: initialSize, revision: 0, modifiedAt: initialModifiedAt };
  /** The latest disk snapshot the host has received (real FileHandle.latest). */
  let latest = { size: initialSize, revision: 0, modifiedAt: initialModifiedAt };
  /** Real FileHandle.base, updated by adopt(); writes use it, tests only need it adopted. */
  let base = { size: initialSize, revision: 0, modifiedAt: initialModifiedAt };
  let latestBytes = initialBytes
    ? new Uint8Array(initialBytes)
    : new TextEncoder().encode('%PDF-1.4\n% R135 host default bytes\n%%EOF');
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
  const snapshotOfLatest = () => ({ size: latest.size, modifiedAt: latest.modifiedAt, revision: latest.revision });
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
    get modifiedAt() { return stat.modifiedAt; },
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
      return new Uint8Array(latestBytes);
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
    /**
     * External write: FileHandle.receive updates this.stat before emit({type:"changed"}).
     * Optional bytes and `sameModifiedAt` model saves whose content changed while the public
     * size + mtime stayed identical.
     */
    externalWrite(nextSize, nextBytes, options = {}) {
      if (nextBytes) latestBytes = new Uint8Array(nextBytes);
      const revision = latest.revision + 1;
      const modifiedAt = options.sameModifiedAt ? latest.modifiedAt : modifiedAtOf(revision);
      latest = { size: nextSize, revision, modifiedAt };
      stat = { ...latest };
      for (const watcher of [...watchers]) watcher({ type: 'changed' });
    },
    /**
     * A silent newer disk snapshot: no watch event is delivered, but the pending host read
     * returns this newer snapshot when it settles (adopt advances the public stat).
     */
    setStatSilently(nextSize) {
      const revision = latest.revision + 1;
      const modifiedAt = modifiedAtOf(revision);
      latest = { size: nextSize, revision, modifiedAt };
      stat = { ...latest };
      for (const waiter of pending) {
        waiter.snapshot.size = latest.size;
        waiter.snapshot.revision = revision;
        waiter.snapshot.modifiedAt = modifiedAt;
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
  // Explicit user retry: ONE public readBytes() forces the real host to adopt the newest disk
  // snapshot. Those bytes become the preview directly as a plugin-owned local Blob URL; url()
  // is never called a second time (R135-REV-01).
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
    revokedUrls: host.revokedUrls,
  };
  assert.ok(
    host.maxInFlight === 1
    && final.status === 'ready'
    && final.manual === false
    && final.url.startsWith('blob:')
    && final.url !== 'blob:call-2' && final.url !== host.currentUrl
    && host.stat.size === 3072 && host.stat.revision === 2
    && host.readBytesCalls === 1
    && host.calls.length === 3
    && host.currentUrl === 'blob:call-2'
    && JSON.stringify(host.revokedUrls) === JSON.stringify(['blob:call-1']),
    `retry must consume ONE public readBytes as a local Blob URL showing latest C, never calling url() again: ${JSON.stringify(result)}`,
  );
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 1, 1], 'no fourth host url() call: retry used readBytes only');
  assert.deepEqual(host.calls.map((call) => call.cached), [false, false, true]);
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
  const result = { maxInFlight: host.maxInFlight, callRevisions: host.calls.map((call) => call.revision), cached: host.calls.map((call) => call.cached), final, currentUrl: host.currentUrl, readBytesCalls: host.readBytesCalls, revokedUrls: host.revokedUrls };
  assert.ok(host.maxInFlight === 1 && final.status === 'ready' && final.url.startsWith('blob:') && final.url !== host.currentUrl && JSON.stringify(host.calls.map((call) => call.revision)) === JSON.stringify([0, 1, 1]),
    `retry after coalescing requires maxInFlight=1, host url calls [0,1,1] and a fresh local latest D Blob URL from one readBytes: ${JSON.stringify(result)}`);
  assert.equal(host.calls.length, 3, 'the successful retry used ONE public readBytes() and no additional host url()');
  assert.equal(final.manual, false);
  assert.equal(final.url.startsWith('blob:'), true);
  assert.notEqual(final.url, 'blob:call-2');
  assert.equal(host.readBytesCalls, 1);
  assert.equal(host.stat.size, 4096);
  assert.equal(host.stat.revision, 3);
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
    revokedUrls: host.revokedUrls,
  };
  assert.ok(host.maxInFlight === 1 && final.status === 'ready' && final.url.startsWith('blob:') && final.url !== host.currentUrl,
    `T3 retry requires maxInFlight=1 and a fresh local Blob URL for the latest small revision: ${JSON.stringify(result)}`);
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 0], 'retry uses ONE public readBytes(), never host url() and NEVER over-limit revision 1');
  assert.deepEqual(host.calls.map((call) => call.cached), [false, true]);
  assert.equal(host.calls.length, 2);
  assert.equal(host.readBytesCalls, 1);
  assert.notEqual(final.url, 'blob:call-1');
  assert.equal(final.manual, false);
  assert.equal(host.currentUrl, 'blob:call-1');
  assert.equal(host.stat.revision, 2);
  assert.equal(host.stat.size, 2048);
  assert.deepEqual(host.revokedUrls, [], 'no fresh host URL was minted (and none released); the displayed URL is plugin-owned local');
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
  // known to be rolled back, the controller performs ONE public readBytes() (which re-adopts C)
  // and serves those bytes directly as a plugin-owned local Blob URL — never url() afterwards.
  controller.approve();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'loading', manual: true });
  await flush();
  const final = controller.getSnapshot();
  assert.equal(final.status, 'ready');
  assert.equal(final.manual, true);
  assert.equal(final.url.startsWith('blob:'), true);
  assert.notEqual(final.url, 'blob:call-2', 'never display the rolled-back cached host B URL');
  assert.notEqual(final.url, 'blob:call-3');
  assert.deepEqual(host.stat, { size: OVER, revision: 2, modifiedAt: '2026-12-25T00:00:02Z' }, 'public readBytes() let the host adopt the newest C snapshot');
  assert.equal(host.readBytesCalls, 1);
  assert.equal(host.maxInFlight, 1);
  assert.equal(host.calls.length, 2, 'no third host url() call: approval recovery used readBytes only');
  assert.deepEqual(host.calls.map((call) => call.revision), [0, 1]);
  assert.deepEqual(host.calls.map((call) => call.cached), [false, false]);
  assert.equal(host.currentUrl, 'blob:call-2', 'the host slot still holds rolled-back B; the displayed URL is plugin-owned local');
  assert.notEqual(final.url, host.currentUrl);
  assert.ok(!host.revokedUrls.includes(final.url));
  assert.equal(knownSizeOf(controller, host), OVER);
  controller.stop();
});

test('R135-REV-01: stale recovery never consults the discarded host cache URL; a failing public readBytes keeps the recoverable error and a later success publishes local bytes', async () => {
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
  assert.equal(host.calls.length, 3, 'initial A, slow B and the refused cached trailing call');
  // Public readBytes() itself fails (transport error). Recovery must NOT fall back to the cached
  // host url() marked blob:call-2; it stays in a recoverable error state.
  const realReadBytes = host.file.readBytes;
  let failedReadAttempts = 0;
  host.file.readBytes = async () => { failedReadAttempts += 1; throw new Error('Transport not connected'); };
  controller.retry();
  assert.equal(controller.getSnapshot().status, 'loading');
  await flush();
  const stillStale = controller.getSnapshot();
  assert.equal(stillStale.status, 'error', 'a failed public read keeps the recoverable error state');
  assert.equal(stillStale.url, undefined);
  assert.equal(String(stillStale.error?.message), 'Transport not connected');
  assert.equal(failedReadAttempts, 1);
  assert.equal(host.calls.length, 3, 'stale retry never calls the cached host url() again, not even after a failed readBytes');
  assert.equal(host.currentUrl, 'blob:call-2', 'the old host cached URL is still never displayed');
  assert.equal(host.pending.length, 0);
  // Once public readBytes() succeeds it is the ONLY whole-file transfer: its bytes become the
  // local Blob preview and host url() is still never called.
  host.file.readBytes = realReadBytes;
  controller.retry();
  await flush();
  const recovered = controller.getSnapshot();
  assert.equal(recovered.status, 'ready');
  assert.equal(recovered.manual, false);
  assert.equal(recovered.url.startsWith('blob:'), true);
  assert.notEqual(recovered.url, 'blob:call-2');
  assert.notEqual(recovered.url, host.currentUrl);
  assert.equal(host.calls.length, 3, 'recovery made zero additional host url() calls');
  assert.equal(host.readBytesCalls, 1, 'exactly one successful public readBytes transfer');
  assert.equal(host.stat.size, 3072);
  assert.equal(host.stat.revision, 2);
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

// ---------------------------------------------------------------------------
// R135 r2 (242-MFO-r135-rev): REV-01 single-read local Blob recovery, REV-02 cross-remount
// lease serialization, and REV-05 same-size/same-mtime regression coverage.
// ---------------------------------------------------------------------------

/** Track every plugin-owned Blob URL created/revoked; clean up any leaked URL after the test. */
async function withBlobUrlSpy(run) {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const created = [];
  const revoked = [];
  URL.createObjectURL = function createObjectURLSpy(blob) {
    const url = originalCreate.call(URL, blob);
    created.push({ url, blob });
    return url;
  };
  URL.revokeObjectURL = function revokeObjectURLSpy(url) {
    revoked.push(url);
    return originalRevoke.call(URL, url);
  };
  const spy = {
    created,
    revoked,
    isRevoked: (url) => revoked.includes(url),
  };
  try {
    return await run(spy);
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    // Best-effort cleanup for URLs a failing/old implementation never revoked.
    for (const entry of created) {
      if (!revoked.includes(entry.url)) {
        try { originalRevoke.call(URL, entry.url); } catch { /* best effort */ }
      }
    }
  }
}

test('R135-REV-01: 32 MiB stale-gate recovery consumes ONE public readBytes into a plugin-owned local Blob URL and never calls file.url() again', async () => {
  const SIZE_32_MIB = 32 * 1024 * 1024;
  const enc = new TextEncoder();
  const marker = 'R135-REV-01 32MiB latest C revision';
  const bytesB = enc.encode('%PDF-1.4\n% R135-REV-01 slow B revision\n%%EOF');
  const bytesC = new Uint8Array(SIZE_32_MIB);
  bytesC.set(enc.encode(`%PDF-1.4\n% ${marker}\n`), 0);
  const tail = enc.encode('\n%%EOF\n');
  bytesC.set(tail, SIZE_32_MIB - tail.length);
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.equal(host.calls.length, 1, 'initial small A used one host url()');
  // Slow small B read starts while C (32 MiB, over the 20 MB auto limit) is saved.
  host.setHold(true);
  host.externalWrite(2048, bytesB);
  assert.equal(host.calls.length, 2);
  host.setHold(false);
  host.externalWrite(SIZE_32_MIB, bytesC);
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(host.calls.length, 2, 'over-limit C adds zero reads');
  host.pending[0].resolve();
  await flush();
  assert.equal(host.stat.size, 2048, 'real adopt(B) rolled the public stat back to the old small B');
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  assert.equal(knownSizeOf(controller, host), SIZE_32_MIB, 'the gate still knows the newest observed 32 MiB C');

  await withBlobUrlSpy(async (spy) => {
    const hostUrlCallsBeforeRecovery = host.calls.length;
    const readBytesBeforeRecovery = host.readBytesCalls;
    // Explicit user approval is the only way an over-limit file may be read. A stale-cache
    // recovery must consume that one readBytes() transfer directly as a local Blob URL.
    controller.approve();
    await flush();
    const final = controller.getSnapshot();
    const hostReadsDelta = host.readBytesCalls - readBytesBeforeRecovery;
    const hostUrlDelta = host.calls.length - hostUrlCallsBeforeRecovery;
    // RED on b0d95db: approve() did readBytes()+url() => hostUrlDelta=1 and no local Blob URL.
    assert.equal(hostReadsDelta, 1, 'recovery performs exactly one public readBytes() transfer');
    assert.equal(hostUrlDelta, 0, 'recovery must NOT call file.url() a second time (no whole-file re-transfer)');
    assert.equal(host.calls.length, 2, 'the host still only has the initial A and slow B url() calls');
    assert.equal(final.status, 'ready');
    assert.equal(final.manual, true);
    assert.ok(final.url.startsWith('blob:'), `the displayed URL is a Blob URL: ${final.url}`);
    assert.notEqual(final.url, 'blob:call-2', 'never the discarded cached host B URL');
    assert.equal(spy.created.length, 1, 'exactly one plugin-owned local Blob URL was minted from those bytes');
    assert.equal(spy.created[0].url, final.url);
    assert.equal(spy.created[0].blob.type, 'application/pdf');
    assert.equal(spy.created[0].blob.size, SIZE_32_MIB, 'the full 32 MiB readBytes payload is shown, not discarded');
    assert.equal(spy.isRevoked(final.url), false, 'the displayed local URL is live');
    const shown = new Uint8Array(await spy.created[0].blob.arrayBuffer());
    assert.equal(shown.byteLength, SIZE_32_MIB);
    assert.ok(new TextDecoder().decode(shown.subarray(0, 96)).includes(marker), 'the new content is the latest C revision');
    assert.equal(new TextDecoder().decode(shown.subarray(SIZE_32_MIB - tail.length)), '\n%%EOF\n');
    assert.equal(host.stat.size, SIZE_32_MIB, 'public readBytes() let the real host adopt the latest 32 MiB C snapshot');
    assert.equal(host.stat.revision, 2);

    // A later fresh small D retires the locally-owned C frame through the normal host path;
    // the plugin must revoke exactly the old local Blob URL as it is replaced.
    host.externalWrite(4096, enc.encode('%PDF-1.4\n% R135-REV-01 fresh small D\n%%EOF'));
    assert.equal(spy.isRevoked(final.url), true, 'the old local Blob URL is revoked as soon as a newer revision retires its frame');
    await flush();
    const replaced = controller.getSnapshot();
    assert.equal(replaced.status, 'ready');
    assert.equal(replaced.manual, false);
    assert.equal(replaced.url, 'blob:call-3', 'the fresh under-limit D is served by the normal host slot');
    assert.equal(host.calls.length, 3);
    assert.equal(host.readBytesCalls, 1, 'normal auto refresh never pays an extra readBytes transfer');
    assert.equal(spy.revoked.filter((url) => url === final.url).length, 1, 'the local URL is revoked once, not double-freed');
    assert.equal(spy.created.some((entry) => entry.url === replaced.url), false);
    controller.stop();
  });
});

test('R135-REV-01: plugin-owned local Blob URLs are revoked on replacement and on stop/unmount, and are never handed to the host', async () => {
  const enc = new TextEncoder();
  await withBlobUrlSpy(async (spy) => {
    async function recoverLocal(marker) {
      const host = createHostFile(1024);
      const controller = new WebPdfController(host.file);
      controller.start();
      await flush();
      host.setHold(true);
      host.externalWrite(2048, enc.encode(`%PDF slow B ${marker}`));
      host.setHold(false);
      host.externalWrite(OVER, enc.encode(`%PDF over-limit C ${marker}`));
      host.pending[0].resolve();
      await flush();
      assert.equal(host.stat.size, 2048);
      controller.approve();
      await flush();
      const snapshot = controller.getSnapshot();
      assert.equal(snapshot.status, 'ready');
      assert.equal(snapshot.manual, true);
      const local = spy.created.find((entry) => entry.url === snapshot.url);
      assert.ok(local, `recovery minted a plugin-owned local URL for ${marker}`);
      assert.equal(spy.isRevoked(snapshot.url), false);
      assert.equal(host.currentUrl === snapshot.url, false, 'a local Blob URL is never installed in the host slot');
      assert.equal(host.readBytesCalls, 1);
      return { host, controller, snapshot, local };
    }

    // Replacement by a fresh automatic host revision on the same controller.
    const first = await recoverLocal('replacement');
    first.host.externalWrite(4096, enc.encode('%PDF fresh small D for replacement'));
    assert.equal(spy.isRevoked(first.snapshot.url), true, 'replacement retires and revokes the old local URL');
    await flush();
    assert.equal(first.controller.getSnapshot().url, 'blob:call-3');
    first.controller.stop();
    assert.equal(spy.revoked.filter((url) => url === first.snapshot.url).length, 1, 'replacement revoke is idempotent on later stop');

    // Stop/unmount while the local URL is still displayed.
    const second = await recoverLocal('unmount');
    assert.equal(spy.isRevoked(second.snapshot.url), false, 'the local URL is live before unmount');
    second.controller.stop();
    assert.equal(spy.isRevoked(second.snapshot.url), true, 'stop()/unmount revokes the displayed local Blob URL');
    await assert.rejects(fetch(second.snapshot.url), 'a revoked local URL can no longer be fetched');
    assert.equal(spy.created.length, 2);
  });
});

async function runRemountRace({ label, cSize, sameModifiedAt }) {
  const enc = new TextEncoder();
  const markerA = `${label} initial A`;
  const markerB = `${label} slow B`;
  const markerC = `${label} latest C`;
  const bytesA = enc.encode(`%PDF-1.4\n% ${markerA}\n%%EOF`);
  const bytesB = enc.encode(`%PDF-1.4\n% ${markerB}\n%%EOF`);
  const bytesC = enc.encode(`%PDF-1.4\n% ${markerC}\n%%EOF`);
  const host = createHostFile(1024, bytesA);
  return withBlobUrlSpy(async (spy) => {
    const oldController = new WebPdfController(host.file);
    oldController.start();
    await flush();
    assert.equal(oldController.getSnapshot().status, 'ready');
    assert.equal(host.calls.length, 1);
    // Slow B refresh is in flight on the old controller / old surface.
    host.setHold(true);
    host.externalWrite(2048, bytesB, sameModifiedAt ? { sameModifiedAt: true } : {});
    assert.equal(host.calls.length, 2);
    assert.equal(host.activeInFlight, 1);
    host.setHold(false); // only B stays pending; any red-code concurrent new call completes immediately
    oldController.stop(); // surface unmounts; the host FileHandle and its slow B read survive
    const publicBeforeC = { size: host.stat.size, modifiedAt: host.stat.modifiedAt };
    // Newer C is saved while no plugin surface is mounted. With sameModifiedAt it has the
    // exact same public size + mtime as B; only the hidden host revision/content differs.
    host.externalWrite(cSize, bytesC, sameModifiedAt ? { sameModifiedAt: true } : {});
    const cMeta = { size: host.stat.size, modifiedAt: host.stat.modifiedAt };

    const newController = new WebPdfController(host.file);
    newController.start();
    // Give any un-serialized (old-code) new controller call time to run & publish C.
    await flush();
    await flush();
    const beforeRelease = {
      snapshot: newController.getSnapshot(),
      hostUrlCalls: host.calls.length,
      activeInFlight: host.activeInFlight,
      maxInFlight: host.maxInFlight,
      readBytesCalls: host.readBytesCalls,
      currentUrl: host.currentUrl,
    };
    // Release the old slow B read. Real host adopt(B) rolls public stat back to B and releases
    // whatever URL occupied the single slot (in old code: the new controller's C URL).
    host.pending[0].resolve();
    for (let i = 0; i < 8; i += 1) await flush();
    await new Promise((resolve) => setTimeout(resolve, 15));
    const final = newController.getSnapshot();
    const finalUrl = final.status === 'ready' ? final.url : null;
    const local = finalUrl ? spy.created.find((entry) => entry.url === finalUrl) ?? null : null;
    const shownText = local ? await local.blob.text() : null;
    const liveBeforeStop = finalUrl ? !spy.isRevoked(finalUrl) : false;
    const hostRevokedFinal = finalUrl ? host.revokedUrls.includes(finalUrl) : false;
    const afterRelease = {
      final,
      finalUrl,
      local,
      shownText,
      liveBeforeStop,
      hostRevokedFinal,
      hostUrlCalls: host.calls.length,
      hostCalls: host.calls.map((call) => ({ id: call.id, revision: call.revision, cached: call.cached })),
      readBytesCalls: host.readBytesCalls,
      maxInFlight: host.maxInFlight,
      activeInFlight: host.activeInFlight,
      currentUrl: host.currentUrl,
      hostStat: host.stat,
      hostRevokedUrls: host.revokedUrls,
      spyCreated: spy.created.map((entry) => entry.url),
    };
    newController.stop();
    const revokedAfterStop = finalUrl ? spy.isRevoked(finalUrl) : false;
    return { markerC, cMeta, publicBeforeC, beforeRelease, afterRelease, revokedAfterStop };
  });
}

test('R135-REV-02: remount on the same FileHandle waits for the old slow read, then publishes latest C as a live locally-owned Blob the old settlement cannot revoke', async () => {
  const result = await runRemountRace({ label: 'REV-02', cSize: 3072, sameModifiedAt: false });
  const { beforeRelease, afterRelease } = result;
  // RED on b0d95db: the new controller issued host url call #3 immediately (maxInFlight=2),
  // published host blob:call-3 as ready, then the old B settlement revoked it.
  assert.equal(beforeRelease.hostUrlCalls, 2, 'the remounted controller must not issue a second concurrent host read while old B is pending');
  assert.equal(beforeRelease.maxInFlight, 1, 'global max concurrent host reads for the same FileHandle is 1');
  assert.equal(beforeRelease.activeInFlight, 1);
  assert.equal(beforeRelease.readBytesCalls, 0);
  assert.equal(beforeRelease.snapshot.status, 'loading', 'the new surface waits visibly instead of publishing a racy URL');
  assert.equal(beforeRelease.currentUrl, 'blob:call-1', 'host slot is still A until slow B settles');

  assert.equal(afterRelease.final.status, 'ready');
  assert.equal(afterRelease.final.manual, false);
  assert.equal(afterRelease.hostUrlCalls, 2, 'no additional host file.url() call was made; recovery used ONE public readBytes');
  assert.equal(afterRelease.readBytesCalls, 1, 'exactly one full-file host transfer for the remounted controller');
  assert.equal(afterRelease.maxInFlight, 1, 'old B and new recovery never overlapped');
  assert.equal(afterRelease.activeInFlight, 0);
  assert.ok(afterRelease.local, 'C is a plugin-owned local Blob URL, isolated from the host currentUrl slot');
  assert.equal(afterRelease.finalUrl, afterRelease.local.url);
  assert.ok(afterRelease.finalUrl.startsWith('blob:'));
  assert.notEqual(afterRelease.finalUrl, afterRelease.currentUrl, 'displayed C is not the host slot (which now holds rolled-back B)');
  assert.equal(afterRelease.currentUrl, 'blob:call-2', 'host slot was rolled back to old B by adopt(B)');
  assert.equal(afterRelease.hostRevokedFinal, false, 'the host never released the locally-owned C URL');
  assert.equal(afterRelease.liveBeforeStop, true, 'the new controller C URL stays live after old B settles');
  assert.ok(afterRelease.shownText.includes(result.markerC), 'the displayed local Blob contains the latest C bytes');
  assert.equal(afterRelease.hostStat.size, 3072);
  assert.equal(afterRelease.hostStat.revision, 2, 'public readBytes() advanced the real host stat to C');
  assert.equal(afterRelease.hostRevokedUrls.includes(afterRelease.finalUrl), false);
  assert.equal(result.revokedAfterStop, true, 'unmounting the new controller finally revokes its own local URL');
});

test('R135-REV-05: same-size same-mtime cross-remount save is still detected through the shared lease; latest C bytes stay live and old B cannot revoke them', async () => {
  const result = await runRemountRace({ label: 'REV-05', cSize: 2048, sameModifiedAt: true });
  const { beforeRelease, afterRelease } = result;
  assert.deepEqual(result.cMeta, result.publicBeforeC, 'C has exactly the same public size and mtime as B');
  assert.equal(result.cMeta.size, 2048);
  // RED on b0d95db: no shared lease / observation generation; new controller publishes old B
  // host URL (cached after rollback), which is the discarded old bytes even though size+mtime match.
  assert.equal(beforeRelease.hostUrlCalls, 2, 'same-metadata C save must not let the remounted controller overlap old B');
  assert.equal(beforeRelease.maxInFlight, 1);
  assert.equal(beforeRelease.snapshot.status, 'loading');
  assert.equal(afterRelease.final.status, 'ready');
  assert.equal(afterRelease.final.manual, false);
  assert.equal(afterRelease.hostUrlCalls, 2, 'recovery uses the single public readBytes, never host cached B url()');
  assert.equal(afterRelease.readBytesCalls, 1);
  assert.equal(afterRelease.maxInFlight, 1);
  assert.ok(afterRelease.local);
  assert.equal(afterRelease.finalUrl, afterRelease.local.url);
  assert.notEqual(afterRelease.finalUrl, afterRelease.currentUrl, 'must not display the rolled-back host slot blob:call-2');
  assert.equal(afterRelease.liveBeforeStop, true);
  assert.equal(afterRelease.hostRevokedFinal, false);
  assert.ok(afterRelease.shownText.includes(result.markerC), 'the local Blob contains fresh C bytes, not the same-metadata old B');
  assert.equal(afterRelease.shownText.includes('slow B'), false);
  assert.equal(afterRelease.hostStat.revision, 2);
  assert.equal(result.revokedAfterStop, true);
});

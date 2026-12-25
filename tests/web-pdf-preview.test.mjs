/**
 * R108 / M1 (240-P): determinism tests for the plugin-owned web PDF controller.
 *
 * The fake host below mirrors the installed Paseo 0.22.4 renderer FileHandle: `file.size`
 * is a getter over the latest stat, an external write replaces that stat BEFORE watchers
 * are notified, and `file.url()` is asynchronous. Every controller decision is therefore
 * tested against the same observable ordering the real host exposes through public APIs.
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
  const watchers = new Set();
  const calls = [];
  const pending = [];
  const file = {
    path: '/w/doc.pdf',
    name: 'doc.pdf',
    extension: 'pdf',
    mimeType: 'application/pdf',
    get size() { return stat.size; },
    get modifiedAt() { return `2026-12-25T00:00:0${stat.revision}Z`; },
    get mimeType() { return 'application/pdf'; },
    url() {
      const id = calls.length + 1;
      calls.push({ id, sizeAtStart: file.size, revision: stat.revision });
      if (deleted) return Promise.reject(deletedError());
      if (!hold) return Promise.resolve(`blob:call-${id}`);
      return new Promise((resolve, reject) => {
        pending.push({
          id,
          resolve: () => resolve(`blob:call-${id}`),
          reject: (error) => reject(error),
        });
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
    watcherCount: () => watchers.size,
    setHold(value) { hold = value; },
    /** External write: FileHandle.receive updates this.stat before emit({type:"changed"}). */
    externalWrite(nextSize) {
      stat = { size: nextSize, revision: stat.revision + 1 };
      for (const watcher of [...watchers]) watcher({ type: 'changed' });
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
  controller.close();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'gate', manual: false });
  await flush();
  assert.equal(host.calls.length, 2, 'closing never reads');
  controller.stop();
});

test('R108 M1: rapid under-limit changes keep the old frame until the newest revision settles and ignore stale successes/failures', async () => {
  const host = createHostFile(1024);
  const controller = new WebPdfController(host.file);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().url, 'blob:call-1');
  host.setHold(true);
  host.externalWrite(2048);
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'ready', manual: false, url: 'blob:call-1' }, 'the ready frame stays during an under-limit refresh');
  assert.equal(host.calls.length, 2);
  host.externalWrite(3072);
  assert.equal(host.calls.length, 3, 'each under-limit save refreshes from its latest revision');
  assert.equal(host.pending.length, 2);
  // Newest revision settles first.
  host.pending[1].resolve();
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'ready', manual: false, url: 'blob:call-3' });
  // Older in-flight read fails afterwards: it must neither overwrite the newer URL nor surface as error.
  host.pending[0].reject(new Error('stale read failed'));
  await flush();
  assert.deepEqual(controller.getSnapshot(), { file: host.file, status: 'ready', manual: false, url: 'blob:call-3' });
  assert.equal(host.calls.length, 3);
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
  silentGrow.externalWrite(OVER); // gate first, then shrink to launch a small read, then grow silently
  silentGrow.externalWrite(2048);
  assert.equal(silentGrow.calls.length, 2);
  // Update the host stat without emitting a watcher event for the in-flight 2048-byte read.
  Object.defineProperty(silentGrow.file, 'size', { get: () => OVER + 7, configurable: true });
  silentGrow.pending[1].resolve();
  await flush();
  assert.deepEqual(silent.getSnapshot(), { file: silentGrow.file, status: 'gate', manual: false }, 'resolution re-checks the latest public file.size before publishing');
  silent.stop();
});

test('R108 M1: stop (unmount or retarget) makes late URL successes and rejections inert', async () => {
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
    assert.equal(host.calls.length, 1, `${outcome}: no extra read is started`);
  }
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

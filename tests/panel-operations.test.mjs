import assert from 'node:assert/strict';
import test from 'node:test';

import { createPanelOperations, EMPTY_PANEL_STATE } from '../client/panel-operations.ts';

/** A promise resolved by the test, to let a result arrive after its operation was superseded. */
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function setup({ size = 1024, share = async () => ({ action: 'sharedAction' }), playAudio = async () => {} } = {}) {
  let state = { ...EMPTY_PANEL_STATE };
  const played = [], shared = [];
  let reads = 0;
  const url = deferred(), bytes = deferred();
  const file = {
    name: 'a.mp3', extension: 'mp3', size,
    url: () => url.promise,
    readBytes: () => { reads++; return bytes.promise; },
  };
  const operations = createPanelOperations(
    { get current() { return state; }, set(patch) { state = { ...state, ...patch }; } },
    () => ({ mime: 'audio/mpeg', playAudio: audio => { played.push(audio); return playAudio(audio); }, share: (content, options) => { shared.push([content, options]); return share(content, options); }, dismissedAction: 'dismissedAction' }),
  );
  return { operations, file, url, bytes, played, shared, state: () => state, reads: () => reads };
}

test('a late preview of a previous file never replaces the current one', async () => {
  const { operations, file, url, state } = setup();
  const first = operations.run('preview', file);
  assert.equal(state().busy, 'preview');
  // The user switches to another file, whose preview answers first.
  operations.reset();
  assert.deepEqual(state(), EMPTY_PANEL_STATE, 'a new file starts from a clean panel');
  const second = operations.run('preview', { ...file, url: () => Promise.resolve('file:///new.mp4') });
  await second;
  assert.equal(state().previewUrl, 'file:///new.mp4');
  url.resolve('file:///old.mp3');
  await first;
  assert.equal(state().previewUrl, 'file:///new.mp4', 'the stale result is dropped');
  assert.equal(state().busy, null);
});

test('closing the preview while its file is still loading leaves it closed', async () => {
  const { operations, file, url, state } = setup();
  const pending = operations.run('preview', file);
  operations.dropPreview();
  assert.equal(state().busy, null);
  url.resolve('file:///a.mp3');
  await pending;
  assert.equal(state().previewUrl, null, 'a closed preview is not reopened by the late URL');
});

test('audio bytes arriving after the file changed are never played', async () => {
  const { operations, file, bytes, played, state } = setup();
  const pending = operations.run('audio', file);
  operations.reset();
  bytes.resolve(new Uint8Array([1, 2, 3]));
  await pending;
  assert.deepEqual(played, [], 'nothing is handed to the audio output');
  assert.deepEqual(state(), EMPTY_PANEL_STATE, 'no message or error from the stale operation');
});

test('unmounting drops results without touching state', async () => {
  const { operations, file, url, state } = setup();
  const pending = operations.run('preview', file);
  operations.invalidate();
  url.resolve('file:///a.mp3');
  await pending;
  assert.equal(state().previewUrl, null);
  assert.equal(state().busy, 'preview', 'an unmounted panel is not re-rendered');
});

test('an error from a superseded operation is not shown', async () => {
  const { operations, file, url, state } = setup();
  const pending = operations.run('preview', file);
  operations.dropPreview();
  url.reject(new Error('没有取得此设备上的预览文件，请重新打开后重试。'));
  await pending;
  assert.equal(state().error, '');
});

test('results of the current operation are applied', async () => {
  const preview = setup();
  const previewRun = preview.operations.run('preview', preview.file);
  preview.url.resolve('file:///a.mp3');
  await previewRun;
  assert.equal(preview.state().previewUrl, 'file:///a.mp3');
  assert.equal(preview.state().busy, null);

  const audio = setup();
  const audioRun = audio.operations.run('audio', audio.file);
  audio.bytes.resolve(new Uint8Array([255, 254, 253]));
  await audioRun;
  assert.deepEqual(audio.played, [{ base64: Buffer.from(new Uint8Array([255, 254, 253])).toString('base64'), mimeType: 'audio/mpeg' }]);
  assert.equal(audio.state().message, '试听结束');
  assert.equal(audio.state().busy, null);

  const shared = setup({ share: async () => ({ action: 'dismissedAction' }) });
  await shared.operations.run('share', { ...shared.file, url: () => Promise.resolve('file:///a.mp3') });
  assert.deepEqual(shared.shared, [[{ url: 'file:///a.mp3', title: 'a.mp3' }, { subject: 'a.mp3' }]]);
  assert.equal(shared.state().message, '已取消分享');
});

test('failures of the current operation are reported', async () => {
  const large = setup({ size: 21 * 1024 * 1024 });
  await large.operations.run('audio', large.file);
  assert.equal(large.state().error, '文件较大，请使用其他应用打开。');
  assert.equal(large.reads(), 0, 'the size limit is checked before anything is read');
  assert.equal(large.state().busy, null);

  const failing = setup({ playAudio: async () => { throw new Error('Playback stopped'); } });
  const pending = failing.operations.run('audio', failing.file);
  failing.bytes.resolve(new Uint8Array([0]));
  await pending;
  assert.equal(failing.state().error, '播放已停止。');

  const remote = setup();
  const remoteRun = remote.operations.run('preview', { ...remote.file, url: () => Promise.resolve('https://example.com/a.mp3') });
  assert.equal(await remote.operations.run('audio', remote.file), undefined, 'a second operation waits while one is busy');
  await remoteRun;
  assert.equal(remote.state().error, '没有取得此设备上的预览文件，请重新打开后重试。');
});

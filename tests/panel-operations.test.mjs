import assert from 'node:assert/strict';
import test from 'node:test';

import { createPanelOperations, EMPTY_PANEL_STATE } from '../client/panel-operations.ts';

/** A promise resolved by the test, to let a result arrive after its operation was superseded. */
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function setup({ size = 1024, extension = 'mp3', share = async () => ({ action: 'sharedAction' }), playAudio = async () => {} } = {}) {
  let state = { ...EMPTY_PANEL_STATE };
  const played = [], shared = [];
  let reads = 0;
  const url = deferred(), bytes = deferred();
  const file = {
    name: `a.${extension}`, extension, size,
    url: () => url.promise,
    readBytes: () => { reads++; return bytes.promise; },
  };
  const operations = createPanelOperations(
    { get current() { return state; }, set(patch) { state = { ...state, ...patch }; } },
    () => ({ playAudio: playAudio && (audio => { played.push(audio); return playAudio(audio); }), share: (content, options) => { shared.push([content, options]); return share(content, options); }, dismissedAction: 'dismissedAction' }),
  );
  return { operations, file, url, bytes, played, shared, state: () => state, reads: () => reads };
}

/**
 * One mounted file panel, wired as `client/file-panel.tsx` wires it: a single operations object,
 * created on the first render, that keeps the dependencies of that render. `show` is a later
 * render: the host retargets the mounted tab to another file and the panel resets.
 */
function mountedPanel({ playAudio = async () => {} } = {}) {
  let state = { ...EMPTY_PANEL_STATE };
  const played = [];
  let file, operations;
  const view = { get current() { return state; }, set(patch) { state = { ...state, ...patch }; } };
  return {
    show({ name, extension }) {
      file = { name, extension, size: 1024, readBytes: async () => new Uint8Array([1, 2, 3]) };
      const deps = () => ({ playAudio: playAudio && (audio => { played.push(audio); return playAudio(audio); }), share: null, dismissedAction: undefined });
      operations ??= createPanelOperations(view, deps);
      operations.reset();
    },
    listen: () => operations.run('audio', file),
    played,
    state: () => state,
  };
}

test('a mounted panel plays the file it shows now, whatever it showed before', async () => {
  const panel = mountedPanel();
  panel.show({ name: 'a.mp3', extension: 'mp3' });
  await panel.listen();
  panel.show({ name: 'b.wav', extension: 'wav' });
  await panel.listen();
  assert.deepEqual(panel.played.map(audio => audio.mimeType), ['audio/mpeg', 'audio/wav'], 'each file is handed to the audio output with its own MIME type');
  assert.equal(panel.state().error, '');
  assert.equal(panel.state().message, '试听结束');
});

test('a panel that first showed a document can listen once it is retargeted to audio', async () => {
  const panel = mountedPanel();
  panel.show({ name: 'a.pdf', extension: 'pdf' });
  panel.show({ name: 'b.mp3', extension: 'mp3' });
  await panel.listen();
  assert.deepEqual(panel.played.map(audio => audio.mimeType), ['audio/mpeg']);
  assert.equal(panel.state().error, '');
});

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
  const large = setup({ size: 12 * 1024 * 1024 });
  await large.operations.run('audio', large.file);
  assert.equal(large.state().error, '音频 12.00 MB，超过 10.00 MB 的应用内试听上限，请使用“其他应用打开”试听。');
  assert.equal(large.reads(), 0, 'the size limit is checked before anything is read');
  assert.equal(large.state().busy, null);

  const failing = setup({ playAudio: async () => { throw new Error('Playback stopped'); } });
  const pending = failing.operations.run('audio', failing.file);
  failing.bytes.resolve(new Uint8Array([0]));
  await pending;
  assert.equal(failing.state().error, '播放已停止。');

  // Nothing is read when the file is not audio or the client has no `playAudio`.
  for (const blocked of [setup({ extension: 'pdf' }), setup({ playAudio: null })]) {
    await blocked.operations.run('audio', blocked.file);
    assert.equal(blocked.state().error, '此格式或当前客户端不支持应用内试听，请使用其他应用打开。');
    assert.equal(blocked.reads(), 0);
    assert.deepEqual(blocked.played, []);
    assert.equal(blocked.state().busy, null);
  }

  const remote = setup();
  const remoteRun = remote.operations.run('preview', { ...remote.file, url: () => Promise.resolve('https://example.com/a.mp3') });
  assert.equal(await remote.operations.run('audio', remote.file), undefined, 'a second operation waits while one is busy');
  await remoteRun;
  assert.equal(remote.state().error, '没有取得此设备上的预览文件，请重新打开后重试。');
});

test('a disk change retires only an open or loading preview', async () => {
  const idle = setup();
  idle.operations.dropChangedPreview();
  assert.deepEqual(idle.state(), EMPTY_PANEL_STATE, 'nothing is touched when no preview is shown');

  const loading = setup();
  const pending = loading.operations.run('preview', loading.file);
  loading.operations.dropChangedPreview();
  assert.equal(loading.state().previewUrl, null);
  assert.equal(loading.state().busy, null, 'a loading preview is cancelled');
  loading.url.resolve('file:///late.mp3');
  await pending;
  assert.equal(loading.state().previewUrl, null, 'its late URL never reopens it');

  const open = setup();
  const shown = open.operations.run('preview', open.file);
  open.url.resolve('file:///a.pdf');
  await shown;
  assert.equal(open.state().previewUrl, 'file:///a.pdf');
  open.operations.dropChangedPreview();
  assert.equal(open.state().previewUrl, null, 'a saved file retires the stale frame');
});

test('a disk change never unlocks a running audio preview', async () => {
  const gate = deferred();
  const { operations, file, bytes, state } = setup({ playAudio: () => gate.promise });
  const pending = operations.run('audio', file);
  bytes.resolve(new Uint8Array([1, 2, 3]));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state().busy, 'audio');
  operations.dropChangedPreview();
  assert.equal(state().busy, 'audio', 'an unrelated save leaves the audio operation exclusive');
  gate.resolve();
  await pending;
  assert.equal(state().busy, null);
  assert.equal(state().message, '试听结束');
});

test('a deletion clears the preview and reports the missing file', async () => {
  const { operations, file, url, state } = setup();
  const pending = operations.run('preview', file);
  url.resolve('file:///a.pdf');
  await pending;
  operations.handleDeleted();
  assert.equal(state().previewUrl, null);
  assert.equal(state().busy, null);
  assert.equal(state().error, '');
  assert.equal(state().message, '文件已被删除或移动。');
});

test('the share sheet is not locked by a running audio preview', async () => {
  const gate = deferred();
  const shared = [];
  const { operations, file, bytes, state } = setup({
    playAudio: () => gate.promise,
    share: async () => { shared.push('shared'); return { action: 'sharedAction' }; },
  });
  const audio = operations.run('audio', file);
  bytes.resolve(new Uint8Array([1]));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state().busy, 'audio');
  await operations.run('share', { ...file, url: () => Promise.resolve('file:///a.mp3') });
  assert.deepEqual(shared, ['shared'], 'share runs while audio is still playing');
  assert.equal(state().busy, 'audio', 'the audio state survives the share switch');
  gate.resolve();
  await audio;
  assert.equal(state().busy, null);
  assert.equal(state().message, '试听结束');
});

test('exactly 10 MB of audio is still previewable', async () => {
  const atLimit = setup({ size: 10 * 1024 * 1024 });
  const pending = atLimit.operations.run('audio', atLimit.file);
  atLimit.bytes.resolve(new Uint8Array([9]));
  await pending;
  assert.equal(atLimit.state().error, '');
  assert.deepEqual(atLimit.played.map(audio => audio.mimeType), ['audio/mpeg']);
});

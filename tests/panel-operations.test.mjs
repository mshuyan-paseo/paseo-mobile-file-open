import assert from 'node:assert/strict';
import test from 'node:test';

import { createPanelOperations, EMPTY_PANEL_STATE, FILE_DELETED_MESSAGE } from '../client/panel-operations.ts';
import { sanitizeUiErrorMessage } from '../shared/file-actions.ts';

/** A promise resolved by the test, to let a result arrive after its operation was superseded. */
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const IDLE_BUSY = { share: false, audio: false, preview: false };
function assertIdle(state, message = 'no operation is running') {
  assert.deepEqual(state.busy, IDLE_BUSY, message);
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
  assert.equal(state().busy.preview, true);
  // The user switches to another file, whose preview answers first.
  operations.reset();
  assert.deepEqual(state(), EMPTY_PANEL_STATE, 'a new file starts from a clean panel');
  const second = operations.run('preview', { ...file, url: () => Promise.resolve('file:///new.mp4') });
  await second;
  assert.equal(state().previewUrl, 'file:///new.mp4');
  url.resolve('file:///old.mp3');
  await first;
  assert.equal(state().previewUrl, 'file:///new.mp4', 'the stale result is dropped');
  assertIdle(state());
});

test('closing the preview while its file is still loading leaves it closed', async () => {
  const { operations, file, url, state } = setup();
  const pending = operations.run('preview', file);
  operations.dropPreview();
  assertIdle(state());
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
  assert.equal(state().busy.preview, true, 'an unmounted panel is not re-rendered');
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
  assertIdle(preview.state());

  const audio = setup();
  const audioRun = audio.operations.run('audio', audio.file);
  audio.bytes.resolve(new Uint8Array([255, 254, 253]));
  await audioRun;
  assert.deepEqual(audio.played, [{ base64: Buffer.from(new Uint8Array([255, 254, 253])).toString('base64'), mimeType: 'audio/mpeg' }]);
  assert.equal(audio.state().message, '试听结束');
  assertIdle(audio.state());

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
  assertIdle(large.state());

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
    assertIdle(blocked.state());
  }

  const remote = setup();
  const remoteRun = remote.operations.run('preview', { ...remote.file, url: () => Promise.resolve('https://example.com/a.mp3') });
  assert.equal(await remote.operations.run('audio', remote.file), undefined, 'a second operation waits while one is busy');
  await remoteRun;
  assert.equal(remote.state().error, '没有取得此设备上的预览文件，请重新打开后重试。');
});

test('a disk change retires only an open or loading preview', async () => {
  const idle = setup();
  idle.operations.handleChanged();
  assert.deepEqual(idle.state(), EMPTY_PANEL_STATE, 'no preview is touched; the state write still re-renders the latest stat');

  const loading = setup();
  const pending = loading.operations.run('preview', loading.file);
  loading.operations.handleChanged();
  assert.equal(loading.state().previewUrl, null);
  assertIdle(loading.state(), 'a loading preview is cancelled');
  loading.url.resolve('file:///late.mp3');
  await pending;
  assert.equal(loading.state().previewUrl, null, 'its late URL never reopens it');

  const open = setup();
  const shown = open.operations.run('preview', open.file);
  open.url.resolve('file:///a.pdf');
  await shown;
  assert.equal(open.state().previewUrl, 'file:///a.pdf');
  open.operations.handleChanged();
  assert.equal(open.state().previewUrl, null, 'a saved file retires the stale frame');
});

test('a disk change never unlocks a running audio preview', async () => {
  const gate = deferred();
  const { operations, file, bytes, state } = setup({ playAudio: () => gate.promise });
  const pending = operations.run('audio', file);
  bytes.resolve(new Uint8Array([1, 2, 3]));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state().busy.audio, true);
  operations.handleChanged();
  assert.equal(state().busy.audio, true, 'an unrelated save leaves the audio operation exclusive');
  gate.resolve();
  await pending;
  assertIdle(state());
  assert.equal(state().message, '试听结束');
});

test('a deletion clears the preview and reports the missing file', async () => {
  const { operations, file, url, state } = setup();
  const pending = operations.run('preview', file);
  url.resolve('file:///a.pdf');
  await pending;
  operations.handleDeleted();
  assert.equal(state().previewUrl, null);
  assertIdle(state());
  assert.equal(state().error, '');
  assert.equal(state().message, '文件已被删除或移动。');
});

test('a deletion while an operation runs leaves one Chinese notice and no SDK error', async () => {
  const deleted = () => Object.assign(new Error('file deleted'), { name: 'PluginFileDeletedError' });
  const assertDeleted = (state, label) => {
    assert.equal(state.error, '', `${label}: the SDK English error is never shown`);
    assert.equal(state.message, FILE_DELETED_MESSAGE, `${label}: the single Chinese notice is shown`);
    assert.equal(state.previewUrl, null, `${label}: no preview survives the deletion`);
    assertIdle(state, `${label}: no operation stays busy`);
  };

  const preview = setup();
  const previewRun = preview.operations.run('preview', preview.file);
  preview.url.reject(deleted());
  await previewRun;
  assertDeleted(preview.state(), 'preview');

  const audio = setup();
  const audioRun = audio.operations.run('audio', audio.file);
  audio.bytes.reject(deleted());
  await audioRun;
  assertDeleted(audio.state(), 'audio');

  const shared = setup({ share: () => Promise.reject(deleted()) });
  await shared.operations.run('share', { ...shared.file, url: () => Promise.resolve('file:///a.mp3') });
  assertDeleted(shared.state(), 'share');
});

test('a deletion error from a superseded operation is ignored', async () => {
  const { operations, file, url, state } = setup();
  const pending = operations.run('preview', file);
  operations.reset();
  url.reject(Object.assign(new Error('file deleted'), { name: 'PluginFileDeletedError' }));
  await pending;
  assert.deepEqual(state(), EMPTY_PANEL_STATE, 'the new file never inherits a deletion notice');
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
  assert.equal(state().busy.audio, true);
  assert.equal(state().busy.share, false);
  await operations.run('share', { ...file, url: () => Promise.resolve('file:///a.mp3') });
  assert.deepEqual(shared, ['shared'], 'share runs while audio is still playing');
  assert.equal(state().busy.audio, true, 'the audio state survives the share switch');
  assert.equal(state().busy.share, false, 'the finished share never hides the audio state');
  gate.resolve();
  await audio;
  assertIdle(state());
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

test('share and preview keep independent busy flags and results', async () => {
  const shareGate = deferred(), previewUrl = deferred();
  const { operations, file, state } = setup({ share: () => shareGate.promise });
  const shareRun = operations.run('share', { ...file, url: () => Promise.resolve('file:///a.mp3') });
  const previewRun = operations.run('preview', { ...file, url: () => previewUrl.promise });
  assert.deepEqual(state().busy, { share: true, audio: false, preview: true });
  previewUrl.resolve('file:///a.pdf');
  await previewRun;
  assert.equal(state().previewUrl, 'file:///a.pdf');
  assert.deepEqual(state().busy, { share: true, audio: false, preview: false }, 'finishing the preview never clears the share flag');
  shareGate.resolve({ action: 'dismissedAction' });
  await shareRun;
  assertIdle(state());
  assert.equal(state().message, '已取消分享');
});

test('closing the preview does not cancel a running share', async () => {
  const shareGate = deferred();
  const { operations, file, state } = setup({ share: () => shareGate.promise });
  const shareRun = operations.run('share', { ...file, url: () => Promise.resolve('file:///a.mp3') });
  const previewRun = operations.run('preview', { ...file, url: () => Promise.resolve('file:///a.pdf') });
  await previewRun;
  assert.equal(state().previewUrl, 'file:///a.pdf');
  operations.dropPreview();
  assert.equal(state().previewUrl, null);
  assert.equal(state().busy.share, true, 'the share is still running');
  assert.deepEqual(state().busy, { share: true, audio: false, preview: false });
  shareGate.resolve({ action: 'sharedAction' });
  await shareRun;
  assertIdle(state());
  assert.equal(state().message, '系统分享菜单已关闭');
});

test('a disk change retires a loading preview while a share runs, without touching the share', async () => {
  const shareGate = deferred();
  const { operations, file, url, state } = setup({ share: () => shareGate.promise });
  const shareRun = operations.run('share', { ...file, url: () => Promise.resolve('file:///a.mp3') });
  const previewRun = operations.run('preview', file);
  assert.equal(state().busy.preview, true);
  operations.handleChanged();
  assert.equal(state().busy.preview, false);
  assert.equal(state().busy.share, true, 'the share keeps running');
  url.resolve('file:///late.pdf');
  await previewRun;
  assert.equal(state().previewUrl, null, 'the stale preview never reopens');
  shareGate.resolve({ action: 'sharedAction' });
  await shareRun;
  assertIdle(state());
});

test('a changed file clears a stale deletion notice and retires the frame', async () => {
  const open = setup();
  open.operations.handleDeleted();
  assert.equal(open.state().message, FILE_DELETED_MESSAGE);
  open.operations.handleChanged();
  assert.equal(open.state().message, '', 'the leftover deletion notice is cleared');
  assert.equal(open.state().error, '');
  assertIdle(open.state());

  const shown = setup();
  const pending = shown.operations.run('preview', shown.file);
  shown.url.resolve('file:///a.pdf');
  await pending;
  assert.equal(shown.state().previewUrl, 'file:///a.pdf');
  shown.operations.handleChanged();
  assert.equal(shown.state().previewUrl, null, 'a saved file retires the stale frame');
  assertIdle(shown.state());

  const audioGate = deferred();
  const audio = setup({ size: 512, playAudio: () => audioGate.promise });
  const audioRun = audio.operations.run('audio', audio.file);
  audio.bytes.resolve(new Uint8Array([1]));
  await new Promise(resolve => setImmediate(resolve));
  audio.operations.handleChanged();
  assert.equal(audio.state().busy.audio, true, 'a disk change never unlocks a running audio preview');
  audioGate.resolve();
  await audioRun;
  assertIdle(audio.state());
  assert.equal(audio.state().message, '试听结束');
});

test('R135 MFO-3: a superseded audio operation keeps host ownership so the new file cannot stack a listen until the old playback settles', async () => {
  const oldGate = deferred();
  const played = [];
  let state = { ...EMPTY_PANEL_STATE };
  const view = { get current() { return state; }, set(patch) { state = { ...state, ...patch }; } };
  const operations = createPanelOperations(view, () => ({
    playAudio: audio => { played.push(audio); return oldGate.promise; },
    share: async () => ({ action: 'sharedAction' }),
    dismissedAction: 'dismissedAction',
  }));
  const fileA = { name: 'a.mp3', extension: 'mp3', size: 1024, readBytes: async () => new Uint8Array([1]) };
  const fileB = { name: 'b.mp3', extension: 'mp3', size: 1024, readBytes: async () => new Uint8Array([2]) };
  const settle = () => new Promise(resolve => setImmediate(resolve));

  // File A starts listening; its host playAudio stays pending (no stop handle exists).
  const oldRun = operations.run('audio', fileA);
  await settle();
  assert.equal(state.busy.audio, true);
  assert.equal(played.length, 1);

  // The panel is retargeted to file B: reset clears A's UI busy flag but not host ownership.
  operations.reset();
  assertIdle(state);
  const newRun = operations.run('audio', fileB);
  await settle();
  assert.equal(played.length, 1, 'the new file must not enqueue a second host playback while A is still playing');
  assertIdle(state);
  assert.equal(state.error, '');

  // Sharing stays independent and recomputes busyState() without unlocking the audio owner.
  await operations.run('share', { ...fileB, url: () => Promise.resolve('file:///b.mp3') });
  assert.equal(played.length, 1, 'the old host playback still owns audio after an unrelated share');
  assertIdle(state);

  // A disk change on B recomputes state but still cannot unlock or override the global owner.
  operations.handleChanged();
  await operations.run('audio', fileB);
  await settle();
  assert.equal(played.length, 1, 'a changed new file remains blocked while the old host playback is unsettled');
  assertIdle(state);

  // Only the OLD playAudio Promise settling releases ownership. The superseded operation must
  // not write its completion message into the panel now showing B.
  oldGate.resolve();
  await oldRun;
  await newRun;
  assertIdle(state);
  assert.match(state.message, /音频播放中：a\.mp3/, 'the blocked attempt leaves the visible audio-playing notice, not an old completion');
  assert.ok(!state.message.includes('试听结束'), 'the superseded old run never writes its completion message');
  assert.equal(state.error, '');
  assert.equal(played.length, 1);

  // Now the new file can be listened to normally.
  await operations.run('audio', fileB);
  assertIdle(state);
  assert.equal(played.length, 2, 'after the old host playback settles the new file is accepted');
  assert.equal(state.message, '试听结束');
});

test('G3-MFO-03: audio limit is re-checked after readBytes() when cached file.size is stale or grew', async () => {
  const stale = setup({ size: 0 });
  const run = stale.operations.run('audio', stale.file);
  stale.bytes.resolve(new Uint8Array(10 * 1024 * 1024 + 1));
  await run;
  assert.equal(stale.played.length, 0, 'oversized actual bytes must never reach playAudio');
  assert.match(stale.state().error, /超过 10\.00 MB/);
  assertIdle(stale.state());

  const grew = setup({ size: 1024 });
  const run2 = grew.operations.run('audio', grew.file);
  grew.bytes.resolve(new Uint8Array(10 * 1024 * 1024 + 2));
  await run2;
  assert.equal(grew.played.length, 0, 'grown file bytes must be rejected before base64/playAudio');
  assert.match(grew.state().error, /超过 10\.00 MB/);
});

test('G3-MFO-03: non-finite or negative file.size is rejected before readBytes()', async () => {
  for (const badSize of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
    const f = setup({ size: badSize });
    f.bytes.resolve(new Uint8Array([1]));
    await f.operations.run('audio', f.file);
    assert.equal(f.reads(), 0, `bad size ${badSize} must not call readBytes`);
    assert.equal(f.played.length, 0);
    assert.match(f.state().error, /文件大小|试听上限|无法确认/);
    assertIdle(f.state());
  }
});

test('G3-MFO-04: non-audio errors from preview/share are single-line, redacted and capped', async () => {
  const secretToken = 'ghp_' + 'Z'.repeat(24);
  const longMsg = `boom\nhttps://alice:hunter2@relay.example/file?token=secret123 Bearer abcdefghij12345 ${secretToken} ` + 'x'.repeat(400);
  const f = setup();
  const run = f.operations.run('preview', { ...f.file, url: () => Promise.reject(new Error(longMsg)) });
  await run;
  const err = f.state().error;
  assert.ok(!err.includes('\n'), 'error must be compressed to a single line');
  assert.ok(!err.includes('hunter2') && !err.includes('secret123') && !err.includes(secretToken), `error leaked secret: ${err}`);
  assert.ok(!err.includes('abcdefghij12345'), `error leaked bearer token: ${err}`);
  assert.ok(err.length <= 300, `error exceeded 300 chars: ${err.length}`);
});

// ---------------------------------------------------------------------------
// MFO-R46-01 (dispatch 137-D): every non-delete read-failure exit of the panel
// (preview url(), share url(), audio readBytes(), playAudio(), the share sheet)
// must surface the friendly Chinese mapping, never the host's English prose.
// ---------------------------------------------------------------------------

const READ_UNAVAILABLE = '暂时无法读取此文件，可能被占用或权限不足，请稍后重试或使用其他应用打开。';

test('MFO-R46-01: preview and share read failures surface Chinese, not "File unavailable."', async () => {
  const preview = setup();
  await preview.operations.run('preview', { ...preview.file, url: () => Promise.reject(new Error('File unavailable.')) });
  assert.equal(preview.state().error, READ_UNAVAILABLE);
  assert.ok(!preview.state().error.includes('File unavailable'));
  assertIdle(preview.state());

  const share = setup();
  await share.operations.run('share', { ...share.file, url: () => Promise.reject(new Error('File unavailable.')) });
  assert.equal(share.state().error, READ_UNAVAILABLE);
  assertIdle(share.state());
});

test('MFO-R46-01: audio readBytes and playAudio failures surface Chinese', async () => {
  const read = setup();
  await read.operations.run('audio', { ...read.file, readBytes: () => Promise.reject(new Error('File unavailable.')) });
  assert.equal(read.state().error, READ_UNAVAILABLE);
  assert.equal(read.played.length, 0, 'nothing is played when the bytes cannot be read');
  assertIdle(read.state());

  for (const [hostProse, expected] of [
    ['AudioContext unavailable', '当前浏览器无法初始化音频播放，请使用其他应用打开试听。'],
    ['Audio output is unavailable', '当前客户端未提供音频输出，请使用其他应用打开试听。'],
  ]) {
    const play = setup({ playAudio: async () => { throw new Error(hostProse); } });
    play.bytes.resolve(new Uint8Array([1, 2, 3]));
    await play.operations.run('audio', play.file);
    assert.equal(play.state().error, expected, hostProse);
    assertIdle(play.state());
  }
});

test('MFO-R46-01: an unsupported browser share sheet surfaces Chinese', async () => {
  const f = setup({ share: async () => { throw new Error('Share is not supported in this browser'); } });
  f.url.resolve('file:///cache/a.mp3');
  await f.operations.run('share', f.file);
  assert.equal(f.state().error, '当前浏览器不支持系统分享，请使用其他应用打开。');
  assertIdle(f.state());
});

test('MFO-R46-01 anchor: a deletion still wins with the single Chinese notice', async () => {
  const f = setup();
  const deleted = Object.assign(new Error('The file was deleted.'), { name: 'PluginFileDeletedError' });
  await f.operations.run('preview', { ...f.file, url: () => Promise.reject(deleted) });
  assert.equal(f.state().message, FILE_DELETED_MESSAGE);
  assert.equal(f.state().error, '', 'the delete path never renders an error string');
  assert.equal(f.state().deleted, true);
});

// ---------------------------------------------------------------------------
// MFO-R47-01 (dispatch 139): the daemon passes Node fs errors through verbatim
// (EACCES/EBUSY/ENOENT with the private absolute path). Every non-delete exit —
// preview url(), share url(), audio readBytes(), playAudio() — must surface the
// friendly Chinese classification, never the English original or the path, and
// the second funnel pass (file-panel.tsx) must be identical.
// ---------------------------------------------------------------------------

test('MFO-R47-01: preview, share and audio exits surface Chinese for real fs error shapes, never paths', async () => {
  const shapes = [
    [`EACCES: permission denied, open 'E:\\公司 私有目录\\机密 录音.mp3'`, '权限不足，无法读取此文件，请检查文件权限后重试。'],
    [`EBUSY: resource busy or locked, open 'D:\\work\\locked.mp3'`, '文件正被其他程序占用，请关闭占用程序后重试。'],
    [`ENOENT: no such file or directory, open '/home/zhangsan/private/gone.mp3'`, '文件不存在或已被移动，请刷新文件列表后重试。'],
  ];
  for (const [message, expected] of shapes) {
    const preview = setup();
    await preview.operations.run('preview', { ...preview.file, url: () => Promise.reject(new Error(message)) });
    assert.equal(preview.state().error, expected, 'preview exit');
    assert.equal(sanitizeUiErrorMessage(preview.state().error), expected, 'preview second funnel pass');
    assertIdle(preview.state());

    const share = setup();
    await share.operations.run('share', { ...share.file, url: () => Promise.reject(new Error(message)) });
    assert.equal(share.state().error, expected, 'share exit');
    assert.equal(sanitizeUiErrorMessage(share.state().error), expected, 'share second funnel pass');
    assertIdle(share.state());

    const read = setup();
    await read.operations.run('audio', { ...read.file, readBytes: () => Promise.reject(new Error(message)) });
    assert.equal(read.state().error, expected, 'audio readBytes exit');
    assert.equal(read.played.length, 0, 'nothing is played when the bytes cannot be read');
    assertIdle(read.state());

    const play = setup({ playAudio: async () => { throw new Error(message); } });
    play.bytes.resolve(new Uint8Array([1]));
    await play.operations.run('audio', play.file);
    assert.equal(play.state().error, expected, 'playAudio exit');
    assertIdle(play.state());

    for (const s of [preview.state().error, share.state().error, read.state().error, play.state().error]) {
      for (const forbidden of ['E:\\', 'D:\\', '/home/', '私有', '机密', 'zhangsan', 'EACCES', 'EBUSY', 'ENOENT', 'permission denied']) {
        assert.ok(!s.includes(forbidden), `must not leak ${forbidden}: ${s}`);
      }
    }
  }
});

test('MFO-R47-01: an fs error whose filename contains "decode" is never misreported as a decode failure', async () => {
  const f = setup({ playAudio: async () => { throw new Error(`EACCES: permission denied, open 'E:\\music\\decode playlist.mp3'`); } });
  f.bytes.resolve(new Uint8Array([1]));
  await f.operations.run('audio', f.file);
  assert.equal(f.state().error, '权限不足，无法读取此文件，请检查文件权限后重试。');
  assert.ok(!f.state().error.includes('无法解码'), 'the broad /decode/i match must not preempt the fs classification');
});

// ---------------------------------------------------------------------------
// D144-N (dispatch 144): shared private-text redaction at the real exits.
// Spaced / apostrophe paths and a prefix-glued credential (`PGPASSWORD=…`) must
// disappear from the final panel error while the failure reason survives.
// ---------------------------------------------------------------------------
test('D144-N: audio and preview exits hide spaced/apostrophe paths and a PGPASSWORD value, keeping the reason', async () => {
  const raw = "failed to launch C:\\Program Files (x86)\\Secret App\\bin\\run.exe now; custom failure at 'C:\\Users\\O'Brien\\My Docs\\annual report.txt'; PGPASSWORD=syntheticPGPASS123 rejected";
  const forbidden = ['Program Files', 'x86', 'Secret App', 'run.exe', "O'Brien", 'My Docs', 'annual report.txt', 'syntheticPGPASS123', 'C:\\', 'PGPASSWORD=syntheticPGPASS123'];
  // R98 母版按隐私优先把分号续接的空格路径并入同一脱敏跨度：本样例中紧夹在两个路径之间的
  // "custom failure at " 不再是独立诊断字面量，而是随路径跨度一起遮为 [路径已隐藏]。
  // 不属于路径跨度的诊断正文仍须原样保留，见本用例末尾的独立非邻近样例。
  const check = (message, label) => {
    for (const marker of ['操作失败：failed to launch', 'rejected', 'PGPASSWORD=[redacted]', '[路径已隐藏]']) {
      assert.ok(message.includes(marker), `${label} keeps ${marker}: ${message}`);
    }
    assert.ok(!message.includes('custom failure at'), `${label} R98 absorbs the path-sandwiched continuation into [路径已隐藏]: ${message}`);
    for (const secret of forbidden) assert.ok(!message.includes(secret), `${label} must not leak ${secret}: ${message}`);
    assert.ok(message.length <= 300, `${label} stays capped: ${message.length}`);
    assert.equal(sanitizeUiErrorMessage(message), message, `${label} is idempotent on the second display pass`);
  };

  // Audio exit: playAudio rejects with the mixed diagnostic → playbackErrorMessage.
  const audio = setup({ playAudio: async () => { throw new Error(raw); } });
  audio.bytes.resolve(new Uint8Array([1, 2, 3]));
  await audio.operations.run('audio', audio.file);
  check(audio.state().error, 'audio exit');
  assertIdle(audio.state());

  // Preview exit: file.url() rejects with the same diagnostic → sanitizeUiErrorMessage.
  const preview = setup();
  await preview.operations.run('preview', { ...preview.file, url: () => Promise.reject(new Error(raw)) });
  check(preview.state().error, 'preview exit');
  assertIdle(preview.state());

  // R98 对照：未夹在路径跨度之间的独立诊断正文保持字面量、首尾与幂等性。
  const standalone = '操作失败：custom failure at step 4; rejected';
  assert.equal(sanitizeUiErrorMessage(standalone), standalone, 'R98 keeps standalone diagnostic text verbatim');
});

// ---------------------------------------------------------------------------
// MFO-01 (dispatch 207-D, audit-205-c §2.1): ordinary email addresses in
// unknown frontend errors must be masked at every real panel exit. The audio
// path goes through playbackErrorMessage and the preview/share paths through
// sanitizeUiErrorMessage; no test passes redaction options by hand.
// ---------------------------------------------------------------------------

test('MFO-01: preview, share and audio exits mask ordinary emails from unknown frontend errors', async () => {
  const uploadRaw = 'Upload failed for alice@example.com while saving screenshot.png';
  const uploadExpected = '操作失败：Upload failed for [邮箱已隐藏] while saving screenshot.png';
  const check = (message, label) => {
    assert.ok(message.includes('[邮箱已隐藏]'), `${label} shows the placeholder: ${message}`);
    for (const forbidden of ['alice@example.com', 'alice@', 'bob@example.org', 'bob@', 'example.org', 'example.com']) {
      assert.ok(!message.includes(forbidden), `${label} must not leak ${forbidden}: ${message}`);
    }
    assert.ok(message.length <= 300, `${label} stays capped: ${message.length}`);
    assert.equal(sanitizeUiErrorMessage(message), message, `${label} is idempotent on the second display pass`);
  };

  // Preview exit: file.url() rejects with an unknown upload error -> sanitizeUiErrorMessage.
  const preview = setup();
  await preview.operations.run('preview', { ...preview.file, url: () => Promise.reject(new Error(uploadRaw)) });
  assert.equal(preview.state().error, uploadExpected, 'preview exit');
  check(preview.state().error, 'preview exit');
  assertIdle(preview.state());

  // Share exit: the same unknown error shape must be masked before sharing can start.
  const share = setup();
  await share.operations.run('share', { ...share.file, url: () => Promise.reject(new Error(uploadRaw)) });
  assert.equal(share.state().error, uploadExpected, 'share exit');
  check(share.state().error, 'share exit');
  assertIdle(share.state());

  // Audio readBytes exit -> playbackErrorMessage fallback -> sanitizeUiErrorMessage.
  const read = setup();
  await read.operations.run('audio', { ...read.file, readBytes: () => Promise.reject(new Error(uploadRaw)) });
  assert.equal(read.state().error, uploadExpected, 'audio readBytes exit');
  assert.equal(read.played.length, 0, 'nothing is played when the bytes cannot be read');
  check(read.state().error, 'audio readBytes exit');
  assertIdle(read.state());

  // Audio playAudio exit: the prefixed AudioContext failure is an unknown fallback too.
  const expectedPlayback = '操作失败：AudioContext unavailable: user [邮箱已隐藏] denied';
  const play = setup({ playAudio: async () => { throw new Error('AudioContext unavailable: user bob@example.org denied'); } });
  play.bytes.resolve(new Uint8Array([1]));
  await play.operations.run('audio', play.file);
  assert.equal(play.state().error, expectedPlayback, 'playAudio exit');
  check(play.state().error, 'playAudio exit');
  assertIdle(play.state());
});

// ---------------------------------------------------------------------------
// MFO-Z2-01 (dispatch 218-A): native preview URL completion queue vs disk-change
// race. React may not have committed an earlier view.set({previewUrl}) yet when
// file.watch delivers `changed`; the authoritative synchronous snapshot must still
// retire that queued preview and explicitly write previewUrl:null.
// ---------------------------------------------------------------------------

test('MFO-Z2-01 (218-A): a disk change arriving before React commits a just-finished preview still retires it (queued previewUrl is never left on screen)', async () => {
  let committed = { ...EMPTY_PANEL_STATE, busy: { ...EMPTY_PANEL_STATE.busy } };
  const queuedPatches = [];
  // Worst-case delayed React commit: view.set only queues a patch; view.current stays stale.
  const view = { get current() { return committed; }, set(patch) { queuedPatches.push(patch); } };
  const url = deferred();
  const file = { name: 'a.pdf', extension: 'pdf', size: 1024, url: () => url.promise, readBytes: async () => new Uint8Array() };
  const operations = createPanelOperations(view, () => ({ playAudio: null, share: null, dismissedAction: undefined }));

  const pending = operations.run('preview', file);
  // R135 MFO-4: previewLocalFile now validates blob URL grammar; use a well-formed same-scheme blob.
  url.resolve('blob:https://paseo.example/old-preview');
  await pending;
  // The operation queue finished (activeOps no longer has preview) and its patches are still
  // uncommitted: committed state is untouched, old view.current.previewUrl is still null.
  assert.equal(committed.previewUrl, null);
  assert.ok(queuedPatches.some((patch) => patch.previewUrl === 'blob:https://paseo.example/old-preview'), 'the URL patch is queued but not yet rendered');

  // Same-batch file.watch changed event: must see the synchronously recorded preview and retire it.
  operations.handleChanged();
  // React now flushes every queued patch in order.
  for (const patch of queuedPatches) committed = { ...committed, ...patch };
  assert.equal(committed.previewUrl, null, 'the old preview must not survive a disk change even when its URL was only queued');
  assert.deepEqual(committed.busy, IDLE_BUSY);
  assert.equal(committed.deleted, false);
  assert.equal(committed.error, '');

  // A later preview still opens normally (the explicit null patch did not wedge the state).
  operations.reset();
  for (const patch of queuedPatches.splice(0)) committed = { ...committed, ...patch };
  const fresh = deferred();
  const reopened = operations.run('preview', { ...file, url: () => fresh.promise });
  fresh.resolve('blob:https://paseo.example/new-preview');
  await reopened;
  for (const patch of queuedPatches.splice(0)) committed = { ...committed, ...patch };
  assert.equal(committed.previewUrl, 'blob:https://paseo.example/new-preview');
  assertIdle(committed);
});

test('MFO-Z2-01 (218-A): a disk change that races an in-flight preview before its URL resolves still cancels the queued frame', async () => {
  const { operations, file, url, state } = setup();
  const pending = operations.run('preview', file);
  // While previewLocalFile(file) is still pending, a save lands: preview is retired.
  operations.handleChanged();
  assertIdle(state());
  url.resolve('blob:https://paseo.example/late-after-save');
  await pending;
  assert.equal(state().previewUrl, null, 'the late URL of a retired preview is dropped');
  assertIdle(state());
});

test('R135 MFO-3: reset and remount keep in-flight audio ownership, block a second listen, and release on resolve', async () => {
  const gate = deferred();
  let played = 0;
  const first = setup({ playAudio: async () => { played += 1; return gate.promise; } });
  const oldRun = first.operations.run('audio', first.file);
  first.bytes.resolve(new Uint8Array([1, 2, 3]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(played, 1, 'the first file handed its bytes to the host playAudio');
  assert.equal(first.state().busy.audio, true, 'the current panel shows busy while playAudio is pending');
  const mod = await import('../client/panel-operations.ts');
  assert.equal(typeof mod.getAudioPlaybackSnapshot, 'function', 'module-level ownership snapshot is exported');
  assert.equal(typeof mod.subscribeAudioPlayback, 'function', 'module-level ownership subscription is exported');
  const active = mod.getAudioPlaybackSnapshot();
  assert.equal(active.active, true);
  assert.equal(active.count, 1);
  assert.deepEqual([...active.fileNames], ['a.mp3']);
  assert.equal(active.pending.length, 1);
  assert.equal(typeof active.pending[0].then, 'function', 'the unsettled host playAudio promise is retained');
  const notifications = [];
  const unsubscribe = mod.subscribeAudioPlayback(() => notifications.push(mod.getAudioPlaybackSnapshot().count));

  // File switch / panel remount: reset only forgets which panel owns the pending work, never the
  // host playback that is still running (createPlayAudio has no stop handle).
  first.operations.reset();
  assert.deepEqual(first.state(), { ...EMPTY_PANEL_STATE, busy: { ...EMPTY_PANEL_STATE.busy } }, 'the old panel UI resets to idle');
  assert.equal(first.state().busy.audio, false);
  assert.equal(mod.getAudioPlaybackSnapshot().active, true, 'reset does not clear the in-flight playback owner');
  assert.equal(mod.getAudioPlaybackSnapshot().count, 1);
  assert.deepEqual([...mod.getAudioPlaybackSnapshot().fileNames], ['a.mp3']);

  // A brand-new panel (new operations instance) showing a new audio file subscribes to the same
  // module-level ownership: its listen action is refused before readBytes/playAudio.
  let state2 = { ...EMPTY_PANEL_STATE };
  const operations2 = createPanelOperations(
    { get current() { return state2; }, set(patch) { state2 = { ...state2, ...patch }; } },
    () => ({ playAudio: async () => { played += 1; return gate.promise; }, share: null, dismissedAction: undefined }),
  );
  const fileB = { name: 'b.mp3', extension: 'mp3', size: 1024, readBytes: async () => new Uint8Array([9]) };
  await operations2.run('audio', fileB);
  assert.equal(played, 1, 'a second listen on the new file must not reach playAudio while the old one is unsettled');
  assertIdle(state2);
  assert.equal(state2.error, '');
  assert.match(state2.message, /音频播放中：a\.mp3/, 'R135-REV-03: the blocked new panel is told synchronously which file is playing');
  // Even the reset panel cannot start a duplicate listen on its old/current file.
  await first.operations.run('audio', fileB);
  assert.equal(played, 1, 'the current panel is blocked by the same module-level owner');

  // The original host promise settles: the superseded operation releases ownership automatically
  // without writing a stale message/error into the reset panel, and the new file becomes clickable.
  gate.resolve();
  await oldRun;
  assert.equal(played, 1);
  assert.equal(mod.getAudioPlaybackSnapshot().active, false);
  assert.equal(mod.getAudioPlaybackSnapshot().count, 0);
  assert.deepEqual([...mod.getAudioPlaybackSnapshot().fileNames], []);
  assert.equal(mod.getAudioPlaybackSnapshot().pending.length, 0);
  assert.ok(notifications.length >= 1 && notifications[notifications.length - 1] === 0, 'subscribers are notified when ownership is released');
  assert.equal(first.state().busy.audio, false);
  assert.match(first.state().message, /音频播放中：a\.mp3/, 'the reset panel keeps only the informational busy notice from its own blocked attempt');
  assert.ok(!first.state().message.includes('试听结束'), 'the superseded run never writes its old completion message into the reset panel');
  assert.equal(first.state().error, '');
  await operations2.run('audio', fileB);
  assert.equal(played, 2, 'after settlement the new file can really be played');
  assert.equal(state2.message, '试听结束');
  assert.equal(state2.error, '');
  assertIdle(state2);
  assert.equal(mod.getAudioPlaybackSnapshot().active, false);
  unsubscribe();
});

test('R135 MFO-3: invalidate/unmount and a rejecting playAudio keep then release ownership without leaking the old error', async () => {
  const gate = deferred();
  let played = 0;
  let state = { ...EMPTY_PANEL_STATE };
  const operations = createPanelOperations(
    { get current() { return state; }, set(patch) { state = { ...state, ...patch }; } },
    () => ({ playAudio: async () => { played += 1; return gate.promise; }, share: null, dismissedAction: undefined }),
  );
  const fileA = { name: 'old-voice.mp3', extension: 'mp3', size: 1024, readBytes: async () => new Uint8Array([1]) };
  const oldRun = operations.run('audio', fileA);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(played, 1);
  const mod = await import('../client/panel-operations.ts');
  if (typeof mod.getAudioPlaybackSnapshot !== 'function') {
    assert.fail('MFO-3 module-level audio ownership API is missing');
  }
  assert.equal(mod.getAudioPlaybackSnapshot().active, true);
  assert.deepEqual([...mod.getAudioPlaybackSnapshot().fileNames], ['old-voice.mp3']);

  // Unmount: invalidate() supersedes this panel's serials but cannot stop host playback.
  operations.invalidate();
  assert.equal(state.busy.audio, true, 'invalidate leaves the unmounted panel state untouched (its pending busy flag is not silently cleared)');
  assert.equal(mod.getAudioPlaybackSnapshot().active, true, 'invalidate keeps the in-flight playback owner');
  assert.equal(mod.getAudioPlaybackSnapshot().count, 1);

  // Another mounted panel (new operations instance) still sees the owner and cannot stack a listen.
  let state2 = { ...EMPTY_PANEL_STATE };
  const operations2 = createPanelOperations(
    { get current() { return state2; }, set(patch) { state2 = { ...state2, ...patch }; } },
    () => ({ playAudio: async () => { played += 1; return gate.promise; }, share: null, dismissedAction: undefined }),
  );
  const fileB = { name: 'new-voice.mp3', extension: 'mp3', size: 1024, readBytes: async () => new Uint8Array([2]) };
  await operations2.run('audio', fileB);
  assert.equal(played, 1);
  assertIdle(state2);
  assert.match(state2.message, /音频播放中：old-voice\.mp3/, 'R135-REV-03: a blocked independent panel gets the audio-playing notice');

  // The host rejects the old playback (e.g. decoder error): release happens in finally, and the
  // unmounted/invalidated panel receives neither error nor message.
  gate.reject(new Error('Playback stopped'));
  await oldRun;
  assert.equal(mod.getAudioPlaybackSnapshot().active, false);
  assert.equal(mod.getAudioPlaybackSnapshot().count, 0);
  assert.equal(state.busy.audio, true, 'the invalidated panel state is untouched');
  assert.equal(state.error, '', 'no stale error leaks into the invalidated panel');
  assert.equal(state.message, '', 'no stale completion message leaks into the invalidated panel');
  assert.equal(state.deleted, false);
  assert.equal(state2.error, '');
  assert.match(state2.message, /音频播放中：old-voice\.mp3/, 'the rejected old playback cannot erase the notice already shown to the second panel');

  // Ownership is released even after rejection: a new listen is now allowed and its own error is
  // reported only to the active panel through the normal playback error mapping.
  await operations2.run('audio', fileB);
  assert.equal(played, 2, 'a listen is accepted again after the previous promise rejected');
  assert.equal(state2.error, '播放已停止。');
  assertIdle(state2);
  assert.equal(mod.getAudioPlaybackSnapshot().active, false, 'a rejected new playback also releases ownership');
  assert.equal(mod.getAudioPlaybackSnapshot().count, 0);
});

test('R135-REV-03: two independent panels racing readBytes cannot overlap playAudio; the atomic slot rejects the second with 音频播放中', async () => {
  const readA = deferred();
  const readB = deferred();
  const playGate = deferred();
  let readsA = 0;
  let readsB = 0;
  const played = [];
  let stateA = { ...EMPTY_PANEL_STATE };
  let stateB = { ...EMPTY_PANEL_STATE };
  const mod = await import('../client/panel-operations.ts');
  const opsA = createPanelOperations(
    { get current() { return stateA; }, set(patch) { stateA = { ...stateA, ...patch }; } },
    () => ({ playAudio: async (audio) => { played.push({ panel: 'A', audio }); return playGate.promise; }, share: null, dismissedAction: undefined }),
  );
  const opsB = createPanelOperations(
    { get current() { return stateB; }, set(patch) { stateB = { ...stateB, ...patch }; } },
    () => ({ playAudio: async (audio) => { played.push({ panel: 'B', audio }); return playGate.promise; }, share: null, dismissedAction: undefined }),
  );
  const fileA = { name: 'panel-a-song.mp3', extension: 'mp3', size: 1024, readBytes: () => { readsA += 1; return readA.promise; } };
  const fileB = { name: 'panel-b-song.mp3', extension: 'mp3', size: 1024, readBytes: () => { readsB += 1; return readB.promise; } };

  // Panel A enters the audio branch: it must atomically own the single global slot BEFORE its
  // readBytes() suspends. Panel B is a completely separate panel/operations instance.
  const runA = opsA.run('audio', fileA);
  const runB = opsB.run('audio', fileB);
  // RED on b0d95db: the old ownership was only registered right before playAudio(), so panel B
  // also entered readBytes() here (readsB=1) and later both called playAudio().
  const immediate = {
    owners: mod.getAudioPlaybackSnapshot().count,
    active: mod.getAudioPlaybackSnapshot().active,
    fileNames: [...mod.getAudioPlaybackSnapshot().fileNames],
    readsA,
    readsB,
    stateA: { ...stateA, busy: { ...stateA.busy } },
    stateB: { ...stateB, busy: { ...stateB.busy } },
    plays: played.length,
  };
  assert.equal(immediate.owners, 1, 'the atomic slot is occupied immediately at run() entry, while readBytes is still pending');
  assert.equal(immediate.active, true);
  assert.deepEqual(immediate.fileNames, ['panel-a-song.mp3']);
  assert.equal(immediate.readsA, 1, 'the winner starts exactly one readBytes()');
  assert.equal(immediate.readsB, 0, 'the second independent panel must not even start readBytes()');
  assert.equal(immediate.plays, 0);
  assert.equal(immediate.stateA.busy.audio, true);
  assertIdle(immediate.stateB);
  assert.ok(immediate.stateB.message.includes('音频播放中'), `second panel gets the visible notice: ${JSON.stringify(immediate.stateB)}`);
  assert.ok(immediate.stateB.message.includes('panel-a-song.mp3'), 'the notice names the file whose playback owns the slot');
  assert.equal(immediate.stateB.error, '', 'a busy rejection is an informational notice, not an error');

  // Winner's bytes arrive and it enters host playAudio, which stays pending.
  readA.resolve(new Uint8Array([1, 2, 3]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(played.length, 1);
  assert.equal(played[0].panel, 'A');
  assert.equal(played[0].audio.mimeType, 'audio/mpeg');
  assert.equal(mod.getAudioPlaybackSnapshot().count, 1, 'ownership stays held through readBytes -> playAudio');
  assert.equal(mod.getAudioPlaybackSnapshot().active, true);
  assert.equal(mod.getAudioPlaybackSnapshot().pending.length, 1, 'the unsettled lifecycle promise is exposed');
  assert.equal(typeof mod.getAudioPlaybackSnapshot().pending[0].then, 'function');

  // Another concurrent attempt from panel B while A is playing is also refused synchronously.
  await opsB.run('audio', fileB);
  assert.equal(readsB, 0);
  assert.equal(played.length, 1, 'never a second playAudio while the first panel is playing');
  assert.ok(stateB.message.includes('音频播放中'));
  assertIdle(stateB);

  // Only the winner's playAudio promise settling releases the slot.
  playGate.resolve();
  await runA;
  await runB;
  assert.equal(played.length, 1, 'both racing panels together produced exactly one playAudio call');
  assert.equal(mod.getAudioPlaybackSnapshot().active, false);
  assert.equal(mod.getAudioPlaybackSnapshot().count, 0);
  assert.equal(stateA.message, '试听结束');
  assert.equal(stateA.error, '');
  assertIdle(stateA);

  // Panel B can now start normally: its deferred readBytes resolves, then playAudio runs once.
  readB.resolve(new Uint8Array([4, 5]));
  const runB2 = opsB.run('audio', fileB);
  await runB2;
  assert.equal(readsB, 1, 'after release the second panel may enter readBytes');
  assert.equal(played.length, 2);
  assert.equal(played[1].panel, 'B');
  assert.equal(stateB.message, '试听结束');
  assert.equal(stateB.error, '');
  assertIdle(stateB);
  assert.equal(mod.getAudioPlaybackSnapshot().active, false);
});

test('R135-REV-03: the atomic audio slot is released on readBytes failure, playAudio rejection, superseded reset and handleDeleted', async () => {
  const mod = await import('../client/panel-operations.ts');
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  function panel(playAudio) {
    let state = { ...EMPTY_PANEL_STATE };
    const operations = createPanelOperations(
      { get current() { return state; }, set(patch) { state = { ...state, ...patch }; } },
      () => ({ playAudio, share: null, dismissedAction: undefined }),
    );
    return { operations, state: () => state };
  }
  const file = (name, readBytes) => ({ name, extension: 'mp3', size: 1024, readBytes });

  // 1. readBytes() rejects before playAudio: the slot must be free for the next panel.
  const failedRead = panel(async () => { assert.fail('playAudio must not be called after a failed read'); });
  await failedRead.operations.run('audio', file('bad-read.mp3', async () => { throw new Error('EACCES: permission denied, open \'/music/bad-read.mp3\''); }));
  assert.equal(mod.getAudioPlaybackSnapshot().active, false, 'a failed readBytes releases the slot');
  assert.equal(mod.getAudioPlaybackSnapshot().count, 0);
  assert.ok(failedRead.state().error.includes('权限不足'), 'the active panel still reports the mapped Chinese read error');
  assertIdle(failedRead.state());
  let playedAfterFailure = 0;
  const nextAfterFailure = panel(async () => { playedAfterFailure += 1; });
  await nextAfterFailure.operations.run('audio', file('good.mp3', async () => new Uint8Array([1])));
  assert.equal(playedAfterFailure, 1, 'the next panel can play after an earlier read failure');
  assert.equal(nextAfterFailure.state().message, '试听结束');
  assert.equal(mod.getAudioPlaybackSnapshot().active, false);

  // 2. host playAudio rejects: active panel maps the error, slot is released for another panel.
  let rejectPlays = 0;
  const rejected = panel(async () => { rejectPlays += 1; throw new Error('Playback stopped'); });
  await rejected.operations.run('audio', file('reject.mp3', async () => new Uint8Array([2])));
  assert.equal(rejectPlays, 1);
  assert.equal(rejected.state().error, '播放已停止。');
  assertIdle(rejected.state());
  assert.equal(mod.getAudioPlaybackSnapshot().active, false, 'a rejected playAudio releases the slot');
  let playedAfterReject = 0;
  const nextAfterReject = panel(async () => { playedAfterReject += 1; });
  await nextAfterReject.operations.run('audio', file('after-reject.mp3', async () => new Uint8Array([3])));
  assert.equal(playedAfterReject, 1);
  assert.equal(nextAfterReject.state().message, '试听结束');
  assert.equal(mod.getAudioPlaybackSnapshot().active, false);

  // 3. reset() while readBytes is pending supersedes the old panel: when the read finally
  // resolves the old panel must not call playAudio and must release the slot in its outer finally.
  const readGate = deferred();
  let stalePlays = 0;
  const superseded = panel(async () => { stalePlays += 1; });
  const oldRun = superseded.operations.run('audio', file('superseded.mp3', () => readGate.promise));
  assert.equal(mod.getAudioPlaybackSnapshot().count, 1, 'slot held while readBytes pending');
  superseded.operations.reset();
  assert.equal(mod.getAudioPlaybackSnapshot().count, 1, 'reset does not silently release a pending preparation');
  readGate.resolve(new Uint8Array([4]));
  await oldRun;
  assert.equal(stalePlays, 0, 'a superseded panel never reaches playAudio after its late readBytes resolves');
  assert.equal(mod.getAudioPlaybackSnapshot().active, false, 'outer finally releases the slot for a superseded preparation');
  assert.equal(mod.getAudioPlaybackSnapshot().count, 0);

  // 4. handleDeleted() while readBytes is pending also releases the slot after the operation settles.
  const deletedReadGate = deferred();
  let deletedPlays = 0;
  const deleted = panel(async () => { deletedPlays += 1; });
  const deletedRun = deleted.operations.run('audio', file('deleted.mp3', () => deletedReadGate.promise));
  assert.equal(mod.getAudioPlaybackSnapshot().count, 1);
  deleted.operations.handleDeleted();
  deletedReadGate.reject(new Error('The file was deleted.'));
  await deletedRun;
  assert.equal(deletedPlays, 0);
  assert.equal(mod.getAudioPlaybackSnapshot().active, false, 'a deletion during readBytes releases the slot');
  assert.equal(mod.getAudioPlaybackSnapshot().count, 0);
  let playedAfterDelete = 0;
  const nextAfterDelete = panel(async () => { playedAfterDelete += 1; });
  await nextAfterDelete.operations.run('audio', file('after-delete.mp3', async () => new Uint8Array([5])));
  assert.equal(playedAfterDelete, 1, 'slot is reusable after deletion/cancellation');
  await settle();
  assert.equal(mod.getAudioPlaybackSnapshot().active, false);
});

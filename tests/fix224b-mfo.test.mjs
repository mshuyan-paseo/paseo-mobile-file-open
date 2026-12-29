/**
 * Dispatch 224-B: MFO-02 (explicit fs errno whitelist + EncodingError priority) and
 * MFO-03 (native preview URL is bound to the file handle that produced it).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPanelOperations, EMPTY_PANEL_STATE } from '../client/panel-operations.ts';
import { playbackErrorMessage, sanitizeUiErrorMessage } from '../shared/file-actions.ts';

const FS_GENERIC = '读取文件失败，请稍后重试或使用其他应用打开。';
const DECODE_MESSAGE = '当前设备无法解码此音频，请使用其他应用打开。';
const EACCES_MESSAGE = '权限不足，无法读取此文件，请检查文件权限后重试。';

function errorWithName(message, name) {
  return Object.assign(new Error(message), { name });
}

test('MFO-02 224-B: generic ALL-CAPS labels (ERROR:, AUDIO_ERROR:, EVENT:) are not filesystem errno and keep their reason', () => {
  const cases = [
    [new Error('ERROR: network socket failed'), '操作失败：ERROR: network socket failed'],
    [new Error('AUDIO_ERROR: Unable to decode audio data'), '操作失败：AUDIO_ERROR: Unable to decode audio data'],
    [new Error('EVENT: audio pipeline stalled'), '操作失败：EVENT: audio pipeline stalled'],
    [new Error('EXCEPTION: upstream reset'), '操作失败：EXCEPTION: upstream reset'],
    [new Error('EZZZ: not a real errno, open C:\\private\\x.mp3'), '操作失败：EZZZ: not a real errno, open [路径已隐藏]'],
  ];
  for (const [error, expected] of cases) {
    const ui = sanitizeUiErrorMessage(error);
    assert.notEqual(ui, FS_GENERIC, `must not be rewritten to generic file failure: ${error.message}`);
    assert.ok(ui.startsWith('操作失败：'), `unknown reason keeps the Chinese prefix: ${ui}`);
    assert.ok(ui.includes(error.message.split(':')[0]), `label preserved: ${ui}`);
    assert.equal(ui, expected, `sanitizeUiErrorMessage(${error.message})`);
  }
  // Real errno whitelist entries and UNKNOWN still map to the fixed Chinese read-failure prose.
  for (const code of ['EACCES', 'EPERM', 'EBUSY', 'ENOENT', 'EMFILE', 'ENFILE', 'EIO', 'EISDIR', 'ENOTDIR', 'ELOOP', 'ENOSPC']) {
    const mapped = sanitizeUiErrorMessage(new Error(`${code}: real filesystem error, open 'E:\\private\\x.mp3'`));
    assert.ok(mapped !== FS_GENERIC || code === 'ELOOP' || code === 'ENOSPC', `${code} is recognized as a real errno`);
    assert.ok(!mapped.includes('private'), `${code} hides the path`);
    assert.ok(!mapped.startsWith('操作失败：'), `${code} maps to the fixed Chinese classification`);
  }
  assert.equal(
    sanitizeUiErrorMessage(new Error("UNKNOWN: unknown error, open 'E:\\private\\x.mp3'")),
    FS_GENERIC,
  );
});

test('MFO-02 224-B: EncodingError wins for decode failures even when the message starts with a label that looks like a code', () => {
  for (const error of [
    errorWithName('ERROR: Failed to decode audio stream', 'EncodingError'),
    errorWithName('AUDIO_ERROR: Unable to decode audio data', 'EncodingError'),
    errorWithName('EVENT: decoder crashed', 'EncodingError'),
    errorWithName('EACCES: permission denied while decoding audio', 'EncodingError'),
  ]) {
    assert.equal(playbackErrorMessage(error), DECODE_MESSAGE, `${error.name}: ${error.message}`);
  }
  // A plain Error with decode wording but no real fs errno also takes the decode guidance.
  assert.equal(playbackErrorMessage(new Error('ERROR: Failed to decode audio stream')), DECODE_MESSAGE);
  assert.equal(playbackErrorMessage(new Error('AUDIO_ERROR: Unable to decode audio data')), DECODE_MESSAGE);
  // Existing regression kept: an EACCES whose FILE NAME contains "decode" is still a read failure, not a decode failure.
  assert.equal(
    playbackErrorMessage(new Error("EACCES: permission denied, open 'E:\\music\\decode playlist.mp3'")),
    EACCES_MESSAGE,
  );
  assert.equal(
    playbackErrorMessage(new Error("EBUSY: resource busy or locked, open '/tmp/decode.mp3'")),
    '文件正被其他程序占用，请关闭占用程序后重试。',
  );
  // A generic label with decode wording is not a filesystem failure either; it falls through to the decode guidance.
  assert.equal(playbackErrorMessage(new Error('EVENT: unable to decode frame')), DECODE_MESSAGE);
  // Non-decode generic labels retain their reason instead of turning into the filesystem failure.
  assert.equal(playbackErrorMessage(new Error('EVENT: audio pipeline stalled')), '操作失败：EVENT: audio pipeline stalled');
  assert.equal(playbackErrorMessage(new Error('ERROR: network socket failed')), '操作失败：ERROR: network socket failed');
});

test('MFO-03 224-B: the native preview URL is owned by the exact file handle that produced it', async () => {
  let state = { ...EMPTY_PANEL_STATE, busy: { ...EMPTY_PANEL_STATE.busy } };
  const operations = createPanelOperations(
    { get current() { return state; }, set(patch) { state = { ...state, ...patch }; } },
    () => ({ playAudio: async () => {}, share: null, dismissedAction: undefined }),
  );
  const fileA = { name: 'a.pdf', extension: 'pdf', size: 1024, url: async () => 'file:///cache/a.pdf', readBytes: async () => new Uint8Array() };
  const fileB = { name: 'b.pdf', extension: 'pdf', size: 1024, url: async () => 'file:///cache/b.pdf', readBytes: async () => new Uint8Array() };
  await operations.run('preview', fileA);
  assert.equal(state.previewUrl, 'file:///cache/a.pdf');
  assert.equal(state.previewOwner, fileA, 'the preview URL records the file handle that produced it');
  assert.notEqual(state.previewOwner, fileB, 'another file handle never owns the preview');
  operations.dropPreview();
  assert.equal(state.previewUrl, null);
  assert.equal(state.previewOwner, null);
  await operations.run('preview', fileB);
  assert.equal(state.previewOwner, fileB);
  operations.handleChanged();
  assert.equal(state.previewUrl, null);
  assert.equal(state.previewOwner, null);
});

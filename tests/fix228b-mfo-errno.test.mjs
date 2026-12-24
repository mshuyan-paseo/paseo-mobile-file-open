/**
 * Dispatch 228-B: MFO-1 — complete explicit libuv/POSIX filesystem errno
 * whitelist for real read paths, Error.code auxiliary recognition, both UI
 * funnels in lock-step, and no false "device decode" verdict for fs errors
 * whose pathless message merely contains "decode".
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { playbackErrorMessage, sanitizeUiErrorMessage } from '../shared/file-actions.ts';

const FS_GENERIC = '读取文件失败，请稍后重试或使用其他应用打开。';
const DECODE_MESSAGE = '当前设备无法解码此音频，请使用其他应用打开。';

/** Dedicated friendly guidance (must win over the generic read-failure prose). */
const FS_DEDICATED = {
  EACCES: '权限不足，无法读取此文件，请检查文件权限后重试。',
  EPERM: '权限不足，无法读取此文件，请检查文件权限后重试。',
  EBUSY: '文件正被其他程序占用，请关闭占用程序后重试。',
  ENOENT: '文件不存在或已被移动，请刷新文件列表后重试。',
  EMFILE: '系统打开的文件过多，暂时无法读取此文件，请稍后重试。',
  ENFILE: '系统打开的文件过多，暂时无法读取此文件，请稍后重试。',
  EIO: '读取文件时发生输入/输出错误，请检查磁盘或文件状态后重试。',
  EISDIR: '该路径是文件夹，无法作为文件预览或试听。',
  ENOTDIR: '路径中的某一段不是文件夹，无法读取此文件。',
};

/** Existing generic whitelist (224-B) + the 228-B libuv/POSIX fs additions. */
const FS_GENERIC_CODES = [
  'EAGAIN', 'EBADF', 'EEXIST', 'EFAULT', 'EFBIG', 'EINTR', 'EINVAL', 'ELOOP',
  'ENAMETOOLONG', 'ENOMEM', 'ENOSPC', 'ENOTEMPTY', 'ENOSYS', 'EOVERFLOW', 'EPIPE',
  'ESPIPE', 'EROFS', 'EXDEV', 'EDEADLK', 'ENODEV', 'ENOTSUP', 'EOPNOTSUPP',
  'ETIMEDOUT', 'ECANCELED', 'EDQUOT', 'ENOATTR',
  // 228-B MFO-1: libuv/POSIX storage, remote filesystem, quota/device/special-file errno.
  'ESTALE', 'EREMOTEIO', 'ENOMEDIUM', 'EMEDIUMTYPE', 'ENXIO', 'ENODATA', 'ENOBUFS',
  'EWOULDBLOCK', 'EMLINK', 'ENOLCK', 'ENOLINK', 'EMULTIHOP', 'EREMOTE', 'ETXTBSY',
  'EBADMSG', 'EUCLEAN', 'ERANGE', 'ENOTTY', 'EILSEQ', 'EPROTO', 'EDEADLOCK',
];
const ALL_CODES = [...Object.keys(FS_DEDICATED), ...FS_GENERIC_CODES];
const expectedFor = (code) => Object.hasOwn(FS_DEDICATED, code) ? FS_DEDICATED[code] : FS_GENERIC;

test('MFO-1 228-B: the whitelist is explicit and complete for the real fs errno matrix (no duplicate entries)', () => {
  assert.equal(new Set(ALL_CODES).size, ALL_CODES.length);
  for (const code of ['ESTALE', 'EREMOTEIO', 'ENOMEDIUM', 'ENXIO', 'ENODATA', 'ENOBUFS', 'EWOULDBLOCK', 'EMLINK', 'ENOLCK', 'ETXTBSY', 'EBADMSG', 'EUCLEAN']) {
    assert.ok(FS_GENERIC_CODES.includes(code), `${code} must be explicitly listed`);
  }
});

test('MFO-1 228-B: every whitelisted fs errno maps both funnels to its fixed Chinese guidance and hides paths, for Error and plain-string inputs', () => {
  for (const code of ALL_CODES) {
    const expected = expectedFor(code);
    const message = `${code}: synthetic fs failure, open '/home/alice/private/decode playlist.mp3'`;
    for (const [shape, input] of [['Error', new Error(message)], ['string', message]]) {
      const ui = sanitizeUiErrorMessage(input);
      assert.equal(ui, expected, `sanitizeUiErrorMessage ${shape} ${code}`);
      assert.ok(!ui.startsWith('操作失败：'), `${code} is classified, not left as an unknown English reason`);
      assert.equal(sanitizeUiErrorMessage(ui), ui, `${code} sanitize idempotent`);
      assert.ok(ui.length <= 300, `${code} capped`);

      const play = playbackErrorMessage(input);
      assert.equal(play, expected, `playbackErrorMessage ${shape} ${code}`);
      assert.notEqual(play, DECODE_MESSAGE, `${code} with a filename containing decode is a read failure, not a device decode failure`);
      assert.equal(sanitizeUiErrorMessage(play), play, `${code} playback idempotent`);
    }
  }
});

test('MFO-1 228-B: pathless messages containing "decode" still classify by fs errno in both funnels (no false decode verdict)', () => {
  for (const code of ['ESTALE', 'EWOULDBLOCK', 'EUCLEAN', 'EREMOTEIO', 'ENXIO', 'EMLINK', 'EACCES', 'EBUSY', 'ENOSPC']) {
    const expected = expectedFor(code);
    for (const message of [
      `${code}: failed to decode audio stream`,
      `${code}: decode helper could not read the frame`,
      `read failed with ${code}: unable to decode`,
    ]) {
      assert.equal(sanitizeUiErrorMessage(new Error(message)), expected, `sanitize ${message}`);
      assert.equal(sanitizeUiErrorMessage(message), expected, `sanitize string ${message}`);
      assert.equal(playbackErrorMessage(new Error(message)), expected, `playback ${message}`);
      assert.equal(playbackErrorMessage(message), expected, `playback string ${message}`);
    }
  }
});

test('MFO-1 228-B: Error.code carrying a known fs errno is recognized even when the message has no errno prefix and no absolute path', () => {
  for (const code of ALL_CODES) {
    const expected = expectedFor(code);
    const error = Object.assign(new Error('failed to decode audio frame in the decode helper'), { code });
    assert.equal(sanitizeUiErrorMessage(error), expected, `sanitize Error.code=${code}`);
    assert.equal(playbackErrorMessage(error), expected, `playback Error.code=${code}`);
    assert.notEqual(playbackErrorMessage(error), DECODE_MESSAGE, `Error.code=${code} must not be misreported as device decode failure`);
  }
  // UNKNOWN is the historical literal sentinel and is accepted from Error.code too.
  const unknown = Object.assign(new Error('failed to decode with unknown system error'), { code: 'UNKNOWN' });
  assert.equal(sanitizeUiErrorMessage(unknown), FS_GENERIC);
  assert.equal(playbackErrorMessage(unknown), FS_GENERIC);
  // Error.message text still wins when it carries a more specific dedicated code than Error.code.
  const busyWithStaleCode = Object.assign(new Error("EBUSY: resource busy or locked, open 'E:\\private\\decode.mp3'"), { code: 'ESTALE' });
  assert.equal(sanitizeUiErrorMessage(busyWithStaleCode), FS_DEDICATED.EBUSY);
  assert.equal(playbackErrorMessage(busyWithStaleCode), FS_DEDICATED.EBUSY);
});

test('MFO-1 228-B: non-fs labels / non-whitelisted codes are NOT captured by Error.code or a broad regex', () => {
  for (const [code, message, expected] of [
    ['ERROR', 'ERROR: network socket failed', '操作失败：ERROR: network socket failed'],
    ['AUDIO_ERROR', 'AUDIO_ERROR: Unable to decode audio data', '操作失败：AUDIO_ERROR: Unable to decode audio data'],
    ['EVENT', 'EVENT: audio pipeline stalled', '操作失败：EVENT: audio pipeline stalled'],
    ['EXCEPTION', 'EXCEPTION: upstream reset', '操作失败：EXCEPTION: upstream reset'],
    ['EZZZ', 'EZZZ: not a real errno, open C:\\private\\x.mp3', '操作失败：EZZZ: not a real errno, open [路径已隐藏]'],
    ['ERR_INVALID_ARG_TYPE', 'ERR_INVALID_ARG_TYPE: The "path" argument must be of type string', '操作失败：ERR_INVALID_ARG_TYPE: The "path" argument must be of type string'],
  ]) {
    const error = Object.assign(new Error(message), { code });
    assert.equal(sanitizeUiErrorMessage(error), expected, `non-fs code ${code} preserves its reason`);
    assert.equal(sanitizeUiErrorMessage(message), expected, `plain string ${code} preserves its reason`);
  }
  // Non-fs labels with decode wording keep the historical decode guidance for playback.
  assert.equal(playbackErrorMessage(new Error('ERROR: Failed to decode audio stream')), DECODE_MESSAGE);
  assert.equal(playbackErrorMessage(new Error('AUDIO_ERROR: Unable to decode audio data')), DECODE_MESSAGE);
  assert.equal(playbackErrorMessage(Object.assign(new Error('EVENT: unable to decode frame'), { code: 'EVENT' })), DECODE_MESSAGE);
  // Non-decode generic reasons remain visible instead of becoming generic file failures.
  assert.equal(playbackErrorMessage(new Error('EVENT: audio pipeline stalled')), '操作失败：EVENT: audio pipeline stalled');
  // EncodingError still has priority over a stray fs-looking code (documented engine contract).
  const encoding = Object.assign(new Error('ESTALE: stale while decoding'), { name: 'EncodingError', code: 'ESTALE' });
  assert.equal(playbackErrorMessage(encoding), DECODE_MESSAGE);
});

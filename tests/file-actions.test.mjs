import assert from 'node:assert/strict';
import test from 'node:test';
import { closeSync, mkdirSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  AUDIO_PREVIEW_LIMIT_BYTES,
  audioMime,
  canPreview,
  formatFileSize,
  handledExtensions,
  MAX_UI_ERROR_CHARS,
  playbackErrorMessage,
  previewKind,
  previewLocalFile,
  sanitizeUiErrorMessage,
  shareOnIOS,
  toBase64,
  toBase64Portable,
  shouldAutoLoadWebPdf,
  WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES,
} from '../shared/file-actions.ts';

test('toBase64 matches Node for every padding length and large chunked input', () => {
  for (let length = 0; length <= 9; length++) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 97 + 13) & 255);
    assert.equal(toBase64(bytes), Buffer.from(bytes).toString('base64'), `length ${length}`);
  }
  const large = Uint8Array.from({ length: 100_003 }, (_, i) => (i * 31 + 7) & 255);
  assert.equal(toBase64(large), Buffer.from(large).toString('base64'));
});

test('the pure-JS base64 fallback is byte-for-byte equivalent', () => {
  for (const length of [0, 1, 2, 3, 4, 5, 1000, 65_535, 100_003]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 53 + 11) & 255);
    assert.equal(toBase64Portable(bytes), Buffer.from(bytes).toString('base64'), `length ${length}`);
  }
});

test('file sizes are formatted in B, KB and MB', () => {
  assert.equal(AUDIO_PREVIEW_LIMIT_BYTES, 10 * 1024 * 1024);
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1024), '1.0 KB');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(10 * 1024 * 1024), '10.00 MB');
  assert.equal(formatFileSize(12.5 * 1024 * 1024), '12.50 MB');
  assert.equal(formatFileSize(-1), '未知大小');
  assert.equal(formatFileSize(Number.NaN), '未知大小');
});

test('the web PDF auto-preview limit is 20 MB and only finite non-negative sizes within it auto-load', () => {
  assert.equal(WEB_PDF_AUTO_PREVIEW_LIMIT_BYTES, 20 * 1024 * 1024);
  assert.equal(shouldAutoLoadWebPdf(0), true);
  assert.equal(shouldAutoLoadWebPdf(1024), true);
  assert.equal(shouldAutoLoadWebPdf(20 * 1024 * 1024), true, 'exactly at the limit still auto-loads');
  assert.equal(shouldAutoLoadWebPdf(20 * 1024 * 1024 + 1), false, 'one byte above the limit needs manual approval');
  assert.equal(shouldAutoLoadWebPdf(-1), false);
  assert.equal(shouldAutoLoadWebPdf(Number.NaN), false);
  assert.equal(shouldAutoLoadWebPdf(Number.POSITIVE_INFINITY), false);
  assert.equal(shouldAutoLoadWebPdf(Number.NEGATIVE_INFINITY), false);
});

test('audioMime normalizes case and leading dot and rejects non-audio', () => {
  assert.equal(audioMime('MP3'), 'audio/mpeg');
  assert.equal(audioMime('.m4a'), 'audio/mp4');
  assert.equal(audioMime('opus'), 'audio/ogg');
  assert.equal(audioMime('mp4'), null);
  assert.equal(audioMime('wma'), null);
  // Never an inherited property such as `constructor`, whatever a file is named.
  assert.equal(audioMime('.constructor'), null);
  assert.equal(audioMime('__proto__'), null);
  // client.playAudio accepts only an audio MIME type, and never raw PCM.
  for (const ext of handledExtensions('ios', true)) {
    const mime = audioMime(ext);
    if (mime) assert.match(mime, /^audio\/[\w.+-]+$/, ext);
  }
});

test('playbackErrorMessage explains the SDK playback errors and passes unknown ones through', () => {
  assert.equal(
    playbackErrorMessage(new Error('Audio playback requires a user interaction')),
    '浏览器要求播放由用户操作触发，请再点一次“在 Paseo 内试听”。',
  );
  assert.equal(playbackErrorMessage(new Error('Playback stopped')), '播放已停止。');
  assert.equal(playbackErrorMessage(new Error('Audio engine destroyed')), '播放器已关闭，请重新打开文件后重试。');
  const decode = Object.assign(new Error('Unable to decode audio data'), { name: 'EncodingError' });
  assert.equal(playbackErrorMessage(decode), '当前设备无法解码此音频，请使用其他应用打开。');
  assert.equal(playbackErrorMessage(new Error('The operation was unable to decode audio data')), '当前设备无法解码此音频，请使用其他应用打开。');
  assert.equal(playbackErrorMessage(new Error('Audio must have an audio MIME type, such as audio/wav')), '音频数据无效，无法试听。');
  // MFO-R47-01 (dispatch 139): unknown errors gain a Chinese failure prefix; the
  // sanitized detail is kept, never a raw private path.
  assert.equal(playbackErrorMessage(new Error('Network request failed')), '操作失败：Network request failed');
  assert.equal(playbackErrorMessage('plain text'), '操作失败：plain text');
});

test('previewKind classifies preview targets and leaves archives to other apps', () => {
  assert.equal(previewKind('.MOV'), 'video');
  assert.equal(previewKind('pdf'), 'pdf');
  assert.equal(previewKind('heic'), 'image');
  assert.equal(previewKind('docx'), 'document');
  assert.equal(previewKind('zip'), null);
  assert.equal(previewKind('mp3'), null);
});

test('canPreview offers only PDF on the web and every kind on native clients', () => {
  for (const kind of ['video', 'pdf', 'image', 'document']) {
    assert.equal(canPreview(kind, 'web'), kind === 'pdf', `web ${kind}`);
    for (const platform of ['ios', 'android', 'macos', 'windows', 'linux']) {
      assert.equal(canPreview(kind, platform), true, `${platform} ${kind}`);
    }
  }
  assert.equal(canPreview(null, 'web'), false);
  assert.equal(canPreview(null, 'ios'), false);
});

test('every extension with a preview button on the web is a PDF and every video hides it', () => {
  for (const extension of handledExtensions('web', true)) {
    const kind = previewKind(extension);
    assert.equal(canPreview(kind, 'web'), extension === 'pdf', extension);
  }
});

const AUDIO = ['wav', 'mp3', 'm4a', 'aac', 'flac', 'aif', 'aiff', 'ogg', 'opus'];
const NATIVE_ONLY = [
  'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', 'wmv', '3gp',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key',
  'heic', 'heif', 'tif', 'tiff', 'psd',
];
/** Offered nothing in the panel on any platform before v0.1.1: no preview, no listen button. */
const NEVER_HANDLED = ['wma', 'epub', 'mobi', 'zip', '7z', 'rar', 'tar', 'gz', 'blend', 'glb', 'gltf', 'stl', 'bin'];

const PLATFORMS = ['web', 'ios', 'android', 'macos', 'windows', 'linux'];

test('the web panel takes over audio and PDF only; native clients add video, documents and images', () => {
  assert.deepEqual(handledExtensions('web', true), [...AUDIO, 'pdf']);
  const native = [...AUDIO, ...NATIVE_ONLY.slice(0, 10), 'pdf', ...NATIVE_ONLY.slice(10)];
  for (const platform of PLATFORMS.slice(1)) {
    assert.deepEqual(handledExtensions(platform, true), native, platform);
  }
  // Formats without any panel action are no longer taken over on any platform.
  for (const extension of NEVER_HANDLED) {
    for (const platform of PLATFORMS) {
      assert.ok(!handledExtensions(platform, true).includes(extension), `${extension} on ${platform}`);
    }
    assert.equal(previewKind(extension), null, extension);
    assert.equal(audioMime(extension), null, extension);
  }
});

test('a client without playAudio takes over no audio format and keeps every preview', () => {
  assert.deepEqual(handledExtensions('web', false), ['pdf']);
  for (const platform of PLATFORMS) {
    const withAudio = handledExtensions(platform, true);
    const withoutAudio = handledExtensions(platform, false);
    assert.deepEqual(withoutAudio, withAudio.filter(extension => audioMime(extension) === null), platform);
    assert.equal(new Set(withoutAudio).size, withoutAudio.length, `${platform}: no duplicate extensions`);
  }
});

test('every taken-over extension offers a preview or a listen button on its platform', () => {
  for (const platform of PLATFORMS) {
    for (const canPlayAudio of [true, false]) {
      const extensions = handledExtensions(platform, canPlayAudio);
      for (const extension of extensions) {
        // A listen button needs both an audio format and a client that plays audio.
        const playable = canPlayAudio && audioMime(extension) !== null;
        const previewable = canPreview(previewKind(extension), platform);
        assert.ok(playable || previewable, `${extension} on ${platform} with playAudio ${canPlayAudio}`);
      }
    }
  }
});

test('every handled audio or preview format is registered with the file panel', () => {
  for (const [platform, registered] of [['web', new Set(handledExtensions('web', true))], ['ios', new Set(handledExtensions('ios', true))]]) {
    for (const ext of ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'aiff', 'aif', 'pdf']) assert.ok(registered.has(ext), `${ext} on ${platform}`);
  }
  for (const ext of ['mp4', 'docx', 'heic']) assert.ok(handledExtensions('ios', true).includes(ext), ext);
});

test('previewLocalFile accepts only on-device URLs', async () => {
  assert.equal(await previewLocalFile({ url: async () => 'file:///tmp/a.pdf' }), 'file:///tmp/a.pdf');
  assert.equal(await previewLocalFile({ url: async () => 'blob:https://paseo.example/550e8400-e29b-41d4-a716-446655440000' }), 'blob:https://paseo.example/550e8400-e29b-41d4-a716-446655440000');
  await assert.rejects(previewLocalFile({ url: async () => 'https://example.com/a.pdf' }), /没有取得此设备上的预览文件/);
  await assert.rejects(previewLocalFile({ url: async () => 'blob:abc' }), /没有取得此设备上的预览文件/);
});

test('R135 MFO-4: file: URLs accept only an empty or localhost authority with an absolute path; remote authorities are rejected', async () => {
  const accepted = [
    'file:///tmp/a.pdf',
    'file:///Users/Ana/My Docs/report.pdf',
    'file://localhost/etc/ok.pdf',
    'file:///C:/Users/Ana/report.pdf',
  ];
  const rejected = [
    'file://evil.example/share/a.pdf',
    'file://server.lan/share/a.pdf',
    'file://127.0.0.1/share/a.pdf',
    'file://[::1]/share/a.pdf',
    'file://user:pass@localhost/share/a.pdf',
    'file://evil.example/C:/report.pdf',
    'https://evil.example/share/a.pdf',
    'not a url at all',
  ];
  for (const url of accepted) {
    assert.equal(await previewLocalFile({ url: async () => url }), url, `preview accepts on-device ${url}`);
    const calls = [];
    const share = async (content, options) => { calls.push([content, options]); return { action: 'sharedAction' }; };
    await shareOnIOS({ name: 'a.pdf', url: async () => url }, share);
    assert.deepEqual(calls, [[{ url, title: 'a.pdf' }, { subject: 'a.pdf' }]], `share receives local ${url} unchanged`);
  }
  for (const url of rejected) {
    await assert.rejects(previewLocalFile({ url: async () => url }), /没有取得此设备上的预览文件/, `preview rejects ${url}`);
    const calls = [];
    const share = async (content, options) => { calls.push([content, options]); return { action: 'sharedAction' }; };
    await assert.rejects(shareOnIOS({ name: 'a.pdf', url: async () => url }, share), /没有取得此设备上的文件/, `shareOnIOS rejects ${url}`);
    assert.equal(calls.length, 0, `share sheet is never called for rejected ${url}`);
  }
});

test('R135 MFO-4: blob: URLs require a well-formed trusted http(s) origin and id; opaque or malformed strings are rejected', async () => {
  const accepted = [
    'blob:https://paseo.example/550e8400-e29b-41d4-a716-446655440000',
    'blob:http://127.0.0.1:3000/2b7c9a1e-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
    'blob:https://paseo.example:8443/blob-id-123',
  ];
  const rejected = [
    'blob:abc',
    'blob:remote',
    'blob:',
    'blob:null/550e8400-e29b-41d4-a716-446655440000',
    'blob:javascript:alert(1)',
    'blob:data:text/html,<script>alert(1)</script>',
    'blob:file:///tmp/id',
    'blob:https:///malformed',
    'blob:https://paseo.example/',
    'blob:https://paseo.example',
    'blob:https://user:pass@paseo.example/id',
    'blob:https://paseo.example/id?token=1',
    'blob:https://paseo.example/id#frag',
    'blob:ftp://paseo.example/id',
    'https://paseo.example/id',
    'data:application/pdf;base64,AAAA',
    '',
  ];
  for (const url of accepted) {
    assert.equal(await previewLocalFile({ url: async () => url }), url, `trusted blob preview is accepted: ${url}`);
  }
  for (const url of rejected) {
    await assert.rejects(previewLocalFile({ url: async () => url }), /没有取得此设备上的预览文件/, `preview rejects malformed/untrusted blob ${url}`);
    const calls = [];
    const share = async (content, options) => { calls.push([content, options]); return { action: 'sharedAction' }; };
    await assert.rejects(shareOnIOS({ name: 'a.pdf', url: async () => url }, share), /没有取得此设备上的文件/, `shareOnIOS rejects non-local ${url}`);
    assert.equal(calls.length, 0);
  }
});

test('shareOnIOS shares local files with their name and refuses remote URLs', async () => {
  const calls = [];
  const share = async (content, options) => {
    calls.push([content, options]);
    return { action: 'sharedAction' };
  };
  await shareOnIOS({ name: 'a.pdf', url: async () => 'file:///tmp/a.pdf' }, share);
  assert.deepEqual(calls, [[{ url: 'file:///tmp/a.pdf', title: 'a.pdf' }, { subject: 'a.pdf' }]]);

  await assert.rejects(
    shareOnIOS({ name: 'b.pdf', url: async () => 'blob:remote' }, share),
    /没有取得此设备上的文件/,
  );
  assert.equal(calls.length, 1);
});

test('G3-MFO-04: sanitizeUiErrorMessage collapses lines, redacts URL creds/query/tokens and caps length', async () => {
  const mod = await import('../shared/file-actions.ts');
  assert.equal(typeof mod.sanitizeUiErrorMessage, 'function', 'shared sanitizeUiErrorMessage must be exported');
  const fakeGh = 'ghp_' + 'A'.repeat(24);
  const fakeSk = 'sk-' + 'B'.repeat(24);
  // D144-N: neutral repeated words keep the cap boundary real after shared redaction
  // (a single 400-char alphanumeric run is itself masked as a credential-like secret).
  const raw = new Error(`line1\nline2 https://user:pass@example.com/a/b?sig=xyz&k=1 Bearer tok_12345678 ${fakeGh} ${fakeSk} api_key=mysecret ` + 'neutral '.repeat(50));
  const cleaned = mod.sanitizeUiErrorMessage(raw);
  assert.ok(!cleaned.includes('\n') && !cleaned.includes('\r'));
  for (const forbidden of ['user:pass', 'pass@', 'sig=xyz', 'tok_12345678', fakeGh, fakeSk, 'mysecret']) {
    assert.ok(!cleaned.includes(forbidden), `must redact ${forbidden}: ${cleaned}`);
  }
  assert.ok(cleaned.length <= 300, `must cap at 300 chars, got ${cleaned.length}`);
});

// ---------------------------------------------------------------------------
// MFO-R46-01 (dispatch 137-D, audit-136-z2 §4.5): known host read-failure prose
// must never reach the Chinese UI verbatim. Verified first-hand in the real
// 0.22.2 host web bundle: readFile / readFileConditional throw
// `new Error("File unavailable.")` for any status other than "modified"; the web
// audio engine throws "AudioContext unavailable"; createPluginAudioOutput throws
// "Audio output is unavailable"; expo Share rejects with
// "Share is not supported in this browser". The delete path is already covered by
// handleDeleted()'s single Chinese notice and is NOT part of this mapping.
// ---------------------------------------------------------------------------

const HOST_READ_FAILURE_MESSAGES = [
  ['File unavailable.', '暂时无法读取此文件，可能被占用或权限不足，请稍后重试或使用其他应用打开。'],
  ['AudioContext unavailable', '当前浏览器无法初始化音频播放，请使用其他应用打开试听。'],
  ['Audio output is unavailable', '当前客户端未提供音频输出，请使用其他应用打开试听。'],
  ['Share is not supported in this browser', '当前浏览器不支持系统分享，请使用其他应用打开。'],
];

test('MFO-R46-01: known host read-failure strings map to Chinese in the UI error funnel', async () => {
  const mod = await import('../shared/file-actions.ts');
  for (const [raw, expected] of HOST_READ_FAILURE_MESSAGES) {
    assert.equal(mod.sanitizeUiErrorMessage(new Error(raw)), expected, `sanitize funnel: ${raw}`);
    assert.equal(mod.sanitizeUiErrorMessage(raw), expected, `plain string form: ${raw}`);
    // file-panel.tsx renders state.error through the funnel a second time: the
    // Chinese result must pass through unchanged (idempotent, not re-truncated).
    assert.equal(mod.sanitizeUiErrorMessage(expected), expected, `idempotent: ${raw}`);
  }
});

test('MFO-R46-01: the audio path maps the same host strings via playbackErrorMessage', async () => {
  const mod = await import('../shared/file-actions.ts');
  for (const [raw, expected] of HOST_READ_FAILURE_MESSAGES) {
    assert.equal(mod.playbackErrorMessage(new Error(raw)), expected, `playback funnel: ${raw}`);
  }
  // The existing playback mappings are untouched.
  assert.equal(mod.playbackErrorMessage(new Error('Playback stopped')), '播放已停止。');
  assert.equal(mod.playbackErrorMessage(new Error('Audio playback requires a user interaction')), '浏览器要求播放由用户操作触发，请再点一次“在 Paseo 内试听”。');
  assert.equal(mod.playbackErrorMessage(new Error('Network request failed')), '操作失败：Network request failed', 'unknown errors gain the Chinese failure prefix (MFO-R47-01)');
});

// ---------------------------------------------------------------------------
// MFO-R47-01 (dispatch 139, audit-138-z2 §2): the daemon passes Node fs errors
// through VERBATIM (getErrorMessage returns error.message; openFileForRead is a
// bare fs.open). The single funnel must classify them by error code, map every
// reachable fixed host string, strip absolute paths from unknown text, and stay
// idempotent (file-panel.tsx runs the funnel a second time on state.error).
// Host source anchors: fix-139/host-probe*.log (real 0.22.2 asar + web bundle).
// ---------------------------------------------------------------------------

const FS_EXPECTED = {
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
const FS_GENERIC = '读取文件失败，请稍后重试或使用其他应用打开。';

/** Assert a funnel result is the expected Chinese, leaks no path/code, and is idempotent. */
function assertChineseFunnel(raw, expected, label) {
  const once = sanitizeUiErrorMessage(raw);
  assert.equal(once, expected, `${label}: first pass`);
  assert.equal(sanitizeUiErrorMessage(once), expected, `${label}: second pass must be identical (idempotent)`);
  assert.ok(once.length <= 300, `${label}: capped`);
}

test('MFO-R47-01: real Node fs errors (live ENOENT/EISDIR/ENOTDIR with private paths) map to Chinese', async (t) => {
  const base = join(tmpdir(), `mfo-139-${process.pid}`);
  const dir = join(base, '私有 目录');
  const plainFile = join(base, 'blocker.txt');
  mkdirSync(dir, { recursive: true });
  writeFileSync(plainFile, 'x');
  t.after(() => { rmSync(base, { recursive: true, force: true }); });

  // Live ENOENT: the real Node message carries the absolute path with spaces + CJK.
  let enoent;
  try { openSync(join(dir, '不存在 的录音.mp3'), 'r'); } catch (error) { enoent = error; }
  assert.ok(enoent, 'ENOENT must be thrown');
  assert.equal(enoent.code, 'ENOENT');
  assert.ok(enoent.message.includes(dir), `real shape must carry the path: ${enoent.message}`);
  assertChineseFunnel(enoent, FS_EXPECTED.ENOENT, 'live ENOENT');
  assert.ok(!sanitizeUiErrorMessage(enoent).includes('mfo-139'), 'no temp-root fragment');

  // Live EISDIR: reading a directory handle fails with EISDIR on every platform.
  let eisdir;
  const fd = openSync(dir, 'r');
  try { readSync(fd, Buffer.alloc(1), 0, 1, 0); } catch (error) { eisdir = error; } finally { closeSync(fd); }
  assert.ok(eisdir, 'EISDIR must be thrown');
  assert.equal(eisdir.code, 'EISDIR');
  assertChineseFunnel(eisdir, FS_EXPECTED.EISDIR, 'live EISDIR');

  // Live ENOTDIR: a path segment is a regular file. Windows resolves this shape as
  // ENOENT instead; accept the platform's real code and assert its own exact mapping
  // (the ENOTDIR mapping itself is locked by the constructed-shape family test below).
  let enotdir;
  try { openSync(join(plainFile, 'child.mp3'), 'r'); } catch (error) { enotdir = error; }
  assert.ok(enotdir, 'a real fs error must be thrown');
  assert.ok(enotdir.code === 'ENOTDIR' || enotdir.code === 'ENOENT', `unexpected code ${enotdir.code}`);
  assert.ok(enotdir.message.includes(plainFile), `real shape must carry the path: ${enotdir.message}`);
  assertChineseFunnel(enotdir, FS_EXPECTED[enotdir.code], `live ${enotdir.code}`);
});

test('MFO-R47-01: every fs code family maps to Chinese, including host-prefixed and unknown E* codes', () => {
  const shapes = [
    ['EACCES', `EACCES: permission denied, open 'E:\\公司 私有目录\\机密 录音.mp3'`],
    ['EPERM', `EPERM: operation not permitted, open 'E:\\private\\secret.mp3'`],
    ['EBUSY', `EBUSY: resource busy or locked, open 'D:\\work\\locked 文档.docx'`],
    ['ENOENT', `ENOENT: no such file or directory, open '/home/zhangsan/private/gone.mp3'`],
    ['EMFILE', `EMFILE: too many open files, open 'E:\\music\\a.mp3'`],
    ['ENFILE', `ENFILE: file table overflow, open 'E:\\music\\a.mp3'`],
    ['EIO', `EIO: i/o error, read`],
    ['EISDIR', `EISDIR: illegal operation on a directory, read`],
    ['ENOTDIR', `ENOTDIR: not a directory, open 'E:\\file.txt\\child.mp3'`],
  ];
  for (const [code, message] of shapes) {
    assertChineseFunnel(new Error(message), FS_EXPECTED[code], code);
    assertChineseFunnel(message, FS_EXPECTED[code], `${code} plain string`);
    const out = sanitizeUiErrorMessage(message);
    for (const forbidden of ['E:\\', 'D:\\', '/home/', '私有', '机密', 'zhangsan', 'permission denied', code]) {
      assert.ok(!out.includes(forbidden), `${code}: must not leak ${forbidden}: ${out}`);
    }
  }
  // The host may prepend prose before the Node code; classification still wins.
  assertChineseFunnel(
    new Error(`RPC read failed: EBUSY: resource busy or locked, open 'E:\\私有\\locked.mp3'`),
    FS_EXPECTED.EBUSY,
    'host-prefixed EBUSY',
  );
  // Unknown E* codes and Node's UNKNOWN get the generic Chinese read failure.
  for (const message of [
    `ELOOP: too many symbolic links encountered, open 'E:\\loop\\a.mp3'`,
    `ENOSPC: no space left on device, read`,
    `UNKNOWN: unknown error, open 'E:\\私有\\x.mp3'`,
  ]) {
    assertChineseFunnel(new Error(message), FS_GENERIC, `generic: ${message}`);
  }
});

test('MFO-R47-01: newly reachable host fixed strings map to Chinese (transfer/not-a-file/too-large/scope/daemon-state/transport)', () => {
  const pairs = [
    // daemon file-explorer/service.js @7731/@8798/@9065 (readFileHandleChunks / sniff)
    ['File changed during transfer', '文件在传输过程中被修改，请重新打开后重试。'],
    // service.js @4377 (readExplorerFileBytes) / @6000 (streamExplorerFile) / @9564 (version)
    ['Requested path is not a file', '该路径不是文件（可能是文件夹），无法预览或试听。'],
    // web index bundle @798856 + daemon handleFileExplorerRequest maxBytes branch (dispatch 139 §3.2)
    ['File is too large to display', '文件过大，无法在应用内显示，请使用其他应用打开。'],
    // service.js ACCESS_OUTSIDE_WORKSPACE_MESSAGE @878 (resolveScopedPath)
    ['Access outside of workspace is not allowed', '该文件不在当前工作区范围内，无法读取。'],
    // daemon-state-guard.js DAEMON_STATE_ACCESS_MESSAGE (assertOutsideDaemonState in the read request)
    ['Access to Paseo daemon state is not allowed', '该文件属于 Paseo 内部状态，不允许读取。'],
    // web index bundle unavailableError() "Transport not connected" (DAEMON_CONNECTION_LOST)
    ['Transport not connected', '与主机的连接已断开，请检查连接后重试。'],
  ];
  for (const [raw, expected] of pairs) {
    assertChineseFunnel(new Error(raw), expected, raw);
    assertChineseFunnel(raw, expected, `${raw} plain string`);
  }
});

test('MFO-R47-01: host template errors (transfer incomplete / request timeout family) map to Chinese', () => {
  const pairs = [
    // web index bundle @799091: rejectWaitersForRequestId on a chunk-count mismatch
    ['File transfer incomplete: expected 1048576 bytes, received 524288.', '文件传输不完整，请重新打开后重试。'],
    // web index bundle waitForWithCancel: DAEMON_REQUEST_TIMEOUT shapes
    ['Timeout waiting for message (60000ms)', '读取超时，请稍后重试。'],
    ['No response to file_explorer_response after 60000ms', '读取超时，请稍后重试。'],
    ['file_explorer_response timed out (60000ms)', '读取超时，请稍后重试。'],
  ];
  for (const [raw, expected] of pairs) {
    assertChineseFunnel(new Error(raw), expected, raw);
  }
});

test('MFO-R47-01: unknown errors lose absolute paths (Windows/UNC/file:///POSIX, spaces+CJK) and gain a Chinese prefix', () => {
  const cases = [
    [`Something odd while opening 'E:\\Users\\张三\\My Documents\\secret plan.mp3'`, ['张三', 'secret plan', 'My Documents', 'E:\\']],
    [`cannot access '\\\\fileserver\\private share\\salary.xlsx' now`, ['fileserver', 'salary', 'private share']],
    [`failed to load file:///E:/Users/张三/music/song.mp3`, ['张三', 'song.mp3', 'file://']],
    [`open '/home/zhangsan/private/notes.md' failed`, ['zhangsan', 'notes.md', '/home/']],
    [`open 'E:/Users/张三/music/song.mp3' failed`, ['张三', 'song.mp3', 'E:/']],
    [`stat /var/lib/secret/data.bin failed`, ['/var/lib', 'data.bin']],
  ];
  for (const [raw, forbidden] of cases) {
    const out = sanitizeUiErrorMessage(new Error(raw));
    assert.ok(out.startsWith('操作失败：'), `unknown text needs the Chinese prefix: ${out}`);
    assert.ok(out.length <= 300);
    for (const f of forbidden) assert.ok(!out.includes(f), `must strip ${f}: ${out}`);
    assert.equal(sanitizeUiErrorMessage(out), out, `idempotent: ${raw}`);
  }
  // False-positive guards: plugin Chinese notices, slash prose, MIME types and normal URLs survive.
  const keep = [
    '音频 12.00 MB，超过 10.00 MB 的应用内试听上限，请使用“其他应用打开”试听。',
    '没有取得此设备上的预览文件，请重新打开后重试。',
    '文件已被删除或移动。',
    '输入/输出 错误',
    '此格式或当前客户端不支持应用内试听，请使用其他应用打开。',
  ];
  for (const raw of keep) assert.equal(sanitizeUiErrorMessage(raw), raw, `must not touch plugin Chinese: ${raw}`);
  const mime = sanitizeUiErrorMessage('audio/mpeg');
  assert.ok(mime.includes('audio/mpeg'), `MIME type must survive: ${mime}`);
  const url = sanitizeUiErrorMessage('Fetch failed for https://example.com/a/b?sig=abc');
  assert.ok(url.includes('https://example.com/a/b?[redacted]'), `normal URL host+path must survive: ${url}`);
  assert.ok(!url.includes('sig=abc'));
});

test('MFO-R47-01: paths crossing the 300-char truncation boundary never leak fragments (redact before cap)', () => {
  const longQuoted = 'neutral '.repeat(37) + ` open 'E:\\私有目录\\` + 'y'.repeat(300) + `.mp3'`;
  const out = sanitizeUiErrorMessage(new Error(longQuoted));
  assert.ok(out.length <= 300, `capped: ${out.length}`);
  for (const f of ['私有目录', 'E:\\', '.mp3', 'yyyy']) assert.ok(!out.includes(f), `no path fragment across the cap: ${f}`);
  assert.equal(sanitizeUiErrorMessage(out), out, 'idempotent after truncation');
  const longUnquoted = `fail E:\\` + 'a'.repeat(400) + ' tail';
  const out2 = sanitizeUiErrorMessage(longUnquoted);
  assert.ok(out2.length <= 300);
  assert.ok(!out2.includes('E:\\') && !out2.includes('aaaa'), 'unquoted long path stripped before cap');
  assert.equal(sanitizeUiErrorMessage(out2), out2);
});

test('MFO-R47-01: playbackErrorMessage never lets /decode/i preempt an fs error whose filename contains "decode"', () => {
  assert.equal(
    playbackErrorMessage(new Error(`EACCES: permission denied, open 'E:\\music\\decode playlist.mp3'`)),
    FS_EXPECTED.EACCES,
    'fs code wins over the broad decode match',
  );
  assert.equal(
    playbackErrorMessage(new Error(`EBUSY: resource busy or locked, open '/tmp/decode.mp3'`)),
    FS_EXPECTED.EBUSY,
  );
  // A path-bearing unknown error is not a decode failure either.
  const odd = playbackErrorMessage(new Error(`Strange failure open 'E:\\x\\decode.mp3'`));
  assert.ok(odd.startsWith('操作失败：') && !odd.includes('decode.mp3') && !odd.includes('无法解码'), odd);
  // Genuine decode failures keep their mapping.
  const decode = Object.assign(new Error('Unable to decode audio data'), { name: 'EncodingError' });
  assert.equal(playbackErrorMessage(decode), '当前设备无法解码此音频，请使用其他应用打开。');
  assert.equal(playbackErrorMessage(new Error('The operation was unable to decode audio data')), '当前设备无法解码此音频，请使用其他应用打开。');
});

// ---------------------------------------------------------------------------
// MFO-R47-01 R1 (dispatch 139 rework): UNQUOTED absolute paths whose segments
// contain spaces must be redacted whole — the former scanner stopped at the
// first space and leaked `smith\My Docs\a.txt` / `y.txt`. Better over-redact
// than leak: after an absolute-path start, continuation segments that still
// look path-like (separator / filename / CJK directory name) are consumed too.
// ---------------------------------------------------------------------------

test('MFO-R47-01 R1: unquoted absolute paths with spaces are fully redacted (Windows/UNC/file:///POSIX, CJK, multi-path)', () => {
  const cases = [
    // The two exact strings the master measured leaking on db15a7d.
    ['failed reading C:\\Users\\bob smith\\My Docs\\a.txt now', ['bob smith', 'My Docs', 'a.txt', 'C:\\', 'smith\\']],
    ['bad /home/bob/x y.txt', ['y.txt', '/home/', 'bob']],
    // Chinese directory names with spaces, unquoted.
    ['读取失败 D:\\工作 文档\\项目 报告\\最终 版.pdf 请重试', ['工作 文档', '项目 报告', '最终 版', 'D:\\', '.pdf']],
    // Two paths in one sentence: both fully redacted.
    ['open C:\\a b\\c.txt and /home/x y/z.md failed', ['a b', 'c.txt', 'y/z.md', 'C:\\', '/home/']],
    // UNC with spaces, unquoted.
    ['cannot access \\\\fileserver\\share name\\dir file.txt now', ['fileserver', 'share name', 'dir file', 'file.txt']],
    // file:// with spaces.
    ['failed file:///E:/my docs/a b.txt', ['my docs', 'a b.txt', 'file://']],
    // Forward-slash Windows drive with spaces.
    ['open E:/Users/bob smith/x.txt failed', ['bob smith', 'x.txt', 'E:/']],
  ];
  for (const [raw, forbidden] of cases) {
    const out = sanitizeUiErrorMessage(new Error(raw));
    for (const f of forbidden) assert.ok(!out.includes(f), `R1 must redact ${f}: ${out}`);
    // Unknown Latin-start text gains the Chinese prefix; already-Chinese text passes through.
    if (/^[\u4e00-\u9fff]/.test(raw)) assert.ok(out.includes('[路径已隐藏]'), `Chinese-start text keeps its wording: ${out}`);
    else assert.ok(out.startsWith('操作失败：'), `unknown text keeps the Chinese prefix: ${out}`);
    assert.ok(out.length <= 300, `capped: ${out.length}`);
    assert.equal(sanitizeUiErrorMessage(out), out, `idempotent: ${raw}`);
  }
});

test('MFO-R47-01 R1: over-redaction never eats normal URLs, slash prose, MIME types or plugin Chinese', () => {
  // No absolute path present: nothing is treated as a path.
  assert.equal(sanitizeUiErrorMessage('输入/输出 and/or audio/mpeg'), '输入/输出 and/or audio/mpeg');
  assert.equal(sanitizeUiErrorMessage('audio/mpeg'), '操作失败：audio/mpeg');
  const url = sanitizeUiErrorMessage('Fetch failed for https://example.com/a/b?sig=abc');
  assert.ok(url.includes('https://example.com/a/b?[redacted]'), `normal URL survives: ${url}`);
  // A normal URL right after a path is preserved (extension stops at a URL scheme).
  const mixed = sanitizeUiErrorMessage('open C:\\a b\\c.txt https://example.com/docs');
  assert.ok(mixed.includes('https://example.com/docs'), `URL after path survives: ${mixed}`);
  assert.ok(!mixed.includes('c.txt'), `path still redacted: ${mixed}`);
  assert.equal(sanitizeUiErrorMessage(mixed), mixed, 'idempotent');
  // Plugin Chinese notices pass through untouched.
  const keep = [
    '音频 12.00 MB，超过 10.00 MB 的应用内试听上限，请使用“其他应用打开”试听。',
    '文件已被删除或移动。',
    '没有取得此设备上的预览文件，请重新打开后重试。',
  ];
  for (const raw of keep) assert.equal(sanitizeUiErrorMessage(raw), raw, `must not touch: ${raw}`);
  // A path crossing the cap boundary with spaces still leaks nothing.
  const long = 'neutral '.repeat(35) + ' open C:\\私有 目录\\' + 'q'.repeat(200) + ' 文件.mp3';
  const out = sanitizeUiErrorMessage(long);
  assert.ok(out.length <= 300);
  for (const f of ['私有 目录', 'C:\\', '.mp3', 'qqqq']) assert.ok(!out.includes(f), `no fragment across cap: ${f}`);
  assert.equal(sanitizeUiErrorMessage(out), out);
});

// ---------------------------------------------------------------------------
// MFO-01 (dispatch 207-D, audit-205-c §2.1): the production display funnel must
// mask ordinary email addresses in UNKNOWN frontend errors, not only URL
// credentials. These tests call the exported production funnels directly; they
// never pass redaction flags by hand. Expected order is unchanged: paths ->
// credentials/URL query -> emails -> 300-char cap, and the funnel stays
// idempotent on the already-localized result.
// ---------------------------------------------------------------------------

test('MFO-01: sanitizeUiErrorMessage masks ordinary emails in unknown errors (plain, plus-tag, URL-embedded, URL userinfo credential order)', () => {
  assert.equal(
    sanitizeUiErrorMessage(new Error('Upload failed for alice@example.com while saving screenshot.png')),
    '操作失败：Upload failed for [邮箱已隐藏] while saving screenshot.png',
  );
  assert.equal(
    sanitizeUiErrorMessage('TypeError: cannot read property of alice@example.com'),
    '操作失败：TypeError: cannot read property of [邮箱已隐藏]',
  );
  // Plus-tagged local parts (RFC 5321 subaddressing) are one address and must vanish whole.
  assert.equal(
    sanitizeUiErrorMessage(new Error('contact alice+support@example.co.uk for help')),
    '操作失败：contact [邮箱已隐藏] for help',
  );
  // 218-A / 217-M master (Z2-SHARED-03): RFC 5322 atext includes `/`, so an address glued
  // after a URL path is scanned as one over-long local part and the WHOLE path-bearing span
  // is masked. The URL path no longer survives here, but no address fragment leaks (safe
  // over-masking; normal URLs without an `@` and URL userinfo credentials are unchanged).
  assert.equal(
    sanitizeUiErrorMessage('GET https://tracker.example.com/click/alice+tag@example.org failed'),
    // 229-1 U1: ":" is a fixed left delimiter, so the colon before the old "//" span stays raw
    // and the address-bearing path/authority after it is the masked span (category A2).
    '操作失败：GET https:[邮箱已隐藏] failed',
  );
  // URL userinfo keeps the historical credential placeholder (`[redacted]`); the
  // full address never survives even when the username is a plus-tagged email.
  assert.equal(
    sanitizeUiErrorMessage('GET https://alice+tag@example.org/private failed'),
    '操作失败：GET https://[redacted]@example.org/private failed',
  );
  // A Chinese-start error keeps its own wording (no doubled `操作失败：` prefix) and
  // the masked result passes the second display pass unchanged.
  const chineseRaw = '上传失败：alice@example.com 的文件无法保存';
  const chinese = sanitizeUiErrorMessage(chineseRaw);
  assert.equal(chinese, '上传失败：[邮箱已隐藏] 的文件无法保存');
  assert.equal(sanitizeUiErrorMessage(chinese), chinese);
  assert.equal(playbackErrorMessage(new Error(chineseRaw)), chinese);
});

test('MFO-01: playbackErrorMessage masks bob@example.org in an AudioContext unavailable prefixed fallback', () => {
  const result = playbackErrorMessage(new Error('AudioContext unavailable: user bob@example.org denied'));
  assert.equal(result, '操作失败：AudioContext unavailable: user [邮箱已隐藏] denied');
  assert.ok(!result.includes('bob@example.org') && !result.includes('example.org'), `playback error leaked email: ${result}`);
  assert.equal(sanitizeUiErrorMessage(result), result, 'second display pass is idempotent');
  assert.equal(playbackErrorMessage(result), result, 'playback funnel is idempotent on its own output');
});

test('MFO-01: emails crossing the 300-char truncation boundary are redacted before cap with no fragments and idempotent', () => {
  const prefix = '操作失败：';
  // 288 neutral chars + 5-char prefix + 7-char placeholder = exactly 300. In the
  // raw error the address starts at 288 and runs to 305, across the cap boundary;
  // on the old funnel it leaked `alice@` (and the rest of the domain was cut).
  const neutral = 'neutral '.repeat(36);
  const boundary = sanitizeUiErrorMessage(neutral + 'alice@example.com');
  assert.equal(boundary, prefix + neutral + '[邮箱已隐藏]');
  assert.equal(boundary.length, 300, `expected exactly the 300-char cap, got ${boundary.length}`);
  for (const fragment of ['alice', 'example.com', '@']) {
    assert.ok(!boundary.includes(fragment), `no email fragment across the cap: ${fragment}: ${boundary}`);
  }
  assert.equal(sanitizeUiErrorMessage(boundary), boundary, 'idempotent at the cap boundary');

  // The address begins so late that the placeholder itself falls beyond the cap:
  // redaction happens first, so the truncated tail is neutral prose plus `…`,
  // never a local part, domain fragment or bare `@`.
  const over = sanitizeUiErrorMessage('neutral '.repeat(37) + 'bob@example.org');
  assert.ok(over.length <= 300, `capped: ${over.length}`);
  assert.ok(over.startsWith('操作失败：'), over);
  for (const fragment of ['bob', 'example.org', 'example', '@']) {
    assert.ok(!over.includes(fragment), `no email fragment past the cap: ${fragment}: ${over}`);
  }
  assert.equal(sanitizeUiErrorMessage(over), over, 'idempotent after truncation');

  // A long local part is removed whole before truncation, with the reason kept.
  const longLocal = sanitizeUiErrorMessage('neutral '.repeat(35) + 'alice.with.a.long.local.part@example.com denied');
  assert.equal(longLocal, prefix + 'neutral '.repeat(35) + '[邮箱已隐藏] denied');
  assert.ok(!longLocal.includes('alice') && !longLocal.includes('example.com'));
  assert.equal(sanitizeUiErrorMessage(longLocal), longLocal);
});

test('MFO-01: email masking keeps existing normal URLs, MIME types and plugin Chinese intact', () => {
  assert.equal(sanitizeUiErrorMessage('audio/mpeg'), '操作失败：audio/mpeg');
  assert.equal(sanitizeUiErrorMessage('audio/mp4'), '操作失败：audio/mp4');
  assert.equal(sanitizeUiErrorMessage('输入/输出 and/or audio/mpeg'), '输入/输出 and/or audio/mpeg');
  assert.equal(
    sanitizeUiErrorMessage('Fetch failed for https://example.com/a/b?sig=abc'),
    '操作失败：Fetch failed for https://example.com/a/b?[redacted]',
  );
  assert.equal(
    sanitizeUiErrorMessage('GET https://example.com/docs/audio.mp4'),
    '操作失败：GET https://example.com/docs/audio.mp4',
  );
  for (const notice of [
    '音频 12.00 MB，超过 10.00 MB 的应用内试听上限，请使用“其他应用打开”试听。',
    '没有取得此设备上的预览文件，请重新打开后重试。',
    '文件已被删除或移动。',
  ]) {
    assert.equal(sanitizeUiErrorMessage(notice), notice, `plugin Chinese untouched: ${notice}`);
  }
});

// ---------------------------------------------------------------------------
// EMAIL-01 (dispatch 215-A / 213-M shared master): sentence-final punctuation,
// long local parts / domain labels and asset/semver readability.
// ---------------------------------------------------------------------------

test('EMAIL-01 (215-A): sanitizeUiErrorMessage masks sentence-final/dash/ellipsis/Markdown/CJK-adjacent and long-label emails completely', () => {
  const longLocal = `${'a'.repeat(36)}@example.com`;
  const longLocal64 = `${'a'.repeat(64)}@example.com`;
  const longLabel = `alice@${'d'.repeat(40)}.example.com`;
  const cases = [
    // 229-1 U1 closed delimiters: ASCII "." "-" "*" "*" are not stops and are swallowed with
    // the span; backtick is a RIGHT stop only; glued prose after "." is swallowed; Chinese
    // curly quotes “ ” and the colon in 上传失败： remain outside. Privacy fragments below stay forbidden.
    ['Upload failed for alice@example.com.', '操作失败：Upload failed for [邮箱已隐藏]'],
    ['Upload failed for alice@example.com-', '操作失败：Upload failed for [邮箱已隐藏]'],
    ['Upload failed for alice@example.com...', '操作失败：Upload failed for [邮箱已隐藏]'],
    ['**alice@example.com.**', '操作失败：[邮箱已隐藏]'],
    ['`alice@example.com.`', '操作失败：[邮箱已隐藏]`'],
    ['上传失败：alice@example.com.文件无法保存', '上传失败：[邮箱已隐藏]'],
    ['联系 alice@example.com.谢谢', '联系 [邮箱已隐藏]'],
    ['“alice@example.com.”', '操作失败：“[邮箱已隐藏]”'],
    ['alice@example.com.— next', '操作失败：[邮箱已隐藏] next'],
    ["o'brien@example.com.", '操作失败：[邮箱已隐藏]'],
    ['alice!@example.com.', '操作失败：[邮箱已隐藏]'],
    [`contact ${longLocal}.`, '操作失败：contact [邮箱已隐藏]'],
    [`contact ${longLocal64}.`, '操作失败：contact [邮箱已隐藏]'],
    [`contact ${longLabel}.`, '操作失败：contact [邮箱已隐藏]'],
    ['user@163.com.', '操作失败：[邮箱已隐藏]'],
    ['first alice@example.com. second bob@example.org- done', '操作失败：first [邮箱已隐藏] second [邮箱已隐藏] done'],
  ];
  for (const [raw, expected] of cases) {
    const out = sanitizeUiErrorMessage(new Error(raw));
    assert.equal(out, expected, `exact masked display for ${raw}`);
    assert.equal(sanitizeUiErrorMessage(raw), expected, `plain string form: ${raw}`);
    assert.equal(sanitizeUiErrorMessage(out), out, `idempotent: ${raw}`);
    for (const fragment of ['alice', 'bob@', 'example.com', 'example.org', '163.com', 'aaaa', 'dddddddd', "o'brien"]) {
      assert.ok(!out.includes(fragment), `no plaintext fragment ${fragment} from ${raw}: ${out}`);
    }
    assert.ok(!out.includes('[redacted]@'), `long emails must not be half-masked: ${out}`);
  }
  assert.equal(
    playbackErrorMessage(new Error('AudioContext unavailable: user bob@example.org.')),
    '操作失败：AudioContext unavailable: user [邮箱已隐藏]',
  );
});

test('EMAIL-01 (215-A): sanitizeUiErrorMessage redacts before the 300-char cap at every straddling boundary (trailing period included)', () => {
  const filler = 'neutral '.repeat(60);
  let sawMaskedPlaceholder = 0;
  for (let prefixLength = 0; prefixLength <= 360; prefixLength += 1) {
    const raw = `${filler.slice(0, prefixLength)}alice@example.com.`;
    const out = sanitizeUiErrorMessage(raw);
    assert.ok(out.length <= MAX_UI_ERROR_CHARS, `bounded at ${prefixLength}: ${out.length}`);
    for (const fragment of ['alice', 'example.com', 'example.co', '@ex', 'lice@', 'e.com']) {
      assert.ok(!out.includes(fragment), `prefixLength=${prefixLength} must not leak ${fragment}: ${out}`);
    }
    assert.equal(sanitizeUiErrorMessage(out), out, `idempotent at ${prefixLength}`);
    if (out.includes('[邮箱已隐藏]')) sawMaskedPlaceholder += 1;
  }
  assert.ok(sawMaskedPlaceholder > 200, `ordinary lengths carry the full email placeholder (${sawMaskedPlaceholder} cases)`);
  const emphasized = sanitizeUiErrorMessage(`${'neutral '.repeat(39)}**alice@example.com.**`);
  assert.ok(emphasized.length <= MAX_UI_ERROR_CHARS);
  for (const fragment of ['alice', 'example.com', 'example.co', '@ex', 'lice@', 'e.com']) {
    assert.ok(!emphasized.includes(fragment), `wrapped address across the cap leaked ${fragment}: ${emphasized}`);
  }
  assert.equal(sanitizeUiErrorMessage(emphasized), emphasized);
});

test('EMAIL-01 (215-A) updated by 229-1 U2: asset multipliers are masked; exact P2 semver package coordinates remain readable', () => {
  for (const raw of [
    'Cannot decode icon@2x.webp or sprite@3x.png',
    'Cannot decode assets/icon@2x.png',
  ]) {
    const out = sanitizeUiErrorMessage(raw);
    assert.equal(out, raw.startsWith('Cannot decode assets/') ? '操作失败：Cannot decode [邮箱已隐藏]' : '操作失败：Cannot decode [邮箱已隐藏] or [邮箱已隐藏]', `U2 masks asset multipliers: ${raw}`);
    for (const rawToken of raw.split(' ').filter((part) => part.includes('@'))) {
      assert.ok(!out.includes(rawToken), `asset token must not survive: ${rawToken}`);
    }
    assert.equal(sanitizeUiErrorMessage(out), out, `idempotent masked asset: ${raw}`);
  }
  for (const raw of [
    'Cannot resolve package left-pad@1.3.0-rc from registry',
    'mypkg@1.2.3-rc.1',
  ]) {
    const out = sanitizeUiErrorMessage(raw);
    assert.equal(out, `操作失败：${raw}`, `kept readable: ${raw}`);
    assert.ok(!out.includes('[邮箱已隐藏]'), `not masked as email: ${raw}`);
    assert.equal(sanitizeUiErrorMessage(out), out, `idempotent readable text: ${raw}`);
  }
});

// ---------------------------------------------------------------------------
// R135 r2 (242-MFO-r135-rev): REV-04 paseo://app blob origin + REV-06 four-slash UNC file URLs.
// ---------------------------------------------------------------------------

async function withSimulatedLocation(location, run) {
  const hadOwn = Object.prototype.hasOwnProperty.call(globalThis, 'location');
  const previous = hadOwn ? Object.getOwnPropertyDescriptor(globalThis, 'location') : undefined;
  Object.defineProperty(globalThis, 'location', { value: location, configurable: true, writable: true });
  try {
    return await run();
  } finally {
    if (hadOwn && previous) Object.defineProperty(globalThis, 'location', previous);
    else delete globalThis.location;
  }
}

test('R135-REV-04: isTrustedBlobUrl accepts trusted blob protocols without a page origin and enforces strict canonical same-origin when given one', async () => {
  const mod = await import('../shared/file-actions.ts');
  assert.equal(typeof mod.isTrustedBlobUrl, 'function', 'isTrustedBlobUrl(rawUrl, pageOrigin?) is exported for contract tests');
  const { isTrustedBlobUrl } = mod;
  const paseoBlob = 'blob:paseo://app/550e8400-e29b-41d4-a716-446655440000';
  const httpsBlob = 'blob:https://app.example/550e8400-e29b-41d4-a716-446655440000';
  const httpBlob = 'blob:http://127.0.0.1:3000/550e8400-e29b-41d4-a716-446655440000';

  // No page origin: allow only valid trusted protocols with a non-empty path id.
  for (const url of [paseoBlob, httpsBlob, httpBlob, 'blob:paseo://app/uuid-123', 'blob:https://app.example/a_b~c.d-e']) {
    assert.equal(isTrustedBlobUrl(url), true, `trusted protocol without page origin: ${url}`);
    assert.equal(isTrustedBlobUrl(url, undefined), true, `explicit undefined page origin: ${url}`);
  }
  for (const url of [
    'blob:null/550e8400-e29b-41d4-a716-446655440000',
    'blob:paseo://evil/uuid',
    'blob:paseo://app.evil/uuid',
    'blob:paseo://app:123/uuid',
    'blob:paseo://app/',
    'blob:paseo://app',
    'blob:paseo://app/uuid/extra',
    'blob:paseo://app/uuid?x=1',
    'blob:paseo://app/uuid#frag',
    'blob:paseo://app/ uuid',
    'blob:paseo://app/uuid\n',
    'blob:paseo://app/uuid\t',
    'blob:paseo://app/uuid\\evil',
    'blob:https:///uuid',
    'blob:https://app.example/',
    'blob:https://app.example',
    'blob:https://app.example/uuid/more',
    'blob:https://app.example/uuid?x=1',
    'blob:https://user:pass@app.example/uuid',
    'blob:abc',
    'blob:',
    'blob:ftp://app.example/uuid',
    'blob:file:///tmp/uuid',
    'blob:javascript:alert(1)',
    'blob:data:text/html,<script>alert(1)</script>',
    ' blob:paseo://app/uuid',
    'blob:paseo://app/uuid ',
    'https://app.example/uuid',
  ]) {
    assert.equal(isTrustedBlobUrl(url), false, `fail-closed without page origin: ${JSON.stringify(url)}`);
  }

  // Valid page origins force strict same-origin equality, including the desktop paseo://app origin.
  assert.equal(isTrustedBlobUrl(paseoBlob, 'paseo://app'), true);
  assert.equal(isTrustedBlobUrl(paseoBlob, 'paseo://app/'), true, 'page origin trailing slash canonicalizes');
  for (const url of [httpsBlob, httpBlob, 'blob:paseo://app.evil/uuid', 'blob:paseo://evil/uuid']) {
    assert.equal(isTrustedBlobUrl(url, 'paseo://app'), false, `paseo://app page rejects every cross-origin blob: ${url}`);
  }
  assert.equal(isTrustedBlobUrl(httpsBlob, 'https://app.example'), true);
  assert.equal(isTrustedBlobUrl(httpsBlob, 'https://app.example:443'), true, 'default https port canonicalizes to same origin');
  for (const url of [paseoBlob, httpBlob, 'blob:https://evil.example/uuid', 'blob:http://app.example/uuid', 'blob:https://app.example:8443/uuid']) {
    assert.equal(isTrustedBlobUrl(url, 'https://app.example'), false, `https://app.example page rejects cross-origin ${url}`);
  }
  assert.equal(isTrustedBlobUrl(httpBlob, 'http://127.0.0.1:3000'), true);
  assert.equal(isTrustedBlobUrl('blob:http://127.0.0.1:3001/uuid', 'http://127.0.0.1:3000'), false, 'different port is cross-origin');
  assert.equal(isTrustedBlobUrl('blob:https://127.0.0.1:3000/uuid', 'http://127.0.0.1:3000'), false, 'different scheme is cross-origin');

  // Opaque/invalid explicit page origins fail closed rather than silently skipping comparison.
  for (const badOrigin of ['null', '', '   ', 'paseo://evil', 'paseo://app:123', 'javascript:alert(1)', 'not an origin']) {
    assert.equal(isTrustedBlobUrl(paseoBlob, badOrigin), false, `invalid page origin fails closed: ${JSON.stringify(badOrigin)}`);
    assert.equal(isTrustedBlobUrl(httpsBlob, badOrigin), false, `invalid page origin fails closed for https blob: ${JSON.stringify(badOrigin)}`);
  }
});

test('R135-REV-04: previewLocalFile on a desktop paseo://app page rejects cross-origin blob:https://evil.com (no fail-open) and accepts same-origin blob:paseo://app', async () => {
  const sameOrigin = 'blob:paseo://app/550e8400-e29b-41d4-a716-446655440000';
  const crossOrigin = 'blob:https://evil.com/550e8400-e29b-41d4-a716-446655440000';
  for (const location of [
    { origin: 'paseo://app', protocol: 'paseo:', host: 'app', href: 'paseo://app/' },
    // Chromium may serialize a custom scheme's origin as "null"; protocol+host still identifies paseo://app.
    { origin: 'null', protocol: 'paseo:', host: 'app', href: 'paseo://app/' },
  ]) {
    await withSimulatedLocation(location, async () => {
      // RED on b0d95db: this was accepted (fail-open) on a paseo page because only http(s) pages compared origins.
      await assert.rejects(
        previewLocalFile({ url: async () => crossOrigin }),
        /没有取得此设备上的预览文件/,
        `paseo page origin ${location.origin} must reject cross-origin ${crossOrigin}`,
      );
      // RED on b0d95db: the desktop same-origin paseo blob was rejected because outer URL.origin is "null".
      assert.equal(await previewLocalFile({ url: async () => sameOrigin }), sameOrigin, `paseo page origin ${location.origin} accepts same-origin paseo blob`);
      await assert.rejects(previewLocalFile({ url: async () => 'blob:https://app.example/uuid' }), /没有取得此设备上的预览文件/);
      await assert.rejects(previewLocalFile({ url: async () => 'blob:null/uuid' }), /没有取得此设备上的预览文件/);
    });
  }
  // A normal https page still accepts only its own origin blobs.
  await withSimulatedLocation({ origin: 'https://app.example', protocol: 'https:', host: 'app.example' }, async () => {
    assert.equal(await previewLocalFile({ url: async () => 'blob:https://app.example/uuid' }), 'blob:https://app.example/uuid');
    await assert.rejects(previewLocalFile({ url: async () => crossOrigin }), /没有取得此设备上的预览文件/);
    await assert.rejects(previewLocalFile({ url: async () => sameOrigin }), /没有取得此设备上的预览文件/);
  });
  // An opaque "null" origin on an http(s) page must fail closed, not be reconstructed into a trusted origin.
  await withSimulatedLocation({ origin: 'null', protocol: 'https:', host: 'app.example' }, async () => {
    await assert.rejects(previewLocalFile({ url: async () => 'blob:https://app.example/uuid' }), /没有取得此设备上的预览文件/);
    await assert.rejects(previewLocalFile({ url: async () => sameOrigin }), /没有取得此设备上的预览文件/);
  });
});

test('R135-REV-06: four-or-more-slash UNC-style file URLs are rejected while file:///C:, file:///var and file://localhost stay accepted', async () => {
  const mod = await import('../shared/file-actions.ts');
  const accepted = [
    'file:///C:/Users/Ana/report.pdf',
    'file:///var/tmp/report.pdf',
    'file://localhost/var/tmp/report.pdf',
    'file:///tmp/a.pdf',
  ];
  const uncRejected = [
    'file:////evil.example/share/a.pdf',
    'file:////server/share/a.pdf',
    'file://///server/share/a.pdf',
    'file://////evil.example/share/a.pdf',
    'file:////tmp/a.pdf',
    'file://localhost//server/share/a.pdf',
    'file://localhost///evil.example/share/a.pdf',
  ];
  for (const url of accepted) {
    assert.equal(await previewLocalFile({ url: async () => url }), url, `legal absolute local file stays accepted: ${url}`);
    if (typeof mod.isOnDeviceFileUrl === 'function') {
      assert.equal(mod.isOnDeviceFileUrl(url), true, `isOnDeviceFileUrl accepts ${url}`);
    }
    const calls = [];
    const share = async (content, options) => { calls.push([content, options]); return { action: 'sharedAction' }; };
    await shareOnIOS({ name: 'a.pdf', url: async () => url }, share);
    assert.deepEqual(calls, [[{ url, title: 'a.pdf' }, { subject: 'a.pdf' }]]);
  }
  for (const url of uncRejected) {
    // RED on b0d95db: parsed hostname is empty and pathname starts with "//", so all of these were accepted.
    await assert.rejects(previewLocalFile({ url: async () => url }), /没有取得此设备上的预览文件/, `preview rejects UNC-style ${url}`);
    if (typeof mod.isOnDeviceFileUrl === 'function') {
      assert.equal(mod.isOnDeviceFileUrl(url), false, `isOnDeviceFileUrl rejects UNC-style ${url}`);
    }
    const calls = [];
    const share = async (content, options) => { calls.push([content, options]); return { action: 'sharedAction' }; };
    await assert.rejects(shareOnIOS({ name: 'a.pdf', url: async () => url }, share), /没有取得此设备上的文件/, `shareOnIOS rejects UNC-style ${url}`);
    assert.equal(calls.length, 0, `share sheet never called for UNC-style ${url}`);
  }
});

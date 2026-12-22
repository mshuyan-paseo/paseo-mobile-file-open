import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AUDIO_PREVIEW_LIMIT_BYTES,
  audioMime,
  canPreview,
  formatFileSize,
  handledExtensions,
  playbackErrorMessage,
  previewKind,
  previewLocalFile,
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
  assert.equal(playbackErrorMessage(new Error('Network request failed')), 'Network request failed');
  assert.equal(playbackErrorMessage('plain text'), 'plain text');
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
  assert.equal(await previewLocalFile({ url: async () => 'blob:abc' }), 'blob:abc');
  await assert.rejects(previewLocalFile({ url: async () => 'https://example.com/a.pdf' }), /没有取得此设备上的预览文件/);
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
  const raw = new Error(`line1\nline2 https://user:pass@example.com/a/b?sig=xyz&k=1 Bearer tok_12345678 ${fakeGh} ${fakeSk} api_key=mysecret ` + 'z'.repeat(400));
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
  assert.equal(mod.playbackErrorMessage(new Error('Network request failed')), 'Network request failed', 'unknown errors still pass through');
});

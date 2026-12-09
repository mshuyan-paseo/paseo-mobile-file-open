import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FILE_EXTENSIONS,
  audioMime,
  canPreview,
  previewKind,
  previewLocalFile,
  shareOnIOS,
  toBase64,
} from '../shared/file-actions.ts';

test('toBase64 matches Node for every padding length and large chunked input', () => {
  for (let length = 0; length <= 9; length++) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 97 + 13) & 255);
    assert.equal(toBase64(bytes), Buffer.from(bytes).toString('base64'), `length ${length}`);
  }
  const large = Uint8Array.from({ length: 100_003 }, (_, i) => (i * 31 + 7) & 255);
  assert.equal(toBase64(large), Buffer.from(large).toString('base64'));
});

test('audioMime normalizes case and leading dot and rejects non-audio', () => {
  assert.equal(audioMime('MP3'), 'audio/mpeg');
  assert.equal(audioMime('.m4a'), 'audio/mp4');
  assert.equal(audioMime('opus'), 'audio/ogg');
  assert.equal(audioMime('mp4'), null);
  assert.equal(audioMime('wma'), null);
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
  for (const extension of FILE_EXTENSIONS) {
    const kind = previewKind(extension);
    assert.equal(canPreview(kind, 'web'), extension === 'pdf', extension);
  }
});

test('every handled audio or preview format is registered with the file panel', () => {
  const registered = new Set(FILE_EXTENSIONS);
  assert.equal(registered.size, FILE_EXTENSIONS.length, 'no duplicate extensions');
  for (const ext of ['wav', 'mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'aiff', 'aif', 'mp4', 'pdf', 'docx', 'heic']) {
    assert.ok(registered.has(ext), ext);
  }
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

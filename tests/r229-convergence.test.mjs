import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { AUDIO_EXTENSIONS, handledExtensions } from '../shared/file-actions.ts';

const readRepoFile = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

test('R229 D-B4: the 0.23.0 panel always takes over audio without a legacy playAudio capability flag', () => {
  // Paseo >=0.23.0 always provides playAudio, so the old client-capability parameter is dead.
  assert.equal(handledExtensions.length, 1, 'handledExtensions no longer takes a legacy canPlayAudio flag');
  assert.deepEqual(handledExtensions('web'), [...AUDIO_EXTENSIONS, 'pdf']);
  // A stale JS caller passing `false` cannot re-enable the removed old-host behavior.
  assert.deepEqual(handledExtensions('web', false), [...AUDIO_EXTENSIONS, 'pdf']);
  for (const platform of ['ios', 'android', 'macos', 'windows', 'linux']) {
    const extensions = handledExtensions(platform);
    for (const audio of AUDIO_EXTENSIONS) {
      assert.ok(extensions.includes(audio), `${platform} must take over ${audio}`);
    }
    assert.ok(extensions.includes('pdf'), `${platform} must keep PDF preview`);
  }
});

test('R229 D-B4: nullable legacy playAudio fallbacks are removed from the panel, operations and extension registry', () => {
  const filePanel = readRepoFile('client/file-panel.tsx');
  const operations = readRepoFile('client/panel-operations.ts');
  const actions = readRepoFile('shared/file-actions.ts');
  const entry = readRepoFile('index.client.tsx');
  assert.doesNotMatch(filePanel, /playAudio\s*:\s*[^;\n]*\|\s*null/, 'FilePanel props must not accept nullable playAudio');
  assert.doesNotMatch(filePanel, /\bplayAudio\s*&&/, 'the listen button must not be gated on a nullable playAudio');
  assert.doesNotMatch(operations, /playAudio\s*:\s*[^;\n]*\|\s*null/, 'PanelOperationsDeps.playAudio must not be nullable');
  assert.doesNotMatch(operations, /!\s*playAudio\b/, 'operations must not keep the unreachable missing-playAudio branch');
  assert.doesNotMatch(actions, /\bcanPlayAudio\b/, 'the extension registry must not keep the legacy capability flag');
  assert.doesNotMatch(entry, /handledExtensions\([^)]*,/, 'the entry must register audio unconditionally');
});

test('R229 SDK 0.23.0: sdk-mock DirectoryFieldValueSchema mirrors the real protocol schema', async () => {
  const mock = await import('../scripts/ui-structure/sdk-mock.ts');
  const protocol = await import('@getpaseo/protocol/provider-config');
  assert.ok(mock.DirectoryFieldValueSchema, 'the 10th root export must exist on the standard SDK mock');
  const cases = [
    { mode: 'managed' },
    { mode: 'custom', path: '/srv/work tree' },
    { mode: 'custom', path: '  /srv/work tree  ' },
    { mode: 'custom', path: '' },
    { mode: 'custom', path: '   ' },
    { mode: 'custom', path: 42 },
    { mode: 'custom' },
    { mode: 'managed', path: '/ignored' },
    { mode: 'other' },
    {},
    null,
  ];
  for (const input of cases) {
    const actual = mock.DirectoryFieldValueSchema.safeParse(input);
    const expected = protocol.DirectoryFieldValueSchema.safeParse(input);
    assert.equal(actual.success, expected.success, `success parity for ${JSON.stringify(input)}`);
    if (actual.success && expected.success) {
      assert.deepEqual(actual.data, expected.data, `parsed value parity for ${JSON.stringify(input)}`);
    }
  }
});

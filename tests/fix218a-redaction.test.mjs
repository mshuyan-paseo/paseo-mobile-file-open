/**
 * Dispatch 218-A — MFO carries the 217-M shared redaction master (353 vectors).
 * Covers hyphen-suffix, ASCII+IDN domain, RFC 5322 atext and quoted-string local parts
 * through the repo's production display funnel (`sanitizeUiErrorMessage`) and the
 * playback unknown-error fallback.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { playbackErrorMessage, sanitizeUiErrorMessage } from '../shared/file-actions.ts';

const MASKED = '[邮箱已隐藏]';
const CASES = [
  ['SMTP rejected alice@example.com-please', `操作失败：SMTP rejected ${MASKED}-please`],
  ['SMTP rejected alice@example.com-please.', `操作失败：SMTP rejected ${MASKED}-please.`],
  ['user@example.com-oncall', `操作失败：${MASKED}-oncall`],
  ['alice@example.com-2fa', `操作失败：${MASKED}-2fa`],
  ['contact alice@example.com--retry', `操作失败：contact ${MASKED}--retry`],
  ['contact alice@example.中国 now', `操作失败：contact ${MASKED} now`],
  ['联系 alice@example.中国失败', `联系 ${MASKED}失败`],
  ['contact alice@sub.例子.公司 now', `操作失败：contact ${MASKED} now`],
  ['alice&bob@example.com', `操作失败：${MASKED}`],
  ['alice#tag@example.com', `操作失败：${MASKED}`],
  ['alice/tag@example.com', `操作失败：${MASKED}`],
  ['alice=tag@example.com', `操作失败：${MASKED}`],
  ['alice~tag@example.com', `操作失败：${MASKED}`],
  ['"alice ops"@example.com', `操作失败：${MASKED}`],
  ['alice!!@example.com', `操作失败：${MASKED}`],
];

test('218-A (217-M master): MFO display funnel masks hyphen/IDN/atext/quoted emails whole', () => {
  for (const [raw, expected] of CASES) {
    const out = sanitizeUiErrorMessage(raw);
    assert.equal(out, expected, `exact masked output for ${raw}`);
    assert.equal(sanitizeUiErrorMessage(out), out, `idempotent for ${raw}`);
    for (const fragment of ['alice', 'bob@', 'example.com', 'example.中国', 'user@']) {
      assert.ok(!out.includes(fragment), `leaked ${fragment} from ${raw}: ${out}`);
    }
    assert.ok(!out.includes('[redacted]@') && !out.includes(`${MASKED}@`), `half-masked address: ${out}`);
    assert.ok(out.length <= 300, `bounded: ${out.length}`);
  }
});

test('218-A (217-M master): MFO playback unknown-error fallback uses the same master and keeps assets/semver readable', () => {
  assert.equal(
    playbackErrorMessage(new Error('AudioContext unavailable: user alice@example.com-please denied')),
    `操作失败：AudioContext unavailable: user ${MASKED}-please denied`,
  );
  assert.equal(
    playbackErrorMessage(new Error('AudioContext unavailable: user "alice ops"@example.com denied')),
    `操作失败：AudioContext unavailable: user ${MASKED} denied`,
  );
  for (const raw of [
    'Cannot decode icon@2x.webp or sprite@3x.png',
    'Cannot resolve package left-pad@1.3.0-rc from registry',
  ]) {
    const out = sanitizeUiErrorMessage(raw);
    assert.ok(out.includes(raw), `must keep readable: ${raw} -> ${out}`);
    assert.ok(!out.includes(MASKED), `must not mis-mask: ${raw} -> ${out}`);
  }
});

test('218-A: MFO vector fixture carries 353 entries including the 217-M regressions', () => {
  const fixture = JSON.parse(readFileSync(new URL('./path-redaction-vectors.json', import.meta.url), 'utf8'));
  assert.equal(fixture.vectors.length, 353);
  for (const id of ['d217-email-hyphen-suffix-please', 'd217-email-idn-ascii-label-cn', 'd217-email-atext-ampersand', 'd217-email-quoted-local-ops']) {
    assert.ok(fixture.vectors.some((v) => v.id === id), `missing 217-M vector ${id}`);
  }
});

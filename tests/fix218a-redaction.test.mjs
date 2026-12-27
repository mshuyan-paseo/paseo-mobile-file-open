/**
 * Dispatch 218-A — MFO carries the shared redaction master (353 vectors at 217-M; 444 at 220-M;
 * 475 at 224-M with 31 new d224-* mixed-script IDN / version-prefixed e-mail vectors; 487 at
 * 228-M with 12 new d228m-* PEM private-key whole-block / preserved-public-block vectors).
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
  // 229-1 U1 closed delimiters: "-" and "." are not stops and are swallowed with the span.
  ['SMTP rejected alice@example.com-please', `操作失败：SMTP rejected ${MASKED}`],
  ['SMTP rejected alice@example.com-please.', `操作失败：SMTP rejected ${MASKED}`],
  ['user@example.com-oncall', `操作失败：${MASKED}`],
  ['alice@example.com-2fa', `操作失败：${MASKED}`],
  ['contact alice@example.com--retry', `操作失败：contact ${MASKED}`],
  ['contact alice@example.中国 now', `操作失败：contact ${MASKED} now`],
  ['联系 alice@example.中国失败', `联系 ${MASKED}`],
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

test('218-A (217-M master, updated by 229-1 U2): MFO playback unknown-error fallback uses the same master; asset multipliers are masked and exact P2 semver coordinates stay readable', () => {
  assert.equal(
    playbackErrorMessage(new Error('AudioContext unavailable: user alice@example.com-please denied')),
    `操作失败：AudioContext unavailable: user ${MASKED} denied`,
  );
  assert.equal(
    playbackErrorMessage(new Error('AudioContext unavailable: user "alice ops"@example.com denied')),
    `操作失败：AudioContext unavailable: user ${MASKED} denied`,
  );
  // 229-1 U2: asset multipliers are masked; exact P2 package coordinates stay readable.
  const assetOut = sanitizeUiErrorMessage('Cannot decode icon@2x.webp or sprite@3x.png');
  assert.equal(assetOut, `操作失败：Cannot decode ${MASKED} or ${MASKED}`);
  assert.ok(!assetOut.includes('icon') && !assetOut.includes('sprite') && !assetOut.includes('@2x'));
  const pkg = 'Cannot resolve package left-pad@1.3.0-rc from registry';
  assert.equal(sanitizeUiErrorMessage(pkg), `操作失败：${pkg}`, 'exact P2 package coordinate remains readable');
  assert.ok(!sanitizeUiErrorMessage(pkg).includes(MASKED));
});

test('218-A/228-M/229-1/R141: MFO vector fixture carries 1892 entries (487 baseline + d229-* + R141 r15 groups)', () => {
  const fixture = JSON.parse(readFileSync(new URL('./path-redaction-vectors.json', import.meta.url), 'utf8'));
  assert.equal(fixture.vectors.length, 1892);
  assert.equal(fixture.originalVectorCount, 487);
  for (const id of ['d217-email-hyphen-suffix-please', 'd217-email-idn-ascii-label-cn', 'd217-email-atext-ampersand', 'd217-email-quoted-local-ops']) {
    assert.ok(fixture.vectors.some((v) => v.id === id), `missing 217-M vector ${id}`);
  }
  for (const id of ['d224-idn-mixed-vermoegensberater-period', 'd224-version-prefixed-release-example-com', 'd224-com1-hyphen-suffix-rollback']) {
    assert.ok(fixture.vectors.some((v) => v.id === id), `missing 224-M vector ${id}`);
  }
  for (const id of ['d228m-pem-private-key-multiline-short-last-line', 'd228m-pem-unclosed-truncated-openssh-payload-tail-fail-closed', 'd228m-pem-certificate-preserved']) {
    assert.ok(fixture.vectors.some((v) => v.id === id), `missing 228-M vector ${id}`);
  }
  for (const id of ['d229-u1-chinese-period-suffix', 'd229-u1-domain-literal-unclosed-to-line-end', 'd229-p2-keep-scoped-stable', 'd229-network-default-off']) {
    assert.ok(fixture.vectors.some((v) => v.id === id), `missing 229-1 vector ${id}`);
  }
  for (const id of ['r141-matrix-https-space', 'r141r8-contract-c-json-block-newline-stop', 'r141r15-fix14-w5']) {
    assert.ok(fixture.vectors.some((v) => v.id === id), `missing R141 r15 vector ${id}`);
  }
});

test('220-M (444 vectors, updated by 229-1 U1/U2): MFO display and playback funnels mask quoted-@, domain-literal, Chinese-suffix, .mov and clip@2x.mov exactly', () => {
  const cases220M = [
    ['"alice@example.com"@example.org', `操作失败：${MASKED}`],
    ['user@[192.168.1.1]', `操作失败：${MASKED}`],
    ['alice@example.网站优化', `操作失败：${MASKED}`],
    ['alice@example.mov', `操作失败：${MASKED}`],
    ['clip@2x.mov', `操作失败：${MASKED}`],
  ];
  for (const [raw, expected] of cases220M) {
    const display = sanitizeUiErrorMessage(raw);
    assert.equal(display, expected, `220-M sanitizeUiErrorMessage exact output for ${raw}`);
    assert.equal(sanitizeUiErrorMessage(display), display, `220-M sanitizeUiErrorMessage idempotent for ${raw}`);
    const playback = playbackErrorMessage(new Error(raw));
    assert.equal(playback, expected, `220-M playbackErrorMessage exact output for ${raw}`);
    assert.equal(playbackErrorMessage(playback), playback, `220-M playbackErrorMessage idempotent for ${raw}`);
  }
  assert.ok(sanitizeUiErrorMessage('clip@2x.mov').includes(MASKED));
  assert.ok(!sanitizeUiErrorMessage('clip@2x.mov').includes('clip'));
  for (const raw of ['"alice@example.com"@example.org', 'user@[192.168.1.1]', 'alice@example.网站优化', 'alice@example.mov']) {
    for (const out of [sanitizeUiErrorMessage(raw), playbackErrorMessage(new Error(raw))]) {
      for (const fragment of ['alice@', 'example.com', 'example.org', '192.168.1.1', 'example.网站', 'example.mov']) {
        assert.ok(!out.includes(fragment), `220-M MFO leaked ${fragment} from ${raw}: ${out}`);
      }
      assert.ok(out.length <= 300, `220-M MFO bounded output: ${out.length}`);
    }
  }
});

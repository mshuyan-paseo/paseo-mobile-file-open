/**
 * Unified private-text acceptance vectors (dispatch 139 supplement; synced from
 * the 144-M master, refreshed by dispatch 218-A to the 217-M master with 353 vectors;
 * current fixture: 228-M master with 487 vectors = 475 previous + 12 d228m-* PEM blocks).
 *
 * The synthetic samples live IN this repo (tests/path-redaction-vectors.json) —
 * no runtime reference to any file outside the repo. Every vector is exercised:
 *   - plain vectors run through THIS repo's real display funnel
 *     (`sanitizeUiErrorMessage`), which keeps two documented MFO behaviours the
 *     generic vectors do not model:
 *       * Node fs error codes are classified BEFORE redaction into fixed Chinese
 *         prose (REQ-01 / MFO-R47-01) — the mapped Chinese must be exact, and
 *         every mustNotContain sentinel must still be absent;
 *       * the historical credential placeholder is `[redacted]` (configured on
 *         the shared module), so placeholder-bearing mustContain entries are
 *         compared after normalising that placeholder to the generic `[REDACTED]`.
 *   - vectors carrying explicit `options` target the shared module's optional
 *     modes (homeDirs / mode home / redactEmails), so they run against
 *     `redactPrivateText` with exactly those options;
 *   - MFO-01 (dispatch 207-D): the repo display funnel now ALWAYS opts into
 *     email masking (`redactEmails: true`, `[邮箱已隐藏]`). The shared fixture
 *     stays byte-identical to the master: `email-default-kept` pins the shared
 *     module's default-off behaviour for direct callers, and this repo's
 *     harness overrides that one plain vector's expectation for the production
 *     funnel (address forbidden, placeholder required, idempotent).
 * 228-B stage 2: this repo's display funnel compacts every newline/tab to a single
 * space BEFORE the shared authority runs (single-line panel notice), so the d228m-*
 * PEM vectors compare mustContain with whitespace folded; mustNotContain (no PEM
 * header, footer, body line or short tail may survive) is still checked RAW on the
 * actual output exactly as before.
 * Full-width punctuation (，。；：！？、) and the other wording in the fixture stay
 * unchanged; long prefixes use neutral repeated words rather than one >=32-char
 * alphanumeric run, so the cap boundary is genuinely crossed after redaction.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { sanitizeUiErrorMessage, MAX_UI_ERROR_CHARS } from '../shared/file-actions.ts';
import { redactPrivateText } from '../shared/private-text-redaction.ts';

const CAP = MAX_UI_ERROR_CHARS;
const funnel = (s) => sanitizeUiErrorMessage(s);
const vectors = JSON.parse(readFileSync(new URL('./path-redaction-vectors.json', import.meta.url), 'utf8')).vectors;

// REQ-01 / MFO-R47-01: fs error codes map to fixed Chinese before any redaction.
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
// Mirror of production shared/file-actions.ts after 224-B / MFO-02 + 228-B / MFO-1:
// only explicit real filesystem errno names plus the literal UNKNOWN sentinel classify
// as fs failures. Keep this local mirror in lock-step with the production whitelist.
const FS_GENERIC_ERRNO_CODES = new Set([
  ...Object.keys(FS_EXPECTED),
  'EAGAIN', 'EBADF', 'EEXIST', 'EFAULT', 'EFBIG', 'EINTR', 'EINVAL', 'ELOOP',
  'ENAMETOOLONG', 'ENOMEM', 'ENOSPC', 'ENOTEMPTY', 'ENOSYS', 'EOVERFLOW', 'EPIPE',
  'ESPIPE', 'EROFS', 'EXDEV', 'EDEADLK', 'ENODEV', 'ENOTSUP', 'EOPNOTSUPP',
  'ETIMEDOUT', 'ECANCELED', 'EDQUOT', 'ENOATTR',
  // 228-B MFO-1 additions (same explicit libuv/POSIX read-path set as production).
  'ESTALE', 'EREMOTEIO', 'ENOMEDIUM', 'EMEDIUMTYPE', 'ENXIO', 'ENODATA', 'ENOBUFS',
  'EWOULDBLOCK', 'EMLINK', 'ENOLCK', 'ENOLINK', 'EMULTIHOP', 'EREMOTE', 'ETXTBSY',
  'EBADMSG', 'EUCLEAN', 'ERANGE', 'ENOTTY', 'EILSEQ', 'EPROTO', 'EDEADLOCK',
]);
const FS_CODE_CANDIDATE_RE = /(?:^|[^A-Za-z0-9_])([A-Z][A-Z0-9_]*):/g;
function fsErrorCode(raw) {
  FS_CODE_CANDIDATE_RE.lastIndex = 0;
  for (;;) {
    const match = FS_CODE_CANDIDATE_RE.exec(raw);
    if (!match) return null;
    const code = match[1];
    if (code === 'UNKNOWN' || FS_GENERIC_ERRNO_CODES.has(code)) return code;
  }
}
function fsMapped(raw) {
  const code = fsErrorCode(raw);
  if (code === null) return null;
  return Object.hasOwn(FS_EXPECTED, code) ? FS_EXPECTED[code] : FS_GENERIC;
}
const normalizePlaceholder = (text) => text.replaceAll('[redacted]', '[REDACTED]');
const sharedWithOptions = (input, options) => redactPrivateText(input, { ...options, maxLength: CAP, truncationMarker: '…' });
const EMAIL_PLACEHOLDER = '[邮箱已隐藏]';
// Plain vectors (no explicit shared options) run through the production display
// funnel, which masks emails since MFO-01. Only `email-default-kept` changes
// expectation relative to the shared fixture; vectors with `options` still run
// against the shared module with exactly those options.
const MFO_EMAIL_MASKED_VECTORS = new Set(['email-default-kept']);
const MFO_SINGLE_LINE_COMPACTED_VECTORS = /^d228m-/;
// 229-1 U1 physical-newline vectors: the shared master preserves newlines, while MFO is a
// documented single-line panel notice funnel (folds CR/LF/TAB before redaction). Check the
// master's exact multiline behavior first, then privacy/idempotence/cap through the real funnel.
const MASTER_RAW_MULTILINE_229 = new Set([
  'd229-u1-quote-unpaired-middle-line',
  'd229-u1-domain-literal-unclosed-to-line-end',
]);
// The 228-M public-key negative-control vector is 390 chars of text that MUST
// stay readable; MFO's historical 300-char display cap (unchanged) therefore
// keeps the whole first blocks and cuts only the tail of the third block with
// the standard `…` marker. Its raw mustNotContain checks (`[REDACTED]`, hidden
// path, hidden email) still run in full; only the un-reachable mustContain tail
// is treated as cap-truncated for this one positive-only vector.
// R141 r15 physical-newline boundary vectors: the shared master preserves the newline boundary and
// the raw mustContain tokens around it. MFO is a documented single-line panel notice funnel that folds
// whitespace BEFORE redaction, so these five vectors become strictly MORE masked through the real
// funnel: the URL credential merges across the former newline to the final @github.com host, and the
// folded quoted mention "@alice" is masked whole. Pin the exact stronger normalized outputs (raw
// mustNotContain and idempotence/cap assertions still run) instead of demanding the pre-fold tokens.
const MFO_FOLDED_MASKED_EXPECTATIONS = new Map([
  ['r141r8-contract-c-json-block-newline-stop', '操作失败：https://[REDACTED]@github.com'],
  ['r141r8-contract-c-bracket-container-newline-stop', '操作失败：[https://[REDACTED]@github.com'],
  ['r141r8-contract-c-brace-container-newline-stop', '操作失败：{url: https://[REDACTED]@github.com'],
  ['r141r13-x-c04', '操作失败：[邮箱已隐藏]"'],
  ['r141r14-req3-keep-newline', '操作失败：[邮箱已隐藏]"'],
]);
const MFO_CAP_TRUNCATED_POSITIVE_VECTORS = new Set(['d228m-pem-public-keys-preserved']);
const foldNoticeWhitespace = (text) => text.replace(/\s+/g, ' ').trim();
function repoDisplayExpectation(v) {
  if (!MFO_EMAIL_MASKED_VECTORS.has(v.id)) return { mustNotContain: v.mustNotContain, mustContain: v.mustContain };
  const plaintextEmails = v.mustContain.filter((entry) => entry.includes('@'));
  return {
    mustNotContain: [...v.mustNotContain, ...plaintextEmails],
    mustContain: [...v.mustContain.filter((entry) => !entry.includes('@')), EMAIL_PLACEHOLDER],
  };
}

// First absolute-path start offset (drive / UNC / file:// / POSIX), to size the prefix
// so the path straddles the cap boundary. -1 when the sample has no path.
const PATH_START = /(?:[A-Za-z]:[\\/]|\\\\|file:\/\/|(?<![\/:\w])\/[A-Za-z0-9])/;
function pathOffset(input) {
  const m = PATH_START.exec(input);
  return m ? m.index : -1;
}
function longPrefix(input) {
  const off = pathOffset(input);
  const len = off >= 0 ? Math.max(0, CAP - 6 - off) : CAP;
  // Neutral repeated words (never a >=32-char alphanumeric run, which the shared
  // credential heuristic would mask) so redaction leaves the prefix intact and
  // the path really crosses the 300-char truncation boundary.
  return 'neutral '.repeat(Math.ceil(len / 8)) + (off >= 0 ? ' ' : '');
}

for (const v of vectors) {
  test(`path-vector ${v.id}: base obeys repo funnel or explicit shared options, idempotent`, () => {
    if (v.options) {
      const out = redactPrivateText(v.input, v.options);
      for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: must not contain ${f}: ${out}`);
      for (const c of v.mustContain) assert.ok(out.includes(c), `${v.id}: must contain ${c}: ${out}`);
      assert.equal(redactPrivateText(out, v.options), out, `${v.id}: idempotent with its options`);
      return;
    }
    if (MASTER_RAW_MULTILINE_229.has(v.id)) {
      const raw = redactPrivateText(v.input);
      for (const f of v.mustNotContain) assert.ok(!raw.includes(f), `${v.id}: master must not contain ${f}: ${raw}`);
      for (const c of v.mustContain) assert.ok(raw.includes(c), `${v.id}: master must contain ${c}: ${raw}`);
      assert.equal(redactPrivateText(raw), raw, `${v.id}: master idempotent`);
      const out = funnel(v.input);
      for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: funnel must not contain ${f}: ${out}`);
      assert.equal(funnel(out), out, `${v.id}: single-line funnel idempotent`);
      assert.ok(out.length <= CAP, `${v.id}: funnel capped (${out.length})`);
      return;
    }
    const out = funnel(v.input);
    const expected = repoDisplayExpectation(v);
    for (const f of expected.mustNotContain) assert.ok(!out.includes(f), `${v.id}: must not contain ${f}: ${out}`);
    const mapped = fsMapped(v.input);
    if (mapped !== null) {
      assert.equal(out, mapped, `${v.id}: repo fs mapping wins and the private payload is gone`);
      assert.equal(funnel(out), out, `${v.id}: idempotent`);
      assert.ok(out.length <= CAP, `${v.id}: capped (${out.length})`);
      return;
    }
    const normalized = normalizePlaceholder(out);
    if (MFO_FOLDED_MASKED_EXPECTATIONS.has(v.id)) {
      assert.equal(normalized, MFO_FOLDED_MASKED_EXPECTATIONS.get(v.id), `${v.id}: folded single-line funnel pins the strictly stronger masked output`);
      assert.equal(funnel(out), out, `${v.id}: idempotent`);
      assert.ok(out.length <= CAP, `${v.id}: capped (${out.length})`);
      return;
    }
    if (MFO_SINGLE_LINE_COMPACTED_VECTORS.test(v.id)) {
      const compact = foldNoticeWhitespace(normalized);
      for (const c of expected.mustContain) {
        const wanted = foldNoticeWhitespace(normalizePlaceholder(c));
        if (compact.includes(wanted)) continue;
        assert.ok(
          MFO_CAP_TRUNCATED_POSITIVE_VECTORS.has(v.id) && out.length === CAP && out.endsWith('…'),
          `${v.id}: must contain (single-line folded) ${c}: ${out}`,
        );
      }
      if (MFO_CAP_TRUNCATED_POSITIVE_VECTORS.has(v.id)) {
        assert.equal(out.length, CAP, `${v.id}: positive-only public-key text is capped, not redacted`);
        assert.ok(out.endsWith('…'), `${v.id}: standard truncation marker closes the capped notice`);
        for (const kept of ['-----BEGIN PUBLIC KEY-----', '-----END PUBLIC KEY-----', '-----BEGIN RSA PUBLIC KEY-----', '-----END RSA PUBLIC KEY-----', '-----BEGIN PGP PUBLIC KEY BLOCK-----']) {
          assert.ok(compact.includes(kept), `${v.id}: preserved public-key block remains readable before the cap: ${kept}`);
        }
        assert.ok(!out.includes('[redacted]') && !out.includes('[REDACTED]'), `${v.id}: no credential placeholder for public material: ${out}`);
      }
    } else {
      for (const c of expected.mustContain) assert.ok(normalized.includes(normalizePlaceholder(c)), `${v.id}: must contain ${c}: ${out}`);
    }
    assert.equal(funnel(out), out, `${v.id}: idempotent`);
    assert.ok(out.length <= CAP, `${v.id}: capped (${out.length})`);
  });

  test(`path-vector ${v.id}: long prefix crosses the ${CAP}-char boundary, no fragment leaks`, () => {
    const input = longPrefix(v.input) + v.input;
    const out = v.options ? sharedWithOptions(input, v.options) : funnel(input);
    const forbidden = v.options ? v.mustNotContain : repoDisplayExpectation(v).mustNotContain;
    for (const f of forbidden) assert.ok(!out.includes(f), `${v.id}: long must not contain ${f}: ${out}`);
    assert.ok(out.length <= CAP, `${v.id}: long capped (${out.length})`);
    const again = v.options ? sharedWithOptions(out, v.options) : funnel(out);
    assert.equal(again, out, `${v.id}: long idempotent`);
  });
}

// Static anchors with literal names (bindable in REQUIREMENTS.md); the dynamic loop
// above covers all 20 vectors, these pin the two key rules explicitly.
test('path-redaction anchor: full-width punctuation hard boundary keeps guidance (win-cjk-guidance)', () => {
  const out = funnel('无法读取 E:\\私有目录\\a.txt，请检查权限后重试');
  assert.ok(!out.includes('私有目录') && !out.includes('a.txt'), out);
  assert.ok(out.includes('无法读取') && out.includes('请检查权限后重试'), out);
  assert.equal(funnel(out), out);
});

test('path-redaction anchor: long prefix crosses the cap boundary with no fragment (win-unquoted-space)', () => {
  const input = 'failed reading C:\\Users\\bob smith\\My Docs\\a.txt now';
  const out = funnel(longPrefix(input) + input);
  for (const f of ['bob', 'smith', 'My Docs', 'a.txt']) assert.ok(!out.includes(f), out);
  assert.ok(out.length <= CAP, `capped: ${out.length}`);
  assert.equal(funnel(out), out);
});

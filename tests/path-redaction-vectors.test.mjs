/**
 * Unified path-redaction acceptance vectors (dispatch 139 supplement).
 * The 20 synthetic samples live IN this repo (tests/path-redaction-vectors.json) —
 * no runtime reference to any file outside the repo. For each vector:
 *   - base: funnel(input) must exclude every mustNotContain, include every
 *     mustContain, be idempotent, and stay within the cap;
 *   - long-prefix: a neutral prefix sized so the absolute path crosses this repo's
 *     truncation boundary — redaction precedes truncation, so no path fragment may
 *     leak, the result stays capped and idempotent.
 * Full-width punctuation (，。；：！？、) is a HARD path boundary: guidance prose
 * after a path (e.g. 「，请检查权限后重试」) must survive.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { sanitizeUiErrorMessage, MAX_UI_ERROR_CHARS } from '../shared/file-actions.ts';

const CAP = MAX_UI_ERROR_CHARS;
const funnel = (s) => sanitizeUiErrorMessage(s);
const vectors = JSON.parse(readFileSync(new URL('./path-redaction-vectors.json', import.meta.url), 'utf8')).vectors;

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
  return 'x'.repeat(len) + (off >= 0 ? ' ' : '');
}

for (const v of vectors) {
  test(`path-vector ${v.id}: base mustNotContain/mustContain/idempotent`, () => {
    const out = funnel(v.input);
    for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: must not contain ${f}: ${out}`);
    for (const c of v.mustContain) assert.ok(out.includes(c), `${v.id}: must contain ${c}: ${out}`);
    assert.equal(funnel(out), out, `${v.id}: idempotent`);
    assert.ok(out.length <= CAP, `${v.id}: capped (${out.length})`);
  });

  test(`path-vector ${v.id}: long prefix crosses the ${CAP}-char boundary, no fragment leaks`, () => {
    const out = funnel(longPrefix(v.input) + v.input);
    for (const f of v.mustNotContain) assert.ok(!out.includes(f), `${v.id}: long must not contain ${f}: ${out}`);
    assert.ok(out.length <= CAP, `${v.id}: long capped (${out.length})`);
    assert.equal(funnel(out), out, `${v.id}: long idempotent`);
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

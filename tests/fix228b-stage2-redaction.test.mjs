/**
 * Dispatch 228-B stage 2: the synced 228-M redaction master masks an ENTIRE
 * PEM private-key block (header, every body line, the short <32-char final
 * base64 line and the footer) as one credential placeholder through MFO's two
 * production error funnels. All key material below is a synthetic, obviously
 * fake fixture that decodes to "NOT a real private key".
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { playbackErrorMessage, sanitizeUiErrorMessage } from '../shared/file-actions.ts';

const PLACEHOLDER = '[redacted]';
const FAKE_RSA_PEM = [
  '-----BEGIN RSA PRIVATE KEY-----',
  'U3ludGhldGljIFBFTSBmaXh0dXJlIGZvciBkaXNwYXRjaCAyMjgtQiBzdGFnZTI7',
  'IE5PVCBhIHJlYWwgcHJpdmF0ZSBrZXk7IHRlc3Qtb25seSBwbGFjZWhvbGRlciBt',
  'YXRlcmlhbC4=',
  '-----END RSA PRIVATE KEY-----',
].join('\n');
const FORBIDDEN_PEM_FRAGMENTS = [
  'BEGIN RSA PRIVATE KEY',
  'END RSA PRIVATE KEY',
  'U3ludGhldGljIFBFTS',
  'IE5PVCBhIHJlYWw',
  'YXRlcmlhbC4=',
];

test('228-B stage2 MFO: PEM private-key block including its short final line is replaced whole by both production funnels', () => {
  const raw = `key dump follows: ${FAKE_RSA_PEM} after diagnostic kept`;
  for (const [name, out] of [
    ['sanitizeUiErrorMessage', sanitizeUiErrorMessage(raw)],
    ['playbackErrorMessage', playbackErrorMessage(new Error(raw))],
  ]) {
    assert.equal(out, `操作失败：key dump follows: ${PLACEHOLDER} after diagnostic kept`, `${name}: whole block becomes one placeholder`);
    for (const fragment of FORBIDDEN_PEM_FRAGMENTS) {
      assert.ok(!out.includes(fragment), `${name}: leaked PEM fragment ${fragment}: ${out}`);
    }
    assert.equal(out.split(PLACEHOLDER).length - 1, 1, `${name}: exactly one credential placeholder`);
    assert.ok(out.length <= 300, `${name}: stays bounded`);
    assert.equal(name === 'sanitizeUiErrorMessage' ? sanitizeUiErrorMessage(out) : playbackErrorMessage(new Error(out)), out, `${name}: idempotent`);
  }
});

test('228-B stage2 MFO: unclosed/truncated PEM header is fail-closed and non-private CERTIFICATE/PUBLIC blocks stay readable', () => {
  const truncated = 'upload interrupted: -----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA synthetic\nYXRlcmlhbC4=';
  for (const [name, out] of [
    ['sanitizeUiErrorMessage', sanitizeUiErrorMessage(truncated)],
    ['playbackErrorMessage', playbackErrorMessage(new Error(truncated))],
  ]) {
    for (const fragment of ['BEGIN OPENSSH', 'END OPENSSH', 'b3BlbnNzaC1rZXktdjEAAAAA', 'YXRlcmlhbC4=']) {
      assert.ok(!out.includes(fragment), `${name}: truncated PEM leaked ${fragment}: ${out}`);
    }
    assert.ok(out.startsWith('操作失败：upload interrupted:'), `${name}: surrounding diagnostic prefix kept: ${out}`);
    assert.ok(out.includes(PLACEHOLDER), `${name}: fail-closed placeholder present: ${out}`);
  }
  const certificate = 'tls chain: -----BEGIN CERTIFICATE-----\nU3ludGhldGljQ2VydExpbmU\n-----END CERTIFICATE----- cert end';
  for (const fn of [sanitizeUiErrorMessage, (text) => playbackErrorMessage(new Error(text))]) {
    const out = fn(certificate);
    assert.ok(out.includes('BEGIN CERTIFICATE') && out.includes('END CERTIFICATE'), `public certificate stays readable: ${out}`);
    assert.ok(!out.includes(PLACEHOLDER), `public certificate is not treated as a private key: ${out}`);
  }
});

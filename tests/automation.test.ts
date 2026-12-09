import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isPrivateOrReservedIp,
  signWebhookPayload,
  validateWebhookTargetUrl,
} from '../src/lib/automation.ts';

test('isPrivateOrReservedIp flags loopback, RFC1918, metadata, and IPv6 local addresses', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.20.30.40'), true);
  assert.equal(isPrivateOrReservedIp('172.16.5.4'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
});

test('validateWebhookTargetUrl blocks unsafe targets and permits valid public URLs', () => {
  assert.equal(validateWebhookTargetUrl('http://localhost:5678/webhook').valid, false);
  assert.equal(validateWebhookTargetUrl('http://127.0.0.1:3000/hook').valid, false);
  assert.equal(validateWebhookTargetUrl('http://169.254.169.254/latest/meta-data/').valid, false);
  assert.equal(validateWebhookTargetUrl('http://metadata.google.internal/computeMetadata').valid, false);
  assert.equal(validateWebhookTargetUrl('https://user:pass@hooks.example.com/in').valid, false);
  assert.equal(validateWebhookTargetUrl('ftp://hooks.example.com/in').valid, false);

  const ok = validateWebhookTargetUrl('https://n8n.example.com/webhook/abc123');
  assert.equal(ok.valid, true);
  assert.equal(ok.hostname, 'n8n.example.com');
});

test('signWebhookPayload produces sha256 HMAC digest', () => {
  const sig = signWebhookPayload('{"event":"contact.created"}', 'lgwh_testsecret');
  assert.ok(sig.startsWith('sha256='));
  assert.equal(sig.length, 7 + 64);
  assert.equal(sig, signWebhookPayload('{"event":"contact.created"}', 'lgwh_testsecret'));
});

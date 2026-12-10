import test from 'node:test';
import assert from 'node:assert';
import {
  validateN8nBaseUrl,
  getConfiguredN8nBaseUrl,
} from '../src/lib/n8n.ts';
import { encryptSecret, decryptSecret, redactIntegrationConfig } from '../src/lib/crypto.ts';

test('getConfiguredN8nBaseUrl defaults to http://127.0.0.1:5678', () => {
  const prev = process.env['N8N_BASE_URL'];
  delete process.env['N8N_BASE_URL'];
  assert.strictEqual(getConfiguredN8nBaseUrl(), 'http://127.0.0.1:5678');
  if (prev) process.env['N8N_BASE_URL'] = prev;
});

test('validateN8nBaseUrl allows localhost and 127.0.0.1 on port 5678', async () => {
  const res1 = await validateN8nBaseUrl('http://localhost:5678');
  assert.strictEqual(res1.ok, true);
  if (res1.ok) {
    assert.strictEqual(res1.baseUrl, 'http://localhost:5678');
  }

  const res2 = await validateN8nBaseUrl('http://127.0.0.1:5678');
  assert.strictEqual(res2.ok, true);
  if (res2.ok) {
    assert.strictEqual(res2.baseUrl, 'http://127.0.0.1:5678');
  }
});

test('validateN8nBaseUrl rejects invalid local ports or remote HTTP without allowServerEnvHttp', async () => {
  const badPort = await validateN8nBaseUrl('http://127.0.0.1:3000');
  assert.strictEqual(badPort.ok, false);

  const remoteHttp = await validateN8nBaseUrl('http://n8n.example.com');
  assert.strictEqual(remoteHttp.ok, false);
});

test('validateN8nBaseUrl blocks internal metadata and private IPs', async () => {
  const metadata = await validateN8nBaseUrl('https://metadata.google.internal');
  assert.strictEqual(metadata.ok, false);

  const privateIp = await validateN8nBaseUrl('https://192.168.1.5:5678');
  assert.strictEqual(privateIp.ok, false);

  const embeddedCreds = await validateN8nBaseUrl('http://user:pass@127.0.0.1:5678');
  assert.strictEqual(embeddedCreds.ok, false);
});

test('secret encryption and redaction hide n8n api keys', () => {
  process.env['APP_ENCRYPTION_KEY'] = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const apiKey = 'n8n_api_key_secret_12345';
  const encrypted = encryptSecret(apiKey);
  assert.notStrictEqual(encrypted, apiKey);
  assert.strictEqual(decryptSecret(encrypted), apiKey);

  const redacted = redactIntegrationConfig({
    endpoint: 'http://127.0.0.1:5678',
    apiKey: encrypted,
  });
  assert.strictEqual(redacted['endpoint'], 'http://127.0.0.1:5678');
  assert.strictEqual(redacted['apiKey'], undefined);
  assert.strictEqual(redacted['apiKeyConfigured'], true);
  assert.strictEqual(redacted['apiKeyMasked'], '••••••••');
});

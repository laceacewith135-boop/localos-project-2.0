import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_OLLAMA_MODEL,
  sanitizeOllamaModelName,
  stripThinkBlocks,
  validateOllamaBaseUrl,
} from '../src/lib/ollama.ts';

test('stripThinkBlocks separates Qwen 3 reasoning trace from final agency output', () => {
  const raw = `<think>
Let me structure a concise outreach email for Summit Ridge Roofing.
</think>

Subject: Quick GBP map-pack opportunity for Summit Ridge Roofing

Hi team, we noticed your profile is missing recent job photos.`;

  const parsed = stripThinkBlocks(raw);
  assert.equal(
    parsed.reasoning,
    'Let me structure a concise outreach email for Summit Ridge Roofing.',
  );
  assert.equal(
    parsed.answer,
    'Subject: Quick GBP map-pack opportunity for Summit Ridge Roofing\n\nHi team, we noticed your profile is missing recent job photos.',
  );
});

test('sanitizeOllamaModelName defaults to qwen3:4b and rejects unsafe tags', () => {
  assert.equal(sanitizeOllamaModelName(''), DEFAULT_OLLAMA_MODEL);
  assert.equal(sanitizeOllamaModelName('qwen3:4b'), 'qwen3:4b');
  assert.equal(sanitizeOllamaModelName('llama3.2:latest'), 'llama3.2:latest');
  assert.throws(() => sanitizeOllamaModelName('qwen3:4b; rm -rf /'));
  assert.throws(() => sanitizeOllamaModelName('model?foo=bar'));
});

test('validateOllamaBaseUrl allows standard local Ollama port 11434 and blocks SSRF targets', async () => {
  const localLoopback = await validateOllamaBaseUrl('http://127.0.0.1:11434/');
  assert.equal(localLoopback.ok, true);
  if (localLoopback.ok) {
    assert.equal(localLoopback.baseUrl, 'http://127.0.0.1:11434');
  }

  const localhostOllama = await validateOllamaBaseUrl('http://localhost:11434');
  assert.equal(localhostOllama.ok, true);

  const wrongLocalPort = await validateOllamaBaseUrl('http://127.0.0.1:8080');
  assert.equal(wrongLocalPort.ok, false);

  const metadataTarget = await validateOllamaBaseUrl('http://169.254.169.254/latest/meta-data');
  assert.equal(metadataTarget.ok, false);

  const privateLan = await validateOllamaBaseUrl('https://192.168.1.50:11434');
  assert.equal(privateLan.ok, false);

  const embeddedCreds = await validateOllamaBaseUrl('https://user:pass@ollama.example.com');
  assert.equal(embeddedCreds.ok, false);
});

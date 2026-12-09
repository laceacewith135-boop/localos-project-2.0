import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeExternalUrl, serializeCsv } from '../src/lib/csv.ts';
import { checkRateLimit, generateOpaqueToken, hashToken } from '../src/lib/security.ts';

test('client portal share tokens hash deterministically and conceal raw secret in prefix', () => {
  const rawToken = `lgcp_${generateOpaqueToken().slice(0, 32)}`;
  const prefix = rawToken.slice(0, 12);
  const hashA = hashToken(rawToken);
  const hashB = hashToken(rawToken);

  assert.equal(rawToken.length, 37);
  assert.equal(prefix.length, 12);
  assert.notEqual(prefix, rawToken);
  assert.equal(hashA.length, 64);
  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashToken(`${rawToken}x`));
});

test('public portal & form submission rate limiter blocks bursts past quota', () => {
  const key = `portal-test:${Date.now()}:${Math.random()}`;
  for (let i = 0; i < 5; i++) {
    assert.equal(checkRateLimit(key, 5, 60_000), true);
  }
  assert.equal(checkRateLimit(key, 5, 60_000), false);
});

test('reports CSV export neutralizes spreadsheet formulas and quotes commas safely', () => {
  const csv = serializeCsv(['metric', 'value'], [
    { metric: 'Period', value: 'Last 30 days' },
    { metric: '=SUM(A1:A5)', value: '+1500.00' },
    { metric: 'Paid Revenue, USD', value: '4200.00' },
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'metric,value');
  assert.equal(lines[1], 'Period,Last 30 days');
  assert.equal(lines[2], "'=SUM(A1:A5),'+1500.00");
  assert.equal(lines[3], '"Paid Revenue, USD",4200.00');
});

test('client portal external website sanitizer rejects javascript/data URIs', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeExternalUrl('data:text/html,<script>'), '');
  assert.equal(sanitizeExternalUrl('apexhvac.example.com'), 'https://apexhvac.example.com/');
});

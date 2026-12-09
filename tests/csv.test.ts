import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsv, sanitizeExternalUrl, serializeCsv } from '../src/lib/csv.ts';

test('parseCsv handles quoted commas, escaped quotes, and CRLF', () => {
  const raw = 'name,city,notes\r\n"Summit Roofing, LLC","Austin","Has ""great"" reviews"\r\nCopperline Plumbing,Phoenix,Needs GBP';
  const parsed = parseCsv(raw);
  assert.deepEqual(parsed.headers, ['name', 'city', 'notes']);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].name, 'Summit Roofing, LLC');
  assert.equal(parsed.rows[0].notes, 'Has "great" reviews');
  assert.equal(parsed.rows[1].city, 'Phoenix');
});

test('serializeCsv escapes formulas and special characters', () => {
  const csv = serializeCsv(['name', 'notes'], [
    { name: '=CMD()', notes: 'Normal, text' },
    { name: '+1234', notes: 'Line "quoted"' },
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'name,notes');
  assert.equal(lines[1], "'=CMD(),\"Normal, text\"");
  assert.equal(lines[2], "'+1234,\"Line \"\"quoted\"\"\"");
});

test('sanitizeExternalUrl blocks dangerous schemes and normalizes https', () => {
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeExternalUrl('data:text/html,<script>'), '');
  assert.equal(sanitizeExternalUrl('summitridgeroofing.com'), 'https://summitridgeroofing.com/');
  assert.equal(sanitizeExternalUrl('https://example.com/gbp'), 'https://example.com/gbp');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOptionalDate } from '../src/lib/validation.ts';

test('parseOptionalDate returns null for undefined, null, or blank strings', () => {
  assert.deepEqual(parseOptionalDate(undefined), { ok: true, date: null });
  assert.deepEqual(parseOptionalDate(null), { ok: true, date: null });
  assert.deepEqual(parseOptionalDate(''), { ok: true, date: null });
  assert.deepEqual(parseOptionalDate('   '), { ok: true, date: null });
});

test('parseOptionalDate parses valid ISO timestamps and date-only strings', () => {
  const iso = parseOptionalDate('2026-06-15T14:30:00.000Z');
  assert.equal(iso.ok, true);
  if (iso.ok && iso.date) {
    assert.equal(iso.date.toISOString(), '2026-06-15T14:30:00.000Z');
  } else {
    assert.fail('Expected valid parsed ISO date');
  }

  const dateOnly = parseOptionalDate('2026-06-15');
  assert.equal(dateOnly.ok, true);
  if (dateOnly.ok && dateOnly.date) {
    assert.equal(dateOnly.date.toISOString().startsWith('2026-06-15'), true);
  } else {
    assert.fail('Expected valid date-only value');
  }
});

test('parseOptionalDate rejects invalid date strings cleanly without throwing', () => {
  const invalidText = parseOptionalDate('not-a-valid-date');
  assert.equal(invalidText.ok, false);

  const garbage = parseOptionalDate('2026-99-99');
  assert.equal(garbage.ok, false);
});

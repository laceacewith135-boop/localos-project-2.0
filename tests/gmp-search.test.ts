import test from 'node:test';
import assert from 'node:assert';
import { searchProspectsViaGoogleMaps } from '../src/lib/gmp-search.ts';

test('searchProspectsViaGoogleMaps fails gracefully without API key', async () => {
  const prevKey = process.env['VITE_GOOGLE_MAPS_API_KEY'];
  const prevKey2 = process.env['GOOGLE_MAPS_API_KEY'];
  delete process.env['VITE_GOOGLE_MAPS_API_KEY'];
  delete process.env['GOOGLE_MAPS_API_KEY'];

  const res = await searchProspectsViaGoogleMaps({ query: 'roofing', location: 'Austin, TX' });
  assert.strictEqual(res.ok, false);
  if (!res.ok) {
    assert.match(res.error, /API key is not configured/i);
  }

  if (prevKey) process.env['VITE_GOOGLE_MAPS_API_KEY'] = prevKey;
  if (prevKey2) process.env['GOOGLE_MAPS_API_KEY'] = prevKey2;
});

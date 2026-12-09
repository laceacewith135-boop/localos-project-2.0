import assert from 'node:assert/strict';
import test from 'node:test';
import { generateReviewReplyDraft, scoreGbpProfile } from '../src/lib/gbp-audit.ts';

test('scoreGbpProfile scores complete profiles at 100 and surfaces specific gaps for incomplete ones', () => {
  const full = scoreGbpProfile({
    businessName: 'Summit Ridge Roofing LLC',
    primaryCategory: 'Roofing contractor',
    secondaryCategories: ['Roof repair service'],
    serviceAreas: ['Austin', 'Round Rock'],
    phone: '(512) 555-0142',
    website: 'https://summitridgeroofing-example.com',
    address: '100 Main St',
    city: 'Austin',
    state: 'TX',
    hoursSummary: 'Mon-Fri 8am-6pm',
    gbpListingUrl: 'https://maps.google.com/?cid=12345',
    photosCount: 14,
    postsLast30Days: 3,
  });

  assert.equal(full.score, 100);
  assert.equal(full.passedCount, 10);
  assert.equal(full.recommendations.length, 0);

  const sparse = scoreGbpProfile({
    businessName: 'VoltGuard Electrical Co.',
    primaryCategory: 'Electrician',
    secondaryCategories: [],
    serviceAreas: ['Charlotte'],
    phone: '(704) 555-0165',
    website: '',
    address: '',
    city: 'Charlotte',
    state: 'NC',
    hoursSummary: '',
    gbpListingUrl: '',
    photosCount: 2,
    postsLast30Days: 0,
  });

  assert.ok(sparse.score < 50);
  assert.ok(sparse.recommendations.some((r) => r.includes('10 authentic job-site')));
  assert.ok(sparse.recommendations.some((r) => r.includes('2–4 relevant secondary')));
});

test('generateReviewReplyDraft adapts tone by star rating', () => {
  const positive = generateReviewReplyDraft({
    reviewerName: 'Greg T.',
    rating: 5,
    content: 'Fast roof repair!',
    businessName: 'Summit Ridge Roofing',
  });
  assert.ok(positive.includes('Greg'));
  assert.ok(positive.includes('5-star'));

  const recovery = generateReviewReplyDraft({
    reviewerName: 'Pat Johnson',
    rating: 2,
    content: 'Technician arrived late.',
    businessName: 'AirTrust HVAC',
  });
  assert.ok(recovery.includes('Pat'));
  assert.ok(recovery.includes('manager'));
});

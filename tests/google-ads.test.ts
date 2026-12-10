import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GOOGLE_ADS_SCOPES,
  disconnectGoogleAds,
  getGoogleAdsAccessToken,
  getGoogleAdsProfile,
} from '../src/lib/google-ads.ts';
import {
  buildLocalAdKeywords,
  buildTrackedLandingUrl,
  calculateCplCents,
  calculateRoas,
  computePaidVsOrganicComparison,
  formatCustomerId,
  isPaidLeadSource,
  normalizeCustomerId,
  sanitizeExternalHttpUrl,
} from '../src/lib/google-ads-analytics.ts';
import { canAccessModule, resolveEffectivePermissions } from '../src/lib/permissions.ts';

test('GOOGLE_ADS_SCOPES includes required adwords scope and token cache stays in memory', () => {
  assert.ok(GOOGLE_ADS_SCOPES.includes('https://www.googleapis.com/auth/adwords'));
  disconnectGoogleAds();
  assert.equal(getGoogleAdsAccessToken(), null);
  assert.equal(getGoogleAdsProfile(), null);
});

test('normalizeCustomerId and formatCustomerId validate 10-digit Google Ads IDs', () => {
  assert.equal(normalizeCustomerId('123-456-7890'), '1234567890');
  assert.equal(normalizeCustomerId(' 987 654 3210 '), '9876543210');
  assert.equal(formatCustomerId('1234567890'), '123-456-7890');

  assert.equal(normalizeCustomerId('12345'), null);
  assert.equal(normalizeCustomerId('123-456-789a'), null);
  assert.equal(normalizeCustomerId(''), null);
});

test('buildLocalAdKeywords generates localized high-intent keywords per vertical', () => {
  const roofing = buildLocalAdKeywords({
    industry: 'Roofing',
    city: 'Austin',
    state: 'TX',
  });
  assert.ok(roofing.length >= 4);
  assert.ok(roofing.some((k) => k.includes('roof repair') && k.includes('austin')));

  const plumbing = buildLocalAdKeywords({
    industry: 'Plumbing',
    city: 'Denver',
    state: 'CO',
  });
  assert.ok(plumbing.some((k) => k.includes('emergency plumber') && k.includes('denver')));

  const generic = buildLocalAdKeywords({
    industry: 'Solar Installation',
    city: 'Phoenix',
  });
  assert.ok(generic.some((k) => k.includes('solar installation')));
});

test('sanitizeExternalHttpUrl & buildTrackedLandingUrl reject dangerous schemes and add UTMs', () => {
  assert.equal(sanitizeExternalHttpUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeExternalHttpUrl('data:text/html,<script>1</script>'), '');
  assert.equal(sanitizeExternalHttpUrl('example.com/roofing'), 'https://example.com/roofing');

  const tracked = buildTrackedLandingUrl({
    baseUrl: 'https://lonestarroofing.com/free-inspection',
    utmCampaign: 'Austin Storm Repair!',
    businessName: 'Lone Star Roofing',
  });
  const parsed = new URL(tracked);
  assert.equal(parsed.searchParams.get('utm_source'), 'google_ads');
  assert.equal(parsed.searchParams.get('utm_medium'), 'cpc');
  assert.equal(parsed.searchParams.get('utm_campaign'), 'austin_storm_repair');
  assert.equal(parsed.searchParams.get('utm_content'), 'lone-star-roofing');

  assert.equal(
    buildTrackedLandingUrl({
      baseUrl: 'javascript:alert(1)',
      utmCampaign: 'test',
    }),
    '',
  );
});

test('Paid lead classification, CPL, and ROAS helpers calculate accurately', () => {
  assert.equal(isPaidLeadSource('Google Ads - Storm Campaign'), true);
  assert.equal(isPaidLeadSource('utm_source=google_ads'), true);
  assert.equal(isPaidLeadSource('Paid Search / PPC'), true);
  assert.equal(isPaidLeadSource('Google Business Profile'), false);
  assert.equal(isPaidLeadSource('Website Organic'), false);

  assert.equal(calculateCplCents(100_00, 4), 25_00);
  assert.equal(calculateCplCents(100_00, 0), 0);
  assert.equal(calculateRoas(450_00, 100_00), 4.5);
  assert.equal(calculateRoas(100_00, 0), 0);
});

test('computePaidVsOrganicComparison compares Paid Google Ads vs Organic GBP/Website performance', () => {
  const summary = computePaidVsOrganicComparison({
    businesses: [
      {
        id: 1,
        name: 'Summit Roofing',
        industry: 'Roofing',
        city: 'Austin',
        state: 'TX',
        status: 'ACTIVE',
      },
      {
        id: 2,
        name: 'Riverdale Dental',
        industry: 'Dental',
        city: 'Austin',
        state: 'TX',
        status: 'ACTIVE',
      },
    ],
    accounts: [
      {
        id: 10,
        businessId: 1,
        customerId: '1234567890',
        accountName: 'Summit Roofing Ads',
        monthlyBudgetCents: 3000_00,
        status: 'CONNECTED',
      },
    ],
    campaigns: [
      {
        id: 100,
        businessId: 1,
        googleAdsAccountId: 10,
        name: 'Austin Roof Replacement',
        campaignType: 'LOCAL_SEARCH',
        status: 'ENABLED',
        impressions: 5000,
        clicks: 250,
        costCents: 1500_00,
        conversions: 15,
        conversionValueCents: 7500_00,
        phoneCalls: 9,
        directionClicks: 3,
      },
    ],
    contacts: [
      { businessId: 1, leadSource: 'Google Ads' },
      { businessId: 1, leadSource: 'Google Business Profile' },
      { businessId: 1, leadSource: 'Organic Search' },
      { businessId: 2, leadSource: 'Website Form' },
    ],
    deals: [
      { businessId: 1, contactId: 1, status: 'WON', valueCents: 12000_00 },
      { businessId: 2, contactId: 4, status: 'WON', valueCents: 1800_00 },
    ],
    gbpProfiles: [
      { businessId: 1, completenessScore: 92 },
      { businessId: 2, completenessScore: 80 },
    ],
    reviews: [
      { businessId: 1, rating: 5 },
      { businessId: 2, rating: 4 },
    ],
    pages: [
      { businessId: 1, viewsCount: 420, status: 'PUBLISHED' },
      { businessId: 2, viewsCount: 280, status: 'PUBLISHED' },
    ],
  });

  assert.equal(summary.paid.linkedAccountsCount, 1);
  assert.equal(summary.paid.activeCampaignsCount, 1);
  assert.equal(summary.paid.spendCents, 1500_00);
  assert.equal(summary.paid.conversions, 15);
  assert.equal(summary.paid.cplCents, 100_00);
  assert.equal(summary.paid.roas, 5);

  assert.equal(summary.organic.gbpProfilesCount, 2);
  assert.equal(summary.organic.avgGbpScore, 86);
  assert.equal(summary.organic.websiteViews, 700);
  assert.equal(summary.organic.organicLeads, 3);
  assert.equal(summary.organic.avgRating, 4.5);

  assert.equal(summary.blended.totalLeads, 18);
  assert.equal(summary.blended.paidLeadSharePercent, 83);
  assert.equal(summary.blended.organicLeadSharePercent, 17);
  assert.equal(summary.byBusiness.length, 2);

  // Per-business filter isolation
  const dentalOnly = computePaidVsOrganicComparison({
    businesses: [
      { id: 1, name: 'Summit Roofing', industry: 'Roofing', city: 'Austin', state: 'TX', status: 'ACTIVE' },
      { id: 2, name: 'Riverdale Dental', industry: 'Dental', city: 'Austin', state: 'TX', status: 'ACTIVE' },
    ],
    accounts: [{ id: 10, businessId: 1, customerId: '1234567890', accountName: 'Summit', monthlyBudgetCents: 0, status: 'CONNECTED' }],
    campaigns: [],
    contacts: [{ businessId: 1, leadSource: 'Google Ads' }, { businessId: 2, leadSource: 'Organic Search' }],
    deals: [],
    gbpProfiles: [{ businessId: 2, completenessScore: 80 }],
    reviews: [],
    pages: [{ businessId: 2, viewsCount: 280, status: 'PUBLISHED' }],
    filterBusinessId: 2,
  });

  assert.equal(dentalOnly.paid.linkedAccountsCount, 0);
  assert.equal(dentalOnly.organic.organicLeads, 1);
  assert.equal(dentalOnly.byBusiness.length, 1);
  assert.equal(dentalOnly.byBusiness[0].businessName, 'Riverdale Dental');
});

test('RBAC resolves google_ads permissions accurately across roles', () => {
  const adminPerms = resolveEffectivePermissions({ role: 'AGENCY_ADMIN' });
  const specialistPerms = resolveEffectivePermissions({ role: 'MARKETING_SPECIALIST' });
  const staffPerms = resolveEffectivePermissions({ role: 'STAFF' });
  const clientPerms = resolveEffectivePermissions({ role: 'CLIENT' });

  assert.equal(canAccessModule(adminPerms, 'google_ads', 'write'), true);
  assert.equal(canAccessModule(specialistPerms, 'google_ads', 'write'), true);
  assert.equal(canAccessModule(staffPerms, 'google_ads', 'read'), true);
  assert.equal(canAccessModule(staffPerms, 'google_ads', 'write'), false);
  assert.equal(canAccessModule(clientPerms, 'google_ads', 'read'), true);
  assert.equal(canAccessModule(clientPerms, 'google_ads', 'write'), false);
});

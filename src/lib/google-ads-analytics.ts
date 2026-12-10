export interface PaidCampaignMetricInput {
  id: number;
  businessId: number | null;
  googleAdsAccountId: number;
  name: string;
  campaignType: string;
  status: string;
  impressions: number;
  clicks: number;
  costCents: number;
  conversions: number;
  conversionValueCents: number;
  phoneCalls: number;
  directionClicks: number;
}

export interface PaidAccountInput {
  id: number;
  businessId: number | null;
  customerId: string;
  accountName: string;
  monthlyBudgetCents: number;
  status: string;
}

export interface BusinessInput {
  id: number;
  name: string;
  industry: string;
  city: string;
  state: string;
  status: string;
}

export interface ContactAttributionInput {
  businessId: number | null;
  leadSource: string;
  createdAt?: Date | null;
}

export interface DealAttributionInput {
  businessId: number | null;
  contactId: number | null;
  status: string;
  valueCents: number;
  closedAt?: Date | null;
  createdAt?: Date | null;
}

export interface GbpAttributionInput {
  businessId: number | null;
  completenessScore: number;
}

export interface ReviewAttributionInput {
  businessId: number | null;
  rating: number;
}

export interface OrganicPageInput {
  businessId?: number | null;
  viewsCount: number;
  status: string;
}

export interface PaidVsOrganicBusinessRow {
  businessId: number;
  businessName: string;
  industry: string;
  city: string;
  state: string;
  linkedCustomerId: string | null;
  accountName: string | null;
  campaignsCount: number;
  paidSpendCents: number;
  paidImpressions: number;
  paidClicks: number;
  paidConversions: number;
  paidPhoneCalls: number;
  paidCplCents: number;
  paidRevenueCents: number;
  roas: number;
  organicViews: number;
  organicLeads: number;
  gbpScore: number;
  reviewsCount: number;
  avgRating: number;
  totalLeads: number;
  paidSharePercent: number;
  organicSharePercent: number;
}

export interface PaidVsOrganicSummary {
  paid: {
    linkedAccountsCount: number;
    activeCampaignsCount: number;
    totalCampaignsCount: number;
    spendCents: number;
    impressions: number;
    clicks: number;
    ctrPercent: number;
    avgCpcCents: number;
    conversions: number;
    phoneCalls: number;
    directionClicks: number;
    crmPaidLeads: number;
    cplCents: number;
    attributedRevenueCents: number;
    roas: number;
  };
  organic: {
    gbpProfilesCount: number;
    avgGbpScore: number;
    websiteViews: number;
    publishedPagesCount: number;
    organicLeads: number;
    reviewsCount: number;
    avgRating: number;
    organicWonDealsValueCents: number;
  };
  blended: {
    totalLeads: number;
    paidLeadSharePercent: number;
    organicLeadSharePercent: number;
    blendedCplCents: number;
    totalAttributedValueCents: number;
  };
  byBusiness: PaidVsOrganicBusinessRow[];
}

export function normalizeCustomerId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/[\s-]+/g, '').trim();
  if (!/^\d{10}$/.test(digits)) return null;
  return digits;
}

export function formatCustomerId(raw: string | null | undefined): string {
  const normalized = normalizeCustomerId(raw);
  if (!normalized) return String(raw || '').trim();
  return `${normalized.slice(0, 3)}-${normalized.slice(3, 6)}-${normalized.slice(6, 10)}`;
}

export function isPaidLeadSource(leadSource: string | null | undefined): boolean {
  const lower = String(leadSource || '').toLowerCase();
  return (
    lower.includes('google ads') ||
    lower.includes('adwords') ||
    lower.includes('paid search') ||
    lower.includes('ppc') ||
    lower.includes('utm_source=google_ads') ||
    lower.includes('cpc')
  );
}

export function calculateCplCents(spendCents: number, leads: number): number {
  if (spendCents <= 0 || leads <= 0) return 0;
  return Math.round(spendCents / leads);
}

export function calculateRoas(revenueCents: number, spendCents: number): number {
  if (revenueCents <= 0 || spendCents <= 0) return 0;
  return Number((revenueCents / spendCents).toFixed(2));
}

export function buildLocalAdKeywords(params: {
  industry?: string;
  businessName?: string;
  city?: string;
  state?: string;
}): string[] {
  const industry = (params.industry || 'Home Services').trim();
  const industryLower = industry.toLowerCase();
  const city = (params.city || '').trim();
  const state = (params.state || '').trim();
  const geo = [city, state].filter(Boolean).join(' ').trim();

  const verticalTerms: Record<string, string[]> = {
    roofing: ['roof repair', 'roof replacement', 'storm damage roofer', 'free roof inspection'],
    plumbing: ['emergency plumber', 'drain cleaning', 'water heater repair', 'licensed plumber'],
    hvac: ['ac repair', 'furnace repair', 'hvac installation', '24 hour heating cooling'],
    electrical: ['licensed electrician', 'electrical panel upgrade', 'ev charger install', 'emergency electrician'],
    dental: ['family dentist', 'emergency dental care', 'dental implants', 'teeth whitening'],
    landscaping: ['lawn care service', 'landscape design', 'hardscaping contractor', 'tree trimming'],
    'auto repair': ['auto repair shop', 'brake repair', 'check engine light diagnostics', 'oil change'],
    legal: ['personal injury attorney', 'family law firm', 'local lawyer consultation'],
  };

  const matchedKey = Object.keys(verticalTerms).find((k) => industryLower.includes(k));
  const coreTerms = matchedKey
    ? verticalTerms[matchedKey]
    : [
        `${industryLower} near me`,
        `best ${industryLower}`,
        `${industryLower} quote`,
        `local ${industryLower} company`,
      ];

  const keywords: string[] = [];
  for (const term of coreTerms) {
    keywords.push(city ? `${term} ${city.toLowerCase()}` : `${term} near me`);
  }
  if (geo) {
    keywords.push(`${industryLower} ${geo.toLowerCase()}`);
  }
  keywords.push(`${industryLower} estimates near me`);

  return Array.from(new Set(keywords.map((k) => k.trim()).filter(Boolean))).slice(0, 8);
}

export function sanitizeExternalHttpUrl(raw: string | null | undefined): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function buildTrackedLandingUrl(params: {
  baseUrl: string;
  utmCampaign: string;
  businessName?: string;
}): string {
  const safe = sanitizeExternalHttpUrl(params.baseUrl);
  if (!safe) return '';
  const url = new URL(safe);
  url.searchParams.set('utm_source', 'google_ads');
  url.searchParams.set('utm_medium', 'cpc');
  const slugCampaign = params.utmCampaign
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (slugCampaign) {
    url.searchParams.set('utm_campaign', slugCampaign);
  }
  if (params.businessName) {
    const bizSlug = params.businessName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    if (bizSlug) url.searchParams.set('utm_content', bizSlug);
  }
  return url.toString();
}

export function computePaidVsOrganicComparison(input: {
  businesses: BusinessInput[];
  accounts: PaidAccountInput[];
  campaigns: PaidCampaignMetricInput[];
  contacts: ContactAttributionInput[];
  deals: DealAttributionInput[];
  gbpProfiles: GbpAttributionInput[];
  reviews: ReviewAttributionInput[];
  pages: OrganicPageInput[];
  filterBusinessId?: number | null;
}): PaidVsOrganicSummary {
  const targetBizId =
    input.filterBusinessId && Number.isInteger(input.filterBusinessId)
      ? input.filterBusinessId
      : null;

  const filteredBusinesses = targetBizId
    ? input.businesses.filter((b) => b.id === targetBizId)
    : input.businesses;
  const filteredAccounts = targetBizId
    ? input.accounts.filter((a) => a.businessId === targetBizId)
    : input.accounts;
  const filteredCampaigns = targetBizId
    ? input.campaigns.filter((c) => c.businessId === targetBizId)
    : input.campaigns;
  const filteredContacts = targetBizId
    ? input.contacts.filter((c) => c.businessId === targetBizId)
    : input.contacts;
  const filteredDeals = targetBizId
    ? input.deals.filter((d) => d.businessId === targetBizId)
    : input.deals;
  const filteredGbp = targetBizId
    ? input.gbpProfiles.filter((g) => g.businessId === targetBizId)
    : input.gbpProfiles;
  const filteredReviews = targetBizId
    ? input.reviews.filter((r) => r.businessId === targetBizId)
    : input.reviews;
  const filteredPages = targetBizId
    ? input.pages.filter((p) => p.businessId === targetBizId)
    : input.pages;

  const spendCents = filteredCampaigns.reduce((s, c) => s + Math.max(0, c.costCents), 0);
  const impressions = filteredCampaigns.reduce((s, c) => s + Math.max(0, c.impressions), 0);
  const clicks = filteredCampaigns.reduce((s, c) => s + Math.max(0, c.clicks), 0);
  const campaignConversions = filteredCampaigns.reduce((s, c) => s + Math.max(0, c.conversions), 0);
  const phoneCalls = filteredCampaigns.reduce((s, c) => s + Math.max(0, c.phoneCalls), 0);
  const directionClicks = filteredCampaigns.reduce(
    (s, c) => s + Math.max(0, c.directionClicks),
    0,
  );
  const conversionValueCents = filteredCampaigns.reduce(
    (s, c) => s + Math.max(0, c.conversionValueCents),
    0,
  );

  const crmPaidContacts = filteredContacts.filter((c) => isPaidLeadSource(c.leadSource));
  const organicContacts = filteredContacts.filter((c) => !isPaidLeadSource(c.leadSource));

  const paidLeadsTotal = Math.max(campaignConversions, crmPaidContacts.length);
  const organicLeadsTotal = organicContacts.length;
  const totalLeads = paidLeadsTotal + organicLeadsTotal;

  const wonDeals = filteredDeals.filter((d) => d.status === 'WON');
  const wonDealsTotalCents = wonDeals.reduce((s, d) => s + Math.max(0, d.valueCents), 0);
  const paidAttributedRevenueCents =
    conversionValueCents > 0
      ? conversionValueCents
      : filteredCampaigns.length > 0 && crmPaidContacts.length > 0
        ? Math.round(
            wonDealsTotalCents *
              (paidLeadsTotal / Math.max(1, paidLeadsTotal + organicLeadsTotal)),
          )
        : 0;
  const organicWonDealsValueCents = Math.max(0, wonDealsTotalCents - paidAttributedRevenueCents);

  const websiteViews = filteredPages.reduce((s, p) => s + Math.max(0, p.viewsCount), 0);
  const publishedPagesCount = filteredPages.filter((p) => p.status === 'PUBLISHED').length;
  const avgGbpScore =
    filteredGbp.length > 0
      ? Math.round(filteredGbp.reduce((s, g) => s + g.completenessScore, 0) / filteredGbp.length)
      : 0;
  const avgRating =
    filteredReviews.length > 0
      ? Number(
          (
            filteredReviews.reduce((s, r) => s + r.rating, 0) / filteredReviews.length
          ).toFixed(2),
        )
      : 0;

  const byBusiness: PaidVsOrganicBusinessRow[] = filteredBusinesses.map((biz) => {
    const bizAccount = filteredAccounts.find((a) => a.businessId === biz.id) ?? null;
    const bizCampaigns = filteredCampaigns.filter((c) => c.businessId === biz.id);
    const bizSpend = bizCampaigns.reduce((s, c) => s + Math.max(0, c.costCents), 0);
    const bizImpressions = bizCampaigns.reduce((s, c) => s + Math.max(0, c.impressions), 0);
    const bizClicks = bizCampaigns.reduce((s, c) => s + Math.max(0, c.clicks), 0);
    const bizCampConv = bizCampaigns.reduce((s, c) => s + Math.max(0, c.conversions), 0);
    const bizCalls = bizCampaigns.reduce((s, c) => s + Math.max(0, c.phoneCalls), 0);
    const bizConvValue = bizCampaigns.reduce((s, c) => s + Math.max(0, c.conversionValueCents), 0);

    const bizContacts = filteredContacts.filter((c) => c.businessId === biz.id);
    const bizPaidCrm = bizContacts.filter((c) => isPaidLeadSource(c.leadSource)).length;
    const bizOrganicLeads = bizContacts.filter((c) => !isPaidLeadSource(c.leadSource)).length;
    const bizPaidLeads = Math.max(bizCampConv, bizPaidCrm);
    const bizTotalLeads = bizPaidLeads + bizOrganicLeads;

    const bizWonValue = filteredDeals
      .filter((d) => d.businessId === biz.id && d.status === 'WON')
      .reduce((s, d) => s + Math.max(0, d.valueCents), 0);
    const bizPaidRevenue = bizConvValue > 0 ? bizConvValue : bizPaidLeads > 0 ? bizWonValue : 0;

    const bizPages = filteredPages.filter((p) => p.businessId === biz.id);
    const bizOrganicViews = bizPages.reduce((s, p) => s + Math.max(0, p.viewsCount), 0);
    const bizGbp = filteredGbp.find((g) => g.businessId === biz.id);
    const bizReviews = filteredReviews.filter((r) => r.businessId === biz.id);
    const bizAvgRating =
      bizReviews.length > 0
        ? Number((bizReviews.reduce((s, r) => s + r.rating, 0) / bizReviews.length).toFixed(1))
        : 0;

    return {
      businessId: biz.id,
      businessName: biz.name,
      industry: biz.industry,
      city: biz.city,
      state: biz.state,
      linkedCustomerId: bizAccount ? formatCustomerId(bizAccount.customerId) : null,
      accountName: bizAccount?.accountName ?? null,
      campaignsCount: bizCampaigns.length,
      paidSpendCents: bizSpend,
      paidImpressions: bizImpressions,
      paidClicks: bizClicks,
      paidConversions: bizPaidLeads,
      paidPhoneCalls: bizCalls,
      paidCplCents: calculateCplCents(bizSpend, bizPaidLeads),
      paidRevenueCents: bizPaidRevenue,
      roas: calculateRoas(bizPaidRevenue, bizSpend),
      organicViews: bizOrganicViews,
      organicLeads: bizOrganicLeads,
      gbpScore: bizGbp?.completenessScore ?? 0,
      reviewsCount: bizReviews.length,
      avgRating: bizAvgRating,
      totalLeads: bizTotalLeads,
      paidSharePercent: bizTotalLeads > 0 ? Math.round((bizPaidLeads / bizTotalLeads) * 100) : 0,
      organicSharePercent:
        bizTotalLeads > 0 ? Math.round((bizOrganicLeads / bizTotalLeads) * 100) : 0,
    };
  });

  byBusiness.sort(
    (a, b) =>
      b.paidSpendCents + b.totalLeads * 1000 - (a.paidSpendCents + a.totalLeads * 1000),
  );

  return {
    paid: {
      linkedAccountsCount: filteredAccounts.length,
      activeCampaignsCount: filteredCampaigns.filter((c) => c.status === 'ENABLED').length,
      totalCampaignsCount: filteredCampaigns.length,
      spendCents,
      impressions,
      clicks,
      ctrPercent: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
      avgCpcCents: clicks > 0 ? Math.round(spendCents / clicks) : 0,
      conversions: paidLeadsTotal,
      phoneCalls,
      directionClicks,
      crmPaidLeads: crmPaidContacts.length,
      cplCents: calculateCplCents(spendCents, paidLeadsTotal),
      attributedRevenueCents: paidAttributedRevenueCents,
      roas: calculateRoas(paidAttributedRevenueCents, spendCents),
    },
    organic: {
      gbpProfilesCount: filteredGbp.length,
      avgGbpScore,
      websiteViews,
      publishedPagesCount,
      organicLeads: organicLeadsTotal,
      reviewsCount: filteredReviews.length,
      avgRating,
      organicWonDealsValueCents,
    },
    blended: {
      totalLeads,
      paidLeadSharePercent: totalLeads > 0 ? Math.round((paidLeadsTotal / totalLeads) * 100) : 0,
      organicLeadSharePercent:
        totalLeads > 0 ? Math.round((organicLeadsTotal / totalLeads) * 100) : 0,
      blendedCplCents: calculateCplCents(spendCents, totalLeads),
      totalAttributedValueCents: paidAttributedRevenueCents + organicWonDealsValueCents,
    },
    byBusiness,
  };
}

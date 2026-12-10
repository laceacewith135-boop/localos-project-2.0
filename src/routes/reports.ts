import { and, eq, gte, lte } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../db/index.ts';
import {
  appointments,
  businesses,
  campaigns,
  contacts,
  deals,
  forms,
  formSubmissions,
  gbpProfiles,
  googleAdsAccounts,
  googleAdsCampaigns,
  invoices,
  landingPages,
  reviews,
  tasks,
  websitePages,
  websites,
} from '../db/schema.ts';
import { serializeCsv } from '../lib/csv.ts';
import { computePaidVsOrganicComparison } from '../lib/google-ads-analytics.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();

function getDateWindow(range: string): { start: Date; end: Date; label: string } {
  const end = new Date();
  if (range === '7d') {
    return { start: new Date(end.getTime() - 7 * 86_400_000), end, label: 'Last 7 days' };
  }
  if (range === '90d') {
    return { start: new Date(end.getTime() - 90 * 86_400_000), end, label: 'Last 90 days' };
  }
  if (range === '365d') {
    return { start: new Date(end.getTime() - 365 * 86_400_000), end, label: 'Last 12 months' };
  }
  return { start: new Date(end.getTime() - 30 * 86_400_000), end, label: 'Last 30 days' };
}

async function buildOrganizationReport(orgId: number, range: string) {
  const { start, end, label } = getDateWindow(range);

  const [
    allBusinesses,
    allContacts,
    allDeals,
    allInvoices,
    allAppointments,
    allTasks,
    allCampaigns,
    allReviews,
    allGbp,
    allPages,
    allForms,
    rangeSubmissions,
    allAdsAccounts,
    allAdsCampaigns,
    allStudioSites,
    allStudioPages,
  ] = await Promise.all([
    db.select().from(businesses).where(eq(businesses.organizationId, orgId)),
    db.select().from(contacts).where(eq(contacts.organizationId, orgId)),
    db.select().from(deals).where(eq(deals.organizationId, orgId)),
    db.select().from(invoices).where(eq(invoices.organizationId, orgId)),
    db.select().from(appointments).where(eq(appointments.organizationId, orgId)),
    db.select().from(tasks).where(eq(tasks.organizationId, orgId)),
    db.select().from(campaigns).where(eq(campaigns.organizationId, orgId)),
    db.select().from(reviews).where(eq(reviews.organizationId, orgId)),
    db.select().from(gbpProfiles).where(eq(gbpProfiles.organizationId, orgId)),
    db.select().from(landingPages).where(eq(landingPages.organizationId, orgId)),
    db.select().from(forms).where(eq(forms.organizationId, orgId)),
    db
      .select()
      .from(formSubmissions)
      .where(
        and(
          eq(formSubmissions.organizationId, orgId),
          gte(formSubmissions.createdAt, start),
          lte(formSubmissions.createdAt, end),
        ),
      ),
    db.select().from(googleAdsAccounts).where(eq(googleAdsAccounts.organizationId, orgId)),
    db.select().from(googleAdsCampaigns).where(eq(googleAdsCampaigns.organizationId, orgId)),
    db.select().from(websites).where(eq(websites.organizationId, orgId)),
    db.select().from(websitePages).where(eq(websitePages.organizationId, orgId)),
  ]);

  const inRange = (d: Date | null) => Boolean(d && d >= start && d <= end);

  const contactsInRange = allContacts.filter((c) => inRange(c.createdAt));
  const wonDeals = allDeals.filter((d) => d.status === 'WON');
  const wonInRange = wonDeals.filter((d) => inRange(d.closedAt ?? d.createdAt));
  const lostInRange = allDeals.filter(
    (d) => d.status === 'LOST' && inRange(d.closedAt ?? d.createdAt),
  );
  const openPipelineCents = allDeals
    .filter((d) => d.status === 'OPEN')
    .reduce((sum, d) => sum + d.valueCents, 0);

  const paidRevenueInRangeCents = allInvoices
    .filter((i) => i.status === 'PAID' && inRange(i.paidAt ?? i.createdAt))
    .reduce((sum, i) => sum + i.amountCents, 0);
  const mrrCents = allInvoices
    .filter((i) => i.isRecurring && i.status === 'PAID')
    .reduce((sum, i) => sum + i.amountCents, 0);

  const industryCounts = new Map<string, { businesses: number; contacts: number; wonValueCents: number }>();
  for (const b of allBusinesses) {
    const entry = industryCounts.get(b.industry) ?? { businesses: 0, contacts: 0, wonValueCents: 0 };
    entry.businesses += 1;
    industryCounts.set(b.industry, entry);
  }
  for (const c of allContacts) {
    const entry = industryCounts.get(c.industry) ?? { businesses: 0, contacts: 0, wonValueCents: 0 };
    entry.contacts += 1;
    industryCounts.set(c.industry, entry);
  }
  const bizIndustry = new Map(allBusinesses.map((b) => [b.id, b.industry]));
  for (const d of wonDeals) {
    const ind = (d.businessId && bizIndustry.get(d.businessId)) || 'Other';
    const entry = industryCounts.get(ind) ?? { businesses: 0, contacts: 0, wonValueCents: 0 };
    entry.wonValueCents += d.valueCents;
    industryCounts.set(ind, entry);
  }

  const avgGbpScore =
    allGbp.length > 0
      ? Math.round(allGbp.reduce((s, p) => s + p.completenessScore, 0) / allGbp.length)
      : 0;
  const avgRating =
    allReviews.length > 0
      ? Number((allReviews.reduce((s, r) => s + r.rating, 0) / allReviews.length).toFixed(2))
      : 0;

  const siteBizMap = new Map(allStudioSites.map((s) => [s.id, s.businessId]));
  const combinedOrganicPages = [
    ...allStudioPages.map((p) => ({
      businessId: siteBizMap.get(p.websiteId) ?? null,
      viewsCount: p.viewsCount,
      status: p.status,
    })),
    ...allPages.map((p) => ({
      businessId: p.businessId ?? null,
      viewsCount: p.viewsCount,
      status: p.status,
    })),
  ];

  const paidVsOrganic = computePaidVsOrganicComparison({
    businesses: allBusinesses,
    accounts: allAdsAccounts,
    campaigns: allAdsCampaigns,
    contacts: allContacts,
    deals: allDeals,
    gbpProfiles: allGbp,
    reviews: allReviews,
    pages: combinedOrganicPages,
  });

  return {
    range: { key: range, label, start: start.toISOString(), end: end.toISOString() },
    summary: {
      totalContacts: allContacts.length,
      newContactsInRange: contactsInRange.length,
      activeClients: allBusinesses.filter((b) => b.status === 'ACTIVE_CLIENT').length,
      openPipelineCents,
      dealsWonInRange: wonInRange.length,
      dealsLostInRange: lostInRange.length,
      winRatePercent:
        wonInRange.length + lostInRange.length > 0
          ? Math.round((wonInRange.length / (wonInRange.length + lostInRange.length)) * 100)
          : 0,
      paidRevenueInRangeCents,
      mrrCents,
      appointmentsInRange: allAppointments.filter((a) => inRange(a.startsAt)).length,
      tasksCompletedInRange: allTasks.filter((t) => t.status === 'DONE' && inRange(t.completedAt))
        .length,
      emailsSentTotal: allCampaigns.reduce((s, c) => s + c.sentCount, 0),
      avgGbpScore,
      gbpProfilesTracked: allGbp.length,
      totalReviews: allReviews.length,
      avgRating,
      publishedPages:
        allPages.filter((p) => p.status === 'PUBLISHED').length +
        allStudioPages.filter((p) => p.status === 'PUBLISHED').length,
      totalPageViews:
        allPages.reduce((s, p) => s + p.viewsCount, 0) +
        allStudioPages.reduce((s, p) => s + p.viewsCount, 0),
      activeForms: allForms.filter((f) => f.isActive).length,
      formSubmissionsInRange: rangeSubmissions.length,
    },
    paidVsOrganic,
    industryBreakdown: Array.from(industryCounts.entries())
      .map(([industry, counts]) => ({ industry, ...counts }))
      .sort((a, b) => b.contacts + b.businesses - (a.contacts + a.businesses)),
  };
}

router.get(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reports', 'read'),
  async (req: AuthRequest, res) => {
    const range = typeof req.query['range'] === 'string' ? req.query['range'] : '30d';
    try {
      const report = await buildOrganizationReport(req.activeOrg!.id, range);
      res.json(report);
    } catch (err) {
      console.error('Failed to compute reports:', err);
      res.status(500).json({ error: 'Failed to generate agency analytics.' });
    }
  },
);

router.get(
  '/export.csv',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reports', 'read'),
  async (req: AuthRequest, res) => {
  const range = typeof req.query['range'] === 'string' ? req.query['range'] : '30d';
  try {
    const report = await buildOrganizationReport(req.activeOrg!.id, range);
    const s = report.summary;
    const rows = [
      { metric: 'Period', value: report.range.label },
      { metric: 'Total Contacts', value: String(s.totalContacts) },
      { metric: 'New Contacts in Period', value: String(s.newContactsInRange) },
      { metric: 'Active Clients', value: String(s.activeClients) },
      { metric: 'Open Pipeline (USD)', value: (s.openPipelineCents / 100).toFixed(2) },
      { metric: 'Deals Won in Period', value: String(s.dealsWonInRange) },
      { metric: 'Win Rate (%)', value: String(s.winRatePercent) },
      { metric: 'Paid Revenue in Period (USD)', value: (s.paidRevenueInRangeCents / 100).toFixed(2) },
      { metric: 'Monthly Recurring Revenue (USD)', value: (s.mrrCents / 100).toFixed(2) },
      { metric: 'Average GBP Audit Score', value: String(s.avgGbpScore) },
      { metric: 'Total Reviews', value: String(s.totalReviews) },
      { metric: 'Average Rating', value: String(s.avgRating) },
      { metric: 'Published Pages', value: String(s.publishedPages) },
      { metric: 'Form Submissions in Period', value: String(s.formSubmissionsInRange) },
      { metric: 'Google Ads Linked Accounts', value: String(report.paidVsOrganic.paid.linkedAccountsCount) },
      { metric: 'Google Ads Total Spend (USD)', value: (report.paidVsOrganic.paid.spendCents / 100).toFixed(2) },
      { metric: 'Google Ads Paid Clicks', value: String(report.paidVsOrganic.paid.clicks) },
      { metric: 'Google Ads Paid Conversions', value: String(report.paidVsOrganic.paid.conversions) },
      { metric: 'Google Ads Cost Per Lead (USD)', value: (report.paidVsOrganic.paid.cplCents / 100).toFixed(2) },
      { metric: 'Google Ads ROAS', value: `${report.paidVsOrganic.paid.roas}x` },
      { metric: 'Organic Leads', value: String(report.paidVsOrganic.organic.organicLeads) },
      { metric: 'Organic Website Views', value: String(report.paidVsOrganic.organic.websiteViews) },
      { metric: 'Paid Lead Share (%)', value: String(report.paidVsOrganic.blended.paidLeadSharePercent) },
      { metric: 'Organic Lead Share (%)', value: String(report.paidVsOrganic.blended.organicLeadSharePercent) },
    ];
    const csv = serializeCsv(['metric', 'value'], rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="localgrowth-report.csv"');
    res.send(csv);
  } catch (err) {
    console.error('Report CSV export failed:', err);
    res.status(500).json({ error: 'Could not export report CSV.' });
  }
});

export default router;

import { and, asc, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  appointments,
  businesses,
  clientPortalAccess,
  contacts,
  deals,
  gbpAudits,
  gbpProfiles,
  googleAdsAccounts,
  googleAdsCampaigns,
  invoices,
  landingPages,
  organizations,
  reviews,
  tasks,
  websitePages,
  websites,
} from '../db/schema.ts';
import { computePaidVsOrganicComparison, formatCustomerId } from '../lib/google-ads-analytics.ts';
import { checkRateLimit, generateOpaqueToken, hashToken } from '../lib/security.ts';
import { logActivity } from '../lib/tenant.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();

const linkSchema = z.object({
  businessId: z.number().int().positive(),
  label: z.string().trim().min(2).max(120),
});

async function loadClientBusinessSnapshot(orgId: number, businessId: number) {
  const [biz] = await db
    .select({
      id: businesses.id,
      name: businesses.name,
      industry: businesses.industry,
      city: businesses.city,
      state: businesses.state,
      website: businesses.website,
      phone: businesses.phone,
      status: businesses.status,
    })
    .from(businesses)
    .where(and(eq(businesses.id, businessId), eq(businesses.organizationId, orgId)))
    .limit(1);

  if (!biz) return null;

  const [org] = await db
    .select({
      name: organizations.name,
      slug: organizations.slug,
      brandColor: organizations.brandColor,
      email: organizations.email,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  const [
    bizContacts,
    bizGbp,
    bizReviews,
    bizTasks,
    bizInvoices,
    bizWebsites,
    bizDeals,
    bizAdsAccounts,
    bizAdsCampaigns,
    bizLandingPages,
    orgWebsitePages,
  ] = await Promise.all([
    db
      .select({
        id: contacts.id,
        businessId: contacts.businessId,
        leadSource: contacts.leadSource,
        createdAt: contacts.createdAt,
      })
      .from(contacts)
      .where(and(eq(contacts.organizationId, orgId), eq(contacts.businessId, businessId))),
    db
      .select()
      .from(gbpProfiles)
      .where(and(eq(gbpProfiles.organizationId, orgId), eq(gbpProfiles.businessId, businessId)))
      .limit(1),
    db
      .select({
        id: reviews.id,
        businessId: reviews.businessId,
        reviewerName: reviews.reviewerName,
        rating: reviews.rating,
        content: reviews.content,
        source: reviews.source,
        responseStatus: reviews.responseStatus,
        replyText: reviews.replyText,
        reviewedAt: reviews.reviewedAt,
      })
      .from(reviews)
      .where(and(eq(reviews.organizationId, orgId), eq(reviews.businessId, businessId)))
      .orderBy(desc(reviews.reviewedAt))
      .limit(20),
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        priority: tasks.priority,
        dueAt: tasks.dueAt,
      })
      .from(tasks)
      .where(and(eq(tasks.organizationId, orgId), eq(tasks.businessId, businessId)))
      .orderBy(asc(tasks.dueAt))
      .limit(20),
    db
      .select({
        id: invoices.id,
        invoiceNumber: invoices.invoiceNumber,
        title: invoices.title,
        amountCents: invoices.amountCents,
        status: invoices.status,
        dueAt: invoices.dueAt,
        paidAt: invoices.paidAt,
      })
      .from(invoices)
      .where(and(eq(invoices.organizationId, orgId), eq(invoices.businessId, businessId)))
      .orderBy(desc(invoices.createdAt))
      .limit(20),
    db
      .select({
        id: websites.id,
        name: websites.name,
        slug: websites.slug,
        industry: websites.industry,
        designConcept: websites.designConcept,
        status: websites.status,
        updatedAt: websites.updatedAt,
      })
      .from(websites)
      .where(and(eq(websites.organizationId, orgId), eq(websites.businessId, businessId)))
      .orderBy(desc(websites.updatedAt))
      .limit(10),
    db
      .select({
        businessId: deals.businessId,
        contactId: deals.contactId,
        status: deals.status,
        valueCents: deals.valueCents,
        closedAt: deals.closedAt,
        createdAt: deals.createdAt,
      })
      .from(deals)
      .where(and(eq(deals.organizationId, orgId), eq(deals.businessId, businessId))),
    db
      .select()
      .from(googleAdsAccounts)
      .where(and(eq(googleAdsAccounts.organizationId, orgId), eq(googleAdsAccounts.businessId, businessId)))
      .orderBy(desc(googleAdsAccounts.createdAt)),
    db
      .select()
      .from(googleAdsCampaigns)
      .where(and(eq(googleAdsCampaigns.organizationId, orgId), eq(googleAdsCampaigns.businessId, businessId)))
      .orderBy(desc(googleAdsCampaigns.createdAt)),
    db
      .select({
        businessId: landingPages.businessId,
        viewsCount: landingPages.viewsCount,
        status: landingPages.status,
      })
      .from(landingPages)
      .where(and(eq(landingPages.organizationId, orgId), eq(landingPages.businessId, businessId))),
    db
      .select({
        websiteId: websitePages.websiteId,
        viewsCount: websitePages.viewsCount,
        status: websitePages.status,
      })
      .from(websitePages)
      .where(eq(websitePages.organizationId, orgId)),
  ]);

  const bizSiteIds = new Set(bizWebsites.map((w) => w.id));
  const combinedPages = [
    ...orgWebsitePages
      .filter((p) => bizSiteIds.has(p.websiteId))
      .map((p) => ({ businessId, viewsCount: p.viewsCount, status: p.status })),
    ...bizLandingPages.map((p) => ({
      businessId: p.businessId ?? businessId,
      viewsCount: p.viewsCount,
      status: p.status,
    })),
  ];

  const paidVsOrganic = computePaidVsOrganicComparison({
    businesses: [{ ...biz }],
    accounts: bizAdsAccounts,
    campaigns: bizAdsCampaigns,
    contacts: bizContacts,
    deals: bizDeals,
    gbpProfiles: bizGbp,
    reviews: bizReviews,
    pages: combinedPages,
    filterBusinessId: businessId,
  });

  const contactIds = new Set(bizContacts.map((c) => c.id));
  const orgAppts = await db
    .select({
      id: appointments.id,
      contactId: appointments.contactId,
      title: appointments.title,
      appointmentType: appointments.appointmentType,
      startsAt: appointments.startsAt,
      status: appointments.status,
      meetingUrl: appointments.meetingUrl,
    })
    .from(appointments)
    .where(eq(appointments.organizationId, orgId))
    .orderBy(asc(appointments.startsAt));

  const bizAppointments = orgAppts.filter((a) => a.contactId && contactIds.has(a.contactId));

  let latestAudit: typeof gbpAudits.$inferSelect | null = null;
  if (bizGbp[0]) {
    const auditRows = await db
      .select()
      .from(gbpAudits)
      .where(and(eq(gbpAudits.organizationId, orgId), eq(gbpAudits.gbpProfileId, bizGbp[0].id)))
      .orderBy(desc(gbpAudits.createdAt))
      .limit(1);
    latestAudit = auditRows[0] ?? null;
  }

  return {
    agency: org ?? { name: 'LocalGrowth OS', slug: '', brandColor: '#1d4ed8', email: '' },
    business: biz,
    gbpProfile: bizGbp[0] ?? null,
    latestAudit,
    reviews: bizReviews,
    tasks: bizTasks,
    invoices: bizInvoices,
    appointments: bizAppointments,
    websites: bizWebsites,
    googleAds: {
      accounts: bizAdsAccounts.map((a) => ({
        id: a.id,
        accountName: a.accountName,
        customerId: formatCustomerId(a.customerId),
        status: a.status,
        monthlyBudgetCents: a.monthlyBudgetCents,
        lastSyncedAt: a.lastSyncedAt,
      })),
      campaigns: bizAdsCampaigns.map((c) => ({
        id: c.id,
        name: c.name,
        campaignType: c.campaignType,
        status: c.status,
        targetLocation: c.targetLocation,
        impressions: c.impressions,
        clicks: c.clicks,
        costCents: c.costCents,
        conversions: c.conversions,
        phoneCalls: c.phoneCalls,
      })),
      paidVsOrganic,
    },
  };
}

// Public read-only client portal endpoint authenticated by SHA-256 share token
router.get('/share/:token', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`portal-share:${clientIp}`, 60, 60_000)) {
    res.status(429).json({ error: 'Rate limit exceeded.' });
    return;
  }

  const rawToken = String(req.params['token'] || '').trim();
  if (!rawToken || rawToken.length < 16) {
    res.status(401).json({ error: 'Invalid client portal token.' });
    return;
  }

  try {
    const tokenHash = hashToken(rawToken);
    const [access] = await db
      .select()
      .from(clientPortalAccess)
      .where(and(eq(clientPortalAccess.tokenHash, tokenHash), eq(clientPortalAccess.isActive, true)))
      .limit(1);

    if (!access) {
      res.status(401).json({ error: 'Client portal link expired or revoked.' });
      return;
    }

    await db
      .update(clientPortalAccess)
      .set({ lastAccessedAt: new Date() })
      .where(eq(clientPortalAccess.id, access.id));

    const snapshot = await loadClientBusinessSnapshot(access.organizationId, access.businessId);
    if (!snapshot) {
      res.status(404).json({ error: 'Client business record no longer exists.' });
      return;
    }

    res.json({ portalLabel: access.label, ...snapshot });
  } catch (err) {
    console.error('Public client portal lookup failed:', err);
    res.status(500).json({ error: 'Could not load client portal.' });
  }
});

router.use(requireAuth, requireOrganization, requireModuleAccess('client_portal', 'read'));

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const requestedBizId = Number(req.query['businessId']);

  try {
    const [orgBusinesses, links] = await Promise.all([
      db
        .select({
          id: businesses.id,
          name: businesses.name,
          industry: businesses.industry,
          status: businesses.status,
          city: businesses.city,
          state: businesses.state,
        })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId))
        .orderBy(asc(businesses.name)),
      db
        .select({
          id: clientPortalAccess.id,
          businessId: clientPortalAccess.businessId,
          label: clientPortalAccess.label,
          tokenPrefix: clientPortalAccess.tokenPrefix,
          isActive: clientPortalAccess.isActive,
          lastAccessedAt: clientPortalAccess.lastAccessedAt,
          createdAt: clientPortalAccess.createdAt,
        })
        .from(clientPortalAccess)
        .where(eq(clientPortalAccess.organizationId, orgId))
        .orderBy(desc(clientPortalAccess.createdAt)),
    ]);

    const activeBizId =
      Number.isInteger(requestedBizId) && orgBusinesses.some((b) => b.id === requestedBizId)
        ? requestedBizId
        : orgBusinesses.find((b) => b.status === 'ACTIVE_CLIENT')?.id ?? orgBusinesses[0]?.id ?? null;

    const snapshot = activeBizId ? await loadClientBusinessSnapshot(orgId, activeBizId) : null;
    const bizNameMap = new Map(orgBusinesses.map((b) => [b.id, b.name]));

    res.json({
      businesses: orgBusinesses,
      portalLinks: links.map((l) => ({
        ...l,
        businessName: bizNameMap.get(l.businessId) ?? 'Client',
      })),
      snapshot,
    });
  } catch (err) {
    console.error('Load client portal failed:', err);
    res.status(500).json({ error: 'Failed to load client portal.' });
  }
});

router.post(
  '/links',
  requireAuth,
  requireOrganization,
  requireModuleAccess('client_portal', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = linkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid portal link.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const [biz] = await db
      .select({ id: businesses.id, name: businesses.name })
      .from(businesses)
      .where(and(eq(businesses.id, parsed.data.businessId), eq(businesses.organizationId, orgId)))
      .limit(1);

    if (!biz) {
      res.status(400).json({ error: 'Business does not belong to this workspace.' });
      return;
    }

    const rawToken = `lgcp_${generateOpaqueToken().slice(0, 32)}`;
    const tokenHash = hashToken(rawToken);
    const tokenPrefix = rawToken.slice(0, 12);

    try {
      const [created] = await db
        .insert(clientPortalAccess)
        .values({
          organizationId: orgId,
          businessId: biz.id,
          label: parsed.data.label,
          tokenHash,
          tokenPrefix,
        })
        .returning({
          id: clientPortalAccess.id,
          businessId: clientPortalAccess.businessId,
          label: clientPortalAccess.label,
          tokenPrefix: clientPortalAccess.tokenPrefix,
          createdAt: clientPortalAccess.createdAt,
        });

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'portal_link.created',
        entityType: 'business',
        entityId: String(biz.id),
        summary: `Issued read-only client portal link "${created.label}" for ${biz.name}`,
      });

      res.status(201).json({ link: created, oneTimeToken: rawToken });
    } catch (err) {
      console.error('Create portal link failed:', err);
      res.status(500).json({ error: 'Could not create portal link.' });
    }
  },
);

router.delete(
  '/links/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('client_portal', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid link ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(clientPortalAccess)
        .where(and(eq(clientPortalAccess.id, id), eq(clientPortalAccess.organizationId, req.activeOrg!.id)))
        .returning({ id: clientPortalAccess.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Portal link not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Revoke portal link failed:', err);
      res.status(500).json({ error: 'Could not revoke portal link.' });
    }
  },
);

export default router;

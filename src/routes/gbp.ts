import { and, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { businesses, gbpAudits, gbpProfiles, integrations, tasks } from '../db/schema.ts';
import { sanitizeExternalUrl } from '../lib/csv.ts';
import { scoreGbpProfile } from '../lib/gbp-audit.ts';
import { logActivity } from '../lib/tenant.ts';
import { getOrgUserMap, verifyOrgBusiness } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('gbp', 'read'));

const profileSchema = z.object({
  businessId: z.number().int().positive().nullable().optional(),
  businessName: z.string().trim().min(2).max(160),
  primaryCategory: z.string().trim().min(2).max(120).default('Roofing contractor'),
  secondaryCategories: z.array(z.string().trim().max(80)).max(15).default([]),
  serviceAreas: z.array(z.string().trim().max(80)).max(25).default([]),
  phone: z.string().trim().max(40).default(''),
  website: z.string().trim().max(300).default(''),
  address: z.string().trim().max(200).default(''),
  city: z.string().trim().max(100).default(''),
  state: z.string().trim().max(60).default(''),
  zip: z.string().trim().max(20).default(''),
  hoursSummary: z.string().trim().max(240).default(''),
  gbpListingUrl: z.string().trim().max(400).default(''),
  reviewCount: z.number().int().min(0).max(50000).default(0),
  averageRating: z.string().trim().max(10).default('0.0'),
  photosCount: z.number().int().min(0).max(50000).default(0),
  postsLast30Days: z.number().int().min(0).max(500).default(0),
});

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  try {
    const [profiles, audits, orgBusinesses, userMap, gbpIntegRows] = await Promise.all([
      db
        .select()
        .from(gbpProfiles)
        .where(eq(gbpProfiles.organizationId, orgId))
        .orderBy(desc(gbpProfiles.updatedAt)),
      db
        .select()
        .from(gbpAudits)
        .where(eq(gbpAudits.organizationId, orgId))
        .orderBy(desc(gbpAudits.createdAt))
        .limit(40),
      db
        .select({
          id: businesses.id,
          name: businesses.name,
          industry: businesses.industry,
          phone: businesses.phone,
          website: businesses.website,
          gbpUrl: businesses.gbpUrl,
          city: businesses.city,
          state: businesses.state,
        })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId)),
      getOrgUserMap(orgId),
      db
        .select()
        .from(integrations)
        .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'google_gbp')))
        .limit(1),
    ]);

    const profileMap = new Map(profiles.map((p) => [p.id, p.businessName]));
    const gbpInteg = gbpIntegRows[0];
    const isConnected = gbpInteg?.status === 'CONNECTED';
    const connectedEmail =
      typeof gbpInteg?.config['connectedEmail'] === 'string'
        ? gbpInteg.config['connectedEmail']
        : '';

    res.json({
      profiles,
      audits: audits.map((a) => ({
        ...a,
        businessName: profileMap.get(a.gbpProfileId) ?? 'GBP Profile',
        auditorName: a.auditorUserId ? userMap.get(a.auditorUserId) ?? 'Team Member' : 'System',
      })),
      businesses: orgBusinesses,
      apiStatus: {
        connected: isConnected,
        connectedEmail,
        label: isConnected
          ? `Google Business Profile: Signed in${connectedEmail ? ` (${connectedEmail})` : ''}`
          : 'Google Business Profile: Sign in with Google',
        instructions: isConnected
          ? 'Your Google account is authorized in this session for location sync and 10-point GBP optimization audits.'
          : 'Sign in with your Google account above or in Settings -> Integrations to sync Google Business Profile locations alongside local 10-point GBP audits.',
      },
    });
  } catch (err) {
    console.error('Failed to load GBP workspace:', err);
    res.status(500).json({ error: 'Failed to load Google Business Profile workspace.' });
  }
});

router.post(
  '/profiles',
  requireAuth,
  requireOrganization,
  requireModuleAccess('gbp', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid GBP profile.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const safeWebsite = data.website ? sanitizeExternalUrl(data.website) : '';
    const safeGbpUrl = data.gbpListingUrl ? sanitizeExternalUrl(data.gbpListingUrl) : '';

    if (data.businessId) {
      const [biz] = await db
        .select({ id: businesses.id })
        .from(businesses)
        .where(and(eq(businesses.id, data.businessId), eq(businesses.organizationId, orgId)))
        .limit(1);
      if (!biz) {
        res.status(400).json({ error: 'Business does not belong to this workspace.' });
        return;
      }
    }

    const evaluation = scoreGbpProfile({
      ...data,
      website: safeWebsite,
      gbpListingUrl: safeGbpUrl,
    });

    try {
      const [created] = await db
        .insert(gbpProfiles)
        .values({
          organizationId: orgId,
          businessId: data.businessId ?? null,
          businessName: data.businessName,
          primaryCategory: data.primaryCategory,
          secondaryCategories: data.secondaryCategories,
          serviceAreas: data.serviceAreas,
          phone: data.phone,
          website: safeWebsite,
          address: data.address,
          city: data.city,
          state: data.state,
          zip: data.zip,
          hoursSummary: data.hoursSummary,
          gbpListingUrl: safeGbpUrl,
          completenessScore: evaluation.score,
          reviewCount: data.reviewCount,
          averageRating: data.averageRating,
          photosCount: data.photosCount,
          postsLast30Days: data.postsLast30Days,
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'gbp.profile_created',
        entityType: 'gbp_profile',
        entityId: String(created.id),
        summary: `Added GBP profile "${created.businessName}" (score ${created.completenessScore}/100)`,
      });

      res.status(201).json({ profile: created });
    } catch (err) {
      console.error('Create GBP profile failed:', err);
      res.status(500).json({ error: 'Could not save GBP profile.' });
    }
  },
);

router.patch(
  '/profiles/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('gbp', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid profile ID.' });
      return;
    }

    const parsed = profileSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      const [existing] = await db
        .select()
        .from(gbpProfiles)
        .where(and(eq(gbpProfiles.id, id), eq(gbpProfiles.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'GBP profile not found.' });
        return;
      }

      if (data.businessId && !(await verifyOrgBusiness(orgId, data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }

      const nextWebsite =
        data.website !== undefined
          ? data.website
            ? sanitizeExternalUrl(data.website)
            : ''
          : existing.website;
      const nextGbpUrl =
        data.gbpListingUrl !== undefined
          ? data.gbpListingUrl
            ? sanitizeExternalUrl(data.gbpListingUrl)
            : ''
          : existing.gbpListingUrl;

      const merged = {
        businessName: data.businessName ?? existing.businessName,
        primaryCategory: data.primaryCategory ?? existing.primaryCategory,
        secondaryCategories: data.secondaryCategories ?? existing.secondaryCategories,
        serviceAreas: data.serviceAreas ?? existing.serviceAreas,
        phone: data.phone ?? existing.phone,
        website: nextWebsite,
        address: data.address ?? existing.address,
        city: data.city ?? existing.city,
        state: data.state ?? existing.state,
        zip: data.zip ?? existing.zip,
        hoursSummary: data.hoursSummary ?? existing.hoursSummary,
        gbpListingUrl: nextGbpUrl,
        reviewCount: data.reviewCount ?? existing.reviewCount,
        averageRating: data.averageRating ?? existing.averageRating,
        photosCount: data.photosCount ?? existing.photosCount,
        postsLast30Days: data.postsLast30Days ?? existing.postsLast30Days,
      };

      const evaluation = scoreGbpProfile(merged);

      const [updated] = await db
        .update(gbpProfiles)
        .set({
          ...merged,
          ...(data.businessId !== undefined ? { businessId: data.businessId } : {}),
          completenessScore: evaluation.score,
          updatedAt: new Date(),
        })
        .where(and(eq(gbpProfiles.id, id), eq(gbpProfiles.organizationId, orgId)))
        .returning();

      res.json({ profile: updated });
    } catch (err) {
      console.error('Update GBP profile failed:', err);
      res.status(500).json({ error: 'Could not update GBP profile.' });
    }
  },
);

router.post(
  '/profiles/:id/audit',
  requireAuth,
  requireOrganization,
  requireModuleAccess('gbp', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid profile ID.' });
      return;
    }

    const createTasks = Boolean(req.body?.['createRemediationTasks']);
    const orgId = req.activeOrg!.id;

    try {
      const [profile] = await db
        .select()
        .from(gbpProfiles)
        .where(and(eq(gbpProfiles.id, id), eq(gbpProfiles.organizationId, orgId)))
        .limit(1);

      if (!profile) {
        res.status(404).json({ error: 'GBP profile not found.' });
        return;
      }

      const evaluation = scoreGbpProfile(profile);
      const failedItems = evaluation.checklist.filter((c) => !c.passed);

      let tasksCreated = 0;
      if (createTasks && failedItems.length > 0) {
        const dueBase = new Date(Date.now() + 2 * 86_400_000);
        await db.insert(tasks).values(
          failedItems.slice(0, 5).map((item) => ({
            organizationId: orgId,
            businessId: profile.businessId ?? null,
            assignedUserId: req.authUser!.id,
            title: `GBP Fix (${profile.businessName}): ${item.label}`,
            description: item.recommendation,
            priority: 'HIGH',
            status: 'TODO',
            dueAt: dueBase,
          })),
        );
        tasksCreated = Math.min(5, failedItems.length);
      }

      const [audit] = await db
        .insert(gbpAudits)
        .values({
          organizationId: orgId,
          gbpProfileId: profile.id,
          auditorUserId: req.authUser!.id,
          overallScore: evaluation.score,
          checklist: evaluation.checklist,
          summary: evaluation.summary,
          actionPlanTasksCreated: tasksCreated,
        })
        .returning();

      await db
        .update(gbpProfiles)
        .set({
          completenessScore: evaluation.score,
          lastAuditedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(gbpProfiles.id, profile.id));

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'gbp.audit_run',
        entityType: 'gbp_profile',
        entityId: String(profile.id),
        summary: `Ran GBP audit for "${profile.businessName}" — score ${evaluation.score}/100`,
      });

      res.status(201).json({ audit, evaluation, tasksCreated });
    } catch (err) {
      console.error('GBP audit failed:', err);
      res.status(500).json({ error: 'Could not run GBP audit.' });
    }
  },
);

router.delete(
  '/profiles/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('gbp', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid profile ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(gbpProfiles)
        .where(and(eq(gbpProfiles.id, id), eq(gbpProfiles.organizationId, req.activeOrg!.id)))
        .returning({ id: gbpProfiles.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'GBP profile not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete GBP profile failed:', err);
      res.status(500).json({ error: 'Could not delete GBP profile.' });
    }
  },
);

export default router;

import { and, asc, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { businesses, socialPosts } from '../db/schema.ts';
import { logActivity } from '../lib/tenant.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('social', 'read'));

const createPostSchema = z.object({
  businessId: z.number().int().positive().nullable().optional(),
  platform: z
    .enum(['GOOGLE_BUSINESS_PROFILE', 'FACEBOOK', 'INSTAGRAM', 'LINKEDIN'])
    .default('GOOGLE_BUSINESS_PROFILE'),
  title: z.string().trim().min(2).max(160),
  content: z.string().trim().min(5).max(3000),
  hashtags: z.string().trim().max(300).default(''),
  mediaNote: z.string().trim().max(300).default(''),
  status: z.enum(['DRAFT', 'SCHEDULED', 'PUBLISHED']).default('SCHEDULED'),
  scheduledFor: z.string().datetime().nullable().optional(),
});

const patchPostSchema = z.object({
  platform: z.enum(['GOOGLE_BUSINESS_PROFILE', 'FACEBOOK', 'INSTAGRAM', 'LINKEDIN']).optional(),
  title: z.string().trim().min(2).max(160).optional(),
  content: z.string().trim().min(5).max(3000).optional(),
  hashtags: z.string().trim().max(300).optional(),
  mediaNote: z.string().trim().max(300).optional(),
  status: z.enum(['DRAFT', 'SCHEDULED', 'PUBLISHED']).optional(),
  scheduledFor: z.string().datetime().nullable().optional(),
});

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  try {
    const [posts, orgBusinesses] = await Promise.all([
      db
        .select()
        .from(socialPosts)
        .where(eq(socialPosts.organizationId, orgId))
        .orderBy(desc(socialPosts.createdAt)),
      db
        .select({ id: businesses.id, name: businesses.name, industry: businesses.industry })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId))
        .orderBy(asc(businesses.name)),
    ]);

    const bizMap = new Map(orgBusinesses.map((b) => [b.id, b.name]));
    res.json({
      posts: posts.map((p) => ({
        ...p,
        businessName: p.businessId ? bizMap.get(p.businessId) ?? null : null,
      })),
      businesses: orgBusinesses,
      stats: {
        total: posts.length,
        scheduled: posts.filter((p) => p.status === 'SCHEDULED').length,
        published: posts.filter((p) => p.status === 'PUBLISHED').length,
        drafts: posts.filter((p) => p.status === 'DRAFT').length,
      },
    });
  } catch (err) {
    console.error('Failed to load social posts:', err);
    res.status(500).json({ error: 'Could not load social content calendar.' });
  }
});

router.post(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('social', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = createPostSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid social post.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const d = parsed.data;
    if (d.businessId) {
      const [biz] = await db
        .select({ id: businesses.id })
        .from(businesses)
        .where(and(eq(businesses.id, d.businessId), eq(businesses.organizationId, orgId)))
        .limit(1);
      if (!biz) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
    }

    try {
      const [created] = await db
        .insert(socialPosts)
        .values({
          organizationId: orgId,
          businessId: d.businessId ?? null,
          platform: d.platform,
          title: d.title,
          content: d.content,
          hashtags: d.hashtags,
          mediaNote: d.mediaNote,
          status: d.status,
          scheduledFor: d.scheduledFor ? new Date(d.scheduledFor) : null,
          publishedAt: d.status === 'PUBLISHED' ? new Date() : null,
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'social_post.created',
        entityType: 'social_post',
        entityId: String(created.id),
        summary: `Created ${created.platform} post "${created.title}" (${created.status})`,
      });

      res.status(201).json({ post: created });
    } catch (err) {
      console.error('Create social post failed:', err);
      res.status(500).json({ error: 'Could not create social post.' });
    }
  },
);

router.post(
  '/seed-templates',
  requireAuth,
  requireOrganization,
  requireModuleAccess('social', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    try {
      const existing = await db
        .select({ id: socialPosts.id })
        .from(socialPosts)
        .where(eq(socialPosts.organizationId, orgId))
        .limit(1);

      if (existing.length > 0) {
        res.json({ seeded: 0, message: 'Social calendar already has posts.' });
        return;
      }

      const [firstBiz] = await db
        .select({ id: businesses.id })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId))
        .limit(1);

      const now = Date.now();
      const templates = [
        {
          organizationId: orgId,
          businessId: firstBiz?.id ?? null,
          platform: 'GOOGLE_BUSINESS_PROFILE',
          title: 'Free Storm Damage Roof Inspection',
          content:
            'High winds or hail this week? Schedule a complimentary 15-point photo roof inspection with a written estimate before small shingle damage turns into a leak.',
          hashtags: '#LocalRoofing #RoofInspection #StormRepair',
          mediaNote: 'Before/after ridge cap installation photo',
          status: 'SCHEDULED',
          scheduledFor: new Date(now + 2 * 86_400_000),
        },
        {
          organizationId: orgId,
          businessId: firstBiz?.id ?? null,
          platform: 'FACEBOOK',
          title: 'Seasonal HVAC Tune-Up Checklist',
          content:
            'Beat peak utility bills with a 21-point AC & furnace efficiency check. Same-week appointments available with licensed local technicians.',
          hashtags: '#HVACMaintenance #LocalHVAC #HomeComfort',
          mediaNote: 'Technician servicing condenser unit',
          status: 'SCHEDULED',
          scheduledFor: new Date(now + 5 * 86_400_000),
        },
        {
          organizationId: orgId,
          businessId: firstBiz?.id ?? null,
          platform: 'INSTAGRAM',
          title: '5-Star Plumbing Customer Spotlight',
          content:
            'Another tankless water heater upgrade completed in under 4 hours with clean copper manifolds and a 10-year manufacturer warranty.',
          hashtags: '#LocalPlumber #TanklessWaterHeater #HomeUpgrade',
          mediaNote: 'Square carousel of clean copper piping',
          status: 'DRAFT',
          scheduledFor: null,
        },
        {
          organizationId: orgId,
          businessId: firstBiz?.id ?? null,
          platform: 'LINKEDIN',
          title: 'Electrical Panel Upgrade Safety Guide',
          content:
            'Adding an EV charger or upgrading an older 100A home panel? Learn what local building inspectors check first before permitting your upgrade.',
          hashtags: '#LicensedElectrician #EVCharger #PanelUpgrade',
          mediaNote: '200A breaker panel infographic',
          status: 'DRAFT',
          scheduledFor: null,
        },
      ];

      await db.insert(socialPosts).values(templates);
      res.status(201).json({ seeded: templates.length });
    } catch (err) {
      console.error('Seed social templates failed:', err);
      res.status(500).json({ error: 'Could not seed social calendar templates.' });
    }
  },
);

router.patch(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('social', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    const parsed = patchPostSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid post update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [existing] = await db
        .select()
        .from(socialPosts)
        .where(and(eq(socialPosts.id, id), eq(socialPosts.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Social post not found.' });
        return;
      }

      const d = parsed.data;
      const nextStatus = d.status ?? existing.status;
      const [updated] = await db
        .update(socialPosts)
        .set({
          platform: d.platform ?? existing.platform,
          title: d.title ?? existing.title,
          content: d.content ?? existing.content,
          hashtags: d.hashtags ?? existing.hashtags,
          mediaNote: d.mediaNote ?? existing.mediaNote,
          status: nextStatus,
          scheduledFor:
            d.scheduledFor === undefined
              ? existing.scheduledFor
              : d.scheduledFor
                ? new Date(d.scheduledFor)
                : null,
          publishedAt:
            nextStatus === 'PUBLISHED' ? existing.publishedAt ?? new Date() : existing.publishedAt,
          updatedAt: new Date(),
        })
        .where(and(eq(socialPosts.id, id), eq(socialPosts.organizationId, orgId)))
        .returning();

      res.json({ post: updated });
    } catch (err) {
      console.error('Update social post failed:', err);
      res.status(500).json({ error: 'Could not update social post.' });
    }
  },
);

router.delete(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('social', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid post ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(socialPosts)
        .where(and(eq(socialPosts.id, id), eq(socialPosts.organizationId, req.activeOrg!.id)))
        .returning({ id: socialPosts.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Social post not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete social post failed:', err);
      res.status(500).json({ error: 'Could not delete social post.' });
    }
  },
);

export default router;

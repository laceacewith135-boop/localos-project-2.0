import { and, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  businesses,
  contacts,
  emailSuppressions,
  reviewCampaigns,
  reviews,
} from '../db/schema.ts';
import { parseCsv, sanitizeExternalUrl } from '../lib/csv.ts';
import { dispatchEmailViaProvider } from '../lib/email-provider.ts';
import { generateReviewReplyDraft } from '../lib/gbp-audit.ts';
import { logActivity } from '../lib/tenant.ts';
import { parseOptionalDate, verifyOrgBusiness } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('reputation', 'read'));

const reviewSchema = z.object({
  businessId: z.number().int().positive().nullable().optional(),
  reviewerName: z.string().trim().min(1).max(120),
  rating: z.number().int().min(1).max(5).default(5),
  content: z.string().trim().max(4000).default(''),
  source: z.string().trim().max(60).default('Manual Import'),
  reviewUrl: z.string().trim().max(400).default(''),
  reviewedAt: z.string().optional(),
});

const reviewReplySchema = z.object({
  replyText: z.string().trim().max(4000).optional(),
  responseStatus: z.enum(['PENDING', 'DRAFTED', 'PUBLISHED']).optional(),
});

const campaignSchema = z.object({
  businessId: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(2).max(140),
  reviewLinkUrl: z.string().trim().max(400).default(''),
  messageTemplate: z.string().trim().min(5).max(4000),
});

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  try {
    const [reviewRows, campaignRows, orgBusinesses] = await Promise.all([
      db
        .select()
        .from(reviews)
        .where(eq(reviews.organizationId, orgId))
        .orderBy(desc(reviews.reviewedAt)),
      db
        .select()
        .from(reviewCampaigns)
        .where(eq(reviewCampaigns.organizationId, orgId))
        .orderBy(desc(reviewCampaigns.createdAt)),
      db
        .select({ id: businesses.id, name: businesses.name })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId)),
    ]);

    const bizMap = new Map(orgBusinesses.map((b) => [b.id, b.name]));
    const totalReviews = reviewRows.length;
    const averageRating =
      totalReviews > 0
        ? Number((reviewRows.reduce((s, r) => s + r.rating, 0) / totalReviews).toFixed(2))
        : 0;

    res.json({
      reviews: reviewRows.map((r) => ({
        ...r,
        businessName: r.businessId ? bizMap.get(r.businessId) ?? null : null,
      })),
      reviewCampaigns: campaignRows.map((c) => ({
        ...c,
        businessName: c.businessId ? bizMap.get(c.businessId) ?? null : null,
      })),
      businesses: orgBusinesses,
      metrics: {
        totalReviews,
        averageRating,
        pendingCount: reviewRows.filter((r) => r.responseStatus === 'PENDING').length,
        draftedCount: reviewRows.filter((r) => r.responseStatus === 'DRAFTED').length,
        publishedCount: reviewRows.filter((r) => r.responseStatus === 'PUBLISHED').length,
      },
      apiStatus: {
        connected: false,
        label: 'Live Google / Yelp Sync: Manual & CSV Mode',
        instructions:
          'Log reviews manually or import CSV exports today. Automatic two-way Google review reply publishing activates once GBP OAuth is connected.',
      },
    });
  } catch (err) {
    console.error('Failed to load reputation workspace:', err);
    res.status(500).json({ error: 'Failed to load reputation management.' });
  }
});

router.post(
  '/reviews',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reputation', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review data.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const reviewedParsed = parseOptionalDate(data.reviewedAt);
    if (!reviewedParsed.ok) {
      res.status(400).json({ error: reviewedParsed.error });
      return;
    }

    const safeUrl = data.reviewUrl ? sanitizeExternalUrl(data.reviewUrl) : '';

    if (data.businessId && !(await verifyOrgBusiness(orgId, data.businessId))) {
      res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
      return;
    }

    try {
      if (data.businessId && !(await verifyOrgBusiness(orgId, data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }

      const [created] = await db
        .insert(reviews)
        .values({
          organizationId: orgId,
          businessId: data.businessId ?? null,
          reviewerName: data.reviewerName,
          rating: data.rating,
          content: data.content,
          source: data.source,
          reviewUrl: safeUrl,
          reviewedAt: reviewedParsed.date ?? new Date(),
          responseStatus: 'PENDING',
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'review.logged',
        entityType: 'review',
        entityId: String(created.id),
        summary: `Logged ${created.rating}-star review from ${created.reviewerName}`,
      });

      res.status(201).json({ review: created });
    } catch (err) {
      console.error('Log review failed:', err);
      res.status(500).json({ error: 'Could not save review.' });
    }
  },
);

router.post(
  '/reviews/import-csv',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reputation', 'write'),
  async (req: AuthRequest, res) => {
    const csvText = typeof req.body?.['csvText'] === 'string' ? req.body['csvText'] : '';
    const businessIdRaw = req.body?.['businessId'];
    const businessId =
      typeof businessIdRaw === 'number' && Number.isInteger(businessIdRaw) && businessIdRaw > 0
        ? businessIdRaw
        : null;

    if (!csvText.trim()) {
      res.status(400).json({ error: 'CSV content is required.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      if (businessId && !(await verifyOrgBusiness(orgId, businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }

      const parsed = parseCsv(csvText);
      const validRows = parsed.rows
        .map((row) => {
          const name = (row['reviewerName'] || row['reviewer'] || row['author'] || '').trim();
          const rawRating = Number(row['rating'] || row['stars'] || 5);
          const rating = Number.isFinite(rawRating) ? Math.min(5, Math.max(1, Math.round(rawRating))) : 5;
          const content = (row['content'] || row['comment'] || row['review'] || '').trim();
          const source = (row['source'] || 'CSV Import').trim();
          const dateStr = row['reviewedAt'] || row['date'] || '';
          const parsedDate = dateStr ? new Date(dateStr) : new Date();
          return {
            name,
            rating,
            content,
            source,
            reviewedAt: Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate,
          };
        })
        .filter((r) => r.name.length > 0);

      if (validRows.length === 0) {
        res.status(400).json({ error: 'No valid review rows found (expected reviewerName/author column).' });
        return;
      }

      const inserted = await db
        .insert(reviews)
        .values(
          validRows.map((r) => ({
            organizationId: orgId,
            businessId,
            reviewerName: r.name,
            rating: r.rating,
            content: r.content,
            source: r.source,
            reviewedAt: r.reviewedAt,
            responseStatus: 'PENDING',
          })),
        )
        .returning();

      res.status(201).json({ importedCount: inserted.length });
    } catch (err) {
      console.error('Import reviews CSV failed:', err);
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse CSV.' });
    }
  },
);

router.post(
  '/reviews/:id/draft-reply',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reputation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid review ID.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [review] = await db
        .select()
        .from(reviews)
        .where(and(eq(reviews.id, id), eq(reviews.organizationId, orgId)))
        .limit(1);

      if (!review) {
        res.status(404).json({ error: 'Review not found.' });
        return;
      }

      let bizName = req.activeOrg!.name;
      if (review.businessId) {
        const [biz] = await db
          .select({ name: businesses.name })
          .from(businesses)
          .where(and(eq(businesses.id, review.businessId), eq(businesses.organizationId, orgId)))
          .limit(1);
        if (biz) bizName = biz.name;
      }

      const draft = generateReviewReplyDraft({
        reviewerName: review.reviewerName,
        rating: review.rating,
        content: review.content,
        businessName: bizName,
      });

      const [updated] = await db
        .update(reviews)
        .set({
          replyText: draft,
          responseStatus: 'DRAFTED',
        })
        .where(and(eq(reviews.id, id), eq(reviews.organizationId, orgId)))
        .returning();

      res.json({ review: updated });
    } catch (err) {
      console.error('Draft reply failed:', err);
      res.status(500).json({ error: 'Could not draft review reply.' });
    }
  },
);

router.patch(
  '/reviews/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reputation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid review ID.' });
      return;
    }

    const parsed = reviewReplySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid review reply update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      const [updated] = await db
        .update(reviews)
        .set({
          ...(data.replyText !== undefined ? { replyText: data.replyText } : {}),
          ...(data.responseStatus !== undefined ? { responseStatus: data.responseStatus } : {}),
          ...(data.responseStatus === 'PUBLISHED' ? { repliedAt: new Date() } : {}),
        })
        .where(and(eq(reviews.id, id), eq(reviews.organizationId, orgId)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Review not found.' });
        return;
      }

      res.json({ review: updated });
    } catch (err) {
      console.error('Update review reply failed:', err);
      res.status(500).json({ error: 'Could not update review reply.' });
    }
  },
);

router.delete(
  '/reviews/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reputation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid review ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(reviews)
        .where(and(eq(reviews.id, id), eq(reviews.organizationId, req.activeOrg!.id)))
        .returning({ id: reviews.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Review not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete review failed:', err);
      res.status(500).json({ error: 'Could not delete review.' });
    }
  },
);

router.post(
  '/campaigns',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reputation', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = campaignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const safeLink = data.reviewLinkUrl ? sanitizeExternalUrl(data.reviewLinkUrl) : '';

    try {
      const [created] = await db
        .insert(reviewCampaigns)
        .values({
          organizationId: orgId,
          businessId: data.businessId ?? null,
          name: data.name,
          reviewLinkUrl: safeLink,
          messageTemplate: data.messageTemplate,
        })
        .returning();

      res.status(201).json({ campaign: created });
    } catch (err) {
      console.error('Create review campaign failed:', err);
      res.status(500).json({ error: 'Could not create review campaign.' });
    }
  },
);

router.post(
  '/campaigns/:id/log-request',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reputation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    const contactId = Number(req.body?.['contactId']);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(contactId) || contactId <= 0) {
      res.status(400).json({ error: 'Valid campaign ID and contact ID are required.' });
      return;
    }

    const org = req.activeOrg!;
    try {
      const [[campaign], [contact]] = await Promise.all([
        db
          .select()
          .from(reviewCampaigns)
          .where(and(eq(reviewCampaigns.id, id), eq(reviewCampaigns.organizationId, org.id)))
          .limit(1),
        db
          .select()
          .from(contacts)
          .where(and(eq(contacts.id, contactId), eq(contacts.organizationId, org.id)))
          .limit(1),
      ]);

      if (!campaign || !contact) {
        res.status(404).json({ error: 'Review campaign or contact not found.' });
        return;
      }

      if (!contact.email || !contact.emailConsent) {
        res.status(400).json({ error: 'Contact has no email or opted out of email outreach.' });
        return;
      }

      const suppressed = await db
        .select({ id: emailSuppressions.id })
        .from(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.organizationId, org.id),
            eq(emailSuppressions.email, contact.email.toLowerCase()),
          ),
        )
        .limit(1);
      if (suppressed.length > 0) {
        res.status(400).json({ error: 'Contact email is on the suppression list.' });
        return;
      }

      const body = campaign.messageTemplate
        .replaceAll('{{first_name}}', contact.firstName)
        .replaceAll('{{review_link}}', campaign.reviewLinkUrl || '(review link not configured)');

      const dispatch = await dispatchEmailViaProvider({
        to: [contact.email],
        subject: `How did we do? — ${campaign.name}`,
        body,
        senderName: org.name,
        senderEmail: org.email || 'noreply@localhost',
      });

      const [updated] = await db
        .update(reviewCampaigns)
        .set({ requestsLogged: campaign.requestsLogged + 1 })
        .where(eq(reviewCampaigns.id, campaign.id))
        .returning();

      res.json({ campaign: updated, dispatch });
    } catch (err) {
      console.error('Log review request failed:', err);
      res.status(500).json({ error: 'Could not evaluate review request.' });
    }
  },
);

router.delete(
  '/campaigns/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('reputation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid campaign ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(reviewCampaigns)
        .where(and(eq(reviewCampaigns.id, id), eq(reviewCampaigns.organizationId, req.activeOrg!.id)))
        .returning({ id: reviewCampaigns.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Review campaign not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete review campaign failed:', err);
      res.status(500).json({ error: 'Could not delete review campaign.' });
    }
  },
);

export default router;

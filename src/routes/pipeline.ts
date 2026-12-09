import { and, asc, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { businesses, contacts, deals, pipelineStages, tasks } from '../db/schema.ts';
import { executeWorkflowsForEvent } from '../lib/automation.ts';
import { logActivity } from '../lib/tenant.ts';
import {
  getOrgUserMap,
  parseOptionalDate,
  verifyOrgBusiness,
  verifyOrgContact,
  verifyOrgMember,
} from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('pipeline', 'read'));

const dealSchema = z.object({
  title: z.string().trim().min(2).max(160),
  valueCents: z.number().int().min(0).max(100_000_000),
  probability: z.number().int().min(0).max(100).default(25),
  stageId: z.number().int().positive().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  businessId: z.number().int().positive().nullable().optional(),
  ownerId: z.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(4000).default(''),
  expectedCloseDate: z.string().nullable().optional(),
});

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const ownerFilter = req.query['ownerId'] ? Number(req.query['ownerId']) : null;
  const stageFilter = req.query['stageId'] ? Number(req.query['stageId']) : null;

  try {
    const [stages, allDeals, orgContacts, orgBusinesses, userMap] = await Promise.all([
      db
        .select()
        .from(pipelineStages)
        .where(eq(pipelineStages.organizationId, orgId))
        .orderBy(asc(pipelineStages.position)),
      db
        .select()
        .from(deals)
        .where(eq(deals.organizationId, orgId))
        .orderBy(desc(deals.createdAt)),
      db
        .select({
          id: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          businessName: contacts.businessName,
        })
        .from(contacts)
        .where(eq(contacts.organizationId, orgId)),
      db
        .select({ id: businesses.id, name: businesses.name, industry: businesses.industry })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId)),
      getOrgUserMap(orgId),
    ]);

    const filteredDeals = allDeals.filter((d) => {
      if (ownerFilter && d.ownerId !== ownerFilter) return false;
      if (stageFilter && d.stageId !== stageFilter) return false;
      return true;
    });

    const contactMap = new Map(orgContacts.map((c) => [c.id, c]));
    const businessMap = new Map(orgBusinesses.map((b) => [b.id, b]));

    const hydratedDeals = filteredDeals.map((d) => {
      const contact = d.contactId ? contactMap.get(d.contactId) : undefined;
      const business = d.businessId ? businessMap.get(d.businessId) : undefined;
      const ownerName = d.ownerId ? userMap.get(d.ownerId) ?? null : null;
      return {
        ...d,
        contactName: contact ? `${contact.firstName} ${contact.lastName}`.trim() : null,
        businessName: business?.name ?? contact?.businessName ?? null,
        ownerName,
      };
    });

    const openDeals = hydratedDeals.filter((d) => d.status === 'OPEN');
    const wonDeals = hydratedDeals.filter((d) => d.status === 'WON');
    const lostDeals = hydratedDeals.filter((d) => d.status === 'LOST');
    const closedCount = wonDeals.length + lostDeals.length;

    res.json({
      stages,
      deals: hydratedDeals,
      summary: {
        totalDeals: hydratedDeals.length,
        openValueCents: openDeals.reduce((sum, d) => sum + d.valueCents, 0),
        weightedValueCents: openDeals.reduce(
          (sum, d) => sum + Math.round((d.valueCents * d.probability) / 100),
          0,
        ),
        wonValueCents: wonDeals.reduce((sum, d) => sum + d.valueCents, 0),
        wonCount: wonDeals.length,
        lostCount: lostDeals.length,
        winRate: closedCount > 0 ? Math.round((wonDeals.length / closedCount) * 100) : 0,
      },
    });
  } catch (error) {
    console.error('Failed to load pipeline:', error);
    res.status(500).json({ error: 'Failed to load sales pipeline.' });
  }
});

router.post(
  '/deals',
  requireAuth,
  requireOrganization,
  requireModuleAccess('pipeline', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = dealSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deal details.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const closeDateParsed = parseOptionalDate(data.expectedCloseDate);
    if (!closeDateParsed.ok) {
      res.status(400).json({ error: closeDateParsed.error });
      return;
    }

    try {
      if (data.contactId && !(await verifyOrgContact(orgId, data.contactId))) {
        res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
        return;
      }
      if (data.businessId && !(await verifyOrgBusiness(orgId, data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
      if (data.ownerId && !(await verifyOrgMember(orgId, data.ownerId))) {
        res.status(400).json({ error: 'Selected owner does not belong to this workspace.' });
        return;
      }

      const stages = await db
        .select()
        .from(pipelineStages)
        .where(eq(pipelineStages.organizationId, orgId))
        .orderBy(asc(pipelineStages.position));

      const targetStage = data.stageId
        ? stages.find((s) => s.id === data.stageId)
        : stages[0];

      if (!targetStage) {
        res.status(400).json({ error: 'Invalid pipeline stage.' });
        return;
      }

      const status = targetStage.isWon ? 'WON' : targetStage.isLost ? 'LOST' : 'OPEN';

      const [created] = await db
        .insert(deals)
        .values({
          organizationId: orgId,
          title: data.title,
          valueCents: data.valueCents,
          probability: targetStage.isWon ? 100 : targetStage.isLost ? 0 : data.probability,
          stageId: targetStage.id,
          contactId: data.contactId ?? null,
          businessId: data.businessId ?? null,
          ownerId: data.ownerId ?? req.authUser!.id,
          notes: data.notes,
          status,
          expectedCloseDate: closeDateParsed.date,
          closedAt: status === 'OPEN' ? null : new Date(),
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'deal.created',
        entityType: 'deal',
        entityId: String(created.id),
        summary: `Created deal "${created.title}" ($${(created.valueCents / 100).toLocaleString()})`,
      });

      res.status(201).json({ deal: created });
    } catch (error) {
      console.error('Failed to create deal:', error);
      res.status(500).json({ error: 'Could not create deal.' });
    }
  },
);

router.patch(
  '/deals/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('pipeline', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid deal ID.' });
      return;
    }

    const parsed = dealSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deal update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const closeDateParsed =
      data.expectedCloseDate !== undefined ? parseOptionalDate(data.expectedCloseDate) : null;
    if (closeDateParsed && !closeDateParsed.ok) {
      res.status(400).json({ error: closeDateParsed.error });
      return;
    }

    try {
      const [existing] = await db
        .select()
        .from(deals)
        .where(and(eq(deals.id, id), eq(deals.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Deal not found.' });
        return;
      }

      if (data.contactId && !(await verifyOrgContact(orgId, data.contactId))) {
        res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
        return;
      }
      if (data.businessId && !(await verifyOrgBusiness(orgId, data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
      if (data.ownerId && !(await verifyOrgMember(orgId, data.ownerId))) {
        res.status(400).json({ error: 'Selected owner does not belong to this workspace.' });
        return;
      }

      let nextStatus = existing.status;
      let nextClosedAt = existing.closedAt;
      let nextProb = data.probability ?? existing.probability;
      let stageName = '';

      if (data.stageId !== undefined) {
        const [targetStage] = await db
          .select()
          .from(pipelineStages)
          .where(and(eq(pipelineStages.id, data.stageId), eq(pipelineStages.organizationId, orgId)))
          .limit(1);

        if (!targetStage) {
          res.status(400).json({ error: 'Stage does not belong to this workspace.' });
          return;
        }
        stageName = targetStage.name;
        if (targetStage.isWon) {
          nextStatus = 'WON';
          nextClosedAt = new Date();
          nextProb = 100;
        } else if (targetStage.isLost) {
          nextStatus = 'LOST';
          nextClosedAt = new Date();
          nextProb = 0;
        } else {
          nextStatus = 'OPEN';
          nextClosedAt = null;
        }
      }

      const [updated] = await db
        .update(deals)
        .set({
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.valueCents !== undefined ? { valueCents: data.valueCents } : {}),
          ...(data.stageId !== undefined ? { stageId: data.stageId } : {}),
          ...(data.contactId !== undefined ? { contactId: data.contactId } : {}),
          ...(data.businessId !== undefined ? { businessId: data.businessId } : {}),
          ...(data.ownerId !== undefined ? { ownerId: data.ownerId } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(closeDateParsed && closeDateParsed.ok
            ? { expectedCloseDate: closeDateParsed.date }
            : {}),
          probability: nextProb,
          status: nextStatus,
          closedAt: nextClosedAt,
        })
        .where(and(eq(deals.id, id), eq(deals.organizationId, orgId)))
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'deal.updated',
        entityType: 'deal',
        entityId: String(id),
        summary: stageName
          ? `Moved "${updated.title}" to ${stageName}`
          : `Updated deal "${updated.title}"`,
      });

      if (data.stageId !== undefined && data.stageId !== existing.stageId) {
        await executeWorkflowsForEvent({
          organizationId: orgId,
          triggerType: 'DEAL_STAGE_CHANGED',
          userId: req.authUser!.id,
          contactId: updated.contactId,
          businessId: updated.businessId,
          dealId: updated.id,
          stageName,
          metadata: { stageName, status: updated.status },
        });
        if (nextStatus === 'WON' && existing.status !== 'WON') {
          await executeWorkflowsForEvent({
            organizationId: orgId,
            triggerType: 'DEAL_WON',
            userId: req.authUser!.id,
            contactId: updated.contactId,
            businessId: updated.businessId,
            dealId: updated.id,
            stageName,
            metadata: { valueCents: updated.valueCents },
          });
        }
      }

      res.json({ deal: updated });
    } catch (error) {
      console.error('Failed to update deal:', error);
      res.status(500).json({ error: 'Could not update deal.' });
    }
  },
);

router.post(
  '/deals/:id/convert-client',
  requireAuth,
  requireOrganization,
  requireModuleAccess('pipeline', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid deal ID.' });
      return;
    }

    const orgId = req.activeOrg!.id;

    try {
      const [deal] = await db
        .select()
        .from(deals)
        .where(and(eq(deals.id, id), eq(deals.organizationId, orgId)))
        .limit(1);

      if (!deal) {
        res.status(404).json({ error: 'Deal not found.' });
        return;
      }

      if (deal.onboardedAt) {
        res.json({ ok: true, alreadyOnboarded: true, tasksCreated: 0 });
        return;
      }

      if (deal.businessId) {
        await db
          .update(businesses)
          .set({ status: 'ACTIVE_CLIENT' })
          .where(and(eq(businesses.id, deal.businessId), eq(businesses.organizationId, orgId)));
      }
      if (deal.contactId) {
        await db
          .update(contacts)
          .set({ status: 'ACTIVE_CLIENT' })
          .where(and(eq(contacts.id, deal.contactId), eq(contacts.organizationId, orgId)));
      }

      const now = new Date();
      const plusDays = (days: number) => new Date(now.getTime() + days * 86_400_000);

      const onboardingChecklist = [
        {
          title: `Kickoff & Intake Form — ${deal.title}`,
          priority: 'HIGH',
          dueAt: plusDays(1),
        },
        {
          title: `Audit Google Business Profile & Categories — ${deal.title}`,
          priority: 'HIGH',
          dueAt: plusDays(3),
        },
        {
          title: `Verify Tracking Phone & Lead Notification Routing — ${deal.title}`,
          priority: 'MEDIUM',
          dueAt: plusDays(5),
        },
        {
          title: `Configure Review Request Templates — ${deal.title}`,
          priority: 'MEDIUM',
          dueAt: plusDays(7),
        },
        {
          title: `Send 14-Day Launch Check-in Report — ${deal.title}`,
          priority: 'LOW',
          dueAt: plusDays(14),
        },
      ];

      await db.insert(tasks).values(
        onboardingChecklist.map((item) => ({
          organizationId: orgId,
          businessId: deal.businessId,
          contactId: deal.contactId,
          dealId: deal.id,
          assignedUserId: deal.ownerId ?? req.authUser!.id,
          title: item.title,
          description: 'Auto-created from Won Deal Client Onboarding workflow.',
          priority: item.priority,
          status: 'TODO',
          dueAt: item.dueAt,
        })),
      );

      await db
        .update(deals)
        .set({ onboardedAt: now })
        .where(and(eq(deals.id, id), eq(deals.organizationId, orgId)));

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'deal.converted_to_client',
        entityType: 'deal',
        entityId: String(id),
        summary: `Converted "${deal.title}" to active client and created ${onboardingChecklist.length} onboarding tasks`,
      });

      res.json({ ok: true, alreadyOnboarded: false, tasksCreated: onboardingChecklist.length });
    } catch (error) {
      console.error('Convert to client failed:', error);
      res.status(500).json({ error: 'Could not convert deal to client onboarding.' });
    }
  },
);

router.delete(
  '/deals/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('pipeline', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid deal ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(deals)
        .where(and(eq(deals.id, id), eq(deals.organizationId, req.activeOrg!.id)))
        .returning();

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Deal not found.' });
        return;
      }

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'deal.deleted',
        entityType: 'deal',
        entityId: String(id),
        summary: `Deleted deal "${deleted[0].title}"`,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Delete deal failed:', error);
      res.status(500).json({ error: 'Could not delete deal.' });
    }
  },
);

export default router;

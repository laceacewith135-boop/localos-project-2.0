import { and, asc, desc, eq, ilike } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { businesses, contacts, deals, tasks } from '../db/schema.ts';
import { logActivity } from '../lib/tenant.ts';
import {
  getOrgUserMap,
  parseOptionalDate,
  verifyOrgBusiness,
  verifyOrgContact,
  verifyOrgDeal,
  verifyOrgMember,
} from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('tasks', 'read'));

const taskSchema = z.object({
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().max(2000).default(''),
  notes: z.string().trim().max(2000).default(''),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  status: z.enum(['TODO', 'IN_PROGRESS', 'DONE']).default('TODO'),
  recurrence: z.enum(['NONE', 'WEEKLY', 'MONTHLY']).default('NONE'),
  dueAt: z.string().nullable().optional(),
  assignedUserId: z.number().int().positive().nullable().optional(),
  businessId: z.number().int().positive().nullable().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  dealId: z.number().int().positive().nullable().optional(),
});

const templateSchema = z.object({
  templateKey: z.enum(['gbp_local_seo', 'reputation_funnel']),
  businessId: z.number().int().positive().nullable().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  clientLabel: z.string().trim().min(1).max(120),
});

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const status = typeof req.query['status'] === 'string' ? req.query['status'].trim() : '';
  const priority = typeof req.query['priority'] === 'string' ? req.query['priority'].trim() : '';
  const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';

  try {
    const conditions = [eq(tasks.organizationId, orgId)];
    if (status) conditions.push(eq(tasks.status, status));
    if (priority) conditions.push(eq(tasks.priority, priority));
    if (q) conditions.push(ilike(tasks.title, `%${q}%`));

    const [rows, userMap, orgBusinesses, orgContacts, orgDeals] = await Promise.all([
      db
        .select()
        .from(tasks)
        .where(and(...conditions))
        .orderBy(asc(tasks.dueAt), desc(tasks.createdAt)),
      getOrgUserMap(orgId),
      db
        .select({ id: businesses.id, name: businesses.name })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId)),
      db
        .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
        .from(contacts)
        .where(eq(contacts.organizationId, orgId)),
      db
        .select({ id: deals.id, title: deals.title })
        .from(deals)
        .where(eq(deals.organizationId, orgId)),
    ]);

    const bizMap = new Map(orgBusinesses.map((b) => [b.id, b.name]));
    const contactMap = new Map(
      orgContacts.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()]),
    );
    const dealMap = new Map(orgDeals.map((d) => [d.id, d.title]));

    const now = new Date();
    const hydrated = rows.map((t) => ({
      ...t,
      assigneeName: t.assignedUserId ? userMap.get(t.assignedUserId) ?? null : null,
      businessName: t.businessId ? bizMap.get(t.businessId) ?? null : null,
      contactName: t.contactId ? contactMap.get(t.contactId) ?? null : null,
      dealTitle: t.dealId ? dealMap.get(t.dealId) ?? null : null,
      isOverdue: Boolean(t.dueAt && t.dueAt < now && t.status !== 'DONE'),
    }));

    res.json({ tasks: hydrated });
  } catch (error) {
    console.error('Failed to list tasks:', error);
    res.status(500).json({ error: 'Failed to load tasks.' });
  }
});

router.post(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('tasks', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = taskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task input.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const dueParsed = parseOptionalDate(data.dueAt);
    if (!dueParsed.ok) {
      res.status(400).json({ error: dueParsed.error });
      return;
    }

    try {
      if (data.assignedUserId && !(await verifyOrgMember(orgId, data.assignedUserId))) {
        res.status(400).json({ error: 'Selected assignee does not belong to this workspace.' });
        return;
      }
      if (data.businessId && !(await verifyOrgBusiness(orgId, data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
      if (data.contactId && !(await verifyOrgContact(orgId, data.contactId))) {
        res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
        return;
      }
      if (data.dealId && !(await verifyOrgDeal(orgId, data.dealId))) {
        res.status(400).json({ error: 'Selected deal does not belong to this workspace.' });
        return;
      }

      const [created] = await db
        .insert(tasks)
        .values({
          organizationId: orgId,
          title: data.title,
          description: data.description,
          notes: data.notes,
          priority: data.priority,
          status: data.status,
          recurrence: data.recurrence,
          dueAt: dueParsed.date,
          assignedUserId: data.assignedUserId ?? req.authUser!.id,
          businessId: data.businessId ?? null,
          contactId: data.contactId ?? null,
          dealId: data.dealId ?? null,
          completedAt: data.status === 'DONE' ? new Date() : null,
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'task.created',
        entityType: 'task',
        entityId: String(created.id),
        summary: `Created task "${created.title}" (${created.priority})`,
      });

      res.status(201).json({ task: created });
    } catch (error) {
      console.error('Create task failed:', error);
      res.status(500).json({ error: 'Could not create task.' });
    }
  },
);

router.patch(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('tasks', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid task ID.' });
      return;
    }

    const parsed = taskSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const dueParsed = data.dueAt !== undefined ? parseOptionalDate(data.dueAt) : null;
    if (dueParsed && !dueParsed.ok) {
      res.status(400).json({ error: dueParsed.error });
      return;
    }

    try {
      const [existing] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }

      if (data.assignedUserId && !(await verifyOrgMember(orgId, data.assignedUserId))) {
        res.status(400).json({ error: 'Selected assignee does not belong to this workspace.' });
        return;
      }
      if (data.businessId && !(await verifyOrgBusiness(orgId, data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
      if (data.contactId && !(await verifyOrgContact(orgId, data.contactId))) {
        res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
        return;
      }
      if (data.dealId && !(await verifyOrgDeal(orgId, data.dealId))) {
        res.status(400).json({ error: 'Selected deal does not belong to this workspace.' });
        return;
      }

      const [updated] = await db
        .update(tasks)
        .set({
          ...(data.title !== undefined ? { title: data.title } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(data.priority !== undefined ? { priority: data.priority } : {}),
          ...(data.status !== undefined
            ? {
                status: data.status,
                completedAt: data.status === 'DONE' ? new Date() : null,
              }
            : {}),
          ...(data.recurrence !== undefined ? { recurrence: data.recurrence } : {}),
          ...(dueParsed && dueParsed.ok ? { dueAt: dueParsed.date } : {}),
          ...(data.assignedUserId !== undefined ? { assignedUserId: data.assignedUserId } : {}),
          ...(data.businessId !== undefined ? { businessId: data.businessId } : {}),
          ...(data.contactId !== undefined ? { contactId: data.contactId } : {}),
          ...(data.dealId !== undefined ? { dealId: data.dealId } : {}),
        })
        .where(and(eq(tasks.id, id), eq(tasks.organizationId, orgId)))
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'task.updated',
        entityType: 'task',
        entityId: String(id),
        summary: `Updated task "${updated.title}" (${updated.status})`,
      });

      res.json({ task: updated });
    } catch (error) {
      console.error('Update task failed:', error);
      res.status(500).json({ error: 'Could not update task.' });
    }
  },
);

router.post(
  '/apply-template',
  requireAuth,
  requireOrganization,
  requireModuleAccess('tasks', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = templateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid template data.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const { templateKey, businessId, contactId, clientLabel } = parsed.data;
    const now = new Date();
    const plusDays = (d: number) => new Date(now.getTime() + d * 86_400_000);

    const items =
      templateKey === 'gbp_local_seo'
        ? [
            { title: `Collect GBP access & service areas — ${clientLabel}`, priority: 'HIGH', dueAt: plusDays(1) },
            { title: `Optimize primary & secondary GBP categories — ${clientLabel}`, priority: 'HIGH', dueAt: plusDays(3) },
            { title: `Audit NAP citations across top US directories — ${clientLabel}`, priority: 'MEDIUM', dueAt: plusDays(5) },
            { title: `Upload geo-relevant job-site photos (client approved) — ${clientLabel}`, priority: 'MEDIUM', dueAt: plusDays(7) },
            { title: `Schedule monthly GBP performance review — ${clientLabel}`, priority: 'LOW', dueAt: plusDays(30), recurrence: 'MONTHLY' },
          ]
        : [
            { title: `Configure review request email/SMS templates — ${clientLabel}`, priority: 'HIGH', dueAt: plusDays(2) },
            { title: `Import historical customer review baseline — ${clientLabel}`, priority: 'MEDIUM', dueAt: plusDays(4) },
            { title: `Publish lead-capture landing page draft — ${clientLabel}`, priority: 'HIGH', dueAt: plusDays(6) },
            { title: `Verify form submission CRM routing — ${clientLabel}`, priority: 'MEDIUM', dueAt: plusDays(7) },
          ];

    try {
      if (businessId && !(await verifyOrgBusiness(orgId, businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
      if (contactId && !(await verifyOrgContact(orgId, contactId))) {
        res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
        return;
      }

      const inserted = await db
        .insert(tasks)
        .values(
          items.map((item) => ({
            organizationId: orgId,
            businessId: businessId ?? null,
            contactId: contactId ?? null,
            assignedUserId: req.authUser!.id,
            title: item.title,
            description: `Created from ${templateKey} onboarding template.`,
            priority: item.priority,
            status: 'TODO',
            recurrence: item.recurrence ?? 'NONE',
            dueAt: item.dueAt,
          })),
        )
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'tasks.template_applied',
        entityType: 'task',
        summary: `Applied ${templateKey} onboarding template for ${clientLabel} (${inserted.length} tasks)`,
      });

      res.status(201).json({ tasksCreated: inserted.length, tasks: inserted });
    } catch (error) {
      console.error('Apply template failed:', error);
      res.status(500).json({ error: 'Could not apply onboarding template.' });
    }
  },
);

router.delete(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('tasks', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid task ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(tasks)
        .where(and(eq(tasks.id, id), eq(tasks.organizationId, req.activeOrg!.id)))
        .returning();

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'task.deleted',
        entityType: 'task',
        entityId: String(id),
        summary: `Deleted task "${deleted[0].title}"`,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Delete task failed:', error);
      res.status(500).json({ error: 'Could not delete task.' });
    }
  },
);

export default router;

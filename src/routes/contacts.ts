import { and, asc, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  activityLogs,
  businesses,
  contacts,
  conversations,
  deals,
  tasks,
} from '../db/schema.ts';
import { parseCsv, sanitizeExternalUrl, serializeCsv } from '../lib/csv.ts';
import { executeWorkflowsForEvent } from '../lib/automation.ts';
import { logActivity } from '../lib/tenant.ts';
import { verifyOrgMember } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('crm', 'read'));

const contactSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100).default(''),
  businessId: z.number().int().positive().nullable().optional(),
  businessName: z.string().trim().max(160).default(''),
  email: z.string().trim().max(254).default(''),
  phone: z.string().trim().max(40).default(''),
  website: z.string().trim().max(300).default(''),
  industry: z.string().trim().max(80).default('Roofing'),
  address: z.string().trim().max(200).default(''),
  city: z.string().trim().max(100).default(''),
  state: z.string().trim().max(60).default(''),
  zip: z.string().trim().max(20).default(''),
  country: z.string().trim().max(60).default('US'),
  leadSource: z.string().trim().max(80).default('Manual Entry'),
  status: z.enum(['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE']).default('NEW_LEAD'),
  notes: z.string().trim().max(4000).default(''),
  tags: z.array(z.string().trim().max(40)).max(20).default([]),
  customFields: z.record(z.string().max(60), z.string().max(300)).default({}),
  ownerId: z.number().int().positive().nullable().optional(),
  forceCreate: z.boolean().optional(),
});

const bulkSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(200),
  status: z.enum(['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE']).optional(),
  ownerId: z.number().int().positive().optional(),
  addTag: z.string().trim().min(1).max(40).optional(),
});

const importSchema = z.object({
  csvText: z.string().min(1).max(2_000_000),
});

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
  const status = typeof req.query['status'] === 'string' ? req.query['status'].trim() : '';
  const industry = typeof req.query['industry'] === 'string' ? req.query['industry'].trim() : '';
  const tag = typeof req.query['tag'] === 'string' ? req.query['tag'].trim() : '';
  const sort = typeof req.query['sort'] === 'string' ? req.query['sort'] : 'newest';
  const page = Math.max(1, Number(req.query['page'] || 1));
  const limit = Math.min(100, Math.max(5, Number(req.query['limit'] || 25)));

  try {
    const conditions = [eq(contacts.organizationId, orgId)];
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(contacts.firstName, pattern),
          ilike(contacts.lastName, pattern),
          ilike(contacts.businessName, pattern),
          ilike(contacts.email, pattern),
          ilike(contacts.phone, pattern),
          ilike(contacts.city, pattern),
        )!,
      );
    }
    if (status) conditions.push(eq(contacts.status, status));
    if (industry) conditions.push(eq(contacts.industry, industry));

    const orderExpr =
      sort === 'name'
        ? asc(contacts.firstName)
        : sort === 'oldest'
          ? asc(contacts.createdAt)
          : desc(contacts.createdAt);

    const allMatched = await db
      .select()
      .from(contacts)
      .where(and(...conditions))
      .orderBy(orderExpr);

    const tagFiltered = tag
      ? allMatched.filter((c) => c.tags.some((t) => t.toLowerCase() === tag.toLowerCase()))
      : allMatched;

    const total = tagFiltered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const items = tagFiltered.slice(offset, offset + limit);

    res.json({
      contacts: items,
      total,
      page,
      totalPages,
    });
  } catch (error) {
    console.error('Failed to list contacts:', error);
    res.status(500).json({ error: 'Failed to load contacts.' });
  }
});

router.get('/export/csv', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(contacts)
      .where(eq(contacts.organizationId, req.activeOrg!.id))
      .orderBy(desc(contacts.createdAt));

    const csv = serializeCsv(
      [
        'firstName',
        'lastName',
        'businessName',
        'email',
        'phone',
        'website',
        'industry',
        'address',
        'city',
        'state',
        'zip',
        'country',
        'leadSource',
        'status',
        'tags',
        'notes',
      ],
      rows.map((r) => ({ ...r, tags: r.tags.join('; ') })),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="contacts-export.csv"');
    res.send(csv);
  } catch (error) {
    console.error('Contact export failed:', error);
    res.status(500).json({ error: 'Could not export contacts CSV.' });
  }
});

router.get('/:id', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid contact ID.' });
    return;
  }

  const orgId = req.activeOrg!.id;
  try {
    const [contact] = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.id, id), eq(contacts.organizationId, orgId)))
      .limit(1);

    if (!contact) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }

    const [businessRow, linkedDeals, linkedTasks, linkedConvs, timeline] = await Promise.all([
      contact.businessId
        ? db
            .select()
            .from(businesses)
            .where(and(eq(businesses.id, contact.businessId), eq(businesses.organizationId, orgId)))
            .limit(1)
        : Promise.resolve([]),
      db
        .select()
        .from(deals)
        .where(and(eq(deals.organizationId, orgId), eq(deals.contactId, id)))
        .orderBy(desc(deals.createdAt)),
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.organizationId, orgId), eq(tasks.contactId, id)))
        .orderBy(desc(tasks.createdAt)),
      db
        .select()
        .from(conversations)
        .where(and(eq(conversations.organizationId, orgId), eq(conversations.contactId, id)))
        .orderBy(desc(conversations.lastMessageAt)),
      db
        .select()
        .from(activityLogs)
        .where(
          and(
            eq(activityLogs.organizationId, orgId),
            eq(activityLogs.entityType, 'contact'),
            eq(activityLogs.entityId, String(id)),
          ),
        )
        .orderBy(desc(activityLogs.createdAt))
        .limit(25),
    ]);

    res.json({
      contact,
      business: businessRow[0] ?? null,
      deals: linkedDeals,
      tasks: linkedTasks,
      conversations: linkedConvs,
      timeline,
    });
  } catch (error) {
    console.error('Failed to load contact detail:', error);
    res.status(500).json({ error: 'Failed to load contact details.' });
  }
});

router.post(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('crm', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid contact fields.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const normalizedEmail = data.email.trim().toLowerCase();
    const normalizedPhone = data.phone.trim();

    try {
      // Duplicate detection within organization
      if (!data.forceCreate && (normalizedEmail || normalizedPhone)) {
        const dupConds = [];
        if (normalizedEmail) dupConds.push(eq(contacts.email, normalizedEmail));
        if (normalizedPhone) dupConds.push(eq(contacts.phone, normalizedPhone));

        const duplicates = await db
          .select({
            id: contacts.id,
            firstName: contacts.firstName,
            lastName: contacts.lastName,
            email: contacts.email,
            phone: contacts.phone,
            businessName: contacts.businessName,
          })
          .from(contacts)
          .where(and(eq(contacts.organizationId, orgId), or(...dupConds)!))
          .limit(5);

        if (duplicates.length > 0) {
          res.status(409).json({
            error: 'Potential duplicate contact detected.',
            duplicates,
          });
          return;
        }
      }

      // Link or verify businessId belongs to organization
      let resolvedBusinessId: number | null = null;
      let resolvedBusinessName = data.businessName;

      if (data.businessId) {
        const [biz] = await db
          .select()
          .from(businesses)
          .where(and(eq(businesses.id, data.businessId), eq(businesses.organizationId, orgId)))
          .limit(1);
        if (!biz) {
          res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
          return;
        }
        resolvedBusinessId = biz.id;
        if (!resolvedBusinessName) resolvedBusinessName = biz.name;
      }

      if (data.ownerId && !(await verifyOrgMember(orgId, data.ownerId))) {
        res.status(400).json({ error: 'Selected owner does not belong to this workspace.' });
        return;
      }

      const [created] = await db
        .insert(contacts)
        .values({
          organizationId: orgId,
          businessId: resolvedBusinessId,
          ownerId: data.ownerId ?? req.authUser!.id,
          firstName: data.firstName,
          lastName: data.lastName,
          businessName: resolvedBusinessName,
          email: normalizedEmail,
          phone: normalizedPhone,
          website: data.website ? sanitizeExternalUrl(data.website) : '',
          industry: data.industry,
          address: data.address,
          city: data.city,
          state: data.state,
          zip: data.zip,
          country: data.country,
          leadSource: data.leadSource,
          status: data.status,
          notes: data.notes,
          tags: data.tags,
          customFields: data.customFields,
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'contact.created',
        entityType: 'contact',
        entityId: String(created.id),
        summary: `Created contact ${created.firstName} ${created.lastName}`.trim(),
      });

      await executeWorkflowsForEvent({
        organizationId: orgId,
        triggerType: 'CONTACT_CREATED',
        userId: req.authUser!.id,
        contactId: created.id,
        businessId: created.businessId,
        statusValue: created.status,
        metadata: { leadSource: created.leadSource },
      });

      res.status(201).json({ contact: created });
    } catch (error) {
      console.error('Failed to create contact:', error);
      res.status(500).json({ error: 'Could not create contact.' });
    }
  },
);

router.patch(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('crm', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid contact ID.' });
      return;
    }

    const parsed = contactSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid contact update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      const [existing] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, id), eq(contacts.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Contact not found.' });
        return;
      }

      let resolvedBusinessId = existing.businessId;
      if (data.businessId !== undefined) {
        if (data.businessId === null) {
          resolvedBusinessId = null;
        } else {
          const [biz] = await db
            .select({ id: businesses.id })
            .from(businesses)
            .where(and(eq(businesses.id, data.businessId), eq(businesses.organizationId, orgId)))
            .limit(1);
          if (!biz) {
            res.status(400).json({ error: 'Invalid business reference.' });
            return;
          }
          resolvedBusinessId = biz.id;
        }
      }

      if (data.ownerId && !(await verifyOrgMember(orgId, data.ownerId))) {
        res.status(400).json({ error: 'Selected owner does not belong to this workspace.' });
        return;
      }

      const [updated] = await db
        .update(contacts)
        .set({
          ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
          ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
          ...(data.businessName !== undefined ? { businessName: data.businessName } : {}),
          businessId: resolvedBusinessId,
          ...(data.email !== undefined ? { email: data.email.trim().toLowerCase() } : {}),
          ...(data.phone !== undefined ? { phone: data.phone.trim() } : {}),
          ...(data.website !== undefined
            ? { website: data.website ? sanitizeExternalUrl(data.website) : '' }
            : {}),
          ...(data.industry !== undefined ? { industry: data.industry } : {}),
          ...(data.address !== undefined ? { address: data.address } : {}),
          ...(data.city !== undefined ? { city: data.city } : {}),
          ...(data.state !== undefined ? { state: data.state } : {}),
          ...(data.zip !== undefined ? { zip: data.zip } : {}),
          ...(data.country !== undefined ? { country: data.country } : {}),
          ...(data.leadSource !== undefined ? { leadSource: data.leadSource } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(data.tags !== undefined ? { tags: data.tags } : {}),
          ...(data.customFields !== undefined ? { customFields: data.customFields } : {}),
          ...(data.ownerId !== undefined ? { ownerId: data.ownerId } : {}),
        })
        .where(and(eq(contacts.id, id), eq(contacts.organizationId, orgId)))
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'contact.updated',
        entityType: 'contact',
        entityId: String(id),
        summary: `Updated contact ${updated.firstName} ${updated.lastName}`.trim(),
      });

      if (data.status && data.status !== existing.status) {
        await executeWorkflowsForEvent({
          organizationId: orgId,
          triggerType: 'CONTACT_STATUS_CHANGED',
          userId: req.authUser!.id,
          contactId: updated.id,
          businessId: updated.businessId,
          statusValue: updated.status,
          metadata: { previousStatus: existing.status, newStatus: updated.status },
        });
      }

      res.json({ contact: updated });
    } catch (error) {
      console.error('Failed to update contact:', error);
      res.status(500).json({ error: 'Could not update contact.' });
    }
  },
);

router.post(
  '/bulk',
  requireAuth,
  requireOrganization,
  requireModuleAccess('crm', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = bulkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid bulk update payload.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const { ids, status, ownerId, addTag } = parsed.data;

    try {
      if (ownerId && !(await verifyOrgMember(orgId, ownerId))) {
        res.status(400).json({ error: 'Selected owner does not belong to this workspace.' });
        return;
      }

      if (status || ownerId !== undefined) {
        await db
          .update(contacts)
          .set({
            ...(status ? { status } : {}),
            ...(ownerId !== undefined ? { ownerId } : {}),
          })
          .where(and(eq(contacts.organizationId, orgId), inArray(contacts.id, ids)));
      }

      if (addTag) {
        const rows = await db
          .select({ id: contacts.id, tags: contacts.tags })
          .from(contacts)
          .where(and(eq(contacts.organizationId, orgId), inArray(contacts.id, ids)));
        for (const r of rows) {
          if (!r.tags.includes(addTag)) {
            await db
              .update(contacts)
              .set({ tags: [...r.tags, addTag] })
              .where(and(eq(contacts.id, r.id), eq(contacts.organizationId, orgId)));
          }
        }
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'contacts.bulk_updated',
        entityType: 'contact',
        summary: `Bulk updated ${ids.length} contacts`,
      });

      res.json({ updatedCount: ids.length });
    } catch (error) {
      console.error('Bulk contact update failed:', error);
      res.status(500).json({ error: 'Bulk update failed.' });
    }
  },
);

router.delete(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('crm', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid contact ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(contacts)
        .where(and(eq(contacts.id, id), eq(contacts.organizationId, req.activeOrg!.id)))
        .returning();

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Contact not found.' });
        return;
      }

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'contact.deleted',
        entityType: 'contact',
        entityId: String(id),
        summary: `Deleted contact ${deleted[0].firstName} ${deleted[0].lastName}`.trim(),
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Delete contact failed:', error);
      res.status(500).json({ error: 'Could not delete contact.' });
    }
  },
);

router.post(
  '/import',
  requireAuth,
  requireOrganization,
  requireModuleAccess('crm', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = importSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide CSV text to import.' });
      return;
    }

    try {
      const { rows } = parseCsv(parsed.data.csvText);
      if (rows.length === 0) {
        res.status(400).json({ error: 'CSV contains no data rows.' });
        return;
      }

      const orgId = req.activeOrg!.id;
      const existing = await db
        .select({ email: contacts.email, phone: contacts.phone })
        .from(contacts)
        .where(eq(contacts.organizationId, orgId));

      const seenEmails = new Set(existing.map((c) => c.email.toLowerCase()).filter(Boolean));
      const seenPhones = new Set(existing.map((c) => c.phone.trim()).filter(Boolean));

      let skippedDuplicates = 0;
      const toInsert: Array<typeof contacts.$inferInsert> = [];

      for (const r of rows) {
        const firstName = (r['firstName'] || r['first_name'] || r['First Name'] || r['Name'] || '').trim();
        if (!firstName) continue;
        const email = (r['email'] || r['Email'] || '').trim().toLowerCase();
        const phone = (r['phone'] || r['Phone'] || '').trim();

        if ((email && seenEmails.has(email)) || (phone && seenPhones.has(phone))) {
          skippedDuplicates++;
          continue;
        }
        if (email) seenEmails.add(email);
        if (phone) seenPhones.add(phone);

        toInsert.push({
          organizationId: orgId,
          ownerId: req.authUser!.id,
          firstName,
          lastName: (r['lastName'] || r['last_name'] || r['Last Name'] || '').trim(),
          businessName: (r['businessName'] || r['business_name'] || r['Business Name'] || r['Company'] || '').trim(),
          email,
          phone,
          website: sanitizeExternalUrl(r['website'] || r['Website'] || ''),
          industry: (r['industry'] || r['Industry'] || 'Roofing').trim() || 'Roofing',
          city: (r['city'] || r['City'] || '').trim(),
          state: (r['state'] || r['State'] || '').trim(),
          zip: (r['zip'] || r['ZIP'] || '').trim(),
          leadSource: 'CSV Import',
          status: 'NEW_LEAD',
          notes: (r['notes'] || r['Notes'] || '').trim(),
        });
      }

      if (toInsert.length > 0) {
        await db.insert(contacts).values(toInsert);
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'contacts.csv_imported',
        entityType: 'contact',
        summary: `Imported ${toInsert.length} contacts via CSV (${skippedDuplicates} duplicates skipped)`,
      });

      res.json({ imported: toInsert.length, skippedDuplicates });
    } catch (error) {
      console.error('Contact CSV import failed:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to parse contact CSV.',
      });
    }
  },
);

export default router;

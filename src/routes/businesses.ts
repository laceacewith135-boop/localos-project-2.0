import { and, desc, eq, ilike, ne, or } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { activityLogs, businesses, contacts, deals, tasks } from '../db/schema.ts';
import { parseCsv, sanitizeExternalUrl, serializeCsv } from '../lib/csv.ts';
import { logActivity } from '../lib/tenant.ts';
import { parseOptionalDate, verifyOrgMember } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('lead_finder', 'read'));

const businessSchema = z.object({
  name: z.string().trim().min(2).max(160),
  industry: z.string().trim().min(2).max(80).default('Roofing'),
  website: z.string().trim().max(300).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z.string().trim().max(254).default(''),
  gbpUrl: z.string().trim().max(400).default(''),
  address: z.string().trim().max(200).default(''),
  city: z.string().trim().max(100).default(''),
  state: z.string().trim().max(60).default(''),
  zip: z.string().trim().max(20).default(''),
  status: z.enum(['PROSPECT', 'ACTIVE_CLIENT', 'PAST_CLIENT']).default('PROSPECT'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  outreachStatus: z
    .enum(['NEW', 'RESEARCHED', 'CONTACTED', 'REPLIED', 'QUALIFIED', 'ARCHIVED'])
    .default('NEW'),
  leadSource: z.string().trim().max(80).default('Manual Entry'),
  auditNotes: z.string().trim().max(4000).default(''),
  notes: z.string().trim().max(4000).default(''),
  tags: z.array(z.string().trim().max(40)).max(20).default([]),
  ownerId: z.number().int().positive().nullable().optional(),
  followUpAt: z.string().nullable().optional(),
});

const importCsvSchema = z.object({
  csvText: z.string().min(1).max(2_000_000),
});

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
  const industry = typeof req.query['industry'] === 'string' ? req.query['industry'].trim() : '';
  const city = typeof req.query['city'] === 'string' ? req.query['city'].trim() : '';
  const state = typeof req.query['state'] === 'string' ? req.query['state'].trim() : '';
  const hasWebsite =
    typeof req.query['hasWebsite'] === 'string' ? req.query['hasWebsite'] : 'all';
  const status = typeof req.query['status'] === 'string' ? req.query['status'].trim() : '';
  const outreachStatus =
    typeof req.query['outreachStatus'] === 'string' ? req.query['outreachStatus'].trim() : '';

  try {
    const conditions = [eq(businesses.organizationId, orgId)];

    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(businesses.name, pattern),
          ilike(businesses.city, pattern),
          ilike(businesses.phone, pattern),
          ilike(businesses.email, pattern),
        )!,
      );
    }
    if (industry) conditions.push(eq(businesses.industry, industry));
    if (city) conditions.push(ilike(businesses.city, `%${city}%`));
    if (state) conditions.push(ilike(businesses.state, `%${state}%`));
    if (hasWebsite === 'yes') conditions.push(ne(businesses.website, ''));
    if (hasWebsite === 'no') conditions.push(eq(businesses.website, ''));
    if (status) conditions.push(eq(businesses.status, status));
    if (outreachStatus) conditions.push(eq(businesses.outreachStatus, outreachStatus));

    const [rows, orgContacts, orgDeals] = await Promise.all([
      db
        .select()
        .from(businesses)
        .where(and(...conditions))
        .orderBy(desc(businesses.createdAt)),
      db
        .select({ id: contacts.id, businessId: contacts.businessId })
        .from(contacts)
        .where(eq(contacts.organizationId, orgId)),
      db
        .select({ id: deals.id, businessId: deals.businessId, status: deals.status })
        .from(deals)
        .where(eq(deals.organizationId, orgId)),
    ]);

    const enriched = rows.map((b) => ({
      ...b,
      contactCount: orgContacts.filter((c) => c.businessId === b.id).length,
      openDealCount: orgDeals.filter((d) => d.businessId === b.id && d.status === 'OPEN').length,
    }));

    res.json({ businesses: enriched });
  } catch (error) {
    console.error('Failed to list businesses:', error);
    res.status(500).json({ error: 'Failed to load prospects and businesses.' });
  }
});

router.get('/export/csv', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(businesses)
      .where(eq(businesses.organizationId, req.activeOrg!.id))
      .orderBy(desc(businesses.createdAt));

    const csv = serializeCsv(
      [
        'name',
        'industry',
        'status',
        'outreachStatus',
        'priority',
        'phone',
        'email',
        'website',
        'gbpUrl',
        'city',
        'state',
        'zip',
        'leadSource',
        'auditNotes',
      ],
      rows.map((r) => ({ ...r })),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="prospects-export.csv"');
    res.send(csv);
  } catch (error) {
    console.error('Business CSV export failed:', error);
    res.status(500).json({ error: 'Could not export prospects CSV.' });
  }
});

router.get('/:id', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid business ID.' });
    return;
  }

  const orgId = req.activeOrg!.id;
  try {
    const [business] = await db
      .select()
      .from(businesses)
      .where(and(eq(businesses.id, id), eq(businesses.organizationId, orgId)))
      .limit(1);

    if (!business) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }

    const [linkedContacts, linkedDeals, linkedTasks, logs] = await Promise.all([
      db
        .select()
        .from(contacts)
        .where(and(eq(contacts.organizationId, orgId), eq(contacts.businessId, id)))
        .orderBy(desc(contacts.createdAt)),
      db
        .select()
        .from(deals)
        .where(and(eq(deals.organizationId, orgId), eq(deals.businessId, id)))
        .orderBy(desc(deals.createdAt)),
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.organizationId, orgId), eq(tasks.businessId, id)))
        .orderBy(desc(tasks.createdAt)),
      db
        .select()
        .from(activityLogs)
        .where(
          and(
            eq(activityLogs.organizationId, orgId),
            eq(activityLogs.entityType, 'business'),
            eq(activityLogs.entityId, String(id)),
          ),
        )
        .orderBy(desc(activityLogs.createdAt))
        .limit(20),
    ]);

    res.json({
      business,
      contacts: linkedContacts,
      deals: linkedDeals,
      tasks: linkedTasks,
      activityLogs: logs,
    });
  } catch (error) {
    console.error('Failed to load business detail:', error);
    res.status(500).json({ error: 'Failed to load prospect details.' });
  }
});

router.post(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('lead_finder', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = businessSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid business input.' });
      return;
    }

    const data = parsed.data;
    const followUpParsed = parseOptionalDate(data.followUpAt);
    if (!followUpParsed.ok) {
      res.status(400).json({ error: followUpParsed.error });
      return;
    }

    const orgId = req.activeOrg!.id;
    const safeWebsite = data.website ? sanitizeExternalUrl(data.website) : '';
    const safeGbp = data.gbpUrl ? sanitizeExternalUrl(data.gbpUrl) : '';

    try {
      if (data.ownerId && !(await verifyOrgMember(orgId, data.ownerId))) {
        res.status(400).json({ error: 'Selected owner does not belong to this workspace.' });
        return;
      }

      const [created] = await db
        .insert(businesses)
        .values({
          organizationId: orgId,
          ownerId: data.ownerId ?? req.authUser!.id,
          name: data.name,
          industry: data.industry,
          website: safeWebsite,
          phone: data.phone,
          email: data.email.toLowerCase(),
          gbpUrl: safeGbp,
          address: data.address,
          city: data.city,
          state: data.state,
          zip: data.zip,
          status: data.status,
          priority: data.priority,
          outreachStatus: data.outreachStatus,
          leadSource: data.leadSource,
          auditNotes: data.auditNotes,
          notes: data.notes,
          tags: data.tags,
          followUpAt: followUpParsed.date,
        })
        .returning();

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'business.created',
        entityType: 'business',
        entityId: String(created.id),
        summary: `Added prospect "${created.name}" (${created.industry})`,
      });

      res.status(201).json({ business: created });
    } catch (error) {
      console.error('Failed to create business:', error);
      res.status(500).json({ error: 'Could not create prospect.' });
    }
  },
);

router.patch(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('lead_finder', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid business ID.' });
      return;
    }

    const parsed = businessSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update input.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const followUpParsed =
      data.followUpAt !== undefined ? parseOptionalDate(data.followUpAt) : null;
    if (followUpParsed && !followUpParsed.ok) {
      res.status(400).json({ error: followUpParsed.error });
      return;
    }

    try {
      const [existing] = await db
        .select()
        .from(businesses)
        .where(and(eq(businesses.id, id), eq(businesses.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      if (data.ownerId && !(await verifyOrgMember(orgId, data.ownerId))) {
        res.status(400).json({ error: 'Selected owner does not belong to this workspace.' });
        return;
      }

      const [updated] = await db
        .update(businesses)
        .set({
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.industry !== undefined ? { industry: data.industry } : {}),
          ...(data.website !== undefined
            ? { website: data.website ? sanitizeExternalUrl(data.website) : '' }
            : {}),
          ...(data.gbpUrl !== undefined
            ? { gbpUrl: data.gbpUrl ? sanitizeExternalUrl(data.gbpUrl) : '' }
            : {}),
          ...(data.phone !== undefined ? { phone: data.phone } : {}),
          ...(data.email !== undefined ? { email: data.email.toLowerCase() } : {}),
          ...(data.address !== undefined ? { address: data.address } : {}),
          ...(data.city !== undefined ? { city: data.city } : {}),
          ...(data.state !== undefined ? { state: data.state } : {}),
          ...(data.zip !== undefined ? { zip: data.zip } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.priority !== undefined ? { priority: data.priority } : {}),
          ...(data.outreachStatus !== undefined ? { outreachStatus: data.outreachStatus } : {}),
          ...(data.leadSource !== undefined ? { leadSource: data.leadSource } : {}),
          ...(data.auditNotes !== undefined ? { auditNotes: data.auditNotes } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(data.tags !== undefined ? { tags: data.tags } : {}),
          ...(data.ownerId !== undefined ? { ownerId: data.ownerId } : {}),
          ...(followUpParsed && followUpParsed.ok ? { followUpAt: followUpParsed.date } : {}),
        })
        .where(and(eq(businesses.id, id), eq(businesses.organizationId, orgId)))
        .returning();

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'business.updated',
        entityType: 'business',
        entityId: String(id),
        summary: `Updated prospect "${updated.name}"`,
      });

      res.json({ business: updated });
    } catch (error) {
      console.error('Failed to update business:', error);
      res.status(500).json({ error: 'Could not update prospect.' });
    }
  },
);

router.delete(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('lead_finder', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid business ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(businesses)
        .where(and(eq(businesses.id, id), eq(businesses.organizationId, req.activeOrg!.id)))
        .returning();

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Business not found.' });
        return;
      }

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'business.deleted',
        entityType: 'business',
        entityId: String(id),
        summary: `Deleted prospect "${deleted[0].name}"`,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Failed to delete business:', error);
      res.status(500).json({ error: 'Could not delete prospect.' });
    }
  },
);

router.post(
  '/import',
  requireAuth,
  requireOrganization,
  requireModuleAccess('lead_finder', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = importCsvSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide valid CSV text.' });
      return;
    }

    try {
      const { rows } = parseCsv(parsed.data.csvText);
      if (rows.length === 0) {
        res.status(400).json({ error: 'No data rows found in CSV.' });
        return;
      }

      const orgId = req.activeOrg!.id;
      const existing = await db
        .select({
          name: businesses.name,
          city: businesses.city,
          phone: businesses.phone,
        })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId));

      const seenKeys = new Set(
        existing.map((b) => `${b.name.toLowerCase()}|${b.city.toLowerCase()}`),
      );

      let imported = 0;
      let skippedDuplicates = 0;
      const toInsert: Array<typeof businesses.$inferInsert> = [];

      for (const r of rows) {
        const name = (r['name'] || r['business_name'] || r['Business Name'] || r['Company'] || '').trim();
        if (!name) continue;
        const city = (r['city'] || r['City'] || '').trim();
        const key = `${name.toLowerCase()}|${city.toLowerCase()}`;
        if (seenKeys.has(key)) {
          skippedDuplicates++;
          continue;
        }
        seenKeys.add(key);

        toInsert.push({
          organizationId: orgId,
          ownerId: req.authUser!.id,
          name,
          industry: (r['industry'] || r['Industry'] || 'Roofing').trim() || 'Roofing',
          website: sanitizeExternalUrl(r['website'] || r['Website'] || ''),
          phone: (r['phone'] || r['Phone'] || '').trim(),
          email: (r['email'] || r['Email'] || '').trim().toLowerCase(),
          gbpUrl: sanitizeExternalUrl(r['gbpUrl'] || r['gbp_url'] || r['Google Maps URL'] || ''),
          address: (r['address'] || r['Address'] || '').trim(),
          city,
          state: (r['state'] || r['State'] || '').trim(),
          zip: (r['zip'] || r['ZIP'] || '').trim(),
          leadSource: 'CSV Import',
          status: 'PROSPECT',
          outreachStatus: 'NEW',
          priority: 'MEDIUM',
          auditNotes: (r['auditNotes'] || r['audit_notes'] || r['Notes'] || '').trim(),
        });
      }

      if (toInsert.length > 0) {
        await db.insert(businesses).values(toInsert);
        imported = toInsert.length;
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'businesses.csv_imported',
        entityType: 'business',
        summary: `Imported ${imported} prospects via CSV (${skippedDuplicates} duplicates skipped)`,
      });

      res.json({ imported, skippedDuplicates });
    } catch (error) {
      console.error('CSV business import failed:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to parse CSV import.',
      });
    }
  },
);

export default router;

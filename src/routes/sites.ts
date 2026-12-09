import { and, desc, eq, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  businesses,
  contacts,
  forms,
  formSubmissions,
  landingPages,
  notifications,
  organizations,
} from '../db/schema.ts';
import { executeWorkflowsForEvent } from '../lib/automation.ts';
import { canAccessModule, checkRateLimit } from '../lib/security.ts';
import { logActivity } from '../lib/tenant.ts';
import { verifyOrgBusiness, verifyOrgForm } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();

const fieldSchema = z.object({
  name: z.string().trim().min(1).max(60).regex(/^[a-zA-Z0-9_]+$/),
  label: z.string().trim().min(1).max(120),
  type: z.enum(['text', 'email', 'phone', 'textarea', 'select']),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().max(80)).max(20).optional(),
});

const formSchema = z.object({
  businessId: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(2).max(140),
  formType: z.enum(['LEAD_FORM', 'SURVEY']).default('LEAD_FORM'),
  description: z.string().trim().max(400).default(''),
  submitLabel: z.string().trim().min(1).max(60).default('Request Free Quote'),
  thankYouMessage: z
    .string()
    .trim()
    .min(2)
    .max(500)
    .default('Thank you! Our team received your request and will follow up shortly.'),
  fields: z.array(fieldSchema).min(1).max(20),
  isActive: z.boolean().default(true),
});

const sectionSchema = z.object({
  type: z.enum(['services', 'proof', 'faq', 'cta']),
  heading: z.string().trim().min(1).max(160),
  body: z.string().trim().max(2000).default(''),
  items: z.array(z.string().trim().max(200)).max(12).optional(),
});

const pageSchema = z.object({
  businessId: z.number().int().positive().nullable().optional(),
  formId: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(2).max(160),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug can only contain lowercase letters, numbers, and hyphens.'),
  industry: z.string().trim().max(80).default('Roofing'),
  headline: z.string().trim().min(2).max(200),
  subheadline: z.string().trim().max(500).default(''),
  ctaLabel: z.string().trim().min(1).max(80).default('Get Your Free Estimate'),
  phone: z.string().trim().max(40).default(''),
  sections: z.array(sectionSchema).max(10).default([]),
  status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
});

// Public endpoint: load published landing page + embedded active form
router.get('/public/pages/:orgSlug/:pageSlug', async (req, res) => {
  const orgSlug = String(req.params['orgSlug'] || '').trim();
  const pageSlug = String(req.params['pageSlug'] || '').trim();

  try {
    const [org] = await db
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.slug, orgSlug))
      .limit(1);

    if (!org) {
      res.status(404).json({ error: 'Page not found.' });
      return;
    }

    const [page] = await db
      .select()
      .from(landingPages)
      .where(
        and(
          eq(landingPages.organizationId, org.id),
          eq(landingPages.slug, pageSlug),
          eq(landingPages.status, 'PUBLISHED'),
        ),
      )
      .limit(1);

    if (!page) {
      res.status(404).json({ error: 'Published landing page not found.' });
      return;
    }

    await db
      .update(landingPages)
      .set({ viewsCount: sql`${landingPages.viewsCount} + 1` })
      .where(eq(landingPages.id, page.id));

    let embeddedForm: typeof forms.$inferSelect | null = null;
    if (page.formId) {
      const [formRow] = await db
        .select()
        .from(forms)
        .where(
          and(
            eq(forms.id, page.formId),
            eq(forms.organizationId, org.id),
            eq(forms.isActive, true),
          ),
        )
        .limit(1);
      embeddedForm = formRow ?? null;
    }

    res.json({ organizationName: org.name, page, form: embeddedForm });
  } catch (err) {
    console.error('Public landing page fetch failed:', err);
    res.status(500).json({ error: 'Could not load page.' });
  }
});

// Public endpoint: submit active form and create/link CRM lead
router.post('/public/forms/:formId/submit', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`public-form:${clientIp}`, 30, 60_000)) {
    res.status(429).json({ error: 'Too many submissions. Please try again shortly.' });
    return;
  }

  const formId = Number(req.params['formId']);
  if (!Number.isInteger(formId) || formId <= 0) {
    res.status(400).json({ error: 'Invalid form ID.' });
    return;
  }

  const rawAnswers = req.body?.['answers'];
  const sourceSlug = typeof req.body?.['sourceSlug'] === 'string' ? req.body['sourceSlug'].slice(0, 80) : '';
  if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
    res.status(400).json({ error: 'Form answers are required.' });
    return;
  }

  try {
    const [form] = await db.select().from(forms).where(eq(forms.id, formId)).limit(1);
    if (!form || !form.isActive) {
      res.status(404).json({ error: 'Active form not found.' });
      return;
    }

    const answers: Record<string, string> = {};
    for (const field of form.fields) {
      const val = String((rawAnswers as Record<string, unknown>)[field.name] ?? '').trim().slice(0, 2000);
      if (field.required && !val) {
        res.status(400).json({ error: `${field.label} is required.` });
        return;
      }
      answers[field.name] = val;
    }

    const fullName = answers['full_name'] || answers['name'] || answers['first_name'] || 'Website Lead';
    const parts = fullName.trim().split(/\s+/);
    const firstName = parts[0] || 'Website';
    const lastName = parts.slice(1).join(' ');
    const email = (answers['email'] || '').trim().toLowerCase();
    const phone = (answers['phone'] || '').trim();

    let contactId: number | null = null;
    if (form.formType === 'LEAD_FORM') {
      const [createdContact] = await db
        .insert(contacts)
        .values({
          organizationId: form.organizationId,
          businessId: form.businessId ?? null,
          firstName,
          lastName,
          email,
          phone,
          leadSource: sourceSlug ? `Page: ${sourceSlug}` : `Form: ${form.name}`,
          status: 'NEW_LEAD',
          notes: answers['notes'] || answers['project_details'] || '',
          tags: ['Web Form Lead'],
        })
        .returning();
      contactId = createdContact.id;
    }

    const [submission] = await db
      .insert(formSubmissions)
      .values({
        organizationId: form.organizationId,
        formId: form.id,
        contactId,
        submitterName: fullName,
        submitterEmail: email,
        submitterPhone: phone,
        answers,
        sourceSlug,
      })
      .returning();

    await db
      .update(forms)
      .set({ submissionCount: sql`${forms.submissionCount} + 1` })
      .where(eq(forms.id, form.id));

    await db.insert(notifications).values({
      organizationId: form.organizationId,
      title: `New ${form.formType === 'SURVEY' ? 'Survey Response' : 'Form Lead'}: ${form.name}`,
      body: `${fullName}${email ? ` (${email})` : ''} submitted ${form.name}.`,
      category: 'lead',
    });

    if (contactId) {
      await executeWorkflowsForEvent({
        organizationId: form.organizationId,
        triggerType: 'CONTACT_CREATED',
        contactId,
        businessId: form.businessId ?? null,
        statusValue: 'NEW_LEAD',
        metadata: { formName: form.name, sourceSlug },
      });
    }

    res.status(201).json({
      ok: true,
      submissionId: submission.id,
      contactId,
      thankYouMessage: form.thankYouMessage,
    });
  } catch (err) {
    console.error('Public form submission failed:', err);
    res.status(500).json({ error: 'Could not submit form.' });
  }
});

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const perms = req.effectivePermissions!;
  const canReadSites = canAccessModule(perms, 'websites', 'read');
  const canReadForms = canAccessModule(perms, 'forms', 'read');
  if (!canReadSites && !canReadForms) {
    res.status(403).json({ error: 'Websites and Forms modules are disabled or restricted.' });
    return;
  }

  try {
    const [pageRows, formRows, submissionRows, orgBusinesses] = await Promise.all([
      canReadSites
        ? db
            .select()
            .from(landingPages)
            .where(eq(landingPages.organizationId, orgId))
            .orderBy(desc(landingPages.updatedAt))
        : Promise.resolve([]),
      canReadForms
        ? db
            .select()
            .from(forms)
            .where(eq(forms.organizationId, orgId))
            .orderBy(desc(forms.updatedAt))
        : Promise.resolve([]),
      canReadForms
        ? db
            .select()
            .from(formSubmissions)
            .where(eq(formSubmissions.organizationId, orgId))
            .orderBy(desc(formSubmissions.createdAt))
            .limit(60)
        : Promise.resolve([]),
      db
        .select({ id: businesses.id, name: businesses.name, industry: businesses.industry })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId)),
    ]);

    const formMap = new Map(formRows.map((f) => [f.id, f.name]));

    res.json({
      pages: pageRows.map((p) => ({
        ...p,
        formName: p.formId ? formMap.get(p.formId) ?? null : null,
      })),
      forms: formRows,
      submissions: submissionRows.map((s) => ({
        ...s,
        formName: formMap.get(s.formId) ?? 'Form',
      })),
      businesses: orgBusinesses,
    });
  } catch (err) {
    console.error('Failed to load sites & forms:', err);
    res.status(500).json({ error: 'Failed to load websites and forms.' });
  }
});

router.post(
  '/forms',
  requireAuth,
  requireOrganization,
  requireModuleAccess('forms', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = formSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid form definition.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      if (parsed.data.businessId && !(await verifyOrgBusiness(orgId, parsed.data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }

      const [created] = await db
        .insert(forms)
        .values({
          organizationId: orgId,
          businessId: parsed.data.businessId ?? null,
          name: parsed.data.name,
          formType: parsed.data.formType,
          description: parsed.data.description,
          submitLabel: parsed.data.submitLabel,
          thankYouMessage: parsed.data.thankYouMessage,
          fields: parsed.data.fields,
          isActive: parsed.data.isActive,
        })
        .returning();

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'form.created',
        entityType: 'form',
        entityId: String(created.id),
        summary: `Created ${created.formType} "${created.name}"`,
      });

      res.status(201).json({ form: created });
    } catch (err) {
      console.error('Create form failed:', err);
      res.status(500).json({ error: 'Could not save form.' });
    }
  },
);

router.post(
  '/forms/seed-templates',
  requireAuth,
  requireOrganization,
  requireModuleAccess('forms', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    try {
      const inserted = await db
        .insert(forms)
        .values([
          {
            organizationId: orgId,
            name: 'Local Service Free Estimate Form',
            formType: 'LEAD_FORM',
            description: 'Captures homeowner name, email, phone, and service request.',
            submitLabel: 'Get My Free Estimate',
            thankYouMessage: 'Thanks! A local specialist will call within 15 minutes.',
            fields: [
              { name: 'full_name', label: 'Full Name', type: 'text', required: true },
              { name: 'phone', label: 'Phone Number', type: 'phone', required: true },
              { name: 'email', label: 'Email Address', type: 'email', required: true },
              {
                name: 'service_type',
                label: 'Service Needed',
                type: 'select',
                required: true,
                options: ['Inspection / Audit', 'Repair', 'Full Replacement', 'Maintenance Plan'],
              },
              { name: 'project_details', label: 'Project Notes', type: 'textarea', required: false },
            ],
          },
          {
            organizationId: orgId,
            name: 'Post-Service Customer Satisfaction Survey',
            formType: 'SURVEY',
            description: 'Collects service quality feedback before requesting a public review.',
            submitLabel: 'Submit Feedback',
            thankYouMessage: 'Thank you for rating our crew!',
            fields: [
              { name: 'full_name', label: 'Your Name', type: 'text', required: true },
              { name: 'email', label: 'Email', type: 'email', required: false },
              {
                name: 'satisfaction',
                label: 'Overall Experience',
                type: 'select',
                required: true,
                options: ['5 - Excellent', '4 - Good', '3 - Fair', '2 - Needs Work', '1 - Poor'],
              },
              { name: 'notes', label: 'Comments', type: 'textarea', required: false },
            ],
          },
        ])
        .returning();
      res.status(201).json({ forms: inserted });
    } catch (err) {
      console.error('Seed forms failed:', err);
      res.status(500).json({ error: 'Could not load starter forms.' });
    }
  },
);

router.patch(
  '/forms/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('forms', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid form ID.' });
      return;
    }

    const parsed = formSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid form update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      if (parsed.data.businessId && !(await verifyOrgBusiness(orgId, parsed.data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }

      const [updated] = await db
        .update(forms)
        .set({
          ...parsed.data,
          updatedAt: new Date(),
        })
        .where(and(eq(forms.id, id), eq(forms.organizationId, orgId)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Form not found.' });
        return;
      }
      res.json({ form: updated });
    } catch (err) {
      console.error('Update form failed:', err);
      res.status(500).json({ error: 'Could not update form.' });
    }
  },
);

router.delete(
  '/forms/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('forms', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid form ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(forms)
        .where(and(eq(forms.id, id), eq(forms.organizationId, req.activeOrg!.id)))
        .returning({ id: forms.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Form not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete form failed:', err);
      res.status(500).json({ error: 'Could not delete form.' });
    }
  },
);

router.post(
  '/pages',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = pageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid landing page.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      if (data.businessId && !(await verifyOrgBusiness(orgId, data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
      if (data.formId && !(await verifyOrgForm(orgId, data.formId))) {
        res.status(400).json({ error: 'Selected form does not belong to this workspace.' });
        return;
      }

      const [existingSlug] = await db
        .select({ id: landingPages.id })
        .from(landingPages)
        .where(and(eq(landingPages.organizationId, orgId), eq(landingPages.slug, data.slug)))
        .limit(1);

      if (existingSlug) {
        res.status(409).json({ error: `A landing page with slug "${data.slug}" already exists.` });
        return;
      }

      const [created] = await db
        .insert(landingPages)
        .values({
          organizationId: orgId,
          businessId: data.businessId ?? null,
          formId: data.formId ?? null,
          title: data.title,
          slug: data.slug,
          industry: data.industry,
          headline: data.headline,
          subheadline: data.subheadline,
          ctaLabel: data.ctaLabel,
          phone: data.phone,
          sections: data.sections,
          status: data.status,
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'landing_page.created',
        entityType: 'landing_page',
        entityId: String(created.id),
        summary: `Created landing page "${created.title}" (${created.status})`,
      });

      res.status(201).json({ page: created });
    } catch (err) {
      const pgCode = (err as { code?: string } | null)?.code;
      if (pgCode === '23505') {
        res.status(409).json({ error: `A landing page with slug "${data.slug}" already exists.` });
        return;
      }
      console.error('Create landing page failed:', err);
      res.status(500).json({ error: 'Could not save landing page.' });
    }
  },
);

router.post(
  '/pages/seed-templates',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    try {
      const orgForms = await db.select().from(forms).where(eq(forms.organizationId, orgId));
      const leadFormId = orgForms.find((f) => f.formType === 'LEAD_FORM')?.id ?? null;
      const suffix = Math.random().toString(36).slice(2, 6);

      const inserted = await db
        .insert(landingPages)
        .values([
          {
            organizationId: orgId,
            formId: leadFormId,
            title: 'Roofing Storm Inspection Funnel',
            slug: `roofing-storm-audit-${suffix}`,
            industry: 'Roofing',
            headline: 'Free 21-Point Storm Damage Roof Inspection in 24 Hours',
            subheadline:
              'Licensed, insured local roofing crew serving homeowners with photo documentation and transparent estimates.',
            ctaLabel: 'Book My Free Inspection',
            phone: '(512) 555-0142',
            status: 'PUBLISHED',
            sections: [
              {
                type: 'services',
                heading: 'What We Inspect',
                body: 'Every estimate includes drone & attic photo proof before any work begins.',
                items: [
                  'Hail & wind shingle bruising check',
                  'Flashing, ridge vent & chimney seal review',
                  'Insurance-ready repair vs replacement scope',
                ],
              },
              {
                type: 'proof',
                heading: 'Why Local Homeowners Choose Us',
                body: '4.9★ average rating across 180+ verified local projects with 10-year workmanship warranty.',
              },
            ],
          },
          {
            organizationId: orgId,
            formId: leadFormId,
            title: 'HVAC Seasonal Tune-Up Offer',
            slug: `hvac-tuneup-${suffix}`,
            industry: 'HVAC',
            headline: '$79 Same-Day AC & Furnace Safety Tune-Up',
            subheadline:
              'Avoid peak-season breakdowns with certified NATE technicians and upfront flat-rate pricing.',
            ctaLabel: 'Claim Tune-Up Slot',
            phone: '(720) 555-0194',
            status: 'PUBLISHED',
            sections: [
              {
                type: 'services',
                heading: 'Included in Your Tune-Up',
                body: 'Full cooling & heating efficiency check with zero surprise fees.',
                items: [
                  'Coil, blower & refrigerant pressure check',
                  'Thermostat calibration & airflow balancing',
                  'Written 12-month no-breakdown guarantee',
                ],
              },
            ],
          },
        ])
        .returning();

      res.status(201).json({ pages: inserted });
    } catch (err) {
      console.error('Seed landing pages failed:', err);
      res.status(500).json({ error: 'Could not load starter landing pages.' });
    }
  },
);

router.patch(
  '/pages/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid page ID.' });
      return;
    }

    const parsed = pageSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid page update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      if (parsed.data.businessId && !(await verifyOrgBusiness(orgId, parsed.data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
      if (parsed.data.formId && !(await verifyOrgForm(orgId, parsed.data.formId))) {
        res.status(400).json({ error: 'Selected form does not belong to this workspace.' });
        return;
      }

      if (parsed.data.slug) {
        const [dupSlug] = await db
          .select({ id: landingPages.id })
          .from(landingPages)
          .where(and(eq(landingPages.organizationId, orgId), eq(landingPages.slug, parsed.data.slug)))
          .limit(1);
        if (dupSlug && dupSlug.id !== id) {
          res.status(409).json({
            error: `A landing page with slug "${parsed.data.slug}" already exists.`,
          });
          return;
        }
      }

      const [updated] = await db
        .update(landingPages)
        .set({
          ...parsed.data,
          updatedAt: new Date(),
        })
        .where(and(eq(landingPages.id, id), eq(landingPages.organizationId, orgId)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Landing page not found.' });
        return;
      }
      res.json({ page: updated });
    } catch (err) {
      const pgCode = (err as { code?: string } | null)?.code;
      if (pgCode === '23505') {
        res.status(409).json({ error: 'Landing page slug already exists in this workspace.' });
        return;
      }
      console.error('Update landing page failed:', err);
      res.status(500).json({ error: 'Could not update landing page.' });
    }
  },
);

router.delete(
  '/pages/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid page ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(landingPages)
        .where(and(eq(landingPages.id, id), eq(landingPages.organizationId, req.activeOrg!.id)))
        .returning({ id: landingPages.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Landing page not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete landing page failed:', err);
      res.status(500).json({ error: 'Could not delete landing page.' });
    }
  },
);

export default router;

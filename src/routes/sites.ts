import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  appointments,
  businesses,
  calendarSettings,
  contacts,
  forms,
  formSubmissions,
  landingPages,
  notifications,
  organizations,
  websiteMedia,
  websitePages,
  websites,
} from '../db/schema.ts';
import {
  aiEditWebsitePageWithGemini,
  generateFullWebsiteFromConcept,
  proposeWebsiteConcepts,
} from '../lib/ai-website-studio.ts';
import { executeWorkflowsForEvent } from '../lib/automation.ts';
import {
  CURATED_STUDIO_PHOTOS,
  DESIGN_CONCEPT_PRESETS,
  slugifyStudioText,
  SUPPORTED_WEBSITE_INDUSTRIES,
} from '../lib/design-engine.ts';
import { canAccessModule, checkRateLimit } from '../lib/security.ts';
import { logActivity } from '../lib/tenant.ts';
import { verifyOrgBusiness, verifyOrgForm } from '../lib/validation.ts';
import {
  type LandingPageTheme,
  type LocalIndustry,
  generateLandingPageForNiche,
} from '../lib/landing-page-generator.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';
import type { DesignConceptId, PageType, WebsiteIndustry } from '../types/website-studio.ts';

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
  type: z.enum(['services', 'proof', 'faq', 'cta', 'features', 'steps', 'reviews', 'trust_bar']),
  heading: z.string().trim().min(1).max(160),
  body: z.string().trim().max(4000).default(''),
  items: z.array(z.string().trim().max(300)).max(20).optional(),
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
  headline: z.string().trim().min(2).max(250),
  subheadline: z.string().trim().max(1000).default(''),
  ctaLabel: z.string().trim().min(1).max(80).default('Get Your Free Estimate'),
  phone: z.string().trim().max(40).default(''),
  sections: z.array(sectionSchema).max(20).default([]),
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

router.post(
  '/pages/ai-generate',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    const body = req.body || {};
    const industry = (body.industry || 'Roofing') as LocalIndustry;
    const businessName = String(body.businessName || req.activeOrg!.name || 'Local Pros').trim();
    const city = String(body.city || req.activeOrg!.city || 'Austin, TX').trim();
    const offer = body.offer ? String(body.offer).trim() : undefined;
    const phone = body.phone ? String(body.phone).trim() : req.activeOrg!.phone || '';
    const theme = (body.theme || 'electric_cobalt') as LandingPageTheme;

    try {
      const generated = generateLandingPageForNiche({
        industry,
        businessName,
        city,
        offer,
        phone,
        theme,
      });

      // Find or create active lead form
      let formId = body.formId ? Number(body.formId) : null;
      if (!formId) {
        const orgForms = await db.select().from(forms).where(eq(forms.organizationId, orgId));
        formId = orgForms.find((f) => f.formType === 'LEAD_FORM')?.id ?? null;
        if (!formId) {
          const [newForm] = await db
            .insert(forms)
            .values({
              organizationId: orgId,
              name: `${businessName} Quote Request`,
              formType: 'LEAD_FORM',
              description: `Instant online estimate request for ${businessName}`,
              submitLabel: generated.ctaLabel,
              fields: [
                { name: 'full_name', label: 'Full Name', type: 'text', required: true },
                { name: 'phone', label: 'Phone Number', type: 'phone', required: true },
                { name: 'email', label: 'Email Address', type: 'email', required: false },
                { name: 'project_notes', label: 'Project Description / Address', type: 'textarea', required: false },
              ],
              isActive: true,
            })
            .returning();
          formId = newForm.id;
        }
      }

      // Generate unique slug
      const suffix = Math.random().toString(36).slice(2, 6);
      const uniqueSlug = `${generated.slug.slice(0, 40)}-${suffix}`;

      const [createdPage] = await db
        .insert(landingPages)
        .values({
          organizationId: orgId,
          businessId: body.businessId ? Number(body.businessId) : null,
          formId,
          title: generated.title,
          slug: uniqueSlug,
          industry: generated.industry,
          headline: generated.headline,
          subheadline: generated.subheadline,
          ctaLabel: generated.ctaLabel,
          phone: generated.phone,
          sections: generated.sections,
          status: 'PUBLISHED',
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'landing_page.ai_generated',
        entityType: 'landing_page',
        entityId: String(createdPage.id),
        summary: `AI designed high-converting ${industry} landing page "${createdPage.title}" with 7 conversion sections`,
      });

      res.status(201).json({ page: createdPage });
    } catch (err) {
      console.error('AI landing page generation failed:', err);
      res.status(500).json({ error: 'Could not generate landing page.' });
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

// ---------------------------------------------------------------------------
// AI WEBSITE STUDIO — Multi-Page Websites, Design Concepts, Media & SEO
// ---------------------------------------------------------------------------

const WEBSITE_INDUSTRY_ENUM = z.enum(SUPPORTED_WEBSITE_INDUSTRIES as [WebsiteIndustry, ...WebsiteIndustry[]]);
const DESIGN_CONCEPT_ENUM = z.enum(['luxury_editorial', 'modern_minimal', 'bold_conversion']);
const PAGE_TYPE_ENUM = z.enum([
  'HOME',
  'ABOUT',
  'SERVICES',
  'SERVICE_DETAIL',
  'PROJECTS',
  'TESTIMONIALS',
  'CONTACT',
  'FAQ',
  'BLOG',
  'CUSTOM',
]);

function isSafeMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('/src/assets/')) return true;
  if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed.length <= 2_200_000;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

router.get(
  '/websites',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'read'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    try {
      const [siteRows, pageRows, mediaRows, formRows, bizRows] = await Promise.all([
        db
          .select()
          .from(websites)
          .where(eq(websites.organizationId, orgId))
          .orderBy(desc(websites.updatedAt)),
        db
          .select()
          .from(websitePages)
          .where(eq(websitePages.organizationId, orgId))
          .orderBy(asc(websitePages.sortOrder), asc(websitePages.id)),
        db
          .select()
          .from(websiteMedia)
          .where(eq(websiteMedia.organizationId, orgId))
          .orderBy(desc(websiteMedia.createdAt)),
        db
          .select()
          .from(forms)
          .where(eq(forms.organizationId, orgId))
          .orderBy(desc(forms.updatedAt)),
        db
          .select({
            id: businesses.id,
            name: businesses.name,
            industry: businesses.industry,
            city: businesses.city,
            state: businesses.state,
            phone: businesses.phone,
            email: businesses.email,
            address: businesses.address,
          })
          .from(businesses)
          .where(eq(businesses.organizationId, orgId)),
      ]);

      const formMap = new Map(formRows.map((f) => [f.id, f.name]));

      res.json({
        websites: siteRows.map((site) => ({
          ...site,
          pages: pageRows
            .filter((p) => p.websiteId === site.id)
            .map((p) => ({
              ...p,
              formName: p.formId ? formMap.get(p.formId) ?? null : null,
            })),
        })),
        media: mediaRows,
        curatedPhotos: CURATED_STUDIO_PHOTOS,
        forms: formRows,
        businesses: bizRows,
      });
    } catch (err) {
      console.error('Failed to load Studio websites:', err);
      res.status(500).json({ error: 'Could not load Website Studio workspaces.' });
    }
  },
);

const proposeConceptsSchema = z.object({
  prompt: z.string().trim().min(4).max(1500),
  businessId: z.number().int().positive().nullable().optional(),
  industry: WEBSITE_INDUSTRY_ENUM.optional(),
  businessName: z.string().trim().max(140).optional(),
  city: z.string().trim().max(100).optional(),
});

router.post(
  '/websites/propose-concepts',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = proposeConceptsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Provide a website brief.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      if (parsed.data.businessId && !(await verifyOrgBusiness(orgId, parsed.data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }

      const result = await proposeWebsiteConcepts({
        orgId,
        businessId: parsed.data.businessId,
        prompt: parsed.data.prompt,
        industry: parsed.data.industry,
        businessName: parsed.data.businessName,
        city: parsed.data.city,
      });
      res.json(result);
    } catch (err) {
      console.error('Propose concepts failed:', err);
      const msg = err instanceof Error ? err.message : 'AI concept generation failed.';
      res.status(502).json({ error: msg });
    }
  },
);

const generateWebsiteSchema = z.object({
  prompt: z.string().trim().max(1500).optional(),
  businessId: z.number().int().positive().nullable().optional(),
  businessName: z.string().trim().min(2).max(160),
  city: z.string().trim().min(2).max(120).default('Austin, TX'),
  industry: WEBSITE_INDUSTRY_ENUM,
  designConcept: DESIGN_CONCEPT_ENUM.default('modern_minimal'),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().max(254).optional(),
  address: z.string().trim().max(240).optional(),
  whatsappNumber: z.string().trim().max(40).optional(),
  offer: z.string().trim().max(240).optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
  enhanceWithGemini: z.boolean().default(true),
});

router.post(
  '/websites/generate',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = generateWebsiteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid website request.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      if (parsed.data.businessId && !(await verifyOrgBusiness(orgId, parsed.data.businessId))) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }

      const created = await generateFullWebsiteFromConcept({
        orgId,
        ...parsed.data,
      });

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'website.studio_generated',
        entityType: 'website',
        entityId: String(created.website.id),
        summary: `Generated multi-page ${created.website.industry} website "${created.website.name}" (${DESIGN_CONCEPT_PRESETS[created.website.designConcept as DesignConceptId]?.label || created.website.designConcept})`,
      });

      res.status(201).json({
        website: {
          ...created.website,
          pages: created.pages,
        },
        formId: created.formId,
      });
    } catch (err) {
      console.error('Generate multi-page website failed:', err);
      const msg = err instanceof Error ? err.message : 'Could not generate website.';
      res.status(502).json({ error: msg });
    }
  },
);

router.post(
  '/websites/seed-benchmarks',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    try {
      const benchmarks: Array<{
        businessName: string;
        city: string;
        industry: WebsiteIndustry;
        designConcept: DesignConceptId;
        phone: string;
        email: string;
        address: string;
      }> = [
        {
          businessName: 'Lone Star Architectural Roofing',
          city: 'Austin, TX',
          industry: 'Roofing',
          designConcept: 'bold_conversion',
          phone: '(512) 555-0148',
          email: 'estimates@lonestarroofing.example',
          address: '4200 Barton Creek Blvd, Austin, TX',
        },
        {
          businessName: 'Alderwood Aesthetic & Family Dental',
          city: 'Scottsdale, AZ',
          industry: 'Dental',
          designConcept: 'modern_minimal',
          phone: '(480) 555-0183',
          email: 'care@alderwooddental.example',
          address: '7120 E Camelback Rd, Scottsdale, AZ',
        },
        {
          businessName: 'Harbor & Oak Design-Build Renovations',
          city: 'Denver, CO',
          industry: 'Home Renovation',
          designConcept: 'luxury_editorial',
          phone: '(303) 555-0192',
          email: 'studio@harborandoak.example',
          address: '2840 Blake St, Denver, CO',
        },
      ];

      const createdWebsites = [];
      for (const spec of benchmarks) {
        const resSite = await generateFullWebsiteFromConcept({
          orgId,
          businessName: spec.businessName,
          city: spec.city,
          industry: spec.industry,
          designConcept: spec.designConcept,
          phone: spec.phone,
          email: spec.email,
          address: spec.address,
          status: 'PUBLISHED',
          enhanceWithGemini: false,
        });
        createdWebsites.push({
          ...resSite.website,
          pages: resSite.pages,
        });
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'website.benchmarks_seeded',
        entityType: 'website',
        entityId: createdWebsites.map((w) => w.id).join(','),
        summary: 'Created 3 benchmark studio websites (Roofing, Dental, Home Renovation)',
      });

      res.status(201).json({ websites: createdWebsites });
    } catch (err) {
      console.error('Seed benchmark websites failed:', err);
      res.status(500).json({ error: 'Could not seed benchmark websites.' });
    }
  },
);

const updateWebsiteSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  designConcept: DESIGN_CONCEPT_ENUM.optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
  customDomain: z
    .string()
    .trim()
    .max(160)
    .refine(
      (v) => v === '' || /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(v),
      'Enter a valid domain such as www.yourbusiness.com',
    )
    .optional(),
  sslStatus: z.enum(['NONE', 'PENDING_DNS', 'ACTIVE']).optional(),
  designTokens: z.record(z.string(), z.unknown()).optional(),
  navigation: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(40),
        slug: z.string().trim().min(1).max(80),
        isCta: z.boolean().optional(),
      }),
    )
    .max(10)
    .optional(),
  footerConfig: z.record(z.string(), z.unknown()).optional(),
  seoDefaults: z.record(z.string(), z.unknown()).optional(),
});

router.patch(
  '/websites/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid website ID.' });
      return;
    }

    const parsed = updateWebsiteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid website update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [existing] = await db
        .select()
        .from(websites)
        .where(and(eq(websites.id, id), eq(websites.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Website not found.' });
        return;
      }

      if (parsed.data.slug && parsed.data.slug !== existing.slug) {
        const [dup] = await db
          .select({ id: websites.id })
          .from(websites)
          .where(and(eq(websites.organizationId, orgId), eq(websites.slug, parsed.data.slug)))
          .limit(1);
        if (dup) {
          res.status(409).json({ error: `Website slug "${parsed.data.slug}" is already taken.` });
          return;
        }
      }

      const nextCustomDomain =
        parsed.data.customDomain !== undefined ? parsed.data.customDomain.toLowerCase() : existing.customDomain;
      const nextSslStatus =
        parsed.data.sslStatus !== undefined
          ? parsed.data.sslStatus
          : parsed.data.customDomain !== undefined
            ? nextCustomDomain
              ? 'PENDING_DNS'
              : 'NONE'
            : existing.sslStatus;

      const nextStatus = parsed.data.status ?? existing.status;

      const [updated] = await db
        .update(websites)
        .set({
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.slug !== undefined ? { slug: parsed.data.slug } : {}),
          ...(parsed.data.designConcept !== undefined
            ? { designConcept: parsed.data.designConcept }
            : {}),
          status: nextStatus,
          customDomain: nextCustomDomain,
          sslStatus: nextSslStatus,
          ...(parsed.data.designTokens
            ? { designTokens: { ...existing.designTokens, ...(parsed.data.designTokens as Record<string, never>) } }
            : {}),
          ...(parsed.data.navigation !== undefined ? { navigation: parsed.data.navigation } : {}),
          ...(parsed.data.footerConfig
            ? { footerConfig: { ...existing.footerConfig, ...(parsed.data.footerConfig as Record<string, never>) } }
            : {}),
          ...(parsed.data.seoDefaults
            ? { seoDefaults: { ...existing.seoDefaults, ...(parsed.data.seoDefaults as Record<string, never>) } }
            : {}),
          ...(nextStatus === 'PUBLISHED' && !existing.publishedAt ? { publishedAt: new Date() } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(websites.id, id), eq(websites.organizationId, orgId)))
        .returning();

      if (parsed.data.status !== undefined) {
        await db
          .update(websitePages)
          .set({ status: parsed.data.status, updatedAt: new Date() })
          .where(and(eq(websitePages.websiteId, id), eq(websitePages.organizationId, orgId)));
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'website.updated',
        entityType: 'website',
        entityId: String(updated.id),
        summary: `Updated website "${updated.name}" (${updated.status})`,
      });

      const pages = await db
        .select()
        .from(websitePages)
        .where(and(eq(websitePages.websiteId, id), eq(websitePages.organizationId, orgId)))
        .orderBy(asc(websitePages.sortOrder), asc(websitePages.id));

      res.json({ website: { ...updated, pages } });
    } catch (err) {
      console.error('Update website failed:', err);
      res.status(500).json({ error: 'Could not update website.' });
    }
  },
);

router.delete(
  '/websites/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid website ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(websites)
        .where(and(eq(websites.id, id), eq(websites.organizationId, req.activeOrg!.id)))
        .returning({ id: websites.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Website not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete website failed:', err);
      res.status(500).json({ error: 'Could not delete website.' });
    }
  },
);

const createWebsitePageSchema = z.object({
  pageType: PAGE_TYPE_ENUM.default('CUSTOM'),
  title: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-]+$/),
  formId: z.number().int().positive().nullable().optional(),
});

router.post(
  '/websites/:id/pages',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const websiteId = Number(req.params['id']);
    const parsed = createWebsitePageSchema.safeParse(req.body);
    if (!Number.isInteger(websiteId) || websiteId <= 0 || !parsed.success) {
      res.status(400).json({ error: 'Invalid page details.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [site] = await db
        .select()
        .from(websites)
        .where(and(eq(websites.id, websiteId), eq(websites.organizationId, orgId)))
        .limit(1);

      if (!site) {
        res.status(404).json({ error: 'Website not found.' });
        return;
      }

      if (parsed.data.formId && !(await verifyOrgForm(orgId, parsed.data.formId))) {
        res.status(400).json({ error: 'Selected form does not belong to this workspace.' });
        return;
      }

      const existingPages = await db
        .select()
        .from(websitePages)
        .where(eq(websitePages.websiteId, websiteId));

      let slug = slugifyStudioText(parsed.data.slug) || `page-${existingPages.length + 1}`;
      if (existingPages.some((p) => p.slug === slug)) {
        slug = `${slug}-${existingPages.length + 1}`;
      }

      const defaultSections = [
        {
          id: `sec-hero-${Date.now().toString(36)}`,
          type: 'hero' as const,
          layout: 'centered_minimal' as const,
          eyebrow: site.name,
          heading: `${parsed.data.title} — ${site.industry}`,
          subheading: `Learn how ${site.name} delivers clear scopes and dependable results across ${site.seoDefaults.city || 'your area'}.`,
          ctaLabel: 'Request Estimate',
          ctaHref: '#quote-form',
          spacing: 'balanced' as const,
          tone: 'surface' as const,
        },
        ...(parsed.data.pageType === 'FAQ'
          ? [
              {
                id: `sec-faq-${Date.now().toString(36)}`,
                type: 'faq' as const,
                layout: 'centered_minimal' as const,
                eyebrow: 'Frequently Asked Questions',
                heading: `Questions About ${site.industry}`,
                faqs: [
                  {
                    question: 'How do estimates and project timelines work?',
                    answer: 'We inspect conditions on-site first and provide an itemized written scope with clear scheduling.',
                  },
                ],
                spacing: 'balanced' as const,
                tone: 'canvas' as const,
              },
            ]
          : []),
        {
          id: `sec-cta-${Date.now().toString(36)}`,
          type: 'lead_form' as const,
          layout: 'editorial_split' as const,
          eyebrow: 'Connect With Our Desk',
          heading: `Request an Estimate From ${site.name}`,
          showFormWidget: true,
          showBookingWidget: true,
          spacing: 'balanced' as const,
          tone: 'contrast' as const,
        },
      ];

      const [createdPage] = await db
        .insert(websitePages)
        .values({
          websiteId: site.id,
          organizationId: orgId,
          formId: parsed.data.formId ?? existingPages[0]?.formId ?? null,
          pageType: parsed.data.pageType as PageType,
          title: parsed.data.title,
          slug,
          isHomePage: false,
          sortOrder: existingPages.length,
          seo: {
            metaTitle: `${parsed.data.title} | ${site.name}`,
            metaDescription: `${parsed.data.title} for ${site.name} serving ${site.seoDefaults.city || 'your area'}.`,
            ogTitle: `${parsed.data.title} | ${site.name}`,
            ogDescription: `${parsed.data.title} — ${site.name}.`,
            canonicalPath: `/${slug}`,
            noIndex: false,
          },
          sections: defaultSections,
          status: site.status,
        })
        .returning();

      res.status(201).json({ page: createdPage });
    } catch (err) {
      console.error('Create website page failed:', err);
      res.status(500).json({ error: 'Could not add page.' });
    }
  },
);

const updateWebsitePageSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  sortOrder: z.number().int().min(0).max(100).optional(),
  formId: z.number().int().positive().nullable().optional(),
  status: z.enum(['DRAFT', 'PUBLISHED']).optional(),
  seo: z.record(z.string(), z.unknown()).optional(),
  sections: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
});

router.patch(
  '/websites/:id/pages/:pageId',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const websiteId = Number(req.params['id']);
    const pageId = Number(req.params['pageId']);
    const parsed = updateWebsitePageSchema.safeParse(req.body);
    if (!Number.isInteger(websiteId) || !Number.isInteger(pageId) || !parsed.success) {
      res.status(400).json({ error: 'Invalid page update payload.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [existing] = await db
        .select()
        .from(websitePages)
        .where(
          and(
            eq(websitePages.id, pageId),
            eq(websitePages.websiteId, websiteId),
            eq(websitePages.organizationId, orgId),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Page not found.' });
        return;
      }

      if (parsed.data.formId && !(await verifyOrgForm(orgId, parsed.data.formId))) {
        res.status(400).json({ error: 'Selected form does not belong to this workspace.' });
        return;
      }

      const [updated] = await db
        .update(websitePages)
        .set({
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.slug !== undefined ? { slug: parsed.data.slug } : {}),
          ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
          ...(parsed.data.formId !== undefined ? { formId: parsed.data.formId } : {}),
          ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
          ...(parsed.data.seo
            ? { seo: { ...existing.seo, ...(parsed.data.seo as Record<string, never>) } }
            : {}),
          ...(parsed.data.sections !== undefined
            ? { sections: parsed.data.sections as unknown as typeof existing.sections }
            : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(websitePages.id, pageId), eq(websitePages.organizationId, orgId)))
        .returning();

      res.json({ page: updated });
    } catch (err) {
      console.error('Update website page failed:', err);
      res.status(500).json({ error: 'Could not save page edits.' });
    }
  },
);

router.delete(
  '/websites/:id/pages/:pageId',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const websiteId = Number(req.params['id']);
    const pageId = Number(req.params['pageId']);
    if (!Number.isInteger(websiteId) || !Number.isInteger(pageId)) {
      res.status(400).json({ error: 'Invalid ID.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [target] = await db
        .select()
        .from(websitePages)
        .where(
          and(
            eq(websitePages.id, pageId),
            eq(websitePages.websiteId, websiteId),
            eq(websitePages.organizationId, orgId),
          ),
        )
        .limit(1);

      if (!target) {
        res.status(404).json({ error: 'Page not found.' });
        return;
      }
      if (target.isHomePage) {
        res.status(400).json({ error: 'The Home page cannot be deleted.' });
        return;
      }

      await db
        .delete(websitePages)
        .where(and(eq(websitePages.id, pageId), eq(websitePages.organizationId, orgId)));
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete website page failed:', err);
      res.status(500).json({ error: 'Could not delete page.' });
    }
  },
);

router.post(
  '/websites/:id/pages/:pageId/ai-edit',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const websiteId = Number(req.params['id']);
    const pageId = Number(req.params['pageId']);
    const instruction = String(req.body?.['instruction'] || '').trim();
    if (!Number.isInteger(websiteId) || !Number.isInteger(pageId) || instruction.length < 3) {
      res.status(400).json({ error: 'Provide an editing instruction (minimum 3 characters).' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [[site], [page]] = await Promise.all([
        db
          .select()
          .from(websites)
          .where(and(eq(websites.id, websiteId), eq(websites.organizationId, orgId)))
          .limit(1),
        db
          .select()
          .from(websitePages)
          .where(
            and(
              eq(websitePages.id, pageId),
              eq(websitePages.websiteId, websiteId),
              eq(websitePages.organizationId, orgId),
            ),
          )
          .limit(1),
      ]);

      if (!site || !page) {
        res.status(404).json({ error: 'Website or page not found.' });
        return;
      }

      const proposal = await aiEditWebsitePageWithGemini({
        website: site,
        page,
        instruction,
      });

      res.json(proposal);
    } catch (err) {
      console.error('AI Website Edit failed:', err);
      const msg = err instanceof Error ? err.message : 'AI edit failed.';
      res.status(502).json({ error: msg });
    }
  },
);

const createMediaSchema = z.object({
  websiteId: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(1).max(120),
  altText: z.string().trim().max(240).default(''),
  category: z.string().trim().max(60).default('Client Photo'),
  mimeType: z.string().trim().max(60).default('image/jpeg'),
  width: z.number().int().min(100).max(4096).default(1200),
  height: z.number().int().min(100).max(4096).default(800),
  aspectRatio: z.string().trim().max(20).default('16:9'),
  url: z.string().trim().min(5),
  sourceType: z.enum(['CURATED_STUDIO', 'CLIENT_UPLOAD', 'EXTERNAL_URL']).default('CLIENT_UPLOAD'),
});

router.get(
  '/media',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'read'),
  async (req: AuthRequest, res) => {
    try {
      const mediaRows = await db
        .select()
        .from(websiteMedia)
        .where(eq(websiteMedia.organizationId, req.activeOrg!.id))
        .orderBy(desc(websiteMedia.createdAt));
      res.json({ media: mediaRows, curatedPhotos: CURATED_STUDIO_PHOTOS });
    } catch (err) {
      console.error('Load media failed:', err);
      res.status(500).json({ error: 'Could not load media library.' });
    }
  },
);

router.post(
  '/media',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = createMediaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid media upload.' });
      return;
    }

    if (!isSafeMediaUrl(parsed.data.url)) {
      res.status(400).json({
        error:
          'Only optimized JPEG/PNG/WebP uploads (under 1.5MB) or valid https:// image URLs are accepted.',
      });
      return;
    }

    try {
      const [created] = await db
        .insert(websiteMedia)
        .values({
          organizationId: req.activeOrg!.id,
          websiteId: parsed.data.websiteId ?? null,
          title: parsed.data.title,
          altText: parsed.data.altText || parsed.data.title,
          category: parsed.data.category,
          mimeType: parsed.data.mimeType,
          width: parsed.data.width,
          height: parsed.data.height,
          aspectRatio: parsed.data.aspectRatio,
          url: parsed.data.url,
          sourceType: parsed.data.sourceType,
        })
        .returning();

      res.status(201).json({ media: created });
    } catch (err) {
      console.error('Upload media failed:', err);
      res.status(500).json({ error: 'Could not save image asset.' });
    }
  },
);

router.delete(
  '/media/:mediaId',
  requireAuth,
  requireOrganization,
  requireModuleAccess('websites', 'write'),
  async (req: AuthRequest, res) => {
    const mediaId = Number(req.params['mediaId']);
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      res.status(400).json({ error: 'Invalid media ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(websiteMedia)
        .where(
          and(eq(websiteMedia.id, mediaId), eq(websiteMedia.organizationId, req.activeOrg!.id)),
        )
        .returning({ id: websiteMedia.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete media failed:', err);
      res.status(500).json({ error: 'Could not delete media item.' });
    }
  },
);

// Public Multi-Page Website Payload + SEO + Live Calendar Availability
router.get('/public/websites/:orgSlug/:siteSlug', async (req, res) => {
  const orgSlug = String(req.params['orgSlug'] || '').trim();
  const siteSlug = String(req.params['siteSlug'] || '').trim();
  const requestedPageSlug = String(req.query['page'] || '').trim();

  try {
    const [org] = await db
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.slug, orgSlug))
      .limit(1);

    if (!org) {
      res.status(404).json({ error: 'Website not found.' });
      return;
    }

    const [site] = await db
      .select()
      .from(websites)
      .where(
        and(
          eq(websites.organizationId, org.id),
          eq(websites.slug, siteSlug),
          eq(websites.status, 'PUBLISHED'),
        ),
      )
      .limit(1);

    if (!site) {
      res.status(404).json({ error: 'Published website not found.' });
      return;
    }

    const pages = await db
      .select()
      .from(websitePages)
      .where(and(eq(websitePages.websiteId, site.id), eq(websitePages.organizationId, org.id)))
      .orderBy(asc(websitePages.sortOrder), asc(websitePages.id));

    const activePage =
      (requestedPageSlug
        ? pages.find((p) => p.slug === requestedPageSlug && p.status === 'PUBLISHED')
        : undefined) ||
      pages.find((p) => p.isHomePage && p.status === 'PUBLISHED') ||
      pages.find((p) => p.status === 'PUBLISHED');

    if (!activePage) {
      res.status(404).json({ error: 'No published page found.' });
      return;
    }

    await db
      .update(websitePages)
      .set({ viewsCount: sql`${websitePages.viewsCount} + 1` })
      .where(eq(websitePages.id, activePage.id));

    let embeddedForm: typeof forms.$inferSelect | null = null;
    if (activePage.formId) {
      const [formRow] = await db
        .select()
        .from(forms)
        .where(
          and(
            eq(forms.id, activePage.formId),
            eq(forms.organizationId, org.id),
            eq(forms.isActive, true),
          ),
        )
        .limit(1);
      embeddedForm = formRow ?? null;
    }

    // Compute next 6 available 30-minute slots cleanly from calendarSettings & appointments
    const [calSetting] = await db
      .select()
      .from(calendarSettings)
      .where(eq(calendarSettings.organizationId, org.id))
      .limit(1);

    const workingDays = calSetting?.workingDays || [1, 2, 3, 4, 5];
    const startHour = calSetting?.workingStartHour ?? 9;
    const endHour = calSetting?.workingEndHour ?? 17;
    const bufferMs = (calSetting?.bufferMinutes ?? 15) * 60_000;

    const existingAppts = await db
      .select({ startsAt: appointments.startsAt, endsAt: appointments.endsAt })
      .from(appointments)
      .where(and(eq(appointments.organizationId, org.id), ne(appointments.status, 'CANCELLED')));

    const openSlots: Array<{ startsAt: string; endsAt: string; label: string }> = [];
    const now = new Date();
    for (let dayOffset = 1; dayOffset <= 5 && openSlots.length < 6; dayOffset++) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset);
      if (!workingDays.includes(day.getDay())) continue;
      for (const hr of [startHour, Math.min(startHour + 2, endHour - 1), Math.min(startHour + 4, endHour - 1)]) {
        if (openSlots.length >= 6) break;
        const slotStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hr, 0, 0, 0);
        const slotEnd = new Date(slotStart.getTime() + 30 * 60_000);
        const conflict = existingAppts.some(
          (a) =>
            slotStart.getTime() < a.endsAt.getTime() + bufferMs &&
            slotEnd.getTime() + bufferMs > a.startsAt.getTime(),
        );
        if (!conflict) {
          openSlots.push({
            startsAt: slotStart.toISOString(),
            endsAt: slotEnd.toISOString(),
            label: slotStart.toLocaleString('en-US', {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            }),
          });
        }
      }
    }

    res.json({
      organizationName: org.name,
      orgSlug: org.slug,
      website: site,
      pages: pages
        .filter((p) => p.status === 'PUBLISHED')
        .map((p) => ({
          id: p.id,
          pageType: p.pageType,
          title: p.title,
          slug: p.slug,
          isHomePage: p.isHomePage,
          seo: p.seo,
        })),
      activePage,
      form: embeddedForm,
      openSlots,
    });
  } catch (err) {
    console.error('Public website fetch failed:', err);
    res.status(500).json({ error: 'Could not load website.' });
  }
});

// Public endpoint: visitor books an appointment directly from Website Studio site
const publicBookSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(5).max(40),
  startsAt: z.string().trim().min(4),
  appointmentType: z.string().trim().max(80).default('Website Consultation'),
  notes: z.string().trim().max(1000).default(''),
  pageSlug: z.string().trim().max(80).optional(),
});

router.post('/public/websites/:orgSlug/:siteSlug/book', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`public-book:${clientIp}`, 20, 60_000)) {
    res.status(429).json({ error: 'Too many booking attempts. Please wait a moment.' });
    return;
  }

  const parsed = publicBookSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Complete name, valid email, phone, and time slot.' });
    return;
  }

  const orgSlug = String(req.params['orgSlug'] || '').trim();
  const siteSlug = String(req.params['siteSlug'] || '').trim();

  try {
    const [org] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, orgSlug))
      .limit(1);

    if (!org) {
      res.status(404).json({ error: 'Website not found.' });
      return;
    }

    const [site] = await db
      .select()
      .from(websites)
      .where(
        and(
          eq(websites.organizationId, org.id),
          eq(websites.slug, siteSlug),
          eq(websites.status, 'PUBLISHED'),
        ),
      )
      .limit(1);

    if (!site) {
      res.status(404).json({ error: 'Published website not found.' });
      return;
    }

    const startsAt = new Date(parsed.data.startsAt);
    if (Number.isNaN(startsAt.getTime())) {
      res.status(400).json({ error: 'Invalid appointment slot.' });
      return;
    }
    const endsAt = new Date(startsAt.getTime() + 30 * 60_000);

    const parts = parsed.data.fullName.trim().split(/\s+/);
    const [contact] = await db
      .insert(contacts)
      .values({
        organizationId: org.id,
        businessId: site.businessId ?? null,
        firstName: parts[0] || 'Website',
        lastName: parts.slice(1).join(' '),
        email: parsed.data.email.toLowerCase(),
        phone: parsed.data.phone,
        industry: site.industry,
        leadSource: `Website Booking: ${site.name}`,
        status: 'QUALIFIED',
        notes: parsed.data.notes,
        tags: ['Website Booking'],
      })
      .returning();

    const [appt] = await db
      .insert(appointments)
      .values({
        organizationId: org.id,
        contactId: contact.id,
        title: `${parsed.data.appointmentType} — ${parsed.data.fullName}`,
        appointmentType: parsed.data.appointmentType,
        startsAt,
        endsAt,
        status: 'SCHEDULED',
        notes: parsed.data.notes || `Booked via ${site.name} (${parsed.data.pageSlug || 'home'})`,
      })
      .returning();

    await db.insert(notifications).values({
      organizationId: org.id,
      title: `New Website Booking: ${parsed.data.fullName}`,
      body: `${site.name} — ${startsAt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}`,
      category: 'calendar',
    });

    await executeWorkflowsForEvent({
      organizationId: org.id,
      triggerType: 'APPOINTMENT_BOOKED',
      contactId: contact.id,
      businessId: site.businessId ?? null,
      metadata: { appointmentId: appt.id, websiteId: site.id },
    });

    res.status(201).json({
      ok: true,
      appointmentId: appt.id,
      contactId: contact.id,
      message: `Confirmed! We reserved ${startsAt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} and notified ${site.name}.`,
    });
  } catch (err) {
    console.error('Public website booking failed:', err);
    res.status(500).json({ error: 'Could not complete appointment booking.' });
  }
});

router.get('/public/websites/:orgSlug/:siteSlug/sitemap.xml', async (req, res) => {
  const orgSlug = String(req.params['orgSlug'] || '').trim();
  const siteSlug = String(req.params['siteSlug'] || '').trim();

  try {
    const [org] = await db
      .select({ id: organizations.id, slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.slug, orgSlug))
      .limit(1);

    if (!org) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }

    const [site] = await db
      .select()
      .from(websites)
      .where(
        and(
          eq(websites.organizationId, org.id),
          eq(websites.slug, siteSlug),
          eq(websites.status, 'PUBLISHED'),
        ),
      )
      .limit(1);

    if (!site) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }

    const pages = await db
      .select()
      .from(websitePages)
      .where(
        and(
          eq(websitePages.websiteId, site.id),
          eq(websitePages.organizationId, org.id),
          eq(websitePages.status, 'PUBLISHED'),
        ),
      )
      .orderBy(asc(websitePages.sortOrder));

    const protocol = req.protocol || 'https';
    const host = site.customDomain || req.get('host') || 'localhost:3000';
    const baseUrl = site.customDomain
      ? `https://${site.customDomain}`
      : `${protocol}://${host}/site/${org.slug}/${site.slug}`;

    const escapeXml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const urlsXml = pages
      .filter((p) => !p.seo?.noIndex)
      .map((p) => {
        const loc = p.isHomePage ? baseUrl : `${baseUrl}/${p.slug}`;
        const lastmod = p.updatedAt.toISOString().split('T')[0];
        return `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${p.isHomePage ? '1.0' : '0.8'}</priority>\n  </url>`;
      })
      .join('\n');

    res
      .type('application/xml')
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urlsXml}\n</urlset>`,
      );
  } catch (err) {
    console.error('Sitemap generation failed:', err);
    res.status(500).type('text/plain').send('Error generating sitemap');
  }
});

export default router;


import { and, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  campaigns,
  contacts,
  emailSuppressions,
  emailTemplates,
  integrations,
} from '../db/schema.ts';
import {
  appendCanSpamFooter,
  dispatchEmailViaProvider,
  filterEligibleRecipients,
  getConfiguredEmailProviderStatus,
} from '../lib/email-provider.ts';
import { logActivity } from '../lib/tenant.ts';
import { parseOptionalDate, verifyOrgEmailTemplate } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('email_marketing', 'read'));

const templateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  subject: z.string().trim().min(2).max(200),
  body: z.string().trim().min(5).max(12000),
  category: z.string().trim().max(60).default('Outreach'),
});

const campaignSchema = z.object({
  name: z.string().trim().min(2).max(160),
  subject: z.string().trim().min(2).max(200),
  senderName: z.string().trim().max(120).default(''),
  senderEmail: z.string().trim().max(254).default(''),
  body: z.string().trim().min(5).max(15000),
  templateId: z.number().int().positive().nullable().optional(),
  audienceStatus: z.string().trim().max(40).default('ALL'),
  audienceIndustry: z.string().trim().max(80).default('ALL'),
  scheduledFor: z.string().nullable().optional(),
});

const suppressionSchema = z.object({
  email: z.string().trim().email().max(254),
  reason: z.enum(['UNSUBSCRIBED', 'BOUNCED', 'MANUAL']).default('UNSUBSCRIBED'),
});

async function getOrgConnectedGmailEmail(orgId: number): Promise<string | null> {
  const rows = await db
    .select({ status: integrations.status, config: integrations.config })
    .from(integrations)
    .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'email_smtp')))
    .limit(1);
  if (rows.length === 0 || rows[0].status !== 'CONNECTED') return null;
  const email = rows[0].config['connectedEmail'];
  return typeof email === 'string' && email.trim() ? email.trim() : null;
}

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const gmailToken = req.header('x-gmail-access-token')?.trim() || '';
  try {
    const [campaignRows, templateRows, suppressionRows, gmailEmail] = await Promise.all([
      db
        .select()
        .from(campaigns)
        .where(eq(campaigns.organizationId, orgId))
        .orderBy(desc(campaigns.createdAt)),
      db
        .select()
        .from(emailTemplates)
        .where(eq(emailTemplates.organizationId, orgId))
        .orderBy(desc(emailTemplates.updatedAt)),
      db
        .select()
        .from(emailSuppressions)
        .where(eq(emailSuppressions.organizationId, orgId))
        .orderBy(desc(emailSuppressions.createdAt)),
      getOrgConnectedGmailEmail(orgId),
    ]);

    res.json({
      campaigns: campaignRows,
      templates: templateRows,
      suppressions: suppressionRows,
      providerStatus: getConfiguredEmailProviderStatus({
        gmailEmail,
        hasGmailToken: Boolean(gmailToken),
      }),
    });
  } catch (error) {
    console.error('Failed to load email marketing workspace:', error);
    res.status(500).json({ error: 'Failed to load email campaigns.' });
  }
});

router.post(
  '/templates',
  requireAuth,
  requireOrganization,
  requireModuleAccess('email_marketing', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = templateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid template data.' });
      return;
    }

    try {
      const [created] = await db
        .insert(emailTemplates)
        .values({
          organizationId: req.activeOrg!.id,
          ...parsed.data,
        })
        .returning();

      res.status(201).json({ template: created });
    } catch (error) {
      console.error('Create template failed:', error);
      res.status(500).json({ error: 'Could not save email template.' });
    }
  },
);

router.post(
  '/templates/seed-defaults',
  requireAuth,
  requireOrganization,
  requireModuleAccess('email_marketing', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    const starterTemplates = [
      {
        name: 'Roofing GBP 3-Point Audit Outreach',
        category: 'Outreach',
        subject: 'Quick Google Business Profile check for {{business_name}}',
        body: 'Hi {{first_name}},\n\nI reviewed {{business_name}} on Google Maps and spotted 3 quick improvements in your primary service categories and review response cadence that can help bring in more local roofing estimate calls.\n\nWould you like me to send over the short checklist?',
      },
      {
        name: 'HVAC Seasonal Maintenance Campaign',
        category: 'Outreach',
        subject: 'Getting {{business_name}} booked ahead of peak HVAC season',
        body: 'Hi {{first_name}},\n\nLocal homeowners searching for AC and furnace tune-ups usually pick from the top 3 map results. We help HVAC teams lock in consistent calls with verified GBP updates and automated review requests.\n\nHappy to share a 5-minute walkthrough if helpful.',
      },
      {
        name: 'Client Monthly Review Check-In',
        category: 'Retention',
        subject: 'Your monthly local visibility & review summary',
        body: 'Hi {{first_name}},\n\nHere is a quick recap of your recent customer reviews and Google Business Profile activity for {{business_name}}. Reply to this email if you have new job-site photos to publish this week.',
      },
    ];

    try {
      const inserted = await db
        .insert(emailTemplates)
        .values(
          starterTemplates.map((t) => ({
            organizationId: orgId,
            ...t,
          })),
        )
        .returning();
      res.status(201).json({ templates: inserted });
    } catch (error) {
      console.error('Seed templates failed:', error);
      res.status(500).json({ error: 'Could not load starter templates.' });
    }
  },
);

router.delete(
  '/templates/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('email_marketing', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid template ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(emailTemplates)
        .where(and(eq(emailTemplates.id, id), eq(emailTemplates.organizationId, req.activeOrg!.id)))
        .returning({ id: emailTemplates.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Email template not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete template failed:', error);
      res.status(500).json({ error: 'Could not delete template.' });
    }
  },
);

router.post(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('email_marketing', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = campaignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign input.' });
      return;
    }

    const org = req.activeOrg!;
    const data = parsed.data;
    const scheduledParsed = parseOptionalDate(data.scheduledFor);
    if (!scheduledParsed.ok) {
      res.status(400).json({ error: scheduledParsed.error });
      return;
    }

    const complianceBody = appendCanSpamFooter(
      data.body,
      org.name,
      [org.address, org.city, org.state].filter(Boolean).join(', '),
    );

    try {
      if (data.templateId && !(await verifyOrgEmailTemplate(org.id, data.templateId))) {
        res.status(400).json({ error: 'Selected email template does not belong to this workspace.' });
        return;
      }

      const [created] = await db
        .insert(campaigns)
        .values({
          organizationId: org.id,
          templateId: data.templateId ?? null,
          name: data.name,
          subject: data.subject,
          senderName: data.senderName || org.name,
          senderEmail: data.senderEmail || org.email,
          body: complianceBody,
          audienceFilter: {
            status: data.audienceStatus,
            industry: data.audienceIndustry,
          },
          status: scheduledParsed.date ? 'SCHEDULED' : 'DRAFT',
          scheduledFor: scheduledParsed.date,
        })
        .returning();

      await logActivity({
        organizationId: org.id,
        userId: req.authUser!.id,
        action: 'campaign.created',
        entityType: 'campaign',
        entityId: String(created.id),
        summary: `Created email campaign "${created.name}" (${created.status})`,
      });

      res.status(201).json({ campaign: created });
    } catch (error) {
      console.error('Create campaign failed:', error);
      res.status(500).json({ error: 'Could not create campaign.' });
    }
  },
);

router.post(
  '/:id/send',
  requireAuth,
  requireOrganization,
  requireModuleAccess('email_marketing', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid campaign ID.' });
      return;
    }

    const org = req.activeOrg!;
    try {
      const [campaign] = await db
        .select()
        .from(campaigns)
        .where(and(eq(campaigns.id, id), eq(campaigns.organizationId, org.id)))
        .limit(1);

      if (!campaign) {
        res.status(404).json({ error: 'Campaign not found.' });
        return;
      }

      const [orgContacts, orgSuppressions] = await Promise.all([
        db
          .select({
            id: contacts.id,
            email: contacts.email,
            firstName: contacts.firstName,
            lastName: contacts.lastName,
            status: contacts.status,
            industry: contacts.industry,
            emailConsent: contacts.emailConsent,
          })
          .from(contacts)
          .where(eq(contacts.organizationId, org.id)),
        db
          .select({ email: emailSuppressions.email })
          .from(emailSuppressions)
          .where(eq(emailSuppressions.organizationId, org.id)),
      ]);

      const statusFilter = campaign.audienceFilter['status'] || 'ALL';
      const industryFilter = campaign.audienceFilter['industry'] || 'ALL';

      const segmentContacts = orgContacts.filter((c) => {
        if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
        if (industryFilter !== 'ALL' && c.industry !== industryFilter) return false;
        return true;
      });

      const suppressedSet = new Set(orgSuppressions.map((s) => s.email.toLowerCase()));
      const { eligible, excludedNoConsent, excludedSuppressed, excludedMissingEmail } =
        filterEligibleRecipients(segmentContacts, suppressedSet);

      if (eligible.length === 0) {
        res.status(400).json({
          error: `0 eligible recipients matched (excluded: ${excludedNoConsent} unconsented, ${excludedSuppressed} suppressed, ${excludedMissingEmail} missing email).`,
        });
        return;
      }

      const gmailToken = req.header('x-gmail-access-token')?.trim() || null;
      const gmailEmail = await getOrgConnectedGmailEmail(org.id);

      const dispatch = await dispatchEmailViaProvider({
        to: eligible.map((e) => e.email),
        subject: campaign.subject,
        body: campaign.body,
        senderName: campaign.senderName || org.name,
        senderEmail: campaign.senderEmail || org.email,
        gmailAccessToken: gmailToken,
        gmailSenderEmail: gmailEmail,
      });

      const [updated] = await db
        .update(campaigns)
        .set({
          deliveryProvider: dispatch.provider,
          deliveryNote: dispatch.note,
          status: dispatch.delivered ? 'SENT' : 'DRAFT',
          sentCount: dispatch.delivered ? dispatch.sentCount : 0,
          sentAt: dispatch.delivered ? new Date() : null,
        })
        .where(and(eq(campaigns.id, id), eq(campaigns.organizationId, org.id)))
        .returning();

      await logActivity({
        organizationId: org.id,
        userId: req.authUser!.id,
        action: 'campaign.dispatch_checked',
        entityType: 'campaign',
        entityId: String(id),
        summary: `Checked "${campaign.name}" for ${eligible.length} eligible recipients (${dispatch.provider})`,
      });

      res.json({
        campaign: updated,
        audienceSummary: {
          eligibleCount: eligible.length,
          excludedNoConsent,
          excludedSuppressed,
          excludedMissingEmail,
        },
        dispatch,
      });
    } catch (error) {
      console.error('Campaign send failed:', error);
      res.status(500).json({ error: 'Could not evaluate or dispatch campaign.' });
    }
  },
);

router.delete(
  '/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('email_marketing', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid campaign ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(campaigns)
        .where(and(eq(campaigns.id, id), eq(campaigns.organizationId, req.activeOrg!.id)))
        .returning({ id: campaigns.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Campaign not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete campaign failed:', error);
      res.status(500).json({ error: 'Could not delete campaign.' });
    }
  },
);

router.post(
  '/suppressions',
  requireAuth,
  requireOrganization,
  requireModuleAccess('email_marketing', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = suppressionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const email = parsed.data.email.toLowerCase();

    try {
      const [created] = await db
        .insert(emailSuppressions)
        .values({
          organizationId: orgId,
          email,
          reason: parsed.data.reason,
        })
        .onConflictDoUpdate({
          target: [emailSuppressions.organizationId, emailSuppressions.email],
          set: { reason: parsed.data.reason },
        })
        .returning();

      await db
        .update(contacts)
        .set({ emailConsent: false, unsubscribedAt: new Date() })
        .where(and(eq(contacts.organizationId, orgId), eq(contacts.email, email)));

      res.status(201).json({ suppression: created });
    } catch (error) {
      console.error('Add suppression failed:', error);
      res.status(500).json({ error: 'Could not suppress email address.' });
    }
  },
);

router.delete(
  '/suppressions/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('email_marketing', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid suppression ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.id, id),
            eq(emailSuppressions.organizationId, req.activeOrg!.id),
          ),
        )
        .returning({ id: emailSuppressions.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Suppression entry not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Remove suppression failed:', error);
      res.status(500).json({ error: 'Could not remove suppression.' });
    }
  },
);

export default router;

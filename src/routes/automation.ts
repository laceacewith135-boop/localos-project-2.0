import { createHash, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  contacts,
  webhookReceipts,
  webhooks,
  workflowRuns,
  workflows,
  workflowSteps,
} from '../db/schema.ts';
import {
  consumeWebhookReplayKey,
  dispatchOutgoingWebhook,
  executeSingleWorkflow,
  executeWorkflowsForEvent,
  validateWebhookTargetUrl,
  verifySignedWebhookRequest,
} from '../lib/automation.ts';
import {
  encryptSecret,
  EncryptionKeyMissingError,
  readSecretValue,
} from '../lib/crypto.ts';
import { checkRateLimit, generateOpaqueToken, hashToken } from '../lib/security.ts';
import { logActivity } from '../lib/tenant.ts';
import { verifyOrgContact } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
  requireRole,
} from '../middleware/auth.ts';

const WEBHOOK_MANAGE_ROLES = [
  'OWNER',
  'AGENCY_OWNER',
  'ADMIN',
  'AGENCY_ADMIN',
  'ACCOUNT_OWNER',
  'ACCOUNT_ADMIN',
  'MANAGER',
] as const;

const router = Router();

const stepInputSchema = z.object({
  stepType: z.enum([
    'CREATE_TASK',
    'ADD_CONTACT_TAG',
    'UPDATE_CONTACT_STATUS',
    'CREATE_NOTIFICATION',
    'LOG_CONVERSATION_NOTE',
    'SEND_EMAIL_DRYRUN',
    'CALL_WEBHOOK',
    'DELAY',
  ]),
  config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

const workflowSchema = z.object({
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(500).default(''),
  triggerType: z.enum([
    'CONTACT_CREATED',
    'CONTACT_STATUS_CHANGED',
    'DEAL_STAGE_CHANGED',
    'DEAL_WON',
    'APPOINTMENT_BOOKED',
    'INBOUND_WEBHOOK',
    'MANUAL',
  ]),
  triggerConfig: z.record(z.string(), z.string()).default({}),
  isActive: z.boolean().default(true),
  steps: z.array(stepInputSchema).min(1).max(20),
});

const webhookCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  direction: z.enum(['OUTGOING', 'INCOMING']).default('OUTGOING'),
  url: z.string().trim().max(500).default(''),
  eventType: z.string().trim().min(2).max(80).default('contact.created'),
});

const incomingPayloadSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100).default(''),
  email: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().max(40).default(''),
  businessName: z.string().trim().max(160).default(''),
  industry: z.string().trim().max(80).default('Roofing'),
  notes: z.string().trim().max(2000).default(''),
});

// Public incoming webhook trigger endpoint authenticated by per-webhook secret or HMAC signature
router.post('/incoming/:webhookId', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`incoming-wh:${clientIp}`, 60, 60_000)) {
    res.status(429).json({ error: 'Rate limit exceeded.' });
    return;
  }

  const webhookId = Number(req.params['webhookId']);
  if (!Number.isInteger(webhookId) || webhookId <= 0) {
    res.status(400).json({ error: 'Invalid webhook ID.' });
    return;
  }

  const signatureHeader =
    typeof req.headers['x-localgrowth-signature'] === 'string'
      ? req.headers['x-localgrowth-signature'].trim()
      : '';
  const timestampHeader =
    typeof req.headers['x-localgrowth-timestamp'] === 'string'
      ? req.headers['x-localgrowth-timestamp'].trim()
      : '';
  const rawHeaderSecret =
    (typeof req.headers['x-webhook-secret'] === 'string' && req.headers['x-webhook-secret'].trim()) ||
    (typeof req.headers['authorization'] === 'string' &&
    req.headers['authorization'].startsWith('Bearer ')
      ? req.headers['authorization'].slice(7).trim()
      : '');

  if (!signatureHeader && !rawHeaderSecret) {
    res.status(401).json({ error: 'Missing X-LocalGrowth-Signature or X-Webhook-Secret.' });
    return;
  }

  const rawBody =
    (req as unknown as { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});

  try {
    const [hook] = await db
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.id, webhookId), eq(webhooks.direction, 'INCOMING')))
      .limit(1);

    if (!hook || !hook.isActive) {
      res.status(404).json({ error: 'Active incoming webhook not found.' });
      return;
    }

    if (signatureHeader) {
      const decryptedSecret = hook.encryptedSecret ? readSecretValue(hook.encryptedSecret).value : '';
      if (!decryptedSecret) {
        res.status(401).json({ error: 'HMAC signing secret is not configured for this webhook.' });
        return;
      }
      const sigCheck = verifySignedWebhookRequest({
        rawBody,
        timestampHeader,
        signatureHeader,
        secret: decryptedSecret,
        maxSkewSeconds: 300,
      });
      if (!sigCheck.valid) {
        res.status(401).json({ error: sigCheck.reason || 'Invalid webhook signature.' });
        return;
      }
    } else {
      if (timestampHeader) {
        const tsNum = Number(timestampHeader);
        const tsSeconds = timestampHeader.length >= 13 ? Math.floor(tsNum / 1000) : tsNum;
        const nowSeconds = Math.floor(Date.now() / 1000);
        if (!/^\d{10,13}$/.test(timestampHeader) || Math.abs(nowSeconds - tsSeconds) > 300) {
          res.status(401).json({ error: 'Webhook timestamp outside acceptable replay window.' });
          return;
        }
      }
      const incomingHash = Buffer.from(hashToken(rawHeaderSecret), 'hex');
      const storedHash = Buffer.from(hook.secretHash, 'hex');
      if (incomingHash.length !== storedHash.length || !timingSafeEqual(incomingHash, storedHash)) {
        res.status(401).json({ error: 'Invalid webhook secret.' });
        return;
      }
    }

    // Idempotency / replay deduplication
    const explicitIdempotencyKey =
      (typeof req.headers['x-localgrowth-delivery'] === 'string' &&
        req.headers['x-localgrowth-delivery'].trim()) ||
      (typeof req.headers['x-idempotency-key'] === 'string' &&
        req.headers['x-idempotency-key'].trim()) ||
      (typeof req.headers['x-webhook-id'] === 'string' &&
        req.headers['x-webhook-id'].trim()) ||
      '';

    const replayEventKey = explicitIdempotencyKey
      ? `wh:${hook.id}:${explicitIdempotencyKey}`
      : signatureHeader && timestampHeader
        ? `wh:${hook.id}:sig:${createHash('sha256').update(`${timestampHeader}:${signatureHeader}:${rawBody}`).digest('hex')}`
        : '';

    if (replayEventKey) {
      if (!consumeWebhookReplayKey(replayEventKey, 300_000)) {
        res.status(200).json({ ok: true, deduplicated: true });
        return;
      }
      const [insertedReceipt] = await db
        .insert(webhookReceipts)
        .values({
          provider: 'incoming_webhook',
          eventKey: replayEventKey,
          organizationId: hook.organizationId,
          webhookId: hook.id,
          expiresAt: new Date(Date.now() + 86_400_000),
        })
        .onConflictDoNothing({
          target: [webhookReceipts.provider, webhookReceipts.eventKey],
        })
        .returning({ id: webhookReceipts.id });

      if (!insertedReceipt) {
        res.status(200).json({ ok: true, deduplicated: true });
        return;
      }
    }

    const parsed = incomingPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid lead payload.' });
      return;
    }

    const data = parsed.data;
    const [createdContact] = await db
      .insert(contacts)
      .values({
        organizationId: hook.organizationId,
        firstName: data.firstName,
        lastName: data.lastName,
        businessName: data.businessName,
        email: data.email ? data.email.toLowerCase() : '',
        phone: data.phone,
        industry: data.industry,
        leadSource: `Webhook: ${hook.name}`,
        status: 'NEW_LEAD',
        notes: data.notes,
        tags: ['Webhook Lead'],
      })
      .returning();

    await db
      .update(webhooks)
      .set({ lastTriggeredAt: new Date(), lastStatusCode: 201, lastError: '' })
      .where(eq(webhooks.id, hook.id));

    await executeWorkflowsForEvent({
      organizationId: hook.organizationId,
      triggerType: 'INBOUND_WEBHOOK',
      contactId: createdContact.id,
      metadata: { webhookName: hook.name },
    });

    await executeWorkflowsForEvent({
      organizationId: hook.organizationId,
      triggerType: 'CONTACT_CREATED',
      contactId: createdContact.id,
      metadata: { source: `Webhook: ${hook.name}` },
    });

    res.status(201).json({ ok: true, contactId: createdContact.id });
  } catch (err) {
    if (err instanceof EncryptionKeyMissingError) {
      res.status(503).json({ error: 'Server encryption configuration missing.' });
      return;
    }
    console.error('Incoming webhook failed:', err);
    res.status(500).json({ error: 'Webhook processing failed.' });
  }
});

router.use(requireAuth, requireOrganization, requireModuleAccess('automation', 'read'));

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  try {
    const [wfRows, stepRows, runRows, hookRows] = await Promise.all([
      db
        .select()
        .from(workflows)
        .where(eq(workflows.organizationId, orgId))
        .orderBy(desc(workflows.updatedAt)),
      db
        .select()
        .from(workflowSteps)
        .where(eq(workflowSteps.organizationId, orgId))
        .orderBy(asc(workflowSteps.position)),
      db
        .select()
        .from(workflowRuns)
        .where(eq(workflowRuns.organizationId, orgId))
        .orderBy(desc(workflowRuns.executedAt))
        .limit(40),
      db
        .select({
          id: webhooks.id,
          name: webhooks.name,
          direction: webhooks.direction,
          url: webhooks.url,
          eventType: webhooks.eventType,
          secretPrefix: webhooks.secretPrefix,
          isActive: webhooks.isActive,
          lastTriggeredAt: webhooks.lastTriggeredAt,
          lastStatusCode: webhooks.lastStatusCode,
          lastError: webhooks.lastError,
          createdAt: webhooks.createdAt,
        })
        .from(webhooks)
        .where(eq(webhooks.organizationId, orgId))
        .orderBy(desc(webhooks.createdAt)),
    ]);

    const stepsByWorkflow = new Map<number, typeof stepRows>();
    for (const s of stepRows) {
      const list = stepsByWorkflow.get(s.workflowId) ?? [];
      list.push(s);
      stepsByWorkflow.set(s.workflowId, list);
    }

    const wfNameMap = new Map(wfRows.map((w) => [w.id, w.name]));

    res.json({
      workflows: wfRows.map((w) => ({
        ...w,
        steps: stepsByWorkflow.get(w.id) ?? [],
      })),
      runs: runRows.map((r) => ({
        ...r,
        workflowName: wfNameMap.get(r.workflowId) ?? 'Deleted Workflow',
      })),
      webhooks: hookRows,
      n8nStatus: {
        configured: Boolean(process.env['N8N_WEBHOOK_URL']),
        label: process.env['N8N_WEBHOOK_URL']
          ? 'n8n Webhook URL Configured'
          : 'Not Connected (Optional Self-Hosted)',
        instructions:
          'Run n8n Community Edition locally (port 5678 in Docker Compose) and connect workflows via Incoming/Outgoing Webhooks.',
      },
    });
  } catch (err) {
    console.error('Failed to load automation workspace:', err);
    res.status(500).json({ error: 'Failed to load automation data.' });
  }
});

router.post(
  '/workflows',
  requireAuth,
  requireOrganization,
  requireModuleAccess('automation', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = workflowSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workflow.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    const trustedServerUrls = process.env['N8N_WEBHOOK_URL']?.trim()
      ? [process.env['N8N_WEBHOOK_URL'].trim()]
      : [];
    for (const step of data.steps) {
      if (step.stepType === 'CALL_WEBHOOK') {
        const check = validateWebhookTargetUrl(String(step.config['url'] || ''), {
          trustedServerUrls,
        });
        if (!check.valid) {
          res.status(400).json({ error: check.error || 'Invalid webhook URL in step.' });
          return;
        }
      }
    }

    try {
      const [created] = await db
        .insert(workflows)
        .values({
          organizationId: orgId,
          name: data.name,
          description: data.description,
          triggerType: data.triggerType,
          triggerConfig: data.triggerConfig,
          isActive: data.isActive,
        })
        .returning();

      await db.insert(workflowSteps).values(
        data.steps.map((s, idx) => ({
          organizationId: orgId,
          workflowId: created.id,
          position: idx + 1,
          stepType: s.stepType,
          config: s.config,
        })),
      );

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'workflow.created',
        entityType: 'workflow',
        entityId: String(created.id),
        summary: `Created workflow "${created.name}" (${data.steps.length} steps)`,
      });

      res.status(201).json({ workflow: created });
    } catch (err) {
      console.error('Create workflow failed:', err);
      res.status(500).json({ error: 'Could not create workflow.' });
    }
  },
);

router.post(
  '/workflows/seed-defaults',
  requireAuth,
  requireOrganization,
  requireModuleAccess('automation', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    const starters: Array<{
      name: string;
      description: string;
      triggerType: string;
      steps: Array<{ stepType: string; config: Record<string, string | number | boolean> }>;
    }> = [
      {
        name: 'New Lead Instant Triage',
        description:
          'Tags new inquiries, logs an internal kickoff note, notifies the team, and assigns a 15-minute GBP audit call task.',
        triggerType: 'CONTACT_CREATED',
        steps: [
          { stepType: 'ADD_CONTACT_TAG', config: { tag: 'New Inquiry' } },
          {
            stepType: 'CREATE_TASK',
            config: {
              title: 'Call lead & inspect Google Business Profile',
              priority: 'URGENT',
              dueInDays: 0,
            },
          },
          {
            stepType: 'CREATE_NOTIFICATION',
            config: {
              title: 'New Lead Triage Started',
              body: 'Instant triage task assigned for new incoming prospect.',
            },
          },
        ],
      },
      {
        name: 'Won Deal Client Onboarding',
        description:
          'Promotes contact status to Active Client and generates GBP + citation onboarding kickoff tasks when a deal is Won.',
        triggerType: 'DEAL_WON',
        steps: [
          { stepType: 'UPDATE_CONTACT_STATUS', config: { status: 'ACTIVE_CLIENT' } },
          {
            stepType: 'CREATE_TASK',
            config: {
              title: 'Send GBP Manager Access Request & Onboarding Form',
              priority: 'HIGH',
              dueInDays: 1,
            },
          },
          {
            stepType: 'LOG_CONVERSATION_NOTE',
            config: {
              subject: 'Deal Won — Onboarding Triggered',
              body: 'Client moved to Active Client and onboarding checklist initialized.',
            },
          },
        ],
      },
      {
        name: 'Discovery Call Prep Reminder',
        description:
          'Creates a pre-call audit preparation task whenever a prospect books an appointment.',
        triggerType: 'APPOINTMENT_BOOKED',
        steps: [
          {
            stepType: 'CREATE_TASK',
            config: {
              title: 'Prepare 3-point Local SEO & Review Audit Sheet',
              priority: 'HIGH',
              dueInDays: 0,
            },
          },
          {
            stepType: 'CREATE_NOTIFICATION',
            config: {
              title: 'Discovery Call Booked',
              body: 'Pre-call audit prep task added to team queue.',
            },
          },
        ],
      },
    ];

    try {
      for (const tpl of starters) {
        const [wf] = await db
          .insert(workflows)
          .values({
            organizationId: orgId,
            name: tpl.name,
            description: tpl.description,
            triggerType: tpl.triggerType,
            triggerConfig: {},
            isActive: true,
          })
          .returning();
        await db.insert(workflowSteps).values(
          tpl.steps.map((s, idx) => ({
            organizationId: orgId,
            workflowId: wf.id,
            position: idx + 1,
            stepType: s.stepType,
            config: s.config,
          })),
        );
      }
      res.status(201).json({ ok: true });
    } catch (err) {
      console.error('Seed starter workflows failed:', err);
      res.status(500).json({ error: 'Could not load starter workflows.' });
    }
  },
);

router.patch(
  '/workflows/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('automation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid workflow ID.' });
      return;
    }

    const parsed = workflowSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    if (data.steps) {
      const trustedServerUrls = process.env['N8N_WEBHOOK_URL']?.trim()
        ? [process.env['N8N_WEBHOOK_URL'].trim()]
        : [];
      for (const step of data.steps) {
        if (step.stepType === 'CALL_WEBHOOK') {
          const check = validateWebhookTargetUrl(String(step.config['url'] || ''), {
            trustedServerUrls,
          });
          if (!check.valid) {
            res.status(400).json({ error: check.error || 'Invalid webhook URL in step.' });
            return;
          }
        }
      }
    }

    try {
      const [updated] = await db
        .update(workflows)
        .set({
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.triggerType !== undefined ? { triggerType: data.triggerType } : {}),
          ...(data.triggerConfig !== undefined ? { triggerConfig: data.triggerConfig } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(workflows.id, id), eq(workflows.organizationId, orgId)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }

      if (data.steps) {
        await db
          .delete(workflowSteps)
          .where(and(eq(workflowSteps.workflowId, id), eq(workflowSteps.organizationId, orgId)));
        await db.insert(workflowSteps).values(
          data.steps.map((s, idx) => ({
            organizationId: orgId,
            workflowId: id,
            position: idx + 1,
            stepType: s.stepType,
            config: s.config,
          })),
        );
      }

      res.json({ workflow: updated });
    } catch (err) {
      console.error('Update workflow failed:', err);
      res.status(500).json({ error: 'Could not update workflow.' });
    }
  },
);

router.delete(
  '/workflows/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('automation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid workflow ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(workflows)
        .where(and(eq(workflows.id, id), eq(workflows.organizationId, req.activeOrg!.id)))
        .returning({ id: workflows.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete workflow failed:', err);
      res.status(500).json({ error: 'Could not delete workflow.' });
    }
  },
);

router.post(
  '/workflows/:id/test',
  requireAuth,
  requireOrganization,
  requireModuleAccess('automation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid workflow ID.' });
      return;
    }

    const contactIdRaw = req.body?.['contactId'];
    const contactId =
      typeof contactIdRaw === 'number' && Number.isInteger(contactIdRaw) && contactIdRaw > 0
        ? contactIdRaw
        : null;

    try {
      if (contactId && !(await verifyOrgContact(req.activeOrg!.id, contactId))) {
        res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
        return;
      }

      const run = await executeSingleWorkflow(id, {
        organizationId: req.activeOrg!.id,
        triggerType: 'MANUAL',
        userId: req.authUser!.id,
        contactId,
        metadata: { mode: 'manual_test' },
      });

      if (!run) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }

      res.json({ run });
    } catch (err) {
      console.error('Test workflow failed:', err);
      res.status(500).json({ error: 'Could not execute workflow test.' });
    }
  },
);

router.post(
  '/webhooks',
  requireAuth,
  requireOrganization,
  requireRole(WEBHOOK_MANAGE_ROLES),
  requireModuleAccess('automation', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = webhookCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid webhook data.' });
      return;
    }

    const data = parsed.data;
    const trustedServerUrls = process.env['N8N_WEBHOOK_URL']?.trim()
      ? [process.env['N8N_WEBHOOK_URL'].trim()]
      : [];
    let normalizedUrl = '';
    if (data.direction === 'OUTGOING') {
      const urlCheck = validateWebhookTargetUrl(data.url, { trustedServerUrls });
      if (!urlCheck.valid) {
        res.status(400).json({ error: urlCheck.error || 'Invalid outgoing webhook URL.' });
        return;
      }
      normalizedUrl = urlCheck.normalizedUrl;
    }

    const rawSecret = `lgwh_${generateOpaqueToken().slice(0, 32)}`;
    const secretHash = hashToken(rawSecret);
    const secretPrefix = rawSecret.slice(0, 12);

    try {
      const encryptedSecret = encryptSecret(rawSecret);
      const [created] = await db
        .insert(webhooks)
        .values({
          organizationId: req.activeOrg!.id,
          name: data.name,
          direction: data.direction,
          url: normalizedUrl,
          eventType: data.eventType,
          secretHash,
          encryptedSecret,
          secretPrefix,
        })
        .returning({
          id: webhooks.id,
          name: webhooks.name,
          direction: webhooks.direction,
          url: webhooks.url,
          eventType: webhooks.eventType,
          secretPrefix: webhooks.secretPrefix,
          isActive: webhooks.isActive,
          createdAt: webhooks.createdAt,
        });

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'webhook.created',
        entityType: 'webhook',
        entityId: String(created.id),
        summary: `Created ${data.direction} webhook "${created.name}"`,
      });

      res.status(201).json({
        webhook: created,
        oneTimeSecret: rawSecret,
      });
    } catch (err) {
      if (err instanceof EncryptionKeyMissingError) {
        res.status(500).json({ error: err.message });
        return;
      }
      console.error('Create webhook failed:', err);
      res.status(500).json({ error: 'Could not create webhook.' });
    }
  },
);

router.post(
  '/webhooks/:id/test',
  requireAuth,
  requireOrganization,
  requireRole(WEBHOOK_MANAGE_ROLES),
  requireModuleAccess('automation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid webhook ID.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [hook] = await db
        .select()
        .from(webhooks)
        .where(and(eq(webhooks.id, id), eq(webhooks.organizationId, orgId)))
        .limit(1);

      if (!hook || hook.direction !== 'OUTGOING') {
        res.status(404).json({ error: 'Outgoing webhook not found.' });
        return;
      }

      const signingSecret = hook.encryptedSecret ? readSecretValue(hook.encryptedSecret).value : '';
      const trustedServerUrls = process.env['N8N_WEBHOOK_URL']?.trim()
        ? [process.env['N8N_WEBHOOK_URL'].trim()]
        : [];
      const result = await dispatchOutgoingWebhook({
        url: hook.url,
        eventType: 'webhook.test',
        payload: {
          webhookId: hook.id,
          organizationId: orgId,
          message: 'Test ping from LocalGrowth OS',
        },
        signingSecret: signingSecret || undefined,
        trustedServerUrls,
      });

      await db
        .update(webhooks)
        .set({
          lastTriggeredAt: new Date(),
          lastStatusCode: result.statusCode,
          lastError: result.error,
        })
        .where(eq(webhooks.id, hook.id));

      res.json(result);
    } catch (err) {
      if (err instanceof EncryptionKeyMissingError) {
        res.status(500).json({ error: err.message });
        return;
      }
      console.error('Test webhook failed:', err);
      res.status(500).json({ error: 'Could not test webhook.' });
    }
  },
);

router.delete(
  '/webhooks/:id',
  requireAuth,
  requireOrganization,
  requireRole(WEBHOOK_MANAGE_ROLES),
  requireModuleAccess('automation', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid webhook ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(webhooks)
        .where(and(eq(webhooks.id, id), eq(webhooks.organizationId, req.activeOrg!.id)))
        .returning({ id: webhooks.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Webhook not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete webhook failed:', err);
      res.status(500).json({ error: 'Could not delete webhook.' });
    }
  },
);

export default router;

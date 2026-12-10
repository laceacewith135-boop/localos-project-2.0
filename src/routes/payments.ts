import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  businesses,
  contacts,
  integrations,
  invoices,
  notifications,
  paymentTransactions,
  servicePackages,
  webhookReceipts,
} from '../db/schema.ts';
import {
  encryptSecret,
  EncryptionKeyMissingError,
  isEncryptedSecretValue,
  isMaskedSecretPlaceholder,
} from '../lib/crypto.ts';
import {
  getConfiguredPaystackCredentials,
  initializePaystackTransaction,
  verifyPaystackTransaction,
  verifyPaystackWebhookSignature,
} from '../lib/paystack.ts';
import { logActivity } from '../lib/tenant.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
  requireRole,
} from '../middleware/auth.ts';

const router = Router();
const ADMIN_ROLES = [
  'OWNER',
  'AGENCY_OWNER',
  'ADMIN',
  'AGENCY_ADMIN',
  'ACCOUNT_OWNER',
  'ACCOUNT_ADMIN',
  'MANAGER',
] as const;

const createInvoiceSchema = z.object({
  businessId: z.number().int().positive().nullable().optional(),
  contactId: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(2).max(180),
  amountCents: z.number().int().min(100).max(100_000_000),
  isRecurring: z.boolean().default(false),
  status: z.enum(['DRAFT', 'SENT', 'PAID']).default('SENT'),
  dueAt: z.string().datetime().nullable().optional(),
});

const patchInvoiceSchema = z.object({
  title: z.string().trim().min(2).max(180).optional(),
  amountCents: z.number().int().min(100).max(100_000_000).optional(),
  isRecurring: z.boolean().optional(),
  status: z.enum(['DRAFT', 'SENT', 'PAID', 'OVERDUE', 'VOID']).optional(),
  dueAt: z.string().datetime().nullable().optional(),
});

const packageSchema = z.object({
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(400).default(''),
  priceCents: z.number().int().min(100).max(100_000_000),
  billingInterval: z.enum(['MONTHLY', 'QUARTERLY', 'ONE_TIME']).default('MONTHLY'),
});

const paystackSettingsSchema = z.object({
  publicKey: z.string().trim().max(200).default(''),
  secretKey: z.string().trim().max(200).default(''),
  testMode: z.boolean().default(true),
});

const paystackInitializeSchema = z.object({
  invoiceId: z.number().int().positive(),
  currency: z.enum(['USD', 'KES']).default('USD'),
});

function buildInvoiceNumber(): string {
  const year = new Date().getFullYear();
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `INV-${year}-${suffix}`;
}

async function getOrgPaystackCredentials(orgId: number) {
  const [row] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'paystack')))
    .limit(1);

  return getConfiguredPaystackCredentials(row?.config as Record<string, any>);
}

// ---------------------------------------------------------------------------
// PUBLIC PAYSTACK WEBHOOK (Unauthenticated, verified via x-paystack-signature)
// ---------------------------------------------------------------------------
router.post('/paystack/webhook', async (req, res) => {
  const signature =
    typeof req.headers['x-paystack-signature'] === 'string'
      ? req.headers['x-paystack-signature'].trim()
      : '';
  if (!signature) {
    res.status(401).json({ error: 'Missing Paystack webhook signature.' });
    return;
  }

  const rawBody =
    (req as unknown as { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});

  const event = req.body;
  if (!event || typeof event !== 'object' || !event.event) {
    res.status(400).json({ error: 'Invalid webhook payload.' });
    return;
  }

  // Find organization by transaction reference
  const reference = typeof event.data?.reference === 'string' ? event.data.reference.trim() : '';
  if (!reference) {
    res.status(400).json({ error: 'Missing transaction reference.' });
    return;
  }

  try {
    const [tx] = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.reference, reference))
      .limit(1);

    if (!tx) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }

    const creds = await getOrgPaystackCredentials(tx.organizationId);
    if (!creds.secretKey) {
      res.status(503).json({ error: 'Paystack webhook verification is not configured.' });
      return;
    }

    const isValid = verifyPaystackWebhookSignature(rawBody, signature, creds.secretKey);
    if (!isValid) {
      console.warn('Invalid Paystack webhook signature received.');
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    // Idempotency deduplication per Paystack event key
    const eventType = String(event.event);
    const eventKey = `${eventType}:${reference}:${String(event.data?.id || '')}`;
    const [insertedReceipt] = await db
      .insert(webhookReceipts)
      .values({
        provider: 'paystack',
        eventKey,
        organizationId: tx.organizationId,
        webhookId: null,
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      })
      .onConflictDoNothing({
        target: [webhookReceipts.provider, webhookReceipts.eventKey],
      })
      .returning({ id: webhookReceipts.id });

    if (!insertedReceipt) {
      res.status(200).json({ received: true, deduplicated: true });
      return;
    }

    if (eventType === 'charge.success') {
      const paidAmount = Number(event.data.amount);
      const paidCurrency = String(event.data.currency || 'USD').toUpperCase();

      // Atomic conditional transition prevents duplicate concurrent processing
      const [transitioned] = await db
        .update(paymentTransactions)
        .set({
          status: 'SUCCESS',
          channel: event.data.channel || tx.channel,
          customerEmail: event.data.customer?.email || tx.customerEmail,
          updatedAt: new Date(),
        })
        .where(and(eq(paymentTransactions.id, tx.id), ne(paymentTransactions.status, 'SUCCESS')))
        .returning();

      if (transitioned && tx.invoiceId && paidAmount >= tx.amountCents) {
        await db
          .update(invoices)
          .set({
            status: 'PAID',
            paidAt: new Date(),
          })
          .where(eq(invoices.id, tx.invoiceId));

        await db.insert(notifications).values({
          organizationId: tx.organizationId,
          title: 'Paystack Payment Successful',
          body: `Received ${(paidAmount / 100).toFixed(2)} ${paidCurrency} via ${event.data.channel || 'card'} for invoice #${tx.invoiceId}`,
          category: 'billing',
        });

        await logActivity({
          organizationId: tx.organizationId,
          userId: null,
          action: 'payment.paystack_succeeded',
          entityType: 'invoice',
          entityId: String(tx.invoiceId),
          summary: `Paystack charge succeeded for reference ${reference}`,
        });
      }
    } else if (eventType === 'charge.failed') {
      await db
        .update(paymentTransactions)
        .set({ status: 'FAILED', updatedAt: new Date() })
        .where(and(eq(paymentTransactions.id, tx.id), ne(paymentTransactions.status, 'SUCCESS')));

      await logActivity({
        organizationId: tx.organizationId,
        userId: null,
        action: 'payment.paystack_failed',
        entityType: 'invoice',
        entityId: tx.invoiceId ? String(tx.invoiceId) : '',
        summary: `Paystack charge failed for reference ${reference}`,
      });
    }

    res.status(200).json({ received: true });
  } catch (err) {
    if (err instanceof EncryptionKeyMissingError) {
      res.status(503).json({ error: 'Server encryption configuration missing.' });
      return;
    }
    console.error('Paystack webhook processing failed:', err);
    res.status(500).json({ error: 'Webhook processing error.' });
  }
});

// ---------------------------------------------------------------------------
// AUTHENTICATED PAYMENTS & INVOICE ROUTES
// ---------------------------------------------------------------------------
router.use(requireAuth, requireOrganization, requireModuleAccess('payments', 'read'));

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  try {
    const [allInvoices, allPackages, orgBusinesses, orgContacts, orgIntegration, allTransactions] =
      await Promise.all([
        db
          .select()
          .from(invoices)
          .where(eq(invoices.organizationId, orgId))
          .orderBy(desc(invoices.createdAt)),
        db
          .select()
          .from(servicePackages)
          .where(eq(servicePackages.organizationId, orgId))
          .orderBy(desc(servicePackages.createdAt)),
        db
          .select({ id: businesses.id, name: businesses.name, industry: businesses.industry })
          .from(businesses)
          .where(eq(businesses.organizationId, orgId))
          .orderBy(asc(businesses.name)),
        db
          .select({
            id: contacts.id,
            firstName: contacts.firstName,
            lastName: contacts.lastName,
            email: contacts.email,
          })
          .from(contacts)
          .where(eq(contacts.organizationId, orgId))
          .orderBy(asc(contacts.firstName)),
        db
          .select()
          .from(integrations)
          .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'paystack')))
          .limit(1),
        db
          .select()
          .from(paymentTransactions)
          .where(eq(paymentTransactions.organizationId, orgId))
          .orderBy(desc(paymentTransactions.createdAt))
          .limit(50),
      ]);

    const bizMap = new Map(orgBusinesses.map((b) => [b.id, b.name]));
    const contactMap = new Map(
      orgContacts.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()]),
    );

    const totalCollectedCents = allInvoices
      .filter((i) => i.status === 'PAID')
      .reduce((s, i) => s + i.amountCents, 0);
    const mrrCents = allInvoices
      .filter((i) => i.status === 'PAID' && i.isRecurring)
      .reduce((s, i) => s + i.amountCents, 0);
    const outstandingCents = allInvoices
      .filter((i) => i.status === 'SENT' || i.status === 'OVERDUE')
      .reduce((s, i) => s + i.amountCents, 0);
    const overdueCount = allInvoices.filter((i) => i.status === 'OVERDUE').length;
    const draftCount = allInvoices.filter((i) => i.status === 'DRAFT').length;

    const paystackCfg = orgIntegration[0]?.config
      ? (orgIntegration[0].config as Record<string, any>)
      : {};
    const paystackConnected = Boolean(
      (paystackCfg['secretKey'] && paystackCfg['publicKey']) ||
        process.env['PAYSTACK_SECRET_KEY'],
    );
    const paystackTestMode =
      typeof paystackCfg['testMode'] === 'boolean'
        ? paystackCfg['testMode']
        : process.env['PAYSTACK_TEST_MODE'] !== 'false';
    const paystackPublicKey = String(
      paystackCfg['publicKey'] || process.env['PAYSTACK_PUBLIC_KEY'] || '',
    );

    const successfulTxs = allTransactions.filter((t) => t.status === 'SUCCESS');
    const pendingTxs = allTransactions.filter((t) => t.status === 'PENDING');
    const failedTxs = allTransactions.filter((t) => t.status === 'FAILED');

    res.json({
      summary: {
        totalCollectedCents,
        mrrCents,
        outstandingCents,
        overdueCount,
        draftCount,
        paystackTotalCollected: successfulTxs.reduce((s, t) => s + t.amountCents, 0),
        paystackSuccessCount: successfulTxs.length,
        paystackPendingCount: pendingTxs.length,
        paystackFailedCount: failedTxs.length,
      },
      invoices: allInvoices.map((inv) => ({
        ...inv,
        businessName: inv.businessId ? bizMap.get(inv.businessId) ?? null : null,
        contactName: inv.contactId ? contactMap.get(inv.contactId) ?? null : null,
      })),
      packages: allPackages,
      businesses: orgBusinesses,
      contacts: orgContacts,
      transactions: allTransactions,
      stripeConnected: Boolean(process.env['STRIPE_SECRET_KEY']),
      paystack: {
        connected: paystackConnected,
        testMode: paystackTestMode,
        publicKey: paystackPublicKey,
      },
    });
  } catch (err) {
    console.error('Load payments failed:', err);
    res.status(500).json({ error: 'Failed to load billing and invoices.' });
  }
});

// Paystack Settings GET & PATCH
router.get('/paystack/settings', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  try {
    const [row] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'paystack')))
      .limit(1);

    const cfg = row?.config ? (row.config as Record<string, any>) : {};
    res.json({
      publicKey: typeof cfg['publicKey'] === 'string' ? cfg['publicKey'] : '',
      secretKeyConfigured: Boolean(cfg['secretKey'] || process.env['PAYSTACK_SECRET_KEY']),
      testMode: typeof cfg['testMode'] === 'boolean' ? cfg['testMode'] : true,
      status: row?.status || 'NOT_CONNECTED',
    });
  } catch (err) {
    console.error('Load Paystack settings failed:', err);
    res.status(500).json({ error: 'Could not load Paystack settings.' });
  }
});

router.patch(
  '/paystack/settings',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  async (req: AuthRequest, res) => {
    const parsed = paystackSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Paystack configuration.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const { publicKey, secretKey, testMode } = parsed.data;

    try {
      const [existing] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'paystack')))
        .limit(1);

      const existingConfig = existing?.config ? (existing.config as Record<string, any>) : {};
      const incomingSecret = secretKey.trim();
      let finalSecretKey = '';
      if (incomingSecret && !isMaskedSecretPlaceholder(incomingSecret)) {
        finalSecretKey = encryptSecret(incomingSecret);
      } else if (typeof existingConfig['secretKey'] === 'string' && existingConfig['secretKey'].trim()) {
        const storedPrev = existingConfig['secretKey'].trim();
        finalSecretKey = isEncryptedSecretValue(storedPrev) ? storedPrev : encryptSecret(storedPrev);
      }

      const status = publicKey.trim() && finalSecretKey ? 'CONNECTED' : 'NOT_CONNECTED';
      const configObj = {
        publicKey: publicKey.trim(),
        secretKey: finalSecretKey,
        testMode,
      };

      if (existing) {
        await db
          .update(integrations)
          .set({
            displayName: testMode ? 'Paystack (Test Mode)' : 'Paystack (Live Mode)',
            status,
            config: configObj,
            updatedAt: new Date(),
          })
          .where(eq(integrations.id, existing.id));
      } else {
        await db.insert(integrations).values({
          organizationId: orgId,
          providerKey: 'paystack',
          displayName: testMode ? 'Paystack (Test Mode)' : 'Paystack (Live Mode)',
          category: 'Payment Gateway',
          status,
          config: configObj,
        });
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'integration.paystack_configured',
        entityType: 'integration',
        entityId: 'paystack',
        summary: `Configured Paystack merchant gateway (${testMode ? 'Test' : 'Live'})`,
      });

      res.json({ ok: true, status, testMode });
    } catch (err) {
      if (err instanceof EncryptionKeyMissingError) {
        res.status(500).json({ error: err.message });
        return;
      }
      console.error('Save Paystack settings failed:', err);
      res.status(500).json({ error: 'Could not save Paystack settings.' });
    }
  },
);

// Initialize Paystack Checkout for an Invoice
router.post(
  '/paystack/initialize',
  requireAuth,
  requireOrganization,
  requireModuleAccess('payments', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = paystackInitializeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid invoice or currency selection.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const { invoiceId, currency } = parsed.data;

    try {
      const [inv] = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, invoiceId), eq(invoices.organizationId, orgId)))
        .limit(1);

      if (!inv) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }

      const creds = await getOrgPaystackCredentials(orgId);
      if (!creds.secretKey) {
        res.status(400).json({ error: 'Paystack secret key is not configured. Please configure Paystack in Settings.' });
        return;
      }

      let customerEmail = req.authUser!.email;
      if (inv.contactId) {
        const [c] = await db
          .select({ email: contacts.email })
          .from(contacts)
          .where(eq(contacts.id, inv.contactId))
          .limit(1);
        if (c?.email) customerEmail = c.email;
      }

      const reference = `lg_${orgId}_inv_${invoiceId}_${Date.now()}`;
      const appUrl = `${req.protocol}://${req.get('host')}`;
      const callbackUrl = `${appUrl}/api/payments/paystack/verify/${reference}`;

      const initResult = await initializePaystackTransaction({
        email: customerEmail,
        amountCents: inv.amountCents,
        currency,
        reference,
        callbackUrl,
        secretKey: creds.secretKey,
        metadata: { invoiceId, organizationId: orgId },
      });

      // Record pending transaction
      await db.insert(paymentTransactions).values({
        organizationId: orgId,
        invoiceId,
        businessId: inv.businessId,
        contactId: inv.contactId,
        provider: 'PAYSTACK',
        reference,
        amountCents: inv.amountCents,
        currency,
        status: 'PENDING',
        customerEmail,
        metadata: { invoiceNumber: inv.invoiceNumber, title: inv.title },
      });

      res.json({
        authorizationUrl: initResult.authorizationUrl,
        reference: initResult.reference,
      });
    } catch (err) {
      console.error('Paystack initialization failed:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not initialize Paystack checkout.' });
    }
  },
);

// Verify Paystack Transaction Callback
router.get('/paystack/verify/:reference', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const reference = String(req.params['reference'] || '').trim();
  const orgId = req.activeOrg!.id;

  if (!reference) {
    res.status(400).json({ error: 'Missing transaction reference.' });
    return;
  }

  try {
    const creds = await getOrgPaystackCredentials(orgId);
    if (!creds.secretKey) {
      res.status(400).json({ error: 'Paystack is not configured.' });
      return;
    }

    const verification = await verifyPaystackTransaction(reference, creds.secretKey);
    const [tx] = await db
      .select()
      .from(paymentTransactions)
      .where(and(eq(paymentTransactions.reference, reference), eq(paymentTransactions.organizationId, orgId)))
      .limit(1);

    if (verification.status === 'success') {
      if (tx && tx.status !== 'SUCCESS') {
        await db
          .update(paymentTransactions)
          .set({
            status: 'SUCCESS',
            channel: verification.channel,
            customerEmail: verification.customerEmail || tx.customerEmail,
            updatedAt: new Date(),
          })
          .where(eq(paymentTransactions.id, tx.id));

        if (tx.invoiceId) {
          await db
            .update(invoices)
            .set({ status: 'PAID', paidAt: new Date() })
            .where(eq(invoices.id, tx.invoiceId));

          await db.insert(notifications).values({
            organizationId: orgId,
            title: 'Invoice Paid via Paystack',
            body: `Transaction ${reference} verified successfully.`,
            category: 'billing',
          });

          await logActivity({
            organizationId: orgId,
            userId: req.authUser!.id,
            action: 'payment.paystack_verified',
            entityType: 'invoice',
            entityId: String(tx.invoiceId),
            summary: `Verified Paystack payment for invoice #${tx.invoiceId}`,
          });
        }
      }
      res.json({ success: true, reference, status: 'success' });
    } else {
      if (tx) {
        await db
          .update(paymentTransactions)
          .set({ status: 'FAILED', updatedAt: new Date() })
          .where(eq(paymentTransactions.id, tx.id));
      }
      res.json({ success: false, reference, status: verification.status });
    }
  } catch (err) {
    console.error('Paystack verification failed:', err);
    res.status(500).json({ error: 'Could not verify transaction with Paystack.' });
  }
});

// Invoices CRUD
router.post(
  '/invoices',
  requireAuth,
  requireOrganization,
  requireModuleAccess('payments', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = createInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invoice payload.' });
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

    if (d.contactId) {
      const [c] = await db
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.id, d.contactId), eq(contacts.organizationId, orgId)))
        .limit(1);
      if (!c) {
        res.status(400).json({ error: 'Selected contact does not belong to this workspace.' });
        return;
      }
    }

    try {
      const [created] = await db
        .insert(invoices)
        .values({
          organizationId: orgId,
          businessId: d.businessId ?? null,
          contactId: d.contactId ?? null,
          invoiceNumber: buildInvoiceNumber(),
          title: d.title,
          amountCents: d.amountCents,
          isRecurring: d.isRecurring,
          status: d.status,
          dueAt: d.dueAt ? new Date(d.dueAt) : new Date(Date.now() + 14 * 86_400_000),
          paidAt: d.status === 'PAID' ? new Date() : null,
        })
        .returning();

      await db.insert(notifications).values({
        organizationId: orgId,
        title: `Invoice ${created.invoiceNumber} created`,
        body: `${created.title} ($${(created.amountCents / 100).toFixed(2)})`,
        category: 'billing',
      });

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'invoice.created',
        entityType: 'invoice',
        entityId: String(created.id),
        summary: `Created invoice ${created.invoiceNumber}: ${created.title}`,
      });

      res.status(201).json({ invoice: created });
    } catch (err) {
      console.error('Create invoice failed:', err);
      res.status(500).json({ error: 'Could not create invoice.' });
    }
  },
);

router.patch(
  '/invoices/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('payments', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid invoice ID.' });
      return;
    }

    const parsed = patchInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid invoice update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    try {
      const [existing] = await db
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, id), eq(invoices.organizationId, orgId)))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }

      const d = parsed.data;
      const nextStatus = d.status ?? existing.status;
      const nextPaidAt =
        d.status === 'PAID'
          ? existing.paidAt ?? new Date()
          : d.status
            ? null
            : existing.paidAt;

      const [updated] = await db
        .update(invoices)
        .set({
          title: d.title ?? existing.title,
          amountCents: d.amountCents ?? existing.amountCents,
          isRecurring: d.isRecurring ?? existing.isRecurring,
          status: nextStatus,
          paidAt: nextPaidAt,
          dueAt: d.dueAt === undefined ? existing.dueAt : d.dueAt ? new Date(d.dueAt) : null,
        })
        .where(and(eq(invoices.id, id), eq(invoices.organizationId, orgId)))
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'invoice.updated',
        entityType: 'invoice',
        entityId: String(updated.id),
        summary: `Updated invoice ${updated.invoiceNumber} to ${updated.status}`,
      });

      res.json({ invoice: updated });
    } catch (err) {
      console.error('Update invoice failed:', err);
      res.status(500).json({ error: 'Could not update invoice.' });
    }
  },
);

router.delete(
  '/invoices/:id',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid invoice ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(invoices)
        .where(and(eq(invoices.id, id), eq(invoices.organizationId, req.activeOrg!.id)))
        .returning({ id: invoices.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete invoice failed:', err);
      res.status(500).json({ error: 'Could not delete invoice.' });
    }
  },
);

router.post(
  '/packages',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  async (req: AuthRequest, res) => {
    const parsed = packageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid service package.' });
      return;
    }

    try {
      const [created] = await db
        .insert(servicePackages)
        .values({
          organizationId: req.activeOrg!.id,
          name: parsed.data.name,
          description: parsed.data.description,
          priceCents: parsed.data.priceCents,
          billingInterval: parsed.data.billingInterval,
        })
        .returning();

      res.status(201).json({ package: created });
    } catch (err) {
      console.error('Create service package failed:', err);
      res.status(500).json({ error: 'Could not save service package.' });
    }
  },
);

router.post(
  '/packages/seed-defaults',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    try {
      const existing = await db
        .select({ id: servicePackages.id })
        .from(servicePackages)
        .where(eq(servicePackages.organizationId, orgId))
        .limit(1);

      if (existing.length > 0) {
        res.json({ seeded: 0, message: 'Service packages already exist for this workspace.' });
        return;
      }

      const defaults = [
        {
          organizationId: orgId,
          name: 'GBP Optimization & Map Pack Retainer',
          description: 'Monthly Google Business Profile posts, citation checks, photo updates, and Q&A monitoring.',
          priceCents: 49700,
          billingInterval: 'MONTHLY',
        },
        {
          organizationId: orgId,
          name: 'Local SEO + Automated Review Engine',
          description: 'Full local SEO maintenance, review request campaigns, reply management, and monthly reporting.',
          priceCents: 89700,
          billingInterval: 'MONTHLY',
        },
        {
          organizationId: orgId,
          name: 'High-Converting Service Website Launch',
          description: 'Turnkey local trade landing pages, quote forms, and CRM lead routing setup.',
          priceCents: 149700,
          billingInterval: 'ONE_TIME',
        },
      ];

      await db.insert(servicePackages).values(defaults);
      res.status(201).json({ seeded: defaults.length });
    } catch (err) {
      console.error('Seed service packages failed:', err);
      res.status(500).json({ error: 'Could not seed agency service packages.' });
    }
  },
);

router.delete(
  '/packages/:id',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(servicePackages)
        .where(and(eq(servicePackages.id, id), eq(servicePackages.organizationId, req.activeOrg!.id)))
        .returning({ id: servicePackages.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'Service package not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete service package failed:', err);
      res.status(500).json({ error: 'Could not delete service package.' });
    }
  },
);

export default router;

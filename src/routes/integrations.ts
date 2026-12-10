import { and, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { integrations } from '../db/schema.ts';
import {
  checkOllamaStatus,
  getConfiguredOllamaBaseUrl,
  sanitizeOllamaModelName,
  validateOllamaBaseUrl,
} from '../lib/ollama.ts';
import { logActivity } from '../lib/tenant.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
  requireRole,
} from '../middleware/auth.ts';

const router = Router();

const updateIntegrationSchema = z.object({
  config: z.record(z.string(), z.union([z.string(), z.boolean()])),
  action: z.enum(['save', 'disconnect', 'verify']).default('save'),
});

router.get(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('settings', 'read'),
  async (req: AuthRequest, res) => {
  try {
    const items = await db
      .select()
      .from(integrations)
      .where(eq(integrations.organizationId, req.activeOrg!.id))
      .orderBy(integrations.id);

    // Hydrate Ollama ai_assistant live reachability check if configured
    const hydrated = await Promise.all(
      items.map(async (item) => {
        if (item.providerKey === 'ai_assistant') {
          const customEndpoint =
            typeof item.config['endpoint'] === 'string' ? item.config['endpoint'] : undefined;
          const ollamaStatus = await checkOllamaStatus(customEndpoint || getConfiguredOllamaBaseUrl());
          const selectedModel =
            typeof item.config['model'] === 'string' && item.config['model'].trim()
              ? item.config['model'].trim()
              : ollamaStatus.defaultModel;
          return {
            ...item,
            displayName: `Ollama Local AI (${selectedModel})`,
            selectedModel,
            defaultModel: ollamaStatus.defaultModel,
            status: ollamaStatus.reachable && ollamaStatus.modelReady ? 'CONNECTED' : 'NOT_CONNECTED',
            lastError: ollamaStatus.error,
          };
        }
        if (item.providerKey === 'google_ads') {
          const hasDeveloperToken = Boolean(process.env['GOOGLE_ADS_DEVELOPER_TOKEN']?.trim());
          const hasOAuthEmail = Boolean(
            typeof item.config['connectedEmail'] === 'string' && item.config['connectedEmail'].trim(),
          );
          return {
            ...item,
            status:
              hasOAuthEmail && hasDeveloperToken
                ? 'CONNECTED'
                : 'NEEDS_AUTH',
            config: {
              ...item.config,
              hasDeveloperToken,
            },
          };
        }
        return item;
      }),
    );

    res.json({ integrations: hydrated });
  } catch (error) {
    console.error('Failed to list integrations:', error);
    res.status(500).json({ error: 'Failed to load integration settings.' });
  }
});

router.patch(
  '/:providerKey',
  requireAuth,
  requireOrganization,
  requireRole([
    'OWNER',
    'AGENCY_OWNER',
    'ADMIN',
    'AGENCY_ADMIN',
    'ACCOUNT_OWNER',
    'ACCOUNT_ADMIN',
    'MANAGER',
  ]),
  requireModuleAccess('settings', 'write'),
  async (req: AuthRequest, res) => {
    const providerKey = String(req.params['providerKey'] || '');
    const parsed = updateIntegrationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid integration configuration payload.' });
      return;
    }

    try {
      const existing = await db
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.organizationId, req.activeOrg!.id),
            eq(integrations.providerKey, providerKey),
          ),
        )
        .limit(1);

      if (existing.length === 0) {
        res.status(404).json({ error: 'Integration provider not found.' });
        return;
      }

      let nextStatus = existing[0].status;
      let nextError = '';
      let nextConfig = parsed.data.config;
      let nextDisplayName = existing[0].displayName;

      if (parsed.data.action === 'disconnect') {
        nextStatus =
          providerKey === 'google_gbp' ||
          providerKey === 'google_calendar' ||
          providerKey === 'google_ads'
            ? 'NEEDS_AUTH'
            : 'NOT_CONNECTED';
        nextConfig = {};
      } else if (providerKey === 'ai_assistant') {
        const rawEndpoint =
          typeof parsed.data.config['endpoint'] === 'string'
            ? parsed.data.config['endpoint'].trim()
            : '';
        const rawModel =
          typeof parsed.data.config['model'] === 'string'
            ? parsed.data.config['model'].trim()
            : typeof existing[0].config['model'] === 'string'
              ? existing[0].config['model'].trim()
              : '';

        let safeModel: string;
        try {
          safeModel = sanitizeOllamaModelName(rawModel);
        } catch (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Ollama model name.' });
          return;
        }

        let normalizedEndpoint = '';
        if (rawEndpoint) {
          const serverEnvUrl = process.env['OLLAMA_BASE_URL']?.trim();
          const validation = await validateOllamaBaseUrl(
            rawEndpoint,
            Boolean(serverEnvUrl && rawEndpoint.replace(/\/+$/, '') === serverEnvUrl.replace(/\/+$/, '')),
          );
          if (!validation.ok) {
            res.status(400).json({ error: validation.error });
            return;
          }
          normalizedEndpoint = validation.baseUrl;
        }

        const ollamaStatus = await checkOllamaStatus(normalizedEndpoint || undefined);
        nextStatus = ollamaStatus.reachable && ollamaStatus.modelReady ? 'CONNECTED' : 'ERROR';
        nextError = ollamaStatus.error;
        nextDisplayName = `Ollama Local AI (${safeModel})`;
        nextConfig = {
          ...(existing[0].config || {}),
          ...parsed.data.config,
          ...(normalizedEndpoint ? { endpoint: normalizedEndpoint } : {}),
          model: safeModel,
        };
      } else if (providerKey === 'google_calendar') {
        if (parsed.data.action === 'verify') {
          const connectedEmail =
            typeof parsed.data.config['connectedEmail'] === 'string'
              ? parsed.data.config['connectedEmail'].trim().slice(0, 160)
              : '';
          nextStatus = 'CONNECTED';
          nextError = connectedEmail
            ? `Signed in with Google (${connectedEmail}) for Calendar sync and AI Employee availability checks.`
            : 'Signed in with Google for Calendar sync and AI Employee availability checks.';
          nextConfig = {
            ...(existing[0].config || {}),
            ...(connectedEmail ? { connectedEmail } : {}),
          };
        } else {
          nextStatus = 'NEEDS_AUTH';
          nextError =
            'Use "Sign in with Google" on this card to authorize two-way Google Calendar sync and AI availability checks.';
        }
      } else if (providerKey === 'google_gbp') {
        if (parsed.data.action === 'verify') {
          const connectedEmail =
            typeof parsed.data.config['connectedEmail'] === 'string'
              ? parsed.data.config['connectedEmail'].trim().slice(0, 160)
              : '';
          nextStatus = 'CONNECTED';
          nextError = connectedEmail
            ? `Signed in with Google (${connectedEmail}) for Google Business Profile location sync and audits.`
            : 'Signed in with Google for Google Business Profile location sync and audits.';
          nextConfig = {
            ...(existing[0].config || {}),
            ...(connectedEmail ? { connectedEmail } : {}),
          };
        } else {
          nextStatus = 'NEEDS_AUTH';
          nextError =
            'Use "Sign in with Google" on this card or in GBP Audits to connect your Google Business Profile account.';
        }
      } else if (providerKey === 'google_ads') {
        const hasDeveloperToken = Boolean(process.env['GOOGLE_ADS_DEVELOPER_TOKEN']?.trim());
        if (parsed.data.action === 'verify') {
          const connectedEmail =
            typeof parsed.data.config['connectedEmail'] === 'string'
              ? parsed.data.config['connectedEmail'].trim().slice(0, 160)
              : '';
          nextStatus = hasDeveloperToken ? 'CONNECTED' : 'NEEDS_AUTH';
          nextError = hasDeveloperToken
            ? connectedEmail
              ? `Signed in with Google (${connectedEmail}) and server Developer Token verified for Google Ads sync.`
              : 'Signed in with Google and server Developer Token verified for Google Ads sync.'
            : connectedEmail
              ? `Signed in with Google (${connectedEmail}). Configure GOOGLE_ADS_DEVELOPER_TOKEN in server environment variables to enable live Google Ads API sync.`
              : 'Google Ads sign-in verified. Configure GOOGLE_ADS_DEVELOPER_TOKEN on the server for live Google Ads API sync.';
          nextConfig = {
            ...(existing[0].config || {}),
            ...(connectedEmail ? { connectedEmail } : {}),
            hasDeveloperToken,
          };
        } else {
          nextStatus = 'NEEDS_AUTH';
          nextError =
            'Use "Sign in with Google" on this card or in Google Ads to authorize client ad account linking and sync.';
        }
      } else if (providerKey === 'email_smtp') {
        if (parsed.data.action === 'verify') {
          const connectedEmail =
            typeof parsed.data.config['connectedEmail'] === 'string'
              ? parsed.data.config['connectedEmail'].trim().slice(0, 160)
              : '';
          nextStatus = 'CONNECTED';
          nextError = connectedEmail
            ? `Signed in with Gmail (${connectedEmail}) for outbound email delivery and campaigns.`
            : 'Signed in with Gmail for outbound email delivery and campaigns.';
          nextConfig = {
            ...(existing[0].config || {}),
            authType: 'google_oauth',
            ...(connectedEmail ? { connectedEmail, senderEmail: connectedEmail } : {}),
          };
        } else {
          const sanitizedManualConfig: Record<string, string | boolean> = { ...parsed.data.config };
          delete sanitizedManualConfig['authType'];
          delete sanitizedManualConfig['connectedEmail'];
          nextConfig = sanitizedManualConfig;
          const hasPrimaryField = Object.values(sanitizedManualConfig).some(
            (val) => typeof val === 'string' && val.trim().length > 0,
          );
          nextStatus = hasPrimaryField ? 'NEEDS_AUTH' : 'NOT_CONNECTED';
          nextError = hasPrimaryField
            ? 'Custom SMTP configuration saved. Verify provider connectivity in your environment or use Sign in with Google for Gmail delivery.'
            : '';
        }
      } else if (providerKey === 'stripe') {
        const hasStripeEnv = Boolean(process.env['STRIPE_SECRET_KEY']);
        nextStatus = hasStripeEnv ? 'CONNECTED' : 'NOT_CONNECTED';
        nextError = hasStripeEnv
          ? ''
          : 'Configure STRIPE_SECRET_KEY in server environment variables to enable live billing.';
      } else {
        // Local config saved (e.g., Mailpit host/port, n8n URL) — never claim live CONNECTED without verification
        const hasPrimaryField = Object.values(parsed.data.config).some(
          (val) => typeof val === 'string' && val.trim().length > 0,
        );
        nextStatus = hasPrimaryField ? 'NEEDS_AUTH' : 'NOT_CONNECTED';
        nextError = hasPrimaryField
          ? 'Configuration saved. Verify provider connectivity in your local environment before live sending.'
          : '';
      }

      const [updated] = await db
        .update(integrations)
        .set({
          displayName: nextDisplayName,
          config: nextConfig,
          status: nextStatus,
          lastError: nextError,
          lastCheckedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(integrations.id, existing[0].id))
        .returning();

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'integration.updated',
        entityType: 'integration',
        entityId: providerKey,
        summary: `Updated ${existing[0].displayName} settings (${nextStatus})`,
      });

      res.json({ integration: updated });
    } catch (error) {
      console.error('Failed to update integration:', error);
      res.status(500).json({ error: 'Could not update integration configuration.' });
    }
  },
);

export default router;

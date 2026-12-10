import { and, asc, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  businesses,
  contacts,
  deals,
  gbpProfiles,
  googleAdsAccounts,
  googleAdsCampaigns,
  landingPages,
  reviews,
  websitePages,
  websites,
} from '../db/schema.ts';
import {
  buildLocalAdKeywords,
  buildTrackedLandingUrl,
  computePaidVsOrganicComparison,
  formatCustomerId,
  normalizeCustomerId,
  sanitizeExternalHttpUrl,
} from '../lib/google-ads-analytics.ts';
import { logActivity } from '../lib/tenant.ts';
import { verifyOrgBusiness } from '../lib/validation.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();
router.use(requireAuth, requireOrganization, requireModuleAccess('google_ads', 'read'));

const GOOGLE_ADS_API_VERSION = 'v18';

function getServerGoogleAdsConfig() {
  const developerToken = process.env['GOOGLE_ADS_DEVELOPER_TOKEN']?.trim() || '';
  const loginCustomerId =
    normalizeCustomerId(process.env['GOOGLE_ADS_LOGIN_CUSTOMER_ID']?.trim()) || '';
  return {
    developerToken,
    loginCustomerId,
    hasDeveloperToken: Boolean(developerToken),
    hasLoginCustomerId: Boolean(loginCustomerId),
    apiVersion: GOOGLE_ADS_API_VERSION,
  };
}

function buildGoogleAdsHeaders(params: {
  oauthToken: string;
  developerToken: string;
  loginCustomerId?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.oauthToken}`,
    'developer-token': params.developerToken,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const cleanLoginId = normalizeCustomerId(params.loginCustomerId);
  if (cleanLoginId) {
    headers['login-customer-id'] = cleanLoginId;
  }
  return headers;
}

const linkAccountSchema = z.object({
  businessId: z.number().int().positive(),
  customerId: z.string().trim().min(10).max(20),
  loginCustomerId: z.string().trim().max(20).optional().default(''),
  accountName: z.string().trim().min(2).max(160),
  currencyCode: z.string().trim().min(3).max(8).default('USD'),
  timeZone: z.string().trim().min(2).max(80).default('America/New_York'),
  monthlyBudgetCents: z.number().int().min(0).max(100_000_000).default(150_000),
});

const createCampaignSchema = z.object({
  googleAdsAccountId: z.number().int().positive(),
  name: z.string().trim().min(2).max(160),
  campaignType: z
    .enum(['LOCAL_SEARCH', 'PERFORMANCE_MAX', 'CALL_ONLY', 'MAPS_LOCAL'])
    .default('LOCAL_SEARCH'),
  status: z.enum(['DRAFT', 'ENABLED', 'PAUSED']).default('DRAFT'),
  dailyBudgetCents: z.number().int().min(100).max(10_000_000).default(5000),
  targetLocation: z.string().trim().max(160).default(''),
  targetRadiusMiles: z.number().int().min(1).max(250).default(25),
  keywords: z.array(z.string().trim().min(1).max(80)).max(25).default([]),
  landingUrl: z.string().trim().max(500).default(''),
  utmCampaign: z.string().trim().max(80).default(''),
});

const updateCampaignSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  status: z.enum(['DRAFT', 'ENABLED', 'PAUSED']).optional(),
  dailyBudgetCents: z.number().int().min(100).max(10_000_000).optional(),
  targetLocation: z.string().trim().max(160).optional(),
  targetRadiusMiles: z.number().int().min(1).max(250).optional(),
  keywords: z.array(z.string().trim().min(1).max(80)).max(25).optional(),
  landingUrl: z.string().trim().max(500).optional(),
  impressions: z.number().int().min(0).max(1_000_000_000).optional(),
  clicks: z.number().int().min(0).max(100_000_000).optional(),
  costCents: z.number().int().min(0).max(1_000_000_000).optional(),
  conversions: z.number().int().min(0).max(10_000_000).optional(),
  conversionValueCents: z.number().int().min(0).max(1_000_000_000).optional(),
  phoneCalls: z.number().int().min(0).max(10_000_000).optional(),
  directionClicks: z.number().int().min(0).max(10_000_000).optional(),
  syncRemote: z.boolean().optional(),
});

export async function loadGoogleAdsWorkspaceSnapshot(
  orgId: number,
  options?: { businessId?: number | null },
) {
  const [
    accountsRows,
    campaignRows,
    orgBusinesses,
    orgContacts,
    orgDeals,
    orgGbp,
    orgReviews,
    orgStudioSites,
    orgStudioPages,
    orgLandingPages,
  ] = await Promise.all([
    db
      .select()
      .from(googleAdsAccounts)
      .where(eq(googleAdsAccounts.organizationId, orgId))
      .orderBy(desc(googleAdsAccounts.createdAt)),
    db
      .select()
      .from(googleAdsCampaigns)
      .where(eq(googleAdsCampaigns.organizationId, orgId))
      .orderBy(desc(googleAdsCampaigns.createdAt)),
    db
      .select({
        id: businesses.id,
        name: businesses.name,
        industry: businesses.industry,
        city: businesses.city,
        state: businesses.state,
        website: businesses.website,
        phone: businesses.phone,
        status: businesses.status,
      })
      .from(businesses)
      .where(eq(businesses.organizationId, orgId))
      .orderBy(asc(businesses.name)),
    db
      .select({
        businessId: contacts.businessId,
        leadSource: contacts.leadSource,
        createdAt: contacts.createdAt,
      })
      .from(contacts)
      .where(eq(contacts.organizationId, orgId)),
    db
      .select({
        businessId: deals.businessId,
        contactId: deals.contactId,
        status: deals.status,
        valueCents: deals.valueCents,
        closedAt: deals.closedAt,
        createdAt: deals.createdAt,
      })
      .from(deals)
      .where(eq(deals.organizationId, orgId)),
    db
      .select({
        businessId: gbpProfiles.businessId,
        completenessScore: gbpProfiles.completenessScore,
      })
      .from(gbpProfiles)
      .where(eq(gbpProfiles.organizationId, orgId)),
    db
      .select({
        businessId: reviews.businessId,
        rating: reviews.rating,
      })
      .from(reviews)
      .where(eq(reviews.organizationId, orgId)),
    db
      .select({
        id: websites.id,
        businessId: websites.businessId,
        name: websites.name,
        slug: websites.slug,
        status: websites.status,
      })
      .from(websites)
      .where(eq(websites.organizationId, orgId)),
    db
      .select({
        websiteId: websitePages.websiteId,
        viewsCount: websitePages.viewsCount,
        status: websitePages.status,
      })
      .from(websitePages)
      .where(eq(websitePages.organizationId, orgId)),
    db
      .select({
        id: landingPages.id,
        businessId: landingPages.businessId,
        title: landingPages.title,
        slug: landingPages.slug,
        viewsCount: landingPages.viewsCount,
        status: landingPages.status,
      })
      .from(landingPages)
      .where(eq(landingPages.organizationId, orgId)),
  ]);

  const siteBizMap = new Map(orgStudioSites.map((s) => [s.id, s.businessId]));
  const combinedOrganicPages = [
    ...orgStudioPages.map((p) => ({
      businessId: siteBizMap.get(p.websiteId) ?? null,
      viewsCount: p.viewsCount,
      status: p.status,
    })),
    ...orgLandingPages.map((p) => ({
      businessId: p.businessId ?? null,
      viewsCount: p.viewsCount,
      status: p.status,
    })),
  ];

  const paidVsOrganic = computePaidVsOrganicComparison({
    businesses: orgBusinesses,
    accounts: accountsRows,
    campaigns: campaignRows,
    contacts: orgContacts,
    deals: orgDeals,
    gbpProfiles: orgGbp,
    reviews: orgReviews,
    pages: combinedOrganicPages,
    filterBusinessId: options?.businessId ?? null,
  });

  const cfg = getServerGoogleAdsConfig();

  return {
    accounts: accountsRows,
    campaigns: campaignRows,
    businesses: orgBusinesses,
    studioSites: orgStudioSites,
    landingPages: orgLandingPages,
    serverConfig: {
      hasDeveloperToken: cfg.hasDeveloperToken,
      hasLoginCustomerId: cfg.hasLoginCustomerId,
      apiVersion: cfg.apiVersion,
    },
    paidVsOrganic,
  };
}

router.get('/', async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const requestedBiz = Number(req.query['businessId']);
  const filterBusinessId =
    Number.isInteger(requestedBiz) && requestedBiz > 0 ? requestedBiz : null;

  try {
    const payload = await loadGoogleAdsWorkspaceSnapshot(orgId, { businessId: filterBusinessId });
    res.json(payload);
  } catch (err) {
    console.error('Failed to load Google Ads workspace:', err);
    res.status(500).json({ error: 'Failed to load Google Ads accounts and performance metrics.' });
  }
});

router.get('/accessible-customers', async (req: AuthRequest, res) => {
  const oauthToken = req.header('x-google-ads-access-token')?.trim() || '';
  if (!oauthToken) {
    res.status(401).json({
      error: 'Sign in with Google Ads first to list accessible Google Ads customer IDs.',
    });
    return;
  }

  const cfg = getServerGoogleAdsConfig();
  if (!cfg.hasDeveloperToken) {
    res.status(400).json({
      error:
        'GOOGLE_ADS_DEVELOPER_TOKEN is not configured on the server. Add it to your environment secrets to query Google Ads API live, or link your client Customer ID directly below.',
    });
    return;
  }

  try {
    const response = await fetch(
      `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers:listAccessibleCustomers`,
      {
        headers: buildGoogleAdsHeaders({
          oauthToken,
          developerToken: cfg.developerToken,
          loginCustomerId: cfg.loginCustomerId,
        }),
      },
    );

    if (response.status === 401) {
      res.status(401).json({
        error: 'Google Ads OAuth session expired. Please sign in with Google Ads again.',
      });
      return;
    }

    const rawText = await response.text().catch(() => '');
    if (!response.ok) {
      let message = '';
      try {
        const parsed = JSON.parse(rawText);
        message = parsed?.error?.message || '';
      } catch {
        // non-JSON fallback
      }
      res.status(response.status).json({
        error:
          message ||
          `Google Ads API returned ${response.status}. Ensure the Google Ads API is enabled and your developer token has access.`,
      });
      return;
    }

    const data = JSON.parse(rawText) as { resourceNames?: string[] };
    const customers = (data.resourceNames || [])
      .map((name) => {
        const id = normalizeCustomerId(name.replace(/^customers\//i, ''));
        return id
          ? {
              customerId: id,
              formattedId: formatCustomerId(id),
              resourceName: name,
            }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    res.json({ customers });
  } catch (err) {
    console.error('Google Ads accessible customers lookup failed:', err);
    res.status(502).json({
      error: 'Could not reach Google Ads API to list accessible accounts.',
    });
  }
});

router.post(
  '/accounts',
  requireModuleAccess('google_ads', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = linkAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account payload.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;
    const normalizedId = normalizeCustomerId(data.customerId);
    if (!normalizedId) {
      res.status(400).json({
        error: 'Enter a valid 10-digit Google Ads Customer ID (e.g., 123-456-7890).',
      });
      return;
    }

    const cleanLoginId = data.loginCustomerId ? normalizeCustomerId(data.loginCustomerId) : '';
    if (data.loginCustomerId.trim() && !cleanLoginId) {
      res.status(400).json({
        error: 'Manager Login Customer ID must be a 10-digit ID (e.g., 987-654-3210).',
      });
      return;
    }

    try {
      const ownsBiz = await verifyOrgBusiness(orgId, data.businessId);
      if (!ownsBiz) {
        res.status(400).json({ error: 'Selected client business does not belong to this workspace.' });
        return;
      }

      const [account] = await db
        .insert(googleAdsAccounts)
        .values({
          organizationId: orgId,
          businessId: data.businessId,
          customerId: normalizedId,
          loginCustomerId: cleanLoginId || '',
          accountName: data.accountName,
          currencyCode: data.currencyCode.toUpperCase(),
          timeZone: data.timeZone,
          monthlyBudgetCents: data.monthlyBudgetCents,
          status: 'LINKED',
        })
        .onConflictDoUpdate({
          target: [googleAdsAccounts.organizationId, googleAdsAccounts.customerId],
          set: {
            businessId: data.businessId,
            loginCustomerId: cleanLoginId || '',
            accountName: data.accountName,
            currencyCode: data.currencyCode.toUpperCase(),
            timeZone: data.timeZone,
            monthlyBudgetCents: data.monthlyBudgetCents,
            status: 'LINKED',
            updatedAt: new Date(),
          },
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'google_ads.account_linked',
        entityType: 'google_ads_account',
        entityId: String(account.id),
        summary: `Linked Google Ads account ${formatCustomerId(normalizedId)} (${account.accountName})`,
      });

      res.status(201).json({ account });
    } catch (err) {
      console.error('Link Google Ads account failed:', err);
      res.status(500).json({ error: 'Could not link Google Ads client account.' });
    }
  },
);

router.post(
  '/accounts/:id/sync',
  requireModuleAccess('google_ads', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid Google Ads account ID.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const oauthToken = req.header('x-google-ads-access-token')?.trim() || '';
    if (!oauthToken) {
      res.status(401).json({
        error: 'Sign in with Google Ads first to run a live metrics sync.',
      });
      return;
    }

    const cfg = getServerGoogleAdsConfig();
    if (!cfg.hasDeveloperToken) {
      res.status(400).json({
        error:
          'GOOGLE_ADS_DEVELOPER_TOKEN is missing on the server. Add your developer token to server environment variables to sync live Google Ads metrics.',
      });
      return;
    }

    try {
      const [account] = await db
        .select()
        .from(googleAdsAccounts)
        .where(and(eq(googleAdsAccounts.id, id), eq(googleAdsAccounts.organizationId, orgId)))
        .limit(1);

      if (!account) {
        res.status(404).json({ error: 'Linked Google Ads account not found.' });
        return;
      }

      const cleanCustomerId = normalizeCustomerId(account.customerId);
      if (!cleanCustomerId) {
        res.status(400).json({ error: 'Stored Customer ID is invalid.' });
        return;
      }

      const gaql =
        'SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM campaign WHERE campaign.status != "REMOVED" AND segments.date DURING LAST_30_DAYS';

      const response = await fetch(
        `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${cleanCustomerId}/googleAds:searchStream`,
        {
          method: 'POST',
          headers: buildGoogleAdsHeaders({
            oauthToken,
            developerToken: cfg.developerToken,
            loginCustomerId: account.loginCustomerId || cfg.loginCustomerId,
          }),
          body: JSON.stringify({ query: gaql }),
        },
      );

      if (response.status === 401) {
        res.status(401).json({
          error: 'Google Ads authorization expired. Please sign in with Google Ads again.',
        });
        return;
      }

      const rawText = await response.text().catch(() => '');
      if (!response.ok) {
        let message = '';
        try {
          const parsedErr = JSON.parse(rawText);
          message =
            parsedErr?.[0]?.error?.message ||
            parsedErr?.error?.message ||
            '';
        } catch {
          // ignore parse errors
        }
        const errSummary =
          message ||
          `Google Ads sync returned HTTP ${response.status}. Verify developer token access and Customer ID permissions.`;

        await db
          .update(googleAdsAccounts)
          .set({
            syncError: errSummary.slice(0, 300),
            updatedAt: new Date(),
          })
          .where(eq(googleAdsAccounts.id, account.id));

        res.status(response.status).json({ error: errSummary });
        return;
      }

      const chunks = JSON.parse(rawText) as Array<{
        results?: Array<{
          campaign?: {
            id?: string;
            name?: string;
            status?: string;
            advertisingChannelType?: string;
          };
          campaignBudget?: { amountMicros?: string | number };
          metrics?: {
            impressions?: string | number;
            clicks?: string | number;
            costMicros?: string | number;
            conversions?: number;
            conversionsValue?: number;
          };
        }>;
      }>;

      const existingCampaigns = await db
        .select()
        .from(googleAdsCampaigns)
        .where(
          and(
            eq(googleAdsCampaigns.organizationId, orgId),
            eq(googleAdsCampaigns.googleAdsAccountId, account.id),
          ),
        );

      let syncedCount = 0;
      const now = new Date();

      for (const chunk of chunks) {
        for (const row of chunk.results || []) {
          const extId = String(row.campaign?.id || '');
          const name = String(row.campaign?.name || '').trim();
          if (!extId || !name) continue;

          const statusRaw = String(row.campaign?.status || 'PAUSED').toUpperCase();
          const normalizedStatus =
            statusRaw === 'ENABLED' ? 'ENABLED' : 'PAUSED';
          const channelRaw = String(row.campaign?.advertisingChannelType || '').toUpperCase();
          const mappedType =
            channelRaw === 'PERFORMANCE_MAX'
              ? 'PERFORMANCE_MAX'
              : channelRaw === 'LOCAL'
                ? 'MAPS_LOCAL'
                : 'LOCAL_SEARCH';

          const budgetMicros = Number(row.campaignBudget?.amountMicros || 0);
          const dailyBudgetCents = budgetMicros > 0 ? Math.round(budgetMicros / 10_000) : 5000;
          const impressions = Math.max(0, Math.round(Number(row.metrics?.impressions || 0)));
          const clicks = Math.max(0, Math.round(Number(row.metrics?.clicks || 0)));
          const costCents = Math.max(
            0,
            Math.round(Number(row.metrics?.costMicros || 0) / 10_000),
          );
          const conversions = Math.max(0, Math.round(Number(row.metrics?.conversions || 0)));
          const conversionValueCents = Math.max(
            0,
            Math.round(Number(row.metrics?.conversionsValue || 0) * 100),
          );

          const match = existingCampaigns.find(
            (c) =>
              c.externalCampaignId === extId ||
              c.name.toLowerCase() === name.toLowerCase(),
          );

          if (match) {
            await db
              .update(googleAdsCampaigns)
              .set({
                externalCampaignId: extId,
                name,
                status: normalizedStatus,
                dailyBudgetCents,
                impressions,
                clicks,
                costCents,
                conversions,
                conversionValueCents,
                lastSyncedAt: now,
                updatedAt: now,
              })
              .where(eq(googleAdsCampaigns.id, match.id));
          } else {
            await db.insert(googleAdsCampaigns).values({
              organizationId: orgId,
              googleAdsAccountId: account.id,
              businessId: account.businessId,
              externalCampaignId: extId,
              name,
              campaignType: mappedType,
              status: normalizedStatus,
              dailyBudgetCents,
              impressions,
              clicks,
              costCents,
              conversions,
              conversionValueCents,
              lastSyncedAt: now,
            });
          }
          syncedCount += 1;
        }
      }

      const [updatedAccount] = await db
        .update(googleAdsAccounts)
        .set({
          lastSyncedAt: now,
          syncError: '',
          status: 'LINKED',
          updatedAt: now,
        })
        .where(eq(googleAdsAccounts.id, account.id))
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'google_ads.synced',
        entityType: 'google_ads_account',
        entityId: String(account.id),
        summary: `Synced ${syncedCount} Google Ads campaign(s) for ${account.accountName}`,
      });

      res.json({ account: updatedAccount, syncedCampaignsCount: syncedCount });
    } catch (err) {
      console.error('Google Ads sync failed:', err);
      res.status(500).json({ error: 'Could not sync Google Ads account metrics.' });
    }
  },
);

router.delete(
  '/accounts/:id',
  requireModuleAccess('google_ads', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid account ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(googleAdsAccounts)
        .where(
          and(
            eq(googleAdsAccounts.id, id),
            eq(googleAdsAccounts.organizationId, req.activeOrg!.id),
          ),
        )
        .returning({ id: googleAdsAccounts.id, accountName: googleAdsAccounts.accountName });

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Google Ads account not found.' });
        return;
      }

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'google_ads.account_unlinked',
        entityType: 'google_ads_account',
        entityId: String(id),
        summary: `Unlinked Google Ads account "${deleted[0].accountName}"`,
      });

      res.json({ ok: true });
    } catch (err) {
      console.error('Unlink Google Ads account failed:', err);
      res.status(500).json({ error: 'Could not unlink Google Ads account.' });
    }
  },
);

router.post(
  '/campaigns',
  requireModuleAccess('google_ads', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = createCampaignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign payload.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      const [account] = await db
        .select()
        .from(googleAdsAccounts)
        .where(
          and(
            eq(googleAdsAccounts.id, data.googleAdsAccountId),
            eq(googleAdsAccounts.organizationId, orgId),
          ),
        )
        .limit(1);

      if (!account) {
        res.status(400).json({ error: 'Selected Google Ads account does not belong to this workspace.' });
        return;
      }

      let bizMeta: {
        name: string;
        industry: string;
        city: string;
        state: string;
        website: string;
      } | null = null;
      if (account.businessId) {
        const [biz] = await db
          .select({
            name: businesses.name,
            industry: businesses.industry,
            city: businesses.city,
            state: businesses.state,
            website: businesses.website,
          })
          .from(businesses)
          .where(eq(businesses.id, account.businessId))
          .limit(1);
        bizMeta = biz ?? null;
      }

      const rawBaseUrl = data.landingUrl.trim() || bizMeta?.website || '';
      const utmSlug =
        data.utmCampaign.trim() ||
        data.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 48);

      const trackedUrl = rawBaseUrl
        ? buildTrackedLandingUrl({
            baseUrl: rawBaseUrl,
            utmCampaign: utmSlug,
            businessName: bizMeta?.name,
          })
        : '';

      if (data.landingUrl.trim() && !trackedUrl) {
        res.status(400).json({
          error: 'Landing page URL must be a valid http:// or https:// address.',
        });
        return;
      }

      const resolvedKeywords =
        data.keywords.length > 0
          ? data.keywords
          : buildLocalAdKeywords({
              industry: bizMeta?.industry,
              businessName: bizMeta?.name,
              city: bizMeta?.city,
              state: bizMeta?.state,
            });

      const resolvedLocation =
        data.targetLocation.trim() ||
        [bizMeta?.city, bizMeta?.state].filter(Boolean).join(', ') ||
        'Local Service Area';

      const [campaign] = await db
        .insert(googleAdsCampaigns)
        .values({
          organizationId: orgId,
          googleAdsAccountId: account.id,
          businessId: account.businessId,
          name: data.name,
          campaignType: data.campaignType,
          status: data.status,
          dailyBudgetCents: data.dailyBudgetCents,
          targetLocation: resolvedLocation,
          targetRadiusMiles: data.targetRadiusMiles,
          keywords: resolvedKeywords,
          landingUrl: trackedUrl,
          utmCampaign: utmSlug,
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'google_ads.campaign_created',
        entityType: 'google_ads_campaign',
        entityId: String(campaign.id),
        summary: `Created local visibility Google Ads campaign "${campaign.name}"`,
      });

      res.status(201).json({ campaign });
    } catch (err) {
      console.error('Create Google Ads campaign failed:', err);
      res.status(500).json({ error: 'Could not create Google Ads campaign.' });
    }
  },
);

router.patch(
  '/campaigns/:id',
  requireModuleAccess('google_ads', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid campaign ID.' });
      return;
    }

    const parsed = updateCampaignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid campaign update.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const data = parsed.data;

    try {
      const [existing] = await db
        .select()
        .from(googleAdsCampaigns)
        .where(
          and(
            eq(googleAdsCampaigns.id, id),
            eq(googleAdsCampaigns.organizationId, orgId),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Google Ads campaign not found.' });
        return;
      }

      let safeUrl = existing.landingUrl;
      if (data.landingUrl !== undefined) {
        if (!data.landingUrl.trim()) {
          safeUrl = '';
        } else {
          const sanitized = sanitizeExternalHttpUrl(data.landingUrl);
          if (!sanitized) {
            res.status(400).json({ error: 'Landing URL must use http:// or https://.' });
            return;
          }
          safeUrl = sanitized;
        }
      }

      // Optional live mutation push to Google Ads API when campaign is externally linked
      let remoteSyncMessage = '';
      if (data.syncRemote && existing.externalCampaignId && data.status && data.status !== 'DRAFT') {
        const oauthToken = req.header('x-google-ads-access-token')?.trim() || '';
        const cfg = getServerGoogleAdsConfig();
        if (oauthToken && cfg.hasDeveloperToken) {
          const [account] = await db
            .select()
            .from(googleAdsAccounts)
            .where(eq(googleAdsAccounts.id, existing.googleAdsAccountId))
            .limit(1);
          const cleanCustomerId = normalizeCustomerId(account?.customerId);
          if (cleanCustomerId) {
            const resourceName = `customers/${cleanCustomerId}/campaigns/${encodeURIComponent(existing.externalCampaignId)}`;
            const mutateRes = await fetch(
              `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${cleanCustomerId}/campaigns:mutate`,
              {
                method: 'POST',
                headers: buildGoogleAdsHeaders({
                  oauthToken,
                  developerToken: cfg.developerToken,
                  loginCustomerId: account?.loginCustomerId || cfg.loginCustomerId,
                }),
                body: JSON.stringify({
                  operations: [
                    {
                      updateMask: 'status',
                      update: {
                        resourceName,
                        status: data.status,
                      },
                    },
                  ],
                }),
              },
            );
            remoteSyncMessage = mutateRes.ok
              ? 'Synced live campaign status to Google Ads.'
              : `Saved locally (Google Ads remote update returned ${mutateRes.status}).`;
          }
        }
      }

      const [updated] = await db
        .update(googleAdsCampaigns)
        .set({
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.dailyBudgetCents !== undefined ? { dailyBudgetCents: data.dailyBudgetCents } : {}),
          ...(data.targetLocation !== undefined ? { targetLocation: data.targetLocation } : {}),
          ...(data.targetRadiusMiles !== undefined
            ? { targetRadiusMiles: data.targetRadiusMiles }
            : {}),
          ...(data.keywords !== undefined ? { keywords: data.keywords } : {}),
          landingUrl: safeUrl,
          ...(data.impressions !== undefined ? { impressions: data.impressions } : {}),
          ...(data.clicks !== undefined ? { clicks: data.clicks } : {}),
          ...(data.costCents !== undefined ? { costCents: data.costCents } : {}),
          ...(data.conversions !== undefined ? { conversions: data.conversions } : {}),
          ...(data.conversionValueCents !== undefined
            ? { conversionValueCents: data.conversionValueCents }
            : {}),
          ...(data.phoneCalls !== undefined ? { phoneCalls: data.phoneCalls } : {}),
          ...(data.directionClicks !== undefined
            ? { directionClicks: data.directionClicks }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(googleAdsCampaigns.id, existing.id))
        .returning();

      res.json({ campaign: updated, remoteSyncMessage });
    } catch (err) {
      console.error('Update Google Ads campaign failed:', err);
      res.status(500).json({ error: 'Could not update Google Ads campaign.' });
    }
  },
);

router.delete(
  '/campaigns/:id',
  requireModuleAccess('google_ads', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid campaign ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(googleAdsCampaigns)
        .where(
          and(
            eq(googleAdsCampaigns.id, id),
            eq(googleAdsCampaigns.organizationId, req.activeOrg!.id),
          ),
        )
        .returning({ id: googleAdsCampaigns.id });

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Google Ads campaign not found.' });
        return;
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('Delete Google Ads campaign failed:', err);
      res.status(500).json({ error: 'Could not delete Google Ads campaign.' });
    }
  },
);

export default router;

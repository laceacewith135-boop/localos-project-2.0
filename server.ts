import 'dotenv/config';
import { and, asc, eq } from 'drizzle-orm';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, initDbSchema } from './src/db/index.ts';
import { ensureMultiAccountSchema } from './src/db/migrate.ts';
import { organizations, websitePages, websites } from './src/db/schema.ts';
import agencyRoutes from './src/routes/agency.ts';
import aiRoutes from './src/routes/ai.ts';
import authRoutes from './src/routes/auth.ts';
import automationRoutes from './src/routes/automation.ts';
import businessRoutes from './src/routes/businesses.ts';
import calendarRoutes from './src/routes/calendar.ts';
import campaignRoutes from './src/routes/campaigns.ts';
import contactRoutes from './src/routes/contacts.ts';
import conversationRoutes from './src/routes/conversations.ts';
import dashboardRoutes from './src/routes/dashboard.ts';
import gbpRoutes from './src/routes/gbp.ts';
import googleAdsRoutes from './src/routes/google-ads.ts';
import integrationRoutes from './src/routes/integrations.ts';
import notificationRoutes from './src/routes/notifications.ts';
import organizationRoutes from './src/routes/organizations.ts';
import paymentRoutes from './src/routes/payments.ts';
import pipelineRoutes from './src/routes/pipeline.ts';
import portalRoutes from './src/routes/portal.ts';
import reportRoutes from './src/routes/reports.ts';
import reputationRoutes from './src/routes/reputation.ts';
import searchRoutes from './src/routes/search.ts';
import siteRoutes from './src/routes/sites.ts';
import socialRoutes from './src/routes/social.ts';
import taskRoutes from './src/routes/tasks.ts';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function resolvePublicSiteSeoHtml(params: {
  baseHtml: string;
  orgSlug: string;
  siteSlug: string;
  pageSlug?: string;
  origin: string;
}): Promise<string> {
  const [org] = await db
    .select({ id: organizations.id, name: organizations.name, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.slug, params.orgSlug))
    .limit(1);

  if (!org) return params.baseHtml;

  const [site] = await db
    .select()
    .from(websites)
    .where(
      and(
        eq(websites.organizationId, org.id),
        eq(websites.slug, params.siteSlug),
        eq(websites.status, 'PUBLISHED'),
      ),
    )
    .limit(1);

  if (!site) return params.baseHtml;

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

  const activePage =
    (params.pageSlug ? pages.find((p) => p.slug === params.pageSlug) : undefined) ||
    pages.find((p) => p.isHomePage) ||
    pages[0];

  if (!activePage) return params.baseHtml;

  const pageTitle = activePage.seo?.metaTitle || `${site.name} — ${site.industry}`;
  const pageDesc =
    activePage.seo?.metaDescription ||
    site.seoDefaults?.defaultDescription ||
    `${site.name} local ${site.industry} services.`;
  const canonicalUrl = site.customDomain
    ? `https://${site.customDomain}${activePage.isHomePage ? '/' : `/${activePage.slug}`}`
    : `${params.origin}/site/${org.slug}/${site.slug}${activePage.isHomePage ? '' : `/${activePage.slug}`}`;

  const schemaLd = {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: site.name,
    description: pageDesc,
    url: canonicalUrl,
    ...(site.footerConfig?.phone ? { telephone: site.footerConfig.phone } : {}),
    ...(site.footerConfig?.email ? { email: site.footerConfig.email } : {}),
    address: {
      '@type': 'PostalAddress',
      streetAddress: site.footerConfig?.address || '',
      addressLocality: site.seoDefaults?.city || '',
      addressRegion: site.seoDefaults?.region || '',
      addressCountry: site.seoDefaults?.country || 'US',
    },
    ...(site.footerConfig?.serviceAreas?.length
      ? { areaServed: site.footerConfig.serviceAreas }
      : {}),
    priceRange: site.seoDefaults?.priceRange || '$$',
  };

  const bootScript = `window.__LOCALGROWTH_SITE_CONTEXT__=${JSON.stringify({
    orgSlug: org.slug,
    siteSlug: site.slug,
    pageSlug: activePage.slug,
  }).replace(/</g, '\\u003c')};`;

  const seoHeadInject = `
    <link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />
    <meta name="robots" content="${activePage.seo?.noIndex ? 'noindex,nofollow' : 'index,follow'}" />
    <script type="application/ld+json">${JSON.stringify(schemaLd).replace(/</g, '\\u003c')}</script>
    <script>${bootScript}</script>`;

  let html = params.baseHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(pageTitle)}</title>`);
  html = html.replace(
    /<meta\s+name="description"[\s\S]*?\/>/i,
    `<meta name="description" content="${escapeHtmlAttr(pageDesc)}" />`,
  );
  html = html.replace(
    /<meta\s+property="og:title"[\s\S]*?\/>/i,
    `<meta property="og:title" content="${escapeHtmlAttr(activePage.seo?.ogTitle || pageTitle)}" />`,
  );
  html = html.replace(
    /<meta\s+property="og:description"[\s\S]*?\/>/i,
    `<meta property="og:description" content="${escapeHtmlAttr(activePage.seo?.ogDescription || pageDesc)}" />`,
  );
  html = html.replace('</head>', `${seoHeadInject}\n  </head>`);
  return html;
}

async function startServer() {
  await initDbSchema();
  await ensureMultiAccountSchema();

  const app = express();
  const port = Number(process.env['PORT'] || 3000);
  const isProd = process.env['NODE_ENV'] === 'production';

  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    // Local SPA still needs unsafe-inline for Vite/React in dev; frame-ancestors tightened.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' https: data: blob: ws: wss:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; font-src 'self' https: data:; img-src 'self' https: data: blob:; connect-src 'self' https: http://127.0.0.1:* http://localhost:* ws: wss:; frame-ancestors 'self';",
    );
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'LocalGrowth OS',
      phase: 8,
      multiAccount: true,
      database: 'pglite',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/agency', agencyRoutes);
  app.use('/api/organizations', organizationRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/businesses', businessRoutes);
  app.use('/api/contacts', contactRoutes);
  app.use('/api/pipeline', pipelineRoutes);
  app.use('/api/tasks', taskRoutes);
  app.use('/api/conversations', conversationRoutes);
  app.use('/api/campaigns', campaignRoutes);
  app.use('/api/calendar', calendarRoutes);
  app.use('/api/automation', automationRoutes);
  app.use('/api/gbp', gbpRoutes);
  app.use('/api/google-ads', googleAdsRoutes);
  app.use('/api/reputation', reputationRoutes);
  app.use('/api/sites', siteRoutes);
  app.use('/api/portal', portalRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/social', socialRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/integrations', integrationRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/search', searchRoutes);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.get(['/site/:orgSlug/:siteSlug', '/site/:orgSlug/:siteSlug/:pageSlug'], async (req, res, next) => {
      try {
        const rawHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        const origin = `${req.protocol}://${req.get('host') || `localhost:${port}`}`;
        const seoHtml = await resolvePublicSiteSeoHtml({
          baseHtml: rawHtml,
          orgSlug: String(req.params['orgSlug'] || ''),
          siteSlug: String(req.params['siteSlug'] || ''),
          pageSlug: req.params['pageSlug'] ? String(req.params['pageSlug']) : undefined,
          origin,
        });
        const transformed = await vite.transformIndexHtml(req.originalUrl, seoHtml);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));

      app.get(['/site/:orgSlug/:siteSlug', '/site/:orgSlug/:siteSlug/:pageSlug'], async (req, res) => {
        const rawHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
        const origin = `${req.protocol}://${req.get('host') || `localhost:${port}`}`;
        const seoHtml = await resolvePublicSiteSeoHtml({
          baseHtml: rawHtml,
          orgSlug: String(req.params['orgSlug'] || ''),
          siteSlug: String(req.params['siteSlug'] || ''),
          pageSlug: req.params['pageSlug'] ? String(req.params['pageSlug']) : undefined,
          origin,
        });
        res.status(200).set({ 'Content-Type': 'text/html' }).end(seoHtml);
      });

      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`LocalGrowth OS listening on http://localhost:${port}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start LocalGrowth OS server:', error);
  process.exit(1);
});

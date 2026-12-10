import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ensureMultiAccountSchema } from './src/db/migrate.ts';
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

async function startServer() {
  await ensureMultiAccountSchema();

  const app = express();
  const port = Number(process.env['PORT'] || 3000);
  const isProd = process.env['NODE_ENV'] === 'production';

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' https: data: blob: ws: wss:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; font-src 'self' https: data:; img-src 'self' https: data: blob:; connect-src 'self' https: http: ws: wss:; frame-ancestors *;",
    );
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'LocalGrowth OS',
      phase: 8,
      multiAccount: true,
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
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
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

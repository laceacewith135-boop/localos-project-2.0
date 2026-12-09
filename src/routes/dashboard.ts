import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../db/index.ts';
import {
  activityLogs,
  appointments,
  campaigns,
  contacts,
  conversations,
  deals,
  invoices,
  pipelineStages,
  reviews,
  tasks,
  users,
} from '../db/schema.ts';
import { canAccessModule } from '../lib/security.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
} from '../middleware/auth.ts';

const router = Router();

function resolveDateBounds(range: string, startParam?: string, endParam?: string) {
  const now = new Date();
  const end = endParam ? new Date(`${endParam}T23:59:59.999Z`) : now;

  if (range === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { start, end: now, label: 'Today' };
  }
  if (range === '7d') {
    return { start: new Date(now.getTime() - 7 * 86_400_000), end: now, label: 'Last 7 days' };
  }
  if (range === '90d') {
    return { start: new Date(now.getTime() - 90 * 86_400_000), end: now, label: 'Last 90 days' };
  }
  if (range === 'custom' && startParam && endParam) {
    const start = new Date(`${startParam}T00:00:00.000Z`);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      return { start, end, label: `${startParam} to ${endParam}` };
    }
  }
  return { start: new Date(now.getTime() - 30 * 86_400_000), end: now, label: 'Last 30 days' };
}

router.get(
  '/',
  requireAuth,
  requireOrganization,
  requireModuleAccess('dashboard', 'read'),
  async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  const perms = req.effectivePermissions!;
  const allowCrm = canAccessModule(perms, 'crm', 'read');
  const allowPipeline = canAccessModule(perms, 'pipeline', 'read');
  const allowPayments = canAccessModule(perms, 'payments', 'read');
  const allowCalendar = canAccessModule(perms, 'calendar', 'read');
  const allowTasks = canAccessModule(perms, 'tasks', 'read');
  const allowEmail = canAccessModule(perms, 'email_marketing', 'read');
  const allowReputation = canAccessModule(perms, 'reputation', 'read');
  const allowConversations = canAccessModule(perms, 'conversations', 'read');

  const range = typeof req.query['range'] === 'string' ? req.query['range'] : '30d';
  const startParam = typeof req.query['start'] === 'string' ? req.query['start'] : undefined;
  const endParam = typeof req.query['end'] === 'string' ? req.query['end'] : undefined;
  const { start, end, label } = resolveDateBounds(range, startParam, endParam);

  try {
    const [
      allContacts,
      rangeContacts,
      allDeals,
      stages,
      allInvoices,
      orgAppointments,
      orgTasks,
      orgCampaigns,
      orgReviews,
      orgConversations,
      recentActivity,
    ] = await Promise.all([
      allowCrm
        ? db.select().from(contacts).where(eq(contacts.organizationId, orgId))
        : Promise.resolve([]),
      allowCrm
        ? db
            .select()
            .from(contacts)
            .where(
              and(
                eq(contacts.organizationId, orgId),
                gte(contacts.createdAt, start),
                lte(contacts.createdAt, end),
              ),
            )
        : Promise.resolve([]),
      allowPipeline
        ? db.select().from(deals).where(eq(deals.organizationId, orgId))
        : Promise.resolve([]),
      allowPipeline
        ? db
            .select()
            .from(pipelineStages)
            .where(eq(pipelineStages.organizationId, orgId))
            .orderBy(pipelineStages.position)
        : Promise.resolve([]),
      allowPayments
        ? db.select().from(invoices).where(eq(invoices.organizationId, orgId))
        : Promise.resolve([]),
      allowCalendar
        ? db
            .select()
            .from(appointments)
            .where(eq(appointments.organizationId, orgId))
            .orderBy(appointments.startsAt)
        : Promise.resolve([]),
      allowTasks
        ? db
            .select()
            .from(tasks)
            .where(eq(tasks.organizationId, orgId))
            .orderBy(tasks.dueAt)
        : Promise.resolve([]),
      allowEmail
        ? db
            .select()
            .from(campaigns)
            .where(
              and(
                eq(campaigns.organizationId, orgId),
                gte(campaigns.createdAt, start),
                lte(campaigns.createdAt, end),
              ),
            )
        : Promise.resolve([]),
      allowReputation
        ? db
            .select()
            .from(reviews)
            .where(eq(reviews.organizationId, orgId))
            .orderBy(desc(reviews.reviewedAt))
        : Promise.resolve([]),
      allowConversations
        ? db
            .select()
            .from(conversations)
            .where(eq(conversations.organizationId, orgId))
            .orderBy(desc(conversations.lastMessageAt))
            .limit(6)
        : Promise.resolve([]),
      db
        .select({
          id: activityLogs.id,
          action: activityLogs.action,
          summary: activityLogs.summary,
          createdAt: activityLogs.createdAt,
          actorName: users.fullName,
        })
        .from(activityLogs)
        .leftJoin(users, eq(activityLogs.userId, users.id))
        .where(eq(activityLogs.organizationId, orgId))
        .orderBy(desc(activityLogs.createdAt))
        .limit(10),
    ]);

    const now = new Date();
    const inRange = (d: Date | null) => Boolean(d && d >= start && d <= end);

    const newLeads = rangeContacts.filter((c) => c.status === 'NEW_LEAD').length;
    const qualifiedLeads = rangeContacts.filter((c) => c.status === 'QUALIFIED').length;
    const activeClients = allContacts.filter((c) => c.status === 'ACTIVE_CLIENT').length;

    const openDeals = allDeals.filter((d) => d.status === 'OPEN');
    const wonDealsInRange = allDeals.filter(
      (d) => d.status === 'WON' && inRange(d.closedAt ?? d.createdAt),
    );
    const lostDealsInRange = allDeals.filter(
      (d) => d.status === 'LOST' && inRange(d.closedAt ?? d.createdAt),
    );
    const pipelineValueCents = openDeals.reduce((sum, d) => sum + d.valueCents, 0);

    const paidInvoicesInRange = allInvoices.filter(
      (inv) => inv.status === 'PAID' && inRange(inv.paidAt ?? inv.createdAt),
    );
    const totalRevenueCents = paidInvoicesInRange.reduce((sum, inv) => sum + inv.amountCents, 0);
    const mrrCents = allInvoices
      .filter((inv) => inv.isRecurring && inv.status === 'PAID')
      .reduce((sum, inv) => sum + inv.amountCents, 0);
    const outstandingInvoices = allInvoices.filter(
      (inv) => inv.status === 'SENT' || inv.status === 'OVERDUE',
    );
    const outstandingInvoicesCents = outstandingInvoices.reduce(
      (sum, inv) => sum + inv.amountCents,
      0,
    );

    const upcomingAppointments = orgAppointments
      .filter((a) => a.status === 'SCHEDULED' && a.startsAt >= now)
      .slice(0, 5);

    const pendingTasks = orgTasks.filter((t) => t.status !== 'DONE');
    const overdueTasksCount = pendingTasks.filter((t) => t.dueAt && t.dueAt < now).length;

    const sentCampaigns = orgCampaigns.filter((c) => c.status === 'SENT');
    const totalEmailsSent = sentCampaigns.reduce((s, c) => s + c.sentCount, 0);
    const totalOpens = sentCampaigns.reduce((s, c) => s + c.openCount, 0);
    const totalClicks = sentCampaigns.reduce((s, c) => s + c.clickCount, 0);

    const reviewsInRange = orgReviews.filter((r) => inRange(r.reviewedAt));
    const avgRating =
      orgReviews.length > 0
        ? Number(
            (orgReviews.reduce((s, r) => s + r.rating, 0) / orgReviews.length).toFixed(2),
          )
        : 0;
    const pendingReviewResponses = orgReviews.filter(
      (r) => r.responseStatus === 'PENDING',
    ).length;

    const stageSummary = stages.map((stage) => {
      const stageDeals = allDeals.filter((d) => d.stageId === stage.id);
      return {
        id: stage.id,
        name: stage.name,
        count: stageDeals.length,
        valueCents: stageDeals.reduce((sum, d) => sum + d.valueCents, 0),
        isWon: stage.isWon,
        isLost: stage.isLost,
      };
    });

    const hasSampleData =
      allContacts.some((c) => c.isSample) ||
      allDeals.some((d) => d.isSample) ||
      allInvoices.some((i) => i.isSample);

    res.json({
      dateRange: {
        range,
        label,
        start: start.toISOString(),
        end: end.toISOString(),
      },
      hasSampleData,
      metrics: {
        totalContacts: allContacts.length,
        newLeads,
        qualifiedLeads,
        activeClients,
        openOpportunities: openDeals.length,
        pipelineValueCents,
        dealsWon: wonDealsInRange.length,
        dealsLost: lostDealsInRange.length,
        totalRevenueCents,
        mrrCents,
        outstandingInvoicesCents,
        outstandingInvoicesCount: outstandingInvoices.length,
        upcomingAppointmentsCount: upcomingAppointments.length,
        pendingTasksCount: pendingTasks.length,
        overdueTasksCount,
        emailCampaignsSent: sentCampaigns.length,
        totalEmailsSent,
        emailOpenRate:
          totalEmailsSent > 0 ? Math.round((totalOpens / totalEmailsSent) * 100) : 0,
        emailClickRate:
          totalEmailsSent > 0 ? Math.round((totalClicks / totalEmailsSent) * 100) : 0,
        totalReviews: orgReviews.length,
        reviewsInRange: reviewsInRange.length,
        averageRating: avgRating,
        pendingReviewResponses,
      },
      stageSummary,
      upcomingAppointments,
      pendingTasks: pendingTasks.slice(0, 5),
      recentReviews: orgReviews.slice(0, 4),
      recentConversations: orgConversations,
      recentActivity,
    });
  } catch (error) {
    console.error('Dashboard aggregation failed:', error);
    res.status(500).json({ error: 'Failed to load dashboard metrics.' });
  }
});

export default router;

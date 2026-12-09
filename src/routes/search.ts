import { and, eq, ilike, or } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../db/index.ts';
import { businesses, contacts, deals, tasks } from '../db/schema.ts';
import { canAccessModule } from '../lib/security.ts';
import { type AuthRequest, requireAuth, requireOrganization } from '../middleware/auth.ts';

const router = Router();

router.get('/', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const queryText = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
  if (!queryText) {
    res.json({ contacts: [], businesses: [], deals: [], tasks: [] });
    return;
  }

  const pattern = `%${queryText}%`;
  const orgId = req.activeOrg!.id;
  const perms = req.effectivePermissions!;

  const canReadCrm = canAccessModule(perms, 'crm', 'read');
  const canReadLeads = canAccessModule(perms, 'lead_finder', 'read');
  const canReadPipeline = canAccessModule(perms, 'pipeline', 'read');
  const canReadTasks = canAccessModule(perms, 'tasks', 'read');

  try {
    const [matchedContacts, matchedBusinesses, matchedDeals, matchedTasks] = await Promise.all([
      canReadCrm
        ? db
            .select({
              id: contacts.id,
              firstName: contacts.firstName,
              lastName: contacts.lastName,
              businessName: contacts.businessName,
              email: contacts.email,
              status: contacts.status,
            })
            .from(contacts)
            .where(
              and(
                eq(contacts.organizationId, orgId),
                or(
                  ilike(contacts.firstName, pattern),
                  ilike(contacts.lastName, pattern),
                  ilike(contacts.businessName, pattern),
                  ilike(contacts.email, pattern),
                ),
              ),
            )
            .limit(6)
        : Promise.resolve([]),
      canReadLeads
        ? db
            .select({
              id: businesses.id,
              name: businesses.name,
              industry: businesses.industry,
              city: businesses.city,
              state: businesses.state,
            })
            .from(businesses)
            .where(
              and(
                eq(businesses.organizationId, orgId),
                or(
                  ilike(businesses.name, pattern),
                  ilike(businesses.industry, pattern),
                  ilike(businesses.city, pattern),
                ),
              ),
            )
            .limit(6)
        : Promise.resolve([]),
      canReadPipeline
        ? db
            .select({
              id: deals.id,
              title: deals.title,
              valueCents: deals.valueCents,
              status: deals.status,
            })
            .from(deals)
            .where(and(eq(deals.organizationId, orgId), ilike(deals.title, pattern)))
            .limit(6)
        : Promise.resolve([]),
      canReadTasks
        ? db
            .select({
              id: tasks.id,
              title: tasks.title,
              status: tasks.status,
              priority: tasks.priority,
            })
            .from(tasks)
            .where(and(eq(tasks.organizationId, orgId), ilike(tasks.title, pattern)))
            .limit(6)
        : Promise.resolve([]),
    ]);

    res.json({
      contacts: matchedContacts,
      businesses: matchedBusinesses,
      deals: matchedDeals,
      tasks: matchedTasks,
    });
  } catch (error) {
    console.error('Search failed:', error);
    res.status(500).json({ error: 'Search query failed.' });
  }
});

export default router;


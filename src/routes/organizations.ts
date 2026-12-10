import { and, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  activityLogs,
  businesses,
  contacts,
  deals,
  integrations,
  invoices,
  organizationMemberships,
  organizations,
  tasks,
  users,
} from '../db/schema.ts';
import { sanitizeIntegrationRecord } from '../lib/crypto.ts';
import { MODULE_KEYS, ROLES, computeInitials, hashPassword } from '../lib/security.ts';
import {
  clearSampleAgencyData,
  getUserOrganizations,
  logActivity,
  provisionOrganizationForUser,
  seedSampleAgencyData,
} from '../lib/tenant.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
  requireRole,
} from '../middleware/auth.ts';

const ADMIN_ROLES = [
  'OWNER',
  'AGENCY_OWNER',
  'ADMIN',
  'AGENCY_ADMIN',
  'ACCOUNT_OWNER',
  'ACCOUNT_ADMIN',
] as const;
const MANAGER_ROLES = [...ADMIN_ROLES, 'MANAGER'] as const;
const OWNER_ROLES = new Set(['OWNER', 'AGENCY_OWNER', 'ACCOUNT_OWNER']);

function sanitizeModulePermissions(raw?: Record<string, string>): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const validSet = new Set<string>(MODULE_KEYS);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (validSet.has(k) && (v === 'NONE' || v === 'READ' || v === 'WRITE')) {
      out[k] = v;
    }
  }
  return out;
}

const router = Router();

const createOrgSchema = z.object({
  name: z.string().trim().min(2).max(120),
  industryFocus: z.string().trim().min(2).max(160).optional(),
});

const updateOrgSchema = z.object({
  name: z.string().trim().min(2).max(120),
  industryFocus: z.string().trim().min(2).max(160),
  website: z.string().trim().max(240).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z.string().trim().max(254).default(''),
  address: z.string().trim().max(200).default(''),
  city: z.string().trim().max(100).default(''),
  state: z.string().trim().max(60).default(''),
  customDomain: z.string().trim().max(180).default(''),
  brandColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#1d4ed8'),
  timezone: z.string().trim().min(2).max(80).default('America/New_York'),
});

const addTeamMemberSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  role: z.enum(ROLES),
  jobTitle: z.string().trim().min(2).max(100).default('Specialist'),
  password: z.string().min(8).max(128).optional(),
  modulePermissions: z.record(z.string(), z.enum(['NONE', 'READ', 'WRITE'])).optional(),
});

const updateMemberRoleSchema = z.object({
  role: z.enum(ROLES),
  modulePermissions: z.record(z.string(), z.enum(['NONE', 'READ', 'WRITE'])).optional(),
});

router.get('/', requireAuth, async (req: AuthRequest, res) => {
  try {
    const orgs = await getUserOrganizations(req.authUser!.id);
    res.json({ organizations: orgs });
  } catch (error) {
    console.error('Failed to list organizations:', error);
    res.status(500).json({ error: 'Failed to load workspaces.' });
  }
});

router.post('/', requireAuth, async (req: AuthRequest, res) => {
  const parsed = createOrgSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid workspace name.' });
    return;
  }

  try {
    const org = await provisionOrganizationForUser(req.authUser!.id, parsed.data.name, 'OWNER');
    if (parsed.data.industryFocus) {
      await db
        .update(organizations)
        .set({ industryFocus: parsed.data.industryFocus })
        .where(eq(organizations.id, org.id));
    }
    const orgs = await getUserOrganizations(req.authUser!.id);
    res.status(201).json({ organization: org, organizations: orgs });
  } catch (error) {
    console.error('Failed to create organization:', error);
    res.status(500).json({ error: 'Could not create workspace.' });
  }
});

router.patch(
  '/current',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  requireModuleAccess('settings', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = updateOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid agency settings.' });
      return;
    }

    try {
      const [updated] = await db
        .update(organizations)
        .set({
          name: parsed.data.name,
          industryFocus: parsed.data.industryFocus,
          website: parsed.data.website,
          phone: parsed.data.phone,
          email: parsed.data.email,
          address: parsed.data.address,
          city: parsed.data.city,
          state: parsed.data.state,
          customDomain: parsed.data.customDomain,
          brandColor: parsed.data.brandColor,
          timezone: parsed.data.timezone,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, req.activeOrg!.id))
        .returning();

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'organization.updated',
        entityType: 'organization',
        entityId: String(req.activeOrg!.id),
        summary: `Updated agency profile for ${updated.name}`,
      });

      res.json({ organization: updated });
    } catch (error) {
      console.error('Failed to update organization:', error);
      res.status(500).json({ error: 'Could not save agency settings.' });
    }
  },
);

router.get(
  '/current/team',
  requireAuth,
  requireOrganization,
  requireModuleAccess('team', 'read'),
  async (req: AuthRequest, res) => {
    try {
      const members = await db
        .select({
          membershipId: organizationMemberships.id,
          role: organizationMemberships.role,
          modulePermissions: organizationMemberships.modulePermissions,
          isEmployeeAssignment: organizationMemberships.isEmployeeAssignment,
          joinedAt: organizationMemberships.createdAt,
          userId: users.id,
          email: users.email,
          fullName: users.fullName,
          avatarInitials: users.avatarInitials,
          jobTitle: users.jobTitle,
          isActive: users.isActive,
          lastLoginAt: users.lastLoginAt,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(eq(organizationMemberships.organizationId, req.activeOrg!.id))
        .orderBy(organizationMemberships.createdAt);

      res.json({ members });
    } catch (error) {
      console.error('Failed to load team:', error);
      res.status(500).json({ error: 'Failed to load team members.' });
    }
  },
);

router.post(
  '/current/team',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  requireModuleAccess('team', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = addTeamMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid member details.' });
      return;
    }

    const email = parsed.data.email.toLowerCase();

    try {
      const existingUsers = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      let memberUser = existingUsers[0];
      if (!memberUser) {
        const [created] = await db
          .insert(users)
          .values({
            email,
            fullName: parsed.data.fullName,
            avatarInitials: computeInitials(parsed.data.fullName),
            jobTitle: parsed.data.jobTitle,
            passwordHash: parsed.data.password ? hashPassword(parsed.data.password) : null,
          })
          .returning();
        memberUser = created;
      } else if (parsed.data.password && !memberUser.passwordHash) {
        const [updated] = await db
          .update(users)
          .set({ passwordHash: hashPassword(parsed.data.password) })
          .where(eq(users.id, memberUser.id))
          .returning();
        memberUser = updated;
      }

      const existingMembership = await db
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, req.activeOrg!.id),
            eq(organizationMemberships.userId, memberUser.id),
          ),
        )
        .limit(1);

      if (existingMembership.length > 0) {
        res.status(409).json({ error: 'This user is already a member of the workspace.' });
        return;
      }

      const sanitizedPerms = sanitizeModulePermissions(parsed.data.modulePermissions);
      const [membership] = await db
        .insert(organizationMemberships)
        .values({
          organizationId: req.activeOrg!.id,
          userId: memberUser.id,
          role: parsed.data.role,
          modulePermissions: sanitizedPerms,
        })
        .returning();

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'team.member_added',
        entityType: 'membership',
        entityId: String(membership.id),
        summary: `Added ${memberUser.fullName} (${parsed.data.role}) to workspace`,
      });

      res.status(201).json({
        member: {
          membershipId: membership.id,
          role: membership.role,
          modulePermissions: membership.modulePermissions,
          isEmployeeAssignment: membership.isEmployeeAssignment,
          joinedAt: membership.createdAt,
          userId: memberUser.id,
          email: memberUser.email,
          fullName: memberUser.fullName,
          avatarInitials: memberUser.avatarInitials,
          jobTitle: memberUser.jobTitle,
          isActive: memberUser.isActive,
          lastLoginAt: memberUser.lastLoginAt,
        },
      });
    } catch (error) {
      console.error('Failed to add team member:', error);
      res.status(500).json({ error: 'Could not add team member.' });
    }
  },
);

router.patch(
  '/current/team/:memberId',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  requireModuleAccess('team', 'write'),
  async (req: AuthRequest, res) => {
    const membershipId = Number(req.params['memberId']);
    if (!Number.isInteger(membershipId) || membershipId <= 0) {
      res.status(400).json({ error: 'Invalid team member ID.' });
      return;
    }

    const parsed = updateMemberRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role selected.' });
      return;
    }

    try {
      const targetRows = await db
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, req.activeOrg!.id),
          ),
        )
        .limit(1);

      if (targetRows.length === 0) {
        res.status(404).json({ error: 'Team member not found in this workspace.' });
        return;
      }

      if (OWNER_ROLES.has(targetRows[0].role) && !OWNER_ROLES.has(parsed.data.role)) {
        const allMembers = await db
          .select()
          .from(organizationMemberships)
          .where(eq(organizationMemberships.organizationId, req.activeOrg!.id));
        const owners = allMembers.filter((m) => OWNER_ROLES.has(m.role));
        if (owners.length <= 1) {
          res.status(400).json({ error: 'At least one Owner is required.' });
          return;
        }
      }

      const nextSet: Partial<typeof organizationMemberships.$inferInsert> = {
        role: parsed.data.role,
      };
      if (parsed.data.modulePermissions !== undefined) {
        nextSet.modulePermissions = sanitizeModulePermissions(parsed.data.modulePermissions);
      }

      const [updated] = await db
        .update(organizationMemberships)
        .set(nextSet)
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, req.activeOrg!.id),
          ),
        )
        .returning();

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'team.role_updated',
        entityType: 'membership',
        entityId: String(membershipId),
        summary: `Updated member role to ${parsed.data.role}`,
      });

      res.json({ membership: updated });
    } catch (error) {
      console.error('Failed to update role:', error);
      res.status(500).json({ error: 'Could not update member role.' });
    }
  },
);

router.delete(
  '/current/team/:memberId',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  requireModuleAccess('team', 'write'),
  async (req: AuthRequest, res) => {
    const membershipId = Number(req.params['memberId']);
    if (!Number.isInteger(membershipId) || membershipId <= 0) {
      res.status(400).json({ error: 'Invalid team member ID.' });
      return;
    }

    try {
      const targetRows = await db
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, req.activeOrg!.id),
          ),
        )
        .limit(1);

      if (targetRows.length === 0) {
        res.status(404).json({ error: 'Team member not found.' });
        return;
      }

      if (OWNER_ROLES.has(targetRows[0].role)) {
        const allMembers = await db
          .select()
          .from(organizationMemberships)
          .where(eq(organizationMemberships.organizationId, req.activeOrg!.id));
        const owners = allMembers.filter((m) => OWNER_ROLES.has(m.role));
        if (owners.length <= 1) {
          res.status(400).json({ error: 'Cannot remove the sole Owner.' });
          return;
        }
      }

      await db
        .delete(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, req.activeOrg!.id),
          ),
        );

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: 'team.member_removed',
        entityType: 'membership',
        entityId: String(membershipId),
        summary: 'Removed a team member from workspace',
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Failed to remove member:', error);
      res.status(500).json({ error: 'Could not remove team member.' });
    }
  },
);

router.get('/current/activity', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  try {
    const logs = await db
      .select({
        id: activityLogs.id,
        action: activityLogs.action,
        entityType: activityLogs.entityType,
        summary: activityLogs.summary,
        createdAt: activityLogs.createdAt,
        actorName: users.fullName,
      })
      .from(activityLogs)
      .leftJoin(users, eq(activityLogs.userId, users.id))
      .where(eq(activityLogs.organizationId, req.activeOrg!.id))
      .orderBy(desc(activityLogs.createdAt))
      .limit(40);

    res.json({ logs });
  } catch (error) {
    console.error('Failed to fetch activity logs:', error);
    res.status(500).json({ error: 'Failed to load activity history.' });
  }
});

router.post(
  '/current/sample-data',
  requireAuth,
  requireOrganization,
  requireRole(MANAGER_ROLES),
  async (req: AuthRequest, res) => {
    try {
      const result = await seedSampleAgencyData(req.activeOrg!.id, req.authUser!.id);
      res.json({ ok: true, ...result });
    } catch (error) {
      console.error('Failed to load sample data:', error);
      res.status(500).json({ error: 'Failed to load sample data.' });
    }
  },
);

router.delete(
  '/current/sample-data',
  requireAuth,
  requireOrganization,
  requireRole(MANAGER_ROLES),
  async (req: AuthRequest, res) => {
    try {
      await clearSampleAgencyData(req.activeOrg!.id, req.authUser!.id);
      res.json({ ok: true });
    } catch (error) {
      console.error('Failed to clear sample data:', error);
      res.status(500).json({ error: 'Failed to clear sample data.' });
    }
  },
);

router.get(
  '/current/export',
  requireAuth,
  requireOrganization,
  requireRole(ADMIN_ROLES),
  requireModuleAccess('settings', 'read'),
  async (req: AuthRequest, res) => {
    try {
      const orgId = req.activeOrg!.id;
      const [orgBusinesses, orgContacts, orgDeals, orgTasks, orgInvoices, orgIntegrations] =
        await Promise.all([
          db.select().from(businesses).where(eq(businesses.organizationId, orgId)),
          db.select().from(contacts).where(eq(contacts.organizationId, orgId)),
          db.select().from(deals).where(eq(deals.organizationId, orgId)),
          db.select().from(tasks).where(eq(tasks.organizationId, orgId)),
          db.select().from(invoices).where(eq(invoices.organizationId, orgId)),
          db.select().from(integrations).where(eq(integrations.organizationId, orgId)),
        ]);

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'organization.exported',
        entityType: 'organization',
        entityId: String(orgId),
        summary: 'Exported workspace JSON backup',
      });

      res.json({
        exportedAt: new Date().toISOString(),
        organization: req.activeOrg,
        businesses: orgBusinesses,
        contacts: orgContacts,
        deals: orgDeals,
        tasks: orgTasks,
        invoices: orgInvoices,
        integrations: orgIntegrations.map(sanitizeIntegrationRecord),
      });
    } catch (error) {
      console.error('Export failed:', error);
      res.status(500).json({ error: 'Could not generate workspace export.' });
    }
  },
);

export default router;

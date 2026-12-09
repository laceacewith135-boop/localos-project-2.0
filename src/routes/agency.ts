import { and, desc, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  activityLogs,
  appointments,
  contacts,
  deals,
  invoices,
  organizationMemberships,
  organizations,
  users,
} from '../db/schema.ts';
import {
  ACCOUNT_STATUSES,
  CLIENT_ROLES,
  DEFAULT_ENABLED_MODULES,
  MODULE_KEYS,
  ROLES,
  computeInitials,
  hashPassword,
  isAgencyAdminRole,
  normalizeEnabledModules,
} from '../lib/security.ts';
import { logActivity, provisionOrganizationForUser } from '../lib/tenant.ts';
import { type AuthRequest, requireAgencyAccess, requireAuth } from '../middleware/auth.ts';

const router = Router();

const moduleFlagsSchema = z.record(z.string(), z.boolean());
const modulePermissionsSchema = z.record(z.string(), z.enum(['NONE', 'READ', 'WRITE']));

const createSubAccountSchema = z.object({
  name: z.string().trim().min(2).max(120),
  industryFocus: z.string().trim().min(2).max(160).default('Home Services'),
  primaryContactName: z.string().trim().max(120).default(''),
  primaryContactEmail: z.string().trim().max(254).default(''),
  website: z.string().trim().max(240).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z.string().trim().max(254).default(''),
  address: z.string().trim().max(200).default(''),
  city: z.string().trim().max(100).default(''),
  state: z.string().trim().max(60).default(''),
  notes: z.string().trim().max(2000).default(''),
  brandColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#1d4ed8'),
  timezone: z.string().trim().min(2).max(80).default('America/New_York'),
  enabledModules: moduleFlagsSchema.optional(),
  assignedEmployeeIds: z.array(z.number().int().positive()).max(50).optional(),
  clientLogin: z
    .object({
      fullName: z.string().trim().min(2).max(120),
      email: z.string().trim().email().max(254),
      password: z.string().min(8).max(128).optional(),
      role: z.enum(CLIENT_ROLES).default('ACCOUNT_OWNER'),
    })
    .optional(),
});

const updateSubAccountSchema = z.object({
  name: z.string().trim().min(2).max(120),
  industryFocus: z.string().trim().min(2).max(160),
  primaryContactName: z.string().trim().max(120).default(''),
  primaryContactEmail: z.string().trim().max(254).default(''),
  website: z.string().trim().max(240).default(''),
  phone: z.string().trim().max(40).default(''),
  email: z.string().trim().max(254).default(''),
  address: z.string().trim().max(200).default(''),
  city: z.string().trim().max(100).default(''),
  state: z.string().trim().max(60).default(''),
  notes: z.string().trim().max(2000).default(''),
  brandColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#1d4ed8'),
  timezone: z.string().trim().min(2).max(80).default('America/New_York'),
});

const updateStatusSchema = z.object({
  status: z.enum(ACCOUNT_STATUSES),
});

const addEmployeeSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  role: z.enum(['AGENCY_OWNER', 'AGENCY_ADMIN', 'AGENCY_EMPLOYEE', 'OWNER', 'ADMIN', 'MANAGER', 'SALES_REP', 'MARKETING_SPECIALIST']).default('AGENCY_EMPLOYEE'),
  jobTitle: z.string().trim().min(2).max(100).default('Account Specialist'),
  password: z.string().min(8).max(128).optional(),
  subAccountIds: z.array(z.number().int().positive()).max(100).optional(),
});

const saveAssignmentsSchema = z.object({
  assignments: z
    .array(
      z.object({
        userId: z.number().int().positive(),
        role: z.enum(ROLES).default('AGENCY_EMPLOYEE'),
        modulePermissions: modulePermissionsSchema.optional(),
      }),
    )
    .max(100),
});

const upsertClientUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  role: z.enum(CLIENT_ROLES).default('ACCOUNT_OWNER'),
  jobTitle: z.string().trim().min(2).max(100).default('Client User'),
  password: z.string().min(8).max(128).optional(),
  modulePermissions: modulePermissionsSchema.optional(),
});

const updateClientUserSchema = z.object({
  role: z.enum(CLIENT_ROLES).optional(),
  modulePermissions: modulePermissionsSchema.optional(),
  password: z.string().min(8).max(128).optional(),
});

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

async function resolveAgencySubAccount(agencyId: number, subAccountId: number) {
  const [sub] = await db
    .select()
    .from(organizations)
    .where(
      and(
        eq(organizations.id, subAccountId),
        eq(organizations.accountType, 'SUB_ACCOUNT'),
        eq(organizations.parentAgencyId, agencyId),
      ),
    )
    .limit(1);
  return sub ?? null;
}

router.get(
  '/dashboard',
  requireAuth,
  requireAgencyAccess(true),
  async (req: AuthRequest, res) => {
    const agencyId = req.agencyOrg!.id;
    const isAdmin = isAgencyAdminRole(req.agencyRole!);

    try {
      let subAccountRows = await db
        .select()
        .from(organizations)
        .where(
          and(
            eq(organizations.accountType, 'SUB_ACCOUNT'),
            eq(organizations.parentAgencyId, agencyId),
          ),
        )
        .orderBy(desc(organizations.updatedAt));

      if (!isAdmin) {
        const assignedRows = await db
          .select({ organizationId: organizationMemberships.organizationId })
          .from(organizationMemberships)
          .where(eq(organizationMemberships.userId, req.authUser!.id));
        const assignedIds = new Set(assignedRows.map((r) => r.organizationId));
        subAccountRows = subAccountRows.filter((s) => assignedIds.has(s.id));
      }

      const subIds = subAccountRows.map((s) => s.id);
      const scopeOrgIds = [agencyId, ...subIds];

      const [
        allContacts,
        allDeals,
        allAppointments,
        allInvoices,
        allMemberships,
        recentActivityRows,
      ] = await Promise.all([
        subIds.length > 0
          ? db
              .select({ id: contacts.id, organizationId: contacts.organizationId })
              .from(contacts)
              .where(inArray(contacts.organizationId, subIds))
          : Promise.resolve([]),
        subIds.length > 0
          ? db
              .select({
                id: deals.id,
                organizationId: deals.organizationId,
                status: deals.status,
                valueCents: deals.valueCents,
              })
              .from(deals)
              .where(inArray(deals.organizationId, subIds))
          : Promise.resolve([]),
        subIds.length > 0
          ? db
              .select({
                id: appointments.id,
                organizationId: appointments.organizationId,
                status: appointments.status,
              })
              .from(appointments)
              .where(inArray(appointments.organizationId, subIds))
          : Promise.resolve([]),
        subIds.length > 0
          ? db
              .select({
                id: invoices.id,
                organizationId: invoices.organizationId,
                status: invoices.status,
                amountCents: invoices.amountCents,
              })
              .from(invoices)
              .where(inArray(invoices.organizationId, subIds))
          : Promise.resolve([]),
        subIds.length > 0
          ? db
              .select({
                id: organizationMemberships.id,
                organizationId: organizationMemberships.organizationId,
                userId: organizationMemberships.userId,
                role: organizationMemberships.role,
                isEmployeeAssignment: organizationMemberships.isEmployeeAssignment,
                fullName: users.fullName,
                email: users.email,
                avatarInitials: users.avatarInitials,
              })
              .from(organizationMemberships)
              .innerJoin(users, eq(organizationMemberships.userId, users.id))
              .where(inArray(organizationMemberships.organizationId, subIds))
          : Promise.resolve([]),
        db
          .select({
            id: activityLogs.id,
            organizationId: activityLogs.organizationId,
            action: activityLogs.action,
            entityType: activityLogs.entityType,
            summary: activityLogs.summary,
            createdAt: activityLogs.createdAt,
            actorName: users.fullName,
          })
          .from(activityLogs)
          .leftJoin(users, eq(activityLogs.userId, users.id))
          .where(inArray(activityLogs.organizationId, scopeOrgIds))
          .orderBy(desc(activityLogs.createdAt))
          .limit(30),
      ]);

      const orgNameById = new Map<number, string>([
        [agencyId, req.agencyOrg!.name],
        ...subAccountRows.map((s) => [s.id, s.name] as const),
      ]);

      const subAccounts = subAccountRows.map((sub) => {
        const subContacts = allContacts.filter((c) => c.organizationId === sub.id);
        const subDeals = allDeals.filter((d) => d.organizationId === sub.id);
        const subOpenDeals = subDeals.filter((d) => d.status === 'OPEN');
        const subAppts = allAppointments.filter((a) => a.organizationId === sub.id);
        const subInvoices = allInvoices.filter((i) => i.organizationId === sub.id);
        const subPaidCents = subInvoices
          .filter((i) => i.status === 'PAID')
          .reduce((sum, i) => sum + i.amountCents, 0);
        const subOutstandingCents = subInvoices
          .filter((i) => i.status === 'SENT' || i.status === 'OVERDUE')
          .reduce((sum, i) => sum + i.amountCents, 0);
        const subMembers = allMemberships.filter((m) => m.organizationId === sub.id);
        const assignedEmployees = subMembers.filter((m) => m.isEmployeeAssignment);
        const clientUsers = subMembers.filter((m) => !m.isEmployeeAssignment);
        const enabledModules = normalizeEnabledModules(sub.enabledModules);
        const enabledModuleCount = Object.values(enabledModules).filter(Boolean).length;
        const latestLog = recentActivityRows.find((l) => l.organizationId === sub.id);

        return {
          ...sub,
          enabledModules,
          metrics: {
            leadsCount: subContacts.length,
            openOpportunitiesCount: subOpenDeals.length,
            pipelineValueCents: subOpenDeals.reduce((sum, d) => sum + d.valueCents, 0),
            appointmentsCount: subAppts.length,
            revenueCents: subPaidCents,
            outstandingInvoicesCents: subOutstandingCents,
          },
          assignedEmployees: assignedEmployees.map((e) => ({
            userId: e.userId,
            fullName: e.fullName,
            email: e.email,
            avatarInitials: e.avatarInitials,
            role: e.role,
          })),
          clientUsersCount: clientUsers.length,
          enabledModuleCount,
          lastActivityAt: latestLog?.createdAt ?? sub.updatedAt,
        };
      });

      const activeAccounts = subAccountRows.filter((s) => s.status === 'ACTIVE').length;
      const suspendedAccounts = subAccountRows.filter((s) => s.status === 'SUSPENDED').length;
      const archivedAccounts = subAccountRows.filter((s) => s.status === 'ARCHIVED').length;

      const openDeals = allDeals.filter((d) => d.status === 'OPEN');
      const paidInvoices = allInvoices.filter((i) => i.status === 'PAID');
      const outstandingInvoices = allInvoices.filter(
        (i) => i.status === 'SENT' || i.status === 'OVERDUE',
      );

      res.json({
        agency: req.agencyOrg,
        agencyRole: req.agencyRole,
        canManageAgency: isAdmin,
        metrics: {
          totalClients: subAccountRows.length,
          activeAccounts,
          suspendedAccounts,
          archivedAccounts,
          totalLeads: allContacts.length,
          totalOpportunities: openDeals.length,
          pipelineValueCents: openDeals.reduce((sum, d) => sum + d.valueCents, 0),
          totalAppointments: allAppointments.length,
          totalRevenueCents: paidInvoices.reduce((sum, i) => sum + i.amountCents, 0),
          outstandingInvoicesCents: outstandingInvoices.reduce((sum, i) => sum + i.amountCents, 0),
          outstandingInvoicesCount: outstandingInvoices.length,
        },
        subAccounts,
        recentActivity: recentActivityRows.map((log) => ({
          ...log,
          organizationName: orgNameById.get(log.organizationId) ?? 'Workspace',
        })),
      });
    } catch (error) {
      console.error('Agency dashboard load failed:', error);
      res.status(500).json({ error: 'Failed to load agency dashboard.' });
    }
  },
);

router.post(
  '/sub-accounts',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const parsed = createSubAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid sub-account data.' });
      return;
    }

    const data = parsed.data;
    const agencyId = req.agencyOrg!.id;

    try {
      const subAccount = await provisionOrganizationForUser(
        req.authUser!.id,
        data.name,
        'ACCOUNT_OWNER',
        {
          accountType: 'SUB_ACCOUNT',
          parentAgencyId: agencyId,
          industryFocus: data.industryFocus,
          primaryContactName: data.primaryContactName,
          primaryContactEmail: data.primaryContactEmail,
          website: data.website,
          phone: data.phone,
          email: data.email,
          address: data.address,
          city: data.city,
          state: data.state,
          notes: data.notes,
          brandColor: data.brandColor,
          timezone: data.timezone,
          enabledModules: normalizeEnabledModules(data.enabledModules ?? DEFAULT_ENABLED_MODULES),
          skipCreatorMembership: true,
          actorUserId: req.authUser!.id,
        },
      );

      // Assign selected agency employees (must belong to the parent agency)
      if (data.assignedEmployeeIds && data.assignedEmployeeIds.length > 0) {
        const validAgencyMembers = await db
          .select({ userId: organizationMemberships.userId })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, agencyId),
              inArray(organizationMemberships.userId, data.assignedEmployeeIds),
            ),
          );

        for (const member of validAgencyMembers) {
          await db
            .insert(organizationMemberships)
            .values({
              organizationId: subAccount.id,
              userId: member.userId,
              role: 'AGENCY_EMPLOYEE',
              isEmployeeAssignment: true,
            })
            .onConflictDoNothing();
        }
      }

      // Optional dedicated client login provisioning
      if (data.clientLogin) {
        const clientEmail = data.clientLogin.email.toLowerCase();
        const existingUsers = await db
          .select()
          .from(users)
          .where(eq(users.email, clientEmail))
          .limit(1);

        let clientUser = existingUsers[0];
        if (!clientUser) {
          const [created] = await db
            .insert(users)
            .values({
              email: clientEmail,
              fullName: data.clientLogin.fullName,
              avatarInitials: computeInitials(data.clientLogin.fullName),
              jobTitle: 'Client Owner',
              passwordHash: data.clientLogin.password
                ? hashPassword(data.clientLogin.password)
                : null,
            })
            .returning();
          clientUser = created;
        } else if (data.clientLogin.password && !clientUser.passwordHash) {
          const [updated] = await db
            .update(users)
            .set({ passwordHash: hashPassword(data.clientLogin.password) })
            .where(eq(users.id, clientUser.id))
            .returning();
          clientUser = updated;
        }

        await db
          .insert(organizationMemberships)
          .values({
            organizationId: subAccount.id,
            userId: clientUser.id,
            role: data.clientLogin.role,
            isEmployeeAssignment: false,
          })
          .onConflictDoNothing();
      }

      await logActivity({
        organizationId: agencyId,
        userId: req.authUser!.id,
        action: 'agency.sub_account_created',
        entityType: 'organization',
        entityId: String(subAccount.id),
        summary: `Provisioned client sub-account "${subAccount.name}"`,
      });

      res.status(201).json({ subAccount });
    } catch (error) {
      console.error('Failed to create client sub-account:', error);
      res.status(500).json({ error: 'Could not create client sub-account.' });
    }
  },
);

router.patch(
  '/sub-accounts/:id',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account ID.' });
      return;
    }

    const parsed = updateSubAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid sub-account details.' });
      return;
    }

    try {
      const existing = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!existing) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      const [updated] = await db
        .update(organizations)
        .set({
          name: parsed.data.name,
          industryFocus: parsed.data.industryFocus,
          primaryContactName: parsed.data.primaryContactName,
          primaryContactEmail: parsed.data.primaryContactEmail,
          website: parsed.data.website,
          phone: parsed.data.phone,
          email: parsed.data.email,
          address: parsed.data.address,
          city: parsed.data.city,
          state: parsed.data.state,
          notes: parsed.data.notes,
          brandColor: parsed.data.brandColor,
          timezone: parsed.data.timezone,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, subId))
        .returning();

      await Promise.all([
        logActivity({
          organizationId: req.agencyOrg!.id,
          userId: req.authUser!.id,
          action: 'agency.sub_account_updated',
          entityType: 'organization',
          entityId: String(subId),
          summary: `Updated details for sub-account "${updated.name}"`,
        }),
        logActivity({
          organizationId: subId,
          userId: req.authUser!.id,
          action: 'sub_account.updated',
          entityType: 'organization',
          entityId: String(subId),
          summary: `Agency updated workspace profile for ${updated.name}`,
        }),
      ]);

      res.json({ subAccount: updated });
    } catch (error) {
      console.error('Failed to update sub-account:', error);
      res.status(500).json({ error: 'Could not update client sub-account.' });
    }
  },
);

router.patch(
  '/sub-accounts/:id/status',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account ID.' });
      return;
    }

    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid account status.' });
      return;
    }

    try {
      const existing = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!existing) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      const nextStatus = parsed.data.status;
      const now = new Date();
      const [updated] = await db
        .update(organizations)
        .set({
          status: nextStatus,
          suspendedAt: nextStatus === 'SUSPENDED' ? now : nextStatus === 'ACTIVE' ? null : existing.suspendedAt,
          archivedAt: nextStatus === 'ARCHIVED' ? now : nextStatus === 'ACTIVE' ? null : existing.archivedAt,
          updatedAt: now,
        })
        .where(eq(organizations.id, subId))
        .returning();

      const actionLabel =
        nextStatus === 'SUSPENDED'
          ? 'Suspended'
          : nextStatus === 'ARCHIVED'
            ? 'Archived'
            : 'Reactivated';

      await Promise.all([
        logActivity({
          organizationId: req.agencyOrg!.id,
          userId: req.authUser!.id,
          action: `agency.sub_account_${nextStatus.toLowerCase()}`,
          entityType: 'organization',
          entityId: String(subId),
          summary: `${actionLabel} client sub-account "${updated.name}"`,
        }),
        logActivity({
          organizationId: subId,
          userId: req.authUser!.id,
          action: `sub_account.${nextStatus.toLowerCase()}`,
          entityType: 'organization',
          entityId: String(subId),
          summary: `${actionLabel} workspace status`,
        }),
      ]);

      res.json({ subAccount: updated });
    } catch (error) {
      console.error('Failed to change sub-account status:', error);
      res.status(500).json({ error: 'Could not update sub-account status.' });
    }
  },
);

router.patch(
  '/sub-accounts/:id/modules',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account ID.' });
      return;
    }

    const parsed = z.object({ enabledModules: moduleFlagsSchema }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid module configuration.' });
      return;
    }

    try {
      const existing = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!existing) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      const normalized = normalizeEnabledModules(parsed.data.enabledModules);
      const [updated] = await db
        .update(organizations)
        .set({ enabledModules: normalized, updatedAt: new Date() })
        .where(eq(organizations.id, subId))
        .returning();

      await Promise.all([
        logActivity({
          organizationId: req.agencyOrg!.id,
          userId: req.authUser!.id,
          action: 'agency.sub_account_modules_updated',
          entityType: 'organization',
          entityId: String(subId),
          summary: `Updated enabled feature modules for "${updated.name}"`,
        }),
        logActivity({
          organizationId: subId,
          userId: req.authUser!.id,
          action: 'sub_account.modules_updated',
          entityType: 'organization',
          entityId: String(subId),
          summary: 'Updated feature access modules',
        }),
      ]);

      res.json({ subAccount: { ...updated, enabledModules: normalized } });
    } catch (error) {
      console.error('Failed to update sub-account modules:', error);
      res.status(500).json({ error: 'Could not update sub-account modules.' });
    }
  },
);

router.get(
  '/employees',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const agencyId = req.agencyOrg!.id;
    try {
      const agencyMembers = await db
        .select({
          membershipId: organizationMemberships.id,
          userId: users.id,
          email: users.email,
          fullName: users.fullName,
          avatarInitials: users.avatarInitials,
          jobTitle: users.jobTitle,
          role: organizationMemberships.role,
          isActive: users.isActive,
          lastLoginAt: users.lastLoginAt,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(eq(organizationMemberships.organizationId, agencyId));

      const subAccounts = await db
        .select({ id: organizations.id, name: organizations.name })
        .from(organizations)
        .where(
          and(
            eq(organizations.accountType, 'SUB_ACCOUNT'),
            eq(organizations.parentAgencyId, agencyId),
          ),
        );

      const subIds = subAccounts.map((s) => s.id);
      const subNameMap = new Map(subAccounts.map((s) => [s.id, s.name]));

      const subMemberships =
        subIds.length > 0
          ? await db
              .select({
                userId: organizationMemberships.userId,
                organizationId: organizationMemberships.organizationId,
                role: organizationMemberships.role,
                modulePermissions: organizationMemberships.modulePermissions,
              })
              .from(organizationMemberships)
              .where(inArray(organizationMemberships.organizationId, subIds))
          : [];

      const employees = agencyMembers.map((member) => ({
        ...member,
        assignedSubAccounts: subMemberships
          .filter((sm) => sm.userId === member.userId)
          .map((sm) => ({
            organizationId: sm.organizationId,
            name: subNameMap.get(sm.organizationId) ?? 'Sub-Account',
            role: sm.role,
            modulePermissions: sm.modulePermissions,
          })),
      }));

      res.json({ employees });
    } catch (error) {
      console.error('Failed to list agency employees:', error);
      res.status(500).json({ error: 'Could not load agency employees.' });
    }
  },
);

router.post(
  '/employees',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const parsed = addEmployeeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid employee details.' });
      return;
    }

    const agencyId = req.agencyOrg!.id;
    const email = parsed.data.email.toLowerCase();

    try {
      const existingUsers = await db.select().from(users).where(eq(users.email, email)).limit(1);
      let employeeUser = existingUsers[0];
      if (!employeeUser) {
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
        employeeUser = created;
      } else if (parsed.data.password && !employeeUser.passwordHash) {
        const [updated] = await db
          .update(users)
          .set({ passwordHash: hashPassword(parsed.data.password) })
          .where(eq(users.id, employeeUser.id))
          .returning();
        employeeUser = updated;
      }

      const [existingAgencyMembership] = await db
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, agencyId),
            eq(organizationMemberships.userId, employeeUser.id),
          ),
        )
        .limit(1);

      if (!existingAgencyMembership) {
        await db.insert(organizationMemberships).values({
          organizationId: agencyId,
          userId: employeeUser.id,
          role: parsed.data.role,
        });
      }

      if (parsed.data.subAccountIds && parsed.data.subAccountIds.length > 0) {
        const validSubs = await db
          .select({ id: organizations.id })
          .from(organizations)
          .where(
            and(
              eq(organizations.accountType, 'SUB_ACCOUNT'),
              eq(organizations.parentAgencyId, agencyId),
              inArray(organizations.id, parsed.data.subAccountIds),
            ),
          );

        for (const sub of validSubs) {
          await db
            .insert(organizationMemberships)
            .values({
              organizationId: sub.id,
              userId: employeeUser.id,
              role: parsed.data.role,
              isEmployeeAssignment: true,
            })
            .onConflictDoNothing();
        }
      }

      await logActivity({
        organizationId: agencyId,
        userId: req.authUser!.id,
        action: 'agency.employee_added',
        entityType: 'user',
        entityId: String(employeeUser.id),
        summary: `Added agency team member ${employeeUser.fullName} (${parsed.data.role})`,
      });

      res.status(201).json({
        employee: {
          userId: employeeUser.id,
          fullName: employeeUser.fullName,
          email: employeeUser.email,
          role: parsed.data.role,
          jobTitle: employeeUser.jobTitle,
        },
      });
    } catch (error) {
      console.error('Failed to add agency employee:', error);
      res.status(500).json({ error: 'Could not add agency employee.' });
    }
  },
);

router.get(
  '/sub-accounts/:id/assignments',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account ID.' });
      return;
    }

    try {
      const sub = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!sub) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      const [agencyMembers, subAssignments] = await Promise.all([
        db
          .select({
            userId: users.id,
            fullName: users.fullName,
            email: users.email,
            avatarInitials: users.avatarInitials,
            jobTitle: users.jobTitle,
            agencyRole: organizationMemberships.role,
          })
          .from(organizationMemberships)
          .innerJoin(users, eq(organizationMemberships.userId, users.id))
          .where(eq(organizationMemberships.organizationId, req.agencyOrg!.id)),
        db
          .select()
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, subId),
              eq(organizationMemberships.isEmployeeAssignment, true),
            ),
          ),
      ]);

      res.json({
        agencyMembers,
        assignments: subAssignments,
      });
    } catch (error) {
      console.error('Failed to load assignments:', error);
      res.status(500).json({ error: 'Could not load employee assignments.' });
    }
  },
);

router.put(
  '/sub-accounts/:id/assignments',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account ID.' });
      return;
    }

    const parsed = saveAssignmentsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid assignments payload.' });
      return;
    }

    try {
      const sub = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!sub) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      const agencyMembers = await db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(eq(organizationMemberships.organizationId, req.agencyOrg!.id));
      const allowedAgencyUserIds = new Set(agencyMembers.map((m) => m.userId));

      const validAssignments = parsed.data.assignments.filter((a) =>
        allowedAgencyUserIds.has(a.userId),
      );

      // Remove existing employee-assignment memberships on this sub-account, preserving client user rows
      await db
        .delete(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, subId),
            eq(organizationMemberships.isEmployeeAssignment, true),
          ),
        );

      for (const assignment of validAssignments) {
        const sanitizedPerms = sanitizeModulePermissions(assignment.modulePermissions);
        const existing = await db
          .select()
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, subId),
              eq(organizationMemberships.userId, assignment.userId),
            ),
          )
          .limit(1);

        if (existing[0]) {
          await db
            .update(organizationMemberships)
            .set({
              role: assignment.role,
              modulePermissions: sanitizedPerms,
              isEmployeeAssignment: true,
            })
            .where(eq(organizationMemberships.id, existing[0].id));
        } else {
          await db.insert(organizationMemberships).values({
            organizationId: subId,
            userId: assignment.userId,
            role: assignment.role,
            modulePermissions: sanitizedPerms,
            isEmployeeAssignment: true,
          });
        }
      }

      await Promise.all([
        logActivity({
          organizationId: req.agencyOrg!.id,
          userId: req.authUser!.id,
          action: 'agency.assignments_updated',
          entityType: 'organization',
          entityId: String(subId),
          summary: `Updated employee assignments (${validAssignments.length}) for "${sub.name}"`,
        }),
        logActivity({
          organizationId: subId,
          userId: req.authUser!.id,
          action: 'sub_account.assignments_updated',
          entityType: 'organization',
          entityId: String(subId),
          summary: `Updated agency team access (${validAssignments.length} assigned)`,
        }),
      ]);

      res.json({ ok: true, count: validAssignments.length });
    } catch (error) {
      console.error('Failed to update assignments:', error);
      res.status(500).json({ error: 'Could not save employee assignments.' });
    }
  },
);

router.get(
  '/sub-accounts/:id/users',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account ID.' });
      return;
    }

    try {
      const sub = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!sub) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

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
        .where(
          and(
            eq(organizationMemberships.organizationId, subId),
            eq(organizationMemberships.isEmployeeAssignment, false),
          ),
        );

      res.json({ users: members });
    } catch (error) {
      console.error('Failed to list client users:', error);
      res.status(500).json({ error: 'Could not load client users.' });
    }
  },
);

router.post(
  '/sub-accounts/:id/users',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account ID.' });
      return;
    }

    const parsed = upsertClientUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid client user payload.' });
      return;
    }

    try {
      const sub = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!sub) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      const email = parsed.data.email.toLowerCase();
      const existingUsers = await db.select().from(users).where(eq(users.email, email)).limit(1);
      let clientUser = existingUsers[0];

      if (!clientUser) {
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
        clientUser = created;
      } else if (parsed.data.password) {
        const [updated] = await db
          .update(users)
          .set({ passwordHash: hashPassword(parsed.data.password) })
          .where(eq(users.id, clientUser.id))
          .returning();
        clientUser = updated;
      }

      const existingMembership = await db
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, subId),
            eq(organizationMemberships.userId, clientUser.id),
          ),
        )
        .limit(1);

      if (existingMembership.length > 0) {
        res.status(409).json({ error: 'User already belongs to this client sub-account.' });
        return;
      }

      const sanitizedPerms = sanitizeModulePermissions(parsed.data.modulePermissions);
      const [membership] = await db
        .insert(organizationMemberships)
        .values({
          organizationId: subId,
          userId: clientUser.id,
          role: parsed.data.role,
          modulePermissions: sanitizedPerms,
          isEmployeeAssignment: false,
        })
        .returning();

      await logActivity({
        organizationId: subId,
        userId: req.authUser!.id,
        action: 'sub_account.client_user_added',
        entityType: 'membership',
        entityId: String(membership.id),
        summary: `Provisioned client login for ${clientUser.fullName} (${parsed.data.role})`,
      });

      res.status(201).json({
        user: {
          membershipId: membership.id,
          role: membership.role,
          modulePermissions: membership.modulePermissions,
          userId: clientUser.id,
          email: clientUser.email,
          fullName: clientUser.fullName,
          avatarInitials: clientUser.avatarInitials,
          jobTitle: clientUser.jobTitle,
          isActive: clientUser.isActive,
        },
      });
    } catch (error) {
      console.error('Failed to add client user:', error);
      res.status(500).json({ error: 'Could not provision client user.' });
    }
  },
);

router.patch(
  '/sub-accounts/:id/users/:membershipId',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    const membershipId = Number(req.params['membershipId']);
    if (!Number.isInteger(subId) || subId <= 0 || !Number.isInteger(membershipId) || membershipId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account or membership ID.' });
      return;
    }

    const parsed = updateClientUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid client user update.' });
      return;
    }

    try {
      const sub = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!sub) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      const [target] = await db
        .select()
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, subId),
          ),
        )
        .limit(1);

      if (!target) {
        res.status(404).json({ error: 'Client membership not found.' });
        return;
      }

      const nextValues: Partial<typeof organizationMemberships.$inferInsert> = {};
      if (parsed.data.role) nextValues.role = parsed.data.role;
      if (parsed.data.modulePermissions) {
        nextValues.modulePermissions = sanitizeModulePermissions(parsed.data.modulePermissions);
      }

      if (Object.keys(nextValues).length > 0) {
        await db
          .update(organizationMemberships)
          .set(nextValues)
          .where(eq(organizationMemberships.id, membershipId));
      }

      if (parsed.data.password) {
        await db
          .update(users)
          .set({ passwordHash: hashPassword(parsed.data.password) })
          .where(eq(users.id, target.userId));
      }

      res.json({ ok: true });
    } catch (error) {
      console.error('Failed to update client user:', error);
      res.status(500).json({ error: 'Could not update client user.' });
    }
  },
);

router.delete(
  '/sub-accounts/:id/users/:membershipId',
  requireAuth,
  requireAgencyAccess(false),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    const membershipId = Number(req.params['membershipId']);
    if (!Number.isInteger(subId) || subId <= 0 || !Number.isInteger(membershipId) || membershipId <= 0) {
      res.status(400).json({ error: 'Invalid identifier.' });
      return;
    }

    try {
      const sub = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!sub) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      await db
        .delete(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.id, membershipId),
            eq(organizationMemberships.organizationId, subId),
          ),
        );

      res.json({ ok: true });
    } catch (error) {
      console.error('Failed to remove client user:', error);
      res.status(500).json({ error: 'Could not remove client user.' });
    }
  },
);

router.get(
  '/sub-accounts/:id/activity',
  requireAuth,
  requireAgencyAccess(true),
  async (req: AuthRequest, res) => {
    const subId = Number(req.params['id']);
    if (!Number.isInteger(subId) || subId <= 0) {
      res.status(400).json({ error: 'Invalid sub-account ID.' });
      return;
    }

    try {
      const sub = await resolveAgencySubAccount(req.agencyOrg!.id, subId);
      if (!sub) {
        res.status(404).json({ error: 'Client sub-account not found.' });
        return;
      }

      if (!isAgencyAdminRole(req.agencyRole!)) {
        const [assigned] = await db
          .select({ id: organizationMemberships.id })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, subId),
              eq(organizationMemberships.userId, req.authUser!.id),
            ),
          )
          .limit(1);
        if (!assigned) {
          res.status(403).json({ error: 'You are not assigned to this client account.' });
          return;
        }
      }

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
        .where(eq(activityLogs.organizationId, subId))
        .orderBy(desc(activityLogs.createdAt))
        .limit(50);

      res.json({ subAccount: sub, logs });
    } catch (error) {
      console.error('Failed to fetch sub-account activity:', error);
      res.status(500).json({ error: 'Could not load sub-account activity.' });
    }
  },
);

export default router;

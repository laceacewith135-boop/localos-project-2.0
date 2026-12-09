import { and, eq, gt } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/index.ts';
import { organizations, sessions, users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  type ModuleKey,
  type ModulePermissionLevel,
  canAccessModule,
  computeInitials,
  hashToken,
  isAgencyAdminRole,
  isAgencyStaffRole,
  normalizeEnabledModules,
  resolveEffectivePermissions,
} from '../lib/security.ts';
import {
  getMembershipForOrg,
  getUserOrganizations,
  provisionOrganizationForUser,
} from '../lib/tenant.ts';

export type AuthenticatedUser = typeof users.$inferSelect;
export type ActiveOrganization = typeof organizations.$inferSelect;

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
  authTokenRaw?: string;
  authProvider?: 'firebase' | 'local';
  activeOrg?: ActiveOrganization;
  activeRole?: string;
  isAgencySupervisor?: boolean;
  effectivePermissions?: Record<ModuleKey, ModulePermissionLevel>;
  agencyOrg?: ActiveOrganization;
  agencyRole?: string;
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token is empty' });
    return;
  }

  try {
    // 1. Check local session token (prefixed with lgos_)
    if (token.startsWith('lgos_')) {
      const tokenHash = hashToken(token);
      const rows = await db
        .select({
          session: sessions,
          user: users,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
        .limit(1);

      if (rows.length === 0 || !rows[0].user.isActive) {
        res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
        return;
      }

      req.authUser = rows[0].user;
      req.authTokenRaw = token;
      req.authProvider = 'local';
      next();
      return;
    }

    // 2. Otherwise verify Firebase ID token
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    const displayName = decoded.name || email.split('@')[0] || 'Agency User';

    if (!email) {
      res.status(401).json({ error: 'Google account email is required.' });
      return;
    }

    // Atomic upsert on uid or email linkage
    const existingByUid = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    let dbUser: AuthenticatedUser;
    if (existingByUid.length > 0) {
      const [updated] = await db
        .update(users)
        .set({ email, lastLoginAt: new Date() })
        .where(eq(users.id, existingByUid[0].id))
        .returning();
      dbUser = updated;
    } else {
      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existingByEmail.length > 0) {
        const [linked] = await db
          .update(users)
          .set({ uid: decoded.uid, lastLoginAt: new Date() })
          .where(eq(users.id, existingByEmail[0].id))
          .returning();
        dbUser = linked;
      } else {
        const [created] = await db
          .insert(users)
          .values({
            uid: decoded.uid,
            email,
            fullName: displayName,
            avatarInitials: computeInitials(displayName),
            jobTitle: 'Agency Owner',
            lastLoginAt: new Date(),
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: { email, lastLoginAt: new Date() },
          })
          .returning();
        dbUser = created;
      }
    }

    if (!dbUser.isActive) {
      res.status(403).json({ error: 'Account is deactivated.' });
      return;
    }

    // Ensure first-time user has a default agency workspace
    const userOrgs = await getUserOrganizations(dbUser.id);
    if (userOrgs.length === 0) {
      await provisionOrganizationForUser(dbUser.id, `${displayName.split(' ')[0]}'s Agency`, 'OWNER');
    }

    req.authUser = dbUser;
    req.authProvider = 'firebase';
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'Invalid or expired authentication credentials.' });
  }
}

function attachResolvedContext(
  req: AuthRequest,
  membership: NonNullable<Awaited<ReturnType<typeof getMembershipForOrg>>>,
) {
  const normalizedOrg: ActiveOrganization = {
    ...membership.organization,
    enabledModules: normalizeEnabledModules(membership.organization.enabledModules),
  };

  req.activeOrg = normalizedOrg;
  req.activeRole = membership.role;
  req.isAgencySupervisor = membership.isAgencySupervisor;
  req.effectivePermissions = resolveEffectivePermissions({
    role: membership.role,
    accountType: normalizedOrg.accountType,
    enabledModules: normalizedOrg.enabledModules,
    modulePermissions: membership.modulePermissions,
  });
}

export async function requireOrganization(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const headerOrgId = req.headers['x-organization-id'];
    let membership: Awaited<ReturnType<typeof getMembershipForOrg>> = null;

    if (headerOrgId) {
      const parsedId = Number(headerOrgId);
      if (!Number.isInteger(parsedId) || parsedId <= 0) {
        res.status(400).json({ error: 'Invalid organization identifier.' });
        return;
      }

      membership = await getMembershipForOrg(req.authUser.id, parsedId);
      if (!membership) {
        res.status(403).json({ error: 'Access denied for the requested workspace.' });
        return;
      }
    } else {
      const userOrgs = await getUserOrganizations(req.authUser.id);
      if (userOrgs.length === 0) {
        const createdOrg = await provisionOrganizationForUser(
          req.authUser.id,
          `${req.authUser.fullName.split(' ')[0]}'s Agency`,
          'OWNER',
        );
        req.activeOrg = {
          ...createdOrg,
          enabledModules: normalizeEnabledModules(createdOrg.enabledModules),
        };
        req.activeRole = 'OWNER';
        req.isAgencySupervisor = true;
        req.effectivePermissions = resolveEffectivePermissions({
          role: 'OWNER',
          accountType: createdOrg.accountType,
          enabledModules: createdOrg.enabledModules,
        });
        next();
        return;
      }

      // Prefer AGENCY workspace as default landing context when user has agency access
      const preferredOrg =
        userOrgs.find((o) => o.accountType === 'AGENCY') ??
        userOrgs.find((o) => o.status === 'ACTIVE') ??
        userOrgs[0];

      membership = await getMembershipForOrg(req.authUser.id, preferredOrg.id);
      if (!membership) {
        res.status(403).json({ error: 'No workspace membership available.' });
        return;
      }
    }

    // Enforce account status isolation
    if (membership.organization.status !== 'ACTIVE') {
      const isAuthSessionCheck =
        req.baseUrl === '/api/auth' || req.baseUrl === '/api/agency';
      if (!membership.isAgencySupervisor && !isAuthSessionCheck) {
        res.status(403).json({
          error: `This client sub-account is currently ${membership.organization.status.toLowerCase()}. Please contact your agency administrator.`,
        });
        return;
      }
      if (
        membership.isAgencySupervisor &&
        !isAuthSessionCheck &&
        req.method !== 'GET'
      ) {
        res.status(403).json({
          error: `This sub-account is ${membership.organization.status.toLowerCase()}. Reactivate it in Agency Mode before making changes.`,
        });
        return;
      }
    }

    attachResolvedContext(req, membership);
    next();
  } catch (error) {
    console.error('Organization resolution failed:', error);
    res.status(500).json({ error: 'Failed to resolve workspace context.' });
  }
}

export function requireRole(allowedRoles: readonly string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.activeRole || !allowedRoles.includes(req.activeRole)) {
      res.status(403).json({
        error: 'Your role does not have permission to perform this action.',
      });
      return;
    }
    next();
  };
}

export function requireModuleAccess(moduleKey: ModuleKey, level: 'read' | 'write' = 'read') {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.activeOrg || !req.effectivePermissions) {
      res.status(401).json({ error: 'Workspace context required.' });
      return;
    }

    const enabled = normalizeEnabledModules(req.activeOrg.enabledModules);
    if (req.activeOrg.accountType === 'SUB_ACCOUNT' && !enabled[moduleKey]) {
      res.status(403).json({
        error: `The "${moduleKey.replace(/_/g, ' ')}" module is disabled for this client account.`,
      });
      return;
    }

    if (!canAccessModule(req.effectivePermissions, moduleKey, level)) {
      res.status(403).json({
        error:
          level === 'write'
            ? 'You have read-only or restricted access to this module.'
            : 'Your role does not have permission to access this module.',
      });
      return;
    }

    next();
  };
}

export function requireAgencyAccess(allowEmployee = false) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    try {
      const userOrgs = await getUserOrganizations(req.authUser.id);
      const headerOrgId = req.headers['x-organization-id']
        ? Number(req.headers['x-organization-id'])
        : null;
      const activeFromHeader = headerOrgId
        ? userOrgs.find((o) => o.id === headerOrgId)
        : undefined;

      const requestedAgencyId = req.headers['x-agency-id']
        ? Number(req.headers['x-agency-id'])
        : req.activeOrg?.accountType === 'AGENCY'
          ? req.activeOrg.id
          : req.activeOrg?.parentAgencyId ??
            (activeFromHeader?.accountType === 'AGENCY'
              ? activeFromHeader.id
              : activeFromHeader?.parentAgencyId ?? null);

      const agencyCandidates = userOrgs.filter((o) => {
        if (o.accountType !== 'AGENCY') return false;
        return allowEmployee ? isAgencyStaffRole(o.role) : isAgencyAdminRole(o.role);
      });

      const matchedAgency =
        (requestedAgencyId
          ? agencyCandidates.find((a) => a.id === requestedAgencyId)
          : undefined) ?? agencyCandidates[0];

      if (!matchedAgency) {
        res.status(403).json({
          error: 'Agency administrator access is required for this operation.',
        });
        return;
      }

      const membership = await getMembershipForOrg(req.authUser.id, matchedAgency.id);
      if (!membership) {
        res.status(403).json({ error: 'Agency workspace not found.' });
        return;
      }

      req.agencyOrg = membership.organization;
      req.agencyRole = membership.role;
      next();
    } catch (error) {
      console.error('Agency access verification failed:', error);
      res.status(500).json({ error: 'Failed to verify agency access.' });
    }
  };
}


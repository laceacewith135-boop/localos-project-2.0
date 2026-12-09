import { and, eq, gt, isNull } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { passwordResets, sessions, users } from '../db/schema.ts';
import {
  checkRateLimit,
  computeInitials,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  isAgencyAdminRole,
  normalizeEnabledModules,
  resolveEffectivePermissions,
  verifyPassword,
} from '../lib/security.ts';
import {
  getMembershipForOrg,
  getUserOrganizations,
  logActivity,
  provisionOrganizationForUser,
  touchOrganizationAccess,
} from '../lib/tenant.ts';
import { type AuthRequest, requireAuth, requireOrganization } from '../middleware/auth.ts';

const router = Router();

const SESSION_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
  agencyName: z.string().trim().min(2).max(120),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

const forgotSchema = z.object({
  email: z.string().trim().email().max(254),
});

const resetSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: z.string().min(8).max(128),
});

const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  jobTitle: z.string().trim().min(2).max(100),
});

async function createSessionForUser(userId: number) {
  const rawToken = `lgos_${generateOpaqueToken()}`;
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
  await db.insert(sessions).values({
    userId,
    tokenHash: hashToken(rawToken),
    expiresAt,
  });
  return { token: rawToken, expiresAt: expiresAt.toISOString() };
}

function sanitizeUser(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    avatarInitials: user.avatarInitials,
    jobTitle: user.jobTitle,
    hasPassword: Boolean(user.passwordHash),
    hasGoogleLink: Boolean(user.uid),
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
}

router.post('/register', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`register:${clientIp}`, 12, 60_000)) {
    res.status(429).json({ error: 'Too many registration attempts. Please wait a minute.' });
    return;
  }

  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();

  try {
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const [createdUser] = await db
      .insert(users)
      .values({
        email: normalizedEmail,
        fullName: parsed.data.fullName,
        passwordHash: hashPassword(parsed.data.password),
        avatarInitials: computeInitials(parsed.data.fullName),
        jobTitle: 'Agency Owner',
        lastLoginAt: new Date(),
      })
      .returning();

    const org = await provisionOrganizationForUser(
      createdUser.id,
      parsed.data.agencyName,
      'OWNER',
    );
    const session = await createSessionForUser(createdUser.id);
    const orgs = await getUserOrganizations(createdUser.id);

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUser(createdUser),
      activeOrganization: org,
      activeRole: 'OWNER',
      organizations: orgs,
    });
  } catch (error) {
    console.error('Register failed:', error);
    res.status(500).json({ error: 'Could not complete registration. Please try again.' });
  }
});

router.post('/login', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`login:${clientIp}`, 20, 60_000)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
    return;
  }

  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email and password.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();

  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    const user = rows[0];
    if (!user || !user.passwordHash || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!user.isActive) {
      res.status(403).json({ error: 'This account is inactive. Contact your agency owner.' });
      return;
    }

    const [updatedUser] = await db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();

    let orgs = await getUserOrganizations(user.id);
    if (orgs.length === 0) {
      await provisionOrganizationForUser(user.id, `${user.fullName.split(' ')[0]}'s Agency`, 'OWNER');
      orgs = await getUserOrganizations(user.id);
    }

    const landingOrg =
      orgs.find((o) => o.accountType === 'AGENCY') ??
      orgs.find((o) => o.status === 'ACTIVE') ??
      orgs[0];

    if (landingOrg && landingOrg.accountType === 'SUB_ACCOUNT' && landingOrg.status !== 'ACTIVE') {
      const hasAnyActive = orgs.some((o) => o.status === 'ACTIVE' || isAgencyAdminRole(o.role));
      if (!hasAnyActive) {
        res.status(403).json({
          error: `Your client workspace is currently ${landingOrg.status.toLowerCase()}. Contact your agency administrator.`,
        });
        return;
      }
    }

    const session = await createSessionForUser(user.id);

    if (landingOrg) {
      await touchOrganizationAccess(user.id, landingOrg.id);
      await logActivity({
        organizationId: landingOrg.id,
        userId: user.id,
        action: 'auth.login',
        entityType: 'user',
        entityId: String(user.id),
        summary: `${user.fullName} signed in`,
      });
    }

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: sanitizeUser(updatedUser),
      activeOrganization: landingOrg ?? null,
      activeRole: landingOrg?.role ?? 'OWNER',
      organizations: orgs,
    });
  } catch (error) {
    console.error('Login failed:', error);
    res.status(500).json({ error: 'Sign-in failed. Please try again.' });
  }
});

router.post('/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.authProvider === 'local' && req.authTokenRaw) {
      await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(req.authTokenRaw)));
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ error: 'Failed to end session.' });
  }
});

router.get('/me', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  try {
    const orgs = await getUserOrganizations(req.authUser!.id);
    const agencyOrganization = orgs.find((o) => o.accountType === 'AGENCY') ?? null;
    res.json({
      user: sanitizeUser(req.authUser!),
      activeOrganization: req.activeOrg,
      activeRole: req.activeRole,
      isAgencySupervisor: Boolean(req.isAgencySupervisor),
      effectivePermissions: req.effectivePermissions,
      agencyOrganization,
      organizations: orgs,
    });
  } catch (error) {
    console.error('Failed to load profile:', error);
    res.status(500).json({ error: 'Failed to load user workspace.' });
  }
});

router.post('/switch-organization', requireAuth, async (req: AuthRequest, res) => {
  const organizationId = Number(req.body?.organizationId);
  if (!Number.isInteger(organizationId) || organizationId <= 0) {
    res.status(400).json({ error: 'Valid organizationId is required.' });
    return;
  }

  try {
    const membership = await getMembershipForOrg(req.authUser!.id, organizationId);
    if (!membership) {
      res.status(403).json({ error: 'You do not have access to the requested workspace.' });
      return;
    }

    if (membership.organization.status !== 'ACTIVE' && !membership.isAgencySupervisor) {
      res.status(403).json({
        error: `This client sub-account is currently ${membership.organization.status.toLowerCase()}.`,
      });
      return;
    }

    await touchOrganizationAccess(req.authUser!.id, organizationId);
    const orgs = await getUserOrganizations(req.authUser!.id);
    const normalizedOrg = {
      ...membership.organization,
      enabledModules: normalizeEnabledModules(membership.organization.enabledModules),
    };
    const effectivePermissions = resolveEffectivePermissions({
      role: membership.role,
      accountType: normalizedOrg.accountType,
      enabledModules: normalizedOrg.enabledModules,
      modulePermissions: membership.modulePermissions,
    });

    res.json({
      activeOrganization: normalizedOrg,
      activeRole: membership.role,
      isAgencySupervisor: membership.isAgencySupervisor,
      effectivePermissions,
      agencyOrganization: orgs.find((o) => o.accountType === 'AGENCY') ?? null,
      organizations: orgs,
    });
  } catch (error) {
    console.error('Switch organization failed:', error);
    res.status(500).json({ error: 'Failed to switch workspace.' });
  }
});

router.patch('/profile', requireAuth, requireOrganization, async (req: AuthRequest, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data.' });
    return;
  }

  try {
    const [updated] = await db
      .update(users)
      .set({
        fullName: parsed.data.fullName,
        jobTitle: parsed.data.jobTitle,
        avatarInitials: computeInitials(parsed.data.fullName),
      })
      .where(eq(users.id, req.authUser!.id))
      .returning();

    await logActivity({
      organizationId: req.activeOrg!.id,
      userId: req.authUser!.id,
      action: 'profile.updated',
      entityType: 'user',
      entityId: String(req.authUser!.id),
      summary: `${updated.fullName} updated their profile`,
    });

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Failed to update profile:', error);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

router.post('/forgot-password', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`forgot:${clientIp}`, 8, 60_000)) {
    res.status(429).json({ error: 'Too many reset requests. Please wait a minute.' });
    return;
  }

  const parsed = forgotSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();

  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (rows.length === 0) {
      res.json({
        message:
          'If an account exists for that email, a password reset workflow has been initiated.',
      });
      return;
    }

    const rawToken = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await db.insert(passwordResets).values({
      userId: rows[0].id,
      tokenHash: hashToken(rawToken),
      expiresAt,
    });

    const isDevLocal = process.env['NODE_ENV'] !== 'production';
    res.json({
      message: isDevLocal
        ? 'No outbound SMTP server is configured in local mode. Use the preview reset token below to complete your password reset.'
        : 'Password reset token generated. Contact your workspace administrator if SMTP delivery is not yet configured.',
      ...(isDevLocal ? { localDevResetToken: rawToken } : {}),
    });
  } catch (error) {
    console.error('Forgot password failed:', error);
    res.status(500).json({ error: 'Could not start password reset.' });
  }
});

router.post('/reset-password', async (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`reset:${clientIp}`, 10, 60_000)) {
    res.status(429).json({ error: 'Too many reset attempts. Please wait a minute.' });
    return;
  }

  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset input.' });
    return;
  }

  try {
    const tokenHash = hashToken(parsed.data.token);
    const rows = await db
      .select()
      .from(passwordResets)
      .where(
        and(
          eq(passwordResets.tokenHash, tokenHash),
          isNull(passwordResets.usedAt),
          gt(passwordResets.expiresAt, new Date()),
        ),
      )
      .limit(1);

    if (rows.length === 0) {
      res.status(400).json({ error: 'Reset token is invalid or has expired.' });
      return;
    }

    const resetRow = rows[0];
    await db
      .update(users)
      .set({ passwordHash: hashPassword(parsed.data.newPassword) })
      .where(eq(users.id, resetRow.userId));

    await db
      .update(passwordResets)
      .set({ usedAt: new Date() })
      .where(eq(passwordResets.id, resetRow.id));

    // Invalidate existing sessions after password change
    await db.delete(sessions).where(eq(sessions.userId, resetRow.userId));

    res.json({ message: 'Password updated successfully. You may now sign in.' });
  } catch (error) {
    console.error('Reset password failed:', error);
    res.status(500).json({ error: 'Could not reset password.' });
  }
});

export default router;

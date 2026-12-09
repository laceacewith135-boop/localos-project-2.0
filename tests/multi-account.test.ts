import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { NextFunction, Response } from 'express';
import {
  DEFAULT_ENABLED_MODULES,
  canAccessModule,
  canManageOrganization,
  canManageTeam,
  canWriteCrm,
  isAgencyAdminRole,
  isAgencyStaffRole,
  isClientPortalRole,
  normalizeEnabledModules,
  resolveEffectivePermissions,
} from '../src/lib/security.ts';
import {
  type AuthRequest,
  requireAgencyAccess,
  requireModuleAccess,
  requireOrganization,
  requireRole,
} from '../src/middleware/auth.ts';

function createMockResponse() {
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

test('agency and client role helpers enforce boundaries accurately', () => {
  assert.equal(isAgencyAdminRole('AGENCY_OWNER'), true);
  assert.equal(isAgencyAdminRole('AGENCY_ADMIN'), true);
  assert.equal(isAgencyAdminRole('AGENCY_EMPLOYEE'), false);
  assert.equal(isAgencyAdminRole('ACCOUNT_OWNER'), false);

  assert.equal(isAgencyStaffRole('AGENCY_EMPLOYEE'), true);
  assert.equal(isAgencyStaffRole('CLIENT'), false);
  assert.equal(isAgencyStaffRole('READ_ONLY'), false);

  assert.equal(isClientPortalRole('ACCOUNT_OWNER'), true);
  assert.equal(isClientPortalRole('ACCOUNT_ADMIN'), true);
  assert.equal(isClientPortalRole('STAFF'), true);
  assert.equal(isClientPortalRole('READ_ONLY'), true);
  assert.equal(isClientPortalRole('CLIENT'), true);
  assert.equal(isClientPortalRole('AGENCY_OWNER'), false);

  assert.equal(canManageOrganization('ACCOUNT_OWNER'), true);
  assert.equal(canManageOrganization('ACCOUNT_ADMIN'), true);
  assert.equal(canManageTeam('AGENCY_EMPLOYEE'), false);
  assert.equal(canWriteCrm('READ_ONLY'), false);
  assert.equal(canWriteCrm('STAFF'), true);
});

test('sub-account enabledModules overrides role permissions and blocks disabled modules', () => {
  const perms = resolveEffectivePermissions({
    role: 'ACCOUNT_OWNER',
    accountType: 'SUB_ACCOUNT',
    enabledModules: {
      ...DEFAULT_ENABLED_MODULES,
      crm: false,
      automation: false,
      social: false,
      websites: false,
    },
  });

  assert.equal(canAccessModule(perms, 'crm', 'read'), false);
  assert.equal(canAccessModule(perms, 'crm', 'write'), false);
  assert.equal(canAccessModule(perms, 'automation', 'read'), false);
  assert.equal(canAccessModule(perms, 'social', 'read'), false);
  assert.equal(canAccessModule(perms, 'websites', 'read'), false);

  // Enabled modules remain accessible to Account Owner
  assert.equal(canAccessModule(perms, 'pipeline', 'write'), true);
  assert.equal(canAccessModule(perms, 'reports', 'read'), true);
  assert.equal(canAccessModule(perms, 'settings', 'write'), true);
});

test('granular per-module overrides apply and READ_ONLY cannot be elevated to WRITE', () => {
  const employeePerms = resolveEffectivePermissions({
    role: 'AGENCY_EMPLOYEE',
    accountType: 'SUB_ACCOUNT',
    enabledModules: DEFAULT_ENABLED_MODULES,
    modulePermissions: {
      payments: 'NONE',
      reports: 'READ',
      crm: 'WRITE',
    },
  });

  assert.equal(canAccessModule(employeePerms, 'payments', 'read'), false);
  assert.equal(canAccessModule(employeePerms, 'reports', 'read'), true);
  assert.equal(canAccessModule(employeePerms, 'reports', 'write'), false);
  assert.equal(canAccessModule(employeePerms, 'crm', 'write'), true);
  assert.equal(canAccessModule(employeePerms, 'settings', 'read'), false);

  const readOnlyPerms = resolveEffectivePermissions({
    role: 'READ_ONLY',
    accountType: 'SUB_ACCOUNT',
    enabledModules: DEFAULT_ENABLED_MODULES,
    modulePermissions: {
      crm: 'WRITE',
    },
  });

  assert.equal(canAccessModule(readOnlyPerms, 'crm', 'read'), true);
  assert.equal(canAccessModule(readOnlyPerms, 'crm', 'write'), false);
  assert.equal(canAccessModule(readOnlyPerms, 'settings', 'read'), false);
});

test('client login defaults expose portal, reports, tasks, invoices, and conversations only', () => {
  const clientPerms = resolveEffectivePermissions({
    role: 'CLIENT',
    accountType: 'SUB_ACCOUNT',
    enabledModules: DEFAULT_ENABLED_MODULES,
  });

  assert.equal(canAccessModule(clientPerms, 'dashboard', 'read'), true);
  assert.equal(canAccessModule(clientPerms, 'reports', 'read'), true);
  assert.equal(canAccessModule(clientPerms, 'tasks', 'read'), true);
  assert.equal(canAccessModule(clientPerms, 'payments', 'read'), true);
  assert.equal(canAccessModule(clientPerms, 'conversations', 'write'), true);

  assert.equal(canAccessModule(clientPerms, 'crm', 'read'), false);
  assert.equal(canAccessModule(clientPerms, 'automation', 'read'), false);
  assert.equal(canAccessModule(clientPerms, 'team', 'read'), false);
  assert.equal(canAccessModule(clientPerms, 'settings', 'read'), false);
});

test('requireModuleAccess enforces disabled module and read-only API restrictions', () => {
  const middlewareReadCrm = requireModuleAccess('crm', 'read');
  const middlewareWriteCrm = requireModuleAccess('crm', 'write');

  // 1. Disabled CRM module on sub-account blocks even ACCOUNT_OWNER
  const disabledReq = {
    activeOrg: {
      id: 42,
      accountType: 'SUB_ACCOUNT',
      enabledModules: normalizeEnabledModules({ crm: false }),
    },
    effectivePermissions: resolveEffectivePermissions({
      role: 'ACCOUNT_OWNER',
      accountType: 'SUB_ACCOUNT',
      enabledModules: { crm: false },
    }),
  } as unknown as AuthRequest;
  const mockDisabled = createMockResponse();
  let called = false;
  middlewareReadCrm(disabledReq, mockDisabled.res, (() => {
    called = true;
  }) as NextFunction);

  assert.equal(called, false);
  assert.equal(mockDisabled.getStatus(), 403);

  // 2. READ_ONLY user can read enabled CRM, but write request returns 403
  const readOnlyReq = {
    activeOrg: {
      id: 42,
      accountType: 'SUB_ACCOUNT',
      enabledModules: normalizeEnabledModules(DEFAULT_ENABLED_MODULES),
    },
    effectivePermissions: resolveEffectivePermissions({
      role: 'READ_ONLY',
      accountType: 'SUB_ACCOUNT',
      enabledModules: DEFAULT_ENABLED_MODULES,
    }),
  } as unknown as AuthRequest;

  const mockReadOk = createMockResponse();
  let readPassed = false;
  middlewareReadCrm(readOnlyReq, mockReadOk.res, (() => {
    readPassed = true;
  }) as NextFunction);
  assert.equal(readPassed, true);

  const mockWriteBlocked = createMockResponse();
  let writePassed = false;
  middlewareWriteCrm(readOnlyReq, mockWriteBlocked.res, (() => {
    writePassed = true;
  }) as NextFunction);
  assert.equal(writePassed, false);
  assert.equal(mockWriteBlocked.getStatus(), 403);
});

test('requireOrganization and requireRole reject cross-account malformed IDs and unauthorized roles', async () => {
  // Missing authUser rejected with 401
  const unauthReq = { headers: {} } as unknown as AuthRequest;
  const unauthMock = createMockResponse();
  await requireOrganization(unauthReq, unauthMock.res, (() => {}) as NextFunction);
  assert.equal(unauthMock.getStatus(), 401);

  // Invalid X-Organization-Id rejected with 400 before DB access
  const badOrgReq = {
    authUser: { id: 1 },
    headers: { 'x-organization-id': 'not-a-valid-org' },
  } as unknown as AuthRequest;
  const badOrgMock = createMockResponse();
  await requireOrganization(badOrgReq, badOrgMock.res, (() => {}) as NextFunction);
  assert.equal(badOrgMock.getStatus(), 400);

  // requireAgencyAccess rejects unauthenticated requests with 401
  const agencyUnauthMock = createMockResponse();
  await requireAgencyAccess(false)(unauthReq, agencyUnauthMock.res, (() => {}) as NextFunction);
  assert.equal(agencyUnauthMock.getStatus(), 401);

  // requireRole blocks CLIENT user from owner/admin endpoints
  const clientRoleReq = { activeRole: 'CLIENT' } as unknown as AuthRequest;
  const roleMock = createMockResponse();
  let roleNext = false;
  requireRole(['OWNER', 'AGENCY_OWNER', 'ACCOUNT_OWNER'])(clientRoleReq, roleMock.res, (() => {
    roleNext = true;
  }) as NextFunction);
  assert.equal(roleNext, false);
  assert.equal(roleMock.getStatus(), 403);
});

test('all multi-tenant operational route modules enforce requireModuleAccess and organization scoping', () => {
  const routeFiles = [
    'ai.ts',
    'automation.ts',
    'businesses.ts',
    'calendar.ts',
    'campaigns.ts',
    'contacts.ts',
    'conversations.ts',
    'dashboard.ts',
    'gbp.ts',
    'integrations.ts',
    'organizations.ts',
    'payments.ts',
    'pipeline.ts',
    'portal.ts',
    'reports.ts',
    'reputation.ts',
    'social.ts',
    'tasks.ts',
  ];

  for (const file of routeFiles) {
    const content = fs.readFileSync(path.resolve('src/routes', file), 'utf8');
    assert.ok(
      content.includes('requireOrganization'),
      `${file} must enforce requireOrganization`,
    );
    assert.ok(
      content.includes('requireModuleAccess'),
      `${file} must enforce requireModuleAccess`,
    );
  }

  const sitesContent = fs.readFileSync(path.resolve('src/routes/sites.ts'), 'utf8');
  assert.ok(sitesContent.includes('requireOrganization'));
  assert.ok(sitesContent.includes('canAccessModule'));
});

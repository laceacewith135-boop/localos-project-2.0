import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canManageIntegrations,
  canManageOrganization,
  canManageTeam,
  canWriteCrm,
  checkRateLimit,
  computeInitials,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../src/lib/security.ts';

test('scrypt password hashing and verification', () => {
  const password = 'AgencySecure!2026';
  const stored = hashPassword(password);
  assert.ok(stored.includes(':'));
  assert.equal(verifyPassword(password, stored), true);
  assert.equal(verifyPassword('WrongPassword!', stored), false);
  assert.equal(verifyPassword(password, 'malformed'), false);
});

test('opaque token generation and SHA-256 hashing', () => {
  const token1 = generateOpaqueToken();
  const token2 = generateOpaqueToken();
  assert.notEqual(token1, token2);
  assert.equal(token1.length, 64);
  assert.equal(hashToken(token1), hashToken(token1));
  assert.notEqual(hashToken(token1), hashToken(token2));
});

test('RBAC role permission boundaries', () => {
  assert.equal(canManageOrganization('OWNER'), true);
  assert.equal(canManageOrganization('ADMIN'), true);
  assert.equal(canManageOrganization('MANAGER'), false);
  assert.equal(canManageOrganization('CLIENT'), false);

  assert.equal(canManageTeam('OWNER'), true);
  assert.equal(canManageTeam('SALES_REP'), false);

  assert.equal(canManageIntegrations('MANAGER'), true);
  assert.equal(canManageIntegrations('SALES_REP'), false);

  assert.equal(canWriteCrm('SALES_REP'), true);
  assert.equal(canWriteCrm('CLIENT'), false);
});

test('computeInitials formats agency names cleanly', () => {
  assert.equal(computeInitials('Jordan Taylor'), 'JT');
  assert.equal(computeInitials('Alex'), 'AL');
  assert.equal(computeInitials('  '), 'LG');
});

test('rate limiter blocks after threshold', () => {
  const key = `test-bucket-${Date.now()}`;
  assert.equal(checkRateLimit(key, 2, 10_000), true);
  assert.equal(checkRateLimit(key, 2, 10_000), true);
  assert.equal(checkRateLimit(key, 2, 10_000), false);
});

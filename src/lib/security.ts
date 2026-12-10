import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { isAgencyAdminRole } from './permissions.ts';

export * from './permissions.ts';

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuffer = Buffer.from(keyHex, 'hex');
  const derivedBuffer = scryptSync(password, salt, 64);
  if (keyBuffer.length !== derivedBuffer.length) return false;
  return timingSafeEqual(keyBuffer, derivedBuffer);
}

export function generateOpaqueToken(): string {
  return randomBytes(32).toString('hex');
}

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function canAccessAiConversation(params: {
  conversationUserId: number | null | undefined;
  requesterUserId: number;
  activeRole: string;
}): boolean {
  if (isAgencyAdminRole(params.activeRole)) {
    return true;
  }
  return params.conversationUserId != null && params.conversationUserId === params.requesterUserId;
}

// Bounded in-memory sliding-window rate limiter with TTL expiration cleanup
export const MAX_RATE_BUCKETS = 10_000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function pruneExpiredRateLimits(now = Date.now()): number {
  let removed = 0;
  for (const [k, entry] of rateBuckets.entries()) {
    if (entry.resetAt <= now) {
      rateBuckets.delete(k);
      removed += 1;
    }
  }
  return removed;
}

const cleanupInterval = setInterval(() => {
  pruneExpiredRateLimits();
}, 60_000);
cleanupInterval.unref();

export function getRateLimitStats(): { size: number; maxBuckets: number } {
  return { size: rateBuckets.size, maxBuckets: MAX_RATE_BUCKETS };
}

export function resetRateLimitForTests(): void {
  rateBuckets.clear();
}

export function checkRateLimit(
  key: string,
  maxRequests = 20,
  windowMs = 60_000,
  now = Date.now(),
): boolean {
  const current = rateBuckets.get(key);
  if (current && current.resetAt > now) {
    if (current.count >= maxRequests) {
      return false;
    }
    // Refresh insertion position so active buckets stay newest
    rateBuckets.delete(key);
    rateBuckets.set(key, { count: current.count + 1, resetAt: current.resetAt });
    return true;
  }

  if (current) {
    rateBuckets.delete(key);
  }

  if (rateBuckets.size >= MAX_RATE_BUCKETS) {
    pruneExpiredRateLimits(now);
    while (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey === undefined) break;
      rateBuckets.delete(oldestKey);
    }
  }

  rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
  return true;
}

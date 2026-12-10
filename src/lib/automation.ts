import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  contacts,
  conversations,
  emailSuppressions,
  messages,
  notifications,
  tasks,
  webhooks,
  workflowRuns,
  workflows,
  workflowSteps,
} from '../db/schema.ts';
import { readSecretValue } from './crypto.ts';
import { dispatchEmailViaProvider } from './email-provider.ts';
import { logActivity } from './tenant.ts';

export type WorkflowTriggerType =
  | 'CONTACT_CREATED'
  | 'CONTACT_STATUS_CHANGED'
  | 'DEAL_STAGE_CHANGED'
  | 'DEAL_WON'
  | 'APPOINTMENT_BOOKED'
  | 'INBOUND_WEBHOOK'
  | 'MANUAL';

export type WorkflowStepType =
  | 'CREATE_TASK'
  | 'ADD_CONTACT_TAG'
  | 'UPDATE_CONTACT_STATUS'
  | 'CREATE_NOTIFICATION'
  | 'LOG_CONVERSATION_NOTE'
  | 'SEND_EMAIL_DRYRUN'
  | 'CALL_WEBHOOK'
  | 'DELAY';

export interface AutomationEventContext {
  organizationId: number;
  triggerType: WorkflowTriggerType;
  userId?: number | null;
  contactId?: number | null;
  businessId?: number | null;
  dealId?: number | null;
  statusValue?: string;
  stageName?: string;
  metadata?: Record<string, unknown>;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

function isPrivateIpv4Tuple(a: number, b: number, c: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function expandIpv6Groups(ip: string): number[] | null {
  const zoneIdx = ip.indexOf('%');
  const clean = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;
  const halves = clean.split('::');
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = tok.split('.').map(Number);
        if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null;
        }
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = parsePart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) {
    ip = ip.slice(0, zoneIdx);
  }
  if (ip.startsWith('::ffff:')) {
    const rest = ip.slice(7);
    if (isIP(rest) === 4) {
      ip = rest;
    }
  }

  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    return isPrivateIpv4Tuple(parts[0], parts[1], parts[2]);
  }

  if (version === 6) {
    const groups = expandIpv6Groups(ip);
    if (!groups) return true;

    const isAllZero = groups.slice(0, 7).every((g) => g === 0);
    // Unspecified (::) and Loopback (::1)
    if (isAllZero && (groups[7] === 0 || groups[7] === 1)) return true;

    // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96 or NAT64 64:ff9b::/96
    const isV4Mapped =
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      (groups[5] === 0xffff || groups[5] === 0);
    const isNat64 =
      groups[0] === 0x0064 &&
      groups[1] === 0xff9b &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0;
    const isLocalNat64 =
      groups[0] === 0x0064 && groups[1] === 0xff9b && groups[2] === 0x0001;

    if (isV4Mapped || isNat64 || isLocalNat64) {
      const a = (groups[6] >> 8) & 0xff;
      const b = groups[6] & 0xff;
      const c = (groups[7] >> 8) & 0xff;
      return isPrivateIpv4Tuple(a, b, c);
    }

    // ULA fc00::/7
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    // Link-local fe80::/10
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    // Multicast ff00::/8
    if ((groups[0] & 0xff00) === 0xff00) return true;
    // Discard 100::/64
    if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true;
    // Documentation 2001:db8::/32
    if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
    // 6to4 2002::/16 carrying private IPv4
    if (groups[0] === 0x2002) {
      const a = (groups[1] >> 8) & 0xff;
      const b = groups[1] & 0xff;
      const c = (groups[2] >> 8) & 0xff;
      if (isPrivateIpv4Tuple(a, b, c)) return true;
    }
    return false;
  }

  return true;
}

export function getAllowedWebhookHostsFromEnv(): string[] {
  const raw = process.env['WEBHOOK_ALLOWED_HOSTS'] || '';
  return raw
    .split(',')
    .map((h) => h.trim().replace(/\.+$/, '').toLowerCase())
    .filter(Boolean);
}

export function hostnameMatchesAllowlist(hostname: string, allowlist: string[]): boolean {
  const normalized = hostname.trim().replace(/\.+$/, '').toLowerCase();
  if (!normalized || allowlist.length === 0) return false;
  return allowlist.some((pattern) => {
    const cleanPattern = pattern.trim().replace(/\.+$/, '').toLowerCase();
    if (!cleanPattern) return false;
    if (cleanPattern.startsWith('.')) {
      return normalized === cleanPattern.slice(1) || normalized.endsWith(cleanPattern);
    }
    return normalized === cleanPattern;
  });
}

export function validateWebhookTargetUrl(
  rawUrl: string,
  options?: { trustedServerUrls?: string[] },
): {
  valid: boolean;
  normalizedUrl: string;
  hostname: string;
  isTrustedServerTarget?: boolean;
  error?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, normalizedUrl: '', hostname: '', error: 'Invalid webhook URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      normalizedUrl: '',
      hostname: '',
      error: 'Webhook URL must use http:// or https://.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      normalizedUrl: '',
      hostname: '',
      error: 'Webhook URL cannot contain embedded credentials.',
    };
  }

  const rawHostname = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  const strippedIp = rawHostname.startsWith('[') && rawHostname.endsWith(']')
    ? rawHostname.slice(1, -1)
    : rawHostname;

  if (!strippedIp) {
    return { valid: false, normalizedUrl: '', hostname: '', error: 'Invalid webhook hostname.' };
  }

  // Exact match against explicit trusted server-side URLs (e.g. configured local service env var)
  const trustedMatch = (options?.trustedServerUrls || []).some((trustedRaw) => {
    try {
      const trusted = new URL(trustedRaw.trim());
      return (
        trusted.origin === parsed.origin &&
        (parsed.pathname === trusted.pathname || parsed.pathname.startsWith(`${trusted.pathname.replace(/\/+$/, '')}/`))
      );
    } catch {
      return false;
    }
  });

  if (trustedMatch) {
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      hostname: strippedIp,
      isTrustedServerTarget: true,
    };
  }

  if (
    BLOCKED_HOSTNAMES.has(strippedIp) ||
    strippedIp.endsWith('.local') ||
    strippedIp.endsWith('.localhost') ||
    strippedIp.endsWith('.internal') ||
    strippedIp.endsWith('.arpa')
  ) {
    return {
      valid: false,
      normalizedUrl: '',
      hostname: '',
      error: 'Local, loopback, and internal metadata webhook targets are blocked.',
    };
  }

  if (isIP(strippedIp) !== 0 && isPrivateOrReservedIp(strippedIp)) {
    return {
      valid: false,
      normalizedUrl: '',
      hostname: '',
      error: 'Private or reserved IP webhook targets are blocked.',
    };
  }

  const envAllowlist = getAllowedWebhookHostsFromEnv();
  if (envAllowlist.length > 0 && !hostnameMatchesAllowlist(strippedIp, envAllowlist)) {
    return {
      valid: false,
      normalizedUrl: '',
      hostname: '',
      error: 'Webhook destination host is not in WEBHOOK_ALLOWED_HOSTS allowlist.',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    hostname: strippedIp,
    isTrustedServerTarget: false,
  };
}

export function signWebhookPayload(body: string, secret: string, timestamp?: string): string {
  const payloadToSign = timestamp ? `${timestamp}.${body}` : body;
  return `sha256=${createHmac('sha256', secret).update(payloadToSign).digest('hex')}`;
}

export function verifySignedWebhookRequest(params: {
  rawBody: string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  secret: string;
  maxSkewSeconds?: number;
  nowSeconds?: number;
}): { valid: boolean; reason?: string } {
  const secret = params.secret.trim();
  const timestampRaw = (params.timestampHeader || '').trim();
  const signatureRaw = (params.signatureHeader || '').trim();

  if (!secret) {
    return { valid: false, reason: 'Webhook secret not configured.' };
  }
  if (!timestampRaw || !signatureRaw) {
    return { valid: false, reason: 'Missing signature or timestamp header.' };
  }
  if (!/^\d{10,13}$/.test(timestampRaw)) {
    return { valid: false, reason: 'Invalid webhook timestamp format.' };
  }
  const tsNum = Number(timestampRaw);
  const tsSeconds = timestampRaw.length >= 13 ? Math.floor(tsNum / 1000) : tsNum;
  const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxSkew = params.maxSkewSeconds ?? 300;
  if (!Number.isFinite(tsSeconds) || Math.abs(nowSeconds - tsSeconds) > maxSkew) {
    return { valid: false, reason: 'Webhook timestamp outside acceptable replay window.' };
  }

  if (!/^sha256=[0-9a-f]{64}$/i.test(signatureRaw)) {
    return { valid: false, reason: 'Malformed signature header.' };
  }

  const expected = signWebhookPayload(params.rawBody, secret, timestampRaw);
  const expectedBuf = Buffer.from(expected.toLowerCase(), 'utf8');
  const providedBuf = Buffer.from(signatureRaw.toLowerCase(), 'utf8');
  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    return { valid: false, reason: 'Signature mismatch.' };
  }

  return { valid: true };
}

const MAX_REPLAY_KEYS = 10_000;
const replayCache = new Map<string, number>();

export function pruneExpiredReplayKeys(now = Date.now()): void {
  for (const [k, exp] of replayCache.entries()) {
    if (exp <= now) {
      replayCache.delete(k);
    }
  }
}

export function consumeWebhookReplayKey(
  key: string,
  ttlMs = 300_000,
  now = Date.now(),
): boolean {
  const existingExp = replayCache.get(key);
  if (existingExp !== undefined && existingExp > now) {
    return false;
  }
  if (existingExp !== undefined) {
    replayCache.delete(key);
  }
  if (replayCache.size >= MAX_REPLAY_KEYS) {
    pruneExpiredReplayKeys(now);
    while (replayCache.size >= MAX_REPLAY_KEYS) {
      const oldest = replayCache.keys().next().value;
      if (oldest === undefined) break;
      replayCache.delete(oldest);
    }
  }
  replayCache.set(key, now + ttlMs);
  return true;
}

export function resetWebhookReplayCacheForTests(): void {
  replayCache.clear();
}

async function resolveAndPinPublicAddress(
  hostname: string,
  allowPrivateTrusted: boolean,
): Promise<{ ok: true; address?: string; family?: 4 | 6 } | { ok: false; error: string }> {
  const ipVer = isIP(hostname);
  if (ipVer === 4 || ipVer === 6) {
    if (!allowPrivateTrusted && isPrivateOrReservedIp(hostname)) {
      return { ok: false, error: 'Private or reserved IP webhook targets are blocked.' };
    }
    return { ok: true, address: hostname, family: ipVer };
  }

  const resolved = await lookup(hostname, { all: true });
  if (resolved.length === 0) {
    return { ok: false, error: 'Target host could not be resolved.' };
  }
  if (!allowPrivateTrusted && resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
    return {
      ok: false,
      error: 'Target host resolved to a private or unreachable network address.',
    };
  }
  const chosen = resolved[0];
  return {
    ok: true,
    address: chosen.address,
    family: chosen.family === 6 ? 6 : 4,
  };
}

function sendPinnedWebhookHttpRequest(params: {
  targetUrl: URL;
  headers: Record<string, string>;
  body: string;
  pinnedAddress?: string;
  pinnedFamily?: 4 | 6;
  timeoutMs: number;
}): Promise<{ statusCode: number }> {
  return new Promise((resolve, reject) => {
    const isHttps = params.targetUrl.protocol === 'https:';
    const transport = isHttps ? https : http;
    const hostname = params.targetUrl.hostname.replace(/^\[|\]$/g, '');
    const port = params.targetUrl.port
      ? Number(params.targetUrl.port)
      : isHttps
        ? 443
        : 80;

    const req = transport.request(
      {
        protocol: params.targetUrl.protocol,
        hostname,
        port,
        path: `${params.targetUrl.pathname}${params.targetUrl.search}`,
        method: 'POST',
        headers: {
          ...params.headers,
          'Content-Length': String(Buffer.byteLength(params.body, 'utf8')),
        },
        timeout: params.timeoutMs,
        ...(isHttps ? { servername: hostname } : {}),
        ...(params.pinnedAddress && params.pinnedFamily
          ? {
              lookup: (_host, _options, callback) => {
                callback(null, params.pinnedAddress!, params.pinnedFamily!);
              },
            }
          : {}),
      },
      (res) => {
        // Drain response without buffering large bodies
        res.resume();
        resolve({ statusCode: res.statusCode ?? 0 });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Webhook request timed out.'));
    });
    req.on('error', (err) => {
      reject(err);
    });

    req.write(params.body);
    req.end();
  });
}

export async function dispatchOutgoingWebhook(params: {
  url: string;
  eventType: string;
  payload: Record<string, unknown>;
  signingSecret?: string;
  trustedServerUrls?: string[];
  timeoutMs?: number;
}): Promise<{ ok: boolean; statusCode: number | null; error: string }> {
  const check = validateWebhookTargetUrl(params.url, {
    trustedServerUrls: params.trustedServerUrls,
  });
  if (!check.valid) {
    return { ok: false, statusCode: null, error: check.error || 'Blocked webhook target.' };
  }

  try {
    const pinned = await resolveAndPinPublicAddress(
      check.hostname,
      Boolean(check.isTrustedServerTarget),
    );
    if (!pinned.ok) {
      return { ok: false, statusCode: null, error: pinned.error };
    }

    const timestampSec = String(Math.floor(Date.now() / 1000));
    const deliveryId = randomUUID();
    const body = JSON.stringify({
      event: params.eventType,
      timestamp: new Date().toISOString(),
      deliveryId,
      data: params.payload,
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-LocalGrowth-Event': params.eventType,
      'X-LocalGrowth-Timestamp': timestampSec,
      'X-LocalGrowth-Delivery': deliveryId,
    };
    if (params.signingSecret?.trim()) {
      headers['X-LocalGrowth-Signature'] = signWebhookPayload(
        body,
        params.signingSecret.trim(),
        timestampSec,
      );
    }

    const { statusCode } = await sendPinnedWebhookHttpRequest({
      targetUrl: new URL(check.normalizedUrl),
      headers,
      body,
      pinnedAddress: pinned.address,
      pinnedFamily: pinned.family,
      timeoutMs: params.timeoutMs ?? 5000,
    });

    if (statusCode >= 300 && statusCode < 400) {
      return {
        ok: false,
        statusCode,
        error: `Webhook redirect blocked (HTTP ${statusCode}) for SSRF protection.`,
      };
    }

    const ok = statusCode >= 200 && statusCode < 300;
    return {
      ok,
      statusCode,
      error: ok ? '' : `Remote endpoint returned HTTP ${statusCode}`,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: null,
      error: err instanceof Error ? err.message : 'Webhook request failed.',
    };
  }
}

async function runWorkflowSteps(
  wf: typeof workflows.$inferSelect,
  steps: Array<typeof workflowSteps.$inferSelect>,
  ctx: AutomationEventContext,
) {
  const stepResults: Array<{
    stepId: number;
    stepType: string;
    status: string;
    summary: string;
    executedAt: string;
  }> = [];

  let anyFailure = false;

  for (const step of steps) {
    const cfg = step.config || {};
    const nowIso = new Date().toISOString();

    try {
      if (step.stepType === 'CREATE_TASK') {
        const title = String(cfg['title'] || `Follow-up task from ${wf.name}`).slice(0, 160);
        const priority = String(cfg['priority'] || 'HIGH');
        const dueDays = Number(cfg['dueInDays'] || 1);
        const dueAt = new Date(Date.now() + Math.max(0, dueDays) * 86_400_000);

        await db.insert(tasks).values({
          organizationId: ctx.organizationId,
          contactId: ctx.contactId ?? null,
          businessId: ctx.businessId ?? null,
          dealId: ctx.dealId ?? null,
          assignedUserId: ctx.userId ?? null,
          title,
          description: String(cfg['description'] || `Created automatically by workflow "${wf.name}".`),
          priority: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority) ? priority : 'HIGH',
          status: 'TODO',
          dueAt,
        });
        stepResults.push({
          stepId: step.id,
          stepType: step.stepType,
          status: 'SUCCEEDED',
          summary: `Created task "${title}"`,
          executedAt: nowIso,
        });
      } else if (step.stepType === 'ADD_CONTACT_TAG') {
        const tag = String(cfg['tag'] || '').trim().slice(0, 40);
        if (!ctx.contactId || !tag) {
          stepResults.push({
            stepId: step.id,
            stepType: step.stepType,
            status: 'SKIPPED',
            summary: 'Skipped: no contact linked or empty tag.',
            executedAt: nowIso,
          });
        } else {
          const [contact] = await db
            .select({ id: contacts.id, tags: contacts.tags })
            .from(contacts)
            .where(
              and(eq(contacts.id, ctx.contactId), eq(contacts.organizationId, ctx.organizationId)),
            )
            .limit(1);
          if (contact) {
            const nextTags = Array.from(new Set([...(contact.tags || []), tag])).slice(0, 20);
            await db
              .update(contacts)
              .set({ tags: nextTags })
              .where(
                and(eq(contacts.id, contact.id), eq(contacts.organizationId, ctx.organizationId)),
              );
          }
          stepResults.push({
            stepId: step.id,
            stepType: step.stepType,
            status: 'SUCCEEDED',
            summary: `Added tag "${tag}" to contact`,
            executedAt: nowIso,
          });
        }
      } else if (step.stepType === 'UPDATE_CONTACT_STATUS') {
        const nextStatus = String(cfg['status'] || 'QUALIFIED');
        if (!ctx.contactId) {
          stepResults.push({
            stepId: step.id,
            stepType: step.stepType,
            status: 'SKIPPED',
            summary: 'Skipped: no contact linked to event.',
            executedAt: nowIso,
          });
        } else {
          await db
            .update(contacts)
            .set({ status: nextStatus })
            .where(
              and(eq(contacts.id, ctx.contactId), eq(contacts.organizationId, ctx.organizationId)),
            );
          stepResults.push({
            stepId: step.id,
            stepType: step.stepType,
            status: 'SUCCEEDED',
            summary: `Updated contact status to ${nextStatus}`,
            executedAt: nowIso,
          });
        }
      } else if (step.stepType === 'CREATE_NOTIFICATION') {
        const title = String(cfg['title'] || wf.name).slice(0, 140);
        const body = String(cfg['body'] || `Triggered by ${ctx.triggerType}`).slice(0, 400);
        await db.insert(notifications).values({
          organizationId: ctx.organizationId,
          userId: ctx.userId ?? null,
          title,
          body,
          category: 'automation',
        });
        stepResults.push({
          stepId: step.id,
          stepType: step.stepType,
          status: 'SUCCEEDED',
          summary: `Sent notification "${title}"`,
          executedAt: nowIso,
        });
      } else if (step.stepType === 'LOG_CONVERSATION_NOTE') {
        const noteText = String(
          cfg['body'] || `Automated workflow note from "${wf.name}" (${ctx.triggerType}).`,
        ).slice(0, 2000);
        const [conv] = await db
          .insert(conversations)
          .values({
            organizationId: ctx.organizationId,
            contactId: ctx.contactId ?? null,
            assignedUserId: ctx.userId ?? null,
            channel: 'INTERNAL_NOTE',
            subject: String(cfg['subject'] || `Workflow Note: ${wf.name}`).slice(0, 160),
            lastMessagePreview: noteText.slice(0, 140),
            unreadCount: 0,
            status: 'OPEN',
            lastMessageAt: new Date(),
          })
          .returning();
        await db.insert(messages).values({
          organizationId: ctx.organizationId,
          conversationId: conv.id,
          senderUserId: ctx.userId ?? null,
          channel: 'INTERNAL_NOTE',
          direction: 'INTERNAL',
          body: noteText,
          deliveryStatus: 'LOGGED_LOCAL',
        });
        stepResults.push({
          stepId: step.id,
          stepType: step.stepType,
          status: 'SUCCEEDED',
          summary: 'Logged internal conversation note',
          executedAt: nowIso,
        });
      } else if (step.stepType === 'SEND_EMAIL_DRYRUN') {
        if (!ctx.contactId) {
          stepResults.push({
            stepId: step.id,
            stepType: step.stepType,
            status: 'SKIPPED',
            summary: 'Skipped email action: no contact linked.',
            executedAt: nowIso,
          });
        } else {
          const [contact] = await db
            .select()
            .from(contacts)
            .where(
              and(eq(contacts.id, ctx.contactId), eq(contacts.organizationId, ctx.organizationId)),
            )
            .limit(1);

          if (!contact || !contact.email || !contact.emailConsent) {
            stepResults.push({
              stepId: step.id,
              stepType: step.stepType,
              status: 'SKIPPED',
              summary: 'Skipped email: contact has no email or opted out.',
              executedAt: nowIso,
            });
          } else {
            const suppressed = await db
              .select({ id: emailSuppressions.id })
              .from(emailSuppressions)
              .where(
                and(
                  eq(emailSuppressions.organizationId, ctx.organizationId),
                  eq(emailSuppressions.email, contact.email.toLowerCase()),
                ),
              )
              .limit(1);

            if (suppressed.length > 0) {
              stepResults.push({
                stepId: step.id,
                stepType: step.stepType,
                status: 'SKIPPED',
                summary: 'Skipped email: contact email is suppressed.',
                executedAt: nowIso,
              });
            } else {
              const dispatch = await dispatchEmailViaProvider({
                to: [contact.email],
                subject: String(cfg['subject'] || `Follow-up from ${wf.name}`),
                body: String(cfg['body'] || `Hi ${contact.firstName}, thanks for connecting!`),
                senderName: 'LocalGrowth OS',
                senderEmail: 'noreply@localhost',
              });
              stepResults.push({
                stepId: step.id,
                stepType: step.stepType,
                status: 'SUCCEEDED',
                summary: dispatch.note,
                executedAt: nowIso,
              });
            }
          }
        }
      } else if (step.stepType === 'CALL_WEBHOOK') {
        const targetUrl = String(cfg['url'] || '').trim();
        let matchedSecret = '';
        try {
          const [matchedHook] = await db
            .select({ encryptedSecret: webhooks.encryptedSecret })
            .from(webhooks)
            .where(
              and(
                eq(webhooks.organizationId, ctx.organizationId),
                eq(webhooks.direction, 'OUTGOING'),
                eq(webhooks.url, targetUrl),
                eq(webhooks.isActive, true),
              ),
            )
            .limit(1);
          if (matchedHook?.encryptedSecret) {
            matchedSecret = readSecretValue(matchedHook.encryptedSecret).value;
          }
        } catch {
          matchedSecret = '';
        }
        const trustedServerUrls = process.env['N8N_WEBHOOK_URL']?.trim()
          ? [process.env['N8N_WEBHOOK_URL'].trim()]
          : [];
        const res = await dispatchOutgoingWebhook({
          url: targetUrl,
          eventType: `workflow.${ctx.triggerType.toLowerCase()}`,
          payload: {
            workflowId: wf.id,
            workflowName: wf.name,
            organizationId: ctx.organizationId,
            contactId: ctx.contactId ?? null,
            dealId: ctx.dealId ?? null,
            metadata: ctx.metadata ?? {},
          },
          signingSecret: matchedSecret || undefined,
          trustedServerUrls,
        });
        if (!res.ok) anyFailure = true;
        stepResults.push({
          stepId: step.id,
          stepType: step.stepType,
          status: res.ok ? 'SUCCEEDED' : 'FAILED',
          summary: res.ok
            ? `Webhook delivered (HTTP ${res.statusCode})`
            : `Webhook failed: ${res.error}`,
          executedAt: nowIso,
        });
      } else if (step.stepType === 'DELAY') {
        const minutes = Number(cfg['minutes'] || 15);
        stepResults.push({
          stepId: step.id,
          stepType: step.stepType,
          status: 'SUCCEEDED',
          summary: `Delay marker (${minutes}m configured; continued immediately in single-process local mode)`,
          executedAt: nowIso,
        });
      }
    } catch (stepErr) {
      anyFailure = true;
      stepResults.push({
        stepId: step.id,
        stepType: step.stepType,
        status: 'FAILED',
        summary: stepErr instanceof Error ? stepErr.message : 'Step execution error',
        executedAt: nowIso,
      });
    }
  }

  const finalStatus =
    stepResults.length === 0
      ? 'SUCCEEDED'
      : anyFailure
        ? stepResults.some((s) => s.status === 'SUCCEEDED')
          ? 'PARTIAL'
          : 'FAILED'
        : 'SUCCEEDED';

  const [run] = await db
    .insert(workflowRuns)
    .values({
      organizationId: ctx.organizationId,
      workflowId: wf.id,
      triggerEvent: ctx.triggerType,
      status: finalStatus,
      payload: {
        contactId: ctx.contactId ?? null,
        businessId: ctx.businessId ?? null,
        dealId: ctx.dealId ?? null,
        ...(ctx.metadata ?? {}),
      },
      stepResults,
      errorMessage: anyFailure ? 'One or more steps reported a failure.' : '',
    })
    .returning();

  await db
    .update(workflows)
    .set({
      runCount: sql`${workflows.runCount} + 1`,
      lastRunAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(workflows.id, wf.id));

  return run;
}

export async function executeSingleWorkflow(workflowId: number, ctx: AutomationEventContext) {
  const [wf] = await db
    .select()
    .from(workflows)
    .where(and(eq(workflows.id, workflowId), eq(workflows.organizationId, ctx.organizationId)))
    .limit(1);
  if (!wf) return null;

  const steps = await db
    .select()
    .from(workflowSteps)
    .where(and(eq(workflowSteps.workflowId, wf.id), eq(workflowSteps.organizationId, ctx.organizationId)))
    .orderBy(asc(workflowSteps.position));

  const run = await runWorkflowSteps(wf, steps, ctx);

  await logActivity({
    organizationId: ctx.organizationId,
    userId: ctx.userId ?? null,
    action: 'workflow.executed',
    entityType: 'workflow',
    entityId: String(wf.id),
    summary: `Executed workflow "${wf.name}" (${run.status})`,
  });

  return run;
}

export async function executeWorkflowsForEvent(ctx: AutomationEventContext): Promise<void> {
  try {
    const activeWorkflows = await db
      .select()
      .from(workflows)
      .where(
        and(
          eq(workflows.organizationId, ctx.organizationId),
          eq(workflows.isActive, true),
          eq(workflows.triggerType, ctx.triggerType),
        ),
      );

    for (const wf of activeWorkflows) {
      const cfg = wf.triggerConfig || {};
      if (
        ctx.triggerType === 'CONTACT_STATUS_CHANGED' &&
        cfg['targetStatus'] &&
        cfg['targetStatus'] !== 'ALL' &&
        cfg['targetStatus'] !== ctx.statusValue
      ) {
        continue;
      }
      if (
        ctx.triggerType === 'DEAL_STAGE_CHANGED' &&
        cfg['targetStageName'] &&
        cfg['targetStageName'] !== 'ALL' &&
        cfg['targetStageName'] !== ctx.stageName
      ) {
        continue;
      }

      const steps = await db
        .select()
        .from(workflowSteps)
        .where(
          and(eq(workflowSteps.workflowId, wf.id), eq(workflowSteps.organizationId, ctx.organizationId)),
        )
        .orderBy(asc(workflowSteps.position));

      await runWorkflowSteps(wf, steps, ctx);
    }

    // Also fire any active outgoing webhooks subscribed to matching eventType
    const eventKey = ctx.triggerType.toLowerCase().replace(/_/g, '.');
    const orgHooks = await db
      .select()
      .from(webhooks)
      .where(
        and(
          eq(webhooks.organizationId, ctx.organizationId),
          eq(webhooks.direction, 'OUTGOING'),
          eq(webhooks.isActive, true),
        ),
      );

    const trustedServerUrls = process.env['N8N_WEBHOOK_URL']?.trim()
      ? [process.env['N8N_WEBHOOK_URL'].trim()]
      : [];

    for (const hook of orgHooks) {
      if (hook.eventType !== eventKey && hook.eventType !== '*') continue;
      let signingSecret = '';
      if (hook.encryptedSecret) {
        try {
          signingSecret = readSecretValue(hook.encryptedSecret).value;
        } catch {
          signingSecret = '';
        }
      }
      const res = await dispatchOutgoingWebhook({
        url: hook.url,
        eventType: eventKey,
        payload: {
          organizationId: ctx.organizationId,
          contactId: ctx.contactId ?? null,
          businessId: ctx.businessId ?? null,
          dealId: ctx.dealId ?? null,
          ...(ctx.metadata ?? {}),
        },
        signingSecret: signingSecret || undefined,
        trustedServerUrls,
      });
      await db
        .update(webhooks)
        .set({
          lastTriggeredAt: new Date(),
          lastStatusCode: res.statusCode,
          lastError: res.error,
        })
        .where(eq(webhooks.id, hook.id));
    }
  } catch (err) {
    console.error('Automation event execution error:', err);
  }
}

import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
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
  'metadata.google.internal',
  'metadata.goog',
]);

export function isPrivateOrReservedIp(rawIp: string): boolean {
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }

  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (
      ip.startsWith('fe8') ||
      ip.startsWith('fe9') ||
      ip.startsWith('fea') ||
      ip.startsWith('feb')
    ) {
      return true;
    }
    return false;
  }

  return true;
}

export function validateWebhookTargetUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  hostname: string;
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

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.internal')
  ) {
    return {
      valid: false,
      normalizedUrl: '',
      hostname: '',
      error: 'Local, loopback, and internal metadata webhook targets are blocked.',
    };
  }

  const strippedIp = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
  if (isIP(strippedIp) !== 0 && isPrivateOrReservedIp(strippedIp)) {
    return {
      valid: false,
      normalizedUrl: '',
      hostname: '',
      error: 'Private or reserved IP webhook targets are blocked.',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    hostname: strippedIp,
  };
}

export function signWebhookPayload(body: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

export async function dispatchOutgoingWebhook(params: {
  url: string;
  eventType: string;
  payload: Record<string, unknown>;
  signingSecret?: string;
}): Promise<{ ok: boolean; statusCode: number | null; error: string }> {
  const check = validateWebhookTargetUrl(params.url);
  if (!check.valid) {
    return { ok: false, statusCode: null, error: check.error || 'Blocked webhook target.' };
  }

  try {
    if (isIP(check.hostname) === 0) {
      const resolved = await lookup(check.hostname, { all: true });
      if (resolved.length === 0 || resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
        return {
          ok: false,
          statusCode: null,
          error: 'Target host resolved to a private or unreachable network address.',
        };
      }
    }

    const body = JSON.stringify({
      event: params.eventType,
      timestamp: new Date().toISOString(),
      data: params.payload,
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-LocalGrowth-Event': params.eventType,
    };
    if (params.signingSecret) {
      headers['X-LocalGrowth-Signature'] = signWebhookPayload(body, params.signingSecret);
    }

    const response = await fetch(check.normalizedUrl, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });

    const ok = response.status >= 200 && response.status < 300;
    return {
      ok,
      statusCode: response.status,
      error: ok ? '' : `Remote endpoint returned HTTP ${response.status}`,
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

    for (const hook of orgHooks) {
      if (hook.eventType !== eventKey && hook.eventType !== '*') continue;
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

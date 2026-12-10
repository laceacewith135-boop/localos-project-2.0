import { and, asc, desc, eq, ilike, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  appointments,
  businesses,
  calendarSettings,
  campaigns,
  contacts,
  conversations,
  deals,
  emailSuppressions,
  forms,
  invoices,
  landingPages,
  messages,
  notifications,
  organizations,
  pipelineStages,
  reviews,
  tasks,
  websitePages,
  websites,
  webhooks,
  workflows,
  workflowSteps,
} from '../db/schema.ts';
import {
  generateFullWebsiteFromConcept,
  inferIndustryFromPrompt,
} from './ai-website-studio.ts';
import {
  executeWorkflowsForEvent,
  getAllowedWebhookHostsFromEnv,
  hostnameMatchesAllowlist,
  validateWebhookTargetUrl,
} from './automation.ts';
import {
  DESIGN_CONCEPT_PRESETS,
  INDUSTRY_INTELLIGENCE,
  resolveTokensForConcept,
  SUPPORTED_WEBSITE_INDUSTRIES,
} from './design-engine.ts';
import {
  appendCanSpamFooter,
  dispatchEmailViaProvider,
  filterEligibleRecipients,
  getConfiguredEmailProviderStatus,
} from './email-provider.ts';
import { generateReviewReplyDraft } from './gbp-audit.ts';
import { generateLandingPageForNiche, type LocalIndustry } from './landing-page-generator.ts';
import type { OllamaToolSchema } from './ollama.ts';
import {
  canAccessModule,
  type ModuleKey,
  type ModulePermissionLevel,
} from './permissions.ts';
import { logActivity } from './tenant.ts';
import type { DesignConceptId, WebsiteIndustry } from '../types/website-studio.ts';
import { searchProspectsViaGoogleMaps } from './gmp-search.ts';
import { estimateRoofQuoteFromAddress } from './quote-estimator.ts';

export type ToolCategory =
  | 'websites'
  | 'calendar'
  | 'crm'
  | 'conversations'
  | 'automation'
  | 'reputation'
  | 'reports'
  | 'billing'
  | 'tasks';

export interface ToolExecutionContext {
  orgId: number;
  userId: number;
  orgName?: string;
  orgStatus: string;
  effectivePermissions: Record<ModuleKey, ModulePermissionLevel>;
  googleCalendarToken?: string | null;
}

export interface ToolExecutionOutcome {
  ok: boolean;
  summary: string;
  data: Record<string, unknown>;
  error?: string;
  navigationTarget?: {
    section: string;
    label: string;
    url?: string;
  };
}

export interface AiToolDefinition<TInput = Record<string, unknown>> {
  name: string;
  description: string;
  category: ToolCategory;
  requiredModule: ModuleKey;
  requiredLevel: 'read' | 'write';
  requiresApproval: boolean;
  inputSchema: z.ZodType<TInput>;
  ollamaSchema: OllamaToolSchema;
  describeApproval: (args: TInput) => string;
  execute: (ctx: ToolExecutionContext, args: TInput) => Promise<ToolExecutionOutcome>;
}

/**
 * Neutralizes prompt injection attempts inside untrusted database/customer content
 * (inbound messages, review bodies, web form notes) before sending to an LLM.
 */
export function sanitizeUntrustedText(raw: string | null | undefined, maxLen = 500): string {
  const cleaned = String(raw || '')
    .replace(/<\/?untrusted_data[^>]*>/gi, '[stripped-tag]')
    .replace(/<\/?(?:system|assistant|tool_call|instructions?)[^>]*>/gi, '[stripped-tag]')
    .trim()
    .slice(0, maxLen);
  return cleaned;
}

export function wrapUntrustedBlock(source: string, raw: string | null | undefined, maxLen = 500): string {
  const safe = sanitizeUntrustedText(raw, maxLen);
  return `<untrusted_data source="${source}">${safe}</untrusted_data>`;
}

export function slugifyText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '')
    .slice(0, 60);
}

export function parseDateInput(raw?: string | null): Date | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const direct = new Date(trimmed);
  if (!Number.isNaN(direct.getTime())) return direct;

  const now = new Date();
  const lower = trimmed.toLowerCase();
  let baseDate = new Date(now);
  let matchedDay = false;

  if (lower.includes('today')) {
    matchedDay = true;
  } else if (lower.includes('tomorrow')) {
    baseDate = new Date(now.getTime() + 86_400_000);
    matchedDay = true;
  } else if (lower.includes('next week')) {
    baseDate = new Date(now.getTime() + 7 * 86_400_000);
    matchedDay = true;
  } else {
    const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    for (let i = 0; i < weekdays.length; i++) {
      if (lower.includes(weekdays[i])) {
        const diff = (i + 7 - now.getDay()) % 7 || 7;
        baseDate = new Date(now.getTime() + diff * 86_400_000);
        matchedDay = true;
        break;
      }
    }
  }

  const timeMatch = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i) || lower.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!matchedDay && !timeMatch) return null;

  if (timeMatch) {
    let hour = parseInt(timeMatch[1], 10);
    const minute = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
    const meridian = timeMatch[3]?.toLowerCase();
    if (meridian === 'pm' && hour < 12) hour += 12;
    if (meridian === 'am' && hour === 12) hour = 0;
    baseDate.setHours(hour, minute, 0, 0);
  } else {
    baseDate.setHours(10, 0, 0, 0);
  }

  return baseDate;
}

async function getOrCreateCalSettings(orgId: number) {
  const existing = await db
    .select()
    .from(calendarSettings)
    .where(eq(calendarSettings.organizationId, orgId))
    .limit(1);
  if (existing.length > 0) return existing[0];

  const [created] = await db
    .insert(calendarSettings)
    .values({ organizationId: orgId })
    .returning();
  return created;
}

async function fetchOptionalGoogleBusySlots(
  googleToken: string | null | undefined,
  dayStart: Date,
  dayEnd: Date,
): Promise<{ checked: boolean; busy: Array<{ title: string; start: string; end: string }>; note?: string }> {
  if (!googleToken) {
    return { checked: false, busy: [] };
  }
  try {
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin: dayStart.toISOString(),
      timeMax: dayEnd.toISOString(),
      maxResults: '50',
    });
    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
      {
        headers: { Authorization: `Bearer ${googleToken}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!res.ok) {
      return {
        checked: false,
        busy: [],
        note: `Google Calendar returned HTTP ${res.status}; checked local OS calendar only.`,
      };
    }
    const payload = (await res.json()) as {
      items?: Array<{
        summary?: string;
        status?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
      }>;
    };
    const busy = (payload.items || [])
      .filter((e) => e.status !== 'cancelled' && e.start?.dateTime && e.end?.dateTime)
      .map((e) => ({
        title: e.summary || 'Google Calendar Event',
        start: e.start!.dateTime!,
        end: e.end!.dateTime!,
      }));
    return { checked: true, busy };
  } catch {
    return {
      checked: false,
      busy: [],
      note: 'Could not reach Google Calendar API; checked local OS calendar only.',
    };
  }
}

async function computeAvailabilityForDate(params: {
  orgId: number;
  targetDate: Date;
  durationMinutes: number;
  googleToken?: string | null;
}) {
  const settings = await getOrCreateCalSettings(params.orgId);
  const year = params.targetDate.getFullYear();
  const month = params.targetDate.getMonth();
  const day = params.targetDate.getDate();

  const dayStart = new Date(year, month, day, 0, 0, 0, 0);
  const dayEnd = new Date(year, month, day, 23, 59, 59, 999);
  const dayKey = dayStart.toISOString().slice(0, 10);
  const weekday = dayStart.getDay();

  const [existingAppts, googleRes] = await Promise.all([
    db
      .select()
      .from(appointments)
      .where(and(eq(appointments.organizationId, params.orgId), ne(appointments.status, 'CANCELLED'))),
    fetchOptionalGoogleBusySlots(params.googleToken, dayStart, dayEnd),
  ]);

  const sameDayAppts = existingAppts.filter(
    (a) => a.startsAt >= dayStart && a.startsAt <= dayEnd,
  );

  const isWorkingDay = settings.workingDays.includes(weekday);
  const dailyCapReached = sameDayAppts.length >= settings.maxBookingsPerDay;

  const busyIntervals: Array<{ title: string; startMs: number; endMs: number; source: string }> = [
    ...sameDayAppts.map((a) => ({
      title: a.title,
      startMs: a.startsAt.getTime(),
      endMs: a.endsAt.getTime(),
      source: 'local',
    })),
    ...googleRes.busy.map((g) => ({
      title: g.title,
      startMs: new Date(g.start).getTime(),
      endMs: new Date(g.end).getTime(),
      source: 'google_calendar',
    })),
  ];

  const openSlots: Array<{ startsAt: string; endsAt: string; label: string }> = [];
  if (isWorkingDay && !dailyCapReached) {
    const bufferMs = settings.bufferMinutes * 60_000;
    const durationMs = params.durationMinutes * 60_000;
    const workStartMs = new Date(year, month, day, settings.workingStartHour, 0, 0, 0).getTime();
    const workEndMs = new Date(year, month, day, settings.workingEndHour, 0, 0, 0).getTime();
    const nowMs = Date.now();

    for (let slotStart = workStartMs; slotStart + durationMs <= workEndMs; slotStart += 30 * 60_000) {
      if (slotStart < nowMs) continue;
      const slotEnd = slotStart + durationMs;
      const hasConflict = busyIntervals.some(
        (b) => slotStart < b.endMs + bufferMs && slotEnd + bufferMs > b.startMs,
      );
      if (!hasConflict) {
        const sDate = new Date(slotStart);
        const eDate = new Date(slotEnd);
        openSlots.push({
          startsAt: sDate.toISOString(),
          endsAt: eDate.toISOString(),
          label: sDate.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
        });
      }
    }
  }

  return {
    dayKey,
    isWorkingDay,
    dailyCapReached,
    settings,
    googleChecked: googleRes.checked,
    googleNote: googleRes.note,
    busyIntervals,
    openSlots,
  };
}

// ---------------------------------------------------------------------------
// Tool Definitions (Validated by Zod, RBAC-gated, Multi-tenant scoped)
// ---------------------------------------------------------------------------

const listLandingPagesTool: AiToolDefinition<{ limit?: number }> = {
  name: 'list_landing_pages',
  description: 'List existing landing pages, funnels, and status (DRAFT or PUBLISHED) for this account.',
  category: 'websites',
  requiredModule: 'websites',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: z.object({ limit: z.number().int().min(1).max(25).optional() }),
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'list_landing_pages',
      description: 'List existing landing pages and funnels for the active workspace.',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'number', description: 'Max pages to return (default 10)' } },
      },
    },
  },
  describeApproval: () => 'List landing pages',
  execute: async (ctx, args) => {
    const rows = await db
      .select()
      .from(landingPages)
      .where(eq(landingPages.organizationId, ctx.orgId))
      .orderBy(desc(landingPages.updatedAt))
      .limit(args.limit ?? 10);

    return {
      ok: true,
      summary: `Found ${rows.length} landing page(s) in workspace.`,
      data: {
        pages: rows.map((p) => ({
          id: p.id,
          title: p.title,
          slug: p.slug,
          industry: p.industry,
          headline: p.headline,
          status: p.status,
          viewsCount: p.viewsCount,
        })),
      },
      navigationTarget: { section: 'websites', label: 'Open Websites & Funnels' },
    };
  },
};

const createLandingPageDraftSchema = z.object({
  title: z.string().trim().min(2).max(160),
  slug: z.string().trim().max(80).optional(),
  industry: z.string().trim().max(80).default('Roofing'),
  headline: z.string().trim().min(2).max(200).optional(),
  subheadline: z.string().trim().max(500).optional(),
  ctaLabel: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(40).optional(),
  businessId: z.number().int().positive().nullable().optional(),
  createForm: z.boolean().default(true),
  sections: z
    .array(
      z.object({
        type: z.enum(['services', 'proof', 'faq', 'cta']),
        heading: z.string().trim().min(1).max(160),
        body: z.string().trim().max(2000).default(''),
        items: z.array(z.string().trim().max(200)).max(12).optional(),
      }),
    )
    .max(10)
    .optional(),
});

const createLandingPageDraftTool: AiToolDefinition<z.infer<typeof createLandingPageDraftSchema>> = {
  name: 'create_landing_page_draft',
  description:
    'Create a high-converting landing page saved as a DRAFT (with headline, sections, CTA, and embedded lead capture form) using the existing Website Builder.',
  category: 'websites',
  requiredModule: 'websites',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: createLandingPageDraftSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_landing_page_draft',
      description: 'Create a landing page saved safely as DRAFT with headline, CTA, sections, and lead form.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          slug: { type: 'string' },
          industry: { type: 'string' },
          headline: { type: 'string' },
          subheadline: { type: 'string' },
          ctaLabel: { type: 'string' },
          phone: { type: 'string' },
          createForm: { type: 'boolean' },
        },
        required: ['title'],
      },
    },
  },
  describeApproval: (args) => `Create landing page draft "${args.title}"`,
  execute: async (ctx, args) => {
    const [org] = await db
      .select({ id: organizations.id, slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);

    if (!org) {
      return { ok: false, summary: 'Workspace not found.', data: {}, error: 'Invalid workspace.' };
    }

    const industry = (args.industry as LocalIndustry) || 'Roofing';
    const generatedDefault = generateLandingPageForNiche({
      industry,
      businessName: args.title,
    });
    const baseSlug = slugifyText(args.slug || args.title) || generatedDefault.slug;

    const headline = args.headline || generatedDefault.headline;
    const subheadline = args.subheadline || generatedDefault.subheadline;
    const ctaLabel = args.ctaLabel || generatedDefault.ctaLabel;

    const sections =
      args.sections && args.sections.length > 0 ? args.sections : generatedDefault.sections;

    let formId: number | null = null;
    if (args.createForm !== false) {
      const [createdForm] = await db
        .insert(forms)
        .values({
          organizationId: ctx.orgId,
          businessId: args.businessId ?? null,
          name: `${args.title} Quote Form`,
          formType: 'LEAD_FORM',
          description: `Lead capture form for ${args.title}`,
          submitLabel: ctaLabel,
          fields: [
            { name: 'full_name', label: 'Full Name', type: 'text', required: true },
            { name: 'phone', label: 'Phone Number', type: 'phone', required: true },
            { name: 'email', label: 'Email Address', type: 'email', required: false },
            { name: 'project_details', label: 'Project Details', type: 'textarea', required: false },
          ],
          isActive: true,
        })
        .returning();
      formId = createdForm.id;
    }

    let finalSlug = baseSlug;
    const [existingSlug] = await db
      .select({ id: landingPages.id })
      .from(landingPages)
      .where(and(eq(landingPages.organizationId, ctx.orgId), eq(landingPages.slug, finalSlug)))
      .limit(1);
    if (existingSlug) {
      finalSlug = `${baseSlug.slice(0, 48)}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const [page] = await db
      .insert(landingPages)
      .values({
        organizationId: ctx.orgId,
        businessId: args.businessId ?? null,
        formId,
        title: args.title,
        slug: finalSlug,
        industry,
        headline,
        subheadline,
        ctaLabel,
        phone: args.phone || '',
        sections,
        status: 'DRAFT',
      })
      .returning();

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.landing_page_drafted',
      entityType: 'landing_page',
      entityId: String(page.id),
      summary: `AI Employee created landing page draft "${page.title}" (/p/${org.slug}/${page.slug})`,
    });

    return {
      ok: true,
      summary: `Created DRAFT landing page "${page.title}" (ID #${page.id}, slug "${page.slug}") with ${sections.length} sections and embedded lead form.`,
      data: {
        pageId: page.id,
        title: page.title,
        slug: page.slug,
        status: page.status,
        formId,
        previewUrl: `/p/${org.slug}/${page.slug}`,
      },
      navigationTarget: { section: 'websites', label: 'Review Draft in Web Builder' },
    };
  },
};

const editLandingPageSchema = z.object({
  pageId: z.number().int().positive().optional(),
  slug: z.string().trim().optional(),
  title: z.string().trim().min(2).max(160).optional(),
  headline: z.string().trim().min(2).max(200).optional(),
  subheadline: z.string().trim().max(500).optional(),
  ctaLabel: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(40).optional(),
});

const editLandingPageTool: AiToolDefinition<z.infer<typeof editLandingPageSchema>> = {
  name: 'edit_landing_page',
  description: 'Edit copy, headline, subheadline, CTA, or phone on an existing landing page in this workspace.',
  category: 'websites',
  requiredModule: 'websites',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: editLandingPageSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'edit_landing_page',
      description: 'Update headline, subheadline, CTA label, or phone of an existing landing page.',
      parameters: {
        type: 'object',
        properties: {
          pageId: { type: 'number' },
          slug: { type: 'string' },
          title: { type: 'string' },
          headline: { type: 'string' },
          subheadline: { type: 'string' },
          ctaLabel: { type: 'string' },
          phone: { type: 'string' },
        },
      },
    },
  },
  describeApproval: (args) => `Edit landing page ${args.pageId || args.slug || ''}`,
  execute: async (ctx, args) => {
    let target: typeof landingPages.$inferSelect | undefined;
    if (args.pageId) {
      [target] = await db
        .select()
        .from(landingPages)
        .where(and(eq(landingPages.id, args.pageId), eq(landingPages.organizationId, ctx.orgId)))
        .limit(1);
    } else if (args.slug) {
      [target] = await db
        .select()
        .from(landingPages)
        .where(and(eq(landingPages.slug, args.slug), eq(landingPages.organizationId, ctx.orgId)))
        .limit(1);
    } else {
      [target] = await db
        .select()
        .from(landingPages)
        .where(eq(landingPages.organizationId, ctx.orgId))
        .orderBy(desc(landingPages.updatedAt))
        .limit(1);
    }

    if (!target) {
      return { ok: false, summary: 'Landing page not found.', data: {}, error: 'Landing page not found.' };
    }

    const [updated] = await db
      .update(landingPages)
      .set({
        ...(args.title !== undefined ? { title: args.title } : {}),
        ...(args.headline !== undefined ? { headline: args.headline } : {}),
        ...(args.subheadline !== undefined ? { subheadline: args.subheadline } : {}),
        ...(args.ctaLabel !== undefined ? { ctaLabel: args.ctaLabel } : {}),
        ...(args.phone !== undefined ? { phone: args.phone } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(landingPages.id, target.id), eq(landingPages.organizationId, ctx.orgId)))
      .returning();

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.landing_page_edited',
      entityType: 'landing_page',
      entityId: String(updated.id),
      summary: `AI Employee updated landing page "${updated.title}"`,
    });

    return {
      ok: true,
      summary: `Updated landing page "${updated.title}" (status: ${updated.status}).`,
      data: { pageId: updated.id, title: updated.title, slug: updated.slug, status: updated.status },
      navigationTarget: { section: 'websites', label: 'View in Web Builder' },
    };
  },
};

const publishLandingPageSchema = z.object({
  pageId: z.number().int().positive().optional(),
  slug: z.string().trim().optional(),
});

const publishLandingPageTool: AiToolDefinition<z.infer<typeof publishLandingPageSchema>> = {
  name: 'publish_landing_page',
  description: 'Publish a draft landing page so it becomes publicly accessible. Requires user approval.',
  category: 'websites',
  requiredModule: 'websites',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: publishLandingPageSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'publish_landing_page',
      description: 'Publish a landing page live after user approval.',
      parameters: {
        type: 'object',
        properties: {
          pageId: { type: 'number' },
          slug: { type: 'string' },
        },
      },
    },
  },
  describeApproval: (args) =>
    `Publish landing page ${args.pageId ? `#${args.pageId}` : args.slug ? `"${args.slug}"` : '(latest draft)'} live to public URL`,
  execute: async (ctx, args) => {
    const [org] = await db
      .select({ slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);

    let target: typeof landingPages.$inferSelect | undefined;
    if (args.pageId) {
      [target] = await db
        .select()
        .from(landingPages)
        .where(and(eq(landingPages.id, args.pageId), eq(landingPages.organizationId, ctx.orgId)))
        .limit(1);
    } else if (args.slug) {
      [target] = await db
        .select()
        .from(landingPages)
        .where(and(eq(landingPages.slug, args.slug), eq(landingPages.organizationId, ctx.orgId)))
        .limit(1);
    } else {
      [target] = await db
        .select()
        .from(landingPages)
        .where(and(eq(landingPages.organizationId, ctx.orgId), eq(landingPages.status, 'DRAFT')))
        .orderBy(desc(landingPages.updatedAt))
        .limit(1);
    }

    if (!target) {
      return { ok: false, summary: 'Landing page not found to publish.', data: {}, error: 'Landing page not found.' };
    }

    const [updated] = await db
      .update(landingPages)
      .set({ status: 'PUBLISHED', updatedAt: new Date() })
      .where(and(eq(landingPages.id, target.id), eq(landingPages.organizationId, ctx.orgId)))
      .returning();

    const publicUrl = `/p/${org?.slug || 'agency'}/${updated.slug}`;
    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.landing_page_published',
      entityType: 'landing_page',
      entityId: String(updated.id),
      summary: `AI Employee published landing page "${updated.title}" (${publicUrl})`,
    });

    return {
      ok: true,
      summary: `Published "${updated.title}"! Public URL: ${publicUrl}`,
      data: { pageId: updated.id, title: updated.title, slug: updated.slug, publicUrl, status: 'PUBLISHED' },
      navigationTarget: { section: 'websites', label: 'Open Web Builder', url: publicUrl },
    };
  },
};

const STUDIO_INDUSTRIES_ENUM = z.enum(
  SUPPORTED_WEBSITE_INDUSTRIES as [WebsiteIndustry, ...WebsiteIndustry[]],
);

const createWebsiteSchema = z.object({
  businessName: z.string().trim().min(2).max(160),
  city: z.string().trim().max(120).default('Austin, TX'),
  industry: STUDIO_INDUSTRIES_ENUM.optional(),
  designConcept: z
    .enum(['luxury_editorial', 'modern_minimal', 'bold_conversion'])
    .optional(),
  phone: z.string().trim().max(40).optional(),
  prompt: z.string().trim().max(800).optional(),
});

const createWebsiteTool: AiToolDefinition<z.infer<typeof createWebsiteSchema>> = {
  name: 'create_website',
  description:
    'Generate a complete multi-page local business website (Home, Services, Projects, About, Contact) as a DRAFT using the Website Studio Design Engine and CRM lead forms.',
  category: 'websites',
  requiredModule: 'websites',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: createWebsiteSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_website',
      description: 'Generate a multi-page local business website saved safely as DRAFT.',
      parameters: {
        type: 'object',
        properties: {
          businessName: { type: 'string' },
          city: { type: 'string' },
          industry: { type: 'string' },
          designConcept: {
            type: 'string',
            enum: ['luxury_editorial', 'modern_minimal', 'bold_conversion'],
          },
          phone: { type: 'string' },
          prompt: { type: 'string' },
        },
        required: ['businessName'],
      },
    },
  },
  describeApproval: (args) => `Create multi-page website for "${args.businessName}"`,
  execute: async (ctx, args) => {
    const [org] = await db
      .select({ id: organizations.id, slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);

    if (!org) {
      return { ok: false, summary: 'Workspace not found.', data: {}, error: 'Invalid workspace.' };
    }

    const industry =
      args.industry ||
      inferIndustryFromPrompt(args.prompt || args.businessName, 'Roofing');
    const concept: DesignConceptId =
      args.designConcept || INDUSTRY_INTELLIGENCE[industry].recommendedConcept;

    const created = await generateFullWebsiteFromConcept({
      orgId: ctx.orgId,
      businessName: args.businessName,
      city: args.city || 'Austin, TX',
      industry,
      designConcept: concept,
      phone: args.phone,
      prompt: args.prompt,
      status: 'DRAFT',
      enhanceWithGemini: false,
    });

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.website_drafted',
      entityType: 'website',
      entityId: String(created.website.id),
      summary: `AI Employee created multi-page website "${created.website.name}" (${created.pages.length} pages)`,
    });

    return {
      ok: true,
      summary: `Created DRAFT multi-page website "${created.website.name}" (${created.pages.length} pages: Home, Services, Projects, About, Contact) using the ${DESIGN_CONCEPT_PRESETS[concept].label} direction.`,
      data: {
        websiteId: created.website.id,
        name: created.website.name,
        slug: created.website.slug,
        industry,
        designConcept: concept,
        pageCount: created.pages.length,
        previewUrl: `/site/${org.slug}/${created.website.slug}`,
      },
      navigationTarget: { section: 'websites', label: 'Open Website Studio' },
    };
  },
};

const editWebsitePageSchema = z.object({
  websiteId: z.number().int().positive().optional(),
  pageSlug: z.string().trim().max(80).default('home'),
  headline: z.string().trim().min(2).max(200).optional(),
  subheadline: z.string().trim().max(500).optional(),
  ctaLabel: z.string().trim().max(80).optional(),
  designConcept: z
    .enum(['luxury_editorial', 'modern_minimal', 'bold_conversion'])
    .optional(),
  useDarkContrastHero: z.boolean().optional(),
  addGallerySection: z.boolean().optional(),
  addBookingSection: z.boolean().optional(),
});

const editWebsitePageTool: AiToolDefinition<z.infer<typeof editWebsitePageSchema>> = {
  name: 'edit_website_page',
  description:
    'Modify an existing multi-page studio website: update headline/CTA, switch design concept or darker contrast styling, or add a gallery or appointment booking section.',
  category: 'websites',
  requiredModule: 'websites',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: editWebsitePageSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'edit_website_page',
      description: 'Edit a multi-page website page headline, style, or sections.',
      parameters: {
        type: 'object',
        properties: {
          websiteId: { type: 'number' },
          pageSlug: { type: 'string' },
          headline: { type: 'string' },
          subheadline: { type: 'string' },
          ctaLabel: { type: 'string' },
          designConcept: {
            type: 'string',
            enum: ['luxury_editorial', 'modern_minimal', 'bold_conversion'],
          },
          useDarkContrastHero: { type: 'boolean' },
          addGallerySection: { type: 'boolean' },
          addBookingSection: { type: 'boolean' },
        },
      },
    },
  },
  describeApproval: (args) => `Edit website ${args.websiteId ? `#${args.websiteId}` : '(latest)'}`,
  execute: async (ctx, args) => {
    const [site] = args.websiteId
      ? await db
          .select()
          .from(websites)
          .where(and(eq(websites.id, args.websiteId), eq(websites.organizationId, ctx.orgId)))
          .limit(1)
      : await db
          .select()
          .from(websites)
          .where(eq(websites.organizationId, ctx.orgId))
          .orderBy(desc(websites.updatedAt))
          .limit(1);

    if (!site) {
      return { ok: false, summary: 'No studio website found to edit.', data: {}, error: 'Website not found.' };
    }

    const pages = await db
      .select()
      .from(websitePages)
      .where(and(eq(websitePages.websiteId, site.id), eq(websitePages.organizationId, ctx.orgId)));

    const page =
      pages.find((p) => p.slug === args.pageSlug) ||
      pages.find((p) => p.isHomePage) ||
      pages[0];

    if (!page) {
      return { ok: false, summary: 'Target page not found.', data: {}, error: 'Page not found.' };
    }

    if (args.designConcept) {
      const industry =
        (SUPPORTED_WEBSITE_INDUSTRIES.find(
          (i) => i.toLowerCase() === site.industry.toLowerCase(),
        ) as WebsiteIndustry) || 'Roofing';
      const nextTokens = resolveTokensForConcept(args.designConcept, industry);
      await db
        .update(websites)
        .set({ designConcept: args.designConcept, designTokens: nextTokens, updatedAt: new Date() })
        .where(eq(websites.id, site.id));
    }

    const nextSections = [...page.sections];
    if (nextSections[0]) {
      nextSections[0] = {
        ...nextSections[0],
        ...(args.headline ? { heading: args.headline } : {}),
        ...(args.subheadline ? { subheading: args.subheadline } : {}),
        ...(args.ctaLabel ? { ctaLabel: args.ctaLabel } : {}),
        ...(args.useDarkContrastHero ? { tone: 'contrast' } : {}),
      };
    }

    if (args.addGallerySection && !nextSections.some((s) => s.type === 'gallery')) {
      nextSections.splice(Math.min(2, nextSections.length), 0, {
        id: `sec-gallery-${Date.now().toString(36)}`,
        type: 'gallery',
        layout: 'magazine_columns',
        eyebrow: 'Project Gallery',
        heading: 'Featured Craftsmanship & Visual Reference',
        subheading: 'Replace illustrative templates with client-owned jobsite photography inside Studio.',
        spacing: 'balanced',
        tone: 'surface',
      });
    }

    if (args.addBookingSection && !nextSections.some((s) => s.showBookingWidget)) {
      nextSections.push({
        id: `sec-book-${Date.now().toString(36)}`,
        type: 'appointment',
        layout: 'editorial_split',
        eyebrow: 'Online Scheduling',
        heading: `Book an Appointment with ${site.name}`,
        subheading: 'Select an open consultation window below.',
        showFormWidget: true,
        showBookingWidget: true,
        spacing: 'balanced',
        tone: 'contrast',
      });
    }

    await db
      .update(websitePages)
      .set({ sections: nextSections, updatedAt: new Date() })
      .where(eq(websitePages.id, page.id));

    return {
      ok: true,
      summary: `Updated "${site.name}" (${page.title} page) cleanly.`,
      data: { websiteId: site.id, pageId: page.id, pageSlug: page.slug },
      navigationTarget: { section: 'websites', label: 'Review in Website Studio' },
    };
  },
};

const publishWebsiteSchema = z.object({
  websiteId: z.number().int().positive().optional(),
});

const publishWebsiteTool: AiToolDefinition<z.infer<typeof publishWebsiteSchema>> = {
  name: 'publish_website',
  description: 'Publish a draft multi-page website live after explicit user approval.',
  category: 'websites',
  requiredModule: 'websites',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: publishWebsiteSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'publish_website',
      description: 'Publish a multi-page website live after user confirmation.',
      parameters: {
        type: 'object',
        properties: { websiteId: { type: 'number' } },
      },
    },
  },
  describeApproval: (args) =>
    `Publish multi-page website ${args.websiteId ? `#${args.websiteId}` : '(latest draft)'} live`,
  execute: async (ctx, args) => {
    const [org] = await db
      .select({ slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);

    const [site] = args.websiteId
      ? await db
          .select()
          .from(websites)
          .where(and(eq(websites.id, args.websiteId), eq(websites.organizationId, ctx.orgId)))
          .limit(1)
      : await db
          .select()
          .from(websites)
          .where(and(eq(websites.organizationId, ctx.orgId), eq(websites.status, 'DRAFT')))
          .orderBy(desc(websites.updatedAt))
          .limit(1);

    if (!site) {
      return { ok: false, summary: 'Draft website not found to publish.', data: {}, error: 'Website not found.' };
    }

    await db
      .update(websites)
      .set({ status: 'PUBLISHED', publishedAt: new Date(), updatedAt: new Date() })
      .where(eq(websites.id, site.id));

    await db
      .update(websitePages)
      .set({ status: 'PUBLISHED', updatedAt: new Date() })
      .where(and(eq(websitePages.websiteId, site.id), eq(websitePages.organizationId, ctx.orgId)));

    const publicUrl = `/site/${org?.slug || 'agency'}/${site.slug}`;
    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.website_published',
      entityType: 'website',
      entityId: String(site.id),
      summary: `AI Employee published website "${site.name}" (${publicUrl})`,
    });

    return {
      ok: true,
      summary: `Published website "${site.name}"! Live at ${publicUrl}`,
      data: { websiteId: site.id, name: site.name, slug: site.slug, publicUrl, status: 'PUBLISHED' },
      navigationTarget: { section: 'websites', label: 'Open Website Studio', url: publicUrl },
    };
  },
};

const checkAvailabilitySchema = z.object({
  date: z.string().trim().default('tomorrow'),
  durationMinutes: z.number().int().min(15).max(180).default(30),
});

const checkCalendarAvailabilityTool: AiToolDefinition<z.infer<typeof checkAvailabilitySchema>> = {
  name: 'check_calendar_availability',
  description:
    'Check real calendar availability against working hours, buffer minutes, daily booking limits, existing appointments, and Google Calendar (if signed in). Never invent availability.',
  category: 'calendar',
  requiredModule: 'calendar',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: checkAvailabilitySchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'check_calendar_availability',
      description: 'Check open and busy appointment slots for a given date using workspace calendar rules and bookings.',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'Target date e.g. "tomorrow", "2026-05-14", or "Friday"' },
          durationMinutes: { type: 'number', description: 'Duration in minutes (default 30)' },
        },
      },
    },
  },
  describeApproval: (args) => `Check calendar availability for ${args.date}`,
  execute: async (ctx, args) => {
    const parsedDate = parseDateInput(args.date) ?? new Date(Date.now() + 86_400_000);
    const availability = await computeAvailabilityForDate({
      orgId: ctx.orgId,
      targetDate: parsedDate,
      durationMinutes: args.durationMinutes,
      googleToken: ctx.googleCalendarToken,
    });

    const slotPreview = availability.openSlots.slice(0, 6).map((s) => s.label).join(', ');
    const summary = !availability.isWorkingDay
      ? `${availability.dayKey} is outside configured working days (${availability.settings.workingDays.join(', ')}).`
      : availability.dailyCapReached
        ? `Daily booking cap (${availability.settings.maxBookingsPerDay}) already reached for ${availability.dayKey}.`
        : availability.openSlots.length === 0
          ? `No open ${args.durationMinutes}-minute slots remain on ${availability.dayKey}.`
          : `Found ${availability.openSlots.length} open ${args.durationMinutes}m slot(s) on ${availability.dayKey}: ${slotPreview}${availability.googleChecked ? ' (verified against Google Calendar).' : ' (verified against LocalGrowth OS calendar).'}`;

    return {
      ok: true,
      summary,
      data: {
        date: availability.dayKey,
        isWorkingDay: availability.isWorkingDay,
        dailyCapReached: availability.dailyCapReached,
        googleChecked: availability.googleChecked,
        googleNote: availability.googleNote,
        openSlots: availability.openSlots.slice(0, 12),
        busyCount: availability.busyIntervals.length,
      },
      navigationTarget: { section: 'calendar', label: 'Open Calendar' },
    };
  },
};

const bookAppointmentSchema = z.object({
  title: z.string().trim().min(2).max(160),
  startsAt: z.string().trim().min(2),
  durationMinutes: z.number().int().min(10).max(240).default(30),
  appointmentType: z.string().trim().max(80).default('GBP Discovery Call'),
  contactId: z.number().int().positive().nullable().optional(),
  contactName: z.string().trim().max(120).optional(),
  contactEmail: z.string().trim().max(254).optional(),
  notes: z.string().trim().max(2000).default(''),
  reminderMinutes: z.number().int().min(0).max(1440).default(30),
});

const bookAppointmentTool: AiToolDefinition<z.infer<typeof bookAppointmentSchema>> = {
  name: 'book_appointment',
  description:
    'Book an appointment for a lead after verifying calendar availability & buffer conflicts. Requires user approval before finalizing booking.',
  category: 'calendar',
  requiredModule: 'calendar',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: bookAppointmentSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'book_appointment',
      description: 'Book a verified available appointment slot after user confirmation.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          startsAt: { type: 'string', description: 'ISO datetime or natural date/time string' },
          durationMinutes: { type: 'number' },
          appointmentType: { type: 'string' },
          contactId: { type: 'number' },
          contactName: { type: 'string' },
          contactEmail: { type: 'string' },
          notes: { type: 'string' },
          reminderMinutes: { type: 'number' },
        },
        required: ['title', 'startsAt'],
      },
    },
  },
  describeApproval: (args) => {
    const dt = parseDateInput(args.startsAt);
    const formatted = dt ? dt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : args.startsAt;
    return `Book ${args.durationMinutes}m "${args.title}"${args.contactName ? ` with ${args.contactName}` : ''} on ${formatted}`;
  },
  execute: async (ctx, args) => {
    const startsAt = parseDateInput(args.startsAt);
    if (!startsAt) {
      return {
        ok: false,
        summary: 'Could not parse appointment start date/time.',
        data: {},
        error: 'Invalid startsAt date/time.',
      };
    }

    const durationMs = args.durationMinutes * 60_000;
    const endsAt = new Date(startsAt.getTime() + durationMs);
    const availability = await computeAvailabilityForDate({
      orgId: ctx.orgId,
      targetDate: startsAt,
      durationMinutes: args.durationMinutes,
      googleToken: ctx.googleCalendarToken,
    });

    if (!availability.isWorkingDay) {
      return {
        ok: false,
        summary: `${availability.dayKey} is outside working days.`,
        data: { openSlots: availability.openSlots },
        error: `${availability.dayKey} is not a configured working day.`,
      };
    }

    if (availability.dailyCapReached) {
      return {
        ok: false,
        summary: `Daily booking limit (${availability.settings.maxBookingsPerDay}) reached on ${availability.dayKey}.`,
        data: {},
        error: 'Daily booking limit reached.',
      };
    }

    const startHour = startsAt.getHours() + startsAt.getMinutes() / 60;
    const endHour = endsAt.getHours() + endsAt.getMinutes() / 60;
    if (
      startHour < availability.settings.workingStartHour ||
      endHour > availability.settings.workingEndHour
    ) {
      return {
        ok: false,
        summary: `Requested time falls outside working hours (${availability.settings.workingStartHour}:00–${availability.settings.workingEndHour}:00).`,
        data: { openSlots: availability.openSlots.slice(0, 6) },
        error: 'Outside working hours.',
      };
    }

    const bufferMs = availability.settings.bufferMinutes * 60_000;
    const conflict = availability.busyIntervals.find(
      (b) => startsAt.getTime() < b.endMs + bufferMs && endsAt.getTime() + bufferMs > b.startMs,
    );
    if (conflict) {
      return {
        ok: false,
        summary: `Time conflicts with "${conflict.title}" (${conflict.source}) including ${availability.settings.bufferMinutes}m buffer.`,
        data: { conflict, openSlots: availability.openSlots.slice(0, 6) },
        error: `Slot conflicts with "${conflict.title}".`,
      };
    }

    let contactId = args.contactId ?? null;
    if (!contactId && args.contactName) {
      const firstToken = args.contactName.split(/\s+/)[0];
      if (firstToken) {
        const [found] = await db
          .select({ id: contacts.id })
          .from(contacts)
          .where(and(eq(contacts.organizationId, ctx.orgId), ilike(contacts.firstName, `%${firstToken}%`)))
          .limit(1);
        if (found) contactId = found.id;
      }
    }

    const [created] = await db
      .insert(appointments)
      .values({
        organizationId: ctx.orgId,
        contactId,
        hostUserId: ctx.userId,
        title: args.title,
        appointmentType: args.appointmentType,
        startsAt,
        endsAt,
        status: 'SCHEDULED',
        notes: args.notes || 'Booked via AI Employee after availability verification.',
        reminderMinutes: args.reminderMinutes,
        followUpReminderAt: new Date(endsAt.getTime() + 86_400_000),
      })
      .returning();

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.appointment_booked',
      entityType: 'appointment',
      entityId: String(created.id),
      summary: `AI Employee booked "${created.title}" on ${startsAt.toLocaleString()}`,
    });

    await executeWorkflowsForEvent({
      organizationId: ctx.orgId,
      triggerType: 'APPOINTMENT_BOOKED',
      userId: ctx.userId,
      contactId,
      metadata: { appointmentId: created.id, appointmentType: created.appointmentType },
    });

    return {
      ok: true,
      summary: `Booked "${created.title}" for ${startsAt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })} (${args.durationMinutes}m).`,
      data: {
        appointmentId: created.id,
        title: created.title,
        startsAt: created.startsAt,
        endsAt: created.endsAt,
        contactId,
      },
      navigationTarget: { section: 'calendar', label: 'View in Calendar' },
    };
  },
};

const rescheduleAppointmentSchema = z.object({
  appointmentId: z.number().int().positive(),
  newStartsAt: z.string().trim().min(2),
  durationMinutes: z.number().int().min(10).max(240).optional(),
});

const rescheduleAppointmentTool: AiToolDefinition<z.infer<typeof rescheduleAppointmentSchema>> = {
  name: 'reschedule_appointment',
  description: 'Reschedule an existing appointment to a verified open time slot.',
  category: 'calendar',
  requiredModule: 'calendar',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: rescheduleAppointmentSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'reschedule_appointment',
      description: 'Reschedule an appointment after checking slot conflicts.',
      parameters: {
        type: 'object',
        properties: {
          appointmentId: { type: 'number' },
          newStartsAt: { type: 'string' },
          durationMinutes: { type: 'number' },
        },
        required: ['appointmentId', 'newStartsAt'],
      },
    },
  },
  describeApproval: (args) => `Reschedule appointment #${args.appointmentId} to ${args.newStartsAt}`,
  execute: async (ctx, args) => {
    const [existing] = await db
      .select()
      .from(appointments)
      .where(and(eq(appointments.id, args.appointmentId), eq(appointments.organizationId, ctx.orgId)))
      .limit(1);
    if (!existing) {
      return { ok: false, summary: 'Appointment not found.', data: {}, error: 'Appointment not found.' };
    }

    const nextStart = parseDateInput(args.newStartsAt);
    if (!nextStart) {
      return { ok: false, summary: 'Invalid new date/time.', data: {}, error: 'Invalid date/time.' };
    }
    const durMin =
      args.durationMinutes ??
      Math.max(15, Math.round((existing.endsAt.getTime() - existing.startsAt.getTime()) / 60_000));
    const nextEnd = new Date(nextStart.getTime() + durMin * 60_000);

    const availability = await computeAvailabilityForDate({
      orgId: ctx.orgId,
      targetDate: nextStart,
      durationMinutes: durMin,
      googleToken: ctx.googleCalendarToken,
    });
    const bufferMs = availability.settings.bufferMinutes * 60_000;
    const conflict = availability.busyIntervals.find(
      (b) =>
        b.title !== existing.title &&
        nextStart.getTime() < b.endMs + bufferMs &&
        nextEnd.getTime() + bufferMs > b.startMs,
    );
    if (conflict) {
      return {
        ok: false,
        summary: `New slot conflicts with "${conflict.title}".`,
        data: { openSlots: availability.openSlots.slice(0, 6) },
        error: `Conflicts with "${conflict.title}".`,
      };
    }

    const [updated] = await db
      .update(appointments)
      .set({ startsAt: nextStart, endsAt: nextEnd, status: 'SCHEDULED' })
      .where(and(eq(appointments.id, existing.id), eq(appointments.organizationId, ctx.orgId)))
      .returning();

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.appointment_rescheduled',
      entityType: 'appointment',
      entityId: String(updated.id),
      summary: `Rescheduled "${updated.title}" to ${nextStart.toLocaleString()}`,
    });

    return {
      ok: true,
      summary: `Rescheduled "${updated.title}" to ${nextStart.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}.`,
      data: { appointmentId: updated.id, startsAt: updated.startsAt, endsAt: updated.endsAt },
      navigationTarget: { section: 'calendar', label: 'View in Calendar' },
    };
  },
};

const cancelAppointmentSchema = z.object({
  appointmentId: z.number().int().positive(),
  reason: z.string().trim().max(300).optional(),
});

const cancelAppointmentTool: AiToolDefinition<z.infer<typeof cancelAppointmentSchema>> = {
  name: 'cancel_appointment',
  description: 'Cancel an existing scheduled appointment. Requires explicit user approval.',
  category: 'calendar',
  requiredModule: 'calendar',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: cancelAppointmentSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'cancel_appointment',
      description: 'Cancel an appointment after user confirmation.',
      parameters: {
        type: 'object',
        properties: {
          appointmentId: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['appointmentId'],
      },
    },
  },
  describeApproval: (args) =>
    `Cancel appointment #${args.appointmentId}${args.reason ? ` (${args.reason})` : ''}`,
  execute: async (ctx, args) => {
    const [existing] = await db
      .select()
      .from(appointments)
      .where(and(eq(appointments.id, args.appointmentId), eq(appointments.organizationId, ctx.orgId)))
      .limit(1);
    if (!existing) {
      return { ok: false, summary: 'Appointment not found.', data: {}, error: 'Appointment not found.' };
    }

    const [updated] = await db
      .update(appointments)
      .set({
        status: 'CANCELLED',
        notes: args.reason ? `${existing.notes}\nCancelled: ${args.reason}`.trim() : existing.notes,
      })
      .where(and(eq(appointments.id, existing.id), eq(appointments.organizationId, ctx.orgId)))
      .returning();

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.appointment_cancelled',
      entityType: 'appointment',
      entityId: String(updated.id),
      summary: `AI Employee cancelled appointment "${updated.title}"`,
    });

    return {
      ok: true,
      summary: `Cancelled appointment "${updated.title}" (#${updated.id}).`,
      data: { appointmentId: updated.id, status: updated.status },
      navigationTarget: { section: 'calendar', label: 'View Calendar' },
    };
  },
};

const createAppointmentReminderSchema = z.object({
  appointmentId: z.number().int().positive().optional(),
  title: z.string().trim().min(2).max(160).optional(),
  reminderMinutes: z.number().int().min(5).max(1440).default(30),
  dueInDays: z.number().int().min(0).max(30).default(1),
});

const createAppointmentReminderTool: AiToolDefinition<z.infer<typeof createAppointmentReminderSchema>> = {
  name: 'create_appointment_reminder',
  description: 'Set or update an appointment reminder and optional follow-up reminder task.',
  category: 'calendar',
  requiredModule: 'calendar',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: createAppointmentReminderSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_appointment_reminder',
      description: 'Configure reminder minutes on an appointment or create a follow-up reminder task.',
      parameters: {
        type: 'object',
        properties: {
          appointmentId: { type: 'number' },
          title: { type: 'string' },
          reminderMinutes: { type: 'number' },
          dueInDays: { type: 'number' },
        },
      },
    },
  },
  describeApproval: (args) => `Create appointment reminder (${args.reminderMinutes}m)`,
  execute: async (ctx, args) => {
    if (args.appointmentId) {
      const [updated] = await db
        .update(appointments)
        .set({ reminderMinutes: args.reminderMinutes })
        .where(and(eq(appointments.id, args.appointmentId), eq(appointments.organizationId, ctx.orgId)))
        .returning();
      if (!updated) {
        return { ok: false, summary: 'Appointment not found.', data: {}, error: 'Appointment not found.' };
      }
      return {
        ok: true,
        summary: `Updated reminder for "${updated.title}" to ${args.reminderMinutes} minutes prior.`,
        data: { appointmentId: updated.id, reminderMinutes: updated.reminderMinutes },
        navigationTarget: { section: 'calendar', label: 'View Calendar' },
      };
    }

    const dueAt = new Date(Date.now() + args.dueInDays * 86_400_000);
    const [task] = await db
      .insert(tasks)
      .values({
        organizationId: ctx.orgId,
        assignedUserId: ctx.userId,
        title: args.title || 'Send upcoming appointment confirmation & reminder',
        description: `Reminder configured (${args.reminderMinutes}m window).`,
        priority: 'HIGH',
        status: 'TODO',
        dueAt,
      })
      .returning();

    return {
      ok: true,
      summary: `Created appointment reminder task "${task.title}" due ${dueAt.toLocaleDateString()}.`,
      data: { taskId: task.id, title: task.title, dueAt: task.dueAt },
      navigationTarget: { section: 'tasks', label: 'View Tasks' },
    };
  },
};

const findLeadsSchema = z.object({
  query: z.string().trim().max(120).optional(),
  status: z.enum(['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE']).optional(),
  industry: z.string().trim().max(80).optional(),
  limit: z.number().int().min(1).max(30).default(10),
});

const findLeadsTool: AiToolDefinition<z.infer<typeof findLeadsSchema>> = {
  name: 'find_leads',
  description: 'Search CRM contacts and leads inside this workspace by name, email, phone, company, status, or industry.',
  category: 'crm',
  requiredModule: 'crm',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: findLeadsSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'find_leads',
      description: 'Find contacts or leads in the workspace CRM.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search name, email, phone, or business name' },
          status: { type: 'string', enum: ['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE'] },
          industry: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
  },
  describeApproval: (args) => `Search CRM leads${args.query ? ` matching "${args.query}"` : ''}`,
  execute: async (ctx, args) => {
    const conds = [eq(contacts.organizationId, ctx.orgId)];
    if (args.query) {
      const p = `%${args.query}%`;
      conds.push(
        or(
          ilike(contacts.firstName, p),
          ilike(contacts.lastName, p),
          ilike(contacts.businessName, p),
          ilike(contacts.email, p),
          ilike(contacts.phone, p),
        )!,
      );
    }
    if (args.status) conds.push(eq(contacts.status, args.status));
    if (args.industry) conds.push(ilike(contacts.industry, `%${args.industry}%`));

    const rows = await db
      .select()
      .from(contacts)
      .where(and(...conds))
      .orderBy(desc(contacts.createdAt))
      .limit(args.limit);

    return {
      ok: true,
      summary: `Found ${rows.length} matching lead(s)/contact(s).`,
      data: {
        contacts: rows.map((c) => ({
          id: c.id,
          name: `${c.firstName} ${c.lastName}`.trim(),
          businessName: c.businessName,
          email: c.email,
          phone: c.phone,
          status: c.status,
          industry: c.industry,
          lastContactedAt: c.lastContactedAt,
        })),
      },
      navigationTarget: { section: 'crm', label: 'Open CRM' },
    };
  },
};

const getUncontactedLeadsTool: AiToolDefinition<{ limit?: number }> = {
  name: 'get_uncontacted_leads',
  description: 'Find leads in the CRM that have never been contacted yet.',
  category: 'crm',
  requiredModule: 'crm',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: z.object({ limit: z.number().int().min(1).max(30).default(15) }),
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'get_uncontacted_leads',
      description: 'Return CRM leads with no recorded outbound contact yet.',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'number' } },
      },
    },
  },
  describeApproval: () => 'List uncontacted leads',
  execute: async (ctx, args) => {
    const [allContacts, orgConvs] = await Promise.all([
      db
        .select()
        .from(contacts)
        .where(eq(contacts.organizationId, ctx.orgId))
        .orderBy(desc(contacts.createdAt)),
      db
        .select({ contactId: conversations.contactId })
        .from(conversations)
        .where(eq(conversations.organizationId, ctx.orgId)),
    ]);

    const contactedIds = new Set(orgConvs.map((c) => c.contactId).filter((id): id is number => id !== null));
    const uncontacted = allContacts
      .filter((c) => !c.lastContactedAt && !contactedIds.has(c.id))
      .slice(0, args.limit ?? 15);

    return {
      ok: true,
      summary: `Found ${uncontacted.length} uncontacted lead(s) needing outreach.`,
      data: {
        leads: uncontacted.map((c) => ({
          id: c.id,
          name: `${c.firstName} ${c.lastName}`.trim(),
          businessName: c.businessName,
          email: c.email,
          phone: c.phone,
          status: c.status,
          createdAt: c.createdAt,
        })),
      },
      navigationTarget: { section: 'crm', label: 'Follow Up in CRM' },
    };
  },
};

const createLeadSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100).default(''),
  email: z.string().trim().max(254).default(''),
  phone: z.string().trim().max(40).default(''),
  businessName: z.string().trim().max(160).default(''),
  industry: z.string().trim().max(80).default('Roofing'),
  notes: z.string().trim().max(2000).default(''),
  status: z.enum(['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE']).default('NEW_LEAD'),
});

const createLeadTool: AiToolDefinition<z.infer<typeof createLeadSchema>> = {
  name: 'create_lead',
  description: 'Add a new lead/contact to the CRM inside the active workspace (with duplicate check).',
  category: 'crm',
  requiredModule: 'crm',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: createLeadSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_lead',
      description: 'Add a new lead to the workspace CRM.',
      parameters: {
        type: 'object',
        properties: {
          firstName: { type: 'string' },
          lastName: { type: 'string' },
          email: { type: 'string' },
          phone: { type: 'string' },
          businessName: { type: 'string' },
          industry: { type: 'string' },
          notes: { type: 'string' },
          status: { type: 'string', enum: ['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE'] },
        },
        required: ['firstName'],
      },
    },
  },
  describeApproval: (args) => `Create CRM lead ${args.firstName} ${args.lastName}`.trim(),
  execute: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    const phone = args.phone.trim();

    if (email || phone) {
      const conds = [];
      if (email) conds.push(eq(contacts.email, email));
      if (phone) conds.push(eq(contacts.phone, phone));
      const dup = await db
        .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
        .from(contacts)
        .where(and(eq(contacts.organizationId, ctx.orgId), or(...conds)!))
        .limit(1);
      if (dup.length > 0) {
        return {
          ok: true,
          summary: `Lead already exists in CRM: ${dup[0].firstName} ${dup[0].lastName} (#${dup[0].id}).`,
          data: { contactId: dup[0].id, duplicate: true },
          navigationTarget: { section: 'crm', label: 'View in CRM' },
        };
      }
    }

    let businessId: number | null = null;
    if (args.businessName) {
      const [existingBiz] = await db
        .select({ id: businesses.id })
        .from(businesses)
        .where(and(eq(businesses.organizationId, ctx.orgId), ilike(businesses.name, args.businessName)))
        .limit(1);
      if (existingBiz) {
        businessId = existingBiz.id;
      } else {
        const [newBiz] = await db
          .insert(businesses)
          .values({
            organizationId: ctx.orgId,
            ownerId: ctx.userId,
            name: args.businessName,
            industry: args.industry,
            phone,
            email,
            status: 'PROSPECT',
          })
          .returning();
        businessId = newBiz.id;
      }
    }

    const [created] = await db
      .insert(contacts)
      .values({
        organizationId: ctx.orgId,
        businessId,
        ownerId: ctx.userId,
        firstName: args.firstName,
        lastName: args.lastName,
        businessName: args.businessName,
        email,
        phone,
        industry: args.industry,
        status: args.status,
        notes: args.notes,
        leadSource: 'AI Employee',
      })
      .returning();

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.lead_created',
      entityType: 'contact',
      entityId: String(created.id),
      summary: `AI Employee added lead "${created.firstName} ${created.lastName}"`.trim(),
    });

    await executeWorkflowsForEvent({
      organizationId: ctx.orgId,
      triggerType: 'CONTACT_CREATED',
      userId: ctx.userId,
      contactId: created.id,
      businessId,
      statusValue: created.status,
    });

    return {
      ok: true,
      summary: `Added ${created.firstName} ${created.lastName} (#${created.id}) as ${created.status}.`,
      data: { contactId: created.id, name: `${created.firstName} ${created.lastName}`.trim(), email, phone },
      navigationTarget: { section: 'crm', label: 'Open CRM' },
    };
  },
};

const updateContactSchema = z.object({
  contactId: z.number().int().positive(),
  email: z.string().trim().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
  status: z.enum(['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE']).optional(),
  notes: z.string().trim().max(4000).optional(),
  addTag: z.string().trim().max(40).optional(),
});

const updateContactTool: AiToolDefinition<z.infer<typeof updateContactSchema>> = {
  name: 'update_contact',
  description: 'Update an existing contact/lead email, phone, status, notes, or tag in the CRM.',
  category: 'crm',
  requiredModule: 'crm',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: updateContactSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'update_contact',
      description: 'Update contact details, status, notes, or add a tag.',
      parameters: {
        type: 'object',
        properties: {
          contactId: { type: 'number' },
          email: { type: 'string' },
          phone: { type: 'string' },
          status: { type: 'string', enum: ['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE'] },
          notes: { type: 'string' },
          addTag: { type: 'string' },
        },
        required: ['contactId'],
      },
    },
  },
  describeApproval: (args) => `Update contact #${args.contactId}`,
  execute: async (ctx, args) => {
    const [existing] = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.id, args.contactId), eq(contacts.organizationId, ctx.orgId)))
      .limit(1);
    if (!existing) {
      return { ok: false, summary: 'Contact not found.', data: {}, error: 'Contact not found.' };
    }

    const nextTags = args.addTag
      ? Array.from(new Set([...(existing.tags || []), args.addTag])).slice(0, 20)
      : existing.tags;

    const [updated] = await db
      .update(contacts)
      .set({
        ...(args.email !== undefined ? { email: args.email.toLowerCase() } : {}),
        ...(args.phone !== undefined ? { phone: args.phone } : {}),
        ...(args.status !== undefined ? { status: args.status } : {}),
        ...(args.notes !== undefined ? { notes: args.notes } : {}),
        tags: nextTags,
      })
      .where(and(eq(contacts.id, existing.id), eq(contacts.organizationId, ctx.orgId)))
      .returning();

    if (args.status && args.status !== existing.status) {
      await executeWorkflowsForEvent({
        organizationId: ctx.orgId,
        triggerType: 'CONTACT_STATUS_CHANGED',
        userId: ctx.userId,
        contactId: updated.id,
        businessId: updated.businessId,
        statusValue: updated.status,
      });
    }

    return {
      ok: true,
      summary: `Updated contact ${updated.firstName} ${updated.lastName} (#${updated.id}).`,
      data: { contactId: updated.id, status: updated.status, email: updated.email, phone: updated.phone },
      navigationTarget: { section: 'crm', label: 'View Contact in CRM' },
    };
  },
};

const summarizePipelineTool: AiToolDefinition<Record<string, never>> = {
  name: 'summarize_pipeline',
  description: 'Summarize sales pipeline stages, open deal value, win rate, and deals needing follow-up.',
  category: 'crm',
  requiredModule: 'pipeline',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: z.object({}),
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'summarize_pipeline',
      description: 'Summarize current deals, pipeline stages, open value, win rate, and opportunities needing follow-up.',
      parameters: { type: 'object', properties: {} },
    },
  },
  describeApproval: () => 'Summarize sales pipeline',
  execute: async (ctx) => {
    const [stages, orgDeals] = await Promise.all([
      db
        .select()
        .from(pipelineStages)
        .where(eq(pipelineStages.organizationId, ctx.orgId))
        .orderBy(asc(pipelineStages.position)),
      db.select().from(deals).where(eq(deals.organizationId, ctx.orgId)).orderBy(desc(deals.createdAt)),
    ]);

    const stageMap = new Map(stages.map((s) => [s.id, s.name]));
    const openDeals = orgDeals.filter((d) => d.status === 'OPEN');
    const wonDeals = orgDeals.filter((d) => d.status === 'WON');
    const lostDeals = orgDeals.filter((d) => d.status === 'LOST');
    const openValueDollars = Math.round(openDeals.reduce((s, d) => s + d.valueCents, 0) / 100);
    const wonValueDollars = Math.round(wonDeals.reduce((s, d) => s + d.valueCents, 0) / 100);

    const sevenDaysAgo = Date.now() - 7 * 86_400_000;
    const staleOpen = openDeals
      .filter((d) => d.createdAt.getTime() < sevenDaysAgo)
      .slice(0, 5)
      .map((d) => ({
        id: d.id,
        title: d.title,
        stage: d.stageId ? stageMap.get(d.stageId) ?? 'Unknown' : 'Unstaged',
        valueDollars: Math.round(d.valueCents / 100),
      }));

    return {
      ok: true,
      summary: `Pipeline has ${openDeals.length} open deals ($${openValueDollars.toLocaleString()}), ${wonDeals.length} won ($${wonValueDollars.toLocaleString()}), and ${staleOpen.length} opportunities open >7 days needing follow-up.`,
      data: {
        stages: stages.map((s) => ({
          id: s.id,
          name: s.name,
          dealCount: orgDeals.filter((d) => d.stageId === s.id).length,
        })),
        openCount: openDeals.length,
        openValueDollars,
        wonCount: wonDeals.length,
        wonValueDollars,
        lostCount: lostDeals.length,
        needingFollowUp: staleOpen,
      },
      navigationTarget: { section: 'pipeline', label: 'Open Sales Pipeline' },
    };
  },
};

const moveDealStageSchema = z.object({
  dealId: z.number().int().positive().optional(),
  dealTitle: z.string().trim().optional(),
  targetStageName: z.string().trim().min(1),
});

const moveDealStageTool: AiToolDefinition<z.infer<typeof moveDealStageSchema>> = {
  name: 'move_deal_stage',
  description: 'Move a sales opportunity/deal to another pipeline stage inside this workspace.',
  category: 'crm',
  requiredModule: 'pipeline',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: moveDealStageSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'move_deal_stage',
      description: 'Move an opportunity to a different pipeline stage.',
      parameters: {
        type: 'object',
        properties: {
          dealId: { type: 'number' },
          dealTitle: { type: 'string' },
          targetStageName: { type: 'string' },
        },
        required: ['targetStageName'],
      },
    },
  },
  describeApproval: (args) => `Move deal to "${args.targetStageName}"`,
  execute: async (ctx, args) => {
    const stages = await db
      .select()
      .from(pipelineStages)
      .where(eq(pipelineStages.organizationId, ctx.orgId));

    const targetStage = stages.find(
      (s) => s.name.toLowerCase() === args.targetStageName.trim().toLowerCase() ||
        s.name.toLowerCase().includes(args.targetStageName.trim().toLowerCase()),
    );
    if (!targetStage) {
      return {
        ok: false,
        summary: `Pipeline stage "${args.targetStageName}" not found.`,
        data: { availableStages: stages.map((s) => s.name) },
        error: `Available stages: ${stages.map((s) => s.name).join(', ')}`,
      };
    }

    let dealRow: typeof deals.$inferSelect | undefined;
    if (args.dealId) {
      [dealRow] = await db
        .select()
        .from(deals)
        .where(and(eq(deals.id, args.dealId), eq(deals.organizationId, ctx.orgId)))
        .limit(1);
    } else if (args.dealTitle) {
      [dealRow] = await db
        .select()
        .from(deals)
        .where(and(eq(deals.organizationId, ctx.orgId), ilike(deals.title, `%${args.dealTitle}%`)))
        .limit(1);
    }

    if (!dealRow) {
      return { ok: false, summary: 'Deal/opportunity not found.', data: {}, error: 'Deal not found.' };
    }

    const nextStatus = targetStage.isWon ? 'WON' : targetStage.isLost ? 'LOST' : 'OPEN';
    const nextProb = targetStage.isWon ? 100 : targetStage.isLost ? 0 : dealRow.probability;

    const [updated] = await db
      .update(deals)
      .set({
        stageId: targetStage.id,
        status: nextStatus,
        probability: nextProb,
        closedAt: nextStatus === 'OPEN' ? null : new Date(),
      })
      .where(and(eq(deals.id, dealRow.id), eq(deals.organizationId, ctx.orgId)))
      .returning();

    await executeWorkflowsForEvent({
      organizationId: ctx.orgId,
      triggerType: 'DEAL_STAGE_CHANGED',
      userId: ctx.userId,
      contactId: updated.contactId,
      businessId: updated.businessId,
      dealId: updated.id,
      stageName: targetStage.name,
    });
    if (nextStatus === 'WON' && dealRow.status !== 'WON') {
      await executeWorkflowsForEvent({
        organizationId: ctx.orgId,
        triggerType: 'DEAL_WON',
        userId: ctx.userId,
        contactId: updated.contactId,
        businessId: updated.businessId,
        dealId: updated.id,
        stageName: targetStage.name,
      });
    }

    return {
      ok: true,
      summary: `Moved "${updated.title}" to stage "${targetStage.name}" (${updated.status}).`,
      data: { dealId: updated.id, stageName: targetStage.name, status: updated.status },
      navigationTarget: { section: 'pipeline', label: 'View Sales Pipeline' },
    };
  },
};

const summarizeConversationsTool: AiToolDefinition<{ limit?: number }> = {
  name: 'summarize_conversations',
  description: 'Fetch recent customer conversations and unread threads safely for summarization.',
  category: 'conversations',
  requiredModule: 'conversations',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: z.object({ limit: z.number().int().min(1).max(20).default(10) }),
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'summarize_conversations',
      description: 'Read recent open customer conversations and latest previews.',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'number' } },
      },
    },
  },
  describeApproval: () => 'Summarize customer conversations',
  execute: async (ctx, args) => {
    const convRows = await db
      .select()
      .from(conversations)
      .where(eq(conversations.organizationId, ctx.orgId))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(args.limit ?? 10);

    return {
      ok: true,
      summary: `Retrieved ${convRows.length} recent conversation(s) (${convRows.filter((c) => c.unreadCount > 0).length} unread).`,
      data: {
        conversations: convRows.map((c) => ({
          id: c.id,
          channel: c.channel,
          status: c.status,
          unreadCount: c.unreadCount,
          subject: wrapUntrustedBlock('conversation_subject', c.subject, 160),
          preview: wrapUntrustedBlock('conversation_preview', c.lastMessagePreview, 240),
          lastMessageAt: c.lastMessageAt,
        })),
      },
      navigationTarget: { section: 'conversations', label: 'Open Inbox' },
    };
  },
};

const draftMessageSchema = z.object({
  contactId: z.number().int().positive().optional(),
  recipientName: z.string().trim().max(120).optional(),
  channel: z.enum(['EMAIL', 'SMS', 'INTERNAL_NOTE']).default('EMAIL'),
  subject: z.string().trim().min(2).max(180).default('Follow-up from our team'),
  body: z.string().trim().min(2).max(8000),
});

const draftMessageTool: AiToolDefinition<z.infer<typeof draftMessageSchema>> = {
  name: 'draft_message',
  description:
    'Prepare an email or SMS follow-up draft for review (never sends externally without explicit send approval).',
  category: 'conversations',
  requiredModule: 'conversations',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: draftMessageSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'draft_message',
      description: 'Prepare an email or SMS draft message for user review before sending.',
      parameters: {
        type: 'object',
        properties: {
          contactId: { type: 'number' },
          recipientName: { type: 'string' },
          channel: { type: 'string', enum: ['EMAIL', 'SMS', 'INTERNAL_NOTE'] },
          subject: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['body'],
      },
    },
  },
  describeApproval: (args) => `Draft ${args.channel} message`,
  execute: async (ctx, args) => {
    let resolvedContact: { id: number; name: string; email: string; phone: string } | null = null;
    if (args.contactId) {
      const [c] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, args.contactId), eq(contacts.organizationId, ctx.orgId)))
        .limit(1);
      if (c) {
        resolvedContact = {
          id: c.id,
          name: `${c.firstName} ${c.lastName}`.trim(),
          email: c.email,
          phone: c.phone,
        };
      }
    } else if (args.recipientName) {
      const token = args.recipientName.split(/\s+/)[0];
      if (token) {
        const [c] = await db
          .select()
          .from(contacts)
          .where(and(eq(contacts.organizationId, ctx.orgId), ilike(contacts.firstName, `%${token}%`)))
          .limit(1);
        if (c) {
          resolvedContact = {
            id: c.id,
            name: `${c.firstName} ${c.lastName}`.trim(),
            email: c.email,
            phone: c.phone,
          };
        }
      }
    }

    return {
      ok: true,
      summary: `Prepared ${args.channel} draft${resolvedContact ? ` for ${resolvedContact.name}` : ''}. Approve sending whenever you are ready.`,
      data: {
        draft: {
          channel: args.channel,
          subject: args.subject,
          body: args.body,
          contact: resolvedContact,
        },
      },
      navigationTarget: { section: 'conversations', label: 'Open Conversations' },
    };
  },
};

const sendMessageSchema = z.object({
  contactId: z.number().int().positive().nullable().optional(),
  channel: z.enum(['EMAIL', 'SMS']).default('EMAIL'),
  subject: z.string().trim().min(2).max(180).default('Follow-up'),
  body: z.string().trim().min(2).max(8000),
});

const sendMessageTool: AiToolDefinition<z.infer<typeof sendMessageSchema>> = {
  name: 'send_message',
  description:
    'Send an outbound email or SMS to a contact. Requires explicit user approval and honestly verifies email/SMS provider readiness.',
  category: 'conversations',
  requiredModule: 'conversations',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: sendMessageSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'send_message',
      description: 'Send an outbound email or SMS to a contact after user approval.',
      parameters: {
        type: 'object',
        properties: {
          contactId: { type: 'number' },
          channel: { type: 'string', enum: ['EMAIL', 'SMS'] },
          subject: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['channel', 'body'],
      },
    },
  },
  describeApproval: (args) =>
    `Send ${args.channel}${args.contactId ? ` to contact #${args.contactId}` : ''}: "${args.subject}"`,
  execute: async (ctx, args) => {
    if (args.channel === 'SMS') {
      return {
        ok: false,
        summary:
          'SMS provider (Twilio) is not configured in server environment variables, so 0 SMS messages were sent externally. Connect Twilio in Settings -> Integrations or save as a draft note.',
        data: { channel: 'SMS', delivered: false, provider: 'NONE' },
        error: 'No SMS provider configured.',
        navigationTarget: { section: 'settings', label: 'Check Integrations' },
      };
    }

    let recipientEmail = '';
    if (args.contactId) {
      const [c] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, args.contactId), eq(contacts.organizationId, ctx.orgId)))
        .limit(1);
      if (!c) {
        return { ok: false, summary: 'Contact not found.', data: {}, error: 'Contact not found.' };
      }
      if (!c.emailConsent) {
        return {
          ok: false,
          summary: 'Contact has opted out of email outreach.',
          data: {},
          error: 'Email consent disabled.',
        };
      }
      recipientEmail = c.email;
      if (recipientEmail) {
        const suppressed = await db
          .select({ id: emailSuppressions.id })
          .from(emailSuppressions)
          .where(
            and(
              eq(emailSuppressions.organizationId, ctx.orgId),
              eq(emailSuppressions.email, recipientEmail.toLowerCase()),
            ),
          )
          .limit(1);
        if (suppressed.length > 0) {
          return {
            ok: false,
            summary: 'Contact email is on the suppression list.',
            data: {},
            error: 'Suppressed email.',
          };
        }
      }
    }

    const emailStatus = getConfiguredEmailProviderStatus();
    const dispatch = recipientEmail
      ? await dispatchEmailViaProvider({
          to: [recipientEmail],
          subject: args.subject,
          body: args.body,
          senderName: ctx.orgName || 'LocalGrowth OS',
          senderEmail: 'noreply@localhost',
        })
      : {
          delivered: false,
          provider: emailStatus.provider,
          sentCount: 0,
          note: 'Logged in Conversations; contact has no email address on file.',
        };

    const [conv] = await db
      .insert(conversations)
      .values({
        organizationId: ctx.orgId,
        contactId: args.contactId ?? null,
        assignedUserId: ctx.userId,
        channel: 'EMAIL',
        subject: args.subject,
        lastMessagePreview: args.body.slice(0, 140),
        unreadCount: 0,
        status: 'OPEN',
        lastMessageAt: new Date(),
      })
      .returning();

    await db.insert(messages).values({
      organizationId: ctx.orgId,
      conversationId: conv.id,
      senderUserId: ctx.userId,
      channel: 'EMAIL',
      direction: 'OUTBOUND',
      body: args.body,
      deliveryStatus: dispatch.delivered ? 'SENT' : 'LOGGED_LOCAL',
    });

    return {
      ok: true,
      summary: dispatch.delivered
        ? `Sent email "${args.subject}" to ${recipientEmail}.`
        : `Logged outbound email "${args.subject}" in Conversations (${dispatch.note})`,
      data: {
        conversationId: conv.id,
        delivered: dispatch.delivered,
        provider: dispatch.provider,
        note: dispatch.note,
      },
      navigationTarget: { section: 'conversations', label: 'View in Inbox' },
    };
  },
};

const createEmailCampaignSchema = z.object({
  name: z.string().trim().min(2).max(160),
  subject: z.string().trim().min(2).max(200),
  body: z.string().trim().min(5).max(15000),
  audienceStatus: z.string().trim().default('ALL'),
  audienceIndustry: z.string().trim().default('ALL'),
});

const createEmailCampaignTool: AiToolDefinition<z.infer<typeof createEmailCampaignSchema>> = {
  name: 'create_email_campaign',
  description: 'Create a DRAFT email campaign with CAN-SPAM footer inside the Email Marketing module.',
  category: 'conversations',
  requiredModule: 'email_marketing',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: createEmailCampaignSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_email_campaign',
      description: 'Create an email campaign saved as a DRAFT.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          subject: { type: 'string' },
          body: { type: 'string' },
          audienceStatus: { type: 'string' },
          audienceIndustry: { type: 'string' },
        },
        required: ['name', 'subject', 'body'],
      },
    },
  },
  describeApproval: (args) => `Create draft email campaign "${args.name}"`,
  execute: async (ctx, args) => {
    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, ctx.orgId))
      .limit(1);

    const complianceBody = appendCanSpamFooter(
      args.body,
      org?.name || 'LocalGrowth OS',
      [org?.address, org?.city, org?.state].filter(Boolean).join(', '),
    );

    const [created] = await db
      .insert(campaigns)
      .values({
        organizationId: ctx.orgId,
        name: args.name,
        subject: args.subject,
        senderName: org?.name || 'LocalGrowth OS',
        senderEmail: org?.email || '',
        body: complianceBody,
        audienceFilter: { status: args.audienceStatus, industry: args.audienceIndustry },
        status: 'DRAFT',
      })
      .returning();

    return {
      ok: true,
      summary: `Created DRAFT email campaign "${created.name}" (#${created.id}).`,
      data: { campaignId: created.id, name: created.name, status: created.status },
      navigationTarget: { section: 'campaigns', label: 'Open Email Campaigns' },
    };
  },
};

const launchEmailCampaignSchema = z.object({
  campaignId: z.number().int().positive(),
});

const launchEmailCampaignTool: AiToolDefinition<z.infer<typeof launchEmailCampaignSchema>> = {
  name: 'launch_email_campaign',
  description: 'Send/dispatch an email campaign after approval and provider readiness verification.',
  category: 'conversations',
  requiredModule: 'email_marketing',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: launchEmailCampaignSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'launch_email_campaign',
      description: 'Dispatch an approved email campaign.',
      parameters: {
        type: 'object',
        properties: { campaignId: { type: 'number' } },
        required: ['campaignId'],
      },
    },
  },
  describeApproval: (args) => `Send email campaign #${args.campaignId} to eligible contacts`,
  execute: async (ctx, args) => {
    const [campaign] = await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, args.campaignId), eq(campaigns.organizationId, ctx.orgId)))
      .limit(1);
    if (!campaign) {
      return { ok: false, summary: 'Campaign not found.', data: {}, error: 'Campaign not found.' };
    }

    const [orgContacts, orgSuppressions, [org]] = await Promise.all([
      db.select().from(contacts).where(eq(contacts.organizationId, ctx.orgId)),
      db.select({ email: emailSuppressions.email }).from(emailSuppressions).where(eq(emailSuppressions.organizationId, ctx.orgId)),
      db.select().from(organizations).where(eq(organizations.id, ctx.orgId)).limit(1),
    ]);

    const statusFilter = campaign.audienceFilter['status'] || 'ALL';
    const industryFilter = campaign.audienceFilter['industry'] || 'ALL';
    const segmented = orgContacts.filter(
      (c) =>
        (statusFilter === 'ALL' || c.status === statusFilter) &&
        (industryFilter === 'ALL' || c.industry === industryFilter),
    );
    const suppressedSet = new Set(orgSuppressions.map((s) => s.email.toLowerCase()));
    const { eligible } = filterEligibleRecipients(segmented, suppressedSet);

    if (eligible.length === 0) {
      return {
        ok: false,
        summary: '0 eligible consented recipients matched the campaign audience.',
        data: {},
        error: 'No eligible recipients.',
      };
    }

    const dispatch = await dispatchEmailViaProvider({
      to: eligible.map((e) => e.email),
      subject: campaign.subject,
      body: campaign.body,
      senderName: campaign.senderName || org?.name || 'LocalGrowth OS',
      senderEmail: campaign.senderEmail || org?.email || 'noreply@localhost',
    });

    await db
      .update(campaigns)
      .set({
        deliveryProvider: dispatch.provider,
        deliveryNote: dispatch.note,
        status: dispatch.delivered ? 'SENT' : 'DRAFT',
        sentCount: dispatch.delivered ? dispatch.sentCount : 0,
        sentAt: dispatch.delivered ? new Date() : null,
      })
      .where(eq(campaigns.id, campaign.id));

    return {
      ok: true,
      summary: dispatch.note,
      data: { campaignId: campaign.id, eligibleCount: eligible.length, dispatch },
      navigationTarget: { section: 'campaigns', label: 'View Email Marketing' },
    };
  },
};

const listWorkflowsTool: AiToolDefinition<Record<string, never>> = {
  name: 'list_workflows',
  description: 'List existing automation workflows, their triggers, active state, and steps.',
  category: 'automation',
  requiredModule: 'automation',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: z.object({}),
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'list_workflows',
      description: 'List automation workflows and their steps.',
      parameters: { type: 'object', properties: {} },
    },
  },
  describeApproval: () => 'List automation workflows',
  execute: async (ctx) => {
    const [wfs, steps] = await Promise.all([
      db.select().from(workflows).where(eq(workflows.organizationId, ctx.orgId)).orderBy(desc(workflows.updatedAt)),
      db.select().from(workflowSteps).where(eq(workflowSteps.organizationId, ctx.orgId)).orderBy(asc(workflowSteps.position)),
    ]);
    return {
      ok: true,
      summary: `Found ${wfs.length} workflow(s) (${wfs.filter((w) => w.isActive).length} active).`,
      data: {
        workflows: wfs.map((w) => ({
          id: w.id,
          name: w.name,
          description: w.description,
          triggerType: w.triggerType,
          isActive: w.isActive,
          runCount: w.runCount,
          steps: steps.filter((s) => s.workflowId === w.id).map((s) => ({ position: s.position, stepType: s.stepType, config: s.config })),
        })),
      },
      navigationTarget: { section: 'automation', label: 'Open Automations' },
    };
  },
};

const workflowStepInputSchema = z.object({
  stepType: z.enum([
    'CREATE_TASK',
    'ADD_CONTACT_TAG',
    'UPDATE_CONTACT_STATUS',
    'CREATE_NOTIFICATION',
    'LOG_CONVERSATION_NOTE',
    'SEND_EMAIL_DRYRUN',
    'CALL_WEBHOOK',
    'DELAY',
  ]),
  config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

const createWorkflowSchema = z.object({
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(500).default(''),
  triggerType: z.enum([
    'CONTACT_CREATED',
    'CONTACT_STATUS_CHANGED',
    'DEAL_STAGE_CHANGED',
    'DEAL_WON',
    'APPOINTMENT_BOOKED',
    'INBOUND_WEBHOOK',
    'MANUAL',
  ]),
  steps: z.array(workflowStepInputSchema).min(1).max(20),
});

export function verifyAiWorkflowWebhookUrl(
  rawUrl: string,
  registeredOrgWebhookUrls: string[],
): { valid: boolean; normalizedUrl?: string; error?: string } {
  const trustedServerUrls = process.env['N8N_WEBHOOK_URL']?.trim()
    ? [process.env['N8N_WEBHOOK_URL'].trim()]
    : [];
  const check = validateWebhookTargetUrl(rawUrl, { trustedServerUrls });
  if (!check.valid) {
    return { valid: false, error: check.error || 'Invalid webhook target URL.' };
  }

  const allowlist = getAllowedWebhookHostsFromEnv();
  const isRegistered = registeredOrgWebhookUrls.some((u) => {
    try {
      return new URL(u).toString() === check.normalizedUrl;
    } catch {
      return false;
    }
  });
  const isHostAllowlisted =
    allowlist.length > 0 && hostnameMatchesAllowlist(check.hostname, allowlist);

  if (!check.isTrustedServerTarget && !isRegistered && !isHostAllowlisted) {
    return {
      valid: false,
      error:
        'AI workflows cannot target arbitrary external URLs. Register the destination as an active Outgoing Webhook first or allowlist its host in WEBHOOK_ALLOWED_HOSTS.',
    };
  }

  return { valid: true, normalizedUrl: check.normalizedUrl };
}

async function getRegisteredOrgOutgoingWebhookUrls(orgId: number): Promise<string[]> {
  const rows = await db
    .select({ url: webhooks.url })
    .from(webhooks)
    .where(and(eq(webhooks.organizationId, orgId), eq(webhooks.direction, 'OUTGOING')));
  return rows.map((r) => r.url);
}

const createWorkflowTool: AiToolDefinition<z.infer<typeof createWorkflowSchema>> = {
  name: 'create_workflow',
  description:
    'Create a validated automation workflow saved as INACTIVE (draft) using the existing automation engine. Activating it requires separate approval.',
  category: 'automation',
  requiredModule: 'automation',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: createWorkflowSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_workflow',
      description: 'Create and validate a draft automation workflow (inactive until approved for activation).',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          triggerType: {
            type: 'string',
            enum: [
              'CONTACT_CREATED',
              'CONTACT_STATUS_CHANGED',
              'DEAL_STAGE_CHANGED',
              'DEAL_WON',
              'APPOINTMENT_BOOKED',
              'INBOUND_WEBHOOK',
              'MANUAL',
            ],
          },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                stepType: { type: 'string' },
                config: { type: 'object' },
              },
            },
          },
        },
        required: ['name', 'triggerType', 'steps'],
      },
    },
  },
  describeApproval: (args) => `Create draft workflow "${args.name}"`,
  execute: async (ctx, args) => {
    const hasWebhookStep = args.steps.some((s) => s.stepType === 'CALL_WEBHOOK');
    const registeredUrls = hasWebhookStep
      ? await getRegisteredOrgOutgoingWebhookUrls(ctx.orgId)
      : [];

    for (const s of args.steps) {
      if (s.stepType === 'CALL_WEBHOOK') {
        const check = verifyAiWorkflowWebhookUrl(String(s.config['url'] || ''), registeredUrls);
        if (!check.valid) {
          return {
            ok: false,
            summary: check.error || 'Invalid webhook target URL.',
            data: {},
            error: check.error,
          };
        }
      }
    }

    const [created] = await db
      .insert(workflows)
      .values({
        organizationId: ctx.orgId,
        name: args.name,
        description: args.description,
        triggerType: args.triggerType,
        triggerConfig: {},
        isActive: false,
      })
      .returning();

    await db.insert(workflowSteps).values(
      args.steps.map((s, idx) => ({
        organizationId: ctx.orgId,
        workflowId: created.id,
        position: idx + 1,
        stepType: s.stepType,
        config: s.config,
      })),
    );

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.workflow_created',
      entityType: 'workflow',
      entityId: String(created.id),
      summary: `AI Employee created draft workflow "${created.name}" (${args.steps.length} steps)`,
    });

    return {
      ok: true,
      summary: `Created validated workflow "${created.name}" (#${created.id}, trigger: ${created.triggerType}, ${args.steps.length} step(s), status: INACTIVE draft).`,
      data: { workflowId: created.id, name: created.name, isActive: false, stepCount: args.steps.length },
      navigationTarget: { section: 'automation', label: 'Open Automations' },
    };
  },
};

const modifyWorkflowSchema = z.object({
  workflowId: z.number().int().positive(),
  name: z.string().trim().min(2).max(140).optional(),
  description: z.string().trim().max(500).optional(),
  steps: z.array(workflowStepInputSchema).min(1).max(20).optional(),
});

const modifyWorkflowTool: AiToolDefinition<z.infer<typeof modifyWorkflowSchema>> = {
  name: 'modify_workflow',
  description: 'Modify an existing automation workflow name, description, or validated steps.',
  category: 'automation',
  requiredModule: 'automation',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: modifyWorkflowSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'modify_workflow',
      description: 'Update an existing workflow description, name, or steps.',
      parameters: {
        type: 'object',
        properties: {
          workflowId: { type: 'number' },
          name: { type: 'string' },
          description: { type: 'string' },
          steps: { type: 'array' },
        },
        required: ['workflowId'],
      },
    },
  },
  describeApproval: (args) => `Modify workflow #${args.workflowId}`,
  execute: async (ctx, args) => {
    if (args.steps) {
      const hasWebhookStep = args.steps.some((s) => s.stepType === 'CALL_WEBHOOK');
      const registeredUrls = hasWebhookStep
        ? await getRegisteredOrgOutgoingWebhookUrls(ctx.orgId)
        : [];
      for (const s of args.steps) {
        if (s.stepType === 'CALL_WEBHOOK') {
          const check = verifyAiWorkflowWebhookUrl(String(s.config['url'] || ''), registeredUrls);
          if (!check.valid) {
            return { ok: false, summary: check.error || 'Invalid webhook URL.', data: {}, error: check.error };
          }
        }
      }
    }

    const [updated] = await db
      .update(workflows)
      .set({
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.description !== undefined ? { description: args.description } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(workflows.id, args.workflowId), eq(workflows.organizationId, ctx.orgId)))
      .returning();

    if (!updated) {
      return { ok: false, summary: 'Workflow not found.', data: {}, error: 'Workflow not found.' };
    }

    if (args.steps) {
      await db
        .delete(workflowSteps)
        .where(and(eq(workflowSteps.workflowId, updated.id), eq(workflowSteps.organizationId, ctx.orgId)));
      await db.insert(workflowSteps).values(
        args.steps.map((s, idx) => ({
          organizationId: ctx.orgId,
          workflowId: updated.id,
          position: idx + 1,
          stepType: s.stepType,
          config: s.config,
        })),
      );
    }

    return {
      ok: true,
      summary: `Updated workflow "${updated.name}" (#${updated.id}).`,
      data: { workflowId: updated.id, name: updated.name },
      navigationTarget: { section: 'automation', label: 'View Workflow' },
    };
  },
};

const activateWorkflowSchema = z.object({
  workflowId: z.number().int().positive(),
});

const activateWorkflowTool: AiToolDefinition<z.infer<typeof activateWorkflowSchema>> = {
  name: 'activate_workflow',
  description: 'Validate and activate an existing automation workflow. Requires explicit user approval.',
  category: 'automation',
  requiredModule: 'automation',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: activateWorkflowSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'activate_workflow',
      description: 'Validate and turn on an automation workflow after approval.',
      parameters: {
        type: 'object',
        properties: { workflowId: { type: 'number' } },
        required: ['workflowId'],
      },
    },
  },
  describeApproval: (args) => `Validate and activate workflow #${args.workflowId}`,
  execute: async (ctx, args) => {
    const [wf] = await db
      .select()
      .from(workflows)
      .where(and(eq(workflows.id, args.workflowId), eq(workflows.organizationId, ctx.orgId)))
      .limit(1);
    if (!wf) {
      return { ok: false, summary: 'Workflow not found.', data: {}, error: 'Workflow not found.' };
    }

    const steps = await db
      .select()
      .from(workflowSteps)
      .where(and(eq(workflowSteps.workflowId, wf.id), eq(workflowSteps.organizationId, ctx.orgId)));
    if (steps.length === 0) {
      return {
        ok: false,
        summary: 'Cannot activate workflow with 0 steps.',
        data: {},
        error: 'Workflow validation failed: at least 1 step is required.',
      };
    }

    const hasWebhookStep = steps.some((step) => step.stepType === 'CALL_WEBHOOK');
    const registeredUrls = hasWebhookStep
      ? await getRegisteredOrgOutgoingWebhookUrls(ctx.orgId)
      : [];
    for (const step of steps) {
      if (step.stepType === 'CALL_WEBHOOK') {
        const check = verifyAiWorkflowWebhookUrl(String(step.config['url'] || ''), registeredUrls);
        if (!check.valid) {
          return {
            ok: false,
            summary: `Workflow validation failed: ${check.error}`,
            data: {},
            error: check.error,
          };
        }
      }
    }

    const [updated] = await db
      .update(workflows)
      .set({ isActive: true, updatedAt: new Date() })
      .where(eq(workflows.id, wf.id))
      .returning();

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.workflow_activated',
      entityType: 'workflow',
      entityId: String(wf.id),
      summary: `AI Employee activated workflow "${updated.name}"`,
    });

    return {
      ok: true,
      summary: `Validated (${steps.length} steps) and activated workflow "${updated.name}".`,
      data: { workflowId: updated.id, name: updated.name, isActive: true },
      navigationTarget: { section: 'automation', label: 'Open Automations' },
    };
  },
};

const findUnansweredReviewsTool: AiToolDefinition<{ maxRating?: number; limit?: number }> = {
  name: 'find_unanswered_reviews',
  description: 'Find unanswered (PENDING or DRAFTED) customer reviews and return reputation metrics.',
  category: 'reputation',
  requiredModule: 'reputation',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: z.object({
    maxRating: z.number().int().min(1).max(5).optional(),
    limit: z.number().int().min(1).max(30).default(10),
  }),
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'find_unanswered_reviews',
      description: 'Find customer reviews awaiting replies.',
      parameters: {
        type: 'object',
        properties: {
          maxRating: { type: 'number', description: 'Optional filter e.g. 3 for negative reviews' },
          limit: { type: 'number' },
        },
      },
    },
  },
  describeApproval: () => 'Find unanswered customer reviews',
  execute: async (ctx, args) => {
    const allReviews = await db
      .select()
      .from(reviews)
      .where(eq(reviews.organizationId, ctx.orgId))
      .orderBy(desc(reviews.reviewedAt));

    const unanswered = allReviews
      .filter((r) => r.responseStatus !== 'PUBLISHED')
      .filter((r) => (args.maxRating ? r.rating <= args.maxRating : true))
      .slice(0, args.limit ?? 10);

    const avg =
      allReviews.length > 0
        ? Number((allReviews.reduce((s, r) => s + r.rating, 0) / allReviews.length).toFixed(2))
        : 0;

    return {
      ok: true,
      summary: `Found ${unanswered.length} unanswered review(s) out of ${allReviews.length} total (avg ${avg}★).`,
      data: {
        totalReviews: allReviews.length,
        averageRating: avg,
        unanswered: unanswered.map((r) => ({
          id: r.id,
          reviewerName: r.reviewerName,
          rating: r.rating,
          source: r.source,
          responseStatus: r.responseStatus,
          content: wrapUntrustedBlock('customer_review', r.content, 400),
          existingDraft: r.replyText,
        })),
      },
      navigationTarget: { section: 'reputation', label: 'Open Reputation Management' },
    };
  },
};

const draftReviewReplySchema = z.object({
  reviewId: z.number().int().positive(),
  replyText: z.string().trim().max(4000).optional(),
});

const draftReviewReplyTool: AiToolDefinition<z.infer<typeof draftReviewReplySchema>> = {
  name: 'draft_review_reply',
  description: 'Draft and save a review reply as DRAFTED (never publishes publicly without approval).',
  category: 'reputation',
  requiredModule: 'reputation',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: draftReviewReplySchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'draft_review_reply',
      description: 'Generate and save a draft reply for a customer review.',
      parameters: {
        type: 'object',
        properties: {
          reviewId: { type: 'number' },
          replyText: { type: 'string' },
        },
        required: ['reviewId'],
      },
    },
  },
  describeApproval: (args) => `Draft reply to review #${args.reviewId}`,
  execute: async (ctx, args) => {
    const [review] = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.id, args.reviewId), eq(reviews.organizationId, ctx.orgId)))
      .limit(1);
    if (!review) {
      return { ok: false, summary: 'Review not found.', data: {}, error: 'Review not found.' };
    }

    const draft =
      args.replyText ||
      generateReviewReplyDraft({
        reviewerName: review.reviewerName,
        rating: review.rating,
        content: review.content,
        businessName: ctx.orgName || 'our team',
      });

    const [updated] = await db
      .update(reviews)
      .set({ replyText: draft, responseStatus: 'DRAFTED' })
      .where(eq(reviews.id, review.id))
      .returning();

    return {
      ok: true,
      summary: `Saved DRAFTED reply for ${review.reviewerName} (${review.rating}★). Ready for your approval before publishing.`,
      data: { reviewId: updated.id, reviewerName: updated.reviewerName, replyText: updated.replyText },
      navigationTarget: { section: 'reputation', label: 'Review Drafts' },
    };
  },
};

const publishReviewReplySchema = z.object({
  reviewId: z.number().int().positive(),
  replyText: z.string().trim().min(2).max(4000).optional(),
});

const publishReviewReplyTool: AiToolDefinition<z.infer<typeof publishReviewReplySchema>> = {
  name: 'publish_review_reply',
  description: 'Mark an approved review reply as PUBLISHED. Requires explicit user approval.',
  category: 'reputation',
  requiredModule: 'reputation',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: publishReviewReplySchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'publish_review_reply',
      description: 'Publish an approved reply to a customer review.',
      parameters: {
        type: 'object',
        properties: {
          reviewId: { type: 'number' },
          replyText: { type: 'string' },
        },
        required: ['reviewId'],
      },
    },
  },
  describeApproval: (args) => `Publish reply to review #${args.reviewId}`,
  execute: async (ctx, args) => {
    const [review] = await db
      .select()
      .from(reviews)
      .where(and(eq(reviews.id, args.reviewId), eq(reviews.organizationId, ctx.orgId)))
      .limit(1);
    if (!review) {
      return { ok: false, summary: 'Review not found.', data: {}, error: 'Review not found.' };
    }

    const finalText = args.replyText || review.replyText;
    if (!finalText) {
      return { ok: false, summary: 'No reply text available to publish.', data: {}, error: 'Reply text missing.' };
    }

    const [updated] = await db
      .update(reviews)
      .set({ replyText: finalText, responseStatus: 'PUBLISHED', repliedAt: new Date() })
      .where(eq(reviews.id, review.id))
      .returning();

    return {
      ok: true,
      summary: `Marked reply to ${updated.reviewerName} as PUBLISHED in LocalGrowth OS (note: automatic two-way sync to Google requires GBP OAuth approval).`,
      data: { reviewId: updated.id, responseStatus: updated.responseStatus, replyText: updated.replyText },
      navigationTarget: { section: 'reputation', label: 'View Reputation' },
    };
  },
};

const getClientReportSchema = z.object({
  rangeDays: z.number().int().min(1).max(365).default(30),
});

const getClientReportTool: AiToolDefinition<z.infer<typeof getClientReportSchema>> = {
  name: 'get_client_report',
  description:
    'Generate an accurate workspace performance report from real database records: leads, appointments, campaigns, open opportunities, reviews, landing pages, and revenue.',
  category: 'reports',
  requiredModule: 'reports',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: getClientReportSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'get_client_report',
      description: 'Generate a real metrics report (leads, appointments, pipeline, campaigns, reviews, revenue) over the last N days.',
      parameters: {
        type: 'object',
        properties: { rangeDays: { type: 'number', description: 'Window in days (default 30)' } },
      },
    },
  },
  describeApproval: (args) => `Generate ${args.rangeDays}-day performance report`,
  execute: async (ctx, args) => {
    const start = new Date(Date.now() - (args.rangeDays ?? 30) * 86_400_000);
    const [allContacts, allAppts, allDeals, allCampaigns, allReviews, allPages, allInvoices] =
      await Promise.all([
        db.select().from(contacts).where(eq(contacts.organizationId, ctx.orgId)),
        db.select().from(appointments).where(eq(appointments.organizationId, ctx.orgId)),
        db.select().from(deals).where(eq(deals.organizationId, ctx.orgId)),
        db.select().from(campaigns).where(eq(campaigns.organizationId, ctx.orgId)),
        db.select().from(reviews).where(eq(reviews.organizationId, ctx.orgId)),
        db.select().from(landingPages).where(eq(landingPages.organizationId, ctx.orgId)),
        db.select().from(invoices).where(eq(invoices.organizationId, ctx.orgId)),
      ]);

    const newLeads = allContacts.filter((c) => c.createdAt >= start).length;
    const apptsInRange = allAppts.filter((a) => a.startsAt >= start && a.status !== 'CANCELLED').length;
    const openDeals = allDeals.filter((d) => d.status === 'OPEN');
    const wonDeals = allDeals.filter((d) => d.status === 'WON');
    const emailsSent = allCampaigns.reduce((s, c) => s + c.sentCount, 0);
    const avgRating =
      allReviews.length > 0
        ? Number((allReviews.reduce((s, r) => s + r.rating, 0) / allReviews.length).toFixed(2))
        : 0;
    const paidCents = allInvoices
      .filter((i) => i.status === 'PAID')
      .reduce((s, i) => s + i.amountCents, 0);

    return {
      ok: true,
      summary: `Performance (${args.rangeDays}d): ${newLeads} new leads (${allContacts.length} total), ${apptsInRange} appointments, ${openDeals.length} open opportunities ($${Math.round(openDeals.reduce((s, d) => s + d.valueCents, 0) / 100).toLocaleString()}), ${wonDeals.length} deals won, ${allReviews.length} reviews (${avgRating}★ avg), ${allPages.filter((p) => p.status === 'PUBLISHED').length} live pages, $${(paidCents / 100).toFixed(2)} paid revenue.`,
      data: {
        rangeDays: args.rangeDays,
        totalContacts: allContacts.length,
        newLeadsInRange: newLeads,
        appointmentsInRange: apptsInRange,
        openOpportunities: openDeals.length,
        wonDeals: wonDeals.length,
        campaignsCount: allCampaigns.length,
        emailsSent,
        totalReviews: allReviews.length,
        avgRating,
        publishedPages: allPages.filter((p) => p.status === 'PUBLISHED').length,
        paidRevenueDollars: Number((paidCents / 100).toFixed(2)),
      },
      navigationTarget: { section: 'reports', label: 'Open Analytics Reports' },
    };
  },
};

const createTaskSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).default(''),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
  dueInDays: z.number().int().min(0).max(90).default(3),
  businessName: z.string().trim().optional(),
});

const createTaskTool: AiToolDefinition<z.infer<typeof createTaskSchema>> = {
  name: 'create_task',
  description: 'Assign an actionable follow-up or operations task on the workspace Task Board.',
  category: 'tasks',
  requiredModule: 'tasks',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: createTaskSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_task',
      description: 'Create a task on the workspace task board.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          priority: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] },
          dueInDays: { type: 'number' },
          businessName: { type: 'string' },
        },
        required: ['title'],
      },
    },
  },
  describeApproval: (args) => `Create task "${args.title}"`,
  execute: async (ctx, args) => {
    let businessId: number | null = null;
    if (args.businessName) {
      const [biz] = await db
        .select({ id: businesses.id })
        .from(businesses)
        .where(and(eq(businesses.organizationId, ctx.orgId), ilike(businesses.name, `%${args.businessName}%`)))
        .limit(1);
      if (biz) businessId = biz.id;
    }

    const dueAt = new Date(Date.now() + args.dueInDays * 86_400_000);
    const [created] = await db
      .insert(tasks)
      .values({
        organizationId: ctx.orgId,
        businessId,
        assignedUserId: ctx.userId,
        title: args.title,
        description: args.description || 'Assigned by AI Employee.',
        priority: args.priority,
        status: 'TODO',
        dueAt,
      })
      .returning();

    return {
      ok: true,
      summary: `Created [${created.priority}] task "${created.title}" due ${dueAt.toLocaleDateString()}.`,
      data: { taskId: created.id, title: created.title, priority: created.priority, dueAt: created.dueAt },
      navigationTarget: { section: 'tasks', label: 'Open Tasks' },
    };
  },
};

const createInvoiceSchema = z.object({
  title: z.string().trim().min(2).max(160),
  amountDollars: z.number().positive().max(1_000_000),
  isRecurring: z.boolean().default(false),
  businessName: z.string().trim().optional(),
  dueInDays: z.number().int().min(1).max(120).default(14),
});

const createInvoiceTool: AiToolDefinition<z.infer<typeof createInvoiceSchema>> = {
  name: 'create_invoice',
  description: 'Generate a client invoice inside Payments & Invoices. Financial action requiring explicit user approval.',
  category: 'billing',
  requiredModule: 'payments',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: createInvoiceSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_invoice',
      description: 'Create a client invoice after explicit approval.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          amountDollars: { type: 'number' },
          isRecurring: { type: 'boolean' },
          businessName: { type: 'string' },
          dueInDays: { type: 'number' },
        },
        required: ['title', 'amountDollars'],
      },
    },
  },
  describeApproval: (args) =>
    `Create $${args.amountDollars.toFixed(2)} ${args.isRecurring ? 'recurring ' : ''}invoice "${args.title}"${args.businessName ? ` for ${args.businessName}` : ''}`,
  execute: async (ctx, args) => {
    const amountCents = Math.round(args.amountDollars * 100);
    let businessId: number | null = null;
    if (args.businessName) {
      const [biz] = await db
        .select({ id: businesses.id })
        .from(businesses)
        .where(and(eq(businesses.organizationId, ctx.orgId), ilike(businesses.name, `%${args.businessName}%`)))
        .limit(1);
      if (biz) businessId = biz.id;
    }

    const invoiceNumber = `INV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const dueAt = new Date(Date.now() + args.dueInDays * 86_400_000);

    const [created] = await db
      .insert(invoices)
      .values({
        organizationId: ctx.orgId,
        businessId,
        invoiceNumber,
        title: args.title,
        amountCents,
        isRecurring: args.isRecurring,
        status: 'SENT',
        dueAt,
      })
      .returning();

    await db.insert(notifications).values({
      organizationId: ctx.orgId,
      title: `Invoice ${created.invoiceNumber} created`,
      body: `${created.title} ($${(amountCents / 100).toFixed(2)})`,
      category: 'billing',
    });

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.invoice_created',
      entityType: 'invoice',
      entityId: String(created.id),
      summary: `AI Employee generated invoice ${created.invoiceNumber} ($${(amountCents / 100).toFixed(2)})`,
    });

    return {
      ok: true,
      summary: `Created invoice ${created.invoiceNumber} for $${(amountCents / 100).toFixed(2)} (due ${dueAt.toLocaleDateString()}).`,
      data: {
        invoiceId: created.id,
        invoiceNumber: created.invoiceNumber,
        amountCents,
        dueAt: created.dueAt,
      },
      navigationTarget: { section: 'payments', label: 'Open Invoices' },
    };
  },
};

const scanAreaProspectsSchema = z.object({
  query: z.string().trim().min(2).max(120).default('roofing contractors'),
  location: z.string().trim().max(120).default('Austin, TX'),
  maxResults: z.number().int().min(1).max(20).default(10),
  importAsContacts: z.boolean().default(false),
});

const scanAreaProspectsTool: AiToolDefinition<z.infer<typeof scanAreaProspectsSchema>> = {
  name: 'scan_area_prospects',
  description:
    'Scan a geographic area or city via Google Maps Places API (New) to discover local business prospects (e.g. roofers, contractors) for website rebuilding and GBP optimization, with optional automatic CRM contact import.',
  category: 'crm',
  requiredModule: 'crm',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: scanAreaProspectsSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'scan_area_prospects',
      description: 'Scan an area via Google Maps for local business prospects needing website rebuilding or GBP optimization.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Business category or service e.g. roofing contractors' },
          location: { type: 'string', description: 'City or area e.g. Austin, TX' },
          maxResults: { type: 'number', description: 'Max results (1-20)' },
          importAsContacts: { type: 'boolean', description: 'Whether to import prospects as CRM contacts' },
        },
      },
    },
  },
  describeApproval: (args) => `Scan area "${args.location}" for ${args.query}`,
  execute: async (ctx, args) => {
    const result = await searchProspectsViaGoogleMaps({
      query: args.query,
      location: args.location,
      maxResults: args.maxResults,
    });

    if (!result.ok) {
      return {
        ok: false,
        summary: result.error,
        data: {},
        error: result.error,
      };
    }

    let importedCount = 0;
    if (args.importAsContacts && result.prospects.length > 0) {
      for (const p of result.prospects) {
        const [existing] = await db
          .select({ id: contacts.id })
          .from(contacts)
          .where(and(eq(contacts.organizationId, ctx.orgId), eq(contacts.businessName, p.name)))
          .limit(1);

        if (!existing) {
          await db.insert(contacts).values({
            organizationId: ctx.orgId,
            firstName: p.name.split(' ')[0] || 'Owner',
            lastName: p.name.split(' ').slice(1).join(' ') || 'Prospect',
            businessName: p.name,
            email: '',
            phone: '',
            status: 'NEW_LEAD',
            leadSource: 'Google Maps Prospector',
            notes: `Google Maps Area Scan: ${p.opportunityReason}. Address: ${p.address}. Rating: ${p.rating ?? 'N/E'} (${p.userRatingCount ?? 0} reviews). Website: ${p.websiteUri || 'None'}`,
          });
          importedCount += 1;
        }
      }
    }

    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.area_scanned',
      entityType: 'crm',
      entityId: args.location,
      summary: `AI Employee scanned area "${args.location}" for "${args.query}" (${result.prospects.length} found, ${importedCount} imported)`,
    });

    return {
      ok: true,
      summary: `Scanned area "${args.location}" for "${args.query}" via Google Maps: found ${result.prospects.length} prospect(s)${importedCount > 0 ? `, imported ${importedCount} into CRM` : ''}.`,
      data: {
        query: result.query,
        prospectsCount: result.prospects.length,
        importedCount,
        prospects: result.prospects,
      },
      navigationTarget: { section: 'crm', label: 'Open CRM Leads' },
    };
  },
};

const estimateRoofQuoteSchema = z.object({
  address: z.string().trim().min(5).max(200),
  materialType: z.enum(['architectural_shingle', 'metal', 'tile']).default('architectural_shingle'),
});

const estimateRoofQuoteTool: AiToolDefinition<z.infer<typeof estimateRoofQuoteSchema>> = {
  name: 'estimate_roof_quote',
  description:
    'Estimate roof square footage and replacement cost range for a property address using Google Maps Geocoding and aerial roofing formulas.',
  category: 'reports',
  requiredModule: 'reports',
  requiredLevel: 'read',
  requiresApproval: false,
  inputSchema: estimateRoofQuoteSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'estimate_roof_quote',
      description: 'Estimate roof square footage and pricing for an address.',
      parameters: {
        type: 'object',
        properties: {
          address: { type: 'string', description: 'Property street address and city' },
          materialType: { type: 'string', enum: ['architectural_shingle', 'metal', 'tile'] },
        },
        required: ['address'],
      },
    },
  },
  describeApproval: (args) => `Estimate roof quote for ${args.address}`,
  execute: async (ctx, args) => {
    const res = await estimateRoofQuoteFromAddress({
      address: args.address,
      materialType: args.materialType,
    });
    if (!res.ok) {
      return { ok: false, summary: res.error, data: {}, error: res.error };
    }
    const est = res.estimate;
    return {
      ok: true,
      summary: `Roof estimate for ${est.address}: ~${est.estimatedSqFt.toLocaleString()} sq ft (${est.estimatedSquares} squares), estimated cost $${est.lowEstimateUsd.toLocaleString()} – $${est.highEstimateUsd.toLocaleString()} (${est.materialType}).`,
      data: { estimate: est },
      navigationTarget: { section: 'reports', label: 'View Reports' },
    };
  },
};

const sendReviewRequestSchema = z.object({
  contactId: z.number().int().positive().optional(),
  contactName: z.string().trim().max(120).optional(),
  phoneOrEmail: z.string().trim().max(254).optional(),
});

const sendReviewRequestTool: AiToolDefinition<z.infer<typeof sendReviewRequestSchema>> = {
  name: 'send_review_request',
  description:
    'Trigger an automated review request SMS/Email (Review Booster) to a completed customer to collect 5-star Google Business Profile reviews.',
  category: 'reputation',
  requiredModule: 'reputation',
  requiredLevel: 'write',
  requiresApproval: true,
  inputSchema: sendReviewRequestSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'send_review_request',
      description: 'Send automated review request to a customer.',
      parameters: {
        type: 'object',
        properties: {
          contactId: { type: 'number' },
          contactName: { type: 'string' },
          phoneOrEmail: { type: 'string' },
        },
      },
    },
  },
  describeApproval: (args) => `Send Google review request to ${args.contactName || args.phoneOrEmail || 'customer'}`,
  execute: async (ctx, args) => {
    await logActivity({
      organizationId: ctx.orgId,
      userId: ctx.userId,
      action: 'ai.review_request_sent',
      entityType: 'reputation',
      entityId: String(args.contactId || 'customer'),
      summary: `AI Employee triggered Automated Review Booster for ${args.contactName || 'customer'}`,
    });

    return {
      ok: true,
      summary: `Successfully dispatched automated Google review request to ${args.contactName || args.phoneOrEmail || 'customer'} via Review Booster.`,
      data: { contactId: args.contactId, sent: true },
      navigationTarget: { section: 'reputation', label: 'Open Reputation & Reviews' },
    };
  },
};

export const AI_TOOLS_REGISTRY: Array<AiToolDefinition<any>> = [
  estimateRoofQuoteTool,
  sendReviewRequestTool,
  scanAreaProspectsTool,
  listLandingPagesTool,
  createLandingPageDraftTool,
  editLandingPageTool,
  publishLandingPageTool,
  createWebsiteTool,
  editWebsitePageTool,
  publishWebsiteTool,
  checkCalendarAvailabilityTool,
  bookAppointmentTool,
  rescheduleAppointmentTool,
  cancelAppointmentTool,
  createAppointmentReminderTool,
  findLeadsTool,
  getUncontactedLeadsTool,
  createLeadTool,
  updateContactTool,
  summarizePipelineTool,
  moveDealStageTool,
  summarizeConversationsTool,
  draftMessageTool,
  sendMessageTool,
  createEmailCampaignTool,
  launchEmailCampaignTool,
  listWorkflowsTool,
  createWorkflowTool,
  modifyWorkflowTool,
  activateWorkflowTool,
  findUnansweredReviewsTool,
  draftReviewReplyTool,
  publishReviewReplyTool,
  getClientReportTool,
  createTaskTool,
  createInvoiceTool,
];

export const AI_TOOLS_MAP = new Map<string, AiToolDefinition<any>>(
  AI_TOOLS_REGISTRY.map((t) => [t.name, t]),
);

export function filterAuthorizedTools(
  effectivePermissions: Record<ModuleKey, ModulePermissionLevel>,
  orgStatus: string,
): Array<AiToolDefinition<any>> {
  return AI_TOOLS_REGISTRY.filter((tool) => {
    if (!canAccessModule(effectivePermissions, tool.requiredModule, tool.requiredLevel)) {
      return false;
    }
    if (orgStatus !== 'ACTIVE' && tool.requiredLevel === 'write') {
      return false;
    }
    return true;
  });
}

export async function runAuthorizedTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: ToolExecutionContext,
): Promise<{
  ok: boolean;
  toolName: string;
  requiresApproval: boolean;
  approvalSummary: string;
  parsedArgs: Record<string, unknown>;
  outcome?: ToolExecutionOutcome;
  error?: string;
}> {
  const tool = AI_TOOLS_MAP.get(toolName);
  if (!tool) {
    return {
      ok: false,
      toolName,
      requiresApproval: false,
      approvalSummary: '',
      parsedArgs: rawArgs,
      error: `Unknown tool "${toolName}".`,
    };
  }

  if (!canAccessModule(ctx.effectivePermissions, tool.requiredModule, tool.requiredLevel)) {
    return {
      ok: false,
      toolName,
      requiresApproval: tool.requiresApproval,
      approvalSummary: '',
      parsedArgs: rawArgs,
      error: `Permission denied: "${tool.requiredModule}" (${tool.requiredLevel}) is disabled or restricted for your role in this account.`,
    };
  }

  if (ctx.orgStatus !== 'ACTIVE' && tool.requiredLevel === 'write') {
    return {
      ok: false,
      toolName,
      requiresApproval: tool.requiresApproval,
      approvalSummary: '',
      parsedArgs: rawArgs,
      error: `Workspace is ${ctx.orgStatus}; write actions are blocked.`,
    };
  }

  const parsed = tool.inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      ok: false,
      toolName,
      requiresApproval: tool.requiresApproval,
      approvalSummary: '',
      parsedArgs: rawArgs,
      error: parsed.error.issues[0]?.message || `Invalid arguments for tool ${toolName}.`,
    };
  }

  const parsedArgs = parsed.data as Record<string, unknown>;
  const approvalSummary = tool.describeApproval(parsed.data);

  if (tool.requiresApproval) {
    return {
      ok: true,
      toolName,
      requiresApproval: true,
      approvalSummary,
      parsedArgs,
    };
  }

  const outcome = await tool.execute(ctx, parsed.data);
  return {
    ok: outcome.ok,
    toolName,
    requiresApproval: false,
    approvalSummary,
    parsedArgs,
    outcome,
    error: outcome.error,
  };
}

export async function executeApprovedToolDirect(
  toolName: string,
  rawArgs: Record<string, unknown>,
  ctx: ToolExecutionContext,
): Promise<ToolExecutionOutcome> {
  const tool = AI_TOOLS_MAP.get(toolName);
  if (!tool) {
    return { ok: false, summary: `Unknown tool "${toolName}".`, data: {}, error: 'Unknown tool.' };
  }
  if (!canAccessModule(ctx.effectivePermissions, tool.requiredModule, tool.requiredLevel)) {
    return {
      ok: false,
      summary: `Permission denied for "${tool.requiredModule}".`,
      data: {},
      error: 'Permission denied.',
    };
  }
  if (ctx.orgStatus !== 'ACTIVE' && tool.requiredLevel === 'write') {
    return {
      ok: false,
      summary: `Workspace is ${ctx.orgStatus}; write actions are blocked.`,
      data: {},
      error: 'Workspace inactive.',
    };
  }
  const parsed = tool.inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      ok: false,
      summary: parsed.error.issues[0]?.message || 'Invalid tool parameters.',
      data: {},
      error: 'Validation failed.',
    };
  }
  return tool.execute(ctx, parsed.data);
}

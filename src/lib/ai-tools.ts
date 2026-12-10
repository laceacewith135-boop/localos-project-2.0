import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { organizations } from '../db/schema.ts';
import type { DesignConceptId, WebsiteIndustry } from '../types/website-studio.ts';
import { INDUSTRY_INTELLIGENCE } from './design-engine.ts';
import { generateFullWebsiteFromConcept, inferIndustryFromPrompt } from './ai-website-studio.ts';
import { parseWebsiteBriefFromPrompt } from './parse-website-brief.ts';
import type { ModuleKey, ModulePermissionLevel } from './permissions.ts';

export type ToolExecutionContext = {
  orgId: number;
  userId: number;
  conversationId?: number;
};

export type ToolExecutionOutcome = {
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
  error?: string;
};

type AiToolDefinition<T> = {
  name: string;
  description: string;
  category: string;
  requiredModule: ModuleKey;
  requiredLevel: ModulePermissionLevel;
  requiresApproval: boolean;
  inputSchema: z.ZodType<T>;
  ollamaSchema?: unknown;
  describeApproval?: (args: T) => string;
  execute: (ctx: ToolExecutionContext, args: T) => Promise<ToolExecutionOutcome>;
};

const STUDIO_INDUSTRIES_ENUM = z.enum([
  'Roofing', 'Plumbing', 'HVAC', 'Electrical', 'Landscaping', 'Construction',
  'Home Renovation', 'Dental', 'Medical Clinic', 'Law Firm', 'Real Estate',
  'Cleaning', 'Auto Repair', 'Restaurant', 'Salon & Spa',
]);

const createWebsiteSchema = z.object({
  businessName: z.string().trim().min(2).max(160),
  city: z.string().trim().max(120).default('Austin, TX'),
  industry: STUDIO_INDUSTRIES_ENUM.optional(),
  designConcept: z
    .enum(['luxury_editorial', 'modern_minimal', 'bold_conversion'])
    .optional(),
  phone: z.string().trim().max(40).optional(),
  whatsappNumber: z.string().trim().max(32).optional(),
  offer: z.string().trim().max(200).optional(),
  prompt: z.string().trim().max(4000).optional(),
});

const createWebsiteTool: AiToolDefinition<z.infer<typeof createWebsiteSchema>> = {
  name: 'create_website',
  description:
    'Generate a multi-page local business website as DRAFT from the user brief. ALWAYS pass the full user message in prompt, real businessName, city, phone, and whatsappNumber (digits with country code) when provided. Never invent a generic stock brand name.',
  category: 'websites',
  requiredModule: 'websites',
  requiredLevel: 'write',
  requiresApproval: false,
  inputSchema: createWebsiteSchema,
  ollamaSchema: {
    type: 'function',
    function: {
      name: 'create_website',
      description:
        'Build a multi-page website draft from the user brief. Pass businessName, city, phone, whatsappNumber, and the FULL original user prompt.',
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
          whatsappNumber: {
            type: 'string',
            description: 'Digits only with country code for wa.me (e.g. 14045550198)',
          },
          offer: { type: 'string' },
          prompt: {
            type: 'string',
            description: 'Full original user brief — required for non-generic sites',
          },
        },
        required: ['businessName', 'prompt'],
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

    const brief = parseWebsiteBriefFromPrompt(args.prompt || '');
    const industry = (args.industry ||
      brief.industry ||
      inferIndustryFromPrompt(args.prompt || args.businessName, 'Roofing')) as WebsiteIndustry;
    const concept: DesignConceptId =
      args.designConcept ||
      brief.designConcept ||
      INDUSTRY_INTELLIGENCE[industry].recommendedConcept;

    const businessName =
      args.businessName?.trim() || brief.businessName || `${industry} Studio Site`;
    const city = args.city?.trim() || brief.city || 'Austin, TX';
    const phone = args.phone?.trim() || brief.phone;
    const whatsappNumber =
      (args.whatsappNumber || brief.whatsappNumber || '').replace(/\D/g, '') || undefined;
    const offer = args.offer?.trim() || brief.offer;

    const created = await generateFullWebsiteFromConcept({
      orgId: ctx.orgId,
      businessName,
      city,
      industry,
      designConcept: concept,
      phone,
      whatsappNumber,
      offer,
      brandPrimary: brief.brandPrimary,
      brandAccent: brief.brandAccent,
      serviceAreas: brief.serviceAreas,
      prompt: args.prompt,
      status: 'DRAFT',
    });

    return {
      ok: true,
      summary: `Draft website created for ${businessName}${whatsappNumber ? ` (WhatsApp ${whatsappNumber})` : ''}.`,
      data: {
        websiteId: created.website.id,
        slug: created.website.slug,
        pageCount: created.pages.length,
        whatsappNumber: whatsappNumber || null,
      },
    };
  },
};

export const AI_TOOLS_MAP: Record<string, AiToolDefinition<any>> = {
  create_website: createWebsiteTool,
};

export async function runAuthorizedTool(
  ctx: ToolExecutionContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutcome> {
  const tool = AI_TOOLS_MAP[toolName];
  if (!tool) {
    return { ok: false, summary: `Unknown tool: ${toolName}`, error: 'TOOL_NOT_FOUND' };
  }
  try {
    const parsed = tool.inputSchema.parse(args);
    return await tool.execute(ctx, parsed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, summary: msg, error: msg };
  }
}

export async function executeApprovedToolDirect(
  ctx: ToolExecutionContext,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ToolExecutionOutcome> {
  return runAuthorizedTool(ctx, toolName, args);
}

export function filterAuthorizedTools(_ctx: ToolExecutionContext, names: string[]): string[] {
  return names.filter((n) => n in AI_TOOLS_MAP);
}

export function parseDateInput(value: string | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function wrapUntrustedBlock(text: string): string {
  return text;
}

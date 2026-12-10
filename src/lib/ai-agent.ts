import { parseWebsiteBriefFromPrompt } from './parse-website-brief.ts';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiConversations,
  aiMessages,
  aiToolExecutions,
} from '../db/schema.ts';
import {
  runAuthorizedTool,
  type ToolExecutionContext,
} from './ai-tools.ts';

export type AgentActionType =
  | 'BUILD_LANDING_PAGE'
  | 'CREATE_APPOINTMENT'
  | 'CREATE_INVOICE'
  | 'CREATE_TASK'
  | 'CREATE_CONTACT'
  | 'QUERY_PLATFORM'
  | 'NONE';

export interface AgentActionResult {
  action: AgentActionType;
  status: 'SUCCESS' | 'ERROR' | 'NONE';
  title: string;
  summary: string;
  details: Record<string, unknown>;
  navigationTarget?: { section: string; label: string; url?: string };
  error?: string;
}

export interface AgentExecutionResponse {
  thought?: string;
  message: string;
  actionResult?: AgentActionResult;
  reasoning?: string;
  model: string;
  durationMs: number;
}

export interface PlanStepItem {
  id: string;
  title: string;
  toolName: string;
  status: 'pending' | 'running' | 'completed' | 'awaiting_approval' | 'failed' | 'rejected' | 'skipped';
  summary?: string;
}

export interface AiEmployeeTurnResponse {
  conversationId: number;
  messageId: number;
  status: 'COMPLETED' | 'AWAITING_APPROVAL' | 'NEEDS_INFO' | 'FAILED' | 'CANCELLED';
  content: string;
  reasoning: string;
  model: string;
  orchestrationMode: 'OLLAMA_NATIVE_TOOLS' | 'OLLAMA_JSON_FALLBACK' | 'DETERMINISTIC_FALLBACK';
  durationMs: number;
  planSteps: PlanStepItem[];
  toolExecutions: Array<{
    id: number;
    toolName: string;
    argumentsJson: Record<string, unknown>;
    requiresApproval: boolean;
    approvalStatus: string;
    approvalSummary: string;
    resultJson: Record<string, unknown>;
    error: string;
  }>;
}

type FallbackPlanResult = {
  thought: string;
  calls: Array<{ toolName: string; arguments: Record<string, unknown> }>;
};

function planWebsiteFromBrief(prompt: string): FallbackPlanResult {
  const lower = prompt.toLowerCase();
  const industry =
    lower.includes('roof') ? 'Roofing'
    : lower.includes('plumb') ? 'Plumbing'
    : lower.includes('hvac') || lower.includes('heating') ? 'HVAC'
    : lower.includes('electr') ? 'Electrical'
    : lower.includes('landscap') ? 'Landscaping'
    : lower.includes('clean') ? 'Cleaning'
    : 'Roofing';

  const brief = parseWebsiteBriefFromPrompt(prompt);
  const designConcept =
    brief.designConcept ||
    (lower.includes('premium') || lower.includes('luxur')
      ? 'luxury_editorial'
      : lower.includes('minimal')
        ? 'modern_minimal'
        : lower.includes('bold')
          ? 'bold_conversion'
          : 'luxury_editorial');

  const businessName =
    brief.businessName ||
    (prompt.match(/company called\s+([^,\n]{3,80})/i) || [])[1]?.trim() ||
    (prompt.match(/["']([^"']{3,60})["']/) || [])[1] ||
    `${industry} Website`;

  return {
    thought: `Building premium multi-page site for ${businessName} in ${brief.city || 'local market'} with CRM forms and WhatsApp wired from your brief.`,
    calls: [
      {
        toolName: 'create_website',
        arguments: {
          businessName,
          industry: brief.industry || industry,
          city: brief.city || 'Dallas–Fort Worth, TX',
          designConcept,
          ...(brief.phone ? { phone: brief.phone } : {}),
          ...(brief.whatsappNumber ? { whatsappNumber: brief.whatsappNumber } : {}),
          ...(brief.offer ? { offer: brief.offer } : {}),
          prompt,
        },
      },
    ],
  };
}

function deterministicFallbackPlan(prompt: string): FallbackPlanResult {
  const lower = prompt.toLowerCase();
  if (
    /website|web site|landing page|create (a )?site|build (a )?site|make (a )?site|new site/.test(
      lower,
    )
  ) {
    return planWebsiteFromBrief(prompt);
  }
  return {
    thought: 'No deterministic tool match; reply conversationally.',
    calls: [],
  };
}

export async function runAiEmployeeTurn(params: {
  orgId: number;
  userId: number;
  conversationId?: number;
  message: string;
  model?: string;
}): Promise<AiEmployeeTurnResponse> {
  const started = Date.now();
  const prompt = (params.message || '').trim();
  const model = params.model || 'qwen3:4b';

  let conversationId = params.conversationId;
  if (!conversationId) {
    const [conv] = await db
      .insert(aiConversations)
      .values({
        organizationId: params.orgId,
        userId: params.userId,
        title: prompt.slice(0, 80) || 'AI Employee',
      })
      .returning();
    conversationId = conv.id;
  }

  await db.insert(aiMessages).values({
    conversationId,
    organizationId: params.orgId,
    role: 'user',
    content: prompt,
  });

  const plan = deterministicFallbackPlan(prompt);
  const planSteps: PlanStepItem[] = plan.calls.map((c, i) => ({
    id: `step-${i + 1}`,
    title: c.toolName,
    toolName: c.toolName,
    status: 'pending' as const,
  }));

  const toolExecutions: AiEmployeeTurnResponse['toolExecutions'] = [];
  let finalContent = plan.thought;

  for (let i = 0; i < plan.calls.length; i++) {
    const call = plan.calls[i];
    planSteps[i].status = 'running';
    const ctx: ToolExecutionContext = {
      orgId: params.orgId,
      userId: params.userId,
      conversationId,
    };
    try {
      const outcome = await runAuthorizedTool(ctx, call.toolName, call.arguments);
      const [row] = await db
        .insert(aiToolExecutions)
        .values({
          conversationId,
          organizationId: params.orgId,
          toolName: call.toolName,
          argumentsJson: call.arguments,
          requiresApproval: false,
          approvalStatus: 'APPROVED',
          approvalSummary: outcome.summary || call.toolName,
          resultJson: outcome.data || {},
          error: outcome.error || '',
        })
        .returning();
      toolExecutions.push({
        id: row.id,
        toolName: call.toolName,
        argumentsJson: call.arguments,
        requiresApproval: false,
        approvalStatus: 'APPROVED',
        approvalSummary: outcome.summary || call.toolName,
        resultJson: (outcome.data || {}) as Record<string, unknown>,
        error: outcome.error || '',
      });
      planSteps[i].status = outcome.ok ? 'completed' : 'failed';
      planSteps[i].summary = outcome.summary;
      finalContent = outcome.summary || finalContent;
      if (outcome.ok && call.toolName === 'create_website') {
        const data = outcome.data as Record<string, unknown>;
        finalContent =
          `Created website draft for ${call.arguments.businessName}. ` +
          (data?.websiteId ? `Website ID ${data.websiteId}. ` : '') +
          'Open Websites to review pages, publish, and confirm WhatsApp CTA in the footer.';
      }
    } catch (err) {
      planSteps[i].status = 'failed';
      planSteps[i].summary = err instanceof Error ? err.message : String(err);
      finalContent = `Failed to run ${call.toolName}: ${planSteps[i].summary}`;
    }
  }

  if (plan.calls.length === 0) {
    finalContent =
      'I can create a multi-page local business website from your brief. ' +
      'Include the business name, city, phone, and WhatsApp number (e.g. wa.me/1XXXXXXXXXX or +1...).';
  }

  const [assistantMsg] = await db
    .insert(aiMessages)
    .values({
      conversationId,
      organizationId: params.orgId,
      role: 'assistant',
      content: finalContent,
    })
    .returning();

  return {
    conversationId,
    messageId: assistantMsg.id,
    status: 'COMPLETED',
    content: finalContent,
    reasoning: plan.thought,
    model,
    orchestrationMode: 'DETERMINISTIC_FALLBACK',
    durationMs: Date.now() - started,
    planSteps,
    toolExecutions,
  };
}

export async function executeAgentAction(): Promise<AgentExecutionResponse> {
  return {
    message: 'Use runAiEmployeeTurn for the AI Employee.',
    model: 'n/a',
    durationMs: 0,
    actionResult: { action: 'NONE', status: 'NONE', title: '', summary: '', details: {} },
  };
}

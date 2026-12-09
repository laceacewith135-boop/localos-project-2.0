import { and, asc, desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  aiConversations,
  aiMessages,
  aiRuns,
  aiToolExecutions,
  businesses,
  gbpProfiles,
  integrations,
  reviews,
} from '../db/schema.ts';
import {
  handleApprovalDecision,
  runAiEmployeeTurn,
  runAutonomousOperator,
} from '../lib/ai-agent.ts';
import { filterAuthorizedTools } from '../lib/ai-tools.ts';
import {
  checkOllamaStatus,
  DEFAULT_OLLAMA_MODEL,
  generateWithOllama,
  getConfiguredOllamaBaseUrl,
  sanitizeOllamaModelName,
  validateOllamaBaseUrl,
} from '../lib/ollama.ts';
import { checkRateLimit } from '../lib/security.ts';
import { logActivity } from '../lib/tenant.ts';
import {
  type AuthRequest,
  requireAuth,
  requireModuleAccess,
  requireOrganization,
  requireRole,
} from '../middleware/auth.ts';

const router = Router();
const MANAGE_ROLES = [
  'OWNER',
  'AGENCY_OWNER',
  'ADMIN',
  'AGENCY_ADMIN',
  'ACCOUNT_OWNER',
  'ACCOUNT_ADMIN',
  'MANAGER',
] as const;

const TASK_SYSTEM_PROMPTS: Record<string, string> = {
  AUTONOMOUS_OPERATOR:
    'You are the Autonomous Platform Operator and Web Builder for LocalGrowth OS. You execute agency actions, build landing pages, schedule appointments, generate invoices, and assign team tasks.',
  OUTREACH_EMAIL:
    'You are an experienced US local marketing agency strategist. Write concise, high-reply cold outreach emails for local home service and dental businesses (roofing, plumbing, HVAC, electrical, dental). Keep subject lines direct and body copy under 180 words without hype.',
  GBP_AUDIT_SUMMARY:
    'You are a Google Business Profile optimization specialist. Summarize key local SEO audit findings and give prioritized, actionable next steps for a local service business owner in plain English.',
  REVIEW_REPLY:
    'You are a local business reputation specialist. Write a warm, authentic, professional owner reply to a customer review that thanks the customer, addresses feedback constructively, and mentions local service quality naturally.',
  LANDING_COPY:
    'You are a local lead-generation copywriter. Draft high-converting landing page headlines, subheadlines, trust bullets, and call-to-action copy tailored for US local service businesses.',
  SOCIAL_POST:
    'You are a local social media and Google Business Profile post writer. Write an engaging, neighborhood-focused update with a clear call to action and 3–5 relevant local hashtags.',
  AGENCY_CHAT:
    'You are the operations advisor for LocalGrowth OS, a digital marketing agency platform serving US local service businesses (Roofing, Plumbing, HVAC, Electrical, Dental). Provide practical, step-by-step guidance.',
};

const configSchema = z.object({
  endpoint: z.string().trim().min(7).max(200),
  model: z.string().trim().min(1).max(80).default(DEFAULT_OLLAMA_MODEL),
});

const generateSchema = z.object({
  taskType: z
    .enum([
      'AUTONOMOUS_OPERATOR',
      'OUTREACH_EMAIL',
      'GBP_AUDIT_SUMMARY',
      'REVIEW_REPLY',
      'LANDING_COPY',
      'SOCIAL_POST',
      'AGENCY_CHAT',
    ])
    .default('AUTONOMOUS_OPERATOR'),
  businessId: z.number().int().positive().nullable().optional(),
  model: z.string().trim().max(80).optional(),
  tone: z.string().trim().max(60).default('Professional & Direct'),
  prompt: z.string().trim().min(4).max(3000),
});

async function getOrgOllamaConfig(orgId: number): Promise<{ endpoint?: string; model?: string }> {
  const [row] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'ai_assistant')))
    .limit(1);

  if (!row) return {};
  return {
    endpoint: typeof row.config['endpoint'] === 'string' ? row.config['endpoint'] : undefined,
    model: typeof row.config['model'] === 'string' ? row.config['model'] : undefined,
  };
}

router.get(
  '/status',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'read'),
  async (req: AuthRequest, res) => {
  const orgId = req.activeOrg!.id;
  try {
    const savedCfg = await getOrgOllamaConfig(orgId);
    const [status, orgBusinesses, recentRuns] = await Promise.all([
      checkOllamaStatus(savedCfg.endpoint || getConfiguredOllamaBaseUrl()),
      db
        .select({
          id: businesses.id,
          name: businesses.name,
          industry: businesses.industry,
          city: businesses.city,
          state: businesses.state,
        })
        .from(businesses)
        .where(eq(businesses.organizationId, orgId))
        .orderBy(asc(businesses.name)),
      db
        .select()
        .from(aiRuns)
        .where(eq(aiRuns.organizationId, orgId))
        .orderBy(desc(aiRuns.createdAt))
        .limit(25),
    ]);

    res.json({
      status: {
        ...status,
        selectedModel: savedCfg.model || status.defaultModel,
      },
      businesses: orgBusinesses,
      runs: recentRuns,
    });
  } catch (err) {
    console.error('Failed to check Ollama AI status:', err);
    res.status(500).json({ error: 'Could not check Ollama AI status.' });
  }
});

router.post(
  '/config',
  requireAuth,
  requireOrganization,
  requireRole(MANAGE_ROLES),
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = configSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Ollama config.' });
      return;
    }

    let safeModel: string;
    try {
      safeModel = sanitizeOllamaModelName(parsed.data.model);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid model name.' });
      return;
    }

    const serverEnvUrl = process.env['OLLAMA_BASE_URL']?.trim();
    const validation = await validateOllamaBaseUrl(
      parsed.data.endpoint,
      Boolean(
        serverEnvUrl &&
          parsed.data.endpoint.trim().replace(/\/+$/, '') === serverEnvUrl.replace(/\/+$/, ''),
      ),
    );
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const orgId = req.activeOrg!.id;
    const status = await checkOllamaStatus(validation.baseUrl);
    const nextStatus = status.reachable && status.modelReady ? 'CONNECTED' : 'ERROR';

    try {
      const [existing] = await db
        .select({ id: integrations.id })
        .from(integrations)
        .where(and(eq(integrations.organizationId, orgId), eq(integrations.providerKey, 'ai_assistant')))
        .limit(1);

      if (existing) {
        await db
          .update(integrations)
          .set({
            displayName: `Ollama Local AI (${safeModel})`,
            status: nextStatus,
            config: { endpoint: validation.baseUrl, model: safeModel },
            lastError: status.error,
            lastCheckedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(integrations.id, existing.id));
      } else {
        await db.insert(integrations).values({
          organizationId: orgId,
          providerKey: 'ai_assistant',
          displayName: `Ollama Local AI (${safeModel})`,
          category: 'AI Provider',
          status: nextStatus,
          config: { endpoint: validation.baseUrl, model: safeModel },
          lastError: status.error,
          lastCheckedAt: new Date(),
        });
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'ai.config_updated',
        entityType: 'integration',
        entityId: 'ai_assistant',
        summary: `Configured Ollama endpoint (${validation.baseUrl}, model ${safeModel})`,
      });

      res.json({ status: { ...status, selectedModel: safeModel } });
    } catch (err) {
      console.error('Failed to save Ollama config:', err);
      res.status(500).json({ error: 'Could not save Ollama settings.' });
    }
  },
);

router.post(
  '/generate',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    if (!checkRateLimit(`ollama-gen:${orgId}:${req.authUser!.id}`, 30, 60_000)) {
      res.status(429).json({ error: 'Too many AI requests. Please wait a minute.' });
      return;
    }

    const parsed = generateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid AI prompt.' });
      return;
    }

    const savedCfg = await getOrgOllamaConfig(orgId);
    let selectedModel: string;
    try {
      selectedModel = sanitizeOllamaModelName(parsed.data.model || savedCfg.model || DEFAULT_OLLAMA_MODEL);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Ollama model.' });
      return;
    }

    // Build optional workspace/client business context strictly inside the active organization
    let contextBlock = `Agency Name: ${req.activeOrg!.name}\nTarget Vertical Focus: ${req.activeOrg!.industryFocus}\nTone: ${parsed.data.tone}`;
    if (parsed.data.businessId) {
      const [biz] = await db
        .select()
        .from(businesses)
        .where(and(eq(businesses.id, parsed.data.businessId), eq(businesses.organizationId, orgId)))
        .limit(1);

      if (!biz) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }

      const [gbp] = await db
        .select()
        .from(gbpProfiles)
        .where(and(eq(gbpProfiles.organizationId, orgId), eq(gbpProfiles.businessId, biz.id)))
        .limit(1);

      const recentBizReviews = await db
        .select({ rating: reviews.rating, content: reviews.content, reviewerName: reviews.reviewerName })
        .from(reviews)
        .where(and(eq(reviews.organizationId, orgId), eq(reviews.businessId, biz.id)))
        .orderBy(desc(reviews.reviewedAt))
        .limit(3);

      contextBlock += `\n\nClient Business Context:\n- Name: ${biz.name}\n- Industry: ${biz.industry}\n- Location: ${[biz.city, biz.state].filter(Boolean).join(', ') || 'US'}\n- Website: ${biz.website || 'None listed'}\n- Phone: ${biz.phone || 'None listed'}`;
      if (gbp) {
        contextBlock += `\n- GBP Completeness Score: ${gbp.completenessScore}% (${gbp.primaryCategory}, ${gbp.reviewCount} reviews, avg ${gbp.averageRating})`;
      }
      if (recentBizReviews.length > 0) {
        contextBlock += `\n- Recent Reviews: ${recentBizReviews
          .map((r) => `${r.rating}/5 by ${r.reviewerName}: "${r.content.slice(0, 140)}"`)
          .join(' | ')}`;
      }
    }

    if (parsed.data.taskType === 'AUTONOMOUS_OPERATOR') {
      const agentResult = await runAutonomousOperator({
        orgId,
        userId: req.authUser!.id,
        prompt: parsed.data.prompt,
        baseUrl: savedCfg.endpoint,
        model: selectedModel,
      });

      try {
        const [savedRun] = await db
          .insert(aiRuns)
          .values({
            organizationId: orgId,
            businessId: parsed.data.businessId ?? null,
            userId: req.authUser!.id,
            taskType: 'AUTONOMOUS_OPERATOR',
            prompt: parsed.data.prompt,
            responseText: agentResult.message,
            provider: 'OLLAMA',
            model: agentResult.model,
            status: 'SUCCEEDED',
            durationMs: agentResult.durationMs,
          })
          .returning();

        await logActivity({
          organizationId: orgId,
          userId: req.authUser!.id,
          action: 'ai.autonomous_operator',
          entityType: 'ai_run',
          entityId: String(savedRun.id),
          summary: `Autonomous Operator executed action "${agentResult.actionResult?.action || 'NONE'}" (${agentResult.model})`,
        });

        res.json({
          run: savedRun,
          actionResult: agentResult.actionResult,
          reasoning: agentResult.reasoning || agentResult.thought,
          message: agentResult.message,
        });
        return;
      } catch (err) {
        console.error('Failed to persist Autonomous AI run:', err);
        res.status(500).json({ error: 'Could not record autonomous AI execution.' });
        return;
      }
    }

    const baseSystem = TASK_SYSTEM_PROMPTS[parsed.data.taskType] || TASK_SYSTEM_PROMPTS.AGENCY_CHAT;
    const systemPrompt = `${baseSystem}\n\n${contextBlock}`;

    const result = await generateWithOllama({
      baseUrl: savedCfg.endpoint,
      model: selectedModel,
      systemPrompt,
      userPrompt: parsed.data.prompt,
    });

    try {
      const [savedRun] = await db
        .insert(aiRuns)
        .values({
          organizationId: orgId,
          businessId: parsed.data.businessId ?? null,
          userId: req.authUser!.id,
          taskType: parsed.data.taskType,
          prompt: parsed.data.prompt,
          responseText: result.ok ? result.answer : result.error,
          provider: 'OLLAMA',
          model: result.model,
          status: result.ok ? 'SUCCEEDED' : 'UNAVAILABLE',
          durationMs: result.durationMs,
        })
        .returning();

      if (!result.ok) {
        res.status(503).json({
          error: result.error,
          run: savedRun,
        });
        return;
      }

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'ai.generated',
        entityType: 'ai_run',
        entityId: String(savedRun.id),
        summary: `Generated ${parsed.data.taskType} draft via Ollama (${result.model})`,
      });

      res.json({
        run: savedRun,
        reasoning: result.reasoning,
      });
    } catch (err) {
      console.error('Failed to persist AI run:', err);
      res.status(500).json({ error: 'Could not save AI generation record.' });
    }
  },
);

router.post(
  '/agent/execute',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    if (!checkRateLimit(`ollama-agent:${orgId}:${req.authUser!.id}`, 30, 60_000)) {
      res.status(429).json({ error: 'Too many agent requests. Please wait a minute.' });
      return;
    }

    const prompt = String(req.body?.prompt || '').trim();
    if (prompt.length < 3) {
      res.status(400).json({ error: 'Please enter a valid command or prompt.' });
      return;
    }

    const savedCfg = await getOrgOllamaConfig(orgId);
    let selectedModel: string;
    try {
      selectedModel = sanitizeOllamaModelName(req.body?.model || savedCfg.model || DEFAULT_OLLAMA_MODEL);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Ollama model.' });
      return;
    }

    try {
      const agentResult = await runAutonomousOperator({
        orgId,
        userId: req.authUser!.id,
        prompt,
        baseUrl: savedCfg.endpoint,
        model: selectedModel,
      });

      const [savedRun] = await db
        .insert(aiRuns)
        .values({
          organizationId: orgId,
          businessId: req.body?.businessId ? Number(req.body.businessId) : null,
          userId: req.authUser!.id,
          taskType: 'AUTONOMOUS_OPERATOR',
          prompt,
          responseText: agentResult.message,
          provider: 'OLLAMA',
          model: agentResult.model,
          status: 'SUCCEEDED',
          durationMs: agentResult.durationMs,
        })
        .returning();

      await logActivity({
        organizationId: orgId,
        userId: req.authUser!.id,
        action: 'ai.autonomous_operator',
        entityType: 'ai_run',
        entityId: String(savedRun.id),
        summary: `Autonomous Operator executed action "${agentResult.actionResult?.action || 'NONE'}" (${agentResult.model})`,
      });

      res.json({
        run: savedRun,
        actionResult: agentResult.actionResult,
        reasoning: agentResult.reasoning || agentResult.thought,
        message: agentResult.message,
      });
    } catch (err) {
      console.error('Autonomous agent execution failed:', err);
      res.status(500).json({ error: 'Agent execution failed.' });
    }
  },
);

router.delete(
  '/runs/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const id = Number(req.params['id']);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid AI run ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(aiRuns)
        .where(and(eq(aiRuns.id, id), eq(aiRuns.organizationId, req.activeOrg!.id)))
        .returning({ id: aiRuns.id });
      if (deleted.length === 0) {
        res.status(404).json({ error: 'AI run not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete AI run failed:', err);
      res.status(500).json({ error: 'Could not delete AI history record.' });
    }
  },
);

// ---------------------------------------------------------------------------
// Multi-Turn AI Employee Endpoints (Tools, Conversations, Chat, Cancel, Approve)
// ---------------------------------------------------------------------------

const activeTaskAbortControllers = new Map<string, AbortController>();

const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  businessId: z.number().int().positive().nullable().optional(),
  model: z.string().trim().max(80).optional(),
});

const employeeChatSchema = z.object({
  conversationId: z.number().int().positive().nullable().optional(),
  prompt: z.string().trim().min(1).max(4000),
  businessId: z.number().int().positive().nullable().optional(),
  model: z.string().trim().max(80).optional(),
  taskId: z.string().trim().max(100).optional(),
  googleCalendarToken: z.string().trim().max(4096).nullable().optional(),
});

const approvalDecisionSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  googleCalendarToken: z.string().trim().max(4096).nullable().optional(),
});

router.get(
  '/tools',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'read'),
  async (req: AuthRequest, res) => {
    const tools = filterAuthorizedTools(req.effectivePermissions!, req.activeOrg!.status).map((t) => ({
      name: t.name,
      description: t.description,
      category: t.category,
      requiredModule: t.requiredModule,
      requiredLevel: t.requiredLevel,
      requiresApproval: t.requiresApproval,
    }));
    res.json({ tools });
  },
);

router.get(
  '/conversations',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'read'),
  async (req: AuthRequest, res) => {
    try {
      const list = await db
        .select()
        .from(aiConversations)
        .where(eq(aiConversations.organizationId, req.activeOrg!.id))
        .orderBy(desc(aiConversations.updatedAt))
        .limit(40);
      res.json({ conversations: list });
    } catch (err) {
      console.error('Failed to list AI conversations:', err);
      res.status(500).json({ error: 'Could not load AI conversations.' });
    }
  },
);

router.post(
  '/conversations',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const parsed = createConversationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid conversation payload.' });
      return;
    }

    const orgId = req.activeOrg!.id;
    const savedCfg = await getOrgOllamaConfig(orgId);
    let safeModel = savedCfg.model || DEFAULT_OLLAMA_MODEL;
    if (parsed.data.model) {
      try {
        safeModel = sanitizeOllamaModelName(parsed.data.model);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid model name.' });
        return;
      }
    }

    if (parsed.data.businessId) {
      const [biz] = await db
        .select({ id: businesses.id })
        .from(businesses)
        .where(and(eq(businesses.id, parsed.data.businessId), eq(businesses.organizationId, orgId)))
        .limit(1);
      if (!biz) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
    }

    try {
      const [created] = await db
        .insert(aiConversations)
        .values({
          organizationId: orgId,
          userId: req.authUser!.id,
          businessId: parsed.data.businessId ?? null,
          title: parsed.data.title || 'New AI Employee Task',
          model: safeModel,
        })
        .returning();
      res.status(201).json({ conversation: created });
    } catch (err) {
      console.error('Failed to create AI conversation:', err);
      res.status(500).json({ error: 'Could not create conversation.' });
    }
  },
);

router.get(
  '/conversations/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'read'),
  async (req: AuthRequest, res) => {
    const convId = Number(req.params['id']);
    if (!Number.isInteger(convId) || convId <= 0) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    try {
      const [conversation] = await db
        .select()
        .from(aiConversations)
        .where(
          and(
            eq(aiConversations.id, convId),
            eq(aiConversations.organizationId, req.activeOrg!.id),
          ),
        )
        .limit(1);

      if (!conversation) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      const [msgs, execs] = await Promise.all([
        db
          .select()
          .from(aiMessages)
          .where(
            and(
              eq(aiMessages.conversationId, convId),
              eq(aiMessages.organizationId, req.activeOrg!.id),
            ),
          )
          .orderBy(asc(aiMessages.createdAt)),
        db
          .select()
          .from(aiToolExecutions)
          .where(
            and(
              eq(aiToolExecutions.conversationId, convId),
              eq(aiToolExecutions.organizationId, req.activeOrg!.id),
            ),
          )
          .orderBy(asc(aiToolExecutions.createdAt)),
      ]);

      res.json({ conversation, messages: msgs, executions: execs });
    } catch (err) {
      console.error('Failed to load AI conversation detail:', err);
      res.status(500).json({ error: 'Could not load conversation details.' });
    }
  },
);

router.delete(
  '/conversations/:id',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const convId = Number(req.params['id']);
    if (!Number.isInteger(convId) || convId <= 0) {
      res.status(400).json({ error: 'Invalid conversation ID.' });
      return;
    }

    try {
      const deleted = await db
        .delete(aiConversations)
        .where(
          and(
            eq(aiConversations.id, convId),
            eq(aiConversations.organizationId, req.activeOrg!.id),
          ),
        )
        .returning({ id: aiConversations.id });

      if (deleted.length === 0) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }

      res.json({ ok: true });
    } catch (err) {
      console.error('Failed to delete AI conversation:', err);
      res.status(500).json({ error: 'Could not delete conversation.' });
    }
  },
);

router.post(
  '/chat',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const orgId = req.activeOrg!.id;
    const userId = req.authUser!.id;

    if (!checkRateLimit(`ai-chat:${orgId}:${userId}`, 30, 60_000)) {
      res.status(429).json({ error: 'Too many AI Employee requests. Please wait a minute.' });
      return;
    }

    const parsed = employeeChatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid AI chat request.' });
      return;
    }

    const savedCfg = await getOrgOllamaConfig(orgId);
    let selectedModel: string;
    try {
      selectedModel = sanitizeOllamaModelName(
        parsed.data.model || savedCfg.model || DEFAULT_OLLAMA_MODEL,
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Ollama model.' });
      return;
    }

    if (parsed.data.businessId) {
      const [biz] = await db
        .select({ id: businesses.id })
        .from(businesses)
        .where(and(eq(businesses.id, parsed.data.businessId), eq(businesses.organizationId, orgId)))
        .limit(1);
      if (!biz) {
        res.status(400).json({ error: 'Selected business does not belong to this workspace.' });
        return;
      }
    }

    const taskKey = parsed.data.taskId
      ? `${orgId}:${userId}:${parsed.data.taskId}`
      : null;
    const abortController = new AbortController();
    if (taskKey) {
      activeTaskAbortControllers.set(taskKey, abortController);
    }

    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const result = await runAiEmployeeTurn({
        orgId,
        userId,
        orgName: req.activeOrg!.name,
        orgType: req.activeOrg!.accountType,
        orgStatus: req.activeOrg!.status,
        effectivePermissions: req.effectivePermissions!,
        conversationId: parsed.data.conversationId ?? null,
        prompt: parsed.data.prompt,
        businessId: parsed.data.businessId ?? null,
        model: selectedModel,
        baseUrl: savedCfg.endpoint,
        googleCalendarToken: parsed.data.googleCalendarToken ?? null,
        signal: abortController.signal,
      });

      await logActivity({
        organizationId: orgId,
        userId,
        action: 'ai.employee_turn',
        entityType: 'ai_conversation',
        entityId: String(result.conversationId),
        summary: `AI Employee (${result.model}, ${result.orchestrationMode}) -> ${result.status} (${result.toolExecutions.length} tool actions)`,
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'AI Employee request failed.';
      if (message.includes('not found')) {
        res.status(404).json({ error: message });
        return;
      }
      if (message.includes('permission')) {
        res.status(403).json({ error: message });
        return;
      }
      console.error('AI Employee chat error:', err);
      res.status(500).json({ error: message });
    } finally {
      if (taskKey) {
        activeTaskAbortControllers.delete(taskKey);
      }
    }
  },
);

router.post(
  '/tasks/:taskId/cancel',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const taskId = String(req.params['taskId'] || '').trim();
    if (!taskId) {
      res.status(400).json({ error: 'Task ID is required.' });
      return;
    }

    const taskKey = `${req.activeOrg!.id}:${req.authUser!.id}:${taskId}`;
    const controller = activeTaskAbortControllers.get(taskKey);
    if (controller) {
      controller.abort();
      activeTaskAbortControllers.delete(taskKey);
    }

    res.json({ ok: true, cancelled: Boolean(controller) });
  },
);

router.post(
  '/approvals/:executionId/decision',
  requireAuth,
  requireOrganization,
  requireModuleAccess('ai_assistant', 'write'),
  async (req: AuthRequest, res) => {
    const executionId = Number(req.params['executionId']);
    if (!Number.isInteger(executionId) || executionId <= 0) {
      res.status(400).json({ error: 'Invalid approval execution ID.' });
      return;
    }

    const parsed = approvalDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid decision payload.' });
      return;
    }

    try {
      const result = await handleApprovalDecision({
        executionId,
        orgId: req.activeOrg!.id,
        orgName: req.activeOrg!.name,
        orgStatus: req.activeOrg!.status,
        userId: req.authUser!.id,
        effectivePermissions: req.effectivePermissions!,
        decision: parsed.data.decision,
        googleCalendarToken: parsed.data.googleCalendarToken ?? null,
      });

      await logActivity({
        organizationId: req.activeOrg!.id,
        userId: req.authUser!.id,
        action: `ai.approval_${parsed.data.decision}`,
        entityType: 'ai_tool_execution',
        entityId: String(executionId),
        summary: `AI Employee action #${executionId} (${result.execution.toolName}) ${parsed.data.decision}d`,
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Approval decision failed.';
      if (message.includes('not found')) {
        res.status(404).json({ error: message });
        return;
      }
      if (message.includes('already processed')) {
        res.status(400).json({ error: message });
        return;
      }
      if (message.includes('Permission denied')) {
        res.status(403).json({ error: message });
        return;
      }
      console.error('Approval decision error:', err);
      res.status(500).json({ error: message });
    }
  },
);

export default router;


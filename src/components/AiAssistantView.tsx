import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Bot,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  FileBarChart2,
  Globe,
  HelpCircle,
  Layers,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  Terminal,
  Trash2,
  Users,
  Workflow,
  XCircle,
} from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import { getGoogleCalendarAccessToken } from '../lib/google-calendar';
import { canManageIntegrations } from '../lib/permissions';
import type { NavSectionId, OrganizationSummary } from '../types/os';

type TaskType =
  | 'AUTONOMOUS_OPERATOR'
  | 'OUTREACH_EMAIL'
  | 'GBP_AUDIT_SUMMARY'
  | 'REVIEW_REPLY'
  | 'LANDING_COPY'
  | 'SOCIAL_POST'
  | 'AGENCY_CHAT';

interface PlanStepItem {
  id: string;
  title: string;
  toolName: string;
  status:
    | 'pending'
    | 'running'
    | 'completed'
    | 'awaiting_approval'
    | 'failed'
    | 'rejected'
    | 'skipped';
  summary?: string;
}

interface AiConversationRecord {
  id: number;
  organizationId: number;
  userId: number | null;
  businessId: number | null;
  title: string;
  model: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

interface AiMessageRecord {
  id: number;
  conversationId: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoning: string;
  planJson: PlanStepItem[];
  status: 'COMPLETED' | 'AWAITING_APPROVAL' | 'NEEDS_INFO' | 'FAILED' | 'CANCELLED';
  model: string;
  durationMs: number;
  createdAt: string;
}

interface AiToolExecutionRecord {
  id: number;
  conversationId: number;
  messageId: number | null;
  toolName: string;
  argumentsJson: Record<string, unknown>;
  requiresApproval: boolean;
  approvalStatus: 'AUTO' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXECUTED' | 'FAILED';
  approvalSummary: string;
  resultJson: {
    summary?: string;
    data?: Record<string, unknown>;
    navigationTarget?: {
      section: string;
      label: string;
      url?: string;
    } | null;
  };
  error: string;
  durationMs: number;
  executedAt: string | null;
  createdAt: string;
}

interface AuthorizedToolMeta {
  name: string;
  description: string;
  category: string;
  requiredModule: string;
  requiredLevel: 'read' | 'write';
  requiresApproval: boolean;
}

interface OllamaStatusPayload {
  status: {
    reachable: boolean;
    baseUrl: string;
    defaultModel: string;
    selectedModel: string;
    installedModels: string[];
    modelReady: boolean;
    error: string;
  };
  businesses: Array<{
    id: number;
    name: string;
    industry: string;
    city: string;
    state: string;
  }>;
  runs: Array<{
    id: number;
    businessId: number | null;
    taskType: TaskType;
    prompt: string;
    responseText: string;
    provider: string;
    model: string;
    status: string;
    durationMs: number;
    createdAt: string;
  }>;
}

const EMPLOYEE_QUICK_PROMPTS: Array<{
  id: string;
  icon: typeof Globe;
  category: string;
  label: string;
  prompt: string;
}> = [
  {
    id: 'emp-website',
    icon: Globe,
    category: 'Websites',
    label: 'Draft Roofing Landing Page',
    prompt:
      'Create a lead-generation landing page draft for my roofing client with a free inspection headline, service bullets, and lead quote form.',
  },
  {
    id: 'emp-availability',
    icon: Calendar,
    category: 'Calendar',
    label: 'Check Tomorrow Availability',
    prompt: 'Show available appointment times for tomorrow.',
  },
  {
    id: 'emp-book',
    icon: Clock,
    category: 'Appointments',
    label: 'Book Discovery Call',
    prompt: 'Book a 30-minute discovery call with Sarah Jenkins tomorrow at 2:00 PM.',
  },
  {
    id: 'emp-crm',
    icon: Users,
    category: 'CRM & Pipeline',
    label: 'Uncontacted Leads & Pipeline',
    prompt: 'Show leads that have not been contacted and summarize our sales pipeline.',
  },
  {
    id: 'emp-followup',
    icon: MessageSquare,
    category: 'Conversations',
    label: 'Prepare SMS Follow-Up',
    prompt: 'Prepare an SMS follow-up to Sarah Jenkins checking in on her estimate request.',
  },
  {
    id: 'emp-workflow',
    icon: Workflow,
    category: 'Automations',
    label: 'Build Reminder Workflow',
    prompt: 'Build an appointment reminder automation workflow for new bookings.',
  },
  {
    id: 'emp-reviews',
    icon: Star,
    category: 'Reputation',
    label: 'Find Unanswered Reviews',
    prompt: 'Find unanswered reviews and summarize our reputation performance.',
  },
  {
    id: 'emp-report',
    icon: FileBarChart2,
    category: 'Reporting',
    label: 'Monthly Performance Report',
    prompt: 'Generate a 30-day client performance report for this workspace.',
  },
];

const COPY_PRESETS: Array<{
  key: TaskType;
  label: string;
  placeholder: string;
}> = [
  {
    key: 'OUTREACH_EMAIL',
    label: 'Cold Outreach Email',
    placeholder:
      'Write a personalized outreach email pointing out 2 missing GBP optimizations and offering a free 5-minute video audit.',
  },
  {
    key: 'GBP_AUDIT_SUMMARY',
    label: 'GBP Audit Summary',
    placeholder:
      'Summarize why improving photo count, review velocity, and service areas helps this business rank in the local 3-pack.',
  },
  {
    key: 'REVIEW_REPLY',
    label: 'Customer Review Reply',
    placeholder:
      'Draft a professional owner response to a 4-star customer review praising the technician but mentioning a 30-minute arrival delay.',
  },
  {
    key: 'LANDING_COPY',
    label: 'Landing Page Copy',
    placeholder:
      'Write a hero headline, subheadline, and 3 trust bullets for an emergency service landing page.',
  },
  {
    key: 'SOCIAL_POST',
    label: 'GBP / Social Post',
    placeholder:
      'Write a seasonal Google Business Profile update promoting a pre-season inspection special with a strong local CTA.',
  },
  {
    key: 'AGENCY_CHAT',
    label: 'Agency Advisor',
    placeholder:
      'Ask Qwen 3:4b for prospect discovery angles, SOP checklists, or service pricing positioning...',
  },
];

interface AiAssistantViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  onNavigate?: (section: NavSectionId) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function AiAssistantView({
  activeOrg,
  activeRole,
  onNavigate,
  onNotify,
}: AiAssistantViewProps) {
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<OllamaStatusPayload | null>(null);
  const [authorizedTools, setAuthorizedTools] = useState<AuthorizedToolMeta[]>([]);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);

  // Main tabs: 'employee' (Multi-Turn AI Employee) vs 'copy' (Copywriting & Audit Studio)
  const [activeTab, setActiveTab] = useState<'employee' | 'copy'>('employee');

  // Multi-Turn AI Employee state
  const [conversations, setConversations] = useState<AiConversationRecord[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AiMessageRecord[]>([]);
  const [executions, setExecutions] = useState<AiToolExecutionRecord[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);

  const [promptInput, setPromptInput] = useState('');
  const [sendingTurn, setSendingTurn] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [decidingExecId, setDecidingExecId] = useState<number | null>(null);
  const clientAbortRef = useRef<AbortController | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  // Shared context & model state
  const [businessId, setBusinessId] = useState<string>('');
  const [modelName, setModelName] = useState<string>('qwen3:4b');

  // Copy Studio state
  const [taskType, setTaskType] = useState<TaskType>('OUTREACH_EMAIL');
  const [tone, setTone] = useState<string>('Professional & Direct');
  const [copyPrompt, setCopyPrompt] = useState<string>(COPY_PRESETS[0].placeholder);
  const [generating, setGenerating] = useState(false);
  const [latestOutput, setLatestOutput] = useState<string>('');
  const [latestReasoning, setLatestReasoning] = useState<string>('');
  const [latestError, setLatestError] = useState<string>('');

  // Endpoint & Model Config Panel
  const [configOpen, setConfigOpen] = useState(false);
  const [endpointInput, setEndpointInput] = useState('http://127.0.0.1:11434');
  const [configModelInput, setConfigModelInput] = useState('qwen3:4b');
  const [savingConfig, setSavingConfig] = useState(false);

  const canConfigure = canManageIntegrations(activeRole);

  const loadStatusAndTools = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, toolsRes, convRes] = await Promise.all([
        apiRequest<OllamaStatusPayload>('/api/ai/status'),
        apiRequest<{ tools: AuthorizedToolMeta[] }>('/api/ai/tools'),
        apiRequest<{ conversations: AiConversationRecord[] }>('/api/ai/conversations'),
      ]);
      setPayload(statusRes);
      setAuthorizedTools(toolsRes.tools);
      setConversations(convRes.conversations);
      setEndpointInput(statusRes.status.baseUrl || 'http://127.0.0.1:11434');
      const preferred =
        statusRes.status.selectedModel || statusRes.status.defaultModel || 'qwen3:4b';
      setModelName(preferred);
      setConfigModelInput(preferred);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load AI Employee.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  const loadConversationDetail = useCallback(
    async (convId: number) => {
      setLoadingThread(true);
      try {
        const res = await apiRequest<{
          conversation: AiConversationRecord;
          messages: AiMessageRecord[];
          executions: AiToolExecutionRecord[];
        }>(`/api/ai/conversations/${convId}`);
        setActiveConversationId(res.conversation.id);
        setMessages(res.messages);
        setExecutions(res.executions);
        if (res.conversation.businessId) {
          setBusinessId(String(res.conversation.businessId));
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to load conversation.', 'error');
      } finally {
        setLoadingThread(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    setActiveConversationId(null);
    setMessages([]);
    setExecutions([]);
    setBusinessId('');
    loadStatusAndTools();
  }, [activeOrg.id, loadStatusAndTools]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, executions.length]);

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const res = await apiRequest<{ status: OllamaStatusPayload['status'] }>('/api/ai/config', {
        method: 'POST',
        body: JSON.stringify({
          endpoint: endpointInput.trim(),
          model: configModelInput.trim() || 'qwen3:4b',
        }),
      });
      setConfigOpen(false);
      onNotify(
        res.status.reachable
          ? `Connected to Ollama (${res.status.baseUrl}) with model ${res.status.selectedModel}.`
          : `Saved Ollama model (${res.status.selectedModel}); server currently offline.`,
        res.status.reachable ? 'success' : 'error',
      );
      await loadStatusAndTools();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid Ollama settings.', 'error');
    } finally {
      setSavingConfig(false);
    }
  }

  function startNewConversation() {
    setActiveConversationId(null);
    setMessages([]);
    setExecutions([]);
    setLatestError('');
  }

  async function handleDeleteConversation(convId: number) {
    try {
      await apiRequest(`/api/ai/conversations/${convId}`, { method: 'DELETE' });
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (activeConversationId === convId) {
        startNewConversation();
      }
      onNotify('Conversation deleted.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete conversation.', 'error');
    }
  }

  async function sendEmployeePrompt(overridePrompt?: string) {
    const text = (overridePrompt ?? promptInput).trim();
    if (!text || sendingTurn) return;

    const generatedTaskId = `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const abortCtrl = new AbortController();
    clientAbortRef.current = abortCtrl;
    setActiveTaskId(generatedTaskId);
    setSendingTurn(true);
    setLatestError('');

    // Optimistic local user bubble
    const tempUserMsg: AiMessageRecord = {
      id: -Date.now(),
      conversationId: activeConversationId || 0,
      role: 'user',
      content: text,
      reasoning: '',
      planJson: [],
      status: 'COMPLETED',
      model: modelName,
      durationMs: 0,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);
    if (!overridePrompt) setPromptInput('');

    try {
      const result = await apiRequest<{
        conversationId: number;
        messageId: number;
        status: AiMessageRecord['status'];
        content: string;
      }>('/api/ai/chat', {
        method: 'POST',
        signal: abortCtrl.signal,
        body: JSON.stringify({
          conversationId: activeConversationId,
          prompt: text,
          businessId: businessId ? Number(businessId) : null,
          model: modelName,
          taskId: generatedTaskId,
          googleCalendarToken: getGoogleCalendarAccessToken(),
        }),
      });

      await loadConversationDetail(result.conversationId);
      const convRes = await apiRequest<{ conversations: AiConversationRecord[] }>(
        '/api/ai/conversations',
      );
      setConversations(convRes.conversations);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        onNotify('Task cancelled.', 'error');
      } else {
        const msg = err instanceof Error ? err.message : 'AI Employee request failed.';
        setLatestError(msg);
        onNotify(msg, 'error');
      }
      if (activeConversationId) {
        await loadConversationDetail(activeConversationId);
      }
    } finally {
      clientAbortRef.current = null;
      setActiveTaskId(null);
      setSendingTurn(false);
    }
  }

  function handleComposerSubmit(e: FormEvent) {
    e.preventDefault();
    sendEmployeePrompt();
  }

  function handleComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendEmployeePrompt();
    }
  }

  async function handleCancelActiveTask() {
    const taskId = activeTaskId;
    if (clientAbortRef.current) {
      clientAbortRef.current.abort();
    }
    if (taskId) {
      try {
        await apiRequest(`/api/ai/tasks/${encodeURIComponent(taskId)}/cancel`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
      } catch {
        // Already aborted client-side
      }
    }
    setSendingTurn(false);
    setActiveTaskId(null);
  }

  async function handleApprovalDecision(executionId: number, decision: 'approve' | 'reject') {
    setDecidingExecId(executionId);
    try {
      await apiRequest(`/api/ai/approvals/${executionId}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          googleCalendarToken: getGoogleCalendarAccessToken(),
        }),
      });
      onNotify(
        decision === 'approve'
          ? 'Action approved and executed.'
          : 'Action rejected and cancelled.',
        decision === 'approve' ? 'success' : 'error',
      );
      if (activeConversationId) {
        await loadConversationDetail(activeConversationId);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Approval decision failed.', 'error');
    } finally {
      setDecidingExecId(null);
    }
  }

  async function handleGenerateCopy(e: FormEvent) {
    e.preventDefault();
    if (!copyPrompt.trim()) return;
    setGenerating(true);
    setLatestError('');
    setLatestReasoning('');

    try {
      const res = await apiRequest<{
        run: OllamaStatusPayload['runs'][number];
        reasoning?: string;
      }>('/api/ai/generate', {
        method: 'POST',
        body: JSON.stringify({
          taskType,
          businessId: businessId ? Number(businessId) : null,
          model: modelName,
          tone,
          prompt: copyPrompt.trim(),
        }),
      });
      setLatestOutput(res.run.responseText);
      setLatestReasoning(res.reasoning || '');
      onNotify(`Generated draft with Ollama (${res.run.model}).`);
      await loadStatusAndTools();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ollama generation failed.';
      setLatestError(msg);
      onNotify(msg, 'error');
      await loadStatusAndTools();
    } finally {
      setGenerating(false);
    }
  }

  async function handleDeleteRun(id: number) {
    try {
      await apiRequest(`/api/ai/runs/${id}`, { method: 'DELETE' });
      await loadStatusAndTools();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete history entry.', 'error');
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      onNotify('Copied to clipboard.');
    } catch {
      onNotify('Clipboard copy failed.', 'error');
    }
  }

  const status = payload?.status;
  const availableModels =
    status && status.installedModels.length > 0
      ? Array.from(new Set([modelName, 'qwen3:4b', ...status.installedModels]))
      : Array.from(new Set([modelName, 'qwen3:4b']));

  const isSubAccount = activeOrg.accountType === 'SUB_ACCOUNT';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-100 text-blue-800">
              <Bot className="w-3 h-3" />
              AI Employee
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700">
              {isSubAccount ? `Sub-Account: ${activeOrg.name}` : `Agency: ${activeOrg.name}`}
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono bg-slate-100 text-slate-700">
              Ollama: {modelName}
            </span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-1">
            LocalGrowth OS — AI Employee
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Execute real tasks across Websites, Calendar, CRM, Conversations, Automations,
            Reputation, and Reporting with approval safety gates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setToolsDrawerOpen((v) => !v)}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>{authorizedTools.length} Authorized Tools</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${toolsDrawerOpen ? 'rotate-180' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={loadStatusAndTools}
            disabled={loading}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Check Ollama
          </button>
          {canConfigure && (
            <button
              type="button"
              onClick={() => setConfigOpen((v) => !v)}
              className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Ollama Settings
            </button>
          )}
        </div>
      </div>

      {/* Authorized Tools Drawer */}
      {toolsDrawerOpen && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xs font-semibold text-slate-900">
                Active Capabilities for {activeOrg.name} ({activeRole})
              </h2>
              <p className="text-[11px] text-slate-500">
                Scoped strictly by workspace module toggles, account status ({activeOrg.status}),
                and role permissions. External actions always pause for explicit approval.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
            {authorizedTools.map((tool) => (
              <div
                key={tool.name}
                className="border border-slate-200 rounded-lg p-2.5 text-xs bg-slate-50/50"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-slate-900 text-[11px]">
                    {tool.name}
                  </span>
                  {tool.requiresApproval && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold shrink-0">
                      Approval Gate
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">{tool.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Ollama Status Banner */}
      {status && (
        <div
          className={`border rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 ${
            status.reachable && status.modelReady
              ? 'bg-emerald-50 border-emerald-200'
              : 'bg-amber-50 border-amber-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {status.reachable && status.modelReady ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
            )}
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-slate-900">
                {status.reachable && status.modelReady
                  ? `Ollama Connected (${status.baseUrl}) — Local model "${modelName}" ready`
                  : status.reachable
                    ? `Ollama Running at ${status.baseUrl} — Run "ollama pull ${modelName}" to enable local LLM reasoning (structured orchestration fallback active)`
                    : `Ollama Offline at ${status.baseUrl} — Fallback task orchestration active for database tools`}
              </div>
              {status.error && <div className="text-slate-700">{status.error}</div>}
              {!status.reachable && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-mono text-slate-800">
                  <Terminal className="w-3.5 h-3.5 text-slate-600" />
                  <span className="bg-white border border-amber-200 rounded px-2 py-0.5">
                    ollama pull qwen3:4b
                  </span>
                  <span className="bg-white border border-amber-200 rounded px-2 py-0.5">
                    ollama serve
                  </span>
                </div>
              )}
            </div>
          </div>
          <div className="text-[11px] text-slate-600 font-mono shrink-0">
            Provider: OLLAMA • Default: {status.selectedModel || status.defaultModel}
          </div>
        </div>
      )}

      {/* Ollama Endpoint & Model Config Panel */}
      {configOpen && canConfigure && (
        <form
          onSubmit={handleSaveConfig}
          className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4 items-end shadow-sm"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Ollama Server URL
            </label>
            <input
              type="url"
              required
              value={endpointInput}
              onChange={(e) => setEndpointInput(e.target.value)}
              placeholder="http://127.0.0.1:11434"
              className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Ollama Model Tag (Recommended: qwen3:4b)
            </label>
            <input
              type="text"
              required
              value={configModelInput}
              onChange={(e) => setConfigModelInput(e.target.value)}
              placeholder="qwen3:4b"
              className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-800"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={savingConfig}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {savingConfig ? 'Testing...' : 'Save & Test Connection'}
            </button>
            <button
              type="button"
              onClick={() => setConfigOpen(false)}
              className="h-9 px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Mode Navigation Tabs */}
      <div className="flex items-center gap-4 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('employee')}
          className={`pb-2 text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
            activeTab === 'employee'
              ? 'text-blue-600 border-b-2 border-blue-600 -mb-2'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sparkles className="w-4 h-4 text-blue-600" />
          AI Employee Assistant
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('copy')}
          className={`pb-2 text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
            activeTab === 'copy'
              ? 'text-blue-600 border-b-2 border-blue-600 -mb-2'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Layers className="w-4 h-4 text-slate-500" />
          Copywriting & Audit Studio
        </button>
      </div>

      {activeTab === 'employee' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Sidebar: Multi-Turn Conversation History */}
          <aside className="lg:col-span-3 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            <div className="p-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">Task Conversations</span>
              <button
                type="button"
                onClick={startNewConversation}
                className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                New Task
              </button>
            </div>

            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {conversations.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-500">
                  Start a new conversation to delegate multi-step tasks to your AI Employee.
                </div>
              ) : (
                conversations.map((conv) => {
                  const isActive = activeConversationId === conv.id;
                  return (
                    <div
                      key={conv.id}
                      className={`p-3 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                        isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                      onClick={() => loadConversationDetail(conv.id)}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-xs font-medium truncate ${
                            isActive ? 'text-blue-900' : 'text-slate-800'
                          }`}
                        >
                          {conv.title}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1 flex items-center gap-2">
                          <span className="font-mono">{conv.model}</span>
                          <span>•</span>
                          <span>{new Date(conv.updatedAt).toLocaleDateString()}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Delete conversation"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteConversation(conv.id);
                        }}
                        className="text-slate-400 hover:text-red-600 p-0.5 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* Main Conversation & Execution Workspace */}
          <section className="lg:col-span-9 bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col min-h-[640px]">
            {/* Context Bar */}
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Client business context"
                  value={businessId}
                  onChange={(e) => setBusinessId(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
                >
                  <option value="">Workspace Context: {activeOrg.name}</option>
                  {payload?.businesses.map((b) => (
                    <option key={b.id} value={String(b.id)}>
                      Client: {b.name} ({b.industry})
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Ollama model selector"
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-800"
                >
                  {availableModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <span className="text-[11px] text-slate-500">
                Approval gates active for publishing, bookings, outbound messages & billing
              </span>
            </div>

            {/* Conversation Feed */}
            <div className="flex-1 p-5 space-y-5 overflow-y-auto max-h-[540px]">
              {loadingThread ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  Loading conversation history...
                </div>
              ) : messages.length === 0 ? (
                <div className="space-y-5 py-2">
                  <div className="text-center max-w-xl mx-auto space-y-1.5">
                    <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center mx-auto">
                      <Bot className="w-5 h-5" />
                    </div>
                    <h2 className="text-sm font-bold text-slate-900">
                      What would you like your AI Employee to handle?
                    </h2>
                    <p className="text-xs text-slate-600">
                      Ask in plain English or pick a workflow below. I inspect real CRM, Calendar,
                      Reputation, and Automation records and ask for your approval before going
                      live.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {EMPLOYEE_QUICK_PROMPTS.map((chip) => {
                      const Icon = chip.icon;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setPromptInput(chip.prompt)}
                          className="text-left p-3 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 transition-all flex items-start gap-3 group"
                        >
                          <div className="p-2 rounded-lg bg-slate-100 group-hover:bg-blue-100 text-slate-700 group-hover:text-blue-700 shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                              {chip.category}
                            </div>
                            <div className="text-xs font-semibold text-slate-900 mt-0.5">
                              {chip.label}
                            </div>
                            <div className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                              {chip.prompt}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                messages.map((msg, msgIdx) => {
                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-2xl rounded-2xl rounded-br-sm bg-slate-900 text-white px-4 py-2.5 text-xs leading-relaxed shadow-2xs">
                          <div className="whitespace-pre-wrap">{msg.content}</div>
                        </div>
                      </div>
                    );
                  }

                  const msgExecutions = executions.filter((ex) => ex.messageId === msg.id);
                  const canRetry =
                    (msg.status === 'FAILED' || msg.status === 'CANCELLED') && msgIdx > 0;
                  const prevUserPrompt = canRetry ? messages[msgIdx - 1]?.content : '';

                  return (
                    <div key={msg.id} className="flex justify-start">
                      <div className="w-full max-w-3xl border border-slate-200 rounded-2xl rounded-bl-sm bg-slate-50/50 overflow-hidden">
                        {/* Assistant Message Header */}
                        <div className="px-4 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <Bot className="w-3.5 h-3.5 text-blue-600" />
                            <span className="text-xs font-semibold text-slate-900">
                              AI Employee
                            </span>
                            {msg.status === 'AWAITING_APPROVAL' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                                <Clock className="w-3 h-3" />
                                Approval Required
                              </span>
                            )}
                            {msg.status === 'NEEDS_INFO' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-semibold">
                                <HelpCircle className="w-3 h-3" />
                                Needs Details
                              </span>
                            )}
                            {msg.status === 'COMPLETED' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                Completed
                              </span>
                            )}
                            {msg.status === 'CANCELLED' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold">
                                <Ban className="w-3 h-3" />
                                Cancelled
                              </span>
                            )}
                            {msg.status === 'FAILED' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 text-red-800 text-[10px] font-semibold">
                                <XCircle className="w-3 h-3" />
                                Failed
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 text-[11px] text-slate-500">
                            <span className="font-mono">
                              {msg.model}
                              {msg.durationMs > 0 ? ` · ${msg.durationMs}ms` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(msg.content)}
                              className="text-slate-500 hover:text-blue-600 inline-flex items-center gap-1"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="p-4 space-y-3">
                          {/* Assistant Copy */}
                          <div className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                            {msg.content}
                          </div>

                          {/* Retry Button on Cancelled/Failed */}
                          {canRetry && prevUserPrompt && (
                            <button
                              type="button"
                              onClick={() => sendEmployeePrompt(prevUserPrompt)}
                              disabled={sendingTurn}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Retry Request
                            </button>
                          )}

                          {/* Plan Checklist */}
                          {msg.planJson && msg.planJson.length > 0 && (
                            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                Execution Plan
                              </div>
                              <div className="space-y-1.5">
                                {msg.planJson.map((step) => (
                                  <div
                                    key={step.id}
                                    className="flex items-start gap-2 text-xs text-slate-700"
                                  >
                                    {step.status === 'completed' ? (
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                    ) : step.status === 'awaiting_approval' ? (
                                      <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                                    ) : step.status === 'failed' || step.status === 'rejected' ? (
                                      <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                                    ) : (
                                      <CheckSquare className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="font-medium text-slate-900">
                                        {step.title}
                                      </div>
                                      {step.summary && (
                                        <div className="text-[11px] text-slate-500">
                                          {step.summary}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Tool Executions & Approval Gates */}
                          {msgExecutions.map((exec) => {
                            const isPendingApproval =
                              exec.requiresApproval && exec.approvalStatus === 'PENDING';
                            const navTarget = exec.resultJson?.navigationTarget;
                            const resultData = exec.resultJson?.data || {};
                            const publicUrl =
                              typeof resultData['publicUrl'] === 'string'
                                ? resultData['publicUrl']
                                : null;

                            if (isPendingApproval) {
                              return (
                                <div
                                  key={exec.id}
                                  className="border-2 border-amber-300 bg-amber-50 rounded-xl p-4 space-y-3"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <div className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                                        Human Approval Required ({exec.toolName})
                                      </div>
                                      <div className="text-xs font-semibold text-slate-900 mt-1">
                                        {exec.approvalSummary}
                                      </div>
                                    </div>
                                  </div>

                                  <pre className="text-[11px] font-mono bg-white border border-amber-200 rounded-lg p-2.5 text-slate-700 overflow-x-auto">
                                    {JSON.stringify(exec.argumentsJson, null, 2)}
                                  </pre>

                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={decidingExecId === exec.id}
                                      onClick={() => handleApprovalDecision(exec.id, 'approve')}
                                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                                    >
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      {decidingExecId === exec.id
                                        ? 'Executing...'
                                        : 'Approve & Execute'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={decidingExecId === exec.id}
                                      onClick={() => handleApprovalDecision(exec.id, 'reject')}
                                      className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
                                    >
                                      <XCircle className="w-3.5 h-3.5" />
                                      Reject
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <div
                                key={exec.id}
                                className={`border rounded-xl p-3 text-xs space-y-2 ${
                                  exec.approvalStatus === 'EXECUTED'
                                    ? 'bg-emerald-50/70 border-emerald-200'
                                    : exec.approvalStatus === 'REJECTED'
                                      ? 'bg-slate-100 border-slate-200'
                                      : 'bg-red-50 border-red-200'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-mono text-[11px] font-semibold text-slate-800">
                                    {exec.toolName} · {exec.approvalStatus}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {publicUrl && (
                                      <a
                                        href={publicUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="text-[11px] font-medium text-blue-700 hover:underline inline-flex items-center gap-1"
                                      >
                                        Open Page
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                    {navTarget && onNavigate && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onNavigate(navTarget.section as NavSectionId)
                                        }
                                        className="px-2.5 py-1 rounded-md bg-white border border-slate-300 hover:bg-slate-50 text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1"
                                      >
                                        {navTarget.label}
                                        <ArrowRight className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {(exec.resultJson?.summary || exec.error) && (
                                  <div className="text-slate-700">
                                    {exec.error || exec.resultJson?.summary}
                                  </div>
                                )}
                              </div>
                            );
                          })}

                          {msg.reasoning && (
                            <details className="border border-slate-200 rounded-lg bg-white px-3 py-2 text-[11px] text-slate-600">
                              <summary className="cursor-pointer font-medium text-slate-700">
                                View Model Reasoning Trace
                              </summary>
                              <pre className="mt-2 whitespace-pre-wrap font-mono">
                                {msg.reasoning}
                              </pre>
                            </details>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={feedEndRef} />
            </div>

            {latestError && (
              <div className="mx-5 mb-2 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2 text-xs text-red-800">
                {latestError}
              </div>
            )}

            {/* Composer Bar */}
            <form
              onSubmit={handleComposerSubmit}
              className="p-4 border-t border-slate-200 bg-slate-50/70 space-y-2.5"
            >
              <textarea
                rows={3}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="Ask your AI Employee to build a landing page draft, check calendar availability, look up leads, prepare follow-ups, build workflows, or summarize reviews..."
                className="w-full p-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 leading-relaxed focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <span className="text-[11px] text-slate-500">
                  Press Enter to send · Shift+Enter for new line
                </span>
                <div className="flex items-center gap-2">
                  {sendingTurn && (
                    <button
                      type="button"
                      onClick={handleCancelActiveTask}
                      className="h-9 px-3.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      Stop Task
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={sendingTurn || !promptInput.trim()}
                    className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingTurn ? 'Working...' : 'Send to AI Employee'}
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      ) : (
        /* Mode 2: Copywriting & Audit Studio + Recent AI Runs Log */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-5 shadow-sm">
            <div className="flex flex-wrap gap-2">
              {COPY_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => {
                    setTaskType(preset.key);
                    setCopyPrompt(preset.placeholder);
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    taskType === preset.key
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleGenerateCopy} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client Context
                  </label>
                  <select
                    value={businessId}
                    onChange={(e) => setBusinessId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="">General Agency Context</option>
                    {payload?.businesses.map((b) => (
                      <option key={b.id} value={String(b.id)}>
                        {b.name} ({b.industry})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ollama Model
                  </label>
                  <select
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono text-slate-800"
                  >
                    {availableModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tone</label>
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="Professional & Direct">Professional & Direct</option>
                    <option value="Warm & Neighborly">Warm & Neighborly</option>
                    <option value="Executive Audit Report">Executive Audit Report</option>
                    <option value="High-Urgency Local Offer">High-Urgency Local Offer</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Prompt</label>
                <textarea
                  rows={4}
                  required
                  minLength={4}
                  value={copyPrompt}
                  onChange={(e) => setCopyPrompt(e.target.value)}
                  className="w-full p-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="text-[11px] text-slate-500">
                  Runs locally against Ollama ({modelName}) — zero external AI fees.
                </div>
                <button
                  type="submit"
                  disabled={generating}
                  className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  {generating ? `Running ${modelName}...` : `Generate with ${modelName}`}
                </button>
              </div>
            </form>

            {latestError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3.5 text-xs text-red-800">
                {latestError}
              </div>
            )}

            {latestOutput && (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">Generated Copy</span>
                  <button
                    type="button"
                    onClick={() => copyText(latestOutput)}
                    className="text-xs text-blue-700 hover:text-blue-800 font-medium inline-flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy
                  </button>
                </div>
                <div className="p-4 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {latestOutput}
                </div>
                {latestReasoning && (
                  <details className="border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-[11px] text-slate-600">
                    <summary className="cursor-pointer font-medium text-slate-700">
                      View Model Reasoning Trace
                    </summary>
                    <pre className="mt-2 whitespace-pre-wrap font-mono">{latestReasoning}</pre>
                  </details>
                )}
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col shadow-sm">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-blue-600" />
                <h2 className="text-sm font-semibold text-slate-900">Copy Studio History</h2>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                {payload?.runs.length || 0} runs
              </span>
            </div>

            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {!payload || payload.runs.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 space-y-1">
                  <p>No copy generations logged yet.</p>
                </div>
              ) : (
                payload.runs.map((run) => (
                  <div key={run.id} className="p-4 space-y-1.5 hover:bg-slate-50 transition-colors">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-slate-800">
                        {run.taskType.replace(/_/g, ' ')}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteRun(run.id)}
                        aria-label="Delete AI history item"
                        className="text-slate-400 hover:text-red-600 p-0.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="text-xs font-medium text-slate-700 line-clamp-2">
                      {run.prompt}
                    </div>
                    <div
                      className={`text-[11px] line-clamp-3 ${
                        run.status === 'SUCCEEDED' ? 'text-slate-600' : 'text-amber-700'
                      }`}
                    >
                      {run.responseText}
                    </div>
                    <div className="flex items-center justify-between pt-1 text-[10px] text-slate-400 tabular-nums">
                      <span>
                        {run.model} • {run.durationMs}ms
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Copy,
  Edit3,
  History,
  Info,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Webhook,
  Workflow,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { OrganizationSummary } from '../types/os';

type TriggerType =
  | 'CONTACT_CREATED'
  | 'CONTACT_STATUS_CHANGED'
  | 'DEAL_STAGE_CHANGED'
  | 'DEAL_WON'
  | 'APPOINTMENT_BOOKED'
  | 'INBOUND_WEBHOOK'
  | 'MANUAL';

type StepType =
  | 'CREATE_TASK'
  | 'ADD_CONTACT_TAG'
  | 'UPDATE_CONTACT_STATUS'
  | 'CREATE_NOTIFICATION'
  | 'LOG_CONVERSATION_NOTE'
  | 'SEND_EMAIL_DRYRUN'
  | 'CALL_WEBHOOK'
  | 'DELAY';

interface WorkflowStepRow {
  id?: number;
  position?: number;
  stepType: StepType;
  config: Record<string, string | number | boolean>;
}

interface WorkflowRow {
  id: number;
  name: string;
  description: string;
  triggerType: TriggerType;
  triggerConfig: Record<string, string>;
  isActive: boolean;
  runCount: number;
  lastRunAt: string | null;
  steps: WorkflowStepRow[];
}

interface WorkflowRunRow {
  id: number;
  workflowId: number;
  workflowName: string;
  triggerEvent: string;
  status: string;
  stepResults: Array<{
    stepId: number;
    stepType: string;
    status: string;
    summary: string;
    executedAt: string;
  }>;
  errorMessage: string;
  executedAt: string;
}

interface WebhookRow {
  id: number;
  name: string;
  direction: 'OUTGOING' | 'INCOMING';
  url: string;
  eventType: string;
  secretPrefix: string;
  isActive: boolean;
  lastTriggeredAt: string | null;
  lastStatusCode: number | null;
  lastError: string;
  createdAt: string;
}

interface ContactOption {
  id: number;
  firstName: string;
  lastName: string;
  businessName: string;
}

interface AutomationViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const TRIGGER_LABELS: Record<TriggerType, string> = {
  CONTACT_CREATED: 'Contact Created',
  CONTACT_STATUS_CHANGED: 'Contact Status Changed',
  DEAL_STAGE_CHANGED: 'Deal Stage Changed',
  DEAL_WON: 'Deal Won',
  APPOINTMENT_BOOKED: 'Appointment Booked',
  INBOUND_WEBHOOK: 'Incoming Webhook Received',
  MANUAL: 'Manual Trigger Only',
};

const STEP_LABELS: Record<StepType, string> = {
  CREATE_TASK: 'Create Follow-Up Task',
  ADD_CONTACT_TAG: 'Add Tag to Contact',
  UPDATE_CONTACT_STATUS: 'Update Contact Status',
  CREATE_NOTIFICATION: 'Send Team Notification',
  LOG_CONVERSATION_NOTE: 'Log Internal Inbox Note',
  SEND_EMAIL_DRYRUN: 'Send / Queue Email',
  CALL_WEBHOOK: 'Call Outgoing Webhook',
  DELAY: 'Wait Delay Marker',
};

function defaultStepConfig(stepType: StepType): Record<string, string | number | boolean> {
  switch (stepType) {
    case 'CREATE_TASK':
      return { title: 'Follow up on GBP audit', priority: 'HIGH', dueInDays: 1 };
    case 'ADD_CONTACT_TAG':
      return { tag: 'Priority Lead' };
    case 'UPDATE_CONTACT_STATUS':
      return { status: 'QUALIFIED' };
    case 'CREATE_NOTIFICATION':
      return { title: 'Workflow Alert', body: 'A new automation trigger fired.' };
    case 'LOG_CONVERSATION_NOTE':
      return { subject: 'Automated Note', body: 'Logged automatically by workflow.' };
    case 'SEND_EMAIL_DRYRUN':
      return { subject: 'Quick follow-up', body: 'Hi, checking in on your Google Business Profile.' };
    case 'CALL_WEBHOOK':
      return { url: 'https://example.com/webhook' };
    case 'DELAY':
      return { minutes: 15 };
  }
}

export function AutomationView({ activeOrg, activeRole, onNotify }: AutomationViewProps) {
  const [tab, setTab] = useState<'workflows' | 'runs' | 'webhooks'>('workflows');
  const [loading, setLoading] = useState(true);

  const [workflows, setWorkflows] = useState<WorkflowRow[]>([]);
  const [runs, setRuns] = useState<WorkflowRunRow[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRow[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [n8nStatus, setN8nStatus] = useState<{
    configured: boolean;
    label: string;
    instructions: string;
  } | null>(null);

  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [savingWorkflow, setSavingWorkflow] = useState(false);
  const [wfForm, setWfForm] = useState({
    name: '',
    description: '',
    triggerType: 'CONTACT_CREATED' as TriggerType,
    targetFilter: '',
    isActive: true,
    steps: [{ stepType: 'CREATE_TASK' as StepType, config: defaultStepConfig('CREATE_TASK') }],
  });

  const [testModalWf, setTestModalWf] = useState<WorkflowRow | null>(null);
  const [testContactId, setTestContactId] = useState('');
  const [runningTest, setRunningTest] = useState(false);

  const [hookModalOpen, setHookModalOpen] = useState(false);
  const [savingHook, setSavingHook] = useState(false);
  const [hookForm, setHookForm] = useState({
    name: '',
    direction: 'OUTGOING' as 'OUTGOING' | 'INCOMING',
    url: '',
    eventType: 'contact.created',
  });
  const [oneTimeSecretBanner, setOneTimeSecretBanner] = useState<{
    name: string;
    secret: string;
    incomingUrl?: string;
  } | null>(null);

  const canManageWebhooks = ['OWNER', 'ADMIN', 'MANAGER'].includes(activeRole);

  const loadAutomation = useCallback(async () => {
    setLoading(true);
    try {
      const [autoRes, contactRes] = await Promise.all([
        apiRequest<{
          workflows: WorkflowRow[];
          runs: WorkflowRunRow[];
          webhooks: WebhookRow[];
          n8nStatus: { configured: boolean; label: string; instructions: string };
        }>('/api/automation'),
        apiRequest<{ contacts: ContactOption[] }>('/api/contacts?limit=100'),
      ]);
      setWorkflows(autoRes.workflows);
      setRuns(autoRes.runs);
      setWebhooks(autoRes.webhooks);
      setN8nStatus(autoRes.n8nStatus);
      setContacts(contactRes.contacts);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load automation.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadAutomation();
  }, [loadAutomation]);

  function openCreateWorkflow() {
    setEditingId(null);
    setWfForm({
      name: '',
      description: '',
      triggerType: 'CONTACT_CREATED',
      targetFilter: '',
      isActive: true,
      steps: [{ stepType: 'CREATE_TASK', config: defaultStepConfig('CREATE_TASK') }],
    });
    setBuilderOpen(true);
  }

  function openEditWorkflow(wf: WorkflowRow) {
    setEditingId(wf.id);
    setWfForm({
      name: wf.name,
      description: wf.description,
      triggerType: wf.triggerType,
      targetFilter:
        wf.triggerConfig['targetStatus'] || wf.triggerConfig['targetStageName'] || '',
      isActive: wf.isActive,
      steps:
        wf.steps.length > 0
          ? wf.steps.map((s) => ({ stepType: s.stepType, config: { ...s.config } }))
          : [{ stepType: 'CREATE_TASK', config: defaultStepConfig('CREATE_TASK') }],
    });
    setBuilderOpen(true);
  }

  async function handleSaveWorkflow(e: FormEvent) {
    e.preventDefault();
    setSavingWorkflow(true);
    const triggerConfig: Record<string, string> = {};
    if (wfForm.triggerType === 'CONTACT_STATUS_CHANGED' && wfForm.targetFilter.trim()) {
      triggerConfig['targetStatus'] = wfForm.targetFilter.trim();
    }
    if (wfForm.triggerType === 'DEAL_STAGE_CHANGED' && wfForm.targetFilter.trim()) {
      triggerConfig['targetStageName'] = wfForm.targetFilter.trim();
    }

    try {
      if (editingId) {
        await apiRequest(`/api/automation/workflows/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: wfForm.name,
            description: wfForm.description,
            triggerType: wfForm.triggerType,
            triggerConfig,
            isActive: wfForm.isActive,
            steps: wfForm.steps,
          }),
        });
        onNotify(`Updated workflow "${wfForm.name}".`);
      } else {
        await apiRequest('/api/automation/workflows', {
          method: 'POST',
          body: JSON.stringify({
            name: wfForm.name,
            description: wfForm.description,
            triggerType: wfForm.triggerType,
            triggerConfig,
            isActive: wfForm.isActive,
            steps: wfForm.steps,
          }),
        });
        onNotify(`Created workflow "${wfForm.name}".`);
      }
      setBuilderOpen(false);
      await loadAutomation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save workflow.', 'error');
    } finally {
      setSavingWorkflow(false);
    }
  }

  async function handleToggleWorkflow(wf: WorkflowRow) {
    try {
      await apiRequest(`/api/automation/workflows/${wf.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !wf.isActive }),
      });
      onNotify(`${wf.name} ${wf.isActive ? 'paused' : 'activated'}.`);
      await loadAutomation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not toggle workflow.', 'error');
    }
  }

  async function handleDeleteWorkflow(id: number) {
    try {
      await apiRequest(`/api/automation/workflows/${id}`, { method: 'DELETE' });
      onNotify('Deleted workflow.');
      await loadAutomation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete workflow.', 'error');
    }
  }

  async function handleSeedStarterWorkflows() {
    try {
      await apiRequest('/api/automation/workflows/seed-defaults', { method: 'POST' });
      onNotify('Loaded 3 starter local agency workflows.');
      await loadAutomation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load starter workflows.', 'error');
    }
  }

  async function handleRunTest(e: FormEvent) {
    e.preventDefault();
    if (!testModalWf) return;
    setRunningTest(true);
    try {
      const res = await apiRequest<{ run: WorkflowRunRow }>(
        `/api/automation/workflows/${testModalWf.id}/test`,
        {
          method: 'POST',
          body: JSON.stringify({
            contactId: testContactId ? Number(testContactId) : null,
          }),
        },
      );
      onNotify(`Executed "${testModalWf.name}" (${res.run.status}).`);
      setTestModalWf(null);
      setTab('runs');
      await loadAutomation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test run failed.', 'error');
    } finally {
      setRunningTest(false);
    }
  }

  async function handleCreateWebhook(e: FormEvent) {
    e.preventDefault();
    setSavingHook(true);
    try {
      const res = await apiRequest<{ webhook: WebhookRow; oneTimeSecret: string }>(
        '/api/automation/webhooks',
        {
          method: 'POST',
          body: JSON.stringify(hookForm),
        },
      );
      setOneTimeSecretBanner({
        name: res.webhook.name,
        secret: res.oneTimeSecret,
        incomingUrl:
          res.webhook.direction === 'INCOMING'
            ? `${window.location.origin}/api/automation/incoming/${res.webhook.id}`
            : undefined,
      });
      setHookModalOpen(false);
      setHookForm({ name: '', direction: 'OUTGOING', url: '', eventType: 'contact.created' });
      onNotify(`Created webhook "${res.webhook.name}".`);
      await loadAutomation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create webhook.', 'error');
    } finally {
      setSavingHook(false);
    }
  }

  async function handleTestWebhook(id: number) {
    try {
      const res = await apiRequest<{ ok: boolean; statusCode: number | null; error: string }>(
        `/api/automation/webhooks/${id}/test`,
        { method: 'POST' },
      );
      if (res.ok) {
        onNotify(`Webhook ping succeeded (HTTP ${res.statusCode}).`);
      } else {
        onNotify(res.error || 'Webhook ping failed.', 'error');
      }
      await loadAutomation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not test webhook.', 'error');
    }
  }

  async function handleDeleteWebhook(id: number) {
    try {
      await apiRequest(`/api/automation/webhooks/${id}`, { method: 'DELETE' });
      onNotify('Deleted webhook.');
      await loadAutomation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete webhook.', 'error');
    }
  }

  function updateStep(index: number, patch: Partial<WorkflowStepRow>) {
    setWfForm((f) => ({
      ...f,
      steps: f.steps.map((s, idx) => (idx === index ? { ...s, ...patch } : s)),
    }));
  }

  function moveStep(index: number, delta: -1 | 1) {
    setWfForm((f) => {
      const target = index + delta;
      if (target < 0 || target >= f.steps.length) return f;
      const next = [...f.steps];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...f, steps: next };
    });
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Automation & Workflows</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Native trigger-to-action CRM workflows, execution logs, and signed webhooks for n8n.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSeedStarterWorkflows}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            Load Starter Workflows
          </button>
          {canManageWebhooks && (
            <button
              type="button"
              onClick={() => setHookModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Webhook className="w-3.5 h-3.5" />
              New Webhook
            </button>
          )}
          <button
            type="button"
            onClick={openCreateWorkflow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" />
            New Workflow
          </button>
        </div>
      </div>

      {/* Honest n8n / Worker Notice */}
      {n8nStatus && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 text-xs">
          <div className="flex items-start gap-2.5">
            {n8nStatus.configured ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            )}
            <div>
              <span className="font-semibold text-slate-900">
                Native Engine Active · n8n Community Edition: {n8nStatus.label}
              </span>
              <p className="text-slate-600 mt-0.5">{n8nStatus.instructions}</p>
            </div>
          </div>
          <span className="text-[11px] text-slate-500 shrink-0">
            Outgoing webhooks block private/local metadata IPs
          </span>
        </div>
      )}

      {/* One-time Webhook Secret Banner */}
      {oneTimeSecretBanner && (
        <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-blue-300">
              Webhook Secret Created · {oneTimeSecretBanner.name} (Shown Once)
            </div>
            <div className="font-mono bg-slate-800 px-2.5 py-1.5 rounded border border-slate-700 inline-flex items-center gap-2">
              <span>{oneTimeSecretBanner.secret}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(oneTimeSecretBanner.secret);
                  onNotify('Copied webhook secret.');
                }}
                className="text-blue-300 hover:text-white"
                aria-label="Copy webhook secret"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            {oneTimeSecretBanner.incomingUrl && (
              <div className="text-slate-300 font-mono text-[11px] break-all">
                POST {oneTimeSecretBanner.incomingUrl} (Header: X-Webhook-Secret)
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setOneTimeSecretBanner(null)}
            className="text-slate-400 hover:text-white self-start"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6">
        {(
          [
            { id: 'workflows', label: `Workflows (${workflows.length})` },
            { id: 'runs', label: `Execution History (${runs.length})` },
            { id: 'webhooks', label: `Webhooks & n8n (${webhooks.length})` },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors ${
              tab === item.id
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading automation engine...
        </div>
      ) : (
        <>
          {/* Workflows Tab */}
          {tab === 'workflows' && (
            <div className="space-y-3">
              {workflows.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                  <Workflow className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-slate-900">
                    No automation workflows configured yet
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Load starter US local agency workflows or build your own triggers for new
                    leads, won deals, and booked appointments.
                  </p>
                </div>
              ) : (
                workflows.map((wf) => (
                  <div
                    key={wf.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-slate-900">{wf.name}</h3>
                          <span
                            className={`text-xs font-mono ${
                              wf.isActive ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            · {wf.isActive ? 'ACTIVE' : 'PAUSED'}
                          </span>
                          <span className="text-xs font-mono tabular-nums text-slate-500">
                            · {wf.runCount} runs
                          </span>
                        </div>
                        {wf.description && (
                          <p className="text-xs text-slate-600">{wf.description}</p>
                        )}
                        <div className="text-xs text-slate-500">
                          Trigger:{' '}
                          <span className="font-medium text-slate-800">
                            {TRIGGER_LABELS[wf.triggerType] || wf.triggerType}
                          </span>
                          {wf.triggerConfig['targetStatus'] &&
                            ` (${wf.triggerConfig['targetStatus']})`}
                          {wf.triggerConfig['targetStageName'] &&
                            ` (${wf.triggerConfig['targetStageName']})`}
                          {wf.lastRunAt &&
                            ` · Last run ${new Date(wf.lastRunAt).toLocaleDateString()}`}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setTestModalWf(wf);
                            setTestContactId('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                        >
                          <Play className="w-3 h-3" />
                          Test Run
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleWorkflow(wf)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {wf.isActive ? 'Pause' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditWorkflow(wf)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                          aria-label={`Edit ${wf.name}`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteWorkflow(wf.id)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200"
                          aria-label={`Delete ${wf.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Step Sequence Strip */}
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
                      {wf.steps.map((step, idx) => (
                        <div key={step.id ?? idx} className="inline-flex items-center gap-2">
                          <span className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700">
                            <span className="font-mono text-slate-400 mr-1">{idx + 1}.</span>
                            {STEP_LABELS[step.stepType] || step.stepType}
                          </span>
                          {idx < wf.steps.length - 1 && (
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Execution History Tab */}
          {tab === 'runs' && (
            <div className="space-y-3">
              {runs.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                  <History className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-slate-900">No workflow runs yet</div>
                  <p className="text-xs text-slate-500">
                    Use Test Run on any workflow or create a contact / move a deal stage to watch
                    live automation logs appear here.
                  </p>
                </div>
              ) : (
                runs.map((run) => (
                  <div
                    key={run.id}
                    className="bg-white border border-slate-200 rounded-xl p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-semibold text-slate-900">
                        {run.workflowName}
                        <span className="font-normal text-slate-500">
                          {' '}
                          · Trigger: {run.triggerEvent}
                        </span>
                        <span
                          className={`ml-2 font-mono ${
                            run.status === 'SUCCEEDED'
                              ? 'text-emerald-700'
                              : run.status === 'FAILED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          · {run.status}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-slate-500">
                        {new Date(run.executedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="space-y-1 pl-2 border-l-2 border-slate-200">
                      {run.stepResults.map((sr, idx) => (
                        <div key={idx} className="text-xs text-slate-600 flex items-center gap-2">
                          <span className="font-mono text-[11px] text-slate-500">{sr.status}</span>
                          <span>· {sr.summary}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Webhooks & n8n Tab */}
          {tab === 'webhooks' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {webhooks.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Webhook className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-slate-900">
                    No webhooks configured yet
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Create an Incoming Webhook to capture leads from external forms or n8n, or an
                    Outgoing Webhook to push CRM events out securely.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">Name</th>
                      <th className="px-4 py-3 font-medium">Direction / Event</th>
                      <th className="px-4 py-3 font-medium">Endpoint</th>
                      <th className="px-4 py-3 font-medium">Secret Prefix</th>
                      <th className="px-4 py-3 font-medium">Last Result</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {webhooks.map((hook) => (
                      <tr key={hook.id}>
                        <td className="px-4 py-3 font-semibold text-slate-900">{hook.name}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {hook.direction} · {hook.eventType}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600 max-w-xs truncate">
                          {hook.direction === 'INCOMING'
                            ? `/api/automation/incoming/${hook.id}`
                            : hook.url}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-500">
                          {hook.secretPrefix}...
                        </td>
                        <td className="px-4 py-3 text-slate-500">
                          {hook.lastTriggeredAt
                            ? `${hook.lastStatusCode ?? 'ERR'} ${hook.lastError ? `· ${hook.lastError}` : ''}`
                            : 'Never triggered'}
                        </td>
                        <td className="px-4 py-3 text-right space-x-2">
                          {canManageWebhooks && hook.direction === 'OUTGOING' && (
                            <button
                              type="button"
                              onClick={() => handleTestWebhook(hook.id)}
                              className="text-blue-600 hover:text-blue-700 font-medium"
                            >
                              Test Ping
                            </button>
                          )}
                          {canManageWebhooks && (
                            <button
                              type="button"
                              onClick={() => handleDeleteWebhook(hook.id)}
                              className="text-slate-500 hover:text-red-600"
                            >
                              Delete
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </>
      )}

      {/* Workflow Builder Modal */}
      {builderOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingId ? 'Edit Workflow' : 'Build Native Workflow'}
              </h2>
              <button
                type="button"
                onClick={() => setBuilderOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveWorkflow} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Workflow Name
                  </label>
                  <input
                    type="text"
                    required
                    value={wfForm.name}
                    onChange={(e) => setWfForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g., Speed-to-Lead Roofing Triage"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Trigger</label>
                  <select
                    value={wfForm.triggerType}
                    onChange={(e) =>
                      setWfForm((f) => ({
                        ...f,
                        triggerType: e.target.value as TriggerType,
                        targetFilter: '',
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {Object.entries(TRIGGER_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {(wfForm.triggerType === 'CONTACT_STATUS_CHANGED' ||
                wfForm.triggerType === 'DEAL_STAGE_CHANGED') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {wfForm.triggerType === 'CONTACT_STATUS_CHANGED'
                      ? 'Optional Target Status (e.g., QUALIFIED, ACTIVE_CLIENT)'
                      : 'Optional Target Stage Name (e.g., Audit Sent, Proposal Sent)'}
                  </label>
                  <input
                    type="text"
                    value={wfForm.targetFilter}
                    onChange={(e) => setWfForm((f) => ({ ...f, targetFilter: e.target.value }))}
                    placeholder="Leave blank to run on any change"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <input
                  type="text"
                  value={wfForm.description}
                  onChange={(e) => setWfForm((f) => ({ ...f, description: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              {/* Action Steps Builder */}
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Ordered Action Steps ({wfForm.steps.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setWfForm((f) => ({
                        ...f,
                        steps: [
                          ...f.steps,
                          {
                            stepType: 'CREATE_NOTIFICATION',
                            config: defaultStepConfig('CREATE_NOTIFICATION'),
                          },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Action Step
                  </button>
                </div>

                {wfForm.steps.map((step, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1">
                        <span className="text-xs font-mono text-slate-500">#{idx + 1}</span>
                        <select
                          value={step.stepType}
                          onChange={(e) => {
                            const nextType = e.target.value as StepType;
                            updateStep(idx, {
                              stepType: nextType,
                              config: defaultStepConfig(nextType),
                            });
                          }}
                          className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white font-medium"
                        >
                          {Object.entries(STEP_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveStep(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                          aria-label="Move step up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveStep(idx, 1)}
                          disabled={idx === wfForm.steps.length - 1}
                          className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                          aria-label="Move step down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        {wfForm.steps.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setWfForm((f) => ({
                                ...f,
                                steps: f.steps.filter((_, i) => i !== idx),
                              }))
                            }
                            className="p-1 text-slate-400 hover:text-red-600"
                            aria-label="Remove step"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Step-specific configuration fields */}
                    {step.stepType === 'CREATE_TASK' && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={String(step.config['title'] || '')}
                          onChange={(e) =>
                            updateStep(idx, { config: { ...step.config, title: e.target.value } })
                          }
                          placeholder="Task title"
                          className="sm:col-span-2 h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                        <select
                          value={String(step.config['priority'] || 'HIGH')}
                          onChange={(e) =>
                            updateStep(idx, {
                              config: { ...step.config, priority: e.target.value },
                            })
                          }
                          className="h-8 px-2 rounded-lg border border-slate-300 text-xs bg-white"
                        >
                          <option value="LOW">Low</option>
                          <option value="MEDIUM">Medium</option>
                          <option value="HIGH">High</option>
                          <option value="URGENT">Urgent</option>
                        </select>
                      </div>
                    )}

                    {step.stepType === 'ADD_CONTACT_TAG' && (
                      <input
                        type="text"
                        value={String(step.config['tag'] || '')}
                        onChange={(e) =>
                          updateStep(idx, { config: { ...step.config, tag: e.target.value } })
                        }
                        placeholder="Tag label (e.g., Hot Roofing Lead)"
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                    )}

                    {step.stepType === 'UPDATE_CONTACT_STATUS' && (
                      <select
                        value={String(step.config['status'] || 'QUALIFIED')}
                        onChange={(e) =>
                          updateStep(idx, { config: { ...step.config, status: e.target.value } })
                        }
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="NEW_LEAD">New Lead</option>
                        <option value="QUALIFIED">Qualified</option>
                        <option value="ACTIVE_CLIENT">Active Client</option>
                        <option value="INACTIVE">Inactive</option>
                      </select>
                    )}

                    {(step.stepType === 'CREATE_NOTIFICATION' ||
                      step.stepType === 'LOG_CONVERSATION_NOTE' ||
                      step.stepType === 'SEND_EMAIL_DRYRUN') && (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={String(
                            step.config['title'] ?? step.config['subject'] ?? '',
                          )}
                          onChange={(e) =>
                            updateStep(idx, {
                              config: {
                                ...step.config,
                                ...(step.stepType === 'CREATE_NOTIFICATION'
                                  ? { title: e.target.value }
                                  : { subject: e.target.value }),
                              },
                            })
                          }
                          placeholder={
                            step.stepType === 'CREATE_NOTIFICATION'
                              ? 'Notification title'
                              : 'Subject'
                          }
                          className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                        <input
                          type="text"
                          value={String(step.config['body'] || '')}
                          onChange={(e) =>
                            updateStep(idx, { config: { ...step.config, body: e.target.value } })
                          }
                          placeholder="Message body"
                          className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                      </div>
                    )}

                    {step.stepType === 'CALL_WEBHOOK' && (
                      <input
                        type="url"
                        value={String(step.config['url'] || '')}
                        onChange={(e) =>
                          updateStep(idx, { config: { ...step.config, url: e.target.value } })
                        }
                        placeholder="https://hooks.example.com/..."
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                    )}

                    {step.stepType === 'DELAY' && (
                      <input
                        type="number"
                        min={1}
                        max={43200}
                        value={Number(step.config['minutes'] || 15)}
                        onChange={(e) =>
                          updateStep(idx, {
                            config: { ...step.config, minutes: Number(e.target.value) },
                          })
                        }
                        className="w-36 h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                    )}
                  </div>
                ))}
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={wfForm.isActive}
                  onChange={(e) => setWfForm((f) => ({ ...f, isActive: e.target.checked }))}
                />
                Workflow active immediately
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBuilderOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingWorkflow}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingWorkflow ? 'Saving...' : 'Save Workflow'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Test Run Modal */}
      {testModalWf && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Test Run · {testModalWf.name}
              </h2>
              <button
                type="button"
                onClick={() => setTestModalWf(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRunTest} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Contact (Optional)
                </label>
                <select
                  value={testContactId}
                  onChange={(e) => setTestContactId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="">Run without linked contact</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.firstName} {c.lastName}
                      {c.businessName ? ` (${c.businessName})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTestModalWf(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={runningTest}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60"
                >
                  {runningTest ? 'Running...' : 'Execute Steps Now'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Webhook Modal */}
      {hookModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Create Webhook</h2>
              <button
                type="button"
                onClick={() => setHookModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateWebhook} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Webhook Name
                </label>
                <input
                  type="text"
                  required
                  value={hookForm.name}
                  onChange={(e) => setHookForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g., n8n Lead Intake"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Direction</label>
                  <select
                    value={hookForm.direction}
                    onChange={(e) =>
                      setHookForm((f) => ({
                        ...f,
                        direction: e.target.value as 'OUTGOING' | 'INCOMING',
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="OUTGOING">Outgoing (Send Events)</option>
                    <option value="INCOMING">Incoming (Capture Leads)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Event</label>
                  <select
                    value={hookForm.eventType}
                    onChange={(e) => setHookForm((f) => ({ ...f, eventType: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="contact.created">contact.created</option>
                    <option value="contact.status.changed">contact.status.changed</option>
                    <option value="deal.stage.changed">deal.stage.changed</option>
                    <option value="deal.won">deal.won</option>
                    <option value="appointment.booked">appointment.booked</option>
                    <option value="*">All events (*)</option>
                  </select>
                </div>
              </div>

              {hookForm.direction === 'OUTGOING' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Destination URL (Public HTTPS/HTTP)
                  </label>
                  <input
                    type="url"
                    required
                    value={hookForm.url}
                    onChange={(e) => setHookForm((f) => ({ ...f, url: e.target.value }))}
                    placeholder="https://n8n.yourdomain.com/webhook/..."
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setHookModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingHook}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingHook ? 'Creating...' : 'Create Webhook'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Mail,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  getGoogleGmailAccessToken,
  getGoogleGmailProfile,
  type GoogleGmailProfile,
  signInWithGoogleGmail,
} from '../lib/google-gmail';
import type { OrganizationSummary } from '../types/os';

interface CampaignRow {
  id: number;
  name: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  body: string;
  audienceFilter: Record<string, string>;
  status: string;
  deliveryProvider: string;
  deliveryNote: string;
  sentCount: number;
  openCount: number;
  clickCount: number;
  bounceCount: number;
  unsubscribeCount: number;
  scheduledFor: string | null;
  sentAt: string | null;
  createdAt: string;
}

interface TemplateRow {
  id: number;
  name: string;
  subject: string;
  body: string;
  category: string;
  updatedAt: string;
}

interface SuppressionRow {
  id: number;
  email: string;
  reason: string;
  createdAt: string;
}

interface ProviderStatus {
  provider: 'GMAIL' | 'MAILPIT' | 'SMTP' | 'NONE';
  label: string;
  ready: boolean;
  instructions: string;
}

interface DispatchSummary {
  campaignName: string;
  audienceSummary: {
    eligibleCount: number;
    excludedNoConsent: number;
    excludedSuppressed: number;
    excludedMissingEmail: number;
  };
  dispatch: {
    delivered: boolean;
    provider: string;
    sentCount: number;
    note: string;
  };
}

interface EmailMarketingViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function EmailMarketingView({ activeOrg, onNotify }: EmailMarketingViewProps) {
  const [tab, setTab] = useState<'campaigns' | 'templates' | 'suppressions'>('campaigns');
  const [loading, setLoading] = useState(true);

  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [suppressions, setSuppressions] = useState<SuppressionRow[]>([]);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [lastEvaluation, setLastEvaluation] = useState<DispatchSummary | null>(null);

  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [savingCampaign, setSavingCampaign] = useState(false);
  const [campaignForm, setCampaignForm] = useState({
    name: '',
    templateId: '',
    subject: '',
    senderName: activeOrg.name,
    senderEmail: activeOrg.email,
    body: '',
    audienceStatus: 'ALL',
    audienceIndustry: 'ALL',
    scheduledFor: '',
  });

  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateForm, setTemplateForm] = useState({
    name: '',
    category: 'Outreach',
    subject: '',
    body: '',
  });

  const [suppEmail, setSuppEmail] = useState('');
  const [suppReason, setSuppReason] = useState<'UNSUBSCRIBED' | 'BOUNCED' | 'MANUAL'>('UNSUBSCRIBED');
  const [googleGmailProfile, setGoogleGmailProfile] = useState<GoogleGmailProfile | null>(
    () => getGoogleGmailProfile(),
  );
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [pendingConfirmCampaign, setPendingConfirmCampaign] = useState<CampaignRow | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const gmailToken = getGoogleGmailAccessToken();
      const res = await apiRequest<{
        campaigns: CampaignRow[];
        templates: TemplateRow[];
        suppressions: SuppressionRow[];
        providerStatus: ProviderStatus;
      }>('/api/campaigns', {
        headers: gmailToken ? { 'x-gmail-access-token': gmailToken } : undefined,
      });
      setCampaigns(res.campaigns);
      setTemplates(res.templates);
      setSuppressions(res.suppressions);
      setProviderStatus(res.providerStatus);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load email marketing.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  function openNewCampaign(prefillTemplate?: TemplateRow) {
    setCampaignForm({
      name: prefillTemplate ? `${prefillTemplate.name} Campaign` : '',
      templateId: prefillTemplate ? String(prefillTemplate.id) : '',
      subject: prefillTemplate ? prefillTemplate.subject : '',
      senderName: activeOrg.name,
      senderEmail: activeOrg.email,
      body: prefillTemplate ? prefillTemplate.body : '',
      audienceStatus: 'ALL',
      audienceIndustry: 'ALL',
      scheduledFor: '',
    });
    setCampaignModalOpen(true);
  }

  async function handleCreateCampaign(e: FormEvent) {
    e.preventDefault();
    let scheduledIso: string | null = null;
    if (campaignForm.scheduledFor) {
      const parsedDate = new Date(campaignForm.scheduledFor);
      if (Number.isNaN(parsedDate.getTime())) {
        onNotify('Please enter a valid schedule date & time.', 'error');
        return;
      }
      scheduledIso = parsedDate.toISOString();
    }

    setSavingCampaign(true);
    try {
      await apiRequest('/api/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          name: campaignForm.name,
          templateId: campaignForm.templateId ? Number(campaignForm.templateId) : null,
          subject: campaignForm.subject,
          senderName: campaignForm.senderName,
          senderEmail: campaignForm.senderEmail,
          body: campaignForm.body,
          audienceStatus: campaignForm.audienceStatus,
          audienceIndustry: campaignForm.audienceIndustry,
          scheduledFor: scheduledIso,
        }),
      });
      onNotify(`Saved campaign "${campaignForm.name}".`);
      setCampaignModalOpen(false);
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save campaign.', 'error');
    } finally {
      setSavingCampaign(false);
    }
  }

  async function handleConnectGmail() {
    setConnectingGmail(true);
    try {
      const { user: gUser } = await signInWithGoogleGmail();
      setGoogleGmailProfile({
        email: gUser.email,
        displayName: gUser.displayName,
        photoURL: gUser.photoURL,
      });
      await apiRequest('/api/integrations/email_smtp', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'verify',
          config: { connectedEmail: gUser.email || '' },
        }),
      }).catch(() => undefined);
      onNotify(`Connected Gmail (${gUser.email || 'Google'}) for outbound email campaigns.`);
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Gmail sign-in failed.', 'error');
    } finally {
      setConnectingGmail(false);
    }
  }

  async function executeSendCampaign(c: CampaignRow) {
    try {
      const gmailToken = getGoogleGmailAccessToken();
      const res = await apiRequest<{
        campaign: CampaignRow;
        audienceSummary: DispatchSummary['audienceSummary'];
        dispatch: DispatchSummary['dispatch'];
      }>(`/api/campaigns/${c.id}/send`, {
        method: 'POST',
        headers: gmailToken ? { 'x-gmail-access-token': gmailToken } : undefined,
      });

      setLastEvaluation({
        campaignName: c.name,
        audienceSummary: res.audienceSummary,
        dispatch: res.dispatch,
      });
      onNotify(
        res.dispatch.delivered
          ? `Dispatched campaign to ${res.dispatch.sentCount} contacts via ${res.dispatch.provider}.`
          : `Evaluated ${res.audienceSummary.eligibleCount} eligible contacts (${res.dispatch.provider}).`,
      );
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not evaluate campaign.', 'error');
    }
  }

  function handleSendCampaignClick(c: CampaignRow) {
    if (getGoogleGmailAccessToken()) {
      setPendingConfirmCampaign(c);
      return;
    }
    void executeSendCampaign(c);
  }

  async function handleDeleteCampaign(id: number) {
    try {
      await apiRequest(`/api/campaigns/${id}`, { method: 'DELETE' });
      onNotify('Deleted campaign.');
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete campaign.', 'error');
    }
  }

  async function handleCreateTemplate(e: FormEvent) {
    e.preventDefault();
    setSavingTemplate(true);
    try {
      await apiRequest('/api/campaigns/templates', {
        method: 'POST',
        body: JSON.stringify(templateForm),
      });
      onNotify(`Saved template "${templateForm.name}".`);
      setTemplateModalOpen(false);
      setTemplateForm({ name: '', category: 'Outreach', subject: '', body: '' });
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save template.', 'error');
    } finally {
      setSavingTemplate(false);
    }
  }

  async function handleSeedStarterTemplates() {
    try {
      await apiRequest('/api/campaigns/templates/seed-defaults', { method: 'POST' });
      onNotify('Loaded starter US local service templates.');
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load starter templates.', 'error');
    }
  }

  async function handleDeleteTemplate(id: number) {
    try {
      await apiRequest(`/api/campaigns/templates/${id}`, { method: 'DELETE' });
      onNotify('Removed template.');
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove template.', 'error');
    }
  }

  async function handleAddSuppression(e: FormEvent) {
    e.preventDefault();
    if (!suppEmail.trim()) return;
    try {
      await apiRequest('/api/campaigns/suppressions', {
        method: 'POST',
        body: JSON.stringify({ email: suppEmail.trim(), reason: suppReason }),
      });
      onNotify(`Suppressed ${suppEmail.trim().toLowerCase()} from future campaigns.`);
      setSuppEmail('');
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add suppression.', 'error');
    }
  }

  async function handleDeleteSuppression(id: number) {
    try {
      await apiRequest(`/api/campaigns/suppressions/${id}`, { method: 'DELETE' });
      onNotify('Removed address from suppression list.');
      await loadWorkspace();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove suppression.', 'error');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Email Marketing</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Consent-checked email campaigns, local service templates, and suppression enforcement.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTemplateModalOpen(true)}
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            New Template
          </button>
          <button
            type="button"
            onClick={() => openNewCampaign()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" />
            Create Campaign
          </button>
        </div>
      </div>

      {/* Honest Provider & Compliance Banner */}
      {providerStatus && (
        <div
          className={`rounded-xl border p-4 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
            providerStatus.ready
              ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
              : 'bg-white border-slate-200 text-slate-700'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {providerStatus.ready ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            )}
            <div>
              <div className="font-semibold text-slate-900">{providerStatus.label}</div>
              <p className="text-slate-600 mt-0.5">{providerStatus.instructions}</p>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0 flex-wrap">
            {!googleGmailProfile?.email &&
              providerStatus.provider !== 'SMTP' &&
              providerStatus.provider !== 'MAILPIT' && (
                <button
                  type="button"
                  onClick={handleConnectGmail}
                  disabled={connectingGmail}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 shadow-2xs disabled:opacity-50"
                >
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span>{connectingGmail ? 'Connecting...' : 'Sign in with Google'}</span>
                </button>
              )}
            <div className="text-[11px] text-slate-500">
              CAN-SPAM unsubscribe footer appended automatically
            </div>
          </div>
        </div>
      )}

      {/* Evaluation Banner */}
      {lastEvaluation && (
        <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-blue-300">
              Audience & Dispatch Report · {lastEvaluation.campaignName}
            </div>
            <p className="text-xs text-slate-200">{lastEvaluation.dispatch.note}</p>
            <div className="text-[11px] font-mono tabular-nums text-slate-300">
              Eligible: {lastEvaluation.audienceSummary.eligibleCount} · Excluded (no consent):{' '}
              {lastEvaluation.audienceSummary.excludedNoConsent} · Suppressed:{' '}
              {lastEvaluation.audienceSummary.excludedSuppressed} · Missing email:{' '}
              {lastEvaluation.audienceSummary.excludedMissingEmail}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLastEvaluation(null)}
            className="text-slate-400 hover:text-white self-start"
            aria-label="Dismiss dispatch report"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6">
        {(
          [
            { id: 'campaigns', label: `Campaigns (${campaigns.length})` },
            { id: 'templates', label: `Templates (${templates.length})` },
            { id: 'suppressions', label: `Suppression List (${suppressions.length})` },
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
          Loading email marketing workspace...
        </div>
      ) : (
        <>
          {/* Campaigns Tab */}
          {tab === 'campaigns' && (
            <div className="space-y-3">
              {campaigns.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                  <Mail className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-slate-900">
                    No email campaigns created yet
                  </div>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Build targeted outreach for Roofing, Plumbing, HVAC, Electrical, or Dental
                    segments. Every send enforces opt-in consent and suppression checks first.
                  </p>
                </div>
              ) : (
                campaigns.map((c) => (
                  <div
                    key={c.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-base font-semibold text-slate-900">{c.name}</span>
                        <span className="font-mono text-[11px] text-slate-600">· {c.status}</span>
                        {c.deliveryProvider && c.deliveryProvider !== 'NONE' && (
                          <span className="font-mono text-[11px] text-blue-700">
                            · {c.deliveryProvider}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600">
                        Subject: <span className="font-medium text-slate-800">{c.subject}</span>
                        {' · '}Audience: {c.audienceFilter['status'] || 'ALL'} /{' '}
                        {c.audienceFilter['industry'] || 'ALL'}
                      </div>
                      {c.deliveryNote && (
                        <p className="text-xs text-slate-500">{c.deliveryNote}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-500 pt-1">
                        <span>Sent: {c.sentCount}</span>
                        <span>Opens: {c.openCount}</span>
                        <span>Clicks: {c.clickCount}</span>
                        <span>Bounces: {c.bounceCount}</span>
                        <span>Unsubs: {c.unsubscribeCount}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSendCampaignClick(c)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {googleGmailProfile?.email ? 'Send via Gmail' : 'Evaluate & Send / Test'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCampaign(c.id)}
                        aria-label={`Delete campaign ${c.name}`}
                        className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:border-red-200"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Templates Tab */}
          {tab === 'templates' && (
            <div className="space-y-4">
              <div className="flex justify-between items-center">
                <p className="text-xs text-slate-600">
                  Use placeholders like <code>{'{{first_name}}'}</code> and{' '}
                  <code>{'{{business_name}}'}</code> across campaigns and inbox replies.
                </p>
                <button
                  type="button"
                  onClick={handleSeedStarterTemplates}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                  Load Starter Templates
                </button>
              </div>

              {templates.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                  <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-sm font-semibold text-slate-900">No email templates yet</div>
                  <p className="text-xs text-slate-500">
                    Load starter US local-service outreach templates or create your own reusable
                    copy.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {templates.map((t) => (
                    <div
                      key={t.id}
                      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-1.5">
                        <div className="text-xs text-slate-500">{t.category}</div>
                        <h3 className="text-sm font-semibold text-slate-900">{t.name}</h3>
                        <div className="text-xs text-slate-700 font-medium">{t.subject}</div>
                        <p className="text-xs text-slate-500 whitespace-pre-line line-clamp-4">
                          {t.body}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => openNewCampaign(t)}
                          className="text-xs font-medium text-blue-600 hover:text-blue-700"
                        >
                          Use in New Campaign
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTemplate(t.id)}
                          className="text-xs text-slate-400 hover:text-red-600"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Suppression List Tab */}
          {tab === 'suppressions' && (
            <div className="space-y-4">
              <form
                onSubmit={handleAddSuppression}
                className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3 items-end"
              >
                <div className="flex-1 w-full">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email to Suppress / Unsubscribe
                  </label>
                  <input
                    type="email"
                    required
                    value={suppEmail}
                    onChange={(e) => setSuppEmail(e.target.value)}
                    placeholder="owner@exampleplumbing.com"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div className="w-full sm:w-44">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
                  <select
                    value={suppReason}
                    onChange={(e) =>
                      setSuppReason(e.target.value as 'UNSUBSCRIBED' | 'BOUNCED' | 'MANUAL')
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="UNSUBSCRIBED">Unsubscribed</option>
                    <option value="BOUNCED">Bounced</option>
                    <option value="MANUAL">Manual Block</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 shrink-0"
                >
                  Add Suppression
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                {suppressions.length === 0 ? (
                  <div className="p-8 text-center space-y-1">
                    <ShieldAlert className="w-7 h-7 text-slate-300 mx-auto" />
                    <div className="text-sm font-medium text-slate-800">
                      Suppression list is empty
                    </div>
                    <p className="text-xs text-slate-500">
                      Unsubscribed or bounced contacts added here are automatically excluded from
                      every campaign send.
                    </p>
                  </div>
                ) : (
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Email Address</th>
                        <th className="px-4 py-2.5 font-medium">Reason</th>
                        <th className="px-4 py-2.5 font-medium">Added</th>
                        <th className="px-4 py-2.5 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {suppressions.map((s) => (
                        <tr key={s.id}>
                          <td className="px-4 py-3 font-medium text-slate-900">{s.email}</td>
                          <td className="px-4 py-3 text-slate-600">{s.reason}</td>
                          <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                            {new Date(s.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteSuppression(s.id)}
                              className="text-slate-500 hover:text-red-600"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Create Campaign Modal */}
      {campaignModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Create Email Campaign</h2>
              <button
                type="button"
                onClick={() => setCampaignModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCampaign} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Campaign Name
                </label>
                <input
                  type="text"
                  required
                  value={campaignForm.name}
                  onChange={(e) => setCampaignForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g., Texas Roofing GBP Outreach Q2"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              {templates.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Load from Template (Optional)
                  </label>
                  <select
                    value={campaignForm.templateId}
                    onChange={(e) => {
                      const id = e.target.value;
                      const tpl = templates.find((t) => String(t.id) === id);
                      setCampaignForm((f) => ({
                        ...f,
                        templateId: id,
                        subject: tpl ? tpl.subject : f.subject,
                        body: tpl ? tpl.body : f.body,
                      }));
                    }}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">Write custom message</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sender Name
                  </label>
                  <input
                    type="text"
                    value={campaignForm.senderName}
                    onChange={(e) => setCampaignForm((f) => ({ ...f, senderName: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sender Email
                  </label>
                  <input
                    type="email"
                    value={campaignForm.senderEmail}
                    onChange={(e) =>
                      setCampaignForm((f) => ({ ...f, senderEmail: e.target.value }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email Subject
                </label>
                <input
                  type="text"
                  required
                  value={campaignForm.subject}
                  onChange={(e) => setCampaignForm((f) => ({ ...f, subject: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contact Status
                  </label>
                  <select
                    value={campaignForm.audienceStatus}
                    onChange={(e) =>
                      setCampaignForm((f) => ({ ...f, audienceStatus: e.target.value }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="NEW_LEAD">New Leads</option>
                    <option value="QUALIFIED">Qualified</option>
                    <option value="ACTIVE_CLIENT">Active Clients</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
                  <select
                    value={campaignForm.audienceIndustry}
                    onChange={(e) =>
                      setCampaignForm((f) => ({ ...f, audienceIndustry: e.target.value }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="ALL">All Trades</option>
                    <option value="Roofing">Roofing</option>
                    <option value="Plumbing">Plumbing</option>
                    <option value="HVAC">HVAC</option>
                    <option value="Electrical">Electrical</option>
                    <option value="Dental">Dental</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Schedule (Optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={campaignForm.scheduledFor}
                    onChange={(e) =>
                      setCampaignForm((f) => ({ ...f, scheduledFor: e.target.value }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email Body (CAN-SPAM unsubscribe footer added automatically)
                </label>
                <textarea
                  rows={6}
                  required
                  value={campaignForm.body}
                  onChange={(e) => setCampaignForm((f) => ({ ...f, body: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCampaignModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCampaign}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingCampaign ? 'Saving...' : 'Save Campaign'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Template Modal */}
      {templateModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">New Email Template</h2>
              <button
                type="button"
                onClick={() => setTemplateModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTemplate} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Template Name
                  </label>
                  <input
                    type="text"
                    required
                    value={templateForm.name}
                    onChange={(e) => setTemplateForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g., Dental SEO Follow-up"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={templateForm.category}
                    onChange={(e) => setTemplateForm((f) => ({ ...f, category: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="Outreach">Outreach</option>
                    <option value="Follow-up">Follow-up</option>
                    <option value="Retention">Retention</option>
                    <option value="Onboarding">Onboarding</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                <input
                  type="text"
                  required
                  value={templateForm.subject}
                  onChange={(e) => setTemplateForm((f) => ({ ...f, subject: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Body</label>
                <textarea
                  rows={5}
                  required
                  value={templateForm.body}
                  onChange={(e) => setTemplateForm((f) => ({ ...f, body: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTemplateModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTemplate}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingTemplate ? 'Saving...' : 'Save Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Confirm Gmail Campaign Send Modal */}
      {pendingConfirmCampaign && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <h2 className="text-base font-semibold text-slate-900">Confirm Gmail Campaign Send</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Send campaign <strong>{pendingConfirmCampaign.name}</strong> to eligible opted-in
              contacts using connected Gmail account{' '}
              <strong>{googleGmailProfile?.email || 'your Google account'}</strong>?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingConfirmCampaign(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingConfirmCampaign;
                  setPendingConfirmCampaign(null);
                  void executeSendCampaign(target);
                }}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
              >
                Confirm & Send via Gmail
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

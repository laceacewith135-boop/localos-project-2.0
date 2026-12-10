import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Lock,
  Plug,
  Save,
  XCircle,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  disconnectGoogleAds,
  getGoogleAdsProfile,
  type GoogleAdsProfile,
  signInWithGoogleAds,
} from '../lib/google-ads';
import {
  disconnectGoogleCalendar,
  getGoogleCalendarProfile,
  type GoogleCalendarProfile,
  signInWithGoogleCalendar,
} from '../lib/google-calendar';
import {
  disconnectGoogleGbp,
  getGoogleGbpProfile,
  type GoogleGbpProfile,
  signInWithGoogleGbp,
} from '../lib/google-gbp';
import {
  disconnectGoogleGmail,
  getGoogleGmailProfile,
  type GoogleGmailProfile,
  signInWithGoogleGmail,
} from '../lib/google-gmail';
import { canManageIntegrations, canManageOrganization } from '../lib/permissions';
import type { IntegrationItem, OrganizationSummary, UserProfile } from '../types/os';
import { PageHeader, SegmentedControl } from './ui/Primitives';

interface SettingsViewProps {
  user: UserProfile;
  activeOrg: OrganizationSummary;
  activeRole: string;
  onRefreshSession: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type SettingsTab = 'agency' | 'profile' | 'integrations' | 'data';

const STATUS_META: Record<
  IntegrationItem['status'],
  { label: string; colorClass: string; icon: typeof CheckCircle2 }
> = {
  CONNECTED: {
    label: 'Connected',
    colorClass: 'text-emerald-700',
    icon: CheckCircle2,
  },
  NEEDS_AUTH: {
    label: 'Needs Authorization',
    colorClass: 'text-amber-700',
    icon: AlertTriangle,
  },
  NOT_CONNECTED: {
    label: 'Not Connected',
    colorClass: 'text-slate-600',
    icon: Plug,
  },
  ERROR: {
    label: 'Error',
    colorClass: 'text-red-700',
    icon: XCircle,
  },
};

export function SettingsView({
  user,
  activeOrg,
  activeRole,
  onRefreshSession,
  onNotify,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('agency');
  const canEditOrg = canManageOrganization(activeRole);
  const canEditIntegrations = canManageIntegrations(activeRole);
  const isSubAccount = activeOrg.accountType === 'SUB_ACCOUNT';

  // Agency form state
  const [orgForm, setOrgForm] = useState({
    name: activeOrg.name,
    industryFocus: activeOrg.industryFocus,
    website: activeOrg.website,
    phone: activeOrg.phone,
    email: activeOrg.email,
    address: activeOrg.address,
    city: activeOrg.city,
    state: activeOrg.state,
    brandColor: activeOrg.brandColor || '#1d4ed8',
    timezone: activeOrg.timezone || 'America/New_York',
  });
  const [savingOrg, setSavingOrg] = useState(false);

  // User profile form state
  const [fullName, setFullName] = useState(user.fullName);
  const [jobTitle, setJobTitle] = useState(user.jobTitle);
  const [savingProfile, setSavingProfile] = useState(false);

  // Integrations state
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [editingIntegration, setEditingIntegration] = useState<IntegrationItem | null>(null);
  const [endpointInput, setEndpointInput] = useState('');
  const [modelInput, setModelInput] = useState('qwen3:4b');
  const [senderEmailInput, setSenderEmailInput] = useState('');
  const [savingIntegration, setSavingIntegration] = useState(false);
  const [googleProfile, setGoogleProfile] = useState<GoogleCalendarProfile | null>(
    () => getGoogleCalendarProfile(),
  );
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [googleGbpProfile, setGoogleGbpProfile] = useState<GoogleGbpProfile | null>(
    () => getGoogleGbpProfile(),
  );
  const [connectingGbp, setConnectingGbp] = useState(false);
  const [googleGmailProfile, setGoogleGmailProfile] = useState<GoogleGmailProfile | null>(
    () => getGoogleGmailProfile(),
  );
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [googleAdsProfile, setGoogleAdsProfile] = useState<GoogleAdsProfile | null>(
    () => getGoogleAdsProfile(),
  );
  const [connectingAds, setConnectingAds] = useState(false);

  useEffect(() => {
    setOrgForm({
      name: activeOrg.name,
      industryFocus: activeOrg.industryFocus,
      website: activeOrg.website,
      phone: activeOrg.phone,
      email: activeOrg.email,
      address: activeOrg.address,
      city: activeOrg.city,
      state: activeOrg.state,
      brandColor: activeOrg.brandColor || '#1d4ed8',
      timezone: activeOrg.timezone || 'America/New_York',
    });
  }, [activeOrg]);

  useEffect(() => {
    setFullName(user.fullName);
    setJobTitle(user.jobTitle);
  }, [user.fullName, user.jobTitle]);

  const loadIntegrations = useCallback(async () => {
    try {
      const res = await apiRequest<{ integrations: IntegrationItem[] }>('/api/integrations');
      setIntegrations(res.integrations);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load integrations.', 'error');
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    if (tab === 'integrations') {
      loadIntegrations();
    }
  }, [tab, loadIntegrations]);

  async function handleSaveOrg(e: FormEvent) {
    e.preventDefault();
    setSavingOrg(true);
    try {
      await apiRequest('/api/organizations/current', {
        method: 'PATCH',
        body: JSON.stringify(orgForm),
      });
      await onRefreshSession();
      onNotify('Agency profile saved.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save agency profile.', 'error');
    } finally {
      setSavingOrg(false);
    }
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiRequest('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, jobTitle }),
      });
      await onRefreshSession();
      onNotify('User profile updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  }

  function openIntegrationModal(item: IntegrationItem) {
    setEditingIntegration(item);
    setEndpointInput(String(item.config['endpoint'] || (item.providerKey === 'ai_assistant' ? 'http://127.0.0.1:11434' : '')));
    setModelInput(
      String(item.config['model'] || item.selectedModel || item.defaultModel || 'qwen3:4b'),
    );
    setSenderEmailInput(String(item.config['senderEmail'] || ''));
  }

  async function handleSaveIntegration(e: FormEvent) {
    e.preventDefault();
    if (!editingIntegration) return;
    setSavingIntegration(true);
    try {
      const nextConfig: Record<string, string | boolean> = {
        ...(editingIntegration.config || {}),
        endpoint: endpointInput.trim(),
        senderEmail: senderEmailInput.trim(),
      };
      if (editingIntegration.providerKey === 'ai_assistant') {
        nextConfig['model'] = modelInput.trim() || 'qwen3:4b';
      }
      await apiRequest(`/api/integrations/${editingIntegration.providerKey}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'save',
          config: nextConfig,
        }),
      });
      setEditingIntegration(null);
      await loadIntegrations();
      onNotify('Integration settings updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save integration.', 'error');
    } finally {
      setSavingIntegration(false);
    }
  }

  async function handleGoogleCalendarSignIn() {
    setConnectingGoogle(true);
    try {
      const { user: gUser } = await signInWithGoogleCalendar();
      const profile: GoogleCalendarProfile = {
        email: gUser.email,
        displayName: gUser.displayName,
        photoURL: gUser.photoURL,
      };
      setGoogleProfile(profile);
      await apiRequest('/api/integrations/google_calendar', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'verify',
          config: { connectedEmail: gUser.email || '' },
        }),
      });
      await loadIntegrations();
      onNotify(`Signed in with Google (${gUser.email || 'Google Calendar'}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Calendar sign-in failed.', 'error');
    } finally {
      setConnectingGoogle(false);
    }
  }

  async function handleGoogleCalendarDisconnect() {
    disconnectGoogleCalendar();
    setGoogleProfile(null);
    await handleDisconnectIntegration('google_calendar');
  }

  async function handleGoogleGbpSignIn() {
    setConnectingGbp(true);
    try {
      const { user: gUser } = await signInWithGoogleGbp();
      const profile: GoogleGbpProfile = {
        email: gUser.email,
        displayName: gUser.displayName,
        photoURL: gUser.photoURL,
      };
      setGoogleGbpProfile(profile);
      await apiRequest('/api/integrations/google_gbp', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'verify',
          config: { connectedEmail: gUser.email || '' },
        }),
      });
      await loadIntegrations();
      onNotify(`Signed in with Google for Business Profile (${gUser.email || 'Google GBP'}).`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Google Business Profile sign-in failed.',
        'error',
      );
    } finally {
      setConnectingGbp(false);
    }
  }

  async function handleGoogleGbpDisconnect() {
    disconnectGoogleGbp();
    setGoogleGbpProfile(null);
    await handleDisconnectIntegration('google_gbp');
  }

  async function handleGoogleGmailSignIn() {
    setConnectingGmail(true);
    try {
      const { user: gUser } = await signInWithGoogleGmail();
      const profile: GoogleGmailProfile = {
        email: gUser.email,
        displayName: gUser.displayName,
        photoURL: gUser.photoURL,
      };
      setGoogleGmailProfile(profile);
      await apiRequest('/api/integrations/email_smtp', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'verify',
          config: { connectedEmail: gUser.email || '' },
        }),
      });
      await loadIntegrations();
      onNotify(`Connected Gmail account (${gUser.email || 'Google'}) for outbound email.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Gmail sign-in failed.', 'error');
    } finally {
      setConnectingGmail(false);
    }
  }

  async function handleGoogleGmailDisconnect() {
    disconnectGoogleGmail();
    setGoogleGmailProfile(null);
    await handleDisconnectIntegration('email_smtp');
  }

  async function handleGoogleAdsSignIn() {
    setConnectingAds(true);
    try {
      const { user: gUser } = await signInWithGoogleAds();
      const profile: GoogleAdsProfile = {
        email: gUser.email,
        displayName: gUser.displayName,
        photoURL: gUser.photoURL,
      };
      setGoogleAdsProfile(profile);
      await apiRequest('/api/integrations/google_ads', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'verify',
          config: { connectedEmail: gUser.email || '' },
        }),
      });
      await loadIntegrations();
      onNotify(`Signed in with Google for Google Ads (${gUser.email || 'Google Ads'}).`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Google Ads sign-in failed.',
        'error',
      );
    } finally {
      setConnectingAds(false);
    }
  }

  async function handleGoogleAdsDisconnect() {
    disconnectGoogleAds();
    setGoogleAdsProfile(null);
    await handleDisconnectIntegration('google_ads');
  }

  async function handleDisconnectIntegration(providerKey: string) {
    try {
      await apiRequest(`/api/integrations/${providerKey}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'disconnect', config: {} }),
      });
      await loadIntegrations();
      onNotify('Integration reset to disconnected.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not reset integration.', 'error');
    }
  }

  async function handleExportWorkspace() {
    try {
      const payload = await apiRequest<unknown>('/api/organizations/current/export');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${activeOrg.slug}-backup.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      onNotify('Workspace JSON backup downloaded.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed.', 'error');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace Settings & Integrations"
        subtitle={`Configure ${activeOrg.name} branding, connected services, backups, and security.`}
        actions={
          <SegmentedControl
            ariaLabel="Settings sections"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'agency', label: isSubAccount ? 'Business Profile' : 'Agency Profile' },
              { value: 'profile', label: 'My Profile' },
              { value: 'integrations', label: 'Integrations' },
              { value: 'data', label: 'Data & Security' },
            ]}
          />
        }
      />

      {/* Tab 1: Agency / Business Profile & Branding */}
      {tab === 'agency' && (
        <form
          onSubmit={handleSaveOrg}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-3xl"
        >
          <div className="pb-4 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">
              {isSubAccount ? 'Business Information & Branding' : 'Agency Information & Branding'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Used across reports, client portals, and outbound sender identities.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                {isSubAccount ? 'Business Name' : 'Agency Name'}
              </label>
              <input
                type="text"
                required
                disabled={!canEditOrg}
                value={orgForm.name}
                onChange={(e) => setOrgForm((s) => ({ ...s, name: e.target.value }))}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Target Niche Focus
              </label>
              <input
                type="text"
                required
                disabled={!canEditOrg}
                value={orgForm.industryFocus}
                onChange={(e) => setOrgForm((s) => ({ ...s, industryFocus: e.target.value }))}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Website</label>
              <input
                type="text"
                disabled={!canEditOrg}
                value={orgForm.website}
                onChange={(e) => setOrgForm((s) => ({ ...s, website: e.target.value }))}
                placeholder="https://youragency.com"
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                {isSubAccount ? 'Business Email' : 'Agency Email'}
              </label>
              <input
                type="email"
                disabled={!canEditOrg}
                value={orgForm.email}
                onChange={(e) => setOrgForm((s) => ({ ...s, email: e.target.value }))}
                placeholder="hello@youragency.com"
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Phone</label>
              <input
                type="text"
                disabled={!canEditOrg}
                value={orgForm.phone}
                onChange={(e) => setOrgForm((s) => ({ ...s, phone: e.target.value }))}
                placeholder="(512) 555-0100"
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Timezone</label>
              <select
                disabled={!canEditOrg}
                value={orgForm.timezone}
                onChange={(e) => setOrgForm((s) => ({ ...s, timezone: e.target.value }))}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm bg-white disabled:bg-slate-50"
              >
                <option value="America/New_York">Eastern (America/New_York)</option>
                <option value="America/Chicago">Central (America/Chicago)</option>
                <option value="America/Denver">Mountain (America/Denver)</option>
                <option value="America/Los_Angeles">Pacific (America/Los_Angeles)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">City</label>
              <input
                type="text"
                disabled={!canEditOrg}
                value={orgForm.city}
                onChange={(e) => setOrgForm((s) => ({ ...s, city: e.target.value }))}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">State</label>
              <input
                type="text"
                disabled={!canEditOrg}
                value={orgForm.state}
                onChange={(e) => setOrgForm((s) => ({ ...s, state: e.target.value }))}
                className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm disabled:bg-slate-50"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Primary Brand Color
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  disabled={!canEditOrg}
                  value={orgForm.brandColor}
                  onChange={(e) => setOrgForm((s) => ({ ...s, brandColor: e.target.value }))}
                  className="w-10 h-9 rounded border border-slate-300 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-600">{orgForm.brandColor}</span>
              </div>
            </div>
          </div>

          {canEditOrg ? (
            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingOrg}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {savingOrg
                    ? 'Saving...'
                    : isSubAccount
                      ? 'Save Business Settings'
                      : 'Save Agency Settings'}
                </span>
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Only Owners and Administrators can modify workspace branding.
            </p>
          )}
        </form>
      )}

      {/* Tab 2: User Profile */}
      {tab === 'profile' && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 max-w-xl"
        >
          <div className="pb-4 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">Your Profile</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Account email: {user.email} · Auth:{' '}
              {user.hasGoogleLink ? 'Google Linked' : 'Local Email & Password'}
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Job Title</label>
            <input
              type="text"
              required
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingProfile ? 'Saving...' : 'Update Profile'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: Integrations */}
      {tab === 'integrations' && (
        <div className="space-y-4">
          <div className="bg-slate-100 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-700">
            Integration statuses strictly reflect verified environment credentials and active OAuth
            authorizations. External services are never marked Connected without verified server-side
            configuration.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {integrations.map((item) => {
              const isGoogleCal = item.providerKey === 'google_calendar';
              const isGoogleGbp = item.providerKey === 'google_gbp';
              const isGoogleAds = item.providerKey === 'google_ads';
              const isEmailSmtp = item.providerKey === 'email_smtp';
              const isGoogleProvider = isGoogleCal || isGoogleGbp || isGoogleAds;
              const savedGmailEmail =
                isEmailSmtp && typeof item.config['connectedEmail'] === 'string'
                  ? item.config['connectedEmail']
                  : '';
              const activeSessionProfile = isGoogleCal
                ? googleProfile
                : isGoogleGbp
                  ? googleGbpProfile
                  : isGoogleAds
                    ? googleAdsProfile
                    : isEmailSmtp
                      ? googleGmailProfile
                      : null;
              const isGoogleSessionActive = Boolean(activeSessionProfile?.email);
              const adsHasDevToken = Boolean(item.config['hasDeveloperToken']);
              const effectiveStatus: IntegrationItem['status'] =
                isGoogleAds
                  ? isGoogleSessionActive && adsHasDevToken
                    ? 'CONNECTED'
                    : item.status
                  : (isGoogleProvider || isEmailSmtp) && isGoogleSessionActive
                    ? 'CONNECTED'
                    : item.status;
              const meta = STATUS_META[effectiveStatus];
              const StatusIcon = meta.icon;
              return (
                <div
                  key={item.providerKey}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {item.displayName}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{item.category}</div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${meta.colorClass}`}
                      >
                        <StatusIcon className="w-3.5 h-3.5" />
                        <span>{meta.label}</span>
                      </span>
                    </div>
                    {(isGoogleProvider || isEmailSmtp) &&
                      (activeSessionProfile?.email || (isEmailSmtp && savedGmailEmail && item.status === 'CONNECTED')) && (
                        <div className="mt-2.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                          Signed in as{' '}
                          <strong>{activeSessionProfile?.email || savedGmailEmail}</strong>
                        </div>
                      )}
                    {item.lastError && (
                      <p className="mt-3 text-xs text-slate-600 leading-relaxed">
                        {item.lastError}
                      </p>
                    )}
                  </div>

                  {canEditIntegrations && (
                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                      {isGoogleProvider ? (
                        <div className="flex items-center gap-2 w-full justify-between">
                          {isGoogleSessionActive ? (
                            <span className="text-[11px] text-slate-500">
                              {isGoogleCal
                                ? 'Live Google Calendar sync enabled'
                                : isGoogleAds
                                  ? adsHasDevToken
                                    ? 'Live Google Ads API sync enabled'
                                    : 'Google Ads signed in (awaiting server developer token)'
                                  : 'Google Business Profile session active'}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={
                                isGoogleCal
                                  ? handleGoogleCalendarSignIn
                                  : isGoogleAds
                                    ? handleGoogleAdsSignIn
                                    : handleGoogleGbpSignIn
                              }
                              disabled={
                                isGoogleCal
                                  ? connectingGoogle
                                  : isGoogleAds
                                    ? connectingAds
                                    : connectingGbp
                              }
                              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 shadow-2xs disabled:opacity-50"
                            >
                              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                              <span>
                                {(isGoogleCal
                                  ? connectingGoogle
                                  : isGoogleAds
                                    ? connectingAds
                                    : connectingGbp)
                                  ? 'Connecting...'
                                  : 'Sign in with Google'}
                              </span>
                            </button>
                          )}
                          {(isGoogleSessionActive || item.status !== 'NOT_CONNECTED') && (
                            <button
                              type="button"
                              onClick={
                                isGoogleCal
                                  ? handleGoogleCalendarDisconnect
                                  : isGoogleAds
                                    ? handleGoogleAdsDisconnect
                                    : handleGoogleGbpDisconnect
                              }
                              className="text-xs text-slate-500 hover:text-red-600 font-medium"
                            >
                              {isGoogleSessionActive ? 'Disconnect Google' : 'Reset'}
                            </button>
                          )}
                        </div>
                      ) : isEmailSmtp ? (
                        <div className="flex items-center gap-2 w-full justify-between flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap">
                            {!isGoogleSessionActive && (
                              <button
                                type="button"
                                onClick={handleGoogleGmailSignIn}
                                disabled={connectingGmail}
                                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 shadow-2xs disabled:opacity-50"
                              >
                                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                                <span>
                                  {connectingGmail ? 'Connecting...' : 'Sign in with Google'}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openIntegrationModal(item)}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Configure
                            </button>
                          </div>
                          {(isGoogleSessionActive || item.status !== 'NOT_CONNECTED') && (
                            <button
                              type="button"
                              onClick={handleGoogleGmailDisconnect}
                              className="text-xs text-slate-500 hover:text-red-600 font-medium"
                            >
                              {isGoogleSessionActive || savedGmailEmail
                                ? 'Disconnect Gmail'
                                : 'Reset'}
                            </button>
                          )}
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => openIntegrationModal(item)}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Configure
                          </button>
                          {item.status !== 'NOT_CONNECTED' && item.providerKey !== 'ai_assistant' && (
                            <button
                              type="button"
                              onClick={() => handleDisconnectIntegration(item.providerKey)}
                              className="text-xs text-slate-500 hover:text-red-600"
                            >
                              Reset
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 4: Data, Backups & Security */}
      {tab === 'data' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-900">Workspace Export & Backups</h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Export all records belonging strictly to <strong>{activeOrg.name}</strong> as a
              structured JSON snapshot. On Windows local installations, use{' '}
              <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">.\backup.ps1</code> and{' '}
              <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">.\restore.ps1</code>{' '}
              for full PostgreSQL volume backups.
            </p>
            <button
              type="button"
              onClick={handleExportWorkspace}
              disabled={!canEditOrg}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download Workspace JSON Backup</span>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-900">Security Safeguards</h2>
            </div>
            <ul className="text-xs text-slate-600 space-y-2 list-disc pl-4">
              <li>
                Passwords hashed server-side using salted <code className="font-mono">scrypt</code>{' '}
                with timing-safe verification.
              </li>
              <li>
                Session Bearer tokens stored in memory only on the client and hashed with SHA-256 in
                PostgreSQL with 24-hour expiration.
              </li>
              <li>
                Every API query enforces <code className="font-mono">organization_id</code>{' '}
                membership verification on the server.
              </li>
              <li>
                API keys and database credentials remain exclusively in server environment variables.
              </li>
            </ul>
          </div>
        </div>
      )}

      {/* Integration Config Modal */}
      {editingIntegration && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Configure {editingIntegration.displayName}
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Secrets such as API keys or OAuth client secrets must be set in your server{' '}
              <code className="font-mono">.env</code> file—never enter private secrets in browser
              fields.
            </p>
            <form onSubmit={handleSaveIntegration} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {editingIntegration.providerKey === 'ai_assistant'
                    ? 'Ollama Server URL (Non-Secret)'
                    : 'Host / Webhook URL (Non-Secret)'}
                </label>
                <input
                  type="text"
                  value={endpointInput}
                  onChange={(e) => setEndpointInput(e.target.value)}
                  placeholder={
                    editingIntegration.providerKey === 'ai_assistant'
                      ? 'http://127.0.0.1:11434'
                      : 'http://localhost:1025 or http://localhost:5678'
                  }
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              {editingIntegration.providerKey === 'ai_assistant' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ollama Model Tag (Recommended: qwen3:4b)
                  </label>
                  <input
                    type="text"
                    required
                    value={modelInput}
                    onChange={(e) => setModelInput(e.target.value)}
                    placeholder="qwen3:4b"
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Default Sender / Account Identifier
                  </label>
                  <input
                    type="text"
                    value={senderEmailInput}
                    onChange={(e) => setSenderEmailInput(e.target.value)}
                    placeholder="outreach@youragency.com"
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingIntegration(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingIntegration}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingIntegration ? 'Saving...' : 'Save Configuration'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

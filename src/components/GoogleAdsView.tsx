import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Globe,
  Link2,
  MapPin,
  Megaphone,
  Pause,
  Pencil,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Unlink,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  disconnectGoogleAds,
  getGoogleAdsAccessToken,
  getGoogleAdsProfile,
  type GoogleAdsProfile,
  signInWithGoogleAds,
} from '../lib/google-ads';
import {
  buildLocalAdKeywords,
  formatCustomerId,
  type PaidVsOrganicSummary,
  sanitizeExternalHttpUrl,
} from '../lib/google-ads-analytics';
import { canAccessModule, resolveEffectivePermissions } from '../lib/permissions';
import type { OrganizationSummary } from '../types/os';
import {
  EmptyState,
  KpiMetricCard,
  ModalFrame,
  PageHeader,
  SkeletonCards,
} from './ui/Primitives';

interface BusinessOption {
  id: number;
  name: string;
  industry: string;
  city: string;
  state: string;
  website: string;
  phone: string;
  status: string;
}

interface GoogleAdsAccountRow {
  id: number;
  businessId: number | null;
  customerId: string;
  loginCustomerId: string;
  accountName: string;
  currencyCode: string;
  timeZone: string;
  monthlyBudgetCents: number;
  status: string;
  lastSyncedAt: string | null;
  syncError: string;
  createdAt: string;
}

interface GoogleAdsCampaignRow {
  id: number;
  googleAdsAccountId: number;
  businessId: number | null;
  externalCampaignId: string;
  name: string;
  campaignType: 'LOCAL_SEARCH' | 'PERFORMANCE_MAX' | 'CALL_ONLY' | 'MAPS_LOCAL' | string;
  status: 'ENABLED' | 'PAUSED' | 'DRAFT' | string;
  dailyBudgetCents: number;
  targetLocation: string;
  targetRadiusMiles: number;
  keywords: string[];
  landingUrl: string;
  utmCampaign: string;
  impressions: number;
  clicks: number;
  costCents: number;
  conversions: number;
  conversionValueCents: number;
  phoneCalls: number;
  directionClicks: number;
  lastSyncedAt: string | null;
}

interface StudioSiteOption {
  id: number;
  businessId: number | null;
  name: string;
  slug: string;
  status: string;
}

interface LandingPageOption {
  id: number;
  businessId: number | null;
  title: string;
  slug: string;
  status: string;
}

interface GoogleAdsWorkspaceResponse {
  accounts: GoogleAdsAccountRow[];
  campaigns: GoogleAdsCampaignRow[];
  businesses: BusinessOption[];
  studioSites: StudioSiteOption[];
  landingPages: LandingPageOption[];
  serverConfig: {
    hasDeveloperToken: boolean;
    hasLoginCustomerId: boolean;
    apiVersion: string;
  };
  paidVsOrganic: PaidVsOrganicSummary;
}

interface AccessibleCustomerOption {
  customerId: string;
  formattedId: string;
  resourceName: string;
}

interface ConfirmationDialogState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'danger' | 'primary';
  onConfirm: () => Promise<void>;
}

const CAMPAIGN_TYPE_LABELS: Record<string, string> = {
  LOCAL_SEARCH: 'Local Search Ads',
  PERFORMANCE_MAX: 'Performance Max (Local)',
  CALL_ONLY: 'Emergency Call-Only',
  MAPS_LOCAL: 'Google Maps Local Boost',
};

function formatUsd(cents: number, fractionDigits = 0): string {
  return (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Not synced yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface GoogleAdsViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function GoogleAdsView({ activeOrg, activeRole, onNotify }: GoogleAdsViewProps) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<GoogleAdsWorkspaceResponse | null>(null);
  const [selectedBusinessId, setSelectedBusinessId] = useState<string>('');

  // Google Ads OAuth session (strictly in-memory token)
  const [adsProfile, setAdsProfile] = useState<GoogleAdsProfile | null>(() => getGoogleAdsProfile());
  const [connectingGoogle, setConnectingGoogle] = useState(false);

  // Syncing state
  const [syncingAccountId, setSyncingAccountId] = useState<number | null>(null);
  const [loadingAccessible, setLoadingAccessible] = useState(false);
  const [accessibleCustomers, setAccessibleCustomers] = useState<AccessibleCustomerOption[]>([]);

  // Link Account Modal
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkBizId, setLinkBizId] = useState('');
  const [linkCustomerId, setLinkCustomerId] = useState('');
  const [linkLoginCustomerId, setLinkLoginCustomerId] = useState('');
  const [linkAccountName, setLinkAccountName] = useState('');
  const [linkBudgetUsd, setLinkBudgetUsd] = useState('1500');
  const [linkingAccount, setLinkingAccount] = useState(false);

  // Create Campaign Modal
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campAccountId, setCampAccountId] = useState('');
  const [campName, setCampName] = useState('');
  const [campType, setCampType] = useState<'LOCAL_SEARCH' | 'PERFORMANCE_MAX' | 'CALL_ONLY' | 'MAPS_LOCAL'>('LOCAL_SEARCH');
  const [campStatus, setCampStatus] = useState<'DRAFT' | 'ENABLED' | 'PAUSED'>('ENABLED');
  const [campDailyBudgetUsd, setCampDailyBudgetUsd] = useState('50');
  const [campLocation, setCampLocation] = useState('');
  const [campRadiusMiles, setCampRadiusMiles] = useState('25');
  const [campLandingUrl, setCampLandingUrl] = useState('');
  const [campKeywordsText, setCampKeywordsText] = useState('');
  const [creatingCampaign, setCreatingCampaign] = useState(false);

  // Edit Campaign & Metrics Modal
  const [editingCampaign, setEditingCampaign] = useState<GoogleAdsCampaignRow | null>(null);
  const [editStatus, setEditStatus] = useState<'DRAFT' | 'ENABLED' | 'PAUSED'>('ENABLED');
  const [editDailyBudgetUsd, setEditDailyBudgetUsd] = useState('50');
  const [editLocation, setEditLocation] = useState('');
  const [editImpressions, setEditImpressions] = useState('0');
  const [editClicks, setEditClicks] = useState('0');
  const [editSpendUsd, setEditSpendUsd] = useState('0');
  const [editConversions, setEditConversions] = useState('0');
  const [editConvValueUsd, setEditConvValueUsd] = useState('0');
  const [editPhoneCalls, setEditPhoneCalls] = useState('0');
  const [editDirectionClicks, setEditDirectionClicks] = useState('0');
  const [savingCampaign, setSavingCampaign] = useState(false);

  // Explicit Confirmation Dialog before destructive / mutating actions
  const [confirmState, setConfirmState] = useState<ConfirmationDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const canWrite = useMemo(() => {
    const permissions = resolveEffectivePermissions({
      role: activeRole,
      accountType: activeOrg.accountType,
      enabledModules: activeOrg.enabledModules,
      modulePermissions: activeOrg.modulePermissions,
    });
    return canAccessModule(permissions, 'google_ads', 'write') && activeOrg.status === 'ACTIVE';
  }, [
    activeRole,
    activeOrg.accountType,
    activeOrg.enabledModules,
    activeOrg.modulePermissions,
    activeOrg.status,
  ]);

  const loadWorkspace = useCallback(
    async (bizFilter?: string) => {
      setLoading(true);
      try {
        const query = bizFilter ? `?businessId=${encodeURIComponent(bizFilter)}` : '';
        const res = await apiRequest<GoogleAdsWorkspaceResponse>(`/api/google-ads${query}`);
        setData(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to load Google Ads workspace.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [activeOrg.id, onNotify],
  );

  useEffect(() => {
    loadWorkspace(selectedBusinessId || undefined);
  }, [selectedBusinessId, loadWorkspace]);

  const businessMap = useMemo(() => {
    return new Map((data?.businesses || []).map((b) => [b.id, b]));
  }, [data?.businesses]);

  const filteredAccounts = useMemo(() => {
    const accounts = data?.accounts || [];
    if (!selectedBusinessId) return accounts;
    const bizId = Number(selectedBusinessId);
    return accounts.filter((a) => a.businessId === bizId);
  }, [data?.accounts, selectedBusinessId]);

  const filteredCampaigns = useMemo(() => {
    const campaigns = data?.campaigns || [];
    if (!selectedBusinessId) return campaigns;
    const bizId = Number(selectedBusinessId);
    return campaigns.filter((c) => c.businessId === bizId);
  }, [data?.campaigns, selectedBusinessId]);

  async function handleGoogleAdsSignIn() {
    setConnectingGoogle(true);
    try {
      const { user } = await signInWithGoogleAds();
      const profile: GoogleAdsProfile = {
        email: user.email,
        displayName: user.displayName,
        photoURL: user.photoURL,
      };
      setAdsProfile(profile);
      await apiRequest('/api/integrations/google_ads', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'verify',
          config: { connectedEmail: user.email || '' },
        }),
      }).catch(() => undefined);
      onNotify(`Signed in to Google Ads (${user.email || 'Google account'}).`);
      await loadWorkspace(selectedBusinessId || undefined);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Ads sign-in failed.', 'error');
    } finally {
      setConnectingGoogle(false);
    }
  }

  async function handleGoogleAdsDisconnect() {
    disconnectGoogleAds();
    setAdsProfile(null);
    setAccessibleCustomers([]);
    await apiRequest('/api/integrations/google_ads', {
      method: 'PATCH',
      body: JSON.stringify({ action: 'disconnect', config: {} }),
    }).catch(() => undefined);
    onNotify('Disconnected Google Ads OAuth session.');
  }

  async function handleFetchAccessibleCustomers() {
    const token = getGoogleAdsAccessToken();
    if (!token) {
      onNotify('Click "Sign in with Google" first to list your accessible Google Ads accounts.', 'error');
      return;
    }
    setLoadingAccessible(true);
    try {
      const res = await apiRequest<{ customers: AccessibleCustomerOption[] }>(
        '/api/google-ads/accessible-customers',
        {
          headers: { 'x-google-ads-access-token': token },
        },
      );
      setAccessibleCustomers(res.customers);
      if (res.customers.length === 0) {
        onNotify('No accessible Google Ads customer IDs returned for this Google account.', 'error');
      } else {
        onNotify(`Loaded ${res.customers.length} accessible Google Ads customer ID(s).`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to fetch accessible Google Ads accounts.', 'error');
    } finally {
      setLoadingAccessible(false);
    }
  }

  function openLinkAccountModal() {
    const defaultBiz =
      (selectedBusinessId && businessMap.get(Number(selectedBusinessId))) ||
      data?.businesses[0];
    setLinkBizId(defaultBiz ? String(defaultBiz.id) : '');
    setLinkAccountName(defaultBiz ? `${defaultBiz.name} — Google Ads` : '');
    setLinkCustomerId('');
    setLinkLoginCustomerId('');
    setLinkBudgetUsd('1500');
    setLinkModalOpen(true);
  }

  async function handleLinkAccountSubmit(e: FormEvent) {
    e.preventDefault();
    const bizId = Number(linkBizId);
    if (!Number.isInteger(bizId) || bizId <= 0) {
      onNotify('Select a client business to link.', 'error');
      return;
    }
    setLinkingAccount(true);
    try {
      await apiRequest('/api/google-ads/accounts', {
        method: 'POST',
        body: JSON.stringify({
          businessId: bizId,
          customerId: linkCustomerId.trim(),
          loginCustomerId: linkLoginCustomerId.trim(),
          accountName: linkAccountName.trim(),
          monthlyBudgetCents: Math.max(0, Math.round((Number(linkBudgetUsd) || 0) * 100)),
        }),
      });
      setLinkModalOpen(false);
      onNotify('Client Google Ads account linked.');
      await loadWorkspace(selectedBusinessId || undefined);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not link Google Ads account.', 'error');
    } finally {
      setLinkingAccount(false);
    }
  }

  async function handleSyncAccount(account: GoogleAdsAccountRow) {
    const token = getGoogleAdsAccessToken();
    if (!token) {
      onNotify('Sign in with Google Ads first to run a live campaign sync.', 'error');
      return;
    }
    setSyncingAccountId(account.id);
    try {
      const res = await apiRequest<{ syncedCampaignsCount: number }>(
        `/api/google-ads/accounts/${account.id}/sync`,
        {
          method: 'POST',
          headers: { 'x-google-ads-access-token': token },
        },
      );
      onNotify(`Synced ${res.syncedCampaignsCount} campaign(s) from ${account.accountName}.`);
      await loadWorkspace(selectedBusinessId || undefined);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Ads sync failed.', 'error');
      await loadWorkspace(selectedBusinessId || undefined);
    } finally {
      setSyncingAccountId(null);
    }
  }

  function requestUnlinkAccount(account: GoogleAdsAccountRow) {
    setConfirmState({
      title: `Unlink Google Ads account ${formatCustomerId(account.customerId)}?`,
      description: `This removes "${account.accountName}" and its tracked campaigns from ${activeOrg.name}. Historical CRM contacts remain preserved.`,
      confirmLabel: 'Unlink Account',
      tone: 'danger',
      onConfirm: async () => {
        await apiRequest(`/api/google-ads/accounts/${account.id}`, { method: 'DELETE' });
        onNotify(`Unlinked "${account.accountName}".`);
        await loadWorkspace(selectedBusinessId || undefined);
      },
    });
  }

  function populateCampaignDefaultsForAccount(accountIdStr: string) {
    setCampAccountId(accountIdStr);
    const acc = data?.accounts.find((a) => String(a.id) === accountIdStr);
    const biz = acc?.businessId ? businessMap.get(acc.businessId) : undefined;
    if (!biz) return;

    const cityState = [biz.city, biz.state].filter(Boolean).join(', ');
    setCampLocation(cityState || 'Local Service Area');
    setCampName(`${biz.name} — ${biz.industry} Local Search`);
    setCampKeywordsText(
      buildLocalAdKeywords({
        industry: biz.industry,
        businessName: biz.name,
        city: biz.city,
        state: biz.state,
      }).join('\n'),
    );

    const matchingSite = data?.studioSites.find((s) => s.businessId === biz.id);
    if (matchingSite) {
      setCampLandingUrl(`${window.location.origin}/site/${activeOrg.slug}/${matchingSite.slug}`);
    } else if (biz.website) {
      setCampLandingUrl(biz.website);
    }
  }

  function openCreateCampaignModal() {
    const firstAcc = filteredAccounts[0] || data?.accounts[0];
    if (!firstAcc) {
      onNotify('Link a client Google Ads account first before creating a campaign.', 'error');
      openLinkAccountModal();
      return;
    }
    setCampType('LOCAL_SEARCH');
    setCampStatus('ENABLED');
    setCampDailyBudgetUsd('50');
    setCampRadiusMiles('25');
    populateCampaignDefaultsForAccount(String(firstAcc.id));
    setCampaignModalOpen(true);
  }

  function handleAutoGenerateKeywords() {
    const acc = data?.accounts.find((a) => String(a.id) === campAccountId);
    const biz = acc?.businessId ? businessMap.get(acc.businessId) : undefined;
    const generated = buildLocalAdKeywords({
      industry: biz?.industry || activeOrg.industryFocus,
      businessName: biz?.name,
      city: campLocation.split(',')[0]?.trim() || biz?.city,
      state: campLocation.split(',')[1]?.trim() || biz?.state,
    });
    setCampKeywordsText(generated.join('\n'));
  }

  async function handleCreateCampaignSubmit(e: FormEvent) {
    e.preventDefault();
    const accountId = Number(campAccountId);
    if (!Number.isInteger(accountId) || accountId <= 0) {
      onNotify('Select a linked Google Ads account.', 'error');
      return;
    }
    setCreatingCampaign(true);
    try {
      const keywords = campKeywordsText
        .split(/\r?\n|,/)
        .map((k) => k.trim())
        .filter(Boolean)
        .slice(0, 25);

      await apiRequest('/api/google-ads/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          googleAdsAccountId: accountId,
          name: campName.trim(),
          campaignType: campType,
          status: campStatus,
          dailyBudgetCents: Math.max(100, Math.round((Number(campDailyBudgetUsd) || 50) * 100)),
          targetLocation: campLocation.trim(),
          targetRadiusMiles: Math.max(1, Math.min(250, Number(campRadiusMiles) || 25)),
          keywords,
          landingUrl: campLandingUrl.trim(),
        }),
      });
      setCampaignModalOpen(false);
      onNotify('Local visibility campaign created with UTM attribution tracking.');
      await loadWorkspace(selectedBusinessId || undefined);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create campaign.', 'error');
    } finally {
      setCreatingCampaign(false);
    }
  }

  function openEditCampaignModal(camp: GoogleAdsCampaignRow) {
    setEditingCampaign(camp);
    setEditStatus((camp.status as 'DRAFT' | 'ENABLED' | 'PAUSED') || 'ENABLED');
    setEditDailyBudgetUsd(String(Math.round(camp.dailyBudgetCents / 100)));
    setEditLocation(camp.targetLocation);
    setEditImpressions(String(camp.impressions));
    setEditClicks(String(camp.clicks));
    setEditSpendUsd(String((camp.costCents / 100).toFixed(2)));
    setEditConversions(String(camp.conversions));
    setEditConvValueUsd(String((camp.conversionValueCents / 100).toFixed(0)));
    setEditPhoneCalls(String(camp.phoneCalls));
    setEditDirectionClicks(String(camp.directionClicks));
  }

  async function handleSaveCampaignEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingCampaign) return;
    setSavingCampaign(true);
    try {
      const token = getGoogleAdsAccessToken();
      await apiRequest(`/api/google-ads/campaigns/${editingCampaign.id}`, {
        method: 'PATCH',
        headers: token ? { 'x-google-ads-access-token': token } : undefined,
        body: JSON.stringify({
          status: editStatus,
          dailyBudgetCents: Math.max(100, Math.round((Number(editDailyBudgetUsd) || 50) * 100)),
          targetLocation: editLocation.trim(),
          impressions: Math.max(0, Math.round(Number(editImpressions) || 0)),
          clicks: Math.max(0, Math.round(Number(editClicks) || 0)),
          costCents: Math.max(0, Math.round((Number(editSpendUsd) || 0) * 100)),
          conversions: Math.max(0, Math.round(Number(editConversions) || 0)),
          conversionValueCents: Math.max(0, Math.round((Number(editConvValueUsd) || 0) * 100)),
          phoneCalls: Math.max(0, Math.round(Number(editPhoneCalls) || 0)),
          directionClicks: Math.max(0, Math.round(Number(editDirectionClicks) || 0)),
        }),
      });
      setEditingCampaign(null);
      onNotify('Campaign settings and metrics updated.');
      await loadWorkspace(selectedBusinessId || undefined);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update campaign.', 'error');
    } finally {
      setSavingCampaign(false);
    }
  }

  function requestToggleCampaignStatus(camp: GoogleAdsCampaignRow) {
    const nextStatus = camp.status === 'ENABLED' ? 'PAUSED' : 'ENABLED';
    const actionVerb = nextStatus === 'PAUSED' ? 'Pause' : 'Enable';
    setConfirmState({
      title: `${actionVerb} "${camp.name}"?`,
      description: camp.externalCampaignId
        ? `Confirm ${actionVerb.toLowerCase()}ing this campaign. If signed into Google Ads with an active Developer Token, this change will also sync to your linked Google Ads campaign.`
        : `Confirm switching this local visibility campaign status to ${nextStatus}.`,
      confirmLabel: `${actionVerb} Campaign`,
      tone: 'primary',
      onConfirm: async () => {
        const token = getGoogleAdsAccessToken();
        const res = await apiRequest<{ remoteSyncMessage?: string }>(
          `/api/google-ads/campaigns/${camp.id}`,
          {
            method: 'PATCH',
            headers: token ? { 'x-google-ads-access-token': token } : undefined,
            body: JSON.stringify({ status: nextStatus, syncRemote: Boolean(camp.externalCampaignId) }),
          },
        );
        onNotify(res.remoteSyncMessage || `Campaign updated to ${nextStatus}.`);
        await loadWorkspace(selectedBusinessId || undefined);
      },
    });
  }

  function requestDeleteCampaign(camp: GoogleAdsCampaignRow) {
    setConfirmState({
      title: `Delete "${camp.name}"?`,
      description:
        'This removes the campaign record and its ad metrics from Paid vs. Organic reporting inside LocalGrowth OS.',
      confirmLabel: 'Delete Campaign',
      tone: 'danger',
      onConfirm: async () => {
        await apiRequest(`/api/google-ads/campaigns/${camp.id}`, { method: 'DELETE' });
        onNotify(`Deleted campaign "${camp.name}".`);
        await loadWorkspace(selectedBusinessId || undefined);
      },
    });
  }

  const pvo = data?.paidVsOrganic;

  // Destination website presets for selected account's client business
  const selectedCampBusiness = useMemo(() => {
    const acc = data?.accounts.find((a) => String(a.id) === campAccountId);
    return acc?.businessId ? businessMap.get(acc.businessId) ?? null : null;
  }, [campAccountId, data?.accounts, businessMap]);

  const destinationPresets = useMemo(() => {
    if (!data || !selectedCampBusiness) return [];
    const presets: Array<{ label: string; url: string }> = [];
    if (selectedCampBusiness.website) {
      presets.push({
        label: 'Client Website',
        url: selectedCampBusiness.website,
      });
    }
    data.studioSites
      .filter((s) => s.businessId === selectedCampBusiness.id)
      .forEach((s) => {
        presets.push({
          label: `Studio Site: ${s.name}`,
          url: `${window.location.origin}/site/${activeOrg.slug}/${s.slug}`,
        });
      });
    data.landingPages
      .filter((p) => p.businessId === selectedCampBusiness.id)
      .forEach((p) => {
        presets.push({
          label: `Funnel: ${p.title}`,
          url: `${window.location.origin}/?site=${encodeURIComponent(activeOrg.slug)}/${encodeURIComponent(p.slug)}`,
        });
      });
    return presets;
  }, [data, selectedCampBusiness, activeOrg.slug]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google Ads & Local Visibility"
        subtitle={
          <>
            <span>{activeOrg.name}</span>
            <span>·</span>
            <span>Link client ad accounts, boost local search visibility, and compare Paid vs. Organic ROI</span>
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {data && data.businesses.length > 0 && (
              <select
                aria-label="Filter by client business"
                value={selectedBusinessId}
                onChange={(e) => setSelectedBusinessId(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <option value="">All Client Businesses ({data.businesses.length})</option>
                {data.businesses.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}

            {adsProfile?.email ? (
              <div className="h-9 px-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs font-medium inline-flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="truncate max-w-[160px]">{adsProfile.email}</span>
                <button
                  type="button"
                  onClick={handleGoogleAdsDisconnect}
                  className="text-[11px] font-semibold text-emerald-700 hover:text-red-600 ml-1"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleAdsSignIn}
                disabled={connectingGoogle}
                className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-2 shadow-2xs disabled:opacity-50 whitespace-nowrap"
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
                <span>{connectingGoogle ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
            )}

            {canWrite && (
              <>
                <button
                  type="button"
                  onClick={openLinkAccountModal}
                  className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Link2 className="w-3.5 h-3.5 text-blue-600" />
                  <span>Link Ad Account</span>
                </button>

                <button
                  type="button"
                  onClick={openCreateCampaignModal}
                  className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Local Campaign</span>
                </button>
              </>
            )}
          </div>
        }
      />

      {data && !data.serverConfig.hasDeveloperToken && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <strong>Server Developer Token Not Configured:</strong> Client Google Ads linking, UTM-tracked
            local campaign planning, and Paid vs. Organic CRM attribution are ready now. To pull live
            spend/click streams directly from the Google Ads API, add{' '}
            <code className="font-mono bg-amber-100/80 px-1 py-0.5 rounded">
              GOOGLE_ADS_DEVELOPER_TOKEN
            </code>{' '}
            to your server environment variables and sign in with Google Ads above.
          </div>
        </div>
      )}

      {loading || !data || !pvo ? (
        <SkeletonCards count={4} />
      ) : (
        <>
          {/* KPI Summary Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiMetricCard
              label="Paid Ad Spend & ROAS"
              value={formatUsd(pvo.paid.spendCents)}
              icon={<Megaphone className="w-4 h-4 text-blue-600" />}
              accentTone="brand"
              detail={`${pvo.paid.roas}x ROAS · ${pvo.paid.clicks.toLocaleString()} clicks (${pvo.paid.ctrPercent}% CTR)`}
            />
            <KpiMetricCard
              label="Paid Conversions & CPL"
              value={pvo.paid.conversions.toLocaleString()}
              icon={<Target className="w-4 h-4 text-blue-600" />}
              detail={`CPL: ${pvo.paid.cplCents > 0 ? formatUsd(pvo.paid.cplCents, 2) : '—'} · ${pvo.paid.phoneCalls} phone calls`}
            />
            <KpiMetricCard
              label="Organic Leads & Visibility"
              value={pvo.organic.organicLeads.toLocaleString()}
              icon={<MapPin className="w-4 h-4 text-emerald-600" />}
              accentTone="success"
              detail={`Avg GBP: ${pvo.organic.avgGbpScore}% · ${pvo.organic.websiteViews.toLocaleString()} page views`}
            />
            <KpiMetricCard
              label="Paid vs. Organic Split"
              value={`${pvo.blended.paidLeadSharePercent}% / ${pvo.blended.organicLeadSharePercent}%`}
              icon={<TrendingUp className="w-4 h-4 text-slate-700" />}
              detail={`${pvo.blended.totalLeads} total leads · Blended CPL ${pvo.blended.blendedCplCents > 0 ? formatUsd(pvo.blended.blendedCplCents, 2) : '—'}`}
            />
          </div>

          {/* Paid vs. Organic Performance Comparison Matrix */}
          <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-blue-600" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Paid vs. Organic Performance Measurement
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Compares Google Ads paid acquisition against Google Business Profile, Website Studio SEO, and CRM organic leads
                  </p>
                </div>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-600">
                Total Attributed Value: <strong className="text-slate-900">{formatUsd(pvo.blended.totalAttributedValueCents)}</strong>
              </div>
            </div>

            <div className="p-5 space-y-5">
              {/* Visual Split Bar */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-blue-700 tabular-nums">
                    Paid (Google Ads): {pvo.paid.conversions} leads ({pvo.blended.paidLeadSharePercent}%)
                  </span>
                  <span className="text-emerald-700 tabular-nums">
                    Organic (GBP + SEO): {pvo.organic.organicLeads} leads ({pvo.blended.organicLeadSharePercent}%)
                  </span>
                </div>
                <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
                  <div
                    className="h-full bg-blue-600 transition-all"
                    style={{
                      width: `${pvo.blended.totalLeads > 0 ? pvo.blended.paidLeadSharePercent : 50}%`,
                    }}
                  />
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{
                      width: `${pvo.blended.totalLeads > 0 ? pvo.blended.organicLeadSharePercent : 50}%`,
                    }}
                  />
                </div>
              </div>

              {/* Side-by-Side Comparison Columns */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="border border-blue-100 bg-blue-50/40 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-blue-950 uppercase tracking-wider">
                      Paid Channel — Google Ads
                    </h3>
                    <span className="text-xs font-mono font-semibold text-blue-700 tabular-nums">
                      {pvo.paid.activeCampaignsCount} active campaigns
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500">Impressions</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {pvo.paid.impressions.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Paid Clicks / Avg CPC</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {pvo.paid.clicks.toLocaleString()} ({pvo.paid.avgCpcCents > 0 ? formatUsd(pvo.paid.avgCpcCents, 2) : '—'})
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Phone Calls / Maps</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {pvo.paid.phoneCalls} calls · {pvo.paid.directionClicks} dirs
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Ad Spend</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatUsd(pvo.paid.spendCents)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Cost Per Lead (CPL)</div>
                      <div className="font-mono font-semibold text-blue-700 tabular-nums">
                        {pvo.paid.cplCents > 0 ? formatUsd(pvo.paid.cplCents, 2) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Paid Revenue / ROAS</div>
                      <div className="font-mono font-semibold text-emerald-700 tabular-nums">
                        {formatUsd(pvo.paid.attributedRevenueCents)} ({pvo.paid.roas}x)
                      </div>
                    </div>
                  </div>
                </div>

                <div className="border border-emerald-100 bg-emerald-50/40 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-emerald-950 uppercase tracking-wider">
                      Organic Channel — GBP &amp; SEO
                    </h3>
                    <span className="text-xs font-mono font-semibold text-emerald-700 tabular-nums">
                      {pvo.organic.publishedPagesCount} published pages
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500">Website / Funnel Views</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {pvo.organic.websiteViews.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">GBP Avg Completeness</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {pvo.organic.avgGbpScore}% ({pvo.organic.gbpProfilesCount} profiles)
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Customer Reviews</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {pvo.organic.reviewsCount} ({pvo.organic.avgRating || '—'}★)
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Organic CRM Leads</div>
                      <div className="font-mono font-semibold text-emerald-700 tabular-nums">
                        {pvo.organic.organicLeads.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Organic Direct Ad Spend</div>
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">$0</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Organic Won Value</div>
                      <div className="font-mono font-semibold text-emerald-700 tabular-nums">
                        {formatUsd(pvo.organic.organicWonDealsValueCents)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Linked Client Google Ads Accounts */}
          <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Linked Client Google Ads Accounts
                </h2>
                <p className="text-[11px] text-slate-500">
                  Each Google Ads Customer ID maps directly to a client business for isolated spend and lead reporting
                </p>
              </div>
              {canWrite && (
                <button
                  type="button"
                  onClick={openLinkAccountModal}
                  className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Link Account</span>
                </button>
              )}
            </div>

            {filteredAccounts.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  icon={<Link2 className="w-5 h-5" />}
                  title="No Google Ads Accounts Linked Yet"
                  description="Link a client business to its 10-digit Google Ads Customer ID to launch local visibility campaigns and track Paid vs. Organic performance."
                  action={
                    canWrite ? (
                      <button
                        type="button"
                        onClick={openLinkAccountModal}
                        className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Link Client Ad Account</span>
                      </button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredAccounts.map((acc) => {
                  const biz = acc.businessId ? businessMap.get(acc.businessId) : null;
                  const accCampaigns = filteredCampaigns.filter(
                    (c) => c.googleAdsAccountId === acc.id,
                  );
                  return (
                    <div
                      key={acc.id}
                      className="px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 hover:bg-slate-50/70"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">
                            {acc.accountName}
                          </span>
                          <span className="font-mono text-xs text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                            ID: {formatCustomerId(acc.customerId)}
                          </span>
                          {biz && (
                            <span className="text-xs text-blue-700 font-medium">
                              · {biz.name} ({[biz.city, biz.state].filter(Boolean).join(', ') || biz.industry})
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
                          <span>Monthly Target: {formatUsd(acc.monthlyBudgetCents)}</span>
                          <span>{accCampaigns.length} campaign(s)</span>
                          <span>Last Synced: {formatDateTime(acc.lastSyncedAt)}</span>
                        </div>
                        {acc.syncError && (
                          <div className="text-[11px] text-amber-700">{acc.syncError}</div>
                        )}
                      </div>

                      {canWrite && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleSyncAccount(acc)}
                            disabled={syncingAccountId === acc.id}
                            className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${syncingAccountId === acc.id ? 'animate-spin' : ''}`}
                            />
                            <span>
                              {syncingAccountId === acc.id ? 'Syncing...' : 'Sync Live Metrics'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => requestUnlinkAccount(acc)}
                            className="h-8 px-2.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-xs font-medium inline-flex items-center gap-1"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                            <span>Unlink</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Local Visibility Campaigns */}
          <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Local Visibility Campaigns
                </h2>
                <p className="text-[11px] text-slate-500">
                  Geo-targeted Search, Maps Local Boost, and Call-Only campaigns linked with UTM attribution to your client websites
                </p>
              </div>
              {canWrite && (
                <button
                  type="button"
                  onClick={openCreateCampaignModal}
                  className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Campaign</span>
                </button>
              )}
            </div>

            {filteredCampaigns.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No Google Ads campaigns tracked yet. Click &ldquo;New Local Campaign&rdquo; to generate local high-intent keywords, radius targeting, and UTM website tracking.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredCampaigns.map((camp) => {
                  const biz = camp.businessId ? businessMap.get(camp.businessId) : null;
                  const safeUrl = sanitizeExternalHttpUrl(camp.landingUrl);
                  const cpl =
                    camp.conversions > 0 ? Math.round(camp.costCents / camp.conversions) : 0;
                  return (
                    <div key={camp.id} className="p-5 space-y-3 hover:bg-slate-50/50">
                      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">{camp.name}</span>
                            <span
                              className={`text-[11px] font-semibold ${
                                camp.status === 'ENABLED'
                                  ? 'text-emerald-700'
                                  : camp.status === 'PAUSED'
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              · {camp.status}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              · {CAMPAIGN_TYPE_LABELS[camp.campaignType] || camp.campaignType}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                            {biz && <span className="font-medium text-slate-800">{biz.name}</span>}
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-slate-400" />
                              {camp.targetLocation || 'Local Area'} ({camp.targetRadiusMiles} mi radius)
                            </span>
                            <span className="font-mono tabular-nums">
                              Budget: {formatUsd(camp.dailyBudgetCents)}/day
                            </span>
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 truncate max-w-[260px]"
                              >
                                <Globe className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{safeUrl}</span>
                                <ArrowUpRight className="w-3 h-3 shrink-0" />
                              </a>
                            )}
                          </div>
                        </div>

                        {canWrite && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditCampaignModal(camp)}
                              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Edit &amp; Metrics</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => requestToggleCampaignStatus(camp)}
                              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1"
                            >
                              {camp.status === 'ENABLED' ? (
                                <>
                                  <Pause className="w-3.5 h-3.5 text-amber-600" />
                                  <span>Pause</span>
                                </>
                              ) : (
                                <>
                                  <Play className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>Enable</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => requestDeleteCampaign(camp)}
                              aria-label={`Delete ${camp.name}`}
                              className="h-8 w-8 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Campaign Metric Strip */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 bg-slate-50/80 border border-slate-200/80 rounded-lg px-3.5 py-2.5 text-xs">
                        <div>
                          <div className="text-[11px] text-slate-500">Impressions</div>
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {camp.impressions.toLocaleString()}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500">Clicks</div>
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {camp.clicks.toLocaleString()}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500">Spend</div>
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatUsd(camp.costCents)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500">Conversions</div>
                          <div className="font-mono font-semibold text-blue-700 tabular-nums">
                            {camp.conversions.toLocaleString()}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500">CPL</div>
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {cpl > 0 ? formatUsd(cpl, 2) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500">Phone Calls / Maps</div>
                          <div className="font-mono font-semibold text-emerald-700 tabular-nums inline-flex items-center gap-1">
                            <PhoneCall className="w-3 h-3" />
                            {camp.phoneCalls} / {camp.directionClicks}
                          </div>
                        </div>
                      </div>

                      {camp.keywords.length > 0 && (
                        <div className="text-[11px] text-slate-500">
                          <span className="font-medium text-slate-600">Target Keywords: </span>
                          {camp.keywords.slice(0, 6).join(' · ')}
                          {camp.keywords.length > 6 ? ` (+${camp.keywords.length - 6} more)` : ''}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Per-Client Paid vs. Organic Attribution Table */}
          <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Client-by-Client Paid vs. Organic Attribution
                </h2>
                <p className="text-[11px] text-slate-500">
                  Click any client row to focus the dashboard on that business&apos;s Google Ads and organic visibility
                </p>
              </div>
              {selectedBusinessId && (
                <button
                  type="button"
                  onClick={() => setSelectedBusinessId('')}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700"
                >
                  Clear Filter
                </button>
              )}
            </div>

            {pvo.byBusiness.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Add client businesses in CRM or Lead Finder to compare Paid vs. Organic results per client.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-4">Client Business</th>
                      <th className="py-2.5 px-4">Google Ads ID</th>
                      <th className="py-2.5 px-4 text-right">Paid Spend</th>
                      <th className="py-2.5 px-4 text-right">Paid Leads (CPL)</th>
                      <th className="py-2.5 px-4 text-right">Organic Views</th>
                      <th className="py-2.5 px-4 text-right">Organic Leads</th>
                      <th className="py-2.5 px-4 text-right">GBP / Reviews</th>
                      <th className="py-2.5 px-4 text-right">Paid vs. Organic</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {pvo.byBusiness.map((row) => (
                      <tr
                        key={row.businessId}
                        onClick={() =>
                          setSelectedBusinessId((prev) =>
                            prev === String(row.businessId) ? '' : String(row.businessId),
                          )
                        }
                        className={`cursor-pointer hover:bg-slate-50 ${
                          selectedBusinessId === String(row.businessId) ? 'bg-blue-50/50' : ''
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{row.businessName}</div>
                          <div className="text-[11px] text-slate-500">
                            {row.industry}
                            {row.city ? ` · ${row.city}, ${row.state}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600">
                          {row.linkedCustomerId || 'Not Linked'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                          {formatUsd(row.paidSpendCents)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700">
                          {row.paidConversions}
                          {row.paidCplCents > 0 ? ` (${formatUsd(row.paidCplCents, 0)})` : ''}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          {row.organicViews.toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-medium">
                          {row.organicLeads}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                          {row.gbpScore}% · {row.reviewsCount}★
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          {row.totalLeads > 0
                            ? `${row.paidSharePercent}% / ${row.organicSharePercent}%`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* Link Client Google Ads Account Modal */}
      <ModalFrame
        open={linkModalOpen}
        onClose={() => setLinkModalOpen(false)}
        title="Link Client Google Ads Account"
        subtitle="Associate a 10-digit Google Ads Customer ID with a client business in this workspace."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleLinkAccountSubmit} className="space-y-4">
          {adsProfile?.email && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700">
                  Signed in as <strong>{adsProfile.email}</strong>
                </span>
                <button
                  type="button"
                  onClick={handleFetchAccessibleCustomers}
                  disabled={loadingAccessible}
                  className="h-7 px-2.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800"
                >
                  {loadingAccessible ? 'Loading...' : 'Fetch My Google Ads IDs'}
                </button>
              </div>
              {accessibleCustomers.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {accessibleCustomers.map((cust) => (
                    <button
                      key={cust.customerId}
                      type="button"
                      onClick={() => setLinkCustomerId(cust.formattedId)}
                      className="px-2.5 py-1 rounded border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[11px] font-mono text-blue-800"
                    >
                      {cust.formattedId}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Client Business
            </label>
            <select
              required
              value={linkBizId}
              onChange={(e) => {
                setLinkBizId(e.target.value);
                const biz = businessMap.get(Number(e.target.value));
                if (biz) setLinkAccountName(`${biz.name} — Google Ads`);
              }}
              className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs bg-white"
            >
              <option value="">Select client business...</option>
              {(data?.businesses || []).map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name} ({b.industry})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Google Ads Customer ID
              </label>
              <input
                type="text"
                required
                value={linkCustomerId}
                onChange={(e) => setLinkCustomerId(e.target.value)}
                placeholder="123-456-7890"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                MCC Manager ID (Optional)
              </label>
              <input
                type="text"
                value={linkLoginCustomerId}
                onChange={(e) => setLinkLoginCustomerId(e.target.value)}
                placeholder="987-654-3210"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account Label
              </label>
              <input
                type="text"
                required
                value={linkAccountName}
                onChange={(e) => setLinkAccountName(e.target.value)}
                placeholder="Summit Ridge Roofing — Search"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Monthly Budget Target (USD)
              </label>
              <input
                type="number"
                min={0}
                step={50}
                value={linkBudgetUsd}
                onChange={(e) => setLinkBudgetUsd(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setLinkModalOpen(false)}
              className="h-9 px-3.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={linkingAccount}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {linkingAccount ? 'Linking...' : 'Save Linked Account'}
            </button>
          </div>
        </form>
      </ModalFrame>

      {/* Launch Local Visibility Campaign Modal */}
      <ModalFrame
        open={campaignModalOpen}
        onClose={() => setCampaignModalOpen(false)}
        title="Launch Local Visibility Campaign"
        subtitle="Configure geo-targeted keywords, radius targeting, and UTM attribution to your client's website."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleCreateCampaignSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Linked Google Ads Account
              </label>
              <select
                required
                value={campAccountId}
                onChange={(e) => populateCampaignDefaultsForAccount(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs bg-white"
              >
                {(data?.accounts || []).map((acc) => (
                  <option key={acc.id} value={String(acc.id)}>
                    {acc.accountName} ({formatCustomerId(acc.customerId)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Campaign Strategy
              </label>
              <select
                value={campType}
                onChange={(e) =>
                  setCampType(
                    e.target.value as 'LOCAL_SEARCH' | 'PERFORMANCE_MAX' | 'CALL_ONLY' | 'MAPS_LOCAL',
                  )
                }
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="LOCAL_SEARCH">Local Search Ads (High Intent)</option>
                <option value="MAPS_LOCAL">Google Maps &amp; Local Pack Boost</option>
                <option value="CALL_ONLY">Emergency Call-Only Ads</option>
                <option value="PERFORMANCE_MAX">Performance Max for Local Goals</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Campaign Name
              </label>
              <input
                type="text"
                required
                value={campName}
                onChange={(e) => setCampName(e.target.value)}
                placeholder="Austin Emergency Roof Repair — Search"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Daily Budget (USD)
              </label>
              <input
                type="number"
                min={1}
                step={5}
                required
                value={campDailyBudgetUsd}
                onChange={(e) => setCampDailyBudgetUsd(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Target City / Service Area
              </label>
              <input
                type="text"
                value={campLocation}
                onChange={(e) => setCampLocation(e.target.value)}
                placeholder="Austin, TX"
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Radius (Miles)
              </label>
              <input
                type="number"
                min={1}
                max={250}
                value={campRadiusMiles}
                onChange={(e) => setCampRadiusMiles(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-slate-700">
                Destination Website / Landing Page (auto-adds Google Ads UTMs)
              </label>
              <span className="text-[11px] text-slate-500">utm_source=google_ads</span>
            </div>
            <input
              type="url"
              value={campLandingUrl}
              onChange={(e) => setCampLandingUrl(e.target.value)}
              placeholder="https://example.com/roof-inspection"
              className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
            />
            {destinationPresets.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {destinationPresets.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setCampLandingUrl(preset.url)}
                    className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] text-slate-700"
                  >
                    Use {preset.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-slate-700">
                Local High-Intent Keywords (one per line)
              </label>
              <button
                type="button"
                onClick={handleAutoGenerateKeywords}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
              >
                <Sparkles className="w-3 h-3" />
                Auto-Generate Local Keywords
              </button>
            </div>
            <textarea
              rows={4}
              value={campKeywordsText}
              onChange={(e) => setCampKeywordsText(e.target.value)}
              placeholder="roof repair austin&#10;emergency roofer near me"
              className="w-full p-2.5 rounded-lg border border-slate-300 text-xs font-mono"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCampaignModalOpen(false)}
              className="h-9 px-3.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingCampaign}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {creatingCampaign ? 'Creating...' : 'Create Campaign'}
            </button>
          </div>
        </form>
      </ModalFrame>

      {/* Edit Campaign & Performance Metrics Modal */}
      <ModalFrame
        open={Boolean(editingCampaign)}
        onClose={() => setEditingCampaign(null)}
        title={`Update ${editingCampaign?.name || 'Campaign'}`}
        subtitle="Adjust targeting, budget, or record verified campaign performance metrics for Paid vs. Organic comparison."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveCampaignEdit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as 'DRAFT' | 'ENABLED' | 'PAUSED')}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="ENABLED">ENABLED</option>
                <option value="PAUSED">PAUSED</option>
                <option value="DRAFT">DRAFT</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Daily Budget (USD)
              </label>
              <input
                type="number"
                min={1}
                value={editDailyBudgetUsd}
                onChange={(e) => setEditDailyBudgetUsd(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Target Location
              </label>
              <input
                type="text"
                value={editLocation}
                onChange={(e) => setEditLocation(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Impressions</label>
              <input
                type="number"
                min={0}
                value={editImpressions}
                onChange={(e) => setEditImpressions(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Paid Clicks</label>
              <input
                type="number"
                min={0}
                value={editClicks}
                onChange={(e) => setEditClicks(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Spend (USD)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={editSpendUsd}
                onChange={(e) => setEditSpendUsd(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Conversions</label>
              <input
                type="number"
                min={0}
                value={editConversions}
                onChange={(e) => setEditConversions(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Conv. Value (USD)
              </label>
              <input
                type="number"
                min={0}
                value={editConvValueUsd}
                onChange={(e) => setEditConvValueUsd(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone Calls</label>
              <input
                type="number"
                min={0}
                value={editPhoneCalls}
                onChange={(e) => setEditPhoneCalls(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Direction Clicks
              </label>
              <input
                type="number"
                min={0}
                value={editDirectionClicks}
                onChange={(e) => setEditDirectionClicks(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingCampaign(null)}
              className="h-9 px-3.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCampaign}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
            >
              {savingCampaign ? 'Saving...' : 'Save Campaign Metrics'}
            </button>
          </div>
        </form>
      </ModalFrame>

      {/* Explicit Confirmation Dialog for Destructive / Mutating Operations */}
      <ModalFrame
        open={Boolean(confirmState)}
        onClose={() => !confirmBusy && setConfirmState(null)}
        title={confirmState?.title || 'Confirm Action'}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">{confirmState?.description}</p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={confirmBusy}
              onClick={() => setConfirmState(null)}
              className="h-9 px-3.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={confirmBusy}
              onClick={async () => {
                if (!confirmState) return;
                setConfirmBusy(true);
                try {
                  await confirmState.onConfirm();
                  setConfirmState(null);
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : 'Action failed.', 'error');
                } finally {
                  setConfirmBusy(false);
                }
              }}
              className={`h-9 px-4 rounded-lg text-white text-xs font-semibold disabled:opacity-50 ${
                confirmState?.tone === 'danger'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {confirmBusy ? 'Working...' : confirmState?.confirmLabel || 'Confirm'}
            </button>
          </div>
        </div>
      </ModalFrame>
    </div>
  );
}

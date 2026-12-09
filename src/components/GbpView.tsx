import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  ExternalLink,
  Info,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  disconnectGoogleGbp,
  fetchGoogleBusinessLocations,
  getGoogleGbpAccessToken,
  getGoogleGbpProfile,
  type GoogleGbpProfile,
  signInWithGoogleGbp,
} from '../lib/google-gbp';
import type { OrganizationSummary } from '../types/os';

interface GbpProfileRow {
  id: number;
  businessId: number | null;
  businessName: string;
  primaryCategory: string;
  secondaryCategories: string[];
  serviceAreas: string[];
  phone: string;
  website: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  hoursSummary: string;
  gbpListingUrl: string;
  completenessScore: number;
  reviewCount: number;
  averageRating: string;
  photosCount: number;
  postsLast30Days: number;
  verificationStatus: string;
  lastAuditedAt: string | null;
}

interface GbpAuditRow {
  id: number;
  gbpProfileId: number;
  businessName: string;
  auditorName: string;
  overallScore: number;
  checklist: Array<{
    key: string;
    label: string;
    category: string;
    passed: boolean;
    weight: number;
    recommendation: string;
  }>;
  summary: string;
  actionPlanTasksCreated: number;
  createdAt: string;
}

interface BusinessOption {
  id: number;
  name: string;
  industry: string;
  phone: string;
  website: string;
  gbpUrl: string;
  city: string;
  state: string;
}

interface GbpViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function GbpView({ activeOrg, onNotify }: GbpViewProps) {
  const [loading, setLoading] = useState(true);
  const [profiles, setProfiles] = useState<GbpProfileRow[]>([]);
  const [audits, setAudits] = useState<GbpAuditRow[]>([]);
  const [businesses, setBusinesses] = useState<BusinessOption[]>([]);
  const [apiStatus, setApiStatus] = useState<{
    connected: boolean;
    connectedEmail?: string;
    label: string;
    instructions: string;
  } | null>(null);
  const [googleGbpProfile, setGoogleGbpProfile] = useState<GoogleGbpProfile | null>(
    () => getGoogleGbpProfile(),
  );
  const [syncingGoogleGbp, setSyncingGoogleGbp] = useState(false);

  const [selectedProfileId, setSelectedProfileId] = useState<number | null>(null);
  const [createTasksOnAudit, setCreateTasksOnAudit] = useState(true);
  const [runningAuditId, setRunningAuditId] = useState<number | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    businessId: '',
    businessName: '',
    primaryCategory: 'Roofing contractor',
    secondaryCategoriesText: '',
    serviceAreasText: '',
    phone: '',
    website: '',
    city: '',
    state: '',
    hoursSummary: 'Mon–Fri 8:00 AM – 6:00 PM',
    gbpListingUrl: '',
    reviewCount: 0,
    averageRating: '4.8',
    photosCount: 0,
    postsLast30Days: 0,
  });

  const loadGbp = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        profiles: GbpProfileRow[];
        audits: GbpAuditRow[];
        businesses: BusinessOption[];
        apiStatus: {
          connected: boolean;
          connectedEmail?: string;
          label: string;
          instructions: string;
        };
      }>('/api/gbp');
      setProfiles(res.profiles);
      setAudits(res.audits);
      setBusinesses(res.businesses);
      setApiStatus(res.apiStatus);
      if (res.profiles.length > 0) {
        setSelectedProfileId((prev) =>
          prev && res.profiles.some((p) => p.id === prev) ? prev : res.profiles[0].id,
        );
      } else {
        setSelectedProfileId(null);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load GBP workspace.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadGbp();
  }, [loadGbp]);

  function openNewProfile() {
    setEditingId(null);
    setForm({
      businessId: '',
      businessName: '',
      primaryCategory: 'Roofing contractor',
      secondaryCategoriesText: '',
      serviceAreasText: '',
      phone: '',
      website: '',
      city: '',
      state: '',
      hoursSummary: 'Mon–Fri 8:00 AM – 6:00 PM',
      gbpListingUrl: '',
      reviewCount: 0,
      averageRating: '4.8',
      photosCount: 0,
      postsLast30Days: 0,
    });
    setModalOpen(true);
  }

  function openEditProfile(p: GbpProfileRow) {
    setEditingId(p.id);
    setForm({
      businessId: p.businessId ? String(p.businessId) : '',
      businessName: p.businessName,
      primaryCategory: p.primaryCategory,
      secondaryCategoriesText: p.secondaryCategories.join(', '),
      serviceAreasText: p.serviceAreas.join(', '),
      phone: p.phone,
      website: p.website,
      city: p.city,
      state: p.state,
      hoursSummary: p.hoursSummary,
      gbpListingUrl: p.gbpListingUrl,
      reviewCount: p.reviewCount,
      averageRating: p.averageRating,
      photosCount: p.photosCount,
      postsLast30Days: p.postsLast30Days,
    });
    setModalOpen(true);
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    const payload = {
      businessId: form.businessId ? Number(form.businessId) : null,
      businessName: form.businessName,
      primaryCategory: form.primaryCategory,
      secondaryCategories: form.secondaryCategoriesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      serviceAreas: form.serviceAreasText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      phone: form.phone,
      website: form.website,
      city: form.city,
      state: form.state,
      hoursSummary: form.hoursSummary,
      gbpListingUrl: form.gbpListingUrl,
      reviewCount: Number(form.reviewCount),
      averageRating: form.averageRating,
      photosCount: Number(form.photosCount),
      postsLast30Days: Number(form.postsLast30Days),
    };

    try {
      if (editingId) {
        await apiRequest(`/api/gbp/profiles/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onNotify(`Updated GBP profile "${form.businessName}".`);
      } else {
        const res = await apiRequest<{ profile: GbpProfileRow }>('/api/gbp/profiles', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSelectedProfileId(res.profile.id);
        onNotify(`Added GBP profile "${form.businessName}".`);
      }
      setModalOpen(false);
      await loadGbp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save GBP profile.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleRunAudit(profile: GbpProfileRow) {
    setRunningAuditId(profile.id);
    try {
      const res = await apiRequest<{
        audit: GbpAuditRow;
        tasksCreated: number;
      }>(`/api/gbp/profiles/${profile.id}/audit`, {
        method: 'POST',
        body: JSON.stringify({ createRemediationTasks: createTasksOnAudit }),
      });
      onNotify(
        `Completed GBP audit (${res.audit.overallScore}/100)${
          res.tasksCreated > 0 ? ` and created ${res.tasksCreated} optimization tasks.` : '.'
        }`,
      );
      await loadGbp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not run audit.', 'error');
    } finally {
      setRunningAuditId(null);
    }
  }

  async function handleDeleteProfile(id: number) {
    try {
      await apiRequest(`/api/gbp/profiles/${id}`, { method: 'DELETE' });
      onNotify('Deleted GBP profile.');
      await loadGbp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete profile.', 'error');
    }
  }

  async function handleGoogleGbpSignIn() {
    setSyncingGoogleGbp(true);
    try {
      const { user: gUser } = await signInWithGoogleGbp();
      setGoogleGbpProfile({
        email: gUser.email,
        displayName: gUser.displayName,
        photoURL: gUser.photoURL,
      });
      await apiRequest('/api/integrations/google_gbp', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'verify',
          config: { connectedEmail: gUser.email || '' },
        }),
      });
      await loadGbp();
      onNotify(`Signed in with Google (${gUser.email || 'Google Business Profile'}).`);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Google Business Profile sign-in failed.',
        'error',
      );
    } finally {
      setSyncingGoogleGbp(false);
    }
  }

  async function handleSyncGoogleLocations() {
    const token = getGoogleGbpAccessToken();
    if (!token) {
      await handleGoogleGbpSignIn();
      return;
    }
    setSyncingGoogleGbp(true);
    try {
      const locations = await fetchGoogleBusinessLocations(token);
      if (locations.length === 0) {
        onNotify('No Business Profile locations found on this Google account.');
        return;
      }
      let added = 0;
      const existingNames = new Set(profiles.map((p) => p.businessName.toLowerCase()));
      for (const loc of locations) {
        if (existingNames.has(loc.businessName.toLowerCase())) continue;
        await apiRequest('/api/gbp/profiles', {
          method: 'POST',
          body: JSON.stringify(loc),
        });
        added += 1;
      }
      await loadGbp();
      onNotify(
        added > 0
          ? `Imported ${added} Google Business Profile location(s).`
          : 'All Google Business Profile locations are already synced.',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not sync Google locations.', 'error');
    } finally {
      setSyncingGoogleGbp(false);
    }
  }

  async function handleGoogleGbpDisconnect() {
    disconnectGoogleGbp();
    setGoogleGbpProfile(null);
    try {
      await apiRequest('/api/integrations/google_gbp', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'disconnect', config: {} }),
      });
      await loadGbp();
      onNotify('Disconnected Google Business Profile.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Disconnect failed.', 'error');
    }
  }

  const selectedProfile = profiles.find((p) => p.id === selectedProfileId) || null;
  const latestAuditForSelected = selectedProfile
    ? audits.find((a) => a.gbpProfileId === selectedProfile.id) || null
    : null;

  const isGbpSignedIn = Boolean(googleGbpProfile?.email || apiStatus?.connected);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Google Business Profile Audits</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track local NAP completeness, run 10-point GBP optimization audits, and generate client
            action tasks.
          </p>
        </div>
        <button
          type="button"
          onClick={openNewProfile}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 self-start"
        >
          <Plus className="w-4 h-4" />
          Add GBP Profile
        </button>
      </div>

      {/* Google Business Profile Integration Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 text-xs">
        <div className="flex items-start gap-2.5">
          {isGbpSignedIn ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-900">
                {apiStatus?.label || 'Google Business Profile'}
              </span>
              {(googleGbpProfile?.email || apiStatus?.connectedEmail) && (
                <span className="text-[11px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  {googleGbpProfile?.email || apiStatus?.connectedEmail}
                </span>
              )}
            </div>
            <p className="text-slate-600 mt-0.5">
              {apiStatus?.instructions ||
                'Sign in with your Google account to link Google Business Profile locations alongside local 10-point GBP audits.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {googleGbpProfile ? (
            <>
              <button
                type="button"
                onClick={handleSyncGoogleLocations}
                disabled={syncingGoogleGbp}
                className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingGoogleGbp ? 'animate-spin' : ''}`} />
                {syncingGoogleGbp ? 'Syncing...' : 'Sync Locations'}
              </button>
              <button
                type="button"
                onClick={handleGoogleGbpDisconnect}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-red-50 text-xs font-medium text-slate-600 hover:text-red-700 inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                Disconnect
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleGoogleGbpSignIn}
                disabled={syncingGoogleGbp}
                className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 shadow-2xs inline-flex items-center gap-2 disabled:opacity-60"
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
                <span>{syncingGoogleGbp ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
              {apiStatus?.connected && (
                <button
                  type="button"
                  onClick={handleGoogleGbpDisconnect}
                  className="text-xs text-slate-500 hover:text-red-600 font-medium"
                >
                  Disconnect
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading Google Business Profiles...
        </div>
      ) : profiles.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <MapPin className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-semibold text-slate-900">No GBP profiles tracked yet</div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Add a prospect or client profile (pre-filling directly from Lead Finder businesses) to
            score completeness and generate local SEO audit checklists.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Profile List */}
          <div className="lg:col-span-5 space-y-3">
            {profiles.map((p) => {
              const isSelected = p.id === selectedProfileId;
              return (
                <div
                  key={p.id}
                  onClick={() => setSelectedProfileId(p.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setSelectedProfileId(p.id);
                  }}
                  className={`rounded-xl border p-4 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-blue-50/50 border-blue-300'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">{p.businessName}</h3>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {p.primaryCategory}
                        {p.city && p.state ? ` · ${p.city}, ${p.state}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                        {p.completenessScore}/100
                      </div>
                      <div className="text-[11px] text-slate-500">Audit score</div>
                    </div>
                  </div>

                  {/* Score progress bar */}
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-3">
                    <div
                      className={`h-full ${
                        p.completenessScore >= 80
                          ? 'bg-emerald-600'
                          : p.completenessScore >= 50
                            ? 'bg-amber-500'
                            : 'bg-red-500'
                      }`}
                      style={{ width: `${p.completenessScore}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 mt-3 text-[11px] text-slate-500">
                    <span className="font-mono tabular-nums">
                      Photos: {p.photosCount} · Posts/30d: {p.postsLast30Days} · Reviews:{' '}
                      {p.reviewCount} ({p.averageRating}★)
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Audit Workspace */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            {selectedProfile && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">
                        {selectedProfile.businessName}
                      </h2>
                      {selectedProfile.gbpListingUrl && (
                        <a
                          href={selectedProfile.gbpListingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-600 hover:text-blue-700"
                          aria-label="Open GBP listing"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-1 space-y-0.5">
                      <div>
                        Primary: {selectedProfile.primaryCategory}
                        {selectedProfile.secondaryCategories.length > 0 &&
                          ` · Secondary: ${selectedProfile.secondaryCategories.join(', ')}`}
                      </div>
                      <div>
                        Service Areas:{' '}
                        {selectedProfile.serviceAreas.length > 0
                          ? selectedProfile.serviceAreas.join(', ')
                          : 'None configured'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditProfile(selectedProfile)}
                      className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                      aria-label="Edit GBP profile"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteProfile(selectedProfile.id)}
                      className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600"
                      aria-label="Delete GBP profile"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Run Audit Controls */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={createTasksOnAudit}
                      onChange={(e) => setCreateTasksOnAudit(e.target.checked)}
                    />
                    Auto-create remediation tasks for failed items
                  </label>
                  <button
                    type="button"
                    disabled={runningAuditId === selectedProfile.id}
                    onClick={() => handleRunAudit(selectedProfile)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60"
                  >
                    <ClipboardCheck className="w-4 h-4" />
                    {runningAuditId === selectedProfile.id ? 'Scoring...' : 'Run 10-Point Audit'}
                  </button>
                </div>

                {/* Latest Audit Breakdown */}
                {!latestAuditForSelected ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    Click <strong>Run 10-Point Audit</strong> to generate a scored optimization
                    checklist for this profile.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Latest Audit Snapshot ({latestAuditForSelected.overallScore}/100)
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {latestAuditForSelected.summary}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                        {new Date(latestAuditForSelected.createdAt).toLocaleDateString()}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {latestAuditForSelected.checklist.map((item) => (
                        <div key={item.key} className="p-3 flex items-start gap-3 text-xs bg-white">
                          {item.passed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-900">{item.label}</span>
                              <span className="font-mono text-[11px] text-slate-500 shrink-0">
                                {item.passed ? `+${item.weight} pts` : `0/${item.weight} pts`}
                              </span>
                            </div>
                            {!item.passed && (
                              <p className="text-slate-600 mt-0.5">{item.recommendation}</p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit GBP Profile Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingId ? 'Edit GBP Profile' : 'Add Google Business Profile'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-3">
              {!editingId && businesses.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pre-fill from CRM Business (Optional)
                  </label>
                  <select
                    value={form.businessId}
                    onChange={(e) => {
                      const id = e.target.value;
                      const biz = businesses.find((b) => String(b.id) === id);
                      setForm((f) => ({
                        ...f,
                        businessId: id,
                        businessName: biz ? biz.name : f.businessName,
                        phone: biz ? biz.phone : f.phone,
                        website: biz ? biz.website : f.website,
                        gbpListingUrl: biz ? biz.gbpUrl : f.gbpListingUrl,
                        city: biz ? biz.city : f.city,
                        state: biz ? biz.state : f.state,
                      }));
                    }}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">Standalone GBP profile</option>
                    {businesses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.industry})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Business Name
                  </label>
                  <input
                    type="text"
                    required
                    value={form.businessName}
                    onChange={(e) => setForm((f) => ({ ...f, businessName: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Primary Category
                  </label>
                  <input
                    type="text"
                    required
                    value={form.primaryCategory}
                    onChange={(e) => setForm((f) => ({ ...f, primaryCategory: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Secondary Categories (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={form.secondaryCategoriesText}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, secondaryCategoriesText: e.target.value }))
                    }
                    placeholder="Roof repair service, Gutter cleaning"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Service Areas (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={form.serviceAreasText}
                    onChange={(e) => setForm((f) => ({ ...f, serviceAreasText: e.target.value }))}
                    placeholder="Austin, Round Rock, Cedar Park"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                  <input
                    type="text"
                    value={form.state}
                    onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Website URL
                  </label>
                  <input
                    type="text"
                    value={form.website}
                    onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))}
                    placeholder="https://..."
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Google Maps / GBP URL
                  </label>
                  <input
                    type="text"
                    value={form.gbpListingUrl}
                    onChange={(e) => setForm((f) => ({ ...f, gbpListingUrl: e.target.value }))}
                    placeholder="https://maps.google.com/..."
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Business Hours Summary
                </label>
                <input
                  type="text"
                  value={form.hoursSummary}
                  onChange={(e) => setForm((f) => ({ ...f, hoursSummary: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Photos Count
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={form.photosCount}
                    onChange={(e) => setForm((f) => ({ ...f, photosCount: Number(e.target.value) }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Posts (30d)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={form.postsLast30Days}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, postsLast30Days: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reviews</label>
                  <input
                    type="number"
                    min={0}
                    value={form.reviewCount}
                    onChange={(e) => setForm((f) => ({ ...f, reviewCount: Number(e.target.value) }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Avg Rating
                  </label>
                  <input
                    type="text"
                    value={form.averageRating}
                    onChange={(e) => setForm((f) => ({ ...f, averageRating: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save GBP Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

import { onAuthStateChanged } from 'firebase/auth';
import { AlertTriangle, Eye, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgencyDashboardView } from './components/AgencyDashboardView';
import { AiAssistantView } from './components/AiAssistantView';
import { AuthScreen } from './components/AuthScreen';
import { AutomationView } from './components/AutomationView';
import { CalendarView } from './components/CalendarView';
import { ClientPortalView, PublicClientPortalPage } from './components/ClientPortalView';
import { ConversationsView } from './components/ConversationsView';
import { CrmView } from './components/CrmView';
import { DashboardView } from './components/DashboardView';
import { EmailMarketingView } from './components/EmailMarketingView';
import { FormsView } from './components/FormsView';
import { GbpView } from './components/GbpView';
import { GoogleAdsView } from './components/GoogleAdsView';
import { LeadFinderView } from './components/LeadFinderView';
import { PaymentsView } from './components/PaymentsView';
import { PhaseModuleView } from './components/PhaseModuleView';
import { PipelineView } from './components/PipelineView';
import { ReportsView } from './components/ReportsView';
import { ReputationView } from './components/ReputationView';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { SocialView } from './components/SocialView';
import { TasksView } from './components/TasksView';
import { TeamView } from './components/TeamView';
import { TopBar } from './components/TopBar';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { WebsitesView } from './components/WebsitesView';
import { PublicWebsitePage } from './components/website-studio/PublicWebsitePage';
import {
  apiRequest,
  getLocalSessionToken,
  setActiveOrganizationId,
  setLocalSessionToken,
} from './lib/api';
import { auth, logOutFirebase } from './lib/firebase';
import {
  canAccessModule,
  resolveEffectivePermissions,
} from './lib/permissions';
import type {
  EffectivePermissions,
  ModuleKey,
  NavSectionId,
  OrganizationSummary,
  UserProfile,
} from './types/os';

interface MeResponse {
  user: UserProfile;
  activeOrganization: OrganizationSummary;
  activeRole: string;
  isAgencySupervisor?: boolean;
  effectivePermissions?: EffectivePermissions;
  agencyOrganization?: OrganizationSummary | null;
  organizations: OrganizationSummary[];
}

interface SwitchOrgResponse {
  activeOrganization: OrganizationSummary;
  activeRole: string;
  isAgencySupervisor: boolean;
  effectivePermissions: EffectivePermissions;
  agencyOrganization: OrganizationSummary | null;
  organizations: OrganizationSummary[];
}

const SECTION_MODULE_MAP: Partial<Record<NavSectionId, ModuleKey>> = {
  dashboard: 'dashboard',
  'lead-finder': 'lead_finder',
  crm: 'crm',
  pipeline: 'pipeline',
  conversations: 'conversations',
  'email-marketing': 'email_marketing',
  automation: 'automation',
  calendar: 'calendar',
  reputation: 'reputation',
  gbp: 'gbp',
  'google-ads': 'google_ads',
  websites: 'websites',
  forms: 'forms',
  social: 'social',
  tasks: 'tasks',
  payments: 'payments',
  'client-portal': 'client_portal',
  reports: 'reports',
  'ai-assistant': 'ai_assistant',
  team: 'team',
  settings: 'settings',
};

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [sessionData, setSessionData] = useState<MeResponse | null>(null);
  const [activeSection, setActiveSection] = useState<NavSectionId>('dashboard');
  const [recentOrgIds, setRecentOrgIds] = useState<number[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const initialLandingApplied = useRef(false);

  const notify = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadSession = useCallback(async () => {
    try {
      const me = await apiRequest<MeResponse>('/api/auth/me');
      setActiveOrganizationId(me.activeOrganization.id);
      setSessionData(me);
      if (!initialLandingApplied.current) {
        initialLandingApplied.current = true;
        if (me.activeOrganization.accountType === 'AGENCY') {
          setActiveSection('agency-dashboard');
        } else {
          setActiveSection('dashboard');
        }
      }
    } catch {
      setSessionData(null);
    } finally {
      setInitializing(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser || getLocalSessionToken()) {
        await loadSession();
      } else {
        setSessionData(null);
        setInitializing(false);
      }
    });
    return () => unsubscribe();
  }, [loadSession]);

  const effectivePermissions = useMemo<EffectivePermissions>(() => {
    if (sessionData?.effectivePermissions) return sessionData.effectivePermissions;
    if (!sessionData) {
      return resolveEffectivePermissions({ role: 'CLIENT', accountType: 'SUB_ACCOUNT' });
    }
    return resolveEffectivePermissions({
      role: sessionData.activeRole,
      accountType: sessionData.activeOrganization.accountType,
      enabledModules: sessionData.activeOrganization.enabledModules,
      modulePermissions: sessionData.activeOrganization.modulePermissions,
    });
  }, [sessionData]);

  const agencyOrg = useMemo<OrganizationSummary | null>(() => {
    if (!sessionData) return null;
    return (
      sessionData.agencyOrganization ??
      sessionData.organizations.find((o) => o.accountType === 'AGENCY') ??
      null
    );
  }, [sessionData]);

  // Section selection preserved without permission redirection traps

  async function handleSwitchOrg(orgId: number, targetSection?: NavSectionId) {
    try {
      const res = await apiRequest<SwitchOrgResponse>('/api/auth/switch-organization', {
        method: 'POST',
        body: JSON.stringify({ organizationId: orgId }),
      });
      setActiveOrganizationId(res.activeOrganization.id);
      setSessionData((prev) =>
        prev
          ? {
              user: prev.user,
              activeOrganization: res.activeOrganization,
              activeRole: res.activeRole,
              isAgencySupervisor: res.isAgencySupervisor,
              effectivePermissions: res.effectivePermissions,
              agencyOrganization: res.agencyOrganization,
              organizations: res.organizations,
            }
          : prev,
      );
      if (res.activeOrganization.accountType === 'SUB_ACCOUNT') {
        setRecentOrgIds((prev) => [orgId, ...prev.filter((id) => id !== orgId)].slice(0, 5));
      }
      const fallbackSection: NavSectionId =
        res.activeOrganization.accountType === 'AGENCY' ? 'agency-dashboard' : 'dashboard';
      setActiveSection(targetSection ?? fallbackSection);
      notify(
        res.activeOrganization.accountType === 'AGENCY'
          ? `Returned to Agency Mode (${res.activeOrganization.name}).`
          : `Switched to client sub-account "${res.activeOrganization.name}".`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to switch workspace.', 'error');
    }
  }

  async function handleCreateOrg(name: string) {
    const res = await apiRequest<{ organization: OrganizationSummary }>('/api/organizations', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    await handleSwitchOrg(res.organization.id, 'agency-dashboard');
    notify(`Created agency workspace "${res.organization.name}".`);
  }

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Proceed with client cleanup even if token already expired
    }
    initialLandingApplied.current = false;
    setLocalSessionToken(null);
    setActiveOrganizationId(null);
    await logOutFirebase();
    setSessionData(null);
    setRecentOrgIds([]);
    setActiveSection('dashboard');
  }

  const publicSiteContext =
    typeof window !== 'undefined'
      ? (
          window as unknown as {
            __LOCALGROWTH_SITE_CONTEXT__?: {
              orgSlug: string;
              siteSlug: string;
              pageSlug?: string;
            };
          }
        ).__LOCALGROWTH_SITE_CONTEXT__
      : undefined;

  if (publicSiteContext?.orgSlug && publicSiteContext?.siteSlug) {
    return (
      <PublicWebsitePage
        orgSlug={publicSiteContext.orgSlug}
        siteSlug={publicSiteContext.siteSlug}
        initialPageSlug={publicSiteContext.pageSlug}
      />
    );
  }

  if (typeof window !== 'undefined') {
    const pathMatch = window.location.pathname.match(/^\/site\/([^/]+)\/([^/]+)(?:\/([^/]+))?\/?$/);
    if (pathMatch) {
      return (
        <PublicWebsitePage
          orgSlug={decodeURIComponent(pathMatch[1])}
          siteSlug={decodeURIComponent(pathMatch[2])}
          initialPageSlug={pathMatch[3] ? decodeURIComponent(pathMatch[3]) : undefined}
        />
      );
    }

    const querySite = new URLSearchParams(window.location.search).get('site');
    if (querySite && querySite.includes('/')) {
      const [orgSlug, siteSlug, pageSlug] = querySite.split('/');
      if (orgSlug && siteSlug) {
        return (
          <PublicWebsitePage
            orgSlug={orgSlug}
            siteSlug={siteSlug}
            initialPageSlug={pageSlug}
          />
        );
      }
    }
  }

  const publicPortalToken =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('portal')
      : null;

  if (publicPortalToken) {
    return <PublicClientPortalPage token={publicPortalToken} />;
  }

  if (initializing) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F6F8FB] gap-3">
        <div className="w-9 h-9 rounded-lg bg-[#0B1120] text-white flex items-center justify-center font-bold text-xs tracking-tight shadow-xs">
          LG
        </div>
        <div className="text-xs font-medium text-slate-500">Preparing LocalGrowth OS...</div>
      </div>
    );
  }

  if (!sessionData) {
    return <AuthScreen onAuthenticated={loadSession} />;
  }

  const activeModuleKey = SECTION_MODULE_MAP[activeSection];
  const activePermissionLevel = activeModuleKey
    ? effectivePermissions[activeModuleKey]
    : 'WRITE';
  const isSuspendedOrArchived = sessionData.activeOrganization.status !== 'ACTIVE';

  const liveSections: ReadonlyArray<NavSectionId> = [
    'agency-dashboard',
    'dashboard',
    'lead-finder',
    'crm',
    'pipeline',
    'conversations',
    'email-marketing',
    'automation',
    'calendar',
    'reputation',
    'gbp',
    'google-ads',
    'tasks',
    'websites',
    'forms',
    'social',
    'payments',
    'client-portal',
    'reports',
    'ai-assistant',
    'team',
    'settings',
  ];

  return (
    <div className="min-h-screen flex bg-[#F6F8FB] text-slate-900">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        activeOrg={sessionData.activeOrganization}
        agencyOrg={agencyOrg}
        organizations={sessionData.organizations}
        recentOrgIds={recentOrgIds}
        effectivePermissions={effectivePermissions}
        onSwitchOrg={handleSwitchOrg}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          user={sessionData.user}
          activeOrg={sessionData.activeOrganization}
          activeRole={sessionData.activeRole}
          agencyOrg={agencyOrg}
          effectivePermissions={effectivePermissions}
          organizations={sessionData.organizations}
          onSwitchOrg={handleSwitchOrg}
          onCreateOrg={handleCreateOrg}
          onLogout={handleLogout}
        />

        <main className="flex-1 px-4 py-6 lg:px-8 lg:py-7 max-w-[1440px] w-full mx-auto space-y-6">
          {isSuspendedOrArchived && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-center justify-between gap-4 text-xs text-amber-900">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  This sub-account is currently{' '}
                  <strong>{sessionData.activeOrganization.status}</strong>. Client users cannot sign
                  in, and workspace mutations are disabled until reactivated in Agency Mode.
                </span>
              </div>
              {agencyOrg && (
                <button
                  type="button"
                  onClick={() => handleSwitchOrg(agencyOrg.id, 'agency-dashboard')}
                  className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                >
                  Manage in Agency Mode
                </button>
              )}
            </div>
          )}

          {!isSuspendedOrArchived &&
            activeSection !== 'agency-dashboard' &&
            activePermissionLevel === 'READ' && (
              <div className="bg-slate-100 border border-slate-200 rounded-xl px-4 py-2.5 flex items-center gap-2 text-xs text-slate-700">
                <Eye className="w-4 h-4 text-slate-500 shrink-0" />
                <span>
                  You have <strong>Read-Only</strong> access to this module. Editing and creation
                  actions are restricted by your role or sub-account permissions.
                </span>
              </div>
            )}

          <ErrorBoundary key={activeSection} fallbackTitle={`Unable to load ${activeSection} view`}>
            {activeSection === 'agency-dashboard' && (
              <AgencyDashboardView
                activeOrg={sessionData.activeOrganization}
                onSwitchOrg={(id) => handleSwitchOrg(id, 'dashboard')}
                onNotify={notify}
              />
            )}

            {activeSection === 'dashboard' && (
              <DashboardView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onNavigate={setActiveSection}
                onNotify={notify}
              />
            )}

            {activeSection === 'lead-finder' && (
              <LeadFinderView
                activeOrg={sessionData.activeOrganization}
                onNotify={notify}
              />
            )}

            {activeSection === 'crm' && (
              <CrmView activeOrg={sessionData.activeOrganization} onNotify={notify} />
            )}

            {activeSection === 'pipeline' && (
              <PipelineView
                activeOrg={sessionData.activeOrganization}
                onNotify={notify}
              />
            )}

            {activeSection === 'conversations' && (
              <ConversationsView
                activeOrg={sessionData.activeOrganization}
                onNotify={notify}
              />
            )}

            {activeSection === 'email-marketing' && (
              <EmailMarketingView
                activeOrg={sessionData.activeOrganization}
                onNotify={notify}
              />
            )}

            {activeSection === 'automation' && (
              <AutomationView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onNotify={notify}
              />
            )}

            {activeSection === 'calendar' && (
              <CalendarView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onNotify={notify}
              />
            )}

            {activeSection === 'reputation' && (
              <ReputationView
                activeOrg={sessionData.activeOrganization}
                onNotify={notify}
              />
            )}

            {activeSection === 'gbp' && (
              <GbpView activeOrg={sessionData.activeOrganization} onNotify={notify} />
            )}

            {activeSection === 'google-ads' && (
              <GoogleAdsView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onNotify={notify}
              />
            )}

            {activeSection === 'tasks' && (
              <TasksView activeOrg={sessionData.activeOrganization} onNotify={notify} />
            )}

            {activeSection === 'websites' && (
              <WebsitesView activeOrg={sessionData.activeOrganization} onNotify={notify} />
            )}

            {activeSection === 'forms' && (
              <FormsView activeOrg={sessionData.activeOrganization} onNotify={notify} />
            )}

            {activeSection === 'client-portal' && (
              <ClientPortalView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onNotify={notify}
              />
            )}

            {activeSection === 'reports' && (
              <ReportsView activeOrg={sessionData.activeOrganization} onNotify={notify} />
            )}

            {activeSection === 'social' && (
              <SocialView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onNotify={notify}
              />
            )}

            {activeSection === 'payments' && (
              <PaymentsView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onNotify={notify}
              />
            )}

            {activeSection === 'ai-assistant' && (
              <AiAssistantView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onNavigate={setActiveSection}
                onNotify={notify}
              />
            )}

            {activeSection === 'team' && (
              <TeamView
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                currentUserId={sessionData.user.id}
                onNotify={notify}
              />
            )}

            {activeSection === 'settings' && (
              <SettingsView
                user={sessionData.user}
                activeOrg={sessionData.activeOrganization}
                activeRole={sessionData.activeRole}
                onRefreshSession={loadSession}
                onNotify={notify}
              />
            )}

            {!liveSections.includes(activeSection) && (
              <PhaseModuleView section={activeSection} onNavigate={setActiveSection} />
            )}
          </ErrorBoundary>
        </main>
      </div>

      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 pl-4 pr-3 py-3 rounded-xl border shadow-xl text-xs font-medium flex items-center gap-3 max-w-md ${
            toast.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-[#0B1120] border-slate-800 text-white'
          }`}
        >
          <span className="leading-snug">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className={`p-1 rounded-md shrink-0 ${
              toast.tone === 'error'
                ? 'text-red-500 hover:bg-red-100'
                : 'text-slate-400 hover:text-white hover:bg-white/10'
            }`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

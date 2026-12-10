import {
  ArrowLeft,
  BarChart3,
  Bot,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  CreditCard,
  Globe,
  Kanban,
  Layers,
  LayoutDashboard,
  Mail,
  MapPin,
  Megaphone,
  MessageSquare,
  Search,
  Settings,
  Share2,
  Shield,
  Star,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { canAccessModule } from '../lib/permissions';
import type {
  EffectivePermissions,
  ModuleKey,
  NavSectionId,
  OrganizationSummary,
} from '../types/os';

export interface NavItemConfig {
  id: NavSectionId;
  label: string;
  phase: number;
  moduleKey?: ModuleKey;
  icon: typeof LayoutDashboard;
}

export const NAV_GROUPS: Array<{ title: string; items: NavItemConfig[] }> = [
  {
    title: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', phase: 1, moduleKey: 'dashboard', icon: LayoutDashboard },
    ],
  },
  {
    title: 'Acquisition',
    items: [
      { id: 'lead-finder', label: 'Lead Finder', phase: 2, moduleKey: 'lead_finder', icon: Search },
      { id: 'crm', label: 'CRM', phase: 2, moduleKey: 'crm', icon: Users },
      { id: 'pipeline', label: 'Sales Pipeline', phase: 2, moduleKey: 'pipeline', icon: Kanban },
      {
        id: 'conversations',
        label: 'Conversations',
        phase: 3,
        moduleKey: 'conversations',
        icon: MessageSquare,
      },
      {
        id: 'email-marketing',
        label: 'Email Marketing',
        phase: 3,
        moduleKey: 'email_marketing',
        icon: Mail,
      },
      {
        id: 'google-ads',
        label: 'Google Ads & ROI',
        phase: 5,
        moduleKey: 'google_ads',
        icon: Megaphone,
      },
      { id: 'automation', label: 'Automation', phase: 4, moduleKey: 'automation', icon: Workflow },
    ],
  },
  {
    title: 'Operations',
    items: [
      { id: 'calendar', label: 'Calendar', phase: 3, moduleKey: 'calendar', icon: Calendar },
      {
        id: 'reputation',
        label: 'Reputation Management',
        phase: 5,
        moduleKey: 'reputation',
        icon: Star,
      },
      {
        id: 'gbp',
        label: 'Google Business Profile',
        phase: 5,
        moduleKey: 'gbp',
        icon: MapPin,
      },
      { id: 'tasks', label: 'Tasks', phase: 2, moduleKey: 'tasks', icon: CheckSquare },
    ],
  },
  {
    title: 'Client Delivery',
    items: [
      {
        id: 'websites',
        label: 'Websites and Funnels',
        phase: 6,
        moduleKey: 'websites',
        icon: Globe,
      },
      {
        id: 'forms',
        label: 'Forms and Surveys',
        phase: 6,
        moduleKey: 'forms',
        icon: ClipboardList,
      },
      { id: 'social', label: 'Social Media', phase: 7, moduleKey: 'social', icon: Share2 },
      {
        id: 'payments',
        label: 'Payments and Invoices',
        phase: 7,
        moduleKey: 'payments',
        icon: CreditCard,
      },
      {
        id: 'client-portal',
        label: 'Client Portal',
        phase: 6,
        moduleKey: 'client_portal',
        icon: Briefcase,
      },
      {
        id: 'reports',
        label: 'Reports and Analytics',
        phase: 6,
        moduleKey: 'reports',
        icon: BarChart3,
      },
      { id: 'ai-assistant', label: 'AI Employee', phase: 7, moduleKey: 'ai_assistant', icon: Bot },
    ],
  },
  {
    title: 'Administration',
    items: [
      { id: 'team', label: 'Team Management', phase: 1, moduleKey: 'team', icon: Shield },
      { id: 'settings', label: 'Settings', phase: 1, moduleKey: 'settings', icon: Settings },
    ],
  },
];

export function findNavItem(id: NavSectionId): NavItemConfig {
  if (id === 'agency-dashboard') {
    return { id: 'agency-dashboard', label: 'Agency Dashboard', phase: 1, icon: Building2 };
  }
  for (const group of NAV_GROUPS) {
    const match = group.items.find((item) => item.id === id);
    if (match) return match;
  }
  return NAV_GROUPS[0].items[0];
}

interface SidebarProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  activeOrg: OrganizationSummary;
  agencyOrg: OrganizationSummary | null;
  organizations: OrganizationSummary[];
  recentOrgIds: number[];
  effectivePermissions: EffectivePermissions;
  onSwitchOrg: (orgId: number, targetSection?: NavSectionId) => Promise<void>;
}

export function Sidebar({
  activeSection,
  onSelectSection,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  activeOrg,
  agencyOrg,
  organizations,
  recentOrgIds,
  effectivePermissions,
  onSwitchOrg,
}: SidebarProps) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');
  const [switchingOrgId, setSwitchingOrgId] = useState<number | null>(null);
  const switcherRef = useRef<HTMLDivElement>(null);

  const isAgencyMode = activeOrg.accountType === 'AGENCY';
  const hasAgencyAccess = Boolean(agencyOrg);
  const canSwitchAccounts = hasAgencyAccess || organizations.length > 1;

  useEffect(() => {
    if (!switcherOpen) return;
    function onOutside(e: MouseEvent) {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    }
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') setSwitcherOpen(false);
    }
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, [switcherOpen]);

  const subAccounts = useMemo(
    () => organizations.filter((org) => org.accountType === 'SUB_ACCOUNT'),
    [organizations],
  );

  const recentSubAccounts = useMemo(() => {
    const byRecentOrder = new Map<number, number>();
    recentOrgIds.forEach((id, idx) => byRecentOrder.set(id, idx));

    return [...subAccounts]
      .filter((org) => byRecentOrder.has(org.id) || Boolean(org.lastAccessedAt))
      .sort((a, b) => {
        const idxA = byRecentOrder.get(a.id);
        const idxB = byRecentOrder.get(b.id);
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        const timeA = a.lastAccessedAt ? new Date(a.lastAccessedAt).getTime() : 0;
        const timeB = b.lastAccessedAt ? new Date(b.lastAccessedAt).getTime() : 0;
        return timeB - timeA;
      })
      .slice(0, 3);
  }, [subAccounts, recentOrgIds]);

  const filteredSubAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    if (!q) return subAccounts;
    return subAccounts.filter(
      (org) =>
        org.name.toLowerCase().includes(q) ||
        org.industryFocus.toLowerCase().includes(q) ||
        org.city.toLowerCase().includes(q),
    );
  }, [subAccounts, accountSearch]);

  const visibleNavGroups = useMemo(() => {
    const groups: Array<{ title: string; items: NavItemConfig[] }> = [];

    if (hasAgencyAccess && isAgencyMode) {
      groups.push({
        title: 'Agency Mode',
        items: [
          {
            id: 'agency-dashboard',
            label: 'Agency Dashboard',
            phase: 1,
            icon: Building2,
          },
        ],
      });
    }

    for (const group of NAV_GROUPS) {
      const items = group.items.filter((item) => {
        if (!item.moduleKey) return true;
        if (activeOrg.accountType === 'SUB_ACCOUNT' && activeOrg.enabledModules[item.moduleKey] === false) {
          return false;
        }
        return canAccessModule(effectivePermissions, item.moduleKey, 'read');
      });
      if (items.length > 0) {
        groups.push({ title: group.title, items });
      }
    }

    return groups;
  }, [hasAgencyAccess, isAgencyMode, activeOrg, effectivePermissions]);

  async function handleSelectAccount(orgId: number, targetSection?: NavSectionId) {
    setSwitchingOrgId(orgId);
    try {
      await onSwitchOrg(orgId, targetSection);
      setSwitcherOpen(false);
      setAccountSearch('');
      onCloseMobile();
    } finally {
      setSwitchingOrgId(null);
    }
  }

  const sidebarBody = (
    <div className="flex flex-col h-full bg-[#0B1120] text-slate-300 select-none">
      {/* Brand Header */}
      <div className="h-16 px-4 flex items-center justify-between border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs tracking-tight shrink-0 shadow-xs">
            LG
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-white truncate tracking-tight">
                LocalGrowth OS
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {isAgencyMode ? 'Agency Command' : 'Client Sub-Account'}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:flex items-center justify-center w-7 h-7 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08] shrink-0"
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden flex items-center justify-center w-8 h-8 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.08]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Global Account Switcher */}
      {!collapsed && (
        <div
          ref={switcherRef}
          className="px-3 pt-3 pb-2.5 border-b border-white/[0.08] space-y-2 shrink-0 relative"
        >
          <button
            type="button"
            onClick={() => canSwitchAccounts && setSwitcherOpen((o) => !o)}
            disabled={!canSwitchAccounts}
            aria-expanded={switcherOpen}
            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left ${
              isAgencyMode
                ? 'bg-white/[0.04] border-white/[0.09] hover:border-white/[0.18]'
                : 'bg-blue-500/[0.12] border-blue-400/30 hover:border-blue-400/50'
            } ${!canSwitchAccounts ? 'cursor-default' : ''}`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className="w-7 h-7 rounded-md text-white text-[11px] font-bold flex items-center justify-center shrink-0"
                style={{ backgroundColor: activeOrg.brandColor || '#2563eb' }}
              >
                {activeOrg.name.slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">{activeOrg.name}</div>
                <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                  <span>{isAgencyMode ? 'Central Agency' : 'Sub-Account'}</span>
                  {activeOrg.status !== 'ACTIVE' && (
                    <span className="text-amber-400 font-medium">· {activeOrg.status}</span>
                  )}
                </div>
              </div>
            </div>
            {canSwitchAccounts && (
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 ${
                  switcherOpen ? 'rotate-180' : ''
                }`}
              />
            )}
          </button>

          {/* Quick Return to Agency Mode when inside a Sub-Account */}
          {!isAgencyMode && agencyOrg && !switcherOpen && (
            <button
              type="button"
              onClick={() => handleSelectAccount(agencyOrg.id, 'agency-dashboard')}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11px] font-medium text-blue-300"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Return to Agency Mode</span>
            </button>
          )}

          {/* Searchable Account Switcher Popover */}
          {switcherOpen && canSwitchAccounts && (
            <div className="bg-[#0F172A] border border-white/[0.12] rounded-xl p-2 space-y-2 shadow-2xl">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2 pointer-events-none" />
                <input
                  id="sidebar-account-search"
                  name="accountSearch"
                  aria-label="Search client accounts"
                  type="search"
                  value={accountSearch}
                  onChange={(e) => setAccountSearch(e.target.value)}
                  placeholder="Search client accounts..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-950 border border-white/[0.08] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              {agencyOrg && (
                <button
                  type="button"
                  disabled={switchingOrgId !== null}
                  onClick={() => handleSelectAccount(agencyOrg.id, 'agency-dashboard')}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs text-left ${
                    activeOrg.id === agencyOrg.id
                      ? 'bg-blue-600/25 text-white font-medium'
                      : 'text-blue-300 hover:bg-white/[0.06]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Agency Mode ({agencyOrg.name})</span>
                  </span>
                  {activeOrg.id === agencyOrg.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              )}

              {/* Recently Accessed Sub-Accounts */}
              {!accountSearch.trim() && recentSubAccounts.length > 0 && (
                <div className="pt-1 border-t border-white/[0.07]">
                  <div className="px-2 py-1 text-[10px] font-medium text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    <span>Recently Accessed</span>
                  </div>
                  <div className="space-y-0.5">
                    {recentSubAccounts.map((org) => (
                      <button
                        key={`recent-${org.id}`}
                        type="button"
                        disabled={switchingOrgId !== null}
                        onClick={() => handleSelectAccount(org.id, 'dashboard')}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-left ${
                          activeOrg.id === org.id
                            ? 'bg-blue-600/20 text-white font-medium'
                            : 'text-slate-300 hover:bg-white/[0.06]'
                        }`}
                      >
                        <span className="truncate">{org.name}</span>
                        {activeOrg.id === org.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* All Accessible Client Sub-Accounts */}
              <div className="pt-1 border-t border-white/[0.07]">
                <div className="px-2 py-1 text-[10px] font-medium text-slate-400">
                  Client Sub-Accounts ({filteredSubAccounts.length})
                </div>
                <div className="max-h-48 overflow-y-auto os-scroll-dark space-y-0.5">
                  {filteredSubAccounts.length === 0 ? (
                    <div className="px-2 py-2 text-[11px] text-slate-500">
                      No matching client accounts.
                    </div>
                  ) : (
                    filteredSubAccounts.map((org) => (
                      <button
                        key={org.id}
                        type="button"
                        disabled={switchingOrgId !== null}
                        onClick={() => handleSelectAccount(org.id, 'dashboard')}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-left ${
                          activeOrg.id === org.id
                            ? 'bg-blue-600/20 text-white font-medium'
                            : 'text-slate-300 hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{org.name}</div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {org.industryFocus}
                            {org.status !== 'ACTIVE' ? ` · ${org.status}` : ''}
                          </div>
                        </div>
                        {activeOrg.id === org.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Collapsed Quick Agency Return */}
      {collapsed && !isAgencyMode && agencyOrg && (
        <div className="px-2 py-2.5 border-b border-white/[0.08] flex justify-center">
          <button
            type="button"
            title="Return to Agency Mode"
            onClick={() => handleSelectAccount(agencyOrg.id, 'agency-dashboard')}
            className="w-10 h-9 rounded-lg bg-white/[0.07] hover:bg-blue-600 text-blue-300 hover:text-white flex items-center justify-center"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation Groups */}
      <nav
        className="flex-1 overflow-y-auto os-scroll-dark px-3 py-4 space-y-5"
        aria-label="Main navigation"
      >
        {visibleNavGroups.map((group) => (
          <div key={group.title}>
            {!collapsed && (
              <div className="px-2.5 mb-1.5 text-[11px] font-medium text-slate-400">
                {group.title}
              </div>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSection(item.id);
                        onCloseMobile();
                      }}
                      title={collapsed ? item.label : undefined}
                      className={`relative w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] ${
                        isActive
                          ? 'bg-white/[0.09] text-white font-medium'
                          : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      {isActive && !collapsed && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-blue-500"
                        />
                      )}
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-blue-400' : 'text-slate-400'
                          }`}
                        />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden lg:block shrink-0 border-r border-slate-800/80 transition-[width] duration-150 ${
          collapsed ? 'w-[72px]' : 'w-[260px]'
        }`}
      >
        <div className="sticky top-0 h-screen">{sidebarBody}</div>
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{sidebarBody}</div>
        </div>
      )}
    </>
  );
}

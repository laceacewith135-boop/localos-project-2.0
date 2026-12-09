import {
  ArrowLeft,
  Bell,
  Building2,
  Check,
  ChevronDown,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  User,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import { canAccessModule, formatRoleLabel } from '../lib/permissions';
import type {
  EffectivePermissions,
  NavSectionId,
  NotificationItem,
  OrganizationSummary,
  UserProfile,
} from '../types/os';
import { findNavItem } from './Sidebar';

interface SearchResults {
  contacts: Array<{
    id: number;
    firstName: string;
    lastName: string;
    businessName: string;
    email: string;
    status: string;
  }>;
  businesses: Array<{
    id: number;
    name: string;
    industry: string;
    city: string;
    state: string;
  }>;
  deals: Array<{
    id: number;
    title: string;
    valueCents: number;
    status: string;
  }>;
  tasks: Array<{
    id: number;
    title: string;
    status: string;
    priority: string;
  }>;
}

interface TopBarProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  onOpenMobileMenu: () => void;
  user: UserProfile;
  activeOrg: OrganizationSummary;
  activeRole: string;
  agencyOrg: OrganizationSummary | null;
  effectivePermissions: EffectivePermissions;
  organizations: OrganizationSummary[];
  onSwitchOrg: (orgId: number, targetSection?: NavSectionId) => Promise<void>;
  onCreateOrg: (name: string) => Promise<void>;
  onLogout: () => Promise<void>;
}

export function TopBar({
  activeSection,
  onSelectSection,
  onOpenMobileMenu,
  user,
  activeOrg,
  activeRole,
  agencyOrg,
  effectivePermissions,
  organizations,
  onSwitchOrg,
  onCreateOrg,
  onLogout,
}: TopBarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const currentNav = findNavItem(activeSection);

  const canSearch =
    canAccessModule(effectivePermissions, 'crm', 'read') ||
    canAccessModule(effectivePermissions, 'lead_finder', 'read') ||
    canAccessModule(effectivePermissions, 'pipeline', 'read') ||
    canAccessModule(effectivePermissions, 'tasks', 'read');
  const canOpenSettings = canAccessModule(effectivePermissions, 'settings', 'read');
  const isAgencyAdmin =
    Boolean(agencyOrg) &&
    ['OWNER', 'AGENCY_OWNER', 'ADMIN', 'AGENCY_ADMIN'].includes(agencyOrg?.role || activeRole);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
        setWorkspaceMenuOpen(false);
        setNotifOpen(false);
        setUserMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ notifications: NotificationItem[] }>('/api/notifications')
      .then((res) => {
        if (!cancelled) setNotifications(res.notifications);
      })
      .catch(() => {
        // Ignore silent initial fetch failures
      });
    return () => {
      cancelled = true;
    };
  }, [activeOrg.id]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed || !canSearch) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<SearchResults>(`/api/search?q=${encodeURIComponent(trimmed)}`)
        .then((res) => {
          setSearchResults(res);
          setSearchOpen(true);
        })
        .catch(() => {
          setSearchResults(null);
        });
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQuery, activeOrg.id, canSearch]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  async function handleMarkAllRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  }

  async function handleCreateWorkspaceSubmit(e: FormEvent) {
    e.preventDefault();
    if (!newWorkspaceName.trim()) return;
    setCreatingWorkspace(true);
    try {
      await onCreateOrg(newWorkspaceName.trim());
      setNewWorkspaceName('');
      setCreateModalOpen(false);
      setWorkspaceMenuOpen(false);
    } finally {
      setCreatingWorkspace(false);
    }
  }

  const totalSearchMatches = searchResults
    ? searchResults.contacts.length +
      searchResults.businesses.length +
      searchResults.deals.length +
      searchResults.tasks.length
    : 0;

  return (
    <div ref={containerRef}>
      <header className="h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
        {/* Left: Mobile Trigger + Breadcrumbs */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
          >
            <Menu className="w-5 h-5" />
          </button>

          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
            <span
              className={`hidden sm:inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${
                activeOrg.accountType === 'AGENCY'
                  ? 'bg-slate-100 text-slate-700 border-slate-200'
                  : 'bg-blue-50 text-blue-700 border-blue-200'
              }`}
            >
              {activeOrg.accountType === 'AGENCY' ? 'Agency Mode' : 'Sub-Account'}
            </span>
            <span className="hidden sm:inline text-slate-600 truncate max-w-[180px]">
              {activeOrg.name}
            </span>
            <span className="hidden sm:inline text-slate-300">/</span>
            <span className="font-semibold text-slate-900 truncate">{currentNav.label}</span>
          </nav>
        </div>

        {/* Right: Search, Workspace Switcher, Notifications, User Menu */}
        <div className="flex items-center gap-2.5 shrink-0">
          {activeOrg.accountType === 'SUB_ACCOUNT' && agencyOrg && (
            <button
              type="button"
              onClick={() => onSwitchOrg(agencyOrg.id, 'agency-dashboard')}
              className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Agency Mode</span>
            </button>
          )}

          {/* Search Input */}
          {canSearch && (
            <div className="relative hidden md:block w-60">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => searchResults && setSearchOpen(true)}
                placeholder="Search contacts, deals, tasks..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {searchOpen && searchResults && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-lg p-3 z-50">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                    <span className="text-xs font-semibold text-slate-700">Workspace Search</span>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {totalSearchMatches} matches
                    </span>
                  </div>
                  {totalSearchMatches === 0 ? (
                    <p className="py-4 text-center text-xs text-slate-500">
                      No matching records in {activeOrg.name}.
                    </p>
                  ) : (
                    <div className="mt-2 max-h-72 overflow-y-auto space-y-3 text-xs">
                      {searchResults.contacts.length > 0 && (
                        <div>
                          <div className="text-[11px] font-medium text-slate-400 mb-1">
                            Contacts
                          </div>
                          {searchResults.contacts.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                onSelectSection('crm');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-slate-50 flex items-center justify-between"
                            >
                              <span className="font-medium text-slate-800 truncate">
                                {c.firstName} {c.lastName}
                              </span>
                              <span className="text-slate-500 truncate ml-2">{c.businessName}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.businesses.length > 0 && (
                        <div>
                          <div className="text-[11px] font-medium text-slate-400 mb-1">
                            Businesses
                          </div>
                          {searchResults.businesses.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => {
                                onSelectSection('lead-finder');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-slate-50 flex items-center justify-between"
                            >
                              <span className="font-medium text-slate-800 truncate">{b.name}</span>
                              <span className="text-slate-500 truncate ml-2">
                                {[b.city, b.state].filter(Boolean).join(', ') || b.industry}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.deals.length > 0 && (
                        <div>
                          <div className="text-[11px] font-medium text-slate-400 mb-1">Deals</div>
                          {searchResults.deals.map((d) => (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => {
                                onSelectSection('pipeline');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-slate-50 flex items-center justify-between"
                            >
                              <span className="font-medium text-slate-800 truncate">{d.title}</span>
                              <span className="font-mono text-slate-600 tabular-nums ml-2">
                                ${(d.valueCents / 100).toLocaleString()}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      {searchResults.tasks.length > 0 && (
                        <div>
                          <div className="text-[11px] font-medium text-slate-400 mb-1">Tasks</div>
                          {searchResults.tasks.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                onSelectSection('tasks');
                                setSearchOpen(false);
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-md hover:bg-slate-50 flex items-center justify-between"
                            >
                              <span className="font-medium text-slate-800 truncate">{t.title}</span>
                              <span className="text-slate-500 ml-2">{t.priority}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Workspace Switcher (shown when user can switch accounts or create an agency workspace) */}
          {(organizations.length > 1 || isAgencyAdmin) && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setWorkspaceMenuOpen((v) => !v);
                  setNotifOpen(false);
                  setUserMenuOpen(false);
                }}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0"
              >
                <Building2 className="w-3.5 h-3.5 text-slate-500" />
                <span className="max-w-[130px] truncate">{activeOrg.name}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {workspaceMenuOpen && (
                <div className="absolute right-0 mt-2 w-72 bg-white border border-slate-200 rounded-xl shadow-lg p-2 z-50">
                  <div className="px-2.5 py-1.5 text-[11px] font-medium text-slate-400">
                    Accessible Accounts
                  </div>
                  <div className="space-y-0.5 max-h-60 overflow-y-auto">
                    {organizations.map((org) => (
                      <button
                        key={org.id}
                        type="button"
                        onClick={() => {
                          onSwitchOrg(
                            org.id,
                            org.accountType === 'AGENCY' ? 'agency-dashboard' : 'dashboard',
                          );
                          setWorkspaceMenuOpen(false);
                        }}
                        className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs hover:bg-slate-50 text-left"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{org.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {org.accountType === 'AGENCY' ? 'Agency Mode' : 'Sub-Account'} ·{' '}
                            {formatRoleLabel(org.role)}
                          </div>
                        </div>
                        {org.id === activeOrg.id && (
                          <Check className="w-4 h-4 text-blue-600 shrink-0" />
                        )}
                      </button>
                    ))}
                  </div>
                  {isAgencyAdmin && (
                    <div className="mt-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => {
                          setCreateModalOpen(true);
                          setWorkspaceMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-blue-600 hover:bg-blue-50"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>New Agency Organization</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Notifications */}
          <div className="relative">
            <button
              type="button"
              aria-label="Notifications"
              onClick={() => {
                setNotifOpen((v) => !v);
                setWorkspaceMenuOpen(false);
                setUserMenuOpen(false);
              }}
              className="relative p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-blue-600 text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-lg p-3 z-50">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <span className="text-xs font-semibold text-slate-900">Notifications</span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="text-[11px] font-medium text-blue-600 hover:text-blue-700"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                {notifications.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No notifications yet.
                  </p>
                ) : (
                  <div className="mt-2 max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {notifications.map((n) => (
                      <div key={n.id} className="py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs font-medium ${
                              n.isRead ? 'text-slate-600' : 'text-slate-900'
                            }`}
                          >
                            {n.title}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                            {new Date(n.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        {n.body && <p className="mt-1 text-xs text-slate-500">{n.body}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* User Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setUserMenuOpen((v) => !v);
                setWorkspaceMenuOpen(false);
                setNotifOpen(false);
              }}
              className="flex items-center gap-2 pl-2 pr-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50"
            >
              <div className="w-6 h-6 rounded-md bg-slate-900 text-white text-[11px] font-semibold flex items-center justify-center">
                {user.avatarInitials}
              </div>
              <span className="hidden sm:inline text-xs font-medium text-slate-800 max-w-[110px] truncate">
                {user.fullName}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {userMenuOpen && (
              <div className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-lg p-2 z-50">
                <div className="px-2.5 py-2 border-b border-slate-100">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {user.fullName}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
                  <div className="mt-1 text-[11px] text-blue-700 font-medium">
                    Role: {formatRoleLabel(activeRole)}
                  </div>
                </div>
                <div className="pt-1.5 space-y-0.5">
                  {canOpenSettings && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSection('settings');
                          setUserMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-50"
                      >
                        <User className="w-3.5 h-3.5 text-slate-400" />
                        <span>Profile & Security</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSection('settings');
                          setUserMenuOpen(false);
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-50"
                      >
                        <Settings className="w-3.5 h-3.5 text-slate-400" />
                        <span>
                          {activeOrg.accountType === 'AGENCY'
                            ? 'Agency Settings'
                            : 'Business Settings'}
                        </span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      onLogout();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-red-600 hover:bg-red-50"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Create Workspace Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Create New Agency Workspace</h3>
            <p className="mt-1 text-xs text-slate-600">
              Each workspace maintains strict database-level tenant isolation for contacts, deals,
              team members, and integrations.
            </p>
            <form onSubmit={handleCreateWorkspaceSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Workspace Name
                </label>
                <input
                  type="text"
                  required
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  placeholder="Lone Star Home Service Media"
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingWorkspace}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {creatingWorkspace ? 'Creating...' : 'Create Workspace'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

import {
  ArrowLeft,
  Bell,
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
import { ModalFrame } from './ui/Primitives';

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
  onSwitchOrg,
  onCreateOrg,
  onLogout,
}: TopBarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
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
        setNotifOpen(false);
        setUserMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (canSearch && searchInputRef.current) {
          event.preventDefault();
          searchInputRef.current.focus();
          setNotifOpen(false);
          setUserMenuOpen(false);
        }
      } else if (event.key === 'Escape') {
        setSearchOpen(false);
        setNotifOpen(false);
        setUserMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [canSearch]);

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
      <header className="h-16 bg-white/95 backdrop-blur-xs border-b border-slate-200/90 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
        {/* Left: Mobile Trigger + Clean Unboxed Breadcrumbs */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
          >
            <Menu className="w-5 h-5" />
          </button>

          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs sm:text-[13px] min-w-0">
            <span
              className={`hidden md:inline font-medium whitespace-nowrap ${
                activeOrg.accountType === 'AGENCY' ? 'text-slate-500' : 'text-blue-600'
              }`}
            >
              {activeOrg.accountType === 'AGENCY' ? 'Agency Mode' : 'Sub-Account'}
            </span>
            <span className="hidden md:inline text-slate-300">/</span>
            <span className="hidden sm:inline text-slate-600 truncate max-w-[180px]">
              {activeOrg.name}
            </span>
            <span className="hidden sm:inline text-slate-300">/</span>
            <span className="font-semibold text-slate-900 truncate">{currentNav.label}</span>
          </nav>
        </div>

        {/* Right: Quick Return, Global Search, Notifications, Profile */}
        <div className="flex items-center gap-2.5 shrink-0">
          {activeOrg.accountType === 'SUB_ACCOUNT' && agencyOrg && (
            <button
              type="button"
              onClick={() => onSwitchOrg(agencyOrg.id, 'agency-dashboard')}
              className="hidden xl:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-slate-500" />
              <span>Agency Mode</span>
            </button>
          )}

          {/* Global Search Input with Cmd+K */}
          {canSearch && (
            <div className="relative hidden md:block w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
              <input
                ref={searchInputRef}
                id="global-search-input"
                name="globalSearch"
                aria-label="Search contacts, deals, tasks"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => searchResults && setSearchOpen(true)}
                placeholder="Search contacts, deals, tasks..."
                className="w-full h-8 pl-8 pr-12 rounded-lg border border-slate-200 bg-slate-50/80 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none"
              />
              {!searchQuery && (
                <kbd className="pointer-events-none absolute right-2 top-1.5 px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono text-[10px] text-slate-400">
                  ⌘K
                </kbd>
              )}
              {searchOpen && searchResults && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-xl p-3 z-50">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                    <span className="text-xs font-semibold text-slate-700">Workspace Search</span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {totalSearchMatches} matches
                    </span>
                  </div>
                  {totalSearchMatches === 0 ? (
                    <p className="py-5 text-center text-xs text-slate-500">
                      No matching records in {activeOrg.name}.
                    </p>
                  ) : (
                    <div className="mt-2 max-h-72 overflow-y-auto os-scroll space-y-3 text-xs">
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
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 flex items-center justify-between"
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
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 flex items-center justify-between"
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
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 flex items-center justify-between"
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
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 flex items-center justify-between"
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

          {/* Notifications */}
          <div className="relative">
            <button
              type="button"
              aria-label="Notifications"
              onClick={() => {
                setNotifOpen((v) => !v);
                setUserMenuOpen(false);
                setSearchOpen(false);
              }}
              className="relative w-8 h-8 flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-slate-600"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-xl shadow-xl p-3 z-50">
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
                  <div className="mt-2 max-h-72 overflow-y-auto os-scroll divide-y divide-slate-100">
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
                          <span className="text-[11px] text-slate-400 font-mono tabular-nums shrink-0">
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
                setNotifOpen(false);
                setSearchOpen(false);
              }}
              className="flex items-center gap-2 h-8 pl-1.5 pr-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300"
            >
              <div className="w-5 h-5 rounded-md bg-slate-900 text-white text-[10px] font-semibold flex items-center justify-center">
                {user.avatarInitials}
              </div>
              <span className="hidden sm:inline text-xs font-medium text-slate-800 max-w-[110px] truncate">
                {user.fullName}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {userMenuOpen && (
              <div className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-xl p-2 z-50">
                <div className="px-2.5 py-2 border-b border-slate-100">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {user.fullName}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
                  <div className="mt-1 text-[11px] text-blue-600 font-medium">
                    {formatRoleLabel(activeRole)}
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
                        <span>Profile &amp; Security</span>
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
                  {isAgencyAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setCreateModalOpen(true);
                        setUserMenuOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-blue-600 hover:bg-blue-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Agency Workspace</span>
                    </button>
                  )}
                  <div className="my-1 border-t border-slate-100" />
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

      <ModalFrame
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="Create Agency Workspace"
        subtitle="Creates a top-level agency organization with isolated client sub-accounts."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreateWorkspaceSubmit} className="space-y-4">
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
              className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateModalOpen(false)}
              className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingWorkspace}
              className="h-9 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              {creatingWorkspace ? 'Creating...' : 'Create Workspace'}
            </button>
          </div>
        </form>
      </ModalFrame>
    </div>
  );
}

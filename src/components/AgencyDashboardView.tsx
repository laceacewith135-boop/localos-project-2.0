import {
  Activity,
  Archive,
  ArrowUpRight,
  Building2,
  Calendar,
  CheckCircle2,
  DollarSign,
  Edit3,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  CLIENT_ROLES,
  DEFAULT_ENABLED_MODULES,
  MODULE_KEYS,
  ROLE_LABELS,
  TOGGLEABLE_MODULE_META,
  formatRoleLabel,
} from '../lib/permissions';
import type {
  AccountStatus,
  ActivityLogItem,
  AgencyDashboardPayload,
  AgencyEmployeeSummary,
  ModulePermissionLevel,
  OrgRole,
  OrganizationSummary,
  SubAccountSummary,
} from '../types/os';
import {
  ActionMenu,
  type ActionMenuItem,
  EmptyState,
  KpiMetricCard,
  PageHeader,
  SegmentedControl,
  SkeletonCards,
  SkeletonRows,
  StatusIndicator,
} from './ui/Primitives';

interface AgencyDashboardViewProps {
  activeOrg: OrganizationSummary;
  onSwitchOrg: (orgId: number) => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type AgencyTab = 'accounts' | 'employees' | 'activity';
type StatusFilter = 'ALL' | AccountStatus;

interface AssignmentCandidate {
  userId: number;
  fullName: string;
  email: string;
  avatarInitials: string;
  jobTitle: string;
  agencyRole: string;
}

interface SubAssignmentRow {
  id: number;
  userId: number;
  role: string;
  modulePermissions?: Record<string, string>;
}

interface ClientUserRow {
  membershipId: number;
  role: OrgRole;
  modulePermissions?: Record<string, string>;
  joinedAt: string;
  userId: number;
  email: string;
  fullName: string;
  avatarInitials: string;
  jobTitle: string;
  isActive: boolean;
  lastLoginAt: string | null;
}

function formatUsd(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

const STATUS_LABEL: Record<AccountStatus, string> = {
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
  ARCHIVED: 'Archived',
};

export function AgencyDashboardView({
  activeOrg,
  onSwitchOrg,
  onNotify,
}: AgencyDashboardViewProps) {
  const [data, setData] = useState<AgencyDashboardPayload | null>(null);
  const [employees, setEmployees] = useState<AgencyEmployeeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<AgencyTab>('accounts');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  // Create Sub-Account Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    industryFocus: 'Home Services',
    primaryContactName: '',
    primaryContactEmail: '',
    website: '',
    phone: '',
    city: '',
    state: '',
    notes: '',
    brandColor: '#1d4ed8',
    timezone: 'America/New_York',
    enabledModules: { ...DEFAULT_ENABLED_MODULES } as Record<string, boolean>,
    includeClientLogin: false,
    clientFullName: '',
    clientEmail: '',
    clientPassword: '',
    clientRole: 'ACCOUNT_OWNER' as (typeof CLIENT_ROLES)[number],
    assignedEmployeeIds: [] as number[],
  });

  // Edit Sub-Account Modal
  const [editTarget, setEditTarget] = useState<SubAccountSummary | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    industryFocus: '',
    primaryContactName: '',
    primaryContactEmail: '',
    website: '',
    phone: '',
    email: '',
    address: '',
    city: '',
    state: '',
    notes: '',
    brandColor: '#1d4ed8',
    timezone: 'America/New_York',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Modules Modal
  const [modulesTarget, setModulesTarget] = useState<SubAccountSummary | null>(null);
  const [modulesDraft, setModulesDraft] = useState<Record<string, boolean>>({});
  const [savingModules, setSavingModules] = useState(false);

  // Employee Assignments Modal
  const [assignTarget, setAssignTarget] = useState<SubAccountSummary | null>(null);
  const [assignCandidates, setAssignCandidates] = useState<AssignmentCandidate[]>([]);
  const [assignState, setAssignState] = useState<
    Record<
      number,
      {
        assigned: boolean;
        role: OrgRole;
        modulePermissions: Record<string, ModulePermissionLevel>;
      }
    >
  >({});
  const [assignExpandedUser, setAssignExpandedUser] = useState<number | null>(null);
  const [savingAssignments, setSavingAssignments] = useState(false);

  // Client Logins Modal
  const [clientUsersTarget, setClientUsersTarget] = useState<SubAccountSummary | null>(null);
  const [clientUsers, setClientUsers] = useState<ClientUserRow[]>([]);
  const [loadingClientUsers, setLoadingClientUsers] = useState(false);
  const [newClientUser, setNewClientUser] = useState({
    fullName: '',
    email: '',
    role: 'ACCOUNT_OWNER' as (typeof CLIENT_ROLES)[number],
    jobTitle: 'Business Owner',
    password: '',
  });
  const [savingClientUser, setSavingClientUser] = useState(false);

  // Account Activity Modal
  const [activityTarget, setActivityTarget] = useState<SubAccountSummary | null>(null);
  const [activityLogs, setActivityLogs] = useState<ActivityLogItem[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(false);

  // Add Agency Employee Modal
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [employeeForm, setEmployeeForm] = useState({
    fullName: '',
    email: '',
    role: 'AGENCY_EMPLOYEE' as 'AGENCY_OWNER' | 'AGENCY_ADMIN' | 'AGENCY_EMPLOYEE',
    jobTitle: 'Account Specialist',
    password: '',
    subAccountIds: [] as number[],
  });
  const [savingEmployee, setSavingEmployee] = useState(false);

  const loadAgencyDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const dash = await apiRequest<AgencyDashboardPayload>('/api/agency/dashboard');
      setData(dash);
      if (dash.canManageAgency) {
        try {
          const empRes = await apiRequest<{ employees: AgencyEmployeeSummary[] }>(
            '/api/agency/employees',
          );
          setEmployees(empRes.employees);
        } catch {
          setEmployees([]);
        }
      } else {
        setEmployees([]);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load agency dashboard.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadAgencyDashboard();
  }, [loadAgencyDashboard]);

  async function handleCreateSubAccount(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const payload: Record<string, unknown> = {
        name: createForm.name,
        industryFocus: createForm.industryFocus,
        primaryContactName: createForm.primaryContactName,
        primaryContactEmail: createForm.primaryContactEmail,
        website: createForm.website,
        phone: createForm.phone,
        city: createForm.city,
        state: createForm.state,
        notes: createForm.notes,
        brandColor: createForm.brandColor,
        timezone: createForm.timezone,
        enabledModules: createForm.enabledModules,
        assignedEmployeeIds: createForm.assignedEmployeeIds,
      };
      if (createForm.includeClientLogin && createForm.clientEmail.trim()) {
        payload['clientLogin'] = {
          fullName: createForm.clientFullName.trim() || createForm.primaryContactName.trim() || 'Client Owner',
          email: createForm.clientEmail.trim(),
          role: createForm.clientRole,
          ...(createForm.clientPassword ? { password: createForm.clientPassword } : {}),
        };
      }
      const res = await apiRequest<{ subAccount: SubAccountSummary }>('/api/agency/sub-accounts', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onNotify(`Created client sub-account "${res.subAccount.name}".`);
      setCreateOpen(false);
      setCreateForm({
        name: '',
        industryFocus: 'Home Services',
        primaryContactName: '',
        primaryContactEmail: '',
        website: '',
        phone: '',
        city: '',
        state: '',
        notes: '',
        brandColor: '#1d4ed8',
        timezone: 'America/New_York',
        enabledModules: { ...DEFAULT_ENABLED_MODULES },
        includeClientLogin: false,
        clientFullName: '',
        clientEmail: '',
        clientPassword: '',
        clientRole: 'ACCOUNT_OWNER',
        assignedEmployeeIds: [],
      });
      await loadAgencyDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create sub-account.', 'error');
    } finally {
      setCreating(false);
    }
  }

  function openEditModal(sub: SubAccountSummary) {
    setEditTarget(sub);
    setEditForm({
      name: sub.name,
      industryFocus: sub.industryFocus,
      primaryContactName: sub.primaryContactName || '',
      primaryContactEmail: sub.primaryContactEmail || '',
      website: sub.website || '',
      phone: sub.phone || '',
      email: sub.email || '',
      address: sub.address || '',
      city: sub.city || '',
      state: sub.state || '',
      notes: sub.notes || '',
      brandColor: sub.brandColor || '#1d4ed8',
      timezone: sub.timezone || 'America/New_York',
    });
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    try {
      await apiRequest(`/api/agency/sub-accounts/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editForm),
      });
      onNotify(`Updated "${editForm.name}".`);
      setEditTarget(null);
      await loadAgencyDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update sub-account.', 'error');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleStatusChange(sub: SubAccountSummary, status: AccountStatus) {
    try {
      await apiRequest(`/api/agency/sub-accounts/${sub.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onNotify(`Updated "${sub.name}" status to ${status.toLowerCase()}.`);
      await loadAgencyDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update status.', 'error');
    }
  }

  function openModulesModal(sub: SubAccountSummary) {
    setModulesTarget(sub);
    setModulesDraft({ ...sub.enabledModules });
  }

  async function handleSaveModules(e: FormEvent) {
    e.preventDefault();
    if (!modulesTarget) return;
    setSavingModules(true);
    try {
      await apiRequest(`/api/agency/sub-accounts/${modulesTarget.id}/modules`, {
        method: 'PATCH',
        body: JSON.stringify({ enabledModules: modulesDraft }),
      });
      onNotify(`Updated enabled modules for "${modulesTarget.name}".`);
      setModulesTarget(null);
      await loadAgencyDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update modules.', 'error');
    } finally {
      setSavingModules(false);
    }
  }

  async function openAssignmentsModal(sub: SubAccountSummary) {
    setAssignTarget(sub);
    setAssignExpandedUser(null);
    try {
      const res = await apiRequest<{
        agencyMembers: AssignmentCandidate[];
        assignments: SubAssignmentRow[];
      }>(`/api/agency/sub-accounts/${sub.id}/assignments`);
      setAssignCandidates(res.agencyMembers);
      const nextState: typeof assignState = {};
      for (const member of res.agencyMembers) {
        const match = res.assignments.find((a) => a.userId === member.userId);
        const perms: Record<string, ModulePermissionLevel> = {};
        if (match?.modulePermissions) {
          for (const [k, v] of Object.entries(match.modulePermissions)) {
            if (v === 'NONE' || v === 'READ' || v === 'WRITE') {
              perms[k] = v;
            }
          }
        }
        nextState[member.userId] = {
          assigned: Boolean(match),
          role: (match?.role as OrgRole) || 'AGENCY_EMPLOYEE',
          modulePermissions: perms,
        };
      }
      setAssignState(nextState);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load assignments.', 'error');
      setAssignTarget(null);
    }
  }

  async function handleSaveAssignments(e: FormEvent) {
    e.preventDefault();
    if (!assignTarget) return;
    setSavingAssignments(true);
    try {
      const assignments = Object.entries(assignState)
        .filter(([, cfg]) => cfg.assigned)
        .map(([uid, cfg]) => ({
          userId: Number(uid),
          role: cfg.role,
          modulePermissions: cfg.modulePermissions,
        }));
      await apiRequest(`/api/agency/sub-accounts/${assignTarget.id}/assignments`, {
        method: 'PUT',
        body: JSON.stringify({ assignments }),
      });
      onNotify(`Saved employee assignments for "${assignTarget.name}".`);
      setAssignTarget(null);
      await loadAgencyDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save assignments.', 'error');
    } finally {
      setSavingAssignments(false);
    }
  }

  async function openClientUsersModal(sub: SubAccountSummary) {
    setClientUsersTarget(sub);
    setLoadingClientUsers(true);
    try {
      const res = await apiRequest<{ users: ClientUserRow[] }>(
        `/api/agency/sub-accounts/${sub.id}/users`,
      );
      setClientUsers(res.users);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load client logins.', 'error');
      setClientUsersTarget(null);
    } finally {
      setLoadingClientUsers(false);
    }
  }

  async function handleAddClientUser(e: FormEvent) {
    e.preventDefault();
    if (!clientUsersTarget) return;
    setSavingClientUser(true);
    try {
      await apiRequest(`/api/agency/sub-accounts/${clientUsersTarget.id}/users`, {
        method: 'POST',
        body: JSON.stringify({
          fullName: newClientUser.fullName,
          email: newClientUser.email,
          role: newClientUser.role,
          jobTitle: newClientUser.jobTitle,
          ...(newClientUser.password ? { password: newClientUser.password } : {}),
        }),
      });
      onNotify(`Added client login for ${newClientUser.email}.`);
      setNewClientUser({
        fullName: '',
        email: '',
        role: 'ACCOUNT_OWNER',
        jobTitle: 'Business Owner',
        password: '',
      });
      const res = await apiRequest<{ users: ClientUserRow[] }>(
        `/api/agency/sub-accounts/${clientUsersTarget.id}/users`,
      );
      setClientUsers(res.users);
      await loadAgencyDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not provision client user.', 'error');
    } finally {
      setSavingClientUser(false);
    }
  }

  async function handleUpdateClientRole(membershipId: number, role: OrgRole) {
    if (!clientUsersTarget) return;
    try {
      await apiRequest(`/api/agency/sub-accounts/${clientUsersTarget.id}/users/${membershipId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      onNotify('Client user role updated.');
      const res = await apiRequest<{ users: ClientUserRow[] }>(
        `/api/agency/sub-accounts/${clientUsersTarget.id}/users`,
      );
      setClientUsers(res.users);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update client user.', 'error');
    }
  }

  async function handleRemoveClientUser(membershipId: number) {
    if (!clientUsersTarget) return;
    try {
      await apiRequest(`/api/agency/sub-accounts/${clientUsersTarget.id}/users/${membershipId}`, {
        method: 'DELETE',
      });
      onNotify('Removed client user.');
      const res = await apiRequest<{ users: ClientUserRow[] }>(
        `/api/agency/sub-accounts/${clientUsersTarget.id}/users`,
      );
      setClientUsers(res.users);
      await loadAgencyDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove client user.', 'error');
    }
  }

  async function openActivityModal(sub: SubAccountSummary) {
    setActivityTarget(sub);
    setLoadingActivity(true);
    try {
      const res = await apiRequest<{ logs: ActivityLogItem[] }>(
        `/api/agency/sub-accounts/${sub.id}/activity`,
      );
      setActivityLogs(res.logs);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load activity.', 'error');
      setActivityTarget(null);
    } finally {
      setLoadingActivity(false);
    }
  }

  async function handleAddEmployee(e: FormEvent) {
    e.preventDefault();
    setSavingEmployee(true);
    try {
      await apiRequest('/api/agency/employees', {
        method: 'POST',
        body: JSON.stringify({
          fullName: employeeForm.fullName,
          email: employeeForm.email,
          role: employeeForm.role,
          jobTitle: employeeForm.jobTitle,
          ...(employeeForm.password ? { password: employeeForm.password } : {}),
          subAccountIds: employeeForm.subAccountIds,
        }),
      });
      onNotify(`Added agency member ${employeeForm.fullName}.`);
      setEmployeeModalOpen(false);
      setEmployeeForm({
        fullName: '',
        email: '',
        role: 'AGENCY_EMPLOYEE',
        jobTitle: 'Account Specialist',
        password: '',
        subAccountIds: [],
      });
      await loadAgencyDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add agency employee.', 'error');
    } finally {
      setSavingEmployee(false);
    }
  }

  const canManageAgency = Boolean(data?.canManageAgency);
  const filteredSubAccounts = (data?.subAccounts ?? []).filter((sub) => {
    if (statusFilter !== 'ALL' && sub.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      sub.name.toLowerCase().includes(q) ||
      sub.industryFocus.toLowerCase().includes(q) ||
      sub.city.toLowerCase().includes(q) ||
      sub.state.toLowerCase().includes(q) ||
      sub.primaryContactName.toLowerCase().includes(q) ||
      sub.primaryContactEmail.toLowerCase().includes(q)
    );
  });

  const m = data?.metrics;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${data?.agency?.name || activeOrg.name} — Multi-Account Overview`}
        subtitle="Manage client sub-accounts, module permissions, team assignments, and agency-wide performance."
        actions={
          <>
            <button
              type="button"
              onClick={loadAgencyDashboard}
              disabled={loading}
              className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            {canManageAgency && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="h-9 inline-flex items-center gap-1.5 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Create Sub-Account</span>
              </button>
            )}
          </>
        }
      />

      {loading && !data ? (
        <SkeletonCards count={4} />
      ) : (
        m && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiMetricCard
              label="Client Sub-Accounts"
              value={m.totalClients}
              icon={<Building2 className="w-4 h-4 text-blue-600" />}
              detail={`${m.activeAccounts} active · ${m.suspendedAccounts} suspended · ${m.archivedAccounts} archived`}
            />
            <KpiMetricCard
              label="Leads & Opportunities"
              value={`${m.totalLeads.toLocaleString()} / ${m.totalOpportunities.toLocaleString()}`}
              icon={<Users className="w-4 h-4" />}
              detail={`Open pipeline ${formatUsd(m.pipelineValueCents)}`}
            />
            <KpiMetricCard
              label="Total Appointments"
              value={m.totalAppointments.toLocaleString()}
              icon={<Calendar className="w-4 h-4" />}
              detail="Booked across client sub-accounts"
            />
            <KpiMetricCard
              label="Agency Client Revenue"
              value={formatUsd(m.totalRevenueCents)}
              icon={<DollarSign className="w-4 h-4 text-emerald-600" />}
              accentTone="success"
              detail={`Outstanding ${formatUsd(m.outstandingInvoicesCents)} (${m.outstandingInvoicesCount} invoices)`}
            />
          </div>
        )
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          ariaLabel="Agency sections"
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'accounts',
              label: 'Client Sub-Accounts',
              count: data?.subAccounts.length ?? 0,
            },
            ...(canManageAgency
              ? [
                  {
                    value: 'employees' as const,
                    label: 'Agency Employees',
                    count: employees.length,
                  },
                ]
              : []),
            {
              value: 'activity',
              label: 'Recent Activity',
            },
          ]}
        />

        {tab === 'accounts' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search client sub-accounts..."
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <SegmentedControl
              ariaLabel="Filter by account status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'ALL', label: 'All' },
                { value: 'ACTIVE', label: 'Active' },
                { value: 'SUSPENDED', label: 'Suspended' },
                { value: 'ARCHIVED', label: 'Archived' },
              ]}
            />
          </div>
        )}
      </div>

      {tab === 'accounts' && (
        <div className="space-y-4">
          {loading && !data ? (
            <SkeletonRows rows={4} />
          ) : filteredSubAccounts.length === 0 ? (
            <EmptyState
              icon={<Building2 className="w-5 h-5" />}
              title={
                (data?.subAccounts.length ?? 0) === 0
                  ? 'No client sub-accounts yet'
                  : 'No matching client accounts'
              }
              description={
                canManageAgency
                  ? 'Create an independent sub-account for each client business with isolated CRM, pipelines, calendars, websites, and role-based portal access.'
                  : 'No client sub-accounts have been assigned to your account yet.'
              }
              action={
                canManageAgency && (data?.subAccounts.length ?? 0) === 0 ? (
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="h-9 inline-flex items-center gap-1.5 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create First Client Sub-Account</span>
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-3.5">
              {filteredSubAccounts.map((sub) => {
                const statusLabel = STATUS_LABEL[sub.status] || 'Active';
                const menuItems: ActionMenuItem[] = [
                  {
                    label: 'Activity Log',
                    icon: <Activity className="w-3.5 h-3.5" />,
                    onSelect: () => openActivityModal(sub),
                  },
                  ...(canManageAgency
                    ? [
                        {
                          label: 'Edit Business Details',
                          icon: <Edit3 className="w-3.5 h-3.5" />,
                          onSelect: () => openEditModal(sub),
                        },
                        {
                          label: 'Feature Modules',
                          icon: <Sliders className="w-3.5 h-3.5" />,
                          onSelect: () => openModulesModal(sub),
                        },
                        {
                          label: 'Assign Staff',
                          icon: <ShieldCheck className="w-3.5 h-3.5" />,
                          onSelect: () => openAssignmentsModal(sub),
                        },
                        {
                          label: 'Client Portal Logins',
                          icon: <KeyRound className="w-3.5 h-3.5" />,
                          onSelect: () => openClientUsersModal(sub),
                        },
                        ...(sub.status === 'ACTIVE'
                          ? [
                              {
                                label: 'Suspend Account',
                                icon: <PauseCircle className="w-3.5 h-3.5" />,
                                tone: 'warning' as const,
                                dividerBefore: true,
                                onSelect: () => handleStatusChange(sub, 'SUSPENDED'),
                              },
                            ]
                          : [
                              {
                                label: 'Reactivate Account',
                                icon: <PlayCircle className="w-3.5 h-3.5" />,
                                tone: 'success' as const,
                                dividerBefore: true,
                                onSelect: () => handleStatusChange(sub, 'ACTIVE'),
                              },
                            ]),
                        ...(sub.status !== 'ARCHIVED'
                          ? [
                              {
                                label: 'Archive Account',
                                icon: <Archive className="w-3.5 h-3.5" />,
                                tone: 'danger' as const,
                                onSelect: () => handleStatusChange(sub, 'ARCHIVED'),
                              },
                            ]
                          : []),
                      ]
                    : []),
                ];

                return (
                  <div
                    key={sub.id}
                    className="bg-white border border-slate-200/90 hover:border-slate-300 rounded-xl p-5 flex flex-col gap-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div
                          className="w-10 h-10 rounded-lg text-white font-bold text-xs flex items-center justify-center shrink-0 shadow-xs"
                          style={{ backgroundColor: sub.brandColor || '#2563eb' }}
                        >
                          {sub.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-3">
                            <h3 className="text-sm font-semibold text-slate-900 truncate">
                              {sub.name}
                            </h3>
                            <StatusIndicator status={statusLabel} tone={sub.status} />
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                            <span>{sub.industryFocus}</span>
                            {(sub.city || sub.state) && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span>{[sub.city, sub.state].filter(Boolean).join(', ')}</span>
                              </>
                            )}
                            {sub.primaryContactName && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span>{sub.primaryContactName}</span>
                              </>
                            )}
                            <span className="text-slate-300">·</span>
                            <span className="font-mono tabular-nums">
                              {sub.enabledModuleCount}/{MODULE_KEYS.length} modules
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="tabular-nums">
                              {sub.clientUsersCount} client logins
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSwitchOrg(sub.id)}
                          className="h-8 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-[#0B1120] text-white text-xs font-semibold hover:bg-slate-800 whitespace-nowrap"
                        >
                          <span>Open Workspace</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                        <ActionMenu label="Manage" items={menuItems} />
                      </div>
                    </div>

                    <div className="pt-3.5 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500">Leads</div>
                        <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                          {sub.metrics.leadsCount}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Open Deals</div>
                        <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                          {sub.metrics.openOpportunitiesCount} ({formatUsd(sub.metrics.pipelineValueCents)})
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Appointments</div>
                        <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                          {sub.metrics.appointmentsCount}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Revenue</div>
                        <div className="mt-0.5 font-mono font-semibold text-emerald-700 tabular-nums">
                          {formatUsd(sub.metrics.revenueCents)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Outstanding</div>
                        <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                          {formatUsd(sub.metrics.outstandingInvoicesCents)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Assigned Staff</div>
                        <div className="mt-0.5 text-slate-700 truncate">
                          {sub.assignedEmployees.length > 0
                            ? sub.assignedEmployees.map((e) => e.fullName).join(', ')
                            : canManageAgency
                              ? 'Agency Admins'
                              : 'Assigned'}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'employees' && canManageAgency && (
        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Agency Team &amp; Sub-Account Access</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Agency Owners and Admins supervise all sub-accounts. Agency Employees only access assigned client accounts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEmployeeModalOpen(true)}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 shrink-0 whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add Agency Employee</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-6">Team Member</th>
                  <th className="py-3 px-4">Agency Role</th>
                  <th className="py-3 px-4">Assigned Sub-Accounts</th>
                  <th className="py-3 px-4">Last Sign-In</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {employees.map((emp) => (
                  <tr key={emp.membershipId} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-6">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-md bg-[#0B1120] text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                          {emp.avatarInitials}
                        </div>
                        <div>
                          <div className="font-medium text-slate-900">{emp.fullName}</div>
                          <div className="text-[11px] text-slate-500">
                            {emp.email} · {emp.jobTitle}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-medium text-slate-800 whitespace-nowrap">
                      {formatRoleLabel(emp.role)}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600">
                      {emp.assignedSubAccounts.length > 0 ? (
                        <span className="text-slate-700">
                          {emp.assignedSubAccounts.map((sa) => sa.name).join(' · ')}
                        </span>
                      ) : emp.role === 'AGENCY_OWNER' ||
                        emp.role === 'OWNER' ||
                        emp.role === 'AGENCY_ADMIN' ||
                        emp.role === 'ADMIN' ? (
                        <span className="text-slate-500">All client sub-accounts</span>
                      ) : (
                        <span className="text-amber-700">No sub-accounts assigned</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {emp.lastLoginAt ? new Date(emp.lastLoginAt).toLocaleDateString() : 'Pending'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Cross-Account Activity */}
      {tab === 'activity' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Recent Activity Across Agency & Client Accounts
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {data?.recentActivity.length ?? 0} events
            </span>
          </div>
          {(data?.recentActivity.length ?? 0) === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No activity recorded yet.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data!.recentActivity.map((log) => (
                <div
                  key={log.id}
                  className="px-6 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900">{log.summary}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      <span className="font-medium text-slate-700">{log.organizationName}</span> ·{' '}
                      {log.actorName || 'System'} · {log.action}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Create Sub-Account Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Create Client Sub-Account
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Provision an isolated workspace with its own CRM, pipelines, calendar, and portal login.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubAccount} className="mt-4 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client Business Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={createForm.name}
                    onChange={(e) => setCreateForm((s) => ({ ...s, name: e.target.value }))}
                    placeholder="Summit Roofing & Exteriors"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Industry Niche *
                  </label>
                  <input
                    type="text"
                    required
                    value={createForm.industryFocus}
                    onChange={(e) =>
                      setCreateForm((s) => ({ ...s, industryFocus: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Primary Contact Name
                  </label>
                  <input
                    type="text"
                    value={createForm.primaryContactName}
                    onChange={(e) =>
                      setCreateForm((s) => ({ ...s, primaryContactName: e.target.value }))
                    }
                    placeholder="Marcus Vance"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Primary Contact Email
                  </label>
                  <input
                    type="email"
                    value={createForm.primaryContactEmail}
                    onChange={(e) =>
                      setCreateForm((s) => ({ ...s, primaryContactEmail: e.target.value }))
                    }
                    placeholder="marcus@summitroofing.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={createForm.city}
                    onChange={(e) => setCreateForm((s) => ({ ...s, city: e.target.value }))}
                    placeholder="Austin"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                  <input
                    type="text"
                    value={createForm.state}
                    onChange={(e) => setCreateForm((s) => ({ ...s, state: e.target.value }))}
                    placeholder="TX"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              {/* Optional Dedicated Client Login */}
              <div className="border border-slate-200 rounded-lg p-3.5 space-y-3 bg-slate-50/70">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createForm.includeClientLogin}
                    onChange={(e) =>
                      setCreateForm((s) => ({ ...s, includeClientLogin: e.target.checked }))
                    }
                  />
                  <span>Provision Dedicated Client Portal Login</span>
                </label>

                {createForm.includeClientLogin && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <input
                      type="text"
                      required
                      value={createForm.clientFullName}
                      onChange={(e) =>
                        setCreateForm((s) => ({ ...s, clientFullName: e.target.value }))
                      }
                      placeholder="Client full name"
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <input
                      type="email"
                      required
                      value={createForm.clientEmail}
                      onChange={(e) =>
                        setCreateForm((s) => ({ ...s, clientEmail: e.target.value }))
                      }
                      placeholder="client@business.com"
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <input
                      type="password"
                      minLength={8}
                      value={createForm.clientPassword}
                      onChange={(e) =>
                        setCreateForm((s) => ({ ...s, clientPassword: e.target.value }))
                      }
                      placeholder="Password (min 8 chars)"
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <select
                      value={createForm.clientRole}
                      onChange={(e) =>
                        setCreateForm((s) => ({
                          ...s,
                          clientRole: e.target.value as (typeof CLIENT_ROLES)[number],
                        }))
                      }
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      {CLIENT_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Feature Modules Toggle */}
              <div>
                <div className="text-xs font-semibold text-slate-900 mb-2">
                  Enabled Feature Modules
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto border border-slate-200 rounded-lg p-3">
                  {TOGGLEABLE_MODULE_META.map((mod) => (
                    <label
                      key={mod.key}
                      className="flex items-center justify-between gap-2 text-xs text-slate-700 py-1 cursor-pointer"
                    >
                      <span>{mod.label}</span>
                      <input
                        type="checkbox"
                        checked={createForm.enabledModules[mod.key] !== false}
                        onChange={(e) =>
                          setCreateForm((s) => ({
                            ...s,
                            enabledModules: {
                              ...s.enabledModules,
                              [mod.key]: e.target.checked,
                            },
                          }))
                        }
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {creating ? 'Creating Sub-Account...' : 'Create Sub-Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Sub-Account Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-semibold text-slate-900">
                Edit Client Sub-Account — {editTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Name</label>
                  <input
                    type="text"
                    required
                    value={editForm.name}
                    onChange={(e) => setEditForm((s) => ({ ...s, name: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
                  <input
                    type="text"
                    required
                    value={editForm.industryFocus}
                    onChange={(e) => setEditForm((s) => ({ ...s, industryFocus: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Primary Contact
                  </label>
                  <input
                    type="text"
                    value={editForm.primaryContactName}
                    onChange={(e) =>
                      setEditForm((s) => ({ ...s, primaryContactName: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contact Email
                  </label>
                  <input
                    type="email"
                    value={editForm.primaryContactEmail}
                    onChange={(e) =>
                      setEditForm((s) => ({ ...s, primaryContactEmail: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Website</label>
                  <input
                    type="text"
                    value={editForm.website}
                    onChange={(e) => setEditForm((s) => ({ ...s, website: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={editForm.phone}
                    onChange={(e) => setEditForm((s) => ({ ...s, phone: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={editForm.city}
                    onChange={(e) => setEditForm((s) => ({ ...s, city: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                  <input
                    type="text"
                    value={editForm.state}
                    onChange={(e) => setEditForm((s) => ({ ...s, state: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={editForm.notes}
                  onChange={(e) => setEditForm((s) => ({ ...s, notes: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Feature Access Control (Modules) Modal */}
      {modulesTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Feature Access Control — {modulesTarget.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Disabled modules are hidden from this workspace and blocked across all backend APIs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModulesTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveModules} className="mt-4 space-y-3">
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-96 overflow-y-auto">
                {TOGGLEABLE_MODULE_META.map((mod) => {
                  const enabled = modulesDraft[mod.key] !== false;
                  return (
                    <label
                      key={mod.key}
                      className="px-4 py-2.5 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50"
                    >
                      <div>
                        <div className="text-xs font-semibold text-slate-900">{mod.label}</div>
                        <div className="text-[11px] text-slate-500">{mod.description}</div>
                      </div>
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) =>
                          setModulesDraft((prev) => ({ ...prev, [mod.key]: e.target.checked }))
                        }
                      />
                    </label>
                  );
                })}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModulesTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingModules}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingModules ? 'Saving...' : 'Save Module Access'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Employee Assignments & Granular Module Permissions Modal */}
      {assignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Assign Agency Employees — {assignTarget.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select which agency employees can access this sub-account and customize per-module permissions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssignments} className="mt-4 space-y-3">
              {assignCandidates.map((cand) => {
                const state = assignState[cand.userId] ?? {
                  assigned: false,
                  role: 'AGENCY_EMPLOYEE' as OrgRole,
                  modulePermissions: {},
                };
                const expanded = assignExpandedUser === cand.userId;
                return (
                  <div key={cand.userId} className="border border-slate-200 rounded-lg p-3.5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <label className="flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={state.assigned}
                          onChange={(e) =>
                            setAssignState((prev) => ({
                              ...prev,
                              [cand.userId]: { ...state, assigned: e.target.checked },
                            }))
                          }
                        />
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            {cand.fullName}{' '}
                            <span className="text-slate-500 font-normal">
                              ({formatRoleLabel(cand.agencyRole)})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">{cand.email}</div>
                        </div>
                      </label>

                      {state.assigned && (
                        <div className="flex items-center gap-2">
                          <select
                            value={state.role}
                            onChange={(e) =>
                              setAssignState((prev) => ({
                                ...prev,
                                [cand.userId]: { ...state, role: e.target.value as OrgRole },
                              }))
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                          >
                            <option value="AGENCY_EMPLOYEE">Agency Employee</option>
                            <option value="MANAGER">Manager</option>
                            <option value="SALES_REP">Sales Representative</option>
                            <option value="MARKETING_SPECIALIST">Marketing Specialist</option>
                            <option value="READ_ONLY">Read-only User</option>
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              setAssignExpandedUser(expanded ? null : cand.userId)
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {expanded ? 'Hide Modules' : 'Module Overrides'}
                          </button>
                        </div>
                      )}
                    </div>

                    {state.assigned && expanded && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                        {TOGGLEABLE_MODULE_META.map((mod) => (
                          <div
                            key={mod.key}
                            className="flex items-center justify-between gap-2 text-[11px]"
                          >
                            <span className="text-slate-700 truncate">{mod.label}</span>
                            <select
                              value={state.modulePermissions[mod.key] || 'DEFAULT'}
                              onChange={(e) => {
                                const val = e.target.value;
                                setAssignState((prev) => {
                                  const nextPerms = { ...state.modulePermissions };
                                  if (val === 'DEFAULT') {
                                    delete nextPerms[mod.key];
                                  } else {
                                    nextPerms[mod.key] = val as ModulePermissionLevel;
                                  }
                                  return {
                                    ...prev,
                                    [cand.userId]: { ...state, modulePermissions: nextPerms },
                                  };
                                });
                              }}
                              className="px-2 py-1 rounded border border-slate-200 bg-white text-[11px]"
                            >
                              <option value="DEFAULT">Role Default</option>
                              <option value="WRITE">Read & Write</option>
                              <option value="READ">Read Only</option>
                              <option value="NONE">Blocked</option>
                            </select>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssignTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAssignments}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingAssignments ? 'Saving...' : 'Save Assignments'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Client Portal Logins Modal */}
      {clientUsersTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6 shadow-xl space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Client Portal Logins — {clientUsersTarget.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dedicated client users see only their own workspace and permitted modules—never agency controls.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setClientUsersTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Add Client Login Form */}
            <form
              onSubmit={handleAddClientUser}
              className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-3"
            >
              <div className="text-xs font-semibold text-slate-900">Add Client User Login</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={newClientUser.fullName}
                  onChange={(e) =>
                    setNewClientUser((s) => ({ ...s, fullName: e.target.value }))
                  }
                  placeholder="Full name"
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                />
                <input
                  type="email"
                  required
                  value={newClientUser.email}
                  onChange={(e) => setNewClientUser((s) => ({ ...s, email: e.target.value }))}
                  placeholder="client@company.com"
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                />
                <select
                  value={newClientUser.role}
                  onChange={(e) =>
                    setNewClientUser((s) => ({
                      ...s,
                      role: e.target.value as (typeof CLIENT_ROLES)[number],
                    }))
                  }
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                >
                  {CLIENT_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
                <input
                  type="password"
                  minLength={8}
                  value={newClientUser.password}
                  onChange={(e) =>
                    setNewClientUser((s) => ({ ...s, password: e.target.value }))
                  }
                  placeholder="Initial password (min 8 chars)"
                  className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingClientUser}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingClientUser ? 'Adding...' : 'Provision Client Login'}
                </button>
              </div>
            </form>

            {/* Existing Client Users */}
            <div>
              {loadingClientUsers ? (
                <div className="py-4">
                  <SkeletonRows count={3} />
                </div>
              ) : clientUsers.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">
                  No dedicated client users provisioned yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {clientUsers.map((cu) => (
                    <div
                      key={cu.membershipId}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-900">{cu.fullName}</div>
                        <div className="text-[11px] text-slate-500">
                          {cu.email} · Last sign-in:{' '}
                          {cu.lastLoginAt
                            ? new Date(cu.lastLoginAt).toLocaleDateString()
                            : 'Never'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={cu.role}
                          onChange={(e) =>
                            handleUpdateClientRole(cu.membershipId, e.target.value as OrgRole)
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                        >
                          {CLIENT_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => handleRemoveClientUser(cu.membershipId)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                          aria-label={`Remove ${cu.fullName}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Account Activity Modal */}
      {activityTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl max-h-[85vh] flex flex-col bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Account Activity — {activityTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setActivityTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">
              {loadingActivity ? (
                <div className="py-4">
                  <SkeletonRows count={4} />
                </div>
              ) : activityLogs.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No activity logged for this client account yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {activityLogs.map((log) => (
                    <div key={log.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900">{log.summary}</div>
                        <div className="text-[11px] text-slate-500">
                          {log.actorName || 'System'} · {log.action}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add Agency Employee Modal */}
      {employeeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-semibold text-slate-900">Add Agency Team Member</h3>
              <button
                type="button"
                onClick={() => setEmployeeModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddEmployee} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={employeeForm.fullName}
                  onChange={(e) => setEmployeeForm((s) => ({ ...s, fullName: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={employeeForm.email}
                  onChange={(e) => setEmployeeForm((s) => ({ ...s, email: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={employeeForm.role}
                    onChange={(e) =>
                      setEmployeeForm((s) => ({
                        ...s,
                        role: e.target.value as 'AGENCY_OWNER' | 'AGENCY_ADMIN' | 'AGENCY_EMPLOYEE',
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="AGENCY_EMPLOYEE">Agency Employee</option>
                    <option value="AGENCY_ADMIN">Agency Admin</option>
                    <option value="AGENCY_OWNER">Agency Owner</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Job Title</label>
                  <input
                    type="text"
                    required
                    value={employeeForm.jobTitle}
                    onChange={(e) => setEmployeeForm((s) => ({ ...s, jobTitle: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Password (Optional)
                </label>
                <input
                  type="password"
                  minLength={8}
                  value={employeeForm.password}
                  onChange={(e) => setEmployeeForm((s) => ({ ...s, password: e.target.value }))}
                  placeholder="Min 8 characters for direct password login"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              {(data?.subAccounts.length ?? 0) > 0 && employeeForm.role === 'AGENCY_EMPLOYEE' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Assign to Client Sub-Accounts
                  </label>
                  <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                    {data!.subAccounts.map((sa) => (
                      <label key={sa.id} className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={employeeForm.subAccountIds.includes(sa.id)}
                          onChange={(e) => {
                            setEmployeeForm((s) => ({
                              ...s,
                              subAccountIds: e.target.checked
                                ? [...s.subAccountIds, sa.id]
                                : s.subAccountIds.filter((id) => id !== sa.id),
                            }));
                          }}
                        />
                        <span>{sa.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEmployeeModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEmployee}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingEmployee ? 'Adding...' : 'Add Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

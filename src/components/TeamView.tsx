import { Plus, Shield, Sliders, Trash2, UserPlus, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  TOGGLEABLE_MODULE_META,
  canManageTeam,
  formatRoleLabel,
} from '../lib/permissions';
import type {
  ActivityLogItem,
  ModulePermissionLevel,
  ModulePermissionsMap,
  OrgRole,
  OrganizationSummary,
  TeamMember,
} from '../types/os';

interface TeamViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  currentUserId: number;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const AGENCY_ROLE_OPTIONS: Array<{ value: OrgRole; label: string; scope: string }> = [
  { value: 'AGENCY_OWNER', label: 'Agency Owner', scope: 'Full control across agency and all client sub-accounts' },
  { value: 'AGENCY_ADMIN', label: 'Agency Admin', scope: 'Manage client sub-accounts, team roles & integrations' },
  { value: 'AGENCY_EMPLOYEE', label: 'Agency Employee', scope: 'Access assigned client sub-accounts and execution modules' },
  { value: 'MANAGER', label: 'Manager', scope: 'Oversee campaigns, pipeline & client delivery' },
  { value: 'SALES_REP', label: 'Sales Representative', scope: 'Manage leads, CRM & sales deals' },
  { value: 'MARKETING_SPECIALIST', label: 'Marketing Specialist', scope: 'Manage GBP, reviews, content & tasks' },
];

const SUB_ACCOUNT_ROLE_OPTIONS: Array<{ value: OrgRole; label: string; scope: string }> = [
  { value: 'ACCOUNT_OWNER', label: 'Account Owner', scope: 'Full control of this client workspace, billing & users' },
  { value: 'ACCOUNT_ADMIN', label: 'Account Admin', scope: 'Manage business settings, team & permitted modules' },
  { value: 'MANAGER', label: 'Manager', scope: 'Oversee pipelines, campaigns, calendar & team tasks' },
  { value: 'STAFF', label: 'Staff', scope: 'Work CRM, pipeline, conversations, tasks & reputation' },
  { value: 'READ_ONLY', label: 'Read-only User', scope: 'View dashboards, reports & permitted modules only' },
  { value: 'CLIENT', label: 'Client User', scope: 'Client portal dashboard, reports, invoices & conversations' },
];

export function TeamView({ activeOrg, activeRole, currentUserId, onNotify }: TeamViewProps) {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [logs, setLogs] = useState<ActivityLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [inviteOpen, setInviteOpen] = useState(false);

  const isSubAccount = activeOrg.accountType === 'SUB_ACCOUNT';
  const roleOptions = isSubAccount ? SUB_ACCOUNT_ROLE_OPTIONS : AGENCY_ROLE_OPTIONS;

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [jobTitle, setJobTitle] = useState(isSubAccount ? 'Team Member' : 'Account Specialist');
  const [role, setRole] = useState<OrgRole>(isSubAccount ? 'STAFF' : 'AGENCY_EMPLOYEE');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [confirmRemove, setConfirmRemove] = useState<TeamMember | null>(null);
  const [permTarget, setPermTarget] = useState<TeamMember | null>(null);
  const [permDraft, setPermDraft] = useState<Record<string, ModulePermissionLevel>>({});
  const [savingPerms, setSavingPerms] = useState(false);

  const isAdmin = canManageTeam(activeRole);

  useEffect(() => {
    setRole(isSubAccount ? 'STAFF' : 'AGENCY_EMPLOYEE');
    setJobTitle(isSubAccount ? 'Team Member' : 'Account Specialist');
  }, [isSubAccount]);

  const loadTeam = useCallback(async () => {
    setLoading(true);
    try {
      const [teamRes, logRes] = await Promise.all([
        apiRequest<{ members: TeamMember[] }>('/api/organizations/current/team'),
        apiRequest<{ logs: ActivityLogItem[] }>('/api/organizations/current/activity'),
      ]);
      setMembers(teamRes.members);
      setLogs(logRes.logs);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load team data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/organizations/current/team', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          email,
          role,
          jobTitle,
          ...(password.trim() ? { password: password.trim() } : {}),
        }),
      });
      onNotify(`Added ${fullName} to ${activeOrg.name}.`);
      setFullName('');
      setEmail('');
      setPassword('');
      setJobTitle(isSubAccount ? 'Team Member' : 'Account Specialist');
      setRole(isSubAccount ? 'STAFF' : 'AGENCY_EMPLOYEE');
      setInviteOpen(false);
      await loadTeam();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add team member.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleRoleChange(member: TeamMember, nextRole: OrgRole) {
    try {
      await apiRequest(`/api/organizations/current/team/${member.membershipId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      onNotify('Member role updated.');
      await loadTeam();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update role.', 'error');
    }
  }

  function openPermissionsModal(member: TeamMember) {
    setPermTarget(member);
    const nextDraft: Record<string, ModulePermissionLevel> = {};
    const existing = (member.modulePermissions ?? {}) as ModulePermissionsMap;
    for (const [k, v] of Object.entries(existing)) {
      if (v === 'NONE' || v === 'READ' || v === 'WRITE') {
        nextDraft[k] = v;
      }
    }
    setPermDraft(nextDraft);
  }

  async function handleSaveModulePermissions(e: FormEvent) {
    e.preventDefault();
    if (!permTarget) return;
    setSavingPerms(true);
    try {
      await apiRequest(`/api/organizations/current/team/${permTarget.membershipId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: permTarget.role,
          modulePermissions: permDraft,
        }),
      });
      onNotify(`Saved module permissions for ${permTarget.fullName}.`);
      setPermTarget(null);
      await loadTeam();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save permissions.', 'error');
    } finally {
      setSavingPerms(false);
    }
  }

  async function handleRemoveMember(member: TeamMember) {
    try {
      await apiRequest(`/api/organizations/current/team/${member.membershipId}`, {
        method: 'DELETE',
      });
      onNotify(`Removed ${member.fullName} from workspace.`);
      setConfirmRemove(null);
      await loadTeam();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove member.', 'error');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Team Management & Permissions</h1>
          <p className="mt-1 text-xs text-slate-600">
            Manage role-based access control and granular module permissions for {activeOrg.name}.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add Team Member</span>
          </button>
        )}
      </div>

      {/* Team Members Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Workspace Members</h2>
          <span className="text-xs text-slate-500 tabular-nums">{members.length} total</span>
        </div>

        {loading ? (
          <div className="p-6 text-xs text-slate-500">Loading workspace members...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-6">Member</th>
                  <th className="py-3 px-4">Job Title</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Last Sign-In</th>
                  {isAdmin && <th className="py-3 px-6 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {members.map((m) => {
                  const hasRoleInOptions = roleOptions.some((opt) => opt.value === m.role);
                  return (
                    <tr key={m.membershipId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-md bg-slate-900 text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                            {m.avatarInitials}
                          </div>
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900">
                              {m.fullName}
                              {m.userId === currentUserId ? ' (You)' : ''}
                              {m.isEmployeeAssignment ? (
                                <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-medium">
                                  Agency Assigned
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-slate-500">{m.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700">{m.jobTitle}</td>
                      <td className="py-3.5 px-4">
                        {isAdmin ? (
                          <select
                            aria-label={`Role for ${m.fullName}`}
                            value={m.role}
                            onChange={(e) => handleRoleChange(m, e.target.value as OrgRole)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
                          >
                            {!hasRoleInOptions && (
                              <option value={m.role}>{formatRoleLabel(m.role)}</option>
                            )}
                            {roleOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-slate-800">
                            {formatRoleLabel(m.role)}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-500 tabular-nums">
                        {m.lastLoginAt ? new Date(m.lastLoginAt).toLocaleDateString() : 'Pending'}
                      </td>
                      {isAdmin && (
                        <td className="py-3.5 px-6 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openPermissionsModal(m)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Sliders className="w-3 h-3" />
                              <span>Modules</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemove(m)}
                              disabled={m.userId === currentUserId}
                              aria-label={`Remove ${m.fullName}`}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-30"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* RBAC Matrix + Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Shield className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900">Role Permission Tiers</h2>
          </div>
          <div className="mt-4 divide-y divide-slate-100">
            {roleOptions.map((item) => (
              <div key={item.value} className="py-2.5">
                <div className="text-xs font-semibold text-slate-900">{item.label}</div>
                <div className="text-xs text-slate-500 mt-0.5">{item.scope}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">Workspace Audit Log</h2>
            <span className="text-xs text-slate-500 tabular-nums">{logs.length} recent events</span>
          </div>
          {logs.length === 0 ? (
            <p className="py-6 text-xs text-slate-500">No activity recorded yet.</p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {logs.map((log) => (
                <div key={log.id} className="py-2.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-800 truncate">
                      {log.summary}
                    </div>
                    <div className="text-[11px] text-slate-500">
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
      </div>

      {/* Add Member Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Add Team Member</h3>
            <p className="mt-1 text-xs text-slate-600">
              Grant scoped role and module access inside {activeOrg.name}.
            </p>
            <form onSubmit={handleAddMember} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@company.com"
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as OrgRole)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {roleOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Job Title
                  </label>
                  <input
                    type="text"
                    required
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Initial Password (Optional)
                </label>
                <input
                  type="password"
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 8 chars for email/password sign-in"
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{saving ? 'Adding...' : 'Add Member'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Granular Module Permissions Modal */}
      {permTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Module Permissions — {permTarget.fullName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Override default role access ({formatRoleLabel(permTarget.role)}) for individual modules.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPermTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveModulePermissions} className="mt-4 space-y-4">
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-96 overflow-y-auto">
                {TOGGLEABLE_MODULE_META.map((mod) => (
                  <div
                    key={mod.key}
                    className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
                  >
                    <span className="font-medium text-slate-800">{mod.label}</span>
                    <select
                      value={permDraft[mod.key] || 'DEFAULT'}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPermDraft((prev) => {
                          const next = { ...prev };
                          if (val === 'DEFAULT') {
                            delete next[mod.key];
                          } else {
                            next[mod.key] = val as ModulePermissionLevel;
                          }
                          return next;
                        });
                      }}
                      className="px-2.5 py-1 rounded border border-slate-200 bg-white text-xs"
                    >
                      <option value="DEFAULT">Role Default</option>
                      <option value="WRITE">Read & Write</option>
                      <option value="READ">Read Only</option>
                      <option value="NONE">Blocked</option>
                    </select>
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPermTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPerms}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingPerms ? 'Saving...' : 'Save Module Permissions'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Removal Modal */}
      {confirmRemove && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Remove Team Member</h3>
            <p className="mt-2 text-xs text-slate-600">
              Remove <strong>{confirmRemove.fullName}</strong> ({confirmRemove.email}) from{' '}
              {activeOrg.name}? They will immediately lose access to this workspace.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRemove(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleRemoveMember(confirmRemove)}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                Remove Member
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

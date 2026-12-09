import { AlertCircle, LayoutList, Columns3, Plus, Sparkles, Trash2 } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { OrganizationSummary, TeamMember } from '../types/os';

interface TaskRow {
  id: number;
  title: string;
  description: string;
  notes: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  status: 'TODO' | 'IN_PROGRESS' | 'DONE';
  recurrence: 'NONE' | 'WEEKLY' | 'MONTHLY';
  dueAt: string | null;
  assigneeName: string | null;
  businessName: string | null;
  contactName: string | null;
  dealTitle: string | null;
  isOverdue: boolean;
  isSample: boolean;
}

interface TasksViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function TasksView({ activeOrg, onNotify }: TasksViewProps) {
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [businesses, setBusinesses] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'list' | 'board'>('board');
  const [q, setQ] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [tplKey, setTplKey] = useState<'gbp_local_seo' | 'reputation_funnel'>('gbp_local_seo');
  const [tplBusinessId, setTplBusinessId] = useState('');
  const [tplLabel, setTplLabel] = useState('');

  const [form, setForm] = useState({
    title: '',
    description: '',
    priority: 'MEDIUM',
    recurrence: 'NONE',
    dueAt: '',
    assignedUserId: '',
    businessId: '',
  });

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (priorityFilter) params.set('priority', priorityFilter);
      const [tRes, mRes, bRes] = await Promise.all([
        apiRequest<{ tasks: TaskRow[] }>(`/api/tasks?${params.toString()}`),
        apiRequest<{ members: TeamMember[] }>('/api/organizations/current/team'),
        apiRequest<{ businesses: Array<{ id: number; name: string }> }>('/api/businesses'),
      ]);
      setTasks(tRes.tasks);
      setMembers(mRes.members);
      setBusinesses(bRes.businesses);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load tasks.', 'error');
    } finally {
      setLoading(false);
    }
  }, [q, priorityFilter, activeOrg.id, onNotify]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  async function handleCreateTask(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title,
          description: form.description,
          priority: form.priority,
          recurrence: form.recurrence,
          dueAt: form.dueAt ? `${form.dueAt}T17:00:00.000Z` : null,
          assignedUserId: form.assignedUserId ? Number(form.assignedUserId) : null,
          businessId: form.businessId ? Number(form.businessId) : null,
        }),
      });
      onNotify(`Created task "${form.title}".`);
      setCreateOpen(false);
      setForm({
        title: '',
        description: '',
        priority: 'MEDIUM',
        recurrence: 'NONE',
        dueAt: '',
        assignedUserId: '',
        businessId: '',
      });
      await loadTasks();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create task.', 'error');
    }
  }

  async function handleStatusChange(id: number, status: TaskRow['status']) {
    try {
      await apiRequest(`/api/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadTasks();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update task.', 'error');
    }
  }

  async function handleDeleteTask(id: number) {
    try {
      await apiRequest(`/api/tasks/${id}`, { method: 'DELETE' });
      onNotify('Task deleted.');
      await loadTasks();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete task.', 'error');
    }
  }

  async function handleApplyTemplate(e: FormEvent) {
    e.preventDefault();
    try {
      const biz = businesses.find((b) => String(b.id) === tplBusinessId);
      const clientLabel = tplLabel.trim() || biz?.name || 'New Client';
      const res = await apiRequest<{ tasksCreated: number }>('/api/tasks/apply-template', {
        method: 'POST',
        body: JSON.stringify({
          templateKey: tplKey,
          businessId: tplBusinessId ? Number(tplBusinessId) : null,
          clientLabel,
        }),
      });
      onNotify(`Created ${res.tasksCreated} onboarding tasks for ${clientLabel}.`);
      setTemplateOpen(false);
      setTplLabel('');
      await loadTasks();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not apply template.', 'error');
    }
  }

  const columns: Array<{ key: TaskRow['status']; label: string }> = [
    { key: 'TODO', label: 'To Do' },
    { key: 'IN_PROGRESS', label: 'In Progress' },
    { key: 'DONE', label: 'Completed' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Tasks & Client Onboarding</h1>
          <p className="mt-1 text-xs text-slate-600">
            Track team deliverables, overdue tasks, recurring retainers, and client onboarding
            checklists.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                viewMode === 'board' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Board</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium ${
                viewMode === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setTemplateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            <span>Onboarding Template</span>
          </button>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" />
            <span>New Task</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search task titles..."
          className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
        />
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="">All Priorities</option>
          <option value="URGENT">URGENT</option>
          <option value="HIGH">HIGH</option>
          <option value="MEDIUM">MEDIUM</option>
          <option value="LOW">LOW</option>
        </select>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-500">
          Loading tasks...
        </div>
      ) : viewMode === 'board' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {columns.map((col) => {
            const colTasks = tasks.filter((t) => t.status === col.key);
            return (
              <div
                key={col.key}
                className="bg-slate-100/80 border border-slate-200 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">{col.label}</span>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    {colTasks.length}
                  </span>
                </div>
                {colTasks.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">No tasks</p>
                ) : (
                  <div className="space-y-2.5">
                    {colTasks.map((t) => (
                      <div
                        key={t.id}
                        className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-900">{t.title}</div>
                          <button
                            type="button"
                            onClick={() => handleDeleteTask(t.id)}
                            aria-label={`Delete ${t.title}`}
                            className="text-slate-400 hover:text-red-600 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {t.priority} priority
                          {t.businessName ? ` · ${t.businessName}` : ''}
                          {t.recurrence !== 'NONE' ? ` · ${t.recurrence}` : ''}
                        </div>
                        {t.isOverdue && (
                          <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>Overdue</span>
                          </div>
                        )}
                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono text-slate-500 tabular-nums">
                            {t.dueAt ? new Date(t.dueAt).toLocaleDateString() : 'No due date'}
                          </span>
                          <select
                            aria-label={`Status for ${t.title}`}
                            value={t.status}
                            onChange={(e) =>
                              handleStatusChange(t.id, e.target.value as TaskRow['status'])
                            }
                            className="px-2 py-1 rounded border border-slate-200 bg-slate-50 text-slate-700"
                          >
                            <option value="TODO">To Do</option>
                            <option value="IN_PROGRESS">In Progress</option>
                            <option value="DONE">Done</option>
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="py-3 px-5">Task</th>
                <th className="py-3 px-4">Priority</th>
                <th className="py-3 px-4">Assignee</th>
                <th className="py-3 px-4">Due Date</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {tasks.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50/70">
                  <td className="py-3.5 px-5">
                    <div className="font-semibold text-slate-900">{t.title}</div>
                    {t.businessName && (
                      <div className="text-[11px] text-slate-500">{t.businessName}</div>
                    )}
                  </td>
                  <td className="py-3.5 px-4 font-medium text-slate-700">{t.priority}</td>
                  <td className="py-3.5 px-4 text-slate-600">{t.assigneeName || 'Unassigned'}</td>
                  <td className="py-3.5 px-4 font-mono tabular-nums">
                    <span className={t.isOverdue ? 'text-red-700 font-semibold' : 'text-slate-600'}>
                      {t.dueAt ? new Date(t.dueAt).toLocaleDateString() : '—'}
                      {t.isOverdue ? ' (Overdue)' : ''}
                    </span>
                  </td>
                  <td className="py-3.5 px-4">
                    <select
                      value={t.status}
                      onChange={(e) =>
                        handleStatusChange(t.id, e.target.value as TaskRow['status'])
                      }
                      className="px-2.5 py-1 rounded border border-slate-200 bg-white text-xs"
                    >
                      <option value="TODO">To Do</option>
                      <option value="IN_PROGRESS">In Progress</option>
                      <option value="DONE">Done</option>
                    </select>
                  </td>
                  <td className="py-3.5 px-5 text-right">
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(t.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* New Task Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Create Task</h3>
            <form onSubmit={handleCreateTask} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm((s) => ({ ...s, title: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                  <select
                    value={form.priority}
                    onChange={(e) => setForm((s) => ({ ...s, priority: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="LOW">LOW</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HIGH">HIGH</option>
                    <option value="URGENT">URGENT</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    value={form.dueAt}
                    onChange={(e) => setForm((s) => ({ ...s, dueAt: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Assign To
                  </label>
                  <select
                    value={form.assignedUserId}
                    onChange={(e) => setForm((s) => ({ ...s, assignedUserId: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">Myself</option>
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.fullName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Recurrence
                  </label>
                  <select
                    value={form.recurrence}
                    onChange={(e) => setForm((s) => ({ ...s, recurrence: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="NONE">One-Time</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="MONTHLY">Monthly</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Client / Business
                </label>
                <select
                  value={form.businessId}
                  onChange={(e) => setForm((s) => ({ ...s, businessId: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="">None</option>
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  Create Task
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Onboarding Template Modal */}
      {templateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Apply Client Onboarding Template
            </h3>
            <form onSubmit={handleApplyTemplate} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Template</label>
                <select
                  value={tplKey}
                  onChange={(e) =>
                    setTplKey(e.target.value as 'gbp_local_seo' | 'reputation_funnel')
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="gbp_local_seo">
                    GBP & Local SEO Onboarding Pack (5 tasks)
                  </option>
                  <option value="reputation_funnel">
                    Reputation & Lead Funnel Launch (4 tasks)
                  </option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Linked Business
                </label>
                <select
                  value={tplBusinessId}
                  onChange={(e) => setTplBusinessId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="">Select or enter label below</option>
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Client Label
                </label>
                <input
                  type="text"
                  value={tplLabel}
                  onChange={(e) => setTplLabel(e.target.value)}
                  placeholder="Summit Ridge Roofing"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTemplateOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  Generate Checklist
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

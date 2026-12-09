import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Database,
  DollarSign,
  Mail,
  MessageSquare,
  RefreshCw,
  Star,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { canManageOrganization } from '../lib/permissions';
import type { DashboardPayload, NavSectionId, OrganizationSummary } from '../types/os';

interface DashboardViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  onNavigate: (section: NavSectionId) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type DateRangeKey = 'today' | '7d' | '30d' | '90d' | 'custom';

function formatCurrency(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

export function DashboardView({
  activeOrg,
  activeRole,
  onNavigate,
  onNotify,
}: DashboardViewProps) {
  const [range, setRange] = useState<DateRangeKey>('30d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sampleBusy, setSampleBusy] = useState(false);

  const canManage = canManageOrganization(activeRole) || activeRole === 'MANAGER';

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ range });
      if (range === 'custom' && customStart && customEnd) {
        params.set('start', customStart);
        params.set('end', customEnd);
      }
      const res = await apiRequest<DashboardPayload>(`/api/dashboard?${params.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, [range, customStart, customEnd, activeOrg.id]);

  useEffect(() => {
    if (range === 'custom' && (!customStart || !customEnd)) {
      return;
    }
    loadDashboard();
  }, [loadDashboard, range, customStart, customEnd]);

  async function handleLoadSampleData() {
    setSampleBusy(true);
    try {
      await apiRequest('/api/organizations/current/sample-data', { method: 'POST' });
      onNotify('Sample US local service dataset loaded into PostgreSQL.');
      await loadDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load sample data.', 'error');
    } finally {
      setSampleBusy(false);
    }
  }

  async function handleClearSampleData() {
    setSampleBusy(true);
    try {
      await apiRequest('/api/organizations/current/sample-data', { method: 'DELETE' });
      onNotify('Sample records cleared from workspace.');
      await loadDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not clear sample data.', 'error');
    } finally {
      setSampleBusy(false);
    }
  }

  const m = data?.metrics;
  const isEmptyAgency =
    data &&
    m &&
    m.totalContacts === 0 &&
    m.openOpportunities === 0 &&
    m.dealsWon === 0 &&
    m.totalRevenueCents === 0;

  const activeStages = (data?.stageSummary ?? []).filter((s) => s.count > 0 || !s.isLost);
  const maxStageValue = Math.max(1, ...activeStages.map((s) => s.valueCents));

  return (
    <div className="space-y-6">
      {/* Header & Date Filter Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            {activeOrg.accountType === 'SUB_ACCOUNT'
              ? `${activeOrg.name} Dashboard`
              : 'Agency Workspace Dashboard'}
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            {activeOrg.name} · {activeOrg.industryFocus}
            {data ? ` · Window: ${data.dateRange.label}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 rounded-lg bg-slate-100 border border-slate-200">
            {(
              [
                { key: 'today', label: 'Today' },
                { key: '7d', label: 'Last 7 days' },
                { key: '30d', label: 'Last 30 days' },
                { key: '90d', label: 'Last 90 days' },
                { key: 'custom', label: 'Custom' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setRange(opt.key)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  range === opt.key
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                aria-label="Start date"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                aria-label="End date"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800"
              />
            </div>
          )}

          <button
            type="button"
            onClick={loadDashboard}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Sample Data Banner */}
      {data?.hasSampleData && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 text-xs text-amber-900">
            <Database className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              <strong>Sample Dataset Active:</strong> Metrics currently include sample US local
              service business records (Roofing, Plumbing, HVAC, Electrical, Dental) for
              evaluation.
            </span>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={handleClearSampleData}
              disabled={sampleBusy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{sampleBusy ? 'Clearing...' : 'Clear Sample Data'}</span>
            </button>
          )}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between gap-4 text-xs text-red-800"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadDashboard}
            className="px-3 py-1.5 rounded-lg bg-white border border-red-200 font-semibold text-red-700 hover:bg-red-100"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 bg-white border border-slate-200 rounded-xl p-5 animate-pulse"
            >
              <div className="h-3 w-24 bg-slate-200 rounded" />
              <div className="mt-4 h-7 w-20 bg-slate-200 rounded" />
            </div>
          ))}
        </div>
      )}

      {/* Empty Agency Welcome State */}
      {!loading && isEmptyAgency && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="max-w-xl">
            <h2 className="text-lg font-semibold text-slate-900">
              Your agency workspace is connected to PostgreSQL
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              No contacts, deals, or invoices have been recorded yet in{' '}
              <span className="font-medium text-slate-900">{activeOrg.name}</span>. Complete your
              agency profile and integration settings, or load a clearly labeled sample dataset to
              inspect dashboard reporting immediately.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {canManage && (
              <button
                type="button"
                onClick={handleLoadSampleData}
                disabled={sampleBusy}
                className="px-4 py-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                {sampleBusy ? 'Loading Sample Data...' : 'Load Sample Agency Data'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="px-4 py-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Configure Agency Settings
            </button>
          </div>
        </div>
      )}

      {/* Primary KPI Grid */}
      {m && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Contacts & Leads */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Contacts</span>
                <Users className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {m.totalContacts.toLocaleString()}
              </div>
              <div className="mt-2 text-xs text-slate-500 tabular-nums">
                {m.newLeads} new · {m.qualifiedLeads} qualified · {m.activeClients} active clients
              </div>
            </div>

            {/* Pipeline Opportunities */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Open Opportunities</span>
                <CheckCircle2 className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {m.openOpportunities.toLocaleString()}
              </div>
              <div className="mt-2 text-xs text-slate-500 tabular-nums">
                {formatCurrency(m.pipelineValueCents)} open · {m.dealsWon} won · {m.dealsLost} lost
              </div>
            </div>

            {/* Revenue & MRR */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Revenue ({data.dateRange.label})</span>
                <DollarSign className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {formatCurrency(m.totalRevenueCents)}
              </div>
              <div className="mt-2 text-xs text-slate-500 tabular-nums">
                MRR: {formatCurrency(m.mrrCents)} · Outstanding:{' '}
                {formatCurrency(m.outstandingInvoicesCents)} ({m.outstandingInvoicesCount})
              </div>
            </div>

            {/* Schedule & Tasks */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Appointments & Tasks</span>
                <Calendar className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {m.upcomingAppointmentsCount} / {m.pendingTasksCount}
              </div>
              <div className="mt-2 text-xs text-slate-500 tabular-nums">
                {m.upcomingAppointmentsCount} upcoming calls · {m.overdueTasksCount} overdue tasks
              </div>
            </div>
          </div>

          {/* Secondary Row: Email Performance & Reviews + Pipeline Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Pipeline Funnel Breakdown */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Sales Pipeline Distribution
                  </h2>
                  <p className="text-xs text-slate-500">
                    Stage counts and total deal value from PostgreSQL
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('pipeline')}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700"
                >
                  Open Pipeline
                </button>
              </div>

              {activeStages.every((s) => s.count === 0) ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No deals recorded across pipeline stages yet.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {activeStages.slice(0, 8).map((stage) => {
                    const widthPct = Math.max(
                      stage.count > 0 ? 6 : 0,
                      Math.round((stage.valueCents / maxStageValue) * 100),
                    );
                    return (
                      <div key={stage.id} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-800">{stage.name}</span>
                          <span className="text-slate-600 font-mono tabular-nums">
                            {stage.count} deals · {formatCurrency(stage.valueCents)}
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              stage.isWon
                                ? 'bg-emerald-600'
                                : stage.isLost
                                  ? 'bg-slate-400'
                                  : 'bg-blue-600'
                            }`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Email Campaign & Review Activity */}
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Email Campaign Performance
                  </h2>
                  <Mail className="w-4 h-4 text-slate-400" />
                </div>
                <div className="mt-4 grid grid-cols-3 gap-4 pt-3 border-t border-slate-100">
                  <div>
                    <div className="text-[11px] text-slate-500">Sent</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 font-mono tabular-nums">
                      {m.totalEmailsSent.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Open Rate</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 font-mono tabular-nums">
                      {m.emailOpenRate}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Click Rate</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 font-mono tabular-nums">
                      {m.emailClickRate}%
                    </div>
                  </div>
                </div>
                <p className="mt-3 text-[11px] text-slate-500">
                  {m.emailCampaignsSent} campaigns sent in window · Verified delivery requires
                  Mailpit or SMTP setup.
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">Review Activity</h2>
                  <Star className="w-4 h-4 text-slate-400" />
                </div>
                <div className="mt-4 grid grid-cols-3 gap-4 pt-3 border-t border-slate-100">
                  <div>
                    <div className="text-[11px] text-slate-500">Total Reviews</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 font-mono tabular-nums">
                      {m.totalReviews}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Avg Rating</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 font-mono tabular-nums">
                      {m.averageRating > 0 ? m.averageRating.toFixed(1) : '0.0'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Pending Reply</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 font-mono tabular-nums">
                      {m.pendingReviewResponses}
                    </div>
                  </div>
                </div>
                {data.recentReviews.length > 0 ? (
                  <div className="mt-3 pt-3 border-t border-slate-100 space-y-2">
                    {data.recentReviews.slice(0, 2).map((rev) => (
                      <div key={rev.id} className="text-xs text-slate-600">
                        <span className="font-medium text-slate-900">{rev.reviewerName}</span> ·{' '}
                        <span className="font-mono tabular-nums">{rev.rating}/5</span> ·{' '}
                        <span className="text-slate-500">{rev.source}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-[11px] text-slate-500">
                    No customer reviews logged yet.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Operational Queues: Appointments, Tasks, Conversations, Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Upcoming Appointments & Pending Tasks */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <h2 className="text-sm font-semibold text-slate-900">Upcoming Appointments</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('calendar')}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    Calendar
                  </button>
                </div>
                {data.upcomingAppointments.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">No upcoming appointments booked.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {data.upcomingAppointments.map((apt) => (
                      <li key={apt.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 truncate">
                            {apt.title}
                          </div>
                          <div className="text-[11px] text-slate-500">{apt.appointmentType}</div>
                        </div>
                        <span className="text-xs font-mono text-slate-600 tabular-nums shrink-0">
                          {new Date(apt.startsAt).toLocaleDateString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <h2 className="text-sm font-semibold text-slate-900">Pending Tasks</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('tasks')}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    All Tasks
                  </button>
                </div>
                {data.pendingTasks.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">No pending tasks assigned.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {data.pendingTasks.map((task) => (
                      <li key={task.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 truncate">
                            {task.title}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {task.priority} priority · {task.status}
                          </div>
                        </div>
                        {task.dueAt && (
                          <span className="text-xs font-mono text-slate-600 tabular-nums shrink-0">
                            Due {new Date(task.dueAt).toLocaleDateString()}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Recent Conversations & Activity */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <h2 className="text-sm font-semibold text-slate-900">Recent Conversations</h2>
                  <MessageSquare className="w-4 h-4 text-slate-400" />
                </div>
                {data.recentConversations.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">No active conversation threads.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {data.recentConversations.map((conv) => (
                      <li key={conv.id} className="py-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-900 truncate">
                            {conv.subject}
                          </span>
                          <span className="text-[11px] text-slate-500 shrink-0">
                            {conv.channel}
                            {conv.unreadCount > 0 ? ` · ${conv.unreadCount} unread` : ''}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500 truncate">
                          {conv.lastMessagePreview}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <h2 className="text-sm font-semibold text-slate-900">Recent Audit Activity</h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('team')}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    Audit Log
                  </button>
                </div>
                {data.recentActivity.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">No workspace events recorded yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {data.recentActivity.slice(0, 6).map((act) => (
                      <li key={act.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs text-slate-800 truncate">{act.summary}</div>
                          <div className="text-[11px] text-slate-500">
                            {act.actorName || 'System'} · {act.action}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                          {new Date(act.createdAt).toLocaleDateString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

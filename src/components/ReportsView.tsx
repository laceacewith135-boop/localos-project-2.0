import {
  BarChart3,
  CheckCircle2,
  ClipboardList,
  DollarSign,
  Download,
  Globe,
  MapPin,
  Printer,
  Star,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest, getActiveOrganizationId, getLocalSessionToken } from '../lib/api';
import { auth } from '../lib/firebase';
import type { OrganizationSummary } from '../types/os';

type RangeKey = '7d' | '30d' | '90d' | '365d';

interface ReportPayload {
  range: {
    key: string;
    label: string;
    start: string;
    end: string;
  };
  summary: {
    totalContacts: number;
    newContactsInRange: number;
    activeClients: number;
    openPipelineCents: number;
    dealsWonInRange: number;
    dealsLostInRange: number;
    winRatePercent: number;
    paidRevenueInRangeCents: number;
    mrrCents: number;
    appointmentsInRange: number;
    tasksCompletedInRange: number;
    emailsSentTotal: number;
    avgGbpScore: number;
    gbpProfilesTracked: number;
    totalReviews: number;
    avgRating: number;
    publishedPages: number;
    totalPageViews: number;
    activeForms: number;
    formSubmissionsInRange: number;
  };
  industryBreakdown: Array<{
    industry: string;
    businesses: number;
    contacts: number;
    wonValueCents: number;
  }>;
}

const RANGE_OPTIONS: Array<{ key: RangeKey; label: string }> = [
  { key: '7d', label: '7 Days' },
  { key: '30d', label: '30 Days' },
  { key: '90d', label: '90 Days' },
  { key: '365d', label: '12 Months' },
];

function formatUsd(cents: number): string {
  return (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });
}

interface ReportsViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function ReportsView({ activeOrg, onNotify }: ReportsViewProps) {
  const [range, setRange] = useState<RangeKey>('30d');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [report, setReport] = useState<ReportPayload | null>(null);

  const loadReport = useCallback(
    async (selectedRange: RangeKey) => {
      setLoading(true);
      try {
        const data = await apiRequest<ReportPayload>(
          `/api/reports?range=${encodeURIComponent(selectedRange)}`,
        );
        setReport(data);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to load agency reports.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [activeOrg.id, onNotify],
  );

  useEffect(() => {
    loadReport(range);
  }, [range, loadReport]);

  async function handleExportCsv() {
    setExporting(true);
    try {
      const token = getLocalSessionToken() || (await auth.currentUser?.getIdToken()) || '';
      const orgId = getActiveOrganizationId();
      const response = await fetch(`/api/reports/export.csv?range=${encodeURIComponent(range)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          ...(orgId ? { 'X-Organization-Id': String(orgId) } : {}),
        },
      });
      if (!response.ok) {
        throw new Error(`Export failed with status ${response.status}`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeOrg.slug}-report-${range}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Agency report CSV exported.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not export report CSV.', 'error');
    } finally {
      setExporting(false);
    }
  }

  const maxIndustryContacts = Math.max(
    1,
    ...(report?.industryBreakdown.map((item) => item.contacts + item.businesses) ?? [1]),
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Reports & Analytics</h1>
          <p className="mt-1 text-xs text-slate-600">
            Real-time revenue, pipeline conversion, GBP optimization, reputation, and funnel performance for {activeOrg.name}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 print:hidden">
          <div
            role="group"
            aria-label="Date range"
            className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5"
          >
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setRange(opt.key)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  range === opt.key
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting || loading}
            className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>
      </div>

      {loading || !report ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
          Computing PostgreSQL agency analytics...
        </div>
      ) : (
        <>
          {/* 8 Primary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Paid Revenue ({report.range.label})</span>
                <DollarSign className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {formatUsd(report.summary.paidRevenueInRangeCents)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                MRR: {formatUsd(report.summary.mrrCents)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Open Pipeline</span>
                <TrendingUp className="w-4 h-4 text-blue-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {formatUsd(report.summary.openPipelineCents)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                Win Rate: {report.summary.winRatePercent}% ({report.summary.dealsWonInRange} won /{' '}
                {report.summary.dealsLostInRange} lost)
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>CRM Contacts & Clients</span>
                <Users className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {report.summary.totalContacts.toLocaleString()}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                +{report.summary.newContactsInRange} new in period • {report.summary.activeClients}{' '}
                active clients
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Average GBP Score</span>
                <MapPin className="w-4 h-4 text-blue-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {report.summary.avgGbpScore}%
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                Across {report.summary.gbpProfilesTracked} tracked profiles
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Customer Reputation</span>
                <Star className="w-4 h-4 text-amber-500" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {report.summary.totalReviews > 0 ? `${report.summary.avgRating} / 5.0` : '—'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {report.summary.totalReviews} verified reviews
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Websites & Funnels</span>
                <Globe className="w-4 h-4 text-slate-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {report.summary.totalPageViews.toLocaleString()} Views
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {report.summary.publishedPages} published landing pages
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Form Conversions</span>
                <ClipboardList className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {report.summary.formSubmissionsInRange}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {report.summary.activeForms} active lead forms & surveys
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Delivery & Outreach</span>
                <CheckCircle2 className="w-4 h-4 text-blue-600" />
              </div>
              <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
                {report.summary.tasksCompletedInRange} Tasks
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {report.summary.appointmentsInRange} appts • {report.summary.emailsSentTotal} campaign emails
              </div>
            </div>
          </div>

          {/* Two-column detailed analytics */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Industry Breakdown */}
            <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-blue-600" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Local Vertical Breakdown
                  </h2>
                </div>
                <span className="text-[11px] text-slate-500">
                  Contacts, Businesses & Won Deal Value
                </span>
              </div>

              {report.industryBreakdown.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No contacts or businesses recorded yet to break down by vertical.
                </div>
              ) : (
                <div className="p-5 space-y-4">
                  {report.industryBreakdown.map((row) => {
                    const totalVol = row.contacts + row.businesses;
                    const widthPct = Math.max(4, Math.round((totalVol / maxIndustryContacts) * 100));
                    return (
                      <div key={row.industry} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-900">{row.industry}</span>
                          <span className="text-slate-600 tabular-nums">
                            {row.businesses} businesses • {row.contacts} contacts •{' '}
                            <span className="font-semibold text-slate-900">
                              {formatUsd(row.wonValueCents)} won
                            </span>
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-blue-600 rounded transition-all"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Period Summary Table */}
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  Executive Period Scorecard
                </h2>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Reporting Window</span>
                  <span className="font-semibold text-slate-900">{report.range.label}</span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Deals Closed Won</span>
                  <span className="font-semibold text-emerald-700 tabular-nums">
                    {report.summary.dealsWonInRange}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Deals Closed Lost</span>
                  <span className="font-semibold text-slate-700 tabular-nums">
                    {report.summary.dealsLostInRange}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Win Rate</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {report.summary.winRatePercent}%
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Appointments Booked</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {report.summary.appointmentsInRange}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Tasks Completed</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {report.summary.tasksCompletedInRange}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Campaign Emails Sent</span>
                  <span className="font-semibold text-slate-900 tabular-nums">
                    {report.summary.emailsSentTotal}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Form Submissions</span>
                  <span className="font-semibold text-blue-700 tabular-nums">
                    {report.summary.formSubmissionsInRange}
                  </span>
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

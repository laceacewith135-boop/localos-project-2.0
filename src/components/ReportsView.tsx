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
import type { PaidVsOrganicSummary } from '../lib/google-ads-analytics';
import type { OrganizationSummary } from '../types/os';
import {
  KpiMetricCard,
  PageHeader,
  SegmentedControl,
  SkeletonCards,
} from './ui/Primitives';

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
  paidVsOrganic?: PaidVsOrganicSummary;
  industryBreakdown: Array<{
    industry: string;
    businesses: number;
    contacts: number;
    wonValueCents: number;
  }>;
}

const RANGE_OPTIONS: Array<{ value: RangeKey; label: string }> = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: '365d', label: '12M' },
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
      <PageHeader
        title="Reports & Analytics"
        subtitle={
          <>
            <span>{activeOrg.name}</span>
            <span>·</span>
            <span>Revenue, pipeline conversion, GBP authority, and funnel delivery</span>
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <SegmentedControl
              ariaLabel="Reporting window"
              value={range}
              onChange={setRange}
              options={RANGE_OPTIONS}
            />

            <button
              type="button"
              onClick={() => window.print()}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exporting || loading}
              className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
            </button>
          </div>
        }
      />

      {loading || !report ? (
        <SkeletonCards count={8} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <KpiMetricCard
              label={`Paid Revenue (${report.range.label})`}
              value={formatUsd(report.summary.paidRevenueInRangeCents)}
              icon={<DollarSign className="w-4 h-4 text-emerald-600" />}
              accentTone="success"
              detail={`MRR: ${formatUsd(report.summary.mrrCents)}`}
            />
            <KpiMetricCard
              label="Open Pipeline"
              value={formatUsd(report.summary.openPipelineCents)}
              icon={<TrendingUp className="w-4 h-4 text-blue-600" />}
              detail={`Win Rate ${report.summary.winRatePercent}% (${report.summary.dealsWonInRange} won / ${report.summary.dealsLostInRange} lost)`}
            />
            <KpiMetricCard
              label="CRM Contacts & Clients"
              value={report.summary.totalContacts.toLocaleString()}
              icon={<Users className="w-4 h-4" />}
              detail={`+${report.summary.newContactsInRange} new in period · ${report.summary.activeClients} active clients`}
            />
            <KpiMetricCard
              label="Average GBP Score"
              value={`${report.summary.avgGbpScore}%`}
              icon={<MapPin className="w-4 h-4 text-blue-600" />}
              detail={`Across ${report.summary.gbpProfilesTracked} tracked profiles`}
            />
            <KpiMetricCard
              label="Customer Reputation"
              value={report.summary.totalReviews > 0 ? `${report.summary.avgRating} / 5.0` : '—'}
              icon={<Star className="w-4 h-4 text-amber-500" />}
              detail={`${report.summary.totalReviews} verified reviews`}
            />
            <KpiMetricCard
              label="Websites & Funnels"
              value={`${report.summary.totalPageViews.toLocaleString()} Views`}
              icon={<Globe className="w-4 h-4" />}
              detail={`${report.summary.publishedPages} published landing pages`}
            />
            <KpiMetricCard
              label="Form Conversions"
              value={report.summary.formSubmissionsInRange}
              icon={<ClipboardList className="w-4 h-4 text-emerald-600" />}
              detail={`${report.summary.activeForms} active forms & surveys`}
            />
            <KpiMetricCard
              label="Delivery & Outreach"
              value={`${report.summary.tasksCompletedInRange} Tasks`}
              icon={<CheckCircle2 className="w-4 h-4 text-blue-600" />}
              detail={`${report.summary.appointmentsInRange} appts · ${report.summary.emailsSentTotal} campaign emails`}
            />
          </div>

          {report.paidVsOrganic && (
            <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Paid vs. Organic Acquisition Performance
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Google Ads paid local demand compared alongside organic GBP, website views, and CRM attribution
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-600">
                  Paid Share:{' '}
                  <strong className="text-blue-700">
                    {report.paidVsOrganic.blended.paidLeadSharePercent}%
                  </strong>{' '}
                  · Organic Share:{' '}
                  <strong className="text-emerald-700">
                    {report.paidVsOrganic.blended.organicLeadSharePercent}%
                  </strong>
                </span>
              </div>

              <div className="p-5 space-y-4">
                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                  <div
                    className="h-full bg-blue-600"
                    style={{
                      width: `${
                        report.paidVsOrganic.blended.totalLeads > 0
                          ? report.paidVsOrganic.blended.paidLeadSharePercent
                          : 50
                      }%`,
                    }}
                  />
                  <div
                    className="h-full bg-emerald-500"
                    style={{
                      width: `${
                        report.paidVsOrganic.blended.totalLeads > 0
                          ? report.paidVsOrganic.blended.organicLeadSharePercent
                          : 50
                      }%`,
                    }}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Google Ads Spend</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {formatUsd(report.paidVsOrganic.paid.spendCents)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Paid Clicks / CTR</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {report.paidVsOrganic.paid.clicks.toLocaleString()} ({report.paidVsOrganic.paid.ctrPercent}%)
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Paid Leads / CPL</div>
                    <div className="mt-0.5 font-mono font-semibold text-blue-700 tabular-nums">
                      {report.paidVsOrganic.paid.conversions} (
                      {report.paidVsOrganic.paid.cplCents > 0
                        ? formatUsd(report.paidVsOrganic.paid.cplCents)
                        : '—'}
                      )
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Paid ROAS</div>
                    <div className="mt-0.5 font-mono font-semibold text-emerald-700 tabular-nums">
                      {report.paidVsOrganic.paid.roas}x
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Organic Views</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {report.paidVsOrganic.organic.websiteViews.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Organic CRM Leads</div>
                    <div className="mt-0.5 font-mono font-semibold text-emerald-700 tabular-nums">
                      {report.paidVsOrganic.organic.organicLeads}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="lg:col-span-2 bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-blue-600" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Local Vertical Breakdown
                  </h2>
                </div>
                <span className="text-[11px] text-slate-500">
                  Contacts, Businesses &amp; Won Value
                </span>
              </div>

              {report.industryBreakdown.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  No contacts or businesses recorded yet to break down by vertical.
                </div>
              ) : (
                <div className="p-5 space-y-4">
                  {report.industryBreakdown.map((row) => {
                    const totalVol = row.contacts + row.businesses;
                    const widthPct = Math.max(4, Math.round((totalVol / maxIndustryContacts) * 100));
                    return (
                      <div key={row.industry} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-semibold text-slate-900">{row.industry}</span>
                          <span className="text-slate-600 font-mono tabular-nums">
                            {row.businesses} businesses · {row.contacts} contacts ·{' '}
                            <span className="font-semibold text-slate-900">
                              {formatUsd(row.wonValueCents)} won
                            </span>
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-blue-600 rounded-full"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="px-5 py-3.5 border-b border-slate-100">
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
                  <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                    {report.summary.dealsWonInRange}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Deals Closed Lost</span>
                  <span className="font-mono font-semibold text-slate-700 tabular-nums">
                    {report.summary.dealsLostInRange}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Win Rate</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {report.summary.winRatePercent}%
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Appointments Booked</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {report.summary.appointmentsInRange}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Tasks Completed</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {report.summary.tasksCompletedInRange}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Campaign Emails Sent</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {report.summary.emailsSentTotal}
                  </span>
                </div>
                <div className="px-5 py-3 flex items-center justify-between">
                  <span className="text-slate-600">Form Submissions</span>
                  <span className="font-mono font-semibold text-blue-700 tabular-nums">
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

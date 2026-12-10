import {
  Briefcase,
  Calendar,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  KeyRound,
  MapPin,
  Plus,
  Star,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { PaidVsOrganicSummary } from '../lib/google-ads-analytics';
import { sanitizeMeetingUrl } from '../lib/google-meet';
import type { OrganizationSummary } from '../types/os';
import { EmptyState, PageHeader, SkeletonCards } from './ui/Primitives';
import { MeetShowcaseModal, type ShowcaseWebsiteOption } from './website-studio/MeetShowcaseModal';

interface PortalBusinessSummary {
  id: number;
  name: string;
  industry: string;
  status: string;
  city: string;
  state: string;
}

interface PortalLinkRow {
  id: number;
  businessId: number;
  businessName: string;
  label: string;
  tokenPrefix: string;
  isActive: boolean;
  lastAccessedAt: string | null;
  createdAt: string;
}

interface AuditCheckItem {
  key: string;
  label: string;
  passed: boolean;
  weight?: number;
  recommendation?: string;
}

export interface ClientPortalSnapshot {
  portalLabel?: string;
  agency: {
    name: string;
    slug?: string;
    brandColor: string;
    email: string;
  };
  business: {
    id: number;
    name: string;
    industry: string;
    city: string;
    state: string;
    website: string;
    phone: string;
    status: string;
  };
  gbpProfile: {
    id: number;
    businessName: string;
    primaryCategory: string;
    completenessScore: number;
    verificationStatus: string;
    website: string;
    phone: string;
  } | null;
  latestAudit: {
    id: number;
    overallScore: number;
    summary: string;
    checklist: AuditCheckItem[];
    createdAt: string;
  } | null;
  reviews: Array<{
    id: number;
    reviewerName: string;
    rating: number;
    content: string;
    source: string;
    responseStatus: string;
    replyText: string;
    reviewedAt: string;
  }>;
  tasks: Array<{
    id: number;
    title: string;
    status: string;
    priority: string;
    dueAt: string | null;
  }>;
  invoices: Array<{
    id: number;
    invoiceNumber: string;
    title: string;
    amountCents: number;
    status: string;
    dueAt: string | null;
    paidAt: string | null;
  }>;
  appointments: Array<{
    id: number;
    title: string;
    appointmentType: string;
    startsAt: string;
    status: string;
    meetingUrl?: string;
  }>;
  websites?: Array<{
    id: number;
    name: string;
    slug: string;
    industry: string;
    designConcept: string;
    status: string;
    updatedAt: string;
  }>;
  googleAds?: {
    accounts: Array<{
      id: number;
      accountName: string;
      customerId: string;
      status: string;
      monthlyBudgetCents: number;
      lastSyncedAt: string | null;
    }>;
    campaigns: Array<{
      id: number;
      name: string;
      campaignType: string;
      status: string;
      targetLocation: string;
      impressions: number;
      clicks: number;
      costCents: number;
      conversions: number;
      phoneCalls: number;
    }>;
    paidVsOrganic: PaidVsOrganicSummary;
  };
}

interface ClientPortalResponse {
  businesses: PortalBusinessSummary[];
  portalLinks: PortalLinkRow[];
  snapshot: ClientPortalSnapshot | null;
}

function safeHref(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withScheme);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function formatUsd(cents: number): string {
  return (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  });
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function ClientSnapshotReport({ snapshot }: { snapshot: ClientPortalSnapshot }) {
  const safeWebsite = safeHref(snapshot.business.website);
  const avgRating =
    snapshot.reviews.length > 0
      ? (
          snapshot.reviews.reduce((sum, r) => sum + r.rating, 0) / snapshot.reviews.length
        ).toFixed(1)
      : '—';
  const openTasks = snapshot.tasks.filter((t) => t.status !== 'DONE').length;
  const totalInvoicedCents = snapshot.invoices.reduce((sum, inv) => sum + inv.amountCents, 0);
  const unpaidCount = snapshot.invoices.filter((inv) => inv.status !== 'PAID').length;

  return (
    <div className="space-y-6">
      {/* Client Summary Banner */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-medium text-blue-700">
            {snapshot.agency.name} · Client Deliverables Portal
          </div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900">{snapshot.business.name}</h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
            <span>{snapshot.business.industry}</span>
            {(snapshot.business.city || snapshot.business.state) && (
              <span>
                {[snapshot.business.city, snapshot.business.state].filter(Boolean).join(', ')}
              </span>
            )}
            {snapshot.business.phone && <span>{snapshot.business.phone}</span>}
            {safeWebsite && (
              <a
                href={safeWebsite}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700"
              >
                {snapshot.business.website}
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
        <div className="text-xs text-slate-600 border border-slate-200 rounded-lg px-3.5 py-2 bg-slate-50">
          Account Status:{' '}
          <span className="font-semibold text-slate-900">
            {snapshot.business.status.replace(/_/g, ' ')}
          </span>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>GBP Completeness</span>
            <MapPin className="w-4 h-4 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {snapshot.gbpProfile ? `${snapshot.gbpProfile.completenessScore}%` : 'Not Linked'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {snapshot.gbpProfile
              ? snapshot.gbpProfile.verificationStatus === 'VERIFIED'
                ? 'Verified Google listing'
                : 'Verification pending'
              : 'Add GBP profile in Operations'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Reputation Score</span>
            <Star className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {avgRating === '—' ? '—' : `${avgRating} / 5.0`}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {snapshot.reviews.length} customer reviews tracked
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Deliverable Tasks</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {openTasks} Open
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {snapshot.tasks.length} total tasks on record
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Invoices & Billing</span>
            <FileText className="w-4 h-4 text-slate-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatUsd(totalInvoicedCents)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {unpaidCount} pending / {snapshot.invoices.length} total invoices
          </div>
        </div>
      </div>

      {/* Paid Google Ads vs. Organic Visibility */}
      {snapshot.googleAds &&
        (snapshot.googleAds.accounts.length > 0 ||
          snapshot.googleAds.paidVsOrganic.blended.totalLeads > 0 ||
          snapshot.googleAds.paidVsOrganic.organic.websiteViews > 0) && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Google Ads &amp; Paid vs. Organic Visibility
                </h3>
                <p className="text-[11px] text-slate-500">
                  {snapshot.googleAds.accounts.length > 0
                    ? `Linked Ad Account(s): ${snapshot.googleAds.accounts.map((a) => `${a.accountName} (${a.customerId})`).join(', ')}`
                    : 'Organic search, website views, and local lead attribution'}
                </p>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-600">
                Paid {snapshot.googleAds.paidVsOrganic.blended.paidLeadSharePercent}% · Organic{' '}
                {snapshot.googleAds.paidVsOrganic.blended.organicLeadSharePercent}%
              </div>
            </div>
            <div className="p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
              <div>
                <div className="text-[11px] text-slate-500">Paid Ad Spend</div>
                <div className="mt-1 font-mono font-bold text-slate-900 tabular-nums">
                  {formatUsd(snapshot.googleAds.paidVsOrganic.paid.spendCents)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Paid Clicks</div>
                <div className="mt-1 font-mono font-bold text-slate-900 tabular-nums">
                  {snapshot.googleAds.paidVsOrganic.paid.clicks.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Paid Leads / Calls</div>
                <div className="mt-1 font-mono font-bold text-blue-700 tabular-nums">
                  {snapshot.googleAds.paidVsOrganic.paid.conversions} (
                  {snapshot.googleAds.paidVsOrganic.paid.phoneCalls} calls)
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Organic Site Views</div>
                <div className="mt-1 font-mono font-bold text-slate-900 tabular-nums">
                  {snapshot.googleAds.paidVsOrganic.organic.websiteViews.toLocaleString()}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Organic Leads</div>
                <div className="mt-1 font-mono font-bold text-emerald-700 tabular-nums">
                  {snapshot.googleAds.paidVsOrganic.organic.organicLeads}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Paid ROAS</div>
                <div className="mt-1 font-mono font-bold text-emerald-700 tabular-nums">
                  {snapshot.googleAds.paidVsOrganic.paid.roas}x
                </div>
              </div>
            </div>
          </section>
        )}

      {/* Deliverables 2-column grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* GBP Audit */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Google Business Profile Audit</h3>
            {snapshot.latestAudit && (
              <span className="text-xs font-semibold text-blue-700 tabular-nums">
                Score: {snapshot.latestAudit.overallScore}%
              </span>
            )}
          </div>
          <div className="p-5">
            {snapshot.latestAudit ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">{snapshot.latestAudit.summary}</p>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {snapshot.latestAudit.checklist.slice(0, 6).map((item) => (
                    <div
                      key={item.key}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <span className="text-slate-700">{item.label}</span>
                      <span
                        className={`font-medium shrink-0 ${
                          item.passed ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {item.passed ? 'Passed' : 'Action Needed'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No GBP audit recorded yet for this client.
              </p>
            )}
          </div>
        </section>

        {/* Deliverable Tasks */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Active Agency Deliverables</h3>
          </div>
          <div className="p-5">
            {snapshot.tasks.length === 0 ? (
              <p className="text-xs text-slate-500">No tasks assigned to this business yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {snapshot.tasks.slice(0, 8).map((task) => (
                  <div key={task.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 truncate">{task.title}</div>
                      <div className="text-[11px] text-slate-500">
                        Priority: {task.priority} • Due {formatDate(task.dueAt)}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-medium shrink-0 ${
                        task.status === 'DONE' ? 'text-emerald-700' : 'text-blue-700'
                      }`}
                    >
                      {task.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Reviews */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Recent Customer Reviews</h3>
          </div>
          <div className="p-5">
            {snapshot.reviews.length === 0 ? (
              <p className="text-xs text-slate-500">No reviews recorded for this client yet.</p>
            ) : (
              <div className="space-y-3">
                {snapshot.reviews.slice(0, 5).map((rev) => (
                  <div key={rev.id} className="border border-slate-200 rounded-lg p-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-900">{rev.reviewerName}</span>
                      <span className="text-amber-600 font-semibold tabular-nums">
                        {rev.rating} / 5 ({rev.source})
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{rev.content}</p>
                    {rev.replyText && (
                      <div className="bg-slate-50 border border-slate-200 rounded p-2 text-[11px] text-slate-700">
                        <span className="font-semibold">Reply: </span>
                        {rev.replyText}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Appointments & Invoices */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Invoices & Scheduled Calls</h3>
          </div>
          <div className="p-5 space-y-5">
            <div>
              <h4 className="text-xs font-semibold text-slate-700 mb-2">Invoices</h4>
              {snapshot.invoices.length === 0 ? (
                <p className="text-xs text-slate-500">No invoices issued yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {snapshot.invoices.slice(0, 5).map((inv) => (
                    <div
                      key={inv.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">
                          {inv.invoiceNumber} — {inv.title}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {inv.paidAt
                            ? `Paid ${formatDate(inv.paidAt)}`
                            : `Due ${formatDate(inv.dueAt)}`}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-semibold text-slate-900 tabular-nums">
                          {formatUsd(inv.amountCents)}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            inv.status === 'PAID' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {inv.status}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="text-xs font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                Appointments
              </h4>
              {snapshot.appointments.length === 0 ? (
                <p className="text-xs text-slate-500">No scheduled appointments for this account.</p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {snapshot.appointments.slice(0, 4).map((appt) => {
                    const safeMeet = sanitizeMeetingUrl(appt.meetingUrl);
                    return (
                      <div
                        key={appt.id}
                        className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{appt.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatDate(appt.startsAt)} • {appt.appointmentType}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {safeMeet && (
                            <a
                              href={safeMeet}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-[11px] font-semibold"
                            >
                              <Video className="w-3 h-3" />
                              Join Meet
                            </a>
                          )}
                          <span className="text-[11px] font-medium text-slate-700">
                            {appt.status}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {snapshot.websites && snapshot.websites.length > 0 && snapshot.agency.slug && (
              <div>
                <h4 className="text-xs font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-slate-500" />
                  Website Builds & Live Previews
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {snapshot.websites.map((site) => (
                    <div
                      key={site.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">{site.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {site.industry} · {site.status}
                        </div>
                      </div>
                      {site.status === 'PUBLISHED' && (
                        <a
                          href={`/site/${snapshot.agency.slug}/${site.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-blue-700 text-[11px] font-semibold shrink-0"
                        >
                          <span>View Site</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export function PublicClientPortalPage({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<ClientPortalSnapshot | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    apiRequest<ClientPortalSnapshot>(`/api/portal/share/${encodeURIComponent(token)}`, {
      skipAuth: true,
    })
      .then((data) => {
        if (active) setSnapshot(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load portal.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 px-4 lg:px-8 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center text-xs font-bold">
              LG
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">
                {snapshot?.agency.name || 'Client Reporting Portal'}
              </div>
              <div className="text-[11px] text-slate-500">
                {snapshot?.portalLabel || 'Read-only shared deliverable report'}
              </div>
            </div>
          </div>
          {snapshot?.agency.email && (
            <div className="text-xs text-slate-600">Contact: {snapshot.agency.email}</div>
          )}
        </div>
      </header>
      <main className="max-w-6xl mx-auto p-4 lg:p-8">
        {loading ? (
          <SkeletonCards count={4} />
        ) : error || !snapshot ? (
          <div className="bg-white border border-red-200 rounded-xl p-10 text-center space-y-2">
            <div className="text-sm font-semibold text-red-800">Portal Access Unavailable</div>
            <p className="text-xs text-red-700">{error || 'This link is invalid or revoked.'}</p>
          </div>
        ) : (
          <ClientSnapshotReport snapshot={snapshot} />
        )}
      </main>
    </div>
  );
}

interface ClientPortalViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function ClientPortalView({ activeOrg, activeRole, onNotify }: ClientPortalViewProps) {
  const [loading, setLoading] = useState(true);
  const [businesses, setBusinesses] = useState<PortalBusinessSummary[]>([]);
  const [selectedBizId, setSelectedBizId] = useState<string>('');
  const [portalLinks, setPortalLinks] = useState<PortalLinkRow[]>([]);
  const [snapshot, setSnapshot] = useState<ClientPortalSnapshot | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [linkBusinessId, setLinkBusinessId] = useState('');
  const [linkLabel, setLinkLabel] = useState('Monthly Executive Report');
  const [issuing, setIssuing] = useState(false);

  const [oneTimeToken, setOneTimeToken] = useState<string | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [meetModalOpen, setMeetModalOpen] = useState(false);
  const [orgWebsites, setOrgWebsites] = useState<ShowcaseWebsiteOption[]>([]);

  const canManage = [
    'OWNER',
    'AGENCY_OWNER',
    'ADMIN',
    'AGENCY_ADMIN',
    'AGENCY_EMPLOYEE',
    'ACCOUNT_OWNER',
    'ACCOUNT_ADMIN',
    'MANAGER',
  ].includes(activeRole);

  const loadPortal = useCallback(
    async (bizId?: string) => {
      setLoading(true);
      try {
        const query = bizId ? `?businessId=${encodeURIComponent(bizId)}` : '';
        const [data, studioRes] = await Promise.all([
          apiRequest<ClientPortalResponse>(`/api/portal${query}`),
          apiRequest<{
            websites: Array<{
              id: number;
              name: string;
              slug: string;
              industry: string;
              status: string;
              businessId?: number | null;
              pages?: unknown[];
            }>;
          }>('/api/sites/studio').catch(() => ({ websites: [] })),
        ]);
        setBusinesses(data.businesses);
        setPortalLinks(data.portalLinks);
        setSnapshot(data.snapshot);
        setOrgWebsites(
          (studioRes.websites || []).map((w) => ({
            id: w.id,
            name: w.name,
            slug: w.slug,
            industry: w.industry,
            status: w.status,
            pagesCount: w.pages?.length,
            businessId: w.businessId,
          })),
        );
        if (data.snapshot) {
          setSelectedBizId(String(data.snapshot.business.id));
          setLinkBusinessId((prev) => prev || String(data.snapshot!.business.id));
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to load client portal.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [activeOrg.id, onNotify],
  );

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  async function handleIssueLink(e: FormEvent) {
    e.preventDefault();
    const targetId = Number(linkBusinessId);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      onNotify('Select a client business first.', 'error');
      return;
    }
    setIssuing(true);
    try {
      const res = await apiRequest<{ link: PortalLinkRow; oneTimeToken: string }>(
        '/api/portal/links',
        {
          method: 'POST',
          body: JSON.stringify({
            businessId: targetId,
            label: linkLabel.trim(),
          }),
        },
      );
      setOneTimeToken(res.oneTimeToken);
      setModalOpen(false);
      onNotify('Read-only client portal link issued.');
      await loadPortal(selectedBizId || undefined);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not issue portal link.', 'error');
    } finally {
      setIssuing(false);
    }
  }

  async function handleRevokeLink(id: number) {
    try {
      await apiRequest(`/api/portal/links/${id}`, { method: 'DELETE' });
      onNotify('Client portal link revoked.');
      await loadPortal(selectedBizId || undefined);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not revoke link.', 'error');
    }
  }

  async function copyShareUrl(token: string) {
    const shareUrl = `${window.location.origin}/?portal=${encodeURIComponent(token)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      onNotify('Shareable portal URL copied to clipboard.');
    } catch {
      onNotify('Copy failed — copy the URL shown in the banner.', 'error');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Client Portal"
        subtitle="Preview client deliverables and issue revocable read-only share links scoped to one client business."
        actions={
          <>
            {businesses.length > 0 && (
              <select
                aria-label="Select client business"
                value={selectedBizId}
                onChange={(e) => {
                  setSelectedBizId(e.target.value);
                  loadPortal(e.target.value);
                }}
                className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                {businesses.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name} ({b.status.replace(/_/g, ' ')})
                  </option>
                ))}
              </select>
            )}

            {canManage && snapshot && (
              <button
                type="button"
                onClick={() => setMeetModalOpen(true)}
                className="h-9 px-3.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Video className="w-3.5 h-3.5" />
                <span>Present Deliverables on Meet</span>
              </button>
            )}

            {canManage && businesses.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLinkBusinessId(selectedBizId || String(businesses[0]?.id ?? ''));
                  setModalOpen(true);
                }}
                className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Issue Share Link</span>
              </button>
            )}
          </>
        }
      />

      {/* One-time Token Banner */}
      {oneTimeToken && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
              <KeyRound className="w-4 h-4 text-blue-700" />
              One-Time Client Share URL Created (save now — only prefix is stored)
            </div>
            <div className="text-xs font-mono text-blue-800 break-all">
              {`${window.location.origin}/?portal=${oneTimeToken}`}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => copyShareUrl(oneTimeToken)}
              className="h-8 px-3 rounded-lg bg-white border border-blue-300 text-xs font-medium text-blue-800 hover:bg-blue-100 inline-flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy URL
            </button>
            <button
              type="button"
              onClick={() => setPreviewToken(oneTimeToken)}
              className="h-8 px-3 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 inline-flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              Test Public View
            </button>
            <button
              type="button"
              onClick={() => setOneTimeToken(null)}
              aria-label="Dismiss token notice"
              className="h-8 w-8 rounded-lg text-blue-700 hover:bg-blue-100 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      {loading ? (
        <SkeletonCards count={4} />
      ) : !snapshot ? (
        <EmptyState
          icon={<Briefcase className="w-5 h-5" />}
          title="No Client Businesses Yet"
          description="Save a prospect in Lead Finder or add a client account in CRM to view deliverables and generate shareable client portal links."
        />
      ) : (
        <ClientSnapshotReport snapshot={snapshot} />
      )}

      {/* Shareable Portal Links Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Issued Client Share Links</h2>
            <p className="text-[11px] text-slate-500">
              Tokens are hashed with SHA-256 at rest; revoking a link blocks external access immediately.
            </p>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {portalLinks.length} active links
          </span>
        </div>

        {portalLinks.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No share links issued yet. Click &ldquo;Issue Share Link&rdquo; to generate a read-only URL for a client.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Label</th>
                  <th className="py-2.5 px-4">Client Business</th>
                  <th className="py-2.5 px-4">Token Prefix</th>
                  <th className="py-2.5 px-4">Last Accessed</th>
                  <th className="py-2.5 px-4">Created</th>
                  {canManage && <th className="py-2.5 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {portalLinks.map((link) => (
                  <tr key={link.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{link.label}</td>
                    <td className="py-2.5 px-4 text-slate-700">{link.businessName}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">{link.tokenPrefix}...</td>
                    <td className="py-2.5 px-4 text-slate-600">{formatDate(link.lastAccessedAt)}</td>
                    <td className="py-2.5 px-4 text-slate-600">{formatDate(link.createdAt)}</td>
                    {canManage && (
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleRevokeLink(link.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-medium"
                        >
                          <Trash2 className="w-3 h-3" />
                          Revoke
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Issue Link Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Issue Read-Only Portal Link</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleIssueLink} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Client Business
                </label>
                <select
                  value={linkBusinessId}
                  onChange={(e) => setLinkBusinessId(e.target.value)}
                  required
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                >
                  {businesses.map((b) => (
                    <option key={b.id} value={String(b.id)}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Link Label
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  placeholder="e.g., Q4 Executive Deliverables"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={issuing}
                  className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {issuing ? 'Issuing...' : 'Generate Link'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Public View Preview Modal */}
      {previewToken && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-slate-50 border border-slate-200 rounded-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-900">
                External Read-Only Portal Preview
              </div>
              <button
                type="button"
                onClick={() => setPreviewToken(null)}
                className="h-8 px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Close Preview
              </button>
            </div>
            <div className="overflow-y-auto flex-1">
              <PublicClientPortalPage token={previewToken} />
            </div>
          </div>
        </div>
      )}

      <MeetShowcaseModal
        open={meetModalOpen}
        orgSlug={activeOrg.slug}
        agencyName={activeOrg.name}
        websites={orgWebsites}
        initialWebsiteId={snapshot?.websites?.[0]?.id ?? orgWebsites[0]?.id ?? null}
        initialBusinessName={snapshot?.business.name || ''}
        initialHighlights={
          snapshot
            ? [
                snapshot.gbpProfile
                  ? `Google Business Profile completeness: ${snapshot.gbpProfile.completenessScore}%`
                  : 'Google Business Profile onboarding & local visibility review',
                `${snapshot.tasks.filter((t) => t.status === 'DONE').length} of ${snapshot.tasks.length} agency deliverables completed`,
                `${snapshot.reviews.length} customer reviews tracked`,
                ...(snapshot.websites && snapshot.websites.length > 0
                  ? [`Website walkthrough: ${snapshot.websites[0].name}`]
                  : []),
              ]
            : undefined
        }
        onClose={() => setMeetModalOpen(false)}
        onNotify={onNotify}
        onBooked={() => loadPortal(selectedBizId || undefined)}
      />
    </div>
  );
}

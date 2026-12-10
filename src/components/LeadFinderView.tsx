import {
  Download,
  ExternalLink,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, apiRequest, getActiveOrganizationId, getLocalSessionToken } from '../lib/api';
import { auth } from '../lib/firebase';
import type { OrganizationSummary } from '../types/os';
import { EmptyState, PageHeader, SkeletonRows } from './ui/Primitives';

interface BusinessRow {
  id: number;
  name: string;
  industry: string;
  website: string;
  phone: string;
  email: string;
  gbpUrl: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  status: string;
  priority: string;
  outreachStatus: string;
  leadSource: string;
  auditNotes: string;
  notes: string;
  tags: string[];
  followUpAt: string | null;
  isSample: boolean;
  contactCount: number;
  openDealCount: number;
  createdAt: string;
}

interface BusinessDetailPayload {
  business: BusinessRow;
  contacts: Array<{
    id: number;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    status: string;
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
    priority: string;
    status: string;
    dueAt: string | null;
  }>;
  activityLogs: Array<{
    id: number;
    summary: string;
    createdAt: string;
  }>;
}

interface LeadFinderViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const INDUSTRIES = ['Roofing', 'Plumbing', 'HVAC', 'Electrical', 'Dental', 'Landscaping', 'Other'];
const OUTREACH_STATUSES = ['NEW', 'RESEARCHED', 'CONTACTED', 'REPLIED', 'QUALIFIED', 'ARCHIVED'];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

export function LeadFinderView({ activeOrg, onNotify }: LeadFinderViewProps) {
  const [rows, setRows] = useState<BusinessRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [industry, setIndustry] = useState('');
  const [city, setCity] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [hasWebsite, setHasWebsite] = useState('all');
  const [outreachFilter, setOutreachFilter] = useState('');

  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importing, setImporting] = useState(false);

  const [detail, setDetail] = useState<BusinessDetailPayload | null>(null);
  const [editAudit, setEditAudit] = useState('');
  const [editOutreach, setEditOutreach] = useState('NEW');
  const [editPriority, setEditPriority] = useState('MEDIUM');
  const [editFollowUp, setEditFollowUp] = useState('');
  const [savingDetail, setSavingDetail] = useState(false);

  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [quickDealTitle, setQuickDealTitle] = useState('');
  const [quickDealDollars, setQuickDealDollars] = useState('2500');

  const [form, setForm] = useState({
    name: '',
    industry: 'Roofing',
    website: '',
    gbpUrl: '',
    phone: '',
    email: '',
    city: '',
    state: '',
    zip: '',
    priority: 'MEDIUM',
    leadSource: 'Manual Entry',
    auditNotes: '',
    tagsInput: '',
  });
  const [savingNew, setSavingNew] = useState(false);

  const loadBusinesses = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (industry) params.set('industry', industry);
      if (city.trim()) params.set('city', city.trim());
      if (stateFilter.trim()) params.set('state', stateFilter.trim());
      if (hasWebsite !== 'all') params.set('hasWebsite', hasWebsite);
      if (outreachFilter) params.set('outreachStatus', outreachFilter);

      const res = await apiRequest<{ businesses: BusinessRow[] }>(
        `/api/businesses?${params.toString()}`,
      );
      setRows(res.businesses);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load prospects.', 'error');
    } finally {
      setLoading(false);
    }
  }, [q, industry, city, stateFilter, hasWebsite, outreachFilter, activeOrg.id, onNotify]);

  useEffect(() => {
    loadBusinesses();
  }, [loadBusinesses]);

  async function openDetail(id: number) {
    try {
      const res = await apiRequest<BusinessDetailPayload>(`/api/businesses/${id}`);
      setDetail(res);
      setEditAudit(res.business.auditNotes);
      setEditOutreach(res.business.outreachStatus);
      setEditPriority(res.business.priority);
      setEditFollowUp(
        res.business.followUpAt ? res.business.followUpAt.slice(0, 10) : '',
      );
      setQuickDealTitle(`${res.business.name} — Monthly Retainer`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load prospect details.', 'error');
    }
  }

  async function handleCreateProspect(e: FormEvent) {
    e.preventDefault();
    setSavingNew(true);
    try {
      const tags = form.tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await apiRequest('/api/businesses', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          industry: form.industry,
          website: form.website,
          gbpUrl: form.gbpUrl,
          phone: form.phone,
          email: form.email,
          city: form.city,
          state: form.state,
          zip: form.zip,
          priority: form.priority,
          leadSource: form.leadSource,
          auditNotes: form.auditNotes,
          tags,
        }),
      });
      onNotify(`Added prospect "${form.name}".`);
      setAddOpen(false);
      setForm({
        name: '',
        industry: 'Roofing',
        website: '',
        gbpUrl: '',
        phone: '',
        email: '',
        city: '',
        state: '',
        zip: '',
        priority: 'MEDIUM',
        leadSource: 'Manual Entry',
        auditNotes: '',
        tagsInput: '',
      });
      await loadBusinesses();
    } catch (err) {
      onNotify(
        err instanceof ApiError ? err.message : 'Could not save prospect.',
        'error',
      );
    } finally {
      setSavingNew(false);
    }
  }

  async function handleSaveDetail(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setSavingDetail(true);
    try {
      await apiRequest(`/api/businesses/${detail.business.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          auditNotes: editAudit,
          outreachStatus: editOutreach,
          priority: editPriority,
          followUpAt: editFollowUp ? `${editFollowUp}T12:00:00.000Z` : null,
        }),
      });
      onNotify('Prospect audit & outreach updated.');
      await openDetail(detail.business.id);
      await loadBusinesses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update prospect.', 'error');
    } finally {
      setSavingDetail(false);
    }
  }

  async function handleQuickAddTask(e: FormEvent) {
    e.preventDefault();
    if (!detail || !quickTaskTitle.trim()) return;
    try {
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: quickTaskTitle.trim(),
          businessId: detail.business.id,
          priority: detail.business.priority,
        }),
      });
      setQuickTaskTitle('');
      onNotify('Follow-up task added.');
      await openDetail(detail.business.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create task.', 'error');
    }
  }

  async function handleQuickCreateDeal(e: FormEvent) {
    e.preventDefault();
    if (!detail || !quickDealTitle.trim()) return;
    const dollars = Number(quickDealDollars) || 0;
    try {
      await apiRequest('/api/pipeline/deals', {
        method: 'POST',
        body: JSON.stringify({
          title: quickDealTitle.trim(),
          valueCents: Math.round(dollars * 100),
          businessId: detail.business.id,
        }),
      });
      onNotify('Sales opportunity added to pipeline.');
      await openDetail(detail.business.id);
      await loadBusinesses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create opportunity.', 'error');
    }
  }

  async function handleDeleteProspect(id: number, name: string) {
    try {
      await apiRequest(`/api/businesses/${id}`, { method: 'DELETE' });
      onNotify(`Deleted "${name}".`);
      if (detail?.business.id === id) setDetail(null);
      await loadBusinesses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete prospect.', 'error');
    }
  }

  async function handleCsvFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_800_000) {
      onNotify('CSV file must be smaller than 1.8 MB.', 'error');
      return;
    }
    const text = await file.text();
    setCsvText(text);
  }

  async function handleImportCsv(e: FormEvent) {
    e.preventDefault();
    if (!csvText.trim()) return;
    setImporting(true);
    try {
      const res = await apiRequest<{ imported: number; skippedDuplicates: number }>(
        '/api/businesses/import',
        {
          method: 'POST',
          body: JSON.stringify({ csvText }),
        },
      );
      onNotify(
        `Imported ${res.imported} prospects (${res.skippedDuplicates} duplicates skipped).`,
      );
      setCsvText('');
      setImportOpen(false);
      await loadBusinesses();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV import failed.', 'error');
    } finally {
      setImporting(false);
    }
  }

  async function handleExportCsv() {
    try {
      const token =
        getLocalSessionToken() || (await auth.currentUser?.getIdToken()) || '';
      const orgId = getActiveOrganizationId();
      const response = await fetch('/api/businesses/export/csv', {
        headers: {
          Authorization: `Bearer ${token}`,
          ...(orgId ? { 'X-Organization-Id': String(orgId) } : {}),
        },
      });
      if (!response.ok) throw new Error('Export failed');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeOrg.slug}-prospects.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Prospects CSV downloaded.');
    } catch {
      onNotify('Could not export CSV.', 'error');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lead Finder & Prospects"
        subtitle="Organize US local service prospects via manual entry, CSV imports, and compliant data providers."
        actions={
          <>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Prospect</span>
            </button>
          </>
        }
      />

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            id="lead-search-input"
            name="leadSearch"
            aria-label="Search prospects"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search business, phone, email..."
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
          />
        </div>
        <select
          id="lead-industry-select"
          name="industryFilter"
          value={industry}
          onChange={(e) => setIndustry(e.target.value)}
          aria-label="Filter by industry"
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="">All Industries</option>
          {INDUSTRIES.map((ind) => (
            <option key={ind} value={ind}>
              {ind}
            </option>
          ))}
        </select>
        <input
          id="lead-city-input"
          name="cityFilter"
          aria-label="Filter by city"
          type="text"
          value={city}
          onChange={(e) => setCity(e.target.value)}
          placeholder="City"
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
        />
        <select
          value={hasWebsite}
          onChange={(e) => setHasWebsite(e.target.value)}
          aria-label="Filter by website availability"
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="all">Website: Any</option>
          <option value="yes">Has Website</option>
          <option value="no">Missing Website</option>
        </select>
        <select
          value={outreachFilter}
          onChange={(e) => setOutreachFilter(e.target.value)}
          aria-label="Filter by outreach status"
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="">All Outreach Stages</option>
          {OUTREACH_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>

      {/* Prospect Table */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        {loading ? (
          <div className="p-6">
            <SkeletonRows count={5} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Search className="w-5 h-5" />}
            title="No prospects match these filters"
            description="Add a local service business manually or import a compliant CSV prospect list."
            action={
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="h-9 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 whitespace-nowrap"
              >
                Add First Prospect
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-5">Business</th>
                  <th className="py-3 px-4">Location</th>
                  <th className="py-3 px-4">Web / GBP</th>
                  <th className="py-3 px-4">Outreach</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4 text-right">Linked</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {rows.map((b) => (
                  <tr
                    key={b.id}
                    className="hover:bg-slate-50/80 cursor-pointer"
                    onClick={() => openDetail(b.id)}
                  >
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-slate-900">
                        {b.name}
                        {b.isSample ? ' (Sample)' : ''}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {b.industry} · {b.phone || 'No phone'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-700">
                      {[b.city, b.state].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td
                      className="py-3.5 px-4"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-3 text-[11px]">
                        {b.website ? (
                          <a
                            href={b.website}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                          >
                            <span>Site</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-amber-700 font-medium">No Website</span>
                        )}
                        {b.gbpUrl && (
                          <a
                            href={b.gbpUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-slate-600 hover:underline"
                          >
                            <span>GBP</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-700 font-medium">{b.outreachStatus}</td>
                    <td className="py-3.5 px-4 text-slate-700">{b.priority}</td>
                    <td className="py-3.5 px-4 text-right font-mono text-slate-600 tabular-nums">
                      {b.contactCount}c · {b.openDealCount}d
                    </td>
                    <td
                      className="py-3.5 px-5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleDeleteProspect(b.id, b.name)}
                        aria-label={`Delete ${b.name}`}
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
      </div>

      {/* Prospect Detail Drawer */}
      {detail && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
          <div className="w-full max-w-2xl bg-white h-full overflow-y-auto shadow-2xl border-l border-slate-200 p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <div className="text-[11px] font-medium text-blue-700">
                  {detail.business.industry} · {detail.business.status}
                </div>
                <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                  {detail.business.name}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {[detail.business.city, detail.business.state, detail.business.zip]
                    .filter(Boolean)
                    .join(', ')}{' '}
                  · {detail.business.phone || 'No phone'} · {detail.business.email || 'No email'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Links */}
            <div className="flex flex-wrap items-center gap-4 text-xs">
              {detail.business.website && (
                <a
                  href={detail.business.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                >
                  <span>Visit Business Website</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {detail.business.gbpUrl && (
                <a
                  href={detail.business.gbpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                >
                  <span>Open Google Business Profile</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            {/* Audit & Outreach Form */}
            <form
              onSubmit={handleSaveDetail}
              className="space-y-4 bg-slate-50 border border-slate-200 rounded-xl p-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Outreach Status
                  </label>
                  <select
                    value={editOutreach}
                    onChange={(e) => setEditOutreach(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  >
                    {OUTREACH_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Priority
                  </label>
                  <select
                    value={editPriority}
                    onChange={(e) => setEditPriority(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Follow-Up Date
                  </label>
                  <input
                    type="date"
                    value={editFollowUp}
                    onChange={(e) => setEditFollowUp(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  GBP & Website Audit Observations
                </label>
                <textarea
                  rows={3}
                  value={editAudit}
                  onChange={(e) => setEditAudit(e.target.value)}
                  placeholder="Missing service categories, unresponded reviews, slow mobile page..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingDetail}
                  className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingDetail ? 'Saving...' : 'Save Audit & Outreach'}
                </button>
              </div>
            </form>

            {/* Quick Actions: Deal & Task */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <form
                onSubmit={handleQuickCreateDeal}
                className="border border-slate-200 rounded-xl p-4 space-y-2.5"
              >
                <div className="text-xs font-semibold text-slate-900">Create Sales Deal</div>
                <input
                  type="text"
                  required
                  value={quickDealTitle}
                  onChange={(e) => setQuickDealTitle(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    value={quickDealDollars}
                    onChange={(e) => setQuickDealDollars(e.target.value)}
                    className="w-28 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-mono"
                    placeholder="USD"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                  >
                    Add Deal
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleQuickAddTask}
                className="border border-slate-200 rounded-xl p-4 space-y-2.5"
              >
                <div className="text-xs font-semibold text-slate-900">Add Follow-Up Task</div>
                <input
                  type="text"
                  required
                  value={quickTaskTitle}
                  onChange={(e) => setQuickTaskTitle(e.target.value)}
                  placeholder="Send 3-point GBP Loom audit..."
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                >
                  Create Task
                </button>
              </form>
            </div>

            {/* Linked Records */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="border border-slate-200 rounded-xl p-4">
                <div className="font-semibold text-slate-900 mb-2">
                  Contacts ({detail.contacts.length})
                </div>
                {detail.contacts.length === 0 ? (
                  <p className="text-slate-500">No contacts linked yet.</p>
                ) : (
                  <ul className="space-y-1.5">
                    {detail.contacts.map((c) => (
                      <li key={c.id} className="text-slate-700">
                        {c.firstName} {c.lastName} · {c.email || c.phone}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="border border-slate-200 rounded-xl p-4">
                <div className="font-semibold text-slate-900 mb-2">
                  Deals ({detail.deals.length}) & Tasks ({detail.tasks.length})
                </div>
                {detail.deals.map((d) => (
                  <div key={d.id} className="text-slate-700 mb-1">
                    Deal: {d.title} (${(d.valueCents / 100).toLocaleString()}) · {d.status}
                  </div>
                ))}
                {detail.tasks.map((t) => (
                  <div key={t.id} className="text-slate-600 mb-1">
                    Task: {t.title} ({t.status})
                  </div>
                ))}
                {detail.deals.length === 0 && detail.tasks.length === 0 && (
                  <p className="text-slate-500">No deals or tasks linked yet.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Prospect Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <h3 className="text-base font-semibold text-slate-900">Add Business Prospect</h3>
            <form onSubmit={handleCreateProspect} className="mt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Business Name
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))}
                    placeholder="Apex Storm Roofing"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
                  <select
                    value={form.industry}
                    onChange={(e) => setForm((s) => ({ ...s, industry: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    {INDUSTRIES.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Public Phone
                  </label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm((s) => ({ ...s, phone: e.target.value }))}
                    placeholder="(512) 555-0199"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Public Business Email
                  </label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm((s) => ({ ...s, email: e.target.value }))}
                    placeholder="info@apexstormroofing.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Website</label>
                  <input
                    type="text"
                    value={form.website}
                    onChange={(e) => setForm((s) => ({ ...s, website: e.target.value }))}
                    placeholder="https://apexstormroofing.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Google Maps / GBP URL
                  </label>
                  <input
                    type="text"
                    value={form.gbpUrl}
                    onChange={(e) => setForm((s) => ({ ...s, gbpUrl: e.target.value }))}
                    placeholder="https://maps.google.com/..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm((s) => ({ ...s, city: e.target.value }))}
                    placeholder="Austin"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                    <input
                      type="text"
                      value={form.state}
                      onChange={(e) => setForm((s) => ({ ...s, state: e.target.value }))}
                      placeholder="TX"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">ZIP</label>
                    <input
                      type="text"
                      value={form.zip}
                      onChange={(e) => setForm((s) => ({ ...s, zip: e.target.value }))}
                      placeholder="78704"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Audit Observations
                </label>
                <textarea
                  rows={2}
                  value={form.auditNotes}
                  onChange={(e) => setForm((s) => ({ ...s, auditNotes: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingNew}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {savingNew ? 'Saving...' : 'Save Prospect'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Import Prospects CSV</h3>
            <p className="mt-1 text-xs text-slate-600">
              Columns supported: <code className="font-mono">name, industry, city, state, phone, email, website, gbpUrl</code>.
              Duplicates by business name + city are skipped automatically.
            </p>
            <form onSubmit={handleImportCsv} className="mt-4 space-y-4">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFile}
                className="block w-full text-xs text-slate-600"
              />
              <textarea
                rows={6}
                required
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={'name,industry,city,state,phone,website\nAustin Leak Pros,Plumbing,Austin,TX,(512) 555-0133,https://austinleakpros.example.com'}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={importing}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {importing ? 'Importing...' : 'Import Prospects'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

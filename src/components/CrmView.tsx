import {
  AlertTriangle,
  Download,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, apiRequest, getActiveOrganizationId, getLocalSessionToken } from '../lib/api';
import { auth } from '../lib/firebase';
import type { OrganizationSummary } from '../types/os';
import { EmptyState, ModalFrame, PageHeader, SkeletonRows } from './ui/Primitives';

interface ContactRow {
  id: number;
  businessId: number | null;
  ownerId: number | null;
  firstName: string;
  lastName: string;
  businessName: string;
  email: string;
  phone: string;
  website: string;
  industry: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  leadSource: string;
  status: 'NEW_LEAD' | 'QUALIFIED' | 'ACTIVE_CLIENT' | 'INACTIVE';
  notes: string;
  tags: string[];
  customFields: Record<string, string>;
  isSample: boolean;
  lastContactedAt: string | null;
  createdAt: string;
}

interface DuplicateCandidate {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  businessName: string;
}

interface ContactDetailPayload {
  contact: ContactRow;
  deals: Array<{ id: number; title: string; valueCents: number; status: string }>;
  tasks: Array<{ id: number; title: string; status: string; priority: string }>;
  timeline: Array<{ id: number; summary: string; createdAt: string }>;
}

interface CrmViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const STATUS_OPTIONS = ['NEW_LEAD', 'QUALIFIED', 'ACTIVE_CLIENT', 'INACTIVE'] as const;
const STATUS_LABELS: Record<string, string> = {
  NEW_LEAD: 'New Lead',
  QUALIFIED: 'Qualified',
  ACTIVE_CLIENT: 'Active Client',
  INACTIVE: 'Inactive',
};
const INDUSTRIES = ['Roofing', 'Plumbing', 'HVAC', 'Electrical', 'Dental', 'Other'];

export function CrmView({ activeOrg, onNotify }: CrmViewProps) {
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [businesses, setBusinesses] = useState<Array<{ id: number; name: string }>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [industryFilter, setIndustryFilter] = useState('');
  const [sort, setSort] = useState('newest');

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkStatus, setBulkStatus] = useState<'NEW_LEAD' | 'QUALIFIED' | 'ACTIVE_CLIENT' | 'INACTIVE'>('QUALIFIED');
  const [bulkTag, setBulkTag] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[] | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<ContactRow | null>(null);

  const [detail, setDetail] = useState<ContactDetailPayload | null>(null);
  const [editNotes, setEditNotes] = useState('');
  const [editStatus, setEditStatus] = useState<ContactRow['status']>('NEW_LEAD');
  const [editTags, setEditTags] = useState('');
  const [customKey, setCustomKey] = useState('');
  const [customVal, setCustomVal] = useState('');
  const [editCustomFields, setEditCustomFields] = useState<Record<string, string>>({});

  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    businessId: '',
    businessName: '',
    email: '',
    phone: '',
    industry: 'Roofing',
    city: '',
    state: '',
    leadSource: 'Manual Entry',
    status: 'NEW_LEAD',
    notes: '',
    tagsInput: '',
  });
  const [saving, setSaving] = useState(false);

  const loadContacts = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '20',
        sort,
      });
      if (q.trim()) params.set('q', q.trim());
      if (statusFilter) params.set('status', statusFilter);
      if (industryFilter) params.set('industry', industryFilter);

      const [cRes, bRes] = await Promise.all([
        apiRequest<{
          contacts: ContactRow[];
          total: number;
          page: number;
          totalPages: number;
        }>(`/api/contacts?${params.toString()}`),
        apiRequest<{ businesses: Array<{ id: number; name: string }> }>('/api/businesses'),
      ]);
      setContacts(cRes.contacts);
      setTotal(cRes.total);
      setTotalPages(cRes.totalPages);
      setBusinesses(bRes.businesses);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load contacts.', 'error');
    } finally {
      setLoading(false);
    }
  }, [page, sort, q, statusFilter, industryFilter, activeOrg.id, onNotify]);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  async function submitNewContact(forceCreate: boolean) {
    setSaving(true);
    try {
      const tags = form.tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      await apiRequest('/api/contacts', {
        method: 'POST',
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          businessId: form.businessId ? Number(form.businessId) : null,
          businessName: form.businessName,
          email: form.email,
          phone: form.phone,
          industry: form.industry,
          city: form.city,
          state: form.state,
          leadSource: form.leadSource,
          status: form.status,
          notes: form.notes,
          tags,
          forceCreate,
        }),
      });
      onNotify(`Added contact ${form.firstName} ${form.lastName}`.trim());
      setCreateOpen(false);
      setDuplicates(null);
      setForm({
        firstName: '',
        lastName: '',
        businessId: '',
        businessName: '',
        email: '',
        phone: '',
        industry: 'Roofing',
        city: '',
        state: '',
        leadSource: 'Manual Entry',
        status: 'NEW_LEAD',
        notes: '',
        tagsInput: '',
      });
      await loadContacts();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Trigger duplicate review by re-fetching matches cleanly via search
        const dupRes = await apiRequest<{ contacts: DuplicateCandidate[] }>(
          `/api/contacts?q=${encodeURIComponent(form.email || form.phone)}`,
        );
        setDuplicates(dupRes.contacts);
      } else {
        onNotify(err instanceof Error ? err.message : 'Could not create contact.', 'error');
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    await submitNewContact(false);
  }

  async function openContactDetail(id: number) {
    try {
      const res = await apiRequest<ContactDetailPayload>(`/api/contacts/${id}`);
      setDetail(res);
      setEditNotes(res.contact.notes);
      setEditStatus(res.contact.status);
      setEditTags(res.contact.tags.join(', '));
      setEditCustomFields(res.contact.customFields || {});
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load contact.', 'error');
    }
  }

  async function handleSaveDetail(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    try {
      const tags = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await apiRequest(`/api/contacts/${detail.contact.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          notes: editNotes,
          status: editStatus,
          tags,
          customFields: editCustomFields,
        }),
      });
      onNotify('Contact updated.');
      await openContactDetail(detail.contact.id);
      await loadContacts();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update contact.', 'error');
    }
  }

  async function handleBulkApply() {
    if (selectedIds.length === 0) return;
    try {
      await apiRequest('/api/contacts/bulk', {
        method: 'POST',
        body: JSON.stringify({
          ids: selectedIds,
          status: bulkStatus,
          ...(bulkTag.trim() ? { addTag: bulkTag.trim() } : {}),
        }),
      });
      onNotify(`Updated ${selectedIds.length} contacts.`);
      setSelectedIds([]);
      setBulkTag('');
      await loadContacts();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk update failed.', 'error');
    }
  }

  async function handleDeleteConfirmed(c: ContactRow) {
    try {
      await apiRequest(`/api/contacts/${c.id}`, { method: 'DELETE' });
      onNotify(`Deleted ${c.firstName} ${c.lastName}`.trim());
      setConfirmDelete(null);
      if (detail?.contact.id === c.id) setDetail(null);
      await loadContacts();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'error');
    }
  }

  async function handleCsvFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  }

  async function handleImportCsv(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ imported: number; skippedDuplicates: number }>(
        '/api/contacts/import',
        {
          method: 'POST',
          body: JSON.stringify({ csvText }),
        },
      );
      onNotify(`Imported ${res.imported} contacts (${res.skippedDuplicates} duplicates skipped).`);
      setImportOpen(false);
      setCsvText('');
      await loadContacts();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Import failed.', 'error');
    }
  }

  async function handleExportCsv() {
    try {
      const token =
        getLocalSessionToken() || (await auth.currentUser?.getIdToken()) || '';
      const orgId = getActiveOrganizationId();
      const response = await fetch('/api/contacts/export/csv', {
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
      a.download = `${activeOrg.slug}-contacts.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Contacts CSV downloaded.');
    } catch {
      onNotify('Could not export contacts CSV.', 'error');
    }
  }

  const allSelected = contacts.length > 0 && selectedIds.length === contacts.length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="CRM Contacts"
        subtitle={
          <>
            <span className="font-mono tabular-nums">{total.toLocaleString()} contacts</span>
            <span>·</span>
            <span>{activeOrg.name}</span>
            <span>·</span>
            <span>Duplicate detection, business linking, and custom fields</span>
          </>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="h-9 inline-flex items-center gap-1.5 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>New Contact</span>
            </button>
          </>
        }
      />

      {/* Filters & Bulk Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, company, email, phone..."
              className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
          >
            <option value="">All Statuses</option>
            {STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <select
            value={industryFilter}
            onChange={(e) => {
              setIndustryFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
          >
            <option value="">All Industries</option>
            {INDUSTRIES.map((ind) => (
              <option key={ind} value={ind}>
                {ind}
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
          >
            <option value="newest">Sort: Newest</option>
            <option value="name">Sort: First Name</option>
            <option value="oldest">Sort: Oldest</option>
          </select>
        </div>

        {selectedIds.length > 0 && (
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-800 tabular-nums">
              {selectedIds.length} selected
            </span>
            <select
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value as ContactRow['status'])}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  Set Status: {s}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={bulkTag}
              onChange={(e) => setBulkTag(e.target.value)}
              placeholder="Optional tag to add"
              className="px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
            <button
              type="button"
              onClick={handleBulkApply}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
            >
              Apply Bulk Update
            </button>
          </div>
        )}
      </div>

      {/* Contacts Table */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {loading ? (
          <SkeletonRows rows={6} />
        ) : contacts.length === 0 ? (
          <EmptyState
            icon={<Users className="w-5 h-5" />}
            title="No contacts found"
            description="Add a lead manually or import an existing local client CSV list."
            action={
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="h-9 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
              >
                Create First Contact
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-4 w-10">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? contacts.map((c) => c.id) : [])
                      }
                      aria-label="Select all contacts"
                    />
                  </th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Business</th>
                  <th className="py-3 px-4">Email / Phone</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Tags</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {contacts.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-50/80 cursor-pointer"
                    onClick={() => openContactDetail(c.id)}
                  >
                    <td className="py-3.5 px-4" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(c.id)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked
                              ? [...prev, c.id]
                              : prev.filter((id) => id !== c.id),
                          )
                        }
                        aria-label={`Select ${c.firstName}`}
                      />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-900">
                        {c.firstName} {c.lastName}
                        {c.isSample ? ' (Sample)' : ''}
                      </div>
                      <div className="text-[11px] text-slate-500">{c.leadSource}</div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-700">
                      <div>{c.businessName || '—'}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.industry} {c.city ? `· ${c.city}, ${c.state}` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600">
                      <div>{c.email || '—'}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {c.phone || '—'}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-medium text-slate-800 whitespace-nowrap">
                      <span
                        className={
                          c.status === 'ACTIVE_CLIENT'
                            ? 'text-emerald-700'
                            : c.status === 'QUALIFIED'
                              ? 'text-blue-700'
                              : c.status === 'INACTIVE'
                                ? 'text-slate-400'
                                : 'text-slate-700'
                        }
                      >
                        {STATUS_LABELS[c.status] || c.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-[11px] text-slate-500">
                      {c.tags.length > 0 ? c.tags.join(' · ') : '—'}
                    </td>
                    <td
                      className="py-3.5 px-5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(c)}
                        aria-label={`Delete ${c.firstName}`}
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

        {totalPages > 1 && (
          <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Contact Detail Drawer */}
      {detail && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
          <div className="w-full max-w-xl bg-white h-full overflow-y-auto shadow-2xl border-l border-slate-200 p-6 space-y-6">
            <div className="flex items-start justify-between pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {detail.contact.firstName} {detail.contact.lastName}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  {detail.contact.businessName || 'Independent'} · {detail.contact.email || 'No email'}{' '}
                  · {detail.contact.phone || 'No phone'}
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

            <form onSubmit={handleSaveDetail} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as ContactRow['status'])}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Tags (comma separated)
                  </label>
                  <input
                    type="text"
                    value={editTags}
                    onChange={(e) => setEditTags(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              {/* Custom Fields */}
              <div className="border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="text-xs font-semibold text-slate-900">Custom Fields</div>
                {Object.entries(editCustomFields).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium text-slate-700">{k}:</span>
                    <span className="text-slate-600 flex-1">{v}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const copy = { ...editCustomFields };
                        delete copy[k];
                        setEditCustomFields(copy);
                      }}
                      className="text-red-600 text-[11px]"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={customKey}
                    onChange={(e) => setCustomKey(e.target.value)}
                    placeholder="Field name (e.g. Service Area)"
                    className="flex-1 px-2.5 py-1 rounded border border-slate-300 text-xs"
                  />
                  <input
                    type="text"
                    value={customVal}
                    onChange={(e) => setCustomVal(e.target.value)}
                    placeholder="Value"
                    className="flex-1 px-2.5 py-1 rounded border border-slate-300 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!customKey.trim()) return;
                      setEditCustomFields((prev) => ({
                        ...prev,
                        [customKey.trim()]: customVal.trim(),
                      }));
                      setCustomKey('');
                      setCustomVal('');
                    }}
                    className="px-2.5 py-1 rounded bg-slate-100 text-xs font-medium text-slate-800"
                  >
                    Add
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  Save Contact Changes
                </button>
              </div>
            </form>

            <div className="border-t border-slate-200 pt-4 space-y-2 text-xs">
              <div className="font-semibold text-slate-900">Contact Timeline</div>
              {detail.timeline.length === 0 ? (
                <p className="text-slate-500">No logged events for this contact yet.</p>
              ) : (
                detail.timeline.map((t) => (
                  <div key={t.id} className="flex items-center justify-between py-1">
                    <span className="text-slate-700">{t.summary}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {new Date(t.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create Contact Modal + Duplicate Detection */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <h3 className="text-base font-semibold text-slate-900">Create Contact</h3>

            {duplicates && duplicates.length > 0 && (
              <div className="mt-3 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-amber-700" />
                  <span>Duplicate Contact Detected</span>
                </div>
                {duplicates.map((d) => (
                  <div key={d.id}>
                    {d.firstName} {d.lastName} ({d.businessName}) · {d.email} · {d.phone}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => submitNewContact(true)}
                  className="px-3 py-1 rounded bg-amber-900 text-white font-semibold"
                >
                  Create Anyway
                </button>
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    First Name
                  </label>
                  <input
                    type="text"
                    required
                    value={form.firstName}
                    onChange={(e) => setForm((s) => ({ ...s, firstName: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Last Name
                  </label>
                  <input
                    type="text"
                    value={form.lastName}
                    onChange={(e) => setForm((s) => ({ ...s, lastName: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Link to Business
                  </label>
                  <select
                    value={form.businessId}
                    onChange={(e) => setForm((s) => ({ ...s, businessId: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">None / Enter Name Below</option>
                    {businesses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Business Name
                  </label>
                  <input
                    type="text"
                    value={form.businessName}
                    onChange={(e) => setForm((s) => ({ ...s, businessName: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm((s) => ({ ...s, email: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm((s) => ({ ...s, phone: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm((s) => ({ ...s, city: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                  <input
                    type="text"
                    value={form.state}
                    onChange={(e) => setForm((s) => ({ ...s, state: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreateOpen(false);
                    setDuplicates(null);
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      <ModalFrame
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Contacts CSV"
        subtitle="Supported columns: firstName, lastName, businessName, email, phone, industry, city, state."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleImportCsv} className="space-y-4">
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleCsvFile}
            className="block w-full text-xs text-slate-600"
          />
          <textarea
            rows={5}
            required
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-9 px-4 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
            >
              Import Contacts
            </button>
          </div>
        </form>
      </ModalFrame>

      {/* Delete Confirmation Modal */}
      <ModalFrame
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Delete Contact"
        maxWidthClass="max-w-sm"
      >
        {confirmDelete && (
          <>
            <p className="text-xs text-slate-600 leading-relaxed">
              Permanently delete{' '}
              <strong>
                {confirmDelete.firstName} {confirmDelete.lastName}
              </strong>
              ? This action cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteConfirmed(confirmDelete)}
                className="h-9 px-4 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                Delete
              </button>
            </div>
          </>
        )}
      </ModalFrame>
    </div>
  );
}

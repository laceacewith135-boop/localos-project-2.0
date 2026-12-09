import { CheckCircle2, Plus, Trash2, X } from 'lucide-react';
import { type DragEvent, type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { OrganizationSummary, TeamMember } from '../types/os';

interface StageRow {
  id: number;
  name: string;
  position: number;
  isWon: boolean;
  isLost: boolean;
}

interface DealRow {
  id: number;
  title: string;
  valueCents: number;
  probability: number;
  stageId: number | null;
  contactId: number | null;
  businessId: number | null;
  ownerId: number | null;
  status: string;
  notes: string;
  expectedCloseDate: string | null;
  onboardedAt: string | null;
  isSample: boolean;
  contactName: string | null;
  businessName: string | null;
  ownerName: string | null;
}

interface PipelinePayload {
  stages: StageRow[];
  deals: DealRow[];
  summary: {
    totalDeals: number;
    openValueCents: number;
    weightedValueCents: number;
    wonValueCents: number;
    wonCount: number;
    lostCount: number;
    winRate: number;
  };
}

interface PipelineViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function fmtUsd(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

export function PipelineView({ activeOrg, onNotify }: PipelineViewProps) {
  const [data, setData] = useState<PipelinePayload | null>(null);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [businesses, setBusinesses] = useState<Array<{ id: number; name: string }>>([]);
  const [contacts, setContacts] = useState<
    Array<{ id: number; firstName: string; lastName: string }>
  >([]);
  const [ownerFilter, setOwnerFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [dragDealId, setDragDealId] = useState<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editingDeal, setEditingDeal] = useState<DealRow | null>(null);

  const [form, setForm] = useState({
    title: '',
    valueDollars: '2500',
    probability: '35',
    stageId: '',
    businessId: '',
    contactId: '',
    expectedCloseDate: '',
    notes: '',
  });

  const loadPipeline = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (ownerFilter) params.set('ownerId', ownerFilter);
      const [pRes, mRes, bRes, cRes] = await Promise.all([
        apiRequest<PipelinePayload>(`/api/pipeline?${params.toString()}`),
        apiRequest<{ members: TeamMember[] }>('/api/organizations/current/team'),
        apiRequest<{ businesses: Array<{ id: number; name: string }> }>('/api/businesses'),
        apiRequest<{ contacts: Array<{ id: number; firstName: string; lastName: string }> }>(
          '/api/contacts?limit=100',
        ),
      ]);
      setData(pRes);
      setMembers(mRes.members);
      setBusinesses(bRes.businesses);
      setContacts(cRes.contacts);
      if (pRes.stages[0] && !form.stageId) {
        setForm((s) => ({ ...s, stageId: String(pRes.stages[0].id) }));
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load pipeline.', 'error');
    } finally {
      setLoading(false);
    }
  }, [ownerFilter, activeOrg.id, onNotify]);

  useEffect(() => {
    loadPipeline();
  }, [loadPipeline]);

  async function moveDealToStage(dealId: number, stageId: number) {
    try {
      await apiRequest(`/api/pipeline/deals/${dealId}`, {
        method: 'PATCH',
        body: JSON.stringify({ stageId }),
      });
      await loadPipeline();
      onNotify('Deal stage updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not move deal.', 'error');
    }
  }

  async function handleConvertClient(deal: DealRow) {
    try {
      const res = await apiRequest<{ alreadyOnboarded: boolean; tasksCreated: number }>(
        `/api/pipeline/deals/${deal.id}/convert-client`,
        { method: 'POST' },
      );
      onNotify(
        res.alreadyOnboarded
          ? 'Client onboarding checklist was already created for this deal.'
          : `Client account activated with ${res.tasksCreated} onboarding tasks.`,
      );
      await loadPipeline();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Conversion failed.', 'error');
    }
  }

  async function handleCreateDeal(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/pipeline/deals', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title,
          valueCents: Math.round((Number(form.valueDollars) || 0) * 100),
          probability: form.probability === '' ? 25 : Number(form.probability),
          stageId: form.stageId ? Number(form.stageId) : undefined,
          businessId: form.businessId ? Number(form.businessId) : null,
          contactId: form.contactId ? Number(form.contactId) : null,
          expectedCloseDate: form.expectedCloseDate
            ? `${form.expectedCloseDate}T12:00:00.000Z`
            : null,
          notes: form.notes,
        }),
      });
      onNotify(`Created deal "${form.title}".`);
      setCreateOpen(false);
      setForm((s) => ({ ...s, title: '', notes: '', expectedCloseDate: '' }));
      await loadPipeline();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create deal.', 'error');
    }
  }

  async function handleUpdateDeal(e: FormEvent) {
    e.preventDefault();
    if (!editingDeal) return;
    try {
      await apiRequest(`/api/pipeline/deals/${editingDeal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editingDeal.title,
          valueCents: editingDeal.valueCents,
          probability: editingDeal.probability,
          stageId: editingDeal.stageId ?? undefined,
          ownerId: editingDeal.ownerId,
          notes: editingDeal.notes,
          expectedCloseDate: editingDeal.expectedCloseDate,
        }),
      });
      onNotify('Deal saved.');
      setEditingDeal(null);
      await loadPipeline();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update deal.', 'error');
    }
  }

  async function handleDeleteDeal(id: number) {
    try {
      await apiRequest(`/api/pipeline/deals/${id}`, { method: 'DELETE' });
      onNotify('Deal deleted.');
      setEditingDeal(null);
      await loadPipeline();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete deal.', 'error');
    }
  }

  function handleDrop(e: DragEvent, stageId: number) {
    e.preventDefault();
    if (dragDealId !== null) {
      moveDealToStage(dragDealId, stageId);
      setDragDealId(null);
    }
  }

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Sales Pipeline</h1>
          {summary && (
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              Open: {fmtUsd(summary.openValueCents)} · Weighted Forecast:{' '}
              {fmtUsd(summary.weightedValueCents)} · Won: {summary.wonCount} (
              {fmtUsd(summary.wonValueCents)}) · Win Rate: {summary.winRate}%
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            aria-label="Filter by deal owner"
            className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
          >
            <option value="">All Owners</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.fullName}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" />
            <span>New Deal</span>
          </button>
        </div>
      </div>

      {loading || !data ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-xs text-slate-500">
          Loading Kanban pipeline...
        </div>
      ) : (
        <div className="overflow-x-auto pb-4">
          <div className="flex items-start gap-4 min-w-max">
            {data.stages.map((stage) => {
              const stageDeals = data.deals.filter((d) => d.stageId === stage.id);
              const stageTotal = stageDeals.reduce((sum, d) => sum + d.valueCents, 0);
              return (
                <div
                  key={stage.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleDrop(e, stage.id)}
                  className="w-72 shrink-0 bg-slate-100/80 border border-slate-200 rounded-xl p-3 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between px-1">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{stage.name}</div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {stageDeals.length} · {fmtUsd(stageTotal)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 min-h-[120px]">
                    {stageDeals.length === 0 ? (
                      <div className="py-8 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-lg">
                        Drop deal here
                      </div>
                    ) : (
                      stageDeals.map((deal) => (
                        <div
                          key={deal.id}
                          draggable
                          onDragStart={() => setDragDealId(deal.id)}
                          onClick={() => setEditingDeal(deal)}
                          className="bg-white border border-slate-200 rounded-lg p-3.5 cursor-pointer hover:border-blue-400 transition-colors space-y-2"
                        >
                          <div className="text-xs font-semibold text-slate-900 leading-snug">
                            {deal.title}
                          </div>
                          {(deal.businessName || deal.contactName) && (
                            <div className="text-[11px] text-slate-500 truncate">
                              {deal.businessName || deal.contactName}
                            </div>
                          )}
                          <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100">
                            <span className="font-mono font-semibold text-slate-900 tabular-nums">
                              {fmtUsd(deal.valueCents)}
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {deal.probability}%
                            </span>
                          </div>

                          {/* Accessible stage switcher */}
                          <div
                            className="pt-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              aria-label={`Move ${deal.title} stage`}
                              value={deal.stageId ?? ''}
                              onChange={(e) =>
                                moveDealToStage(deal.id, Number(e.target.value))
                              }
                              className="w-full px-2 py-1 rounded border border-slate-200 bg-slate-50 text-[11px] text-slate-700"
                            >
                              {data.stages.map((st) => (
                                <option key={st.id} value={st.id}>
                                  Stage: {st.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          {deal.status === 'WON' && (
                            <div
                              className="pt-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={Boolean(deal.onboardedAt)}
                                onClick={() => handleConvertClient(deal)}
                                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded bg-emerald-700 text-white text-[11px] font-semibold hover:bg-emerald-800 disabled:bg-emerald-50 disabled:text-emerald-800"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>
                                  {deal.onboardedAt
                                    ? 'Client Onboarded'
                                    : 'Convert to Client & Onboarding'}
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Create Deal Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Create Sales Deal</h3>
            <form onSubmit={handleCreateDeal} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Deal Title</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm((s) => ({ ...s, title: e.target.value }))}
                  placeholder="Apex Roofing — GBP + Reputation Retainer"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Value (USD)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={form.valueDollars}
                    onChange={(e) => setForm((s) => ({ ...s, valueDollars: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Probability (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={form.probability}
                    onChange={(e) => setForm((s) => ({ ...s, probability: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Stage</label>
                  <select
                    value={form.stageId}
                    onChange={(e) => setForm((s) => ({ ...s, stageId: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    {data?.stages.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expected Close
                  </label>
                  <input
                    type="date"
                    value={form.expectedCloseDate}
                    onChange={(e) => setForm((s) => ({ ...s, expectedCloseDate: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Business</label>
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
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Contact</label>
                  <select
                    value={form.contactId}
                    onChange={(e) => setForm((s) => ({ ...s, contactId: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">None</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.firstName} {c.lastName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Sales Notes</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm((s) => ({ ...s, notes: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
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
                  Create Deal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Deal Modal */}
      {editingDeal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Edit Deal</h3>
              <button
                type="button"
                onClick={() => setEditingDeal(null)}
                className="p-1.5 rounded text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleUpdateDeal} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={editingDeal.title}
                  onChange={(e) =>
                    setEditingDeal((d) => (d ? { ...d, title: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Value (USD)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={Math.round(editingDeal.valueCents / 100)}
                    onChange={(e) =>
                      setEditingDeal((d) =>
                        d ? { ...d, valueCents: Math.round((Number(e.target.value) || 0) * 100) } : null,
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Probability (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={editingDeal.probability}
                    onChange={(e) =>
                      setEditingDeal((d) =>
                        d ? { ...d, probability: Number(e.target.value) || 0 } : null,
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Sales Notes</label>
                <textarea
                  rows={3}
                  value={editingDeal.notes}
                  onChange={(e) =>
                    setEditingDeal((d) => (d ? { ...d, notes: e.target.value } : null))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => handleDeleteDeal(editingDeal.id)}
                  className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Deal</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingDeal(null)}
                    className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                  >
                    Save Deal
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

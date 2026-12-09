import {
  CheckCircle2,
  CreditCard,
  DollarSign,
  ExternalLink,
  FileText,
  Package,
  Plus,
  Printer,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { OrganizationSummary } from '../types/os';

interface InvoiceRow {
  id: number;
  businessId: number | null;
  contactId: number | null;
  businessName: string | null;
  contactName: string | null;
  invoiceNumber: string;
  title: string;
  amountCents: number;
  isRecurring: boolean;
  status: 'DRAFT' | 'SENT' | 'PAID' | 'OVERDUE' | 'VOID';
  dueAt: string | null;
  paidAt: string | null;
  createdAt: string;
}

interface PackageRow {
  id: number;
  name: string;
  description: string;
  priceCents: number;
  billingInterval: 'MONTHLY' | 'QUARTERLY' | 'ONE_TIME';
  isActive: boolean;
}

interface TransactionRow {
  id: number;
  invoiceId: number | null;
  provider: string;
  reference: string;
  amountCents: number;
  currency: string;
  channel: string;
  status: string;
  customerEmail: string;
  createdAt: string;
}

interface PaystackInfo {
  connected: boolean;
  testMode: boolean;
  publicKey: string;
}

interface PaymentsPayload {
  summary: {
    totalCollectedCents: number;
    mrrCents: number;
    outstandingCents: number;
    overdueCount: number;
    draftCount: number;
    paystackTotalCollected: number;
    paystackSuccessCount: number;
    paystackPendingCount: number;
    paystackFailedCount: number;
  };
  invoices: InvoiceRow[];
  packages: PackageRow[];
  businesses: Array<{ id: number; name: string; industry: string }>;
  contacts: Array<{ id: number; firstName: string; lastName: string; email: string }>;
  transactions: TransactionRow[];
  stripeConnected: boolean;
  paystack: PaystackInfo;
}

interface PaymentsViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function formatCurrency(cents: number, currency = 'USD'): string {
  const amount = cents / 100;
  if (currency === 'KES') {
    return `KES ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return amount.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  });
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function PaymentsView({ activeOrg, activeRole, onNotify }: PaymentsViewProps) {
  const [tab, setTab] = useState<'invoices' | 'packages' | 'transactions'>('invoices');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PaymentsPayload | null>(null);

  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [pkgModalOpen, setPkgModalOpen] = useState(false);
  const [paystackModalOpen, setPaystackModalOpen] = useState(false);
  const [paystackCurrencyModal, setPaystackCurrencyModal] = useState<{ invoiceId: number; title: string; amountCents: number } | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<'USD' | 'KES'>('USD');
  const [printInvoice, setPrintInvoice] = useState<InvoiceRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [invForm, setInvForm] = useState({
    businessId: '',
    contactId: '',
    packageId: '',
    title: '',
    amountDollars: '497.00',
    isRecurring: true,
    status: 'SENT' as 'DRAFT' | 'SENT' | 'PAID',
    dueDate: '',
  });

  const [pkgForm, setPkgForm] = useState({
    name: '',
    description: '',
    priceDollars: '497.00',
    billingInterval: 'MONTHLY' as 'MONTHLY' | 'QUARTERLY' | 'ONE_TIME',
  });

  const [paystackForm, setPaystackForm] = useState({
    publicKey: '',
    secretKey: '',
    testMode: true,
  });

  const canManage = ['OWNER', 'ADMIN', 'MANAGER'].includes(activeRole);
  const canWrite = ['OWNER', 'ADMIN', 'MANAGER', 'SALES_REP'].includes(activeRole);

  const loadPayments = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<PaymentsPayload>('/api/payments');
      setData(res);
      setPaystackForm((prev) => ({
        ...prev,
        publicKey: res.paystack.publicKey,
        testMode: res.paystack.testMode,
      }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load payments.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  function applyPackagePreset(pkgIdStr: string) {
    setInvForm((prev) => {
      const pkg = data?.packages.find((p) => String(p.id) === pkgIdStr);
      if (!pkg) return { ...prev, packageId: '' };
      return {
        ...prev,
        packageId: pkgIdStr,
        title: pkg.name,
        amountDollars: (pkg.priceCents / 100).toFixed(2),
        isRecurring: pkg.billingInterval !== 'ONE_TIME',
      };
    });
  }

  async function handleCreateInvoice(e: FormEvent) {
    e.preventDefault();
    const amountCents = Math.round(Number(invForm.amountDollars) * 100);
    if (!Number.isFinite(amountCents) || amountCents < 100) {
      onNotify('Enter an invoice amount of at least $1.00.', 'error');
      return;
    }

    setSaving(true);
    try {
      await apiRequest('/api/payments/invoices', {
        method: 'POST',
        body: JSON.stringify({
          businessId: invForm.businessId ? Number(invForm.businessId) : null,
          contactId: invForm.contactId ? Number(invForm.contactId) : null,
          title: invForm.title.trim(),
          amountCents,
          isRecurring: invForm.isRecurring,
          status: invForm.status,
          dueAt: invForm.dueDate ? new Date(invForm.dueDate).toISOString() : null,
        }),
      });
      setInvoiceModalOpen(false);
      setInvForm({
        businessId: '',
        contactId: '',
        packageId: '',
        title: '',
        amountDollars: '497.00',
        isRecurring: true,
        status: 'SENT',
        dueDate: '',
      });
      onNotify('Invoice created.');
      await loadPayments();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create invoice.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateInvoiceStatus(id: number, status: InvoiceRow['status']) {
    try {
      await apiRequest(`/api/payments/invoices/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      onNotify(`Invoice marked ${status}.`);
      await loadPayments();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update invoice.', 'error');
    }
  }

  async function handleDeleteInvoice(id: number) {
    try {
      await apiRequest(`/api/payments/invoices/${id}`, { method: 'DELETE' });
      onNotify('Invoice deleted.');
      await loadPayments();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete invoice.', 'error');
    }
  }

  async function handleCreatePackage(e: FormEvent) {
    e.preventDefault();
    const priceCents = Math.round(Number(pkgForm.priceDollars) * 100);
    if (!Number.isFinite(priceCents) || priceCents < 100) {
      onNotify('Enter a package price of at least $1.00.', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/api/payments/packages', {
        method: 'POST',
        body: JSON.stringify({
          name: pkgForm.name.trim(),
          description: pkgForm.description.trim(),
          priceCents,
          billingInterval: pkgForm.billingInterval,
        }),
      });
      setPkgModalOpen(false);
      setPkgForm({ name: '', description: '', priceDollars: '497.00', billingInterval: 'MONTHLY' });
      onNotify('Service package saved.');
      await loadPayments();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save package.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSeedPackages() {
    try {
      const res = await apiRequest<{ seeded: number; message?: string }>(
        '/api/payments/packages/seed-defaults',
        { method: 'POST' },
      );
      onNotify(res.message || `Added ${res.seeded} local agency service packages.`);
      await loadPayments();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not seed packages.', 'error');
    }
  }

  async function handleDeletePackage(id: number) {
    try {
      await apiRequest(`/api/payments/packages/${id}`, { method: 'DELETE' });
      onNotify('Service package deleted.');
      await loadPayments();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete package.', 'error');
    }
  }

  async function handleSavePaystackSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/payments/paystack/settings', {
        method: 'PATCH',
        body: JSON.stringify(paystackForm),
      });
      setPaystackModalOpen(false);
      onNotify('Paystack gateway settings saved successfully.');
      await loadPayments();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save Paystack settings.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handlePayWithPaystack() {
    if (!paystackCurrencyModal) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ authorizationUrl: string; reference: string }>(
        '/api/payments/paystack/initialize',
        {
          method: 'POST',
          body: JSON.stringify({
            invoiceId: paystackCurrencyModal.invoiceId,
            currency: selectedCurrency,
          }),
        },
      );
      if (res.authorizationUrl) {
        window.location.href = res.authorizationUrl;
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not initialize Paystack checkout.', 'error');
      setSaving(false);
    }
  }

  const filteredInvoices = (data?.invoices ?? []).filter((inv) =>
    statusFilter === 'ALL' ? true : inv.status === statusFilter,
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Payments & Invoices</h1>
          <p className="mt-1 text-xs text-slate-600">
            Collect payments directly into your Paystack merchant account (M-PESA & cards supported in USD & KES).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setPaystackModalOpen(true)}
            className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
              data?.paystack.connected
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Settings className="w-3.5 h-3.5 text-blue-600" />
            {data?.paystack.connected ? 'Paystack Connected' : 'Configure Paystack'}
          </button>

          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setTab('invoices')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                tab === 'invoices' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Invoices
            </button>
            <button
              type="button"
              onClick={() => setTab('transactions')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                tab === 'transactions' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Transactions
            </button>
            <button
              type="button"
              onClick={() => setTab('packages')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium ${
                tab === 'packages' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Service Packages
            </button>
          </div>

          {tab === 'invoices' && canWrite && (
            <button
              type="button"
              onClick={() => setInvoiceModalOpen(true)}
              className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              New Invoice
            </button>
          )}

          {tab === 'packages' && canManage && (
            <>
              <button
                type="button"
                onClick={handleSeedPackages}
                className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                Seed Retainers
              </button>
              <button
                type="button"
                onClick={() => setPkgModalOpen(true)}
                className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                New Package
              </button>
            </>
          )}
        </div>
      </div>

      {/* Paystack status banner */}
      {data && !data.paystack.connected && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-900">
          <div>
            <span className="font-bold">Paystack Gateway Not Configured:</span> Add your Paystack Public and Secret keys in &ldquo;Configure Paystack&rdquo; to start receiving client card and M-PESA payments directly into your merchant account.
          </div>
          <button
            type="button"
            onClick={() => setPaystackModalOpen(true)}
            className="h-7 px-3 rounded bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold self-start sm:self-auto"
          >
            Setup Now
          </button>
        </div>
      )}

      {/* KPI Row */}
      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Collected Revenue</span>
              <DollarSign className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
              {formatCurrency(data.summary.totalCollectedCents)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              Paystack: {formatCurrency(data.summary.paystackTotalCollected)} ({data.summary.paystackSuccessCount} paid)
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Recurring Retainers (MRR)</span>
              <CreditCard className="w-4 h-4 text-blue-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
              {formatCurrency(data.summary.mrrCents)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">Active recurring plans</div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Outstanding Balance</span>
              <FileText className="w-4 h-4 text-amber-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
              {formatCurrency(data.summary.outstandingCents)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
              {data.summary.overdueCount} overdue • {data.summary.draftCount} drafts
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Paystack Transactions</span>
              <Package className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
              {data.transactions.length}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              {data.summary.paystackPendingCount} pending • {data.summary.paystackFailedCount} failed
            </div>
          </div>
        </div>
      )}

      {loading || !data ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
          Loading billing records...
        </div>
      ) : tab === 'invoices' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">Client Invoices</h2>
            <select
              aria-label="Filter invoices by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs text-slate-800"
            >
              <option value="ALL">All Statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="SENT">Sent / Awaiting Payment</option>
              <option value="PAID">Paid</option>
              <option value="OVERDUE">Overdue</option>
              <option value="VOID">Void</option>
            </select>
          </div>

          {filteredInvoices.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No invoices match this filter yet. Click &ldquo;New Invoice&rdquo; to bill a client.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Invoice</th>
                    <th className="py-2.5 px-4">Client / Contact</th>
                    <th className="py-2.5 px-4">Billing</th>
                    <th className="py-2.5 px-4">Amount</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Due / Paid</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{inv.invoiceNumber}</div>
                        <div className="text-[11px] text-slate-500">{inv.title}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        <div>{inv.businessName || '—'}</div>
                        {inv.contactName && (
                          <div className="text-[11px] text-slate-500">{inv.contactName}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {inv.isRecurring ? 'Recurring Monthly' : 'One-Time'}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums">
                        {formatCurrency(inv.amountCents)}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-semibold ${
                            inv.status === 'PAID'
                              ? 'text-emerald-700'
                              : inv.status === 'OVERDUE'
                                ? 'text-red-700'
                                : inv.status === 'VOID'
                                  ? 'text-slate-400'
                                  : 'text-amber-700'
                          }`}
                        >
                          {inv.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {inv.paidAt ? `Paid ${formatDate(inv.paidAt)}` : formatDate(inv.dueAt)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          {inv.status !== 'PAID' && inv.status !== 'VOID' && (
                            <button
                              type="button"
                              onClick={() =>
                                setPaystackCurrencyModal({
                                  invoiceId: inv.id,
                                  title: `${inv.invoiceNumber} - ${inv.title}`,
                                  amountCents: inv.amountCents,
                                })
                              }
                              className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Pay via Paystack
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPrintInvoice(inv)}
                            title="Preview / Print Invoice"
                            className="px-2 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-100 text-[11px]"
                          >
                            View
                          </button>
                          {canWrite && inv.status !== 'PAID' && inv.status !== 'VOID' && (
                            <button
                              type="button"
                              onClick={() => handleUpdateInvoiceStatus(inv.id, 'PAID')}
                              className="px-2 py-1 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-[11px] font-medium inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Mark Paid
                            </button>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => handleDeleteInvoice(inv.id)}
                              aria-label={`Delete invoice ${inv.invoiceNumber}`}
                              className="p-1 rounded border border-red-200 text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : tab === 'transactions' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Paystack Transaction Audit Log</h2>
          </div>
          {data.transactions.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No transactions recorded yet. Client payments initialized through Paystack will appear here.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Reference</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Amount</th>
                    <th className="py-2.5 px-4">Channel</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {data.transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-900">{tx.reference}</td>
                      <td className="py-3 px-4 text-slate-700">{tx.customerEmail || '—'}</td>
                      <td className="py-3 px-4 font-semibold text-slate-900 tabular-nums">
                        {formatCurrency(tx.amountCents, tx.currency)}
                      </td>
                      <td className="py-3 px-4 uppercase text-[11px] text-slate-600">{tx.channel}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-semibold ${
                            tx.status === 'SUCCESS'
                              ? 'text-emerald-700'
                              : tx.status === 'FAILED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {tx.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">{formatDate(tx.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.packages.length === 0 ? (
            <div className="col-span-full bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              <Package className="w-7 h-7 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">No Service Packages Yet</div>
              <p className="text-xs text-slate-600">
                Create reusable GBP optimization, SEO, and website packages or seed starter retainers.
              </p>
            </div>
          ) : (
            data.packages.map((pkg) => (
              <div
                key={pkg.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">{pkg.name}</h3>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => handleDeletePackage(pkg.id)}
                        aria-label={`Delete package ${pkg.name}`}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="text-xl font-bold text-blue-700 tabular-nums">
                    {formatCurrency(pkg.priceCents)}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      / {pkg.billingInterval.replace(/_/g, ' ').toLowerCase()}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{pkg.description || 'No description provided.'}</p>
                </div>

                {canWrite && (
                  <button
                    type="button"
                    onClick={() => {
                      applyPackagePreset(String(pkg.id));
                      setInvoiceModalOpen(true);
                      setTab('invoices');
                    }}
                    className="h-8 px-3 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-800"
                  >
                    Create Invoice from Package
                  </button>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* Paystack Currency & Checkout Modal */}
      {paystackCurrencyModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Select Currency for Paystack</h3>
              <button
                type="button"
                onClick={() => setPaystackCurrencyModal(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div>
                <div className="font-semibold text-slate-900">{paystackCurrencyModal.title}</div>
                <div className="text-slate-500 mt-0.5">Amount: {formatCurrency(paystackCurrencyModal.amountCents)}</div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1.5">Currency</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCurrency('USD')}
                    className={`py-2 px-3 rounded-lg border text-center font-semibold ${
                      selectedCurrency === 'USD'
                        ? 'border-blue-600 bg-blue-50 text-blue-800'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    USD ($)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCurrency('KES')}
                    className={`py-2 px-3 rounded-lg border text-center font-semibold ${
                      selectedCurrency === 'KES'
                        ? 'border-blue-600 bg-blue-50 text-blue-800'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    KES (Sh)
                  </button>
                </div>
              </div>

              <div className="text-[11px] text-slate-500 bg-slate-50 p-3 rounded-lg border border-slate-200">
                You will be redirected securely to Paystack Checkout to pay via card, M-PESA, or bank transfer directly into your merchant account.
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPaystackCurrencyModal(null)}
                  className="h-8 px-3 rounded-lg border border-slate-300 font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handlePayWithPaystack}
                  className="h-8 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold"
                >
                  {saving ? 'Redirecting...' : 'Proceed to Checkout'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Paystack Settings Modal */}
      {paystackModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Paystack Gateway Configuration</h3>
              <button
                type="button"
                onClick={() => setPaystackModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSavePaystackSettings} className="p-5 space-y-4 text-xs">
              <p className="text-slate-600">
                Enter your Paystack API credentials to receive client payments directly into your Paystack merchant account. Secret keys are stored securely on the server.
              </p>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Paystack Public Key</label>
                <input
                  type="text"
                  value={paystackForm.publicKey}
                  onChange={(e) => setPaystackForm({ ...paystackForm, publicKey: e.target.value })}
                  placeholder="pk_test_... or pk_live_..."
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Paystack Secret Key</label>
                <input
                  type="password"
                  value={paystackForm.secretKey}
                  onChange={(e) => setPaystackForm({ ...paystackForm, secretKey: e.target.value })}
                  placeholder="sk_test_... or sk_live_..."
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 font-mono text-[11px]"
                />
              </div>

              <label className="flex items-center gap-2 text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={paystackForm.testMode}
                  onChange={(e) => setPaystackForm({ ...paystackForm, testMode: e.target.checked })}
                />
                Enable Test Mode (Use test API keys without processing live charges)
              </label>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-900 text-xs">Webhook URL for Paystack Dashboard</div>
                  <span className="text-[10px] text-slate-500 font-mono">POST /api/payments/paystack/webhook</span>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={`${window.location.origin}/api/payments/paystack/webhook`}
                    className="flex-1 font-mono text-[10px] text-slate-700 bg-white p-2 border border-slate-200 rounded select-all"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/api/payments/paystack/webhook`);
                      onNotify('Copied webhook URL to clipboard.', 'success');
                    }}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs rounded font-medium shrink-0"
                  >
                    Copy
                  </button>
                </div>

                {window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' ? (
                  <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1">
                    <p className="font-semibold">⚠️ Why Paystack rejects "localhost":</p>
                    <p>
                      Paystack requires a public <code>https://</code> URL and cannot send webhooks across the internet to a private <code>localhost</code> address.
                    </p>
                    <p className="pt-1 font-medium">To test webhooks on your local PC, run a tunnel in your command prompt:</p>
                    <code className="block bg-white p-1.5 rounded border border-amber-200 font-mono text-[10px] text-slate-800">
                      npx localtunnel --port 3000
                    </code>
                    <p className="text-[10px] text-slate-500 pt-0.5">
                      <em>Note: Webhooks are optional for local testing. LocalGrowth OS automatically verifies payments in real time when the customer finishes checkout.</em>
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Paste this public HTTPS endpoint in your Paystack Dashboard under Settings &gt; Preferences &gt; Webhook URL.
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPaystackModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-slate-300 font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold"
                >
                  {saving ? 'Saving...' : 'Save Paystack Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Invoice Modal */}
      {invoiceModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Create Client Invoice</h3>
              <button
                type="button"
                onClick={() => setInvoiceModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateInvoice} className="p-5 space-y-4">
              {data && data.packages.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Prefill from Service Package (Optional)
                  </label>
                  <select
                    value={invForm.packageId}
                    onChange={(e) => applyPackagePreset(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="">Custom line item</option>
                    {data.packages.map((pkg) => (
                      <option key={pkg.id} value={String(pkg.id)}>
                        {pkg.name} ({formatCurrency(pkg.priceCents)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client Business
                  </label>
                  <select
                    value={invForm.businessId}
                    onChange={(e) => setInvForm({ ...invForm, businessId: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="">None selected</option>
                    {data?.businesses.map((b) => (
                      <option key={b.id} value={String(b.id)}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Contact</label>
                  <select
                    value={invForm.contactId}
                    onChange={(e) => setInvForm({ ...invForm, contactId: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="">None selected</option>
                    {data?.contacts.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.firstName} {c.lastName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Invoice Title / Service
                </label>
                <input
                  type="text"
                  required
                  value={invForm.title}
                  onChange={(e) => setInvForm({ ...invForm, title: e.target.value })}
                  placeholder="e.g., Monthly GBP Optimization Retainer"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Amount (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={invForm.amountDollars}
                    onChange={(e) => setInvForm({ ...invForm, amountDollars: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={invForm.status}
                    onChange={(e) =>
                      setInvForm({
                        ...invForm,
                        status: e.target.value as 'DRAFT' | 'SENT' | 'PAID',
                      })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="SENT">Sent</option>
                    <option value="DRAFT">Draft</option>
                    <option value="PAID">Paid</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    value={invForm.dueDate}
                    onChange={(e) => setInvForm({ ...invForm, dueDate: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={invForm.isRecurring}
                  onChange={(e) => setInvForm({ ...invForm, isRecurring: e.target.checked })}
                />
                Count toward Monthly Recurring Revenue (MRR)
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInvoiceModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {saving ? 'Saving...' : 'Create Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Service Package Modal */}
      {pkgModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">New Service Package</h3>
              <button
                type="button"
                onClick={() => setPkgModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePackage} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Package Name
                </label>
                <input
                  type="text"
                  required
                  value={pkgForm.name}
                  onChange={(e) => setPkgForm({ ...pkgForm, name: e.target.value })}
                  placeholder="e.g., HVAC Local SEO Growth Retainer"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Price (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={pkgForm.priceDollars}
                    onChange={(e) => setPkgForm({ ...pkgForm, priceDollars: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Billing Cycle
                  </label>
                  <select
                    value={pkgForm.billingInterval}
                    onChange={(e) =>
                      setPkgForm({
                        ...pkgForm,
                        billingInterval: e.target.value as 'MONTHLY' | 'QUARTERLY' | 'ONE_TIME',
                      })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                    <option value="ONE_TIME">One-Time</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Deliverables Description
                </label>
                <textarea
                  rows={3}
                  value={pkgForm.description}
                  onChange={(e) => setPkgForm({ ...pkgForm, description: e.target.value })}
                  className="w-full p-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPkgModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {saving ? 'Saving...' : 'Save Package'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Invoice Preview Modal */}
      {printInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between print:hidden">
              <h3 className="text-sm font-semibold text-slate-900">
                Invoice {printInvoice.invoiceNumber}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-8 px-3 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => setPrintInvoice(null)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-6 space-y-5 text-xs">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-base font-bold text-slate-900">{activeOrg.name}</div>
                  {activeOrg.email && <div className="text-slate-500">{activeOrg.email}</div>}
                </div>
                <div className="text-right">
                  <div className="font-bold text-slate-900">{printInvoice.invoiceNumber}</div>
                  <div className="text-slate-500">Status: {printInvoice.status}</div>
                </div>
              </div>
              <div className="border-t border-b border-slate-200 py-4 space-y-1">
                <div className="text-slate-500">Billed To</div>
                <div className="font-semibold text-slate-900">
                  {printInvoice.businessName || printInvoice.contactName || 'Client Account'}
                </div>
              </div>
              <div className="flex items-center justify-between py-2">
                <div>
                  <div className="font-semibold text-slate-900">{printInvoice.title}</div>
                  <div className="text-slate-500">
                    {printInvoice.isRecurring ? 'Recurring Monthly Service' : 'One-Time Charge'}
                  </div>
                </div>
                <div className="text-lg font-bold text-slate-900 tabular-nums">
                  {formatCurrency(printInvoice.amountCents)}
                </div>
              </div>
              <div className="text-[11px] text-slate-500 pt-2">
                Due Date: {formatDate(printInvoice.dueAt)}
                {printInvoice.paidAt ? ` • Paid on ${formatDate(printInvoice.paidAt)}` : ''}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

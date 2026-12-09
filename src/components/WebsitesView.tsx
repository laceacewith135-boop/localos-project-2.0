import {
  CheckCircle2,
  Edit3,
  Eye,
  Globe,
  Phone,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { OrganizationSummary } from '../types/os';

interface PageSection {
  type: 'services' | 'proof' | 'faq' | 'cta';
  heading: string;
  body: string;
  items?: string[];
}

interface LandingPageRow {
  id: number;
  businessId: number | null;
  formId: number | null;
  formName: string | null;
  title: string;
  slug: string;
  industry: string;
  headline: string;
  subheadline: string;
  ctaLabel: string;
  phone: string;
  sections: PageSection[];
  status: 'DRAFT' | 'PUBLISHED';
  viewsCount: number;
  updatedAt: string;
}

interface FormOption {
  id: number;
  name: string;
  formType: string;
  submitLabel: string;
  thankYouMessage: string;
  fields: Array<{
    name: string;
    label: string;
    type: 'text' | 'email' | 'phone' | 'textarea' | 'select';
    required: boolean;
    options?: string[];
  }>;
  isActive: boolean;
}

interface WebsitesViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function WebsitesView({ activeOrg, onNotify }: WebsitesViewProps) {
  const [loading, setLoading] = useState(true);
  const [pages, setPages] = useState<LandingPageRow[]>([]);
  const [forms, setForms] = useState<FormOption[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    title: '',
    slug: '',
    industry: 'Roofing',
    headline: '',
    subheadline: '',
    ctaLabel: 'Get Your Free Estimate',
    phone: '',
    formId: '',
    status: 'PUBLISHED' as 'DRAFT' | 'PUBLISHED',
    servicesHeading: 'Included Services & Inspection',
    servicesBody: 'Licensed, insured local technicians with upfront written estimates.',
    servicesItemsText: 'Same-day local dispatch, Photo inspection report, 5-year workmanship warranty',
  });

  const [previewPage, setPreviewPage] = useState<LandingPageRow | null>(null);
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, string>>({});
  const [previewSubmittedMsg, setPreviewSubmittedMsg] = useState('');
  const [submittingPreview, setSubmittingPreview] = useState(false);

  const loadSites = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ pages: LandingPageRow[]; forms: FormOption[] }>('/api/sites');
      setPages(res.pages);
      setForms(res.forms);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load landing pages.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadSites();
  }, [loadSites]);

  function openNew() {
    setEditingId(null);
    setForm({
      title: '',
      slug: '',
      industry: 'Roofing',
      headline: '',
      subheadline: '',
      ctaLabel: 'Get Your Free Estimate',
      phone: activeOrg.phone || '',
      formId: forms[0] ? String(forms[0].id) : '',
      status: 'PUBLISHED',
      servicesHeading: 'Included Services & Inspection',
      servicesBody: 'Licensed, insured local technicians with upfront written estimates.',
      servicesItemsText: 'Same-day local dispatch, Photo inspection report, Workmanship warranty',
    });
    setModalOpen(true);
  }

  function openEdit(p: LandingPageRow) {
    const firstSvc = p.sections.find((s) => s.type === 'services');
    setEditingId(p.id);
    setForm({
      title: p.title,
      slug: p.slug,
      industry: p.industry,
      headline: p.headline,
      subheadline: p.subheadline,
      ctaLabel: p.ctaLabel,
      phone: p.phone,
      formId: p.formId ? String(p.formId) : '',
      status: p.status,
      servicesHeading: firstSvc?.heading || 'Included Services',
      servicesBody: firstSvc?.body || '',
      servicesItemsText: firstSvc?.items?.join(', ') || '',
    });
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    const cleanSlug = form.slug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '');
    const items = form.servicesItemsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      title: form.title,
      slug: cleanSlug,
      industry: form.industry,
      headline: form.headline,
      subheadline: form.subheadline,
      ctaLabel: form.ctaLabel,
      phone: form.phone,
      formId: form.formId ? Number(form.formId) : null,
      status: form.status,
      sections: form.servicesHeading.trim()
        ? [
            {
              type: 'services' as const,
              heading: form.servicesHeading.trim(),
              body: form.servicesBody.trim(),
              items,
            },
          ]
        : [],
    };

    try {
      if (editingId) {
        await apiRequest(`/api/sites/pages/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onNotify(`Updated page "${form.title}".`);
      } else {
        await apiRequest('/api/sites/pages', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify(`Created page "${form.title}".`);
      }
      setModalOpen(false);
      await loadSites();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save landing page.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSeedTemplates() {
    try {
      await apiRequest('/api/sites/pages/seed-templates', { method: 'POST' });
      onNotify('Loaded starter US local service landing pages.');
      await loadSites();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load templates.', 'error');
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiRequest(`/api/sites/pages/${id}`, { method: 'DELETE' });
      onNotify('Deleted landing page.');
      await loadSites();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete page.', 'error');
    }
  }

  async function handlePreviewSubmit(e: FormEvent) {
    e.preventDefault();
    if (!previewPage?.formId) return;
    setSubmittingPreview(true);
    try {
      const res = await apiRequest<{ thankYouMessage: string }>(
        `/api/sites/public/forms/${previewPage.formId}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            answers: previewAnswers,
            sourceSlug: previewPage.slug,
          }),
        },
      );
      setPreviewSubmittedMsg(res.thankYouMessage);
      onNotify('Submitted lead capture form into CRM.');
      await loadSites();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Form submission failed.', 'error');
    } finally {
      setSubmittingPreview(false);
    }
  }

  const attachedForm = previewPage?.formId
    ? forms.find((f) => f.id === previewPage.formId) || null
    : null;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Websites & Funnels</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Local service conversion pages with embedded CRM lead-capture forms and instant preview.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSeedTemplates}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            Load Starter Funnels
          </button>
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" />
            New Landing Page
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading websites and funnels...
        </div>
      ) : pages.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Globe className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-semibold text-slate-900">No landing pages built yet</div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Load starter Roofing & HVAC funnels or create a custom local offer page linked to a CRM
            lead form.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {pages.map((p) => (
            <div
              key={p.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">
                    {p.industry} ·{' '}
                    <span className={p.status === 'PUBLISHED' ? 'text-emerald-700 font-medium' : ''}>
                      {p.status}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {p.viewsCount} views
                  </span>
                </div>
                <h3 className="text-base font-semibold text-slate-900">{p.title}</h3>
                <p className="text-xs text-slate-600 line-clamp-2">{p.headline}</p>
                <div className="text-[11px] font-mono text-slate-500 pt-1">
                  /{activeOrg.slug}/{p.slug}
                  {p.formName ? ` · Form: ${p.formName}` : ' · No form attached'}
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setPreviewPage(p);
                    setPreviewAnswers({});
                    setPreviewSubmittedMsg('');
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Live Preview & Test Form
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(p)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                    aria-label={`Edit ${p.title}`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(p.id)}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600"
                    aria-label={`Delete ${p.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Landing Page Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingId ? 'Edit Landing Page' : 'New Landing Page'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Page Title
                  </label>
                  <input
                    type="text"
                    required
                    value={form.title}
                    onChange={(e) => {
                      const title = e.target.value;
                      setForm((f) => ({
                        ...f,
                        title,
                        slug:
                          editingId || f.slug
                            ? f.slug
                            : title
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, '-')
                                .replace(/^-|-$/g, ''),
                      }));
                    }}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">URL Slug</label>
                  <input
                    type="text"
                    required
                    value={form.slug}
                    onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
                    placeholder="roofing-free-inspection"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
                  <select
                    value={form.industry}
                    onChange={(e) => setForm((f) => ({ ...f, industry: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="Roofing">Roofing</option>
                    <option value="Plumbing">Plumbing</option>
                    <option value="HVAC">HVAC</option>
                    <option value="Electrical">Electrical</option>
                    <option value="Dental">Dental</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Attached Form
                  </label>
                  <select
                    value={form.formId}
                    onChange={(e) => setForm((f) => ({ ...f, formId: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">No embedded form</option>
                    {forms.map((fm) => (
                      <option key={fm.id} value={fm.id}>
                        {fm.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, status: e.target.value as 'DRAFT' | 'PUBLISHED' }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="DRAFT">Draft</option>
                    <option value="PUBLISHED">Published</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Hero Headline
                </label>
                <input
                  type="text"
                  required
                  value={form.headline}
                  onChange={(e) => setForm((f) => ({ ...f, headline: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Subheadline
                </label>
                <textarea
                  rows={2}
                  value={form.subheadline}
                  onChange={(e) => setForm((f) => ({ ...f, subheadline: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    CTA Button Text
                  </label>
                  <input
                    type="text"
                    value={form.ctaLabel}
                    onChange={(e) => setForm((f) => ({ ...f, ctaLabel: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Display Phone
                  </label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-slate-800">Value Section</div>
                <input
                  type="text"
                  value={form.servicesHeading}
                  onChange={(e) => setForm((f) => ({ ...f, servicesHeading: e.target.value }))}
                  placeholder="Section Heading"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  value={form.servicesBody}
                  onChange={(e) => setForm((f) => ({ ...f, servicesBody: e.target.value }))}
                  placeholder="Section description"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  value={form.servicesItemsText}
                  onChange={(e) => setForm((f) => ({ ...f, servicesItemsText: e.target.value }))}
                  placeholder="Bullet items (comma-separated)"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Page'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Safe JSX Landing Page Live Preview Modal */}
      {previewPage && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto">
            <div className="sticky top-0 bg-slate-900 text-white px-5 py-3 flex items-center justify-between text-xs z-10">
              <span>
                Safe Preview · /{activeOrg.slug}/{previewPage.slug} ({previewPage.status})
              </span>
              <button
                type="button"
                onClick={() => setPreviewPage(null)}
                className="text-slate-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 sm:p-10 space-y-8 bg-slate-50">
              <div className="bg-[#0B1324] text-white rounded-xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                <div className="lg:col-span-7 space-y-3">
                  <div className="text-xs font-medium text-blue-300">{previewPage.industry}</div>
                  <h2 className="text-2xl sm:text-3xl font-bold leading-tight">
                    {previewPage.headline}
                  </h2>
                  {previewPage.subheadline && (
                    <p className="text-sm text-slate-300 leading-relaxed">
                      {previewPage.subheadline}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-4 pt-2">
                    <span className="px-4 py-2 rounded-lg bg-blue-600 text-sm font-semibold">
                      {previewPage.ctaLabel}
                    </span>
                    {previewPage.phone && (
                      <span className="inline-flex items-center gap-1.5 text-sm font-mono text-slate-200">
                        <Phone className="w-4 h-4 text-blue-400" />
                        {previewPage.phone}
                      </span>
                    )}
                  </div>
                </div>

                {/* Embedded Interactive Lead Form */}
                <div className="lg:col-span-5 bg-white text-slate-900 rounded-xl p-5 space-y-3">
                  {!attachedForm ? (
                    <p className="text-xs text-slate-500">
                      Attach a Lead Form to capture inquiries directly from this hero section.
                    </p>
                  ) : previewSubmittedMsg ? (
                    <div className="py-6 text-center space-y-2">
                      <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                      <div className="text-sm font-semibold">{previewSubmittedMsg}</div>
                    </div>
                  ) : (
                    <form onSubmit={handlePreviewSubmit} className="space-y-2.5">
                      <div className="text-sm font-semibold text-slate-900">
                        {attachedForm.name}
                      </div>
                      {attachedForm.fields.map((field) => (
                        <div key={field.name}>
                          <label className="block text-[11px] font-medium text-slate-700 mb-0.5">
                            {field.label}
                            {field.required ? ' *' : ''}
                          </label>
                          {field.type === 'textarea' ? (
                            <textarea
                              rows={2}
                              required={field.required}
                              value={previewAnswers[field.name] || ''}
                              onChange={(e) =>
                                setPreviewAnswers((a) => ({ ...a, [field.name]: e.target.value }))
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                            />
                          ) : field.type === 'select' ? (
                            <select
                              required={field.required}
                              value={previewAnswers[field.name] || ''}
                              onChange={(e) =>
                                setPreviewAnswers((a) => ({ ...a, [field.name]: e.target.value }))
                              }
                              className="w-full h-8 px-2 rounded-lg border border-slate-300 text-xs bg-white"
                            >
                              <option value="">Select...</option>
                              {(field.options || []).map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type={
                                field.type === 'email'
                                  ? 'email'
                                  : field.type === 'phone'
                                    ? 'tel'
                                    : 'text'
                              }
                              required={field.required}
                              value={previewAnswers[field.name] || ''}
                              onChange={(e) =>
                                setPreviewAnswers((a) => ({ ...a, [field.name]: e.target.value }))
                              }
                              className="w-full h-8 px-2.5 rounded-lg border border-slate-300 text-xs"
                            />
                          )}
                        </div>
                      ))}
                      <button
                        type="submit"
                        disabled={submittingPreview}
                        className="w-full h-9 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-60"
                      >
                        {submittingPreview ? 'Submitting...' : attachedForm.submitLabel}
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {previewPage.sections.map((sec, idx) => (
                <div key={idx} className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
                  <h3 className="text-lg font-semibold text-slate-900">{sec.heading}</h3>
                  {sec.body && <p className="text-sm text-slate-600">{sec.body}</p>}
                  {sec.items && sec.items.length > 0 && (
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                      {sec.items.map((item, i) => (
                        <li
                          key={i}
                          className="flex items-center gap-2 text-xs text-slate-700 bg-slate-50 rounded-lg px-3 py-2"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

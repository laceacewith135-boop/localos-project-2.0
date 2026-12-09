import { ClipboardList, Inbox, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { OrganizationSummary } from '../types/os';

interface FormFieldDef {
  name: string;
  label: string;
  type: 'text' | 'email' | 'phone' | 'textarea' | 'select';
  required: boolean;
  options?: string[];
}

interface FormRow {
  id: number;
  name: string;
  formType: 'LEAD_FORM' | 'SURVEY';
  description: string;
  submitLabel: string;
  thankYouMessage: string;
  fields: FormFieldDef[];
  isActive: boolean;
  submissionCount: number;
  updatedAt: string;
}

interface SubmissionRow {
  id: number;
  formId: number;
  formName: string;
  contactId: number | null;
  submitterName: string;
  submitterEmail: string;
  submitterPhone: string;
  answers: Record<string, string>;
  sourceSlug: string;
  createdAt: string;
}

interface FormsViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function FormsView({ activeOrg, onNotify }: FormsViewProps) {
  const [tab, setTab] = useState<'forms' | 'submissions'>('forms');
  const [loading, setLoading] = useState(true);
  const [forms, setForms] = useState<FormRow[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formState, setFormState] = useState<{
    name: string;
    formType: 'LEAD_FORM' | 'SURVEY';
    description: string;
    submitLabel: string;
    thankYouMessage: string;
    fields: FormFieldDef[];
  }>({
    name: '',
    formType: 'LEAD_FORM',
    description: '',
    submitLabel: 'Request Free Quote',
    thankYouMessage: 'Thanks! We received your request.',
    fields: [
      { name: 'full_name', label: 'Full Name', type: 'text', required: true },
      { name: 'phone', label: 'Phone', type: 'phone', required: true },
      { name: 'email', label: 'Email', type: 'email', required: true },
    ],
  });

  const loadForms = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ forms: FormRow[]; submissions: SubmissionRow[] }>(
        '/api/sites',
      );
      setForms(res.forms);
      setSubmissions(res.submissions);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load forms.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadForms();
  }, [loadForms]);

  async function handleCreateForm(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/sites/forms', {
        method: 'POST',
        body: JSON.stringify(formState),
      });
      onNotify(`Created ${formState.formType === 'SURVEY' ? 'survey' : 'form'} "${formState.name}".`);
      setModalOpen(false);
      await loadForms();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save form.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSeedTemplates() {
    try {
      await apiRequest('/api/sites/forms/seed-templates', { method: 'POST' });
      onNotify('Loaded starter estimate form & customer survey.');
      await loadForms();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load starter forms.', 'error');
    }
  }

  async function handleDeleteForm(id: number) {
    try {
      await apiRequest(`/api/sites/forms/${id}`, { method: 'DELETE' });
      onNotify('Deleted form.');
      await loadForms();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete form.', 'error');
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Forms & Surveys</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Capture leads straight into CRM contacts & workflows or collect post-service feedback.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSeedTemplates}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            Load Starter Forms
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" />
            New Form / Survey
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6">
        <button
          type="button"
          onClick={() => setTab('forms')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors ${
            tab === 'forms'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Forms & Surveys ({forms.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('submissions')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors ${
            tab === 'submissions'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Submissions Inbox ({submissions.length})
        </button>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading forms and submissions...
        </div>
      ) : tab === 'forms' ? (
        forms.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
            <ClipboardList className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-900">No forms created yet</div>
            <p className="text-xs text-slate-500">
              Load starter local-service estimate forms or build your own intake survey.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {forms.map((f) => (
              <div
                key={f.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-slate-500">
                      {f.formType === 'SURVEY' ? 'Survey' : 'Lead Capture Form'} ·{' '}
                      <span className="font-mono tabular-nums">
                        {f.submissionCount} submissions
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 mt-0.5">{f.name}</h3>
                    {f.description && <p className="text-xs text-slate-600 mt-1">{f.description}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteForm(f.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600"
                    aria-label={`Delete ${f.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
                  {f.fields.map((fld) => (
                    <span
                      key={fld.name}
                      className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200"
                    >
                      {fld.label}
                      {fld.required ? ' *' : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )
      ) : submissions.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Inbox className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="text-sm font-semibold text-slate-900">No form submissions yet</div>
          <p className="text-xs text-slate-500">
            Test any published funnel in Websites & Funnels to watch new leads and survey answers
            arrive here automatically.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Submitter</th>
                <th className="px-4 py-3 font-medium">Form</th>
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium">Answers</th>
                <th className="px-4 py-3 font-medium">Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {submissions.map((sub) => (
                <tr key={sub.id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    {sub.submitterName || 'Anonymous'}
                    {sub.contactId && (
                      <span className="ml-1.5 font-normal text-emerald-700">· CRM Linked</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {sub.formName}
                    {sub.sourceSlug && ` · /${sub.sourceSlug}`}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {sub.submitterEmail}
                    {sub.submitterPhone ? ` · ${sub.submitterPhone}` : ''}
                  </td>
                  <td className="px-4 py-3 text-slate-500 max-w-xs truncate">
                    {Object.entries(sub.answers)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(' · ')}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-500">
                    {new Date(sub.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Form Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">New Form / Survey</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateForm} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Form Name</label>
                  <input
                    type="text"
                    required
                    value={formState.name}
                    onChange={(e) => setFormState((f) => ({ ...f, name: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
                  <select
                    value={formState.formType}
                    onChange={(e) =>
                      setFormState((f) => ({
                        ...f,
                        formType: e.target.value as 'LEAD_FORM' | 'SURVEY',
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="LEAD_FORM">Lead Capture Form (Creates CRM Contact)</option>
                    <option value="SURVEY">Customer Survey</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Submit Button Label
                </label>
                <input
                  type="text"
                  required
                  value={formState.submitLabel}
                  onChange={(e) => setFormState((f) => ({ ...f, submitLabel: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">
                    Fields ({formState.fields.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((f) => ({
                        ...f,
                        fields: [
                          ...f.fields,
                          {
                            name: `field_${f.fields.length + 1}`,
                            label: 'Project Notes',
                            type: 'textarea',
                            required: false,
                          },
                        ],
                      }))
                    }
                    className="text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    + Add Field
                  </button>
                </div>

                {formState.fields.map((fld, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-lg border border-slate-200"
                  >
                    <input
                      type="text"
                      value={fld.label}
                      onChange={(e) => {
                        const label = e.target.value;
                        const slug =
                          label
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, '_')
                            .replace(/^_|_$/g, '') || `field_${idx}`;
                        setFormState((f) => ({
                          ...f,
                          fields: f.fields.map((item, i) =>
                            i === idx ? { ...item, label, name: slug } : item,
                          ),
                        }));
                      }}
                      className="col-span-5 h-8 px-2 rounded border border-slate-300 text-xs bg-white"
                      placeholder="Label"
                    />
                    <select
                      value={fld.type}
                      onChange={(e) =>
                        setFormState((f) => ({
                          ...f,
                          fields: f.fields.map((item, i) =>
                            i === idx
                              ? { ...item, type: e.target.value as FormFieldDef['type'] }
                              : item,
                          ),
                        }))
                      }
                      className="col-span-4 h-8 px-2 rounded border border-slate-300 text-xs bg-white"
                    >
                      <option value="text">Text</option>
                      <option value="email">Email</option>
                      <option value="phone">Phone</option>
                      <option value="textarea">Notes</option>
                    </select>
                    <label className="col-span-2 flex items-center gap-1 text-[11px] text-slate-600">
                      <input
                        type="checkbox"
                        checked={fld.required}
                        onChange={(e) =>
                          setFormState((f) => ({
                            ...f,
                            fields: f.fields.map((item, i) =>
                              i === idx ? { ...item, required: e.target.checked } : item,
                            ),
                          }))
                        }
                      />
                      Req
                    </label>
                    {formState.fields.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setFormState((f) => ({
                            ...f,
                            fields: f.fields.filter((_, i) => i !== idx),
                          }))
                        }
                        className="col-span-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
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
                  {saving ? 'Saving...' : 'Save Form'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

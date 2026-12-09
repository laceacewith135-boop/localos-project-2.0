import {
  CheckCircle2,
  ExternalLink,
  Info,
  MessageSquarePlus,
  Plus,
  Send,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { OrganizationSummary } from '../types/os';

interface ReviewRow {
  id: number;
  businessId: number | null;
  businessName: string | null;
  reviewerName: string;
  rating: number;
  content: string;
  source: string;
  responseStatus: 'PENDING' | 'DRAFTED' | 'PUBLISHED';
  replyText: string;
  repliedAt: string | null;
  reviewUrl: string;
  reviewedAt: string;
  isSample: boolean;
}

interface ReviewCampaignRow {
  id: number;
  businessId: number | null;
  businessName: string | null;
  name: string;
  reviewLinkUrl: string;
  messageTemplate: string;
  requestsLogged: number;
  status: string;
  createdAt: string;
}

interface BusinessOption {
  id: number;
  name: string;
}

interface ContactOption {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  emailConsent?: boolean;
}

interface ReputationViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function ReputationView({ activeOrg, onNotify }: ReputationViewProps) {
  const [tab, setTab] = useState<'reviews' | 'campaigns'>('reviews');
  const [loading, setLoading] = useState(true);

  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [campaigns, setCampaigns] = useState<ReviewCampaignRow[]>([]);
  const [businesses, setBusinesses] = useState<BusinessOption[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [metrics, setMetrics] = useState({
    totalReviews: 0,
    averageRating: 0,
    pendingCount: 0,
    draftedCount: 0,
    publishedCount: 0,
  });
  const [apiStatus, setApiStatus] = useState<{
    connected: boolean;
    label: string;
    instructions: string;
  } | null>(null);

  const [statusFilter, setStatusFilter] = useState('');
  const [ratingFilter, setRatingFilter] = useState('');
  const [replyEdits, setReplyEdits] = useState<Record<number, string>>({});

  const [logOpen, setLogOpen] = useState(false);
  const [logForm, setLogForm] = useState({
    businessId: '',
    reviewerName: '',
    rating: 5,
    source: 'Google Business Profile',
    reviewUrl: '',
    content: '',
  });

  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'reviewerName,rating,content,source,reviewedAt\n"Sarah M.",5,"Replaced our AC compressor the same afternoon.",Google,2026-12-01',
  );
  const [csvBizId, setCsvBizId] = useState('');

  const [campOpen, setCampOpen] = useState(false);
  const [campForm, setCampForm] = useState({
    businessId: '',
    name: '',
    reviewLinkUrl: '',
    messageTemplate:
      'Hi {{first_name}}, thank you for choosing our crew! If you have 30 seconds, could you share a quick Google review here? {{review_link}}',
  });

  const [sendTarget, setSendTarget] = useState<Record<number, string>>({});

  const loadReputation = useCallback(async () => {
    setLoading(true);
    try {
      const [repRes, contactRes] = await Promise.all([
        apiRequest<{
          reviews: ReviewRow[];
          reviewCampaigns: ReviewCampaignRow[];
          businesses: BusinessOption[];
          metrics: typeof metrics;
          apiStatus: { connected: boolean; label: string; instructions: string };
        }>('/api/reputation'),
        apiRequest<{ contacts: ContactOption[] }>('/api/contacts?limit=100'),
      ]);
      setReviews(repRes.reviews);
      setCampaigns(repRes.reviewCampaigns);
      setBusinesses(repRes.businesses);
      setMetrics(repRes.metrics);
      setApiStatus(repRes.apiStatus);
      setContacts(contactRes.contacts);
      const edits: Record<number, string> = {};
      for (const r of repRes.reviews) {
        edits[r.id] = r.replyText || '';
      }
      setReplyEdits(edits);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load reputation data.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadReputation();
  }, [loadReputation]);

  async function handleLogReview(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/reputation/reviews', {
        method: 'POST',
        body: JSON.stringify({
          businessId: logForm.businessId ? Number(logForm.businessId) : null,
          reviewerName: logForm.reviewerName,
          rating: Number(logForm.rating),
          source: logForm.source,
          reviewUrl: logForm.reviewUrl,
          content: logForm.content,
        }),
      });
      onNotify(`Logged review from ${logForm.reviewerName}.`);
      setLogOpen(false);
      setLogForm({
        businessId: '',
        reviewerName: '',
        rating: 5,
        source: 'Google Business Profile',
        reviewUrl: '',
        content: '',
      });
      await loadReputation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not log review.', 'error');
    }
  }

  async function handleImportCsv(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ importedCount: number }>(
        '/api/reputation/reviews/import-csv',
        {
          method: 'POST',
          body: JSON.stringify({
            csvText,
            businessId: csvBizId ? Number(csvBizId) : null,
          }),
        },
      );
      onNotify(`Imported ${res.importedCount} reviews from CSV.`);
      setCsvOpen(false);
      await loadReputation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV import failed.', 'error');
    }
  }

  async function handleDraftReply(reviewId: number) {
    try {
      const res = await apiRequest<{ review: ReviewRow }>(
        `/api/reputation/reviews/${reviewId}/draft-reply`,
        { method: 'POST' },
      );
      setReplyEdits((prev) => ({ ...prev, [reviewId]: res.review.replyText }));
      onNotify('Generated reply draft for review.');
      await loadReputation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not draft reply.', 'error');
    }
  }

  async function handleSaveReply(
    reviewId: number,
    responseStatus: 'DRAFTED' | 'PUBLISHED',
  ) {
    try {
      await apiRequest(`/api/reputation/reviews/${reviewId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          replyText: replyEdits[reviewId] || '',
          responseStatus,
        }),
      });
      onNotify(
        responseStatus === 'PUBLISHED'
          ? 'Marked review reply as published locally.'
          : 'Saved review reply draft.',
      );
      await loadReputation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save review reply.', 'error');
    }
  }

  async function handleDeleteReview(id: number) {
    try {
      await apiRequest(`/api/reputation/reviews/${id}`, { method: 'DELETE' });
      onNotify('Removed review.');
      await loadReputation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove review.', 'error');
    }
  }

  async function handleCreateCampaign(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/reputation/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          businessId: campForm.businessId ? Number(campForm.businessId) : null,
          name: campForm.name,
          reviewLinkUrl: campForm.reviewLinkUrl,
          messageTemplate: campForm.messageTemplate,
        }),
      });
      onNotify(`Created review campaign "${campForm.name}".`);
      setCampOpen(false);
      setCampForm({
        businessId: '',
        name: '',
        reviewLinkUrl: '',
        messageTemplate:
          'Hi {{first_name}}, thank you for choosing our crew! If you have 30 seconds, could you share a quick Google review here? {{review_link}}',
      });
      await loadReputation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create review campaign.', 'error');
    }
  }

  async function handleSendRequest(campaignId: number) {
    const contactId = Number(sendTarget[campaignId]);
    if (!contactId) {
      onNotify('Select a contact first.', 'error');
      return;
    }
    try {
      const res = await apiRequest<{ dispatch: { note: string } }>(
        `/api/reputation/campaigns/${campaignId}/log-request`,
        {
          method: 'POST',
          body: JSON.stringify({ contactId }),
        },
      );
      onNotify(res.dispatch.note);
      await loadReputation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not log review request.', 'error');
    }
  }

  async function handleDeleteCampaign(id: number) {
    try {
      await apiRequest(`/api/reputation/campaigns/${id}`, { method: 'DELETE' });
      onNotify('Deleted review campaign.');
      await loadReputation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete campaign.', 'error');
    }
  }

  const filteredReviews = reviews.filter((r) => {
    if (statusFilter && r.responseStatus !== statusFilter) return false;
    if (ratingFilter === '5' && r.rating !== 5) return false;
    if (ratingFilter === '4' && r.rating !== 4) return false;
    if (ratingFilter === 'low' && r.rating > 3) return false;
    return true;
  });

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Reputation Management</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track customer reviews, draft & manage replies, and run consent-checked review request
            campaigns.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCsvOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="w-3.5 h-3.5" />
            Import Reviews CSV
          </button>
          <button
            type="button"
            onClick={() => setCampOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            New Review Campaign
          </button>
          <button
            type="button"
            onClick={() => setLogOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" />
            Log Review
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Reviews</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {metrics.totalReviews}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Average Rating</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {metrics.averageRating.toFixed(2)}★
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Reply</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {metrics.pendingCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Published Replies</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {metrics.publishedCount}
          </div>
        </div>
      </div>

      {/* Honest Provider Status */}
      {apiStatus && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start gap-2.5 text-xs">
          <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-slate-900">{apiStatus.label}: </span>
            <span className="text-slate-600">{apiStatus.instructions}</span>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6">
        <button
          type="button"
          onClick={() => setTab('reviews')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors ${
            tab === 'reviews'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Reviews Inbox ({reviews.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('campaigns')}
          className={`pb-3 text-sm font-medium border-b-2 transition-colors ${
            tab === 'campaigns'
              ? 'border-blue-600 text-blue-700'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          Review Request Campaigns ({campaigns.length})
        </button>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Loading reputation workspace...
        </div>
      ) : tab === 'reviews' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by response status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-300 text-xs bg-white"
            >
              <option value="">All Response Statuses</option>
              <option value="PENDING">Pending Reply</option>
              <option value="DRAFTED">Draft Saved</option>
              <option value="PUBLISHED">Published</option>
            </select>
            <select
              aria-label="Filter by rating"
              value={ratingFilter}
              onChange={(e) => setRatingFilter(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-300 text-xs bg-white"
            >
              <option value="">All Ratings</option>
              <option value="5">5 Stars Only</option>
              <option value="4">4 Stars Only</option>
              <option value="low">1–3 Stars (Recovery)</option>
            </select>
          </div>

          {filteredReviews.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              <Star className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">No matching reviews</div>
              <p className="text-xs text-slate-500">
                Log a review manually or import a CSV export to start drafting and tracking client
                review replies.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredReviews.map((rev) => (
                <div
                  key={rev.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {rev.reviewerName}
                        </span>
                        <span className="text-xs font-mono text-amber-600">
                          {'★'.repeat(rev.rating)}
                          {'☆'.repeat(Math.max(0, 5 - rev.rating))}
                        </span>
                        <span className="text-xs text-slate-500">
                          · {rev.businessName || 'Agency'} · {rev.source} · {rev.responseStatus}
                        </span>
                        {rev.reviewUrl && (
                          <a
                            href={rev.reviewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 hover:text-blue-700"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                      <p className="text-sm text-slate-700 mt-1.5 leading-relaxed">
                        {rev.content || '(Rating only — no written comment)'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        {new Date(rev.reviewedAt).toLocaleDateString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteReview(rev.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                        aria-label={`Delete review from ${rev.reviewerName}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Reply Composer */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <textarea
                      rows={2}
                      value={replyEdits[rev.id] ?? ''}
                      onChange={(e) =>
                        setReplyEdits((prev) => ({ ...prev, [rev.id]: e.target.value }))
                      }
                      placeholder="Write or generate a response..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleDraftReply(rev.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                        Generate Reply Template
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveReply(rev.id, 'DRAFTED')}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Save Draft
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveReply(rev.id, 'PUBLISHED')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Mark Published (Local)
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {campaigns.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              <MessageSquarePlus className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">
                No review request campaigns yet
              </div>
              <p className="text-xs text-slate-500">
                Create a review-link request campaign to invite satisfied customers after job
                completion.
              </p>
            </div>
          ) : (
            campaigns.map((camp) => (
              <div
                key={camp.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{camp.name}</h3>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {camp.businessName || 'All Businesses'} ·{' '}
                      <span className="font-mono tabular-nums">
                        {camp.requestsLogged} requests logged
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteCampaign(camp.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600"
                    aria-label={`Delete campaign ${camp.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  {camp.messageTemplate}
                </p>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                  <select
                    value={sendTarget[camp.id] || ''}
                    onChange={(e) =>
                      setSendTarget((prev) => ({ ...prev, [camp.id]: e.target.value }))
                    }
                    className="h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white flex-1"
                  >
                    <option value="">Select consented contact to invite...</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.firstName} {c.lastName} ({c.email || 'no email'})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleSendRequest(camp.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Evaluate & Send Review Invite
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Log Review Modal */}
      {logOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Log Customer Review</h2>
              <button
                type="button"
                onClick={() => setLogOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleLogReview} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Business</label>
                <select
                  value={logForm.businessId}
                  onChange={(e) => setLogForm((f) => ({ ...f, businessId: e.target.value }))}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="">General / Unlinked</option>
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Reviewer Name
                  </label>
                  <input
                    type="text"
                    required
                    value={logForm.reviewerName}
                    onChange={(e) => setLogForm((f) => ({ ...f, reviewerName: e.target.value }))}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Rating</label>
                  <select
                    value={logForm.rating}
                    onChange={(e) => setLogForm((f) => ({ ...f, rating: Number(e.target.value) }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>
                        {n} Stars
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Source</label>
                <input
                  type="text"
                  value={logForm.source}
                  onChange={(e) => setLogForm((f) => ({ ...f, source: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Review Comment
                </label>
                <textarea
                  rows={3}
                  value={logForm.content}
                  onChange={(e) => setLogForm((f) => ({ ...f, content: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLogOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                >
                  Save Review
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {csvOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Import Reviews CSV</h2>
              <button
                type="button"
                onClick={() => setCsvOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleImportCsv} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assign to Business (Optional)
                </label>
                <select
                  value={csvBizId}
                  onChange={(e) => setCsvBizId(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="">General</option>
                  {businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  CSV Content (headers: reviewerName, rating, content, source, reviewedAt)
                </label>
                <textarea
                  rows={6}
                  required
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCsvOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                >
                  Import CSV
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Review Campaign Modal */}
      {campOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                New Review Request Campaign
              </h2>
              <button
                type="button"
                onClick={() => setCampOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCampaign} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Campaign Name
                </label>
                <input
                  type="text"
                  required
                  value={campForm.name}
                  onChange={(e) => setCampForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g., Summit Ridge Post-Job Review Invite"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Business (Optional)
                  </label>
                  <select
                    value={campForm.businessId}
                    onChange={(e) => setCampForm((f) => ({ ...f, businessId: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">All Businesses</option>
                    {businesses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Google Review Link URL
                  </label>
                  <input
                    type="text"
                    value={campForm.reviewLinkUrl}
                    onChange={(e) => setCampForm((f) => ({ ...f, reviewLinkUrl: e.target.value }))}
                    placeholder="https://g.page/r/..."
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Invite Message Template
                </label>
                <textarea
                  rows={4}
                  required
                  value={campForm.messageTemplate}
                  onChange={(e) => setCampForm((f) => ({ ...f, messageTemplate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCampOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                >
                  Create Campaign
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

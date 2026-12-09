import { Calendar, CheckCircle2, Plus, Share2, Sparkles, Trash2, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import type { OrganizationSummary } from '../types/os';

type SocialPlatform = 'GOOGLE_BUSINESS_PROFILE' | 'FACEBOOK' | 'INSTAGRAM' | 'LINKEDIN';
type PostStatus = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED';

interface SocialPostRow {
  id: number;
  businessId: number | null;
  businessName: string | null;
  platform: SocialPlatform;
  title: string;
  content: string;
  hashtags: string;
  mediaNote: string;
  status: PostStatus;
  scheduledFor: string | null;
  publishedAt: string | null;
  createdAt: string;
}

interface SocialPayload {
  posts: SocialPostRow[];
  businesses: Array<{ id: number; name: string; industry: string }>;
  stats: {
    total: number;
    scheduled: number;
    published: number;
    drafts: number;
  };
}

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  GOOGLE_BUSINESS_PROFILE: 'Google Business Profile',
  FACEBOOK: 'Facebook',
  INSTAGRAM: 'Instagram',
  LINKEDIN: 'LinkedIn',
};

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Unscheduled';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? 'Unscheduled'
    : d.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
}

interface SocialViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function SocialView({ activeOrg, activeRole, onNotify }: SocialViewProps) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<SocialPayload | null>(null);
  const [platformFilter, setPlatformFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    businessId: '',
    platform: 'GOOGLE_BUSINESS_PROFILE' as SocialPlatform,
    title: '',
    content: '',
    hashtags: '',
    mediaNote: '',
    status: 'SCHEDULED' as PostStatus,
    scheduledDateTime: '',
  });

  const canWrite = ['OWNER', 'ADMIN', 'MANAGER', 'MARKETING_SPECIALIST'].includes(activeRole);

  const loadSocial = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<SocialPayload>('/api/social');
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load social planner.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, onNotify]);

  useEffect(() => {
    loadSocial();
  }, [loadSocial]);

  async function handleCreatePost(e: FormEvent) {
    e.preventDefault();
    let scheduledIso: string | null = null;
    if (form.scheduledDateTime) {
      const parsedDate = new Date(form.scheduledDateTime);
      if (Number.isNaN(parsedDate.getTime())) {
        onNotify('Please enter a valid schedule date & time.', 'error');
        return;
      }
      scheduledIso = parsedDate.toISOString();
    }

    setSaving(true);
    try {
      await apiRequest('/api/social', {
        method: 'POST',
        body: JSON.stringify({
          businessId: form.businessId ? Number(form.businessId) : null,
          platform: form.platform,
          title: form.title.trim(),
          content: form.content.trim(),
          hashtags: form.hashtags.trim(),
          mediaNote: form.mediaNote.trim(),
          status: form.status,
          scheduledFor: scheduledIso,
        }),
      });
      setModalOpen(false);
      setForm({
        businessId: '',
        platform: 'GOOGLE_BUSINESS_PROFILE',
        title: '',
        content: '',
        hashtags: '',
        mediaNote: '',
        status: 'SCHEDULED',
        scheduledDateTime: '',
      });
      onNotify('Social post saved.');
      await loadSocial();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create post.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSeedTemplates() {
    try {
      const res = await apiRequest<{ seeded: number; message?: string }>(
        '/api/social/seed-templates',
        { method: 'POST' },
      );
      onNotify(res.message || `Added ${res.seeded} local service post templates.`);
      await loadSocial();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not seed templates.', 'error');
    }
  }

  async function handleMarkPublished(id: number) {
    try {
      await apiRequest(`/api/social/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'PUBLISHED' }),
      });
      onNotify('Post marked published.');
      await loadSocial();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update post.', 'error');
    }
  }

  async function handleDeletePost(id: number) {
    try {
      await apiRequest(`/api/social/${id}`, { method: 'DELETE' });
      onNotify('Post deleted.');
      await loadSocial();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete post.', 'error');
    }
  }

  const filteredPosts = (data?.posts ?? []).filter((post) => {
    if (platformFilter !== 'ALL' && post.platform !== platformFilter) return false;
    if (statusFilter !== 'ALL' && post.status !== statusFilter) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Social Media & GBP Updates</h1>
          <p className="mt-1 text-xs text-slate-600">
            Plan, draft, and schedule Google Business Profile posts and local social updates across client accounts.
          </p>
        </div>

        {canWrite && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleSeedTemplates}
              className="h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-blue-600" />
              Starter Post Templates
            </button>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              Schedule Post
            </button>
          </div>
        )}
      </div>

      {/* Honest publishing scope banner */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-700">
        <span className="font-semibold text-slate-900">Content Calendar & Manual Publish Queue:</span>{' '}
        Posts are stored and scheduled in PostgreSQL. External social platform OAuth tokens must be authorized before automated API cross-posting.
      </div>

      {/* Stats */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Total Posts</div>
            <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
              {data.stats.total}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Scheduled Queue</div>
            <div className="mt-1.5 text-2xl font-bold text-blue-700 tabular-nums">
              {data.stats.scheduled}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Published</div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-700 tabular-nums">
              {data.stats.published}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Drafts</div>
            <div className="mt-1.5 text-2xl font-bold text-slate-700 tabular-nums">
              {data.stats.drafts}
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Filter by channel"
          value={platformFilter}
          onChange={(e) => setPlatformFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
        >
          <option value="ALL">All Channels</option>
          <option value="GOOGLE_BUSINESS_PROFILE">Google Business Profile</option>
          <option value="FACEBOOK">Facebook</option>
          <option value="INSTAGRAM">Instagram</option>
          <option value="LINKEDIN">LinkedIn</option>
        </select>

        <select
          aria-label="Filter by post status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
        >
          <option value="ALL">All Statuses</option>
          <option value="SCHEDULED">Scheduled</option>
          <option value="DRAFT">Draft</option>
          <option value="PUBLISHED">Published</option>
        </select>
      </div>

      {/* Post Grid */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
          Loading social calendar...
        </div>
      ) : filteredPosts.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Share2 className="w-7 h-7 text-slate-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-900">No Social Posts Yet</div>
          <p className="text-xs text-slate-600">
            Schedule a Google Business Profile update or load starter local-service post templates.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredPosts.map((post) => (
            <article
              key={post.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold text-blue-700">
                      {PLATFORM_LABELS[post.platform]}
                      {post.businessName ? ` • ${post.businessName}` : ''}
                    </div>
                    <h3 className="mt-0.5 text-sm font-bold text-slate-900">{post.title}</h3>
                  </div>
                  <span
                    className={`text-[11px] font-semibold shrink-0 ${
                      post.status === 'PUBLISHED'
                        ? 'text-emerald-700'
                        : post.status === 'SCHEDULED'
                          ? 'text-blue-700'
                          : 'text-slate-500'
                    }`}
                  >
                    {post.status}
                  </span>
                </div>

                <p className="text-xs text-slate-700 whitespace-pre-line">{post.content}</p>

                {post.hashtags && (
                  <div className="text-[11px] font-medium text-slate-500">{post.hashtags}</div>
                )}
                {post.mediaNote && (
                  <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
                    Media asset: {post.mediaNote}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Calendar className="w-3.5 h-3.5" />
                  {post.status === 'PUBLISHED'
                    ? `Published ${formatDateTime(post.publishedAt)}`
                    : formatDateTime(post.scheduledFor)}
                </div>

                {canWrite && (
                  <div className="flex items-center gap-1.5">
                    {post.status !== 'PUBLISHED' && (
                      <button
                        type="button"
                        onClick={() => handleMarkPublished(post.id)}
                        className="px-2.5 py-1 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50 text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Mark Published
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeletePost(post.id)}
                      aria-label={`Delete post ${post.title}`}
                      className="p-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Create Post Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Schedule Social / GBP Post</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePost} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Channel</label>
                  <select
                    value={form.platform}
                    onChange={(e) =>
                      setForm({ ...form, platform: e.target.value as SocialPlatform })
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="GOOGLE_BUSINESS_PROFILE">Google Business Profile</option>
                    <option value="FACEBOOK">Facebook</option>
                    <option value="INSTAGRAM">Instagram</option>
                    <option value="LINKEDIN">LinkedIn</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client Account
                  </label>
                  <select
                    value={form.businessId}
                    onChange={(e) => setForm({ ...form, businessId: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="">Agency Brand</option>
                    {data?.businesses.map((b) => (
                      <option key={b.id} value={String(b.id)}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Campaign / Post Title
                </label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="e.g., Spring AC Tune-Up Offer"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700">Post Copy</label>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {form.content.length} chars
                  </span>
                </div>
                <textarea
                  rows={4}
                  required
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  placeholder="Write your local offer, seasonal tip, or project spotlight..."
                  className="w-full p-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Hashtags</label>
                  <input
                    type="text"
                    value={form.hashtags}
                    onChange={(e) => setForm({ ...form, hashtags: e.target.value })}
                    placeholder="#LocalHVAC #AustinTX"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Media / Photo Note
                  </label>
                  <input
                    type="text"
                    value={form.mediaNote}
                    onChange={(e) => setForm({ ...form, mediaNote: e.target.value })}
                    placeholder="e.g., Technician photo on jobsite"
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as PostStatus })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  >
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="DRAFT">Draft</option>
                    <option value="PUBLISHED">Published</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Schedule Date & Time
                  </label>
                  <input
                    type="datetime-local"
                    value={form.scheduledDateTime}
                    onChange={(e) => setForm({ ...form, scheduledDateTime: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs text-slate-800"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  {saving ? 'Saving...' : 'Save Post'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

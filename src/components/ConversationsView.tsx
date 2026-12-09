import {
  AlertCircle,
  CheckCircle2,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  Plus,
  Search,
  Send,
  StickyNote,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  getGoogleGmailAccessToken,
  getGoogleGmailProfile,
  signInWithGoogleGmail,
} from '../lib/google-gmail';
import type { OrganizationSummary } from '../types/os';

interface ConversationRow {
  id: number;
  contactId: number | null;
  assignedUserId: number | null;
  channel: string;
  subject: string;
  lastMessagePreview: string;
  unreadCount: number;
  status: 'OPEN' | 'CLOSED';
  lastMessageAt: string;
  isSample: boolean;
  contactName: string | null;
  contactEmail: string | null;
  contactBusiness: string | null;
  assignedName: string | null;
}

interface ThreadMessage {
  id: number;
  conversationId: number;
  senderUserId: number | null;
  senderName: string;
  channel: string;
  direction: 'INBOUND' | 'OUTBOUND' | 'INTERNAL';
  body: string;
  deliveryStatus: string;
  createdAt: string;
}

interface ThreadContact {
  id: number;
  firstName: string;
  lastName: string;
  businessName: string;
  email: string;
  phone: string;
  emailConsent: boolean;
}

interface ChannelStatusInfo {
  connected: boolean;
  provider?: string;
  label: string;
  instructions?: string;
}

interface ContactOption {
  id: number;
  firstName: string;
  lastName: string;
  businessName: string;
  email: string;
  emailConsent?: boolean;
}

interface EmailTemplateOption {
  id: number;
  name: string;
  subject: string;
  body: string;
  category: string;
}

interface ConversationsViewProps {
  activeOrg: OrganizationSummary;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function deliveryLabel(status: string, channel: string): string {
  if (channel === 'INTERNAL_NOTE') return 'Internal Note · Saved locally';
  if (status === 'SENT') return 'Sent via Gmail / provider';
  if (status === 'FAILED') return 'Delivery failed';
  if (status === 'QUEUED') return 'Queued for relay';
  return 'Logged locally (no live email provider)';
}

export function ConversationsView({ activeOrg, onNotify }: ConversationsViewProps) {
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [channelStatus, setChannelStatus] = useState<Record<string, ChannelStatusInfo>>({});
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [templates, setTemplates] = useState<EmailTemplateOption[]>([]);

  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [activeConv, setActiveConv] = useState<ConversationRow | null>(null);
  const [activeContact, setActiveContact] = useState<ThreadContact | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);

  const [replyChannel, setReplyChannel] = useState<'EMAIL' | 'INTERNAL_NOTE'>('EMAIL');
  const [replyBody, setReplyBody] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const [newOpen, setNewOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newForm, setNewForm] = useState({
    contactId: '',
    channel: 'EMAIL' as 'EMAIL' | 'INTERNAL_NOTE',
    subject: '',
    body: '',
  });
  const [gmailEmail, setGmailEmail] = useState<string | null>(
    () => getGoogleGmailProfile()?.email ?? null,
  );
  const [connectingGmail, setConnectingGmail] = useState(false);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (channelFilter) params.set('channel', channelFilter);
      if (statusFilter) params.set('status', statusFilter);

      const gmailToken = getGoogleGmailAccessToken();
      const [convRes, contactRes, campRes] = await Promise.all([
        apiRequest<{
          conversations: ConversationRow[];
          channelStatus: Record<string, ChannelStatusInfo>;
        }>(`/api/conversations?${params.toString()}`, {
          headers: gmailToken ? { 'x-gmail-access-token': gmailToken } : undefined,
        }),
        apiRequest<{ contacts: ContactOption[] }>('/api/contacts?limit=100'),
        apiRequest<{ templates: EmailTemplateOption[] }>('/api/campaigns').catch(() => ({
          templates: [],
        })),
      ]);

      setConversations(convRes.conversations);
      setChannelStatus(convRes.channelStatus);
      setContacts(contactRes.contacts);
      setTemplates(campRes.templates || []);

      if (convRes.conversations.length > 0) {
        setSelectedId((prev) => {
          if (prev && convRes.conversations.some((c) => c.id === prev)) return prev;
          return convRes.conversations[0].id;
        });
      } else {
        setSelectedId(null);
        setActiveConv(null);
        setActiveContact(null);
        setMessages([]);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load conversations.', 'error');
    } finally {
      setLoading(false);
    }
  }, [activeOrg.id, q, channelFilter, statusFilter, onNotify]);

  useEffect(() => {
    loadInbox();
  }, [loadInbox]);

  const loadThread = useCallback(
    async (convId: number) => {
      setThreadLoading(true);
      try {
        const res = await apiRequest<{
          conversation: ConversationRow;
          contact: ThreadContact | null;
          messages: ThreadMessage[];
        }>(`/api/conversations/${convId}`);
        setActiveConv(res.conversation);
        setActiveContact(res.contact);
        setMessages(res.messages);
        if (res.contact && !res.contact.emailConsent) {
          setReplyChannel('INTERNAL_NOTE');
        } else if (res.conversation.channel === 'INTERNAL_NOTE') {
          setReplyChannel('INTERNAL_NOTE');
        } else {
          setReplyChannel('EMAIL');
        }
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)),
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Could not load message thread.', 'error');
      } finally {
        setThreadLoading(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    if (selectedId) {
      loadThread(selectedId);
    }
  }, [selectedId, loadThread]);

  async function handleConnectGmail() {
    setConnectingGmail(true);
    try {
      const { user: gUser } = await signInWithGoogleGmail();
      setGmailEmail(gUser.email || 'Google');
      await apiRequest('/api/integrations/email_smtp', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'verify',
          config: { connectedEmail: gUser.email || '' },
        }),
      }).catch(() => undefined);
      onNotify(`Connected Gmail (${gUser.email || 'Google'}) for inbox replies.`);
      await loadInbox();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Gmail sign-in failed.', 'error');
    } finally {
      setConnectingGmail(false);
    }
  }

  async function handleSendReply(e: FormEvent) {
    e.preventDefault();
    if (!selectedId || !replyBody.trim()) return;
    setSendingReply(true);
    try {
      const gmailToken = getGoogleGmailAccessToken();
      const res = await apiRequest<{ dispatchNote?: string }>(
        `/api/conversations/${selectedId}/messages`,
        {
          method: 'POST',
          headers: gmailToken ? { 'x-gmail-access-token': gmailToken } : undefined,
          body: JSON.stringify({
            channel: replyChannel,
            body: replyBody.trim(),
          }),
        },
      );
      setReplyBody('');
      onNotify(
        res.dispatchNote ||
          (replyChannel === 'INTERNAL_NOTE'
            ? 'Saved internal note to thread.'
            : 'Message logged to conversation.'),
      );
      await loadThread(selectedId);
      await loadInbox();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to send message.', 'error');
    } finally {
      setSendingReply(false);
    }
  }

  async function handleToggleStatus() {
    if (!activeConv) return;
    const nextStatus = activeConv.status === 'OPEN' ? 'CLOSED' : 'OPEN';
    try {
      await apiRequest(`/api/conversations/${activeConv.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      onNotify(`Conversation marked ${nextStatus.toLowerCase()}.`);
      await loadThread(activeConv.id);
      await loadInbox();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update thread status.', 'error');
    }
  }

  async function handleCreateThread(e: FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const gmailToken = getGoogleGmailAccessToken();
      const res = await apiRequest<{ conversation: ConversationRow; dispatchNote?: string }>(
        '/api/conversations',
        {
          method: 'POST',
          headers: gmailToken ? { 'x-gmail-access-token': gmailToken } : undefined,
          body: JSON.stringify({
            contactId: newForm.contactId ? Number(newForm.contactId) : null,
            channel: newForm.channel,
            subject: newForm.subject,
            body: newForm.body,
          }),
        },
      );
      onNotify(res.dispatchNote || 'Started new conversation thread.');
      setNewOpen(false);
      setNewForm({ contactId: '', channel: 'EMAIL', subject: '', body: '' });
      await loadInbox();
      setSelectedId(res.conversation.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not start thread.', 'error');
    } finally {
      setCreating(false);
    }
  }

  function applyTemplate(templateId: string) {
    const tpl = templates.find((t) => String(t.id) === templateId);
    if (!tpl) return;
    const firstName = activeContact?.firstName || 'there';
    const businessName = activeContact?.businessName || 'your team';
    const rendered = tpl.body
      .replaceAll('{{first_name}}', firstName)
      .replaceAll('{{business_name}}', businessName);
    setReplyBody(rendered);
  }

  const emailInfo = channelStatus['EMAIL'];
  const disconnectedChannels = [
    { key: 'SMS', label: 'SMS', info: channelStatus['SMS'] },
    { key: 'WHATSAPP', label: 'WhatsApp', info: channelStatus['WHATSAPP'] },
    { key: 'PHONE', label: 'Phone', info: channelStatus['PHONE'] },
    { key: 'WEB_CHAT', label: 'Web Chat', info: channelStatus['WEB_CHAT'] },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Conversations Inbox</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Centralized prospect email threads and internal agency notes with honest provider status.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNewOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 self-start"
        >
          <Plus className="w-4 h-4" />
          New Thread
        </button>
      </div>

      {/* Honest Channel Status Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="inline-flex items-center gap-1.5 text-slate-800 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              Internal Notes · Ready (Local)
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <Mail
                className={`w-3.5 h-3.5 ${
                  emailInfo?.connected ? 'text-emerald-600' : 'text-amber-600'
                }`}
              />
              Email · {emailInfo?.label ?? 'Checking provider...'}
            </span>
            {!gmailEmail && emailInfo?.provider !== 'SMTP' && emailInfo?.provider !== 'MAILPIT' && (
              <button
                type="button"
                onClick={handleConnectGmail}
                disabled={connectingGmail}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-800"
              >
                {connectingGmail ? 'Connecting...' : 'Sign in with Gmail'}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-500">
            {disconnectedChannels.map((ch) => (
              <span
                key={ch.key}
                title={ch.info?.instructions || 'Not connected'}
                className="inline-flex items-center gap-1"
              >
                <Phone className="w-3 h-3 text-slate-400" />
                {ch.label}: Not Connected
              </span>
            ))}
          </div>
        </div>
        {emailInfo && !emailInfo.connected && emailInfo.instructions && (
          <p className="text-xs text-slate-500 mt-2 pt-2 border-t border-slate-100">
            {emailInfo.instructions} Outbound replies logged here stay cleanly marked as local logs
            without fabricating external delivery.
          </p>
        )}
      </div>

      {/* Split-Pane Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Thread List */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[680px]">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search subjects or previews..."
                className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Filter by channel"
                value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="">All channels</option>
                <option value="EMAIL">Email</option>
                <option value="INTERNAL_NOTE">Internal Note</option>
              </select>
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="">All statuses</option>
                <option value="OPEN">Open</option>
                <option value="CLOSED">Closed</option>
              </select>
            </div>
          </div>

          <div className="divide-y divide-slate-100 overflow-y-auto flex-1">
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading inbox...</div>
            ) : conversations.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <MessageSquare className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-800">No conversation threads yet</p>
                <p className="text-xs text-slate-500">
                  Start an outreach thread or log internal prospect notes to keep team context
                  together.
                </p>
              </div>
            ) : (
              conversations.map((conv) => {
                const isSelected = conv.id === selectedId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => setSelectedId(conv.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {conv.subject}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                        {formatDateTime(conv.lastMessageAt)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1 truncate">
                      {conv.lastMessagePreview || 'No messages yet'}
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-2 text-[11px] text-slate-500">
                      <span className="truncate">
                        {conv.contactName || 'Unlinked thread'}
                        {conv.contactBusiness ? ` · ${conv.contactBusiness}` : ''}
                        {' · '}
                        {conv.channel === 'INTERNAL_NOTE' ? 'Internal Note' : 'Email'}
                        {' · '}
                        {conv.status === 'OPEN' ? 'Open' : 'Closed'}
                      </span>
                      {conv.unreadCount > 0 && (
                        <span className="font-mono tabular-nums font-semibold text-blue-700 shrink-0">
                          {conv.unreadCount} unread
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Active Thread Detail & Composer */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[540px] max-h-[680px]">
          {!selectedId || !activeConv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center">
              <MessageSquare className="w-8 h-8 text-slate-300 mb-2" />
              <div className="text-sm font-medium text-slate-800">Select a conversation</div>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Choose a thread on the left to review history, or click New Thread to start
                communicating with a prospect.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 truncate">
                    {activeConv.subject}
                  </h2>
                  <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                    <span>
                      {activeContact
                        ? `${activeContact.firstName} ${activeContact.lastName}`.trim()
                        : 'No linked contact'}
                    </span>
                    {activeContact?.businessName && <span>· {activeContact.businessName}</span>}
                    {activeContact?.email && <span>· {activeContact.email}</span>}
                    {activeConv.assignedName && <span>· Owner: {activeConv.assignedName}</span>}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleToggleStatus}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0 self-start sm:self-auto"
                >
                  {activeConv.status === 'OPEN' ? 'Mark Closed' : 'Reopen Thread'}
                </button>
              </div>

              {activeContact && !activeContact.emailConsent && (
                <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
                  Email consent is disabled or unsubscribed for this contact. Only Internal Notes
                  are permitted.
                </div>
              )}

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-50/50">
                {threadLoading ? (
                  <div className="text-sm text-slate-500 py-6 text-center">Loading messages...</div>
                ) : messages.length === 0 ? (
                  <div className="text-xs text-slate-500 py-6 text-center">
                    No messages logged in this thread yet.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isInternal =
                      msg.direction === 'INTERNAL' || msg.channel === 'INTERNAL_NOTE';
                    return (
                      <div
                        key={msg.id}
                        className={`rounded-xl border p-3.5 text-sm ${
                          isInternal
                            ? 'bg-amber-50/70 border-amber-200'
                            : msg.direction === 'INBOUND'
                              ? 'bg-white border-slate-200'
                              : 'bg-blue-50/50 border-blue-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1.5">
                          <span className="font-medium text-slate-800 inline-flex items-center gap-1.5">
                            {isInternal ? (
                              <StickyNote className="w-3.5 h-3.5 text-amber-700" />
                            ) : (
                              <Mail className="w-3.5 h-3.5 text-blue-600" />
                            )}
                            {msg.senderName}
                            <span className="font-normal text-slate-500">
                              · {deliveryLabel(msg.deliveryStatus, msg.channel)}
                            </span>
                          </span>
                          <span className="font-mono tabular-nums">
                            {formatDateTime(msg.createdAt)}
                          </span>
                        </div>
                        <div className="text-slate-800 whitespace-pre-wrap leading-relaxed text-[13px]">
                          {msg.body}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Composer */}
              <form
                onSubmit={handleSendReply}
                className="p-4 border-t border-slate-200 bg-white space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                    <button
                      type="button"
                      disabled={Boolean(activeContact && !activeContact.emailConsent)}
                      onClick={() => setReplyChannel('EMAIL')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors disabled:opacity-50 ${
                        replyChannel === 'EMAIL'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Email Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyChannel('INTERNAL_NOTE')}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                        replyChannel === 'INTERNAL_NOTE'
                          ? 'bg-amber-100 text-amber-950 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Internal Note
                    </button>
                  </div>

                  {templates.length > 0 && (
                    <select
                      aria-label="Insert email template"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) applyTemplate(e.target.value);
                        e.target.value = '';
                      }}
                      className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-700"
                    >
                      <option value="">Insert template...</option>
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <textarea
                  rows={3}
                  required
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder={
                    replyChannel === 'INTERNAL_NOTE'
                      ? 'Add an internal agency note (visible to team only)...'
                      : 'Write your email follow-up...'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
                />

                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                    {replyChannel === 'INTERNAL_NOTE' ? (
                      <>
                        <Lock className="w-3 h-3" /> Private to agency team
                      </>
                    ) : emailInfo?.connected ? (
                      `Queued via ${emailInfo.label}`
                    ) : (
                      'Saved locally in thread until SMTP / Mailpit is connected'
                    )}
                  </span>
                  <button
                    type="submit"
                    disabled={sendingReply || !replyBody.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingReply
                      ? 'Saving...'
                      : replyChannel === 'INTERNAL_NOTE'
                        ? 'Save Internal Note'
                        : 'Log / Send Reply'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {/* New Conversation Modal */}
      {newOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">New Conversation Thread</h2>
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateThread} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contact (Optional)
                  </label>
                  <select
                    value={newForm.contactId}
                    onChange={(e) => setNewForm((f) => ({ ...f, contactId: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">Unlinked thread</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.firstName} {c.lastName}
                        {c.businessName ? ` (${c.businessName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Channel</label>
                  <select
                    value={newForm.channel}
                    onChange={(e) =>
                      setNewForm((f) => ({
                        ...f,
                        channel: e.target.value as 'EMAIL' | 'INTERNAL_NOTE',
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="EMAIL">Email Thread</option>
                    <option value="INTERNAL_NOTE">Internal Note</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                <input
                  type="text"
                  required
                  value={newForm.subject}
                  onChange={(e) => setNewForm((f) => ({ ...f, subject: e.target.value }))}
                  placeholder="e.g., Google Business Profile audit follow-up"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Message</label>
                <textarea
                  rows={4}
                  required
                  value={newForm.body}
                  onChange={(e) => setNewForm((f) => ({ ...f, body: e.target.value }))}
                  placeholder="Write initial message or team notes..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Create Thread'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

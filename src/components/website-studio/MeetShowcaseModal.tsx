import {
  Calendar,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  LogOut,
  Video,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../lib/api';
import {
  createGoogleCalendarEvent,
  getGoogleCalendarAccessToken,
} from '../../lib/google-calendar';
import {
  type GoogleMeetProfile,
  type GoogleMeetSpace,
  buildClientShowcaseInvite,
  createGoogleMeetSpace,
  disconnectGoogleMeet,
  getGoogleMeetAccessToken,
  getGoogleMeetProfile,
  signInWithGoogleMeet,
} from '../../lib/google-meet';

export interface ShowcaseWebsiteOption {
  id: number;
  name: string;
  slug: string;
  industry: string;
  status: string;
  pagesCount?: number;
  businessId?: number | null;
}

interface ContactOption {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  businessName: string;
  businessId: number | null;
}

interface MeetShowcaseModalProps {
  open: boolean;
  orgSlug: string;
  agencyName: string;
  websites: ShowcaseWebsiteOption[];
  initialWebsiteId?: number | null;
  initialBusinessName?: string;
  initialHighlights?: string[];
  defaultMode?: 'instant' | 'scheduled';
  onClose: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  onBooked?: () => void;
}

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MeetShowcaseModal({
  open,
  orgSlug,
  agencyName,
  websites,
  initialWebsiteId = null,
  initialBusinessName = '',
  initialHighlights,
  defaultMode = 'instant',
  onClose,
  onNotify,
  onBooked,
}: MeetShowcaseModalProps) {
  const [meetProfile, setMeetProfile] = useState<GoogleMeetProfile | null>(() =>
    getGoogleMeetProfile(),
  );
  const [connecting, setConnecting] = useState(false);

  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [mode, setMode] = useState<'instant' | 'scheduled'>(defaultMode);
  const [selectedWebsiteId, setSelectedWebsiteId] = useState<string>('');
  const [selectedContactId, setSelectedContactId] = useState<string>('');
  const [customClientName, setCustomClientName] = useState('');
  const [accessType, setAccessType] = useState<'OPEN' | 'TRUSTED'>('OPEN');
  const [startsAt, setStartsAt] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 2 * 60 * 60 * 1000)),
  );
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [syncGoogleCalendar, setSyncGoogleCalendar] = useState(true);
  const [agendaText, setAgendaText] = useState('');

  const [creating, setCreating] = useState(false);
  const [createdSpace, setCreatedSpace] = useState<GoogleMeetSpace | null>(null);
  const [savedAppointment, setSavedAppointment] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMeetProfile(getGoogleMeetProfile());
    setMode(defaultMode);
    setCreatedSpace(null);
    setSavedAppointment(false);

    const defaultSite =
      (initialWebsiteId ? websites.find((w) => w.id === initialWebsiteId) : undefined) ||
      websites[0];
    setSelectedWebsiteId(defaultSite ? String(defaultSite.id) : '');

    if (initialHighlights && initialHighlights.length > 0) {
      setAgendaText(initialHighlights.join('\n'));
    } else if (defaultSite) {
      setAgendaText(
        [
          `Live walkthrough of ${defaultSite.name} (${defaultSite.industry})`,
          `${defaultSite.pagesCount || 'Multi-page'} responsive architecture, copy, and mobile layout`,
          'Lead quote form routing directly into CRM & Calendar',
          'SEO metadata, LocalBusiness schema & launch checklist',
        ].join('\n'),
      );
    } else {
      setAgendaText(
        [
          'Review completed agency deliverables and live metrics',
          'Walk through generated website pages & conversion forms',
          'Confirm launch next steps',
        ].join('\n'),
      );
    }

    setCustomClientName(initialBusinessName || '');

    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    setStartsAt(toLocalDateTimeInput(d));

    apiRequest<{ contacts: ContactOption[] }>('/api/contacts?limit=100')
      .then((res) => {
        setContacts(res.contacts || []);
        if (defaultSite?.businessId) {
          const matched = (res.contacts || []).find((c) => c.businessId === defaultSite.businessId);
          if (matched) setSelectedContactId(String(matched.id));
        }
      })
      .catch(() => {
        // non-fatal if contacts fail to load
      });
  }, [open, initialWebsiteId, initialBusinessName, initialHighlights, defaultMode, websites]);

  const selectedWebsite = useMemo(
    () => websites.find((w) => String(w.id) === selectedWebsiteId) || null,
    [websites, selectedWebsiteId],
  );

  const selectedContact = useMemo(
    () => contacts.find((c) => String(c.id) === selectedContactId) || null,
    [contacts, selectedContactId],
  );

  const websiteLiveUrl = useMemo(() => {
    if (!selectedWebsite || typeof window === 'undefined') return '';
    return `${window.location.origin}/site/${orgSlug}/${selectedWebsite.slug}`;
  }, [selectedWebsite, orgSlug]);

  const effectiveClientName = useMemo(() => {
    if (selectedContact) {
      return `${selectedContact.firstName} ${selectedContact.lastName}`.trim();
    }
    return customClientName.trim() || 'Client';
  }, [selectedContact, customClientName]);

  const effectiveBusinessName = useMemo(() => {
    if (selectedWebsite) return selectedWebsite.name;
    if (selectedContact?.businessName) return selectedContact.businessName;
    return customClientName.trim() || agencyName;
  }, [selectedWebsite, selectedContact, customClientName, agencyName]);

  const invitePreview = useMemo(() => {
    if (!createdSpace) return '';
    const highlights = agendaText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    return buildClientShowcaseInvite({
      clientName: effectiveClientName,
      agencyName,
      businessName: effectiveBusinessName,
      meetUrl: createdSpace.meetingUri,
      websiteUrl: websiteLiveUrl || undefined,
      scheduledLabel:
        mode === 'scheduled' ? new Date(startsAt).toLocaleString('en-US') : undefined,
      highlights,
    });
  }, [
    createdSpace,
    agendaText,
    effectiveClientName,
    agencyName,
    effectiveBusinessName,
    websiteLiveUrl,
    mode,
    startsAt,
  ]);

  if (!open) return null;

  async function handleConnectMeet() {
    setConnecting(true);
    try {
      const { user } = await signInWithGoogleMeet({ includeCalendar: true });
      setMeetProfile({
        email: user.email,
        displayName: user.displayName,
        photoURL: user.photoURL,
      });
      onNotify(`Connected Google Meet as ${user.email}.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Google Meet authorization was cancelled.',
        'error',
      );
    } finally {
      setConnecting(false);
    }
  }

  function handleDisconnectMeet() {
    disconnectGoogleMeet();
    setMeetProfile(null);
    onNotify('Disconnected Google Meet.');
  }

  async function handleCreateMeet(e: FormEvent) {
    e.preventDefault();
    const token = getGoogleMeetAccessToken();
    if (!token) {
      onNotify('Please sign in with Google Meet first.', 'error');
      return;
    }

    setCreating(true);
    try {
      const space = await createGoogleMeetSpace(token, { accessType });
      setCreatedSpace(space);

      if (mode === 'scheduled') {
        const startsAtIso = new Date(startsAt).toISOString();
        const endsAtIso = new Date(
          new Date(startsAt).getTime() + Number(durationMinutes) * 60_000,
        ).toISOString();

        const title = selectedWebsite
          ? `Website Showcase: ${selectedWebsite.name}`
          : `Client Review Call: ${effectiveBusinessName}`;

        await apiRequest('/api/calendar/appointments', {
          method: 'POST',
          body: JSON.stringify({
            title,
            appointmentType: 'Website Showcase Call',
            startsAt: startsAtIso,
            durationMinutes: Number(durationMinutes),
            contactId: selectedContact ? selectedContact.id : null,
            notes: [agendaText.trim(), websiteLiveUrl ? `Website: ${websiteLiveUrl}` : '']
              .filter(Boolean)
              .join('\n\n'),
            meetingUrl: space.meetingUri,
            createFollowUpTask: true,
          }),
        });
        setSavedAppointment(true);
        onBooked?.();

        if (syncGoogleCalendar) {
          const calendarToken = getGoogleCalendarAccessToken() || token;
          try {
            await createGoogleCalendarEvent(calendarToken, {
              title,
              description: [
                agendaText.trim(),
                websiteLiveUrl ? `Website Preview: ${websiteLiveUrl}` : '',
              ]
                .filter(Boolean)
                .join('\n\n'),
              startsAt: startsAtIso,
              endsAt: endsAtIso,
              meetingUri: space.meetingUri,
              attendees: selectedContact?.email ? [selectedContact.email] : undefined,
            });
            onNotify('Created Google Meet room and scheduled Calendar walkthrough!', 'success');
          } catch (calErr) {
            onNotify(
              `Google Meet room created and booked in OS Calendar (Google Calendar push skipped: ${calErr instanceof Error ? calErr.message : 'permission needed'}).`,
            );
          }
        } else {
          onNotify('Created Google Meet room and booked walkthrough in Calendar!', 'success');
        }
      } else {
        onNotify('Google Meet video room created and ready to present!', 'success');
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not create Google Meet room.',
        'error',
      );
    } finally {
      setCreating(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`${label} copied to clipboard.`, 'success');
    } catch {
      onNotify(`Copy failed — copy the ${label.toLowerCase()} directly from the field.`, 'error');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <Video className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                Google Meet Client Showcase
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Launch a live video call to walk a customer through their website & deliverables.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Meet Showcase"
            className="text-slate-400 hover:text-slate-700 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* Google Meet Connection Bar */}
          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900">
                Google Meet Account
              </div>
              <div className="text-[11px] text-slate-600 truncate">
                {meetProfile ? `Connected as ${meetProfile.email}` : 'Connect your Google account to create live Meet links'}
              </div>
            </div>

            {meetProfile ? (
              <button
                type="button"
                onClick={handleDisconnectMeet}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-red-50 text-xs font-medium text-slate-700 hover:text-red-700 inline-flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Disconnect</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnectMeet}
                disabled={connecting}
                className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 shadow-2xs inline-flex items-center gap-2 disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>{connecting ? 'Connecting...' : 'Sign in with Google'}</span>
              </button>
            )}
          </div>

          {createdSpace ? (
            /* Live Created Meet Call & Presentation Launcher */
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/70 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    <span>
                      {savedAppointment
                        ? 'Google Meet Room Created & Booked in Calendar'
                        : 'Google Meet Room Ready'}
                    </span>
                  </div>
                  {createdSpace.meetingCode && (
                    <span className="text-[11px] font-mono text-emerald-800">
                      Code: {createdSpace.meetingCode}
                    </span>
                  )}
                </div>

                <div className="p-2.5 bg-white border border-emerald-200 rounded-lg flex items-center justify-between gap-2">
                  <span className="text-xs font-mono text-slate-800 truncate">
                    {createdSpace.meetingUri}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(createdSpace.meetingUri, 'Meet link')}
                    className="h-7 px-2.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={createdSpace.meetingUri}
                    target="_blank"
                    rel="noreferrer"
                    className="h-9 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Video className="w-3.5 h-3.5" />
                    <span>Join Google Meet Call</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>

                  {selectedWebsite && (
                    <a
                      href={websiteLiveUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Globe className="w-3.5 h-3.5 text-blue-600" />
                      <span>
                        Open {selectedWebsite.status === 'PUBLISHED' ? 'Live' : 'Preview'} Website Tab
                      </span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                {selectedWebsite && selectedWebsite.status !== 'PUBLISHED' && (
                  <p className="text-[11px] text-amber-800">
                    Tip: This website is currently in DRAFT status — publish it or share your Studio Editor browser tab during the call.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-800">
                    Customer Invite Message (with Meet + Showcase Links)
                  </label>
                  <button
                    type="button"
                    onClick={() => copyText(invitePreview, 'Customer invite message')}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Invite
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={8}
                  value={invitePreview}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 font-mono"
                />
              </div>

              <div className="flex justify-between items-center pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreatedSpace(null)}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Create Another Meet Room
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            /* Configuration & Explicit Confirmation Form */
            <form onSubmit={handleCreateMeet} className="space-y-3.5">
              {/* Instant vs Scheduled Mode */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setMode('instant')}
                  className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-colors ${
                    mode === 'instant'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Instant Video Call
                </button>
                <button
                  type="button"
                  onClick={() => setMode('scheduled')}
                  className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 ${
                    mode === 'scheduled'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5" />
                  Schedule Walkthrough
                </button>
              </div>

              {websites.length > 0 && (
                <div>
                  <label
                    htmlFor="meet-website-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Website to Showcase
                  </label>
                  <select
                    id="meet-website-select"
                    value={selectedWebsiteId}
                    onChange={(e) => setSelectedWebsiteId(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-900"
                  >
                    <option value="">General Deliverables Review (No Specific Site)</option>
                    {websites.map((w) => (
                      <option key={w.id} value={String(w.id)}>
                        {w.name} ({w.industry} · {w.status})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="meet-contact-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Customer Contact (CRM)
                  </label>
                  <select
                    id="meet-contact-select"
                    value={selectedContactId}
                    onChange={(e) => setSelectedContactId(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-900"
                  >
                    <option value="">Custom / Select later</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.firstName} {c.lastName}
                        {c.businessName ? ` (${c.businessName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="meet-access-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Room Entry Access
                  </label>
                  <select
                    id="meet-access-select"
                    value={accessType}
                    onChange={(e) => setAccessType(e.target.value as 'OPEN' | 'TRUSTED')}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white text-slate-900"
                  >
                    <option value="OPEN">Open — Anyone with link can join</option>
                    <option value="TRUSTED">Trusted — Host admits guests</option>
                  </select>
                </div>
              </div>

              {!selectedContactId && (
                <div>
                  <label
                    htmlFor="meet-client-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Client / Business Name
                  </label>
                  <input
                    id="meet-client-name"
                    type="text"
                    value={customClientName}
                    onChange={(e) => setCustomClientName(e.target.value)}
                    placeholder="e.g., Apex Roofing Co."
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
              )}

              {mode === 'scheduled' && (
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="meet-start-time"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Walkthrough Date & Time
                      </label>
                      <input
                        id="meet-start-time"
                        type="datetime-local"
                        required
                        value={startsAt}
                        onChange={(e) => setStartsAt(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="meet-duration"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Duration
                      </label>
                      <select
                        id="meet-duration"
                        value={durationMinutes}
                        onChange={(e) => setDurationMinutes(Number(e.target.value))}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value={15}>15 minutes</option>
                        <option value={30}>30 minutes</option>
                        <option value={45}>45 minutes</option>
                        <option value={60}>60 minutes</option>
                      </select>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncGoogleCalendar}
                      onChange={(e) => setSyncGoogleCalendar(e.target.checked)}
                      className="rounded text-blue-600"
                    />
                    <span>
                      Also add to Google Calendar{selectedContact?.email ? ` & invite ${selectedContact.email}` : ''}
                    </span>
                  </label>
                </div>
              )}

              <div>
                <label
                  htmlFor="meet-agenda"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  What You Built / Walkthrough Agenda
                </label>
                <textarea
                  id="meet-agenda"
                  rows={4}
                  value={agendaText}
                  onChange={(e) => setAgendaText(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-3.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || !meetProfile}
                  className="h-9 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>
                    {creating
                      ? 'Creating Meet Room...'
                      : mode === 'scheduled'
                        ? 'Create Meet & Book Call'
                        : 'Create Google Meet Room'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

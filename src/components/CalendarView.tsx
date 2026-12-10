import {
  AlertTriangle,
  Bell,
  Calendar as CalendarIcon,
  CalendarCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Info,
  LogOut,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../lib/api';
import {
  type GoogleCalendarEvent,
  type GoogleCalendarProfile,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  disconnectGoogleCalendar,
  fetchGoogleCalendarEvents,
  getGoogleCalendarAccessToken,
  getGoogleCalendarProfile,
  signInWithGoogleCalendar,
} from '../lib/google-calendar';
import {
  createGoogleMeetSpace,
  extractMeetUrlFromText,
  getGoogleMeetAccessToken,
  sanitizeMeetingUrl,
} from '../lib/google-meet';
import type { OrganizationSummary, TeamMember } from '../types/os';
import { PageHeader, SegmentedControl, SkeletonRows, StatusIndicator } from './ui/Primitives';
import { MeetShowcaseModal, type ShowcaseWebsiteOption } from './website-studio/MeetShowcaseModal';

interface AppointmentRow {
  id: number;
  contactId: number | null;
  hostUserId: number | null;
  title: string;
  appointmentType: string;
  startsAt: string;
  endsAt: string;
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
  notes: string;
  meetingUrl?: string;
  reminderMinutes: number;
  followUpReminderAt: string | null;
  contactName: string | null;
  hostName: string | null;
}

interface CalendarSettings {
  workingStartHour: number;
  workingEndHour: number;
  bufferMinutes: number;
  maxBookingsPerDay: number;
  workingDays: number[];
}

interface ProspectFollowUp {
  id: number;
  name: string;
  followUpAt: string;
  outreachStatus: string;
}

interface ContactOption {
  id: number;
  firstName: string;
  lastName: string;
  businessName: string;
}

interface CalendarViewProps {
  activeOrg: OrganizationSummary;
  activeRole: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatTimeRange(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  return `${s.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} – ${e.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

export function CalendarView({ activeOrg, activeRole, onNotify }: CalendarViewProps) {
  const [viewMode, setViewMode] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [cursorDate, setCursorDate] = useState<Date>(() => startOfDay(new Date()));
  const [loading, setLoading] = useState(true);

  const [appointments, setAppointments] = useState<AppointmentRow[]>([]);
  const [settings, setSettings] = useState<CalendarSettings>({
    workingStartHour: 9,
    workingEndHour: 17,
    bufferMinutes: 15,
    maxBookingsPerDay: 8,
    workingDays: [1, 2, 3, 4, 5],
  });
  const [prospectFollowUps, setProspectFollowUps] = useState<ProspectFollowUp[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [studioWebsites, setStudioWebsites] = useState<ShowcaseWebsiteOption[]>([]);
  const [meetShowcaseOpen, setMeetShowcaseOpen] = useState(false);

  // Google Calendar Integration State
  const [googleProfile, setGoogleProfile] = useState<GoogleCalendarProfile | null>(() =>
    getGoogleCalendarProfile(),
  );
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEvent[]>([]);
  const [showGoogleEvents, setShowGoogleEvents] = useState(true);
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [selectedGoogleEvent, setSelectedGoogleEvent] = useState<GoogleCalendarEvent | null>(null);
  const [confirmDeleteGoogleEvent, setConfirmDeleteGoogleEvent] = useState<GoogleCalendarEvent | null>(
    null,
  );
  const [deletingGoogleEvent, setDeletingGoogleEvent] = useState(false);
  const [syncingApptId, setSyncingApptId] = useState<number | null>(null);

  const [bookOpen, setBookOpen] = useState(false);
  const [booking, setBooking] = useState(false);
  const [bookForm, setBookForm] = useState({
    title: '',
    appointmentType: 'GBP Discovery Call',
    startsAt: toLocalDateTimeInput(new Date(Date.now() + 2 * 60 * 60 * 1000)),
    durationMinutes: 30,
    contactId: '',
    hostUserId: '',
    notes: '',
    meetingUrl: '',
    addGoogleMeet: true,
    reminderMinutes: 30,
    createFollowUpTask: true,
    syncToGoogle: true,
  });

  const [selectedAppt, setSelectedAppt] = useState<AppointmentRow | null>(null);
  const [editForm, setEditForm] = useState({
    title: '',
    appointmentType: '',
    startsAt: '',
    durationMinutes: 30,
    status: 'SCHEDULED' as AppointmentRow['status'],
    notes: '',
    meetingUrl: '',
  });

  const [rulesOpen, setRulesOpen] = useState(false);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesForm, setRulesForm] = useState<CalendarSettings>(settings);

  const canEditRules = ['OWNER', 'ADMIN', 'MANAGER'].includes(activeRole);

  const loadCalendar = useCallback(async () => {
    setLoading(true);
    try {
      const [calRes, contactRes, teamRes, studioRes] = await Promise.all([
        apiRequest<{
          appointments: AppointmentRow[];
          settings: CalendarSettings;
          prospectFollowUps: ProspectFollowUp[];
        }>('/api/calendar'),
        apiRequest<{ contacts: ContactOption[] }>('/api/contacts?limit=100'),
        apiRequest<{ members: TeamMember[] }>('/api/organizations/current/team'),
        apiRequest<{
          websites: Array<{
            id: number;
            name: string;
            slug: string;
            industry: string;
            status: string;
            businessId?: number | null;
            pages?: unknown[];
          }>;
        }>('/api/sites/studio').catch(() => ({ websites: [] })),
      ]);
      setAppointments(calRes.appointments);
      setSettings(calRes.settings);
      setRulesForm(calRes.settings);
      setProspectFollowUps(calRes.prospectFollowUps);
      setContacts(contactRes.contacts);
      setMembers(teamRes.members);
      setStudioWebsites(
        (studioRes.websites || []).map((w) => ({
          id: w.id,
          name: w.name,
          slug: w.slug,
          industry: w.industry,
          status: w.status,
          pagesCount: w.pages?.length,
          businessId: w.businessId,
        })),
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load calendar.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  // Load Google Calendar Events
  const loadGoogleEvents = useCallback(async () => {
    const token = getGoogleCalendarAccessToken();
    if (!token) return;

    setSyncingGoogle(true);
    try {
      // Fetch 30 days before and 60 days after cursor date
      const timeMin = new Date(cursorDate.getTime() - 30 * 86_400_000).toISOString();
      const timeMax = new Date(cursorDate.getTime() + 60 * 86_400_000).toISOString();
      const events = await fetchGoogleCalendarEvents(token, timeMin, timeMax);
      setGoogleEvents(events);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch Google Calendar events.';
      onNotify(msg, 'error');
      setGoogleProfile(getGoogleCalendarProfile());
    } finally {
      setSyncingGoogle(false);
    }
  }, [cursorDate, onNotify]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  useEffect(() => {
    if (getGoogleCalendarAccessToken()) {
      loadGoogleEvents();
    }
  }, [loadGoogleEvents]);

  // Handle Google Sign-In
  async function handleGoogleSignIn() {
    setSyncingGoogle(true);
    try {
      const { user, accessToken } = await signInWithGoogleCalendar();
      setGoogleProfile({
        email: user.email,
        displayName: user.displayName,
        photoURL: user.photoURL,
      });

      const timeMin = new Date(cursorDate.getTime() - 30 * 86_400_000).toISOString();
      const timeMax = new Date(cursorDate.getTime() + 60 * 86_400_000).toISOString();
      const events = await fetchGoogleCalendarEvents(accessToken, timeMin, timeMax);
      setGoogleEvents(events);
      onNotify(
        `Signed in as ${user.email}. Google Calendar synced (${events.length} events loaded).`,
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.';
      onNotify(msg, 'error');
    } finally {
      setSyncingGoogle(false);
    }
  }

  function handleGoogleDisconnect() {
    disconnectGoogleCalendar();
    setGoogleProfile(null);
    setGoogleEvents([]);
    onNotify('Disconnected Google Calendar.');
  }

  // Sync a local appointment to Google Calendar
  async function handleSyncLocalToGoogle(appt: AppointmentRow) {
    const token = getGoogleCalendarAccessToken();
    if (!token) {
      onNotify('Please sign in with Google Calendar first.', 'error');
      return;
    }

    setSyncingApptId(appt.id);
    try {
      await createGoogleCalendarEvent(token, {
        title: appt.title,
        description: `LocalGrowth OS Appointment (${appt.appointmentType})${appt.contactName ? ` with ${appt.contactName}` : ''}\n\n${appt.notes || ''}`.trim(),
        startsAt: appt.startsAt,
        endsAt: appt.endsAt,
        meetingUri: appt.meetingUrl || undefined,
      });
      onNotify(`Synced "${appt.title}" to your Google Calendar!`, 'success');
      await loadGoogleEvents();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to sync to Google Calendar.';
      onNotify(msg, 'error');
    } finally {
      setSyncingApptId(null);
    }
  }

  // Delete event from Google Calendar with confirmation
  async function executeDeleteGoogleEvent() {
    if (!confirmDeleteGoogleEvent) return;
    const token = getGoogleCalendarAccessToken();
    if (!token) {
      onNotify('Google authorization expired. Please sign in again.', 'error');
      return;
    }

    setDeletingGoogleEvent(true);
    try {
      await deleteGoogleCalendarEvent(token, confirmDeleteGoogleEvent.id);
      onNotify(`Removed "${confirmDeleteGoogleEvent.summary}" from Google Calendar.`);
      setConfirmDeleteGoogleEvent(null);
      setSelectedGoogleEvent(null);
      await loadGoogleEvents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete Google event.', 'error');
    } finally {
      setDeletingGoogleEvent(false);
    }
  }

  function openBookModal(targetDate?: Date) {
    const d = targetDate ? new Date(targetDate) : new Date(Date.now() + 2 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    setBookForm((f) => ({
      ...f,
      startsAt: toLocalDateTimeInput(d),
      title: '',
      notes: '',
      meetingUrl: '',
      addGoogleMeet: Boolean(getGoogleMeetAccessToken() || getGoogleCalendarAccessToken()),
      syncToGoogle: Boolean(getGoogleCalendarAccessToken()),
    }));
    setBookOpen(true);
  }

  function openEditModal(appt: AppointmentRow) {
    setSelectedAppt(appt);
    setEditForm({
      title: appt.title,
      appointmentType: appt.appointmentType,
      startsAt: toLocalDateTimeInput(new Date(appt.startsAt)),
      durationMinutes: Math.max(
        15,
        Math.round(
          (new Date(appt.endsAt).getTime() - new Date(appt.startsAt).getTime()) / 60000,
        ),
      ),
      status: appt.status,
      notes: appt.notes,
      meetingUrl: appt.meetingUrl || '',
    });
  }

  async function handleBook(e: FormEvent) {
    e.preventDefault();
    setBooking(true);
    try {
      const startsAtIso = new Date(bookForm.startsAt).toISOString();
      const endsAtIso = new Date(
        new Date(bookForm.startsAt).getTime() + Number(bookForm.durationMinutes) * 60_000,
      ).toISOString();

      let resolvedMeetingUrl = sanitizeMeetingUrl(bookForm.meetingUrl);
      const meetToken = getGoogleMeetAccessToken();
      if (!resolvedMeetingUrl && bookForm.addGoogleMeet && meetToken) {
        try {
          const space = await createGoogleMeetSpace(meetToken, { accessType: 'OPEN' });
          resolvedMeetingUrl = space.meetingUri;
        } catch (meetErr) {
          console.warn('Direct Google Meet space creation skipped:', meetErr);
        }
      }

      const createdRes = await apiRequest<{ appointment: AppointmentRow }>(
        '/api/calendar/appointments',
        {
          method: 'POST',
          body: JSON.stringify({
            title: bookForm.title,
            appointmentType: bookForm.appointmentType,
            startsAt: startsAtIso,
            durationMinutes: Number(bookForm.durationMinutes),
            contactId: bookForm.contactId ? Number(bookForm.contactId) : null,
            hostUserId: bookForm.hostUserId ? Number(bookForm.hostUserId) : null,
            notes: bookForm.notes,
            meetingUrl: resolvedMeetingUrl,
            reminderMinutes: Number(bookForm.reminderMinutes),
            createFollowUpTask: bookForm.createFollowUpTask,
          }),
        },
      );

      // Optionally sync to Google Calendar if user opted in and is connected
      const token = getGoogleCalendarAccessToken();
      if (bookForm.syncToGoogle && token) {
        try {
          const createdGoogleEvent = await createGoogleCalendarEvent(token, {
            title: bookForm.title,
            description: `LocalGrowth OS Appointment (${bookForm.appointmentType})\n\n${bookForm.notes || ''}`.trim(),
            startsAt: startsAtIso,
            endsAt: endsAtIso,
            meetingUri: resolvedMeetingUrl || undefined,
            addGoogleMeet: !resolvedMeetingUrl && bookForm.addGoogleMeet,
          });
          const gMeetUrl =
            sanitizeMeetingUrl(createdGoogleEvent.hangoutLink) ||
            sanitizeMeetingUrl(
              createdGoogleEvent.conferenceData?.entryPoints?.find((ep) => ep.entryPointType === 'video')
                ?.uri,
            );
          if (!resolvedMeetingUrl && gMeetUrl && createdRes.appointment?.id) {
            await apiRequest(`/api/calendar/appointments/${createdRes.appointment.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ meetingUrl: gMeetUrl }),
            }).catch(() => {});
          }
          onNotify(`Booked and synced "${bookForm.title}" to Google Calendar!`, 'success');
          loadGoogleEvents();
        } catch (gErr) {
          console.warn('Google Calendar event sync failed:', gErr);
          onNotify(
            `Booked "${bookForm.title}" (Google Calendar sync skipped: ${gErr instanceof Error ? gErr.message : 'Error'})`,
          );
        }
      } else {
        onNotify(
          resolvedMeetingUrl
            ? `Booked "${bookForm.title}" with Google Meet link!`
            : `Booked "${bookForm.title}".`,
        );
      }

      setBookOpen(false);
      await loadCalendar();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not book appointment.', 'error');
    } finally {
      setBooking(false);
    }
  }

  async function handleUpdateAppointment(e: FormEvent) {
    e.preventDefault();
    if (!selectedAppt) return;
    try {
      await apiRequest(`/api/calendar/appointments/${selectedAppt.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editForm.title,
          appointmentType: editForm.appointmentType,
          startsAt: new Date(editForm.startsAt).toISOString(),
          durationMinutes: Number(editForm.durationMinutes),
          status: editForm.status,
          notes: editForm.notes,
          meetingUrl: editForm.meetingUrl,
        }),
      });
      onNotify(`Updated "${editForm.title}".`);
      setSelectedAppt(null);
      await loadCalendar();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update appointment.', 'error');
    }
  }

  async function handleDeleteAppointment(id: number) {
    try {
      await apiRequest(`/api/calendar/appointments/${id}`, { method: 'DELETE' });
      onNotify('Removed appointment.');
      setSelectedAppt(null);
      await loadCalendar();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete appointment.', 'error');
    }
  }

  async function handleSaveRules(e: FormEvent) {
    e.preventDefault();
    setSavingRules(true);
    try {
      await apiRequest('/api/calendar/settings', {
        method: 'PATCH',
        body: JSON.stringify(rulesForm),
      });
      onNotify('Saved calendar availability rules.');
      setRulesOpen(false);
      await loadCalendar();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save rules.', 'error');
    } finally {
      setSavingRules(false);
    }
  }

  function shiftRange(dir: -1 | 1) {
    if (viewMode === 'daily') setCursorDate((d) => addDays(d, dir));
    else if (viewMode === 'weekly') setCursorDate((d) => addDays(d, dir * 7));
    else setCursorDate((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1));
  }

  const weekDays = useMemo(() => {
    const start = addDays(cursorDate, -cursorDate.getDay());
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [cursorDate]);

  const monthCells = useMemo(() => {
    const first = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
    const startOffset = first.getDay();
    const gridStart = addDays(first, -startOffset);
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  }, [cursorDate]);

  const rangeTitle = useMemo(() => {
    if (viewMode === 'daily') {
      return cursorDate.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      });
    }
    if (viewMode === 'weekly') {
      const end = weekDays[6];
      return `${weekDays[0].toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
    }
    return cursorDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }, [viewMode, cursorDate, weekDays]);

  const upcomingFollowUps = useMemo(() => {
    const apptFollows = appointments
      .filter((a) => a.status !== 'CANCELLED' && a.followUpReminderAt)
      .map((a) => ({
        key: `appt-${a.id}`,
        title: `Post-call follow-up: ${a.title}`,
        subtitle: a.contactName || a.appointmentType,
        date: a.followUpReminderAt!,
      }));
    const prospectFollows = prospectFollowUps.map((p) => ({
      key: `biz-${p.id}`,
      title: `Prospect follow-up: ${p.name}`,
      subtitle: p.outreachStatus,
      date: p.followUpAt,
    }));
    return [...apptFollows, ...prospectFollows].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
    );
  }, [appointments, prospectFollowUps]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Appointment Calendar"
        subtitle="Discovery calls, strategy sessions, Google Calendar sync, and prospect follow-ups."
        meta={
          googleProfile ? <StatusIndicator status="healthy" label="Google Synced" /> : undefined
        }
        actions={
          <>
            {canEditRules && (
              <button
                type="button"
                onClick={() => setRulesOpen(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Availability Rules</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setMeetShowcaseOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 transition-colors whitespace-nowrap"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Start Google Meet</span>
            </button>
            <button
              type="button"
              onClick={() => openBookModal()}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors whitespace-nowrap shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <Plus className="w-4 h-4" />
              <span>Book Appointment</span>
            </button>
          </>
        }
      />

      {/* Google Calendar Integration Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-blue-50 border border-blue-100 shrink-0">
            {/* Google Calendar / Workspace Icon */}
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none">
              <rect x="3" y="4" width="18" height="18" rx="3" fill="#4285F4" />
              <path d="M3 9H21V19C21 20.6569 19.6569 22 18 22H6C4.34315 22 3 20.6569 3 19V9Z" fill="white" />
              <text x="12" y="18" textAnchor="middle" fill="#4285F4" fontSize="9" fontWeight="bold" fontFamily="sans-serif">
                31
              </text>
            </svg>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-900">Google Calendar Two-Way Integration</span>
              {googleProfile ? (
                <span className="text-[11px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  {googleProfile.email}
                </span>
              ) : (
                <span className="text-[11px] text-slate-500">Not Connected</span>
              )}
            </div>
            <p className="text-[11px] text-slate-600 mt-0.5">
              {googleProfile
                ? `Sync discovery calls with your Google account. ${googleEvents.length} external Google events active.`
                : 'Sign in with your Google account to sync events, view external calendar busy slots, and push bookings.'}
            </p>
          </div>
        </div>

        {/* Action Buttons: Sign In with Google or Sync Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {googleProfile ? (
            <>
              <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none px-2 py-1 bg-slate-50 rounded border border-slate-200">
                <input
                  type="checkbox"
                  checked={showGoogleEvents}
                  onChange={(e) => setShowGoogleEvents(e.target.checked)}
                  className="rounded text-blue-600 focus:ring-blue-500"
                />
                Show on Calendar
              </label>

              <button
                type="button"
                onClick={loadGoogleEvents}
                disabled={syncingGoogle}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 transition-colors"
                title="Refresh Google Calendar events"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingGoogle ? 'animate-spin text-blue-600' : ''}`} />
                Refresh
              </button>

              <button
                type="button"
                onClick={handleGoogleDisconnect}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-red-50 text-xs font-medium text-slate-600 hover:text-red-700 inline-flex items-center gap-1.5 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Disconnect
              </button>
            </>
          ) : (
            /* Official Google Sign-In Button */
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={syncingGoogle}
              className="h-9 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 shadow-2xs hover:shadow-xs inline-flex items-center gap-2.5 transition-all disabled:opacity-60"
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
                <path fill="none" d="M0 0h48v48H0z" />
              </svg>
              <span>{syncingGoogle ? 'Connecting...' : 'Sign in with Google Calendar'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Grid: Calendar + Follow-Up Reminders */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-9 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          {/* Toolbar */}
          <div className="px-4 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => shiftRange(-1)}
                aria-label="Previous period"
                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setCursorDate(startOfDay(new Date()))}
                className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => shiftRange(1)}
                aria-label="Next period"
                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <h2 className="text-sm font-semibold text-slate-900 ml-2">{rangeTitle}</h2>
            </div>

            <SegmentedControl
              value={viewMode}
              onChange={setViewMode}
              ariaLabel="Calendar view mode"
              options={[
                { id: 'daily', label: 'Daily' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'monthly', label: 'Monthly' },
              ]}
            />
          </div>

          {loading ? (
            <div className="p-6">
              <SkeletonRows count={5} />
            </div>
          ) : viewMode === 'daily' ? (
            <div className="p-5 space-y-3">
              {/* Local appointments */}
              {appointments
                .filter((a) => sameDay(new Date(a.startsAt), cursorDate))
                .map((appt) => (
                  <div
                    key={appt.id}
                    className={`w-full rounded-xl border p-4 transition-colors ${
                      appt.status === 'CANCELLED'
                        ? 'bg-slate-50 border-slate-200 opacity-60'
                        : 'bg-white border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(appt)}
                        className="text-left font-semibold text-sm text-slate-900 hover:text-blue-600"
                      >
                        {appt.title}
                      </button>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono tabular-nums text-slate-600">
                          {formatTimeRange(appt.startsAt, appt.endsAt)}
                        </span>
                        {sanitizeMeetingUrl(appt.meetingUrl) && (
                          <a
                            href={sanitizeMeetingUrl(appt.meetingUrl)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded px-2 py-0.5 inline-flex items-center gap-1"
                          >
                            <Video className="w-3 h-3 text-emerald-700" />
                            Join Meet
                          </a>
                        )}
                        {googleProfile && (
                          <button
                            type="button"
                            onClick={() => handleSyncLocalToGoogle(appt)}
                            disabled={syncingApptId === appt.id}
                            className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded px-2 py-0.5 inline-flex items-center gap-1"
                            title="Push to Google Calendar"
                          >
                            <CalendarCheck className="w-3 h-3 text-blue-600" />
                            {syncingApptId === appt.id ? 'Syncing...' : 'Sync to Google'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      {appt.appointmentType}
                      {appt.contactName ? ` · ${appt.contactName}` : ''}
                      {appt.hostName ? ` · Host: ${appt.hostName}` : ''}
                      {` · ${appt.status}`}
                    </div>
                  </div>
                ))}

              {/* Google Calendar events for the day */}
              {showGoogleEvents &&
                googleEvents
                  .filter((e) => {
                    const startRaw = e.start?.dateTime || e.start?.date;
                    return startRaw ? sameDay(new Date(startRaw), cursorDate) : false;
                  })
                  .map((ge) => (
                    <button
                      key={ge.id}
                      type="button"
                      onClick={() => setSelectedGoogleEvent(ge)}
                      className="w-full text-left rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 hover:border-indigo-400 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800">
                            Google Calendar
                          </span>
                          <span className="text-sm font-semibold text-slate-900">{ge.summary || '(Untitled Event)'}</span>
                        </div>
                        <span className="text-xs font-mono tabular-nums text-slate-600">
                          {ge.start?.dateTime && ge.end?.dateTime
                            ? formatTimeRange(ge.start.dateTime, ge.end.dateTime)
                            : 'All Day'}
                        </span>
                      </div>
                      {ge.description && (
                        <div className="text-xs text-slate-600 mt-1 line-clamp-1">{ge.description}</div>
                      )}
                    </button>
                  ))}

              {appointments.filter((a) => sameDay(new Date(a.startsAt), cursorDate)).length === 0 &&
                (!showGoogleEvents ||
                  googleEvents.filter((e) => {
                    const r = e.start?.dateTime || e.start?.date;
                    return r ? sameDay(new Date(r), cursorDate) : false;
                  }).length === 0) && (
                  <div className="py-12 text-center space-y-2">
                    <CalendarIcon className="w-8 h-8 text-slate-300 mx-auto" />
                    <div className="text-sm font-medium text-slate-800">
                      No appointments scheduled for this day
                    </div>
                    <button
                      type="button"
                      onClick={() => openBookModal(cursorDate)}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700"
                    >
                      + Book on {cursorDate.toLocaleDateString()}
                    </button>
                  </div>
                )}
            </div>
          ) : viewMode === 'weekly' ? (
            <div className="grid grid-cols-1 sm:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 min-h-[420px]">
              {weekDays.map((day) => {
                const dayAppts = appointments.filter((a) => sameDay(new Date(a.startsAt), day));
                const dayGoogleEvents = showGoogleEvents
                  ? googleEvents.filter((ge) => {
                      const r = ge.start?.dateTime || ge.start?.date;
                      return r ? sameDay(new Date(r), day) : false;
                    })
                  : [];
                const isToday = sameDay(day, new Date());

                return (
                  <div key={day.toISOString()} className="p-2.5 flex flex-col gap-2">
                    <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
                      <span
                        className={`text-xs font-medium ${
                          isToday ? 'text-blue-700 font-semibold' : 'text-slate-600'
                        }`}
                      >
                        {WEEKDAY_LABELS[day.getDay()]}{' '}
                        <span className="font-mono tabular-nums">{day.getDate()}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => openBookModal(day)}
                        aria-label={`Book on ${day.toDateString()}`}
                        className="text-slate-400 hover:text-blue-600"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {/* Local OS Bookings */}
                      {dayAppts.map((appt) => (
                        <button
                          key={appt.id}
                          type="button"
                          onClick={() => openEditModal(appt)}
                          className={`w-full text-left rounded-lg border px-2.5 py-2 text-[11px] transition-colors ${
                            appt.status === 'CANCELLED'
                              ? 'bg-slate-50 border-slate-200 text-slate-400 line-through'
                              : appt.status === 'COMPLETED'
                                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                                : 'bg-blue-50/60 border-blue-200 text-slate-900 hover:border-blue-400'
                          }`}
                        >
                          <div className="font-mono tabular-nums text-[10px] text-slate-600 flex items-center justify-between">
                            <span>
                              {new Date(appt.startsAt).toLocaleTimeString('en-US', {
                                hour: 'numeric',
                                minute: '2-digit',
                              })}
                            </span>
                            {sanitizeMeetingUrl(appt.meetingUrl) && (
                              <Video className="w-3 h-3 text-emerald-700" aria-label="Google Meet attached" />
                            )}
                          </div>
                          <div className="font-semibold truncate mt-0.5">{appt.title}</div>
                          {appt.contactName && (
                            <div className="text-slate-500 truncate">{appt.contactName}</div>
                          )}
                        </button>
                      ))}

                      {/* Google Calendar Events */}
                      {dayGoogleEvents.map((ge) => (
                        <button
                          key={ge.id}
                          type="button"
                          onClick={() => setSelectedGoogleEvent(ge)}
                          className="w-full text-left rounded-lg border border-indigo-200 bg-indigo-50/80 hover:bg-indigo-100/70 px-2.5 py-1.5 text-[11px] transition-colors"
                        >
                          <div className="flex items-center justify-between text-[10px] text-indigo-700 font-mono">
                            <span>
                              {ge.start?.dateTime
                                ? new Date(ge.start.dateTime).toLocaleTimeString('en-US', {
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })
                                : 'All Day'}
                            </span>
                            <span className="text-[9px] font-sans font-bold bg-indigo-200/80 text-indigo-900 px-1 rounded">
                              Google
                            </span>
                          </div>
                          <div className="font-medium text-indigo-950 truncate mt-0.5">
                            {ge.summary || '(Untitled Event)'}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div>
              <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                {WEEKDAY_LABELS.map((d) => (
                  <div key={d} className="px-2.5 py-2 text-center">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 divide-x divide-y divide-slate-200">
                {monthCells.map((day) => {
                  const inMonth = day.getMonth() === cursorDate.getMonth();
                  const dayAppts = appointments.filter((a) => sameDay(new Date(a.startsAt), day));
                  const dayGoogleEvents = showGoogleEvents
                    ? googleEvents.filter((ge) => {
                        const r = ge.start?.dateTime || ge.start?.date;
                        return r ? sameDay(new Date(r), day) : false;
                      })
                    : [];
                  const isToday = sameDay(day, new Date());

                  return (
                    <div
                      key={day.toISOString()}
                      className={`min-h-[96px] p-1.5 space-y-1 ${
                        inMonth ? 'bg-white' : 'bg-slate-50/60 text-slate-400'
                      }`}
                    >
                      <div className="flex items-center justify-between px-1">
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            isToday ? 'font-bold text-blue-700' : ''
                          }`}
                        >
                          {day.getDate()}
                        </span>
                        <button
                          type="button"
                          onClick={() => openBookModal(day)}
                          className="text-slate-300 hover:text-blue-600"
                          aria-label={`Add booking ${day.toDateString()}`}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>

                      {/* Local OS appointments */}
                      {dayAppts.slice(0, 2).map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => openEditModal(a)}
                          className="w-full text-left truncate rounded px-1.5 py-0.5 text-[10px] bg-blue-50 text-blue-900 hover:bg-blue-100"
                        >
                          {new Date(a.startsAt).toLocaleTimeString('en-US', {
                            hour: 'numeric',
                            minute: '2-digit',
                          })}{' '}
                          {a.title}
                        </button>
                      ))}

                      {/* Google Calendar items */}
                      {dayGoogleEvents.slice(0, 2).map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setSelectedGoogleEvent(g)}
                          className="w-full text-left truncate rounded px-1.5 py-0.5 text-[10px] bg-indigo-50 text-indigo-900 hover:bg-indigo-100"
                        >
                          {g.summary || 'Google Event'}
                        </button>
                      ))}

                      {dayAppts.length + dayGoogleEvents.length > 3 && (
                        <div className="text-[10px] text-slate-500 px-1">
                          +{dayAppts.length + dayGoogleEvents.length - 3} more
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Follow-Up Reminders Sidebar */}
        <div className="xl:col-span-3 bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-blue-600" />
              Follow-Up Reminders
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {upcomingFollowUps.length}
            </span>
          </div>

          {upcomingFollowUps.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              Appointment post-call reminders and prospect follow-up dates from Lead Finder will
              appear here automatically.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {upcomingFollowUps.slice(0, 8).map((item) => (
                <div key={item.key} className="py-2.5 space-y-0.5">
                  <div className="text-xs font-medium text-slate-900">{item.title}</div>
                  <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                    <span className="truncate">{item.subtitle}</span>
                    <span className="font-mono tabular-nums shrink-0 inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(item.date).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Book Appointment Modal */}
      {bookOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Book Appointment</h2>
              <button
                type="button"
                onClick={() => setBookOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleBook} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={bookForm.title}
                  onChange={(e) => setBookForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="e.g., Summit Roofing GBP Strategy Call"
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Appointment Type
                  </label>
                  <select
                    value={bookForm.appointmentType}
                    onChange={(e) =>
                      setBookForm((f) => ({ ...f, appointmentType: e.target.value }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="GBP Discovery Call">GBP Discovery Call</option>
                    <option value="SEO Audit Review">SEO Audit Review</option>
                    <option value="Client Onboarding">Client Onboarding</option>
                    <option value="Monthly Check-in">Monthly Check-in</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Duration (Minutes)
                  </label>
                  <select
                    value={bookForm.durationMinutes}
                    onChange={(e) =>
                      setBookForm((f) => ({ ...f, durationMinutes: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value={15}>15 minutes</option>
                    <option value={30}>30 minutes</option>
                    <option value={45}>45 minutes</option>
                    <option value={60}>60 minutes</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Start Date & Time
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={bookForm.startsAt}
                    onChange={(e) => setBookForm((f) => ({ ...f, startsAt: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Reminder Before (Min)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1440}
                    value={bookForm.reminderMinutes}
                    onChange={(e) =>
                      setBookForm((f) => ({ ...f, reminderMinutes: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Contact</label>
                  <select
                    value={bookForm.contactId}
                    onChange={(e) => setBookForm((f) => ({ ...f, contactId: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">No linked contact</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.firstName} {c.lastName}
                        {c.businessName ? ` (${c.businessName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Host</label>
                  <select
                    value={bookForm.hostUserId}
                    onChange={(e) => setBookForm((f) => ({ ...f, hostUserId: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Agenda Notes</label>
                <textarea
                  rows={3}
                  value={bookForm.notes}
                  onChange={(e) => setBookForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Video Meeting Link (Optional)
                </label>
                <input
                  type="url"
                  value={bookForm.meetingUrl}
                  onChange={(e) => setBookForm((f) => ({ ...f, meetingUrl: e.target.value }))}
                  placeholder="Auto-generated via Google Meet or paste https://meet.google.com/..."
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
                />
              </div>

              <div className="space-y-2 pt-1 border-t border-slate-100">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={bookForm.createFollowUpTask}
                    onChange={(e) =>
                      setBookForm((f) => ({ ...f, createFollowUpTask: e.target.checked }))
                    }
                  />
                  Automatically create a 24-hour post-call follow-up task
                </label>

                <label className="flex items-center gap-2 text-xs font-medium text-emerald-900 bg-emerald-50 p-2 rounded-lg border border-emerald-200">
                  <input
                    type="checkbox"
                    checked={bookForm.addGoogleMeet}
                    onChange={(e) =>
                      setBookForm((f) => ({ ...f, addGoogleMeet: e.target.checked }))
                    }
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Generate & attach a Google Meet video call link</span>
                </label>

                {googleProfile && (
                  <label className="flex items-center gap-2 text-xs font-medium text-indigo-900 bg-indigo-50 p-2 rounded-lg border border-indigo-200">
                    <input
                      type="checkbox"
                      checked={bookForm.syncToGoogle}
                      onChange={(e) =>
                        setBookForm((f) => ({ ...f, syncToGoogle: e.target.checked }))
                      }
                      className="rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Also create event on my Google Calendar ({googleProfile.email})</span>
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBookOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={booking}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {booking ? 'Booking...' : 'Confirm Booking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit / Reschedule Appointment Modal */}
      {selectedAppt && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Manage Appointment</h2>
              <button
                type="button"
                onClick={() => setSelectedAppt(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleUpdateAppointment} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={editForm.title}
                  onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={editForm.status}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        status: e.target.value as AppointmentRow['status'],
                      }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="CANCELLED">Cancelled</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Duration</label>
                  <select
                    value={editForm.durationMinutes}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, durationMinutes: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value={15}>15 min</option>
                    <option value={30}>30 min</option>
                    <option value={45}>45 min</option>
                    <option value={60}>60 min</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reschedule Start
                </label>
                <input
                  type="datetime-local"
                  required
                  value={editForm.startsAt}
                  onChange={(e) => setEditForm((f) => ({ ...f, startsAt: e.target.value }))}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={3}
                  value={editForm.notes}
                  onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Google Meet / Video Link
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={editForm.meetingUrl}
                    onChange={(e) => setEditForm((f) => ({ ...f, meetingUrl: e.target.value }))}
                    placeholder="https://meet.google.com/..."
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
                  />
                  {sanitizeMeetingUrl(editForm.meetingUrl) && (
                    <a
                      href={sanitizeMeetingUrl(editForm.meetingUrl)}
                      target="_blank"
                      rel="noreferrer"
                      className="h-9 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Video className="w-3.5 h-3.5" />
                      Join Meet
                    </a>
                  )}
                </div>
              </div>

              {googleProfile && (
                <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg flex items-center justify-between">
                  <span className="text-xs text-indigo-900 font-medium">
                    Google Calendar Sync
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSyncLocalToGoogle(selectedAppt)}
                    disabled={syncingApptId === selectedAppt.id}
                    className="text-xs bg-white border border-indigo-300 text-indigo-700 hover:bg-indigo-100 px-2.5 py-1 rounded font-semibold inline-flex items-center gap-1 shadow-2xs"
                  >
                    <CalendarCheck className="w-3.5 h-3.5" />
                    {syncingApptId === selectedAppt.id ? 'Syncing...' : 'Sync to Google'}
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => handleDeleteAppointment(selectedAppt.id)}
                  className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedAppt(null)}
                    className="px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-700"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Google Calendar Event Modal */}
      {selectedGoogleEvent && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-indigo-100 text-indigo-900">
                  Google Calendar Event
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedGoogleEvent(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {selectedGoogleEvent.summary || '(Untitled Event)'}
                </h3>
                <div className="text-xs text-slate-600 font-mono mt-1">
                  {selectedGoogleEvent.start?.dateTime
                    ? `${new Date(selectedGoogleEvent.start.dateTime).toLocaleString()} – ${new Date(selectedGoogleEvent.end?.dateTime || selectedGoogleEvent.start.dateTime).toLocaleTimeString()}`
                    : `Date: ${selectedGoogleEvent.start?.date || 'All Day'}`}
                </div>
              </div>

              {selectedGoogleEvent.location && (
                <div className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                  <span className="font-semibold block text-slate-800">Location:</span>
                  {selectedGoogleEvent.location}
                </div>
              )}

              {selectedGoogleEvent.description && (
                <div className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-200 whitespace-pre-wrap max-h-36 overflow-y-auto">
                  <span className="font-semibold block text-slate-800 mb-1">Details:</span>
                  {selectedGoogleEvent.description}
                </div>
              )}

              {selectedGoogleEvent.attendees && selectedGoogleEvent.attendees.length > 0 && (
                <div className="text-xs text-slate-700">
                  <span className="font-semibold block text-slate-800 mb-1">Attendees:</span>
                  <div className="space-y-1">
                    {selectedGoogleEvent.attendees.map((att) => (
                      <div key={att.email} className="text-[11px] text-slate-600 font-mono">
                        · {att.displayName ? `${att.displayName} (${att.email})` : att.email}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setConfirmDeleteGoogleEvent(selectedGoogleEvent)}
                className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 font-medium"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove from Google
              </button>

              <div className="flex items-center gap-2">
                {(() => {
                  const geMeetUrl =
                    sanitizeMeetingUrl(selectedGoogleEvent.hangoutLink) ||
                    sanitizeMeetingUrl(
                      selectedGoogleEvent.conferenceData?.entryPoints?.find(
                        (ep) => ep.entryPointType === 'video',
                      )?.uri,
                    ) ||
                    extractMeetUrlFromText(selectedGoogleEvent.location) ||
                    extractMeetUrlFromText(selectedGoogleEvent.description);
                  if (!geMeetUrl) return null;
                  return (
                    <a
                      href={geMeetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-xs font-semibold text-white"
                    >
                      <Video className="w-3.5 h-3.5" />
                      Join Meet
                    </a>
                  );
                })()}
                {selectedGoogleEvent.htmlLink && (
                  <a
                    href={selectedGoogleEvent.htmlLink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Open in Google
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedGoogleEvent(null)}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Explicit User Confirmation Modal for Google Calendar Deletion (Destructive Operation Rule) */}
      {confirmDeleteGoogleEvent && (
        <div className="fixed inset-0 z-60 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-red-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-full bg-red-100 text-red-700 shrink-0 mt-0.5">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">
                  Delete Google Calendar Event?
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Are you sure you want to permanently delete{' '}
                  <strong className="text-slate-900">
                    "{confirmDeleteGoogleEvent.summary || 'this event'}"
                  </strong>{' '}
                  from your Google Calendar account ({googleProfile?.email})? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deletingGoogleEvent}
                onClick={() => setConfirmDeleteGoogleEvent(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingGoogleEvent}
                onClick={executeDeleteGoogleEvent}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-60"
              >
                {deletingGoogleEvent ? 'Deleting...' : 'Yes, Delete from Google Calendar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Availability Rules Modal */}
      {rulesOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Calendar Availability Rules
              </h2>
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRules} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Start Hour (0-22)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={22}
                    value={rulesForm.workingStartHour}
                    onChange={(e) =>
                      setRulesForm((f) => ({ ...f, workingStartHour: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    End Hour (1-23)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={23}
                    value={rulesForm.workingEndHour}
                    onChange={(e) =>
                      setRulesForm((f) => ({ ...f, workingEndHour: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Buffer Minutes
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={rulesForm.bufferMinutes}
                    onChange={(e) =>
                      setRulesForm((f) => ({ ...f, bufferMinutes: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Max Bookings / Day
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={rulesForm.maxBookingsPerDay}
                    onChange={(e) =>
                      setRulesForm((f) => ({ ...f, maxBookingsPerDay: Number(e.target.value) }))
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Working Days
                </label>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAY_LABELS.map((label, idx) => {
                    const checked = rulesForm.workingDays.includes(idx);
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          setRulesForm((f) => {
                            const exists = f.workingDays.includes(idx);
                            if (exists && f.workingDays.length === 1) return f;
                            return {
                              ...f,
                              workingDays: exists
                                ? f.workingDays.filter((d) => d !== idx)
                                : [...f.workingDays, idx].sort((a, b) => a - b),
                            };
                          });
                        }}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-medium ${
                          checked
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white border-slate-300 text-slate-600'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRulesOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-sm text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRules}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingRules ? 'Saving...' : 'Save Rules'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <MeetShowcaseModal
        open={meetShowcaseOpen}
        orgSlug={activeOrg.slug}
        agencyName={activeOrg.name}
        websites={studioWebsites}
        defaultMode="scheduled"
        onClose={() => setMeetShowcaseOpen(false)}
        onNotify={onNotify}
        onBooked={loadCalendar}
      />
    </div>
  );
}

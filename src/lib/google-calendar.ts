import {
  GoogleAuthProvider,
  type User,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase';

export const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events',
] as const;

export interface GoogleCalendarEvent {
  id: string;
  summary: string;
  description?: string;
  start: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  end: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  htmlLink?: string;
  hangoutLink?: string;
  conferenceData?: {
    entryPoints?: Array<{
      entryPointType?: string;
      uri?: string;
      label?: string;
    }>;
  };
  location?: string;
  status?: string;
  attendees?: Array<{ email: string; displayName?: string; responseStatus?: string }>;
}

export interface GoogleCalendarProfile {
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

// In-memory access token cache (NEVER persisted to localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let cachedGoogleUser: GoogleCalendarProfile | null = null;

// Clear cached token on sign-out
onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedAccessToken = null;
    cachedGoogleUser = null;
  } else if (cachedAccessToken && !cachedGoogleUser) {
    cachedGoogleUser = {
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
    };
  }
});

export function getGoogleCalendarAccessToken(): string | null {
  return cachedAccessToken;
}

export function getGoogleCalendarProfile(): GoogleCalendarProfile | null {
  return cachedGoogleUser;
}

export function disconnectGoogleCalendar(): void {
  cachedAccessToken = null;
  cachedGoogleUser = null;
}

export async function signInWithGoogleCalendar(): Promise<{
  user: User;
  accessToken: string;
}> {
  const provider = new GoogleAuthProvider();
  GOOGLE_CALENDAR_SCOPES.forEach((scope) => {
    provider.addScope(scope);
  });
  // Force consent screen if needed to ensure fresh access token with calendar.events
  provider.setCustomParameters({
    access_type: 'offline',
    prompt: 'consent',
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);

  if (!credential?.accessToken) {
    throw new Error('Could not obtain Google Calendar access token. Please grant calendar permissions.');
  }

  cachedAccessToken = credential.accessToken;
  cachedGoogleUser = {
    email: result.user.email,
    displayName: result.user.displayName,
    photoURL: result.user.photoURL,
  };

  return {
    user: result.user,
    accessToken: cachedAccessToken,
  };
}

export async function fetchGoogleCalendarEvents(
  accessToken: string,
  timeMin?: string,
  timeMax?: string,
): Promise<GoogleCalendarEvent[]> {
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '250',
  });

  if (timeMin) params.set('timeMin', timeMin);
  if (timeMax) params.set('timeMax', timeMax);

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    cachedGoogleUser = null;
    throw new Error('Google Calendar authorization expired. Please sign in with Google again.');
  }

  if (!res.ok) {
    const errorMsg = await parseGoogleCalendarApiError(res, 'Google Calendar API returned error');
    throw new Error(errorMsg);
  }

  const data = (await res.json()) as { items?: GoogleCalendarEvent[] };
  return (data.items || []).filter(
    (e) => e.status !== 'cancelled' && (e.start?.dateTime || e.start?.date),
  );
}

async function parseGoogleCalendarApiError(res: Response, fallbackPrefix: string): Promise<string> {
  const errorText = await res.text().catch(() => '');
  let message = '';
  let reason = '';
  try {
    const data = JSON.parse(errorText);
    message = data?.error?.message || '';
    reason = data?.error?.errors?.[0]?.reason || '';
  } catch {
    // not JSON
  }

  if (res.status === 403) {
    if (
      reason === 'accessNotConfigured' ||
      message.includes('has not been used in project') ||
      message.includes('disabled')
    ) {
      return 'Google Calendar API is not enabled for this project. Please approve the Google Calendar integration setup card to enable the Google Calendar API.';
    }
    if (
      reason === 'insufficientPermissions' ||
      message.toLowerCase().includes('insufficient') ||
      message.toLowerCase().includes('permission')
    ) {
      return 'Google account permissions were not granted for Calendar. Please sign in again and ensure you grant permission to view and edit Google Calendar events on the consent screen.';
    }
    return `Google Calendar access forbidden (403): ${message || 'Access denied by Google Calendar. Ensure two-way calendar sync permissions are accepted.'}`;
  }

  return `${fallbackPrefix} (${res.status}): ${message || errorText.slice(0, 160)}`;
}

export async function createGoogleCalendarEvent(
  accessToken: string,
  payload: {
    title: string;
    description?: string;
    startsAt: string;
    endsAt: string;
    location?: string;
    attendees?: string[];
    meetingUri?: string;
    addGoogleMeet?: boolean;
  },
): Promise<GoogleCalendarEvent> {
  const safeMeetUrl = payload.meetingUri?.trim() || '';
  const descriptionParts = [
    payload.description || 'Created via LocalGrowth OS Agency Calendar',
    safeMeetUrl ? `Google Meet Video Call: ${safeMeetUrl}` : '',
  ].filter(Boolean);

  const body: Record<string, unknown> = {
    summary: payload.title,
    description: descriptionParts.join('\n\n'),
    start: {
      dateTime: new Date(payload.startsAt).toISOString(),
    },
    end: {
      dateTime: new Date(payload.endsAt).toISOString(),
    },
    location: payload.location || safeMeetUrl || '',
    attendees: payload.attendees?.filter(Boolean).map((email) => ({ email })),
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'popup', minutes: 30 },
        { method: 'email', minutes: 60 },
      ],
    },
  };

  let endpoint = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
  if (payload.addGoogleMeet && !safeMeetUrl) {
    body['conferenceData'] = {
      createRequest: {
        requestId: `lgos-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        conferenceSolutionKey: { type: 'hangoutsMeet' },
      },
    };
    endpoint = `${endpoint}?conferenceDataVersion=1`;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    cachedGoogleUser = null;
    throw new Error('Google Calendar authorization expired. Please sign in again.');
  }

  if (!res.ok) {
    const errorMsg = await parseGoogleCalendarApiError(res, 'Failed to create Google Calendar event');
    throw new Error(errorMsg);
  }

  return (await res.json()) as GoogleCalendarEvent;
}

export async function deleteGoogleCalendarEvent(
  accessToken: string,
  eventId: string,
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    cachedGoogleUser = null;
    throw new Error('Google Calendar authorization expired. Please sign in again.');
  }

  if (!res.ok && res.status !== 404) {
    const errorMsg = await parseGoogleCalendarApiError(res, 'Failed to delete Google Calendar event');
    throw new Error(errorMsg);
  }
}

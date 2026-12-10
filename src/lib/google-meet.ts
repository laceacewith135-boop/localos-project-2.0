import {
  GoogleAuthProvider,
  type User,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase';

export const GOOGLE_MEET_SCOPES = [
  'https://www.googleapis.com/auth/meetings.space.created',
] as const;

export const GOOGLE_MEET_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/meetings.space.created',
  'https://www.googleapis.com/auth/calendar.events',
] as const;

export interface GoogleMeetProfile {
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface GoogleMeetSpace {
  name: string;
  meetingUri: string;
  meetingCode: string;
  accessType?: 'OPEN' | 'TRUSTED' | 'RESTRICTED' | 'ACCESS_TYPE_UNSPECIFIED';
}

// In-memory access token cache (NEVER persisted to localStorage/sessionStorage)
let cachedMeetAccessToken: string | null = null;
let cachedMeetUser: GoogleMeetProfile | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedMeetAccessToken = null;
    cachedMeetUser = null;
  } else if (cachedMeetAccessToken && !cachedMeetUser) {
    cachedMeetUser = {
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
    };
  }
});

export function getGoogleMeetAccessToken(): string | null {
  return cachedMeetAccessToken;
}

export function getGoogleMeetProfile(): GoogleMeetProfile | null {
  return cachedMeetUser;
}

export function disconnectGoogleMeet(): void {
  cachedMeetAccessToken = null;
  cachedMeetUser = null;
}

export function sanitizeMeetingUrl(raw: string | null | undefined): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function extractMeetUrlFromText(raw: string | null | undefined): string {
  const text = String(raw || '');
  const match = text.match(/https:\/\/meet\.google\.com\/[a-z0-9-]+/i);
  return match ? sanitizeMeetingUrl(match[0]) : '';
}

export async function signInWithGoogleMeet(options?: {
  includeCalendar?: boolean;
}): Promise<{
  user: User;
  accessToken: string;
}> {
  const provider = new GoogleAuthProvider();
  const scopes = options?.includeCalendar === false ? GOOGLE_MEET_SCOPES : GOOGLE_MEET_CALENDAR_SCOPES;
  scopes.forEach((scope) => {
    provider.addScope(scope);
  });
  provider.setCustomParameters({
    access_type: 'offline',
    prompt: 'consent',
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);

  if (!credential?.accessToken) {
    throw new Error(
      'Could not obtain Google Meet access token. Please grant Google Meet permissions.',
    );
  }

  cachedMeetAccessToken = credential.accessToken;
  cachedMeetUser = {
    email: result.user.email,
    displayName: result.user.displayName,
    photoURL: result.user.photoURL,
  };

  return {
    user: result.user,
    accessToken: cachedMeetAccessToken,
  };
}

async function parseGoogleMeetApiError(res: Response, fallbackPrefix: string): Promise<string> {
  const errorText = await res.text().catch(() => '');
  let message = '';
  let reason = '';
  try {
    const data = JSON.parse(errorText);
    message = data?.error?.message || '';
    reason = data?.error?.errors?.[0]?.reason || data?.error?.status || '';
  } catch {
    // plain text fallback
  }

  if (res.status === 403) {
    if (
      reason === 'accessNotConfigured' ||
      message.includes('has not been used in project') ||
      message.includes('disabled')
    ) {
      return 'Google Meet REST API is not enabled on this project. Enable meet.googleapis.com in Google Cloud Console and reconnect.';
    }
    if (
      reason === 'insufficientPermissions' ||
      reason === 'PERMISSION_DENIED' ||
      message.toLowerCase().includes('insufficient') ||
      message.toLowerCase().includes('permission')
    ) {
      return 'Google Meet permissions were not granted. Sign in again and approve Google Meet access on the consent screen.';
    }
    return `Google Meet access forbidden (403): ${message || 'Ensure Google Meet scopes are accepted.'}`;
  }

  return `${fallbackPrefix} (${res.status}): ${message || errorText.slice(0, 180)}`;
}

export async function createGoogleMeetSpace(
  accessToken: string,
  options?: { accessType?: 'OPEN' | 'TRUSTED' },
): Promise<GoogleMeetSpace> {
  const initialBody = options?.accessType
    ? { config: { accessType: options.accessType } }
    : {};

  let res = await fetch('https://meet.googleapis.com/v2/spaces', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(initialBody),
  });

  // Personal Google accounts occasionally reject explicit config.accessType on space creation;
  // fall back cleanly to default empty body so instant calls always succeed.
  if (res.status === 400 && options?.accessType) {
    res = await fetch('https://meet.googleapis.com/v2/spaces', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({}),
    });
  }

  if (res.status === 401) {
    cachedMeetAccessToken = null;
    cachedMeetUser = null;
    throw new Error('Google Meet authorization expired. Please sign in with Google again.');
  }

  if (!res.ok) {
    throw new Error(await parseGoogleMeetApiError(res, 'Failed to create Google Meet room'));
  }

  const data = (await res.json()) as {
    name?: string;
    meetingUri?: string;
    meetingCode?: string;
    config?: { accessType?: GoogleMeetSpace['accessType'] };
  };

  const safeUri = sanitizeMeetingUrl(data.meetingUri);
  if (!safeUri) {
    throw new Error('Google Meet API did not return a valid HTTPS meeting link.');
  }

  return {
    name: data.name || '',
    meetingUri: safeUri,
    meetingCode: data.meetingCode || safeUri.split('/').pop() || '',
    accessType: data.config?.accessType,
  };
}

export async function getGoogleMeetSpace(
  accessToken: string,
  spaceName: string,
): Promise<GoogleMeetSpace> {
  const normalizedName = spaceName.startsWith('spaces/') ? spaceName : `spaces/${spaceName}`;
  const res = await fetch(`https://meet.googleapis.com/v2/${normalizedName}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 401) {
    cachedMeetAccessToken = null;
    cachedMeetUser = null;
    throw new Error('Google Meet authorization expired. Please sign in again.');
  }

  if (!res.ok) {
    throw new Error(await parseGoogleMeetApiError(res, 'Failed to load Google Meet room'));
  }

  const data = (await res.json()) as {
    name?: string;
    meetingUri?: string;
    meetingCode?: string;
    config?: { accessType?: GoogleMeetSpace['accessType'] };
  };

  return {
    name: data.name || normalizedName,
    meetingUri: sanitizeMeetingUrl(data.meetingUri),
    meetingCode: data.meetingCode || '',
    accessType: data.config?.accessType,
  };
}

export function buildClientShowcaseInvite(params: {
  clientName?: string;
  agencyName: string;
  businessName: string;
  meetUrl: string;
  websiteUrl?: string;
  portalUrl?: string;
  scheduledLabel?: string;
  highlights?: string[];
}): string {
  const greetingName = params.clientName?.trim() || 'there';
  const lines: string[] = [
    `Hi ${greetingName},`,
    '',
    params.scheduledLabel
      ? `Looking forward to our walkthrough call for ${params.businessName} on ${params.scheduledLabel}!`
      : `I'm ready to walk you through what we built for ${params.businessName} on a quick video call.`,
    '',
    `Google Meet Video Link: ${params.meetUrl}`,
  ];

  if (params.websiteUrl) {
    lines.push(`Website Preview: ${params.websiteUrl}`);
  }
  if (params.portalUrl) {
    lines.push(`Client Deliverables Portal: ${params.portalUrl}`);
  }

  if (params.highlights && params.highlights.length > 0) {
    lines.push('', 'What we will review together:');
    params.highlights.forEach((h) => {
      if (h.trim()) lines.push(`- ${h.trim()}`);
    });
  }

  lines.push('', `Best regards,`, params.agencyName);
  return lines.join('\n');
}

import {
  GoogleAuthProvider,
  type User,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase';

export const GOOGLE_GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
] as const;

export interface GoogleGmailProfile {
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

// In-memory access token cache (NEVER persisted to localStorage/sessionStorage or DB)
let cachedGmailAccessToken: string | null = null;
let cachedGmailUser: GoogleGmailProfile | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedGmailAccessToken = null;
    cachedGmailUser = null;
  } else if (cachedGmailAccessToken && !cachedGmailUser) {
    cachedGmailUser = {
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
    };
  }
});

export function getGoogleGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function getGoogleGmailProfile(): GoogleGmailProfile | null {
  return cachedGmailUser;
}

export function disconnectGoogleGmail(): void {
  cachedGmailAccessToken = null;
  cachedGmailUser = null;
}

export async function signInWithGoogleGmail(): Promise<{
  user: User;
  accessToken: string;
}> {
  const provider = new GoogleAuthProvider();
  GOOGLE_GMAIL_SCOPES.forEach((scope) => {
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
      'Could not obtain Gmail send access token. Please grant Gmail permissions and try again.',
    );
  }

  cachedGmailAccessToken = credential.accessToken;
  cachedGmailUser = {
    email: result.user.email,
    displayName: result.user.displayName,
    photoURL: result.user.photoURL,
  };

  return {
    user: result.user,
    accessToken: cachedGmailAccessToken,
  };
}

export function sanitizeEmailHeader(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function buildGmailRawMessage(params: {
  to: string;
  from?: string;
  subject: string;
  body: string;
}): string {
  const headers: string[] = [];
  if (params.from && params.from.includes('@')) {
    headers.push(`From: ${sanitizeEmailHeader(params.from)}`);
  }
  headers.push(`To: ${sanitizeEmailHeader(params.to)}`);
  headers.push(`Subject: ${sanitizeEmailHeader(params.subject)}`);
  headers.push('MIME-Version: 1.0');
  headers.push('Content-Type: text/plain; charset="UTF-8"');

  const rfc2822 = `${headers.join('\r\n')}\r\n\r\n${params.body}`;
  const bytes = new TextEncoder().encode(rfc2822);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

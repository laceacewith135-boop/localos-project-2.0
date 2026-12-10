import {
  GoogleAuthProvider,
  type User,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase';

export const GOOGLE_ADS_SCOPES = [
  'https://www.googleapis.com/auth/adwords',
] as const;

export interface GoogleAdsProfile {
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

// In-memory access token cache (NEVER persisted to localStorage/sessionStorage or DB)
let cachedAdsAccessToken: string | null = null;
let cachedAdsUser: GoogleAdsProfile | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedAdsAccessToken = null;
    cachedAdsUser = null;
  } else if (cachedAdsAccessToken && !cachedAdsUser) {
    cachedAdsUser = {
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
    };
  }
});

export function getGoogleAdsAccessToken(): string | null {
  return cachedAdsAccessToken;
}

export function getGoogleAdsProfile(): GoogleAdsProfile | null {
  return cachedAdsUser;
}

export function disconnectGoogleAds(): void {
  cachedAdsAccessToken = null;
  cachedAdsUser = null;
}

export async function signInWithGoogleAds(): Promise<{
  user: User;
  accessToken: string;
}> {
  const provider = new GoogleAuthProvider();
  GOOGLE_ADS_SCOPES.forEach((scope) => {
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
      'Could not obtain Google Ads access token. Please grant Google Ads permissions and try again.',
    );
  }

  cachedAdsAccessToken = credential.accessToken;
  cachedAdsUser = {
    email: result.user.email,
    displayName: result.user.displayName,
    photoURL: result.user.photoURL,
  };

  return {
    user: result.user,
    accessToken: cachedAdsAccessToken,
  };
}

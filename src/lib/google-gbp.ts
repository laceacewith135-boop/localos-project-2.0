import {
  GoogleAuthProvider,
  type User,
  onAuthStateChanged,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from './firebase';

export const GOOGLE_GBP_SCOPES = [
  'https://www.googleapis.com/auth/business.manage',
] as const;

export interface GoogleGbpProfile {
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface GoogleGbpLocationItem {
  locationName: string;
  businessName: string;
  primaryCategory: string;
  phone: string;
  website: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  gbpListingUrl: string;
}

// In-memory access token cache (NEVER persisted to localStorage/sessionStorage or DB)
let cachedGbpAccessToken: string | null = null;
let cachedGbpUser: GoogleGbpProfile | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedGbpAccessToken = null;
    cachedGbpUser = null;
  } else if (cachedGbpAccessToken && !cachedGbpUser) {
    cachedGbpUser = {
      email: user.email,
      displayName: user.displayName,
      photoURL: user.photoURL,
    };
  }
});

export function getGoogleGbpAccessToken(): string | null {
  return cachedGbpAccessToken;
}

export function getGoogleGbpProfile(): GoogleGbpProfile | null {
  return cachedGbpUser;
}

export function disconnectGoogleGbp(): void {
  cachedGbpAccessToken = null;
  cachedGbpUser = null;
}

export async function signInWithGoogleGbp(): Promise<{
  user: User;
  accessToken: string;
}> {
  const provider = new GoogleAuthProvider();
  GOOGLE_GBP_SCOPES.forEach((scope) => {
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
      'Could not obtain Google Business Profile access token. Please grant Business Profile permissions.',
    );
  }

  cachedGbpAccessToken = credential.accessToken;
  cachedGbpUser = {
    email: result.user.email,
    displayName: result.user.displayName,
    photoURL: result.user.photoURL,
  };

  return {
    user: result.user,
    accessToken: cachedGbpAccessToken,
  };
}

interface RawGbpAccount {
  name: string;
  accountName?: string;
}

interface RawGbpLocation {
  name?: string;
  title?: string;
  websiteUri?: string;
  phoneNumbers?: { primaryPhone?: string };
  categories?: { primaryCategory?: { displayName?: string } };
  storefrontAddress?: {
    addressLines?: string[];
    locality?: string;
    administrativeArea?: string;
    postalCode?: string;
  };
  metadata?: { mapsUri?: string };
}

export async function fetchGoogleBusinessLocations(
  accessToken: string,
): Promise<GoogleGbpLocationItem[]> {
  const accountsRes = await fetch(
    'https://mybusinessaccountmanagement.googleapis.com/v1/accounts',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  );

  if (accountsRes.status === 401) {
    cachedGbpAccessToken = null;
    cachedGbpUser = null;
    throw new Error('Google Business Profile authorization expired. Please sign in again.');
  }

  if (!accountsRes.ok) {
    const errText = await accountsRes.text().catch(() => '');
    throw new Error(
      `Google Business Profile API (${accountsRes.status}) is not enabled or approved for this Cloud project yet. ${errText.slice(0, 140)}`.trim(),
    );
  }

  const accountsData = (await accountsRes.json()) as { accounts?: RawGbpAccount[] };
  const accounts = accountsData.accounts || [];
  const collected: GoogleGbpLocationItem[] = [];

  for (const account of accounts.slice(0, 5)) {
    const locRes = await fetch(
      `https://mybusinessbusinessinformation.googleapis.com/v1/${account.name}/locations?readMask=name,title,categories,phoneNumbers,websiteUri,storefrontAddress,metadata&pageSize=25`,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
    );
    if (!locRes.ok) continue;
    const locData = (await locRes.json()) as { locations?: RawGbpLocation[] };
    for (const loc of locData.locations || []) {
      if (!loc.title) continue;
      collected.push({
        locationName: loc.name || '',
        businessName: loc.title,
        primaryCategory: loc.categories?.primaryCategory?.displayName || 'Local business',
        phone: loc.phoneNumbers?.primaryPhone || '',
        website: loc.websiteUri || '',
        address: (loc.storefrontAddress?.addressLines || []).join(', '),
        city: loc.storefrontAddress?.locality || '',
        state: loc.storefrontAddress?.administrativeArea || '',
        zip: loc.storefrontAddress?.postalCode || '',
        gbpListingUrl: loc.metadata?.mapsUri || '',
      });
    }
  }

  return collected;
}

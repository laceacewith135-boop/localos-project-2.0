import { auth } from './firebase';

// In-memory session token & active workspace ID (never stored in localStorage/sessionStorage)
let inMemoryLocalToken: string | null = null;
let inMemoryOrgId: number | null = null;

export function setLocalSessionToken(token: string | null) {
  inMemoryLocalToken = token;
}

export function getLocalSessionToken(): string | null {
  return inMemoryLocalToken;
}

export function setActiveOrganizationId(orgId: number | null) {
  inMemoryOrgId = orgId;
}

export function getActiveOrganizationId(): number | null {
  return inMemoryOrgId;
}

async function resolveBearerToken(): Promise<string | null> {
  if (inMemoryLocalToken) {
    return inMemoryLocalToken;
  }
  await auth.authStateReady();
  const firebaseUser = auth.currentUser;
  if (firebaseUser) {
    return firebaseUser.getIdToken();
  }
  return null;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  const { skipAuth = false, ...fetchInit } = options;
  const headers = new Headers(fetchInit.headers);

  if (!skipAuth) {
    const token = await resolveBearerToken();
    if (!token) {
      throw new ApiError('Authentication required.', 401);
    }
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (inMemoryOrgId !== null && !headers.has('X-Organization-Id')) {
    headers.set('X-Organization-Id', String(inMemoryOrgId));
  }

  if (typeof fetchInit.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, { ...fetchInit, headers });
  const text = await response.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!response.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed with status ${response.status}`;
    throw new ApiError(errMsg, response.status);
  }

  return data as T;
}

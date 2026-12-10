import crypto from 'node:crypto';
import { readSecretValue } from './crypto.ts';

export interface PaystackConfig {
  secretKey: string;
  publicKey: string;
  testMode: boolean;
}

export function getConfiguredPaystackCredentials(orgConfig?: Record<string, any>): PaystackConfig {
  const storedSecret =
    orgConfig && typeof orgConfig['secretKey'] === 'string' && orgConfig['secretKey'].trim()
      ? readSecretValue(orgConfig['secretKey']).value
      : '';
  const secretKey = storedSecret || process.env['PAYSTACK_SECRET_KEY']?.trim() || '';
  const publicKey =
    (orgConfig && typeof orgConfig['publicKey'] === 'string' && orgConfig['publicKey'].trim()) ||
    process.env['PAYSTACK_PUBLIC_KEY']?.trim() ||
    '';
  const testMode =
    orgConfig && typeof orgConfig['testMode'] === 'boolean'
      ? orgConfig['testMode']
      : process.env['PAYSTACK_TEST_MODE'] !== 'false';

  return { secretKey, publicKey, testMode };
}

export function verifyPaystackWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secretKey: string,
): boolean {
  if (!signatureHeader || !secretKey) return false;
  try {
    const hash = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex').toLowerCase();
    const provided = signatureHeader.trim().toLowerCase();
    const expectedBuf = Buffer.from(hash, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (expectedBuf.length !== providedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  } catch {
    return false;
  }
}

export async function initializePaystackTransaction(params: {
  email: string;
  amountCents: number;
  currency?: string; // 'USD' or 'KES'
  reference: string;
  callbackUrl?: string;
  secretKey: string;
  metadata?: Record<string, any>;
}): Promise<{ authorizationUrl: string; reference: string; accessCode?: string }> {
  const currency = params.currency === 'KES' ? 'KES' : 'USD';
  const payload = {
    email: params.email,
    amount: params.amountCents,
    currency,
    reference: params.reference,
    callback_url: params.callbackUrl,
    metadata: params.metadata || {},
  };

  const response = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });

  const data = await response.json();
  if (!response.ok || !data.status) {
    throw new Error(data.message || 'Failed to initialize Paystack transaction.');
  }

  return {
    authorizationUrl: data.data.authorization_url,
    reference: data.data.reference,
    accessCode: data.data.access_code,
  };
}

export async function verifyPaystackTransaction(
  reference: string,
  secretKey: string,
): Promise<{
  status: string;
  amountCents: number;
  currency: string;
  customerEmail: string;
  channel: string;
  reference: string;
  metadata: Record<string, any>;
}> {
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });

  const data = await response.json();
  if (!response.ok || !data.status) {
    throw new Error(data.message || 'Failed to verify Paystack transaction.');
  }

  const tx = data.data;
  return {
    status: tx.status,
    amountCents: tx.amount,
    currency: tx.currency,
    customerEmail: tx.customer?.email || '',
    channel: tx.channel || 'card',
    reference: tx.reference,
    metadata: tx.metadata || {},
  };
}

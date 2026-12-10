import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

const ENCRYPTED_PREFIX = 'enc:v1:';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

const SENSITIVE_KEY_EXACT = new Set([
  'secret',
  'secretkey',
  'apikey',
  'apitoken',
  'accesstoken',
  'refreshtoken',
  'clientsecret',
  'webhooksecret',
  'signingsecret',
  'password',
  'smtppass',
  'smtppassword',
  'authtoken',
  'bearertoken',
  'privatekey',
  'token',
  'encryptedsecret',
]);

const REDACTED_MARKER_SUFFIXES = ['configured', 'masked'];

export class EncryptionKeyMissingError extends Error {
  constructor(
    message = 'Server encryption key (APP_ENCRYPTION_KEY) is missing or invalid. Refusing to store secrets unencrypted.',
  ) {
    super(message);
    this.name = 'EncryptionKeyMissingError';
  }
}

/**
 * Parses `APP_ENCRYPTION_KEY` from process.env without any hardcoded fallback.
 * Accepts:
 * - 64-character hex string (32 bytes)
 * - Base64-encoded 32-byte key
 * - Passphrase of at least 32 characters (domain-separated SHA-256 derived)
 */
export function resolveAppEncryptionKey(rawKeyInput?: string): Buffer {
  const rawKey = (rawKeyInput ?? process.env['APP_ENCRYPTION_KEY'] ?? '').trim();
  if (!rawKey) {
    throw new EncryptionKeyMissingError();
  }

  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }

  if (rawKey.length >= 43 && /^[A-Za-z0-9+/=_-]+$/.test(rawKey)) {
    try {
      const normalized = rawKey.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(normalized, 'base64');
      if (decoded.length === 32) {
        return decoded;
      }
    } catch {
      // Fall through to length validation
    }
  }

  if (rawKey.length < 32) {
    throw new EncryptionKeyMissingError(
      'APP_ENCRYPTION_KEY must be a 64-char hex key, 32-byte base64 key, or passphrase of at least 32 characters.',
    );
  }

  return createHash('sha256')
    .update(`localgrowth-os:secrets:v1:${rawKey}`, 'utf8')
    .digest();
}

export function isAppEncryptionConfigured(): boolean {
  try {
    resolveAppEncryptionKey();
    return true;
  } catch {
    return false;
  }
}

export function isEncryptedSecretValue(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX);
}

export function encryptSecret(plaintext: string, rawKeyOverride?: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) {
    throw new Error('Cannot encrypt an empty secret.');
  }
  const key = resolveAppEncryptionKey(rawKeyOverride);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const ciphertext = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${ENCRYPTED_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptSecret(encryptedValue: string, rawKeyOverride?: string): string {
  if (!isEncryptedSecretValue(encryptedValue)) {
    throw new Error('Secret value is not in encrypted envelope format.');
  }
  const parts = encryptedValue.slice(ENCRYPTED_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted secret envelope.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(dataB64, 'base64url');

  if (iv.length !== IV_LENGTH || authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error('Corrupted encrypted secret parameters.');
  }

  const key = resolveAppEncryptionKey(rawKeyOverride);
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}

/**
 * Reads either a modern encrypted envelope (`enc:v1:...`) or a legacy plaintext secret
 * for backward-compatibility prior to DB migration. Never prints or returns raw keys in errors.
 */
export function readSecretValue(
  storedValue: unknown,
  rawKeyOverride?: string,
): { value: string; wasPlaintext: boolean } {
  if (typeof storedValue !== 'string') {
    return { value: '', wasPlaintext: false };
  }
  const trimmed = storedValue.trim();
  if (!trimmed) {
    return { value: '', wasPlaintext: false };
  }
  if (isEncryptedSecretValue(trimmed)) {
    return { value: decryptSecret(trimmed, rawKeyOverride), wasPlaintext: false };
  }
  return { value: trimmed, wasPlaintext: true };
}

export function isSensitiveConfigKey(key: string): boolean {
  const normalized = key.trim().toLowerCase().replace(/[_-]/g, '');
  if (REDACTED_MARKER_SUFFIXES.some((sfx) => normalized.endsWith(sfx))) {
    return false;
  }
  if (SENSITIVE_KEY_EXACT.has(normalized)) {
    return true;
  }
  return (
    normalized.includes('secret') ||
    normalized.includes('password') ||
    normalized.includes('privatekey') ||
    normalized.includes('apikey') ||
    normalized.includes('accesstoken') ||
    normalized.includes('refreshtoken')
  );
}

export function maskSecretPreview(secret: string): string {
  const clean = secret.trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `••••${clean.slice(-4)}`;
}

/**
 * Strips all plaintext and encrypted secret fields from an integration config object
 * before returning to clients or writing workspace exports.
 */
export function redactIntegrationConfig(
  rawConfig: Record<string, unknown> | null | undefined,
): Record<string, string | boolean> {
  if (!rawConfig || typeof rawConfig !== 'object') return {};

  const safe: Record<string, string | boolean> = {};
  for (const [key, val] of Object.entries(rawConfig)) {
    if (isSensitiveConfigKey(key) || isEncryptedSecretValue(val)) {
      if (typeof val === 'string' && val.trim().length > 0) {
        safe[`${key}Configured`] = true;
        if (!safe[`${key}Masked`]) {
          safe[`${key}Masked`] = '••••••••';
        }
      }
      continue;
    }

    if (typeof val === 'string' || typeof val === 'boolean') {
      safe[key] = val;
    }
  }
  return safe;
}

export function sanitizeIntegrationRecord<
  T extends { config: Record<string, unknown> },
>(record: T): Omit<T, 'config'> & { config: Record<string, string | boolean> } {
  return {
    ...record,
    config: redactIntegrationConfig(record.config),
  };
}

export function isRedactedMarkerKey(key: string): boolean {
  const normalized = key.trim().toLowerCase().replace(/[_-]/g, '');
  return REDACTED_MARKER_SUFFIXES.some((sfx) => normalized.endsWith(sfx));
}

export function isMaskedSecretPlaceholder(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return /^([•*]|\u2022){4,}/.test(trimmed) || trimmed === 'REDACTED';
}

/**
 * Merges an incoming client configuration update with existing stored DB config:
 * - Drops UI-only redaction flags (`*Configured`, `*Masked`).
 * - Preserves existing encrypted secrets when omitted or masked by the frontend.
 * - Encrypts new/updated sensitive fields with `APP_ENCRYPTION_KEY` (failing closed if missing).
 */
export function mergeIntegrationConfig(
  existingConfig: Record<string, unknown> | null | undefined,
  incomingConfig: Record<string, string | boolean>,
): Record<string, string | boolean> {
  const existing = existingConfig && typeof existingConfig === 'object' ? existingConfig : {};
  const next: Record<string, string | boolean> = {};

  for (const [key, prevVal] of Object.entries(existing)) {
    if (isRedactedMarkerKey(key)) continue;
    if ((isSensitiveConfigKey(key) || isEncryptedSecretValue(prevVal)) && typeof prevVal === 'string' && prevVal.trim()) {
      next[key] = isEncryptedSecretValue(prevVal) ? prevVal : encryptSecret(prevVal);
    } else if (typeof prevVal === 'string' || typeof prevVal === 'boolean') {
      next[key] = prevVal;
    }
  }

  for (const [key, val] of Object.entries(incomingConfig)) {
    if (isRedactedMarkerKey(key)) continue;

    if (isSensitiveConfigKey(key) || isEncryptedSecretValue(val)) {
      if (typeof val !== 'string') continue;
      const trimmed = val.trim();
      if (!trimmed || isMaskedSecretPlaceholder(trimmed)) {
        // Blank or masked placeholder preserves prior stored encrypted secret
        continue;
      }
      if (isEncryptedSecretValue(trimmed)) {
        // Never trust client-echoed ciphertext as a raw secret overwrite unless matching existing
        if (existing[key] === trimmed) {
          next[key] = trimmed;
        }
        continue;
      }
      next[key] = encryptSecret(trimmed);
      continue;
    }

    next[key] = val;
  }

  return next;
}

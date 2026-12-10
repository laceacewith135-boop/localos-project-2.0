import { lookup } from 'node:dns/promises';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { isPrivateOrReservedIp } from './automation.ts';

export const DEFAULT_N8N_BASE_URL = 'http://127.0.0.1:5678';
const LOCAL_N8N_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function getConfiguredN8nBaseUrl(): string {
  const raw = process.env['N8N_BASE_URL']?.trim();
  return raw || DEFAULT_N8N_BASE_URL;
}

export function getConfiguredN8nApiKey(): string {
  const raw = process.env['N8N_API_KEY']?.trim();
  return raw || '';
}

export async function validateN8nBaseUrl(
  rawUrl: string,
  allowServerEnvHttp = false,
): Promise<{ ok: true; baseUrl: string } | { ok: false; error: string }> {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'n8n base URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid n8n URL format.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'n8n URL must use http:// or https://.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credentials must not be embedded in the n8n URL.' };
  }

  const rawHost = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  const effectivePort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');

  // Local loopback support for Windows/Linux Docker or self-hosted n8n on port 5678
  if (LOCAL_N8N_HOSTS.has(host) || LOCAL_N8N_HOSTS.has(rawHost)) {
    if (effectivePort !== '5678' && effectivePort !== '80' && effectivePort !== '443') {
      return {
        ok: false,
        error: 'Local n8n connections are restricted to standard port 5678.',
      };
    }
    return { ok: true, baseUrl: `${parsed.protocol}//${parsed.host}` };
  }

  if (
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === 'metadata' ||
    host.endsWith('.internal') ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.arpa')
  ) {
    return { ok: false, error: 'Blocked internal or cloud metadata endpoint.' };
  }

  if (!allowServerEnvHttp && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Remote n8n endpoints configured in settings must use https:// (or localhost:5678 locally).',
    };
  }

  if (isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: 'Private or reserved IP addresses are not permitted.' };
    }
    return { ok: true, baseUrl: `${parsed.protocol}//${parsed.host}` };
  }

  try {
    const records = await lookup(host, { all: true });
    if (records.length === 0) {
      return { ok: false, error: 'Could not resolve n8n host.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, error: 'n8n host resolves to a restricted private IP.' };
      }
    }
  } catch {
    return { ok: false, error: 'Could not resolve n8n hostname.' };
  }

  return { ok: true, baseUrl: `${parsed.protocol}//${parsed.host}` };
}

export interface N8nStatusResult {
  reachable: boolean;
  baseUrl: string;
  version?: string;
  activeWorkflowsCount?: number;
  error: string;
}

export async function checkN8nStatus(
  customBaseUrl?: string,
  customApiKey?: string,
): Promise<N8nStatusResult> {
  const serverEnvUrl = process.env['N8N_BASE_URL']?.trim();
  const rawTarget = customBaseUrl?.trim() || getConfiguredN8nBaseUrl();
  const apiKey = customApiKey?.trim() || getConfiguredN8nApiKey();

  const validation = await validateN8nBaseUrl(
    rawTarget,
    Boolean(serverEnvUrl && rawTarget.replace(/\/+$/, '') === serverEnvUrl.replace(/\/+$/, '')),
  );
  if (!validation.ok) {
    return {
      reachable: false,
      baseUrl: rawTarget,
      error: validation.error,
    };
  }

  const correlationId = randomUUID();
  const headers: Record<string, string> = {
    'X-Correlation-ID': correlationId,
  };
  if (apiKey) {
    headers['X-N8N-API-KEY'] = apiKey;
  }

  try {
    // Try pinging workflows endpoint (n8n standard REST API)
    const res = await fetch(`${validation.baseUrl}/api/v1/workflows?limit=1`, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        reachable: false,
        baseUrl: validation.baseUrl,
        error: 'Authentication failed: Invalid n8n API key.',
      };
    }

    if (!res.ok) {
      return {
        reachable: false,
        baseUrl: validation.baseUrl,
        error: `n8n server returned HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as { data?: Array<unknown>; count?: number };
    const workflowsList = data.data || [];
    const activeWorkflowsCount = Array.isArray(workflowsList) ? workflowsList.length : 0;

    return {
      reachable: true,
      baseUrl: validation.baseUrl,
      activeWorkflowsCount,
      error: '',
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Connection failed';
    return {
      reachable: false,
      baseUrl: validation.baseUrl,
      error: `Could not reach n8n at ${validation.baseUrl} (${detail}). Ensure n8n is running and N8N_API_KEY is configured.`,
    };
  }
}

export interface N8nWorkflowSummary {
  id: string;
  name: string;
  active: boolean;
  updatedAt?: string;
  tags?: Array<{ id: string; name: string }>;
}

export async function listN8nWorkflows(
  customBaseUrl?: string,
  customApiKey?: string,
): Promise<{ ok: true; workflows: N8nWorkflowSummary[] } | { ok: false; error: string }> {
  const serverEnvUrl = process.env['N8N_BASE_URL']?.trim();
  const rawTarget = customBaseUrl?.trim() || getConfiguredN8nBaseUrl();
  const apiKey = customApiKey?.trim() || getConfiguredN8nApiKey();

  const validation = await validateN8nBaseUrl(
    rawTarget,
    Boolean(serverEnvUrl && rawTarget.replace(/\/+$/, '') === serverEnvUrl.replace(/\/+$/, '')),
  );
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  const headers: Record<string, string> = {
    'X-Correlation-ID': randomUUID(),
  };
  if (apiKey) {
    headers['X-N8N-API-KEY'] = apiKey;
  }

  try {
    const res = await fetch(`${validation.baseUrl}/api/v1/workflows`, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });

    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: 'Authentication failed: Invalid n8n API key.' };
    }

    if (!res.ok) {
      return { ok: false, error: `n8n returned HTTP ${res.status} when listing workflows.` };
    }

    const payload = (await res.json()) as { data?: Array<Record<string, unknown>> };
    const rawItems = payload.data || [];
    const workflows: N8nWorkflowSummary[] = rawItems.map((item) => ({
      id: String(item['id'] || ''),
      name: String(item['name'] || 'Untitled Workflow'),
      active: Boolean(item['active']),
      updatedAt: typeof item['updatedAt'] === 'string' ? item['updatedAt'] : undefined,
      tags: Array.isArray(item['tags'])
        ? item['tags'].map((t: any) => ({ id: String(t.id || ''), name: String(t.name || '') }))
        : [],
    }));

    return { ok: true, workflows };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to fetch workflows from n8n: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

export async function getN8nWorkflowDetails(
  workflowId: string,
  customBaseUrl?: string,
  customApiKey?: string,
): Promise<{ ok: true; workflow: Record<string, unknown> } | { ok: false; error: string }> {
  const cleanId = workflowId.trim();
  if (!cleanId) {
    return { ok: false, error: 'Workflow ID is required.' };
  }

  const serverEnvUrl = process.env['N8N_BASE_URL']?.trim();
  const rawTarget = customBaseUrl?.trim() || getConfiguredN8nBaseUrl();
  const apiKey = customApiKey?.trim() || getConfiguredN8nApiKey();

  const validation = await validateN8nBaseUrl(
    rawTarget,
    Boolean(serverEnvUrl && rawTarget.replace(/\/+$/, '') === serverEnvUrl.replace(/\/+$/, '')),
  );
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  const headers: Record<string, string> = {
    'X-Correlation-ID': randomUUID(),
  };
  if (apiKey) {
    headers['X-N8N-API-KEY'] = apiKey;
  }

  try {
    const res = await fetch(`${validation.baseUrl}/api/v1/workflows/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });

    if (res.status === 404) {
      return { ok: false, error: 'n8n workflow not found.' };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: 'Authentication failed: Invalid n8n API key.' };
    }
    if (!res.ok) {
      return { ok: false, error: `n8n returned HTTP ${res.status}.` };
    }

    const workflow = (await res.json()) as Record<string, unknown>;
    return { ok: true, workflow };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to fetch workflow details: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

export async function executeN8nWorkflow(
  workflowId: string,
  payload?: Record<string, unknown>,
  customBaseUrl?: string,
  customApiKey?: string,
): Promise<{ ok: true; executionId?: string; data?: unknown } | { ok: false; error: string }> {
  const cleanId = workflowId.trim();
  if (!cleanId) {
    return { ok: false, error: 'Workflow ID is required.' };
  }

  const serverEnvUrl = process.env['N8N_BASE_URL']?.trim();
  const rawTarget = customBaseUrl?.trim() || getConfiguredN8nBaseUrl();
  const apiKey = customApiKey?.trim() || getConfiguredN8nApiKey();

  const validation = await validateN8nBaseUrl(
    rawTarget,
    Boolean(serverEnvUrl && rawTarget.replace(/\/+$/, '') === serverEnvUrl.replace(/\/+$/, '')),
  );
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Correlation-ID': randomUUID(),
  };
  if (apiKey) {
    headers['X-N8N-API-KEY'] = apiKey;
  }

  try {
    const res = await fetch(`${validation.baseUrl}/api/v1/workflows/${encodeURIComponent(cleanId)}/execute`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload || {}),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: `n8n execution failed (HTTP ${res.status}): ${errText.slice(0, 200)}` };
    }

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const executionId = typeof data['executionId'] === 'string' ? data['executionId'] : undefined;
    return { ok: true, executionId, data };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to execute n8n workflow: ${err instanceof Error ? err.message : 'Network error'}`,
    };
  }
}

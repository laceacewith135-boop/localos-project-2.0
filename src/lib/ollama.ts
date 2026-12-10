import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateOrReservedIp } from './automation.ts';

export const DEFAULT_OLLAMA_MODEL = 'qwen3:4b';
export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

const MODEL_NAME_REGEX = /^[a-zA-Z0-9._:/-]{1,80}$/;
const LOCAL_OLLAMA_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function getConfiguredOllamaBaseUrl(): string {
  const raw = process.env['OLLAMA_BASE_URL']?.trim();
  return raw || DEFAULT_OLLAMA_BASE_URL;
}

export function getConfiguredOllamaModel(): string {
  const raw = process.env['OLLAMA_MODEL']?.trim();
  return raw && MODEL_NAME_REGEX.test(raw) ? raw : DEFAULT_OLLAMA_MODEL;
}

export function sanitizeOllamaModelName(rawModel?: string | null): string {
  const candidate = (rawModel || '').trim();
  if (!candidate) return getConfiguredOllamaModel();
  if (!MODEL_NAME_REGEX.test(candidate)) {
    throw new Error('Invalid Ollama model tag format.');
  }
  return candidate;
}

export function stripThinkBlocks(rawContent: string): { answer: string; reasoning: string } {
  const reasoningParts: string[] = [];
  const cleaned = rawContent
    .replace(/<think>([\s\S]*?)<\/think>/gi, (_match, inner: string) => {
      const trimmed = inner.trim();
      if (trimmed) reasoningParts.push(trimmed);
      return '';
    })
    .trim();

  return {
    answer: cleaned || rawContent.trim(),
    reasoning: reasoningParts.join('\n\n'),
  };
}

export async function validateOllamaBaseUrl(
  rawUrl: string,
  allowServerEnvHttp = false,
): Promise<{ ok: true; baseUrl: string } | { ok: false; error: string }> {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'Ollama base URL is required.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid Ollama URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Ollama URL must use http:// or https://.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Credentials must not be embedded in the Ollama URL.' };
  }

  const rawHost = parsed.hostname.replace(/\.+$/, '').toLowerCase();
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  const effectivePort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');

  // Local self-hosted Ollama on Windows/Linux runs on localhost:11434 or 127.0.0.1:11434
  if (LOCAL_OLLAMA_HOSTS.has(host) || LOCAL_OLLAMA_HOSTS.has(rawHost)) {
    if (effectivePort !== '11434') {
      return {
        ok: false,
        error: 'Local Ollama connections are restricted to standard port 11434.',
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
    return { ok: false, error: 'Blocked internal or metadata endpoint.' };
  }

  if (!allowServerEnvHttp && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Remote Ollama endpoints configured in settings must use https:// (or localhost:11434 locally).',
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
      return { ok: false, error: 'Could not resolve Ollama host.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { ok: false, error: 'Ollama host resolves to a restricted private IP.' };
      }
    }
  } catch {
    return { ok: false, error: 'Could not resolve Ollama hostname.' };
  }

  return { ok: true, baseUrl: `${parsed.protocol}//${parsed.host}` };
}

export interface OllamaStatusResult {
  reachable: boolean;
  baseUrl: string;
  defaultModel: string;
  installedModels: string[];
  modelReady: boolean;
  error: string;
}

export async function checkOllamaStatus(customBaseUrl?: string): Promise<OllamaStatusResult> {
  const serverEnvUrl = process.env['OLLAMA_BASE_URL']?.trim();
  const rawTarget = customBaseUrl?.trim() || getConfiguredOllamaBaseUrl();
  const defaultModel = getConfiguredOllamaModel();

  const validation = await validateOllamaBaseUrl(
    rawTarget,
    Boolean(serverEnvUrl && rawTarget.replace(/\/+$/, '') === serverEnvUrl.replace(/\/+$/, '')),
  );
  if (!validation.ok) {
    return {
      reachable: false,
      baseUrl: rawTarget,
      defaultModel,
      installedModels: [],
      modelReady: false,
      error: validation.error,
    };
  }

  try {
    const res = await fetch(`${validation.baseUrl}/api/tags`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });

    if (!res.ok) {
      return {
        reachable: false,
        baseUrl: validation.baseUrl,
        defaultModel,
        installedModels: [],
        modelReady: false,
        error: `Ollama returned HTTP ${res.status} on /api/tags.`,
      };
    }

    const data = (await res.json()) as {
      models?: Array<{ name?: string; model?: string }>;
    };
    const installedModels = (data.models || [])
      .map((m) => String(m.name || m.model || '').trim())
      .filter(Boolean);

    const normalizedTarget = defaultModel.toLowerCase();
    const modelReady = installedModels.some(
      (name) =>
        name.toLowerCase() === normalizedTarget ||
        name.toLowerCase().startsWith(`${normalizedTarget}:`),
    );

    return {
      reachable: true,
      baseUrl: validation.baseUrl,
      defaultModel,
      installedModels,
      modelReady,
      error: modelReady
        ? ''
        : `Ollama is running, but "${defaultModel}" is not pulled yet. Run: ollama pull ${defaultModel}`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Connection failed';
    return {
      reachable: false,
      baseUrl: validation.baseUrl,
      defaultModel,
      installedModels: [],
      modelReady: false,
      error: `Could not reach Ollama at ${validation.baseUrl} (${detail}). Run "ollama serve" locally or configure OLLAMA_BASE_URL.`,
    };
  }
}

export interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: Array<{
    function: {
      name: string;
      arguments: Record<string, unknown> | string;
    };
  }>;
}

export interface OllamaToolSchema {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

export type OllamaChatResult =
  | {
      ok: true;
      baseUrl: string;
      model: string;
      answer: string;
      reasoning: string;
      toolCalls: Array<{ name: string; arguments: Record<string, unknown> }>;
      supportsTools: boolean;
      durationMs: number;
    }
  | {
      ok: false;
      baseUrl: string;
      model: string;
      error: string;
      aborted?: boolean;
      unsupportedTools?: boolean;
      durationMs: number;
    };

function buildCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Ollama request timed out.')), timeoutMs);
  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Task cancelled by user.'));
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export async function chatWithOllama(params: {
  baseUrl?: string;
  model?: string;
  messages: OllamaChatMessage[];
  tools?: OllamaToolSchema[];
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<OllamaChatResult> {
  const startedAt = Date.now();
  const serverEnvUrl = process.env['OLLAMA_BASE_URL']?.trim();
  const rawTarget = params.baseUrl?.trim() || getConfiguredOllamaBaseUrl();
  const model = sanitizeOllamaModelName(params.model);

  const validation = await validateOllamaBaseUrl(
    rawTarget,
    Boolean(serverEnvUrl && rawTarget.replace(/\/+$/, '') === serverEnvUrl.replace(/\/+$/, '')),
  );
  if (!validation.ok) {
    return {
      ok: false,
      baseUrl: rawTarget,
      model,
      error: validation.error,
      durationMs: Date.now() - startedAt,
    };
  }

  const invoke = async (withTools: boolean): Promise<OllamaChatResult> => {
    const { signal, cleanup } = buildCombinedSignal(params.timeoutMs ?? 60_000, params.signal);
    try {
      const bodyPayload: Record<string, unknown> = {
        model,
        stream: false,
        messages: params.messages,
        options: {
          temperature: params.temperature ?? 0.3,
        },
      };
      if (withTools && params.tools && params.tools.length > 0) {
        bodyPayload['tools'] = params.tools;
      }

      const res = await fetch(`${validation.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        signal,
        body: JSON.stringify(bodyPayload),
      });

      const durationMs = Date.now() - startedAt;
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const unsupportedTools =
          withTools &&
          (res.status === 400 || errText.toLowerCase().includes('does not support tools'));
        return {
          ok: false,
          baseUrl: validation.baseUrl,
          model,
          error: `Ollama HTTP ${res.status}: ${errText.slice(0, 240) || 'Model invocation failed'}`,
          unsupportedTools,
          durationMs,
        };
      }

      const payload = (await res.json()) as {
        message?: {
          content?: string;
          tool_calls?: Array<{
            function?: {
              name?: string;
              arguments?: Record<string, unknown> | string;
            };
          }>;
        };
        response?: string;
        error?: string;
      };

      if (payload.error) {
        const unsupportedTools =
          withTools && payload.error.toLowerCase().includes('does not support tools');
        return {
          ok: false,
          baseUrl: validation.baseUrl,
          model,
          error: payload.error,
          unsupportedTools,
          durationMs,
        };
      }

      const rawToolCalls = payload.message?.tool_calls ?? [];
      const parsedToolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
      for (const tc of rawToolCalls) {
        const name = tc.function?.name?.trim();
        if (!name) continue;
        let args: Record<string, unknown> = {};
        if (typeof tc.function?.arguments === 'string') {
          try {
            const parsed = JSON.parse(tc.function.arguments);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              args = parsed as Record<string, unknown>;
            }
          } catch {
            args = {};
          }
        } else if (
          tc.function?.arguments &&
          typeof tc.function.arguments === 'object' &&
          !Array.isArray(tc.function.arguments)
        ) {
          args = tc.function.arguments;
        }
        parsedToolCalls.push({ name, arguments: args });
      }

      const rawContent = String(payload.message?.content || payload.response || '').trim();
      if (!rawContent && parsedToolCalls.length === 0) {
        return {
          ok: false,
          baseUrl: validation.baseUrl,
          model,
          error: 'Ollama returned an empty response.',
          durationMs,
        };
      }

      const { answer, reasoning } = stripThinkBlocks(rawContent);
      return {
        ok: true,
        baseUrl: validation.baseUrl,
        model,
        answer: rawContent ? answer : '',
        reasoning,
        toolCalls: parsedToolCalls,
        supportsTools: withTools,
        durationMs,
      };
    } catch (err) {
      const aborted = Boolean(params.signal?.aborted);
      return {
        ok: false,
        baseUrl: validation.baseUrl,
        model,
        aborted,
        error: aborted
          ? 'Task cancelled.'
          : `Ollama unavailable at ${validation.baseUrl}: ${
              err instanceof Error ? err.message : 'Network error'
            }. Start Ollama with "ollama pull ${model} && ollama serve".`,
        durationMs: Date.now() - startedAt,
      };
    } finally {
      cleanup();
    }
  };

  const useTools = Boolean(params.tools && params.tools.length > 0);
  const firstAttempt = await invoke(useTools);
  if (!firstAttempt.ok && firstAttempt.unsupportedTools && !params.signal?.aborted) {
    // Seamless fallback: retry without native `tools` so JSON-based orchestration handles the model
    const fallbackAttempt = await invoke(false);
    if (fallbackAttempt.ok) {
      return { ...fallbackAttempt, supportsTools: false };
    }
    return fallbackAttempt;
  }
  return firstAttempt;
}

export async function generateWithOllama(params: {
  baseUrl?: string;
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  signal?: AbortSignal;
}): Promise<
  | {
      ok: true;
      baseUrl: string;
      model: string;
      answer: string;
      reasoning: string;
      durationMs: number;
    }
  | { ok: false; baseUrl: string; model: string; error: string; durationMs: number }
> {
  const result = await chatWithOllama({
    baseUrl: params.baseUrl,
    model: params.model,
    messages: [
      { role: 'system', content: params.systemPrompt },
      { role: 'user', content: params.userPrompt },
    ],
    temperature: 0.5,
    signal: params.signal,
  });

  if (!result.ok) {
    return {
      ok: false,
      baseUrl: result.baseUrl,
      model: result.model,
      error: result.error,
      durationMs: result.durationMs,
    };
  }

  return {
    ok: true,
    baseUrl: result.baseUrl,
    model: result.model,
    answer: result.answer,
    reasoning: result.reasoning,
    durationMs: result.durationMs,
  };
}

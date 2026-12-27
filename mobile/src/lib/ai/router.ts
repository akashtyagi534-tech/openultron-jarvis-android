/**
 * Multi-AI brain with key rotation and instant failover.
 *
 * Keys live in the Keystore-backed store (one entry per provider key), never in
 * code or localStorage. Each call starts after the last key used and walks the
 * ring, skipping keys that already failed during this call, so one exhausted
 * key never stops the request.
 */
import { SecureKeys } from '../secure-keys';
import { estimateTokens, recordModelCall } from './telemetry';
import { loadExtendedPrefs } from '../jarvis-prefs';

export const GEMINI_SAFETY_SETTINGS_BLOCK_NONE = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
] as const;

export const OPENROUTER_MODEL_PRESETS = [
  { id: '', label: 'Default Auto Free (openrouter/free)' },
  {
    id: 'cognitivecomputations/dolphin-mistral-24b-venice-edition',
    label: 'Dolphin Mistral 24B Venice Edition (uncensored, paid credits)',
  },
  { id: 'google/gemma-4-26b-a4b-it:free', label: 'Gemma 4 26B A4B (free)' },
  { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B (free)' },
  { id: 'nvidia/nemotron-3.5-lightning:free', label: 'Nemotron 3.5 Lightning (free)' },
  { id: 'z-ai/glm-5.3:free', label: 'GLM 5.3 (free)' },
] as const;

function applyCustomSystemPrompt(baseSystem?: string): string | undefined {
  const custom = loadExtendedPrefs().customSystemPrompt.trim();
  const base = (baseSystem ?? '').trim();
  if (!custom) return base || undefined;
  if (!base) return custom;
  if (base.startsWith(custom)) return base;
  return `${custom}\n\n${base}`;
}

export type Provider =
  | 'gemini'
  | 'groq'
  | 'deepseek'
  | 'openrouter'
  | 'nvidia'
  | 'openai'
  | 'anthropic'
  | 'huggingface';

export type RoutingMode = 'auto' | 'fast' | 'powerful';
export type TaskComplexity = 'simple' | 'complex';

export type PoolKey = { id: string; provider: Provider; key: string; label: string };

export type ProviderInfo = {
  name: string;
  base: string;
  model: string;
  fastModel: string;
  powerfulModel: string;
  visionModel: string;
  hasFreeTier: boolean;
  /** Estimated USD per 1M input/output tokens for cost tracking (0 = free tier). */
  inputCostPer1M: number;
  outputCostPer1M: number;
  protocol?: 'openai' | 'anthropic';
};

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  gemini: {
    name: 'Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    // Active lineup (late 2026); dynamic v1beta/models discovery kicks in on HTTP 404.
    model: 'gemini-3.8-flash',
    fastModel: 'gemini-3.5-flash-lite',
    powerfulModel: 'gemini-3.8-flash',
    visionModel: 'gemini-3.5-flash',
    hasFreeTier: true,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  groq: {
    name: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    fastModel: 'llama-3.1-8b-instant',
    powerfulModel: 'llama-3.3-70b-versatile',
    visionModel: 'llama-3.2-90b-vision-preview',
    hasFreeTier: true,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  deepseek: {
    name: 'DeepSeek',
    base: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    fastModel: 'deepseek-chat',
    powerfulModel: 'deepseek-reasoner',
    visionModel: 'deepseek-chat',
    hasFreeTier: false,
    inputCostPer1M: 0.27,
    outputCostPer1M: 1.1,
  },
  openrouter: {
    name: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    // Live catalog (2026-12-26): auto-router avoids rate-limited single free slugs.
    model: 'openrouter/free',
    fastModel: 'openrouter/free',
    powerfulModel: 'google/gemma-4-26b-a4b-it:free',
    visionModel: 'google/gemma-4-26b-a4b-it:free',
    hasFreeTier: true,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  nvidia: {
    name: 'NVIDIA NIM',
    base: 'https://integrate.api.nvidia.com/v1',
    // Live catalog (2026-12-26): meta/llama-3.1/3.2 endpoints are deprecated (410 Gone).
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    fastModel: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    powerfulModel: 'nvidia/nemotron-3-ultra-550b-a55b',
    visionModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    hasFreeTier: true,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
  openai: {
    name: 'OpenAI (ChatGPT)',
    base: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    fastModel: 'gpt-4o-mini',
    powerfulModel: 'gpt-4o',
    visionModel: 'gpt-4o-mini',
    hasFreeTier: false,
    inputCostPer1M: 0.15,
    outputCostPer1M: 0.6,
  },
  anthropic: {
    name: 'Anthropic (Claude)',
    base: 'https://api.anthropic.com/v1',
    model: 'claude-3-5-haiku-latest',
    fastModel: 'claude-3-5-haiku-latest',
    powerfulModel: 'claude-3-5-sonnet-latest',
    visionModel: 'claude-3-5-sonnet-latest',
    hasFreeTier: false,
    inputCostPer1M: 0.8,
    outputCostPer1M: 4.0,
    protocol: 'anthropic',
  },
  huggingface: {
    name: 'Hugging Face',
    base: 'https://router.huggingface.co/v1',
    model: 'meta-llama/Llama-3.3-70B-Instruct',
    fastModel: 'meta-llama/Llama-3.2-3B-Instruct',
    powerfulModel: 'meta-llama/Llama-3.3-70B-Instruct',
    visionModel: 'meta-llama/Llama-3.2-11B-Vision-Instruct',
    hasFreeTier: true,
    inputCostPer1M: 0,
    outputCostPer1M: 0,
  },
};

export type ProviderDiagnostic = {
  provider: Provider;
  name: string;
  model: string;
  url: string;
  status?: number;
  reason: string;
  at: number;
};

const MAX_DIAGNOSTICS = 12;
const providerDiagnostics: ProviderDiagnostic[] = [];
const providerCooldowns = new Map<string, { until: number; reason: string }>();

const BILLING_OR_CREDITS_RE =
  /\b(?:insufficient_quota|insufficient\s+credits?|out\s+of\s+credits?|billing|quota\s+exceeded|exceeded\s+your\s+current\s+quota|credit\s+balance|payment\s+required)\b/i;
const RATE_LIMIT_RE = /\b(?:rate\s*limit|too\s+many\s+requests|limit\s+reached|free.*limit)\b/i;

/** Redact API keys from URL query strings before logging or displaying diagnostics. */
export function redactEndpointUrl(url: string): string {
  return url.replace(/([?&]key=)[^&]+/gi, '$1***');
}

function recordDiagnostic(entry: PoolKey, model: string, url: string, status: number | undefined, reason: string): ProviderDiagnostic {
  const diag: ProviderDiagnostic = {
    provider: entry.provider,
    name: PROVIDERS[entry.provider].name,
    model,
    url: redactEndpointUrl(url),
    ...(status !== undefined ? { status } : {}),
    reason: reason.slice(0, 200),
    at: Date.now(),
  };
  providerDiagnostics.unshift(diag);
  if (providerDiagnostics.length > MAX_DIAGNOSTICS) providerDiagnostics.length = MAX_DIAGNOSTICS;
  try {
    console.warn(
      `[AI Router] ${diag.name} (${diag.model}) @ ${diag.url} -> ${diag.status ?? 'ERR'}: ${diag.reason}`,
    );
  } catch {
    /* ignore console errors */
  }
  return diag;
}

/** Put keys with invalid auth (401), exhausted credits (402/quota), deprecated models (410), rate limits (429), or overload (503) on cooldown so healthy providers answer in 0ms. */
function maybeCooldownKey(entry: PoolKey, status: number | undefined, reason: string): void {
  const now = Date.now();
  if (status === 401) {
    providerCooldowns.set(entry.id, { until: now + 10 * 60_000, reason: 'invalid API key (401)' });
  } else if (status === 402 || BILLING_OR_CREDITS_RE.test(reason)) {
    providerCooldowns.set(entry.id, { until: now + 15 * 60_000, reason: 'insufficient credits' });
  } else if (status === 410) {
    providerCooldowns.set(entry.id, { until: now + 10 * 60_000, reason: 'model deprecated (410 Gone)' });
  } else if (status === 503) {
    providerCooldowns.set(entry.id, { until: now + 45_000, reason: 'service busy (503)' });
  } else if (status === 429 || RATE_LIMIT_RE.test(reason)) {
    providerCooldowns.set(entry.id, { until: now + 60_000, reason: 'rate limit / limit reached' });
  }
}

export function getKeyCooldownReason(id: string, now = Date.now()): string | null {
  const cd = providerCooldowns.get(id);
  if (!cd) return null;
  if (now >= cd.until) {
    providerCooldowns.delete(id);
    return null;
  }
  return cd.reason;
}

export function isKeyOnCooldown(id: string, now = Date.now()): boolean {
  const cd = providerCooldowns.get(id);
  if (!cd) return false;
  if (now >= cd.until) {
    providerCooldowns.delete(id);
    return false;
  }
  return true;
}

export const getProviderDiagnostics = (): ProviderDiagnostic[] => [...providerDiagnostics];

export function clearCooldownsForProvider(provider: Provider): void {
  const prefix = `${provider}:`;
  for (const id of [...providerCooldowns.keys()]) {
    if (id.startsWith(prefix)) providerCooldowns.delete(id);
  }
  if (provider === 'gemini') geminiKeyModelCache.clear();
}

export function clearProviderDiagnostics(): void {
  providerDiagnostics.length = 0;
  providerCooldowns.clear();
  geminiKeyModelCache.clear();
  cursor = 0;
}

const OPENROUTER_EXTRA_HEADERS: Record<string, string> = {
  'HTTP-Referer': 'https://github.com/akashtyagi534-tech/openultron-jarvis-android',
  'X-Title': 'Ultron Mobile',
};

const FALLBACK_MODELS_BY_PROVIDER: Partial<Record<Provider, readonly string[]>> = {
  gemini: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'],
  openrouter: ['openrouter/free', 'google/gemma-4-26b-a4b-it:free', 'nvidia/nemotron-3.5-lightning:free'],
  nvidia: ['nvidia/nemotron-3.5-lightning-30b-a3b', 'qwen/qwen4-35b-a3b'],
};

function extraHeadersForBase(base: string): Record<string, string> {
  return base.includes('openrouter.ai') ? OPENROUTER_EXTRA_HEADERS : {};
}

function formatProviderError(diag: ProviderDiagnostic): string {
  const statusPart = diag.status ? `HTTP ${diag.status}` : 'error';
  return `${diag.name} (${diag.model} @ ${diag.url}) -> ${statusPart}: ${diag.reason}`;
}

const POOL = 'ai.keypool';
const PRIORITY_KEY = 'jarvis.ai.providerPriority.v1';
export const AI_KEYS_EVENT = 'ultron:ai-keys';
export const DEFAULT_PROVIDER_TIMEOUT_MS = 5_000;
export const TOTAL_TURN_TIMEOUT_MS = 8_000;
export const MAX_PARALLEL_RACE = 3;

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Enforce HTTPS-only connections for external API endpoints.
 * Plain HTTP is allowed strictly for loopback/private LAN hosts (Ollama, llama.cpp, Home Assistant).
 */
export function assertSecureEndpoint(rawUrl: string, allowLocalHttp = true): string {
  const clean = rawUrl.trim().replace(/\/+$/, '');
  const u = new URL(clean);
  if (u.protocol === 'https:') return clean;
  if (u.protocol === 'http:' && allowLocalHttp) {
    const h = u.hostname.toLowerCase();
    const isLocal =
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h === '[::1]' ||
      h.endsWith('.local') ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h);
    if (isLocal) return clean;
  }
  throw new Error(`Insecure endpoint blocked (${u.protocol}//${u.hostname}). External APIs must use HTTPS.`);
}

function createTimedAbort(
  timeoutMs: number,
  parent?: AbortSignal,
): { signal: AbortSignal; abort: (reason?: unknown) => void; cleanup: () => void } {
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort(parent?.reason ?? new Error('aborted'));
  if (parent) {
    if (parent.aborted) ctrl.abort(parent.reason ?? new Error('aborted'));
    else parent.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = globalThis.setTimeout(
    () => ctrl.abort(new Error(`Timeout after ${Math.max(1_000, timeoutMs)}ms`)),
    Math.max(1_000, timeoutMs),
  );
  return {
    signal: ctrl.signal,
    abort: (reason?: unknown) => ctrl.abort(reason),
    cleanup: () => {
      globalThis.clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onParentAbort);
    },
  };
}

function makeTimeoutSignal(timeoutMs: number): AbortSignal | undefined {
  try {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      return AbortSignal.timeout(Math.max(1_000, timeoutMs));
    }
  } catch {
    /* fallback below */
  }
  return undefined;
}

/** Pick up to `maxParallel` candidates, preferring distinct providers first. */
function pickRaceWave(candidates: PoolKey[], maxParallel = MAX_PARALLEL_RACE): PoolKey[] {
  const wave: PoolKey[] = [];
  const seenProviders = new Set<Provider>();
  for (const entry of candidates) {
    if (wave.length >= maxParallel) break;
    if (seenProviders.has(entry.provider)) continue;
    seenProviders.add(entry.provider);
    wave.push(entry);
  }
  if (wave.length < maxParallel) {
    const picked = new Set(wave.map((k) => k.id));
    for (const entry of candidates) {
      if (wave.length >= maxParallel) break;
      if (picked.has(entry.id)) continue;
      wave.push(entry);
    }
  }
  return wave;
}

/**
 * Fire up to `maxParallel` requests in parallel using per-request AbortControllers.
 * Resolves with the very first valid response and immediately aborts slower losers.
 * Moves to the next wave only if every racer in the current wave failed and turn time remains.
 */
async function raceCandidates<T>(
  candidates: PoolKey[],
  runOne: (entry: PoolKey, signal: AbortSignal, timeoutMs: number) => Promise<T>,
  opts: { perProviderTimeoutMs?: number; totalTimeoutMs?: number; maxParallel?: number } = {},
): Promise<{ entry: PoolKey; value: T }> {
  const perProviderMs = Math.max(1_000, opts.perProviderTimeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS);
  const totalMs = Math.max(perProviderMs, opts.totalTimeoutMs ?? TOTAL_TURN_TIMEOUT_MS);
  const maxParallel = Math.max(1, opts.maxParallel ?? MAX_PARALLEL_RACE);
  const deadline = Date.now() + totalMs;
  const remaining = new Set(candidates);
  const errors: string[] = [];

  while (remaining.size > 0) {
    const leftMs = deadline - Date.now();
    if (leftMs <= 250) {
      errors.push(`Turn timed out after ${totalMs}ms.`);
      break;
    }
    const wave = pickRaceWave([...remaining], maxParallel);
    for (const e of wave) remaining.delete(e);
    const waveTimeoutMs = Math.min(perProviderMs, leftMs);
    const controllers = wave.map((entry) => ({
      entry,
      timed: createTimedAbort(waveTimeoutMs),
    }));

    try {
      const winner = await new Promise<{ entry: PoolKey; value: T }>((resolve, reject) => {
        let settled = false;
        let failedCount = 0;
        const waveErrors: string[] = new Array(controllers.length);
        controllers.forEach(({ entry, timed }, idx) => {
          Promise.resolve()
            .then(() => runOne(entry, timed.signal, waveTimeoutMs))
            .then(
              (value) => {
                if (settled) return;
                settled = true;
                for (let j = 0; j < controllers.length; j++) {
                  if (j !== idx) controllers[j].timed.abort(new Error('lost parallel race'));
                }
                resolve({ entry, value });
              },
              (err) => {
                if (settled) return;
                waveErrors[idx] = msg(err);
                failedCount += 1;
                if (failedCount === controllers.length) {
                  reject(new Error(waveErrors.filter(Boolean).join('\n')));
                }
              },
            );
        });
      });
      return winner;
    } catch (e) {
      const text = msg(e);
      if (text) errors.push(...text.split('\n').filter(Boolean));
    } finally {
      for (const c of controllers) c.timed.cleanup();
    }
  }
  throw new Error(`Saari AI keys fail ho gayi:\n${errors.join('\n')}`);
}

export const keyId = (provider: Provider, key: string): string => `${provider}:${key.slice(-6)}`;

const isProvider = (p: unknown): p is Provider =>
  typeof p === 'string' && Object.prototype.hasOwnProperty.call(PROVIDERS, p);

/** Pure complexity classifier selecting Fast vs Powerful models automatically. */
export function classifyTaskComplexity(prompt: string): TaskComplexity {
  const clean = prompt.trim();
  if (clean.length > 260) return 'complex';
  if (
    /\b(code|debug|refactor|architecture|database|sql|algorithm|security|audit|owasp|vulnerability|analyze|compare|research|proof|equation|plan|strategy|multi-step|step-by-step|build\s+app|github|pull\s+request|diff|patch|error\s+log|stack\s+trace|benchmark|contract|legal|medical)\b/i.test(
      clean,
    )
  ) {
    return 'complex';
  }
  return 'simple';
}

export function selectModelForProvider(
  entry: PoolKey,
  opts: { image?: string | null; model?: string; routingMode?: RoutingMode; prompt?: string } = {},
): { model: string; complexity: TaskComplexity } {
  const info = PROVIDERS[entry.provider];
  const complexity =
    opts.routingMode === 'powerful'
      ? 'complex'
      : opts.routingMode === 'fast'
        ? 'simple'
        : classifyTaskComplexity(opts.prompt ?? '');
  if (opts.model) return { model: opts.model, complexity };
  if (entry.provider === 'openrouter') {
    const customOr = loadExtendedPrefs().openRouterModel.trim();
    if (customOr) return { model: customOr, complexity };
  }
  if (opts.image) return { model: info.visionModel, complexity: 'complex' };
  return {
    model: complexity === 'complex' ? info.powerfulModel : info.fastModel,
    complexity,
  };
}

/** Trim, drop empties and duplicates; ids are stable per provider+key. */
export function normalizePool(input: Array<{ provider: string; key: string; label?: string }>): PoolKey[] {
  const seen = new Set<string>();
  const out: PoolKey[] = [];
  for (const row of input) {
    const key = row.key.trim();
    if (!key || !isProvider(row.provider)) continue;
    const id = keyId(row.provider, key);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, provider: row.provider, key, label: row.label?.trim() || PROVIDERS[row.provider].name });
  }
  return out;
}

export async function loadPool(): Promise<PoolKey[]> {
  try {
    const { value } = await SecureKeys.get({ key: POOL });
    if (!value) return [];
    const rows = JSON.parse(value) as unknown;
    return Array.isArray(rows)
      ? normalizePool(rows as Array<{ provider: string; key: string; label?: string }>)
      : [];
  } catch {
    return [];
  }
}

export async function savePool(pool: PoolKey[]): Promise<void> {
  const clean = normalizePool(pool);
  if (clean.length) await SecureKeys.set({ key: POOL, value: JSON.stringify(clean) });
  else await SecureKeys.remove({ key: POOL });
  // Clear cooldowns, cached Gemini models, and rotation cursor whenever keys change
  // so brand-new keys are tried immediately without waiting for old TTLs.
  providerCooldowns.clear();
  geminiKeyModelCache.clear();
  cursor = 0;
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AI_KEYS_EVENT));
  } catch {
    /* not in a browser */
  }
}

/**
 * Keep the Keystore `ai.keypool` synced when a user replaces/removes a key in
 * PhoneSetup (`saveLink`). Replaces existing key(s) for that provider and clears
 * stale cooldowns/caches so the new key takes effect on the very next request.
 */
export async function syncSingleProviderKeyToPool(provider: Provider, rawKey: string): Promise<void> {
  const key = rawKey.trim();
  const current = await loadPool();
  const others = current.filter((k) => k.provider !== provider);
  const next = key ? [...others, { id: keyId(provider, key), provider, key, label: PROVIDERS[provider].name }] : others;
  await savePool(next);
  clearCooldownsForProvider(provider);
}

let cursor = 0;

/** Rotating order for this call, skipping ids that already failed. Pure. */
export function rotation(pool: PoolKey[], failed: Set<string> = new Set()): PoolKey[] {
  const usable = pool.filter((k) => !failed.has(k.id));
  if (!usable.length) return [];
  const start = cursor % usable.length;
  return [...usable.slice(start), ...usable.slice(0, start)];
}

export function advance(): void {
  cursor++;
}

/** Reset the ring, for tests or when the pool changes. */
export function resetRotation(): void {
  cursor = 0;
}

type CallOpts = {
  system?: string;
  image?: string | null;
  model?: string;
  routingMode?: RoutingMode;
  tag?: 'verify' | 'compare';
  timeoutMs?: number;
  totalTimeoutMs?: number;
  signal?: AbortSignal;
};

async function callProvider(entry: PoolKey, prompt: string, opts: CallOpts): Promise<{ text: string; model: string; latencyMs: number; inputTokens: number; outputTokens: number; estCostUsd: number }> {
  const info = PROVIDERS[entry.provider];
  const secureBase = assertSecureEndpoint(info.base, false);
  const { model, complexity } = selectModelForProvider(entry, {
    image: opts.image,
    model: opts.model,
    routingMode: opts.routingMode,
    prompt,
  });
  const timed = createTimedAbort(opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS, opts.signal);
  const signal = timed.signal;
  const started = Date.now();
  const effectiveSystem = applyCustomSystemPrompt(opts.system);
  const inTokFallback = estimateTokens(`${effectiveSystem ?? ''}\n${prompt}`);
  let endpointUrl = `${secureBase}/chat/completions`;
  let lastStatus: number | undefined;
  try {
    let text = '';
    let inputTokens = inTokFallback;
    let outputTokens = 0;

    if (info.protocol === 'anthropic') {
      endpointUrl = `${secureBase}/messages`;
      const content = opts.image
        ? [
            { type: 'text', text: prompt },
            ...(opts.image.startsWith('data:')
              ? [
                  {
                    type: 'image',
                    source: {
                      type: 'base64',
                      media_type: opts.image.slice(5, opts.image.indexOf(';')) || 'image/jpeg',
                      data: opts.image.slice(opts.image.indexOf(',') + 1),
                    },
                  },
                ]
              : []),
          ]
        : prompt;
      const res = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': entry.key,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          ...(effectiveSystem ? { system: effectiveSystem } : {}),
          max_tokens: 1400,
          temperature: 0.6,
          messages: [{ role: 'user', content }],
        }),
        ...(signal ? { signal } : {}),
      });
      lastStatus = res.status;
      const data = (await res.json().catch(() => ({}))) as {
        content?: Array<{ text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
        error?: { message?: string };
      };
      if (!res.ok || data.error) throw new Error(data.error?.message || String(res.status));
      text = data.content?.map((c) => c.text ?? '').join('').trim() ?? '';
      if (data.usage?.input_tokens) inputTokens = data.usage.input_tokens;
      if (data.usage?.output_tokens) outputTokens = data.usage.output_tokens;
    } else {
      const content = opts.image
        ? [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: opts.image } },
          ]
        : prompt;
      const messages = [
        ...(effectiveSystem ? [{ role: 'system', content: effectiveSystem }] : []),
        { role: 'user', content },
      ];
      const fallbacks = opts.model || opts.image
        ? [model]
        : [...new Set([model, ...(FALLBACK_MODELS_BY_PROVIDER[entry.provider] ?? [])])];
      let activeModel = model;
      let lastErrMsg = '';
      for (let i = 0; i < fallbacks.length; i++) {
        activeModel = fallbacks[i];
        const res = await fetch(endpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${entry.key}`,
            ...extraHeadersForBase(secureBase),
          },
          body: JSON.stringify({
            model: activeModel,
            messages,
            temperature: 0.6,
            max_tokens: 1400,
          }),
          ...(signal ? { signal } : {}),
        });
        lastStatus = res.status;
        const data = (await res.json().catch(() => ({}))) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
          error?: { message?: string };
        };
        if (res.ok && !data.error) {
          text = data.choices?.[0]?.message?.content?.trim() ?? '';
          if (data.usage?.prompt_tokens) inputTokens = data.usage.prompt_tokens;
          if (data.usage?.completion_tokens) outputTokens = data.usage.completion_tokens;
          lastErrMsg = '';
          break;
        }
        lastErrMsg = data.error?.message || String(res.status);
        const canTryNextModel =
          i + 1 < fallbacks.length &&
          (res.status === 404 || res.status === 410);
        if (!canTryNextModel) break;
      }
      if (lastErrMsg) {
        // Keep the actual last tried model in diagnostics without spamming multiple entries per provider.
        throw new Error(lastErrMsg);
      }
      void activeModel;
    }

    if (!text) throw new Error('The AI sent an empty answer.');
    if (!outputTokens) outputTokens = estimateTokens(text);
    const latencyMs = Math.max(0, Date.now() - started);
    const estCostUsd = Number(
      ((inputTokens / 1_000_000) * info.inputCostPer1M + (outputTokens / 1_000_000) * info.outputCostPer1M).toFixed(6),
    );
    recordModelCall({
      provider: entry.provider,
      model,
      complexity: opts.tag ?? (opts.image ? 'vision' : complexity),
      latencyMs,
      inputTokens,
      outputTokens,
      estCostUsd,
      ok: true,
    });
    return { text, model, latencyMs, inputTokens, outputTokens, estCostUsd };
  } catch (e) {
    // If aborted because a faster parallel racer already won, stay silent (no diagnostic or cooldown).
    if (opts.signal?.aborted) {
      throw e;
    }
    const reason = msg(e);
    const diag = recordDiagnostic(entry, model, endpointUrl, lastStatus, reason);
    maybeCooldownKey(entry, lastStatus, reason);
    recordModelCall({
      provider: entry.provider,
      model,
      complexity: opts.tag ?? (opts.image ? 'vision' : complexity),
      latencyMs: Math.max(0, Date.now() - started),
      inputTokens: inTokFallback,
      outputTokens: 0,
      estCostUsd: 0,
      ok: false,
      error: formatProviderError(diag).slice(0, 120),
    });
    throw new Error(formatProviderError(diag));
  } finally {
    timed.cleanup();
  }
}

// ------------------------------------------------------ Live Brain (Gemini + Search)
/**
 * Live Brain Router: active Gemini Flash model with **Google Search Grounding**
 * (`tools: [{ google_search: {} }]`). Dynamically discovers active models via
 * `v1beta/models` on HTTP 404 so deprecated model IDs never break live queries.
 */
export const LIVE_BRAIN_MODEL = 'gemini-3.8-flash';
export const LIVE_BRAIN_FALLBACK_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-2.5-flash',
] as const;
const GEMINI_NATIVE_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const geminiKeyModelCache = new Map<string, { model: string; models: string[]; at: number }>();
const GEMINI_MODEL_CACHE_TTL_MS = 10 * 60_000;

export function clearGeminiRouterModelCache(): void {
  geminiKeyModelCache.clear();
}

function pickActiveGeminiModels(names: string[]): string[] {
  const rankOrder = [
    'gemini-3.8-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-4-neon',
    'gemini-2.5-flash',
  ];
  const unique = [...new Set(
    names
      .map((n) => n.replace(/^models\//, '').trim())
      .filter((n) => n.startsWith('gemini-'))
      .filter((n) => !/(?:embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|deep-research)/i.test(n)),
  )];
  const rank = (m: string) => {
    const idx = rankOrder.indexOf(m);
    if (idx >= 0) return idx;
    if (/flash-lite/i.test(m)) return 25;
    if (/flash/i.test(m)) return 20;
    return 50;
  };
  return unique.sort((a, b) => rank(a) - rank(b));
}

async function discoverRouterGeminiModels(apiKey: string, signal?: AbortSignal): Promise<string[]> {
  const ck = apiKey.trim().slice(-8) || 'default';
  const cached = geminiKeyModelCache.get(ck);
  if (cached && Date.now() - cached.at < GEMINI_MODEL_CACHE_TTL_MS && cached.models.length) {
    return cached.models;
  }
  const url = `${GEMINI_NATIVE_BASE}/models?key=${encodeURIComponent(apiKey)}`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'x-goog-api-key': apiKey },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const names = (data.models ?? [])
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => m.name ?? '')
      .filter(Boolean);
    const ordered = pickActiveGeminiModels(names);
    if (ordered.length) {
      geminiKeyModelCache.set(ck, { model: ordered[0], models: ordered, at: Date.now() });
    }
    return ordered;
  } catch {
    return [];
  }
}
export const LIVE_BRAIN_SYSTEM =
  'Tum Dilruba ho — smart, fast Hinglish assistant. Live sawalon ka jawab Google Search tool se dhoondh kar short aur clear do. Agar phone control ka task aaye toh confirm karke turant execute karo.';
const LIVE_GROUNDING_HINT =
  'Live sawalon ka jawab Google Search tool se dhoondh kar short aur clear do. Agar phone control ka task aaye toh confirm karke turant execute karo.';

function liveSystemInstruction(system?: string): string {
  const extra = (system ?? '').trim();
  if (!extra) return LIVE_BRAIN_SYSTEM;
  if (extra.includes('Google Search')) return extra;
  return `${extra}\n\n${LIVE_GROUNDING_HINT}`;
}

export type GeminiGroundedResult = {
  text: string;
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  sources: string[];
};

type GeminiNativeResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    groundingMetadata?: {
      groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
      webSearchQueries?: string[];
    };
  }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  error?: { message?: string };
};

/** Native Gemini `generateContent` call with Google Search grounding enabled + dynamic 404 model discovery. */
export async function callGeminiGrounded(
  entry: PoolKey,
  prompt: string,
  opts: { system?: string; timeoutMs?: number; model?: string; signal?: AbortSignal } = {},
): Promise<GeminiGroundedResult> {
  const secureBase = assertSecureEndpoint(GEMINI_NATIVE_BASE, false);
  const timed = createTimedAbort(opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS, opts.signal);
  const signal = timed.signal;
  const started = Date.now();
  const system = applyCustomSystemPrompt(liveSystemInstruction(opts.system)) ?? liveSystemInstruction(opts.system);
  const inTokFallback = estimateTokens(`${system}\n${prompt}`);
  const ck = entry.key.trim().slice(-8) || 'default';
  const cached = geminiKeyModelCache.get(ck);
  const firstModel = opts.model
    || (cached && Date.now() - cached.at < GEMINI_MODEL_CACHE_TTL_MS ? cached.model : LIVE_BRAIN_MODEL);
  const queue: string[] = [...new Set<string>([firstModel, ...LIVE_BRAIN_FALLBACK_MODELS])];
  const tried = new Set<string>();
  let discovered = false;
  let lastStatus: number | undefined;
  let lastUrl = `${secureBase}/models/${encodeURIComponent(firstModel)}:generateContent?key=${encodeURIComponent(entry.key)}`;
  let lastModel = firstModel;
  let lastErr: unknown = new Error('No Gemini model available');

  try {
    while (queue.length) {
      const model = queue.shift()!;
      if (tried.has(model)) continue;
      tried.add(model);
      lastModel = model;
      const url = `${secureBase}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(entry.key)}`;
      lastUrl = url;
      for (const useTools of [true, false]) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': entry.key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            // Google Search Grounding: live info, news, weather, prices and tenders.
            // Retry once without tools when free-tier keys return 400/429 on Search Grounding.
            ...(useTools ? { tools: [{ google_search: {} }] } : {}),
            systemInstruction: { parts: [{ text: system }] },
            safetySettings: [...GEMINI_SAFETY_SETTINGS_BLOCK_NONE],
            generationConfig: { temperature: 0.6, maxOutputTokens: 1400 },
          }),
          ...(signal ? { signal } : {}),
        });
        lastStatus = res.status;
        const data = (await res.json().catch(() => ({}))) as GeminiNativeResponse;
        if (res.ok && !data.error) {
          geminiKeyModelCache.set(ck, {
            model,
            models: cached?.models?.length ? cached.models : [model, ...queue],
            at: Date.now(),
          });
          const cand = data.candidates?.[0];
          const text =
            (cand?.content?.parts ?? [])
              // Thought summaries (2.5/3.x models) are never the answer.
              .filter((p) => !p.thought)
              .map((p) => p.text ?? '')
              .join('')
              .trim() || '';
          if (!text) throw new Error('Live Brain se khali jawab aaya.');
          const sources = (cand?.groundingMetadata?.groundingChunks ?? [])
            .map((c) => c.web?.uri ?? '')
            .filter(Boolean);
          const latencyMs = Math.max(0, Date.now() - started);
          const inputTokens = data.usageMetadata?.promptTokenCount ?? inTokFallback;
          const outputTokens = data.usageMetadata?.candidatesTokenCount ?? estimateTokens(text);
          recordModelCall({
            provider: 'gemini',
            model,
            complexity: 'simple',
            latencyMs,
            inputTokens,
            outputTokens,
            estCostUsd: 0,
            ok: true,
          });
          return { text, model, latencyMs, inputTokens, outputTokens, sources };
        }
        const errText = data.error?.message || `HTTP ${res.status}`;
        lastErr = new Error(errText);
        // Retry same model once WITHOUT google_search tool if grounding hit 400/429 (not invalid key).
        if (useTools && (res.status === 400 || res.status === 429) && !/api[_\s-]?key/i.test(errText)) {
          continue;
        }
        // On 404 (retired/unavailable model for this key), discover active models once and retry.
        if (res.status === 404 && !discovered) {
          discovered = true;
          const live = await discoverRouterGeminiModels(entry.key, signal);
          for (const m of live) {
            if (!tried.has(m) && !queue.includes(m)) queue.unshift(m);
          }
          break;
        }
        if (res.status === 404 || res.status === 410) break;
        throw lastErr;
      }
    }
    throw lastErr;
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    const reason = msg(e);
    const diag = recordDiagnostic(entry, lastModel, lastUrl, lastStatus, reason);
    maybeCooldownKey(entry, lastStatus, reason);
    recordModelCall({
      provider: 'gemini',
      model: lastModel,
      complexity: 'simple',
      latencyMs: Math.max(0, Date.now() - started),
      inputTokens: inTokFallback,
      outputTokens: 0,
      estCostUsd: 0,
      ok: false,
      error: formatProviderError(diag).slice(0, 120),
    });
    throw new Error(formatProviderError(diag));
  } finally {
    timed.cleanup();
  }
}

export type LiveBrainResult = {
  text: string;
  via: string;
  /** True when the answer came from Gemini with Google Search grounding. */
  grounded: boolean;
  sources: string[];
};

/**
 * Answer a query with the Live Brain: google_search-grounded Gemini 2.5 Flash
 * across every configured Gemini key, falling back to the normal cloud-first
 * multi-provider router when no Gemini key exists or every grounded call fails.
 */
export async function askLiveBrain(
  userQuery: string,
  opts: { system?: string; timeoutMs?: number; model?: string; image?: string | null; routingMode?: RoutingMode } = {},
): Promise<LiveBrainResult> {
  const pool = await loadPool();
  if (!pool.length) {
    throw new Error('Key pool khali hai. Settings me Gemini / OpenRouter / NVIDIA / Groq / DeepSeek / OpenAI / Claude / HF keys add karo.');
  }
  const errors: string[] = [];
  if (!opts.image && !loadExtendedPrefs().preferOpenRouter) {
    const geminiKeys = cloudFirstOrder(pool).filter((k) => k.provider === 'gemini');
    const activeGemini = geminiKeys.filter((k) => !isKeyOnCooldown(k.id));
    for (const entry of activeGemini) {
      try {
        const r = await callGeminiGrounded(entry, userQuery, {
          ...opts,
          timeoutMs: Math.min(opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS, DEFAULT_PROVIDER_TIMEOUT_MS),
        });
        return {
          text: r.text,
          via: `Gemini ${r.model} + Google Search`,
          grounded: true,
          sources: r.sources,
        };
      } catch (e) {
        errors.push(`Gemini: ${msg(e)}`);
      }
    }
  }
  try {
    const r = await askRoutedCloudFirst(userQuery, {
      system: opts.system,
      image: opts.image ?? null,
      routingMode: opts.routingMode,
      timeoutMs: opts.timeoutMs,
    });
    return { text: r.text, via: r.via, grounded: false, sources: [] };
  } catch (e) {
    errors.push(msg(e));
    throw new Error(`Live Brain fail ho gaya:\n${errors.join('\n')}`);
  }
}

const CLOUD_FIRST_PRIORITY: Record<Provider, number> = {
  groq: 0,
  gemini: 1,
  openrouter: 2,
  nvidia: 3,
  deepseek: 4,
  openai: 5,
  anthropic: 6,
  huggingface: 7,
};

export const DEFAULT_PROVIDER_PRIORITY: Provider[] = (
  Object.keys(CLOUD_FIRST_PRIORITY) as Provider[]
).sort((a, b) => CLOUD_FIRST_PRIORITY[a] - CLOUD_FIRST_PRIORITY[b]);

/** Load user-configured provider priority order (falls back to default order). */
export function loadProviderPriority(): Provider[] {
  try {
    if (typeof localStorage === 'undefined') return [...DEFAULT_PROVIDER_PRIORITY];
    const raw = JSON.parse(localStorage.getItem(PRIORITY_KEY) || '[]') as unknown;
    if (!Array.isArray(raw)) return [...DEFAULT_PROVIDER_PRIORITY];
    const seen = new Set<Provider>();
    const out: Provider[] = [];
    for (const p of raw) {
      if (isProvider(p) && !seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
    for (const p of DEFAULT_PROVIDER_PRIORITY) {
      if (!seen.has(p)) out.push(p);
    }
    return out;
  } catch {
    return [...DEFAULT_PROVIDER_PRIORITY];
  }
}

export function saveProviderPriority(order: Provider[]): Provider[] {
  const seen = new Set<Provider>();
  const clean: Provider[] = [];
  for (const p of order) {
    if (isProvider(p) && !seen.has(p)) {
      seen.add(p);
      clean.push(p);
    }
  }
  for (const p of DEFAULT_PROVIDER_PRIORITY) {
    if (!seen.has(p)) clean.push(p);
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PRIORITY_KEY, JSON.stringify(clean));
    }
  } catch {
    /* ignore storage write error */
  }
  return clean;
}

/** Ordered candidate list honoring user-configured priority (defaults to Groq -> Gemini -> OpenRouter -> NVIDIA -> DeepSeek -> OpenAI -> Anthropic -> HF). */
export function cloudFirstOrder(pool: PoolKey[], failed: Set<string> = new Set()): PoolKey[] {
  const order = loadProviderPriority();
  const effectiveOrder = loadExtendedPrefs().preferOpenRouter
    ? (['openrouter', ...order.filter((p) => p !== 'openrouter')] as Provider[])
    : order;
  const rank = new Map<Provider, number>(effectiveOrder.map((p, i) => [p, i]));
  return pool
    .filter((k) => !failed.has(k.id))
    .sort((a, b) => (rank.get(a.provider) ?? 99) - (rank.get(b.provider) ?? 99));
}

export type ProviderHealthResult = {
  id: string;
  provider: Provider;
  name: string;
  ok: boolean;
  latencyMs: number;
  status?: number;
  error?: string;
};

/** Lightweight HTTPS health probe for a single configured key (never logs secrets). */
export async function checkProviderHealth(entry: PoolKey, timeoutMs = 8_000): Promise<ProviderHealthResult> {
  const info = PROVIDERS[entry.provider];
  const t0 = Date.now();
  try {
    const base = assertSecureEndpoint(info.base, false);
    const signal = makeTimeoutSignal(timeoutMs);
    const headers: Record<string, string> =
      info.protocol === 'anthropic'
        ? { 'x-api-key': entry.key, 'anthropic-version': '2023-06-01' }
        : entry.provider === 'gemini'
          ? { 'x-goog-api-key': entry.key }
          : { Authorization: `Bearer ${entry.key}`, ...extraHeadersForBase(base) };
    const probeUrl = entry.provider === 'gemini' ? `${GEMINI_NATIVE_BASE}/models` : `${base}/models`;
    const res = await fetch(probeUrl, {
      method: 'GET',
      headers,
      ...(signal ? { signal } : {}),
    });
    const latencyMs = Math.max(0, Date.now() - t0);
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      const detail = errData.error?.message ? `: ${errData.error.message.slice(0, 120)}` : '';
      return {
        id: entry.id,
        provider: entry.provider,
        name: info.name,
        ok: false,
        latencyMs,
        status: res.status,
        error: `HTTP ${res.status}${detail}`,
      };
    }
    return { id: entry.id, provider: entry.provider, name: info.name, ok: true, latencyMs, status: res.status };
  } catch (e) {
    return {
      id: entry.id,
      provider: entry.provider,
      name: info.name,
      ok: false,
      latencyMs: Math.max(0, Date.now() - t0),
      error: msg(e).slice(0, 120),
    };
  }
}

/** Check health across all keys in the pool (bounded concurrency via Promise.allSettled). */
export async function checkAllProvidersHealth(timeoutMs = 8_000): Promise<ProviderHealthResult[]> {
  const pool = await loadPool();
  const settled = await Promise.allSettled(pool.map((e) => checkProviderHealth(e, timeoutMs)));
  return settled
    .map((s) => (s.status === 'fulfilled' ? s.value : null))
    .filter((v): v is ProviderHealthResult => !!v);
}

function cooledDownError(allCandidates: PoolKey[]): Error {
  const summary = allCandidates
    .map((k) => `${PROVIDERS[k.provider].name}: ${getKeyCooldownReason(k.id) ?? 'cooldown'}`)
    .join('; ');
  return new Error(`Saari AI keys abhi cooldown par hain (0ms skip): ${summary}`);
}

/**
 * Streaming Cloud-First helper (`stream: true` SSE delta chunks) using parallel
 * fastest-wins racing across the top 2–3 healthy configured providers.
 * The first provider returning valid content wins immediately and slower losers abort.
 */
export async function streamRoutedCloudFirst(
  prompt: string,
  onChunk: (delta: string) => void,
  opts: CallOpts = {},
): Promise<{ text: string; via: string }> {
  const pool = await loadPool();
  if (!pool.length) {
    throw new Error('Key pool khali hai. Settings me Groq / Gemini / OpenRouter / NVIDIA / DeepSeek / OpenAI / Claude / HF keys add karo.');
  }
  const allCandidates = cloudFirstOrder(pool);
  const healthyCandidates = allCandidates.filter((k) => !isKeyOnCooldown(k.id));
  if (!healthyCandidates.length) throw cooledDownError(allCandidates);

  const openStreamCandidate = async (
    entry: PoolKey,
    raceSignal: AbortSignal,
    timeoutMs: number,
  ): Promise<{
    entry: PoolKey;
    model: string;
    complexity: TaskComplexity;
    started: number;
    firstText: string;
    reader?: ReadableStreamDefaultReader<Uint8Array>;
    decoder?: TextDecoder;
    pendingBuf?: string;
    cleanup: () => void;
  }> => {
    const info = PROVIDERS[entry.provider];
    const started = Date.now();
    if (info.protocol === 'anthropic') {
      const r = await callProvider(entry, prompt, { ...opts, signal: raceSignal, timeoutMs });
      return {
        entry,
        model: r.model,
        complexity: classifyTaskComplexity(prompt),
        started,
        firstText: r.text,
        cleanup: () => undefined,
      };
    }
    const base = assertSecureEndpoint(info.base, false);
    const { model, complexity } = selectModelForProvider(entry, {
      image: opts.image,
      model: opts.model,
      routingMode: opts.routingMode,
      prompt,
    });
    const streamUrl = `${base}/chat/completions`;
    let streamStatus: number | undefined;
    try {
      const content = opts.image
        ? [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: opts.image } },
          ]
        : prompt;
      const streamSystem = applyCustomSystemPrompt(opts.system);
      const res = await fetch(streamUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${entry.key}`,
          ...extraHeadersForBase(base),
        },
        body: JSON.stringify({
          model,
          messages: [
            ...(streamSystem ? [{ role: 'system', content: streamSystem }] : []),
            { role: 'user', content },
          ],
          temperature: 0.6,
          max_tokens: 1400,
          stream: true,
        }),
        signal: raceSignal,
      });
      streamStatus = res.status;
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        const detail = errData.error?.message ? `: ${errData.error.message.slice(0, 140)}` : '';
        throw new Error(`HTTP ${res.status}${detail}`);
      }
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.body || !ctype.includes('text/event-stream')) {
        const r = await callProvider(entry, prompt, { ...opts, signal: raceSignal, timeoutMs });
        return {
          entry,
          model: r.model,
          complexity,
          started,
          firstText: r.text,
          cleanup: () => undefined,
        };
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let firstText = '';
      while (!firstText) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: string } }> };
            const delta = parsed.choices?.[0]?.delta?.content ?? '';
            if (delta) firstText += delta;
          } catch {
            /* skip partial/heartbeat SSE frame */
          }
        }
      }
      if (!firstText) throw new Error('Stream returned empty response.');
      return {
        entry,
        model,
        complexity,
        started,
        firstText,
        reader,
        decoder,
        pendingBuf: buf,
        cleanup: () => {
          void reader.cancel().catch(() => undefined);
        },
      };
    } catch (e) {
      if (raceSignal.aborted) throw e;
      const diag = recordDiagnostic(entry, model, streamUrl, streamStatus, msg(e));
      maybeCooldownKey(entry, streamStatus, msg(e));
      throw new Error(formatProviderError(diag));
    }
  };

  const { entry, value } = await raceCandidates(healthyCandidates, openStreamCandidate, {
    perProviderTimeoutMs: opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
    totalTimeoutMs: opts.totalTimeoutMs ?? TOTAL_TURN_TIMEOUT_MS,
  });

  const info = PROVIDERS[entry.provider];
  let full = value.firstText;
  onChunk(value.firstText);
  if (value.reader && value.decoder) {
    let buf = value.pendingBuf ?? '';
    try {
      while (true) {
        const { value: chunkVal, done } = await value.reader.read();
        if (done) break;
        buf += value.decoder.decode(chunkVal, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: string } }> };
            const delta = parsed.choices?.[0]?.delta?.content ?? '';
            if (delta) {
              full += delta;
              onChunk(delta);
            }
          } catch {
            /* skip partial/heartbeat SSE frame */
          }
        }
      }
    } catch {
      /* keep already-received text cleanly */
    } finally {
      value.cleanup();
    }
  }
  const inTok = estimateTokens(`${opts.system ?? ''}\n${prompt}`);
  const outTok = estimateTokens(full);
  recordModelCall({
    provider: entry.provider,
    model: value.model,
    complexity: opts.tag ?? (opts.image ? 'vision' : value.complexity),
    latencyMs: Math.max(0, Date.now() - value.started),
    inputTokens: inTok,
    outputTokens: outTok,
    estCostUsd: Number(((inTok / 1_000_000) * info.inputCostPer1M + (outTok / 1_000_000) * info.outputCostPer1M).toFixed(6)),
    ok: true,
  });
  return { text: full.trim(), via: `${info.name} (…${entry.key.slice(-4)})` };
}

/**
 * Cloud-First router: races the top 2–3 healthy configured providers in parallel
 * (default priority: Groq -> Gemini -> OpenRouter -> NVIDIA -> ...), returning the
 * very first valid response and immediately aborting slower requests.
 */
export async function askRoutedCloudFirst(
  prompt: string,
  opts: CallOpts = {},
): Promise<{ text: string; via: string }> {
  const pool = await loadPool();
  if (!pool.length) {
    throw new Error('Key pool khali hai. Settings me Groq / Gemini / OpenRouter / NVIDIA / OpenAI / Claude / HF keys add karo.');
  }
  const allCandidates = cloudFirstOrder(pool);
  const healthyCandidates = allCandidates.filter((k) => !isKeyOnCooldown(k.id));
  if (!healthyCandidates.length) throw cooledDownError(allCandidates);
  const { entry, value } = await raceCandidates(
    healthyCandidates,
    (cand, signal, timeoutMs) => callProvider(cand, prompt, { ...opts, signal, timeoutMs }),
    {
      perProviderTimeoutMs: opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      totalTimeoutMs: opts.totalTimeoutMs ?? TOTAL_TURN_TIMEOUT_MS,
    },
  );
  return { text: value.text, via: `${PROVIDERS[entry.provider].name} (…${entry.key.slice(-4)})` };
}

/**
 * Ask the pool using parallel fastest-wins racing across the top 2–3 healthy keys.
 * Skips cooled-down dead keys in 0ms; throws when every healthy key fails.
 */
export async function askRouted(
  prompt: string,
  opts: CallOpts = {},
): Promise<{ text: string; via: string }> {
  const pool = await loadPool();
  if (!pool.length) {
    throw new Error('Key pool khali hai. Settings me Groq / Gemini / DeepSeek / OpenRouter / OpenAI / Claude / HF keys add karo.');
  }
  const allCandidates = rotation(pool);
  const healthyCandidates = allCandidates.filter((k) => !isKeyOnCooldown(k.id));
  if (!healthyCandidates.length) throw cooledDownError(allCandidates);
  const { entry, value } = await raceCandidates(
    healthyCandidates,
    (cand, signal, timeoutMs) => callProvider(cand, prompt, { ...opts, signal, timeoutMs }),
    {
      perProviderTimeoutMs: opts.timeoutMs ?? DEFAULT_PROVIDER_TIMEOUT_MS,
      totalTimeoutMs: opts.totalTimeoutMs ?? TOTAL_TURN_TIMEOUT_MS,
    },
  );
  cursor = pool.findIndex((k) => k.id === entry.id) + 1;
  return { text: value.text, via: `${PROVIDERS[entry.provider].name} (…${entry.key.slice(-4)})` };
}

export type ModelCompareResult = {
  provider: Provider;
  name: string;
  model: string;
  ok: boolean;
  text: string;
  error?: string;
  latencyMs: number;
  tokens: number;
  estCostUsd: number;
  score: number;
};

/** Lightweight transparent heuristic evaluator for side-by-side multi-model answers. */
export function evaluateModelAnswer(text: string, latencyMs: number): number {
  const clean = text.trim();
  if (!clean) return 0;
  let score = 45;
  if (clean.length >= 60 && clean.length <= 1600) score += 20;
  else if (clean.length > 15) score += 10;
  if (/[\n•\-*1-9]\./.test(clean)) score += 10; // structured formatting
  if (/https?:\/\/|source|according|because|step/i.test(clean)) score += 10; // reasoning / citations
  if (latencyMs > 0 && latencyMs <= 2500) score += 15;
  else if (latencyMs <= 6000) score += 8;
  return Math.min(100, score);
}

/**
 * Compare answers from up to `maxProviders` distinct configured AI providers
 * in parallel for side-by-side evaluation (latency, tokens, cost, score).
 */
export async function compareModels(
  prompt: string,
  opts: { system?: string; routingMode?: RoutingMode; maxProviders?: number } = {},
): Promise<ModelCompareResult[]> {
  const pool = await loadPool();
  if (!pool.length) throw new Error('Compare ke liye kam se kam 1 API key add karo.');
  const unique: PoolKey[] = [];
  const seen = new Set<Provider>();
  for (const entry of cloudFirstOrder(pool)) {
    if (seen.has(entry.provider)) continue;
    seen.add(entry.provider);
    unique.push(entry);
    if (unique.length >= (opts.maxProviders ?? 3)) break;
  }

  const settled = await Promise.allSettled(
    unique.map(async (entry): Promise<ModelCompareResult> => {
      const t0 = Date.now();
      try {
        const res = await callProvider(entry, prompt, {
          system: opts.system,
          routingMode: opts.routingMode,
          tag: 'compare',
        });
        return {
          provider: entry.provider,
          name: PROVIDERS[entry.provider].name,
          model: res.model,
          ok: true,
          text: res.text,
          latencyMs: res.latencyMs,
          tokens: res.inputTokens + res.outputTokens,
          estCostUsd: res.estCostUsd,
          score: evaluateModelAnswer(res.text, res.latencyMs),
        };
      } catch (e) {
        return {
          provider: entry.provider,
          name: PROVIDERS[entry.provider].name,
          model: selectModelForProvider(entry, { routingMode: opts.routingMode, prompt }).model,
          ok: false,
          text: '',
          error: msg(e),
          latencyMs: Math.max(0, Date.now() - t0),
          tokens: 0,
          estCostUsd: 0,
          score: 0,
        };
      }
    }),
  );

  return settled
    .map((s) => (s.status === 'fulfilled' ? s.value : null))
    .filter((v): v is ModelCompareResult => !!v)
    .sort((a, b) => b.score - a.score);
}

/** Detect answers making concrete numeric, legal, medical, pricing, or version claims worth verifying. */
export function needsVerification(answer: string): boolean {
  const clean = answer.trim();
  if (clean.length < 30) return false;
  return /\b(\d{4}|₹|\$\d|\d+%|\d+\s*(?:mg|ml|crore|lakh|billion|million)|v\d+\.\d+|law|section\s+\d+|dosage|deadline|tax\s+rate|interest\s+rate|guaranteed)\b/i.test(
    clean,
  );
}

/** Optional secondary verification pass flagging risky/unverified factual claims concisely. */
export async function verifyAnswerClaims(
  question: string,
  answer: string,
): Promise<{ verified: boolean; note: string }> {
  if (!needsVerification(answer)) return { verified: true, note: '' };
  try {
    const pool = await loadPool();
    if (!pool.length) return { verified: true, note: '' };
    const critique = await askRoutedCloudFirst(
      `Question: ${question.slice(0, 400)}\nAnswer: ${answer.slice(0, 1200)}\n\n` +
        'Check ONLY for clearly wrong facts, outdated numbers, or fabricated claims. ' +
        'If the answer looks accurate/reasonable, reply exactly "OK". Otherwise reply in 1 short Hinglish warning sentence starting with "Check:".',
      { routingMode: 'fast', system: 'Strict concise fact checker.', tag: 'verify' },
    );
    const t = critique.text.trim();
    if (/^ok\b/i.test(t)) return { verified: true, note: '' };
    return { verified: false, note: t.slice(0, 220) };
  } catch {
    return { verified: true, note: '' };
  }
}

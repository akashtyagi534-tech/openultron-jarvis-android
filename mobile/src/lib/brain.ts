/**
 * What answers when the phone works without the PC: cloud keys, free and paid (yours, or
 * the PC's, copied when you link), and Google's Gemma running on the phone itself.
 * One that fails hands over to the next, which on the PC is OmniRoute's job.
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import { withImage, type PhoneLink } from './phone';
import { loadExtendedPrefs } from './jarvis-prefs';

export const GEMINI_SAFETY_SETTINGS_BLOCK_NONE = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
] as const;

export const PROVIDER_401_COOLDOWN_MS = 10 * 60_000;
export const PROVIDER_402_COOLDOWN_MS = 15 * 60_000;
export const PROVIDER_429_COOLDOWN_MS = 60_000;
export const PROVIDER_503_COOLDOWN_MS = 45_000;
const brainCooldowns = new Map<string, { until: number; reason: string }>();

const BRAIN_BILLING_RE =
  /\b(?:insufficient_quota|insufficient\s+credits?|out\s+of\s+credits?|no\s+credits?(?:\s+remaining)?|credits?\s+remaining|exceeded\s+your\s+current\s+quota|organization\/billing|billing|quota\s+exceeded|credit\s+balance|payment\s+required)\b/i;

export function clearBrainCooldowns(): void {
  brainCooldowns.clear();
}

function cooldownKey(name: string, key: string): string {
  return `${name}:${key.trim().slice(-8) || 'default'}`;
}

export function getBrainCooldownReason(name: string, key: string, now = Date.now()): string | null {
  const ck = cooldownKey(name, key);
  const entry = brainCooldowns.get(ck);
  if (!entry) return null;
  if (now >= entry.until) {
    brainCooldowns.delete(ck);
    return null;
  }
  return entry.reason;
}

export function isBrainProviderCooling(name: string, key: string, now = Date.now()): boolean {
  return getBrainCooldownReason(name, key, now) !== null;
}

function maybeRecordBrainCooldown(name: string, key: string, errStr: string): void {
  const now = Date.now();
  const ck = cooldownKey(name, key);
  if (/^401\b/.test(errStr)) {
    brainCooldowns.set(ck, { until: now + PROVIDER_401_COOLDOWN_MS, reason: '401: invalid API key (cooldown)' });
  } else if (/^402\b/.test(errStr) || BRAIN_BILLING_RE.test(errStr)) {
    brainCooldowns.set(ck, { until: now + PROVIDER_402_COOLDOWN_MS, reason: '402: insufficient credits (cooldown)' });
  } else if (/^429\b/.test(errStr)) {
    brainCooldowns.set(ck, { until: now + PROVIDER_429_COOLDOWN_MS, reason: '429: rate limit (cooldown)' });
  } else if (/^503\b|\b503\b/.test(errStr)) {
    brainCooldowns.set(ck, { until: now + PROVIDER_503_COOLDOWN_MS, reason: '503: cooling down after high demand' });
  }
}

function prependCustomSystemMessages(messages: Msg[]): Msg[] {
  const custom = loadExtendedPrefs().customSystemPrompt.trim();
  if (!custom) return messages;
  const firstSys = messages[0]?.role === 'system' ? messages[0].content : '';
  if (firstSys.startsWith(custom)) return messages;
  return [{ role: 'system', content: custom }, ...messages];
}

type Msg = { role: string; content: string };
type Other = { base: string; key: string; model: string };
export type Provider = 'groq' | 'nvidia' | 'openrouter' | 'google' | 'claude' | 'openai';
/** The ones that cost you money. They answer only after you switch one on; 'other' is any AI you or the PC set up by address. */
export type Paid = 'claude' | 'openai' | 'other';
export const FREE: Provider[] = ['groq', 'google', 'openrouter', 'nvidia'];
export type AiKeys = { [p in Provider]?: string } & { other?: Other };
export type Route = { name: string; url: string; key: string; body: Record<string, unknown> } | { name: 'Gemma' };

// Cloud-first fast lane: Groq (sub-1s) -> Google Gemini -> OpenRouter -> NVIDIA NIM.
// Verified against live public /models catalogs (2026-12-26).
const CLOUDS: Record<Provider, { name: string; base: string; text: string[]; sees: string[]; more: object }> = {
  groq: {
    name: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    text: ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile'],
    sees: ['llama-3.2-90b-vision-preview'],
    more: { max_tokens: 1400 },
  },
  nvidia: {
    name: 'NVIDIA',
    base: 'https://integrate.api.nvidia.com/v1',
    text: ['nvidia/nemotron-3.5-lightning-30b-a3b', 'qwen/qwen4-35b-a3b'],
    sees: ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'],
    more: {},
  },
  openrouter: {
    name: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    // Omit reasoning_effort: free Gemma/Nemotron routes reject it with HTTP 400.
    // Give enough room so free reasoning models don't exhaust a 300-token cap with empty content.
    text: ['openrouter/free', 'google/gemma-4-26b-a4b-it:free'],
    sees: ['google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free'],
    more: { max_tokens: 1400 },
  },
  google: {
    name: 'Google',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    // Single entry: answerGroundedGoogle handles fallback chain + dynamic v1beta/models discovery on 404.
    text: ['gemini-3.8-flash'],
    sees: ['gemini-3.8-flash'],
    more: { reasoning_effort: 'low', max_tokens: 2000 }, // it can't stop thinking, and that counts as length
  },
  claude: {
    name: 'Claude',
    base: 'https://api.anthropic.com/v1',
    text: ['claude-haiku-5-5'],
    sees: ['claude-haiku-5-5'],
    more: {},
  },
  openai: {
    name: 'OpenAI',
    base: 'https://api.openai.com/v1',
    text: ['gpt-4o-mini'],
    sees: ['gpt-4o-mini'],
    more: {},
  },
};

export type BrainFailureLog = {
  name: string;
  model: string;
  url: string;
  status: number | string;
  detail?: string;
  at: number;
};

let lastBrainFailure: BrainFailureLog | null = null;

/** Redact API keys from URL query strings before logging. */
export function redactUrlKey(url: string): string {
  return url.replace(/([?&]key=)[^&]+/gi, '$1***');
}

function recordBrainFailure(name: string, model: string, url: string, status: number | string, detail?: string): void {
  const entry: BrainFailureLog = {
    name,
    model,
    url: redactUrlKey(url),
    status,
    ...(detail ? { detail } : {}),
    at: Date.now(),
  };
  lastBrainFailure = entry;
  try {
    console.warn(`[Brain] ${name} (${model}) @ ${entry.url} -> ${status}${detail ? `: ${detail}` : ''}`);
  } catch {
    /* ignore console errors */
  }
}

export const getLastBrainFailure = (): BrainFailureLog | null => lastBrainFailure;
export const clearLastBrainFailure = (): void => {
  lastBrainFailure = null;
};

// ----------------------------------------------------- the PC's keys on the phone
const PC_KEYS = 'ultron.phone.pckeys';

export function pcKeys(): AiKeys {
  try {
    return JSON.parse(localStorage.getItem(PC_KEYS) || '{}');
  } catch {
    return {};
  }
}

export const forgetPcKeys = (): void => localStorage.removeItem(PC_KEYS);

/** Copy the PC's AI keys, each time the phone links. An older PC has none to give. */
export async function copyPcKeys(address: string, key: string): Promise<void> {
  try {
    const r = await fetch(`${address}/v1/ultron/phone/keys`, { headers: { 'X-Ultron-Phone': key }, signal: AbortSignal.timeout(5000) });
    if (r.ok) localStorage.setItem(PC_KEYS, JSON.stringify(await r.json()));
  } catch {
    // keep the ones from last time
  }
}

/** "gsk_…", "nvapi-…", "sk-or-…", "AQ.…", "AIza…", "sk-ant-api…", "sk-proj-…": whose key it is, so nobody has to choose. */
export function keyOwner(key: string): Provider | null {
  const k = key.trim();
  if (/^gsk_\S{20,}$/.test(k)) return 'groq';
  if (/^sk-ant-api\S{20,}$/.test(k)) return 'claude';
  if (/^sk-(proj|svcacct)-\S{20,}$/.test(k)) return 'openai';
  return /^nvapi-\S{20,}$/.test(k) ? 'nvidia' : /^sk-or-\S{20,}$/.test(k) ? 'openrouter' : /^(AQ\.|AIza)\S{20,}$/.test(k) ? 'google' : null;
}

/** Names of the clouds the phone can use now. */
export const cloudNames = (link: PhoneLink, pc: AiKeys = pcKeys()): string[] => [...new Set(routes(link, pc, [], null, false).map((r) => r.name))];

/** Everything that may answer, in the order to try it. Your own key wins over the PC's. Never a paid AI you didn't switch on. */
export function routes(link: PhoneLink, pc: AiKeys, messages: Msg[], image: string | null, gemma: boolean, extra: object = {}): Route[] {
  const prefs = loadExtendedPrefs();
  const finalMessages = prependCustomSystemMessages(messages);
  const cloud: Route[] = [];
  const add = (name: string, o: Other, more: object = {}) => {
    const body: Record<string, unknown> = { ...extra, ...more, model: o.model, messages: withImage(finalMessages, image) };
    if (/^https:\/\/api\.(anthropic|openai)\.com\//.test(o.base)) {
      // Their new models refuse a temperature, and count silent thinking as length.
      delete body.temperature;
      delete body.max_tokens;
      body.max_completion_tokens = 2000;
    }
    cloud.push({ name, key: o.key, url: `${o.base.replace(/\/+$/, '')}/chat/completions`, body });
  };
  if (link.paid === 'other') {
    if (link.cloudKey) add('Your AI', { base: link.cloudBase, key: link.cloudKey, model: link.cloudModel });
    else if (pc.other) add('Your PC’s AI', pc.other);
  }
  const baseFree = FREE.filter((p) => !link.off.includes(p));
  const free =
    prefs.preferOpenRouter && baseFree.includes('openrouter')
      ? (['openrouter', ...baseFree.filter((p) => p !== 'openrouter')] as Provider[])
      : baseFree;
  const order = link.paid && link.paid !== 'other'
    ? (prefs.preferOpenRouter && free.includes('openrouter')
        ? (['openrouter', link.paid, ...free.filter((p) => p !== 'openrouter')] as Provider[])
        : ([link.paid, ...free] as Provider[]))
    : free;
  const customOrModel = prefs.openRouterModel.trim();
  for (const p of order) {
    const key = link[p] || pc[p];
    if (!key) continue;
    const models =
      p === 'openrouter' && customOrModel
        ? [customOrModel, ...(image ? CLOUDS[p].sees : CLOUDS[p].text).filter((m) => m !== customOrModel)]
        : image
          ? CLOUDS[p].sees
          : CLOUDS[p].text;
    for (const model of models) add(CLOUDS[p].name, { base: CLOUDS[p].base, key, model }, CLOUDS[p].more);
  }
  if (!gemma) return cloud;
  return link.gemmaFirst ? [{ name: 'Gemma' }, ...cloud] : [...cloud, { name: 'Gemma' }];
}

// --------------------------------------------------------------------- asking
function cleanErrDetail(text: string): string {
  return text
    .replace(/(?:\s+(?:at|from|via|see))?\s*https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*[.,;:]+$/, '')
    .trim()
    .slice(0, 160);
}

function shortErrDetail(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const j = JSON.parse(trimmed) as { error?: { message?: string } | string; message?: string; detail?: string };
    const m =
      (typeof j.error === 'string' ? j.error : j.error?.message) ||
      j.message ||
      j.detail ||
      '';
    if (m) return cleanErrDetail(String(m));
  } catch {
    /* plain text body */
  }
  return cleanErrDetail(trimmed);
}

function extractContentText(content: unknown): string | null {
  if (typeof content === 'string') return content || null;
  if (!Array.isArray(content)) return null;
  const out = content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object' && 'text' in part && typeof (part as { text?: unknown }).text === 'string') {
        return (part as { text: string }).text;
      }
      return '';
    })
    .join('');
  return out || null;
}

/** One line of a streamed answer (or a non-streaming JSON response): its text, or null. Throws the service's error. */
export function sseText(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('data:')) {
    // Non-streaming JSON fallback (e.g. CapacitorHttp nativePost on NVIDIA).
    if (trimmed.startsWith('{')) {
      try {
        const j = JSON.parse(trimmed) as {
          error?: { message?: string };
          choices?: Array<{ message?: { content?: unknown }; delta?: { content?: unknown } }>;
        };
        if (j.error) throw new Error(j.error.message || 'response error');
        return extractContentText(j.choices?.[0]?.message?.content) || extractContentText(j.choices?.[0]?.delta?.content) || null;
      } catch (e) {
        if (e instanceof SyntaxError) return null;
        throw e;
      }
    }
    return null;
  }
  let j;
  try {
    j = JSON.parse(trimmed.slice(5));
  } catch {
    return null; // [DONE], keepalives
  }
  if (j.error) throw new Error(j.error.message || 'stream error');
  return extractContentText(j.choices?.[0]?.delta?.content) || extractContentText(j.choices?.[0]?.message?.content) || null;
}

/** Text as the app's own code (BrainPlugin.kt) sends it. */
async function* native(command: string, args: object, signal: AbortSignal): AsyncGenerator<string> {
  const got: string[] = [];
  let over = false;
  let failed: unknown = null;
  let wake = () => {};
  const onData = new Channel<{ text?: string; end?: boolean }>();
  onData.onmessage = (m) => {
    if (m.end) over = true;
    else if (m.text) got.push(m.text);
    wake();
  };
  const stop = () => {
    void invoke('plugin:ultronbrain|aistop').catch(() => undefined);
    wake();
  };
  signal.addEventListener('abort', stop);
  invoke(`plugin:ultronbrain|${command}`, { ...args, onData }).catch((e) => {
    failed = e ?? 'failed';
    wake();
  });
  try {
    for (;;) {
      signal.throwIfAborted();
      while (got.length) yield got.shift()!;
      if (failed) throw new Error(String((failed as Error).message ?? failed));
      if (over) return;
      await new Promise<void>((r) => (wake = r));
    }
  } finally {
    signal.removeEventListener('abort', stop);
    if (!over && !failed && !signal.aborted) stop();
  }
}

const NO_CORS = /^https:\/\/(integrate\.api\.nvidia\.com|api\.anthropic\.com|api\.z\.ai)\//; // refuse web pages

async function* web(url: string, key: string, body: string, signal: AbortSignal, meta: { name: string; model: string }): AsyncGenerator<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${key}`,
    ...(url.includes('openrouter.ai')
      ? {
          'HTTP-Referer': 'https://github.com/akashtyagi534-tech/openultron-jarvis-android',
          'X-Title': 'Ultron Mobile',
        }
      : {}),
  };
  const r = await fetch(url, { method: 'POST', headers, body, signal });
  if (!r.ok || !r.body) {
    const rawErr = await r.text().catch(() => '');
    const detail = shortErrDetail(rawErr);
    recordBrainFailure(meta.name, meta.model, url, r.status, detail || undefined);
    throw new Error(detail ? `${r.status}: ${detail}` : String(r.status));
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      if (buf.trim()) yield buf;
      return;
    }
    const lines = (buf + value).split('\n');
    buf = lines.pop() ?? '';
    yield* lines;
  }
}

/** Gemma's request: the rules, the talk so far (its memory is small: the last 8 lines), the question. */
export function gemmaArgs(messages: Msg[], image: string | null) {
  const talk = messages.filter((m) => m.role !== 'system');
  return {
    system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'),
    turns: talk.slice(-9, -1).map((m) => ({ role: m.role, text: m.content })),
    ask: talk[talk.length - 1]?.content ?? '',
    image: image ? image.slice(image.indexOf(',') + 1) : '',
  };
}

export const PATIENCE = 5_000; // hard 5s per-provider timeout so chat never stalls
export const TOTAL_TURN_TIMEOUT_MS = 8_000; // hard 8s total turn wait cap
export const MAX_PARALLEL_ROUTES = 3;

// ------------------------------------------- Live Brain (Gemini + Search)
/**
 * Live Brain Router: active Gemini Flash model with **Google Search Grounding**
 * (`tools: [{ google_search: {} }]`). Includes dynamic `v1beta/models` discovery
 * and automatic multi-model fallback whenever Google deprecates/404s a model ID
 * on a specific API key.
 */
export const LIVE_BRAIN_MODEL = 'gemini-3.8-flash';
export const LIVE_BRAIN_FALLBACK_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;
const GEMINI_NATIVE_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const GEMINI_PREFERRED_RANK = [
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-2.5-flash',
];
const geminiResolvedModelCache = new Map<string, { model: string; models: string[]; at: number }>();
const GEMINI_CACHE_TTL_MS = 10 * 60_000;

export function clearGeminiModelCache(): void {
  geminiResolvedModelCache.clear();
}

function geminiCacheKey(apiKey: string): string {
  return apiKey.trim().slice(-8) || 'default';
}

function pickGeminiCandidatesFromList(names: string[]): string[] {
  const usable = [...new Set(
    names
      .map((n) => n.replace(/^models\//, '').trim())
      .filter((n) => n.startsWith('gemini-'))
      .filter((n) => !/(?:embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|deep-research)/i.test(n)),
  )];
  const rank = (m: string) => {
    const i = GEMINI_PREFERRED_RANK.indexOf(m);
    if (i >= 0) return i;
    if (/flash-lite/i.test(m)) return 25;
    if (/flash/i.test(m)) return 20;
    return 50;
  };
  return usable.sort((a, b) => rank(a) - rank(b));
}

async function discoverGeminiModels(apiKey: string, signal: AbortSignal): Promise<string[]> {
  const ck = geminiCacheKey(apiKey);
  const cached = geminiResolvedModelCache.get(ck);
  if (cached && Date.now() - cached.at < GEMINI_CACHE_TTL_MS && cached.models.length) {
    return cached.models;
  }
  const url = `${GEMINI_NATIVE_BASE}/models?key=${encodeURIComponent(apiKey)}`;
  try {
    const r = await fetch(url, { method: 'GET', headers: { 'x-goog-api-key': apiKey }, signal });
    if (!r.ok) return [];
    const data = (await r.json().catch(() => ({}))) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const raw = (data.models ?? [])
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => m.name ?? '')
      .filter(Boolean);
    const ordered = pickGeminiCandidatesFromList(raw);
    if (ordered.length) {
      geminiResolvedModelCache.set(ck, { model: ordered[0], models: ordered, at: Date.now() });
    }
    return ordered;
  } catch {
    return [];
  }
}

export const LIVE_BRAIN_SYSTEM =
  'Tum Dilruba ho — smart, fast Hinglish assistant. Live sawalon ka jawab Google Search tool se dhoondh kar short aur clear do. Agar phone control ka task aaye toh confirm karke turant execute karo.';

/** Build the native Gemini `generateContent` body from chat messages. */
export function geminiGroundingBody(messages: Msg[], image: string | null): Record<string, unknown> {
  const custom = loadExtendedPrefs().customSystemPrompt.trim();
  const systemMsgs = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n')
    .trim();
  const baseSys = /Google Search/i.test(systemMsgs)
    ? systemMsgs
    : [systemMsgs, LIVE_BRAIN_SYSTEM].filter(Boolean).join('\n\n');
  const system =
    custom && !baseSys.startsWith(custom) ? [custom, baseSys].filter(Boolean).join('\n\n') : baseSys;
  const talk = messages.filter((m) => m.role !== 'system');
  const lastIdx = talk.length - 1;
  const contents = talk.map((m, i) => {
    const parts: Record<string, unknown>[] = [{ text: m.content }];
    if (image && i === lastIdx) {
      const m2 = /^data:([^;]+);base64,(.*)$/.exec(image);
      if (m2) parts.push({ inline_data: { mime_type: m2[1], data: m2[2] } });
    }
    return { role: m.role === 'assistant' ? 'model' : 'user', parts };
  });
  return {
    contents,
    // Google Search Grounding: live info, news, weather, prices and tenders.
    tools: [{ google_search: {} }],
    systemInstruction: { parts: [{ text: system }] },
    safetySettings: [...GEMINI_SAFETY_SETTINGS_BLOCK_NONE],
    generationConfig: { temperature: 0.6, maxOutputTokens: 1400 },
  };
}

/** One line of Gemini's native SSE stream -> its text delta. */
export function geminiSseText(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  const raw = line.slice(5).trim();
  if (!raw || raw === '[DONE]') return null;
  let j: {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    error?: { message?: string };
  };
  try {
    j = JSON.parse(raw);
  } catch {
    return null;
  }
  if (j.error) throw new Error(j.error.message || 'stream error');
  const parts = j.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('');
  return text || null;
}

async function* answerGroundedGoogle(
  route: Extract<Route, { url: string }>,
  messages: Msg[],
  image: string | null,
  signal: AbortSignal,
): AsyncGenerator<string> {
  const cooling = getBrainCooldownReason('Google', route.key);
  if (cooling) {
    throw new Error(cooling);
  }
  const quiet = new AbortController();
  const timer = setTimeout(() => quiet.abort(new Error('slow')), PATIENCE);
  const both = AbortSignal.any([signal, quiet.signal]);
  const ck = geminiCacheKey(route.key);
  const cached = geminiResolvedModelCache.get(ck);
  const initialModel = cached && Date.now() - cached.at < GEMINI_CACHE_TTL_MS ? cached.model : LIVE_BRAIN_MODEL;
  const queue: string[] = [...new Set<string>([initialModel, ...LIVE_BRAIN_FALLBACK_MODELS])];
  const tried = new Set<string>();
  let discovered = false;
  let lastStatus = '404';
  let saw503Status = '';
  const baseBody = geminiGroundingBody(messages, image);

  try {
    while (queue.length) {
      const model = queue.shift()!;
      if (tried.has(model)) continue;
      tried.add(model);
      const url = `${GEMINI_NATIVE_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(route.key)}`;

      for (const useTools of [true, false]) {
        const reqBody = useTools ? baseBody : (() => {
          const copy = { ...baseBody };
          delete copy.tools;
          return copy;
        })();
        let r: Response;
        try {
          r = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': route.key },
            body: JSON.stringify(reqBody),
            signal: both,
          });
        } catch (fetchErr) {
          if (!signal.aborted && saw503Status) {
            maybeRecordBrainCooldown('Google', route.key, saw503Status);
            throw new Error(saw503Status);
          }
          throw fetchErr;
        }
        if (r.ok && r.body) {
          geminiResolvedModelCache.set(ck, {
            model,
            models: cached?.models?.length ? cached.models : [model, ...queue],
            at: Date.now(),
          });
          const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
          let buf = '';
          let any = false;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const lines = (buf + value).split('\n');
            buf = lines.pop() ?? '';
            for (const line of lines) {
              const text = geminiSseText(line);
              if (!text) continue;
              clearTimeout(timer);
              any = true;
              yield text;
            }
          }
          if (!any) throw new Error('Live Brain se khali jawab aaya.');
          return;
        }
        const errText = await r.text().catch(() => '');
        const detail = shortErrDetail(errText);
        lastStatus = detail ? `${r.status}: ${detail}` : String(r.status);
        recordBrainFailure('Google', model, url, r.status, detail || undefined);
        // Retry once WITHOUT google_search grounding if free-tier grounding returns 400 or 429 (not invalid key).
        if (useTools && (r.status === 400 || r.status === 429) && !/api[_\s-]?key/i.test(errText)) {
          continue;
        }
        // Auth/quota errors: stop immediately — trying more models won't fix the key or billing.
        if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 429 || (r.status === 400 && /api[_\s-]?key/i.test(errText))) {
          maybeRecordBrainCooldown('Google', route.key, lastStatus);
          throw new Error(lastStatus);
        }
        // 503 high demand is often model-specific — try the next Gemini Flash fallback model first.
        if (r.status === 503) {
          if (!saw503Status) saw503Status = lastStatus;
          break;
        }
        // 404: discover active models once for this key and append any unseen candidates.
        if (r.status === 404 && !discovered) {
          discovered = true;
          const live = await discoverGeminiModels(route.key, both);
          for (const m of live) {
            if (!tried.has(m) && !queue.includes(m)) queue.unshift(m);
          }
        }
        // Break out of useTools loop and try next model in queue on 404/410/400.
        if (r.status === 404 || r.status === 410 || r.status === 400) break;
        maybeRecordBrainCooldown('Google', route.key, lastStatus);
        throw new Error(lastStatus);
      }
    }
    const finalStatus = saw503Status && /^404\b/.test(lastStatus) ? saw503Status : lastStatus;
    maybeRecordBrainCooldown('Google', route.key, finalStatus);
    throw new Error(finalStatus);
  } finally {
    clearTimeout(timer);
  }
}

export async function* answer(route: Route, messages: Msg[], image: string | null, signal: AbortSignal): AsyncGenerator<string> {
  if (!('url' in route)) return yield* native('gemma', gemmaArgs(messages, image), signal);
  // Google = Live Brain: native Gemini Flash with Google Search grounding.
  if (route.name === 'Google') return yield* answerGroundedGoogle(route, messages, image, signal);
  const cooling = getBrainCooldownReason(route.name, route.key);
  if (cooling) {
    throw new Error(cooling);
  }
  const quiet = new AbortController();
  const timer = setTimeout(() => quiet.abort(new Error('slow')), PATIENCE);
  const both = AbortSignal.any([signal, quiet.signal]);
  const body = JSON.stringify({ ...route.body, stream: true });
  const model = String(route.body.model ?? '');
  try {
    const isNative = NO_CORS.test(route.url);
    for await (const chunk of isNative
      ? native('cloud', { url: route.url, key: route.key, body }, both)
      : web(route.url, route.key, body, both, { name: route.name, model })) {
      if (isNative && chunk.includes('\n')) {
        // CapacitorHttp fallback can return an entire multi-line SSE body in one chunk.
        for (const line of chunk.split('\n')) {
          const text = sseText(line);
          if (!text) continue;
          clearTimeout(timer);
          yield text;
        }
      } else {
        const text = sseText(chunk);
        if (!text) continue;
        clearTimeout(timer);
        yield text;
      }
    }
  } catch (e) {
    if (!signal.aborted) {
      const errStr = (e as Error)?.message ?? String(e);
      maybeRecordBrainCooldown(route.name, route.key, errStr);
      if (NO_CORS.test(route.url)) {
        recordBrainFailure(route.name, model, route.url, errStr);
      }
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Pick up to `maxParallel` distinct-provider cloud routes for a fastest-wins race wave. */
function pickRouteWave(list: Extract<Route, { url: string }>[], maxParallel: number): Extract<Route, { url: string }>[] {
  const wave: Extract<Route, { url: string }>[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    if (wave.length >= maxParallel) break;
    if (seen.has(r.name)) continue;
    seen.add(r.name);
    wave.push(r);
  }
  if (wave.length < maxParallel) {
    const used = new Set(wave);
    for (const r of list) {
      if (wave.length >= maxParallel) break;
      if (used.has(r)) continue;
      wave.push(r);
    }
  }
  return wave;
}

export type RaceAnswersOptions = {
  maxParallel?: number;
  totalTimeoutMs?: number;
  buildMessages?: (route: Route) => Msg[];
  onRouteSelected?: (route: Route) => void;
  onFailure?: (route: Route, error: unknown) => void;
};

/**
 * Parallel fastest-wins stream racer across the top 2–3 healthy cloud routes.
 * Fires requests simultaneously with per-racer AbortControllers, immediately aborts
 * slower requests when the very first valid text chunk arrives, enforces an 8s total
 * turn wait cap, and skips cooled-down keys in 0ms.
 */
export async function* raceAnswers(
  routeList: Route[],
  messages: Msg[],
  image: string | null,
  signal: AbortSignal,
  opts: RaceAnswersOptions = {},
): AsyncGenerator<string> {
  if (!routeList.length) return;
  const maxParallel = Math.max(1, opts.maxParallel ?? MAX_PARALLEL_ROUTES);
  const totalTimeoutMs = Math.max(1_000, opts.totalTimeoutMs ?? TOTAL_TURN_TIMEOUT_MS);
  const deadline = Date.now() + totalTimeoutMs;
  const buildMsgs = opts.buildMessages ?? (() => messages);

  const cloudAll = routeList.filter((r): r is Extract<Route, { url: string }> => 'url' in r);
  const gemmaRoute = routeList.find((r) => !('url' in r));
  const gemmaFirst = !('url' in routeList[0]);

  const tryGemma = async function* (): AsyncGenerator<string, boolean, unknown> {
    if (!gemmaRoute) return false;
    try {
      opts.onRouteSelected?.(gemmaRoute);
      let any = false;
      for await (const delta of answer(gemmaRoute, buildMsgs(gemmaRoute), image, signal)) {
        any = true;
        yield delta;
      }
      if (!any) opts.onFailure?.(gemmaRoute, new Error('empty'));
      return any;
    } catch (e) {
      if (!signal.aborted) opts.onFailure?.(gemmaRoute, e);
      return false;
    }
  };

  if (gemmaFirst) {
    if (yield* tryGemma()) return;
  }

  // Skip cooled-down keys in 0ms (report their reason once to callers).
  const healthyCloud: Extract<Route, { url: string }>[] = [];
  for (const r of cloudAll) {
    const cool = getBrainCooldownReason(r.name, r.key);
    if (cool) opts.onFailure?.(r, new Error(cool));
    else healthyCloud.push(r);
  }

  const remaining = new Set(healthyCloud);
  while (remaining.size > 0 && !signal.aborted) {
    const leftMs = deadline - Date.now();
    if (leftMs <= 250) break;
    const wave = pickRouteWave([...remaining], maxParallel);
    for (const r of wave) remaining.delete(r);

    const waveCtrl = wave.map((route) => {
      const ctrl = new AbortController();
      const onParent = () => ctrl.abort(signal.reason ?? new Error('aborted'));
      if (signal.aborted) ctrl.abort(signal.reason ?? new Error('aborted'));
      else signal.addEventListener('abort', onParent, { once: true });
      const timer = setTimeout(() => ctrl.abort(new Error('slow')), Math.min(PATIENCE, leftMs));
      return {
        route,
        ctrl,
        clearTimer: () => clearTimeout(timer),
        cleanup: () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', onParent);
        },
        gen: null as AsyncGenerator<string> | null,
      };
    });

    type Winner = { idx: number; first: string };
    let winner: Winner | null = null;
    try {
      winner = await new Promise<Winner | null>((resolve) => {
        let settled = false;
        let failed = 0;
        waveCtrl.forEach((wc, idx) => {
          const gen = answer(wc.route, buildMsgs(wc.route), image, wc.ctrl.signal);
          wc.gen = gen;
          (async () => {
            try {
              for (;;) {
                const step = await gen.next();
                if (step.done) throw new Error('empty');
                if (!step.value) continue;
                if (settled) {
                  void gen.return?.(undefined).catch(() => undefined);
                  return;
                }
                settled = true;
                // Abort every slower racer immediately on first valid chunk.
                for (let j = 0; j < waveCtrl.length; j++) {
                  if (j !== idx) {
                    waveCtrl[j].ctrl.abort(new Error('lost parallel race'));
                    void waveCtrl[j].gen?.return?.(undefined).catch(() => undefined);
                  }
                }
                resolve({ idx, first: step.value });
                return;
              }
            } catch (e) {
              if (!settled && !signal.aborted) {
                opts.onFailure?.(wc.route, e);
              }
              failed += 1;
              if (!settled && failed === waveCtrl.length) resolve(null);
            }
          })();
        });
      });
    } finally {
      for (const wc of waveCtrl) {
        if (!winner || wc !== waveCtrl[winner.idx]) wc.cleanup();
      }
    }

    if (winner) {
      const w = waveCtrl[winner.idx];
      // First chunk arrived — cancel wait timer so long streams finish cleanly while keeping parent abort wired.
      w.clearTimer();
      try {
        opts.onRouteSelected?.(w.route);
        yield winner.first;
        if (w.gen) {
          for await (const delta of w.gen) {
            if (signal.aborted) break;
            if (delta) yield delta;
          }
        }
      } finally {
        w.cleanup();
      }
      return;
    }
  }

  if (!gemmaFirst && !signal.aborted) {
    yield* tryGemma();
  }
}

/** Why it didn't answer, surfacing exact HTTP status + short provider error detail. */
export function why(name: string, e: unknown): string {
  const m = String((e as Error)?.message ?? e).trim();
  const parsed = /^(\d{3})(?::\s*(.+))?$/.exec(m);
  const code = parsed?.[1] ?? '';
  const detail = parsed?.[2] ? cleanErrDetail(parsed[2]) : '';
  const suffix = detail ? `: ${detail.slice(0, 140)}` : '';
  const isKeyErr = /api[_\s-]?key|invalid.*key|unauthorized|auth/i.test(detail);

  if (code === '401' || code === '403') {
    return `${name} didn’t accept the key (${code})${suffix || '. Copy it again, or make a new one. A brand-new key can take a minute to start working.'}`;
  }
  if (code === '400' && name === 'Google' && (!detail || isKeyErr)) {
    return `${name} didn’t accept the key${suffix || '. Copy it again, or make a new one. A brand-new key can take a minute to start working.'}`;
  }
  if (code === '400' && detail) {
    return `${name} bad request (400)${suffix}`;
  }
  if ((code === '400' || code === '429') && /^(Claude|OpenAI)$/.test(name)) {
    return `${name} refused (${code})${suffix || '. Check that you have enough credits there, then try again.'}`;
  }
  if (code === '402') return `${name} says this key is out of credit (402)${suffix}.`;
  if (code === '404') return `${name} model or endpoint was not found (404)${suffix || '. Update the model ID.'}`;
  if (code === '410') return `${name} model is deprecated/removed (410 Gone)${suffix || '. Update the model ID.'}`;
  if (code === '429') {
    return detail
      ? `${name} rate limit / quota (429)${suffix}`
      : `${name}’s limit is used up for now. Try again later, or add another key.`;
  }
  if (code && /^4\d\d$/.test(code)) return `${name} didn’t understand the request (${code})${suffix}.`;
  if ((code && /^5\d\d$/.test(code)) || /slow|Timeout/i.test(m)) return `${name} is busy right now${code ? ` (${code})` : ''}${suffix}. Try again in a moment.`;
  if (/fetch|network|UnknownHost|Connect|Socket/i.test(m)) return `${name} can’t be reached. Check your internet.`;
  return m.startsWith(name) ? m : `${name} didn’t answer (${m}).`;
}

/** Condense one or more provider failure messages into a compact HUD toast without raw URLs. */
export function compactBrainReasons(reasons: string[]): string {
  const unique = [...new Set(reasons.map((r) => r.trim()).filter(Boolean))];
  if (!unique.length) return '';
  const providerTags = new Map<string, { tag: string; rank: number }>();
  const extras: string[] = [];
  const providerRe = /^(Groq|Google|OpenRouter|NVIDIA|Claude|OpenAI|Gemma|Your AI|Your PC’s AI)\b(.*)$/i;

  for (const r of unique) {
    const clean = r.replace(/(?:\s+(?:at|from|via|see))?\s*https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim();
    const m = providerRe.exec(clean);
    if (!m) {
      extras.push(clean.slice(0, 80));
      continue;
    }
    const name = m[1];
    let tag = 'error';
    let rank = 1;
    if (BRAIN_BILLING_RE.test(clean) || /\b402\b/.test(clean) || /enough credits/i.test(clean)) {
      tag = 'no credits';
      rank = 5;
    } else if (/invalid.*key|didn’t accept the key|\b40[13]\b/i.test(clean)) {
      tag = 'bad key';
      rank = 5;
    } else if (/\b429\b|rate limit|limit is used up/i.test(clean)) {
      tag = '429 limit';
      rank = 4;
    } else if (/\b503\b|high demand|cooling down after high demand/i.test(clean)) {
      tag = '503 busy';
      rank = 3;
    } else if (/\b5\d\d\b|busy right now|slow|timeout/i.test(clean)) {
      const code = /\b(5\d\d)\b/.exec(clean)?.[1];
      tag = code ? `${code} busy` : 'timeout';
      rank = 3;
    } else if (/internet|can’t be reached/i.test(clean)) {
      tag = 'offline';
      rank = 4;
    } else if (/\b404\b|\b410\b/.test(clean)) {
      tag = 'model 404';
      rank = 3;
    } else if (/\bempty\b|khali jawab/i.test(clean)) {
      tag = 'empty';
      rank = 2;
    }
    const prev = providerTags.get(name);
    if (!prev || rank > prev.rank) providerTags.set(name, { tag, rank });
  }

  const parts = [...providerTags.entries()].map(([name, { tag }]) => `${name} (${tag})`);
  if (parts.length) {
    const core = `AI unavailable: ${parts.join(' · ')}`;
    return extras.length ? `${core} · ${extras[0]}` : `${core} — Settings → AI Keys`;
  }
  return extras.join(' · ');
}

/** Try a new key with a tiny question. Returns '' when it works, else what to do. */
export async function tryKey(link: PhoneLink, p: Provider, key: string): Promise<string> {
  const ask = [{ role: 'user', content: 'Say OK.' }];
  const [route] = routes({ ...link, cloudKey: '', groq: '', nvidia: '', openrouter: '', google: '', claude: '', openai: '', [p]: key, off: [], paid: FREE.includes(p) ? '' : (p as Paid) }, {}, ask, null, false, { max_tokens: 8 });
  try {
    for await (const _ of answer(route, ask, null, AbortSignal.timeout(25_000))) break;
    return '';
  } catch (e) {
    // The free limit or a busy moment: the key itself is fine.
    return /^(429|5\d\d)(:|$)/.test((e as Error).message) ? '' : why(CLOUDS[p].name, e);
  }
}

// ---------------------------------------------------------------------- gemma
export type GemmaState = { state: 'none' | 'loading' | 'waiting' | 'checking' | 'ready' | 'failed'; done: number; lowMemory: boolean };
export const gemmaState = (): Promise<GemmaState> =>
  invoke<GemmaState>('plugin:ultronbrain|gemmastatus').catch(() => ({ state: 'none', done: 0, lowMemory: false }) as GemmaState);
/** Load Gemma before you ask, when it is the one that will answer. */
export async function warmGemma(link: PhoneLink): Promise<void> {
  const g = await gemmaState();
  if (g.state !== 'ready' || g.lowMemory) return;
  if (link.gemmaFirst || !navigator.onLine || !cloudNames(link).length) await invoke('plugin:ultronbrain|gemmawarm').catch(() => undefined);
}
export const gemmaGet = (): Promise<void> => invoke('plugin:ultronbrain|gemmaget');
export const gemmaDelete = (): Promise<void> => invoke('plugin:ultronbrain|gemmadelete');
export const openKeyPage = (page: Provider): Promise<void> => invoke('plugin:ultronbrain|open', { page });
export const pasteKey = async (): Promise<string> => (await invoke<{ text?: string }>('plugin:ultronbrain|paste')).text ?? '';

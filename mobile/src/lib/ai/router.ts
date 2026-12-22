/**
 * Multi-AI brain with key rotation and instant failover.
 *
 * Keys live in the Keystore-backed store (one entry per provider key), never in
 * code or localStorage. Each call starts after the last key used and walks the
 * ring, skipping keys that already failed during this call, so one exhausted
 * key never stops the request.
 */
import { SecureKeys } from '../secure-keys';

export type Provider = 'gemini' | 'groq' | 'deepseek' | 'openrouter' | 'nvidia';

export type PoolKey = { id: string; provider: Provider; key: string; label: string };

export type ProviderInfo = { name: string; base: string; model: string; visionModel: string };

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  gemini: {
    name: 'Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.5-flash-lite',
    visionModel: 'gemini-3.5-flash',
  },
  groq: {
    name: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    visionModel: 'llama-3.2-90b-vision-preview',
  },
  deepseek: {
    name: 'DeepSeek',
    base: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    visionModel: 'deepseek-chat',
  },
  openrouter: {
    name: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    model: 'z-ai/glm-5.3:free',
    visionModel: 'google/gemma-4-26b-a4b-it:free',
  },
  nvidia: {
    name: 'NVIDIA NIM',
    base: 'https://integrate.api.nvidia.com/v1',
    model: 'meta/llama-3.1-70b-instruct',
    visionModel: 'meta/llama-3.2-90b-vision-instruct',
  },
};

const POOL = 'ai.keypool';
export const AI_KEYS_EVENT = 'ultron:ai-keys';

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const keyId = (provider: Provider, key: string): string => `${provider}:${key.slice(-6)}`;

const isProvider = (p: unknown): p is Provider =>
  p === 'gemini' || p === 'groq' || p === 'deepseek' || p === 'openrouter' || p === 'nvidia';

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
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AI_KEYS_EVENT));
  } catch {
    /* not in a browser */
  }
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

async function callProvider(entry: PoolKey, prompt: string, opts: { system?: string; image?: string | null; model?: string }): Promise<string> {
  const info = PROVIDERS[entry.provider];
  const content = opts.image
    ? [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: opts.image } },
      ]
    : prompt;
  const messages = [
    ...(opts.system ? [{ role: 'system', content: opts.system }] : []),
    { role: 'user', content },
  ];
  const res = await fetch(`${info.base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${entry.key}` },
    body: JSON.stringify({
      model: opts.model ?? (opts.image ? info.visionModel : info.model),
      messages,
      temperature: 0.6,
      max_tokens: 1400,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  if (!res.ok || data.error) throw new Error(data.error?.message || String(res.status));
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('The AI sent an empty answer.');
  return text;
}

const CLOUD_FIRST_PRIORITY: Record<Provider, number> = {
  gemini: 0,
  openrouter: 1,
  nvidia: 2,
  groq: 3,
  deepseek: 4,
};

/** Ordered candidate list preferring Gemini -> OpenRouter -> NVIDIA -> Groq -> DeepSeek. */
export function cloudFirstOrder(pool: PoolKey[], failed: Set<string> = new Set()): PoolKey[] {
  return pool
    .filter((k) => !failed.has(k.id))
    .sort((a, b) => CLOUD_FIRST_PRIORITY[a.provider] - CLOUD_FIRST_PRIORITY[b.provider]);
}

/**
 * Cloud-First router: always tries Gemini -> OpenRouter first for best answer
 * quality, failing over automatically to NVIDIA NIM / Groq / DeepSeek if needed.
 */
export async function askRoutedCloudFirst(
  prompt: string,
  opts: { system?: string; image?: string | null; model?: string } = {},
): Promise<{ text: string; via: string }> {
  const pool = await loadPool();
  if (!pool.length) {
    throw new Error('Key pool khali hai. Settings me Gemini / OpenRouter / NVIDIA / Groq keys add karo.');
  }
  const failed = new Set<string>();
  const errors: string[] = [];
  for (const entry of cloudFirstOrder(pool, failed)) {
    try {
      const text = await callProvider(entry, prompt, opts);
      return { text, via: `${PROVIDERS[entry.provider].name} (…${entry.key.slice(-4)})` };
    } catch (e) {
      failed.add(entry.id);
      errors.push(`${PROVIDERS[entry.provider].name}: ${msg(e)}`);
    }
  }
  throw new Error(`Saari AI keys fail ho gayi:\n${errors.join('\n')}`);
}

/**
 * Ask the pool. Every key is tried once; the first good answer wins.
 * Throws only when every key failed, with each provider's reason.
 */
export async function askRouted(
  prompt: string,
  opts: { system?: string; image?: string | null; model?: string } = {},
): Promise<{ text: string; via: string }> {
  const pool = await loadPool();
  if (!pool.length) {
    throw new Error('Key pool khali hai. Settings me Gemini / Groq / DeepSeek / OpenRouter keys add karo.');
  }
  const failed = new Set<string>();
  const errors: string[] = [];
  for (const entry of rotation(pool, failed)) {
    try {
      const text = await callProvider(entry, prompt, opts);
      // Start the next call after whichever key actually answered (not just +1:
      // failover may have skipped ahead several keys).
      cursor = pool.findIndex((k) => k.id === entry.id) + 1;
      return { text, via: `${PROVIDERS[entry.provider].name} (…${entry.key.slice(-4)})` };
    } catch (e) {
      failed.add(entry.id);
      errors.push(`${PROVIDERS[entry.provider].name}: ${msg(e)}`);
    }
  }
  throw new Error(`Saari AI keys fail ho gayi:\n${errors.join('\n')}`);
}

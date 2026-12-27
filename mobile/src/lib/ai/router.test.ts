import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advance,
  askLiveBrain,
  askRouted,
  askRoutedCloudFirst,
  assertSecureEndpoint,
  callGeminiGrounded,
  checkProviderHealth,
  classifyTaskComplexity,
  clearGeminiRouterModelCache,
  clearProviderDiagnostics,
  cloudFirstOrder,
  compareModels,
  DEFAULT_PROVIDER_TIMEOUT_MS,
  GEMINI_SAFETY_SETTINGS_BLOCK_NONE,
  getProviderDiagnostics,
  isKeyOnCooldown,
  loadPool,
  loadProviderPriority,
  needsVerification,
  normalizePool,
  PROVIDERS,
  resetRotation,
  rotation,
  savePool,
  saveProviderPriority,
  selectModelForProvider,
  streamRoutedCloudFirst,
  syncSingleProviderKeyToPool,
  TOTAL_TURN_TIMEOUT_MS,
  type PoolKey,
} from './router';
import { saveExtendedPrefs } from '../jarvis-prefs';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(k: string): string | null {
    return this.store.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.store.set(k, v);
  }
  removeItem(k: string): void {
    this.store.delete(k);
  }
  clear(): void {
    this.store.clear();
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  resetRotation();
  clearProviderDiagnostics();
  clearGeminiRouterModelCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const pool = (): PoolKey[] =>
  normalizePool([
    { provider: 'gemini', key: 'gem-key-111111', label: 'personal' },
    { provider: 'groq', key: 'groq-key-222222' },
    { provider: 'deepseek', key: 'ds-key-333333' },
  ]);

describe('normalizePool', () => {
  it('trims keys, drops empties, rejects unknown providers and removes duplicates', () => {
    const out = normalizePool([
      { provider: 'gemini', key: '  key-a11111  ' },
      { provider: 'gemini', key: 'key-a11111', label: 'dup' },
      { provider: 'nope', key: 'key-b22222' },
      { provider: 'groq', key: '   ' },
      { provider: 'groq', key: 'key-c33333', label: ' office ' },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ provider: 'gemini', key: 'key-a11111', label: 'Gemini' });
    expect(out[1]).toMatchObject({ provider: 'groq', key: 'key-c33333', label: 'office' });
    expect(out[0].id).not.toBe(out[1].id);
  });
});

describe('rotation', () => {
  it('walks the ring from the cursor and wraps around', () => {
    const keys = pool();
    expect(rotation(keys).map((k) => k.provider)).toEqual(['gemini', 'groq', 'deepseek']);
    advance();
    expect(rotation(keys).map((k) => k.provider)).toEqual(['groq', 'deepseek', 'gemini']);
    advance();
    advance();
    expect(rotation(keys).map((k) => k.provider)).toEqual(['gemini', 'groq', 'deepseek']);
  });

  it('skips keys that already failed during this call', () => {
    const keys = pool();
    const failed = new Set([keys[0].id]);
    expect(rotation(keys, failed).map((k) => k.provider)).toEqual(['groq', 'deepseek']);
    expect(rotation(keys, new Set(keys.map((k) => k.id)))).toEqual([]);
  });

  it('orders cloud-first candidates Groq -> Gemini -> OpenRouter -> NVIDIA', () => {
    const mixed = normalizePool([
      { provider: 'nvidia', key: 'nv-k-222222' },
      { provider: 'openrouter', key: 'or-k-333333' },
      { provider: 'gemini', key: 'gem-k-444444' },
      { provider: 'groq', key: 'groq-k-111111' },
    ]);
    expect(cloudFirstOrder(mixed).map((k) => k.provider)).toEqual(['groq', 'gemini', 'openrouter', 'nvidia']);
  });
});

describe('savePool / loadPool', () => {
  it('round-trips through SecureKeys and clears the entry for an empty pool', async () => {
    await savePool(pool());
    const loaded = await loadPool();
    expect(loaded.map((k) => k.provider)).toEqual(['gemini', 'groq', 'deepseek']);
    expect(localStorage.getItem('ultron.secure.ai.keypool')).toContain('gem-key-111111');

    await savePool([]);
    expect(await loadPool()).toEqual([]);
    expect(localStorage.getItem('ultron.secure.ai.keypool')).toBeNull();
  });

  it('returns an empty pool when storage holds junk', async () => {
    localStorage.setItem('ultron.secure.ai.keypool', '{not json');
    expect(await loadPool()).toEqual([]);
  });
});

describe('askRouted', () => {
  it('throws a helpful error when the pool is empty', async () => {
    await expect(askRouted('hi')).rejects.toThrow(/pool khali/i);
  });

  it('races providers in parallel (fastest-wins), aborts slower requests, and cools down dead keys immediately', async () => {
    await savePool(pool());
    const abortedAuths: string[] = [];
    const startedAuths: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { headers: Record<string, string>; body: string; signal?: AbortSignal }) => {
        const auth = init.headers.Authorization;
        startedAuths.push(auth);
        if (auth.includes('gem-key-111111')) {
          return await new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              abortedAuths.push(auth);
              reject(new DOMException('aborted', 'AbortError'));
            });
          });
        }
        if (auth.includes('ds-key-333333')) {
          return { ok: false, status: 401, json: async () => ({ error: { message: 'invalid key' } }) };
        }
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Fast Groq reply' } }] }) };
      }),
    );

    const first = await askRouted('hello', { system: 'be brief' });
    expect(first.text).toBe('Fast Groq reply');
    expect(first.via).toMatch(/Groq/);
    expect(startedAuths).toContain('Bearer gem-key-111111');
    expect(startedAuths).toContain('Bearer groq-key-222222');
    expect(abortedAuths).toContain('Bearer gem-key-111111'); // slower racer aborted immediately
    expect(isKeyOnCooldown(pool()[2].id)).toBe(true); // 401 immediately cooled down

    // Next call skips the 401 DeepSeek key in 0ms!
    startedAuths.length = 0;
    const second = await askRouted('hello again');
    expect(second.text).toBe('Fast Groq reply');
    expect(startedAuths).not.toContain('Bearer ds-key-333333');
  });

  it('reports every provider error when all keys fail', async () => {
    await savePool(pool());
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: false,
        status: 500,
        json: async () => ({ error: { message: url.includes('groq') ? 'groq down' : 'boom' } }),
      })),
    );
    await expect(askRouted('hi')).rejects.toThrow(/Saari AI keys fail ho gayi[\s\S]*Gemini[\s\S]*Groq[\s\S]*DeepSeek/);
  });

  it('uses the vision model when an image is attached', async () => {
    await savePool(normalizePool([{ provider: 'gemini', key: 'only-key-444444' }]));
    let body: { model: string; messages: Array<{ content: unknown }> } | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body: string }) => {
        body = JSON.parse(init.body);
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'a cat' } }] }) };
      }),
    );
    const out = await askRouted('what is this?', { image: 'data:image/jpeg;base64,xxxx' });
    expect(out.text).toBe('a cat');
    expect(body?.model).toBe('gemini-3.5-flash');
    const content = body?.messages[0].content as Array<{ type: string }>;
    expect(content.some((c) => c.type === 'image_url')).toBe(true);
  });

  it('supports OpenAI, Anthropic Claude (/messages), and Hugging Face with complexity routing & compareModels', async () => {
    expect(classifyTaskComplexity('hi bro')).toBe('simple');
    expect(classifyTaskComplexity('Debug this OWASP SQL injection vulnerability step-by-step')).toBe('complex');
    expect(needsVerification('GST filing deadline is 2026 and interest rate is 18%')).toBe(true);
    expect(needsVerification('Hello Boss, kaise ho?')).toBe(false);

    const expanded = normalizePool([
      { provider: 'openai', key: 'sk-openai-111111' },
      { provider: 'anthropic', key: 'sk-ant-222222' },
      { provider: 'huggingface', key: 'hf-key-333333' },
    ]);
    expect(expanded.map((k) => k.provider)).toEqual(['openai', 'anthropic', 'huggingface']);
    expect(selectModelForProvider(expanded[0], { routingMode: 'auto', prompt: 'hi' }).model).toBe('gpt-4o-mini');
    expect(selectModelForProvider(expanded[0], { routingMode: 'auto', prompt: 'refactor database schema architecture' }).model).toBe('gpt-4o');

    await savePool(expanded);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('anthropic.com/v1/messages')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ content: [{ text: 'Claude response: step 1 check SQLite.' }], usage: { input_tokens: 12, output_tokens: 18 } }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ choices: [{ message: { content: 'Provider response: step 1 compare indexed vs sqlite.' } }], usage: { prompt_tokens: 10, completion_tokens: 20 } }),
        };
      }),
    );

    const cmp = await compareModels('Compare SQLite vs IndexedDB', { maxProviders: 3 });
    expect(cmp).toHaveLength(3);
    expect(cmp.every((r) => r.ok && r.score > 0)).toBe(true);
    expect(cmp.find((r) => r.provider === 'anthropic')?.text).toContain('Claude response');
  });

  it('enforces HTTPS for external endpoints while allowing local/LAN HTTP', () => {
    expect(assertSecureEndpoint('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1');
    expect(assertSecureEndpoint('http://127.0.0.1:11434')).toBe('http://127.0.0.1:11434');
    expect(assertSecureEndpoint('http://192.168.1.25:8123')).toBe('http://192.168.1.25:8123');
    expect(assertSecureEndpoint('http://homeassistant.local:8123')).toBe('http://homeassistant.local:8123');
    expect(() => assertSecureEndpoint('http://example.com/api')).toThrow(/HTTPS/i);
    expect(() => assertSecureEndpoint('http://127.0.0.1:11434', false)).toThrow(/HTTPS/i);
  });

  it('honors custom provider priority, runs health checks, passes timeout signals, and streams SSE deltas', async () => {
    saveProviderPriority(['deepseek', 'groq']);
    expect(loadProviderPriority().slice(0, 2)).toEqual(['deepseek', 'groq']);
    const keys = pool();
    expect(cloudFirstOrder(keys).map((k) => k.provider)).toEqual(['deepseek', 'groq', 'gemini']);

    let sawSignal = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.signal) sawSignal = true;
        if (url.endsWith('/models')) return { ok: true, status: 200 };
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n'));
            controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Boss"}}]}\n\n'));
            controller.enqueue(enc.encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/event-stream' }),
          body: stream,
        };
      }),
    );

    const health = await checkProviderHealth(keys[0]);
    expect(health.ok).toBe(true);
    expect(health.status).toBe(200);
    expect(sawSignal).toBe(true);

    await savePool(keys);
    const deltas: string[] = [];
    const streamed = await streamRoutedCloudFirst('Hi', (d) => deltas.push(d));
    expect(streamed.text).toBe('Hello Boss');
    expect(deltas).toEqual(['Hello ', 'Boss']);
    expect(streamed.via).toMatch(/DeepSeek/);
  });
});

describe('Live Brain (Gemini 2.5 Flash + Google Search grounding)', () => {
  it('calls native generateContent with google_search grounded tools and parses candidates', async () => {
    await savePool(pool());
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: { body: string }) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'Delhi me aaj mausam saaf rahega, 24°C.', thought: false },
                  ],
                },
                groundingMetadata: {
                  groundingChunks: [{ web: { uri: 'https://weather.example/delhi' } }],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 9 },
          }),
        };
      }),
    );

    const res = await askLiveBrain('Aaj Delhi ka mausam kaisa hai?', { system: 'Short jawab do.' });
    expect(res.grounded).toBe(true);
    expect(res.text).toContain('Delhi me aaj mausam');
    expect(res.via).toContain('gemini-3.8-flash');
    expect(res.via).toContain('Google Search');
    expect(res.sources).toEqual(['https://weather.example/delhi']);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/v1beta/models/gemini-3.8-flash:generateContent');
    expect(calls[0].url).toContain('key=gem-key-111111');
    expect(calls[0].body.tools).toEqual([{ google_search: {} }]);
    expect(calls[0].body.contents).toEqual([
      { parts: [{ text: 'Aaj Delhi ka mausam kaisa hai?' }] },
    ]);
    const sys = calls[0].body.systemInstruction as { parts: Array<{ text: string }> };
    expect(sys.parts[0].text).toContain('Short jawab do.');
    expect(sys.parts[0].text).toContain('Google Search');
  });

  it('falls back to the normal cloud-first router when grounded Gemini fails', async () => {
    await savePool(pool());
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes(':generateContent')) {
          return {
            ok: false,
            status: 400,
            json: async () => ({ error: { message: 'grounding unavailable' } }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: 'Fallback answer.' } }],
            usage: { prompt_tokens: 5, completion_tokens: 3 },
          }),
        };
      }),
    );

    const res = await askLiveBrain('Aaj ka news kya hai?');
    expect(res.grounded).toBe(false);
    expect(res.text).toBe('Fallback answer.');
    expect(res.sources).toEqual([]);
    expect(res.via).toMatch(/Groq/); // Groq fast lane wins parallel cloud-first fallback!
    expect(calls[0]).toContain(':generateContent');
    // Grounding 400 triggers one no-tools retry on generateContent before falling back to /chat/completions.
    expect(calls[1]).toContain(':generateContent');
    expect(calls[2]).toContain('/chat/completions');
  });

  it('uses active models, logs redacted 404/400/410 diagnostics, and skips exhausted OpenAI credits cleanly', async () => {
    expect(PROVIDERS.gemini.model).toBe('gemini-3.8-flash');
    expect(PROVIDERS.gemini.fastModel).toBe('gemini-3.5-flash-lite');
    expect(PROVIDERS.gemini.powerfulModel).toBe('gemini-3.8-flash');
    expect(PROVIDERS.openrouter.model).toBe('openrouter/free');
    expect(PROVIDERS.nvidia.model).toBe('nvidia/nemotron-3.5-lightning-30b-a3b');
    expect(PROVIDERS.nvidia.model).not.toContain('llama-3.1-70b');

    const keys = normalizePool([
      { provider: 'gemini', key: 'gem-bad-111111' },
      { provider: 'openrouter', key: 'or-lim-222222' },
      { provider: 'nvidia', key: 'nv-old-333333' },
      { provider: 'openai', key: 'oa-nocred-444444' },
      { provider: 'huggingface', key: 'hf-ok-555555' },
    ]);
    await savePool(keys);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const attempted: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        attempted.push(url);
        if (url.includes('generativelanguage.googleapis.com')) {
          return { ok: false, status: 404, json: async () => ({ error: { message: 'model not found' } }) };
        }
        if (url.includes('openrouter.ai')) {
          return { ok: false, status: 400, json: async () => ({ error: { message: 'rate limit reached' } }) };
        }
        if (url.includes('integrate.api.nvidia.com')) {
          return { ok: false, status: 410, json: async () => ({ error: { message: 'model deprecated' } }) };
        }
        if (url.includes('api.openai.com')) {
          return { ok: false, status: 429, json: async () => ({ error: { message: 'You exceeded your current quota (insufficient_quota)' } }) };
        }
        // Delay healthy HF slightly so parallel OpenAI 429 finishes first and records its diagnostic too.
        await new Promise((r) => setTimeout(r, 20));
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Healthy HF reply.' } }] }) };
      }),
    );

    const first = await askRoutedCloudFirst('Hello');
    expect(first.text).toBe('Healthy HF reply.');
    expect(first.via).toMatch(/Hugging Face/);

    const diags = getProviderDiagnostics();
    expect(diags.map((d) => d.status).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([400, 404, 410, 429]);
    expect(diags.find((d) => d.provider === 'gemini')?.model).toBe('gemini-3.5-flash-lite');
    expect(diags.find((d) => d.provider === 'openrouter')?.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(diags.find((d) => d.provider === 'nvidia')?.status).toBe(410);
    expect(diags.find((d) => d.provider === 'openai')?.reason).toMatch(/insufficient_quota/i);
    expect(isKeyOnCooldown(keys[3].id)).toBe(true); // OpenAI credits exhausted -> cooled down
    expect(isKeyOnCooldown(keys[2].id)).toBe(true); // NVIDIA 410 -> cooled down
    expect(isKeyOnCooldown(keys[1].id)).toBe(true); // OpenRouter limit -> cooled down

    // Second call skips OpenRouter, NVIDIA, and OpenAI immediately without stalling.
    attempted.length = 0;
    const second = await askRoutedCloudFirst('Hello again');
    expect(second.via).toMatch(/Hugging Face/);
    expect(attempted.some((u) => u.includes('api.openai.com'))).toBe(false);
    expect(attempted.some((u) => u.includes('integrate.api.nvidia.com'))).toBe(false);
    expect(attempted.some((u) => u.includes('openrouter.ai'))).toBe(false);
    warnSpy.mockRestore();
  });

  it('clears cooldowns on key replacement, sends x-goog-api-key, and retries Gemini without tools on 429', async () => {
    const oldKeys = normalizePool([
      { provider: 'openrouter', key: 'or-old-111111' },
      { provider: 'nvidia', key: 'nv-old-222222' },
    ]);
    await savePool(oldKeys);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'rate limit reached' } }) })),
    );
    await expect(askRoutedCloudFirst('Hi')).rejects.toThrow();
    expect(isKeyOnCooldown(oldKeys[0].id)).toBe(true);

    // Replacing key via syncSingleProviderKeyToPool replaces old entry and clears cooldown immediately.
    await syncSingleProviderKeyToPool('openrouter', 'or-new-999999');
    expect(isKeyOnCooldown(oldKeys[0].id)).toBe(false);

    // callGeminiGrounded retries without google_search tools on 429 and sends x-goog-api-key.
    const gemReqs: Array<{ headers?: Record<string, string>; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { headers?: Record<string, string>; body: string }) => {
        gemReqs.push({ headers: init.headers, body: JSON.parse(init.body) });
        if (gemReqs.length === 1) {
          return { ok: false, status: 429, json: async () => ({ error: { message: 'grounding quota exceeded' } }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ candidates: [{ content: { parts: [{ text: 'Gemini plain OK' }] } }] }),
        };
      }),
    );
    const gemRes = await callGeminiGrounded({ id: 'gemini:123456', provider: 'gemini', key: 'AIza-test-123456', label: 'Gemini' }, 'Hello');
    expect(gemRes.text).toBe('Gemini plain OK');
    expect(gemReqs).toHaveLength(2);
    expect(gemReqs[0].headers?.['x-goog-api-key']).toBe('AIza-test-123456');
    expect(gemReqs[0].body.tools).toBeDefined();
    expect(gemReqs[1].body.tools).toBeUndefined();

    // checkProviderHealth probes Gemini native /v1beta/models with x-goog-api-key and surfaces error text.
    let probeUrl = '';
    let probeHeaders: Record<string, string> | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
        probeUrl = url;
        probeHeaders = init?.headers;
        return { ok: false, status: 400, json: async () => ({ error: { message: 'API key not valid' } }) };
      }),
    );
    const health = await checkProviderHealth({ id: 'gemini:bad123', provider: 'gemini', key: 'AIza-bad123', label: 'Gemini' });
    expect(probeUrl).toBe('https://generativelanguage.googleapis.com/v1beta/models');
    expect(probeHeaders?.['x-goog-api-key']).toBe('AIza-bad123');
    expect(health.ok).toBe(false);
    expect(health.error).toContain('API key not valid');
  });

  it('applies 5s default timeout, 8s turn cap, 503/401/402/429 cooldowns, custom system prompt, Gemini BLOCK_NONE, and OpenRouter preset priority', async () => {
    expect(DEFAULT_PROVIDER_TIMEOUT_MS).toBe(5_000);
    expect(TOTAL_TURN_TIMEOUT_MS).toBe(8_000);
    saveExtendedPrefs({
      customSystemPrompt: 'Direct mode active.',
      openRouterModel: 'cognitivecomputations/dolphin-mistral-24b-venice-edition',
      preferOpenRouter: true,
    });

    const pool = normalizePool([
      { provider: 'gemini', key: 'AIza-test-111111' },
      { provider: 'openrouter', key: 'sk-or-test-222222' },
    ]);
    await savePool(pool);
    expect(cloudFirstOrder(pool)[0].provider).toBe('openrouter');
    expect(selectModelForProvider(pool[1], { prompt: 'hello' }).model).toBe(
      'cognitivecomputations/dolphin-mistral-24b-venice-edition',
    );

    const orBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body?: string }) => {
        if (init?.body) orBodies.push(JSON.parse(init.body));
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Venice OK' } }] }) };
      }),
    );
    const live = await askLiveBrain('Tell me a joke');
    expect(live.text).toBe('Venice OK');
    expect(orBodies[0].model).toBe('cognitivecomputations/dolphin-mistral-24b-venice-edition');
    expect((orBodies[0].messages as Array<{ role: string; content: string }>)[0].content).toContain('Direct mode active.');

    const gemBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body?: string }) => {
        if (init?.body) gemBodies.push(JSON.parse(init.body));
        return { ok: false, status: 503, json: async () => ({ error: { message: 'overloaded' } }) };
      }),
    );
    await expect(callGeminiGrounded(pool[0], 'Ping')).rejects.toThrow(/overloaded/);
    expect(gemBodies[0].safetySettings).toEqual(GEMINI_SAFETY_SETTINGS_BLOCK_NONE);
    expect((gemBodies[0].systemInstruction as { parts: Array<{ text: string }> }).parts[0].text.startsWith('Direct mode active.')).toBe(true);
    expect(isKeyOnCooldown(pool[0].id)).toBe(true); // 503 triggers short cooldown

    saveExtendedPrefs({ customSystemPrompt: '', openRouterModel: '', preferOpenRouter: false });
  });

  it('skips all cooled-down keys (401/402/429/503) in 0ms without calling fetch', async () => {
    const keys = normalizePool([
      { provider: 'groq', key: 'gsk-dead-111111' },
      { provider: 'openai', key: 'sk-nocred-222222' },
    ]);
    await savePool(keys);
    const fetchMock = vi.fn(async (url: string) => ({
      ok: false,
      status: url.includes('groq') ? 401 : 402,
      json: async () => ({ error: { message: url.includes('groq') ? 'invalid key' : 'no credits' } }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(askRoutedCloudFirst('Hi')).rejects.toThrow(/fail ho gayi/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(isKeyOnCooldown(keys[0].id)).toBe(true);
    expect(isKeyOnCooldown(keys[1].id)).toBe(true);

    // Second call skips both dead keys in 0ms (zero fetch calls).
    await expect(askRoutedCloudFirst('Hi again')).rejects.toThrow(/cooldown/i);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ calls: [] as [string, Record<string, unknown>][], reply: (_c: string, _a: Record<string, unknown>): unknown => undefined }));
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class { onmessage = (_: unknown) => {}; },
  invoke: async (c: string, a: Record<string, unknown>) => (native.calls.push([c, a]), native.reply(c, a)),
}));

import { answer, clearBrainCooldowns, clearGeminiModelCache, clearLastBrainFailure, compactBrainReasons, copyPcKeys, GEMINI_SAFETY_SETTINGS_BLOCK_NONE, geminiGroundingBody, geminiSseText, gemmaArgs, getBrainCooldownReason, getLastBrainFailure, isBrainProviderCooling, keyOwner, LIVE_BRAIN_MODEL, LIVE_BRAIN_SYSTEM, PATIENCE, pcKeys, raceAnswers, routes, sseText, TOTAL_TURN_TIMEOUT_MS, tryKey, warmGemma, why, type Route } from './brain';
import { instantGreetingReply, isInstantGreetingText, parseCommand } from './voice/commands';
import { loadLink } from './phone';
import { saveExtendedPrefs } from './jarvis-prefs';

const GK = `gsk_${'g'.repeat(40)}`;
const NV = `nvapi-${'a'.repeat(40)}`;
const OR = `sk-or-v1-${'b'.repeat(40)}`;
const GO = `AQ.${'c'.repeat(40)}`;
const CL = `sk-ant-api03-${'e'.repeat(40)}`;
const OA = `sk-proj-${'f'.repeat(40)}`;
const link = { ...loadLink(), cloudKey: '' };
const ask = [
  { role: 'system', content: 'rules' },
  { role: 'user', content: 'What is this?' },
];
const names = (r: Route[]) => r.map((x) => x.name);
type Out = { onData: { onmessage: (m: unknown) => void } };
const sse = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}`;
const all = async (r: Route, s = new AbortController().signal) => {
  let out = '';
  for await (const t of answer(r, ask, null, s)) out += t;
  return out;
};

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
  native.calls = [];
  native.reply = () => undefined;
  clearGeminiModelCache();
  clearLastBrainFailure();
  clearBrainCooldowns();
});
afterEach(() => vi.unstubAllGlobals());

describe('which brain answers', () => {
  it('uses the PC’s keys, prefers OpenRouter before NVIDIA, and lets your own key win', () => {
    const r = routes({ ...link, nvidia: NV }, { nvidia: 'pc-nv', openrouter: 'pc-or' }, ask, null, false);
    expect([...new Set(names(r))]).toEqual(['OpenRouter', 'NVIDIA']);
    expect([...new Set(r.map((x) => 'key' in x && x.key))]).toEqual(['pc-or', NV]);
  });
  it('Gemma steps in last, or first when you choose so, and alone when there is no key', () => {
    expect([...new Set(names(routes({ ...link, nvidia: NV }, {}, ask, null, true)))]).toEqual(['NVIDIA', 'Gemma']);
    expect([...new Set(names(routes({ ...link, nvidia: NV, gemmaFirst: true }, {}, ask, null, true)))]).toEqual(['Gemma', 'NVIDIA']);
    expect(names(routes(link, {}, ask, null, true))).toEqual(['Gemma']);
    expect(routes(link, {}, ask, null, false)).toEqual([]);
  });
  it('picks a model that can see when there is a picture', () => {
    const model = (img: string | null) => routes(link, { openrouter: OR }, ask, img, false).map((x) => 'body' in x && x.body.model)[0];
    expect(model('data:image/jpeg;base64,x')).not.toBe(model(null));
  });
});

it.each([[GK, 'groq'], [NV, 'nvidia'], [` ${OR}\n`, 'openrouter'], [GO, 'google'], [`AIza${'d'.repeat(35)}`, 'google'], [CL, 'claude'], [OA, 'openai'], [`sk-ant-admin01-${'e'.repeat(40)}`, null], ['sk-proj-123', null], ['hello', null], ['', null]])('knows whose key it is: %s', (k, want) =>
  expect(keyOwner(k)).toBe(want),
);

describe('the PC’s keys', () => {
  it('are copied with the pairing key, and kept when the PC has none to give', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ nvidia: NV, openrouter: '' })));
    vi.stubGlobal('fetch', f);
    await copyPcKeys('https://pc.tail1.ts.net', 'pair');
    expect(f).toHaveBeenCalledWith('https://pc.tail1.ts.net/v1/ultron/phone/keys', expect.objectContaining({ headers: { 'X-Ultron-Phone': 'pair' } }));
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 })); // an older PC
    await copyPcKeys('https://pc.tail1.ts.net', 'pair');
    expect(pcKeys().nvidia).toBe(NV);
  });
});

describe('answers', () => {
  const nvidia = () => routes(link, { nvidia: NV }, ask, null, false)[0];
  it('NVIDIA goes through the app, which web pages can’t call', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    native.reply = (c, a) => {
      const { onmessage } = (a as Out).onData;
      if (c.endsWith('|cloud')) [{ text: sse('Hello ') }, { text: ': ping' }, { text: sse('sir.') }, { text: 'data: [DONE]' }, { end: true }].forEach((m) => onmessage(m));
    };
    expect(await all(nvidia())).toBe('Hello sir.');
    expect(f).not.toHaveBeenCalled();
    expect(native.calls[0][1].url).toBe('https://integrate.api.nvidia.com/v1/chat/completions');
  });
  it('OpenRouter is called directly, across split packets', async () => {
    const text = `${sse('One ')}\n\n${sse('two.')}\n\ndata: [DONE]\n\n`;
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
      start(c) {
        for (const part of text.match(/[\s\S]{1,17}/g)!) c.enqueue(new TextEncoder().encode(part));
        c.close();
      },
    })));
    expect(await all(routes(link, { openrouter: OR }, ask, null, false)[0])).toBe('One two.');
  });
  it('a refused key and a stop both end it', async () => {
    native.reply = (c) => { if (c.endsWith('|cloud')) throw '401'; };
    await expect(all(nvidia())).rejects.toThrow('401');
    expect(isBrainProviderCooling('NVIDIA', NV)).toBe(true);
    clearBrainCooldowns();
    native.reply = () => undefined; // never answers
    const c = new AbortController();
    const waiting = all(nvidia(), c.signal);
    c.abort();
    await expect(waiting).rejects.toThrow();
    expect(native.calls.some(([n]) => n.endsWith('|aistop'))).toBe(true);
  });
});

it('Gemma gets the rules, the last lines of the talk, and the picture', () => {
  const talk = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}` }));
  const a = gemmaArgs([ask[0], ...talk, ask[1]], 'data:image/jpeg;base64,QUJD');
  expect(a).toMatchObject({ system: 'rules', ask: 'What is this?', image: 'QUJD' });
  expect(a.turns.map((t) => t.text)).toEqual(['12', '13', '14', '15', '16', '17', '18', '19']);
});

it('Google is asked directly, with a thinking level it accepts', () => {
  const [r] = routes({ ...link, google: GO }, {}, ask, 'data:image/jpeg;base64,x', false, { max_tokens: 300 });
  expect(r).toMatchObject({ name: 'Google', key: GO, body: { reasoning_effort: 'low', max_tokens: 2000 } });
  expect(why('Google', new Error('400'))).toMatch(/didn’t accept the key/);
});

it('a paid AI never answers unless you switched that one on', () => {
  const other = { base: 'https://api.deepseek.com/v1', key: 'ds', model: 'x' };
  const all = { ...link, claude: CL, openai: OA, nvidia: NV, cloudKey: 'mine' };
  const got = (more: object) => [...new Set(names(routes({ ...all, ...more }, { claude: CL, openai: OA, openrouter: OR, other }, ask, null, true)))];
  expect(got({})).toEqual(['OpenRouter', 'NVIDIA', 'Gemma']);
  expect(got({ paid: 'claude' })).toEqual(['Claude', 'OpenRouter', 'NVIDIA', 'Gemma']);
  expect(got({ paid: 'other' })).toEqual(['Your AI', 'OpenRouter', 'NVIDIA', 'Gemma']);
  expect(got({ off: ['nvidia'] })).toEqual(['OpenRouter', 'Gemma']);
  expect(why('OpenAI', new Error('429'))).toMatch(/enough credits/);
});

it('Claude and OpenAI never get the temperature they refuse, not even as the PC’s own choice', () => {
  const extra = { temperature: 0.6, max_tokens: 300 };
  const other = { base: 'https://api.anthropic.com/v1', key: CL, model: 'claude-haiku-5-5' };
  for (const paid of ['claude', 'openai', 'other'] as const) {
    const r = routes({ ...link, claude: CL, openai: OA, nvidia: NV, paid }, { other }, ask, null, false, extra).map((x) => 'body' in x && [x.body.temperature, x.body.max_tokens, x.body.max_completion_tokens]);
    expect(r[0]).toEqual([undefined, undefined, 2000]);
    expect(r.slice(1).every((row) => Array.isArray(row) && row[0] === 0.6 && row[1] === 300)).toBe(true);
  }
});

it('loads Gemma early only when it will be the one to answer', async () => {
  let g = { state: 'ready', done: 1, lowMemory: false };
  native.reply = (c) => (c.endsWith('|gemmastatus') ? g : undefined);
  const warmed = async (l: typeof link) => {
    native.calls = [];
    await warmGemma(l);
    return native.calls.some(([c]) => c.endsWith('|gemmawarm'));
  };
  vi.stubGlobal('navigator', { onLine: true });
  expect(await warmed(link)).toBe(true); // no key
  expect(await warmed({ ...link, nvidia: NV })).toBe(false);
  expect(await warmed({ ...link, nvidia: NV, gemmaFirst: true })).toBe(true);
  vi.stubGlobal('navigator', { onLine: false });
  expect(await warmed({ ...link, nvidia: NV })).toBe(true);
  g = { ...g, lowMemory: true };
  expect(await warmed(link)).toBe(false);
});

it('says what to do when it fails', async () => {
  expect(why('NVIDIA', new Error('401'))).toMatch(/didn’t accept the key/);
  expect(why('NVIDIA', new Error('429'))).toMatch(/limit is used up/);
  expect(why('NVIDIA', new Error('UnknownHostException'))).toMatch(/internet/);
  expect(() => sseText('data: {"error":{"message":"overloaded"}}')).toThrow('overloaded');
  native.reply = (c) => { if (c.endsWith('|cloud')) throw '403'; };
  expect(await tryKey(link, 'nvidia', NV)).toMatch(/didn’t accept/);
  native.reply = (c) => { if (c.endsWith('|cloud')) throw '429'; }; // busy, but the key is right
  expect(await tryKey(link, 'nvidia', NV)).toBe('');
});

describe('Live Brain (Gemini 2.5 Flash + Google Search grounding)', () => {
  it('asks native Gemini 2.5 Flash with google_search enabled and streams candidate text', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: { body: string }) => {
        calls.push({ url, body: JSON.parse(init.body) });
        const sseLines =
          [
            `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Delhi me aaj ' }] } }] })}`,
            `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'mausam saaf hai.' }] } }] })}`,
          ].join('\n\n') + '\n\n';
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(sseLines));
              c.close();
            },
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }),
    );

    const [google] = routes({ ...link, google: GO }, {}, ask, null, false);
    expect(await all(google)).toBe('Delhi me aaj mausam saaf hai.');
    expect(calls).toHaveLength(1);
    expect(LIVE_BRAIN_MODEL).toBe('gemini-3.8-flash');
    expect(calls[0].url).toContain(`/v1beta/models/${LIVE_BRAIN_MODEL}:streamGenerateContent`);
    expect(calls[0].url).toContain(`key=${encodeURIComponent(GO)}`);
    expect(calls[0].body.tools).toEqual([{ google_search: {} }]);
    const sys = calls[0].body.systemInstruction as { parts: Array<{ text: string }> };
    expect(sys.parts[0].text).toContain('Google Search');
    expect(calls[0].body.contents).toEqual([{ role: 'user', parts: [{ text: 'What is this?' }] }]);
  });

  it('adds image inline_data and ignores thought parts in grounded replies', () => {
    const body = geminiGroundingBody(ask, 'data:image/jpeg;base64,QUJD');
    const contents = body.contents as Array<{ parts: Array<Record<string, unknown>> }>;
    expect(contents[0].parts[1]).toEqual({ inline_data: { mime_type: 'image/jpeg', data: 'QUJD' } });
    expect(body.systemInstruction).toEqual({ parts: [{ text: expect.stringContaining(LIVE_BRAIN_SYSTEM) }] });
    expect(
      geminiSseText(
        `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'soch', thought: true }, { text: 'jawab' }] } }] })}`,
      ),
    ).toBe('jawab');
    expect(geminiSseText('data: [DONE]')).toBeNull();
    expect(geminiSseText(': keepalive')).toBeNull();
  });

  it('uses active model IDs, omits reasoning_effort on OpenRouter, and records redacted 404/400/410 failures', async () => {
    clearLastBrainFailure();
    const gRoute = routes({ ...link, google: GO }, {}, ask, null, false)[0];
    const orRoute = routes({ ...link, openrouter: OR }, {}, ask, null, false)[0];
    const nvRoute = routes({ ...link, nvidia: NV }, {}, ask, null, false)[0];
    const oaRoute = routes({ ...link, openai: OA, paid: 'openai' }, {}, ask, null, false)[0];

    expect('body' in gRoute && gRoute.body.model).toBe('gemini-3.8-flash');
    expect('body' in orRoute && orRoute.body.model).toBe('openrouter/free');
    expect('body' in orRoute && orRoute.body.reasoning_effort).toBeUndefined();
    expect('body' in nvRoute && nvRoute.body.model).toBe('nvidia/nemotron-3.5-lightning-30b-a3b');
    expect('body' in oaRoute && oaRoute.body.model).toBe('gpt-4o-mini');

    expect(why('Google', new Error('404'))).toMatch(/404/);
    expect(why('NVIDIA', new Error('410'))).toMatch(/410/);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not found', { status: 404 })));
    await expect(all(gRoute)).rejects.toThrow('404');
    expect(getLastBrainFailure()).toMatchObject({
      name: 'Google',
      status: 404,
    });
    expect(getLastBrainFailure()?.url).toContain('key=***');
    expect(getLastBrainFailure()?.url).not.toContain(GO);

    // Dynamic v1beta/models discovery on 404 recovers cleanly!
    clearGeminiModelCache();
    const seenUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seenUrls.push(url);
        if (url.includes('/v1beta/models?key=')) {
          return new Response(
            JSON.stringify({
              models: [
                { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/models/gemini-4-hydrogen:streamGenerateContent')) {
          return new Response(
            `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Shayari ready!' }] } }] })}\n\n`,
            { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
          );
        }
        return new Response('model not found', { status: 404 });
      }),
    );
    expect(await all(gRoute)).toBe('Shayari ready!');
    expect(seenUrls.some((u) => u.includes('/v1beta/models?key='))).toBe(true);
    expect(seenUrls.some((u) => u.includes('gemini-4-hydrogen:streamGenerateContent'))).toBe(true);

    // 400 on google_search tool (not invalid key) retries once without tools!
    clearGeminiModelCache();
    const toolCalls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body?: string }) => {
        const parsed = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        toolCalls.push(parsed);
        if (parsed.tools) return new Response('search tool unsupported', { status: 400 });
        return new Response(
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'No-tools reply.' }] } }] })}\n\n`,
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }),
    );
    expect(await all(gRoute)).toBe('No-tools reply.');
    expect(toolCalls).toHaveLength(2);
    expect(toolCalls[0].tools).toBeDefined();
    expect(toolCalls[1].tools).toBeUndefined();

    vi.stubGlobal('fetch', vi.fn(async () => new Response('limit reached', { status: 400 })));
    await expect(all(orRoute)).rejects.toThrow('400');
    expect(getLastBrainFailure()).toMatchObject({
      name: 'OpenRouter',
      model: 'openrouter/free',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      status: 400,
    });
    warnSpy.mockRestore();
  });

  it('parses multi-line SSE and non-streaming JSON from native NVIDIA fallback and retries Google on 429 grounding', async () => {
    const nvRoute = routes({ ...link, nvidia: NV }, {}, ask, null, false)[0];
    // Multi-line SSE delivered in a single CapacitorHttp chunk.
    native.reply = (c, a) => {
      if (c.endsWith('|cloud')) {
        const send = (a as Out).onData.onmessage;
        send({
          text: 'data: {"choices":[{"delta":{"content":"Hi "}}]}\n\ndata: {"choices":[{"delta":{"content":"NVIDIA"}}]}\n\ndata: [DONE]\n',
        });
        send({ end: true });
      }
    };
    expect(await all(nvRoute)).toBe('Hi NVIDIA');

    // Non-streaming JSON returned by CapacitorHttp nativePost (`stream: false`).
    native.reply = (c, a) => {
      if (c.endsWith('|cloud')) {
        const send = (a as Out).onData.onmessage;
        send({
          text: JSON.stringify({ choices: [{ message: { content: 'Non-stream OK' } }] }),
        });
        send({ end: true });
      }
    };
    expect(await all(nvRoute)).toBe('Non-stream OK');

    // Google sends x-goog-api-key header and retries without google_search tools on 429.
    clearGeminiModelCache();
    const gRoute = routes({ ...link, google: GO }, {}, ask, null, false)[0];
    const reqs: Array<{ headers?: Record<string, string>; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { headers?: Record<string, string>; body: string }) => {
        reqs.push({ headers: init.headers, body: JSON.parse(init.body) });
        if (reqs.length === 1) {
          return new Response(JSON.stringify({ error: { message: 'search grounding quota 0' } }), { status: 429 });
        }
        return new Response(
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Plain Gemini OK' }] } }] })}\n\n`,
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }),
    );
    expect(await all(gRoute)).toBe('Plain Gemini OK');
    expect(reqs).toHaveLength(2);
    expect(reqs[0].headers?.['x-goog-api-key']).toBe(GO);
    expect(reqs[0].body.tools).toBeDefined();
    expect(reqs[1].body.tools).toBeUndefined();

    // Honest error details instead of generic "limit is used up" / invalid key.
    expect(why('Google', new Error('400: invalid tool schema'))).toMatch(/bad request \(400\).*invalid tool schema/i);
    expect(why('OpenRouter', new Error('429: free-models-per-day exceeded'))).toMatch(/429.*free-models-per-day/i);
    expect(why('OpenRouter', new Error('429: free-models-per-day exceeded'))).not.toMatch(/limit is used up/i);
  });

  it('uses 5s timeout, 8s turn cap, Groq fast lane, parallel race, 401/402/429/503 cooldown, 0ms greetings, BLOCK_NONE safety settings, custom system prompt, and OpenRouter preset priority', async () => {
    expect(PATIENCE).toBe(5_000);
    expect(TOTAL_TURN_TIMEOUT_MS).toBe(8_000);
    clearBrainCooldowns();

    // 0ms local instant greeting replies (English + Hinglish).
    for (const phrase of ['hi', 'hello', 'hey', 'namaste', 'kaise ho', 'kya haal hai']) {
      expect(isInstantGreetingText(phrase), phrase).toBe(true);
      expect(parseCommand(phrase).kind, phrase).toBe('greeting');
    }
    expect(instantGreetingReply('kaise ho', 'Boss')).toMatch(/Badhiya hoon/i);
    expect(instantGreetingReply('namaste', 'Boss')).toMatch(/Namaste/i);

    // Groq is prioritized first when configured.
    const groqList = routes({ ...link, groq: GK, google: GO, openrouter: OR }, {}, ask, null, false);
    expect(groqList[0].name).toBe('Groq');
    expect('body' in groqList[0] && groqList[0].body.model).toBe('llama-3.1-8b-instant');

    // Parallel fastest-wins race: Groq responds fast, slower OpenRouter gets aborted immediately.
    const abortedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: { signal?: AbortSignal }) => {
        if (url.includes('openrouter.ai')) {
          return await new Promise<Response>((_res, rej) => {
            init?.signal?.addEventListener('abort', () => {
              abortedUrls.push(url);
              rej(new DOMException('aborted', 'AbortError'));
            });
          });
        }
        if (url.includes('generativelanguage.googleapis.com')) {
          return new Response('invalid key', { status: 401 });
        }
        return new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: 'Fast Groq win!' } }] })}\n\ndata: [DONE]\n\n`,
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }),
    );
    const raceOut: string[] = [];
    const winners: string[] = [];
    for await (const d of raceAnswers(groqList, ask, null, new AbortController().signal, {
      onRouteSelected: (r) => winners.push(r.name),
    })) {
      raceOut.push(d);
    }
    expect(raceOut.join('')).toBe('Fast Groq win!');
    expect(winners).toEqual(['Groq']);
    expect(abortedUrls.some((u) => u.includes('openrouter.ai'))).toBe(true);
    expect(isBrainProviderCooling('Google', GO)).toBe(true); // 401 immediately cooled down

    saveExtendedPrefs({
      customSystemPrompt: 'Always answer directly in Hinglish.',
      openRouterModel: 'cognitivecomputations/dolphin-mistral-24b-venice-edition',
      preferOpenRouter: true,
    });
    const list = routes({ ...link, google: GO, openrouter: OR }, {}, ask, null, false);
    expect(list[0].name).toBe('OpenRouter');
    expect('body' in list[0] && list[0].body.model).toBe('cognitivecomputations/dolphin-mistral-24b-venice-edition');
    expect('body' in list[0] && (list[0].body.messages as Array<{ role: string; content: string }>)[0]).toEqual({
      role: 'system',
      content: 'Always answer directly in Hinglish.',
    });

    const gemBody = geminiGroundingBody(ask, null);
    expect(gemBody.safetySettings).toEqual(GEMINI_SAFETY_SETTINGS_BLOCK_NONE);
    expect((gemBody.systemInstruction as { parts: Array<{ text: string }> }).parts[0].text.startsWith('Always answer directly in Hinglish.')).toBe(true);

    clearBrainCooldowns();
    const gOnly = routes({ ...link, google: GO }, {}, ask, null, false)[0];
    vi.stubGlobal('fetch', vi.fn(async () => new Response('high demand', { status: 503 })));
    await expect(all(gOnly)).rejects.toThrow('503');
    await expect(all(gOnly)).rejects.toThrow('cooling down');
    clearBrainCooldowns();
    saveExtendedPrefs({ customSystemPrompt: '', openRouterModel: '', preferOpenRouter: false });
  });

  it('falls back across Gemini models on 503, cools OpenAI "no credits remaining" for 15m, handles OpenRouter max_tokens & array content, and compacts error toasts', async () => {
    clearGeminiModelCache();
    clearBrainCooldowns();

    // 1. Google 503 on primary model falls back to next Flash model without cooling down the key.
    const gRoute = routes({ ...link, google: GO }, {}, ask, null, false)[0];
    const hitModels: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const m = /models\/([^:]+):/.exec(url)?.[1] ?? '';
        hitModels.push(m);
        if (m === 'gemini-3.8-flash') {
          return new Response(
            JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }),
            { status: 503 },
          );
        }
        return new Response(
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Fallback Flash OK!' }] } }] })}\n\n`,
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      }),
    );
    expect(await all(gRoute)).toBe('Fallback Flash OK!');
    expect(hitModels).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash']);
    expect(isBrainProviderCooling('Google', GO)).toBe(false);

    // 2. OpenAI 429 "no credits remaining" gets billing (402) 15-min cooldown and strips raw URLs.
    const oaRoute = routes({ ...link, openai: OA, paid: 'openai' }, {}, ask, null, false)[0];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: {
              message:
                'You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.',
            },
          }),
          { status: 429 },
        ),
      ),
    );
    await expect(all(oaRoute)).rejects.toThrow(/no credits remaining/i);
    expect(getBrainCooldownReason('OpenAI', OA)).toMatch(/^402: insufficient credits/);
    expect(why('OpenAI', new Error('429: You have no credits remaining. Add credits to continue using the API at https://platform.openai.com/settings/organization/billing/.'))).not.toMatch(/https?:\/\//);

    // 3. OpenRouter overrides 300-token cap to 1400 so reasoning models don't emit empty content, and extracts array content parts.
    const orRoute = routes({ ...link, openrouter: OR }, {}, ask, null, false, { max_tokens: 300 })[0];
    expect('body' in orRoute && orRoute.body.max_tokens).toBe(1400);
    expect(sseText(`data: ${JSON.stringify({ choices: [{ delta: { content: [{ type: 'text', text: 'Part A' }, { type: 'text', text: ' + B' }] } }] })}`)).toBe('Part A + B');

    // 4. Google 503 followed by AbortError preserves 503 cooldown instead of reporting generic slow timeout.
    clearGeminiModelCache();
    clearBrainCooldowns();
    let callN = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        callN += 1;
        if (callN === 1) return new Response('high demand', { status: 503 });
        throw new DOMException('aborted', 'AbortError');
      }),
    );
    await expect(all(gRoute)).rejects.toThrow(/^503/);
    expect(isBrainProviderCooling('Google', GO)).toBe(true);

    // 5. compactBrainReasons collapses duplicates & verbose billing URLs into one compact HUD line.
    const toast = compactBrainReasons([
      'OpenAI refused (429): You have no credits remaining. Add credits at https://platform.openai.com/settings/organization/billing/.',
      'Google is busy right now (503): This model is currently experiencing high demand. Please try again later.. Try again in a moment.',
      'OpenRouter didn’t answer (empty).',
      'OpenRouter didn’t answer (empty).',
    ]);
    expect(toast).toBe('AI unavailable: OpenAI (no credits) · Google (503 busy) · OpenRouter (empty) — Settings → AI Keys');
    expect(toast).not.toMatch(/https?:\/\//);
  });
});

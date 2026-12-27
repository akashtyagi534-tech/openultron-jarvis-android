import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCommand } from './commands';
import {
  DEFAULT_VELVET_BACKEND_URL,
  VELVET_CLONE_PREVIEW_TEXT,
  VELVET_CLONE_RETRY_DELAYS_MS,
  VELVET_OFFLINE_MSG,
  VELVET_SPEAK_TIMEOUT_MS,
  VELVET_WARMUP_MAX_WAIT_MS,
  clearPendingVoiceClip,
  encodeMonoWav16,
  getActiveVelvetProfile,
  getPendingVoiceClip,
  getVelvetBackendUrl,
  getVelvetVoiceForAgent,
  implementVoiceClip,
  isVelvetCircuitOpen,
  loadVelvetActiveState,
  loadVelvetProfiles,
  pickBestVoiceWindow,
  removeVelvetProfile,
  resetVelvetCircuit,
  resetVelvetVoices,
  runVoiceCloneCommand,
  setPendingVoiceClip,
  setVelvetActiveForAgent,
  setVelvetBackendUrl,
  setVelvetEnabled,
  validateClipDuration,
  velvetSpeak,
  waitForVelvetReady,
} from './velvetVoice';

function makeStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}

const origFetch = globalThis.fetch;

beforeEach(() => {
  (globalThis as unknown as { localStorage: unknown }).localStorage = makeStorage();
  resetVelvetVoices();
  resetVelvetCircuit();
  clearPendingVoiceClip();
  setVelvetBackendUrl(DEFAULT_VELVET_BACKEND_URL);
});

afterEach(() => {
  globalThis.fetch = origFetch;
  vi.restoreAllMocks();
  clearPendingVoiceClip();
});

describe('VelvetVoice backend + clip validation', () => {
  it('defaults to the live Railway HTTPS backend and allows overriding', () => {
    expect(DEFAULT_VELVET_BACKEND_URL).toBe('https://velvetvoice-api-production.up.railway.app');
    expect(getVelvetBackendUrl()).toBe(DEFAULT_VELVET_BACKEND_URL);
    expect(setVelvetBackendUrl('https://custom.example.com/')).toBe('https://custom.example.com');
    expect(getVelvetBackendUrl()).toBe('https://custom.example.com');
    expect(setVelvetBackendUrl('')).toBe(DEFAULT_VELVET_BACKEND_URL);
    expect(getVelvetBackendUrl()).toBe(DEFAULT_VELVET_BACKEND_URL);
  });

  it('enforces the 3 second – 3 minute reference audio window', () => {
    expect(validateClipDuration(2.2).ok).toBe(false);
    expect(validateClipDuration(3).ok).toBe(true);
    expect(validateClipDuration(180).ok).toBe(true);
    expect(validateClipDuration(181.2).ok).toBe(false);
    expect(validateClipDuration(0, 45)).toEqual({ ok: true, durationSeconds: 45 });
    expect(validateClipDuration(0, 1.5).ok).toBe(false);
  });

  it('requires consent before calling Render', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const res = await implementVoiceClip(new Blob([new Uint8Array(512)]), { name: 'Test', consent: false });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('I have permission to clone this voice');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('VelvetVoice voice command auto-implement', () => {
  it('parses Hinglish/English clone phrases as voiceClone intents', () => {
    expect(parseCommand('ye lo voice isko apne mein implement kar lo')).toMatchObject({ kind: 'voiceClone' });
    expect(parseCommand('is awaaz mein baat karo')).toMatchObject({ kind: 'voiceClone' });
    expect(parseCommand('copy this voice')).toMatchObject({ kind: 'voiceClone' });
    expect(parseCommand('implement this voice')).toMatchObject({ kind: 'voiceClone' });
    expect(parseCommand('voice clone karo')).toMatchObject({ kind: 'voiceClone' });
    expect(parseCommand('Yeh voice Dilruba ko set karo')).toMatchObject({ kind: 'voiceClone', agent: 'dilruba' });
    expect(parseCommand('yeh voice Hacker ko set karo')).toMatchObject({ kind: 'voiceClone', agent: 'hacker' });
    expect(parseCommand('is voice ko Biz par set karo')).toMatchObject({ kind: 'voiceClone', agent: 'biz' });
    expect(parseCommand('copy this voice')).not.toHaveProperty('agent');
    // unrelated commands must not be hijacked
    expect(parseCommand('note likho voice note').kind).toBe('note');
    expect(parseCommand('wifi settings kholo').kind).not.toBe('voiceClone');
    expect(parseCommand('check for updates').kind).toBe('checkUpdate');
  });

  it('asks for a clip when no reference audio is attached', async () => {
    const res = await runVoiceCloneCommand();
    expect(res.ok).toBe(false);
    expect(res.text).toMatch(/Voice Lab|clip/i);
  });

  it('clones the attached clip via multipart, saves the profile and switches all agents immediately', async () => {
    const calls: Array<{ url: string; body: FormData }> = [];
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body as FormData });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            voice_id: 'my-voice-abc123',
            voice_name: 'Mom Voice',
            voice_type: 'cloned',
            audio_base64: btoa('RIFFfakewavdata'),
            mime_type: 'audio/wav',
            reference_duration_seconds: 7.5,
          }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    setPendingVoiceClip({
      blob: new Blob([new Uint8Array(1024)], { type: 'audio/wav' }),
      name: 'Mom Voice',
      durationSeconds: 7.5,
    });
    const res = await runVoiceCloneCommand();
    expect(res.ok).toBe(true);
    expect(res.profile?.name).toBe('Mom Voice');
    expect(res.text).toContain('Mom Voice');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${DEFAULT_VELVET_BACKEND_URL}/tts/clone?response_format=json`);
    expect(calls[0].body).toBeInstanceOf(FormData);
    expect(calls[0].body.get('voice_name')).toBe('Mom Voice');
    expect(calls[0].body.get('text')).toBe(VELVET_CLONE_PREVIEW_TEXT);
    const upload = calls[0].body.get('reference_audio');
    expect(upload).toBeInstanceOf(Blob);
    expect((upload as File).name).toBe('Mom Voice.wav');

    expect(loadVelvetProfiles().map((p) => p.id)).toEqual(['my-voice-abc123']);
    expect(getVelvetVoiceForAgent('jarvis')).toBe('my-voice-abc123');
    expect(getVelvetVoiceForAgent('dilruba')).toBe('my-voice-abc123');
    expect(getActiveVelvetProfile('dilruba')?.name).toBe('Mom Voice');
    expect(getPendingVoiceClip()).toBeNull();

    // per-agent override then global disable
    setVelvetActiveForAgent('dilruba', null);
    expect(getVelvetVoiceForAgent('dilruba')).toBe('my-voice-abc123');
    setVelvetEnabled(false);
    expect(getVelvetVoiceForAgent('jarvis')).toBeNull();
    setVelvetEnabled(true);
    expect(getVelvetVoiceForAgent('jarvis')).toBe('my-voice-abc123');

    // removing the active profile clears dangling references
    await removeVelvetProfile('my-voice-abc123');
    expect(loadVelvetProfiles()).toHaveLength(0);
    expect(getVelvetVoiceForAgent('jarvis')).toBeNull();
    expect(loadVelvetActiveState().global).toBeNull();
  });

  it('surfaces backend failures without switching voice', async () => {
    globalThis.fetch = vi.fn(async () =>
      ({
        ok: false,
        status: 422,
        text: async () => JSON.stringify({ detail: 'Reference audio is 1.2s; minimum is 3 seconds' }),
      }) as unknown as Response,
    ) as unknown as typeof fetch;
    setPendingVoiceClip({
      blob: new Blob([new Uint8Array(512)], { type: 'audio/wav' }),
      name: 'Too Short',
      durationSeconds: 1.2,
    });
    const res = await runVoiceCloneCommand();
    expect(res.ok).toBe(false);
    expect(res.text).toContain('minimum is 3 seconds');
    expect(loadVelvetProfiles()).toHaveLength(0);
    expect(getVelvetVoiceForAgent('jarvis')).toBeNull();
    // clip stays attached so the user can retry
    expect(getPendingVoiceClip()?.name).toBe('Too Short');
  });

  it('assigns a cloned voice to the parsed target agent only', async () => {
    globalThis.fetch = vi.fn(async () =>
      ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            voice_id: 'dilruba-voice-xyz',
            voice_name: 'Dilruba Clone',
            voice_type: 'cloned',
            audio_base64: btoa('RIFFfakewavdata'),
            mime_type: 'audio/wav',
            reference_duration_seconds: 5,
          }),
      }) as unknown as Response,
    ) as unknown as typeof fetch;
    setPendingVoiceClip({
      blob: new Blob([new Uint8Array(1024)], { type: 'audio/wav' }),
      name: 'Dilruba Clone',
      durationSeconds: 5,
    });
    const intent = parseCommand('Yeh voice Dilruba ko set karo');
    expect(intent).toMatchObject({ kind: 'voiceClone', agent: 'dilruba' });
    if (intent.kind !== 'voiceClone') return;
    const res = await runVoiceCloneCommand(intent.name, { agentId: intent.agent });
    expect(res.ok).toBe(true);
    expect(res.agentId).toBe('dilruba');
    expect(res.text).toContain('Dilruba');
    expect(getVelvetVoiceForAgent('dilruba')).toBe('dilruba-voice-xyz');
    expect(getVelvetVoiceForAgent('jarvis')).toBeNull();
    expect(loadVelvetActiveState().global).toBeNull();
    expect(getPendingVoiceClip()).toBeNull();
  });

  it('parses Render HTML 502 pages into a readable retry message and retries automatically', async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          status: 502,
          headers: { get: () => null },
          text: async () => '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>',
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            voice_id: 'retry-voice-1',
            voice_name: 'Retry Voice',
            voice_type: 'cloned',
            audio_base64: btoa('RIFFfakewavdata'),
          }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
    const progress: string[] = [];
    const res = await implementVoiceClip(new Blob([new Uint8Array(1024)], { type: 'audio/wav' }), {
      name: 'Retry Voice',
      consent: true,
      retryDelaysMs: [0, 0, 0],
      onProgress: (m) => progress.push(m),
    });
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
    expect(progress[0]).toMatch(/HTML 502/);
    expect(progress[0]).toMatch(/retry/i);

    // If every attempt returns HTML 502, the final error stays human-readable.
    globalThis.fetch = vi.fn(async () =>
      ({
        ok: false,
        status: 502,
        headers: { get: () => null },
        text: async () => '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>',
      }) as unknown as Response,
    ) as unknown as typeof fetch;
    const failed = await implementVoiceClip(new Blob([new Uint8Array(1024)], { type: 'audio/wav' }), {
      name: 'Fail Voice',
      consent: true,
      retryDelaysMs: [0, 0],
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error).toContain(VELVET_OFFLINE_MSG);
      expect(failed.error).toContain('HTTP 502');
      expect(failed.error).toMatch(/after 3 attempts/);
      expect(failed.error).not.toContain('<!DOCTYPE');
    }
    expect(isVelvetCircuitOpen()).toBe(true);
  });

  it('fast-fails /tts/clone with max 2 quick retries and trips circuit breaker for instant fallback voice', async () => {
    expect(VELVET_CLONE_RETRY_DELAYS_MS.length).toBeLessThanOrEqual(2);
    expect(VELVET_WARMUP_MAX_WAIT_MS).toBeLessThanOrEqual(12_000);

    const seen: string[] = [];
    const progress: string[] = [];
    let healthCount = 0;
    globalThis.fetch = vi.fn(async (url: string) => {
      seen.push(String(url));
      if (String(url).endsWith('/health')) {
        healthCount += 1;
        if (healthCount === 1) {
          return { ok: false, status: 503, json: async () => ({}) } as unknown as Response;
        }
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) } as unknown as Response;
      }
      if (String(url).endsWith('/voices')) {
        return { ok: true, status: 200, json: async () => ({ model_loaded: healthCount >= 3 }) } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            voice_id: 'warm-voice-1',
            voice_name: 'Warm Voice',
            voice_type: 'cloned',
            audio_base64: btoa('RIFFfakewavdata'),
          }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const warm = await waitForVelvetReady(DEFAULT_VELVET_BACKEND_URL, {
      maxWaitMs: 5000,
      retryDelaysMs: [0, 0, 0],
      onProgress: (m) => progress.push(m),
    });
    expect(warm.ok).toBe(true);
    expect(warm.attempts).toBe(3);

    // Repeated 502 on velvetSpeak opens the circuit breaker so the next call fails in 0ms without fetch.
    const failFetch = vi.fn(async () => ({
      ok: false,
      status: 502,
      headers: { get: () => null },
      text: async () => '<html><title>502 Bad Gateway</title></html>',
    })) as unknown as typeof fetch;
    globalThis.fetch = failFetch;

    await expect(velvetSpeak('Hi', 'v1')).rejects.toThrow(/502/);
    expect(isVelvetCircuitOpen()).toBe(true);
    expect(failFetch).toHaveBeenCalledTimes(1);

    await expect(velvetSpeak('Hi again', 'v1')).rejects.toThrow(VELVET_OFFLINE_MSG);
    expect(failFetch).toHaveBeenCalledTimes(1); // skipped network in 0ms!

    // Clone with open circuit fails instantly with friendly fallback message.
    const quick = await implementVoiceClip(new Blob([new Uint8Array(1024)], { type: 'audio/wav' }), {
      name: 'Fast Fail',
      consent: true,
      waitForWarmup: true,
      onProgress: (m) => progress.push(m),
    });
    expect(quick.ok).toBe(false);
    if (!quick.ok) expect(quick.error).toContain(VELVET_OFFLINE_MSG);
    expect(failFetch).toHaveBeenCalledTimes(1);
  });

  it('picks the loudest 4s speech window and encodes a compact mono PCM16 WAV for Render free tier', () => {
    const sr = 16000;
    const samples = new Float32Array(sr * 12); // 12s clip: silence first, loud voice at 6s-10s
    for (let i = sr * 6; i < sr * 10; i++) samples[i] = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.6;
    const best = pickBestVoiceWindow(samples, sr, 4.0);
    expect(best.length).toBe(sr * 4);
    expect(Math.abs(best[100])).toBeGreaterThan(0.01);

    const wav = encodeMonoWav16(best, sr);
    expect(wav.type).toBe('audio/wav');
    expect(wav.size).toBe(44 + sr * 4 * 2); // 128,044 bytes exact
  });

  it('caches HTTP 404 missing voice profiles without tripping the global server-offline circuit', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: async () => JSON.stringify({ detail: 'Voice profile gone-1 not found' }),
    })) as unknown as typeof fetch;
    globalThis.fetch = fetchMock;

    await expect(velvetSpeak('Hello', 'gone-1')).rejects.toThrow(/404|missing/i);
    expect(isVelvetCircuitOpen()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second call for the same missing profile fails instantly without hitting Render again.
    await expect(velvetSpeak('Hello again', 'gone-1')).rejects.toThrow(/404|missing/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('times out velvetSpeak at 3.5s and trips circuit breaker for instant native TTS fallback', async () => {
    expect(VELVET_SPEAK_TIMEOUT_MS).toBe(3500);
    vi.useFakeTimers();
    try {
      const slowFetch = vi.fn(
        async (_url: string, init?: RequestInit) =>
          await new Promise<Response>((_res, rej) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('The operation was aborted.');
              err.name = 'AbortError';
              rej(err);
            });
          }),
      ) as unknown as typeof fetch;
      globalThis.fetch = slowFetch;

      const p = velvetSpeak('Namaste Boss', 'slow-voice');
      const handled = p.catch((e) => e as Error);
      await vi.advanceTimersByTimeAsync(3500);
      const err = await handled;
      expect(err).toBeInstanceOf(Error);
      expect(isVelvetCircuitOpen()).toBe(true);
      expect(slowFetch).toHaveBeenCalledTimes(1);

      // Next speak skips Railway in 0ms without invoking fetch.
      await expect(velvetSpeak('Second try', 'slow-voice')).rejects.toThrow(/Fallback TTS|offline/i);
      expect(slowFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

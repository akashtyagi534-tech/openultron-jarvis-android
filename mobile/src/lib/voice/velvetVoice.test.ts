import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCommand } from './commands';
import {
  DEFAULT_VELVET_BACKEND_URL,
  VELVET_DEFAULT_TEST_TEXT,
  clearPendingVoiceClip,
  getActiveVelvetProfile,
  getPendingVoiceClip,
  getVelvetBackendUrl,
  getVelvetVoiceForAgent,
  implementVoiceClip,
  loadVelvetActiveState,
  loadVelvetProfiles,
  removeVelvetProfile,
  resetVelvetVoices,
  runVoiceCloneCommand,
  setPendingVoiceClip,
  setVelvetActiveForAgent,
  setVelvetBackendUrl,
  setVelvetEnabled,
  validateClipDuration,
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
  clearPendingVoiceClip();
  setVelvetBackendUrl(DEFAULT_VELVET_BACKEND_URL);
});

afterEach(() => {
  globalThis.fetch = origFetch;
  vi.restoreAllMocks();
  clearPendingVoiceClip();
});

describe('VelvetVoice backend + clip validation', () => {
  it('defaults to the live Render HTTPS backend and allows overriding', () => {
    expect(DEFAULT_VELVET_BACKEND_URL).toBe('https://velvetvoice-api.onrender.com');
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
    expect(calls[0].body.get('text')).toBe(VELVET_DEFAULT_TEST_TEXT);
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
      expect(failed.error).toMatch(/HTML 502/);
      expect(failed.error).toMatch(/after 3 attempts/);
      expect(failed.error).not.toContain('<!DOCTYPE');
    }
  });
});

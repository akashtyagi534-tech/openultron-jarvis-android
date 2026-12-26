import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockEdgeSpeak = vi.fn(async (_opts: unknown) => ({ ok: true, engine: 'edge', bytes: 2048 }));
const mockEdgeStop = vi.fn(async () => ({ ok: true }));
const mockSpeakNative = vi.fn(async () => undefined);
const mockStopNative = vi.fn();

vi.mock('../plugins/edge-tts', () => ({
  EdgeTts: {
    speak: (opts: unknown) => mockEdgeSpeak(opts),
    stop: () => mockEdgeStop(),
  },
}));

vi.mock('./secure-keys', () => ({
  SecureKeys: {
    get: vi.fn(async () => ({ value: '' })),
    set: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
  },
}));

vi.mock('./phone', () => ({
  onPhone: () => true,
  speakNative: (...args: unknown[]) => mockSpeakNative(...(args as [])),
  stopNative: () => mockStopNative(),
}));

vi.mock('../plugins/automation', () => ({
  UltronAutomation: {
    setJarvisSpeaking: vi.fn(async () => undefined),
  },
}));

import {
  DEFAULT_AGENT_VOICES,
  EDGE_VOICE_OPTIONS,
  ELEVENLABS_ERROR_EVENT,
  TTS_STATUS_EVENT,
  chunkForSmoothSpeech,
  formatPitchPct,
  getLastTtsUsed,
  loadVoiceConfigs,
  resetAllAgentVoices,
  saveAgentVoice,
  speakAsAgent,
  stopAgentSpeech,
} from './elevenlabs';
import {
  VELVET_FALLBACK_EVENT,
  isVelvetCircuitOpen,
  resetVelvetCircuit,
  resetVelvetVoices,
} from './voice/velvetVoice';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  vi.clearAllMocks();
  mockEdgeSpeak.mockResolvedValue({ ok: true, engine: 'edge', bytes: 2048 });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Edge Neural TTS 9-agent keyless engine', () => {
  it('assigns 9 unique Microsoft Edge Neural voices with requested human rate/pitch presets', () => {
    const all = loadVoiceConfigs();
    const ids = new Set(Object.values(all).map((v) => v.voiceId));
    const fallbackPairs = new Set(Object.values(all).map((v) => `${v.fallbackPitch}:${v.fallbackRate}`));

    expect(Object.keys(all)).toHaveLength(9);
    expect(ids.size).toBe(9);
    expect(EDGE_VOICE_OPTIONS).toHaveLength(9);
    expect(fallbackPairs.size).toBe(9);

    expect(all.dilruba).toMatchObject({ voiceId: 'hi-IN-SwaraNeural', speed: 1.04, pitchPct: 3, gender: 'F' });
    expect(all.hacker).toMatchObject({ voiceId: 'hi-IN-MadhurNeural', speed: 1.02, pitchPct: -3, gender: 'M' });
    expect(all.spidey).toMatchObject({ voiceId: 'en-IN-PrabhatNeural', speed: 1.08, pitchPct: 2, gender: 'M' });
    expect(all.thunder).toMatchObject({ voiceId: 'en-US-GuyNeural', speed: 0.95, pitchPct: -8, gender: 'M' });
    expect(all.vision).toMatchObject({ voiceId: 'en-IN-NeerjaNeural', gender: 'F' });
    expect(all.biz).toMatchObject({ voiceId: 'en-US-AriaNeural', gender: 'F' });
    expect(all.jarvis).toMatchObject({ voiceId: 'en-GB-RyanNeural', gender: 'M' });
    expect(all.sentinel).toMatchObject({ voiceId: 'en-GB-SoniaNeural', gender: 'F' });
    expect(all.ultron).toMatchObject({ voiceId: 'en-US-ChristopherNeural', gender: 'M' });
    expect(formatPitchPct(4)).toBe('+4%');
    expect(formatPitchPct(-8)).toBe('-8%');
  });

  it('persists live voice/rate/pitch edits and resets cleanly', () => {
    saveAgentVoice('jarvis', { voiceId: 'hi-IN-MadhurNeural', speed: 1.02, pitchPct: -3 });
    expect(loadVoiceConfigs().jarvis).toMatchObject({
      voiceId: 'hi-IN-MadhurNeural',
      lang: 'hi-IN',
      speed: 1.02,
      pitchPct: -3,
    });
    const reset = resetAllAgentVoices();
    expect(reset.jarvis.voiceId).toBe(DEFAULT_AGENT_VOICES.jarvis.voiceId);
  });

  it('ignores legacy ElevenLabs non-neural voice IDs and migrates enabled/speed cleanly', () => {
    localStorage.setItem(
      'jarvis.elevenlabs.voices.v4',
      JSON.stringify({ dilruba: { voiceId: '06llJPvI62CjqSWOX9Gp', speed: 0.95, enabled: true } }),
    );
    const all = loadVoiceConfigs();
    expect(all.dilruba.voiceId).toBe('hi-IN-SwaraNeural');
    expect(all.dilruba.speed).toBe(0.95);
    expect(all.dilruba.enabled).toBe(true);
  });

  it('speaks via keyless EdgeTts plugin first without requiring any API key', async () => {
    const res = await speakAsAgent('Bolo Boss, Dilruba ready hai', 'dilruba', 'hi-IN');
    expect(res.engine).toBe('edge');
    expect(mockEdgeSpeak).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Dilruba ready hai',
        voice: 'hi-IN-SwaraNeural',
        rate: 1.04,
        pitchPct: 3,
        lang: 'hi-IN',
      }),
    );
    expect(mockSpeakNative).not.toHaveBeenCalled();

    // Smooth chunking: short replies with commas/colons/sentences stay ONE continuous TTS call.
    const shortReply = 'Haan, bilkul: aaj mausam mast hai! Koi gaana chalayein?';
    expect(chunkForSmoothSpeech(shortReply, 250)).toEqual([shortReply]);
    // Long replies > 250 chars split cleanly at sentence boundaries.
    const longReply = `${'Yeh ek lamba jawab hai. '.repeat(14)}Aakhir me sab ready hai.`;
    const parts = chunkForSmoothSpeech(longReply, 250);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 250)).toBe(true);
  });

  it('silently falls back to Android built-in TTS with zero 401/error events when offline or timed out (>3s)', async () => {
    const errSpy = vi.fn();
    vi.stubGlobal('window', { dispatchEvent: errSpy });
    mockEdgeSpeak.mockRejectedValueOnce(new Error('connect timed out'));

    const res = await speakAsAgent('System offline test', 'dilruba', 'hi-IN');
    expect(res.engine).toBe('native');
    expect(res.fallbackReason).toBeUndefined();
    expect(errSpy).not.toHaveBeenCalledWith(expect.objectContaining({ type: ELEVENLABS_ERROR_EVENT }));
    expect(mockSpeakNative).toHaveBeenCalledWith(
      'System offline test',
      'hi-IN',
      expect.objectContaining({ preferFemale: true, pitch: 1.03, rate: 1.04 }),
    );
  });

  it('stops both EdgeTts and native TTS cleanly on barge-in', () => {
    stopAgentSpeech();
    expect(mockEdgeStop).toHaveBeenCalled();
    expect(mockStopNative).toHaveBeenCalled();
  });

  it('uses Dilruba cloned VelvetVoice profile ID, logs real engine, and reports fallback honestly on 404/failure', async () => {
    resetVelvetCircuit();
    resetVelvetVoices();
    const dispatched: Array<{ type: string; detail?: unknown }> = [];
    vi.stubGlobal('window', {
      dispatchEvent: (ev: { type: string; detail?: unknown }) => {
        dispatched.push({ type: ev.type, detail: ev.detail });
        return true;
      },
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    localStorage.setItem(
      'ultron.velvet.profiles',
      JSON.stringify([{ id: 'pari-voice-1', name: 'voicepreviewpari', type: 'cloned', createdAt: Date.now() }]),
    );
    localStorage.setItem(
      'ultron.velvet.active',
      JSON.stringify({ enabled: true, global: null, agents: { dilruba: 'pari-voice-1' } }),
    );

    const reqBodies: Array<{ text: string; voice_id: string }> = [];
    const origFetch = globalThis.fetch;
    try {
      // 1. Missing voice profile on server (HTTP 404 after Render restart): must emit visible fallback and NOT trip global circuit.
      globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
        reqBodies.push(JSON.parse(String(init?.body)) as { text: string; voice_id: string });
        return {
          ok: false,
          status: 404,
          headers: { get: () => null },
          text: async () => JSON.stringify({ detail: 'Voice profile pari-voice-1 not found' }),
        } as unknown as Response;
      }) as unknown as typeof fetch;

      const res = await speakAsAgent('Hello, haan main ready hoon.', 'dilruba', 'hi-IN');
      expect(reqBodies[0]).toMatchObject({ voice_id: 'pari-voice-1', text: 'Hello, haan main ready hoon.' });
      expect(isVelvetCircuitOpen()).toBe(false);
      expect(res.engine).toBe('edge');
      expect(res.voiceId).toBe('hi-IN-SwaraNeural');
      expect(res.fallbackReason).toMatch(/404|missing/i);
      expect(dispatched.some((e) => e.type === VELVET_FALLBACK_EVENT)).toBe(true);
      expect(dispatched.some((e) => e.type === TTS_STATUS_EVENT)).toBe(true);
      expect(getLastTtsUsed()).toMatchObject({
        agentId: 'dilruba',
        engine: 'edge',
        voiceId: 'hi-IN-SwaraNeural',
        requestedVelvetVoiceId: 'pari-voice-1',
      });
      expect(warnSpy).toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith('[TTS]', expect.objectContaining({ agentId: 'dilruba', engine: 'edge' }));

      // 2. Subsequent call skips dead 404 profile immediately (0 extra fetches) and keeps honest fallbackReason.
      const res2 = await speakAsAgent('Second sentence', 'dilruba', 'hi-IN');
      expect(reqBodies).toHaveLength(1);
      expect(res2.engine).toBe('edge');
      expect(res2.fallbackReason).toMatch(/404|missing/i);
    } finally {
      globalThis.fetch = origFetch;
      resetVelvetCircuit();
      resetVelvetVoices();
      warnSpy.mockRestore();
      infoSpy.mockRestore();
    }
  });

  it('prefetches multi-chunk VelvetVoice synthesis while chunk 1 plays and avoids pre-stop churn when chained', async () => {
    resetVelvetCircuit();
    resetVelvetVoices();
    const order: string[] = [];
    const origFetch = globalThis.fetch;
    const origAudio = (globalThis as unknown as { Audio?: unknown }).Audio;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    localStorage.setItem(
      'ultron.velvet.profiles',
      JSON.stringify([{ id: 'dil-clone-9', name: 'Pari', type: 'cloned', createdAt: Date.now() }]),
    );
    localStorage.setItem(
      'ultron.velvet.active',
      JSON.stringify({ enabled: true, global: null, agents: { dilruba: 'dil-clone-9' } }),
    );

    class FakeAudio {
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      pause() {}
      play() {
        order.push('play-start');
        globalThis.setTimeout(() => {
          order.push('play-end');
          this.onended?.();
        }, 15);
        return Promise.resolve();
      }
    }

    try {
      URL.createObjectURL = () => 'blob:fake';
      URL.revokeObjectURL = () => undefined;
      (globalThis as unknown as { Audio: unknown }).Audio = FakeAudio;
      globalThis.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { text: string };
        order.push(`fetch:${body.text.slice(0, 12)}`);
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              voice_id: 'dil-clone-9',
              voice_name: 'Pari',
              audio_base64: btoa('RIFFfakewav'),
              mime_type: 'audio/wav',
            }),
        } as unknown as Response;
      }) as unknown as typeof fetch;

      const longText = `${'Yeh pehla lamba sentence hai. '.repeat(12)}Yeh doosra sentence hai.`;
      const res = await speakAsAgent(longText, 'dilruba', 'hi-IN', { skipPreStop: true });
      expect(res.engine).toBe('velvet');
      expect(res.voiceId).toBe('dil-clone-9');
      expect(mockEdgeStop).not.toHaveBeenCalled();
      // Chunk 2 fetch must begin before Chunk 1 finishes playing.
      const fetchCalls = order.filter((x) => x.startsWith('fetch:'));
      expect(fetchCalls.length).toBeGreaterThanOrEqual(2);
      expect(order.indexOf(fetchCalls[1])).toBeLessThan(order.indexOf('play-end'));
    } finally {
      globalThis.fetch = origFetch;
      (globalThis as unknown as { Audio?: unknown }).Audio = origAudio;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      resetVelvetCircuit();
      resetVelvetVoices();
    }
  });
});

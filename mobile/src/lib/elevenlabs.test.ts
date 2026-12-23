import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn(async () => ({ value: '' }));
const mockSet = vi.fn(async () => undefined);
const mockRemove = vi.fn(async () => undefined);
const mockSpeakNative = vi.fn(async () => undefined);
const mockStopNative = vi.fn();

vi.mock('./secure-keys', () => ({
  SecureKeys: {
    get: (...args: unknown[]) => mockGet(...(args as [])),
    set: (...args: unknown[]) => mockSet(...(args as [])),
    remove: (...args: unknown[]) => mockRemove(...(args as [])),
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
  DILRUBA_DEFAULT_VOICE_ID,
  fetchAndAssignElevenLabsVoices,
  loadVoiceConfigs,
  saveAgentVoice,
  speakAsAgent,
} from './elevenlabs';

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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('elevenlabs 9-agent multi-voice TTS', () => {
  it('enforces strictly 1 female (Dilruba = 06llJPvI62CjqSWOX9Gp) + 8 distinct male default voices and unique fallback pitch/rate', () => {
    const all = loadVoiceConfigs();
    const ids = new Set(Object.values(all).map((v) => v.voiceId));
    const fallbackPairs = new Set(Object.values(all).map((v) => `${v.fallbackPitch}:${v.fallbackRate}`));
    expect(Object.keys(all)).toHaveLength(9);
    expect(ids.size).toBe(9);
    expect(fallbackPairs.size).toBe(9);
    expect(all.dilruba.voiceId).toBe('06llJPvI62CjqSWOX9Gp');
    expect(all.dilruba.voiceId).toBe(DILRUBA_DEFAULT_VOICE_ID);
    expect(all.dilruba.voiceName).toContain('(F)');
    expect(all.dilruba.stability).toBe(0.38);
    expect(all.dilruba.style).toBe(0.55);
    for (const id of ['jarvis', 'ultron', 'spidey', 'thunder', 'vision', 'hacker', 'biz', 'sentinel'] as const) {
      expect(all[id].voiceName).toContain('(M)');
    }

    // Saving a voice ID must preserve its unique fallback pitch & rate offline.
    saveAgentVoice('spider', { voiceId: 'custom-spidey', speed: 1.15, stability: 0.35 });
    expect(loadVoiceConfigs().spidey.voiceId).toBe('custom-spidey');
    expect(loadVoiceConfigs().spidey.speed).toBe(1.15);
    expect(loadVoiceConfigs().spidey.fallbackPitch).toBe(DEFAULT_AGENT_VOICES.spidey.fallbackPitch);
    expect(loadVoiceConfigs().spidey.fallbackRate).toBe(DEFAULT_AGENT_VOICES.spidey.fallbackRate);
    expect(loadVoiceConfigs().jarvis.voiceId).toBe(DEFAULT_AGENT_VOICES.jarvis.voiceId);
  });

  it('migrates legacy Dilruba placeholder voice ID cleanly to 06llJPvI62CjqSWOX9Gp', () => {
    localStorage.setItem(
      'jarvis.elevenlabs.voices.v4',
      JSON.stringify({ dilruba: { voiceId: 'XrExE9yKIg1WjnnlVkGX', voiceName: 'Matilda (F)', stability: 0.38, speed: 0.94, enabled: true } }),
    );
    const all = loadVoiceConfigs();
    expect(all.dilruba.voiceId).toBe('06llJPvI62CjqSWOX9Gp');
  });

  it('fetches GET /v1/voices and assigns 1 female (Dilruba) + 8 unique male voices', async () => {
    const mockVoices = [
      { voice_id: 'v-f1', name: 'Rachel Soft', labels: { gender: 'female' } },
      { voice_id: 'v-f2', name: 'Lily Extra Female', labels: { gender: 'female' } },
      { voice_id: 'v-m1', name: 'George British', labels: { gender: 'male' } },
      { voice_id: 'v-m2', name: 'Daniel Deep', labels: { gender: 'male' } },
      { voice_id: 'v-m3', name: 'Liam Young', labels: { gender: 'male' } },
      { voice_id: 'v-m4', name: 'Callum Dramatic', labels: { gender: 'male' } },
      { voice_id: 'v-m5', name: 'Brian Smooth', labels: { gender: 'male' } },
      { voice_id: 'v-m6', name: 'Charlie Warm', labels: { gender: 'male' } },
      { voice_id: 'v-m7', name: 'Adam Pro', labels: { gender: 'male' } },
      { voice_id: 'v-m8', name: 'Eric Firm', labels: { gender: 'male' } },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ voices: mockVoices }), { status: 200 })),
    );
    const res = await fetchAndAssignElevenLabsVoices('xi-test-key');
    expect(res.assigned).toBe(9);
    const all = loadVoiceConfigs();
    const assignedIds = new Set(Object.values(all).map((v) => v.voiceId));
    expect(assignedIds.size).toBe(9);
    expect(all.dilruba.voiceId).toBe('v-f1');
    expect(all.hacker.voiceId).not.toBe('v-f2');
    expect(all.biz.voiceId).not.toBe('v-f2');
  });

  it('migrates legacy v3 memory voice override cleanly to hacker', () => {
    localStorage.setItem(
      'jarvis.elevenlabs.voices.v3',
      JSON.stringify({ memory: { voiceId: 'custom-hacker-m', voiceName: 'Legacy Charlie (M)', stability: 0.42, speed: 1.0, enabled: true } }),
    );
    const all = loadVoiceConfigs();
    expect(all.hacker.voiceId).toBe('custom-hacker-m');
  });

  it('automatically falls back to native Android TTS with gender pitch/rate when API key is missing', async () => {
    mockGet.mockResolvedValueOnce({ value: '' });
    const res = await speakAsAgent('Namaste boss', 'dilruba', 'hi-IN');
    expect(res.engine).toBe('native');
    expect(mockSpeakNative).toHaveBeenCalledWith(
      'Namaste boss',
      'hi-IN',
      expect.objectContaining({ pitch: 1.18, rate: 0.95 }),
    );
  });

  it('surfaces exact ElevenLabs HTTP 401/402/404 status and detail message on fallback', async () => {
    mockGet.mockResolvedValueOnce({ value: 'xi-test-key' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ detail: { message: 'Library voices require paid plan' } }), { status: 402 }),
      ),
    );
    const res = await speakAsAgent('Test line', 'dilruba', 'hi-IN');
    expect(res.engine).toBe('native');
    expect(res.fallbackReason).toContain('402');
    expect(res.fallbackReason).toContain('Paid Plan Required');
    expect(res.fallbackReason).toContain('Library voices require paid plan');
    expect(mockSpeakNative).toHaveBeenCalledWith(
      'Test line',
      'hi-IN',
      expect.objectContaining({ preferFemale: true, pitch: 1.18, rate: 0.95 }),
    );
  });
});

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
  it('assigns 9 distinct default Voice IDs including Dilruba and persists edits', () => {
    const all = loadVoiceConfigs();
    const ids = new Set(Object.values(all).map((v) => v.voiceId));
    expect(Object.keys(all)).toHaveLength(9);
    expect(ids.size).toBe(9);
    expect(all.dilruba.voiceId).toBe(DEFAULT_AGENT_VOICES.dilruba.voiceId);
    expect(all.dilruba.voiceId).not.toBe(all.jarvis.voiceId);

    saveAgentVoice('spider', { voiceId: 'custom-spidey', speed: 1.15, stability: 0.35 });
    expect(loadVoiceConfigs().spidey.voiceId).toBe('custom-spidey');
    expect(loadVoiceConfigs().spidey.speed).toBe(1.15);
    expect(loadVoiceConfigs().jarvis.voiceId).toBe(DEFAULT_AGENT_VOICES.jarvis.voiceId);
  });

  it('fetches GET /v1/voices and assigns 9 unique non-overlapping voices', async () => {
    const mockVoices = Array.from({ length: 9 }, (_, i) => ({
      voice_id: `v-${i + 1}`,
      name: ['Rachel Soft Female', 'George Calm British', 'Ultron Deep Male', 'Liam Young Energetic', 'Callum Dramatic', 'Brian Smooth', 'Lily Clear Female', 'Adam News Pro', 'Eric Firm Guard'][i],
      labels: { gender: i === 0 || i === 6 ? 'female' : 'male' },
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ voices: mockVoices }), { status: 200 })),
    );
    const res = await fetchAndAssignElevenLabsVoices('xi-test-key');
    expect(res.assigned).toBe(9);
    const all = loadVoiceConfigs();
    const assignedIds = new Set(Object.values(all).map((v) => v.voiceId));
    expect(assignedIds.size).toBe(9);
    expect(all.dilruba.voiceId).toBe('v-1');
  });

  it('automatically falls back to native Android TTS when API key is missing', async () => {
    mockGet.mockResolvedValueOnce({ value: '' });
    const res = await speakAsAgent('Namaste boss', 'dilruba', 'hi-IN');
    expect(res.engine).toBe('native');
    expect(mockSpeakNative).toHaveBeenCalledWith('Namaste boss', 'hi-IN');
  });

  it('falls back to native TTS when ElevenLabs returns quota/HTTP error', async () => {
    mockGet.mockResolvedValueOnce({ value: 'xi-test-key' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('quota exceeded', { status: 429 })),
    );
    const res = await speakAsAgent('Test line', 'thunder', 'hi-IN');
    expect(res.engine).toBe('native');
    expect(res.fallbackReason).toContain('429');
    expect(mockSpeakNative).toHaveBeenCalled();
  });
});

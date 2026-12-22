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

import { DEFAULT_AGENT_VOICES, loadVoiceConfigs, saveAgentVoice, speakAsAgent } from './elevenlabs';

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

describe('elevenlabs multi-voice TTS', () => {
  it('assigns 8 distinct default Voice IDs and persists edits', () => {
    const all = loadVoiceConfigs();
    const ids = new Set(Object.values(all).map((v) => v.voiceId));
    expect(Object.keys(all)).toHaveLength(8);
    expect(ids.size).toBe(8);

    saveAgentVoice('spider', { voiceId: 'custom-spidey', speed: 1.15, stability: 0.35 });
    expect(loadVoiceConfigs().spider.voiceId).toBe('custom-spidey');
    expect(loadVoiceConfigs().spider.speed).toBe(1.15);
    expect(loadVoiceConfigs().jarvis.voiceId).toBe(DEFAULT_AGENT_VOICES.jarvis.voiceId);
  });

  it('automatically falls back to native Android TTS when API key is missing', async () => {
    mockGet.mockResolvedValueOnce({ value: '' });
    const res = await speakAsAgent('Namaste boss', 'jarvis', 'hi-IN');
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

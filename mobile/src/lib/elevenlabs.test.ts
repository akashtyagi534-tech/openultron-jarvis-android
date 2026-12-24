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
  chunkForSmoothSpeech,
  formatPitchPct,
  loadVoiceConfigs,
  resetAllAgentVoices,
  saveAgentVoice,
  speakAsAgent,
  stopAgentSpeech,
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
});

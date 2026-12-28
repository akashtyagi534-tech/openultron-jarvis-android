import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceSettingsCard } from '../components/VoiceSettingsCard';

const mockSpeakNative = vi.fn(async () => undefined);
const mockStopNative = vi.fn();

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
  getTtsProvider,
  loadVoiceConfigs,
  resetAllAgentVoices,
  saveAgentVoice,
  setTtsProvider,
  speakAsAgent,
  stopAgentSpeech,
} from './elevenlabs';
import { VELVET_FALLBACK_EVENT } from './voice/velvetVoice';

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

describe('Instant on-device local TTS 9-agent engine', () => {
  it('assigns 9 distinct pleasant Indian hi-IN/en-IN voice profiles with unique pitch/rate presets', () => {
    const all = loadVoiceConfigs();
    const ids = new Set(Object.values(all).map((v) => v.voiceId));
    const fallbackPairs = new Set(Object.values(all).map((v) => `${v.fallbackPitch}:${v.fallbackRate}`));

    expect(Object.keys(all)).toHaveLength(9);
    expect(ids.size).toBe(9);
    expect(EDGE_VOICE_OPTIONS).toHaveLength(9);
    expect(fallbackPairs.size).toBe(9);

    expect(all.dilruba).toMatchObject({ lang: 'hi-IN', gender: 'F', fallbackPitch: 1.08, fallbackRate: 1.02 });
    expect(all.vision).toMatchObject({ lang: 'en-IN', gender: 'F', fallbackPitch: 1.04, fallbackRate: 1.0 });
    expect(all.biz).toMatchObject({ lang: 'en-IN', gender: 'F', fallbackPitch: 0.99, fallbackRate: 1.03 });
    expect(all.sentinel).toMatchObject({ lang: 'en-IN', gender: 'F', fallbackPitch: 0.95, fallbackRate: 0.98 });
    expect(all.jarvis).toMatchObject({ lang: 'en-IN', gender: 'M', fallbackPitch: 0.95, fallbackRate: 1.02 });
    expect(all.hacker).toMatchObject({ lang: 'hi-IN', gender: 'M', fallbackPitch: 0.91, fallbackRate: 1.04 });
    expect(all.spidey).toMatchObject({ lang: 'en-IN', gender: 'M', fallbackPitch: 1.04, fallbackRate: 1.07 });
    expect(all.thunder).toMatchObject({ lang: 'en-IN', gender: 'M', fallbackPitch: 0.87, fallbackRate: 0.99 });
    expect(all.ultron).toMatchObject({ lang: 'en-IN', gender: 'M', fallbackPitch: 0.82, fallbackRate: 0.97 });
    expect(formatPitchPct(6)).toBe('+6%');
    expect(formatPitchPct(-8)).toBe('-8%');
  });

  it('persists live voice/rate/pitch edits and resets cleanly', () => {
    saveAgentVoice('jarvis', { voiceId: 'hi-IN-MadhurNeural', speed: 1.04, pitchPct: -4 });
    expect(loadVoiceConfigs().jarvis).toMatchObject({
      voiceId: 'hi-IN-MadhurNeural',
      lang: 'hi-IN',
      speed: 1.04,
      pitchPct: -4,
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

  it('routes agent speech directly to instant local Android TTS with zero external fetches or 503 banners', async () => {
    const dispatched: Array<{ type: string; detail?: unknown }> = [];
    vi.stubGlobal('window', {
      dispatchEvent: (ev: { type: string; detail?: unknown }) => {
        dispatched.push({ type: ev.type, detail: ev.detail });
        return true;
      },
    });

    // Even if legacy VelvetVoice assignments exist in localStorage, never hit VelvetVoice!
    localStorage.setItem(
      'ultron.velvet.profiles',
      JSON.stringify([{ id: 'stale-clone-1', name: 'old', type: 'cloned', createdAt: Date.now() }]),
    );
    localStorage.setItem(
      'ultron.velvet.active',
      JSON.stringify({ enabled: true, global: null, agents: { dilruba: 'stale-clone-1' } }),
    );

    const origFetch = globalThis.fetch;
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const dilrubaRes = await speakAsAgent('Bolo Boss, Dilruba ready hai', 'dilruba', 'hi-IN');
      expect(dilrubaRes.engine).toBe('native');
      expect(dilrubaRes.fallbackReason).toBeUndefined();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(dispatched.some((e) => e.type === VELVET_FALLBACK_EVENT)).toBe(false);
      expect(dispatched.some((e) => e.type === ELEVENLABS_ERROR_EVENT)).toBe(false);
      expect(dispatched.some((e) => e.type === TTS_STATUS_EVENT)).toBe(true);
      expect(mockSpeakNative).toHaveBeenCalledWith(
        'Dilruba ready hai',
        'hi-IN',
        expect.objectContaining({ preferFemale: true, pitch: 1.08, rate: 1.02, agentId: 'dilruba' }),
      );
      expect(getLastTtsUsed()).toMatchObject({
        agentId: 'dilruba',
        engine: 'native',
        voiceId: 'android-tts:hi-IN:F:dilruba',
      });

      const jarvisRes = await speakAsAgent('All systems online, Boss.', 'jarvis', 'en-IN');
      expect(jarvisRes.engine).toBe('native');
      expect(mockSpeakNative).toHaveBeenCalledWith(
        'All systems online, Boss.',
        'en-IN',
        expect.objectContaining({ preferFemale: false, pitch: 0.95, rate: 1.02, agentId: 'jarvis' }),
      );
    } finally {
      globalThis.fetch = origFetch;
    }

    // Smooth chunking: short replies stay ONE continuous TTS call.
    const shortReply = 'Haan, bilkul: aaj mausam mast hai! Koi gaana chalayein?';
    expect(chunkForSmoothSpeech(shortReply, 250)).toEqual([shortReply]);
    // Long replies > 250 chars split cleanly at sentence boundaries.
    const longReply = `${'Yeh ek lamba jawab hai. '.repeat(14)}Aakhir me sab ready hai.`;
    const parts = chunkForSmoothSpeech(longReply, 250);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 250)).toBe(true);
  });

  it('stops native TTS cleanly on barge-in', () => {
    stopAgentSpeech();
    expect(mockStopNative).toHaveBeenCalled();
  });

  it('defaults to local provider, falls back cleanly from opt-in ElevenLabs/Gemini, and renders VoiceSettingsCard', async () => {
    expect(getTtsProvider()).toBe('local');
    setTtsProvider('elevenlabs');
    expect(getTtsProvider()).toBe('elevenlabs');

    // Missing API key falls back silently to instant native Android TTS.
    const elFallback = await speakAsAgent('Namaste test', 'dilruba', 'hi-IN', { providerOverride: 'elevenlabs' });
    expect(elFallback.engine).toBe('native');
    expect(elFallback.fallbackReason).toMatch(/key not set/i);

    const gmFallback = await speakAsAgent('Namaste gemini', 'dilruba', 'hi-IN', { providerOverride: 'gemini' });
    expect(gmFallback.engine).toBe('native');
    expect(gmFallback.fallbackReason).toMatch(/key not set/i);

    setTtsProvider('local');
    const html = renderToStaticMarkup(createElement(VoiceSettingsCard, { initialAgent: 'dilruba', initialProvider: 'local' }));
    expect(html).toContain('Voice Profile &amp; TTS');
    expect(html).toContain('Local Android TTS (Default)');
    expect(html).toContain('ElevenLabs (BYOK)');
    expect(html).toContain('Gemini Audio (BYOK)');
    expect(html).toContain('Speaking Speed');
    expect(html).toContain('Stability');
    expect(html).toContain('Expressiveness');
    expect(html).toContain('Live Preview');
  });
});

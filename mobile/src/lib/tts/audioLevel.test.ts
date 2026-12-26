import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachElementAnalyser,
  getSpeechLevel,
  getSpeechLevelAgent,
  isSpeechLevelActive,
  setSpeechLevel,
  simulatedSpeechAmplitude,
  startSimulatedCadence,
  stopSpeechLevel,
  subscribeSpeechLevel,
} from './audioLevel';
import { getAgent } from '../agents/registry';

afterEach(() => {
  stopSpeechLevel();
  vi.useRealTimers();
});

describe('speech audio level bus (Dilruba avatar reactivity)', () => {
  it('clamps and broadcasts speech levels to subscribers and resets on stop', () => {
    const events: Array<[number, boolean, string | null]> = [];
    const unsub = subscribeSpeechLevel((lv, active, agent) => events.push([lv, active, agent]));

    setSpeechLevel(1.8, true, 'dilruba');
    expect(getSpeechLevel()).toBe(1);
    expect(isSpeechLevelActive()).toBe(true);
    expect(getSpeechLevelAgent()).toBe('dilruba');

    stopSpeechLevel();
    expect(getSpeechLevel()).toBe(0);
    expect(isSpeechLevelActive()).toBe(false);
    expect(getSpeechLevelAgent()).toBeNull();
    expect(events[events.length - 1]).toEqual([0, false, null]);
    unsub();
  });

  it('produces natural varied amplitude in simulated syllable cadence fallback', () => {
    vi.useFakeTimers();
    const stop = startSimulatedCadence('dilruba', 'Haan ji Boss, Dilruba sun rahi hai.');
    const samples: number[] = [];
    for (let i = 0; i < 16; i++) {
      vi.advanceTimersByTime(60);
      samples.push(getSpeechLevel());
    }
    expect(Math.max(...samples)).toBeGreaterThan(0.2);
    expect(Math.min(...samples)).toBeLessThan(Math.max(...samples));
    expect(isSpeechLevelActive()).toBe(true);
    stop();
    expect(isSpeechLevelActive()).toBe(false);

    const a = simulatedSpeechAmplitude(0.2, 3);
    const b = simulatedSpeechAmplitude(0.75, 3);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(1);
    expect(a).not.toBe(b);
  });

  it('uses rose-pink #ff5c9c accent for Dilruba', () => {
    expect(getAgent('dilruba').accent).toBe('#ff5c9c');
  });

  it('skips createMediaElementSource while AudioContext is suspended so cloned WAV audio is never silenced', () => {
    const createSourceSpy = vi.fn();
    const resumeSpy = vi.fn(async () => undefined);
    class FakeSuspendedAudioContext {
      state = 'suspended';
      resume = resumeSpy;
      createMediaElementSource = createSourceSpy;
    }
    vi.stubGlobal('window', { AudioContext: FakeSuspendedAudioContext });
    try {
      const stop = attachElementAnalyser({} as HTMLAudioElement, 'dilruba', 'Namaste');
      expect(resumeSpy).toHaveBeenCalled();
      expect(createSourceSpy).not.toHaveBeenCalled();
      expect(isSpeechLevelActive()).toBe(true);
      stop();
      expect(isSpeechLevelActive()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

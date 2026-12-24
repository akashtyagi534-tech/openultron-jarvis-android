import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SPEECH_THRESHOLD,
  VadBargeInController,
  createAnalyserFramePump,
  rmsEnergy,
} from './vad';

describe('isolated VAD / barge-in state machine', () => {
  it('starts in LISTENING and tracks speech start/end from energy', () => {
    const onSpeechStart = vi.fn();
    const onSpeechEnd = vi.fn();
    const c = new VadBargeInController({ onSpeechStart, onSpeechEnd });
    expect(c.state).toBe('LISTENING');
    expect(c.isSpeechActive).toBe(false);

    c.feedEnergy(0.4);
    expect(c.isSpeechActive).toBe(true);
    expect(onSpeechStart).toHaveBeenCalledTimes(1);
    expect(c.state).toBe('LISTENING');

    // A single silent frame is not enough to end speech (default 3).
    c.feedEnergy(0);
    expect(onSpeechEnd).not.toHaveBeenCalled();
    c.feedEnergy(0);
    c.feedEnergy(0);
    expect(c.isSpeechActive).toBe(false);
    expect(onSpeechEnd).toHaveBeenCalledTimes(1);
  });

  it('keeps mic monitored while SPEAKING and immediately cuts speech on barge-in', () => {
    const stopSpeech = vi.fn();
    const onBargeIn = vi.fn();
    const states: string[] = [];
    const c = new VadBargeInController({
      speechThreshold: 0.05,
      stopSpeech,
      onBargeIn,
      onStateChange: (next, prev) => states.push(`${prev}->${next}`),
    });

    expect(c.startSpeaking()).toBe('SPEAKING');
    // Quiet mic frames do not interrupt.
    c.feedEnergy(0.01);
    c.feedEnergy(0.02);
    expect(stopSpeech).not.toHaveBeenCalled();
    expect(c.state).toBe('SPEAKING');

    // First qualifying speech-energy frame cuts the stream right away.
    expect(c.feedEnergy(0.2)).toBe('BARGE_IN');
    expect(stopSpeech).toHaveBeenCalledTimes(1);
    expect(onBargeIn).toHaveBeenCalledWith(0.2);
    expect(c.bargeInCount).toBe(1);
    expect(c.isSpeechActive).toBe(false);
    expect(states).toEqual(['LISTENING->SPEAKING', 'SPEAKING->BARGE_IN']);

    // Further speech energy while already in BARGE_IN never double-fires.
    c.feedEnergy(0.9);
    expect(stopSpeech).toHaveBeenCalledTimes(1);

    expect(c.finishBargeIn()).toBe('LISTENING');
    expect(states).toEqual(['LISTENING->SPEAKING', 'SPEAKING->BARGE_IN', 'BARGE_IN->LISTENING']);
  });

  it('accepts a per-utterance stopSpeech callback and async stop safely', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const c = new VadBargeInController({ speechThreshold: 0.03 });
    c.startSpeaking(stop);
    c.feedEnergy(0.5);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(c.state).toBe('BARGE_IN');
    await Promise.resolve();
  });

  it('finishSpeaking returns to LISTENING after normal playback', () => {
    const c = new VadBargeInController();
    c.startSpeaking();
    expect(c.finishSpeaking()).toBe('LISTENING');
  });

  it('normalizes PCM samples and works with an AnalyserNode-like frame pump', () => {
    expect(rmsEnergy([])).toBe(0);
    expect(rmsEnergy([0, 0, 0, 0])).toBe(0);
    expect(rmsEnergy(new Float32Array(4).fill(0.5))).toBeCloseTo(0.5, 5);
    expect(DEFAULT_SPEECH_THRESHOLD).toBeGreaterThan(0);

    const frame = new Float32Array(4).fill(0.6);
    const analyser = {
      fftSize: 4,
      getFloatTimeDomainData: (buffer: Float32Array) => buffer.set(frame),
    };
    const c = new VadBargeInController({ speechThreshold: 0.1 });
    c.startSpeaking();
    const pump = createAnalyserFramePump(c, analyser);
    expect(pump()).toBe('BARGE_IN');
  });
});

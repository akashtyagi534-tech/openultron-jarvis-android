import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SENTIMENT_DISCLAIMER,
  analyzeSentiment,
  analyzeVoiceStress,
  isSentimentEnabled,
  maybeAnalyzeSentiment,
  setSentimentEnabled,
} from './sentiment';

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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Sentiment & stress signal', () => {
  it('classifies positive, negative, mixed and neutral text with disclaimer', () => {
    const pos = analyzeSentiment('Thanks, this is really awesome and great!');
    expect(pos.label).toBe('positive');
    expect(pos.score).toBeGreaterThan(0);
    expect(pos.confidence).toBeGreaterThan(0);
    expect(pos.disclaimer).toBe(SENTIMENT_DISCLAIMER);

    expect(analyzeSentiment('I am very stressed and angry, this is terrible').label).toBe('negative');
    expect(analyzeSentiment('It is okay, just normal information').label).toBe('neutral');
    expect(analyzeSentiment('good and bad, happy but worried').label).toBe('mixed');
  });

  it('handles Hinglish keywords', () => {
    expect(analyzeSentiment('bahut badhiya, mast kaam').label).toBe('positive');
    expect(analyzeSentiment('main pareshan aur dukhi hoon').label).toBe('negative');
  });

  it('returns unknown for insufficient silence/samples', () => {
    expect(analyzeVoiceStress([0.1, 0.2]).label).toBe('unknown');
    expect(analyzeVoiceStress(new Array(20).fill(0.001)).label).toBe('unknown');
  });

  it('estimates voice stress from energy variance', () => {
    const calm = analyzeVoiceStress(new Array(40).fill(0).map((_, i) => 0.2 + Math.sin(i) * 0.01));
    expect(calm.label).toBe('calm');
    expect(calm.stress).not.toBeNull();

    const volatile = new Array(40).fill(0).map((_, i) => (i % 5 === 0 ? 0.95 : 0.05));
    const high = analyzeVoiceStress(volatile);
    expect(high.label).toBe('high');
    expect(high.stress!).toBeGreaterThan(calm.stress!);
  });

  it('is opt-in and can be disabled', () => {
    expect(isSentimentEnabled()).toBe(false);
    expect(maybeAnalyzeSentiment('great awesome')).toBeNull();
    setSentimentEnabled(true);
    expect(isSentimentEnabled()).toBe(true);
    expect(maybeAnalyzeSentiment('great awesome')?.label).toBe('positive');
    setSentimentEnabled(false);
    expect(maybeAnalyzeSentiment('great awesome')).toBeNull();
  });
});

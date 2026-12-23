import { describe, expect, it } from 'vitest';
import { BENCHMARK_SUITE, scoreBenchmarkResult } from './benchmark';

describe('benchmark', () => {
  it('scores provider responses deterministically', () => {
    const math = BENCHMARK_SUITE[0];
    expect(scoreBenchmarkResult(math.expected, { provider: 'gemini', name: 'Gemini', model: 'm', ok: true, text: '221', latencyMs: 120, tokens: 10, estCostUsd: 0, score: 100 })).toBe(true);
    expect(scoreBenchmarkResult(math.expected, { provider: 'gemini', name: 'Gemini', model: 'm', ok: true, text: '219', latencyMs: 120, tokens: 10, estCostUsd: 0, score: 50 })).toBe(false);
    expect(scoreBenchmarkResult(math.expected, { provider: 'gemini', name: 'Gemini', model: 'm', ok: false, text: '221', latencyMs: 120, tokens: 0, estCostUsd: 0, score: 0, error: 'HTTP 429' })).toBe(false);
  });
});

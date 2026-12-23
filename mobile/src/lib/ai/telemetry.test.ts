import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearModelTelemetry,
  estimateTokens,
  listModelTelemetry,
  recordModelCall,
  summarizeModelTelemetry,
} from './telemetry';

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
  clearModelTelemetry();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AI Model Telemetry', () => {
  it('records calls, calculates provider averages/errors/tokens/costs, and resets cleanly', () => {
    expect(estimateTokens('12345678')).toBe(2);
    recordModelCall({
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      complexity: 'simple',
      latencyMs: 200,
      inputTokens: 50,
      outputTokens: 30,
      estCostUsd: 0,
      ok: true,
    });
    recordModelCall({
      provider: 'openai',
      model: 'gpt-4o',
      complexity: 'complex',
      latencyMs: 1200,
      inputTokens: 100,
      outputTokens: 200,
      estCostUsd: 0.0025,
      ok: true,
    });
    recordModelCall({
      provider: 'openai',
      model: 'gpt-4o',
      complexity: 'complex',
      latencyMs: 400,
      inputTokens: 80,
      outputTokens: 0,
      estCostUsd: 0,
      ok: false,
      error: 'HTTP 429',
    });

    expect(listModelTelemetry(10)).toHaveLength(3);
    const sum = summarizeModelTelemetry();
    expect(sum.totalCalls).toBe(3);
    expect(sum.totalErrors).toBe(1);
    expect(sum.totalTokens).toBe(460);
    expect(sum.totalCostUsd).toBe(0.0025);
    expect(sum.byProvider.find((p) => p.provider === 'openai')?.lastError).toBe('HTTP 429');

    clearModelTelemetry();
    expect(listModelTelemetry(10)).toHaveLength(0);
  });
});

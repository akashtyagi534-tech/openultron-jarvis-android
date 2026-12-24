import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelTelemetryRow } from './telemetry';
import {
  DEFAULT_DATA_SAVER,
  cacheKey,
  clearAnswerCache,
  compressConversation,
  effectiveOutputTokens,
  getCachedAnswer,
  loadDataSaver,
  remainingBudgetUsd,
  requestGuard,
  resetDataSaver,
  saveDataSaver,
  setCachedAnswer,
  usageReport,
} from './dataSaver';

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

function row(partial: Partial<ModelTelemetryRow>): ModelTelemetryRow {
  return {
    id: 't',
    ts: Date.now(),
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    complexity: 'simple',
    latencyMs: 100,
    inputTokens: 10,
    outputTokens: 10,
    estCostUsd: 0,
    ok: true,
    ...partial,
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  resetDataSaver();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Smart Data Saver', () => {
  it('persists settings, sanitises bounds and resets', () => {
    expect(loadDataSaver()).toEqual(DEFAULT_DATA_SAVER);
    const saved = saveDataSaver({ responseLength: 'long', historyTurns: 99, maxImageDimension: 100 });
    expect(saved.responseLength).toBe('long');
    expect(saved.historyTurns).toBe(24);
    expect(saved.maxImageDimension).toBe(256);
    expect(loadDataSaver().responseLength).toBe('long');
    expect(resetDataSaver().historyTurns).toBe(DEFAULT_DATA_SAVER.historyTurns);
  });

  it('computes effective output tokens from style and explicit cap', () => {
    expect(effectiveOutputTokens({ ...DEFAULT_DATA_SAVER, responseLength: 'short', maxOutputTokens: 0 })).toBe(400);
    expect(effectiveOutputTokens({ ...DEFAULT_DATA_SAVER, responseLength: 'long', maxOutputTokens: 300 })).toBe(300);
  });

  it('computes usage report for today/week/month/byProvider/byModel', () => {
    const now = new Date('2026-01-05T12:00:00Z').getTime();
    const rows: ModelTelemetryRow[] = [
      row({ ts: now, provider: 'openai', model: 'gpt-4o', inputTokens: 100, outputTokens: 50, estCostUsd: 0.01 }),
      row({ ts: now - 2 * 86400000, provider: 'gemini', model: 'flash', inputTokens: 20, outputTokens: 10, estCostUsd: 0 }),
      row({ ts: now - 20 * 86400000, provider: 'openai', model: 'gpt-4o', inputTokens: 5, outputTokens: 5, estCostUsd: 0.002 }),
    ];
    const r = usageReport(rows, new Date(now));
    expect(r.today.calls).toBe(1);
    expect(r.today.tokens).toBe(150);
    expect(r.week.calls).toBe(2);
    expect(r.month.calls).toBe(2); // 20 days ago crosses the calendar month
    expect(r.byProvider[0].key).toBe('openai');
    expect(r.byProvider[0].tokens).toBe(160);
  });

  it('guards requests against the daily budget and token caps', () => {
    const now = new Date('2026-12-24T12:00:00Z');
    const settings = { ...DEFAULT_DATA_SAVER, dailyBudgetUsd: 0.05 };
    const rows = [row({ ts: now.getTime(), estCostUsd: 0.04 })];
    expect(remainingBudgetUsd(settings, rows, now)).toBeCloseTo(0.01, 5);
    expect(requestGuard(settings, rows, 100, 0.05, now).allowed).toBe(false);
    expect(requestGuard(settings, rows, 100, 0.005, now).allowed).toBe(true);
    const disabled = requestGuard({ ...settings, enabled: false }, rows, 999999, 99, now);
    expect(disabled.allowed).toBe(true);
  });

  it('compresses conversations to system + recent turns', () => {
    const messages = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'u1' },
      { role: 'assistant', content: 'a1' },
      { role: 'user', content: 'u2' },
      { role: 'assistant', content: 'a2' },
      { role: 'user', content: 'u3' },
    ];
    const out = compressConversation(messages, 2, true);
    expect(out.map((m) => m.role)).toEqual(['system', 'assistant', 'user']);
    expect(compressConversation(messages, 2, false)).toBe(messages);
  });

  it('stores and expires cached answers', () => {
    const key = cacheKey('Hello  World', 'gemini', 'flash');
    expect(key).toBe(cacheKey('hello world', 'gemini', 'flash'));
    expect(getCachedAnswer(key, 1000)).toBeNull();
    setCachedAnswer(key, 'hi', 1000);
    expect(getCachedAnswer(key, 1500)).toBe('hi');
    expect(getCachedAnswer(key, 1000 + 31 * 60 * 1000)).toBeNull();
    clearAnswerCache();
    expect(getCachedAnswer(key, 1500)).toBeNull();
  });
});

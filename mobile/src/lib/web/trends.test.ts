import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TREND_CONFIG,
  classifyTrend,
  clearTrendReports,
  generateVideoIdeas,
  loadTrendConfig,
  loadTrendReports,
  saveTrendConfig,
  saveTrendReport,
  scanTrends,
  tokenize,
} from './trends';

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

describe('Trend Scanner', () => {
  it('tokenises and classifies categories', () => {
    expect(tokenize('New AI agent launch in 2026')).toEqual(['agent', 'launch', '2026']);
    expect(classifyTrend('OpenAI launches new GPT LLM agent')).toBe('ai');
    expect(classifyTrend('Sensex and stock market today')).toBe('finance');
    expect(classifyTrend('Random gardening tips for roses')).toBe('other');
  });

  it('generates video ideas from title/category/keywords', () => {
    const ideas = generateVideoIdeas('AI Agents in 2026', 'ai', ['agents', 'ai']);
    expect(ideas).toHaveLength(3);
    expect(ideas[0]).toContain('AI Agents in 2026');
    expect(ideas[1]).toContain('agents');
  });

  it('dedupes, classifies, filters, scores and sorts raw trends', () => {
    const now = new Date('2026-12-24T12:00:00Z').getTime();
    const report = scanTrends(
      'ai news',
      [
        { title: 'New AI Agent Launch Today', url: 'https://a.example/1', snippet: 'GPT agent tools', source: 'a' },
        { title: 'NEW AI Agent Launch Today', url: 'https://a.example/2', snippet: 'duplicate' },
        { title: 'New AI agent launch today', url: 'https://a.example/3', snippet: 'case duplicate' },
        { title: 'Stock market today Sensex rally', url: 'https://b.example/1', snippet: 'finance news', source: 'b' },
        { title: 'Fitness workout for beginners', source: 'c' },
      ],
      { now, maxItems: 5, interests: ['ai', 'agent'] },
    );
    expect(report.droppedDuplicates).toBe(2);
    expect(report.items.length).toBe(3);
    expect(report.items[0].category).toBe('ai');
    expect(report.items[0].relevance).toBeGreaterThan(report.items[2].relevance);
    expect(report.items[0].videoIdeas.length).toBe(3);
  });

  it('filters by allowed categories and respects maxItems', () => {
    const report = scanTrends(
      'q',
      [
        { title: 'Stock crypto market update' },
        { title: 'AI llm chatbot release' },
        { title: 'Random other item' },
      ],
      { categories: ['ai'], maxItems: 1 },
    );
    // 'other' is always allowed so unknown items are not silently dropped.
    const cats = report.items.map((i) => i.category);
    expect(cats).toContain('ai');
    expect(cats).not.toContain('finance');
    expect(report.items.length).toBeLessThanOrEqual(1);
  });

  it('persists config with bounds and reports with cap', () => {
    expect(loadTrendConfig()).toEqual(DEFAULT_TREND_CONFIG);
    const cfg = saveTrendConfig({ enabled: true, frequencyHours: 999, maxItems: 0, interests: [' ai ', ''] });
    expect(cfg.frequencyHours).toBe(168);
    expect(cfg.maxItems).toBe(1);
    expect(cfg.interests).toEqual(['ai']);
    expect(loadTrendConfig().enabled).toBe(true);

    const r = scanTrends('q', [{ title: 'AI news' }]);
    saveTrendReport(r);
    expect(loadTrendReports()[0].query).toBe('q');
    clearTrendReports();
    expect(loadTrendReports()).toEqual([]);
  });
});

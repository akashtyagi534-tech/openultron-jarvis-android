import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isComplexQuery,
  resolveWithThreeTiers,
  searchTier1,
  tier1Inventory,
  type ThreeTierDeps,
} from './threeTier';
import { clearRepoRegistry, REPO_REGISTRY_KEY } from '../repos/githubRegistry';
import { clearCatalogs, indexCatalogText } from '../repos/catalogStore';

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
  clearRepoRegistry();
  clearCatalogs();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('3-tier resolution engine', () => {
  it('detects complex queries', () => {
    expect(isComplexQuery('weather api')).toBe(false);
    expect(isComplexQuery('write a python script to fetch weather')).toBe(true);
    expect(isComplexQuery('short query')).toBe(false);
    expect(isComplexQuery('x'.repeat(200))).toBe(true);
    expect(isComplexQuery('mujhe ek video script banao')).toBe(true);
  });

  it('Tier 1 hit returns catalog data without touching Tier 2 or 3', async () => {
    const liveSearch = vi.fn(async () => ({ source: 'DDG', findings: [{ title: 'x', url: 'https://x', summary: 'y' }] }));
    const synthesize = vi.fn(async () => 'unused');
    const res = await resolveWithThreeTiers('currency rates api', {
      deps: {
        searchTier1: async () => ({
          kind: 'api',
          title: 'Currency',
          url: 'https://currency.example',
          answer: 'API: Currency — Rates',
          score: 12,
        }),
        liveSearch,
        synthesize,
      },
    });
    expect(res.tier).toBe(1);
    expect(res.ok).toBe(true);
    expect(res.answer).toContain('Currency');
    expect(res.sources[0]).toMatchObject({ kind: 'api', url: 'https://currency.example' });
    expect(liveSearch).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
    expect(res.trace).toHaveLength(1);
  });

  it('falls back to Tier 2 live search when Tier 1 has no match', async () => {
    const synthesize = vi.fn(async () => 'unused');
    const res = await resolveWithThreeTiers('who won the match yesterday', {
      deps: {
        searchTier1: async () => null,
        liveSearch: async () => ({
          source: 'Google CSE',
          findings: [
            { title: 'Match result', url: 'https://news.example/1', summary: 'Team A won by 3 wickets.' },
            { title: 'Scorecard', url: 'https://news.example/2', summary: 'Full score.' },
          ],
        }),
        synthesize,
      },
    });
    expect(res.tier).toBe(2);
    expect(res.ok).toBe(true);
    expect(res.answer).toContain('Team A won by 3 wickets.');
    expect(res.sources.map((s) => s.kind)).toEqual(['web', 'web']);
    expect(res.trace.map((t) => [t.tier, t.ok])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('falls back to Tier 3 synthesis when Tier 1 and Tier 2 fail', async () => {
    const synthCalls: Array<{ query: string; context: string }> = [];
    const res = await resolveWithThreeTiers('totally unknown niche question', {
      deps: {
        searchTier1: async () => null,
        liveSearch: async () => ({ source: 'No results', findings: [] }),
        synthesize: async ({ query, context }) => {
          synthCalls.push({ query, context });
          return 'Synthesized answer.';
        },
      },
    });
    expect(res.tier).toBe(3);
    expect(res.ok).toBe(true);
    expect(res.answer).toBe('Synthesized answer.');
    expect(synthCalls[0].query).toBe('totally unknown niche question');
    expect(res.trace.map((t) => [t.tier, t.ok])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ]);
  });

  it('routes complex queries to Tier 3 using Tier 1 context, even when Tier 2 is available', async () => {
    const liveSearch = vi.fn(async () => ({ source: 'x', findings: [] }));
    let seenContext = '';
    const res = await resolveWithThreeTiers('write a script using the weather api', {
      deps: {
        searchTier1: async () => ({
          kind: 'api',
          title: 'OpenWeatherMap',
          url: 'https://openweathermap.org/api',
          answer: 'API: OpenWeatherMap — Weather data',
          score: 14,
        }),
        liveSearch,
        synthesize: async ({ context }) => {
          seenContext = context;
          return 'Here is the script.';
        },
      },
    });
    expect(res.tier).toBe(3);
    expect(res.ok).toBe(true);
    expect(seenContext).toContain('OpenWeatherMap');
    expect(liveSearch).not.toHaveBeenCalled();
    expect(res.sources.some((s) => s.kind === 'api')).toBe(true);
    expect(res.sources.some((s) => s.kind === 'synthesis')).toBe(true);
  });

  it('uses Tier 2 context in Tier 3 for complex queries', async () => {
    let seenContext = '';
    const res = await resolveWithThreeTiers('summarize the latest news into 3 bullets', {
      deps: {
        searchTier1: async () => null,
        liveSearch: async () => ({
          source: 'Bing v7',
          findings: [{ title: 'News A', url: 'https://n.example/a', summary: 'Something happened.' }],
        }),
        synthesize: async ({ context }) => {
          seenContext = context;
          return '• Something happened.';
        },
      },
    });
    expect(res.tier).toBe(3);
    expect(seenContext).toContain('https://n.example/a');
    expect(res.trace.map((t) => [t.tier, t.ok])).toEqual([
      [1, false],
      [2, true],
      [3, true],
    ]);
  });

  it('reports an honest failure when all tiers fail', async () => {
    const res = await resolveWithThreeTiers('question', {
      deps: {
        searchTier1: async () => null,
        liveSearch: async () => {
          throw new Error('network down');
        },
        synthesize: async () => {
          throw new Error('no API key');
        },
      },
    });
    expect(res.tier).toBe(3);
    expect(res.ok).toBe(false);
    expect(res.answer).toMatch(/Unable to resolve this query/i);
    expect(res.answer).toContain('no API key');
    expect(res.trace.map((t) => t.ok)).toEqual([false, false, false]);
  });

  it('moves on from a Tier 1 exception and respects allowTier2=false', async () => {
    const res = await resolveWithThreeTiers('q', {
      allowTier2: false,
      deps: {
        searchTier1: async () => {
          throw new Error('catalog corrupt');
        },
        synthesize: async () => 'ok',
      },
    });
    expect(res.tier).toBe(3);
    expect(res.ok).toBe(true);
    expect(res.trace[0].ok).toBe(false);
    expect(res.trace[0].detail).toContain('catalog corrupt');
    expect(res.trace[1].detail).toMatch(/disabled/i);
  });

  it('searchTier1 reads registered repos/catalogs, prefers free HTTPS API and can pull README via raw', async () => {
    indexCatalogText(
      'public-apis',
      `### Weather\n| API | Description | Auth | HTTPS | CORS |\n| --- | --- | --- | --- | --- |\n| [Paid Weather](https://paid.example) | Weather forecast API | apiKey | Yes | Yes |\n| [Free Weather](https://free.example) | Weather forecast API | No | Yes | Yes |\n| [Old Weather](http://old.example) | Weather forecast API | No | No | Yes |\n`,
    );
    const apiHit = await searchTier1('weather forecast api');
    expect(apiHit?.kind).toBe('api');
    expect(apiHit?.title).toBe('Free Weather');

    localStorage.setItem(
      REPO_REGISTRY_KEY,
      JSON.stringify([
        {
          name: 'akashtyagi534-tech/awesome-chatgpt-prompts',
          repo_url: 'https://github.com/akashtyagi534-tech/awesome-chatgpt-prompts',
          raw_base_url: 'https://raw.githubusercontent.com/akashtyagi534-tech/awesome-chatgpt-prompts/main',
          purpose: 'Prompt collection',
          tags: ['prompts'],
          last_indexed: '2026-12-24T00:00:00Z',
          default_branch: 'main',
          key_items: ['Act as a Linux Terminal'],
        },
      ]),
    );
    const repoHit = await searchTier1('awesome prompts linux terminal readme', {
      fetchRaw: async () => '# Awesome Prompts\nREADME BODY',
    });
    expect(repoHit?.kind).toBe('repo');
    expect(repoHit?.answer).toContain('README BODY');
    expect(repoHit?.answer).toContain('akashtyagi534-tech/awesome-chatgpt-prompts');

    expect(tier1Inventory()).toEqual({ repos: 1, apis: 3, prompts: 0, services: 0 });
  });
});

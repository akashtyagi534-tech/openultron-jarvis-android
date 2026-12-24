import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseAwesomePromptsMarkdown,
  parseFreeForDevMarkdown,
  parsePublicApisJson,
  parsePublicApisMarkdown,
} from './catalogParsers';
import {
  clearCatalogs,
  findCatalogRepo,
  indexCatalogFromRepo,
  indexCatalogText,
  loadApiCatalog,
  loadFreeServices,
  loadPromptCatalog,
  searchApiCatalog,
  searchFreeServices,
  searchPromptCatalog,
} from './catalogStore';
import { REPO_REGISTRY_KEY } from './githubRegistry';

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

const APIS_MD = `# Public APIs

### Animals
| API | Description | Auth | HTTPS | CORS |
| --- | --- | --- | --- | --- |
| [Cat Facts](https://catfact.ninja) | Daily cat facts | No | Yes | Yes |
| [Dogs](https://dog.ceo/dog-api/) | Based on the Stanford Dogs Dataset | No | Yes | Yes |

### Weather
| API | Description | Auth | HTTPS | CORS |
| --- | --- | --- | --- | --- |
| [OpenWeatherMap](https://openweathermap.org/api) | Weather data | apiKey | Yes | Yes |
| [Legacy Weather](http://legacy.example) | Old weather | No | No | Unknown |
`;

const PROMPTS_MD = `# Awesome ChatGPT Prompts

## Table of contents
- [Act as a Linux Terminal](#act-as-a-linux-terminal)

## Act as a Linux Terminal
I want you to act as a linux terminal. I will type commands and you will reply with what the terminal should show.

## Act as a Travel Guide
I want you to act as a travel guide. I will write you my location and you will suggest a place to visit near my location.
`;

const FFD_MD = `# Free for developers

## Analytics
  * [Google Analytics](https://analytics.google.com) - Free web analytics.
  * [Matomo](https://matomo.org) - Self-hosted analytics.

## Hosting
  * [Netlify](https://www.netlify.com) - Free static hosting.
`;

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  clearCatalogs();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('catalog parsers', () => {
  it('parses public-apis markdown tables with category + auth/https/cors', () => {
    const apis = parsePublicApisMarkdown(APIS_MD);
    expect(apis).toHaveLength(4);
    expect(apis[0]).toMatchObject({
      name: 'Cat Facts',
      link: 'https://catfact.ninja',
      auth: 'No',
      https: true,
      cors: 'Yes',
      category: 'Animals',
    });
    expect(apis[2]).toMatchObject({ name: 'OpenWeatherMap', auth: 'apiKey', https: true, category: 'Weather' });
    expect(apis[3].https).toBe(false);
  });

  it('parses public-apis JSON arrays', () => {
    const apis = parsePublicApisJson([
      { API: 'WeatherAPI', Description: 'Weather', Auth: '', HTTPS: true, CORS: 'Yes', Link: 'https://weatherapi.com', Category: 'Weather' },
      { API: 'Bad', Link: 'not-a-url' },
    ]);
    expect(apis).toHaveLength(1);
    expect(apis[0]).toMatchObject({ name: 'WeatherAPI', auth: 'Unknown', https: true });
  });

  it('parses awesome prompts, skipping TOC headings', () => {
    const prompts = parseAwesomePromptsMarkdown(PROMPTS_MD);
    expect(prompts.map((p) => p.title)).toEqual(['Act as a Linux Terminal', 'Act as a Travel Guide']);
    expect(prompts[0].prompt).toContain('act as a linux terminal');
  });

  it('parses free-for-dev categories and bullets', () => {
    const services = parseFreeForDevMarkdown(FFD_MD);
    expect(services).toHaveLength(3);
    expect(services[0]).toMatchObject({ category: 'Analytics', name: 'Google Analytics', url: 'https://analytics.google.com' });
    expect(services[2].category).toBe('Hosting');
  });
});

describe('catalog store + search', () => {
  it('indexes text and prioritises Auth: No + HTTPS: Yes APIs', () => {
    expect(indexCatalogText('public-apis', APIS_MD)).toBe(4);
    const hits = searchApiCatalog('weather data');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    // OpenWeatherMap (apiKey, HTTPS Yes) vs Legacy Weather (Auth No, HTTP No): HTTPS wins here.
    expect(hits[0].entry.name).toBe('OpenWeatherMap');

    const free = searchApiCatalog('cat facts');
    expect(free[0].entry.name).toBe('Cat Facts');
  });

  it('indexes prompts and services and searches them', () => {
    indexCatalogText('awesome-prompts', PROMPTS_MD);
    indexCatalogText('free-for-dev', FFD_MD);
    expect(loadPromptCatalog()).toHaveLength(2);
    expect(loadFreeServices()).toHaveLength(3);
    expect(searchPromptCatalog('linux terminal')[0].entry.title).toBe('Act as a Linux Terminal');
    expect(searchFreeServices('static hosting')[0].entry.name).toBe('Netlify');
  });

  it('indexes public-apis JSON content automatically', () => {
    const n = indexCatalogText(
      'public-apis',
      JSON.stringify([{ API: 'Currency', Description: 'Rates', Auth: 'No', HTTPS: true, CORS: 'Yes', Link: 'https://currency.example' }]),
    );
    expect(n).toBe(1);
    expect(loadApiCatalog()[0].name).toBe('Currency');
  });

  it('indexes a catalog from its registered repo via raw URLs and explains when missing', async () => {
    await expect(indexCatalogFromRepo('public-apis')).rejects.toThrow(/No indexed public-apis repository/);

    localStorage.setItem(
      REPO_REGISTRY_KEY,
      JSON.stringify([
        {
          name: 'akashtyagi534-tech/public-apis',
          repo_url: 'https://github.com/akashtyagi534-tech/public-apis',
          raw_base_url: 'https://raw.githubusercontent.com/akashtyagi534-tech/public-apis/master',
          purpose: 'free apis',
          tags: ['api'],
          last_indexed: '2026-12-24T00:00:00Z',
          default_branch: 'master',
        },
      ]),
    );
    expect(findCatalogRepo('public-apis')?.name).toBe('akashtyagi534-tech/public-apis');

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api-list.json')) return jsonRes({ message: 'Not Found' }, 404);
      if (url.endsWith('/README.md')) return new Response(APIS_MD, { status: 200 });
      return new Response('', { status: 404 });
    });
    const res = await indexCatalogFromRepo('public-apis', {
      deps: { fetchImpl: fetchImpl as unknown as typeof fetch, getToken: async () => 'tok' },
    });
    expect(res).toMatchObject({ kind: 'public-apis', repo: 'akashtyagi534-tech/public-apis', file: 'README.md', count: 4 });
    expect(loadApiCatalog()).toHaveLength(4);
  });
});

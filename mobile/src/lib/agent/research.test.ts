import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecureKeys } from '../secure-keys';
import { SEARCH_SECRET_KEY, setSearchEndpoint } from '../jarvis-settings';
import type { ResearchReport } from './research';

const mocks = vi.hoisted(() => ({ askWithMemory: vi.fn() }));
vi.mock('../orchestrator', () => ({ askWithMemory: mocks.askWithMemory }));

import {
  createUpgradePr,
  createUpgradeReleaseDraft,
  githubSearch,
  reportMarkdown,
  researchUpgrades,
  webSearch,
} from './research';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(k: string): string | null {
    return this.store.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.store.set(k, v);
  }
  removeItem(k: string): void {
    this.store.delete(k);
  }
  clear(): void {
    this.store.clear();
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  mocks.askWithMemory.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const json = (data: unknown, ok = true, status = ok ? 200 : 400) => ({
  ok,
  status,
  json: async () => data,
  text: async () => JSON.stringify(data),
});

const report: ResearchReport = {
  topic: 'accessibility automation',
  findings: [{ title: 'repo-one (★12)', url: 'https://github.com/x/y', summary: 'does automation' }],
  hindi: '1) Kya mila: accessibility automation ke naye patterns.',
  at: 1_766_000_000_000,
};

describe('reportMarkdown', () => {
  it('renders the topic, date, report body and linked sources', () => {
    const md = reportMarkdown(report);
    expect(md).toContain('# Upgrade research: accessibility automation');
    expect(md).toContain(new Date(report.at).toISOString());
    expect(md).toContain(report.hindi);
    expect(md).toContain('- [repo-one (★12)](https://github.com/x/y) - does automation');
  });

  it('says (none found) when there are no sources', () => {
    expect(reportMarkdown({ ...report, findings: [] })).toContain('- (none found)');
  });
});

describe('githubSearch', () => {
  it('maps repositories to findings', async () => {
    let seenUrl = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seenUrl = url;
        return json({
          items: [
            { full_name: 'a/b', html_url: 'https://github.com/a/b', description: 'first', stargazers_count: 5 },
            { full_name: 'no-url' },
          ],
        });
      }),
    );
    const out = await githubSearch('voice agent', 3);
    expect(seenUrl).toContain('api.github.com/search/repositories?q=voice%20agent%20android%20automation');
    expect(out).toEqual([{ title: 'a/b (★5)', url: 'https://github.com/a/b', summary: 'first' }]);
  });

  it('returns an empty list when GitHub fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, false, 403)));
    expect(await githubSearch('x')).toEqual([]);
  });
});

describe('webSearch', () => {
  it('uses the configured search endpoint with the Keystore-stored key', async () => {
    setSearchEndpoint('https://search.example/api');
    await SecureKeys.set({ key: SEARCH_SECRET_KEY, value: 'sk-search' });
    const calls: Array<{ url: string; init: { method: string; headers: Record<string, string>; body: string } }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
        calls.push({ url, init });
        return json({ results: [{ title: 'T', url: 'https://u', snippet: 'S' }, { title: 'U', url: 'https://v', content: 'C' }] });
      }),
    );
    const out = await webSearch('best phone');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://search.example/api');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers.Authorization).toBe('Bearer sk-search');
    expect(JSON.parse(calls[0].init.body)).toEqual({ query: 'best phone' });
    expect(out).toEqual([
      { title: 'T', url: 'https://u', summary: 'S' },
      { title: 'U', url: 'https://v', summary: 'C' },
    ]);
  });

  it('falls back to DuckDuckGo when the endpoint fails or returns nothing useful', async () => {
    setSearchEndpoint('https://search.example/api');
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        if (url.startsWith('https://search.example')) return json({}, false, 500);
        return json({
          Heading: 'Kubernetes',
          AbstractText: 'Container orchestrator',
          AbstractURL: 'https://kubernetes.io',
          RelatedTopics: [{ FirstURL: 'https://a', Text: 'Topic A' }, { Text: 'no url' }],
        });
      }),
    );
    const out = await webSearch('kubernetes');
    expect(urls[0]).toBe('https://search.example/api');
    expect(urls[1]).toContain('api.duckduckgo.com');
    expect(out).toEqual([
      { title: 'Kubernetes', url: 'https://kubernetes.io', summary: 'Container orchestrator' },
      { title: 'Topic A', url: 'https://a', summary: 'Topic A' },
    ]);
  });

  it('returns an empty list instead of throwing when search fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    expect(await webSearch('anything')).toEqual([]);
  });
});

describe('researchUpgrades', () => {
  it('gathers GitHub + web findings and asks the AI for a Hindi report grounded in them', async () => {
    mocks.askWithMemory.mockResolvedValue('Upgrade Report: do X');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('api.github.com/search')) {
          return json({
            items: [{ full_name: 'x/y', html_url: 'https://github.com/x/y', description: 'repo desc', stargazers_count: 9 }],
          });
        }
        return json({ Heading: 'Web result', AbstractText: 'web desc', AbstractURL: 'https://web.example' });
      }),
    );
    const r = await researchUpgrades('  voice commands  ');
    expect(r.topic).toBe('voice commands');
    expect(r.hindi).toBe('Upgrade Report: do X');
    expect(r.findings.map((f) => f.url)).toEqual(['https://github.com/x/y', 'https://web.example']);
    expect(mocks.askWithMemory).toHaveBeenCalledTimes(1);
    const [prompt, opts] = mocks.askWithMemory.mock.calls[0];
    expect(prompt).toContain('x/y (★9)');
    expect(prompt).toContain('web desc');
    expect(prompt).toMatch(/Upgrade Report/);
    expect(opts.system).toMatch(/Never invent sources/);
  });

  it('says clearly when no live results were found', async () => {
    mocks.askWithMemory.mockResolvedValue('Koi live result nahi mila.');
    vi.stubGlobal('fetch', vi.fn(async () => json({ items: [] })));
    const r = await researchUpgrades('');
    expect(r.topic).toBe('android automation accessibility AI agent');
    expect(r.findings).toEqual([]);
    expect(mocks.askWithMemory.mock.calls[0][0]).toContain('(koi live result nahi mila)');
  });
});

describe('createUpgradePr', () => {
  it('creates a branch, commit and DRAFT pull request only (never merges)', async () => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
        const method = init?.method ?? 'GET';
        calls.push({ url, method, body: init?.body ? JSON.parse(init.body) : null });
        if (url.endsWith('/git/ref/heads/main')) return json({ object: { sha: 'base-sha' } });
        if (url.endsWith('/git/blobs')) return json({ sha: 'blob-sha' });
        if (url.endsWith('/git/trees')) return json({ sha: 'tree-sha' });
        if (url.endsWith('/git/commits')) return json({ sha: 'commit-sha' });
        if (url.endsWith('/git/refs')) return json({ ref: 'refs/heads/upgrade-report-1766000000' });
        if (url.endsWith('/pulls')) return json({ html_url: 'https://github.com/o/r/pull/7' });
        return json({}, false, 404);
      }),
    );

    const url = await createUpgradePr(report, { repo: 'o/r', token: 'ghp_test', base: 'main' });
    expect(url).toBe('https://github.com/o/r/pull/7');

    const methods = calls.map((c) => `${c.method} ${c.url.replace('https://api.github.com/repos/o/r', '')}`);
    expect(methods).toEqual([
      'GET /git/ref/heads/main',
      'POST /git/blobs',
      'POST /git/trees',
      'POST /git/commits',
      'POST /git/refs',
      'POST /pulls',
    ]);
    expect(methods.some((m) => m.includes('/merge'))).toBe(false);

    const treeBody = calls[2].body as { base_tree: string; tree: Array<{ path: string }> };
    expect(treeBody.base_tree).toBe('base-sha');
    expect(treeBody.tree[0].path).toBe(
      `docs/upgrade-reports/${new Date(report.at).toISOString().slice(0, 10)}-1766000000.md`,
    );

    const prBody = calls[5].body as { draft: boolean; head: string; base: string; title: string; body: string };
    expect(prBody.draft).toBe(true);
    expect(prBody.head).toBe('upgrade-report-1766000000');
    expect(prBody.base).toBe('main');
    expect(prBody.title).toBe('Upgrade research: accessibility automation');
    expect(prBody.body).toContain(report.hindi);
    expect(prBody.body).toMatch(/Nothing is auto-merged/);
  });

  it('rejects a malformed repo and a missing base branch', async () => {
    await expect(createUpgradePr(report, { repo: 'bad', token: 't' })).rejects.toThrow(/owner\/name/);
    vi.stubGlobal('fetch', vi.fn(async () => json({}, false, 404)));
    await expect(createUpgradePr(report, { repo: 'o/r', token: 't', base: 'nope' })).rejects.toThrow(/Branch nope nahi mili/);
  });
});

describe('createUpgradeReleaseDraft', () => {
  it('creates only a draft prerelease', async () => {
    let body: Record<string, unknown> | null = null;
    let auth = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { headers: Record<string, string>; body: string }) => {
        body = JSON.parse(init.body);
        auth = init.headers.Authorization;
        return json({ html_url: 'https://github.com/o/r/releases/tag/upgrade-draft-1766000000' });
      }),
    );
    const url = await createUpgradeReleaseDraft(report, { repo: 'o/r', token: 'ghp_test' });
    expect(url).toContain('/releases/tag/upgrade-draft-1766000000');
    expect(auth).toBe('Bearer ghp_test');
    expect(body).toMatchObject({
      tag_name: 'upgrade-draft-1766000000',
      target_commitish: 'main',
      draft: true,
      prerelease: true,
    });
    expect((body as unknown as { body: string }).body).toContain(report.hindi);
  });
});

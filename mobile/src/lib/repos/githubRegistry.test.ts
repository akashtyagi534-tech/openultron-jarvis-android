import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REPO_REGISTRY_KEY,
  clearRepoRegistry,
  deriveRepoTags,
  extractReadmePurpose,
  fetchRepoRawFile,
  findRepoEntry,
  getGitHubToken,
  githubHeaders,
  ingestGitHubRepo,
  loadRepoRegistry,
  parseGitHubRepoUrl,
  removeRepoFromRegistry,
  searchRepoRegistry,
  writeRepoFile,
  type RepoRegistryEntry,
} from './githubRegistry';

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

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function textRes(body: string, status = 200): Response {
  return new Response(body, { status });
}

const REPO_META = {
  description: 'A curated list of free APIs',
  default_branch: 'master',
  topics: ['api', 'public-apis'],
  language: 'Markdown',
  stargazers_count: 1234,
  private: false,
  html_url: 'https://github.com/acme/public-apis',
};

const nodeEnv = (): Record<string, string | undefined> => {
  const proc = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env ?? {};
};

let savedEnv: string | undefined;

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  clearRepoRegistry();
  const env = nodeEnv();
  savedEnv = env.GITHUB_TOKEN;
  delete env.GITHUB_TOKEN;
});

afterEach(() => {
  vi.unstubAllGlobals();
  const env = nodeEnv();
  if (savedEnv === undefined) delete env.GITHUB_TOKEN;
  else env.GITHUB_TOKEN = savedEnv;
});

describe('GitHub repo URL parsing + token access', () => {
  it('parses https, ssh, bare slug and rejects non-GitHub hosts', () => {
    expect(parseGitHubRepoUrl('https://github.com/akashtyagi534-tech/public-apis')).toEqual({
      owner: 'akashtyagi534-tech',
      repo: 'public-apis',
      slug: 'akashtyagi534-tech/public-apis',
    });
    expect(parseGitHubRepoUrl('https://github.com/owner/repo.git/')?.slug).toBe('owner/repo');
    expect(parseGitHubRepoUrl('git@github.com:owner/repo.git')?.slug).toBe('owner/repo');
    expect(parseGitHubRepoUrl('owner/repo')?.slug).toBe('owner/repo');
    expect(parseGitHubRepoUrl('https://gitlab.com/owner/repo')).toBeNull();
    expect(parseGitHubRepoUrl('')).toBeNull();
  });

  it('reads GITHUB_TOKEN env first, then SecureKeys fallback, never embeds the token in headers except Authorization', async () => {
    nodeEnv().GITHUB_TOKEN = 'env-secret-token';
    expect(await getGitHubToken()).toBe('env-secret-token');
    delete nodeEnv().GITHUB_TOKEN;

    localStorage.setItem('ultron.secure.github.token', 'keystore-token');
    expect(await getGitHubToken()).toBe('keystore-token');

    const headers = githubHeaders('tok', 'application/vnd.github.raw');
    expect(headers.Authorization).toBe('Bearer tok');
    expect(headers.Accept).toBe('application/vnd.github.raw');
    expect(githubHeaders(null).Authorization).toBeUndefined();
  });
});

describe('README + tag extraction', () => {
  it('extracts the first meaningful paragraph and skips badges/headings', () => {
    const md = '# Title\n\n[![Build](https://x/badge.svg)](https://x)\n\nA **great** tool for [developers](https://x) to test APIs.\n\n## Install\n\nmore';
    expect(extractReadmePurpose(md)).toBe('A **great** tool for developers to test APIs.');
    expect(extractReadmePurpose('', 'fallback description')).toBe('fallback description');
  });

  it('derives tags from topics, language and keywords', () => {
    const tags = deriveRepoTags({
      name: 'owner/public-apis',
      description: 'Free API collection',
      language: 'Python',
      topics: ['Awesome'],
      readme: 'A list of AI agents and Android automation tools',
    });
    expect(tags).toContain('awesome');
    expect(tags).toContain('python');
    expect(tags).toContain('api');
    expect(tags).toContain('ai');
    expect(tags).toContain('android');
  });
});

describe('zero-bloat ingestion', () => {
  it('fetches only metadata + README + top-level contents with Bearer auth and stores the entry', async () => {
    const calls: Array<{ url: string; method: string; auth?: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method: init?.method ?? 'GET', auth: headers.Authorization });
      if (url === 'https://api.github.com/repos/acme/public-apis') return jsonRes(REPO_META);
      if (url === 'https://api.github.com/repos/acme/public-apis/readme') {
        return textRes('# Public APIs\n\nA curated list of free APIs for developers.\n\n## Categories\n\n### Animals\n');
      }
      if (url === 'https://api.github.com/repos/acme/public-apis/contents') {
        return jsonRes([
          { name: 'README.md', type: 'file' },
          { name: 'scripts', type: 'dir' },
        ]);
      }
      return jsonRes({}, 404);
    });

    const entry = await ingestGitHubRepo('https://github.com/acme/public-apis', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getToken: async () => 'secret-token',
      now: () => Date.parse('2026-12-24T00:00:00Z'),
    });

    expect(entry.name).toBe('acme/public-apis');
    expect(entry.repo_url).toBe('https://github.com/acme/public-apis');
    expect(entry.raw_base_url).toBe('https://raw.githubusercontent.com/acme/public-apis/master');
    expect(entry.purpose).toContain('A curated list of free APIs');
    expect(entry.tags).toContain('api');
    expect(entry.tags).toContain('free');
    expect(entry.private).toBe(false);
    expect(entry.top_level).toEqual(['README.md', 'scripts/']);
    expect(entry.key_items).toContain('Categories');
    expect(entry.last_indexed).toBe('2026-12-24T00:00:00.000Z');

    // Zero clone: only API metadata/readme/contents endpoints were hit.
    expect(calls.every((c) => c.url.startsWith('https://api.github.com/repos/acme/public-apis'))).toBe(true);
    expect(calls.some((c) => c.url.includes('/git/clone') || c.url.endsWith('.git'))).toBe(false);
    expect(calls.every((c) => c.auth === 'Bearer secret-token')).toBe(true);

    expect(loadRepoRegistry()).toHaveLength(1);
    expect(findRepoEntry('acme/public-apis')?.name).toBe('acme/public-apis');
    expect(JSON.parse(localStorage.getItem(REPO_REGISTRY_KEY) || '[]')).toHaveLength(1);
  });

  it('falls back to raw README when the API is unavailable, without leaking the token', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/')) return jsonRes({ message: 'Not Found' }, 404);
      if (url === 'https://raw.githubusercontent.com/acme/private-repo/main/README.md') {
        return textRes('# Private Repo\n\nInternal prompts and tools for the team.');
      }
      return textRes('nope', 404);
    });
    const entry = await ingestGitHubRepo('acme/private-repo', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getToken: async () => 'super-secret-xyz',
    });
    expect(entry.default_branch).toBe('main');
    expect(entry.purpose).toContain('Internal prompts');
    expect(entry.tags).toContain('prompts');
    expect(entry.top_level).toEqual([]);
  });

  it('reports an honest error without exposing the token when both API and raw fail', async () => {
    const fetchImpl = vi.fn(async () => jsonRes({ message: 'Not Found' }, 404));
    await expect(
      ingestGitHubRepo('acme/missing', {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        getToken: async () => 'super-secret-xyz',
      }),
    ).rejects.toThrow(/not found \(404\)/i);
    try {
      await ingestGitHubRepo('acme/missing', {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        getToken: async () => 'super-secret-xyz',
      });
    } catch (e) {
      expect(String(e)).not.toContain('super-secret-xyz');
    }
  });

  it('rejects invalid repo URLs', async () => {
    await expect(ingestGitHubRepo('https://gitlab.com/a/b')).rejects.toThrow(/Invalid GitHub repository URL/);
  });
});

describe('registry search, raw fetch and write confirmation guard', () => {
  const entry: RepoRegistryEntry = {
    name: 'acme/public-apis',
    repo_url: 'https://github.com/acme/public-apis',
    raw_base_url: 'https://raw.githubusercontent.com/acme/public-apis/master',
    purpose: 'A curated list of free APIs for developers',
    tags: ['api', 'free'],
    last_indexed: '2026-12-24T00:00:00Z',
    default_branch: 'master',
    key_items: ['Weather', 'Finance'],
  };

  it('searches registry entries by name, tags and purpose', () => {
    localStorage.setItem(REPO_REGISTRY_KEY, JSON.stringify([entry]));
    expect(searchRepoRegistry('free api')[0].entry.name).toBe('acme/public-apis');
    expect(searchRepoRegistry('unrelated quantum gardening')).toEqual([]);
  });

  it('fetches raw files with encoded paths and rejects traversal', async () => {
    const fetchImpl = vi.fn(async () => textRes('file-content'));
    const text = await fetchRepoRawFile(entry, 'docs/my file.md', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      getToken: async () => 'tok',
    });
    expect(text).toBe('file-content');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://raw.githubusercontent.com/acme/public-apis/master/docs/my%20file.md');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    await expect(fetchRepoRawFile(entry, '../secret', { fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toThrow(/Invalid/);
  });

  it('blocks writes without explicit confirmation and performs them only with confirmed=true', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'PUT') return jsonRes({ commit: { sha: 'abc123' } });
      if (url.includes('/contents/notes.md')) return jsonRes({ sha: 'oldsha' });
      return jsonRes({}, 404);
    });
    const deps = { fetchImpl: fetchImpl as unknown as typeof fetch, getToken: async () => 'write-token' };

    await expect(writeRepoFile(entry, 'notes.md', 'hello', { message: 'add', confirmed: false, deps })).rejects.toThrow(
      /explicit user confirmation/,
    );
    expect(fetchImpl).not.toHaveBeenCalled();

    const res = await writeRepoFile(entry, 'notes.md', 'hello', { message: 'add notes', confirmed: true, deps });
    expect(res.commitSha).toBe('abc123');
    const putCall = fetchImpl.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PUT');
    expect(putCall).toBeTruthy();
    const body = JSON.parse(String((putCall![1] as RequestInit).body));
    expect(body.sha).toBe('oldsha');
    expect(body.branch).toBe('master');
    expect(atob(body.content)).toBe('hello');

    await expect(
      writeRepoFile(entry, 'notes.md', 'x', { message: 'm', confirmed: true, deps: { fetchImpl: deps.fetchImpl, getToken: async () => null } }),
    ).rejects.toThrow(/token required/i);
  });

  it('removes entries from the registry', () => {
    localStorage.setItem(REPO_REGISTRY_KEY, JSON.stringify([entry]));
    removeRepoFromRegistry('acme/public-apis');
    expect(loadRepoRegistry()).toEqual([]);
  });
});

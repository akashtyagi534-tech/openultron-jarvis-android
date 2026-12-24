/**
 * JARVIS ULTRA v3.0 — Dynamic GitHub Repo Registry (zero-bloat ingestion).
 *
 * - Reads the GitHub token from the local secure variable `GITHUB_TOKEN`
 *   (process env when available) or the Keystore-backed `github.token` entry
 *   saved in Settings. The token is never logged or embedded in any error.
 * - Uses `Authorization: Bearer <token>` for API + raw requests so public and
 *   private forked repos under the user's account can be indexed within limits.
 * - Ingests only README + top-level tree via the GitHub API / raw URLs — never
 *   clones a repo.
 * - Stores lightweight entries in a local registry (`repo_registry.json`
 *   equivalent persisted in localStorage on the device).
 * - Default is READ-ONLY. Committing/writing files requires `confirmed: true`
 *   from an explicit user confirmation flow.
 */
import { SecureKeys } from '../secure-keys';
import { GITHUB_TOKEN_KEY } from '../jarvis-settings';

export const REPO_REGISTRY_KEY = 'jarvis.repo_registry.v1';
export const REPO_REGISTRY_EVENT = 'jarvis:repo-registry';
export const GITHUB_API = 'https://api.github.com';
export const RAW_GITHUB = 'https://raw.githubusercontent.com';

export type RepoRegistryEntry = {
  name: string;
  repo_url: string;
  raw_base_url: string;
  purpose: string;
  tags: string[];
  last_indexed: string;
  default_branch: string;
  description?: string;
  language?: string | null;
  stars?: number;
  private?: boolean;
  top_level?: string[];
  key_items?: string[];
  readme_chars?: number;
};

export type ParsedRepoRef = { owner: string; repo: string; slug: string };

export type GitHubRegistryDeps = {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  now?: () => number;
};

const TAG_KEYWORDS: Array<[string, RegExp]> = [
  ['api', /\bapis?\b/i],
  ['prompts', /\bprompts?\b/i],
  ['tools', /\btools?\b/i],
  ['awesome', /\bawesome\b/i],
  ['free', /\bfree\b/i],
  ['ai', /\b(ai|llm|gpt|gemini|agent|agents)\b/i],
  ['android', /\bandroid\b/i],
  ['automation', /\bautomat(e|ion|ed)\b/i],
  ['social', /\b(social|instagram|youtube|telegram|whatsapp)\b/i],
  ['video', /\bvideo|reel/i],
  ['security', /\bsecurity|auth/i],
  ['ecommerce', /\b(ecommerce|e-commerce|shop|product)\b/i],
  ['learning', /\b(tutorial|course|learn|education)\b/i],
];

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function emit(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(REPO_REGISTRY_EVENT));
    }
  } catch {
    /* ignore */
  }
}

/** Parse a GitHub URL or `owner/repo` slug. Rejects non-GitHub hosts. */
export function parseGitHubRepoUrl(raw: string): ParsedRepoRef | null {
  const text = (raw || '').trim();
  if (!text) return null;
  const ssh = text.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  if (ssh) {
    const repo = ssh[2].replace(/\.git$/i, '');
    return { owner: ssh[1], repo, slug: `${ssh[1]}/${repo}` };
  }
  const withHost = text.match(/^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (withHost) {
    const repo = withHost[2].replace(/\.git$/i, '');
    return { owner: withHost[1], repo, slug: `${withHost[1]}/${repo}` };
  }
  if (/^[\w.-]+\/[\w.-]+$/.test(text)) {
    const [owner, repoPart] = text.split('/');
    const repo = repoPart.replace(/\.git$/i, '');
    if (owner && repo) return { owner, repo, slug: `${owner}/${repo}` };
  }
  return null;
}

function envToken(): string | null {
  try {
    const proc = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process;
    const t = proc?.env?.GITHUB_TOKEN;
    return t && t.trim() ? t.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Read the GitHub token from the local secure variable `GITHUB_TOKEN` first,
 * then from the Keystore-backed `github.token` entry. Never logged.
 */
export async function getGitHubToken(): Promise<string | null> {
  const fromEnv = envToken();
  if (fromEnv) return fromEnv;
  try {
    const res = await SecureKeys.get({ key: GITHUB_TOKEN_KEY });
    const value = res?.value?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

/** Auth + API headers. Token is only placed in the Authorization header. */
export function githubHeaders(token: string | null, accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token && token.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  return headers;
}

function scrubToken(message: string, token: string | null): string {
  if (!token) return message;
  return message.split(token).join('[redacted]');
}

function describeHttpError(status: number, slug: string): string {
  if (status === 401) return `GitHub authentication failed for ${slug} (401). Check your GITHUB_TOKEN.`;
  if (status === 403) return `GitHub denied access to ${slug} (403). Token scopes/rate limit may be insufficient.`;
  if (status === 404) return `Repository ${slug} not found (404). It may be private and the token lacks access.`;
  return `GitHub request for ${slug} failed with HTTP ${status}.`;
}

async function readText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}

/** First meaningful paragraph of a README (skips badges, images, HTML, headings). */
export function extractReadmePurpose(readme: string, fallback = ''): string {
  const lines = (readme || '').split(/\r?\n/);
  const paragraph: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (paragraph.length) break;
      continue;
    }
    if (/^#{1,6}\s/.test(line)) {
      if (paragraph.length) break;
      continue;
    }
    if (/^\[!\[|^!\[|<|^\[!\[|^\|/.test(line) || /^---+$/.test(line)) continue;
    if (/^\[!\[/.test(line)) continue;
    if (/^>/.test(line) && !paragraph.length) continue;
    paragraph.push(line.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim());
    if (paragraph.join(' ').length > 240) break;
  }
  const text = paragraph.join(' ').replace(/\s+/g, ' ').trim();
  const chosen = text || fallback || '';
  return chosen.length > 280 ? `${chosen.slice(0, 277)}…` : chosen;
}

export function deriveRepoTags(input: {
  name: string;
  description?: string;
  language?: string | null;
  topics?: string[];
  readme?: string;
  topLevel?: string[];
}): string[] {
  const tags = new Set<string>();
  for (const t of input.topics ?? []) {
    const clean = String(t).trim().toLowerCase();
    if (clean) tags.add(clean);
  }
  if (input.language) tags.add(String(input.language).toLowerCase());
  const haystack = `${input.name} ${input.description ?? ''} ${(input.topLevel ?? []).join(' ')} ${(input.readme ?? '').slice(0, 4000)}`;
  for (const [tag, re] of TAG_KEYWORDS) {
    if (re.test(haystack)) tags.add(tag);
  }
  return Array.from(tags).slice(0, 12);
}

/** Extract README section headings (useful for prompts/tools/endpoints overview). */
export function extractHeadings(readme: string, limit = 12): string[] {
  const headings: string[] = [];
  for (const line of (readme || '').split(/\r?\n/)) {
    const m = line.match(/^#{2,3}\s+(.+?)\s*#*\s*$/);
    if (m) {
      const h = m[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
      if (h && h.length <= 80) headings.push(h);
    }
    if (headings.length >= limit) break;
  }
  return headings;
}

function upsertEntry(entry: RepoRegistryEntry): RepoRegistryEntry[] {
  const list = loadRepoRegistry().filter((e) => e.name.toLowerCase() !== entry.name.toLowerCase());
  const next = [entry, ...list].slice(0, 100);
  const st = storage();
  if (st) {
    try {
      st.setItem(REPO_REGISTRY_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }
  emit();
  return next;
}

export function loadRepoRegistry(): RepoRegistryEntry[] {
  const st = storage();
  if (!st) return [];
  try {
    const raw = JSON.parse(st.getItem(REPO_REGISTRY_KEY) || '[]');
    return Array.isArray(raw) ? (raw as RepoRegistryEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveRepoRegistry(entries: RepoRegistryEntry[]): void {
  const st = storage();
  if (st) {
    try {
      st.setItem(REPO_REGISTRY_KEY, JSON.stringify(entries.slice(0, 100)));
    } catch {
      /* ignore */
    }
  }
  emit();
}

export function removeRepoFromRegistry(name: string): RepoRegistryEntry[] {
  const next = loadRepoRegistry().filter((e) => e.name.toLowerCase() !== name.toLowerCase());
  saveRepoRegistry(next);
  return next;
}

export function clearRepoRegistry(): void {
  const st = storage();
  if (st) {
    try {
      st.removeItem(REPO_REGISTRY_KEY);
    } catch {
      /* ignore */
    }
  }
  emit();
}

export function findRepoEntry(nameOrUrl: string): RepoRegistryEntry | null {
  const parsed = parseGitHubRepoUrl(nameOrUrl);
  const slug = parsed?.slug ?? nameOrUrl.trim().toLowerCase();
  return (
    loadRepoRegistry().find(
      (e) => e.name.toLowerCase() === slug.toLowerCase() || e.repo_url.toLowerCase() === nameOrUrl.trim().toLowerCase(),
    ) ?? null
  );
}

/**
 * Ingest a repository by URL without cloning: metadata + README + top-level
 * directory listing, then store a lightweight registry entry.
 */
export async function ingestGitHubRepo(url: string, deps: GitHubRegistryDeps = {}): Promise<RepoRegistryEntry> {
  const parsed = parseGitHubRepoUrl(url);
  if (!parsed) throw new Error('Invalid GitHub repository URL. Use https://github.com/owner/repo or owner/repo.');
  const { owner, repo, slug } = parsed;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const token = deps.getToken ? await deps.getToken() : await getGitHubToken();
  const now = deps.now ? deps.now() : Date.now();
  const apiRepo = `${GITHUB_API}/repos/${owner}/${repo}`;

  type RepoMeta = {
    description?: string | null;
    default_branch?: string;
    topics?: string[];
    language?: string | null;
    stargazers_count?: number;
    private?: boolean;
    html_url?: string;
  };
  let meta: RepoMeta | null = null;
  let apiErrorStatus = 0;

  try {
    const res = await fetchImpl(apiRepo, { headers: githubHeaders(token) });
    if (res.ok) {
      meta = (await res.json()) as RepoMeta;
    } else {
      apiErrorStatus = res.status;
    }
  } catch (e) {
    throw new Error(scrubToken(`GitHub API request failed: ${e instanceof Error ? e.message : String(e)}`, token));
  }

  const branch = meta?.default_branch || 'main';
  const rawBase = `${RAW_GITHUB}/${owner}/${repo}/${encodeURIComponent(branch)}`;

  // README via API raw media type; fall back to raw.githubusercontent.com.
  let readme = '';
  if (meta) {
    try {
      const readmeRes = await fetchImpl(`${apiRepo}/readme`, { headers: githubHeaders(token, 'application/vnd.github.raw') });
      if (readmeRes.ok) readme = await readText(readmeRes);
    } catch {
      /* fall through to raw URL */
    }
  }
  if (!readme) {
    for (const candidate of ['README.md', 'readme.md', 'README.rst']) {
      try {
        const rawRes = await fetchImpl(`${rawBase}/${candidate}`, { headers: githubHeaders(token, '*/*') });
        if (rawRes.ok) {
          readme = await readText(rawRes);
          if (readme) break;
        }
      } catch {
        /* try next candidate */
      }
    }
  }

  if (!meta && !readme) {
    throw new Error(
      scrubToken(
        apiErrorStatus
          ? describeHttpError(apiErrorStatus, slug)
          : `Could not fetch repository ${slug} via GitHub API or raw URL.`,
        token,
      ),
    );
  }

  // Top-level directory structure (API only; raw URLs cannot list directories).
  let topLevel: string[] = [];
  if (meta) {
    try {
      const treeRes = await fetchImpl(`${apiRepo}/contents`, { headers: githubHeaders(token) });
      if (treeRes.ok) {
        const arr = (await treeRes.json()) as Array<{ name?: string; type?: string }>;
        if (Array.isArray(arr)) {
          topLevel = arr
            .filter((x) => x && typeof x.name === 'string')
            .slice(0, 40)
            .map((x) => (x.type === 'dir' ? `${x.name}/` : String(x.name)));
        }
      }
    } catch {
      /* tree optional */
    }
  }

  const description = meta?.description?.trim() || '';
  const purpose = extractReadmePurpose(readme, description) || description || `${slug} GitHub repository`;
  const tags = deriveRepoTags({
    name: slug,
    description,
    language: meta?.language ?? null,
    topics: meta?.topics ?? [],
    readme,
    topLevel,
  });
  const headings = extractHeadings(readme);
  const keyItems = Array.from(new Set([...headings, ...topLevel.filter((t) => t.endsWith('/'))])).slice(0, 16);

  const entry: RepoRegistryEntry = {
    name: slug,
    repo_url: meta?.html_url || `https://github.com/${slug}`,
    raw_base_url: rawBase,
    purpose,
    tags,
    last_indexed: new Date(now).toISOString(),
    default_branch: branch,
    description: description || undefined,
    language: meta?.language ?? null,
    stars: typeof meta?.stargazers_count === 'number' ? meta.stargazers_count : undefined,
    private: meta?.private ?? undefined,
    top_level: topLevel,
    key_items: keyItems,
    readme_chars: readme.length,
  };
  upsertEntry(entry);
  return entry;
}

/** Fetch a file from an indexed repo via its raw_base_url (read-only). */
export async function fetchRepoRawFile(
  entry: RepoRegistryEntry,
  path: string,
  deps: GitHubRegistryDeps = {},
): Promise<string> {
  const clean = (path || '').replace(/^\/+/, '').trim();
  if (!clean || clean.split('/').some((seg) => seg === '..')) throw new Error('Invalid repository file path.');
  const encoded = clean.split('/').map(encodeURIComponent).join('/');
  const fetchImpl = deps.fetchImpl ?? fetch;
  const token = deps.getToken ? await deps.getToken() : await getGitHubToken();
  const res = await fetchImpl(`${entry.raw_base_url}/${encoded}`, { headers: githubHeaders(token, '*/*') });
  if (!res.ok) throw new Error(`Raw fetch failed for ${entry.name}/${clean} (HTTP ${res.status}).`);
  return readText(res);
}

function bytesToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * Modify a repo file through the GitHub Contents API.
 * Requires `confirmed: true` — callers must obtain explicit user confirmation
 * before invoking this function. Without confirmation it throws and makes no
 * network request.
 */
export async function writeRepoFile(
  entry: RepoRegistryEntry,
  path: string,
  content: string,
  opts: { message: string; confirmed: boolean; branch?: string; deps?: GitHubRegistryDeps },
): Promise<{ path: string; commitSha?: string }> {
  if (opts.confirmed !== true) {
    throw new Error('Write blocked: explicit user confirmation is required before modifying repository files.');
  }
  const clean = (path || '').replace(/^\/+/, '').trim();
  if (!clean || clean.split('/').some((seg) => seg === '..')) throw new Error('Invalid repository file path.');
  const deps = opts.deps ?? {};
  const fetchImpl = deps.fetchImpl ?? fetch;
  const token = deps.getToken ? await deps.getToken() : await getGitHubToken();
  if (!token) throw new Error('GitHub token required for repository writes (GITHUB_TOKEN or Settings GitHub token).');
  const branch = opts.branch || entry.default_branch || 'main';
  const contentsUrl = `${GITHUB_API}/repos/${entry.name}/contents/${clean.split('/').map(encodeURIComponent).join('/')}`;

  let sha: string | undefined;
  try {
    const existing = await fetchImpl(`${contentsUrl}?ref=${encodeURIComponent(branch)}`, { headers: githubHeaders(token) });
    if (existing.ok) {
      const j = (await existing.json()) as { sha?: string };
      sha = j.sha;
    }
  } catch {
    /* new file */
  }

  const res = await fetchImpl(contentsUrl, {
    method: 'PUT',
    headers: { ...githubHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: opts.message || 'Update via JARVIS ULTRA',
      content: bytesToBase64(content),
      branch,
      ...(sha ? { sha } : {}),
    }),
  });
  if (!res.ok) {
    const body = await readText(res);
    throw new Error(scrubToken(`GitHub write failed (HTTP ${res.status}): ${body.slice(0, 200)}`, token));
  }
  const out = (await res.json()) as { commit?: { sha?: string } };
  return { path: clean, commitSha: out.commit?.sha };
}

function tokenize(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s/_-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1);
}

export type RepoSearchHit = { entry: RepoRegistryEntry; score: number };

/** Keyword search over the local registry (name/tags/purpose/key items). */
export function searchRepoRegistry(query: string, entries?: RepoRegistryEntry[]): RepoSearchHit[] {
  const list = entries ?? loadRepoRegistry();
  const terms = tokenize(query);
  if (!terms.length) return [];
  const hits: RepoSearchHit[] = [];
  for (const entry of list) {
    const hay = tokenize(`${entry.name} ${entry.tags.join(' ')} ${entry.purpose} ${(entry.key_items ?? []).join(' ')}`);
    const nameTokens = tokenize(entry.name);
    let score = 0;
    for (const term of terms) {
      if (nameTokens.some((t) => t.includes(term))) score += 4;
      else if (hay.some((t) => t.includes(term))) score += 2;
      if (hay.some((t) => t === term)) score += 1;
    }
    // Require at least one meaningful token hit.
    if (score > 0) hits.push({ entry, score });
  }
  return hits.sort((a, b) => b.score - a.score);
}

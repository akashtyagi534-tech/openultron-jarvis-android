/**
 * JARVIS ULTRA v3.0 — Local catalog store for Tier 1 resolution.
 *
 * Catalogs are parsed from indexed repository sources (public-apis,
 * awesome-chatgpt-prompts, free-for-dev) and stored locally. Search is done
 * from the local index first; raw file pulls only happen during indexing or
 * when a Tier 1 hit needs additional detail.
 */
import {
  loadRepoRegistry,
  fetchRepoRawFile,
  type GitHubRegistryDeps,
  type RepoRegistryEntry,
} from './githubRegistry';
import {
  parseAwesomePromptsMarkdown,
  parseFreeForDevMarkdown,
  parsePublicApisJson,
  parsePublicApisMarkdown,
  type ApiCatalogEntry,
  type FreeServiceEntry,
  type PromptCatalogEntry,
} from './catalogParsers';

export type CatalogKind = 'public-apis' | 'awesome-prompts' | 'free-for-dev';

export type CatalogData = {
  apis: ApiCatalogEntry[];
  prompts: PromptCatalogEntry[];
  services: FreeServiceEntry[];
  updatedAt: { apis: number; prompts: number; services: number };
};

export const API_CATALOG_KEY = 'jarvis.api_catalog.v1';
export const PROMPT_CATALOG_KEY = 'jarvis.prompt_catalog.v1';
export const FREE_SERVICES_KEY = 'jarvis.free_services.v1';

const MAX_APIS = 2000;
const MAX_PROMPTS = 600;
const MAX_SERVICES = 1200;

const REPO_NAME_HINTS: Record<CatalogKind, string[]> = {
  'public-apis': ['public-apis'],
  'awesome-prompts': ['awesome-chatgpt-prompts', 'chatgpt-prompts'],
  'free-for-dev': ['free-for-dev'],
};

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readArray<T>(key: string): T[] {
  const st = storage();
  if (!st) return [];
  try {
    const raw = JSON.parse(st.getItem(key) || '[]');
    return Array.isArray(raw) ? (raw as T[]) : [];
  } catch {
    return [];
  }
}

function writeArray<T>(key: string, items: T[]): void {
  const st = storage();
  if (!st) return;
  try {
    st.setItem(key, JSON.stringify(items));
  } catch {
    /* ignore */
  }
}

export function loadApiCatalog(): ApiCatalogEntry[] {
  return readArray<ApiCatalogEntry>(API_CATALOG_KEY).slice(0, MAX_APIS);
}

export function loadPromptCatalog(): PromptCatalogEntry[] {
  return readArray<PromptCatalogEntry>(PROMPT_CATALOG_KEY).slice(0, MAX_PROMPTS);
}

export function loadFreeServices(): FreeServiceEntry[] {
  return readArray<FreeServiceEntry>(FREE_SERVICES_KEY).slice(0, MAX_SERVICES);
}

export function loadCatalogData(): CatalogData {
  return {
    apis: loadApiCatalog(),
    prompts: loadPromptCatalog(),
    services: loadFreeServices(),
    updatedAt: { apis: 0, prompts: 0, services: 0 },
  };
}

export function saveApiCatalog(entries: ApiCatalogEntry[]): number {
  const capped = entries.slice(0, MAX_APIS);
  writeArray(API_CATALOG_KEY, capped);
  return capped.length;
}

export function savePromptCatalog(entries: PromptCatalogEntry[]): number {
  const capped = entries.slice(0, MAX_PROMPTS);
  writeArray(PROMPT_CATALOG_KEY, capped);
  return capped.length;
}

export function saveFreeServices(entries: FreeServiceEntry[]): number {
  const capped = entries.slice(0, MAX_SERVICES);
  writeArray(FREE_SERVICES_KEY, capped);
  return capped.length;
}

export function clearCatalogs(): void {
  const st = storage();
  if (!st) return;
  try {
    st.removeItem(API_CATALOG_KEY);
    st.removeItem(PROMPT_CATALOG_KEY);
    st.removeItem(FREE_SERVICES_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Parse catalog text and store the result. For `public-apis` the text may be
 * JSON (`api-list.json`) or markdown tables (README.md); the format is
 * detected automatically.
 */
export function indexCatalogText(kind: CatalogKind, text: string): number {
  const src = text || '';
  if (kind === 'public-apis') {
    const trimmed = src.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = parsePublicApisJson(JSON.parse(trimmed));
        if (parsed.length) return saveApiCatalog(parsed);
      } catch {
        /* fall back to markdown parser */
      }
    }
    return saveApiCatalog(parsePublicApisMarkdown(src));
  }
  if (kind === 'awesome-prompts') return savePromptCatalog(parseAwesomePromptsMarkdown(src));
  return saveFreeServices(parseFreeForDevMarkdown(src));
}

/** Find the indexed/registered repo entry whose name matches the catalog repo. */
export function findCatalogRepo(kind: CatalogKind, entries?: RepoRegistryEntry[]): RepoRegistryEntry | null {
  const list = entries ?? loadRepoRegistry();
  const hints = REPO_NAME_HINTS[kind];
  return (
    list.find((e) => {
      const repo = e.name.split('/')[1]?.toLowerCase() ?? '';
      return hints.some((h) => repo === h || repo.includes(h));
    }) ?? null
  );
}

export type IndexCatalogResult = {
  kind: CatalogKind;
  repo: string;
  file: string;
  count: number;
};

/** Pull the catalog file from its indexed repo raw_base_url and index it. */
export async function indexCatalogFromRepo(
  kind: CatalogKind,
  opts: { repoUrl?: string; deps?: GitHubRegistryDeps } = {},
): Promise<IndexCatalogResult> {
  const deps = opts.deps ?? {};
  let repo = opts.repoUrl ? null : findCatalogRepo(kind);
  if (opts.repoUrl) {
    const all = loadRepoRegistry();
    repo = all.find((e) => e.name.toLowerCase() === opts.repoUrl!.toLowerCase() || e.repo_url.toLowerCase() === opts.repoUrl!.toLowerCase()) ?? null;
  }
  if (!repo) {
    throw new Error(
      `No indexed ${kind} repository found. Ingest the repository URL into the Repo Registry first (read-only).`,
    );
  }

  const candidates: string[] =
    kind === 'public-apis'
      ? ['api-list.json', 'README.md']
      : kind === 'awesome-prompts'
        ? ['README.md', 'prompts.md']
        : ['README.md'];

  let lastError: string = 'No candidate catalog file found.';
  for (const file of candidates) {
    try {
      const text = await fetchRepoRawFile(repo, file, deps);
      if (!text.trim()) continue;
      const count = indexCatalogText(kind, text);
      if (count > 0) return { kind, repo: repo.name, file, count };
      lastError = `${file} was fetched but contained no parseable entries.`;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`Failed to index ${kind} from ${repo.name}: ${lastError}`);
}

function tokenize(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1);
}

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'api', 'free', 'list', 'best', 'find', 'need', 'want']);

function meaningfulTerms(query: string): string[] {
  return Array.from(new Set(tokenize(query).filter((t) => !STOP.has(t))));
}

export type ApiSearchHit = { entry: ApiCatalogEntry; score: number };

/** Search API catalog; prioritises Auth: No + HTTPS: Yes endpoints. */
export function searchApiCatalog(query: string, entries?: ApiCatalogEntry[]): ApiSearchHit[] {
  const list = entries ?? loadApiCatalog();
  const terms = meaningfulTerms(query);
  if (!terms.length) return [];
  const hits: ApiSearchHit[] = [];
  for (const entry of list) {
    const nameTokens = tokenize(entry.name);
    const text = `${entry.name} ${entry.description} ${entry.category}`.toLowerCase();
    const hay = tokenize(text);
    let score = 0;
    for (const term of terms) {
      if (nameTokens.some((t) => t.includes(term))) score += 5;
      else if (hay.some((t) => t.includes(term))) score += 2;
      if (hay.includes(term)) score += 1;
    }
    if (score <= 0) continue;
    if (entry.https) score += 4;
    if (/^no$/i.test(entry.auth.trim())) score += 6;
    else if (/\b(api ?key|apikey)\b/i.test(entry.auth)) score += 1;
    hits.push({ entry, score });
  }
  return hits.sort((a, b) => b.score - a.score);
}

export type PromptSearchHit = { entry: PromptCatalogEntry; score: number };

export function searchPromptCatalog(query: string, entries?: PromptCatalogEntry[]): PromptSearchHit[] {
  const list = entries ?? loadPromptCatalog();
  const terms = meaningfulTerms(query);
  if (!terms.length) return [];
  const hits: PromptSearchHit[] = [];
  for (const entry of list) {
    const hay = `${entry.title} ${entry.prompt}`.toLowerCase();
    const title = entry.title.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (title.includes(term)) score += 5;
      else if (hay.includes(term)) score += 1;
    }
    if (score > 0) hits.push({ entry, score });
  }
  return hits.sort((a, b) => b.score - a.score);
}

export type ServiceSearchHit = { entry: FreeServiceEntry; score: number };

export function searchFreeServices(query: string, entries?: FreeServiceEntry[]): ServiceSearchHit[] {
  const list = entries ?? loadFreeServices();
  const terms = meaningfulTerms(query);
  if (!terms.length) return [];
  const hits: ServiceSearchHit[] = [];
  for (const entry of list) {
    const hay = tokenize(`${entry.name} ${entry.description} ${entry.category}`);
    let score = 0;
    for (const term of terms) {
      if (hay.some((t) => t.includes(term))) score += 2;
      if (hay.includes(term)) score += 2;
    }
    if (score > 0) hits.push({ entry, score });
  }
  return hits.sort((a, b) => b.score - a.score);
}

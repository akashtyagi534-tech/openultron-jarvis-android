/**
 * JARVIS ULTRA v3.0 — Dynamic 3-Tier Resolution Engine (fallback router).
 *
 * Sequential order for external data/tools/unknown information:
 *   Tier 1 — Local Repo Registry + indexed catalogs (APIs, prompts, free services).
 *            Prefers endpoints with Auth: No and HTTPS: Yes. Raw file pulls use
 *            the indexed repo's raw_base_url (read-only).
 *   Tier 2 — Live search via the existing search connectors (Google CSE →
 *            Bing → DuckDuckGo fallback). Reads top snippets and extracts them
 *            with source links.
 *   Tier 3 — Gemini (or the configured cloud router) synthesis. Used only when
 *            Tier 1 + Tier 2 cannot produce a complete answer, or when the
 *            task needs complex reasoning / coding / content generation.
 *
 * Every step is traced and reported honestly; failures move to the next tier
 * and never pretend to be a success.
 */
import { askCloud } from '../orchestrator';
import { multiEngineSearch } from '../web/intel';
import {
  loadRepoRegistry,
  searchRepoRegistry,
  fetchRepoRawFile,
  type RepoRegistryEntry,
} from '../repos/githubRegistry';
import {
  loadApiCatalog,
  loadFreeServices,
  loadPromptCatalog,
  searchApiCatalog,
  searchFreeServices,
  searchPromptCatalog,
} from '../repos/catalogStore';

export type TierNumber = 1 | 2 | 3;

export type TierTrace = {
  tier: TierNumber;
  ok: boolean;
  detail: string;
  ms: number;
};

export type ResolutionSource = {
  title: string;
  url?: string;
  kind: 'repo' | 'api' | 'prompt' | 'service' | 'web' | 'synthesis';
};

export type ResolutionResult = {
  query: string;
  tier: TierNumber;
  ok: boolean;
  answer: string;
  sources: ResolutionSource[];
  trace: TierTrace[];
};

export type Tier1Hit = {
  kind: 'api' | 'prompt' | 'service' | 'repo';
  title: string;
  url?: string;
  answer: string;
  score: number;
};

export type LiveSearchResult = {
  source: string;
  findings: Array<{ title: string; url: string; summary: string }>;
};

export type ThreeTierDeps = {
  searchTier1?: (query: string) => Promise<Tier1Hit | null>;
  liveSearch?: (query: string) => Promise<LiveSearchResult>;
  synthesize?: (input: { query: string; context: string; system: string }) => Promise<string>;
  fetchRaw?: (entry: RepoRegistryEntry, path: string) => Promise<string>;
  now?: () => number;
};

export type ResolveOptions = {
  /** Force Tier 3 synthesis even for simple queries (e.g. user asked for a report). */
  forceSynthesis?: boolean;
  /** Disable Tier 2 (e.g. offline/private mode). */
  allowTier2?: boolean;
  deps?: ThreeTierDeps;
};

const SYNTHESIS_SYSTEM =
  'You are JARVIS ULTRA. Synthesize a complete, accurate answer using ONLY the provided context and your general knowledge. ' +
  'Clearly label anything uncertain. Never invent URLs, prices, versions or API details; if the context lacks something, say so. ' +
  'Prefer concise, structured answers in the user\u2019s language (Hindi/Hinglish/English).';

const COMPLEX_PATTERN =
  /\b(write|code|coding|script|program|create|generate|draft|build|debug|fix|explain|compare|analy[sz]e|plan|design|summari[sz]e|outline|translate|translate|compose|architect|architecture|refactor|banao|bana|banaao|likho|likh|likho|samjhao|samjha|script|kahani|story|reel|video|content|caption|hashtags?)\b/i;

/** Heuristic: does this query need reasoning/coding/content synthesis? */
export function isComplexQuery(query: string): boolean {
  const q = (query || '').trim();
  if (!q) return false;
  if (q.length > 180 || q.includes('\n')) return true;
  return COMPLEX_PATTERN.test(q);
}

function fmtBool(v: boolean): string {
  return v ? 'Yes' : 'No';
}

/**
 * Default Tier 1 search over the local registry + indexed catalogs.
 * Returns the single best-scoring hit across all catalog types.
 */
export async function searchTier1(query: string, deps: ThreeTierDeps = {}): Promise<Tier1Hit | null> {
  const repos = searchRepoRegistry(query);
  const apis = searchApiCatalog(query);
  const prompts = searchPromptCatalog(query);
  const services = searchFreeServices(query);

  const candidates: Tier1Hit[] = [];

  if (apis.length) {
    const { entry, score } = apis[0];
    const lines = [
      `API: ${entry.name} — ${entry.description}`,
      `Auth: ${entry.auth} · HTTPS: ${fmtBool(entry.https)} · CORS: ${entry.cors}`,
      `Category: ${entry.category}`,
      `Link: ${entry.link}`,
    ];
    candidates.push({ kind: 'api', title: entry.name, url: entry.link, answer: lines.join('\n'), score });
  }
  if (prompts.length) {
    const { entry, score } = prompts[0];
    const prompt = entry.prompt.length > 1500 ? `${entry.prompt.slice(0, 1497)}…` : entry.prompt;
    candidates.push({
      kind: 'prompt',
      title: entry.title,
      answer: `Prompt: ${entry.title}\n${prompt}`,
      score,
    });
  }
  if (services.length) {
    const { entry, score } = services[0];
    candidates.push({
      kind: 'service',
      title: entry.name,
      url: entry.url,
      answer: `Free service: ${entry.name} (${entry.category})\n${entry.description}\nLink: ${entry.url}`,
      score,
    });
  }
  if (repos.length) {
    const { entry, score } = repos[0];
    let extra = '';
    if (/\breadme\b/i.test(query)) {
      try {
        const rawFetch = deps.fetchRaw ?? ((e, p) => fetchRepoRawFile(e, p));
        const text = await rawFetch(entry, 'README.md');
        if (text.trim()) extra = `\n\nREADME excerpt:\n${text.slice(0, 1500)}`;
      } catch (e) {
        extra = `\n\n(README fetch failed: ${e instanceof Error ? e.message : String(e)})`;
      }
    }
    const lines = [
      `Repo: ${entry.name} — ${entry.purpose}`,
      `Tags: ${entry.tags.join(', ') || 'none'}`,
      entry.key_items?.length ? `Key items: ${entry.key_items.slice(0, 8).join(', ')}` : '',
      `URL: ${entry.repo_url}`,
    ].filter(Boolean);
    candidates.push({ kind: 'repo', title: entry.name, url: entry.repo_url, answer: lines.join('\n') + extra, score });
  }

  if (!candidates.length) return null;
  return candidates.sort((a, b) => b.score - a.score)[0];
}

function buildWebContext(findings: LiveSearchResult['findings']): string {
  return findings
    .slice(0, 6)
    .map((f, i) => `[${i + 1}] ${f.title}\n${f.summary}\n${f.url}`)
    .join('\n\n');
}

function buildWebAnswer(findings: LiveSearchResult['findings']): string {
  const top = findings.slice(0, 3);
  return top
    .map((f, i) => `${i + 1}. ${f.title}\n${f.summary || '(no snippet)'}\n${f.url}`)
    .join('\n\n');
}

async function defaultSynthesize(input: { query: string; context: string; system: string }): Promise<string> {
  const prompt = [
    `Question: ${input.query}`,
    '',
    input.context ? `Context:\n${input.context}` : 'Context: (none found in Tier 1 or Tier 2)',
    '',
    'Answer the question using the context above. If context is missing, answer from general knowledge and clearly say what is not verified.',
  ].join('\n');
  return askCloud(prompt, { system: input.system });
}

/**
 * Run the strict sequential 3-tier resolution.
 * Tier 2 runs when Tier 1 has no hit (or Tier 1 threw). Tier 3 runs when the
 * query needs synthesis or both earlier tiers fail to produce an answer.
 */
export async function resolveWithThreeTiers(query: string, opts: ResolveOptions = {}): Promise<ResolutionResult> {
  const q = (query || '').trim();
  const deps = opts.deps ?? {};
  const now = deps.now ?? (() => Date.now());
  const trace: TierTrace[] = [];
  const sources: ResolutionSource[] = [];

  if (!q) {
    return { query: q, tier: 1, ok: false, answer: 'Empty query — nothing to resolve.', sources: [], trace };
  }

  const complex = opts.forceSynthesis === true || isComplexQuery(q);
  let tier1Hit: Tier1Hit | null = null;

  // ---------------- Tier 1 ----------------
  {
    const t0 = now();
    try {
      const fn = deps.searchTier1 ?? ((query: string) => searchTier1(query, deps));
      tier1Hit = await fn(q);
      if (tier1Hit) {
        trace.push({ tier: 1, ok: true, detail: `${tier1Hit.kind}: ${tier1Hit.title}`, ms: Math.max(0, now() - t0) });
        sources.push({
          title: tier1Hit.title,
          url: tier1Hit.url,
          kind: tier1Hit.kind,
        });
      } else {
        trace.push({ tier: 1, ok: false, detail: 'No matching local catalog entry.', ms: Math.max(0, now() - t0) });
      }
    } catch (e) {
      trace.push({
        tier: 1,
        ok: false,
        detail: `Tier 1 error: ${e instanceof Error ? e.message : String(e)}`,
        ms: Math.max(0, now() - t0),
      });
    }
  }

  if (tier1Hit && !complex) {
    return {
      query: q,
      tier: 1,
      ok: true,
      answer: tier1Hit.answer,
      sources,
      trace,
    };
  }

  let webFindings: LiveSearchResult['findings'] = [];
  let webFailed = false;

  // ---------------- Tier 2 ----------------
  if (!tier1Hit && opts.allowTier2 !== false) {
    const t0 = now();
    try {
      const search = deps.liveSearch ?? multiEngineSearch;
      const res = await search(q);
      webFindings = Array.isArray(res.findings) ? res.findings.filter((f) => f && f.title) : [];
      if (webFindings.length) {
        trace.push({
          tier: 2,
          ok: true,
          detail: `${res.source}: ${webFindings.length} result(s)`,
          ms: Math.max(0, now() - t0),
        });
        for (const f of webFindings.slice(0, 3)) {
          sources.push({ title: f.title, url: f.url, kind: 'web' });
        }
      } else {
        webFailed = true;
        trace.push({
          tier: 2,
          ok: false,
          detail: `No live results (${res.source || 'unknown source'}).`,
          ms: Math.max(0, now() - t0),
        });
      }
    } catch (e) {
      webFailed = true;
      trace.push({
        tier: 2,
        ok: false,
        detail: `Live search error: ${e instanceof Error ? e.message : String(e)}`,
        ms: Math.max(0, now() - t0),
      });
    }
  } else if (!tier1Hit) {
    webFailed = true;
    trace.push({ tier: 2, ok: false, detail: 'Tier 2 disabled for this request.', ms: 0 });
  }

  if (!tier1Hit && !complex && webFindings.length && !webFailed) {
    return {
      query: q,
      tier: 2,
      ok: true,
      answer: buildWebAnswer(webFindings),
      sources,
      trace,
    };
  }

  // ---------------- Tier 3 ----------------
  {
    const t0 = now();
    const contextParts: string[] = [];
    if (tier1Hit) contextParts.push(`Tier 1 (${tier1Hit.kind}):\n${tier1Hit.answer}`);
    if (webFindings.length) contextParts.push(`Live search results:\n${buildWebContext(webFindings)}`);
    const context = contextParts.join('\n\n');
    try {
      const synth = deps.synthesize ?? defaultSynthesize;
      const answer = (await synth({ query: q, context, system: SYNTHESIS_SYSTEM })).trim();
      if (!answer) throw new Error('Synthesis returned an empty answer.');
      trace.push({ tier: 3, ok: true, detail: 'Synthesized final answer.', ms: Math.max(0, now() - t0) });
      sources.push({ title: 'Gemini/router synthesis', kind: 'synthesis' });
      return {
        query: q,
        tier: 3,
        ok: true,
        answer,
        sources,
        trace,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      trace.push({ tier: 3, ok: false, detail: `Synthesis error: ${msg}`, ms: Math.max(0, now() - t0) });
      return {
        query: q,
        tier: 3,
        ok: false,
        answer: `Unable to resolve this query: Tier 1 ${tier1Hit ? 'had a partial hit' : 'found nothing'}, Tier 2 ${webFailed ? 'failed' : 'was not needed'}, Tier 3 synthesis failed (${msg}). Configure a provider/API key and try again.`,
        sources,
        trace,
      };
    }
  }
}

/** Debug helper: counts currently indexed Tier 1 sources. */
export function tier1Inventory(): { repos: number; apis: number; prompts: number; services: number } {
  return {
    repos: loadRepoRegistry().length,
    apis: loadApiCatalog().length,
    prompts: loadPromptCatalog().length,
    services: loadFreeServices().length,
  };
}

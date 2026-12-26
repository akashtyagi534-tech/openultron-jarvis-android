/**
 * Sandboxed Skill Learning for Virtual World agents (Hacker, Jarvis, Dilruba, or All):
 *  - Public GitHub repo URL -> read-only metadata, README.md, and top-level directory tree.
 *  - Public Website URL -> read-only page text, headings, and feature patterns.
 *  - Strictly read-only: NO arbitrary code execution, NO private/localhost SSRF,
 *    strict byte/item caps and timeouts.
 *  - Controlled Patch Proposal: website/repo improvement sketches are saved ONLY
 *    as reviewable `pending_review` branch-proposal artifacts in Gallery — NEVER
 *    auto-pushed to `main`.
 */
import { stripHtmlToText } from '../web/intel';
import type { ArtifactKind } from './types';

function slugifyBranch(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export const MAX_README_BYTES = 16_000;
export const MAX_TREE_ITEMS = 60;
export const MAX_WEBSITE_RAW_BYTES = 200_000;
export const MAX_WEBSITE_TEXT_BYTES = 12_000;
export const SKILL_FETCH_TIMEOUT_MS = 10_000;

export type ParsedGitHubRepo = {
  owner: string;
  repo: string;
  normalizedUrl: string;
};

export type ExtractedSource = {
  sourceType: 'github' | 'website';
  sourceUrl: string;
  title: string;
  rawText: string;
  structureHint: string;
  defaultBranch?: string;
};

export type SkillExtractionResult = {
  summary: string;
  skills: string[];
  artifactTitle: string;
  artifactKind: Extract<ArtifactKind, 'spec' | 'design' | 'code_sketch'>;
  artifactContent: string;
  proposedBranch?: string;
};

export function parseGitHubRepoUrl(raw: string): ParsedGitHubRepo | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;
  const parts = u.pathname
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9._-]+$/.test(owner) || !/^[a-zA-Z0-9._-]+$/.test(repo)) return null;
  return { owner, repo, normalizedUrl: `https://github.com/${owner}/${repo}` };
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^0\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d{1,3})\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validatePublicUrl(raw: string): { ok: true; url: string; github: ParsedGitHubRepo | null } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'URL empty hai.' };
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Valid https:// GitHub ya website URL paste karo.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    return { ok: false, reason: 'Sirf public http/https URLs allowed hain.' };
  }
  if (u.username || u.password) {
    return { ok: false, reason: 'URLs with embedded credentials blocked.' };
  }
  if (isPrivateOrLocalHost(u.hostname)) {
    return { ok: false, reason: 'Localhost / private network URLs blocked in sandbox.' };
  }
  const github = parseGitHubRepoUrl(u.toString());
  return { ok: true, url: github ? github.normalizedUrl : u.toString(), github };
}

function safeDecodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  try {
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
  } catch {
    /* ignore decode failure */
  }
  return '';
}

function fetchWithSignal(fetchFn: typeof fetch, url: string, init: RequestInit = {}): Promise<Response> {
  const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
    ? AbortSignal.timeout(SKILL_FETCH_TIMEOUT_MS)
    : undefined;
  return fetchFn(url, { ...init, ...(signal ? { signal } : {}) });
}

export async function fetchGitHubRepoSource(
  parsed: ParsedGitHubRepo,
  fetchFn: typeof fetch = fetch,
): Promise<ExtractedSource> {
  const headers = { Accept: 'application/vnd.github+json' };
  const metaResp = await fetchWithSignal(
    fetchFn,
    `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
    { headers },
  );
  if (metaResp.status === 403 || metaResp.status === 429) {
    const remaining = metaResp.headers?.get?.('x-ratelimit-remaining');
    if (remaining === '0' || metaResp.status === 429) {
      throw new Error('GitHub API rate limit reached — thodi der baad try karo.');
    }
  }
  if (!metaResp.ok) {
    throw new Error(`GitHub repo fetch failed (HTTP ${metaResp.status}). Public repo check karo.`);
  }
  const meta = (await metaResp.json()) as {
    full_name?: string;
    description?: string;
    language?: string;
    topics?: string[];
    stargazers_count?: number;
    default_branch?: string;
  };
  const branch = meta.default_branch || 'main';
  const fullName = meta.full_name || `${parsed.owner}/${parsed.repo}`;

  // Fetch README (read-only, capped).
  let readme = '';
  try {
    const rResp = await fetchWithSignal(
      fetchFn,
      `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/readme`,
      { headers },
    );
    if (rResp.ok) {
      const rJson = (await rResp.json()) as { content?: string; encoding?: string };
      if (rJson.content && rJson.encoding === 'base64') {
        readme = safeDecodeBase64Utf8(rJson.content).slice(0, MAX_README_BYTES);
      } else if (typeof rJson.content === 'string') {
        readme = rJson.content.slice(0, MAX_README_BYTES);
      }
    }
  } catch {
    /* README optional */
  }

  // Fetch top-level directory structure (read-only, capped).
  let treeLines: string[] = [];
  try {
    const cResp = await fetchWithSignal(
      fetchFn,
      `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents`,
      { headers },
    );
    if (cResp.ok) {
      const items = (await cResp.json()) as Array<{ name?: string; path?: string; type?: string }>;
      if (Array.isArray(items)) {
        treeLines = items
          .slice(0, MAX_TREE_ITEMS)
          .map((item) => `${item.type === 'dir' ? '[dir]' : '[file]'} ${item.path || item.name || ''}`)
          .filter((l) => l.trim().length > 6);
      }
    }
  } catch {
    /* tree optional */
  }

  const structureHint = [
    `Repo: ${fullName} (branch: ${branch})`,
    meta.description ? `Description: ${meta.description}` : '',
    meta.language ? `Primary language: ${meta.language}` : '',
    Array.isArray(meta.topics) && meta.topics.length ? `Topics: ${meta.topics.slice(0, 10).join(', ')}` : '',
    typeof meta.stargazers_count === 'number' ? `Stars: ${meta.stargazers_count}` : '',
    treeLines.length ? `Top-level structure:\n${treeLines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const rawText = `${structureHint}\n\n${readme}`.slice(0, MAX_README_BYTES + 2500);
  return {
    sourceType: 'github',
    sourceUrl: parsed.normalizedUrl,
    title: fullName,
    rawText,
    structureHint,
    defaultBranch: branch,
  };
}

export async function fetchWebsiteSource(url: string, fetchFn: typeof fetch = fetch): Promise<ExtractedSource> {
  const resp = await fetchWithSignal(fetchFn, url, {
    method: 'GET',
    headers: { Accept: 'text/html, text/plain, application/json;q=0.8' },
  });
  if (!resp.ok) {
    throw new Error(`Website fetch failed (HTTP ${resp.status}).`);
  }
  const html = (await resp.text()).slice(0, MAX_WEBSITE_RAW_BYTES);
  const parsed = stripHtmlToText(html);
  const title = parsed.title || new URL(url).hostname;
  const structureHint = [
    `Site: ${title}`,
    parsed.headings.length ? `Headings: ${parsed.headings.join(' | ')}` : '',
    parsed.prices.length ? `Prices/Numbers: ${parsed.prices.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const rawText = `${structureHint}\n\n${parsed.text}`.slice(0, MAX_WEBSITE_TEXT_BYTES);
  return {
    sourceType: 'website',
    sourceUrl: url,
    title,
    rawText,
    structureHint,
  };
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const s = cleaned.indexOf('{');
  const e = cleaned.lastIndexOf('}');
  if (s === -1 || e <= s) return null;
  try {
    return JSON.parse(cleaned.slice(s, e + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function buildProposedBranchName(source: ExtractedSource): string {
  const slug = slugifyBranch(source.title.replace(/\//g, '-')) || 'skill';
  return `proposal/${source.sourceType}-${slug}`;
}

export function parseSkillExtraction(rawLlm: string, source: ExtractedSource): SkillExtractionResult {
  const obj = parseJsonObject(rawLlm);
  const fallbackBranch = buildProposedBranchName(source);
  if (obj) {
    const summary = typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim().slice(0, 400)
      : `Extracted patterns from ${source.title}.`;
    const skills = Array.isArray(obj.skills)
      ? obj.skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
      : [];
    const rawKind = String(obj.artifact_kind ?? '').toLowerCase();
    const artifactKind: SkillExtractionResult['artifactKind'] =
      rawKind === 'code_sketch'
        ? 'code_sketch'
        : rawKind === 'design'
          ? 'design'
          : source.sourceType === 'github'
            ? 'spec'
            : 'design';
    const artifactTitle = typeof obj.artifact_title === 'string' && obj.artifact_title.trim()
      ? obj.artifact_title.trim().slice(0, 100)
      : `${source.sourceType === 'github' ? 'Repo Skill' : 'Web Pattern'}: ${source.title}`;
    const patchNote = typeof obj.proposed_patch === 'string' && obj.proposed_patch.trim()
      ? `\n\n--- Proposed Branch Patch (${fallbackBranch} · REVIEW REQUIRED · never auto-pushed to main) ---\n${obj.proposed_patch.trim()}`
      : '';
    const baseContent = typeof obj.artifact_content === 'string' && obj.artifact_content.trim()
      ? obj.artifact_content.trim()
      : `${summary}\n\nSkills:\n${skills.map((s) => `- ${s}`).join('\n') || '- Core architecture pattern'}`;
    return {
      summary,
      skills: skills.length ? skills : [`Architecture & patterns from ${source.title}`],
      artifactTitle,
      artifactKind,
      artifactContent: `${baseContent}${patchNote}`.slice(0, 4000),
      proposedBranch: typeof obj.proposed_branch === 'string' && obj.proposed_branch.trim()
        ? obj.proposed_branch.trim().slice(0, 64)
        : fallbackBranch,
    };
  }
  const clean = rawLlm.replace(/```/g, '').trim();
  const summary = clean.slice(0, 320) || `Read-only summary of ${source.title}.`;
  return {
    summary,
    skills: [`Core concepts from ${source.title}`],
    artifactTitle: `${source.sourceType === 'github' ? 'Repo Skill' : 'Web Pattern'}: ${source.title}`,
    artifactKind: source.sourceType === 'github' ? 'spec' : 'design',
    artifactContent: `${source.structureHint}\n\n${summary}\n\n--- Branch Proposal (${fallbackBranch} · REVIEW REQUIRED) ---`.slice(0, 4000),
    proposedBranch: fallbackBranch,
  };
}

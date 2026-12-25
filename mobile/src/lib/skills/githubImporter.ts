/**
 * GitHub Skill Importer (pure logic + network + local storage).
 *
 * Turns a public GitHub repo URL into either:
 *  - a local prompt/workflow skill (README.md / SKILL.md markdown), or
 *  - a "Needs Anti Gravity Integration" reference entry when the repo contains
 *    native code (.py, .js, .ts, .kt, .java, ...).
 *
 * Every stage is real: Fetching -> Parsing -> Saved, or an explicit Error.
 * Nothing is marked saved unless the network fetch and markdown parse succeeded
 * and the record actually landed in local storage.
 */

export const NATIVE_CODE_NOTICE =
  'Is repo mein native code hai, ise Anti Gravity / backend mein integrate karna hoga';
export const ACCESSIBILITY_AUTOSEND_KEY = 'jarvis.antigravity.autosend.v1';
export const GITHUB_SKILLS_CHANGED_EVENT = 'jarvis:github-skills-changed';

const STORE_KEY = 'jarvis.imported.skills.v1';
const REFS_KEY = 'jarvis.imported.skill.refs.v1';

export type ImportStage = 'idle' | 'fetching' | 'parsing' | 'saved' | 'error';

export type ParsedSkillDoc = {
  path: string;
  name: string;
  description: string;
  triggers: string[];
  instructions: string;
};

export type ImportedSkill = {
  id: string;
  kind: 'prompt' | 'code';
  repoUrl: string;
  owner: string;
  repo: string;
  branch: string;
  name: string;
  description: string;
  triggers: string[];
  instructions: string;
  readmeSummary: string;
  skillDocs: ParsedSkillDoc[];
  sourcePaths: string[];
  codeFiles: string[];
  needsAntiGravity: boolean;
  statusLabel: string;
  antiGravityPrompt: string;
  importedAt: number;
  enabled: boolean;
};

export type SkillReferenceNote = {
  id: string;
  repoUrl: string;
  title: string;
  summary: string;
  paths: string[];
  createdAt: number;
};

export type ImportResult = {
  skill: ImportedSkill;
  deduped: boolean;
  referenceSaved: boolean;
  message: string;
};

export type GitHubRepoRef = {
  owner: string;
  repo: string;
  canonicalUrl: string;
  apiBase: string;
  rawBase: string;
  branch?: string;
  subpath?: string;
};

export class GitHubImporterError extends Error {
  stage: ImportStage;
  constructor(message: string, stage: ImportStage = 'fetching') {
    super(message);
    this.name = 'GitHubImporterError';
    this.stage = stage;
  }
}

// ------------------------------------------------------------------ storage

const memStore = new Map<string, string>();

function storageGet(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage.getItem(key);
  } catch {
    /* fall through to memory */
  }
  return memStore.get(key) ?? null;
}

function storageSet(key: string, value: string): void {
  memStore.set(key, value);
  try {
    if (typeof localStorage !== 'undefined' && localStorage) localStorage.setItem(key, value);
  } catch {
    /* memory fallback already updated */
  }
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(GITHUB_SKILLS_CHANGED_EVENT));
    }
  } catch {
    /* non-browser */
  }
}

function readJsonArray<T>(key: string): T[] {
  const raw = storageGet(key);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function listImportedSkills(): ImportedSkill[] {
  return readJsonArray<ImportedSkill>(STORE_KEY);
}

export function listSkillReferenceNotes(): SkillReferenceNote[] {
  return readJsonArray<SkillReferenceNote>(REFS_KEY);
}

export function saveImportedSkill(skill: ImportedSkill): void {
  const rows = listImportedSkills().filter((s) => s.id !== skill.id);
  rows.unshift(skill);
  storageSet(STORE_KEY, JSON.stringify(rows.slice(0, 100)));
}

export function removeImportedSkill(id: string): void {
  const rows = listImportedSkills().filter((s) => s.id !== id);
  storageSet(STORE_KEY, JSON.stringify(rows));
  try {
    const refs = listSkillReferenceNotes().filter((r) => r.id !== id);
    storageSet(REFS_KEY, JSON.stringify(refs));
  } catch {
    /* ignore */
  }
}

export function setImportedSkillEnabled(id: string, enabled: boolean): ImportedSkill[] {
  const rows = listImportedSkills().map((s) => (s.id === id ? { ...s, enabled } : s));
  storageSet(STORE_KEY, JSON.stringify(rows));
  return rows;
}

export function loadAutoSendPref(): boolean {
  return storageGet(ACCESSIBILITY_AUTOSEND_KEY) === '1';
}

export function saveAutoSendPref(on: boolean): void {
  storageSet(ACCESSIBILITY_AUTOSEND_KEY, on ? '1' : '0');
}

// -------------------------------------------------------------- URL parsing

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}$/;

function repoRef(owner: string, repo: string, branch?: string, subpath?: string): GitHubRepoRef | null {
  const cleanRepo = repo.replace(/\.git$/i, '');
  if (!OWNER_RE.test(owner) || !REPO_RE.test(cleanRepo)) return null;
  if (cleanRepo === '.' || cleanRepo === '..') return null;
  return {
    owner,
    repo: cleanRepo,
    canonicalUrl: `https://github.com/${owner}/${cleanRepo}`,
    apiBase: `https://api.github.com/repos/${owner}/${cleanRepo}`,
    rawBase: `https://raw.githubusercontent.com/${owner}/${cleanRepo}`,
    ...(branch ? { branch } : {}),
    ...(subpath ? { subpath } : {}),
  };
}

/**
 * Accepts:
 *  - https://github.com/owner/repo(.git)(/tree/<branch>(/<subpath>))(/...)
 *  - git@github.com:owner/repo.git
 *  - https://api.github.com/repos/owner/repo
 *  - https://raw.githubusercontent.com/owner/repo/<branch>/<path>
 *  - owner/repo shorthand
 * Returns null for non-GitHub hosts or malformed input.
 */
export function parseGitHubRepoUrl(raw: string): GitHubRepoRef | null {
  const input = (raw ?? '').trim();
  if (!input || /\s/.test(input)) return null;

  const ssh = input.match(/^git@github\.com[:/]([^/]+)\/([^/?#]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (ssh) return repoRef(ssh[1], ssh[2]);

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
    let u: URL;
    try {
      u = new URL(input);
    } catch {
      return null;
    }
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const segs = u.pathname.split('/').filter(Boolean).map((s) => safeDecode(s));
    if (host === 'github.com') {
      if (segs.length < 2) return null;
      let branch: string | undefined;
      let subpath: string | undefined;
      if (segs[2] === 'tree' && segs[3]) {
        branch = segs[3];
        subpath = segs.slice(4).join('/') || undefined;
      } else if (segs[2] === 'blob' && segs[3]) {
        branch = segs[3];
        subpath = segs.slice(4).join('/') || undefined;
      } else if (segs.length > 2) {
        // /issues/12, /pulls, /actions ... are not repo root URLs.
        return null;
      }
      return repoRef(segs[0], segs[1], branch, subpath);
    }
    if (host === 'api.github.com' && segs[0] === 'repos' && segs.length >= 3) {
      return repoRef(segs[1], segs[2]);
    }
    if (host === 'raw.githubusercontent.com' && segs.length >= 4) {
      return repoRef(segs[0], segs[1], segs[2], segs.slice(3).join('/'));
    }
    return null;
  }

  // owner/repo shorthand (no scheme, no host)
  const short = input.replace(/^github\.com\//i, '').replace(/\/+$/, '');
  const parts = short.split('/');
  if (parts.length === 2) return repoRef(parts[0], parts[1]);
  if (parts.length >= 4 && (parts[2] === 'tree' || parts[2] === 'blob')) {
    return repoRef(parts[0], parts[1], parts[3], parts.slice(4).join('/') || undefined);
  }
  return null;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Stable, storage-safe id derived from the canonical repo URL (dedupe key). */
export function repoDedupeKey(rawUrl: string): string | null {
  const ref = parseGitHubRepoUrl(rawUrl);
  if (!ref) return null;
  return `${ref.owner}/${ref.repo}`.toLowerCase();
}

export function importedSkillId(ref: GitHubRepoRef): string {
  const key = `${ref.owner}/${ref.repo}`.toLowerCase();
  // FNV-1a 32-bit, zero-padded — avoids btoa/unicode issues in WebView & Node.
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `gh_${(h >>> 0).toString(16).padStart(8, '0')}_${key.replace(/[^a-z0-9]+/g, '_')}`;
}

export function findImportedSkillByRepo(rawUrl: string): ImportedSkill | null {
  const key = repoDedupeKey(rawUrl);
  if (!key) return null;
  return listImportedSkills().find((s) => repoDedupeKey(s.repoUrl) === key) ?? null;
}

// ----------------------------------------------------------- markdown parse

export type Frontmatter = {
  meta: Record<string, string | string[]>;
  body: string;
};

function unquote(v: string): string {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function parseListValue(v: string): string[] {
  return v
    .split(',')
    .map((s) => unquote(s).replace(/^[-*]\s*/, ''))
    .filter(Boolean);
}

/** Parses the simple YAML-ish frontmatter used by SKILL.md files. */
export function parseFrontmatter(md: string): Frontmatter {
  const text = (md ?? '').replace(/^\uFEFF/, '');
  const m = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { meta: {}, body: text.trim() };
  const meta: Record<string, string | string[]> = {};
  const lines = m[1].split(/\r?\n/);
  let currentKey = '';
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listItem = line.match(/^\s*-\s+(.*)$/);
    if (listItem && currentKey) {
      const prev = meta[currentKey];
      const arr = Array.isArray(prev) ? prev : prev ? [prev] : [];
      arr.push(unquote(listItem[1]));
      meta[currentKey] = arr;
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].trim();
    currentKey = key;
    if (!val) {
      meta[key] = [];
    } else if (val.startsWith('[') && val.endsWith(']')) {
      meta[key] = parseListValue(val.slice(1, -1));
    } else {
      meta[key] = unquote(val);
    }
  }
  return { meta, body: text.slice(m[0].length).trim() };
}

function metaString(meta: Record<string, string | string[]>, keys: string[]): string {
  for (const k of keys) {
    const v = meta[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (Array.isArray(v) && v.length && v[0].trim()) return v.join(', ');
  }
  return '';
}

function metaList(meta: Record<string, string | string[]>, keys: string[]): string[] {
  const out: string[] = [];
  for (const k of keys) {
    const v = meta[k];
    if (!v) continue;
    if (Array.isArray(v)) out.push(...v);
    else out.push(...parseListValue(v));
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

function stripInlineMd(s: string): string {
  return s
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTriggersFromBody(body: string): string[] {
  const out: string[] = [];
  const lines = body.split(/\r?\n/);
  let inSection = false;
  for (const line of lines) {
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.*)$/);
    if (heading) {
      inSection = /trigger|when\s+to\s+use|activation|use\s+when|invoke|keywords?/i.test(heading[1]);
      continue;
    }
    if (!inSection) continue;
    const t = line.trim();
    if (!t) continue;
    if (/^[-*+]\s+/.test(t) || /^\d+[.)]\s+/.test(t)) {
      const item = stripInlineMd(t.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, ''));
      if (item) {
        // "Use when: <phrase>" / "Trigger: <phrase>" -> keep the useful part.
        const cleaned = item.replace(/^(?:use when|trigger|triggers|when)\s*[:\-]\s*/i, '').trim();
        if (cleaned) out.push(cleaned);
      }
    } else {
      // "Use when the user asks ..." paragraph.
      const cleaned = stripInlineMd(t);
      if (/^(?:use when|trigger|when the user|activate when|invoke when)/i.test(cleaned)) out.push(cleaned);
    }
  }
  return out;
}

function firstParagraph(body: string): string {
  const blocks = body.split(/\r?\n\s*\r?\n/);
  for (const b of blocks) {
    const t = b.trim();
    if (!t || t.startsWith('#') || t.startsWith('```') || /^!\[/.test(t) || /^\[!\[/.test(t)) continue;
    const plain = stripInlineMd(t);
    if (plain.length >= 12) return plain.slice(0, 320);
  }
  return '';
}

export function parseSkillMarkdown(md: string, fallbackName: string, path = 'SKILL.md'): ParsedSkillDoc {
  const { meta, body } = parseFrontmatter(md);
  const h1 = body.match(/^\s{0,3}#\s+(.+)$/m);
  const name = metaString(meta, ['name', 'title', 'skill']) || (h1 ? stripInlineMd(h1[1]) : '') || fallbackName;
  const description = metaString(meta, ['description', 'summary', 'about']) || firstParagraph(body);
  const triggersRaw = [
    ...metaList(meta, ['triggers', 'trigger', 'keywords', 'tags', 'when', 'activation', 'use_when']),
    ...extractTriggersFromBody(body),
  ];
  const triggers: string[] = [];
  const seen = new Set<string>();
  for (const raw of triggersRaw) {
    const t = stripInlineMd(raw).slice(0, 120);
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    triggers.push(t);
    if (triggers.length >= 14) break;
  }
  return {
    path,
    name,
    description: description.slice(0, 400),
    triggers,
    instructions: body.trim(),
  };
}

/** Plain-text summary of a README: drops badges/images/html, keeps key content. */
export function summarizeReadme(md: string, maxLen = 1200): string {
  const { body } = parseFrontmatter(md ?? '');
  const out: string[] = [];
  let inCode = false;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (!line) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (/^<!--.*-->$/.test(line)) continue;
    if (/^\[!\[.*$/.test(line) || /^!\[.*$/.test(line)) continue;
    if (/^<[^>]+>$/.test(line) || /^<\/?[a-z][^>]*>/i.test(line)) continue;
    if (/^[|:\-\s]+$/.test(line)) continue;
    const clean = stripInlineMd(line.replace(/^#{1,6}\s+/, '').replace(/^>\s?/, ''));
    if (!clean) continue;
    out.push(clean);
    if (out.join('\n').length >= maxLen) break;
  }
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > maxLen ? `${text.slice(0, maxLen).trimEnd()}…` : text;
}

// -------------------------------------------------------------- code detect

const CODE_EXT_RE =
  /\.(?:py|pyw|pyi|js|jsx|mjs|cjs|ts|tsx|kt|kts|java|go|rs|c|cc|cpp|cxx|h|hh|hpp|cs|rb|php|swift|m|mm|sh|bash|zsh|fish|dart|lua|r|scala|ex|exs|erl|clj|cljs|vue|svelte|gradle|groovy|pl|pm|ps1|asm|s)$/i;

const CODE_FILENAMES = new Set(['dockerfile', 'makefile', 'cmakelists.txt']);

const IGNORED_PATH_RE = /(?:^|\/)(?:node_modules|\.git|dist|build|out|vendor|\.gradle|__pycache__|venv|\.venv|target)\//i;

/** Detect source-code files by extension (and a few extensionless build files). */
export function detectCodeFiles(paths: string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    if (!p || IGNORED_PATH_RE.test(p)) continue;
    const base = p.split('/').pop()?.toLowerCase() ?? '';
    if (CODE_EXT_RE.test(p) || CODE_FILENAMES.has(base)) out.add(p);
  }
  return [...out].sort();
}

/** Root README.md plus every SKILL.md anywhere (root, skills/, skills/<name>/, ...). */
export function pickMarkdownPaths(paths: string[]): { readme: string[]; skillFiles: string[] } {
  const readme: string[] = [];
  const skillFiles: string[] = [];
  for (const p of paths) {
    if (!p || IGNORED_PATH_RE.test(p)) continue;
    const low = p.toLowerCase();
    const base = low.split('/').pop() ?? '';
    if (base === 'skill.md') skillFiles.push(p);
    else if (base === 'readme.md' && (low === 'readme.md' || low === 'docs/readme.md')) readme.push(p);
  }
  const rootFirst = (a: string, b: string) => {
    const score = (p: string) => (p.includes('/') ? (p.toLowerCase().startsWith('skills/') ? 1 : 2) : 0);
    return score(a) - score(b) || a.localeCompare(b);
  };
  skillFiles.sort(rootFirst);
  readme.sort(rootFirst);
  // Cap so a huge monorepo cannot fetch hundreds of markdown files.
  return { readme: readme.slice(0, 2), skillFiles: skillFiles.slice(0, 30) };
}

// ---------------------------------------------------------- Anti Gravity prompt

export type PromptInput = {
  repoUrl: string;
  owner: string;
  repo: string;
  branch: string;
  sourcePaths: string[];
  codeFiles: string[];
  readmeSummary: string;
  skillDocs: ParsedSkillDoc[];
  needsAntiGravity: boolean;
  kind: 'prompt' | 'code';
};

export function buildAntiGravityPrompt(input: PromptInput): string {
  const mdPaths = input.skillDocs.map((d) => d.path);
  const paths = [...new Set([...input.sourcePaths, ...mdPaths, ...input.codeFiles])];
  const relevant = paths.slice(0, 60);
  const codeList = input.codeFiles.slice(0, 40);

  const lines: string[] = [];
  lines.push('Anti Gravity Integration Task — openultron-jarvis-android (J.A.R.V.I.S. / Ultron)');
  lines.push('');
  lines.push(`GitHub Repo URL: ${input.repoUrl}`);
  lines.push(`Repo: ${input.owner}/${input.repo} (branch: ${input.branch})`);
  lines.push(`Import type: ${input.needsAntiGravity ? 'Needs Anti Gravity Integration (native code detected)' : 'Prompt / workflow skill (markdown)'}`);
  lines.push('');
  lines.push('## Relevant repo paths');
  lines.push(`- README.md${input.readmeSummary ? ' (see summary below)' : ''}`);
  for (const d of input.skillDocs) lines.push(`- ${d.path}`);
  for (const f of codeList) lines.push(`- ${f}`);
  const extraPaths = relevant.filter((p) => !/readme\.md$/i.test(p) && !/skill\.md$/i.test(p) && !codeList.includes(p));
  for (const p of extraPaths.slice(0, 20)) lines.push(`- ${p}`);
  if (!relevant.length) lines.push('- (repo has no markdown or code files listed)');
  lines.push('');
  lines.push('## README / SKILL summary');
  if (input.readmeSummary) {
    lines.push(input.readmeSummary);
  } else {
    lines.push('(No README.md content found in this repo.)');
  }
  if (input.skillDocs.length) {
    lines.push('');
    lines.push('## Parsed skill docs');
    for (const d of input.skillDocs) {
      lines.push(`### ${d.path} — ${d.name}`);
      if (d.description) lines.push(`Description: ${d.description}`);
      if (d.triggers.length) lines.push(`Triggers: ${d.triggers.join('; ')}`);
      if (d.instructions) {
        lines.push('Instructions:');
        lines.push(d.instructions.slice(0, 2500));
      }
      lines.push('');
    }
  }
  lines.push('## Integration instructions');
  lines.push('1. Target project: the existing openultron-jarvis-android codebase (React + TypeScript UI in mobile/src, Capacitor Android plugins in mobile/android/app/src/main/java/com/ultron/mobile/automation, skills importer in mobile/src/lib/skills).');
  lines.push('2. Integrate the repo\'s real functionality/skill into this J.A.R.V.I.S./Ultron codebase using the relevant paths listed above. Do not copy secrets, credentials, or unrelated code.');
  lines.push('3. Do NOT break any current features: wake-word/voice loop, War Room task routing, Dilruba avatar lip-sync, streaming TTS, Android app/WhatsApp intents, GitHub Skill Importer and the AccessibilityService Auto-Send handoff must keep working.');
  lines.push('4. If native code is present, wire it through the existing Capacitor plugin pattern (UltronAutomationPlugin + TypeScript interface in mobile/src/plugins/automation.ts) and update the AndroidManifest / accessibility_service_config.xml only if required. Never add background scraping or auto-send without an explicit user tap.');
  lines.push('5. Keep changes targeted and honest: no fake tool success, missing tool data must return the honest fallback text. Add or update tests for new logic.');
  lines.push('6. When finished, report: exact changed file paths, commands/tests run and their real result, and anything not verified.');
  lines.push('');
  lines.push(`Exact GitHub repo URL: ${input.repoUrl}`);
  return lines.join('\n');
}

// ------------------------------------------------------------------ network

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const NETWORK_TIMEOUT_MS = 15_000;

function getFetch(opts?: { fetchImpl?: FetchLike }): FetchLike {
  const f = opts?.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!f) throw new GitHubImporterError('Is device par network fetch available nahi hai.', 'fetching');
  return f as FetchLike;
}

async function fetchWithTimeout(f: FetchLike, url: string, init: RequestInit = {}): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS) : null;
  try {
    return await f(url, { ...init, ...(controller ? { signal: controller.signal } : {}) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/abort/i.test(msg)) {
      throw new GitHubImporterError('GitHub request timeout ho gaya (15s) — internet check karke dobara try karein.', 'fetching');
    }
    throw new GitHubImporterError(`GitHub fetch fail hua: ${msg.slice(0, 140)}`, 'fetching');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const GH_HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'Ultron-Jarvis-Android-SkillImporter',
};

function statusError(status: number): GitHubImporterError {
  if (status === 404) {
    return new GitHubImporterError('Repo ya file nahi mili (404) — repo public hai aur URL sahi hai kya?', 'fetching');
  }
  if (status === 401 || status === 403 || status === 429) {
    return new GitHubImporterError(`GitHub ne access block kiya (${status}) — repo private ho sakta hai ya API rate limit lag gayi.`, 'fetching');
  }
  return new GitHubImporterError(`GitHub request fail hui (HTTP ${status}).`, 'fetching');
}

async function getJson(f: FetchLike, url: string): Promise<any> {
  const res = await fetchWithTimeout(f, url, { headers: GH_HEADERS });
  if (!res.ok) throw statusError(res.status);
  try {
    return await res.json();
  } catch {
    throw new GitHubImporterError('GitHub response padha nahi ja saka (invalid JSON).', 'fetching');
  }
}

async function getText(f: FetchLike, url: string): Promise<string> {
  const res = await fetchWithTimeout(f, url, { headers: { 'User-Agent': GH_HEADERS['User-Agent'] } });
  if (!res.ok) throw statusError(res.status);
  return await res.text();
}

function encodePath(path: string): string {
  return path
    .split('/')
    .filter((s) => s.length > 0)
    .map((s) => encodeURIComponent(s))
    .join('/');
}

function rawUrlFor(ref: GitHubRepoRef, branch: string, path: string): string {
  return `${ref.rawBase}/${encodePath(branch)}/${encodePath(path)}`;
}

async function listRepoPaths(f: FetchLike, ref: GitHubRepoRef, branch: string): Promise<string[]> {
  try {
    const tree = await getJson(f, `${ref.apiBase}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    if (tree && Array.isArray(tree.tree)) {
      return tree.tree
        .filter((n: any) => n && n.type === 'blob' && typeof n.path === 'string')
        .map((n: any) => n.path as string);
    }
  } catch (e) {
    // Fall back to the Contents API only for branch-not-found style errors;
    // rate-limit / auth errors should surface honestly.
    if (e instanceof GitHubImporterError && /404/.test(e.message) === false) throw e;
  }
  // Contents API fallback (root + one level of skills/* folders).
  const root = await getJson(f, `${ref.apiBase}/contents${branch ? `?ref=${encodeURIComponent(branch)}` : ''}`);
  if (!Array.isArray(root)) throw new GitHubImporterError('Repo contents API ne unexpected response diya.', 'fetching');
  const out: string[] = [];
  for (const entry of root) {
    if (!entry || typeof entry.path !== 'string') continue;
    if (entry.type === 'file') out.push(entry.path);
    else if (entry.type === 'dir' && /^(?:skills?|prompts?|agents?|workflows?)$/i.test(entry.name ?? entry.path)) {
      try {
        const children = await getJson(f, `${ref.apiBase}/contents/${encodePath(entry.path)}?ref=${encodeURIComponent(branch)}`);
        if (Array.isArray(children)) {
          for (const ch of children) {
            if (!ch || typeof ch.path !== 'string') continue;
            if (ch.type === 'file') out.push(ch.path);
            else if (ch.type === 'dir') {
              try {
                const grand = await getJson(f, `${ref.apiBase}/contents/${encodePath(ch.path)}?ref=${encodeURIComponent(branch)}`);
                if (Array.isArray(grand)) {
                  for (const g of grand) {
                    if (g && g.type === 'file' && typeof g.path === 'string') out.push(g.path);
                  }
                }
              } catch {
                /* optional depth */
              }
            }
          }
        }
      } catch {
        /* optional folder */
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ importer

export type ImportOptions = {
  fetchImpl?: FetchLike;
  onStage?: (stage: 'fetching' | 'parsing' | 'saved' | 'error') => void;
  /** Bypass the existing-URL dedupe check and re-fetch (refreshes the saved record). */
  refresh?: boolean;
  now?: () => number;
};

export async function importGitHubSkill(rawUrl: string, opts: ImportOptions = {}): Promise<ImportResult> {
  const ref = parseGitHubRepoUrl(rawUrl);
  if (!ref) {
    throw new GitHubImporterError(
      'Invalid GitHub repo URL — sahi format: https://github.com/owner/repo',
      'fetching',
    );
  }

  // Same repo URL (any form/casing/tree link) is deduped against saved storage.
  if (!opts.refresh) {
    const existing = findImportedSkillByRepo(ref.canonicalUrl);
    if (existing) {
      opts.onStage?.('saved');
      return {
        skill: existing,
        deduped: true,
        referenceSaved: false,
        message: `Yeh repo pehle import ho chuka hai (${ref.owner}/${ref.repo}) — duplicate skip kiya.`,
      };
    }
  }

  opts.onStage?.('fetching');
  const f = getFetch(opts);

  // 1. Repo metadata -> default branch (fallback main/master).
  let meta: any = null;
  let branch = ref.branch ?? '';
  try {
    meta = await getJson(f, ref.apiBase);
    if (!branch && meta && typeof meta.default_branch === 'string' && meta.default_branch) {
      branch = meta.default_branch;
    }
  } catch (e) {
    // 404 on metadata is a real error (repo missing/private). Other failures
    // can still proceed using default branch guesses.
    if (e instanceof GitHubImporterError && /404|401|403|429/.test(e.message)) throw e;
  }
  if (!branch) branch = 'main';

  // 2. Full tree listing (all files, so skills/**/SKILL.md + code extensions are visible).
  let paths: string[] = [];
  let lastErr: unknown = null;
  const branchesToTry = ref.branch
    ? [branch]
    : branch === 'main'
      ? ['main', 'master']
      : [branch, 'main'];
  for (const b of [...new Set(branchesToTry)]) {
    try {
      paths = await listRepoPaths(f, ref, b);
      branch = b;
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (lastErr) {
    const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    throw new GitHubImporterError(`Repo files list nahi ho payi: ${msg.slice(0, 160)}`, 'fetching');
  }
  if (ref.subpath) {
    const prefix = `${ref.subpath.replace(/\/+$/, '')}/`;
    const scoped = paths.filter((p) => p === ref.subpath || p.startsWith(prefix));
    if (scoped.length) paths = scoped;
  }
  if (!paths.length) {
    throw new GitHubImporterError('Repo khali lag raha hai — koi file nahi mili.', 'fetching');
  }

  const { readme, skillFiles } = pickMarkdownPaths(paths);
  const codeFiles = detectCodeFiles(paths);

  // 3. Fetch README.md + every SKILL.md. If the repo has neither markdown nor
  // code, fail honestly instead of saving an empty skill.
  if (!readme.length && !skillFiles.length && !codeFiles.length) {
    throw new GitHubImporterError(
      'Repo me README.md, SKILL.md ya koi code file nahi mili — import karne layak skill nahi hai.',
      'fetching',
    );
  }

  const mdFetchPaths = [...readme, ...skillFiles];
  const fetched = await Promise.all(
    mdFetchPaths.map(async (p) => {
      try {
        return { path: p, text: await getText(f, rawUrlFor(ref, branch, p)), error: null as string | null };
      } catch (e) {
        return { path: p, text: '', error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );
  const failedFiles = fetched.filter((r) => r.error);
  const okFiles = fetched.filter((r) => !r.error && r.text.trim());
  if (mdFetchPaths.length && okFiles.length === 0) {
    const reason = failedFiles[0]?.error ?? 'file khali hai';
    throw new GitHubImporterError(`Markdown files fetch nahi hui: ${reason}`, 'fetching');
  }

  // 4. Parse stage.
  opts.onStage?.('parsing');
  const readmeEntry = fetched.find((r) => readme.includes(r.path) && !r.error && r.text.trim());
  const readmeRaw = readmeEntry?.text ?? '';
  const readmeSummary = readmeRaw ? summarizeReadme(readmeRaw) : '';

  const skillDocs: ParsedSkillDoc[] = [];
  for (const r of fetched) {
    if (!skillFiles.includes(r.path) || r.error || !r.text.trim()) continue;
    const fallbackName = r.path.replace(/\/?skill\.md$/i, '').split('/').filter(Boolean).pop() || ref.repo;
    const parsed = parseSkillMarkdown(r.text, fallbackName, r.path);
    if (!parsed.instructions && !parsed.description) continue;
    skillDocs.push(parsed);
  }

  // README-only repos still become a usable markdown skill.
  let primary: ParsedSkillDoc;
  if (skillDocs.length) {
    primary = skillDocs[0];
  } else if (readmeRaw) {
    primary = parseSkillMarkdown(readmeRaw, (meta?.name as string) || ref.repo, readmeEntry?.path ?? 'README.md');
    skillDocs.push(primary);
  } else {
    primary = parseSkillMarkdown('', (meta?.name as string) || ref.repo, 'README.md');
  }

  const needsAntiGravity = codeFiles.length > 0;
  const kind: 'prompt' | 'code' = needsAntiGravity ? 'code' : 'prompt';
  const name =
    primary.name ||
    (typeof meta?.name === 'string' && meta.name.trim()) ||
    ref.repo;
  const description =
    primary.description ||
    (typeof meta?.description === 'string' && meta.description.trim()) ||
    (needsAntiGravity
      ? `${ref.owner}/${ref.repo} — ${NATIVE_CODE_NOTICE}`
      : `${ref.owner}/${ref.repo} imported from GitHub`);

  const sourcePaths = [...new Set([...mdFetchPaths, ...codeFiles])].slice(0, 200);
  const promptInput: PromptInput = {
    repoUrl: ref.canonicalUrl,
    owner: ref.owner,
    repo: ref.repo,
    branch,
    sourcePaths: mdFetchPaths,
    codeFiles,
    readmeSummary,
    skillDocs,
    needsAntiGravity,
    kind,
  };
  const antiGravityPrompt = buildAntiGravityPrompt(promptInput);

  const skill: ImportedSkill = {
    id: importedSkillId(ref),
    kind,
    repoUrl: ref.canonicalUrl,
    owner: ref.owner,
    repo: ref.repo,
    branch,
    name: name.slice(0, 120),
    description: description.slice(0, 600),
    triggers: primary.triggers,
    instructions: primary.instructions,
    readmeSummary,
    skillDocs,
    sourcePaths,
    codeFiles,
    needsAntiGravity,
    statusLabel: needsAntiGravity ? 'Needs Anti Gravity Integration' : 'Prompt Skill',
    antiGravityPrompt,
    importedAt: (opts.now ?? Date.now)(),
    enabled: true,
  };

  // 5. Persist skill (+ reference note for code repos / any repo with a summary).
  saveImportedSkill(skill);
  let referenceSaved = false;
  if (needsAntiGravity || readmeSummary || skillDocs.length) {
    const note: SkillReferenceNote = {
      id: skill.id,
      repoUrl: skill.repoUrl,
      title: `${skill.owner}/${skill.repo} — ${skill.name}`,
      summary: [
        needsAntiGravity ? NATIVE_CODE_NOTICE : 'Prompt/workflow skill imported from GitHub.',
        readmeSummary || skill.description,
        skillDocs.length ? `SKILL docs: ${skillDocs.map((d) => d.path).join(', ')}` : '',
        codeFiles.length ? `Code files (${codeFiles.length}): ${codeFiles.slice(0, 12).join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      paths: sourcePaths.slice(0, 60),
      createdAt: skill.importedAt,
    };
    const refs = listSkillReferenceNotes().filter((r) => r.id !== note.id);
    refs.unshift(note);
    storageSet(REFS_KEY, JSON.stringify(refs.slice(0, 100)));
    referenceSaved = true;
  }

  // Verify the record is really readable from storage before claiming Saved.
  const persisted = listImportedSkills().some((s) => s.id === skill.id);
  if (!persisted) {
    throw new GitHubImporterError('Skill local storage me save nahi ho payi.', 'error');
  }

  opts.onStage?.('saved');
  const partialNote = failedFiles.length
    ? ` (${failedFiles.length} file fetch nahi hui: ${failedFiles.map((x) => x.path).slice(0, 3).join(', ')})`
    : '';
  return {
    skill,
    deduped: false,
    referenceSaved,
    message: needsAntiGravity
      ? `Saved — Needs Anti Gravity Integration. ${NATIVE_CODE_NOTICE}.${partialNote}`
      : `Saved — prompt skill "${skill.name}" local Skills storage me.${partialNote}`,
  };
}

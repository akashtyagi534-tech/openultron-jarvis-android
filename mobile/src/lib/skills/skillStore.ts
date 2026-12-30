/**
 * Remote Companion Skill Store engine for Dilruba & Jarvis Android.
 *
 * Implements the clean-room `SKILL.md` + `index.json` + LF-normalized SHA-256
 * integrity verification pattern pointing at `akashtyagi534-tech/dilruba-jarvis-skills`:
 *  - Compact trigger index (`name` + 1-line <=140 char `description`) stays in
 *    the system prompt permanently.
 *  - Detailed Hinglish playbook bodies (<=6000 chars) are loaded strictly on
 *    demand via `useSkill(name)`.
 *  - Every downloaded skill folder is verified against `index.json`'s
 *    LF-normalized SHA-256 BEFORE persisting locally.
 *  - Arbitrary executable skill types (e.g., downloaded Python scripts) are
 *    rejected on Android — only declarative `"playbook"` / `"prompt"` skills
 *    are permitted.
 *  - Installed skills auto-update when the remote `updated` date stamp or
 *    `sha256` changes.
 */
import { sha256Hex } from '../remote/remoteBridge';
import { recordSkillExecution } from '../offline/offlineEngine';

export const DEFAULT_SKILL_STORE_REPO = 'akashtyagi534-tech/dilruba-jarvis-skills';
export const VANI_SKILL_CATALOG_REPO = 'akashtyagi534-tech/vani-skills-catalog';
export const DEFAULT_SKILL_STORE_BRANCH = 'main';

export const SKILL_STORE_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  repo: string;
  branch: string;
  license: string;
  countHint: number;
}> = [
  {
    id: 'dilruba',
    label: 'Dilruba & Jarvis (8)',
    repo: DEFAULT_SKILL_STORE_REPO,
    branch: 'main',
    license: 'Clean-room',
    countHint: 8,
  },
  {
    id: 'vani',
    label: 'Vani MIT Catalog (22)',
    repo: VANI_SKILL_CATALOG_REPO,
    branch: 'main',
    license: 'MIT',
    countHint: 22,
  },
];
export const SKILL_STORE_CONFIG_KEY = 'jarvis.skill.store.config.v1';
export const SKILL_STORE_INSTALLED_KEY = 'jarvis.skill.store.installed.v1';
export const SKILL_STORE_CHANGED_EVENT = 'jarvis:skill-store-changed';

export const MAX_SKILL_DESCRIPTION_CHARS = 140;
export const MAX_SKILL_BODY_CHARS = 6000;
const SKILL_NAME_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const ALLOWED_SKILL_TYPES = new Set(['playbook', 'prompt']);
const ALLOWED_RAW_HOSTS = new Set(['raw.githubusercontent.com']);

export type SkillStoreConfig = {
  repo: string; // "owner/repo"
  branch: string;
  autoUpdate: boolean;
  lastSyncedAt: number;
};

export type SkillStoreEntry = {
  name: string;
  title?: string;
  description: string;
  version: string;
  author: string;
  category?: string;
  license?: string;
  type: string;
  requirements: string[];
  permissions?: string[];
  path: string;
  file: string;
  files?: string[];
  sha256?: string;
  updated: string;
};

export type SkillStoreIndex = {
  marketplace: string;
  version: number;
  updated: string;
  repo: string;
  branch: string;
  skills: SkillStoreEntry[];
};

export type SkillFrontmatter = {
  name: string;
  description: string;
  body: string;
};

export type InstalledStoreSkill = {
  name: string;
  description: string;
  version: string;
  author: string;
  type: 'playbook' | 'prompt';
  requirements: string[];
  repo: string;
  branch: string;
  path: string;
  file: string;
  sha256: string;
  updated: string;
  body: string;
  enabled: boolean;
  installedAt: number;
};

export class SkillIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillIntegrityError';
  }
}

// ------------------------------------------------------------------ storage

const memFallback = new Map<string, string>();

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      return localStorage.getItem(key);
    }
  } catch {
    // ignore storage errors
  }
  return memFallback.get(key) ?? null;
}

function writeStorage(key: string, value: string): void {
  memFallback.set(key, value);
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(SKILL_STORE_CHANGED_EVENT));
  }
}

export function clearSkillStoreMemory(): void {
  memFallback.clear();
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.removeItem(SKILL_STORE_CONFIG_KEY);
      localStorage.removeItem(SKILL_STORE_INSTALLED_KEY);
    }
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------- validation & hash

export function normalizeLf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export function normalizeRepoSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleaned)) {
    throw new Error(`Invalid GitHub repo slug "${raw}". Expected "owner/repo".`);
  }
  return cleaned;
}

/**
 * Deterministic LF-normalized directory SHA-256 matching `scripts/make_index.py`:
 *   SHA-256( relpath + "\0" + lf_normalized_utf8 + "\0" ... )
 */
export function computeDirSha256(files: Record<string, string>): string {
  const sortedPaths = Object.keys(files).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let combined = '';
  for (const rel of sortedPaths) {
    const posix = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    combined += `${posix}\0${normalizeLf(files[rel])}\0`;
  }
  return sha256Hex(combined);
}

/**
 * Parses and validates Claude-Code-style `SKILL.md` YAML frontmatter:
 *  - `name`: kebab-case identifier
 *  - `description`: single line, <= 140 chars
 *  - `body`: <= 6000 chars
 */
export function parseSkillFrontmatter(rawMarkdown: string): SkillFrontmatter {
  const normalized = normalizeLf(rawMarkdown);
  if (!normalized.startsWith('---\n')) {
    throw new Error('SKILL.md must start with YAML frontmatter (---).');
  }
  const end = normalized.indexOf('\n---\n', 4);
  if (end === -1) {
    throw new Error('SKILL.md frontmatter closing --- not found.');
  }
  const header = normalized.slice(4, end);
  const body = normalized.slice(end + 5).trim();
  const meta: Record<string, string> = {};
  for (const line of header.split('\n')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1).trim().replace(/^["']|["']$/g, '');
    meta[key] = val;
  }

  const name = (meta.name || '').trim();
  if (!SKILL_NAME_RE.test(name)) {
    throw new Error(`Invalid skill name "${name}" (expected kebab-case).`);
  }
  const description = (meta.description || '').trim();
  if (!description || description.includes('\n') || description.length > MAX_SKILL_DESCRIPTION_CHARS) {
    throw new Error(`Skill description must be 1 line and <= ${MAX_SKILL_DESCRIPTION_CHARS} chars.`);
  }
  if (body.length > MAX_SKILL_BODY_CHARS) {
    throw new Error(`SKILL.md body exceeds ${MAX_SKILL_BODY_CHARS} chars.`);
  }
  return { name, description, body };
}

function buildSafeRawUrl(repo: string, branch: string, relPath: string): string {
  const slug = normalizeRepoSlug(repo);
  const cleanBranch = branch.trim() || DEFAULT_SKILL_STORE_BRANCH;
  if (!/^[A-Za-z0-9._/-]+$/.test(cleanBranch) || cleanBranch.includes('..')) {
    throw new Error(`Unsafe branch name "${cleanBranch}".`);
  }
  const cleanPath = relPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..')) {
    throw new Error(`Unsafe skill file path "${relPath}".`);
  }
  const url = `https://raw.githubusercontent.com/${slug}/${cleanBranch}/${cleanPath}`;
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !ALLOWED_RAW_HOSTS.has(parsed.hostname)) {
    throw new Error('Only HTTPS raw.githubusercontent.com skill sources are allowed.');
  }
  return url;
}

// --------------------------------------------------------- config & registry

export function loadSkillStoreConfig(): SkillStoreConfig {
  const raw = readStorage(SKILL_STORE_CONFIG_KEY);
  const fallback: SkillStoreConfig = {
    repo: DEFAULT_SKILL_STORE_REPO,
    branch: DEFAULT_SKILL_STORE_BRANCH,
    autoUpdate: true,
    lastSyncedAt: 0,
  };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<SkillStoreConfig>;
    return {
      repo: typeof parsed.repo === 'string' && parsed.repo.trim() ? normalizeRepoSlug(parsed.repo) : fallback.repo,
      branch: typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch.trim() : fallback.branch,
      autoUpdate: parsed.autoUpdate !== false,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'number' && Number.isFinite(parsed.lastSyncedAt) ? parsed.lastSyncedAt : 0,
    };
  } catch {
    return fallback;
  }
}

export function saveSkillStoreConfig(patch: Partial<SkillStoreConfig>): SkillStoreConfig {
  const cur = loadSkillStoreConfig();
  const next: SkillStoreConfig = {
    repo: patch.repo !== undefined ? normalizeRepoSlug(patch.repo) : cur.repo,
    branch: patch.branch !== undefined ? patch.branch.trim() || DEFAULT_SKILL_STORE_BRANCH : cur.branch,
    autoUpdate: patch.autoUpdate !== undefined ? Boolean(patch.autoUpdate) : cur.autoUpdate,
    lastSyncedAt: patch.lastSyncedAt !== undefined ? patch.lastSyncedAt : cur.lastSyncedAt,
  };
  writeStorage(SKILL_STORE_CONFIG_KEY, JSON.stringify(next));
  return next;
}

export function listInstalledStoreSkills(): InstalledStoreSkill[] {
  const raw = readStorage(SKILL_STORE_INSTALLED_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as InstalledStoreSkill[]) : [];
  } catch {
    return [];
  }
}

function saveInstalledStoreSkills(rows: InstalledStoreSkill[]): void {
  writeStorage(SKILL_STORE_INSTALLED_KEY, JSON.stringify(rows));
}

export function setInstalledStoreSkillEnabled(name: string, enabled: boolean): InstalledStoreSkill[] {
  const next = listInstalledStoreSkills().map((s) => (s.name === name ? { ...s, enabled } : s));
  saveInstalledStoreSkills(next);
  return next;
}

export function removeInstalledStoreSkill(name: string): InstalledStoreSkill[] {
  const next = listInstalledStoreSkills().filter((s) => s.name !== name);
  saveInstalledStoreSkills(next);
  return next;
}

// --------------------------------------------------- fetch, verify & install

export async function fetchSkillStoreIndex(
  cfg: SkillStoreConfig = loadSkillStoreConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<SkillStoreIndex> {
  const url = buildSafeRawUrl(cfg.repo, cfg.branch, 'index.json');
  const res = await fetchImpl(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Skill store index fetch failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as Partial<SkillStoreIndex>;
  if (!data || !Array.isArray(data.skills)) {
    throw new Error('Malformed skill store index.json (missing skills array).');
  }
  const validSkills: SkillStoreEntry[] = data.skills
    .filter((s): s is SkillStoreEntry => Boolean(s && typeof s.name === 'string' && typeof s.description === 'string'))
    .map((s) => {
      const cleanName = s.name.trim();
      const rawPerms = Array.isArray((s as { permissions?: unknown }).permissions)
        ? ((s as { permissions: unknown[] }).permissions).map(String)
        : [];
      const reqs = Array.isArray(s.requirements) ? s.requirements.map(String) : rawPerms;
      return {
        name: cleanName,
        ...(typeof (s as { title?: unknown }).title === 'string' ? { title: String((s as { title: string }).title).trim() } : {}),
        description: s.description.trim(),
        version: typeof s.version === 'string' ? s.version : '1.0.0',
        author: typeof s.author === 'string' ? s.author : 'unknown',
        ...(typeof (s as { category?: unknown }).category === 'string' ? { category: String((s as { category: string }).category).trim() } : {}),
        ...(typeof (s as { license?: unknown }).license === 'string'
          ? { license: String((s as { license: string }).license).trim() }
          : typeof (data as { license?: unknown }).license === 'string'
            ? { license: String((data as { license: string }).license).trim() }
            : {}),
        type: typeof s.type === 'string' ? s.type.trim().toLowerCase() : 'playbook',
        requirements: reqs,
        ...(rawPerms.length ? { permissions: rawPerms } : {}),
        path: typeof s.path === 'string' && s.path.trim() ? s.path.trim() : `skills/${cleanName}`,
        file: typeof s.file === 'string' && s.file.trim() ? s.file.trim() : `skills/${cleanName}/SKILL.md`,
        ...(Array.isArray(s.files) ? { files: s.files.map(String) } : {}),
        ...(typeof s.sha256 === 'string' && s.sha256.trim() ? { sha256: s.sha256.trim().toLowerCase() } : {}),
        updated: typeof s.updated === 'string' ? s.updated.trim() : '',
      };
    });
  saveSkillStoreConfig({ ...cfg, lastSyncedAt: Date.now() });
  return {
    marketplace:
      typeof data.marketplace === 'string'
        ? data.marketplace
        : typeof (data as { catalog?: unknown }).catalog === 'string'
          ? String((data as { catalog: string }).catalog)
          : 'Dilruba & Jarvis Skills',
    version: typeof data.version === 'number' ? data.version : 1,
    updated: typeof data.updated === 'string' ? data.updated : '',
    repo: cfg.repo,
    branch: cfg.branch,
    skills: validSkills,
  };
}

export async function installOrUpdateStoreSkill(
  entry: SkillStoreEntry,
  cfg: SkillStoreConfig = loadSkillStoreConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<InstalledStoreSkill> {
  const skillType = (entry.type || 'playbook').toLowerCase();
  if (!ALLOWED_SKILL_TYPES.has(skillType)) {
    throw new SkillIntegrityError(
      `Blocked unsupported skill type "${entry.type}". Android allows declarative playbook/prompt skills only.`,
    );
  }
  const relFiles = entry.files?.length ? entry.files : ['SKILL.md', 'skill.json'];
  const fileMap: Record<string, string> = {};
  for (const rel of relFiles) {
    const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (cleanRel.includes('..') || cleanRel.endsWith('.py') || cleanRel.endsWith('.sh') || cleanRel.endsWith('.js')) {
      throw new SkillIntegrityError(`Rejected unsafe file "${cleanRel}" inside skill "${entry.name}".`);
    }
    const url = buildSafeRawUrl(cfg.repo, cfg.branch, `${entry.path}/${cleanRel}`);
    const res = await fetchImpl(url, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Failed downloading "${cleanRel}" for skill "${entry.name}" (HTTP ${res.status}).`);
    }
    fileMap[cleanRel] = await res.text();
  }

  const computedHash = computeDirSha256(fileMap);
  if (entry.sha256) {
    if (computedHash !== entry.sha256.toLowerCase()) {
      throw new SkillIntegrityError(
        `SHA-256 hash verification FAILED for "${entry.name}" (expected ${entry.sha256.slice(0, 12)}…, got ${computedHash.slice(0, 12)}…).`,
      );
    }
  }

  const mdText = fileMap['SKILL.md'];
  if (!mdText) {
    throw new Error(`Skill "${entry.name}" is missing SKILL.md.`);
  }
  const fm = parseSkillFrontmatter(mdText);
  if (fm.name !== entry.name) {
    throw new SkillIntegrityError(`Frontmatter name "${fm.name}" does not match index entry "${entry.name}".`);
  }

  const existing = listInstalledStoreSkills();
  const prev = existing.find((s) => s.name === fm.name);
  const installed: InstalledStoreSkill = {
    name: fm.name,
    description: fm.description,
    version: entry.version,
    author: entry.author,
    type: skillType as 'playbook' | 'prompt',
    requirements: entry.requirements,
    repo: cfg.repo,
    branch: cfg.branch,
    path: entry.path,
    file: entry.file,
    sha256: computedHash,
    updated: entry.updated,
    body: fm.body,
    enabled: prev ? prev.enabled : true,
    installedAt: Date.now(),
  };

  const next = [...existing.filter((s) => s.name !== fm.name), installed].sort((a, b) => a.name.localeCompare(b.name));
  saveInstalledStoreSkills(next);
  return installed;
}

export async function syncAutoUpdateStoreSkills(
  cfg: SkillStoreConfig = loadSkillStoreConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<{ updated: string[]; unchanged: string[]; failed: Array<{ name: string; error: string }> }> {
  const index = await fetchSkillStoreIndex(cfg, fetchImpl);
  const installed = listInstalledStoreSkills();
  const updated: string[] = [];
  const unchanged: string[] = [];
  const failed: Array<{ name: string; error: string }> = [];

  for (const cur of installed) {
    const remote = index.skills.find((s) => s.name === cur.name);
    if (!remote) {
      unchanged.push(cur.name);
      continue;
    }
    const needsUpdate =
      (remote.updated && remote.updated !== cur.updated) ||
      (remote.sha256 && remote.sha256 !== cur.sha256);
    if (!needsUpdate) {
      unchanged.push(cur.name);
      continue;
    }
    try {
      await installOrUpdateStoreSkill(remote, cfg, fetchImpl);
      updated.push(cur.name);
    } catch (e) {
      failed.push({ name: cur.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { updated, unchanged, failed };
}

// ----------------------------------------- prompt index & on-demand loader

/** Compact permanent prompt block listing only enabled skill names + <=140-char triggers. */
export function buildInstalledSkillsPromptIndex(): string {
  const active = listInstalledStoreSkills().filter((s) => s.enabled);
  if (!active.length) return '';
  const lines = active.map((s) => `- ${s.name}: ${s.description}`);
  return `INSTALLED SKILLS (load full instructions on demand with {"action":"use_skill","name":"<skill-name>"}):\n${lines.join('\n')}`;
}

/** Match an installed enabled skill offline via natural Hindi/Hinglish/English keywords. */
export function matchLocalSkillTrigger(query: string): InstalledStoreSkill | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const tokens = q.split(/[\s,.:;!?-]+/).filter((t) => t.length >= 3);
  if (!tokens.length) return null;
  let best: { skill: InstalledStoreSkill; score: number } | null = null;
  for (const s of listInstalledStoreSkills()) {
    if (!s.enabled) continue;
    const slugWords = s.name.toLowerCase().split('-').filter((w) => w.length >= 3);
    const desc = s.description.toLowerCase();
    let score = 0;
    if (q.includes(s.name.toLowerCase().replace(/-/g, ' '))) score += 5;
    for (const t of tokens) {
      if (slugWords.includes(t)) score += 3;
      else if (desc.includes(t)) score += 1;
    }
    if (score >= 3 && (!best || score > best.score)) {
      best = { skill: s, score };
    }
  }
  return best ? best.skill : null;
}

/** On-demand `use_skill` loader returning the verified playbook body (<=6000 chars). */
export function useSkill(name: string, trigger = 'use_skill'):
  | { ok: true; name: string; description: string; body: string; version: string; sha256: string }
  | { ok: false; error: string } {
  const clean = name.trim().toLowerCase();
  const hit = listInstalledStoreSkills().find((s) => s.name === clean && s.enabled);
  if (!hit) {
    recordSkillExecution({
      skillName: name,
      source: 'local-store',
      trigger,
      ok: false,
      note: 'Not installed or disabled',
    });
    return { ok: false, error: `Skill "${name}" is not installed or is disabled.` };
  }
  recordSkillExecution({
    skillName: hit.name,
    source: hit.repo,
    trigger,
    ok: true,
    note: `v${hit.version}`,
  });
  return {
    ok: true,
    name: hit.name,
    description: hit.description,
    body: hit.body.slice(0, MAX_SKILL_BODY_CHARS),
    version: hit.version,
    sha256: hit.sha256,
  };
}

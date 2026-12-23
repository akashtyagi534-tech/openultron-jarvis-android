/**
 * JARVIS ULTRA Phase 5 — Controlled Self-Upgrade Engine.
 *
 * Strict safety rules:
 * - Zero auto-merge, zero direct push to `main`, zero permission escalation.
 * - Snapshot backups ONLY store non-secret app configs (NEVER API keys / Keystore).
 * - Draft PRs open strictly after explicit Boss confirmation under `docs/upgrade-proposals/`.
 */
import { SecureKeys } from '../secure-keys';
import { GITHUB_TOKEN_KEY, isRepoSlug } from '../jarvis-settings';
import { UltronAutomation } from '../../plugins/automation';
import { DeviceControl } from '../../plugins/device-control';
import { loadPool } from '../ai/router';
import { getInstalledVersion } from '../updater';

export type ModuleInventory = {
  repo: string;
  branch: string;
  totalFiles: number;
  javaFiles: number;
  components: number;
  libModules: number;
  testFiles: number;
  workflows: number;
  samplePaths: string[];
};

export type DependencyRow = {
  name: string;
  current: string;
  latest: string | null;
  outdated: boolean;
};

export type UpgradeProposal = {
  id: string;
  title: string;
  what: string;
  why: string;
  benefits: string;
  risks: string;
  dependencies: string;
  permissionsNeeded: string;
  effort: 'low' | 'medium' | 'high';
  backupNote: string;
  testPlan: string;
  oldSnippet: string;
  newSnippet: string;
  status: 'draft' | 'approved' | 'rejected' | 'pr_created';
  prUrl?: string;
  created: number;
};

export type ConfigSnapshot = {
  id: string;
  label: string;
  created: number;
  entries: Record<string, string>;
  keyCount: number;
};

export type DiagnosticRow = {
  name: string;
  ok: boolean;
  detail: string;
};

const PROPOSALS_KEY = 'jarvis.ultra.upgradeProposals.v1';
const SNAPSHOTS_KEY = 'jarvis.ultra.configSnapshots.v1';

// Explicitly safe non-secret localStorage prefixes for rollback snapshots (NEVER keys/tokens).
const SNAPSHOT_KEYS = [
  'ultron.jarvis.settings',
  'jarvis.extended.prefs',
  'jarvis.ai.providerPriority.v1',
  'jarvis.content_pipeline.config',
  'jarvis.ultra.smartRules.v1',
  'jarvis.ultra.taskQueue.v1',
  'jarvis.ultra.socialCalendar.v1',
  'jarvis.ultra.todos.v1',
  'jarvis.ultra.habits.v1',
  'jarvis.ultra.birthdays.v1',
  'jarvis.ultra.expenses.v1',
];

async function ghAuthHeaders(): Promise<Record<string, string>> {
  const { value: token } = await SecureKeys.get({ key: GITHUB_TOKEN_KEY }).catch(() => ({ value: null }));
  return {
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function scanRepoModules(slug: string): Promise<ModuleInventory> {
  if (!isRepoSlug(slug)) throw new Error('Repo "owner/name" format me do.');
  const headers = await ghAuthHeaders();
  const base = `https://api.github.com/repos/${slug.trim()}`;
  const metaRes = await fetch(base, { headers, signal: AbortSignal.timeout(10_000) });
  if (!metaRes.ok) throw new Error(`GitHub repo HTTP ${metaRes.status}`);
  const meta = (await metaRes.json()) as { default_branch?: string };
  const branch = meta.default_branch || 'main';
  const treeRes = await fetch(`${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
    headers,
    signal: AbortSignal.timeout(12_000),
  });
  if (!treeRes.ok) throw new Error(`GitHub tree HTTP ${treeRes.status}`);
  const tree = ((await treeRes.json()) as { tree?: Array<{ path?: string; type?: string }> }).tree ?? [];
  const files = tree.filter((t) => t.type === 'blob' && t.path).map((t) => t.path!);
  return {
    repo: slug.trim(),
    branch,
    totalFiles: files.length,
    javaFiles: files.filter((p) => p.endsWith('.java')).length,
    components: files.filter((p) => p.includes('/components/') && p.endsWith('.tsx')).length,
    libModules: files.filter((p) => p.includes('/lib/') && p.endsWith('.ts') && !p.includes('.test.')).length,
    testFiles: files.filter((p) => /\.test\.tsx?$/.test(p)).length,
    workflows: files.filter((p) => p.startsWith('.github/workflows/')).length,
    samplePaths: files.slice(0, 20),
  };
}

const cleanVer = (v: string): string => v.replace(/^[~^>=<]+/, '').trim();

export function isVersionBehind(currentRaw: string, latestRaw: string): boolean {
  const c = cleanVer(currentRaw).split('.').map((n) => parseInt(n, 10) || 0);
  const l = cleanVer(latestRaw).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((l[i] ?? 0) > (c[i] ?? 0)) return true;
    if ((l[i] ?? 0) < (c[i] ?? 0)) return false;
  }
  return false;
}

export async function checkRepoDependencies(slug: string, pkgPath = 'mobile/package.json'): Promise<DependencyRow[]> {
  if (!isRepoSlug(slug)) throw new Error('Repo "owner/name" format me do.');
  const headers = await ghAuthHeaders();
  const res = await fetch(`https://api.github.com/repos/${slug.trim()}/contents/${pkgPath}`, {
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`package.json fetch HTTP ${res.status}`);
  const j = (await res.json()) as { content?: string };
  const pkgJson = JSON.parse(atob((j.content || '').replace(/\s+/g, ''))) as {
    dependencies?: Record<string, string>;
  };
  const entries = Object.entries(pkgJson.dependencies ?? {}).slice(0, 12);
  return Promise.all(
    entries.map(async ([name, current]): Promise<DependencyRow> => {
      try {
        const npmRes = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, {
          signal: AbortSignal.timeout(6000),
        });
        if (!npmRes.ok) return { name, current, latest: null, outdated: false };
        const info = (await npmRes.json()) as { version?: string };
        const latest = info.version ?? null;
        return { name, current, latest, outdated: !!latest && isVersionBehind(current, latest) };
      } catch {
        return { name, current, latest: null, outdated: false };
      }
    }),
  );
}

export function validateProposalSafety(p: Pick<UpgradeProposal, 'what' | 'permissionsNeeded' | 'newSnippet'>): {
  safe: boolean;
  warnings: string[];
} {
  const blob = `${p.what}\n${p.permissionsNeeded}\n${p.newSnippet}`;
  const warnings: string[] = [];
  if (/(disable\s+sentinel|bypass\s+sentinel|skip\s+confirm|auto[\s-]?merge|eval\s*\(|new\s+Function\s*\()/i.test(blob)) {
    warnings.push('Proposal touches Sentinel safety, auto-merge, or dynamic code execution — BLOCKED.');
  }
  if (/(MANAGE_EXTERNAL_STORAGE|BIND_DEVICE_ADMIN|ROOT|su\s+-c)/i.test(blob)) {
    warnings.push('High-risk permission or root escalation detected — manual security review required.');
  }
  return { safe: warnings.length === 0, warnings };
}

export function loadProposals(): UpgradeProposal[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PROPOSALS_KEY) : null;
    return raw ? (JSON.parse(raw) as UpgradeProposal[]) : [];
  } catch {
    return [];
  }
}

export function saveProposals(rows: UpgradeProposal[]): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(PROPOSALS_KEY, JSON.stringify(rows.slice(0, 40)));
  } catch {
    /* ignore */
  }
}

export function proposalToMarkdown(p: UpgradeProposal): string {
  return [
    `# Upgrade Proposal: ${p.title}`,
    `- **Status:** ${p.status}`,
    `- **Effort:** ${p.effort}`,
    `- **Created:** ${new Date(p.created).toISOString()}`,
    ``,
    `## What\n${p.what}`,
    `## Why\n${p.why}`,
    `## Benefits\n${p.benefits}`,
    `## Risks\n${p.risks}`,
    `## Dependencies\n${p.dependencies || 'None'}`,
    `## Permissions Needed\n${p.permissionsNeeded || 'None'}`,
    `## Backup Plan\n${p.backupNote || 'Pre-phase git tag + non-secret config snapshot'}`,
    `## Test Plan\n${p.testPlan || 'tsc --noEmit, vitest run, vite build, cap sync android'}`,
    ``,
    `## Proposed Change Preview`,
    '```diff',
    ...p.oldSnippet.split(/\r?\n/).map((l) => `- ${l}`),
    ...p.newSnippet.split(/\r?\n/).map((l) => `+ ${l}`),
    '```',
  ].join('\n');
}

export async function createProposalDraftPr(
  proposal: UpgradeProposal,
  opts: { repo: string; token: string; base?: string },
): Promise<string> {
  const safety = validateProposalSafety(proposal);
  if (!safety.safe) throw new Error(safety.warnings.join(' '));
  if (!isRepoSlug(opts.repo)) throw new Error('Repo "owner/name" format me do.');
  const base = opts.base || 'main';
  const api = `https://api.github.com/repos/${opts.repo.trim()}`;
  const h = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };

  const refRes = await fetch(`${api}/git/ref/heads/${encodeURIComponent(base)}`, { headers: h });
  if (!refRes.ok) throw new Error(`Base branch "${base}" HTTP ${refRes.status}`);
  const baseSha = ((await refRes.json()) as { object: { sha: string } }).object.sha;

  const branch = `upgrade-proposal-${Math.floor(Date.now() / 1000)}`;
  const path = `docs/upgrade-proposals/${proposal.id}.md`;
  const md = proposalToMarkdown(proposal);

  const blobRes = await fetch(`${api}/git/blobs`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ content: md, encoding: 'utf-8' }),
  });
  if (!blobRes.ok) throw new Error(`Blob HTTP ${blobRes.status}`);
  const blobSha = ((await blobRes.json()) as { sha: string }).sha;

  const treeRes = await fetch(`${api}/git/trees`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ base_tree: baseSha, tree: [{ path, mode: '100644', type: 'blob', sha: blobSha }] }),
  });
  if (!treeRes.ok) throw new Error(`Tree HTTP ${treeRes.status}`);
  const treeSha = ((await treeRes.json()) as { sha: string }).sha;

  const commitRes = await fetch(`${api}/git/commits`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ message: `chore(upgrade-proposal): ${proposal.title}`, tree: treeSha, parents: [baseSha] }),
  });
  if (!commitRes.ok) throw new Error(`Commit HTTP ${commitRes.status}`);
  const commitSha = ((await commitRes.json()) as { sha: string }).sha;

  const branchRes = await fetch(`${api}/git/refs`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commitSha }),
  });
  if (!branchRes.ok) throw new Error(`Branch HTTP ${branchRes.status}`);

  const prRes = await fetch(`${api}/pulls`, {
    method: 'POST',
    headers: h,
    body: JSON.stringify({
      title: `[Upgrade Proposal] ${proposal.title}`,
      head: branch,
      base,
      body: md,
      draft: true,
    }),
  });
  if (!prRes.ok) throw new Error(`Draft PR HTTP ${prRes.status}`);
  const pr = (await prRes.json()) as { html_url: string };
  return pr.html_url;
}

// ------------------------------------------------ Snapshots & Rollback (non-secret only)
export function listSnapshots(): ConfigSnapshot[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SNAPSHOTS_KEY) : null;
    return raw ? (JSON.parse(raw) as ConfigSnapshot[]) : [];
  } catch {
    return [];
  }
}

export function createConfigSnapshot(label: string): ConfigSnapshot {
  const entries: Record<string, string> = {};
  if (typeof localStorage !== 'undefined') {
    for (const k of SNAPSHOT_KEYS) {
      const v = localStorage.getItem(k);
      if (v !== null) entries[k] = v;
    }
  }
  const snap: ConfigSnapshot = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    label: label.trim() || `Snapshot ${new Date().toLocaleString()}`,
    created: Date.now(),
    entries,
    keyCount: Object.keys(entries).length,
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify([snap, ...listSnapshots()].slice(0, 15)));
    }
  } catch {
    /* ignore */
  }
  return snap;
}

export function restoreConfigSnapshot(id: string): number {
  const snap = listSnapshots().find((s) => s.id === id);
  if (!snap) throw new Error('Snapshot not found.');
  let restored = 0;
  if (typeof localStorage !== 'undefined') {
    for (const [k, v] of Object.entries(snap.entries)) {
      if (!SNAPSHOT_KEYS.includes(k)) continue;
      localStorage.setItem(k, v);
      restored++;
    }
  }
  return restored;
}

export function deleteSnapshot(id: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(listSnapshots().filter((s) => s.id !== id)));
    }
  } catch {
    /* ignore */
  }
}

export async function fetchRepoChangelog(slug: string): Promise<string> {
  if (!isRepoSlug(slug)) throw new Error('Repo "owner/name" format me do.');
  const headers = await ghAuthHeaders();
  const res = await fetch(`https://api.github.com/repos/${slug.trim()}/contents/CHANGELOG.md`, {
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`CHANGELOG.md HTTP ${res.status}`);
  const j = (await res.json()) as { content?: string };
  return atob((j.content || '').replace(/\s+/g, ''));
}

export async function runSelfDiagnostics(): Promise<DiagnosticRow[]> {
  const rows: DiagnosticRow[] = [];
  // 1. Version
  const ver = await getInstalledVersion().catch(() => ({ version: '?', versionCode: 0 }));
  rows.push({ name: 'Installed Version', ok: ver.version !== '?', detail: `v${ver.version} (code ${ver.versionCode})` });
  // 2. LocalStorage R/W
  try {
    const k = '__jarvis_diag__';
    localStorage.setItem(k, '1');
    const ok = localStorage.getItem(k) === '1';
    localStorage.removeItem(k);
    rows.push({ name: 'Local Storage RW', ok, detail: ok ? 'Healthy' : 'Read mismatch' });
  } catch (e) {
    rows.push({ name: 'Local Storage RW', ok: false, detail: e instanceof Error ? e.message : String(e) });
  }
  // 3. AI Key Pool
  try {
    const pool = await loadPool();
    rows.push({ name: 'AI Key Pool', ok: pool.length > 0, detail: `${pool.length} key(s) configured` });
  } catch {
    rows.push({ name: 'AI Key Pool', ok: false, detail: 'Could not read Keystore pool' });
  }
  // 4. Native Automation Bridge
  try {
    const st = await UltronAutomation.status();
    rows.push({
      name: 'Automation Bridge',
      ok: !!st.accessibility || !!st.notifications,
      detail: `Accessibility: ${st.accessibility ? 'ON' : 'OFF'} · Notifications: ${st.notifications ? 'ON' : 'OFF'}`,
    });
  } catch {
    rows.push({ name: 'Automation Bridge', ok: false, detail: 'Web preview / bridge unavailable' });
  }
  // 5. Device Telemetry
  try {
    const tel = await DeviceControl.getTelemetry();
    rows.push({
      name: 'Device Telemetry',
      ok: true,
      detail: `Battery ${tel.battery.pct ?? '?'}% · RAM ${tel.ram.pct}% · Storage ${tel.storage.pct}%`,
    });
  } catch {
    rows.push({ name: 'Device Telemetry', ok: false, detail: 'Android plugin unavailable in browser' });
  }
  // 6. Rollback Snapshot Count
  const snaps = listSnapshots();
  rows.push({ name: 'Rollback Snapshots', ok: snaps.length > 0, detail: `${snaps.length} saved snapshot(s)` });
  return rows;
}

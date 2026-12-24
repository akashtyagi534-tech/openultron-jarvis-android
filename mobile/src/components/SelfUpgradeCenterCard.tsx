/**
 * JARVIS ULTRA Phase 5 — Controlled Self-Upgrade Center Card.
 * Mounted inside `UpgradeTab` (SuperAgent.tsx) without modifying existing flows.
 */
import { useState } from 'react';
import { Activity, ArchiveRestore, FileDiff, PackageSearch, ScrollText } from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import {
  checkRepoDependencies,
  createConfigSnapshot,
  createProposalDraftPr,
  deleteSnapshot,
  fetchRepoChangelog,
  listSnapshots,
  loadProposals,
  restoreConfigSnapshot,
  runSelfDiagnostics,
  saveProposals,
  scanRepoModules,
  validateProposalSafety,
  type ConfigSnapshot,
  type DependencyRow,
  type DiagnosticRow,
  type ModuleInventory,
  type UpgradeProposal,
} from '../lib/upgrade/engine';
import { computeLineDiff } from '../lib/dev/workbench';
import { GITHUB_TOKEN_KEY, getGithubBase, getGithubRepo } from '../lib/jarvis-settings';
import { SecureKeys } from '../lib/secure-keys';
import { ConfirmButton, Section, msg, openLink } from './superagent/ui';
import { RecentTapsDiagnosticsCard } from './RecentTapsDiagnosticsCard';

export function SelfUpgradeCenterCard() {
  useLang();
  const repo = getGithubRepo();
  const [inventory, setInventory] = useState<ModuleInventory | null>(null);
  const [deps, setDeps] = useState<DependencyRow[]>([]);
  const [proposals, setProposals] = useState<UpgradeProposal[]>(loadProposals);
  const [snaps, setSnaps] = useState<ConfigSnapshot[]>(listSnapshots);
  const [changelog, setChangelog] = useState('');
  const [diags, setDiags] = useState<DiagnosticRow[]>([]);

  const [title, setTitle] = useState('');
  const [what, setWhat] = useState('');
  const [why, setWhy] = useState('');
  const [risks, setRisks] = useState('Low');
  const [oldCode, setOldCode] = useState('// old code');
  const [newCode, setNewCode] = useState('// new code');
  const [snapLabel, setSnapLabel] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const addProposal = () => {
    setErr('');
    if (!title.trim() || !what.trim()) return;
    const p: UpgradeProposal = {
      id: `prop-${Date.now()}`,
      title: title.trim(),
      what: what.trim(),
      why: why.trim() || 'Improve reliability & UX',
      benefits: 'Additive improvement with rollback safety',
      risks: risks.trim() || 'Low',
      dependencies: 'None',
      permissionsNeeded: 'None',
      effort: 'medium',
      backupNote: 'Pre-upgrade git tag + non-secret config snapshot',
      testPlan: 'tsc --noEmit, vitest run, npm run build, npx cap sync android',
      oldSnippet: oldCode,
      newSnippet: newCode,
      status: 'draft',
      created: Date.now(),
    };
    const next = [p, ...proposals];
    saveProposals(next);
    setProposals(next);
    setTitle('');
    setWhat('');
    setWhy('');
    setNote(`Saved proposal: ${p.title}`);
  };

  const openPr = async (p: UpgradeProposal) => {
    setErr('');
    try {
      const { value: token } = await SecureKeys.get({ key: GITHUB_TOKEN_KEY }).catch(() => ({ value: null }));
      if (!token) throw new Error('GitHub token Settings me save karo ("repo" scope).');
      const url = await createProposalDraftPr(p, { repo, token, base: getGithubBase() });
      const next = proposals.map((x) => (x.id === p.id ? { ...x, status: 'pr_created' as const, prUrl: url } : x));
      saveProposals(next);
      setProposals(next);
      setNote(`Draft PR opened (never auto-merged): ${url}`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const diffPreview = computeLineDiff(oldCode, newCode);

  return (
    <Section
      title={bi('Controlled Self-Upgrade Center', 'Controlled Self-Upgrade Center')}
      hint={bi('Module inventory, dependency freshness, diff-previewed Upgrade Proposals (draft PR only), non-secret config snapshots & rollback, changelog, and post-upgrade diagnostics. Zero auto-merge.', 'Audit, dependency check, diff proposal -> draft PR, snapshot backup/rollback, changelog aur self-diagnostics.')}
    >
      <div className="sa-card">
        <div className="sa-row">
          <button type="button" className="sa-btn sm" onClick={() => void scanRepoModules(repo).then(setInventory).catch((e) => setErr(msg(e)))}>
            <PackageSearch size={13} aria-hidden /> Scan Modules
          </button>
          <button type="button" className="sa-btn sm" onClick={() => void checkRepoDependencies(repo).then(setDeps).catch((e) => setErr(msg(e)))}>
            Check Dependencies
          </button>
          <button type="button" className="sa-btn sm" onClick={() => void fetchRepoChangelog(repo).then(setChangelog).catch((e) => setErr(msg(e)))}>
            <ScrollText size={13} aria-hidden /> Load Changelog
          </button>
          <button type="button" className="sa-btn sm primary" onClick={() => void runSelfDiagnostics().then(setDiags).catch((e) => setErr(msg(e)))}>
            <Activity size={13} aria-hidden /> Self-Diagnostics
          </button>
        </div>

        {inventory && (
          <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>{inventory.repo}</b> (`{inventory.branch}`): {inventory.totalFiles} files · {inventory.javaFiles} Java · {inventory.components} components · {inventory.libModules} lib · {inventory.testFiles} tests · {inventory.workflows} workflows
          </div>
        )}

        {deps.length > 0 && (
          <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>Dependency Freshness ({deps.filter((d) => d.outdated).length} outdated)</b>
            {deps.map((d) => (
              <div key={d.name}>
                {d.outdated ? '⚠' : '✓'} <b>{d.name}</b>: {d.current} → {d.latest ?? '?'}
              </div>
            ))}
          </div>
        )}

        {diags.length > 0 && (
          <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>Post-Upgrade Diagnostics</b>
            {diags.map((d, i) => (
              <div key={i} className={d.ok ? 'sa-ok' : 'sa-err'}>
                {d.ok ? '✓' : '✗'} <b>{d.name}:</b> {d.detail}
              </div>
            ))}
          </div>
        )}

        <RecentTapsDiagnosticsCard />

        <hr style={{ opacity: 0.15 }} />
        <small><b><FileDiff size={12} aria-hidden /> Create Upgrade Proposal (+{diffPreview.added} / -{diffPreview.removed})</b></small>
        <input className="sa-in" placeholder="Proposal title…" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div className="sa-grid2">
          <input className="sa-in" placeholder="What changes…" value={what} onChange={(e) => setWhat(e.target.value)} />
          <input className="sa-in" placeholder="Why / benefit…" value={why} onChange={(e) => setWhy(e.target.value)} />
        </div>
        <input className="sa-in" placeholder="Risks…" value={risks} onChange={(e) => setRisks(e.target.value)} />
        <div className="sa-grid2">
          <textarea className="sa-in" rows={2} value={oldCode} onChange={(e) => setOldCode(e.target.value)} aria-label="Old snippet" />
          <textarea className="sa-in" rows={2} value={newCode} onChange={(e) => setNewCode(e.target.value)} aria-label="New snippet" />
        </div>
        <button type="button" className="sa-btn sm primary" disabled={!title.trim() || !what.trim()} onClick={addProposal}>Save Proposal</button>

        {proposals.map((p) => {
          const check = validateProposalSafety(p);
          return (
            <div key={p.id} className="sa-card" style={{ padding: 8, fontSize: 11 }}>
              <div className="sa-item-head">
                <b>{p.title}</b>
                <span className={`sa-badge ${p.status === 'pr_created' ? 'on' : ''}`}>{p.status}</span>
              </div>
              <p className="sa-hint">{p.what} · Risks: {p.risks}</p>
              {!check.safe && <p className="sa-err">{check.warnings.join(' ')}</p>}
              <div className="sa-row">
                {check.safe && p.status !== 'pr_created' && (
                  <ConfirmButton className="sa-btn sm primary" label="Open Draft PR" confirm="Confirm Draft PR" onConfirm={() => void openPr(p)} />
                )}
                {p.prUrl && <button type="button" className="sa-link" onClick={() => openLink(p.prUrl!)}>View PR</button>}
                <button
                  type="button"
                  className="sa-btn sm danger"
                  onClick={() => {
                    const next = proposals.filter((x) => x.id !== p.id);
                    saveProposals(next);
                    setProposals(next);
                  }}
                >
                  Del
                </button>
              </div>
            </div>
          );
        })}

        <hr style={{ opacity: 0.15 }} />
        <small><b><ArchiveRestore size={12} aria-hidden /> Config Snapshots & Rollback (Non-Secret Only)</b></small>
        <div className="sa-row">
          <input className="sa-in" placeholder="Snapshot label (e.g. Before v1.2.35)…" value={snapLabel} onChange={(e) => setSnapLabel(e.target.value)} />
          <button
            type="button"
            className="sa-btn sm"
            onClick={() => {
              const s = createConfigSnapshot(snapLabel);
              setSnapLabel('');
              setSnaps(listSnapshots());
              setNote(`Snapshot saved (${s.keyCount} safe config keys).`);
            }}
          >
            Save Snapshot
          </button>
        </div>
        {snaps.map((s) => (
          <div key={s.id} className="sa-item-head" style={{ fontSize: 11 }}>
            <span><b>{s.label}</b> · {s.keyCount} keys · {new Date(s.created).toLocaleString()}</span>
            <div className="sa-row">
              <ConfirmButton
                className="sa-btn sm"
                label="Rollback"
                confirm="Confirm Restore"
                onConfirm={() => {
                  try {
                    const n = restoreConfigSnapshot(s.id);
                    setNote(`Restored ${n} config entries from "${s.label}".`);
                  } catch (e) {
                    setErr(msg(e));
                  }
                }}
              />
              <button type="button" className="sa-btn sm danger" onClick={() => { deleteSnapshot(s.id); setSnaps(listSnapshots()); }}>×</button>
            </div>
          </div>
        ))}

        {changelog && <pre className="sa-card" style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 200, overflow: 'auto' }}>{changelog.slice(0, 6000)}</pre>}
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

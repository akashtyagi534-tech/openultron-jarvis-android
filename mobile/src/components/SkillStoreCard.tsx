import { useEffect, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import {
  DEFAULT_SKILL_STORE_BRANCH,
  DEFAULT_SKILL_STORE_REPO,
  SKILL_STORE_CHANGED_EVENT,
  SKILL_STORE_PRESETS,
  fetchSkillStoreIndex,
  installOrUpdateStoreSkill,
  listInstalledStoreSkills,
  loadSkillStoreConfig,
  removeInstalledStoreSkill,
  saveSkillStoreConfig,
  setInstalledStoreSkillEnabled,
  syncAutoUpdateStoreSkills,
  type InstalledStoreSkill,
  type SkillStoreConfig,
  type SkillStoreEntry,
} from '../lib/skills/skillStore';

export type SkillStoreCardProps = {
  initialCatalog?: SkillStoreEntry[];
  initialInstalled?: InstalledStoreSkill[];
};

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Settings -> Skills Store card backed by the user's public GitHub companion
 * repo (`akashtyagi534-tech/dilruba-jarvis-skills`).
 * Verifies LF-normalized SHA-256 hashes before installing and blocks unsafe
 * executable script types on Android.
 */
export function SkillStoreCard({ initialCatalog, initialInstalled }: SkillStoreCardProps) {
  const [cfg, setCfg] = useState<SkillStoreConfig>(loadSkillStoreConfig);
  const [repoInput, setRepoInput] = useState(cfg.repo);
  const [branchInput, setBranchInput] = useState(cfg.branch);
  const [catalog, setCatalog] = useState<SkillStoreEntry[]>(initialCatalog ?? []);
  const [installed, setInstalled] = useState<InstalledStoreSkill[]>(initialInstalled ?? listInstalledStoreSkills);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const sync = () => setInstalled(listInstalledStoreSkills());
    if (typeof window === 'undefined') return;
    window.addEventListener(SKILL_STORE_CHANGED_EVENT, sync);
    return () => window.removeEventListener(SKILL_STORE_CHANGED_EVENT, sync);
  }, []);

  const refreshCatalog = async (autoCheck = true, override?: { repo: string; branch: string }) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const nextCfg = saveSkillStoreConfig({
        repo: override?.repo ?? (repoInput.trim() || DEFAULT_SKILL_STORE_REPO),
        branch: override?.branch ?? (branchInput.trim() || DEFAULT_SKILL_STORE_BRANCH),
      });
      setCfg(nextCfg);
      setRepoInput(nextCfg.repo);
      setBranchInput(nextCfg.branch);
      const index = await fetchSkillStoreIndex(nextCfg);
      setCatalog(index.skills);
      if (autoCheck && nextCfg.autoUpdate && listInstalledStoreSkills().length > 0) {
        const synced = await syncAutoUpdateStoreSkills(nextCfg);
        setInstalled(listInstalledStoreSkills());
        if (synced.updated.length) {
          setNotice(`Catalog refreshed · Auto-updated: ${synced.updated.join(', ')}`);
        } else if (synced.failed.length) {
          setError(`Auto-update skipped (${synced.failed.map((f) => `${f.name}: ${f.error}`).join('; ')})`);
        } else {
          setNotice(`${index.skills.length} skills loaded from ${nextCfg.repo}.`);
        }
      } else {
        setNotice(`${index.skills.length} skills loaded from ${nextCfg.repo}.`);
      }
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!initialCatalog) {
      void refreshCatalog(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleInstall = async (entry: SkillStoreEntry) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await installOrUpdateStoreSkill(entry, cfg);
      setInstalled(listInstalledStoreSkills());
      setNotice(`Installed "${saved.name}" v${saved.version} (SHA-256 verified).`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = (name: string, next: boolean) => {
    setInstalled(setInstalledStoreSkillEnabled(name, next));
  };

  const handleRemove = (name: string) => {
    setInstalled(removeInstalledStoreSkill(name));
    setNotice(`Removed "${name}".`);
  };

  const installedMap = new Map(installed.map((s) => [s.name, s]));

  return (
    <section className="mx-sec" aria-label="Skills Store">
      <header className="mx-head">
        <h3>Skills Store</h3>
        <span className="mx-badge mx-ok" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <ShieldCheck size={11} aria-hidden /> {installed.filter((s) => s.enabled).length} Active
        </span>
      </header>
      <p className="mx-hint">
        Clean-room SKILL.md playbooks from GitHub. Triggers (&le;140 chars) stay in prompt; full steps load on demand via <code>use_skill</code> after LF-normalized SHA-256 verification.
      </p>

      <div className="mx-card" style={{ gap: 8, padding: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }} role="group" aria-label="Skill catalog presets">
          {SKILL_STORE_PRESETS.map((preset) => {
            const active = repoInput.trim().toLowerCase() === preset.repo.toLowerCase();
            return (
              <button
                key={preset.id}
                type="button"
                className={active ? 'mx-primary' : 'mx-secondary'}
                disabled={busy}
                style={{ minHeight: 28, padding: '0 9px', fontSize: 10.5 }}
                onClick={() => void refreshCatalog(true, { repo: preset.repo, branch: preset.branch })}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 6 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5 }}>
            <span>GitHub Repo (owner/repo)</span>
            <input
              value={repoInput}
              onChange={(e) => setRepoInput(e.target.value)}
              placeholder={DEFAULT_SKILL_STORE_REPO}
              style={{
                height: 36,
                padding: '0 9px',
                borderRadius: 9,
                border: '1px solid var(--edge, rgba(255,255,255,.15))',
                background: 'rgba(0,0,0,.25)',
                color: 'inherit',
                fontSize: 12,
              }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5 }}>
            <span>Branch</span>
            <input
              value={branchInput}
              onChange={(e) => setBranchInput(e.target.value)}
              placeholder="main"
              style={{
                height: 36,
                padding: '0 9px',
                borderRadius: 9,
                border: '1px solid var(--edge, rgba(255,255,255,.15))',
                background: 'rgba(0,0,0,.25)',
                color: 'inherit',
                fontSize: 12,
              }}
            />
          </label>
        </div>

        <div className="mx-row" style={{ gap: 8 }}>
          <label style={{ display: 'inline-flex', flexDirection: 'row', alignItems: 'center', gap: 6, fontSize: 12, color: 'inherit' }}>
            <input
              type="checkbox"
              checked={cfg.autoUpdate}
              style={{ width: 15, height: 15 }}
              onChange={(e) => setCfg(saveSkillStoreConfig({ autoUpdate: e.target.checked }))}
            />
            <span>Auto-update on stamp change</span>
          </label>
          <button
            type="button"
            className="mx-secondary"
            style={{ minHeight: 32, padding: '0 10px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4 }}
            disabled={busy}
            onClick={() => void refreshCatalog(true)}
          >
            <RefreshCw size={12} aria-hidden /> {busy ? 'Syncing…' : 'Refresh'}
          </button>
        </div>

        {notice && <p className="mx-note" style={{ fontSize: 11.5, margin: 0 }}>{notice}</p>}
        {error && <p className="mx-error" style={{ fontSize: 11.5, margin: 0, padding: '6px 9px' }}>{error}</p>}

        {catalog.length === 0 ? (
          <p className="mx-hint" style={{ fontSize: 11.5, margin: 0 }}>
            Tap Refresh to fetch <code>index.json</code> from {repoInput}.
          </p>
        ) : (
          <ul className="mx-caps" style={{ gap: 6 }}>
            {catalog.map((entry) => {
              const local = installedMap.get(entry.name);
              const hasUpdate = Boolean(
                local && ((entry.updated && entry.updated !== local.updated) || (entry.sha256 && entry.sha256 !== local.sha256)),
              );
              return (
                <li key={entry.name} style={{ padding: '9px 11px', gap: 5 }}>
                  <div className="mx-cap-head" style={{ gap: 6 }}>
                    <b style={{ fontSize: 12.5 }}>{entry.name}</b>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {local && !hasUpdate && (
                        <span className="mx-badge mx-ok" style={{ fontSize: 9.5, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <CheckCircle2 size={10} aria-hidden /> Verified
                        </span>
                      )}
                      {hasUpdate && (
                        <span className="mx-badge mx-warn" style={{ fontSize: 9.5 }}>Update</span>
                      )}
                      {!local || hasUpdate ? (
                        <button
                          type="button"
                          className="mx-primary"
                          style={{ minHeight: 28, padding: '0 9px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          disabled={busy}
                          onClick={() => void handleInstall(entry)}
                        >
                          <Download size={11} aria-hidden /> {hasUpdate ? 'Update' : 'Install'}
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="mx-secondary"
                            style={{ minHeight: 28, padding: '0 8px', fontSize: 10.5 }}
                            onClick={() => handleToggle(entry.name, !local.enabled)}
                          >
                            {local.enabled ? 'ON' : 'OFF'}
                          </button>
                          <button
                            type="button"
                            className="mx-secondary"
                            aria-label={`Remove ${entry.name}`}
                            style={{ minHeight: 28, padding: '0 7px' }}
                            onClick={() => handleRemove(entry.name)}
                          >
                            <Trash2 size={11} aria-hidden />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <p style={{ fontSize: 11, margin: 0 }}>{entry.description}</p>
                  <small style={{ fontSize: 10, opacity: 0.68 }}>
                    v{entry.version} · {entry.type}
                    {entry.license ? ` · ${entry.license}` : ''}
                    {entry.category ? ` · ${entry.category}` : ''}
                    {entry.requirements.length ? ` · perms: ${entry.requirements.join(', ')}` : ' · offline'}
                    {' · '}Updated {entry.updated || '—'}
                    {entry.sha256 ? ` · SHA ${entry.sha256.slice(0, 8)}…` : ''}
                  </small>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * Visible GitHub Repo Registry dialog.
 *
 * Opened directly from the main HUD button ("GitHub Repo Registry") and from
 * the Android Settings drawer. Lets the user paste a GitHub repo URL and a
 * secure GITHUB_TOKEN, indexes the repo read-only (README + top-level tree via
 * GitHub API/raw — no clone), and shows/exports `repo_registry.json`.
 *
 * The token is stored through SecureKeys (Android Keystore AES-GCM) and is
 * never logged or rendered back into the UI.
 */
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, GitBranch, KeyRound, Loader2, Trash2, X } from 'lucide-react';
import {
  REPO_REGISTRY_EVENT,
  getGitHubToken,
  ingestGitHubRepo,
  loadRepoRegistry,
  removeRepoFromRegistry,
  type RepoRegistryEntry,
} from '../lib/repos/githubRegistry';
import { GITHUB_TOKEN_KEY } from '../lib/jarvis-settings';
import { SecureKeys } from '../lib/secure-keys';

export const OPEN_REPO_DIALOG_EVENT = 'ultron:open-github-repo-dialog';

/** Open the dialog from anywhere (e.g. the Settings drawer button). */
export function openGitHubRepoDialog(): void {
  try {
    window.dispatchEvent(new CustomEvent(OPEN_REPO_DIALOG_EVENT));
  } catch {
    /* ignore */
  }
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function GitHubRepoRegistryDialog({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<RepoRegistryEntry[]>(() => loadRepoRegistry());
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [hasSavedToken, setHasSavedToken] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [showJson, setShowJson] = useState(false);

  const refresh = () => setEntries(loadRepoRegistry());

  useEffect(() => {
    refresh();
    const onRegistry = () => refresh();
    window.addEventListener(REPO_REGISTRY_EVENT, onRegistry);
    void SecureKeys.get({ key: GITHUB_TOKEN_KEY })
      .then((res) => setHasSavedToken(!!res?.value?.trim()))
      .catch(() => undefined);
    return () => window.removeEventListener(REPO_REGISTRY_EVENT, onRegistry);
  }, []);

  const saveToken = async (): Promise<boolean> => {
    const trimmed = token.trim();
    if (!trimmed) throw new Error('Enter a GitHub token first (ghp_… or github_pat_…).');
    await SecureKeys.set({ key: GITHUB_TOKEN_KEY, value: trimmed });
    setHasSavedToken(true);
    setToken('');
    return true;
  };

  const onSaveToken = async () => {
    if (busy) return;
    setBusy('token');
    setError('');
    setNote('');
    try {
      await saveToken();
      setNote('GITHUB_TOKEN saved securely in the Android Keystore. It is never shown or logged.');
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy('');
    }
  };

  const onIngest = async () => {
    if (busy) return;
    const repoUrl = url.trim();
    const typedToken = token.trim();
    setError('');
    setNote('');
    if (!repoUrl) {
      setError('Paste a GitHub repository URL (https://github.com/owner/repo or owner/repo).');
      return;
    }
    setBusy('ingest');
    try {
      if (typedToken) {
        await SecureKeys.set({ key: GITHUB_TOKEN_KEY, value: typedToken });
        setHasSavedToken(true);
        setToken('');
      }
      const entry = await ingestGitHubRepo(repoUrl, {
        getToken: async () => typedToken || (await getGitHubToken()),
      });
      setNote(
        `Indexed ${entry.name} (read-only) — README ${entry.readme_chars ?? 0} chars, ${
          entry.top_level?.length ?? 0
        } top-level items. Stored in repo_registry.json.`,
      );
      setUrl('');
      refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy('');
    }
  };

  const onExport = () => {
    try {
      const json = JSON.stringify(entries, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = 'repo_registry.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      setShowJson(true);
      setNote('repo_registry.json export started (copy also shown below).');
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <div className="ghr-scrim" onClick={onClose}>
      <style>{CSS}</style>
      <section
        className="ghr-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="GitHub Repo Registry"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ghr-head">
          <div>
            <h2>
              <GitBranch size={16} aria-hidden /> GitHub Repo Registry
            </h2>
            <p>Add a repo URL and secure GITHUB_TOKEN. Ingest is read-only (README + top-level tree only).</p>
          </div>
          <button type="button" className="ghr-x" onClick={onClose} aria-label="Close GitHub Repo Registry">
            <X size={18} />
          </button>
        </header>

        <div className="ghr-field">
          <label htmlFor="ghr-url">GitHub repo URL</label>
          <input
            id="ghr-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/akashtyagi534-tech/public-apis"
          />
        </div>

        <div className="ghr-field">
          <label htmlFor="ghr-token">
            <KeyRound size={12} aria-hidden /> GITHUB_TOKEN {hasSavedToken ? '(saved securely — leave empty to keep)' : ''}
          </label>
          <input
            id="ghr-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="ghp_… or github_pat_… (stored in Android Keystore)"
          />
          <small>
            Used only as <code>Authorization: Bearer …</code> for GitHub API/raw requests. Never logged. Leave empty to use the
            saved token / GITHUB_TOKEN env.
          </small>
        </div>

        <div className="ghr-actions">
          <button type="button" className="ghr-btn ghr-primary" onClick={() => void onIngest()} disabled={!!busy}>
            {busy === 'ingest' ? <Loader2 size={14} className="ghr-spin" /> : <GitBranch size={14} />}
            {busy === 'ingest' ? 'Indexing…' : 'Add to repo_registry'}
          </button>
          <button type="button" className="ghr-btn" onClick={() => void onSaveToken()} disabled={!!busy || !token.trim()}>
            {busy === 'token' ? <Loader2 size={14} className="ghr-spin" /> : <KeyRound size={14} />}
            Save token only
          </button>
          <button type="button" className="ghr-btn" onClick={onExport} disabled={!entries.length}>
            <Download size={14} /> Export repo_registry.json
          </button>
        </div>

        {error && (
          <div className="ghr-error" role="alert">
            <AlertTriangle size={14} aria-hidden /> {error}
          </div>
        )}
        {note && (
          <div className="ghr-note" role="status">
            <CheckCircle2 size={14} aria-hidden /> {note}
          </div>
        )}

        <div className="ghr-list-head">
          <b>repo_registry.json</b>
          <span>{entries.length} repo(s)</span>
        </div>
        {entries.length === 0 ? (
          <p className="ghr-empty">No repositories indexed yet. Paste a GitHub URL above and tap “Add to repo_registry”.</p>
        ) : (
          <ul className="ghr-list">
            {entries.map((e) => (
              <li key={e.name}>
                <div>
                  <b>{e.name}</b>
                  <span>
                    {e.default_branch} · indexed {e.last_indexed.slice(0, 10)} · tags: {e.tags.join(', ') || 'none'}
                  </span>
                  <small>{e.purpose}</small>
                </div>
                <button
                  type="button"
                  className="ghr-x"
                  aria-label={`Remove ${e.name}`}
                  onClick={() => {
                    removeRepoFromRegistry(e.name);
                    refresh();
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}

        {showJson && (
          <pre className="ghr-json" aria-label="repo_registry.json contents">
            {JSON.stringify(entries, null, 2)}
          </pre>
        )}
      </section>
    </div>
  );
}

const CSS = `
.ghr-scrim{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.72);overflow-y:auto}
.ghr-dialog{width:min(560px,100%);max-height:calc(100vh - 32px);overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding:18px 20px;border-radius:18px;border:1px solid var(--line,rgba(255,255,255,.16));background:#08131b;color:var(--text,#ffe8e4);box-shadow:0 24px 80px rgba(0,0,0,.7);font:14px/1.5 "Segoe UI Variable","Segoe UI",system-ui,sans-serif}
.ghr-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.ghr-head h2{margin:0;display:flex;align-items:center;gap:8px;font:600 15px/1.2 "Cascadia Mono",Consolas,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--acc,#ff2a1f)}
.ghr-head p{margin:6px 0 0;font-size:12px;line-height:1.45;color:var(--muted,#cdaea9)}
.ghr-x{flex:none;display:grid;place-items:center;width:38px;height:38px;border:1px solid var(--line,rgba(255,255,255,.16));border-radius:10px;background:transparent;color:var(--text,#ffe8e4);cursor:pointer}
.ghr-field{display:flex;flex-direction:column;gap:6px}
.ghr-field label{display:flex;align-items:center;gap:6px;font-size:12px;letter-spacing:.04em;color:var(--muted,#cdaea9)}
.ghr-field input{width:100%;min-height:46px;padding:0 12px;border-radius:12px;border:1px solid var(--line,rgba(255,255,255,.16));background:#0a1922;color:var(--text,#ffe8e4);font-size:15px}
.ghr-field small{font-size:11px;line-height:1.4;color:var(--muted,#cdaea9)}
.ghr-field code{font-size:11px}
.ghr-actions{display:flex;flex-wrap:wrap;gap:8px}
.ghr-btn{flex:1;min-width:140px;min-height:46px;display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:0 12px;border-radius:12px;border:1px solid var(--line,rgba(255,255,255,.16));background:rgba(255,255,255,.06);color:var(--text,#ffe8e4);font-size:13px;cursor:pointer}
.ghr-btn:disabled{opacity:.45;cursor:default}
.ghr-primary{background:var(--acc,#ff2a1f);border-color:transparent;color:#fff;font-weight:600}
.ghr-error,.ghr-note{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border-radius:12px;font-size:12px;line-height:1.45;overflow-wrap:anywhere}
.ghr-error{background:rgba(255,42,31,.14);border:1px solid rgba(255,42,31,.45);color:#ffb4a8}
.ghr-note{background:rgba(75,224,138,.12);border:1px solid rgba(75,224,138,.4);color:#9df0bd}
.ghr-list-head{display:flex;align-items:baseline;justify-content:space-between;font-size:12px}
.ghr-list-head span{color:var(--muted,#cdaea9)}
.ghr-empty{margin:0;font-size:12px;color:var(--muted,#cdaea9)}
.ghr-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.ghr-list li{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.05);border:1px solid var(--line,rgba(255,255,255,.1))}
.ghr-list li>div{display:flex;flex-direction:column;gap:2px;min-width:0}
.ghr-list b{font-size:13px;overflow-wrap:anywhere}
.ghr-list span,.ghr-list small{font-size:11px;color:var(--muted,#cdaea9);overflow-wrap:anywhere}
.ghr-json{margin:0;max-height:180px;overflow:auto;padding:10px 12px;border-radius:12px;background:rgba(0,0,0,.4);font:11px/1.45 "Cascadia Mono",Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.ghr-spin{animation:ghr-rot 1s linear infinite}
@keyframes ghr-rot{to{transform:rotate(360deg)}}
`;

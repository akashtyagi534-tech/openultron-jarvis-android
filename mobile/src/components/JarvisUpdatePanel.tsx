import { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { AlertCircle, CheckCircle2, Download, Loader2, RefreshCw } from 'lucide-react';
import { APP_VERSION, APP_VERSION_CODE } from '../lib/version';
import {
  checkGitHubReleaseUpdate,
  downloadReleaseApk,
  getInstalledVersion,
  installUpdate,
  isAndroidCompatible,
  isNeedsInstallPermissionError,
  latestGitHubRelease,
  type AvailableReleaseUpdate,
  type InstalledVersion,
} from '../lib/updater';

type Phase = 'idle' | 'checking' | 'downloading' | 'installing';

export function JarvisUpdatePanel() {
  const [installed, setInstalled] = useState<InstalledVersion>({ version: APP_VERSION, versionCode: APP_VERSION_CODE });
  const [latestTag, setLatestTag] = useState('');
  const [latestPublished, setLatestPublished] = useState('');
  const [update, setUpdate] = useState<AvailableReleaseUpdate | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<{ got: number; total: number } | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const refreshInstalled = useCallback(async () => {
    try {
      const v = await getInstalledVersion();
      setInstalled(v);
    } catch {
      /* keep build-time version */
    }
  }, []);

  const refreshLatest = useCallback(async () => {
    try {
      const rel = await latestGitHubRelease();
      setLatestTag(rel.tag || '');
      setLatestPublished(rel.publishedAt ? rel.publishedAt.slice(0, 10) : '');
    } catch {
      /* offline is fine */
    }
  }, []);

  useEffect(() => {
    void refreshInstalled();
    void refreshLatest();
  }, [refreshInstalled, refreshLatest]);

  const checkForUpdates = async () => {
    setPhase('checking');
    setError('');
    setNote('');
    setUpdate(null);
    setProgress(null);
    try {
      const current = await getInstalledVersion();
      setInstalled(current);
      const rel = await latestGitHubRelease().catch(() => null);
      if (rel) {
        setLatestTag(rel.tag || '');
        setLatestPublished(rel.publishedAt ? rel.publishedAt.slice(0, 10) : '');
      }
      const found = await checkGitHubReleaseUpdate();
      if (!found) {
        setNote(
          `You are on the latest version — v${current.version} (build ${current.versionCode})${rel?.tag ? ` · GitHub latest ${rel.tag}` : ''}.`,
        );
        setPhase('idle');
        return;
      }
      setUpdate(found);
      setNote(`New version available: ${found.tag} (installed v${current.version}, build ${current.versionCode}). Tap “Update Jarvis”.`);
      setPhase('idle');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('idle');
    }
  };

  const updateJarvis = async () => {
    if (!update) {
      await checkForUpdates();
      return;
    }
    setError('');
    setNote('');
    if (!isAndroidCompatible(update.minAndroid, installed.sdkInt)) {
      setError('This release needs a newer Android version than the installed SDK.');
      return;
    }
    if (Capacitor.getPlatform() !== 'android') {
      try {
        window.open(update.apkUrl, '_blank', 'noopener,noreferrer');
        setNote(`Opened APK download in browser: ${update.apkUrl}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    setPhase('downloading');
    setProgress({ got: 0, total: update.size ?? 0 });
    try {
      const path = await downloadReleaseApk(update, (got, total) => setProgress({ got, total }));
      setPhase('installing');
      try {
        await installUpdate(path, update.version);
        setNote(`Android installer khul gaya (${update.tag}). Wahan confirm karke update finish karo.`);
      } catch (e) {
        if (isNeedsInstallPermissionError(e)) {
          setNote('Allow "Install unknown apps" for Ultron, then tap “Update Jarvis” again.');
        } else {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPhase('idle');
    }
  };

  const busy = phase !== 'idle';
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.got / progress.total) * 100)) : 0;

  return (
    <div className="rounded-lg p-4" style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>Jarvis Android app update</div>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-tertiary)' }}>
            Installed v{installed.version} (build {installed.versionCode})
            {latestTag ? ` · GitHub latest ${latestTag}` : ''}
            {latestPublished ? ` · ${latestPublished}` : ''}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void checkForUpdates()}
            disabled={busy}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, fontSize: 12,
              fontWeight: 500, cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1,
              background: 'var(--color-bg-tertiary)', color: 'var(--color-text)', border: '1px solid var(--color-border)',
            }}
          >
            {phase === 'checking' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {phase === 'checking' ? 'Checking…' : 'Check for Updates'}
          </button>
          <button
            type="button"
            onClick={() => void updateJarvis()}
            disabled={busy || (update !== null && phase === 'idle' && !isAndroidCompatible(update.minAndroid, installed.sdkInt))}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 8, fontSize: 12,
              fontWeight: 500, cursor: busy || !update ? 'default' : 'pointer',
              opacity: busy || !update ? 0.55 : 1,
              background: 'var(--color-accent)', color: '#fff', border: '1px solid transparent',
            }}
            title={update ? `Download and install ${update.tag}` : 'Check for updates first'}
          >
            {phase === 'downloading' || phase === 'installing' ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            {phase === 'downloading'
              ? `Downloading${progress && progress.total > 0 ? ` ${pct}%` : '…'}`
              : phase === 'installing'
                ? 'Opening installer…'
                : 'Update Jarvis'}
          </button>
        </div>
      </div>

      {update && (
        <div className="mt-3 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
          <span className="font-medium" style={{ color: 'var(--color-text)' }}>{update.tag}</span>
          {update.size ? ` · ${(update.size / (1024 * 1024)).toFixed(1)} MB` : ''}
          {` · ${update.apkName}`}
          {update.notes ? (
            <p className="mt-1 whitespace-pre-line" style={{ color: 'var(--color-text-tertiary)' }}>
              {update.notes.slice(0, 280)}
            </p>
          ) : null}
        </div>
      )}
      {(note || error) && (
        <div
          className="mt-3 flex items-start gap-2 text-xs rounded-md px-3 py-2"
          style={{
            background: error ? 'rgba(220,38,38,0.08)' : 'rgba(16,185,129,0.08)',
            color: error ? 'var(--color-error)' : 'var(--color-success)',
          }}
        >
          {error ? <AlertCircle size={14} style={{ marginTop: 1, flexShrink: 0 }} /> : <CheckCircle2 size={14} style={{ marginTop: 1, flexShrink: 0 }} />}
          <span className="break-words">{error || note}</span>
        </div>
      )}
    </div>
  );
}

export default JarvisUpdatePanel;

/**
 * Automatic GitHub Releases update prompt for Android.
 *
 * Checks on:
 *  - app launch (short delay so the HUD paints first)
 *  - setup / PC link / AI key completion (`CHECK_UPDATE_EVENT`)
 *  - returning to foreground (rate-limited, or immediately when returning from
 *    Android's "Install unknown apps" permission screen)
 *
 * Shows a single themed "Update Now" prompt when a newer build is published,
 * downloads the APK natively inside the app, and launches Android's installer.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Download, RefreshCw, X } from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import {
  CHECK_UPDATE_EVENT,
  audit,
  checkGitHubReleaseUpdate,
  downloadReleaseApk,
  getInstalledVersion,
  installUpdate,
  isNeedsInstallPermissionError,
  type AvailableReleaseUpdate,
  type InstalledVersion,
} from '../lib/updater';
import { ApkInstaller } from '../plugins/apk-installer';
import { APP_VERSION, APP_VERSION_CODE } from '../lib/version';

type PromptPhase = 'available' | 'downloading' | 'ready' | 'installing';

const DISMISSED_KEY = 'ultron.update.dismissed';
const CHECK_COOLDOWN_MS = 2 * 60 * 1000;

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const mb = (n?: number): string => (n ? `${(n / 1024 / 1024).toFixed(1)} MB` : '—');
const androidSdk = (): number | null => {
  const m = navigator.userAgent.match(/Android\s+(\d+)/i);
  return m ? Number(m[1]) : null;
};

export function AutoUpdatePrompt() {
  useLang();
  const [update, setUpdate] = useState<AvailableReleaseUpdate | null>(null);
  const [installed, setInstalled] = useState<InstalledVersion>({
    version: APP_VERSION,
    versionCode: APP_VERSION_CODE,
  });
  const [phase, setPhase] = useState<PromptPhase>('available');
  const [got, setGot] = useState(0);
  const [total, setTotal] = useState(0);
  const [apkPath, setApkPath] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [needsPerm, setNeedsPerm] = useState(false);

  const checkingRef = useRef(false);
  const lastCheckRef = useRef(0);
  const waitingForPermRef = useRef(false);
  const apkPathRef = useRef('');
  const updateRef = useRef<AvailableReleaseUpdate | null>(null);
  const phaseRef = useRef<PromptPhase>('available');

  apkPathRef.current = apkPath;
  updateRef.current = update;
  phaseRef.current = phase;

  const launchInstaller = useCallback(async (path: string, version: string) => {
    setError('');
    setNote('');
    setPhase('installing');
    try {
      await installUpdate(path, version);
      setNeedsPerm(false);
      waitingForPermRef.current = false;
      setNote(
        bi(
          'Android installer opened. Tap Update to finish.',
          'Android installer khul gaya. Finish karne ke liye Update tap karo.',
          'Android इंस्टॉलर खुल गया। पूरा करने के लिए Update दबाएँ।',
        ),
      );
      setPhase('ready');
    } catch (e) {
      if (isNeedsInstallPermissionError(e)) {
        setNeedsPerm(true);
        waitingForPermRef.current = true;
        setNote(
          bi(
            'Allow "Install unknown apps" for Ultron, then come back or tap Install Now.',
            'Ultron ke liye "Install unknown apps" allow karo, phir wapas aao ya Install Now tap karo.',
            'Ultron के लिए "Install unknown apps" अनुमति दें, फिर वापस आएँ या Install Now दबाएँ।',
          ),
        );
      } else {
        setError(msg(e));
      }
      setPhase('ready');
    }
  }, []);

  const check = useCallback(async (force = false) => {
    if (checkingRef.current) return;
    if (phaseRef.current === 'downloading' || phaseRef.current === 'installing') return;
    const now = Date.now();
    if (!force && now - lastCheckRef.current < CHECK_COOLDOWN_MS) return;
    checkingRef.current = true;
    lastCheckRef.current = now;
    try {
      const current = await getInstalledVersion();
      setInstalled(current);
      const found = await checkGitHubReleaseUpdate();
      if (!found) return;
      const key = `${found.version}:${found.versionCode ?? ''}`;
      if (!force && sessionStorage.getItem(DISMISSED_KEY) === key) return;
      if (updateRef.current?.version === found.version && updateRef.current?.versionCode === found.versionCode) {
        return;
      }
      setUpdate(found);
      setApkPath('');
      setError('');
      setNote('');
      setNeedsPerm(false);
      setGot(0);
      setTotal(found.size ?? 0);
      setPhase('available');
    } catch {
      // Silent background check: never interrupt launch if offline or rate-limited.
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    // 1. Check shortly after launch so the HUD renders immediately.
    const launchTimer = window.setTimeout(() => void check(true), 1200);
    // 2. Check right after setup / PC link / AI key save.
    const onTrigger = () => void check(true);
    window.addEventListener(CHECK_UPDATE_EVENT, onTrigger);
    // 3. Re-check on resume, and auto-continue install after unknown-apps toggle.
    let alive = true;
    const appSub = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (!alive || !isActive) return;
      if (waitingForPermRef.current && apkPathRef.current && updateRef.current) {
        void ApkInstaller.canInstall()
          .then(({ allowed }) => {
            if (allowed && alive && apkPathRef.current && updateRef.current) {
              void launchInstaller(apkPathRef.current, updateRef.current.version);
            }
          })
          .catch(() => undefined);
        return;
      }
      void check(false);
    });
    return () => {
      alive = false;
      window.clearTimeout(launchTimer);
      window.removeEventListener(CHECK_UPDATE_EVENT, onTrigger);
      void appSub.then((h) => h.remove()).catch(() => undefined);
    };
  }, [check, launchInstaller]);

  if (!update) return null;

  const compatible = !update.minAndroid || (androidSdk() ?? 99) >= update.minAndroid;
  const pct = total > 0 ? Math.min(100, Math.round((got / total) * 100)) : null;

  const dismiss = () => {
    const key = `${update.version}:${update.versionCode ?? ''}`;
    sessionStorage.setItem(DISMISSED_KEY, key);
    waitingForPermRef.current = false;
    setUpdate(null);
  };

  const startUpdate = async () => {
    if (apkPath) {
      await launchInstaller(apkPath, update.version);
      return;
    }
    audit('approved', `Update Now tapped for v${update.version}.`, update.version);
    setError('');
    setNote('');
    setGot(0);
    setTotal(update.size ?? 0);
    setPhase('downloading');
    try {
      const path = await downloadReleaseApk(update, (g, t) => {
        setGot(g);
        if (t > 0) setTotal(t);
      });
      setApkPath(path);
      await launchInstaller(path, update.version);
    } catch (e) {
      setError(msg(e));
      setPhase('available');
    }
  };

  return (
    <div className="au-scrim" role="dialog" aria-modal="true" aria-label={bi('Update available', 'Naya update available')}>
      <style>{CSS}</style>
      <div className="au-card">
        <header className="au-head">
          <div>
            <small>{bi('UPDATE AVAILABLE', 'NAYA UPDATE AVAILABLE', 'नया अपडेट उपलब्ध')}</small>
            <h3>v{update.version}</h3>
          </div>
          {phase !== 'downloading' && phase !== 'installing' && (
            <button type="button" className="au-close" onClick={dismiss} aria-label={bi('Later', 'Baad me')}>
              <X size={18} />
            </button>
          )}
        </header>

        <p className="au-meta">
          v{installed.version} → <b>v{update.version}</b>
          {update.size ? ` · ${mb(update.size)}` : ''}
        </p>

        {update.notes && <pre className="au-notes">{update.notes.slice(0, 1200)}</pre>}

        {!compatible && (
          <p className="au-err">
            {bi(
              `Needs Android ${update.minAndroid} or newer.`,
              `Ye update Android ${update.minAndroid} ya naya chahiye.`,
            )}
          </p>
        )}

        {phase === 'downloading' && (
          <div className="au-progress">
            <progress max={100} value={pct ?? undefined} />
            <span>
              {pct !== null ? `${pct}%` : bi('Downloading…', 'Download ho raha hai…')} · {mb(got)}
              {total > 0 ? ` / ${mb(total)}` : ''}
            </span>
          </div>
        )}

        {phase === 'installing' && (
          <p className="au-note">
            <RefreshCw size={14} className="au-spin" aria-hidden />{' '}
            {bi('Opening Android installer…', 'Android installer khul raha hai…')}
          </p>
        )}

        {note && <p className="au-note">{note}</p>}
        {error && <p className="au-err" role="alert">{error}</p>}

        <div className="au-actions">
          <button
            type="button"
            className="au-primary"
            disabled={!compatible || phase === 'downloading' || phase === 'installing'}
            onClick={() => void startUpdate()}
          >
            <Download size={16} aria-hidden />{' '}
            {phase === 'downloading'
              ? bi('Downloading…', 'Downloading…')
              : phase === 'ready' || needsPerm
                ? bi('Install Now', 'Install Now', 'अभी इंस्टॉल करें')
                : bi('Update Now', 'Update Now', 'अभी अपडेट करें')}
          </button>
          {phase !== 'downloading' && phase !== 'installing' && (
            <button type="button" className="au-secondary" onClick={dismiss}>
              {bi('Later', 'Baad me', 'बाद में')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const CSS = `
.au-scrim{position:fixed;inset:0;z-index:45;display:flex;align-items:flex-end;justify-content:center;padding:16px 16px max(env(safe-area-inset-bottom),20px);background:rgba(0,0,0,.64);backdrop-filter:blur(6px)}
.au-card{width:min(440px,100%);display:flex;flex-direction:column;gap:12px;padding:18px;border-radius:24px;background:var(--bg,#0b0f16);color:var(--text,#f5f7fa);border:1px solid color-mix(in srgb,var(--acc,#ff2a1f) 45%,transparent);box-shadow:0 20px 60px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.08)}
.au-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.au-head small{display:block;font:700 10px/1.2 "Geist Variable",system-ui,sans-serif;letter-spacing:.18em;color:var(--acc,#ff2a1f)}
.au-head h3{margin:4px 0 0;font:600 26px/1.1 "Geist Variable",system-ui,sans-serif}
.au-close{display:grid;place-items:center;width:36px;height:36px;border:0;border-radius:50%;background:rgba(255,255,255,.08);color:var(--text,#f5f7fa)}
.au-meta{margin:0;font-size:14px;color:var(--muted,#b6c0cc)}
.au-meta b{color:var(--text,#f5f7fa)}
.au-notes{margin:0;max-height:180px;overflow:auto;padding:10px 12px;border-radius:14px;background:rgba(255,255,255,.05);font:12.5px/1.45 "Geist Variable",system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text,#e6ebf2)}
.au-progress{display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--muted,#b6c0cc)}
.au-progress progress{width:100%;height:10px;border:0;border-radius:6px;overflow:hidden;background:rgba(255,255,255,.12)}
.au-progress progress::-webkit-progress-bar{background:rgba(255,255,255,.12)}
.au-progress progress::-webkit-progress-value{background:var(--acc,#ff2a1f)}
.au-note{margin:0;display:flex;align-items:center;gap:8px;font-size:13px;line-height:1.4;color:var(--text,#e6ebf2)}
.au-err{margin:0;padding:10px 12px;border-radius:12px;background:rgba(255,42,31,.16);border:1px solid rgba(255,42,31,.45);font-size:13px;line-height:1.4}
.au-actions{display:flex;gap:10px}
.au-primary,.au-secondary{flex:1;min-height:48px;display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:0 16px;border-radius:24px;font:600 15px "Geist Variable",system-ui,sans-serif;border:1px solid transparent}
.au-primary{background:var(--acc,#ff2a1f);color:#fff}
.au-primary:disabled{opacity:.5}
.au-secondary{flex:0 0 auto;min-width:96px;background:rgba(255,255,255,.08);color:var(--text,#f5f7fa);border-color:rgba(255,255,255,.14)}
.au-spin{animation:au-rot 1s linear infinite}
@keyframes au-rot{to{transform:rotate(360deg)}}
`;

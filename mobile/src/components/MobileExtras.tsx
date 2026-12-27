/**
 * Mobile-only additions to the HUD settings drawer:
 *  - language for the mobile surfaces (Hinglish by default)
 *  - the approval-based updater (signed manifest + checksum + audit log)
 *  - the honest capability list
 */
import { useEffect, useState } from 'react';
import { UltronAutomation } from '../plugins/automation';
import { useLang, bi, LANGS, setLang } from '../lib/i18n';
import {
  audit,
  checkForUpdate,
  checkGitHubReleaseUpdate,
  downloadReleaseApk,
  downloadUpdate,
  getInstalledVersion,
  GITHUB_REPO,
  installUpdate,
  isAndroidCompatible,
  isNeedsInstallPermissionError,
  latestGitHubRelease,
  getManifestUrl,
  setManifestUrl,
  getUpdatePublicKey,
  setUpdatePublicKey,
  readAudit,
  clearAudit,
  type AvailableReleaseUpdate,
  type InstalledVersion,
  type UpdateManifest,
} from '../lib/updater';
import { openExternal } from '../lib/platform';
import { APP_BUILD_TIME, APP_VERSION, APP_VERSION_CODE } from '../lib/version';
import { CAPABILITIES, AVAILABILITY_LABEL, GROUP_TITLE } from '../lib/capabilities';
import { OnboardingChecklist } from './SuperAgent';
import { SecurityAndSyncSettings } from './BossVoiceprintSettings';
import { PortalDeviceControlCard } from './PortalDeviceControlCard';
import { RemoteBridgeCard } from './RemoteBridgeCard';
import { AiControlCard } from './AiControlCard';
import { UltraFeatureHub } from './UltraFeatureHub';
import { openGitHubRepoDialog } from './GitHubRepoRegistryDialog';
import { openVoiceCloneDialog } from './VoiceCloneDialog';

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const fileSize = (n?: number): string => (n ? `${(n / 1024 / 1024).toFixed(1)} MB` : '—');

const when = (ts: number): string =>
  new Date(ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export type MobileExtrasProps = {
  onScreenVision?: () => void;
  bgRunning?: boolean;
  /** Live AccessibilityService.get() != null sync from native orbStatus(). */
  accessibilityLive?: boolean;
  onToggleBgService?: () => void;
  brainMode?: 'cloud' | 'privacy';
  onToggleBrainMode?: () => void;
  autonomousEnabled?: boolean;
  onToggleAutonomous?: () => void;
  keepScreenOn?: boolean;
  onToggleKeepScreenOn?: () => void;
  onOpenMeet?: () => void;
  onOpenNotes?: () => void;
  /** When true, omits secondary sections (rendered via MobileAdvancedExtras in the bottom accordion). */
  compactMainOnly?: boolean;
};

/** Secondary/heavy Settings sections mounted inside the collapsed-by-default "Advanced & Developer" accordion. */
export function MobileAdvancedExtras(p: Omit<MobileExtrasProps, 'compactMainOnly'> = {}) {
  useLang();
  const hasQuickControls = !!(
    p.onScreenVision ||
    p.onToggleBgService ||
    p.onToggleBrainMode ||
    p.onToggleAutonomous ||
    p.onOpenMeet ||
    p.onOpenNotes
  );
  return (
    <div className="mx-adv-inner">
      {hasQuickControls && (
        <section className="mx-sec" aria-label="Quick Controls">
          <header className="mx-head">
            <h3>Quick Controls</h3>
          </header>
          <p className="mx-hint">
            Rarely used controls moved out of the top bar to keep it compact on one screen.
          </p>
          <div className="mx-quick-grid">
            {p.onScreenVision && (
              <button type="button" className="mx-secondary" onClick={p.onScreenVision}>
                Screen Vision
              </button>
            )}
            {p.onToggleBgService && (
              <button
                type="button"
                className="mx-secondary"
                data-accessibility={p.accessibilityLive ? 'live' : 'off'}
                onClick={p.onToggleBgService}
              >
                {p.bgRunning ? 'Orb + BG voice: ON' : 'Orb + BG voice: OFF'}
              </button>
            )}
            <button
              type="button"
              className="mx-secondary"
              onClick={() => void UltronAutomation.openSettings({ what: 'assist' }).catch(() => undefined)}
            >
              Set as Default Assistant
            </button>
            {p.onToggleBgService && !p.accessibilityLive && (
              <p className="mx-hint" role="status">
                Accessibility service OFF hai — orb dikhega par live screen actions tab tak nahi chalenge. Settings me Ultron On karein.
              </p>
            )}
            {p.onToggleBrainMode && (
              <button type="button" className="mx-secondary" onClick={p.onToggleBrainMode}>
                {p.brainMode === 'privacy' ? 'Brain: LOCAL' : 'Brain: CLOUD'}
              </button>
            )}
            {p.onToggleAutonomous && (
              <button type="button" className="mx-secondary" onClick={p.onToggleAutonomous}>
                Auto mode: {p.autonomousEnabled ? 'ON' : 'OFF'}
              </button>
            )}
            {p.onToggleKeepScreenOn && (
              <button type="button" className="mx-secondary" onClick={p.onToggleKeepScreenOn}>
                Keep Screen On: {p.keepScreenOn !== false ? 'ON' : 'OFF'}
              </button>
            )}
            {p.onOpenMeet && (
              <button type="button" className="mx-secondary" onClick={p.onOpenMeet}>
                Agent Meet / War Room
              </button>
            )}
            {p.onOpenNotes && (
              <button type="button" className="mx-secondary" onClick={p.onOpenNotes}>
                Notes &amp; Routines
              </button>
            )}
          </div>
        </section>
      )}
      <section className="mx-sec" aria-label="GitHub Repo Registry">
        <header className="mx-head">
          <h3>GitHub Repo Registry</h3>
        </header>
        <p className="mx-hint">
          Add a GitHub repo URL and secure GITHUB_TOKEN. Read-only ingestion stores the repo in repo_registry.json.
        </p>
        <div className="mx-actions">
          <button type="button" className="mx-primary" onClick={openGitHubRepoDialog}>
            Open GitHub Repo Registry
          </button>
        </div>
      </section>
      <OnboardingChecklist />
      <AlwaysReadyPermissionsCard />
      <SecurityAndSyncSettings />
      <PortalDeviceControlCard />
      <AiControlCard />
      <section className="mx-sec" aria-label="JARVIS ULTRA Feature & Permission Hub">
        <UltraFeatureHub />
      </section>
      <CapabilityPanel />
    </div>
  );
}

export function MobileExtras(p: MobileExtrasProps = {}) {
  useLang();
  return (
    <div className="mx">
      <style>{CSS}</style>
      <section className="mx-sec" aria-label="Upload / Clone Voice">
        <header className="mx-head">
          <h3>Upload / Clone Voice &amp; Voice Lab</h3>
        </header>
        <p className="mx-hint">
          Upload a 3s–3m WAV / MP3 / M4A / WebM / OGG / FLAC clip to clone via VelvetVoice, or manage saved voice profiles.
        </p>
        <div className="mx-actions">
          <button type="button" className="mx-primary" onClick={openVoiceCloneDialog}>
            Upload / Clone Voice
          </button>
          <button type="button" className="mx-secondary" onClick={openVoiceCloneDialog}>
            Open Voice Lab
          </button>
        </div>
      </section>
      <AlwaysReadyPermissionsCard hideWhenReady />
      <RemoteBridgeCard />
      <UpdatePanel />
      <LanguageField />
      {!p.compactMainOnly && <MobileAdvancedExtras {...p} />}
    </div>
  );
}

// ----------------------------------------------------- always-ready permissions
function AlwaysReadyPermissionsCard({ hideWhenReady = false }: { hideWhenReady?: boolean }) {
  const [status, setStatus] = useState<{
    checked: boolean;
    accessibility: boolean;
    overlay: boolean;
    batteryUnrestricted: boolean;
  }>({ checked: false, accessibility: false, overlay: false, batteryUnrestricted: false });

  const refresh = () => {
    void Promise.all([
      UltronAutomation.status().catch(() => ({ accessibility: false })),
      UltronAutomation.orbStatus().catch(() => ({ permission: false })),
      UltronAutomation.batteryOptStatus().catch(() => ({ ignoring: false })),
    ]).then(([st, orb, bat]) => {
      setStatus({
        checked: true,
        accessibility: !!st.accessibility,
        overlay: !!orb.permission,
        batteryUnrestricted: !!bat.ignoring,
      });
    });
  };

  useEffect(() => {
    refresh();
    window.addEventListener('ultron:app-resume', refresh);
    return () => window.removeEventListener('ultron:app-resume', refresh);
  }, []);

  const allOk = status.accessibility && status.overlay && status.batteryUnrestricted;
  if (hideWhenReady && (!status.checked || allOk)) return null;

  return (
    <section className="mx-sec" aria-label="Always-Ready Permissions">
      <header className="mx-head">
        <h3>Always-Ready Permissions</h3>
        <span className={`mx-badge ${allOk ? 'mx-ok' : 'mx-warn'}`}>{allOk ? 'Ready' : 'Setup Needed'}</span>
      </header>
      <div className="mx-card mx-perm-compact">
        <div className="mx-perm-row">
          <div className="mx-perm-label">
            <b>Accessibility</b>
            <small>Lock, power menu, back &amp; scroll</small>
          </div>
          {status.accessibility ? (
            <span className="mx-badge mx-ok">ON</span>
          ) : (
            <button
              type="button"
              className="mx-secondary mx-perm-btn"
              onClick={() => void UltronAutomation.openSettings({ what: 'accessibility' }).catch(() => undefined)}
            >
              Enable
            </button>
          )}
        </div>
        <div className="mx-perm-row">
          <div className="mx-perm-label">
            <b>Overlay</b>
            <small>Floating orb over other apps</small>
          </div>
          {status.overlay ? (
            <span className="mx-badge mx-ok">ON</span>
          ) : (
            <button
              type="button"
              className="mx-secondary mx-perm-btn"
              onClick={() => void UltronAutomation.openSettings({ what: 'overlay' }).catch(() => undefined)}
            >
              Allow
            </button>
          )}
        </div>
        <div className="mx-perm-row">
          <div className="mx-perm-label">
            <b>Battery</b>
            <small>Keep voice listener alive</small>
          </div>
          {status.batteryUnrestricted ? (
            <span className="mx-badge mx-ok">Unrestricted</span>
          ) : (
            <button
              type="button"
              className="mx-secondary mx-perm-btn"
              onClick={() => void UltronAutomation.openSettings({ what: 'battery' }).catch(() => undefined)}
            >
              Unrestrict
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ language
function LanguageField() {
  const lang = useLang();
  return (
    <label className="mx-lang">
      {bi('Language', 'Language', 'भाषा')}
      <select value={lang} onChange={(e) => setLang(e.target.value as (typeof LANGS)[number]['id'])}>
        {LANGS.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
}

// ------------------------------------------------------------------- updates
type Phase = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'installing';

function UpdatePanel() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [installed, setInstalled] = useState<InstalledVersion>({
    version: APP_VERSION,
    versionCode: APP_VERSION_CODE,
  });
  const [manifest, setManifest] = useState<UpdateManifest | null>(null);
  const [releaseUpdate, setReleaseUpdate] = useState<AvailableReleaseUpdate | null>(null);
  const [got, setGot] = useState(0);
  const [total, setTotal] = useState(0);
  const [apkUri, setApkUri] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [latestTag, setLatestTag] = useState<string>('');
  const [latestPublished, setLatestPublished] = useState<string>('');
  const [url, setUrl] = useState(getManifestUrl());
  const [pubkey, setPubkey] = useState(getUpdatePublicKey());
  const [updateLog, setUpdateLog] = useState(readAudit());
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'installing';
  const activeMinAndroid = releaseUpdate?.minAndroid ?? manifest?.minAndroid;
  const compatible = isAndroidCompatible(activeMinAndroid, installed.sdkInt);

  useEffect(() => {
    void getInstalledVersion().then(setInstalled);
    void latestGitHubRelease()
      .then((rel) => {
        setLatestTag(rel.tag || '');
        setLatestPublished(rel.publishedAt ? rel.publishedAt.slice(0, 10) : '');
      })
      .catch(() => undefined);
  }, []);

  const refreshAudit = () => setUpdateLog(readAudit());

  const checkRelease = async (autoDownload = false) => {
    setPhase('checking');
    setError('');
    setNote('');
    setManifest(null);
    setReleaseUpdate(null);
    setApkUri('');
    try {
      const current = await getInstalledVersion();
      setInstalled(current);
      const rel = await latestGitHubRelease().catch(() => null);
      if (rel) {
        setLatestTag(rel.tag || '');
        setLatestPublished(rel.publishedAt ? rel.publishedAt.slice(0, 10) : '');
      }
      const found = await checkGitHubReleaseUpdate();
      refreshAudit();
      if (!found) {
        setPhase('idle');
        setNote(
          bi(
            `You are up to date (v${current.version}${rel?.tag ? ` · latest ${rel.tag}` : ''}).`,
            `Aap latest version pe ho (v${current.version}${rel?.tag ? ` · latest ${rel.tag}` : ''}).`,
            `आप नवीनतम संस्करण पर हैं (v${current.version})।`,
          ),
        );
        return;
      }
      setReleaseUpdate(found);
      setTotal(found.size ?? 0);
      setPhase('available');
      if (autoDownload && isAndroidCompatible(found.minAndroid, current.sdkInt)) {
        audit('approved', `Check & Install Update tapped for v${found.version}.`, found.version);
        setGot(0);
        setPhase('downloading');
        try {
          const path = await downloadReleaseApk(found, (g, t) => {
            setGot(g);
            if (t) setTotal(t);
          });
          setApkUri(path);
          refreshAudit();
          await installPath(path, found.version);
        } catch (dlErr) {
          setError(msg(dlErr));
          setPhase('available');
          refreshAudit();
        }
      }
    } catch (e) {
      setError(msg(e));
      setPhase('idle');
      refreshAudit();
    }
  };

  const check = async () => {
    setPhase('checking');
    setError('');
    setNote('');
    setManifest(null);
    setReleaseUpdate(null);
    setApkUri('');
    try {
      const found = await checkForUpdate();
      refreshAudit();
      if (!found) {
        setPhase('idle');
        setNote(bi('You are up to date.', 'Aap latest version pe ho.', 'आप नवीनतम संस्करण पर हैं।'));
        return;
      }
      setManifest(found.manifest);
      setPhase('available');
    } catch (e) {
      setError(msg(e));
      setPhase('idle');
      refreshAudit();
    }
  };

  const installPath = async (path: string, version: string) => {
    setError('');
    setPhase('installing');
    try {
      await installUpdate(path, version);
      setNote(
        bi(
          'Android’s installer is open. Confirm there to finish.',
          'Android ka installer khul gaya. Finish karne ke liye wahan confirm karo.',
        ),
      );
    } catch (e) {
      if (isNeedsInstallPermissionError(e)) {
        setNote(
          bi(
            'Allow "Install unknown apps" for Ultron, then tap Install Now.',
            'Ultron ke liye "Install unknown apps" allow karo, phir Install Now tap karo.',
          ),
        );
      } else {
        setError(msg(e));
      }
    } finally {
      setPhase('ready');
      refreshAudit();
    }
  };

  const approveRelease = async () => {
    if (!releaseUpdate) return;
    if (apkUri) {
      await installPath(apkUri, releaseUpdate.version);
      return;
    }
    audit('approved', `Update Now tapped for v${releaseUpdate.version}.`, releaseUpdate.version);
    setError('');
    setNote('');
    setGot(0);
    setTotal(releaseUpdate.size ?? 0);
    setPhase('downloading');
    try {
      const path = await downloadReleaseApk(releaseUpdate, (g, t) => {
        setGot(g);
        if (t) setTotal(t);
      });
      setApkUri(path);
      refreshAudit();
      await installPath(path, releaseUpdate.version);
    } catch (e) {
      setError(msg(e));
      setPhase('available');
      refreshAudit();
    }
  };

  const approve = async () => {
    if (!manifest) return;
    audit('approved', `You approved downloading ${manifest.version}.`, manifest.version);
    setError('');
    setGot(0);
    setTotal(manifest.size ?? 0);
    setPhase('downloading');
    try {
      const uri = await downloadUpdate(manifest, (g, t) => {
        setGot(g);
        if (t) setTotal(t);
      });
      setApkUri(uri);
      setPhase('ready');
    } catch (e) {
      setError(msg(e));
      setPhase('available');
    } finally {
      refreshAudit();
    }
  };

  const reject = () => {
    const version = releaseUpdate?.version ?? manifest?.version;
    if (version) {
      audit(
        apkUri ? 'postponed' : 'rejected',
        apkUri
          ? `You did not install ${version}; the downloaded file stays in the cache until you do.`
          : `You skipped ${version}. Nothing was downloaded.`,
        version,
      );
    }
    setManifest(null);
    setReleaseUpdate(null);
    setApkUri('');
    setPhase('idle');
    setError('');
    setNote(bi('Update dismissed.', 'Update abhi skip kar diya.'));
    refreshAudit();
  };

  const install = async () => {
    const version = releaseUpdate?.version ?? manifest?.version;
    if (!version || !apkUri) return;
    await installPath(apkUri, version);
  };

  const saveConfig = () => {
    const before = getManifestUrl();
    const beforeKey = getUpdatePublicKey();
    setManifestUrl(url);
    setUpdatePublicKey(pubkey);
    setUrl(getManifestUrl());
    setPubkey(getUpdatePublicKey());
    if (before !== getManifestUrl() || beforeKey !== getUpdatePublicKey()) {
      audit('trust-changed', 'The update source or trusted public key was changed.');
      refreshAudit();
    }
  };

  const pct = total ? Math.min(100, Math.round((got / total) * 100)) : null;

  const buildLabel = APP_BUILD_TIME === 'dev' ? 'local-dev' : APP_BUILD_TIME.replace('T', ' ').slice(0, 16) + ' UTC';

  return (
    <section className="mx-sec" aria-label={bi('Build & Update Status', 'Build & Update Status')}>
      <header className="mx-head">
        <h3>{bi('Build & Update Status', 'Build & Update Status', 'बिल्ड और अपडेट स्थिति')}</h3>
        <span className="mx-ver">
          v{installed.version} ({installed.versionCode})
        </span>
      </header>

      <article className="mx-card" style={{ marginBottom: 8 }}>
        <div className="mx-row">
          <span>Installed</span>
          <b>v{installed.version} (code {installed.versionCode})</b>
        </div>
        <div className="mx-row">
          <span>Build Time</span>
          <span>{buildLabel}</span>
        </div>
        <div className="mx-row">
          <span>Latest GitHub Release</span>
          <b>{latestTag || 'Checking…'}{latestPublished ? ` · ${latestPublished}` : ''}</b>
        </div>
        <p className="mx-hint" style={{ margin: '4px 0 0' }}>
          Source: {GITHUB_REPO}
        </p>
      </article>

      <p className="mx-hint">
        {bi(
          'Checks GitHub Releases (latest) automatically on launch. Tap below to check, download, and install in-app.',
          'App khulte hi GitHub Releases (latest) check hota hai. Niche tap karke real update status dekho aur direct in-app install karo.',
          'ऐप खुलते ही GitHub Releases (latest) जाँचा जाता है। सीधे ऐप के अंदर डाउनलोड और इंस्टॉल करने के लिए नीचे बटन दबाएँ।',
        )}
      </p>

      <div className="mx-actions">
        <button className="mx-primary" onClick={() => void checkRelease(true)} disabled={busy}>
          {phase === 'checking'
            ? bi('Checking…', 'Check ho raha hai…', 'जाँच हो रही है…')
            : phase === 'downloading'
              ? bi('Downloading…', 'Download ho raha hai…', 'डाउनलोड हो रहा है…')
              : bi('Check & Install Update', 'Check & Install Update', 'अपडेट जाँचें और इंस्टॉल करें')}
        </button>
        <button className="mx-secondary" onClick={() => void checkRelease(false)} disabled={busy}>
          {bi('Check only', 'Sirf check karo')}
        </button>
      </div>

      {releaseUpdate && (
        <article className="mx-card">
          <div className="mx-row">
            <b>v{releaseUpdate.version}</b>
            {releaseUpdate.publishedAt && <span>{releaseUpdate.publishedAt.slice(0, 10)}</span>}
            <span>{fileSize(releaseUpdate.size)}</span>
          </div>
          {releaseUpdate.notes && <pre className="mx-release-body">{releaseUpdate.notes.slice(0, 4000)}</pre>}
          {!compatible && (
            <p className="mx-error">
              {bi(
                `This update needs Android ${releaseUpdate.minAndroid} or newer.`,
                `Ye update Android ${releaseUpdate.minAndroid} ya naya chahiye.`,
              )}
            </p>
          )}
          {phase === 'downloading' && (
            <div className="mx-progress">
              <progress max={100} value={pct ?? undefined} aria-label={bi('Download progress', 'Download progress')} />
              <span>
                {pct !== null ? `${pct}%` : '…'} · {fileSize(got)}
                {total ? ` / ${fileSize(total)}` : ''}
              </span>
            </div>
          )}
          <div className="mx-actions">
            {phase === 'available' && (
              <>
                <button className="mx-primary" onClick={() => void approveRelease()} disabled={!compatible}>
                  {bi('Update Now', 'Update Now', 'अभी अपडेट करें')}
                </button>
                <button className="mx-secondary" onClick={reject}>
                  {bi('Later', 'Baad me', 'बाद में')}
                </button>
              </>
            )}
            {phase === 'ready' && (
              <>
                <button className="mx-primary" onClick={() => void install()}>
                  {bi('Install Now', 'Install Now', 'अभी इंस्टॉल करें')}
                </button>
                <button className="mx-secondary" onClick={() => void openExternal(releaseUpdate.releaseUrl)}>
                  {bi('Release page', 'Release page')}
                </button>
              </>
            )}
          </div>
        </article>
      )}

      {manifest && (
        <article className="mx-card">
          <div className="mx-row">
            <b>{manifest.version}</b>
            {manifest.publishedAt && <span>{manifest.publishedAt}</span>}
            <span>{fileSize(manifest.size)}</span>
          </div>
          {manifest.recommended && (
            <p className="mx-reco">
              <b>{bi('Why now: ', 'Ab kyun: ', 'अभी क्यों: ')}</b>
              {manifest.recommended}
            </p>
          )}
          {manifest.notes && <p className="mx-notes">{manifest.notes}</p>}
          {!!manifest.securityChanges?.length && (
            <div className="mx-security">
              <b>{bi('Security and permission changes', 'Security aur permission changes', 'सुरक्षा और अनुमति बदलाव')}</b>
              <ul>
                {manifest.securityChanges.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {!compatible && (
            <p className="mx-error">
              {bi(
                `This update needs Android ${manifest.minAndroid} or newer.`,
                `Ye update Android ${manifest.minAndroid} ya naya chahiye. Ye phone purana hai.`,
              )}
            </p>
          )}

          {phase === 'downloading' && (
            <div className="mx-progress">
              <progress max={100} value={pct ?? 0} aria-label={bi('Download progress', 'Download progress')} />
              <span>
                {pct !== null ? `${pct}%` : '…'} · {fileSize(got)}
                {total ? ` / ${fileSize(total)}` : ''}
              </span>
            </div>
          )}

          {phase === 'available' && (
            <div className="mx-actions">
              <button className="mx-primary" onClick={() => void approve()} disabled={!compatible}>
                {bi('Approve update', 'Update approve karo', 'अपडेट स्वीकृत करें')}
              </button>
              <button className="mx-secondary" onClick={reject}>
                {bi('Reject', 'Reject', 'अस्वीकार')}
              </button>
            </div>
          )}

          {phase === 'ready' && (
            <div className="mx-actions">
              <button className="mx-primary" onClick={() => void install()}>
                {bi('Install (Android asks again)', 'Install karo (Android phir poochega)', 'इंस्टॉल करें (Android फिर पूछेगा)')}
              </button>
              <button className="mx-secondary" onClick={reject}>
                {bi('Not now', 'Abhi nahi', 'अभी नहीं')}
              </button>
            </div>
          )}
        </article>
      )}

      {note && <p className="mx-note">{note}</p>}
      {error && <p className="mx-error" role="alert">{error}</p>}

      <details className="mx-details">
        <summary>{bi('Update source and trusted key', 'Update source aur trusted key', 'अपडेट स्रोत और विश्वसनीय कुंजी')}</summary>
        <label>
          {bi('Signed manifest URL', 'Signed manifest URL')}
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/update-manifest.json" inputMode="url" />
        </label>
        <label>
          {bi('Trusted public key (hex)', 'Trusted public key (hex)')}
          <input value={pubkey} onChange={(e) => setPubkey(e.target.value)} placeholder="32-byte Ed25519 public key" autoComplete="off" spellCheck={false} />
        </label>
        <p className="mx-hint">
          {bi(
            'Optional: leave the key empty to use direct GitHub Releases updates. Generate a key with mobile/scripts/sign-update.mjs.',
            'Optional: key khali chhodo to seedha GitHub Releases updates chalte hain. Key mobile/scripts/sign-update.mjs se banao.',
          )}
        </p>
        <button className="mx-secondary" onClick={saveConfig}>
          {bi('Save', 'Save karo', 'सहेजें')}
        </button>
        <button className="mx-secondary" onClick={() => void check()} disabled={busy}>
          {bi('Check signed manifest', 'Signed manifest check karo')}
        </button>
      </details>

      <details className="mx-details" onToggle={(e) => e.currentTarget.open && refreshAudit()}>
        <summary>{bi('Update history', 'Update history', 'अपडेट इतिहास')}</summary>
        {updateLog.length ? (
          <ol className="mx-audit">
            {updateLog.slice(0, 12).map((a, i) => (
              <li key={i}>
                <b>{a.action}</b> {a.version ? `· ${a.version}` : ''}
                <time>{when(a.ts)}</time>
                <p>{a.detail}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mx-hint">{bi('Nothing yet.', 'Abhi kuch nahi.', 'अभी कुछ नहीं।')}</p>
        )}
        {!!updateLog.length && (
          <button className="mx-secondary" onClick={() => (clearAudit(), refreshAudit())}>
            {bi('Clear history', 'History clear karo', 'इतिहास साफ़ करें')}
          </button>
        )}
      </details>
    </section>
  );
}

// ---------------------------------------------------------------- capabilities
function CapabilityPanel() {
  const lang = useLang();
  return (
    <section className="mx-sec" aria-label={bi('Capabilities', 'Capabilities')}>
      <header className="mx-head">
        <h3>{bi('What this app can do', 'Ye app kya kar sakta hai', 'यह ऐप क्या कर सकता है')}</h3>
      </header>
      <p className="mx-hint">
        {bi(
          'Shown honestly: nothing is listed as working until it is implemented and tested.',
          'Sach-sach: jo implement aur test nahi hua, use working nahi dikhaya jaata.',
          'सच-सच: जो लागू और परीक्षित नहीं हुआ, उसे कार्यरत नहीं दिखाया जाता।',
        )}
      </p>
      {(['phone', 'pc', 'unsupported'] as const).map((g) => (
        <div key={g} className="mx-group">
          <h4>{lang === 'en' ? GROUP_TITLE[g].en : GROUP_TITLE[g].hi}</h4>
          <ul className="mx-caps">
            {CAPABILITIES.filter((c) => c.group === g).map((c) => {
              const a = AVAILABILITY_LABEL[c.availability];
              return (
                <li key={c.id}>
                  <div className="mx-cap-head">
                    <b>{lang === 'en' ? c.name : c.nameHi}</b>
                    <span className={`mx-badge mx-${a.tone}`}>{lang === 'en' ? a.en : a.hi}</span>
                  </div>
                  <p>{lang === 'en' ? c.detail : c.detailHi}</p>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

const CSS = `
.mx{display:flex;flex-direction:column;gap:18px;border-top:1px solid var(--edge,rgba(255,255,255,.13));padding-top:16px}
.mx-adv-inner{display:flex;flex-direction:column;gap:20px;padding-top:6px}
.mx-perm-compact{gap:10px;padding:12px 14px}
.mx-perm-row{display:flex;align-items:center;justify-content:space-between;gap:10px}
.mx-perm-row+.mx-perm-row{padding-top:9px;border-top:1px solid var(--edge,rgba(255,255,255,.08))}
.mx-perm-label{display:flex;flex-direction:column;min-width:0;line-height:1.25}
.mx-perm-label b{font-size:13.5px;color:var(--text,#fff3f0)}
.mx-perm-label small{font-size:11.5px;color:var(--muted,#cdaea9)}
.mx-perm-btn{flex:none;min-height:32px;padding:0 12px;font-size:12px;border-radius:10px}
.mx-quick-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.mx-quick-grid .mx-secondary{min-height:42px;padding:0 10px;font-size:12.5px;border-radius:14px}
.mx-lang{display:flex;flex-direction:column;gap:8px}
.mx-sec{display:flex;flex-direction:column;gap:12px}
.mx-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.mx-head h3{margin:0;font:600 13px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.3em;text-transform:uppercase;color:var(--acc,#ff2a1f)}
.mx-ver{font-size:13px;color:var(--muted,#cdaea9)}
.mx-hint{margin:0;font-size:13px;line-height:1.45;color:var(--muted,#cdaea9)}
.mx-primary,.mx-secondary{min-height:48px;padding:0 18px;border-radius:24px;font:500 15px "Geist Variable",sans-serif;border:1px solid transparent}
.mx-primary{background:var(--acc,#ff2a1f);color:#fff}
.mx-primary:disabled{opacity:.45}
.mx-secondary{background:rgba(255,255,255,.07);color:var(--text,#fff3f0);border-color:var(--edge,rgba(255,255,255,.13))}
.mx-card{display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:20px;background:rgba(255,255,255,.05);border:1px solid var(--edge,rgba(255,255,255,.13))}
.mx-release-body{margin:0;max-height:260px;overflow:auto;padding:10px 12px;border-radius:12px;background:rgba(0,0,0,.35);font:12.5px/1.45 "Cascadia Mono",Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.mx-row{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
.mx-row b{font-size:20px}.mx-row span{font-size:13px;color:var(--muted,#cdaea9)}
.mx-reco,.mx-notes{margin:0;font-size:14px;line-height:1.5}
.mx-reco b{color:var(--acc,#ff2a1f)}
.mx-security{padding:12px 14px;border-radius:14px;background:rgba(255,170,0,.12);border:1px solid rgba(255,170,0,.4);font-size:14px;line-height:1.45}
.mx-security ul{margin:8px 0 0;padding-left:18px}
.mx-error{margin:0;padding:10px 14px;border-radius:14px;background:rgba(255,42,31,.14);border:1px solid rgba(255,42,31,.45);font-size:14px;line-height:1.45}
.mx-note{margin:0;font-size:14px;line-height:1.45;color:var(--text,#fff3f0)}
.mx-actions{display:flex;gap:10px;flex-wrap:wrap}
.mx-actions>*{flex:1;min-width:130px}
.mx-progress{display:flex;flex-direction:column;gap:6px;font-size:13px;color:var(--muted,#cdaea9)}
.mx-progress progress{width:100%;height:10px;border:0;border-radius:5px;overflow:hidden;background:rgba(255,255,255,.1)}
.mx-progress progress::-webkit-progress-bar{background:rgba(255,255,255,.1)}
.mx-progress progress::-webkit-progress-value{background:var(--acc,#ff2a1f)}
.mx-details{display:flex;flex-direction:column;gap:12px;padding-top:6px;border-top:1px solid var(--edge,rgba(255,255,255,.13))}
.mx-details summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-size:15px;color:var(--text,#fff3f0)}
.mx-details summary::after{content:"+";margin-left:auto;font-size:20px;color:var(--muted,#cdaea9)}
.mx-details[open] summary::after{content:"–"}
.mx-details label{display:flex;flex-direction:column;gap:8px;font-size:14px;color:var(--muted,#cdaea9)}
.mx-details input{width:100%;height:48px;padding:0 14px;border-radius:14px;border:1px solid var(--edge,rgba(255,255,255,.13));background:rgba(0,0,0,.25);color:var(--text,#fff3f0);font:400 15px "Geist Variable",sans-serif}
.mx-audit{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}
.mx-audit li{display:grid;grid-template-columns:1fr auto;gap:2px 10px;font-size:13px;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.04)}
.mx-audit li b{font-size:13px;letter-spacing:.02em}
.mx-audit li time{color:var(--muted,#cdaea9)}
.mx-audit li p{grid-column:1/-1;margin:0;line-height:1.4;color:var(--muted,#cdaea9)}
.mx-group{display:flex;flex-direction:column;gap:8px}
.mx-group h4{margin:6px 0 0;font-size:14px;letter-spacing:.04em;color:var(--text,#fff3f0)}
.mx-caps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.mx-caps li{padding:12px 14px;border-radius:16px;background:rgba(255,255,255,.04);border:1px solid var(--edge,rgba(255,255,255,.1))}
.mx-cap-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.mx-cap-head b{font-size:15px}
.mx-caps p{margin:6px 0 0;font-size:13px;line-height:1.45;color:var(--muted,#cdaea9)}
.mx-badge{flex:none;font-size:11px;padding:4px 9px;border-radius:999px;letter-spacing:.02em}
.mx-ok{background:rgba(75,224,138,.16);color:#4be08a;border:1px solid rgba(75,224,138,.4)}
.mx-warn{background:rgba(255,170,0,.14);color:#ffc247;border:1px solid rgba(255,170,0,.4)}
.mx-off{background:rgba(255,255,255,.07);color:var(--muted,#cdaea9);border:1px solid var(--edge,rgba(255,255,255,.13))}
`;

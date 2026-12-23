import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CloudUpload, Download, Lock, Mic, ShieldCheck, Trash2, Unlock, Zap } from 'lucide-react';
import { EXTENDED_PREFS_EVENT, loadExtendedPrefs, saveExtendedPrefs, type ExtendedJarvisPrefs } from '../lib/jarvis-prefs';
import { onPhone } from '../lib/phone';
import { UltronAutomation } from '../plugins/automation';
import {
  getDriveAccessToken,
  getLastDriveSync,
  restoreBrainFromDrive,
  setDriveAccessToken,
  syncBrainToDrive,
  syncPermanentMemoryFile,
} from '../lib/sync/driveSync';
import { getInstagramGraphConfig, setInstagramGraphConfig } from '../lib/social/instagramGraph';
import { msg } from './superagent/ui';

/**
 * Settings panels for:
 *  1. Boss Voiceprint Lock (on-device 3-sample enrollment, Match %, threshold)
 *  2. Safe Autonomous Mode (default OFF, max steps, time limit)
 *  3. Google Drive Auto-Sync (`/Jarvis-Brain/`)
 */
export function SecurityAndSyncSettings() {
  const [prefs, setPrefs] = useState<ExtendedJarvisPrefs>(loadExtendedPrefs);
  const [vlStatus, setVlStatus] = useState({ enabled: false, enrolled: false, samples: 0, threshold: 72, bypassActive: false });
  const [enrolling, setEnrolling] = useState(false);
  const [matchResult, setMatchResult] = useState('');
  const [vlNote, setVlNote] = useState('');
  const [driveTokenDraft, setDriveTokenDraft] = useState('');
  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [lastSync, setLastSync] = useState(getLastDriveSync);
  const [driveNote, setDriveNote] = useState('');
  const [igIdDraft, setIgIdDraft] = useState('');
  const [igTokDraft, setIgTokDraft] = useState('');
  const [hasIgCreds, setHasIgCreds] = useState(false);
  const [igNote, setIgNote] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    setPrefs(loadExtendedPrefs());
    setLastSync(getLastDriveSync());
    const [tok, ig] = await Promise.all([
      getDriveAccessToken(),
      getInstagramGraphConfig().catch(() => ({ businessAccountId: '', accessToken: '' })),
    ]);
    setHasDriveToken(!!tok);
    setHasIgCreds(!!(ig.businessAccountId && ig.accessToken));
    if (onPhone()) {
      const st = await UltronAutomation.getVoiceLockStatus().catch(() => null);
      if (st) setVlStatus(st);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onEv = () => void refresh();
    window.addEventListener(EXTENDED_PREFS_EVENT, onEv);
    return () => window.removeEventListener(EXTENDED_PREFS_EVENT, onEv);
  }, [refresh]);

  const enrollNext = async () => {
    if (!onPhone()) {
      setErr('Voiceprint enrollment Android phone par available hai.');
      return;
    }
    setEnrolling(true);
    setErr('');
    setVlNote('Listening for 2.4s… Speak clearly ("Hey Jarvis, mera naam Akash hai").');
    try {
      const r = await UltronAutomation.enrollVoiceSample({ durationMs: 2400 });
      setVlStatus((s) => ({ ...s, samples: r.samples }));
      if (r.samples >= 3) {
        const fin = await UltronAutomation.finishVoiceEnrollment();
        setVlStatus((s) => ({ ...s, enrolled: fin.enrolled, samples: fin.samples, enabled: true }));
        saveExtendedPrefs({ voiceLockEnabled: true });
        setVlNote('Boss Voiceprint saved (3 samples) & Voice Lock ON!');
      } else {
        setVlNote(`Sample ${r.samples}/3 saved! Ab next sample record karo.`);
      }
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setEnrolling(false);
    }
  };

  const finishEarly = async () => {
    try {
      const fin = await UltronAutomation.finishVoiceEnrollment();
      setVlStatus((s) => ({ ...s, enrolled: fin.enrolled, samples: fin.samples, enabled: true }));
      saveExtendedPrefs({ voiceLockEnabled: true });
      setVlNote(`Boss Voiceprint saved (${fin.samples} samples) & Voice Lock ON.`);
    } catch (ex) {
      setErr(msg(ex));
    }
  };

  const testMatch = async () => {
    if (!onPhone()) return;
    setErr('');
    setMatchResult('Listening for 2.2s…');
    try {
      const r = await UltronAutomation.testVoiceMatch({ durationMs: 2200 });
      setMatchResult(
        r.score < 0
          ? 'Pehle voiceprint enroll karo.'
          : `Similarity: ${r.score}% (Threshold ${r.threshold}%) · ${r.matched ? 'MATCHED (Boss)' : 'IGNORED'}`,
      );
    } catch (ex) {
      setErr(msg(ex));
      setMatchResult('');
    }
  };

  const toggleVoiceLock = async (enabled: boolean) => {
    saveExtendedPrefs({ voiceLockEnabled: enabled });
    setPrefs((p) => ({ ...p, voiceLockEnabled: enabled }));
    if (onPhone()) {
      await UltronAutomation.setVoiceLockConfig({ enabled, threshold: vlStatus.threshold }).catch(() => undefined);
    }
    setVlStatus((s) => ({ ...s, enabled }));
  };

  const changeThreshold = async (threshold: number) => {
    saveExtendedPrefs({ voiceLockThreshold: threshold });
    setPrefs((p) => ({ ...p, voiceLockThreshold: threshold }));
    setVlStatus((s) => ({ ...s, threshold }));
    if (onPhone()) {
      await UltronAutomation.setVoiceLockConfig({ threshold }).catch(() => undefined);
    }
  };

  const saveDriveToken = async (e: FormEvent) => {
    e.preventDefault();
    await setDriveAccessToken(driveTokenDraft.trim());
    setHasDriveToken(!!driveTokenDraft.trim());
    setDriveTokenDraft('');
    setDriveNote(driveTokenDraft.trim() ? 'Drive token saved securely in Keystore.' : 'Drive token cleared.');
  };

  const syncNow = async () => {
    setErr('');
    setDriveNote('Syncing /Jarvis-Brain/…');
    try {
      const res = await syncBrainToDrive();
      await syncPermanentMemoryFile().catch(() => undefined);
      setLastSync(res.syncedAt);
      setDriveNote(`Backed up ${res.name} + permanent_memory.json to Google Drive!`);
    } catch (ex) {
      setErr(msg(ex));
      setDriveNote('');
    }
  };

  const restoreNow = async () => {
    setErr('');
    setDriveNote('Restoring latest backup…');
    try {
      const res = await restoreBrainFromDrive();
      setDriveNote(`Restored ${res.restored} items from Drive.`);
    } catch (ex) {
      setErr(msg(ex));
      setDriveNote('');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 10 }}>
      {/* Boss Voiceprint Lock */}
      <fieldset className="mx-card">
        <legend>
          <Lock size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
          Boss Voiceprint Lock
        </legend>
        <p style={{ fontSize: 11.5, opacity: 0.78, margin: '4px 0 8px' }}>
          On-device acoustic speaker lock. Jab ON ho to sirf Boss ki awaaz commands chalayegi.
        </p>
        <div className="mx-row">
          <button type="button" onClick={() => void toggleVoiceLock(!vlStatus.enabled)}>
            {vlStatus.enabled ? 'Voice Lock: ON' : 'Voice Lock: OFF'}
          </button>
          <button type="button" disabled={enrolling} onClick={() => void enrollNext()}>
            <Mic size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            {enrolling ? 'Recording…' : `Enroll Sample (${Math.min(3, vlStatus.samples)}/3)`}
          </button>
          {vlStatus.samples > 0 && !vlStatus.enrolled && (
            <button type="button" onClick={() => void finishEarly()}>Save Now</button>
          )}
        </div>
        <div className="mx-row" style={{ marginTop: 6 }}>
          <button type="button" onClick={() => void testMatch()}>Test Match %</button>
          <button
            type="button"
            onClick={() => void UltronAutomation.bypassVoiceLock({ durationSec: 60 }).then(() => setVlNote('Manual bypass active for 60s.')).catch(() => undefined)}
          >
            <Unlock size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            60s Bypass
          </button>
          {vlStatus.enrolled && (
            <button type="button" onClick={() => void UltronAutomation.clearVoiceprint().then(refresh)}>
              <Trash2 size={12} />
            </button>
          )}
        </div>
        <label style={{ display: 'block', fontSize: 11.5, marginTop: 6 }}>
          Strictness Threshold: <b>{vlStatus.threshold}%</b>
          <input
            type="range"
            min="50"
            max="92"
            value={vlStatus.threshold}
            onChange={(e) => void changeThreshold(parseInt(e.target.value, 10))}
            style={{ width: '100%' }}
          />
        </label>
        {matchResult && <p style={{ fontSize: 11.5, color: '#22e6ff', margin: '4px 0 0' }}>{matchResult}</p>}
        {vlNote && <p style={{ fontSize: 11.5, color: '#69ffa8', margin: '4px 0 0' }}>{vlNote}</p>}
      </fieldset>

      {/* Safe Autonomous Mode */}
      <fieldset className="mx-card">
        <legend>
          <Zap size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
          Autonomous Mode (Goal Runner)
        </legend>
        <p style={{ fontSize: 11.5, opacity: 0.78, margin: '4px 0 8px' }}>
          Default OFF. Sentinel pauses external sends, public posts, deletes & payments.
        </p>
        <div className="mx-row">
          <button
            type="button"
            onClick={() => setPrefs(saveExtendedPrefs({ autonomousEnabled: !prefs.autonomousEnabled }))}
          >
            {prefs.autonomousEnabled ? 'Autonomous: ON' : 'Autonomous: OFF'}
          </button>
          <label style={{ fontSize: 11.5 }}>
            Max Steps{' '}
            <input
              type="number"
              min={1}
              max={12}
              value={prefs.autonomousMaxSteps}
              onChange={(e) => setPrefs(saveExtendedPrefs({ autonomousMaxSteps: parseInt(e.target.value, 10) || 6 }))}
              style={{ width: 48 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Limit (s){' '}
            <input
              type="number"
              min={20}
              max={300}
              value={prefs.autonomousTimeLimitSec}
              onChange={(e) => setPrefs(saveExtendedPrefs({ autonomousTimeLimitSec: parseInt(e.target.value, 10) || 90 }))}
              style={{ width: 54 }}
            />
          </label>
        </div>
        <div style={{ fontSize: 11, opacity: 0.78, marginTop: 4 }}>
          <ShieldCheck size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
          Sentinel Gate locked ON for WhatsApp / IG / Delete / Payments.
        </div>
      </fieldset>

      {/* Google Drive Auto-Sync */}
      <fieldset className="mx-card">
        <legend>
          <CloudUpload size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
          Google Drive Sync (/Jarvis-Brain/)
        </legend>
        <form onSubmit={(e) => void saveDriveToken(e)} className="mx-row" style={{ marginTop: 4 }}>
          <input
            type="password"
            placeholder={hasDriveToken ? 'Replace Drive OAuth token' : 'Paste Google Drive OAuth token (drive.file)'}
            value={driveTokenDraft}
            onChange={(e) => setDriveTokenDraft(e.target.value)}
            style={{ flex: 1, minWidth: 140 }}
          />
          <button type="submit" disabled={!driveTokenDraft.trim()}>Save</button>
        </form>
        <div className="mx-row" style={{ marginTop: 6 }}>
          <button type="button" onClick={() => void syncNow()}>
            <CloudUpload size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            Sync to Drive Now
          </button>
          <button type="button" onClick={() => void restoreNow()}>
            <Download size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            Restore Backup
          </button>
          <button
            type="button"
            onClick={() => setPrefs(saveExtendedPrefs({ driveAutoSync: !prefs.driveAutoSync }))}
          >
            Auto-Sync: {prefs.driveAutoSync ? 'ON' : 'OFF'}
          </button>
        </div>
        {lastSync && <small style={{ display: 'block', opacity: 0.72, marginTop: 4 }}>Last sync: {lastSync}</small>}
        {driveNote && <p style={{ fontSize: 11.5, color: '#69ffa8', margin: '4px 0 0' }}>{driveNote}</p>}
      </fieldset>

      {/* Instagram Graph API (Keystore-encrypted) */}
      <fieldset className="mx-card">
        <legend>
          <Lock size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
          Instagram Graph API (Optional Auto-Post)
        </legend>
        <p style={{ fontSize: 11.5, opacity: 0.78, margin: '4px 0 6px' }}>
          Android Keystore encrypted. Configure hone par Daily Content Pipeline official Graph API se Reel publish kar sakti hai ({hasIgCreds ? 'Configured' : 'Not set — app fallback active'}).
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void (async () => {
              const patch: { businessAccountId?: string; accessToken?: string } = {};
              if (igIdDraft.trim()) patch.businessAccountId = igIdDraft.trim();
              if (igTokDraft.trim()) patch.accessToken = igTokDraft.trim();
              await setInstagramGraphConfig(patch);
              setIgIdDraft('');
              setIgTokDraft('');
              await refresh();
              setIgNote('Saved securely in Android Keystore.');
            })();
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          <input
            type="password"
            placeholder={hasIgCreds ? 'Replace Business Account ID' : 'Instagram Business Account ID'}
            value={igIdDraft}
            onChange={(e) => setIgIdDraft(e.target.value)}
          />
          <input
            type="password"
            placeholder={hasIgCreds ? 'Replace Meta Access Token' : 'Meta Access Token'}
            value={igTokDraft}
            onChange={(e) => setIgTokDraft(e.target.value)}
          />
          <div className="mx-row">
            <button type="submit" disabled={!igIdDraft.trim() && !igTokDraft.trim()}>Save to Keystore</button>
            {hasIgCreds && (
              <button
                type="button"
                onClick={() => void setInstagramGraphConfig({ businessAccountId: '', accessToken: '' }).then(refresh).then(() => setIgNote('Cleared.'))}
              >
                Clear
              </button>
            )}
          </div>
        </form>
        {igNote && <p style={{ fontSize: 11.5, color: '#69ffa8', margin: '4px 0 0' }}>{igNote}</p>}
      </fieldset>

      {err && <p style={{ fontSize: 11.5, color: '#ff8f8f', margin: 0 }}>{err}</p>}
    </div>
  );
}

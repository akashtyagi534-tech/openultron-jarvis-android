import { useCallback, useEffect, useState } from 'react';
import { Activity, BellRing, Cpu, RefreshCw, ShieldAlert, Trash2, Wifi, WifiOff } from 'lucide-react';
import { DeviceControl, type DeviceTelemetry, type EventAnnouncementConfig } from '../plugins/device-control';
import { gemmaState } from '../lib/brain';
import {
  OFFLINE_ENGINE_EVENT,
  clearOfflineHistory,
  getCommandHistory,
  getFailedCommands,
  getOfflineSummary,
  getSkillHistory,
  isDeviceOnline,
} from '../lib/offline/offlineEngine';
import { listInstalledStoreSkills } from '../lib/skills/skillStore';

const DEFAULT_CFG: EventAnnouncementConfig = {
  chargerConnected: true,
  chargerDisconnected: true,
  batteryLow: true,
  batteryFull: true,
  headset: true,
  bluetooth: true,
  notifications: true,
  ownerName: 'Akash',
};

type Tab = 'events' | 'history' | 'failed' | 'skills' | 'caps';

const fmtTime = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * Unified Offline-First Control & Diagnostics card inside Settings:
 *  - Live Offline/Online Mode status
 *  - Battery & Device Event voice announcement toggles (wired to DeviceEventReceiver)
 *  - Command History (Class 1 / 2 / 3), Skill Execution History, Failed Command Report
 *  - Live Device Capabilities & honest Offline Model Status
 */
export function OfflineJarvisCard() {
  const [tab, setTab] = useState<Tab>('events');
  const [online, setOnline] = useState<boolean>(isDeviceOnline);
  const [cfg, setCfg] = useState<EventAnnouncementConfig>(DEFAULT_CFG);
  const [tel, setTel] = useState<DeviceTelemetry | null>(null);
  const [gemma, setGemma] = useState<string>('none');
  const [summary, setSummary] = useState(getOfflineSummary);
  const [cmds, setCmds] = useState(getCommandHistory);
  const [failed, setFailed] = useState(getFailedCommands);
  const [skills, setSkills] = useState(getSkillHistory);
  const [installedCount, setInstalledCount] = useState(() => listInstalledStoreSkills().filter((s) => s.enabled).length);
  const [notice, setNotice] = useState('');

  const syncLedger = useCallback(() => {
    setOnline(isDeviceOnline());
    setSummary(getOfflineSummary());
    setCmds(getCommandHistory());
    setFailed(getFailedCommands());
    setSkills(getSkillHistory());
    setInstalledCount(listInstalledStoreSkills().filter((s) => s.enabled).length);
  }, []);

  const refreshNative = useCallback(async () => {
    try {
      const [c, t, g] = await Promise.all([
        DeviceControl.getEventAnnouncementConfig?.().catch(() => null),
        DeviceControl.getTelemetry().catch(() => null),
        gemmaState().catch(() => ({ state: 'none' })),
      ]);
      if (c) setCfg(c);
      if (t) setTel(t);
      setGemma(g.state);
    } catch {
      /* ignore */
    }
    syncLedger();
  }, [syncLedger]);

  useEffect(() => {
    void refreshNative();
    const onNet = () => setOnline(isDeviceOnline());
    if (typeof window === 'undefined') return;
    window.addEventListener(OFFLINE_ENGINE_EVENT, syncLedger);
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    return () => {
      window.removeEventListener(OFFLINE_ENGINE_EVENT, syncLedger);
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
    };
  }, [refreshNative, syncLedger]);

  const toggle = async (key: keyof Omit<EventAnnouncementConfig, 'ownerName'>, val: boolean) => {
    const next = { ...cfg, [key]: val };
    setCfg(next);
    try {
      const saved = await DeviceControl.setEventAnnouncementConfig?.({ [key]: val });
      if (saved) setCfg(saved);
    } catch {
      /* keep local preview */
    }
  };

  const saveOwner = async (name: string) => {
    setCfg((prev) => ({ ...prev, ownerName: name }));
    try {
      await DeviceControl.setEventAnnouncementConfig?.({ ownerName: name });
    } catch {
      /* ignore */
    }
  };

  const testAnnouncement = async () => {
    setNotice('');
    try {
      await DeviceControl.testEventAnnouncement?.();
      setNotice('Test announcement bhej diya.');
    } catch {
      setNotice('Native event plugin sirf Android APK me active hota hai.');
    }
  };

  const handleClear = () => {
    clearOfflineHistory();
    syncLedger();
    setNotice('Offline history clear ho gayi.');
  };

  const cap = tel?.capabilities;

  return (
    <section className="mx-sec" aria-label="Offline Engine & Device Events">
      <header className="mx-head">
        <h3>Offline Mode &amp; Device Events</h3>
        <span
          className={`mx-badge ${online ? 'mx-ok' : 'mx-warn'}`}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
        >
          {online ? <Wifi size={11} aria-hidden /> : <WifiOff size={11} aria-hidden />}
          {online ? 'ONLINE AI + LOCAL' : 'OFFLINE-FIRST'}
        </span>
      </header>
      <p className="mx-hint">
        Class 1 device actions (torch, battery, volume, brightness, media, camera, nav) always run locally with zero API keys or internet.
      </p>

      <div className="mx-card" style={{ gap: 8, padding: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }} role="tablist" aria-label="Offline diagnostics tabs">
          {(
            [
              ['events', 'Battery Alerts'],
              ['history', `Commands (${summary.totalCommands})`],
              ['failed', `Failed (${summary.failedCount})`],
              ['skills', `Skills (${summary.skillRuns})`],
              ['caps', 'Capabilities'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'mx-primary' : 'mx-secondary'}
              style={{ minHeight: 28, padding: '0 8px', fontSize: 10.5 }}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'events' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
              <span style={{ minWidth: 82 }}>Owner Name</span>
              <input
                value={cfg.ownerName}
                maxLength={32}
                onChange={(e) => void saveOwner(e.target.value)}
                placeholder="Akash"
                style={{
                  flex: 1,
                  height: 32,
                  padding: '0 8px',
                  borderRadius: 8,
                  border: '1px solid var(--edge, rgba(255,255,255,.15))',
                  background: 'rgba(0,0,0,.25)',
                  color: 'inherit',
                  fontSize: 12,
                }}
              />
            </label>
            {(
              [
                ['chargerConnected', 'Charger connected (AC / USB / Wireless)'],
                ['chargerDisconnected', 'Charger disconnected'],
                ['batteryLow', 'Battery low (≤20%) & critical (≤10%)'],
                ['batteryFull', 'Battery fully charged (100%)'],
                ['headset', 'Headphones connected / disconnected'],
                ['bluetooth', 'Bluetooth device connected / disconnected'],
                ['notifications', 'Quiet alert notification if voice service off'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
                <input
                  type="checkbox"
                  checked={cfg[k]}
                  onChange={(e) => void toggle(k, e.target.checked)}
                  style={{ width: 15, height: 15 }}
                />
                <span>{label}</span>
              </label>
            ))}
            <div className="mx-row" style={{ gap: 6 }}>
              <button
                type="button"
                className="mx-secondary"
                style={{ minHeight: 30, fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => void testAnnouncement()}
              >
                <BellRing size={12} aria-hidden /> Test Alert
              </button>
              <button
                type="button"
                className="mx-secondary"
                style={{ minHeight: 30, fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => void refreshNative()}
              >
                <RefreshCw size={12} aria-hidden /> Refresh
              </button>
            </div>
          </div>
        )}

        {tab === 'history' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10.5, opacity: 0.8 }}>
              <span>C1 Local: {summary.class1Count} · C2 Knowledge: {summary.class2Count} · C3 Cloud: {summary.class3Count}</span>
              {cmds.length > 0 && (
                <button type="button" className="mx-secondary" style={{ minHeight: 24, padding: '0 7px', fontSize: 10 }} onClick={handleClear}>
                  <Trash2 size={10} aria-hidden /> Clear
                </button>
              )}
            </div>
            {cmds.length === 0 ? (
              <p className="mx-hint" style={{ margin: 0, fontSize: 11 }}>No recorded commands yet.</p>
            ) : (
              <ul className="mx-caps" style={{ gap: 4, maxHeight: 200, overflowY: 'auto' }}>
                {cmds.slice(0, 20).map((c) => (
                  <li key={c.id} style={{ padding: '6px 8px', gap: 2 }}>
                    <div className="mx-cap-head" style={{ gap: 4 }}>
                      <b style={{ fontSize: 11 }}>{c.kind}</b>
                      <small style={{ fontSize: 9.5, opacity: 0.72 }}>
                        {c.execClass === 'CLASS_1_LOCAL_DEVICE' ? 'LOCAL' : c.execClass === 'CLASS_2_LOCAL_KNOWLEDGE' ? 'RAG' : 'CLOUD'} · {c.ok ? 'OK' : 'FAIL'} · {fmtTime(c.at)}
                      </small>
                    </div>
                    <p style={{ margin: 0, fontSize: 10.5 }}>{c.summary}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'failed' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {failed.length === 0 ? (
              <p className="mx-hint" style={{ margin: 0, fontSize: 11 }}>Zero failed commands recorded.</p>
            ) : (
              <ul className="mx-caps" style={{ gap: 4, maxHeight: 200, overflowY: 'auto' }}>
                {failed.slice(0, 20).map((f) => (
                  <li key={f.id} style={{ padding: '6px 8px', gap: 2 }}>
                    <div className="mx-cap-head">
                      <b style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <ShieldAlert size={11} aria-hidden /> {f.kind}
                      </b>
                      <small style={{ fontSize: 9.5, opacity: 0.7 }}>{fmtTime(f.at)}</small>
                    </div>
                    <p style={{ margin: 0, fontSize: 10.5 }}>{f.error || f.summary}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'skills' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {skills.length === 0 ? (
              <p className="mx-hint" style={{ margin: 0, fontSize: 11 }}>No skill executions yet. Install playbooks from Skills Store.</p>
            ) : (
              <ul className="mx-caps" style={{ gap: 4, maxHeight: 200, overflowY: 'auto' }}>
                {skills.slice(0, 20).map((s) => (
                  <li key={s.id} style={{ padding: '6px 8px', gap: 2 }}>
                    <div className="mx-cap-head">
                      <b style={{ fontSize: 11 }}>{s.skillName}</b>
                      <small style={{ fontSize: 9.5, opacity: 0.7 }}>{s.ok ? 'LOADED' : 'MISS'} · {fmtTime(s.at)}</small>
                    </div>
                    <p style={{ margin: 0, fontSize: 10.5 }}>{s.source} · {s.trigger}{s.note ? ` (${s.note})` : ''}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tab === 'caps' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
              <Cpu size={12} aria-hidden /> Offline Models &amp; Voice Status
            </div>
            <p className="mx-hint" style={{ margin: 0, fontSize: 10.5 }}>
              Local Android TTS: Active (zero-latency default) · SpeechRecognizer: Android OS · Local Gemma: {gemma} · Enabled Store Skills: {installedCount} · Piper/Vosk/DTLN: Not bundled (keeps APK compact).
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600, marginTop: 4 }}>
              <Activity size={12} aria-hidden /> Hardware &amp; Permission Readiness
            </div>
            {tel ? (
              <ul className="mx-caps" style={{ gap: 3 }}>
                <li style={{ padding: '5px 8px' }}>Battery: {tel.battery.pct ?? '--'}% ({tel.battery.status || (tel.battery.charging ? 'charging' : 'discharging')}, plug: {tel.battery.plugged || 'none'}, {tel.battery.tempC}°C)</li>
                <li style={{ padding: '5px 8px' }}>Ringer: {tel.audio.ringerMode || 'unknown'} · Media Vol: {tel.audio.musicPct ?? '--'}% · Brightness: {tel.display.brightnessPct}%</li>
                <li style={{ padding: '5px 8px' }}>Flashlight: {cap?.hasFlashlight ? 'Yes' : 'Unknown/No'} · Accessibility: {cap?.accessibilityEnabled ? 'ON' : 'OFF'} · Notif Access: {cap?.notificationAccess ? 'ON' : 'OFF'}</li>
                <li style={{ padding: '5px 8px' }}>Write Settings: {cap?.canWriteSettings ? 'ON' : 'OFF'} · DND Access: {cap?.dndGranted ? 'ON' : 'OFF'} · BT Connect: {cap?.bluetoothConnectGranted ? 'ON' : 'OFF'}</li>
              </ul>
            ) : (
              <p className="mx-hint" style={{ margin: 0, fontSize: 10.5 }}>Tap Refresh on Android device to inspect live capabilities.</p>
            )}
          </div>
        )}

        {notice && <p className="mx-note" style={{ margin: 0, fontSize: 11 }}>{notice}</p>}
      </div>
    </section>
  );
}

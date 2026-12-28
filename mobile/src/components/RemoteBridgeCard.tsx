import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { RemoteBridge, type RemoteActivityLogEntry, type RemoteBridgeNativeStatus } from '../plugins/remoteBridge';
import { PairedTargetController } from './PairedTargetController';
import {
  applyNewPasscode,
  clearRemotePasscode,
  listPairedDevices,
  loadRemoteBridgeConfig,
  registerDeviceOnRelay,
  saveRemoteBridgeConfig,
  syncNativeRemoteBridge,
  type RemoteBridgeConfig,
  type RemoteDevice,
} from '../lib/remote/remoteBridge';

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Opt-in Settings card for the Paired-Device Remote Command Bridge.
 * Disabled by default; stores only a salted SHA-256 hash of a user-chosen
 * passcode locally and never publishes plaintext passcodes or target hashes.
 */
export function RemoteBridgeCard() {
  const [cfg, setCfg] = useState<RemoteBridgeConfig>(loadRemoteBridgeConfig);
  const [passInput, setPassInput] = useState('');
  const [devices, setDevices] = useState<RemoteDevice[]>([]);
  const [nativeStatus, setNativeStatus] = useState<RemoteBridgeNativeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [showController, setShowController] = useState(false);
  const [activityLog, setActivityLog] = useState<RemoteActivityLogEntry[]>([]);

  const refreshActivityLog = async () => {
    if (!Capacitor.isNativePlatform()) return;
    const res = await RemoteBridge.getActivityLog().catch(() => null);
    if (res && Array.isArray(res.entries)) {
      setActivityLog(res.entries);
    }
  };

  const handleClearActivityLog = async () => {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await RemoteBridge.clearActivityLog();
      setActivityLog([]);
      setNotice('Remote activity log cleared.');
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const refreshStatusAndDevices = async (relayUrl = cfg.relayUrl) => {
    if (Capacitor.isNativePlatform()) {
      const [st, logRes] = await Promise.all([
        RemoteBridge.getStatus().catch(() => null),
        RemoteBridge.getActivityLog().catch(() => null),
      ]);
      setNativeStatus(st);
      if (logRes && Array.isArray(logRes.entries)) {
        setActivityLog(logRes.entries);
      }
      if (st?.deviceModel) {
        setCfg((prev) => {
          if (prev.deviceName && prev.deviceName !== 'Jarvis Phone') return prev;
          return saveRemoteBridgeConfig({ ...prev, deviceName: st.deviceModel! });
        });
      }
    }
    try {
      const list = await listPairedDevices(relayUrl);
      setDevices(list);
    } catch {
      // Relay may be unreachable until deployed; keep card usable.
    }
  };

  useEffect(() => {
    void refreshStatusAndDevices(cfg.relayUrl);
    if (!Capacitor.isNativePlatform()) return;
    const listenerPromise = RemoteBridge.addListener('streamStateChanged', (ev) => {
      setNativeStatus((prev) =>
        prev
          ? {
              ...prev,
              cameraStreaming: ev.cameraStreaming,
              micStreaming: ev.micStreaming,
              cameraLens: ev.cameraLens,
              cameraController: ev.cameraController,
              micController: ev.micController,
            }
          : prev,
      );
    }).catch(() => null);
    const activityListenerPromise = RemoteBridge.addListener('activityLogUpdated', (ev) => {
      if (Array.isArray(ev.entries)) {
        setActivityLog(ev.entries);
      }
    }).catch(() => null);
    return () => {
      void listenerPromise.then((h) => h?.remove()).catch(() => undefined);
      void activityListenerPromise.then((h) => h?.remove()).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleEnableAll = async () => {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      let next: RemoteBridgeConfig = {
        ...cfg,
        enabled: true,
        allowScreenshot: true,
        allowLocation: true,
        allowTasks: true,
        allowCamera: true,
        allowMic: true,
      };
      if (passInput.trim()) {
        next = applyNewPasscode(next, passInput);
        setPassInput('');
      }
      if (!next.passcodeHash) {
        throw new Error('Set a passcode (4+ chars) before enabling Remote Bridge.');
      }
      next = saveRemoteBridgeConfig(next);
      setCfg(next);
      await syncNativeRemoteBridge(next);
      if (next.passcodeSalt) {
        await registerDeviceOnRelay(next);
        setNotice('Remote Bridge active — Screenshot, GPS, Tasks, Live Camera & Audio Intercom enabled and registered.');
      } else {
        setNotice('Remote Bridge enabled locally.');
      }
      await refreshStatusAndDevices(next.relayUrl);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const next = saveRemoteBridgeConfig({ ...cfg, enabled: false });
      setCfg(next);
      await syncNativeRemoteBridge(next);
      setNotice('Remote Bridge disabled and active streams stopped.');
      await refreshStatusAndDevices(next.relayUrl);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      let next = saveRemoteBridgeConfig(cfg);
      if (passInput.trim()) {
        next = applyNewPasscode(next, passInput);
        setPassInput('');
      }
      if (next.enabled && !next.passcodeHash) {
        next = saveRemoteBridgeConfig({ ...next, enabled: false });
        throw new Error('Set a passcode (4+ chars) before turning the Remote Bridge ON.');
      }
      setCfg(next);
      await syncNativeRemoteBridge(next);
      if (next.passcodeSalt) {
        await registerDeviceOnRelay(next);
        setNotice('Custom settings saved and registered on relay.');
      } else {
        setNotice('Saved locally.');
      }
      await refreshStatusAndDevices(next.relayUrl);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleClearPasscode = async () => {
    const next = clearRemotePasscode(cfg);
    setCfg(next);
    setPassInput('');
    await syncNativeRemoteBridge(next);
    setNotice('Passcode cleared and Remote Bridge turned OFF.');
    setError('');
  };

  const handleCopyId = async () => {
    try {
      await navigator.clipboard?.writeText(cfg.deviceId);
      setNotice('Device ID copied.');
    } catch {
      setNotice(`Device ID: ${cfg.deviceId}`);
    }
  };

  const handleLocationPerm = async () => {
    if (!Capacitor.isNativePlatform()) {
      setNotice('Location permission is requested on Android devices.');
      return;
    }
    try {
      const res = await RemoteBridge.requestLocationPermission();
      setNotice(res.granted ? 'Location permission granted.' : 'Location permission denied.');
      await refreshStatusAndDevices(cfg.relayUrl);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const handleCameraPerm = async () => {
    if (!Capacitor.isNativePlatform()) {
      setNotice('Camera permission is requested on Android devices.');
      return;
    }
    try {
      const res = await RemoteBridge.requestCameraPermission();
      setNotice(res.granted ? 'Camera permission granted.' : 'Camera permission denied.');
      await refreshStatusAndDevices(cfg.relayUrl);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const handleMicPerm = async () => {
    if (!Capacitor.isNativePlatform()) {
      setNotice('Microphone permission is requested on Android devices.');
      return;
    }
    try {
      const res = await RemoteBridge.requestMicPermission();
      setNotice(res.granted ? 'Microphone permission granted.' : 'Microphone permission denied.');
      await refreshStatusAndDevices(cfg.relayUrl);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const handleStopStreams = async () => {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await RemoteBridge.stopStreams();
      setNotice('Active camera/audio stream stopped.');
      await refreshStatusAndDevices(cfg.relayUrl);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const isOn = cfg.enabled && !!cfg.passcodeHash;
  const isStreamingNow = Boolean(nativeStatus?.cameraStreaming || nativeStatus?.micStreaming);
  const enabledCapLabels = [
    cfg.allowScreenshot ? 'Screenshot' : '',
    cfg.allowLocation ? 'GPS' : '',
    cfg.allowTasks ? 'Tasks' : '',
    cfg.allowCamera ? 'Live Camera' : '',
    cfg.allowMic ? 'Audio Intercom' : '',
  ].filter(Boolean);

  return (
    <section className="mx-sec" aria-label="Remote Paired Devices">
      <header className="mx-head">
        <h3>Remote Paired Devices</h3>
        <span className={`mx-badge ${isOn ? 'mx-ok' : 'mx-off'}`}>{isOn ? 'Active' : 'OFF'}</span>
      </header>
      <p className="mx-hint">
        Opt-in paired-device bridge using your own passcode (hashed locally). Only capabilities you approve — camera, microphone, screenshot, GPS location, and safe remote tasks — are shared, with a visible notification and Stop button during live streaming.
      </p>

      <div className="mx-card" style={{ gap: 10, padding: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span>Device name</span>
            <input
              value={cfg.deviceName}
              onChange={(e) => setCfg({ ...cfg, deviceName: e.target.value })}
              placeholder="Home Phone"
              style={{ height: 38, padding: '0 10px', borderRadius: 10, border: '1px solid var(--edge, rgba(255,255,255,.15))', background: 'rgba(0,0,0,.25)', color: 'inherit', fontSize: 13 }}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            <span>Passcode {cfg.passcodeHash ? '(saved)' : '(4+ chars)'}</span>
            <input
              type="password"
              value={passInput}
              onChange={(e) => setPassInput(e.target.value)}
              placeholder={cfg.passcodeHash ? 'Rotate PIN' : 'Set PIN'}
              autoComplete="new-password"
              style={{ height: 38, padding: '0 10px', borderRadius: 10, border: '1px solid var(--edge, rgba(255,255,255,.15))', background: 'rgba(0,0,0,.25)', color: 'inherit', fontSize: 13 }}
            />
          </label>
        </div>

        {isStreamingNow && (
          <div
            role="status"
            aria-live="assertive"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '9px 12px',
              borderRadius: 12,
              background: 'rgba(255, 59, 48, 0.18)',
              border: '1px solid rgba(255, 93, 93, 0.65)',
              fontSize: 12,
            }}
          >
            <span>
              <b>Streaming Live:</b>{' '}
              {[
                nativeStatus?.cameraStreaming ? `Camera (${nativeStatus.cameraLens || 'back'})` : '',
                nativeStatus?.micStreaming ? 'Audio Intercom' : '',
              ]
                .filter(Boolean)
                .join(' + ')}
            </span>
            <button
              type="button"
              className="mx-secondary"
              style={{ minHeight: 32, padding: '0 12px', fontSize: 12, background: '#ff3b30', color: '#fff', border: 0 }}
              onClick={() => void handleStopStreams()}
            >
              Stop
            </button>
          </div>
        )}

        <div className="mx-actions">
          {isOn ? (
            <button
              type="button"
              className="mx-secondary"
              style={{ minHeight: 42, fontSize: 14, borderColor: 'rgba(255, 93, 93, 0.55)', color: '#ffb3ad' }}
              disabled={busy}
              onClick={() => void handleDisable()}
            >
              {busy ? 'Disabling…' : 'Disable Remote Bridge'}
            </button>
          ) : (
            <button type="button" className="mx-primary" style={{ minHeight: 42, fontSize: 14 }} disabled={busy} onClick={() => void handleEnableAll()}>
              {busy ? 'Enabling…' : 'Enable All & Register'}
            </button>
          )}
          <button
            type="button"
            className="mx-secondary"
            style={{ minHeight: 42, fontSize: 13 }}
            onClick={() => setShowController((v) => !v)}
          >
            {showController ? 'Hide Controller' : 'Open Controller'}
          </button>
        </div>

        {showController && (
          <PairedTargetController
            initialDevices={devices.length ? devices : undefined}
            onSelectTarget={(deviceId) => setCfg((prev) => ({ ...prev, defaultTargetDeviceId: deviceId }))}
          />
        )}

        <p className="mx-hint" style={{ fontSize: 12, marginTop: -2 }}>
          {isOn
            ? `Active: ${enabledCapLabels.length ? enabledCapLabels.join(' · ') : 'Bridge listener only (all capabilities OFF)'}`
            : 'Enables Remote Bridge, Screenshot, GPS, Tasks, Live Camera & Audio Intercom'}
        </p>

        {notice && <p className="mx-note" style={{ fontSize: 12.5 }}>{notice}</p>}
        {error && <p className="mx-error" style={{ fontSize: 12.5, padding: '8px 10px' }}>{error}</p>}

        <details className="mx-details" style={{ gap: 10 }}>
          <summary style={{ fontSize: 13.5, minHeight: 38 }}>
            Device ID, Permissions &amp; Paired Devices ({devices.length})
          </summary>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '7px 10px', fontSize: 12.5 }}>
            <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 7, color: 'inherit' }}>
              <input
                type="checkbox"
                checked={cfg.enabled}
                style={{ width: 16, height: 16 }}
                onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
              />
              <span>Enable Remote Bridge</span>
            </label>
            <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 7, color: 'inherit' }}>
              <input
                type="checkbox"
                checked={cfg.allowScreenshot}
                style={{ width: 16, height: 16 }}
                onChange={(e) => setCfg({ ...cfg, allowScreenshot: e.target.checked })}
              />
              <span>Allow Screenshot</span>
            </label>
            <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 7, color: 'inherit' }}>
              <input
                type="checkbox"
                checked={cfg.allowLocation}
                style={{ width: 16, height: 16 }}
                onChange={(e) => setCfg({ ...cfg, allowLocation: e.target.checked })}
              />
              <span>Allow GPS Location</span>
            </label>
            <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 7, color: 'inherit' }}>
              <input
                type="checkbox"
                checked={cfg.allowTasks}
                style={{ width: 16, height: 16 }}
                onChange={(e) => setCfg({ ...cfg, allowTasks: e.target.checked })}
              />
              <span>Allow Safe Tasks</span>
            </label>
            <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 7, color: 'inherit' }}>
              <input
                type="checkbox"
                checked={cfg.allowCamera}
                style={{ width: 16, height: 16 }}
                onChange={(e) => setCfg({ ...cfg, allowCamera: e.target.checked })}
              />
              <span>Allow Live Camera</span>
            </label>
            <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 7, color: 'inherit' }}>
              <input
                type="checkbox"
                checked={cfg.allowMic}
                style={{ width: 16, height: 16 }}
                onChange={(e) => setCfg({ ...cfg, allowMic: e.target.checked })}
              />
              <span>Allow Audio Intercom</span>
            </label>
            <label style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 7, color: 'inherit', gridColumn: '1 / -1' }}>
              <input
                type="checkbox"
                checked={cfg.restartOnBoot}
                style={{ width: 16, height: 16 }}
                onChange={(e) => setCfg({ ...cfg, restartOnBoot: e.target.checked })}
              />
              <span>Restart after reboot (keeps visible notification &amp; Stop button)</span>
            </label>
          </div>

          <div className="mx-actions">
            <button type="button" className="mx-secondary" style={{ minHeight: 38, fontSize: 12.5 }} disabled={busy} onClick={() => void handleSave()}>
              {busy ? 'Saving…' : 'Save Custom Settings'}
            </button>
            {cfg.passcodeHash && (
              <button type="button" className="mx-secondary" style={{ minHeight: 38, fontSize: 12.5 }} onClick={() => void handleClearPasscode()}>
                Clear Passcode
              </button>
            )}
          </div>

          <div className="mx-row">
            <span style={{ fontSize: 12, wordBreak: 'break-all' }}>
              ID: <code>{cfg.deviceId}</code>
            </span>
            <button type="button" className="mx-secondary" style={{ minHeight: 30, padding: '0 10px', fontSize: 11.5 }} onClick={() => void handleCopyId()}>
              Copy ID
            </button>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
            <span>Relay URL</span>
            <input
              value={cfg.relayUrl}
              onChange={(e) => setCfg({ ...cfg, relayUrl: e.target.value })}
              placeholder="https://velvetvoice-api-production.up.railway.app"
              style={{ height: 38, padding: '0 10px', borderRadius: 10, border: '1px solid var(--edge, rgba(255,255,255,.15))', background: 'rgba(0,0,0,.25)', color: 'inherit', fontSize: 12.5 }}
            />
          </label>

          {nativeStatus && (
            <p className="mx-hint" style={{ fontSize: 12 }}>
              Service: {nativeStatus.running ? 'Running' : 'Stopped'} · Location:{' '}
              {nativeStatus.hasLocationPermission ? 'Granted' : 'Missing'} · Camera:{' '}
              {nativeStatus.hasCameraPermission ? 'Granted' : 'Missing'} · Mic:{' '}
              {nativeStatus.hasMicPermission ? 'Granted' : 'Missing'} · Accessibility:{' '}
              {nativeStatus.hasAccessibility ? 'ON' : 'OFF'}
            </p>
          )}

          <div className="mx-actions">
            <button type="button" className="mx-secondary" style={{ minHeight: 36, fontSize: 12 }} onClick={() => void handleLocationPerm()}>
              Grant Location
            </button>
            <button type="button" className="mx-secondary" style={{ minHeight: 36, fontSize: 12 }} onClick={() => void handleCameraPerm()}>
              Grant Camera
            </button>
            <button type="button" className="mx-secondary" style={{ minHeight: 36, fontSize: 12 }} onClick={() => void handleMicPerm()}>
              Grant Mic
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 2 }}>
            <div className="mx-row">
              <b style={{ fontSize: 12.5 }}>Paired Devices ({devices.length})</b>
              <button
                type="button"
                className="mx-secondary"
                style={{ minHeight: 30, padding: '0 10px', fontSize: 11.5 }}
                onClick={() => void refreshStatusAndDevices(cfg.relayUrl)}
              >
                Refresh
              </button>
            </div>
            {devices.length === 0 ? (
              <p className="mx-hint" style={{ fontSize: 12 }}>No paired devices registered yet. Set a passcode and tap Save &amp; Register on each phone.</p>
            ) : (
              <ul className="mx-caps">
                {devices.map((d) => {
                  const isSelf = d.deviceId === cfg.deviceId;
                  const isDef = d.deviceId === cfg.defaultTargetDeviceId;
                  return (
                    <li key={d.deviceId} style={{ padding: '10px 12px' }}>
                      <div className="mx-cap-head">
                        <b style={{ fontSize: 13 }}>
                          {d.name} {isSelf ? '(This phone)' : ''}
                        </b>
                        {!isSelf &&
                          (isDef ? (
                            <span className="mx-badge mx-ok" style={{ fontSize: 10.5 }}>Active Target</span>
                          ) : (
                            <button
                              type="button"
                              className="mx-secondary"
                              style={{ minHeight: 28, padding: '0 10px', fontSize: 11 }}
                              onClick={() => {
                                const next = saveRemoteBridgeConfig({ ...cfg, defaultTargetDeviceId: d.deviceId });
                                setCfg(next);
                              }}
                            >
                              Select Target
                            </button>
                          ))}
                      </div>
                      <p style={{ fontSize: 11.5 }}>
                        {d.deviceId}
                        {typeof d.batteryPct === 'number' ? ` · ${d.batteryPct}%${d.charging ? '⚡' : ''}` : ''}
                        {d.networkType ? ` · ${d.networkType.toUpperCase()}` : ''} · Shot:{' '}
                        {d.capabilities.screenshot ? 'ON' : 'OFF'} · GPS:{' '}
                        {d.capabilities.location ? 'ON' : 'OFF'} · Tasks: {d.capabilities.tasks ? 'ON' : 'OFF'} · Cam:{' '}
                        {d.capabilities.camera ? 'ON' : 'OFF'} · Mic: {d.capabilities.mic ? 'ON' : 'OFF'}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </details>

        <details className="mx-details" style={{ gap: 10 }}>
          <summary style={{ fontSize: 13.5, minHeight: 38 }}>
            Recent Activity ({activityLog.length})
          </summary>

          <div className="mx-actions">
            <button
              type="button"
              className="mx-secondary"
              style={{ minHeight: 32, padding: '0 10px', fontSize: 11.5 }}
              onClick={() => void refreshActivityLog()}
            >
              Refresh Log
            </button>
            <button
              type="button"
              className="mx-secondary"
              style={{ minHeight: 32, padding: '0 10px', fontSize: 11.5 }}
              disabled={activityLog.length === 0}
              onClick={() => void handleClearActivityLog()}
            >
              Clear Log
            </button>
          </div>

          {activityLog.length === 0 ? (
            <p className="mx-hint" style={{ fontSize: 12 }}>
              No remote requests logged yet. Incoming requests keep their grouped alert notification and are also recorded here.
            </p>
          ) : (
            <ul className="mx-caps">
              {activityLog.map((entry, idx) => (
                <li key={`${entry.id || entry.timestamp}-${idx}`} style={{ padding: '8px 12px' }}>
                  <div className="mx-cap-head">
                    <b style={{ fontSize: 12.5 }}>{entry.controllerName || 'Paired device'}</b>
                    <span
                      className={`mx-badge ${entry.outcome === 'ok' ? 'mx-ok' : 'mx-off'}`}
                      style={{ fontSize: 10 }}
                    >
                      {entry.outcome || 'received'}
                    </span>
                  </div>
                  <p style={{ fontSize: 11.5 }}>
                    {entry.summary || 'command'} · {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </details>
      </div>
    </section>
  );
}

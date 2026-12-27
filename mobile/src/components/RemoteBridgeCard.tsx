import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { RemoteBridge, type RemoteBridgeNativeStatus } from '../plugins/remoteBridge';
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

  const refreshStatusAndDevices = async (relayUrl = cfg.relayUrl) => {
    if (Capacitor.isNativePlatform()) {
      const st = await RemoteBridge.getStatus().catch(() => null);
      setNativeStatus(st);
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
    return () => {
      void listenerPromise.then((h) => h?.remove()).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
        setNotice('Saved and registered on relay.');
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

  return (
    <section className="mx-sec" aria-label="Remote Paired Devices">
      <header className="mx-head">
        <h3>Remote Paired Devices</h3>
        <span className={`mx-badge ${isOn ? 'mx-ok' : 'mx-off'}`}>{isOn ? 'Active' : 'OFF'}</span>
      </header>
      <p className="mx-hint">
        Opt-in bridge between your paired Jarvis phones. Requires your own passcode (hashed locally) and shows a visible notification whenever a remote request runs.
      </p>

      <div className="mx-card">
        <div className="mx-row">
          <span style={{ fontSize: 12, wordBreak: 'break-all' }}>
            ID: <code>{cfg.deviceId}</code>
          </span>
          <button type="button" className="mx-secondary" style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }} onClick={() => void handleCopyId()}>
            Copy ID
          </button>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>Device name</span>
          <input
            value={cfg.deviceName}
            onChange={(e) => setCfg({ ...cfg, deviceName: e.target.value })}
            placeholder="e.g. Home Phone"
            style={{ height: 42, padding: '0 12px', borderRadius: 12, border: '1px solid var(--edge, rgba(255,255,255,.15))', background: 'rgba(0,0,0,.25)', color: 'inherit' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>Relay URL</span>
          <input
            value={cfg.relayUrl}
            onChange={(e) => setCfg({ ...cfg, relayUrl: e.target.value })}
            placeholder="https://velvetvoice-api-production.up.railway.app"
            style={{ height: 42, padding: '0 12px', borderRadius: 12, border: '1px solid var(--edge, rgba(255,255,255,.15))', background: 'rgba(0,0,0,.25)', color: 'inherit' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>Passcode {cfg.passcodeHash ? '(saved — enter new value to rotate)' : '(not set)'}</span>
          <input
            type="password"
            value={passInput}
            onChange={(e) => setPassInput(e.target.value)}
            placeholder="Enter 4+ character passcode"
            autoComplete="new-password"
            style={{ height: 42, padding: '0 12px', borderRadius: 12, border: '1px solid var(--edge, rgba(255,255,255,.15))', background: 'rgba(0,0,0,.25)', color: 'inherit' }}
          />
        </label>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
            />
            <span>Enable Remote Bridge listener on this phone</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={cfg.allowScreenshot}
              onChange={(e) => setCfg({ ...cfg, allowScreenshot: e.target.checked })}
            />
            <span>Allow Screenshot sharing (requires Accessibility)</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={cfg.allowLocation}
              onChange={(e) => setCfg({ ...cfg, allowLocation: e.target.checked })}
            />
            <span>Allow GPS Location sharing</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={cfg.allowTasks}
              onChange={(e) => setCfg({ ...cfg, allowTasks: e.target.checked })}
            />
            <span>Allow Safe Remote Tasks (irreversible sends stay blocked)</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={cfg.allowCamera}
              onChange={(e) => setCfg({ ...cfg, allowCamera: e.target.checked })}
            />
            <span>Allow Live Camera (shows active notification &amp; Stop button)</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={cfg.allowMic}
              onChange={(e) => setCfg({ ...cfg, allowMic: e.target.checked })}
            />
            <span>Allow Audio Intercom (shows active notification &amp; Stop button)</span>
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
              padding: '10px 12px',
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
              style={{ minHeight: 34, padding: '0 12px', fontSize: 12, background: '#ff3b30', color: '#fff', border: 0 }}
              onClick={() => void handleStopStreams()}
            >
              Stop
            </button>
          </div>
        )}

        {cfg.enabled && !cfg.passcodeHash && passInput.trim().length < 4 && (
          <p className="mx-error" role="alert">
            Enter a 4+ character passcode and tap Save &amp; Register to start listening.
          </p>
        )}

        {nativeStatus && (
          <p className="mx-hint">
            Service: {nativeStatus.running ? 'Running' : 'Stopped'} · Location:{' '}
            {nativeStatus.hasLocationPermission ? 'Granted' : 'Missing'} · Camera:{' '}
            {nativeStatus.hasCameraPermission ? 'Granted' : 'Missing'} · Mic:{' '}
            {nativeStatus.hasMicPermission ? 'Granted' : 'Missing'} · Accessibility:{' '}
            {nativeStatus.hasAccessibility ? 'ON' : 'OFF'}
          </p>
        )}

        <div className="mx-actions">
          <button type="button" className="mx-primary" disabled={busy} onClick={() => void handleSave()}>
            {busy ? 'Saving…' : 'Save & Register'}
          </button>
          <button type="button" className="mx-secondary" onClick={() => void handleLocationPerm()}>
            Grant Location
          </button>
          <button type="button" className="mx-secondary" onClick={() => void handleCameraPerm()}>
            Grant Camera
          </button>
          <button type="button" className="mx-secondary" onClick={() => void handleMicPerm()}>
            Grant Mic
          </button>
          {cfg.passcodeHash && (
            <button type="button" className="mx-secondary" onClick={() => void handleClearPasscode()}>
              Clear Passcode
            </button>
          )}
        </div>

        {notice && <p className="mx-note">{notice}</p>}
        {error && <p className="mx-error">{error}</p>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6 }}>
          <div className="mx-row">
            <b style={{ fontSize: 13 }}>Paired Devices ({devices.length})</b>
            <button
              type="button"
              className="mx-secondary"
              style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
              onClick={() => void refreshStatusAndDevices(cfg.relayUrl)}
            >
              Refresh
            </button>
          </div>
          {devices.length === 0 ? (
            <p className="mx-hint">No paired devices registered yet. Set a passcode and tap Save &amp; Register on each phone.</p>
          ) : (
            <ul className="mx-caps">
              {devices.map((d) => {
                const isSelf = d.deviceId === cfg.deviceId;
                const isDef = d.deviceId === cfg.defaultTargetDeviceId;
                return (
                  <li key={d.deviceId}>
                    <div className="mx-cap-head">
                      <b>
                        {d.name} {isSelf ? '(This phone)' : ''}
                      </b>
                      {!isSelf && (
                        <button
                          type="button"
                          className="mx-secondary"
                          style={{ minHeight: 30, padding: '0 10px', fontSize: 11 }}
                          onClick={() => {
                            const next = saveRemoteBridgeConfig({ ...cfg, defaultTargetDeviceId: d.deviceId });
                            setCfg(next);
                          }}
                        >
                          {isDef ? 'Default' : 'Set Default'}
                        </button>
                      )}
                    </div>
                    <p>
                      {d.deviceId} · Shot: {d.capabilities.screenshot ? 'ON' : 'OFF'} · GPS:{' '}
                      {d.capabilities.location ? 'ON' : 'OFF'} · Tasks: {d.capabilities.tasks ? 'ON' : 'OFF'} · Cam:{' '}
                      {d.capabilities.camera ? 'ON' : 'OFF'} · Mic: {d.capabilities.mic ? 'ON' : 'OFF'}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

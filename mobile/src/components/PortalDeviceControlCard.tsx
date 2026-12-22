import { useCallback, useEffect, useState } from 'react';
import { onPhone } from '../lib/phone';
import { requiresConfirmationScheme } from '../lib/portal/sentinel';
import {
  UltronPortal,
  type DeepLinkDiscovery,
  type DeepLinkResolution,
  type ImeStatus,
  type NotificationBatch,
  type RpcStatus,
  type WatchdogStatus,
} from '../plugins/portal';

/**
 * Compact opt-in controls for the 4 adapted mobilerun-portal capabilities:
 *   A. Custom Keyboard IME & Explicit Clipboard Bridge
 *   B. Deep-Link Manifest Inspector & Safe Resolver
 *   C. Notification Debounce Queue & Keep-Alive / Screen-Awake Watchdog
 *   D. Local Authenticated HTTP (8080) / WebSocket (8081) JSON-RPC Adapter
 *
 * Collapsed by default so existing UI remains clean and uncluttered.
 */
export function PortalDeviceControlCard() {
  const [open, setOpen] = useState(false);
  const [ime, setIme] = useState<ImeStatus | null>(null);
  const [wd, setWd] = useState<WatchdogStatus | null>(null);
  const [rpc, setRpc] = useState<RpcStatus | null>(null);
  const [token, setToken] = useState('');
  const [pkg, setPkg] = useState('com.whatsapp');
  const [uri, setUri] = useState('whatsapp://send?text=Hi');
  const [discovery, setDiscovery] = useState<DeepLinkDiscovery | null>(null);
  const [resolution, setResolution] = useState<DeepLinkResolution | null>(null);
  const [batches, setBatches] = useState<NotificationBatch[]>([]);
  const [clipText, setClipText] = useState('');
  const [maskSecrets, setMaskSecrets] = useState(true);
  const [allowLan, setAllowLan] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    if (!onPhone()) return;
    try {
      const [i, w, r] = await Promise.all([
        UltronPortal.imeStatus(),
        UltronPortal.watchdogStatus(),
        UltronPortal.rpcStatus(),
      ]);
      setIme(i);
      setWd(w);
      setRpc(r);
      setAllowLan(!!r.allowLan);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  const toggleWatchdog = async (enabled: boolean, screenAwake: boolean) => {
    setErr('');
    try {
      const next = await UltronPortal.setWatchdog({ enabled, screenAwake });
      setWd(next);
      setNote(enabled ? 'Keep-Alive watchdog active.' : 'Keep-Alive watchdog paused.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const toggleDebounce = async (enabled: boolean, mask: boolean) => {
    setErr('');
    try {
      await UltronPortal.setNotificationDebounce({ enabled, maskSecrets: mask });
      setMaskSecrets(mask);
      void refresh();
      setNote(enabled ? 'Notification debounce queue ON (5s batch / 30s cap).' : 'Notification debounce queue OFF.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const discoverLinks = async () => {
    setErr('');
    setDiscovery(null);
    try {
      const d = await UltronPortal.discoverDeepLinks({ package: pkg.trim() });
      setDiscovery(d);
      setNote(`Found ${d.filters.length} ACTION_VIEW intent filter(s) in ${d.package}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const resolveLink = async () => {
    setErr('');
    setResolution(null);
    try {
      const res = await UltronPortal.resolveDeepLink({ package: pkg.trim(), deepLink: uri.trim() });
      setResolution(res);
      setNote(res.canResolve ? 'Deep link resolved safely.' : 'No callable handler matched.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const openLink = async (confirmed = false) => {
    setErr('');
    if (!confirmed && requiresConfirmationScheme(uri)) {
      setNote('Sentinel Guard: sensitive scheme requires explicit confirmation tap.');
      return;
    }
    try {
      const r = await UltronPortal.openDeepLink({ package: pkg.trim(), deepLink: uri.trim(), confirmed });
      setNote(r.opened ? `Opened ${r.uri}` : r.reason || 'Blocked by Sentinel.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const toggleRpc = async (start: boolean) => {
    setErr('');
    try {
      if (start) {
        await UltronPortal.startRpc({ allowLan });
        setNote(`Local JSON-RPC started (HTTP :8080, WS :8081, ${allowLan ? 'LAN ON' : 'loopback 127.0.0.1 only'}).`);
      } else {
        await UltronPortal.stopRpc();
        setNote('Local JSON-RPC stopped.');
      }
      void refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <details className="mx-details" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Device Control & Portal (IME · Deep Links · Watchdog · Local RPC)</summary>
      {!onPhone() ? (
        <p className="mx-hint">Android device par native IME, Deep Links, Watchdog aur Local HTTP/WS RPC active hote hain.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
          <p className="mx-hint">
            <b>Sentinel Safety Guard LOCKED ON:</b> Password/OTP/PIN fields, SMS, APK installs, sensitive deep links, and data wipes always require explicit confirmation.
          </p>

          {/* A. Keyboard IME & Explicit Clipboard */}
          <div className="mx-card">
            <b>A. Custom Keyboard IME & Clipboard</b>
            <p className="mx-hint">
              Active: {ime?.available ? 'Yes' : 'No'} · Selected: {ime?.selected ? 'Yes' : 'No'} · Field ready: {ime?.hasInputConnection ? 'Yes' : 'No'}
            </p>
            <div className="mx-actions">
              <button type="button" className="mx-secondary" onClick={() => void UltronPortal.openImeSettings()}>
                Keyboard Settings
              </button>
              <button
                type="button"
                className="mx-secondary"
                onClick={() => void UltronPortal.clipboardRead().then((r) => setClipText(r.text)).catch((e) => setErr(String(e)))}
              >
                Read Clipboard
              </button>
              <button
                type="button"
                className="mx-secondary"
                onClick={() => void UltronPortal.clipboardClear().then(() => { setClipText(''); setNote('Clipboard cleared.'); })}
              >
                Clear Clipboard
              </button>
            </div>
            {clipText && <p className="mx-hint">Clipboard: {clipText.slice(0, 120)}</p>}
          </div>

          {/* B. Deep-Link Manifest Inspector & Resolver */}
          <div className="mx-card">
            <b>B. Deep-Link Inspector & Resolver</b>
            <input value={pkg} onChange={(e) => setPkg(e.target.value)} placeholder="com.whatsapp" />
            <input value={uri} onChange={(e) => setUri(e.target.value)} placeholder="whatsapp://send?text=Hi" />
            <div className="mx-actions">
              <button type="button" className="mx-secondary" onClick={() => void discoverLinks()}>Discover</button>
              <button type="button" className="mx-secondary" onClick={() => void resolveLink()}>Resolve</button>
              <button type="button" className="mx-primary" onClick={() => void openLink(false)}>Open</button>
              {requiresConfirmationScheme(uri) && (
                <button type="button" className="mx-secondary" onClick={() => void openLink(true)}>Confirm Open</button>
              )}
            </div>
            {discovery && <p className="mx-hint">{discovery.filters.length} manifest filter(s) · complete: {String(discovery.declarationsComplete)}</p>}
            {resolution && <p className="mx-hint">canResolve: {String(resolution.canResolve)} · matches: {resolution.matches.length}</p>}
          </div>

          {/* C. Notification Debounce Queue & Keep-Alive Watchdog */}
          <div className="mx-card">
            <b>C. Notification Queue & Keep-Alive Watchdog</b>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={!!wd?.enabled}
                onChange={(e) => void toggleWatchdog(e.target.checked, !!wd?.screenAwake)}
              />
              Keep-Alive Watchdog (JarvisVoiceService + FloatingOrbService)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={!!wd?.screenAwake}
                onChange={(e) => void toggleWatchdog(!!wd?.enabled, e.target.checked)}
              />
              Keep Screen Awake (bounded WakeLock)
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={!!wd?.notifDebounce}
                onChange={(e) => void toggleDebounce(e.target.checked, maskSecrets)}
              />
              Notification Debounce Queue (opt-in, 5s batch / OTP mask)
            </label>
            <div className="mx-actions">
              <button
                type="button"
                className="mx-secondary"
                onClick={() => void UltronPortal.getQueuedNotifications({ limit: 15, drain: false }).then((r) => setBatches(r.batches))}
              >
                Queued ({wd?.notifQueued ?? 0})
              </button>
              <button
                type="button"
                className="mx-secondary"
                onClick={() => void UltronPortal.clearQueuedNotifications().then(() => { setBatches([]); void refresh(); })}
              >
                Clear Queue
              </button>
            </div>
            {batches.length > 0 && (
              <p className="mx-hint">{batches.map((b) => `${b.sender} (${b.count})`).join(', ')}</p>
            )}
          </div>

          {/* D. Local Authenticated HTTP (8080) / WS (8081) JSON-RPC */}
          <div className="mx-card">
            <b>D. Local JSON-RPC API (HTTP :8080 / WS :8081)</b>
            <p className="mx-hint">
              Status: {rpc?.running ? `ON (${rpc.loopbackOnly ? '127.0.0.1 only' : 'LAN enabled'})` : 'OFF'} · Keystore token: {rpc?.hasToken ? 'Ready' : 'Not generated'}
            </p>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={allowLan}
                onChange={(e) => setAllowLan(e.target.checked)}
              />
              Allow LAN exposure (default OFF — loopback only)
            </label>
            <div className="mx-actions">
              {rpc?.running ? (
                <button type="button" className="mx-secondary" onClick={() => void toggleRpc(false)}>Stop API</button>
              ) : (
                <button type="button" className="mx-primary" onClick={() => void toggleRpc(true)}>Start API</button>
              )}
              <button
                type="button"
                className="mx-secondary"
                onClick={() => void UltronPortal.getRpcToken().then((r) => setToken(r.token))}
              >
                Show Token
              </button>
              <button
                type="button"
                className="mx-secondary"
                onClick={() => void UltronPortal.rotateRpcToken().then((r) => { setToken(r.token); setNote('Token rotated in Android Keystore.'); })}
              >
                Rotate Token
              </button>
            </div>
            {token && (
              <p className="mx-hint" style={{ wordBreak: 'break-all' }}>
                Bearer token: <code>{token}</code>
              </p>
            )}
          </div>

          {note && <p className="mx-note">{note}</p>}
          {err && <p className="mx-error" role="alert">{err}</p>}
        </div>
      )}
    </details>
  );
}

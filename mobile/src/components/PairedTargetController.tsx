import { useEffect, useRef, useState } from 'react';
import { Camera, Clock, Layers, MapPin, Mic, RefreshCw, Smartphone, Square, Video } from 'lucide-react';
import {
  buildGoogleMapsUrl,
  clearRemoteStreamFlags,
  fetchBatchReport,
  listPairedDevices,
  loadRemoteBridgeConfig,
  normalizeImageDataUrl,
  saveRemoteBridgeConfig,
  sendRemoteCommand,
  startFleetBatchJob,
  startRemoteCameraSession,
  startRemoteMicSession,
  stopActiveRemoteStreams,
  subscribeRemoteStream,
  type ActiveRemoteStreamSession,
  type BatchJobReport,
  type RemoteBridgeConfig,
  type RemoteCameraAction,
  type RemoteDevice,
  type RemoteMicAction,
} from '../lib/remote/remoteBridge';

const ONLINE_WINDOW_MS = 2 * 60_000;
const BATCH_POLL_MS = 2500;
const MAX_BATCH_POLLS = 14;
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function formatNetworkLabel(net?: string): string {
  const low = (net || '').trim().toLowerCase();
  if (low === 'wifi') return 'Wi-Fi';
  if (low === 'mobile') return 'Mobile';
  if (low === 'ethernet') return 'Ethernet';
  if (low === 'offline') return 'Offline';
  return low ? low.toUpperCase() : '';
}

function formatLastSeen(ts?: number): string {
  if (!ts) return 'Offline';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `Seen ${diffSec}s ago`;
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `Seen ${mins}m ago`;
  return `Seen ${Math.round(mins / 60)}h ago`;
}

/**
 * Compact Fleet Bot & Paired Target Controller panel.
 * Requires the owner to enter the target device's passcode in memory (never
 * stored in localStorage and never defaulted to a hardcoded shared PIN).
 */
export type PairedTargetControllerProps = {
  initialDevices?: RemoteDevice[];
  initialBatchReport?: BatchJobReport | null;
  onSelectTarget?: (deviceId: string) => void;
};

export function PairedTargetController({
  initialDevices,
  initialBatchReport,
  onSelectTarget,
}: PairedTargetControllerProps) {
  const [cfg, setCfg] = useState<RemoteBridgeConfig>(loadRemoteBridgeConfig);
  const [devices, setDevices] = useState<RemoteDevice[]>(initialDevices ?? []);
  const [passcode, setPasscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [activeStream, setActiveStream] = useState<ActiveRemoteStreamSession | null>(null);
  const [batchReport, setBatchReport] = useState<BatchJobReport | null>(initialBatchReport ?? null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => subscribeRemoteStream(setActiveStream), []);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  const refresh = async (relayUrl = cfg.relayUrl) => {
    setBusy(true);
    try {
      const list = await listPairedDevices(relayUrl);
      setDevices(list);
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!initialDevices) {
      void refresh(cfg.relayUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const targets = devices.filter((d) => d.deviceId !== cfg.deviceId);
  const activeTarget =
    targets.find((d) => d.deviceId === cfg.defaultTargetDeviceId) ??
    (targets.length ? [...targets].sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0))[0] : null);

  const selectTarget = (deviceId: string) => {
    const next = saveRemoteBridgeConfig({ ...cfg, defaultTargetDeviceId: deviceId });
    setCfg(next);
    onSelectTarget?.(deviceId);
    const hit = targets.find((d) => d.deviceId === deviceId);
    setNotice(hit ? `Active target: ${hit.name}` : 'Active target updated.');
    setError('');
  };

  const pollBatchUntilDone = (relayUrl: string, jobId: string, attempt = 0) => {
    if (typeof window === 'undefined') return;
    if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
    pollTimerRef.current = window.setTimeout(async () => {
      try {
        const rep = await fetchBatchReport(relayUrl, jobId);
        setBatchReport(rep);
        if (rep.pending > 0 && rep.status === 'running' && attempt + 1 < MAX_BATCH_POLLS) {
          pollBatchUntilDone(relayUrl, jobId, attempt + 1);
        }
      } catch {
        // keep last snapshot
      }
    }, BATCH_POLL_MS);
  };

  const refreshBatchReport = async (jobId = batchReport?.jobId) => {
    if (!jobId) return;
    setBusy(true);
    try {
      const rep = await fetchBatchReport(cfg.relayUrl, jobId);
      setBatchReport(rep);
      setError('');
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const dispatchAction = async (opts: {
    label: string;
    screenshot?: boolean;
    location?: boolean;
    cameraAction?: RemoteCameraAction;
    micAction?: RemoteMicAction;
  }) => {
    setError('');
    setNotice('');
    if (!activeTarget) {
      setError('No paired target device found. Register another phone first.');
      return;
    }
    const pin = passcode.trim();
    if (pin.length < 4) {
      setError('Enter the target device passcode (4+ chars) to send commands.');
      return;
    }
    setBusy(true);
    try {
      const curCfg = loadRemoteBridgeConfig();
      const sent = await sendRemoteCommand(
        {
          passcode: pin,
          screenshot: Boolean(opts.screenshot),
          location: Boolean(opts.location),
          ...(opts.cameraAction ? { cameraAction: opts.cameraAction } : {}),
          ...(opts.micAction ? { micAction: opts.micAction } : {}),
          remoteTask: '',
          targetDevice: activeTarget.deviceId,
          raw: opts.label,
        },
        curCfg,
      );
      if ((opts.cameraAction === 'front' || opts.cameraAction === 'back') && sent.streamKey) {
        startRemoteCameraSession({
          relayUrl: curCfg.relayUrl,
          targetDevice: sent.targetDevice,
          passcode: pin,
          commandId: sent.commandId,
          streamKey: sent.streamKey,
          lens: opts.cameraAction,
        });
      } else if (opts.cameraAction === 'off') {
        clearRemoteStreamFlags({ camera: true, targetDeviceId: sent.targetDevice.deviceId });
      }
      if (opts.micAction === 'on' && sent.streamKey) {
        startRemoteMicSession({
          relayUrl: curCfg.relayUrl,
          targetDevice: sent.targetDevice,
          passcode: pin,
          commandId: sent.commandId,
          streamKey: sent.streamKey,
        });
      } else if (opts.micAction === 'off') {
        clearRemoteStreamFlags({ mic: true, targetDeviceId: sent.targetDevice.deviceId });
      }
      setNotice(`${opts.label} sent to ${sent.targetDevice.name}.`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunBatchAll = async () => {
    setError('');
    setNotice('');
    if (!targets.length) {
      setError('No paired target devices found for fleet batch.');
      return;
    }
    const pin = passcode.trim();
    if (pin.length < 4) {
      setError('Enter the target device passcode (4+ chars) to run batch on all devices.');
      return;
    }
    setBusy(true);
    try {
      const curCfg = loadRemoteBridgeConfig();
      const started = await startFleetBatchJob(
        { action: 'screenshot', passcode: pin, targetIds: 'all', devices },
        curCfg,
      );
      const rep = await fetchBatchReport(curCfg.relayUrl, started.jobId).catch(() => null);
      if (rep) setBatchReport(rep);
      setNotice(`Batch ${started.jobId} queued for ${started.total} device(s).`);
      if (started.pending > 0) pollBatchUntilDone(curCfg.relayUrl, started.jobId);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSchedule0300 = async () => {
    setError('');
    setNotice('');
    if (!targets.length) {
      setError('No paired target devices found to schedule.');
      return;
    }
    setBusy(true);
    try {
      const curCfg = loadRemoteBridgeConfig();
      const started = await startFleetBatchJob(
        { action: 'screenshot', targetIds: 'all', scheduledAt: 'daily:03:00', devices },
        curCfg,
      );
      const rep = await fetchBatchReport(curCfg.relayUrl, started.jobId).catch(() => null);
      if (rep) setBatchReport(rep);
      setNotice(`Scheduled daily 03:00 IST (${started.jobId}). Owner passcode dispatch required when due.`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleStopAll = async () => {
    setBusy(true);
    try {
      await stopActiveRemoteStreams({ camera: true, mic: true });
      setNotice('Stop signal sent for active streams.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Fleet Bot & Controller Panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        padding: 12,
        borderRadius: 14,
        background: 'rgba(6, 20, 30, 0.85)',
        border: '1px solid var(--edge, rgba(255,255,255,.16))',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <b style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <Smartphone size={14} aria-hidden /> Fleet Bot &amp; Controller Panel
        </b>
        <button
          type="button"
          className="mx-secondary"
          style={{ minHeight: 28, padding: '0 9px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
          disabled={busy}
          onClick={() => void refresh(cfg.relayUrl)}
        >
          <RefreshCw size={11} aria-hidden /> Refresh
        </button>
      </div>

      {targets.length === 0 ? (
        <p className="mx-hint" style={{ fontSize: 12, margin: 0 }}>
          No other paired devices registered yet.
        </p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {targets.map((d) => {
            const isTarget = activeTarget?.deviceId === d.deviceId;
            const online = Boolean(d.lastSeen && Date.now() - d.lastSeen <= ONLINE_WINDOW_MS);
            return (
              <li
                key={d.deviceId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '7px 10px',
                  borderRadius: 10,
                  background: isTarget ? 'rgba(61, 245, 139, 0.12)' : 'rgba(255,255,255,0.04)',
                  border: `1px solid ${isTarget ? 'rgba(61, 245, 139, 0.45)' : 'rgba(255,255,255,0.1)'}`,
                }}
              >
                <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <b style={{ fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {d.name}
                  </b>
                  <small style={{ fontSize: 10.5, opacity: 0.78 }}>
                    {online ? '● Online' : '○ Idle'} · {formatLastSeen(d.lastSeen)}
                    {typeof d.batteryPct === 'number' ? ` · ${d.batteryPct}%${d.charging ? '⚡' : ''}` : ''}
                    {formatNetworkLabel(d.networkType) ? ` · ${formatNetworkLabel(d.networkType)}` : ''}
                  </small>
                </div>
                {isTarget ? (
                  <span className="mx-badge mx-ok" style={{ fontSize: 10.5 }}>Active Target</span>
                ) : (
                  <button
                    type="button"
                    className="mx-secondary"
                    style={{ minHeight: 28, padding: '0 9px', fontSize: 11 }}
                    onClick={() => selectTarget(d.deviceId)}
                  >
                    Select Target
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
        <span>Target passcode (in-memory only, never saved)</span>
        <input
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          placeholder="Enter target device's 4+ char PIN"
          autoComplete="off"
          style={{
            height: 36,
            padding: '0 10px',
            borderRadius: 10,
            border: '1px solid var(--edge, rgba(255,255,255,.15))',
            background: 'rgba(0,0,0,.28)',
            color: 'inherit',
            fontSize: 12.5,
          }}
        />
      </label>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <button
          type="button"
          className="mx-secondary"
          style={{ minHeight: 34, fontSize: 11.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
          disabled={busy || !activeTarget}
          onClick={() => void dispatchAction({ label: 'Screenshot', screenshot: true })}
        >
          <Camera size={12} aria-hidden /> Screenshot
        </button>
        <button
          type="button"
          className="mx-secondary"
          style={{ minHeight: 34, fontSize: 11.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
          disabled={busy || !activeTarget}
          onClick={() => void dispatchAction({ label: 'GPS Location', location: true })}
        >
          <MapPin size={12} aria-hidden /> GPS
        </button>
        <button
          type="button"
          className="mx-secondary"
          style={{ minHeight: 34, fontSize: 11.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
          disabled={busy || !activeTarget}
          onClick={() =>
            void dispatchAction(
              activeStream?.cameraActive
                ? { label: 'Camera Off', cameraAction: 'off' }
                : { label: 'Live Camera', cameraAction: 'back' },
            )
          }
        >
          <Video size={12} aria-hidden /> {activeStream?.cameraActive ? 'Camera Off' : 'Live Camera'}
        </button>
        <button
          type="button"
          className="mx-secondary"
          style={{ minHeight: 34, fontSize: 11.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
          disabled={busy || !activeTarget}
          onClick={() =>
            void dispatchAction(
              activeStream?.micActive
                ? { label: 'Mic Off', micAction: 'off' }
                : { label: 'Audio Intercom', micAction: 'on' },
            )
          }
        >
          <Mic size={12} aria-hidden /> {activeStream?.micActive ? 'Mic Off' : 'Audio Intercom'}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <button
          type="button"
          className="mx-primary"
          style={{ minHeight: 34, fontSize: 11.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
          disabled={busy || !targets.length}
          onClick={() => void handleRunBatchAll()}
        >
          <Layers size={12} aria-hidden /> Run Batch on All
        </button>
        <button
          type="button"
          className="mx-secondary"
          style={{ minHeight: 34, fontSize: 11.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
          disabled={busy || !targets.length}
          onClick={() => void handleSchedule0300()}
        >
          <Clock size={12} aria-hidden /> Schedule 03:00 IST
        </button>
      </div>

      {batchReport && (
        <div
          aria-label="Batch Report"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: 9,
            borderRadius: 10,
            background: 'rgba(0,0,0,0.34)',
            border: '1px solid rgba(34,230,255,0.28)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <b style={{ fontSize: 11.5 }}>Batch Report · {batchReport.jobId}</b>
            <button
              type="button"
              className="mx-secondary"
              style={{ minHeight: 24, padding: '0 7px', fontSize: 10 }}
              disabled={busy}
              onClick={() => void refreshBatchReport(batchReport.jobId)}
            >
              Refresh
            </button>
          </div>
          <small style={{ fontSize: 10.5, opacity: 0.85 }}>
            Status: {batchReport.status} · Total {batchReport.total} · Done {batchReport.completed} · Pending {batchReport.pending} · Failed {batchReport.failed}
          </small>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 6 }}>
            {batchReport.devices.map((d) => {
              const thumb = normalizeImageDataUrl(d.imageBase64);
              return (
                <div
                  key={d.deviceId}
                  style={{
                    padding: 6,
                    borderRadius: 8,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                    fontSize: 10.5,
                  }}
                >
                  <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.deviceName}</b>
                  <span style={{ opacity: 0.82 }}>{d.status}</span>
                  {d.statusText && <small style={{ fontSize: 10, opacity: 0.72 }}>{d.statusText}</small>}
                  {thumb && (
                    <img
                      src={thumb}
                      alt={`Batch screenshot from ${d.deviceName}`}
                      style={{ width: '100%', maxHeight: 72, objectFit: 'cover', borderRadius: 6 }}
                    />
                  )}
                  {d.location && (
                    <a
                      href={buildGoogleMapsUrl(d.location.latitude, d.location.longitude)}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: '#22e6ff', fontSize: 10 }}
                    >
                      Maps Link
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeStream && (activeStream.cameraActive || activeStream.micActive) && (
        <button
          type="button"
          className="mx-secondary"
          style={{
            minHeight: 34,
            fontSize: 12,
            background: '#ff3b30',
            color: '#fff',
            border: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
          }}
          disabled={busy}
          onClick={() => void handleStopAll()}
        >
          <Square size={11} fill="currentColor" aria-hidden /> Stop Active Stream
        </button>
      )}

      {notice && <p className="mx-note" style={{ fontSize: 11.5, margin: 0 }}>{notice}</p>}
      {error && <p className="mx-error" style={{ fontSize: 11.5, margin: 0, padding: '6px 9px' }}>{error}</p>}
    </section>
  );
}

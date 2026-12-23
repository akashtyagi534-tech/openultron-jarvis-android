/**
 * JARVIS ULTRA Phase 2 — Device Tab (`Control Center` | `Calls & SMS` | `SAF Files`).
 * Every control calls real native Capacitor plugins with honest OS restriction notes
 * and Sentinel confirmation gates for calls, SMS, and file deletion.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Cpu,
  FileArchive,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import {
  DeviceControl,
  type AppPermissionsDetail,
  type DeviceTelemetry,
  type InstalledAppSummary,
  type SystemSettingsTarget,
} from '../plugins/device-control';
import {
  CallsSms,
  type CallLogRow,
  type CallsSmsPermStatus,
  type ContactRow,
  type SmsRow,
} from '../plugins/calls-sms';
import { SafFiles, type SafEntry, type SafFolder } from '../plugins/saf-files';
import { UltronAutomation } from '../plugins/automation';
import { buildPerformanceReport, evaluateDeviceHealth, formatRate, formatStorageBytes } from '../lib/device/perfReport';
import { redactOtpCodes, scanSmsSpam, summarizeMissedCalls, summarizeSmsInbox } from '../lib/comms/spamCheck';
import {
  base64ToBytes,
  bytesToBase64,
  createZip,
  extractZipSafe,
  generateDocx,
  generateSimplePdf,
  groupByHash,
  groupBySize,
  readDocxText,
  readPptxSlides,
  readXlsxSheets,
} from '../lib/files/docTools';
import { xlsx } from '../lib/workflows/xlsx';
import { ConfirmButton, CopyBtn, Section, msg } from './superagent/ui';

type SubTab = 'control' | 'comms' | 'files';

export function DeviceTab() {
  useLang();
  const [sub, setSub] = useState<SubTab>(() => {
    const saved = localStorage.getItem('ultron.device.sub');
    return saved === 'comms' || saved === 'files' ? saved : 'control';
  });
  const pick = (s: SubTab) => {
    setSub(s);
    try {
      localStorage.setItem('ultron.device.sub', s);
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="sa">
      <div className="sa-chips" role="tablist" aria-label={bi('Device modules', 'Device modules')}>
        <button type="button" className={sub === 'control' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('control')}>
          <Smartphone size={13} aria-hidden /> {bi('Control Center', 'Control Center')}
        </button>
        <button type="button" className={sub === 'comms' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('comms')}>
          <Phone size={13} aria-hidden /> {bi('Calls & SMS', 'Calls & SMS')}
        </button>
        <button type="button" className={sub === 'files' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('files')}>
          <FolderOpen size={13} aria-hidden /> {bi('SAF File Manager', 'SAF File Manager')}
        </button>
      </div>
      {sub === 'control' && <ControlCenterView />}
      {sub === 'comms' && <CallsSmsView />}
      {sub === 'files' && <SafFileManagerView />}
    </div>
  );
}

// ================================================================ 1. Control Center
function ControlCenterView() {
  const [tel, setTel] = useState<DeviceTelemetry | null>(null);
  const [apps, setApps] = useState<InstalledAppSummary[]>([]);
  const [appQuery, setAppQuery] = useState('');
  const [permDetail, setPermDetail] = useState<AppPermissionsDetail | null>(null);
  const [report, setReport] = useState('');
  const [timerMin, setTimerMin] = useState('5');
  const [torchOn, setTorchOn] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    setErr('');
    try {
      const t = await DeviceControl.getTelemetry();
      setTel(t);
    } catch (e) {
      setErr(msg(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const loadApps = async () => {
    setErr('');
    try {
      const res = await DeviceControl.listInstalledApps({ includeSystem: false });
      setApps(res.apps);
      setNote(`${res.total} installed apps loaded.`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const inspectApp = async (pkg: string) => {
    setErr('');
    try {
      setPermDetail(await DeviceControl.getAppPermissions({ pkg }));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const toggleDnd = async (on: boolean) => {
    setErr('');
    setNote('');
    try {
      const r = await DeviceControl.setDnd({ on });
      setNote(r.granted ? `DND ${on ? 'ON' : 'OFF'} (${r.mode}).` : 'DND Access settings khol diya — permission allow karo.');
      void refresh();
    } catch (e) {
      setErr(msg(e));
    }
  };

  const openSet = async (what: SystemSettingsTarget, pkg?: string) => {
    setErr('');
    try {
      await DeviceControl.openSystemSettings({ what, pkg });
    } catch (e) {
      setErr(msg(e));
    }
  };

  const runTimer = async () => {
    const mins = Math.max(1, parseInt(timerMin, 10) || 1);
    setErr('');
    try {
      await DeviceControl.setTimer({ seconds: mins * 60, label: `Jarvis ${mins}m` });
      setNote(`${mins} min timer opened.`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const toggleTorch = async () => {
    setErr('');
    try {
      const r = await UltronAutomation.setTorch({ on: !torchOn });
      setTorchOn(r.on);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const health = tel ? evaluateDeviceHealth(tel) : null;
  const filteredApps = apps.filter(
    (a) => !appQuery.trim() || a.name.toLowerCase().includes(appQuery.toLowerCase()) || a.pkg.toLowerCase().includes(appQuery.toLowerCase()),
  );

  return (
    <>
      <Section
        title={bi('Device Control Center', 'Device Control Center')}
        hint={bi('Live Battery, RAM, StatFs Storage, CPU, Network speed, DND, Timers & Power Menu assist.', 'Live Battery, RAM, Storage, CPU, Network speed, DND, Timers aur Power Menu.')}
      >
        <div className="sa-card">
          <div className="sa-row">
            <button type="button" className="sa-btn primary" onClick={() => void refresh()}>
              <RefreshCw size={14} aria-hidden /> {bi('Refresh telemetry', 'Refresh')}
            </button>
            {health && <span className={`sa-badge ${health.score >= 80 ? 'on' : ''}`}>Health {health.score}/100</span>}
          </div>
          {tel && (
            <div className="sa-grid2">
              <div className="sa-stat">
                <small>Battery</small>
                <b>{tel.battery.pct ?? '?'}% {tel.battery.charging ? '⚡' : ''} · {tel.battery.tempC.toFixed(1)}°C</b>
                <small>{tel.battery.health} · {tel.battery.voltageMv}mV</small>
              </div>
              <div className="sa-stat">
                <small><Cpu size={11} aria-hidden /> RAM & CPU</small>
                <b>{tel.ram.pct}% ({formatStorageBytes(tel.ram.usedBytes)} / {formatStorageBytes(tel.ram.totalBytes)})</b>
                <small>{tel.cpu.cores} cores ({tel.cpu.arch}){tel.cpu.load1m !== null ? ` · load ${tel.cpu.load1m.toFixed(2)}` : ''}</small>
              </div>
              <div className="sa-stat">
                <small><HardDrive size={11} aria-hidden /> Storage</small>
                <b>{tel.storage.pct}% used</b>
                <small>{formatStorageBytes(tel.storage.freeBytes)} free / {formatStorageBytes(tel.storage.totalBytes)}</small>
              </div>
              <div className="sa-stat">
                <small>Network</small>
                <b>{tel.network.connected ? tel.network.type.toUpperCase() : 'Offline'}</b>
                <small>↓ {formatRate(tel.network.rxBps)} · ↑ {formatRate(tel.network.txBps)}</small>
              </div>
            </div>
          )}
          {health && health.findings.map((f, i) => (
            <p key={i} className={f.level === 'critical' ? 'sa-err' : f.level === 'ok' ? 'sa-ok' : 'sa-hint'}>
              [{f.level.toUpperCase()}] {f.label}: {f.detail}
            </p>
          ))}
          <div className="sa-row">
            <button type="button" className="sa-btn sm" onClick={() => void toggleTorch()}>{torchOn ? 'Torch OFF' : 'Torch ON'}</button>
            <button type="button" className="sa-btn sm" onClick={() => void toggleDnd(true)}>DND ON</button>
            <button type="button" className="sa-btn sm" onClick={() => void toggleDnd(false)}>DND OFF</button>
            <button type="button" className="sa-btn sm" onClick={() => void DeviceControl.powerDialog().catch((e) => setErr(msg(e)))}>Power Menu</button>
          </div>
          <div className="sa-row">
            <input className="sa-in" style={{ maxWidth: 90 }} type="number" min={1} max={1440} value={timerMin} onChange={(e) => setTimerMin(e.target.value)} aria-label="Timer minutes" />
            <button type="button" className="sa-btn sm" onClick={() => void runTimer()}>Set Timer (min)</button>
            {tel && (
              <button type="button" className="sa-btn sm" onClick={() => setReport(buildPerformanceReport(tel, apps))}>
                Generate Perf Report
              </button>
            )}
          </div>
          <div className="sa-chips">
            {(['hotspot', 'storage', 'battery', 'wifi', 'bluetooth', 'location', 'accessibility', 'apps', 'developer'] as SystemSettingsTarget[]).map((w) => (
              <button key={w} type="button" className="sa-chip" onClick={() => void openSet(w)}>{w}</button>
            ))}
          </div>
          {note && <p className="sa-ok">{note}</p>}
          {err && <p className="sa-err">{err}</p>}
          {report && (
            <div className="sa-card">
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11 }}>{report}</pre>
              <CopyBtn text={report} />
            </div>
          )}
          <p className="sa-hint">
            Note: Non-root Android blocks force-stopping other apps and direct reboot; use Power Menu or App Info below as the supported OS alternative.
          </p>
        </div>
      </Section>

      <Section title={bi('Installed Apps & Permissions Audit', 'Installed Apps & Permissions Audit')}>
        <div className="sa-card">
          <div className="sa-row">
            <button type="button" className="sa-btn" onClick={() => void loadApps()}>Load Installed Apps</button>
            <input className="sa-in" placeholder="Filter app name / package…" value={appQuery} onChange={(e) => setAppQuery(e.target.value)} />
          </div>
          {permDetail && (
            <div className="sa-card">
              <div className="sa-item-head">
                <b>{permDetail.name} ({permDetail.versionName || 'n/a'})</b>
                <button type="button" className="sa-btn sm" onClick={() => void openSet('appInfo', permDetail.pkg)}>App Info</button>
              </div>
              <p className="sa-hint">{permDetail.pkg}</p>
              <p className={permDetail.dangerousGranted.length ? 'sa-err' : 'sa-ok'}>
                Dangerous granted ({permDetail.dangerousGranted.length}): {permDetail.dangerousGranted.map((p) => p.split('.').pop()).join(', ') || 'none'}
              </p>
              <p className="sa-hint">Total granted: {permDetail.granted.length} · denied: {permDetail.denied.length}</p>
            </div>
          )}
          {filteredApps.slice(0, 40).map((a) => (
            <div key={a.pkg} className="sa-item-head">
              <span style={{ fontSize: 12 }}>{a.name} <small>({a.dangerousGrantedCount} dangerous)</small></span>
              <button type="button" className="sa-btn sm" onClick={() => void inspectApp(a.pkg)}>Audit</button>
            </div>
          ))}
        </div>
      </Section>
    </>
  );
}

// ================================================================ 2. Calls & SMS (Option B)
function CallsSmsView() {
  const [perms, setPerms] = useState<CallsSmsPermStatus | null>(null);
  const [contactQ, setContactQ] = useState('');
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [calls, setCalls] = useState<CallLogRow[]>([]);
  const [sms, setSms] = useState<SmsRow[]>([]);
  const [targetNum, setTargetNum] = useState('');
  const [smsBody, setSmsBody] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const refreshPerms = useCallback(async () => {
    try {
      setPerms(await CallsSms.permissionStatus());
    } catch (e) {
      setErr(msg(e));
    }
  }, []);

  useEffect(() => {
    void refreshPerms();
  }, [refreshPerms]);

  const ask = async (scope: 'contacts' | 'callPhone' | 'callLog' | 'readSms' | 'sendSms' | 'all') => {
    setErr('');
    try {
      setPerms(await CallsSms.requestAccess({ scope }));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const findContacts = async () => {
    setErr('');
    try {
      const r = await CallsSms.searchContacts({ query: contactQ, limit: 15 });
      setContacts(r.contacts);
      setNote(`${r.contacts.length} contacts found.`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const loadCalls = async () => {
    setErr('');
    try {
      const r = await CallsSms.recentCallLog({ limit: 25 });
      setCalls(r.calls);
      setNote(summarizeMissedCalls(r.calls, 24));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const loadSms = async () => {
    setErr('');
    try {
      const r = await CallsSms.readSms({ limit: 25 });
      setSms(r.messages);
      setNote(summarizeSmsInbox(r.messages, 4));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const dial = async (number: string, direct: boolean) => {
    setErr('');
    try {
      const r = await CallsSms.dialOrCall({ number, direct });
      setNote(r.mode === 'call' ? `Calling ${r.number}…` : `Dialer opened for ${r.number}.`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const sendMsg = async (direct: boolean) => {
    setErr('');
    try {
      const r = await CallsSms.sendSms({ number: targetNum, body: smsBody, direct });
      setNote(r.mode === 'sent' ? `SMS sent to ${r.number}.` : `SMS draft opened for ${r.number}.`);
      if (r.mode === 'sent') setSmsBody('');
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title={bi('Calls & SMS (Option B — Sentinel Gated)', 'Calls & SMS (Option B — Sentinel Gate)')}
      hint={bi('Direct calls & SMS always require 2-step Confirm. Third-party call recording is blocked on Android 10–15 by OS policy.', 'Direct call aur SMS ke liye hamesha 2-step Confirm zaroori hai. Android 10–15 me call recording OS level par blocked hai.')}
    >
      <div className="sa-card">
        <div className="sa-chips">
          {perms && (['contacts', 'callPhone', 'callLog', 'readSms', 'sendSms'] as const).map((k) => (
            <button key={k} type="button" className={perms[k] ? 'sa-chip on' : 'sa-chip'} onClick={() => void ask(k)}>
              {k}: {perms[k] ? 'ON' : 'Allow'}
            </button>
          ))}
          <button type="button" className="sa-chip" onClick={() => void ask('all')}>Allow All</button>
        </div>

        <div className="sa-row">
          <input className="sa-in" placeholder="Search contact name or number…" value={contactQ} onChange={(e) => setContactQ(e.target.value)} />
          <button type="button" className="sa-btn sm" onClick={() => void findContacts()}><Search size={13} aria-hidden /> Search</button>
        </div>
        {contacts.map((c, i) => (
          <div key={`${c.number}-${i}`} className="sa-item-head">
            <span style={{ fontSize: 12 }}><b>{c.name}</b> · {c.number}</span>
            <div className="sa-row">
              <button type="button" className="sa-btn sm" onClick={() => { setTargetNum(c.number); void dial(c.number, false); }}>Dial</button>
              <ConfirmButton className="sa-btn sm danger" label="Call" confirm="Confirm Call" onConfirm={() => void dial(c.number, true)} />
            </div>
          </div>
        ))}

        <div className="sa-grid2">
          <input className="sa-in" placeholder="Phone number" value={targetNum} onChange={(e) => setTargetNum(e.target.value)} />
          <input className="sa-in" placeholder="SMS message text…" value={smsBody} onChange={(e) => setSmsBody(e.target.value)} />
        </div>
        <div className="sa-row">
          <button type="button" className="sa-btn sm" disabled={!targetNum.trim()} onClick={() => void dial(targetNum, false)}>Open Dialer</button>
          <ConfirmButton className="sa-btn sm danger" label="Direct Call" confirm="Confirm Call" onConfirm={() => void dial(targetNum, true)} />
          <button type="button" className="sa-btn sm" disabled={!targetNum.trim() || !smsBody.trim()} onClick={() => void sendMsg(false)}>Open SMS Draft</button>
          <ConfirmButton className="sa-btn sm danger" label="Send SMS" confirm="Confirm Send" onConfirm={() => void sendMsg(true)} />
        </div>

        <div className="sa-row">
          <button type="button" className="sa-btn" onClick={() => void loadCalls()}>Load Call Log</button>
          <button type="button" className="sa-btn" onClick={() => void loadSms()}>Scan SMS Inbox (Spam/OTP)</button>
        </div>
        {note && <p className="sa-ok" style={{ whiteSpace: 'pre-wrap' }}>{note}</p>}
        {err && <p className="sa-err">{err}</p>}

        {calls.slice(0, 10).map((c, i) => (
          <div key={i} className="sa-item-head" style={{ fontSize: 12 }}>
            <span><b>{c.name}</b> ({c.type})</span>
            <button type="button" className="sa-btn sm" onClick={() => setTargetNum(c.number)}>{c.durationSec}s · Pick</button>
          </div>
        ))}

        {sms.slice(0, 10).map((m) => {
          const v = scanSmsSpam(m);
          return (
            <div key={m.id} className="sa-card" style={{ padding: 8 }}>
              <div className="sa-item-head">
                <b style={{ fontSize: 12 }}>{m.address}</b>
                <span className={`sa-badge ${v.risk === 'high' || v.risk === 'suspicious' ? '' : 'on'}`}>
                  {v.risk === 'high' ? <><ShieldAlert size={11} aria-hidden /> SPAM</> : v.risk.toUpperCase()}
                </span>
              </div>
              <p style={{ fontSize: 12 }}>{redactOtpCodes(m.body)}</p>
              {v.reasons.map((r, ri) => <small key={ri} className="sa-hint">{r}</small>)}
            </div>
          );
        })}
      </div>
    </Section>
  );
}

// ================================================================ 3. SAF File Manager
function SafFileManagerView() {
  const [folders, setFolders] = useState<SafFolder[]>([]);
  const [active, setActive] = useState<SafFolder | null>(null);
  const [parentUri, setParentUri] = useState<string>('');
  const [entries, setEntries] = useState<SafEntry[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [newFolderName, setNewFolderName] = useState('');
  const [docName, setDocName] = useState('jarvis-note');
  const [docType, setDocType] = useState<'docx' | 'pdf' | 'xlsx' | 'txt'>('docx');
  const [docBody, setDocBody] = useState('');
  const [preview, setPreview] = useState('');
  const [renameTarget, setRenameTarget] = useState<{ uri: string; name: string } | null>(null);
  const [destTreeUri, setDestTreeUri] = useState('');
  const [dupSummary, setDupSummary] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const loadFolders = useCallback(async () => {
    try {
      const r = await SafFiles.listSavedFolders();
      setFolders(r.folders);
      if (r.folders.length && !active) {
        setActive(r.folders[0]);
        setDestTreeUri(r.folders[0].uri);
      }
    } catch (e) {
      setErr(msg(e));
    }
  }, [active]);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  const listDir = useCallback(async (treeUri: string, pUri?: string) => {
    setErr('');
    try {
      const r = await SafFiles.listFiles({ treeUri, parentUri: pUri || undefined });
      setEntries(r.files);
      setParentUri(r.parentDocUri);
    } catch (e) {
      setErr(msg(e));
    }
  }, []);

  useEffect(() => {
    if (active) void listDir(active.uri);
  }, [active, listDir]);

  const pickFolder = async () => {
    setErr('');
    try {
      const r = await SafFiles.pickFolder();
      if (!r.cancelled && r.uri && r.rootDocUri) {
        const f: SafFolder = { uri: r.uri, rootDocUri: r.rootDocUri, name: r.name || 'Folder' };
        setFolders((prev) => (prev.some((x) => x.uri === f.uri) ? prev : [...prev, f]));
        setActive(f);
        setDestTreeUri((d) => d || f.uri);
        setNote(`Folder linked: ${f.name}`);
      }
    } catch (e) {
      setErr(msg(e));
    }
  };

  const doSearch = async () => {
    if (!active) return;
    setErr('');
    try {
      const r = await SafFiles.searchFiles({ treeUri: active.uri, query: searchQ, maxDepth: 3 });
      setEntries(r.files);
      setNote(`${r.files.length} matches${r.capped ? ' (capped)' : ''}.`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const makeFolder = async () => {
    if (!active || !newFolderName.trim()) return;
    setErr('');
    try {
      await SafFiles.createFolder({ treeUri: active.uri, parentUri: parentUri || undefined, name: newFolderName.trim() });
      setNewFolderName('');
      void listDir(active.uri, parentUri || undefined);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const createDoc = async () => {
    if (!active) return;
    setErr('');
    try {
      const base = docName.trim() || 'jarvis-note';
      let bytes: Uint8Array;
      let mime = 'text/plain';
      let ext = '.txt';
      if (docType === 'docx') {
        bytes = generateDocx(base, docBody || 'Created by JARVIS ULTRA');
        mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        ext = '.docx';
      } else if (docType === 'pdf') {
        bytes = generateSimplePdf(base, docBody || 'Created by JARVIS ULTRA');
        mime = 'application/pdf';
        ext = '.pdf';
      } else if (docType === 'xlsx') {
        const rows = (docBody || 'Item,Value').split(/\r?\n/).map((l) => l.split(',').map((c) => c.trim()));
        bytes = xlsx([{ name: 'Sheet1', rows }]);
        mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        ext = '.xlsx';
      } else {
        bytes = new TextEncoder().encode(docBody);
      }
      const res = await SafFiles.writeFileBase64({
        treeUri: active.uri,
        parentUri: parentUri || undefined,
        name: base.endsWith(ext) ? base : `${base}${ext}`,
        mime,
        base64: bytesToBase64(bytes),
      });
      setNote(`Saved ${res.name} (${formatStorageBytes(res.size)}).`);
      void listDir(active.uri, parentUri || undefined);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const previewFile = async (e: SafEntry) => {
    setErr('');
    setPreview('');
    try {
      const res = await SafFiles.readFileBase64({ uri: e.uri });
      const bytes = base64ToBytes(res.base64);
      const low = e.name.toLowerCase();
      if (low.endsWith('.docx')) setPreview(readDocxText(bytes));
      else if (low.endsWith('.xlsx')) {
        setPreview(readXlsxSheets(bytes).map((s) => `[${s.name}]\n${s.rows.slice(0, 25).map((r) => r.join(' | ')).join('\n')}`).join('\n\n'));
      } else if (low.endsWith('.pptx')) {
        setPreview(readPptxSlides(bytes).map((s) => `Slide ${s.slide}:\n${s.text}`).join('\n\n'));
      } else if (low.endsWith('.zip')) {
        const z = extractZipSafe(bytes);
        setPreview(`ZIP entries (${z.files.length}${z.skipped.length ? `, skipped unsafe: ${z.skipped.length}` : ''}):\n${z.files.slice(0, 50).map((f) => `• ${f.path} (${formatStorageBytes(f.data.byteLength)})`).join('\n')}`);
      } else {
        setPreview(new TextDecoder().decode(bytes).slice(0, 8000));
      }
    } catch (error) {
      setErr(msg(error));
    }
  };

  const zipOne = async (e: SafEntry) => {
    if (!active) return;
    setErr('');
    try {
      const res = await SafFiles.readFileBase64({ uri: e.uri });
      const out = createZip({ [e.name]: base64ToBytes(res.base64) });
      const saved = await SafFiles.writeFileBase64({
        treeUri: active.uri,
        parentUri: parentUri || undefined,
        name: `${e.name}.zip`,
        mime: 'application/zip',
        base64: bytesToBase64(out),
      });
      setNote(`Zipped → ${saved.name} (${formatStorageBytes(saved.size)}).`);
      void listDir(active.uri, parentUri || undefined);
    } catch (error) {
      setErr(msg(error));
    }
  };

  const extractZipToFolder = async (e: SafEntry) => {
    if (!active) return;
    setErr('');
    try {
      const res = await SafFiles.readFileBase64({ uri: e.uri });
      const { files, skipped } = extractZipSafe(base64ToBytes(res.base64));
      const folderName = e.name.replace(/\.zip$/i, '') + '_extracted';
      const dir = await SafFiles.createFolder({ treeUri: active.uri, parentUri: parentUri || undefined, name: folderName });
      for (const f of files.slice(0, 30)) {
        const leaf = f.path.split('/').pop() || 'file';
        await SafFiles.writeFileBase64({
          treeUri: active.uri,
          parentUri: dir.uri,
          name: leaf,
          mime: 'application/octet-stream',
          base64: bytesToBase64(f.data),
        });
      }
      setNote(`Extracted ${Math.min(files.length, 30)}/${files.length} files into ${folderName}${skipped.length ? ` (blocked ${skipped.length} unsafe paths)` : ''}.`);
      void listDir(active.uri, parentUri || undefined);
    } catch (error) {
      setErr(msg(error));
    }
  };

  const findDuplicates = async () => {
    if (!active) return;
    setErr('');
    setDupSummary('Scanning…');
    try {
      const all = await SafFiles.searchFiles({ treeUri: active.uri, query: '', maxDepth: 4, maxResults: 200 });
      const candidates = groupBySize(all.files);
      const hashed: Array<{ file: SafEntry; sha256: string }> = [];
      for (const grp of candidates) {
        for (const f of grp) {
          try {
            const h = await SafFiles.sha256({ uri: f.uri });
            hashed.push({ file: f, sha256: h.sha256 });
          } catch {
            /* skip oversized/unreadable */
          }
        }
      }
      const dups = groupByHash(hashed);
      if (!dups.length) {
        setDupSummary(`Scanned ${all.files.length} files — koi duplicate nahi mila.`);
      } else {
        setDupSummary(
          dups.map((d) => `• ${formatStorageBytes(d.size)} × ${d.files.length}: ${d.files.map((x) => x.relPath || x.name).join(' | ')}`).join('\n'),
        );
      }
    } catch (error) {
      setDupSummary('');
      setErr(msg(error));
    }
  };

  return (
    <Section
      title={bi('SAF External File Manager', 'SAF File Manager')}
      hint={bi('Uses official Android Storage Access Framework (no MANAGE_EXTERNAL_STORAGE). Read/generate DOCX, PDF, XLSX, PPTX, ZIP & SHA-256 duplicate scan.', 'Official Android SAF (bina risky storage permission ke). DOCX, PDF, XLSX, PPTX, ZIP aur SHA-256 duplicate finder.')}
    >
      <div className="sa-card">
        <div className="sa-row">
          <button type="button" className="sa-btn primary" onClick={() => void pickFolder()}>
            <FolderPlus size={14} aria-hidden /> Link Folder
          </button>
          {active && (
            <>
              <button type="button" className="sa-btn sm" onClick={() => void listDir(active.uri)}>Root</button>
              <button type="button" className="sa-btn sm" onClick={() => void findDuplicates()}>Find Duplicates</button>
            </>
          )}
        </div>
        <div className="sa-chips">
          {folders.map((f) => (
            <button key={f.uri} type="button" className={active?.uri === f.uri ? 'sa-chip on' : 'sa-chip'} onClick={() => setActive(f)}>
              {f.name}
            </button>
          ))}
        </div>
        {active && (
          <>
            <div className="sa-row">
              <input className="sa-in" placeholder="Search files recursively…" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} />
              <button type="button" className="sa-btn sm" onClick={() => void doSearch()}>Search</button>
            </div>
            <div className="sa-row">
              <input className="sa-in" placeholder="New folder name…" value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} />
              <button type="button" className="sa-btn sm" onClick={() => void makeFolder()}>Create Folder</button>
            </div>

            <div className="sa-card">
              <small><b><FilePlus2 size={12} aria-hidden /> Generate Document</b></small>
              <div className="sa-grid2">
                <input className="sa-in" value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="filename" />
                <select className="sa-select" value={docType} onChange={(e) => setDocType(e.target.value as 'docx' | 'pdf' | 'xlsx' | 'txt')}>
                  <option value="docx">.docx (Word)</option>
                  <option value="pdf">.pdf (ASCII/EN)</option>
                  <option value="xlsx">.xlsx (CSV lines)</option>
                  <option value="txt">.txt</option>
                </select>
              </div>
              <textarea className="sa-in" rows={2} placeholder="Document text (or CSV rows for .xlsx)…" value={docBody} onChange={(e) => setDocBody(e.target.value)} />
              <button type="button" className="sa-btn sm primary" onClick={() => void createDoc()}>Save to Folder</button>
            </div>

            {renameTarget && (
              <div className="sa-row">
                <input className="sa-in" value={renameTarget.name} onChange={(e) => setRenameTarget({ ...renameTarget, name: e.target.value })} />
                <button
                  type="button"
                  className="sa-btn sm primary"
                  onClick={() => void SafFiles.renameFile({ uri: renameTarget.uri, newName: renameTarget.name }).then(() => { setRenameTarget(null); void listDir(active.uri, parentUri || undefined); }).catch((e) => setErr(msg(e)))}
                >
                  Save Name
                </button>
                <button type="button" className="sa-btn sm" onClick={() => setRenameTarget(null)}>Cancel</button>
              </div>
            )}

            {folders.length > 1 && (
              <label className="sa-label">
                Copy/Move destination folder
                <select className="sa-select" value={destTreeUri} onChange={(e) => setDestTreeUri(e.target.value)}>
                  {folders.map((f) => <option key={f.uri} value={f.uri}>{f.name}</option>)}
                </select>
              </label>
            )}

            {entries.map((e) => (
              <div key={e.uri} className="sa-card" style={{ padding: 8 }}>
                <div className="sa-item-head">
                  <span style={{ fontSize: 12 }}>
                    {e.isDir ? '📁 ' : '📄 '}<b>{e.relPath || e.name}</b> {!e.isDir && <small>({formatStorageBytes(e.size)})</small>}
                  </span>
                  {e.isDir ? (
                    <button type="button" className="sa-btn sm" onClick={() => void listDir(active.uri, e.uri)}>Open</button>
                  ) : (
                    <button type="button" className="sa-btn sm" onClick={() => void previewFile(e)}>Read</button>
                  )}
                </div>
                <div className="sa-row">
                  {!e.isDir && (
                    <>
                      <button type="button" className="sa-btn sm" onClick={() => void SafFiles.openWithSystem({ uri: e.uri, mime: e.mime }).catch((er) => setErr(msg(er)))}>Open App</button>
                      <button type="button" className="sa-btn sm" onClick={() => void zipOne(e)}><FileArchive size={12} aria-hidden /> ZIP</button>
                      {e.name.toLowerCase().endsWith('.zip') && (
                        <button type="button" className="sa-btn sm" onClick={() => void extractZipToFolder(e)}>Extract</button>
                      )}
                      {destTreeUri && (
                        <>
                          <button type="button" className="sa-btn sm" onClick={() => void SafFiles.copyFile({ sourceUri: e.uri, destTreeUri }).then((r) => setNote(`Copied ${r.name}`)).catch((er) => setErr(msg(er)))}>Copy</button>
                          <button type="button" className="sa-btn sm" onClick={() => void SafFiles.moveFile({ sourceUri: e.uri, destTreeUri }).then(() => { setNote(`Moved ${e.name}`); void listDir(active.uri, parentUri || undefined); }).catch((er) => setErr(msg(er)))}>Move</button>
                        </>
                      )}
                    </>
                  )}
                  <button type="button" className="sa-btn sm" onClick={() => setRenameTarget({ uri: e.uri, name: e.name })}>Rename</button>
                  <ConfirmButton
                    className="sa-btn sm danger"
                    label="Delete"
                    confirm="Confirm Delete"
                    onConfirm={() => void SafFiles.deleteFile({ uri: e.uri }).then(() => { setNote(`Deleted ${e.name}`); void listDir(active.uri, parentUri || undefined); }).catch((er) => setErr(msg(er)))}
                  />
                </div>
              </div>
            ))}
          </>
        )}
        {dupSummary && <pre className="sa-hint" style={{ whiteSpace: 'pre-wrap' }}>{dupSummary}</pre>}
        {preview && <pre className="sa-card" style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 240, overflow: 'auto' }}>{preview}</pre>}
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

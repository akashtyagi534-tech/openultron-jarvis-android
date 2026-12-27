import { useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  Brain,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Mic,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { UltronAutomation } from '../plugins/automation';
import { CallsSms } from '../plugins/calls-sms';
import { DeviceControl } from '../plugins/device-control';
import { RemoteBridge } from '../plugins/remoteBridge';
import { openJarvis } from '../lib/jarvis-nav';
import { parseCommand } from '../lib/voice/commands';
import { runIntent } from '../lib/agent/executor';
import {
  CORE_VOICE_COMMANDS,
  SPECIALIZED_AGENTS,
  ULTRA_MODULES,
  brainEngine,
  isUltraModuleEnabled,
  loadEnabledUltraModules,
  loadSavedPlaces,
  saveSavedPlaces,
  setUltraModuleEnabled,
  voiceEngine,
  type UltraEngineId,
  type UltraModuleStatus,
} from '../lib/ultra';

export const OPEN_ULTRA_HUB_EVENT = 'ultron:open-ultra-hub';

export function openUltraFeatureHub(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_ULTRA_HUB_EVENT));
}

type PermRow = {
  id: string;
  label: string;
  status: 'granted' | 'missing' | 'manual';
  hint: string;
  onAction?: () => void;
};

const STATUS_META: Record<UltraModuleStatus, { label: string; cls: string }> = {
  live: { label: 'Live', cls: 'mx-ok' },
  'intent-assisted': { label: 'Intent / Assist', cls: 'mx-ok' },
  partial: { label: 'Partial', cls: 'mx-warn' },
  'needs-config': { label: 'Needs Key/API', cls: 'mx-warn' },
};

/**
 * Unified JARVIS ULTRA Feature & Permission Hub.
 * Displays the 3 Core Engines, 6 Specialized Agents, 11 Android permissions,
 * all 21 feature modules (with search, filter, toggle & live test), and the
 * 20 built-in Module 21 voice commands.
 */
export function UltraFeatureHub({ onClose }: { onClose?: () => void } = {}) {
  const [query, setQuery] = useState('');
  const [engineFilter, setEngineFilter] = useState<'all' | UltraEngineId>('all');
  const [enabledMap, setEnabledMap] = useState<Record<string, boolean>>(loadEnabledUltraModules);
  const [brainMode, setBrainMode] = useState<'cloud' | 'privacy'>(() => brainEngine.getStatus().mode);
  const [testOut, setTestOut] = useState<string>('');
  const [busyCmd, setBusyCmd] = useState<string>('');
  const [expandedId, setExpandedId] = useState<number | null>(21);
  const [places, setPlaces] = useState(loadSavedPlaces);
  const [perms, setPerms] = useState<PermRow[]>([]);

  const refreshPermissions = async () => {
    const isNative = Capacitor.isNativePlatform();
    const auto = isNative ? await UltronAutomation.status().catch(() => null) : null;
    const orb = isNative ? await UltronAutomation.orbStatus().catch(() => null) : null;
    const cs = isNative ? await CallsSms.permissionStatus().catch(() => null) : null;
    const rb = isNative ? await RemoteBridge.getStatus().catch(() => null) : null;

    setPerms([
      {
        id: 'accessibility',
        label: 'Accessibility Service',
        status: auto?.accessibility ? 'granted' : isNative ? 'missing' : 'manual',
        hint: 'Screen reading, taps, lock, back, scroll & screenshots',
        onAction: () => void UltronAutomation.openSettings({ what: 'accessibility' }).catch(() => undefined),
      },
      {
        id: 'overlay',
        label: 'Overlay (Floating Orb)',
        status: orb?.permission ? 'granted' : isNative ? 'missing' : 'manual',
        hint: 'Talk over WhatsApp/YouTube/other apps',
        onAction: () => void UltronAutomation.openSettings({ what: 'overlay' }).catch(() => undefined),
      },
      {
        id: 'notifications',
        label: 'Notification Listener',
        status: auto?.notifications ? 'granted' : isNative ? 'missing' : 'manual',
        hint: 'Read WhatsApp/SMS/bank notifications aloud',
        onAction: () => void UltronAutomation.openSettings({ what: 'notifications' }).catch(() => undefined),
      },
      {
        id: 'mic',
        label: 'Microphone',
        status: 'manual',
        hint: 'Wake word, voice dictation & barge-in',
        onAction: () => void UltronAutomation.openSettings({ what: 'app' }).catch(() => undefined),
      },
      {
        id: 'camera',
        label: 'Camera',
        status: 'manual',
        hint: 'Live vision, OCR, QR/barcode & photo analysis',
        onAction: () => void UltronAutomation.openSettings({ what: 'app' }).catch(() => undefined),
      },
      {
        id: 'contacts',
        label: 'Contacts',
        status: cs?.contacts ? 'granted' : isNative ? 'missing' : 'manual',
        hint: 'Fuzzy contact lookup for calls & messaging',
        onAction: () => void CallsSms.requestAccess({ scope: 'contacts' }).then(() => refreshPermissions()).catch(() => undefined),
      },
      {
        id: 'callsms',
        label: 'Call & SMS',
        status: cs?.callPhone && cs?.sendSms ? 'granted' : isNative ? 'missing' : 'manual',
        hint: 'Direct call/SMS (confirmation-gated by default)',
        onAction: () => void CallsSms.requestAccess({ scope: 'all' }).then(() => refreshPermissions()).catch(() => undefined),
      },
      {
        id: 'location',
        label: 'Location (GPS)',
        status: rb?.hasLocationPermission ? 'granted' : isNative ? 'missing' : 'manual',
        hint: 'Maps navigation, nearby search & paired-device GPS',
        onAction: () => void RemoteBridge.requestLocationPermission().then(() => refreshPermissions()).catch(() => undefined),
      },
      {
        id: 'storage',
        label: 'Storage / SAF Files',
        status: 'manual',
        hint: 'PDF/DOCX/XLSX reading, reports & backups',
        onAction: () => void DeviceControl.openSystemSettings({ what: 'storage' }).catch(() => undefined),
      },
      {
        id: 'calendar',
        label: 'Calendar',
        status: 'manual',
        hint: 'Schedule lookup & calendar event creation',
        onAction: () => void UltronAutomation.openSettings({ what: 'app' }).catch(() => undefined),
      },
      {
        id: 'deviceadmin',
        label: 'Device Admin / Screen Lock',
        status: auto?.accessibility ? 'granted' : isNative ? 'missing' : 'manual',
        hint: 'Screen lock & power dialog via Accessibility/Settings',
        onAction: () => void UltronAutomation.openSettings({ what: 'accessibility' }).catch(() => undefined),
      },
    ]);
  };

  useEffect(() => {
    void refreshPermissions();
  }, []);

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ULTRA_MODULES.filter((m) => {
      if (engineFilter !== 'all' && m.engine !== engineFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.summary.toLowerCase().includes(q) ||
        m.features.some((f) => f.toLowerCase().includes(q)) ||
        String(m.id) === q
      );
    });
  }, [query, engineFilter]);

  const toggleModule = (slug: string, next: boolean) => {
    setEnabledMap(setUltraModuleEnabled(slug, next));
  };

  const toggleOfflineMode = () => {
    const next = brainEngine.toggleMode();
    setBrainMode(next);
    setTestOut(next === 'privacy' ? 'Switched to Offline Command Engine.' : 'Switched to Online AI Brain (Cloud + Search).');
  };

  const runTestCommand = async (phrase: string) => {
    setBusyCmd(phrase);
    try {
      const parsed = parseCommand(phrase);
      const reply = await runIntent(parsed, {});
      setTestOut(`"${phrase}" -> [${parsed.kind}] ${reply.text}`);
      setBrainMode(brainEngine.getStatus().mode);
    } catch (e) {
      setTestOut(`"${phrase}" failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyCmd('');
    }
  };

  const voiceSnap = voiceEngine.getStatus();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--acc, #22e6ff)' }}>
            JARVIS ULTRA — OS Hub
          </h3>
          <small style={{ opacity: 0.72, fontSize: 11.5 }}>
            3 Core Engines · 6 Specialized Agents · 21 Modules · 20 Core Voice Commands
          </small>
        </div>
        {onClose && (
          <button type="button" className="mx-secondary" style={{ minHeight: 36, padding: '0 10px' }} onClick={onClose} aria-label="Close Ultra Hub">
            <X size={16} />
          </button>
        )}
      </div>

      {/* 3 Core Engines */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        <div className="mx-card" style={{ padding: 10, gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 700 }}>
            <Mic size={13} aria-hidden /> Voice Engine
          </div>
          <small style={{ opacity: 0.75, fontSize: 10.5 }}>
            Wake: {voiceSnap.wakeWord ? 'ON' : 'OFF'} · {voiceSnap.language.toUpperCase()}
          </small>
        </div>
        <button
          type="button"
          className="mx-card"
          style={{ padding: 10, gap: 4, textAlign: 'left', color: 'inherit', cursor: 'pointer' }}
          onClick={toggleOfflineMode}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 700 }}>
            {brainMode === 'privacy' ? <WifiOff size={13} aria-hidden /> : <Wifi size={13} aria-hidden />} AI Brain
          </div>
          <small style={{ opacity: 0.85, fontSize: 10.5 }}>
            {brainMode === 'privacy' ? 'Offline Mode (tap)' : 'Online Mode (tap)'}
          </small>
        </button>
        <div className="mx-card" style={{ padding: 10, gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, fontWeight: 700 }}>
            <Zap size={13} aria-hidden /> Action Engine
          </div>
          <small style={{ opacity: 0.75, fontSize: 10.5 }}>
            {ULTRA_MODULES.filter((m) => m.engine === 'action').length} modules wired
          </small>
        </div>
      </div>

      {/* Saved Home / Office navigation addresses */}
      <div className="mx-card" style={{ padding: 10, gap: 8 }}>
        <b style={{ fontSize: 12 }}>Navigation Places (Module 7)</b>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <input
            value={places.home}
            onChange={(e) => setPlaces({ ...places, home: e.target.value })}
            onBlur={() => saveSavedPlaces({ home: places.home })}
            placeholder="Home address"
            style={{ height: 34, padding: '0 8px', borderRadius: 8, border: '1px solid var(--edge, rgba(255,255,255,.15))', background: 'rgba(0,0,0,.25)', color: 'inherit', fontSize: 12 }}
          />
          <input
            value={places.office}
            onChange={(e) => setPlaces({ ...places, office: e.target.value })}
            onBlur={() => saveSavedPlaces({ office: places.office })}
            placeholder="Office address"
            style={{ height: 34, padding: '0 8px', borderRadius: 8, border: '1px solid var(--edge, rgba(255,255,255,.15))', background: 'rgba(0,0,0,.25)', color: 'inherit', fontSize: 12 }}
          />
        </div>
      </div>

      {testOut && (
        <div className="mx-note" role="status" style={{ padding: '8px 10px', borderRadius: 10, background: 'rgba(34,230,255,0.1)', border: '1px solid rgba(34,230,255,0.3)', fontSize: 12 }}>
          {testOut}
        </div>
      )}

      {/* 6 Specialized Agents */}
      <section className="mx-card" style={{ padding: 10, gap: 8 }}>
        <div className="mx-row">
          <b style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Cpu size={13} aria-hidden /> 6 Specialized Agents
          </b>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
          {SPECIALIZED_AGENTS.map((a) => (
            <div key={a.id} style={{ padding: 8, borderRadius: 10, border: '1px solid var(--edge, rgba(255,255,255,.1))', background: 'rgba(255,255,255,.03)' }}>
              <b style={{ display: 'block', fontSize: 11.5 }}>{a.name}</b>
              <small style={{ opacity: 0.72, fontSize: 10 }}>Host: {a.hostAgent.toUpperCase()} · {a.engine}</small>
            </div>
          ))}
        </div>
      </section>

      {/* Live Permissions Matrix (11 permissions) */}
      <section className="mx-card" style={{ padding: 10, gap: 8 }}>
        <div className="mx-row" style={{ justifyContent: 'space-between' }}>
          <b style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <ShieldCheck size={13} aria-hidden /> Permissions (11)
          </b>
          <button type="button" className="mx-secondary" style={{ minHeight: 28, padding: '0 8px', fontSize: 11 }} onClick={() => void refreshPermissions()}>
            <RefreshCw size={11} aria-hidden /> Refresh
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {perms.map((p) => (
            <div key={p.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11.5 }}>
              <div style={{ minWidth: 0 }}>
                <b>{p.label}</b>
                <small style={{ display: 'block', opacity: 0.68, fontSize: 10 }}>{p.hint}</small>
              </div>
              <button
                type="button"
                className={`mx-badge ${p.status === 'granted' ? 'mx-ok' : p.status === 'missing' ? 'mx-warn' : 'mx-off'}`}
                style={{ border: '1px solid currentColor', cursor: 'pointer', flexShrink: 0 }}
                onClick={p.onAction}
              >
                {p.status === 'granted' ? 'Granted' : p.status === 'missing' ? 'Enable' : 'Open'}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Search & Filter across 21 Modules */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px', height: 38, borderRadius: 10, border: '1px solid var(--edge, rgba(255,255,255,.14))', background: 'rgba(0,0,0,.25)' }}>
          <Search size={14} style={{ opacity: 0.7 }} aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search 21 modules or features…"
            style={{ flex: 1, minWidth: 0, background: 'none', border: 0, color: 'inherit', fontSize: 12.5, outline: 'none' }}
          />
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {(['all', 'voice', 'brain', 'action'] as const).map((eng) => (
            <button
              key={eng}
              type="button"
              className={engineFilter === eng ? 'mx-primary' : 'mx-secondary'}
              style={{ flex: 1, minHeight: 30, padding: '0 6px', fontSize: 11, textTransform: 'capitalize' }}
              onClick={() => setEngineFilter(eng)}
            >
              {eng}
            </button>
          ))}
        </div>
      </div>

      {/* 21 Modules List */}
      <ul className="mx-caps">
        {filteredModules.map((m) => {
          const enabled = enabledMap[m.slug] !== false && isUltraModuleEnabled(m.slug);
          const meta = STATUS_META[m.status];
          const open = expandedId === m.id;
          return (
            <li key={m.id}>
              <div className="mx-cap-head" style={{ gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setExpandedId(open ? null : m.id)}
                  style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 0, color: 'inherit', padding: 0, cursor: 'pointer' }}
                >
                  <b style={{ fontSize: 12.5 }}>
                    {m.id}. {m.title}
                  </b>
                  <small style={{ display: 'block', opacity: 0.65, fontSize: 10 }}>
                    {m.engine.toUpperCase()} engine · {m.features.length} items
                  </small>
                </button>
                <span className={`mx-badge ${meta.cls}`}>{meta.label}</span>
                <input
                  type="checkbox"
                  checked={enabled}
                  aria-label={`Toggle ${m.title}`}
                  onChange={(e) => toggleModule(m.slug, e.target.checked)}
                />
              </div>
              <p style={{ fontSize: 11.5 }}>{m.summary}</p>
              {open && (
                <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11, opacity: 0.85, lineHeight: 1.45 }}>
                    {m.features.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                  {m.id === 21 && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 4, marginTop: 4 }}>
                      {CORE_VOICE_COMMANDS.map((c) => (
                        <div key={c.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '4px 6px', borderRadius: 6, background: 'rgba(255,255,255,.04)', fontSize: 11 }}>
                          <span style={{ minWidth: 0 }}>
                            <b>{c.id}.</b> “{c.phrase}” → <code>{c.expectedKind}</code>
                          </span>
                          <button
                            type="button"
                            className="mx-secondary"
                            style={{ minHeight: 24, padding: '0 8px', fontSize: 10 }}
                            disabled={busyCmd === c.phrase}
                            onClick={() => void runTestCommand(c.phrase)}
                          >
                            {busyCmd === c.phrase ? '…' : 'Run'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    <button
                      type="button"
                      className="mx-secondary"
                      style={{ minHeight: 30, padding: '0 10px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      disabled={busyCmd === m.testCommand}
                      onClick={() => void runTestCommand(m.testCommand)}
                    >
                      <Play size={11} aria-hidden /> Test: “{m.testCommand}”
                    </button>
                    <button
                      type="button"
                      className="mx-secondary"
                      style={{ minHeight: 30, padding: '0 10px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      onClick={() => {
                        onClose?.();
                        openJarvis(m.tab);
                      }}
                    >
                      <ExternalLink size={11} aria-hidden /> Open Tab
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, opacity: 0.72 }}>
        <CheckCircle2 size={12} aria-hidden />
        <span>
          <Brain size={11} style={{ verticalAlign: -1 }} aria-hidden /> All existing agents, VelvetVoice, Virtual World (hidden behind Hacker unlock), and update workflows remain untouched.
        </span>
      </div>
    </div>
  );
}

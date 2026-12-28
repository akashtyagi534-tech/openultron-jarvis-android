import { onBackButtonPress } from '@tauri-apps/api/app';
import '@fontsource-variable/geist';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowUp,
  Camera,
  Clapperboard,
  CloudSun,
  Download,
  Ear,
  EarOff,
  Image,
  MapPin,
  MessageCircle,
  MessageSquareText,
  Mic,
  MonitorSmartphone,
  Orbit,
  Paperclip,
  PersonStanding,
  Settings2,
  Shield,
  Sparkles,
  Square,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { UltronAutomation, type DeviceStats, type TargetApp } from '../plugins/automation';
import { DeviceControl } from '../plugins/device-control';
import type { ListenMode } from '../lib/jarvis-settings';
import type { Theme } from '../lib/themes';
import { fetchWeather, readCachedWeather, type WeatherInfo } from '../lib/weather';
import { subscribePipeline, type PipelineEvent } from '../lib/agents/pipeline';
import { ACTIVE_AGENT_EVENT, getActiveAgentId, getAgent, type AgentDef } from '../lib/agents/registry';
import { sanitizeAssistantName } from '../lib/voice/fuzzy';
import {
  approveAndResumeAutonomous,
  getAutonomousState,
  skipPausedAutonomousStep,
  stopAutonomousGoal,
  subscribeAutonomous,
  type AutonomousState,
} from '../lib/agents/autonomousRunner';
import {
  cancelRiskyCountdown,
  getRiskyCountdown,
  subscribeRiskyCountdown,
  type RiskyCountdownState,
} from '../lib/agent/stardiveControls';
import { BlueprintHelmet } from './BlueprintHelmet';
import { DilrubaAvatar } from './DilrubaAvatar';
import { EraCoreOrb } from './EraCoreOrb';
import { OfflineTools } from './OfflineTools';
import { AutonomousTaskCard } from './AutonomousTaskCard';
import { RemoteStreamViewer } from './RemoteStreamViewer';
import { VoiceWaveform, type HudVoiceState } from './VoiceWaveform';
import { buildGoogleMapsUrl } from '../lib/remote/remoteBridge';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
export type Line = {
  role: 'user' | 'ultron' | 'system';
  text: string;
  imageUrl?: string;
  location?: { latitude: number; longitude: number; accuracy?: number; timestamp?: number };
  remoteFrom?: string;
};

/** Renders chat line text along with optional remote screenshot preview and Google Maps link. */
export function ChatLineContent({
  line,
  onOpenImage,
}: {
  line: Line;
  onOpenImage?: (url: string) => void;
}) {
  return (
    <>
      {line.remoteFrom && <span className="ph-remote-tag">From: {line.remoteFrom}</span>}
      <span>{line.text || '···'}</span>
      {line.location && (
        <a
          className="ph-maps-link"
          href={buildGoogleMapsUrl(line.location.latitude, line.location.longitude)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <MapPin size={12} aria-hidden />
          <span>
            Open in Google Maps ({line.location.latitude.toFixed(5)}, {line.location.longitude.toFixed(5)}
            {typeof line.location.accuracy === 'number' && line.location.accuracy > 0
              ? ` · ±${Math.round(line.location.accuracy)}m`
              : ''}
            )
          </span>
        </a>
      )}
      {line.imageUrl && (
        <button
          type="button"
          className="ph-img-btn"
          onClick={() => onOpenImage?.(line.imageUrl!)}
          aria-label="Open full-screen screenshot"
        >
          <img src={line.imageUrl} alt="Remote device screenshot" className="ph-chat-img" />
          <span className="ph-img-hint">Tap to zoom</span>
        </button>
      )}
    </>
  );
}
export type PhoneLook = 'blueprint' | 'orb' | 'humanoid';
export type Sheet = 'chat' | 'agents' | 'routines' | 'studio' | 'jarvis';

const QUICK_APPS: Array<{ id: TargetApp; label: string; Icon: typeof MessageCircle; color: string }> = [
  { id: 'whatsapp', label: 'WA', Icon: MessageCircle, color: '#25d366' },
  { id: 'instagram', label: 'IG', Icon: Image, color: '#ff4f8b' },
  { id: 'youtube', label: 'YT', Icon: Clapperboard, color: '#ff3b30' },
  { id: 'gemini', label: 'Gemini', Icon: Sparkles, color: '#63b3ff' },
];

/** Android's back button closes the top layer (settings, sheet, camera) before leaving the app. */
export function useBack(open: boolean, closeTop: () => void) {
  const close = useRef(closeTop);
  close.current = closeTop;
  useEffect(() => {
    if (!open) return;
    const listener = onBackButtonPress(() => close.current());
    return () => void listener.then((l) => l.unregister()).catch(() => undefined);
  }, [open]);
}

function greeting(name: string) {
  const h = new Date().getHours();
  return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}${name ? `, ${name}` : ''}`;
}

export function PhoneHud(p: {
  phase: Phase;
  linked: boolean;
  linkMode?: 'cloud' | 'offline';
  log: Line[];
  heard: string;
  callMe: string;
  look: PhoneLook;
  vision: boolean;
  draft: string;
  orb: ReactNode;
  agents: ReactNode;
  routines: ReactNode;
  studio: ReactNode;
  jarvis: ReactNode;
  sheet: Sheet | null;
  assistantName: string;
  theme: Theme;
  listenMode: ListenMode;
  wakeWord: boolean;
  onToggleWakeWord: () => void;
  onQuickApp?: (app: TargetApp) => void;
  lang: string;
  pendingAction?:
    | 'sendWhatsApp'
    | 'sendInstagram'
    | 'postInstagram'
    | 'publishReel'
    | 'sendDelegation'
    | 'placeCall'
    | 'sendSms'
    | 'fulfillmentOrder'
    | 'startRepeatTap'
    | 'sendAntigravity'
    | null;
  pendingWhatsApp?: boolean;
  onConfirmSend?: (ok: boolean) => void;
  onSheet: (s: Sheet | null) => void;
  onLook: () => void;
  onVision: () => void;
  onSettings: () => void;
  onCore: () => void;
  onDraft: (s: string) => void;
  onAsk: (s: string) => void;
  /** Unified 3-in-1 attach picker callbacks (images / videos / audio sample). */
  onPickImage?: (file: File) => void | Promise<void>;
  onPickVideo?: (file: File) => void | Promise<void>;
  onPickAudio?: (file: File) => void | Promise<void>;
}) {
  const { phase, log, theme } = p;
  const chatRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [talked, setTalked] = useState(false);
  const [tools, setTools] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [viewerImg, setViewerImg] = useState<string | null>(null);
  const [viewerZoom, setViewerZoom] = useState(false);
  useBack(attachOpen, () => setAttachOpen(false));
  useBack(!!viewerImg, () => {
    setViewerImg(null);
    setViewerZoom(false);
  });
  const openImageViewer = (url: string) => {
    setViewerZoom(false);
    setViewerImg(url);
  };
  const [now, setNow] = useState(() => new Date());
  const [weather, setWeather] = useState<WeatherInfo | null>(() => readCachedWeather());
  const [stats, setStats] = useState<DeviceStats>({ power: null, charging: false, memoryPct: null });
  const [netLabel, setNetLabel] = useState<string>('NET');
  const prevHudStateRef = useRef<HudVoiceState>('idle');
  const [agentEv, setAgentEv] = useState<PipelineEvent | null>(null);
  const [activeAgent, setActiveAgent] = useState<AgentDef>(() => getAgent(getActiveAgentId()));
  const [autoState, setAutoState] = useState<AutonomousState>(getAutonomousState);
  const [riskyCd, setRiskyCd] = useState<RiskyCountdownState>(getRiskyCountdown);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let alive = true;
    void fetchWeather().then((w) => {
      if (alive && w) setWeather(w);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () => {
      if (typeof UltronAutomation.deviceStats === 'function') {
        UltronAutomation.deviceStats()
          .then((s) => {
            if (alive) setStats(s);
          })
          .catch(() => undefined);
      }
      if (typeof DeviceControl.getTelemetry === 'function') {
        DeviceControl.getTelemetry()
          .then((t) => {
            if (!alive) return;
            const kind = t?.network?.type;
            if (!t?.network?.connected || kind === 'none') setNetLabel('OFF');
            else if (kind === 'wifi') setNetLabel('WI-FI');
            else if (kind === 'cellular') setNetLabel('CELL');
            else setNetLabel('NET');
          })
          .catch(() => {
            if (alive && typeof navigator !== 'undefined') setNetLabel(navigator.onLine ? 'ONLINE' : 'OFF');
          });
      }
    };
    load();
    const id = window.setInterval(load, 20000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => subscribePipeline((ev) => setAgentEv(ev)), []);
  useEffect(() => subscribeAutonomous(setAutoState), []);
  useEffect(() => subscribeRiskyCountdown(setRiskyCd), []);

  useEffect(() => {
    const sync = () => setActiveAgent(getAgent(getActiveAgentId()));
    window.addEventListener(ACTIVE_AGENT_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(ACTIVE_AGENT_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    if (phase === 'thinking') setTalked(true);
  }, [phase]);

  useEffect(() => {
    if (p.sheet === 'chat') chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight });
  }, [p.sheet, log]);

  const last = log[log.length - 1];
  const reply = [...log].reverse().find((l) => l.role === 'ultron' && l.text)?.text ?? '';
  const asked = [...log].reverse().find((l) => l.role === 'user')?.text ?? '';
  const waiting = phase === 'thinking' && !(last?.role === 'ultron' && last.text);
  const head = p.heard || (waiting ? asked : talked && reply ? reply : p.vision ? '' : greeting(p.callMe));
  const state = {
    idle: 'Tap core to speak',
    listening: p.wakeWord ? `Listening · “${p.assistantName}”` : 'Listening · Free talk',
    thinking: 'Processing…',
    speaking: 'Speaking',
  }[phase];
  const busy = phase === 'thinking' || phase === 'speaking';
  const typed = !!p.draft.trim();
  const note = last?.role === 'system' ? last.text : '';
  const recent = note ? log.slice(0, -1).slice(-4) : log.slice(-4);
  const powerLabel = stats.power == null ? '--' : `${stats.power}%${stats.charging ? '⚡' : ''}`;
  const memPct = stats.memoryPct ?? 0;
  const memLabel = stats.memoryPct == null ? '--' : `${stats.memoryPct}%`;
  const memBars = 8;
  const activeBars = stats.memoryPct == null ? 0 : Math.max(1, Math.round((memPct / 100) * memBars));
  const pendingKind = p.pendingAction ?? (p.pendingWhatsApp ? 'sendWhatsApp' : null);

  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed) return;
    p.onAsk(p.draft.trim());
    p.onDraft('');
    (document.activeElement as HTMLElement | null)?.blur();
  };

  const isDilruba = activeAgent.id === 'dilruba';
  const rawAgentName = (activeAgent.id === 'jarvis' ? p.assistantName : activeAgent.name).trim();
  const displayAgentName = sanitizeAssistantName(rawAgentName);
  const activeAccent = isDilruba ? '#ff5c9c' : activeAgent.id === 'jarvis' ? theme.accent : activeAgent.accent;
  const activeAccent2 = isDilruba ? '#ff80b5' : theme.id === 'jarvis' && activeAgent.id === 'jarvis' ? '#ff9a2e' : theme.accent2;
  const stateLabel = isDilruba && phase === 'thinking' ? 'Dilruba soch rahi hai...' : state;

  const hasErrorNote = Boolean(note && /\b(error|fail|failed|offline|unavailable|denied|blocked)\b/i.test(note));
  const hudVoiceState: HudVoiceState = hasErrorNote
    ? 'error'
    : phase === 'speaking'
      ? 'speaking'
      : phase === 'thinking'
        ? 'thinking'
        : phase === 'listening'
          ? p.wakeWord && p.heard && p.heard.trim().length > 0
            ? 'wake'
            : 'listening'
          : !p.linked && note.toLowerCase().includes('mute')
            ? 'muted'
            : 'idle';

  useEffect(() => {
    if (prevHudStateRef.current === hudVoiceState) return;
    prevHudStateRef.current = hudVoiceState;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        if (hudVoiceState === 'wake') navigator.vibrate(25);
        else if (hudVoiceState === 'listening') navigator.vibrate(14);
        else if (hudVoiceState === 'error') navigator.vibrate([18, 30, 18]);
      }
    } catch {
      // ignore unsupported haptics
    }
  }, [hudVoiceState]);

  return (
    <div
      className={`ph ph-theme-${theme.id} ${isDilruba ? 'ph-dilruba' : ''} ${p.vision ? 'ph-seeing' : ''}`}
      style={
        {
          '--acc': activeAccent,
          '--acc2': activeAccent2,
          '--bg': isDilruba ? '#0c030a' : theme.id === 'jarvis' && activeAgent.id === 'jarvis' ? '#02070c' : theme.bg,
          '--bg2': isDilruba ? '#1b0716' : theme.id === 'jarvis' && activeAgent.id === 'jarvis' ? '#05131c' : theme.bg2,
        } as React.CSSProperties
      }
    >
      <style>{CSS}</style>
      <div className="ph-bp-grid" aria-hidden />
      <div className="ph-bp-glow" aria-hidden />

      {/* Top HUD Bar: Brand, live Clock/Date, Weather, Controls */}
      <header className="ph-top">
        <div className="ph-id">
          <b>{activeAgent.id === 'jarvis' ? p.assistantName.toUpperCase() : activeAgent.shortName}</b>
          <span className={`ph-link ${p.linked ? 'on' : ''}`}>
            <i aria-hidden /> {p.linked ? 'LINK ONLINE' : 'LINK OFFLINE'}
          </span>
        </div>

        <div className="ph-clock" aria-label="Clock and weather">
          <strong>{timeStr}</strong>
          <small>
            {dateStr}
            {weather && (
              <>
                {' · '}
                <CloudSun size={10} style={{ verticalAlign: -1 }} aria-hidden /> {weather.tempC}°C
              </>
            )}
          </small>
        </div>

        <button className="ph-ico" onClick={p.onLook} aria-label="Switch HUD core look">
          {p.look === 'blueprint' ? <Orbit size={19} /> : p.look === 'orb' ? <PersonStanding size={19} /> : <Shield size={19} />}
        </button>
        <button className="ph-ico" onClick={p.onSettings} aria-label="Settings">
          <Settings2 size={19} />
        </button>
      </header>

      {/* Compact single-row controls + telemetry (no horizontal scroll; extras live in Settings) */}
      <div className="ph-statusbar" role="status" aria-label="System telemetry">
        <button
          type="button"
          className={`ph-pill ph-wake-btn ${p.wakeWord ? 'on' : 'free'}`}
          aria-pressed={p.wakeWord}
          onClick={p.onToggleWakeWord}
        >
          {p.wakeWord ? <Ear size={11} aria-hidden /> : <EarOff size={11} aria-hidden />}
          {p.wakeWord ? 'WAKE ON' : 'FREE TALK'}
        </button>
        <button type="button" className="ph-pill ph-tools-btn" onClick={() => setTools(true)}>
          <Wrench size={11} aria-hidden /> TOOLS
        </button>
        <span className="ph-pill ph-pwr-pill">PWR {powerLabel}</span>
        <span className="ph-pill ph-net-pill" aria-label={`Network ${netLabel}`}>{netLabel}</span>
        <span className="ph-pill ph-ram-pill" aria-label={`RAM ${memLabel}`}>
          <span>RAM</span>
          <span className="ph-ram-bars" aria-hidden>
            {Array.from({ length: memBars }).map((_, i) => (
              <i key={i} className={i < activeBars ? 'on' : ''} />
            ))}
          </span>
          <span>{memLabel}</span>
        </span>
      </div>

      {/* Live Multi-Agent Activity Strip */}
      <button type="button" className="ph-agent-strip" onClick={() => p.onSheet('agents')}>
        <span className="ph-agent-dot" aria-hidden />
        <b>{agentEv ? agentEv.agentName : `${activeAgent.shortName} ★`}</b>
        <span className="ph-agent-text">
          {agentEv
            ? `${agentEv.fromAgent ? `${agentEv.fromAgent.toUpperCase()} → ` : ''}${agentEv.label}`
            : `9 Agents · ${displayAgentName} active · Tap to manage voices`}
        </span>
      </button>

      {/* Live Autonomous Step Progress Strip (with active agent badge + 1-tap STOP) */}
      {autoState.running && (
        <div className="ph-confirm" role="status" aria-label="Autonomous goal progress">
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
            <b>
              Auto {autoState.currentStep}/{autoState.totalSteps}
              {autoState.activeAgent ? ` · ${autoState.activeAgent.toUpperCase()}` : ''}
            </b>
            <small style={{ opacity: 0.85, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {autoState.stepLabel}
            </small>
          </div>
          <button type="button" className="ph-confirm-no" onClick={stopAutonomousGoal}>
            STOP
          </button>
        </div>
      )}

      {/* Sentinel Safety Gate — 1-tap Approve / Skip / Stop & Auto-Resume */}
      {!autoState.running && autoState.pausedForApproval && (
        <div className="ph-confirm" role="alertdialog" aria-label="Sentinel autonomous approval">
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
            <b>Sentinel Gate{autoState.pausedStepIndex ? ` · Step ${autoState.pausedStepIndex}` : ''}</b>
            <small style={{ opacity: 0.9, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {autoState.pausedForApproval}
            </small>
          </div>
          <div>
            <button
              type="button"
              className="ph-confirm-yes"
              onClick={() => void approveAndResumeAutonomous()}
            >
              Approve
            </button>
            <button
              type="button"
              className="ph-confirm-no"
              onClick={() => void skipPausedAutonomousStep()}
            >
              Skip
            </button>
            <button type="button" className="ph-confirm-no" onClick={stopAutonomousGoal}>
              Stop
            </button>
          </div>
        </div>
      )}

      {/* 3-Second Cancellable Risky Action Countdown */}
      {riskyCd.active && (
        <div className="ph-confirm" role="alertdialog" aria-label="Risky action countdown">
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
            <b>{riskyCd.label}</b>
            <small style={{ opacity: 0.9 }}>
              Executing in {riskyCd.secondsLeft}s…
            </small>
          </div>
          <button type="button" className="ph-confirm-no" onClick={() => cancelRiskyCountdown()}>
            Cancel
          </button>
        </div>
      )}

      {/* Live Autonomous Multi-Step Task Progress & Structured Report */}
      <AutonomousTaskCard />

      {/* Live Paired-Device Camera & Audio Intercom Viewer / Target Indicator */}
      <RemoteStreamViewer />

      {/* Centerpiece: Dilruba Hologram (when active), Blueprint Helmet, ERA Core Orb, or Humanoid */}
      <button
        className={`ph-core ph-look-${p.look} ${isDilruba ? 'ph-core-dilruba' : ''}`}
        onClick={p.onCore}
        aria-label={phase === 'idle' ? 'Start talking' : phase === 'listening' ? 'Stop listening' : 'Interrupt'}
      >
        {isDilruba ? (
          <DilrubaAvatar phase={phase} variant="core" accent={activeAccent} accent2={activeAccent2} agentId={activeAgent.id} />
        ) : p.look === 'blueprint' ? (
          <BlueprintHelmet phase={phase} accent={activeAccent} accent2={activeAccent2} agentId={activeAgent.id} />
        ) : p.look === 'orb' ? (
          <EraCoreOrb phase={phase} accent={activeAccent} accent2={activeAccent2} label={activeAgent.shortName} agentId={activeAgent.id} />
        ) : (
          p.orb
        )}
      </button>

      {/* Smooth 60 FPS dual gradient mic/speaker waveform + 6-state badge */}
      <VoiceWaveform state={hudVoiceState} accent={activeAccent} accent2={activeAccent2} />

      {/* Compact Stage / Transcript */}
      <section className="ph-stage" aria-live="polite">
        {note && <p className="ph-note" title={note}>{note}</p>}
        {recent.length > 0 ? (
          <div className="ph-chat" ref={chatRef}>
            {recent.map((l, i) => (
              <div key={i} className={`ph-bubble ph-${l.role}`}>
                <ChatLineContent line={l} onOpenImage={openImageViewer} />
              </div>
            ))}
          </div>
        ) : (
          head && (
            <div className="ph-say">
              <p className="ph-state">{stateLabel}</p>
              <p className="ph-head">{head}</p>
            </div>
          )
        )}
      </section>

      {/* Sentinel Safety Confirmation Gate */}
      {pendingKind && p.onConfirmSend && (
        <div className="ph-confirm" role="alertdialog" aria-label="Confirm action">
          <b>
            {pendingKind === 'sendWhatsApp'
              ? 'WhatsApp bhej doon?'
              : pendingKind === 'sendInstagram'
                ? 'Instagram DM bhej doon?'
                : pendingKind === 'publishReel'
                  ? 'Reel / Short post kar doon?'
                  : pendingKind === 'sendDelegation'
                    ? 'Instruction send kar doon?'
                    : pendingKind === 'placeCall'
                      ? 'Call laga doon?'
                      : pendingKind === 'sendSms'
                        ? 'SMS bhej doon?'
                        : pendingKind === 'fulfillmentOrder'
                          ? 'Order / booking finalize karne ke liye exact OK tap karo'
                          : pendingKind === 'startRepeatTap'
                            ? 'Bounded auto-tap start karne ke liye exact OK tap karo'
                            : pendingKind === 'sendAntigravity'
                              ? 'Antigravity mein prompt bhej doon?'
                              : 'Instagram post share kar doon?'}
          </b>
          <div>
            <button type="button" className="ph-confirm-yes" onClick={() => p.onConfirmSend?.(true)}>
              {pendingKind === 'fulfillmentOrder' || pendingKind === 'startRepeatTap' ? 'OK' : 'Haan'}
            </button>
            <button type="button" className="ph-confirm-no" onClick={() => p.onConfirmSend?.(false)}>
              {pendingKind === 'fulfillmentOrder' || pendingKind === 'startRepeatTap' ? 'Cancel' : 'Nahi'}
            </button>
          </div>
        </div>
      )}

      {/* Quick App Dock (mobile-only Stark launcher strip) */}
      <div className="ph-quick-dock" aria-label="Quick app dock">
        {QUICK_APPS.map(({ id, label, Icon, color }) => (
          <button
            key={id}
            type="button"
            className="ph-qapp"
            onClick={() => (p.onQuickApp ? p.onQuickApp(id) : void UltronAutomation.openApp({ app: id }).catch(() => undefined))}
          >
            <Icon size={16} style={{ color }} aria-hidden />
            <span>{label}</span>
          </button>
        ))}
        <button type="button" className="ph-qapp" onClick={() => p.onSheet('agents')}>
          <Sparkles size={16} style={{ color: 'var(--acc)' }} aria-hidden />
          <span>Agents</span>
        </button>
        <button type="button" className="ph-qapp" onClick={() => p.onSheet('routines')}>
          <MonitorSmartphone size={16} style={{ color: 'var(--acc2)' }} aria-hidden />
          <span>Skills</span>
        </button>
        <button type="button" className="ph-qapp" onClick={() => p.onSheet('chat')}>
          <MessageSquareText size={16} style={{ color: '#c8f7ff' }} aria-hidden />
          <span>Chat</span>
        </button>
      </div>

      {/* Main Voice Input Dock */}
      <form className={`ph-dock ph-dock-${phase}`} onSubmit={submit}>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            setAttachOpen(false);
            if (f) void Promise.resolve(p.onPickImage?.(f)).catch(() => undefined);
          }}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          style={{ display: 'none' }}
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            setAttachOpen(false);
            if (f) void Promise.resolve(p.onPickVideo?.(f)).catch(() => undefined);
          }}
        />
        <button
          type="button"
          className={`ph-ico ${p.vision ? 'on' : ''}`}
          onClick={p.onVision}
          aria-pressed={p.vision}
          aria-label={p.vision ? 'Close camera' : 'Open camera vision'}
        >
          <Camera size={20} />
        </button>
        <button
          type="button"
          className={`ph-ico ph-attach-btn ${attachOpen ? 'on' : ''}`}
          onClick={() => setAttachOpen((v) => !v)}
          aria-expanded={attachOpen}
          aria-haspopup="dialog"
          aria-label="Attach image or video"
          title="Attach image or video"
        >
          <Paperclip size={19} />
        </button>
        <label className="sr-only" htmlFor="ph-input">Message {displayAgentName}</label>
        <input
          id="ph-input"
          value={p.draft}
          onChange={(e) => p.onDraft(e.target.value)}
          placeholder={p.vision ? 'Camera mein kya dikh raha hai?' : `Ask ${displayAgentName}…`}
          autoComplete="off"
          enterKeyHint="send"
        />
        {typed ? (
          <button type="submit" className="ph-go" aria-label="Send"><ArrowUp size={22} /></button>
        ) : (
          <button
            type="button"
            className={`ph-talk ${phase === 'listening' ? 'on' : ''}`}
            onClick={p.onCore}
            aria-label={busy ? 'Stop' : phase === 'listening' ? 'Stop listening' : 'Talk'}
          >
            {busy ? (
              <Square size={15} fill="currentColor" />
            ) : phase === 'listening' ? (
              <span className="ph-bars" aria-hidden><i /><i /><i /><i /></span>
            ) : (
              <Mic size={18} />
            )}
            <span>{busy ? 'STOP' : phase === 'listening' ? 'LISTEN' : 'TALK'}</span>
          </button>
        )}
      </form>

      {tools && <OfflineTools onClose={() => setTools(false)} />}

      {/* Unified 3-in-1 Attach Picker: Images / Videos / Audio Voice Sample */}
      {attachOpen && (
        <div className="ph-scrim ph-attach-scrim" onClick={() => setAttachOpen(false)}>
          <section
            className="ph-attach-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Attach to chat"
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <div>
                <b>Attach to {displayAgentName}</b>
                <small>Image samjho ya video frames/sound dekho</small>
              </div>
              <button type="button" className="ph-ico" onClick={() => setAttachOpen(false)} aria-label="Close attach menu">
                <X size={18} />
              </button>
            </header>
            <div className="ph-attach-grid">
              <button
                type="button"
                className="ph-attach-item"
                onClick={() => imageInputRef.current?.click()}
              >
                <span className="ph-attach-ic ph-attach-ic-img" aria-hidden><Image size={20} /></span>
                <b>Images / Photos</b>
                <small>Vision analysis — photo, screenshot ya camera roll</small>
              </button>
              <button
                type="button"
                className="ph-attach-item"
                onClick={() => videoInputRef.current?.click()}
              >
                <span className="ph-attach-ic ph-attach-ic-vid" aria-hidden><Clapperboard size={20} /></span>
                <b>Videos</b>
                <small>Frame + audio understanding</small>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Bottom Sheet (100% Mobile-Only Tabs) */}
      {p.sheet && (
        <div className="ph-scrim" onClick={() => p.onSheet(null)}>
          <section
            className={`ph-sheet ${p.sheet === 'jarvis' || p.sheet === 'agents' || p.sheet === 'routines' ? 'ph-sheet-tall' : ''}`}
            role="dialog"
            aria-label="J.A.R.V.I.S. Panel"
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <div className="ph-tabs" role="tablist">
                {(['chat', 'agents', 'routines', 'studio', 'jarvis'] as const).map((t) => (
                  <button key={t} role="tab" aria-selected={p.sheet === t} onClick={() => p.onSheet(t)}>
                    {{ chat: 'Chat', agents: 'Agents', routines: 'Skills', studio: 'Studio', jarvis: 'Jarvis' }[t]}
                  </button>
                ))}
              </div>
              <button className="ph-ico" onClick={() => p.onSheet(null)} aria-label="Close"><X size={20} /></button>
            </header>
            <div className="ph-body" ref={chatRef} role="tabpanel">
              {p.sheet === 'chat' &&
                (log.length ? (
                  log.map((l, i) => (
                    <div key={i} className={`ph-msg ph-${l.role}`}>
                      <ChatLineContent line={l} onOpenImage={openImageViewer} />
                    </div>
                  ))
                ) : (
                  <p className="ph-empty">Your chats with {p.assistantName} show up here.</p>
                ))}
              {p.sheet === 'agents' && p.agents}
              {p.sheet === 'routines' && p.routines}
              {p.sheet === 'studio' && p.studio}
              {p.sheet === 'jarvis' && p.jarvis}
            </div>
          </section>
        </div>
      )}
      {/* Full-screen Remote Screenshot Viewer */}
      {viewerImg && (
        <div
          className="ph-viewer"
          role="dialog"
          aria-modal="true"
          aria-label="Remote screenshot viewer"
          onClick={() => {
            setViewerImg(null);
            setViewerZoom(false);
          }}
        >
          <div className="ph-viewer-bar" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="ph-ico"
              onClick={() => setViewerZoom((z) => !z)}
              aria-label={viewerZoom ? 'Zoom out' : 'Zoom in'}
            >
              {viewerZoom ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
            </button>
            <a
              className="ph-viewer-save"
              href={viewerImg}
              download={`jarvis-remote-${Date.now()}.jpg`}
            >
              <Download size={16} aria-hidden />
              <span>Save</span>
            </a>
            <button
              type="button"
              className="ph-ico"
              onClick={() => {
                setViewerImg(null);
                setViewerZoom(false);
              }}
              aria-label="Close image viewer"
            >
              <X size={18} />
            </button>
          </div>
          <div className="ph-viewer-scroll" onClick={(e) => e.stopPropagation()}>
            <img
              src={viewerImg}
              alt="Full-screen remote screenshot"
              className={`ph-viewer-img ${viewerZoom ? 'zoomed' : ''}`}
              onClick={() => setViewerZoom((z) => !z)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

const CSS = `
.jv-phone{--text:#e9fbff;--muted:#7eb1bd;--glass:rgba(3,16,24,.78);--edge:rgba(34,230,255,.22);--spring:cubic-bezier(.2,.9,.25,1.15);
  background:#02070c;font-family:"Geist Variable",Roboto,system-ui,sans-serif;-webkit-tap-highlight-color:transparent}
.jv-phone .jv-grid{display:none}
.ph{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;
  background:var(--bg,#02070c);color:var(--text);
  transition:background-color .6s ease,color .45s ease;
  padding:max(env(safe-area-inset-top),20px) 0 max(env(safe-area-inset-bottom),10px);overflow:hidden}
.ph-bp-grid{position:absolute!important;inset:0;z-index:-2;pointer-events:none;transition:opacity .5s ease;
  background-image:
    linear-gradient(to right,color-mix(in srgb,var(--acc) 7%,transparent) 1px,transparent 1px),
    linear-gradient(to bottom,color-mix(in srgb,var(--acc) 7%,transparent) 1px,transparent 1px),
    linear-gradient(to right,color-mix(in srgb,var(--acc) 14%,transparent) 1px,transparent 1px),
    linear-gradient(to bottom,color-mix(in srgb,var(--acc) 14%,transparent) 1px,transparent 1px);
  background-size:18px 18px,18px 18px,90px 90px,90px 90px}
.ph-bp-glow{position:absolute!important;inset:0;z-index:-1;pointer-events:none;transition:background .6s ease,opacity .5s ease;
  background:radial-gradient(65% 42% at 50% 42%,color-mix(in srgb,var(--acc) 15%,transparent),transparent 70%)}
.ph-dilruba .ph-bp-grid{opacity:.42}
.ph-dilruba .ph-bp-glow{background:radial-gradient(72% 48% at 50% 41%,rgba(255,92,156,.28),rgba(255,128,181,.09) 46%,transparent 76%)}
.ph-dilruba .ph-look-humanoid{opacity:1}
.ph-dilruba .ph-sheet{background:#12040e}
.ph-core-dilruba{--dlr-sz:min(82vw,296px,38dvh)}.ph-core-dilruba .dlr-core{width:var(--dlr-sz);height:var(--dlr-sz);max-width:100%;aspect-ratio:1/1}
.ph>*{position:relative}
.ph-top{display:flex;align-items:center;gap:6px;padding:4px 10px 4px 16px}
.ph-id{flex:1;min-width:0}
.ph-id b{display:block;font-weight:700;font-size:16px;letter-spacing:.26em;color:var(--acc);text-shadow:0 0 14px color-mix(in srgb,var(--acc) 55%,transparent);transition:color .5s ease,text-shadow .5s ease}
.ph-link{display:inline-flex;align-items:center;gap:5px;font-size:10px;letter-spacing:.14em;color:#ff8f8f;margin-top:2px}
.ph-link i{width:6px;height:6px;border-radius:50%;background:#ff5d5d;box-shadow:0 0 6px #ff5d5d}
.ph-link.on{color:#69ffa8}
.ph-link.on i{background:#3df58b;box-shadow:0 0 7px #3df58b}
.ph-clock{text-align:right;margin-right:4px;line-height:1.1}
.ph-clock strong{display:block;font-size:17px;font-weight:600;letter-spacing:.04em;color:#fff}
.ph-clock small{display:block;font-size:9px;letter-spacing:.08em;color:var(--acc2);white-space:nowrap}
.ph-ico{flex:none;display:grid;place-items:center;width:38px;height:38px;padding:0;border:1px solid color-mix(in srgb,var(--acc) 22%,transparent);border-radius:12px;background:rgba(4,20,30,.7);color:var(--text)}
.ph-ico.on{background:var(--acc);color:#021018;border-color:transparent}
.ph-statusbar{display:flex;align-items:center;gap:5px;padding:2px 12px 5px;overflow:hidden;flex-wrap:nowrap;scrollbar-width:none;min-width:0}
.ph-statusbar::-webkit-scrollbar{display:none}
.ph-pill{flex:none;display:inline-flex;align-items:center;gap:4px;height:25px;padding:0 8px;border:1px solid color-mix(in srgb,var(--acc) 28%,transparent);
  border-radius:8px;background:rgba(4,18,26,.82);color:#ccf6ff;font:600 9.5px/1 "Geist Variable",sans-serif;letter-spacing:.08em;white-space:nowrap}
.ph-pwr-pill{margin-left:auto}
.ph-pill-ok{border-color:rgba(61,245,139,.5);color:#8effbf}
.ph-wake-btn.on{background:color-mix(in srgb,var(--acc) 20%,rgba(0,0,0,.4));border-color:var(--acc);color:#fff}
.ph-wake-btn.free{background:rgba(61,245,139,.18);border-color:rgba(61,245,139,.55);color:#b9ffd5}
.ph-tools-btn{background:var(--acc);color:#021018;border-color:transparent}
.ph-repo-btn{background:color-mix(in srgb,var(--acc) 22%,rgba(0,0,0,.4));border-color:var(--acc);color:#fff}
.ph-clone-btn{background:var(--acc);border-color:transparent;color:#021018;font-weight:800}
.ph-ram-pill{gap:5px;border-color:color-mix(in srgb,var(--acc2) 45%,transparent);color:#ffd29d}
.ph-ram-bars{display:inline-flex;gap:1.5px;align-items:flex-end;height:11px}
.ph-ram-bars i{width:3px;height:100%;border-radius:1px;background:rgba(255,154,46,.18)}
.ph-ram-bars i.on{background:var(--acc2);box-shadow:0 0 4px var(--acc2)}
.ph-agent-strip{flex:none;display:flex;align-items:center;gap:7px;margin:0 12px 2px;padding:5px 10px;border:1px solid color-mix(in srgb,var(--acc) 24%,transparent);
  border-left:3px solid var(--acc2);border-radius:8px;background:rgba(5,19,28,.76);color:var(--text);text-align:left;font-size:10.5px}
.ph-agent-dot{width:6px;height:6px;border-radius:50%;background:var(--acc);box-shadow:0 0 6px var(--acc);flex:none}
.ph-agent-strip b{color:var(--acc);letter-spacing:.1em;font-size:10px;flex:none}
.ph-agent-text{color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1}
.ph-core{align-self:center;flex:1 1 auto;min-height:160px;max-height:42dvh;width:min(90vw,360px);position:relative;display:grid;place-items:center;margin:0 auto;padding:0;border:0;background:none}
.ph-core .jv-canvas{position:absolute;inset:0;width:100%;height:100%}
.ph-look-humanoid{opacity:0;min-height:120px}
.ph-stage{flex:0 1 auto;max-height:22dvh;min-height:46px;display:flex;flex-direction:column;justify-content:flex-end;padding:2px 12px 4px;gap:4px;overflow:hidden}
.ph-say{text-align:center}
.ph-state{margin:0;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--acc2)}
.ph-head{margin:3px auto 0;font-size:18px;font-weight:400;line-height:1.25;max-width:34ch;color:#effdff}
.ph-chat{width:100%;max-height:18dvh;overflow-y:auto;display:flex;flex-direction:column;gap:5px;scrollbar-width:none}
.ph-chat::-webkit-scrollbar{display:none}
.ph-bubble{flex:none;margin:0;max-width:90%;padding:6px 10px;border-radius:12px;font-size:12.5px;line-height:1.35;overflow-wrap:anywhere;white-space:pre-line}
.ph-bubble.ph-user{align-self:flex-end;background:color-mix(in srgb,var(--acc) 26%,#041720);border:1px solid color-mix(in srgb,var(--acc) 40%,transparent)}
.ph-bubble.ph-ultron{align-self:flex-start;background:rgba(5,20,30,.86);border:1px solid color-mix(in srgb,var(--acc) 22%,transparent)}
.ph-bubble.ph-system,.ph-note{align-self:center;margin:0;padding:4px 9px;border-radius:8px;background:rgba(255,154,46,.12);border:1px solid rgba(255,154,46,.3);font-size:10.5px;line-height:1.25;color:#ffd8a8;text-align:center;max-width:100%}
.ph-note{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;text-overflow:ellipsis;flex:none}
.ph-confirm{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 12px 6px;padding:8px 10px 8px 12px;border-radius:12px;
  background:rgba(255,154,46,.14);border:1px solid var(--acc2)}
.ph-confirm b{font-size:12.5px;font-weight:600;color:#fff}
.ph-confirm>div{display:flex;gap:6px}
.ph-confirm button{height:32px;padding:0 12px;border:0;border-radius:8px;font:700 11px "Geist Variable",sans-serif}
.ph-confirm-yes{background:var(--acc);color:#021018}
.ph-confirm-no{background:rgba(255,255,255,.14);color:#fff}
.ph-quick-dock{flex:none;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;padding:0 12px 6px}
.ph-qapp{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;height:44px;padding:0 2px;
  border:1px solid color-mix(in srgb,var(--acc) 22%,transparent);border-radius:10px;background:rgba(4,18,26,.8);color:var(--text);font:600 9px/1 "Geist Variable",sans-serif;letter-spacing:.04em}
.ph-dock{flex:none;display:flex;align-items:center;gap:5px;margin:0 12px 2px;padding:5px;border-radius:26px;background:var(--glass);
  backdrop-filter:blur(18px);box-shadow:inset 0 0 0 1px var(--edge),0 8px 26px rgba(0,0,0,.6)}
.ph-dock input{flex:1;min-width:0;height:42px;padding:0 6px;border:0;background:none;color:var(--text);font:400 14px "Geist Variable",sans-serif}
.ph-dock input:focus-visible{outline:none}
.ph-dock input::placeholder{color:var(--muted)}
.ph-dock .ph-ico{width:40px;height:40px;border-radius:50%}
.ph-go{flex:none;display:grid;place-items:center;width:42px;height:42px;padding:0;border:0;border-radius:50%;color:#021018;background:linear-gradient(140deg,var(--acc2),var(--acc))}
.ph-talk{flex:none;display:inline-flex;align-items:center;gap:6px;height:42px;padding:0 14px;border:0;border-radius:21px;color:#021018;
  background:linear-gradient(140deg,var(--acc2),var(--acc));font:700 11px/1 "Geist Variable",sans-serif;letter-spacing:.12em}
.ph-talk.on{background:linear-gradient(140deg,#ff5d5d,var(--acc2));color:#fff}
.ph-bars{display:flex;align-items:center;gap:3px;height:14px}
.ph-bars i{width:3px;height:100%;border-radius:2px;background:#fff;transform:scaleY(.3);animation:ph-bar .7s ease-in-out infinite alternate}
.ph-bars i:nth-child(2){animation-delay:-.4s}.ph-bars i:nth-child(3){animation-delay:-.2s}.ph-bars i:nth-child(4){animation-delay:-.6s}
@keyframes ph-bar{to{transform:scaleY(1)}}
.ph-seeing .ph-core,.ph-seeing .ph-top,.ph-seeing .ph-agent-strip,.ph-seeing .ph-quick-dock{display:none}
.ph-seeing{pointer-events:none;justify-content:flex-end}
.ph-seeing>*{pointer-events:auto}
.ph-scrim{position:absolute!important;inset:0;z-index:5;display:flex;align-items:flex-end;background:rgba(0,0,0,.68)}
.ph-attach-scrim{z-index:6}
.ph-attach-sheet{display:flex;flex-direction:column;width:100%;border-radius:24px 24px 0 0;background:#04121a;border-top:1px solid color-mix(in srgb,var(--acc) 35%,transparent);padding-bottom:max(env(safe-area-inset-bottom),12px)}
.ph-attach-sheet>header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 14px 8px}
.ph-attach-sheet>header b{display:block;font-size:14px;color:#fff;letter-spacing:.02em}
.ph-attach-sheet>header small{display:block;margin-top:2px;font-size:10.5px;color:var(--muted)}
.ph-attach-grid{display:grid;grid-template-columns:1fr;gap:8px;padding:4px 14px 8px}
.ph-attach-item{display:grid;grid-template-columns:42px minmax(0,1fr);grid-template-rows:auto auto;column-gap:12px;align-items:center;text-align:left;
  padding:10px 12px;border:1px solid color-mix(in srgb,var(--acc) 24%,transparent);border-radius:14px;background:rgba(5,20,30,.86);color:var(--text)}
.ph-attach-item:active{background:color-mix(in srgb,var(--acc) 18%,rgba(5,20,30,.9))}
.ph-attach-item b{font-size:13px;font-weight:600;color:#fff}
.ph-attach-item small{font-size:10.5px;color:var(--muted);line-height:1.3}
.ph-attach-ic{grid-row:1 / span 2;display:grid;place-items:center;width:42px;height:42px;border-radius:12px;color:#021018}
.ph-attach-ic-img{background:linear-gradient(140deg,#7be7ff,var(--acc))}
.ph-attach-ic-vid{background:linear-gradient(140deg,#ffd07a,#ff7a59)}
.ph-attach-ic-aud{background:linear-gradient(140deg,#ff9ad2,var(--acc2,#ff80b5))}
.ph-attach-more{display:block;width:calc(100% - 28px);margin:2px 14px 0;padding:10px 12px;border:1px dashed color-mix(in srgb,var(--acc) 34%,transparent);border-radius:12px;background:rgba(4,18,26,.6);color:var(--acc);font:600 12px "Geist Variable",sans-serif;letter-spacing:.02em}
.ph-attach-more:active{background:color-mix(in srgb,var(--acc) 18%,rgba(5,20,30,.9))}
.ph-sheet{display:flex;flex-direction:column;width:100%;height:78dvh;border-radius:24px 24px 0 0;background:#04121a;border-top:1px solid color-mix(in srgb,var(--acc) 35%,transparent)}
.ph-sheet-tall{height:88dvh}
.ph-sheet>header{display:flex;align-items:center;gap:6px;padding:12px 12px 8px}
.ph-tabs{display:flex;flex:1;min-width:0;overflow-x:auto;padding:3px;border-radius:20px;background:rgba(255,255,255,.06);scrollbar-width:none}
.ph-tabs::-webkit-scrollbar{display:none}
.ph-tabs button{flex:none;white-space:nowrap;min-height:38px;padding:0 12px;border:0;border-radius:16px;background:none;color:var(--muted);font:600 12.5px "Geist Variable",sans-serif}
.ph-tabs button[aria-selected=true]{background:var(--acc);color:#021018}
.ph-body{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:6px 14px max(env(safe-area-inset-bottom),20px)}
.ph-msg{flex:none;margin:0;max-width:88%;font-size:14.5px;line-height:1.45;overflow-wrap:anywhere}
.ph-msg.ph-user{align-self:flex-end;padding:9px 13px;border-radius:16px 16px 4px 16px;background:color-mix(in srgb,var(--acc) 26%,#041720)}
.ph-msg.ph-ultron{align-self:flex-start}
.ph-msg.ph-system{align-self:center;font-size:12.5px;color:var(--muted)}
.ph-empty{margin:auto;max-width:28ch;text-align:center;font-size:14px;color:var(--muted)}
.ph-remote-tag{display:inline-block;margin-bottom:4px;margin-right:6px;padding:1px 6px;border-radius:6px;background:color-mix(in srgb,var(--acc) 22%,transparent);color:var(--acc);font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
.ph-maps-link{display:inline-flex;align-items:center;gap:5px;margin-top:6px;padding:5px 9px;border-radius:8px;background:rgba(61,245,139,.14);border:1px solid rgba(61,245,139,.4);color:#8effbf;font-size:11.5px;text-decoration:none}
.ph-img-btn{position:relative;display:block;margin-top:6px;padding:0;border:1px solid color-mix(in srgb,var(--acc) 36%,transparent);border-radius:10px;overflow:hidden;background:#02080d;max-width:220px}
.ph-chat-img{display:block;width:100%;max-height:190px;object-fit:cover}
.ph-img-hint{position:absolute;right:6px;bottom:6px;padding:2px 6px;border-radius:6px;background:rgba(0,0,0,.72);color:#e9fbff;font-size:9.5px;font-weight:600}
.ph-viewer{position:fixed;inset:0;z-index:40;display:flex;flex-direction:column;background:rgba(0,0,0,.92);padding:max(env(safe-area-inset-top),16px) 12px max(env(safe-area-inset-bottom),16px)}
.ph-viewer-bar{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-bottom:10px}
.ph-viewer-save{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 14px;border-radius:12px;background:var(--acc);color:#021018;font:700 12px "Geist Variable",sans-serif;text-decoration:none}
.ph-viewer-scroll{flex:1;min-height:0;overflow:auto;display:grid;place-items:center}
.ph-viewer-img{max-width:100%;max-height:100%;object-fit:contain;border-radius:10px;transition:transform .2s ease}
.ph-viewer-img.zoomed{max-width:none;max-height:none;width:185%;cursor:zoom-out}
.jv-phone .jv-drawer{width:100%;border:0;background:#031018;gap:18px;padding:max(env(safe-area-inset-top),28px) 18px max(env(safe-area-inset-bottom),24px)}
@media (max-height:660px){.ph-core{max-height:30dvh;min-height:120px}.ph-core-dilruba{--dlr-sz:min(82vw,296px,27dvh)}.ph-quick-dock{display:none}}
@media (prefers-reduced-motion:reduce){.ph *,.ph *::before,.ph *::after{animation:none!important}}
`;

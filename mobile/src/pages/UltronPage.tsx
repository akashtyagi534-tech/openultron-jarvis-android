import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { useNavigate } from 'react-router';
import { ChevronDown, Crosshair, Eye, GitBranch, History, Mic, MicOff, Paperclip, Send, Settings2, Square, Upload, X } from 'lucide-react';
import { authHeaders, synthesizeSpeech, transcribeAudio } from '../lib/api';
import { cameraCommand, checkLink, fetchHistory, hub, isSynced, listenOnce, loadLink, logTurn, onPhone, saveLink, speakNative, stopNative, type Cam, type PhoneLink } from '../lib/phone';
import { drawSphere, fire, makeMesh } from '../lib/neuralSphere';
import { isBargeIn, isPastEcho } from '../lib/echo';
import { checkNoAudio, checkOwnerPcm, ignoredNote, isIgnoredNote, isOwnerBlob, type Verdict } from '../lib/voiceCheck';
import { shouldAutoStartMic, transcriptStandbyHint } from '../lib/handsFree';
import { buildVideoPrompt, extractVideoFrames, fileToDataUrl } from '../lib/media/attach';
import { NeuralOrb } from '../lib/neuralOrb';
import { UltronTour, VOICE } from '../components/UltronTour';
import { ChatLineContent, PhoneHud, useBack, type Line as HudLine, type PhoneLook, type Sheet } from '../components/PhoneHud';
import { RemoteStreamViewer } from '../components/RemoteStreamViewer';
import { RemoteBridge } from '../plugins/remoteBridge';
import {
  REMOTE_COMMAND_SENT_EVENT,
  clearRemoteStreamFlags,
  handleIncomingRemoteTask,
  loadRemoteBridgeConfig,
  normalizeImageDataUrl,
  pollRemoteResults,
  registerDeviceOnRelay,
  saveRemoteBridgeConfig,
  syncNativeRemoteBridge,
} from '../lib/remote/remoteBridge';
import { AgentsPipelineTab, type AgentsSubTab } from '../components/AgentsPipelineTab';
import {
  VIRTUAL_WORLD_LOCK_EVENT,
  isWorldUnlocked,
  setWorldUnlocked,
  tryUnlockWorld,
} from '../lib/world/engine';
import { RoutinesTab } from '../components/RoutinesTab';
import { MobileAdvancedExtras, MobileExtras } from '../components/MobileExtras';
import { GitHubRepoRegistryDialog, OPEN_REPO_DIALOG_EVENT } from '../components/GitHubRepoRegistryDialog';
import { VoiceCloneDialog, OPEN_VOICE_CLONE_DIALOG_EVENT } from '../components/VoiceCloneDialog';
import { AutoUpdatePrompt } from '../components/AutoUpdatePrompt';
import { triggerUpdateCheck } from '../lib/updater';
import { StudioPanel } from '../components/StudioPanel';
import { SuperAgent } from '../components/SuperAgent';
import { JOIN_WAR_ROOM_EVENT, WAR_ROOM_OPEN_EVENT, onOpenJarvis, onOrbVoice, type JarvisTab, type WarRoomLaunchDetail } from '../lib/jarvis-nav';
import { UltronAutomation, type TargetApp } from '../plugins/automation';
import { JarvisRoutines } from '../plugins/routines';
import { cleanSpokenReply, voiceLoop } from '../lib/voice/loop';
import { bindKeepScreenOnLifecycle, syncKeepScreenOn } from '../lib/voice/screenPower';
import { instantGreetingReply, parseCommand, yesNo } from '../lib/voice/commands';
import {
  VELVET_FALLBACK_EVENT,
  formatClipDuration,
  getVelvetVoiceForAgent,
  isAllowedReferenceUpload,
  isVelvetCircuitOpen,
  isVelvetVoiceMissingCached,
  measureAudioDuration,
  setPendingVoiceClip,
  validateClipDuration,
  velvetSpeak,
  type VelvetFallbackDetail,
  type VelvetSpeakResult,
} from '../lib/voice/velvetVoice';
import { autocorrectTranscriptText } from '../lib/voice/autocorrect';
import { VadBargeInController } from '../lib/voice/vad';
import { splitWake } from '../lib/voice/fuzzy';
import { answerGroundedToolFollowUp, resolveSettingsAlias, runIntent, type PendingAction } from '../lib/agent/executor';
import { finalizePendingFulfillment, setPendingFulfillment, strictConfirmation } from '../lib/agent/fulfillment';
import { setPendingRepeatTap, startPendingRepeatTap } from '../lib/agent/repeatTap';
import {
  consumePendingAntigravityPrompt,
  getPendingAntigravityPrompt,
  sendPromptToAntigravity,
} from '../lib/agent/selfUpgradeBridge';
import type { SystemSettingsTarget } from '../plugins/device-control';
import { stopVisualAgent } from '../lib/agent/visualAgent';
import { cancelRiskyCountdown } from '../lib/agent/stardiveControls';
import { RecentTapsDiagnosticsCard } from '../components/RecentTapsDiagnosticsCard';
import { getTheme, type ThemeId } from '../lib/themes';
import { JARVIS_SETTINGS_EVENT, loadJarvisSettings, saveJarvisSettings, type JarvisSettings } from '../lib/jarvis-settings';
import { EXTENDED_PREFS_EVENT, loadExtendedPrefs, saveExtendedPrefs, type ExtendedJarvisPrefs } from '../lib/jarvis-prefs';
import { buildMorningBriefing, shouldAutoRunMorningBriefing } from '../lib/agent/morningBriefing';
import { assistantIdentityPrompt, extractStructuredAction, stripVendorSelfIntro, userAskedBackendApi } from '../lib/identity';
import { chunkForSmoothSpeech, speakAsAgent, stopAgentSpeech } from '../lib/elevenlabs';
import { ACTIVE_AGENT_EVENT, buildAgentSystemPrompt, getActiveAgentId, getAgent, type AgentDef, type AgentId } from '../lib/agents/registry';
import { formatContextWindow, pushContextTurn } from '../lib/agents/contextBuffer';
import { permanentMemoryContext } from '../lib/memory/permanentMemory';
import { agentMemoryContext, recordAgentTurn } from '../lib/agents/agentMemory';
import { memoryContext, rememberTurn } from '../lib/memory/brain';
import { askAboutImage, captureScreen, readScreen } from '../lib/orchestrator';
import { AI_KEYS_EVENT, loadPool } from '../lib/ai/router';
import { checkCloudLink } from '../lib/linkStatus';
import { LinkQr, PhoneLinkSettings, PhoneScan } from '../components/PhoneLink';
import { PhoneSetup, type SetupStep } from '../components/PhoneSetup';
import { cloudNames, forgetPcKeys, gemmaState, pcKeys, raceAnswers, routes as phoneRoutes, warmGemma, why } from '../lib/brain';
import { PhoneVision } from '../components/PhoneVision';
import { IN_APP, VisionMode, visionFrame } from '../components/VisionMode';
import { OrbParams, demoFrame, resolveOrbState, splitStatusFrames, type Effort, type OrbEvent, type OrbState } from '../lib/orbStates';

/**
 * Ultron voice mode — a holographic HUD around a reactive core.
 * Loop: listen (browser VAD) -> transcribe -> stream reply (OmniRoute cloud
 * combo, local model as backup) -> speak sentence by sentence -> listen.
 * Rings are SVG rotated by CSS (GPU, crisp at any DPI); the core is the v3
 * neural orb (WebGL, lib/neuralOrb.ts), with the classic canvas web as fallback.
 */

const REPO = 'github.com/codeWithNitish01/OpenUltron';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
type Look = PhoneLook;
type Line = HudLine & { meta?: string };

const ACCENTS = {
  ultron: { label: 'Ultron red', c: '#ff2a1f' },
  neon: { label: 'Neon blue', c: '#2f9bff' },
  arc: { label: 'Arc cyan', c: '#3ee6ff' },
  crimson: { label: 'Crimson', c: '#ff4d5e' },
  gold: { label: 'Gold', c: '#ffc247' },
  emerald: { label: 'Emerald', c: '#3dffa8' },
  violet: { label: 'Violet', c: '#b388ff' },
} as const;
type Accent = keyof typeof ACCENTS;

const KOKORO_VOICES = [
  ['bm_george', 'George — British male'],
  ['bm_lewis', 'Lewis — British male'],
  ['bf_emma', 'Emma — British female'],
  ['bf_isabella', 'Isabella — British female'],
  ['am_adam', 'Adam — American male'],
  ['am_michael', 'Michael — American male'],
  ['af_heart', 'Heart — American female'],
  ['af_bella', 'Bella — American female'],
] as const;

type Settings = {
  accent: Accent;
  ears: 'browser' | 'whisper'; // browser = Edge/Chrome cloud recognition, live + fast
  lang: 'en-IN' | 'en-GB' | 'en-US' | 'hi-IN' | 'pt-BR';
  engine: 'ultron' | 'browser' | 'kokoro';
  browserVoice: string; // '' = best British voice available
  kokoroVoice: string;
  rate: number;
  model: 'ultron-free' | 'qwen3.5:2b';
  replyStyle: 'short' | 'detailed';
  callMe: string;
  creator: string; // used only on this PC, never sent to the cloud model
  autoListen: boolean; // start listening automatically without pressing Space
  wakeWord: boolean;
  sensitivity: number; // 1 (noisy room) .. 5 (quiet room)
  pauseMs: number; // silence that ends your sentence
  bargeIn: boolean; // talking while Ultron speaks interrupts it
  orb: 'neural' | 'classic'; // neural = v3 particle orb (WebGL), classic = filament web
};

const DEFAULTS: Settings = {
  accent: 'ultron',
  ears: 'browser',
  lang: 'en-IN',
  engine: 'ultron',
  browserVoice: '',
  kokoroVoice: 'bm_george',
  rate: 1.05,
  model: 'ultron-free',
  replyStyle: 'short',
  callMe: 'sir',
  creator: '',
  autoListen: false,
  wakeWord: false,
  sensitivity: 3,
  pauseMs: 1600,
  bargeIn: true,
  orb: 'neural',
};

const LOCAL_MODEL = 'qwen3.5:2b';
const ONSET_MS = 120;
const MAX_UTTERANCE_MS = 20000;
const IDLE_RECORDER_RESET_MS = 12000;
const HISTORY_LIMIT = 13;
const FRESH_KEY = 'ultron.freshFrom'; // history before this (unix s) isn't sent to the model
const NEW_CHAT = /^\W*(ultron\W+)?(start (a )?)?(new|fresh) (conversation|chat)\W*$|^\W*(ultron\W+)?forget (this|our) (conversation|chat)\W*$/i;
const FOLLOW_UP_MS = 30000; // wake word needed again after 30 s of quiet
// Saying just one of these while Ultron talks stops it, with no reply.
const LEARN_VOICE = /\b(learn|train on|record|set up|remember) my voice\b/i;
const STOP_WORDS = /^\s*(ok(ay)?\s+)?((ultron|ultron)\s+)?(stop|wait|hold on|enough|shut up|quiet|ruko|bas|chup)\b[\s.!,]*(ultron|ultron|please)?[\s.!]*$/i;
const THRESHOLDS = [0.035, 0.026, 0.018, 0.012, 0.008];

type Ring = { buf: Float32Array; pos: number; rate: number; stop: () => void };

/** Ask the server whether samples [from, to) of the ring are the owner talking.
 * Raw 16-bit PCM, no encoding: the check takes ~0.3 s. Fails open. Short clips go
 * to the server too: it refuses them while a yes is pending. */
async function isOwnerVoice(ring: Ring, from: number, to: number): Promise<Verdict> {
  const n = Math.min(Math.max(0, Math.floor(to - from)), ring.buf.length);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const v = ring.buf[(Math.floor(from) + i) % ring.buf.length];
    pcm[i] = Math.max(-1, Math.min(1, v)) * 32767;
  }
  return checkOwnerPcm(pcm, ring.rate);
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem('ultron.settings') || '{}');
    // Ultron -> Ultron: move old saved settings onto Ultron's voice and colour once.
    if (saved.ultron !== 2) Object.assign(saved, { ultron: 2, engine: 'ultron', accent: 'ultron' });
    // An older build saved the humanoid as an orb style; it is a separate look now.
    if (saved.orb !== 'neural' && saved.orb !== 'classic') delete saved.orb;
    return { ...DEFAULTS, ...saved };
  } catch {
    return DEFAULTS;
  }
}

/** brief: for Gemma on the phone, which reads its rules slowly and has no PC setup to explain. */
function systemPrompt(s: Settings, brief = false, assistantName = 'Jarvis'): string {
  const identity = assistantIdentityPrompt(assistantName);
  const length =
    s.replyStyle === 'short'
      ? 'Reply in one to three short spoken sentences.'
      : 'Reply thoroughly but conversationally, in short spoken sentences.';
  const language =
    s.lang === 'pt-BR'
      ? 'Always reply in Brazilian Portuguese, whatever language the request is in. Address the user as "senhor".'
      : 'Answer in natural short Hindi/Hinglish (simple spoken Hindi/Devanagari is fine when speaking aloud).';
  if (brief)
    return (
      `${identity} ` +
      `Asked who you are, say you are ${assistantName}, the user's personal hands-free Android assistant. ` +
      `${language} ${length} No markdown, lists or emoji. ` +
      (s.callMe ? `Call the user "${s.callMe}" sometimes. ` : '') +
      `It is ${new Date().toLocaleString()}.`
    );
  return (
    `${identity} ` +
    'Speech-to-text can mishear; if a request looks garbled, briefly ask the user to repeat it. ' +
    `${language} ${length} Never use markdown, lists or emoji unless emitting a structured tool action JSON block. ` +
    (s.callMe ? `Address the user as "${s.callMe}" occasionally. ` : '') +
    `The current time is ${new Date().toLocaleString()}.`
  );
}

function cleanForSpeech(text: string, creator = '', name = 'Jarvis', allowBackend = false): string {
  const by = creator ? `created by ${creator}` : 'created by my creator';
  let out = stripVendorSelfIntro(text, name, allowBackend);
  if (!allowBackend) {
    out = out
      .replace(/\b(created |made |built )?by (your|my|the user's) creator\b/gi, by)
      .replace(/\bbuilt on Ultron\b/gi, by);
  }
  return out
    .replace(/[*_#`>~]/g, '')
    .replace(/\[(.*?)\]\(.*?\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Yields content deltas (and the serving model) from an OpenAI-style SSE stream. */
async function* streamTokens(url: string, body: object, signal: AbortSignal, headers: HeadersInit = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ ...body, stream: true }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`${url} → ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') return;
      try {
        const j = JSON.parse(data);
        if (j.error) throw new Error(j.error.message || 'stream error');
        const delta = j.choices?.[0]?.delta?.content;
        if (delta) yield { delta: delta as string };
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
}

/** Ultron's voice from the local server (deep neural voice + metallic effect). */
async function ultronSpeech(text: string, signal?: AbortSignal): Promise<Blob> {
  const r = await fetch(hub() + '/v1/ultron/speak', {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ text: text.slice(0, 1500) }),
    signal,
  });
  if (!r.ok) throw new Error(`voice ${r.status}`);
  return r.blob();
}

function pickBrowserVoice(name: string): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices();
  if (name) return voices.find((v) => v.name === name);
  // Edge ships natural neural voices; prefer a British male, then any en-GB.
  return (
    voices.find((v) => /Ryan.*Natural|Thomas.*Natural/i.test(v.name)) ||
    voices.find((v) => /en-GB/i.test(v.lang) && /Natural/i.test(v.name)) ||
    voices.find((v) => /George|Ryan/i.test(v.name)) ||
    voices.find((v) => /en-GB/i.test(v.lang)) ||
    voices.find((v) => /^en/i.test(v.lang))
  );
}

export function UltronPage() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [jp, setJp] = useState<JarvisSettings>(loadJarvisSettings);
  const jpRef = useRef(jp);
  jpRef.current = jp;
  const [activeAgent, setActiveAgent] = useState<AgentDef>(() => getAgent(getActiveAgentId()));
  const activeAgentRef = useRef(activeAgent);
  activeAgentRef.current = activeAgent;
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const pendingActionRef = useRef<PendingAction | null>(null);
  const setPendingBoth = useCallback((v: PendingAction | null) => {
    pendingActionRef.current = v;
    setPendingAction(v);
  }, []);
  const [bgRunning, setBgRunning] = useState(false);
  const [accessibilityLive, setAccessibilityLive] = useState(false);
  const bgBusyRef = useRef(false);
  const [agentsSubTab, setAgentsSubTab] = useState<AgentsSubTab>('agents');
  const [worldUnlocked, setWorldUnlockedState] = useState<boolean>(false);
  useEffect(() => {
    setWorldUnlockedState(isWorldUnlocked());
    const syncWorldLock = () => {
      const unlocked = isWorldUnlocked();
      setWorldUnlockedState(unlocked);
      if (!unlocked) setAgentsSubTab((cur) => (cur === 'world' ? 'agents' : cur));
    };
    window.addEventListener(VIRTUAL_WORLD_LOCK_EVENT, syncWorldLock);
    return () => window.removeEventListener(VIRTUAL_WORLD_LOCK_EVENT, syncWorldLock);
  }, []);
  const [autoStartMeet, setAutoStartMeet] = useState<'standup' | 'cocreate' | null>(null);
  const [extPrefs, setExtPrefs] = useState<ExtendedJarvisPrefs>(loadExtendedPrefs);
  useEffect(() => {
    const sync = () => setJp(loadJarvisSettings());
    const syncAgent = () => setActiveAgent(getAgent(getActiveAgentId()));
    const syncExt = () => {
      const next = loadExtendedPrefs();
      setExtPrefs(next);
      if (onPhone()) {
        void UltronAutomation.setShakeConfig({ enabled: next.shakeEnabled, sensitivity: next.shakeSensitivity }).catch(() => undefined);
      }
    };
    syncExt();
    window.addEventListener(JARVIS_SETTINGS_EVENT, sync);
    window.addEventListener(ACTIVE_AGENT_EVENT, syncAgent);
    window.addEventListener(EXTENDED_PREFS_EVENT, syncExt);
    return () => {
      window.removeEventListener(JARVIS_SETTINGS_EVENT, sync);
      window.removeEventListener(ACTIVE_AGENT_EVENT, syncAgent);
      window.removeEventListener(EXTENDED_PREFS_EVENT, syncExt);
    };
  }, []);
  const [showSettings, setShowSettings] = useState(false);
  const [repoDialog, setRepoDialog] = useState(false);
  const [voiceDialog, setVoiceDialog] = useState(false);
  useEffect(() => {
    const openRepo = () => setRepoDialog(true);
    const openVoice = () => setVoiceDialog(true);
    window.addEventListener(OPEN_REPO_DIALOG_EVENT, openRepo);
    window.addEventListener(OPEN_VOICE_CLONE_DIALOG_EVENT, openVoice);
    return () => {
      window.removeEventListener(OPEN_REPO_DIALOG_EVENT, openRepo);
      window.removeEventListener(OPEN_VOICE_CLONE_DIALOG_EVENT, openVoice);
    };
  }, []);
  // First run: the setup tour (step VOICE records the owner's voice). null = closed.
  const [tour, setTour] = useState<number | null>(() =>
    // The tour is about the PC (and records your voice in the browser): not on the phone.
    onPhone() || localStorage.getItem('ultron.toured') ? null : 0,
  );
  const tourRef = useRef(tour);
  // Phone, first run: choose what answers. Asked again only when nothing can.
  const [setup, setSetup] = useState<SetupStep | null>(() =>
    onPhone() && !localStorage.getItem('ultron.setup') && !loadLink().address && !cloudNames(loadLink()).length ? 'start' : null,
  );
  const [local, setLocal] = useState(false); // Gemma, on this phone, is answering
  const closeSetup = () => {
    localStorage.setItem('ultron.setup', '1');
    setSetup(null);
    triggerUpdateCheck();
  };
  const voiceSetupSeen = useRef(-1); // -1: not polled yet
  // Vision mode: the webcam fills the screen and each question carries one frame.
  const [vision, setVision] = useState(false);
  // Pilot mode: Ultron drives the PC; the server owns it, so this only mirrors and switches it.
  const [pilot, setPilot] = useState('');
  const togglePilot = () =>
    fetch(`${hub()}/v1/ultron/pilot?on=${!pilot}`, { method: 'POST', headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setPilot(d.on ? 'ready' : '');
        void announce(d.say);
      })
      .catch(() => undefined);
  // Phone: which camera(s) are on, and which bottom sheet is open.
  const [cam, setCam] = useState<Cam>('back');
  const camRef = useRef(cam);
  camRef.current = cam;
  const [scan, setScan] = useState(false); // reading the PC's link code
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [jarvisTab, setJarvisTab] = useState<JarvisTab>('voice');
  // Phone: something covers the whole screen, so the orb or humanoid behind it stops drawing (GPU, battery).
  const covered = onPhone() && (vision || scan || showSettings || !!setup);
  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const visionRef = useRef(false);
  visionRef.current = vision;
  const [visionFloat, setVisionFloat] = useState<'none' | 'pip' | 'page' | 'app'>('none');
  const visionMini = useRef<(() => void) | null>(null);
  useEffect(() => {
    // the desktop app floats its window small and on top while vision is minimized
    if (IN_APP)
      void fetch(`${hub()}/v1/ultron/vision?on=${vision}&mini=${vision && visionFloat === 'app'}`, {
        method: 'POST',
        headers: authHeaders(),
      }).catch(() => undefined);
  }, [vision, visionFloat]);
  const visionSeen = useRef(-1);
  const pollRef = useRef<(() => void) | null>(null);
  tourRef.current = tour;
  const closeTour = useCallback(() => {
    localStorage.setItem('ultron.toured', '1');
    setTour(null);
  }, []);
  type Action = { ts: number; channel: string; tool: string; args: string; result: string };
  const [actions, setActions] = useState<Action[] | null>(null);
  const openActions = useCallback(() => {
    setActions([]);
    fetch(hub() + '/v1/ultron/actions?limit=150', { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : { actions: [] }))
      .then((d) => setActions(d.actions))
      .catch(() => setActions([]));
  }, []);

  const [phase, setPhase] = useState<Phase>('idle');
  const [log, setLog] = useState<Line[]>([]);
  // Phone app: 'synced' = the PC answers (its brain, voice, history); else 'standalone'.
  const [link, setLinkState] = useState<'pc' | 'synced' | 'standalone'>(onPhone() ? 'standalone' : 'pc');
  const [cloudLinked, setCloudLinked] = useState(false);
  const [phoneLink, setPhoneLink] = useState<PhoneLink>(loadLink);
  const [pairing, setPairing] = useState<{ key: string; address: string | null } | null>(null);
  const refreshCloudLink = useCallback(async () => {
    if (!onPhone()) return;
    const poolKeys = await loadPool().catch(() => []);
    const online = await checkCloudLink({ link: loadLink(), pc: pcKeys(), poolKeys });
    setCloudLinked(online);
  }, []);
  const relink = useCallback(async () => {
    if (onPhone()) {
      setLinkState('standalone');
      await refreshCloudLink();
      return;
    }
    const ok = await checkLink();
    await refreshCloudLink();
    // Shared chat: show where you left off (on the PC or the phone), and remember it.
    const past = await fetchHistory();
    setLog((l) => (l.length ? l : past.map((e) => ({ role: e.role, text: e.text, meta: e.from === 'phone' ? 'phone' : undefined }))));
    const fresh = Number(localStorage.getItem(FRESH_KEY) || 0); // "new conversation"
    if (!historyRef.current.length)
      historyRef.current = past.filter((e) => e.ts > fresh).slice(-10).map((e) => ({ role: e.role === 'ultron' ? 'assistant' : 'user', content: e.text }));
  }, [refreshCloudLink]);
  useEffect(() => {
    void relink();
    if (!onPhone()) return;
    const poll = () => {
      void refreshCloudLink();
    };
    const id = setInterval(poll, 15000);
    window.addEventListener('online', poll);
    window.addEventListener('offline', poll);
    window.addEventListener(AI_KEYS_EVENT, poll);
    return () => {
      clearInterval(id);
      window.removeEventListener('online', poll);
      window.removeEventListener('offline', poll);
      window.removeEventListener(AI_KEYS_EVENT, poll);
    };
  }, [relink, refreshCloudLink]);
  const [draft, setDraft] = useState('');
  // Owner lock: when on, only this window can change or restart Ultron.
  const [locked, setLocked] = useState(() => !!localStorage.getItem('ultron.owner'));
  const toggleOwner = useCallback((on: boolean) => {
    if (on) {
      void fetch(hub() + '/v1/ultron/owner', { method: 'POST', headers: authHeaders() })
        .then((r) => r.json())
        .then((d) => {
          if (d.key) localStorage.setItem('ultron.owner', d.key);
          setLocked(true);
        })
        .catch(() => undefined);
    } else {
      void fetch(hub() + '/v1/ultron/owner', { method: 'DELETE', headers: authHeaders() })
        .then(() => {
          localStorage.removeItem('ultron.owner');
          setLocked(false);
        })
        .catch(() => undefined);
    }
  }, []);
  type Finding = { severity: string; title: string; target: string; detail: string };
  type Bounty = { active: string | null; recent?: boolean; in_scope?: string[]; counts?: Record<string, number>; findings?: Finding[] };
  const [bounty, setBounty] = useState<Bounty>({ active: null });

  // Active bug-bounty session + findings (desktop only).
  useEffect(() => {
    if (onPhone()) return;
    const load = () =>
      fetch(hub() + '/v1/ultron/bugbounty', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setBounty(d))
        .catch(() => undefined);
    load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, []);

  // Live machine + brain stats for the System card; CPU history drives its sparkline.
  type Stats = {
    cpu: number; ram_used: number; ram_total: number; model: string; reply_ms: number; uptime_s: number;
    gpu?: { name: string; util: number; vram_used: number; vram_total: number };
    test?: { state: string; done: number; total: number; section: string; at: number; end?: number; took?: number;
      checks?: { name: string; ok: boolean; section: string }[] } | null;
    activity?: string;
    actions?: { ts: number; tool: string; args: string; result: string }[];
    health?: { score: number; at: number; items: { name: string; score: number; detail: string }[] } | null;
  };
  const [stats, setStats] = useState<Stats | null>(null);
  const [cpuHist, setCpuHist] = useState<number[]>([]);
  useEffect(() => {
    if (onPhone()) return;
    const load = () =>
      fetch(hub() + '/v1/ultron/stats', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: Stats | null) => {
          if (!d) return;
          setStats(d);
          setCpuHist((h) => [...h, d.cpu].slice(-40));
        })
        .catch(() => undefined);
    load();
    const id = setInterval(load, 2500);
    return () => clearInterval(id);
  }, []);

  const [now, setNow] = useState(() => new Date());
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<Phase>('idle');
  const levelRef = useRef(0);
  // What the orb reacts to beyond the phase: effort and tools from the brain's
  // status frames, and one-off beats (performance.now() times).
  const orbRef = useRef({ effort: 'easy' as Effort, tools: 0, wakeAt: -Infinity, doneAt: -Infinity, errorAt: -Infinity });
  const orbBeat = useCallback((beat: 'wakeAt' | 'doneAt' | 'errorAt') => {
    orbRef.current[beat] = performance.now();
  }, []);

  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const phoneEarsRef = useRef(false); // Android: mic on (the phone's own recognizer)
  const resumeRef = useRef<() => void>(() => {});
  // Ignore empty or duplicate transcript/typed requests fired within 1.5s.
  const lastRequestRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const pcmRef = useRef<Ring | null>(null); // the last 20 s of mic audio, for the voice check
  const outAnalyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const vadRef = useRef({ floor: 0.01, aboveSince: 0, belowSince: 0, speech: false, speechStart: 0, recStart: 0 });

  const abortRef = useRef<AbortController | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const historyRef = useRef<Array<{ role: string; content: string }>>([]);
  const replyRef = useRef(''); // the reply so far, kept if a new question cuts it off
  const runIdRef = useRef(0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recogRef = useRef<any>(null);
  const heardRef = useRef<(said: string) => void>(() => {});
  const awakeRef = useRef(0); // follow-ups skip the wake word until this time
  const spokenRef = useRef(''); // reply currently being spoken (echo filter)
  const spokeAtRef = useRef(0); // when Ultron last finished speaking
  const saidRef = useRef<{ at: number; text: string }[]>([]); // everything said in the last 20 s
  /** Ultron just finished (or was cut off): remember the words, like the desktop app does. */
  const markSpoke = () => {
    spokeAtRef.current = Date.now();
    saidRef.current = [...saidRef.current.filter((x) => Date.now() - x.at < 20000), { at: Date.now(), text: spokenRef.current }];
  };
  const netErrRef = useRef(0); // consecutive "network" errors from the recognizer
  const bargeRef = useRef<() => void>(() => {}); // stop speaking + listen (set below)
  const [awakeUntil, setAwakeUntil] = useState(0);
  const [heardLive, setHeardLive] = useState('');

  const update = (patch: Partial<Settings>) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      try {
        localStorage.setItem('ultron.settings', JSON.stringify(next));
      } catch {
        /* private mode: settings just don't persist */
      }
      return next;
    });

  // Ultron's look (orb or humanoid) is saved on the server, so a voice command, this panel and the
  // Settings page agree. It is kept apart from the orb settings: switching must not restart the mic loop.
  const [look, setLookState] = useState<Look>(() => {
    if (!onPhone()) return 'orb';
    const saved = localStorage.getItem('ultron.look');
    return saved === 'orb' || saved === 'humanoid' ? saved : 'blueprint';
  });
  const lookRef = useRef<Look>(look);
  lookRef.current = look;
  const setLook = (v: Look) => {
    setLookState(v);
    if (onPhone()) return localStorage.setItem('ultron.look', v); // the phone's look is its own
    fetch(`${hub()}/v1/ultron/sentinel?on=${v === 'humanoid'}`, { method: 'POST', headers: authHeaders() }).catch(() => undefined);
  };

  // The humanoid follows this window's voice, or the desktop app's wake-word voice when this window is idle.
  // It runs from the other local host name, so the browser gives it its own process: its heavy start-up
  // and rendering never stall this window.
  const humanoidRef = useRef<HTMLIFrameElement>(null);
  // Phone: same origin is fine (the sandbox already gives the frame an opaque origin).
  const humanoidOrigin = onPhone() ? '' : `${location.protocol}//${location.hostname === 'localhost' ? '127.0.0.1' : 'localhost'}:${location.port}`;
  useEffect(() => {
    if (look !== 'humanoid') return;
    const DESKTOP: Record<string, string> = { hearing: 'listening', follow: 'listening', thinking: 'thinking', speaking: 'speaking' };
    let desktop = 'idle';
    let sent = '';
    const push = (force = false) => {
      const p = phaseRef.current;
      const state = p !== 'idle' ? p : desktop;
      if (state !== sent || force) {
        sent = state;
        humanoidRef.current?.contentWindow?.postMessage({ state }, '*'); // sandboxed: no origin to name; it only carries a state
      }
    };
    const fast = setInterval(push, 150);
    const slow = setInterval(() => {
      fetch(hub() + '/v1/ultron/presence', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { desktop = DESKTOP[d?.state] ?? 'idle'; push(true); })
        .catch(() => undefined);
    }, 700);
    return () => { clearInterval(fast); clearInterval(slow); };
  }, [look, humanoidOrigin]);
  // Which side panels are folded away, remembered between visits.
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem('ultron.folded') || '{}'); } catch { return {}; }
  });
  const fold = (k: string) => setFolded((f) => {
    const next = { ...f, [k]: !f[k] };
    try { localStorage.setItem('ultron.folded', JSON.stringify(next)); } catch { /* not saved */ }
    return next;
  });

  const go = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  const say = useCallback((line: Line) => setLog((l) => [...l.slice(-60), line]), []);
  useEffect(() => {
    const onVelvetFallback = (ev: Event) => {
      const detail = (ev as CustomEvent<VelvetFallbackDetail>).detail;
      const msg = detail?.message?.trim() || 'Fallback TTS active — VelvetVoice playback failed.';
      say({ role: 'system', text: msg });
    };
    window.addEventListener(VELVET_FALLBACK_EVENT, onVelvetFallback);
    return () => window.removeEventListener(VELVET_FALLBACK_EVENT, onVelvetFallback);
  }, [say]);

  // Paired-Device Remote Command Bridge: poll completed responses + handle incoming tasks.
  const seenRemoteIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const cfg0 = loadRemoteBridgeConfig();
    if (onPhone()) void syncNativeRemoteBridge(cfg0);
    // Keep already-opted-in devices (explicitly enabled with a custom passcode) refreshed on startup.
    if (cfg0.enabled && cfg0.passcodeHash && cfg0.passcodeSalt) {
      void registerDeviceOnRelay(cfg0).catch(() => undefined);
    }

    let alive = true;
    const pollResults = async () => {
      const cfg = loadRemoteBridgeConfig();
      if (!cfg.relayUrl || !cfg.deviceId) return;
      const entries = await pollRemoteResults(cfg, cfg.lastResultAt).catch(() => []);
      if (!alive || !entries.length) return;
      let maxAt = cfg.lastResultAt;
      for (const entry of entries) {
        if (!entry.commandId || seenRemoteIdsRef.current.has(entry.commandId)) continue;
        seenRemoteIdsRef.current.add(entry.commandId);
        const doneAt = entry.result?.completedAt ?? 0;
        if (doneAt > maxAt) maxAt = doneAt;
        const imgUrl = normalizeImageDataUrl(entry.result?.imageBase64);
        const loc = entry.result?.location ?? undefined;
        if (!entry.result?.ok) {
          if (entry.cameraAction === 'front' || entry.cameraAction === 'back') {
            clearRemoteStreamFlags({ camera: true, targetDeviceId: entry.targetDeviceId });
          }
          if (entry.micAction === 'on') {
            clearRemoteStreamFlags({ mic: true, targetDeviceId: entry.targetDeviceId });
          }
        }
        say({
          role: 'ultron',
          text: entry.result?.statusText || (entry.result?.ok ? 'Remote command completed.' : 'Remote command declined.'),
          ...(imgUrl ? { imageUrl: imgUrl } : {}),
          ...(loc ? { location: loc } : {}),
          remoteFrom: entry.result?.executedBy || entry.targetDeviceId,
        });
      }
      if (maxAt > cfg.lastResultAt) {
        saveRemoteBridgeConfig({ ...loadRemoteBridgeConfig(), lastResultAt: maxAt });
      }
    };

    const onSent = () => {
      window.setTimeout(() => void pollResults(), 2000);
      window.setTimeout(() => void pollResults(), 6000);
    };
    window.addEventListener(REMOTE_COMMAND_SENT_EVENT, onSent);
    void pollResults();
    const timer = window.setInterval(() => void pollResults(), 5000);

    const listenerPromise = onPhone()
      ? RemoteBridge.addListener('remoteCommandReceived', (ev) => {
          void handleIncomingRemoteTask(ev, {
            config: loadRemoteBridgeConfig(),
            runTask: async (taskText) => {
              const parsed = parseCommand(taskText, { assistantName: loadJarvisSettings().assistantName });
              if (parsed.kind === 'remoteCommand') {
                return { ok: false, statusText: 'Nested remote commands are not allowed.' };
              }
              const reply = await runIntent(parsed, {});
              return {
                ok: true,
                statusText: reply.text,
                needsConfirmation: !!reply.pending,
              };
            },
            captureScreenshot: async () => {
              const shot = await UltronAutomation.captureScreenBase64?.({ maxWidth: 720, quality: 70 });
              return shot?.image || null;
            },
            submitResult: (res) => RemoteBridge.submitTaskResult(res),
          });
        }).catch(() => null)
      : null;

    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(REMOTE_COMMAND_SENT_EVENT, onSent);
      void listenerPromise?.then((h) => h?.remove()).catch(() => undefined);
    };
  }, [say]);
  const voiceClipInputRef = useRef<HTMLInputElement | null>(null);
  const handleVoiceClipFile = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      if (!isAllowedReferenceUpload(file)) {
        say({
          role: 'ultron',
          text: 'Voice sample WAV, MP3, M4A, WebM, OGG ya FLAC me ho (3s–3m clip).',
        });
        return;
      }
      if (file.size > 30 * 1024 * 1024) {
        say({ role: 'ultron', text: 'Voice clip 30 MB se badi hai — 3 minute tak ki chhoti clip bhejo.' });
        return;
      }
      const measured = await measureAudioDuration(file).catch(() => 0);
      const verdict = validateClipDuration(measured);
      if (!verdict.ok) {
        say({ role: 'ultron', text: verdict.error });
        return;
      }
      setPendingVoiceClip({
        blob: file,
        name: file.name.replace(/\.[^.]+$/, '') || 'My Voice',
        durationSeconds: measured,
      });
      setDraft('Yeh voice Dilruba ko set karo');
      say({
        role: 'ultron',
        text: `Voice sample attached: ${file.name}${measured > 0 ? ` (${formatClipDuration(measured)})` : ''}. Ab bolo ya bhejo: "Yeh voice Dilruba ko set karo" (koi bhi agent — Jarvis, Hacker, Biz…) ya "is awaaz mein baat karo" sab agents ke liye.`,
      });
    },
    [say],
  );
  const onPickVoiceClip = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      await handleVoiceClipFile(file);
    },
    [handleVoiceClipFile],
  );

  // Unified 3-in-1 attach picker handlers (Images / Videos / Audio sample).
  const onPickAttachImage = useCallback(
    async (file: File) => {
      if (file.size > 25 * 1024 * 1024) {
        say({ role: 'ultron', text: 'Image 25 MB se badi hai — chhoti photo bhejo.' });
        return;
      }
      say({ role: 'user', text: `📷 ${file.name}` });
      try {
        const image = await fileToDataUrl(file);
        const ans = await askAboutImage(
          'Is image ko detail me samjho: kya dikh raha hai, on-screen text kya hai, aur koi important cheez ho to batao. Short Hinglish/English me.',
          image,
        );
        say({ role: 'ultron', text: ans || 'Image analyze nahi hui.' });
      } catch (e) {
        say({ role: 'ultron', text: `Image analyze nahi hui: ${(e as Error)?.message || String(e)}` });
      }
    },
    [say],
  );
  const onPickAttachVideo = useCallback(
    async (file: File) => {
      if (file.size > 100 * 1024 * 1024) {
        say({ role: 'ultron', text: 'Video 100 MB se badi hai — chhoti clip bhejo.' });
        return;
      }
      say({ role: 'user', text: `🎬 ${file.name}` });
      let transcript = '';
      try {
        const t = await transcribeAudio(file, file.name);
        transcript = (t?.text || '').trim();
      } catch {
        /* audio transcription is optional (backend may be offline) */
      }
      try {
        const sheet = await extractVideoFrames(file, 3);
        const prompt = buildVideoPrompt({
          fileName: file.name,
          durationSeconds: sheet.durationSeconds,
          frameCount: sheet.frames.length,
          transcript,
        });
        const ans = await askAboutImage(prompt, sheet.contactSheet);
        say({ role: 'ultron', text: ans || 'Video analyze nahi hua.' });
      } catch (e) {
        if (transcript) {
          say({ role: 'ultron', text: `Video frames nahi nikle, par audio transcript: ${transcript}` });
        } else {
          say({ role: 'ultron', text: `Video analyze nahi hua: ${(e as Error)?.message || String(e)}` });
        }
      }
    },
    [say],
  );
  const onPickAttachAudio = useCallback(
    async (file: File) => {
      await handleVoiceClipFile(file);
    },
    [handleVoiceClipFile],
  );

  // ---------------------------------------------------------------- recording
  const startRecorder = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunksRef.current = [];
    rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
    rec.start();
    recorderRef.current = rec;
    Object.assign(vadRef.current, { speech: false, aboveSince: 0, belowSince: 0, recStart: performance.now() });
  }, []);

  const stopRecorder = useCallback(
    () =>
      new Promise<Blob | null>((resolve) => {
        recogRef.current?.abort();
        recogRef.current = null;
        const rec = recorderRef.current;
        recorderRef.current = null;
        if (!rec || rec.state === 'inactive') return resolve(null);
        rec.onstop = () => resolve(new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' }));
        rec.stop();
      }),
    [],
  );

  /**
   * True when *heard* is most likely Ultron's own voice coming back through
   * the mic: it overlaps the reply being spoken (or just spoken).
   * ponytail: word-overlap heuristic; headphones avoid echo entirely.
   */
  const isEcho = useCallback((heard: string): boolean => {
    const recent = phaseRef.current === 'speaking' || phaseRef.current === 'thinking' || Date.now() - spokeAtRef.current < 1500;
    if (!recent) {
      // Later on, only a clear repeat of what Ultron said in the last 20 s is echo.
      return isPastEcho(heard, saidRef.current.filter((x) => Date.now() - x.at < 20000).map((x) => x.text));
    }
    // After Ultron stops, a short answer like "send"/"cancel" is the user,
    // even though the draft read-back contains those words.
    if (phaseRef.current === 'listening' && /^\s*(send|yes|yeah|ok|cancel|no|nope|haan|nahi|stop)\b/i.test(heard)) return false;
    const reply: string[] = spokenRef.current.toLowerCase().match(/[a-z0-9']+/g) ?? [];
    const all: string[] = heard.toLowerCase().match(/[a-z0-9']+/g) ?? [];
    // Ignore little words ("the", "to", "it") that match any reply.
    const words = all.filter((w) => w.length > 3);
    if (!words.length) return all.length > 0 && all.every((w) => reply.includes(w));
    if (!reply.length) return false;
    // Loose match: recognizers mishear our own voice ("Draft saved" -> "Draft
    // safe"), so a word counts if a reply word shares its first 4 letters.
    const inReply = (w: string) => reply.some((r) => r === w || (w.length >= 4 && r.startsWith(w.slice(0, 4))));
    return words.filter(inReply).length / words.length >= 0.5;
  }, []);

  /**
   * Cut Ultron's own words out of what was heard, keeping the user's. isEcho
   * judges the whole utterance, so when you talk over the tail of a reply the
   * mix ("…I said bug bounty. Could you please repeat the request…") slips
   * through. Any run of 3+ words that also runs in the reply is echo.
   */
  const stripEcho = useCallback((heard: string): string => {
    const recent = phaseRef.current === 'speaking' || phaseRef.current === 'thinking' || Date.now() - spokeAtRef.current < 4000;
    if (!recent) return heard;
    const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '');
    const reply = (spokenRef.current.match(/\S+/g) ?? []).map(norm).filter(Boolean);
    const toks = heard.match(/\S+/g) ?? [];
    const words = toks.map(norm);
    const same = (a: string, b: string) => a === b || (a.length >= 4 && b.startsWith(a.slice(0, 4)));
    const cut = new Array(toks.length).fill(false);
    for (let i = 0; i < toks.length; i++) {
      for (let j = 0; j < reply.length; j++) {
        let k = 0;
        while (i + k < toks.length && j + k < reply.length && same(words[i + k], reply[j + k])) k++;
        if (k >= 3) for (let n = i; n < i + k; n++) cut[n] = true;
      }
    }
    return toks.filter((_, n) => !cut[n]).join(' ');
  }, []);

  /**
   * Always-on browser speech recognition (Edge: Azure, Chrome: Google): one
   * continuous session for as long as the mic is on, also while Ultron talks.
   * Words accumulate until you pause for `pauseMs`, so a short breath mid-
   * sentence doesn't cut you off. Returns false when unsupported (→ Whisper).
   */
  const startRecognition = useCallback((): boolean => {
    if (recogRef.current) return true; // already listening
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return false;
    const r = new SR();
    r.lang = settingsRef.current.lang;
    r.interimResults = true;
    r.continuous = true;
    let final = '';
    let interim = '';
    let failed = false;
    let retryMs = 0;
    let timer: number | undefined;
    let uttFrom = -1; // where this sentence starts in the mic ring buffer
    const commit = () => {
      timer = undefined;
      const said = stripEcho(`${final} ${interim}`.replace(/\s+/g, ' ').trim());
      final = '';
      interim = '';
      setHeardLive('');
      const ring = pcmRef.current;
      const from = uttFrom;
      uttFrom = -1;
      if (!said || isEcho(said)) return;
      // Short phrases ("yes", "send", "Ultron") are checked too; only stop words
      // skip the check (stopping is harmless). Clips the server can't judge
      // (voice_id.MIN_SECONDS) pass there, except while a yes is pending.
      if (STOP_WORDS.test(said)) return heardRef.current(said);
      // Only the owner's voice gets answered (a no-op until a voice is learned).
      // No mic audio for this sentence still asks the server (#81).
      const check =
        ring && from >= 0
          ? isOwnerVoice(ring, from, ring.pos - ring.rate * (settingsRef.current.pauseMs / 1000 - 0.3))
          : checkNoAudio();
      void check.then((v) =>
        v.owner ? heardRef.current(said) : setLog((l) => [...l, { role: 'system', text: ignoredNote(said, v) }]),
      );
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.onresult = (e: any) => {
      const ring = pcmRef.current;
      // results arrive ~1 s after you start talking: start the clip that much earlier
      if (uttFrom < 0 && ring) uttFrom = Math.max(0, ring.pos - ring.rate);
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) final += ` ${t}`;
        else interim += t;
      }
      const live = `${final} ${interim}`.replace(/\s+/g, ' ').trim();
      if (isEcho(live)) {
        final = '';
        interim = '';
        uttFrom = -1;
        return;
      }
      netErrRef.current = 0;
      setHeardLive(live);
      // Barge-in: stop Ultron when you talk over it, not after your sentence ends:
      // "stop"/"wait", or 3+ words that are mostly not its own (its voice, misheard,
      // or the desktop app talking, used to cut it off mid-sentence).
      const p = phaseRef.current;
      if ((p === 'speaking' || p === 'thinking') && settingsRef.current.bargeIn) {
        if (STOP_WORDS.test(live) || isBargeIn(live, spokenRef.current)) bargeRef.current();
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(commit, settingsRef.current.pauseMs);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    r.onerror = (e: any) => {
      console.warn('[ultron] speech recognition error:', e.error, e.message);
      if (!['no-speech', 'aborted'].includes(e.error)) {
        setLog((l) => [...l, { role: 'system', text: `Speech recognition: ${e.error}${e.message ? ` (${e.message})` : ''}` }]);
      }
      if (e.error === 'network' && ++netErrRef.current < 3) {
        retryMs = 1000; // internet blip: retry the browser recognizer first
        return;
      }
      if (['not-allowed', 'service-not-allowed', 'network', 'language-not-supported'].includes(e.error)) {
        failed = true;
        setLog((l) => [...l, { role: 'system', text: `Browser speech recognition unavailable (${e.error}); using local Whisper.` }]);
        setSettings((s) => ({ ...s, ears: 'whisper' }));
        settingsRef.current = { ...settingsRef.current, ears: 'whisper' };
      }
    };
    r.onend = () => {
      if (recogRef.current === r) recogRef.current = null;
      if (!streamRef.current) {
        window.clearTimeout(timer);
        setHeardLive('');
        return;
      }
      if (failed) {
        if (phaseRef.current === 'listening') startRecorder();
        return;
      }
      // Browsers end even "continuous" sessions now and then: restart right
      // away. Words already heard stay pending; the pause timer still fires.
      window.setTimeout(() => startRecognitionRef.current(), retryMs);
      retryMs = 0;
    };
    r.onstart = () => console.info('[ultron] speech recognition listening', r.lang);
    try {
      r.start();
    } catch (e) {
      console.warn('[ultron] speech recognition failed to start:', e);
      return false;
    }
    recogRef.current = r;
    return true;
  }, [isEcho, stripEcho, startRecorder]);
  const startRecognitionRef = useRef(startRecognition);
  startRecognitionRef.current = startRecognition;

  /** Back to listening if the mic is live, else standby. */
  const resume = useCallback(() => {
    if (onPhone()) {
      // Android: active one-shot capture only while the mic button is on.
      // Passive wake-word standby is handled by JarvisVoiceService's AudioRecord gate.
      if (!phoneEarsRef.current) {
        void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
        return go('idle');
      }
      void UltronAutomation.setVoiceState?.({ state: 'LISTENING' })?.catch(() => undefined);
      go('listening');
      void listenOnce(settingsRef.current.lang).then(
        (said) => {
          if (!phoneEarsRef.current || phaseRef.current !== 'listening') return;
          if (!said) {
            // One-shot manual mic: silence / no-match ends this turn cleanly and
            // returns to passive standby instead of restarting the recognizer in a loop.
            phoneEarsRef.current = false;
            void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
            go('idle');
            return;
          }
          // The phone's recognizer gives no audio to check: refused while a yes is pending (#81).
          void checkNoAudio().then((v) => {
            if (v.owner) return heardRef.current(said);
            setLog((l) => [...l, { role: 'system', text: ignoredNote(said, v) }]);
            phoneEarsRef.current = false;
            void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
            go('idle');
          });
        },
        (e) => {
          phoneEarsRef.current = false;
          void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
          go('idle');
          setLog((l) => [...l, { role: 'system', text: `Microphone: ${(e as Error)?.message ?? e}` }]);
        },
      );
      return;
    }
    if (!streamRef.current) return go('idle');
    go('listening');
    if (settingsRef.current.ears === 'whisper' || !startRecognition()) startRecorder();
  }, [go, startRecognition, startRecorder]);
  resumeRef.current = resume;

  /**
   * After one command + reply, return cleanly to passive standby. On Android
   * the manual listenOnce loop is stopped (no endless recognizer restart loop);
   * the native wake-word service handles passive AudioRecord standby.
   */
  const endTurn = useCallback(() => {
    if (onPhone()) {
      if (phoneEarsRef.current) {
        phoneEarsRef.current = false;
        stopNative();
      }
      void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
      go('idle');
      return;
    }
    resume();
  }, [go, resume]);

  // ----------------------------------------------------------------- speaking
  const playKokoro = useCallback(async (blob: Blob, runId: number) => {
    const ctx = ctxRef.current ?? new AudioContext();
    ctxRef.current = ctx;
    if (!outAnalyserRef.current) {
      const out = ctx.createAnalyser();
      out.fftSize = 1024;
      out.connect(ctx.destination);
      outAnalyserRef.current = out;
    }
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    if (runId !== runIdRef.current) return;
    await new Promise<void>((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(outAnalyserRef.current!);
      src.onended = () => resolve();
      sourceRef.current = src;
      src.start();
    });
    sourceRef.current = null;
  }, []);

  const playBrowser = useCallback(
    (text: string, runId: number) =>
      new Promise<void>((resolve) => {
        if (runId !== runIdRef.current) return resolve();
        const s = settingsRef.current;
        // Hindi needs a Hindi voice: an English one mangles it
        const hindi = /[\u0900-\u097f]/.test(text);
        // Android's WebView has no speechSynthesis: the phone's own voice instead.
        if (onPhone()) return void speakNative(text, hindi ? 'hi-IN' : s.lang).catch(() => undefined).then(resolve);
        const u = new SpeechSynthesisUtterance(text);
        const v = hindi ? speechSynthesis.getVoices().find((x) => x.lang === 'hi-IN') : pickBrowserVoice(s.browserVoice);
        if (v) u.voice = v;
        if (hindi) u.lang = 'hi-IN';
        u.rate = s.rate;
        u.onend = u.onerror = () => resolve();
        speechSynthesis.speak(u);
      }),
    [],
  );

  const interrupt = useCallback(() => {
    runIdRef.current++;
    orbRef.current.tools = 0;
    orbRef.current.effort = 'easy';
    markSpoke(); // keep filtering echo of the cut-off reply
    abortRef.current?.abort();
    abortRef.current = null;
    if (onPhone()) stopAgentSpeech();
    else speechSynthesis.cancel();
    try {
      sourceRef.current?.stop();
    } catch {
      /* already stopped */
    }
    sourceRef.current = null;
  }, []);

  // ------------------------------------------------------------- conversation
  const respond = useCallback(
    async (rawText: string, spoken = false) => {
      // Secret memory-only unlock trigger for Virtual World when active agent is Hacker.
      // Intercepts before chat log, TTS, autocorrect, or any AI provider call.
      if (tryUnlockWorld(rawText, getActiveAgentId())) {
        setDraft('');
        setWorldUnlockedState(true);
        setAgentsSubTab('world');
        setSheet('agents');
        abortRef.current = null;
        return;
      }
      // Levenshtein transcript middleware: normalise STT typos / known entities
      // before instant commands, pending confirmation and intent parsing.
      const text = autocorrectTranscriptText(rawText).trim();
      if (!text) {
        abortRef.current = null;
        endTurn();
        return;
      }
      const reqKey = text.toLowerCase().replace(/\s+/g, ' ');
      const prevReq = lastRequestRef.current;
      const nowReq = Date.now();
      // Duplicate STT/button event for the same request: ignore without re-answering.
      if (prevReq.text === reqKey && nowReq - prevReq.at < 1500) {
        abortRef.current = null;
        return;
      }
      lastRequestRef.current = { text: reqKey, at: nowReq };
      const runId = ++runIdRef.current;
      const abort = new AbortController();
      abortRef.current = abort;
      const s = settingsRef.current;
      orbRef.current.effort = 'easy';
      orbRef.current.tools = 0;
      go('thinking');
      say({ role: 'user', text });
      if (LEARN_VOICE.test(text)) setTour(VOICE);

      const view = onPhone() ? cameraCommand(text, camRef.current) : null;
      if (view) {
        setVision(view !== 'off');
        if (view !== 'on' && view !== 'off') setCam(view);
        abortRef.current = null;
        return endTurn();
      }
      if (NEW_CHAT.test(text)) {
        historyRef.current = [];
        replyRef.current = '';
        localStorage.setItem(FRESH_KEY, String(Date.now() / 1000));
        say({ role: 'ultron', text: 'Fresh start.' });
        abortRef.current = null;
        return endTurn();
      }

      const allowBackend = userAskedBackendApi(text);
      const localReply = async (
        raw: string,
        keepPending: PendingAction | null = null,
        agentId?: AgentId | ThemeId,
        imageUrl?: string,
      ) => {
        const aname = jpRef.current.assistantName;
        const shown = cleanForSpeech(raw, s.creator, aname, allowBackend);
        // Render reply text and release UI immediately — never block chat on TTS/Railway audio.
        say({ role: 'ultron', text: shown, ...(imageUrl ? { imageUrl } : {}) });
        spokenRef.current = shown;
        replyRef.current = shown;
        awakeRef.current = Date.now() + FOLLOW_UP_MS;
        setAwakeUntil(awakeRef.current);
        abortRef.current = null;
        if (keepPending) setPendingBoth(keepPending);
        // Never read raw accessibility label dumps aloud; keep only short clean speech.
        const spoken = cleanSpokenReply(shown, 600);
        if (!spoken) {
          markSpoke();
          endTurn();
          return;
        }
        go('speaking');
        const speakPromise = onPhone()
          ? speakAsAgent(spoken, agentId ?? getActiveAgentId(), /[\u0900-\u097f]/.test(spoken) ? 'hi-IN' : s.lang).catch(() => undefined)
          : playBrowser(spoken, runId).catch(() => undefined);
        void speakPromise.finally(() => {
          if (runId !== runIdRef.current) return;
          markSpoke();
          awakeRef.current = Date.now() + FOLLOW_UP_MS;
          setAwakeUntil(awakeRef.current);
          endTurn();
        });
      };

      // Pending outbound confirmation (WhatsApp / Instagram DM / Instagram post)
      // plus strict "OK"-only gates for order finalization and bounded auto-tap.
      if (pendingActionRef.current) {
        const currentPending = pendingActionRef.current;
        const isStrictPending = currentPending === 'fulfillmentOrder' || currentPending === 'startRepeatTap';
        const gate = isStrictPending ? strictConfirmation(text) : null;
        const yn = isStrictPending ? (gate === 'ok' ? 'yes' : gate === 'no' ? 'no' : 'unknown') : yesNo(text, jpRef.current.assistantName);
        if (yn === 'unknown') {
          await localReply(
            isStrictPending
              ? 'Finalize karne ke liye sirf exact "OK" bolo, ya cancel ke liye "nahi" bolo.'
              : 'Haan ya nahi?',
            currentPending,
          );
          return;
        }
        setPendingBoth(null);
        if (yn === 'no') {
          if (currentPending === 'fulfillmentOrder') {
            setPendingFulfillment(null);
            await localReply('Theek hai, order/booking finalize nahi kiya.');
            return;
          }
          if (currentPending === 'startRepeatTap') {
            setPendingRepeatTap(null);
            await localReply('Theek hai, auto-tap start nahi kiya.');
            return;
          }
          if (currentPending === 'sendAntigravity') {
            consumePendingAntigravityPrompt();
            await localReply('Cancel. Prompt clipboard mein safe hai.');
            return;
          }
          const where = currentPending === 'sendWhatsApp' ? 'WhatsApp' : 'Instagram';
          await localReply(`Theek hai, nahi bheja. Draft ${where} me khula rakha hai.`);
          return;
        }
        try {
          if (currentPending === 'fulfillmentOrder') {
            const res = await finalizePendingFulfillment();
            await localReply(res.text);
          } else if (currentPending === 'startRepeatTap') {
            const res = await startPendingRepeatTap();
            await localReply(res.summary);
          } else if (currentPending === 'sendWhatsApp') {
            const sent = await UltronAutomation.whatsappSend();
            if (sent && (sent.sent === false || sent.cleared === false)) {
              await localReply('Send verify nahi hua — message box clear nahi hua, kripya manually check karein.');
              return;
            }
            await localReply('Bhej diya.');
          } else if (currentPending === 'sendInstagram') {
            await UltronAutomation.instagramSend();
            await localReply('Instagram par bhej diya.');
          } else if (currentPending === 'sendDelegation') {
            await UltronAutomation.pressSend();
            await localReply('Instruction bhej di Boss.');
          } else if (currentPending === 'sendAntigravity') {
            const p = getPendingAntigravityPrompt() || '';
            const res = await sendPromptToAntigravity(p, { approved: true });
            await localReply(res.text);
          } else if (currentPending === 'publishReel') {
            await UltronAutomation.tap({ text: 'Publish' })
              .catch(() => UltronAutomation.tap({ text: 'Share' }))
              .catch(() => UltronAutomation.tap({ text: 'Post' }));
            await localReply('Publish / Share tap kar diya.');
          } else {
            await UltronAutomation.tap({ text: 'Share' }).catch(() => UltronAutomation.tap({ text: 'Post' }));
            await localReply('Instagram share tap kar diya.');
          }
        } catch (e) {
          await localReply(`Send nahi hua: ${(e as Error)?.message || String(e)}`);
        }
        return;
      }

      // 0ms local instant greeting replies ("hi", "hello", "hey", "namaste", "kaise ho", "kya haal hai").
      // Intercepted before native offline bridge and cloud APIs for true instant response.
      const intent = parseCommand(text, { assistantName: jpRef.current.assistantName });
      if (intent.kind === 'greeting') {
        await localReply(instantGreetingReply(intent.text, loadExtendedPrefs().ownerTitle), null, getActiveAgentId());
        return;
      }

      // Offline Instant Command Router (native AccessibilityService): back/home/
      // reel/upar/send execute with zero LLM delay. handled=false -> Live Brain
      // (parallel race / Groq fast lane) via the intent/chat path.
      const offline = await UltronAutomation.offlineCommand?.({ text })?.catch(() => ({ handled: false as const }));
      if (offline?.handled) {
        abortRef.current = null;
        if ('ok' in offline && offline.ok === false) {
          await localReply(('reason' in offline && offline.reason) || 'Action nahi ho paya — kripya screen check karein.');
        } else {
          await localReply('Ho gaya.');
        }
        return;
      }

      // Real phone actions (Instagram, WhatsApp, music, camera, routines, pipeline,
      // YouTube, notifications, themes, maths, time, files, notes…) run BEFORE LLM chat.
      // Explicit WhatsApp send commands: type in the verified chat entry box
      // (:id/entry first, visible EditText fallback) and auto-send 500ms later.
      if (intent.kind === 'whatsapp' && intent.to && intent.message && intent.send) {
        try {
          const res = await UltronAutomation.whatsappCompose({
            to: intent.to,
            message: intent.message,
            autoSend: true,
          });
          const msg = res && res.sent === false
            ? 'Message type ho gaya, par send verify nahi hua — WhatsApp me check karein.'
            : 'Bhej diya.';
          const curAgent = getAgent(getActiveAgentId());
          void UltronAutomation.updateOverlay({
            title: curAgent.id === 'jarvis' ? jpRef.current.assistantName : curAgent.name,
            line: msg.slice(0, 160),
            color: curAgent.id === 'jarvis' ? getTheme(loadJarvisSettings().theme).accent : curAgent.accent,
            visible: true,
          }).catch(() => undefined);
          await localReply(msg, null, curAgent.id);
        } catch (e) {
          await localReply(`WhatsApp message nahi bhej paya: ${(e as Error)?.message || String(e)}`);
        }
        return;
      }
      if (intent.kind !== 'chat') {
        try {
          const reply = await runIntent(intent, {
            onCameraAsk: () => setVision(true),
          });
          setJp(loadJarvisSettings());
          const curAgent = getAgent(getActiveAgentId());
          setActiveAgent(curAgent);
          if (reply.openCamera) setVision(true);
          if (reply.pending) setPendingBoth(reply.pending);
          void UltronAutomation.updateOverlay({
            title: curAgent.id === 'jarvis' ? jpRef.current.assistantName : curAgent.name,
            line: reply.text.slice(0, 160),
            color: curAgent.id === 'jarvis' ? getTheme(loadJarvisSettings().theme).accent : curAgent.accent,
            visible: true,
          }).catch(() => undefined);
          await localReply(reply.text, reply.pending ?? null, reply.agent ?? curAgent.id, reply.imageUrl);
        } catch (e) {
          await localReply(`Ye nahi ho paya: ${(e as Error)?.message || String(e)}`);
        }
        return;
      }

      // Ground follow-ups about the latest contact/tool action locally so LLM never hallucinates.
      const groundedFollowUp = answerGroundedToolFollowUp(text);
      if (groundedFollowUp) {
        await localReply(groundedFollowUp, null, getActiveAgentId());
        return;
      }

      // The last reply was cut off by this question: keep what it said, so the model
      // knows that turn happened (otherwise it redoes old requests).
      const h = historyRef.current;
      if (h.length && h[h.length - 1].role === 'user')
        h.push({ role: 'assistant', content: `${replyRef.current} (cut off: the user spoke again)`.trim() });
      replyRef.current = '';
      historyRef.current.push({ role: 'user', content: text });
      // Inject active agent persona + permanent pinned memory + 13-turn rolling window + adaptive memory + core memory.
      const activeId = getActiveAgentId();
      const aname = jpRef.current.assistantName;
      const agentDef = getAgent(activeId);
      const agentPersona = buildAgentSystemPrompt(activeId, aname);
      // Context lookups are helpful but must never delay the model request:
      // cap them at 350ms and continue with whatever is ready.
      const fastCtx = <T,>(p: Promise<T>, fallback: T, ms = 350): Promise<T> =>
        Promise.race([
          p.catch(() => fallback),
          new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
        ]);
      const [agentMem, coreMem, permMem, shortCtx] = await Promise.all([
        fastCtx(agentMemoryContext(activeId, text, 650), ''),
        fastCtx(memoryContext(text, 550), ''),
        fastCtx(permanentMemoryContext(text, 750), ''),
        fastCtx(formatContextWindow(1400), ''),
      ]);
      const sysContent = [
        systemPrompt(s, false, aname),
        agentPersona,
        permMem,
        shortCtx,
        agentMem ? `[${activeId.toUpperCase()} ADAPTIVE MEMORY]\n${agentMem}` : '',
        coreMem ? `[SHARED CORE MEMORY]\n${coreMem}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      const persona = [
        { role: 'user', content: 'Who are you?' },
        {
          role: 'assistant',
          content:
            activeId === 'jarvis'
              ? `Main ${aname} hoon, aapka personal hands-free Android assistant.`
              : `Main ${agentDef.name} hoon (${aname} system), aapka personal Android assistant.`,
        },
      ];
      const messages = [{ role: 'system', content: sysContent }, ...persona, ...historyRef.current.slice(-HISTORY_LIMIT)];

      // Sentences are voiced cleanly with prefetching and merged short phrases
      // so replies start fast with minimal gap between sentences.
      let playing: Promise<void> = Promise.resolve();
      let queuedCount = 0;
      let playedAnyPhone = false;
      // Phone away from the PC: no PC voice, so Android's own (playBrowser -> native).
      const engine = isSynced() ? s.engine : 'browser';
      const activeVelvetId = onPhone() ? getVelvetVoiceForAgent(activeId) : null;
      const speak = (sentence: string) => {
        const clean = cleanForSpeech(sentence, s.creator, aname, allowBackend);
        if (!/[a-z0-9\u0900-\u097f]/i.test(clean)) return; // Hindi-only sentences are speech too
        const isFirst = queuedCount === 0;
        queuedCount += 1;
        const audio =
          engine === 'kokoro'
            ? synthesizeSpeech(clean, { voiceId: s.kokoroVoice, speed: s.rate, signal: abort.signal }).catch(() => null)
            : engine === 'ultron'
              ? ultronSpeech(clean, abort.signal).catch(() => null)
              : null;
        // Prefetch VelvetVoice audio while the previous sentence plays to eliminate dead air.
        const velvetPrefetch: Promise<VelvetSpeakResult | null> | null =
          activeVelvetId && clean.length <= 320 && !isVelvetCircuitOpen() && !isVelvetVoiceMissingCached(activeVelvetId)
            ? velvetSpeak(clean, activeVelvetId).catch(() => null)
            : null;
        playing = playing.then(async () => {
          queuedCount = Math.max(0, queuedCount - 1);
          if (runId !== runIdRef.current) return;
          const blob = await audio;
          if (runId !== runIdRef.current) return;
          if (phaseRef.current !== 'speaking') go('speaking');
          if (onPhone()) {
            const skipPreStop = !isFirst && playedAnyPhone;
            playedAnyPhone = true;
            await speakAsAgent(clean, activeId, /[\u0900-\u097f]/.test(clean) ? 'hi-IN' : s.lang, {
              skipPreStop,
              keepMicMuted: queuedCount > 0,
              ...(velvetPrefetch ? { prefetchedVelvet: velvetPrefetch } : {}),
            }).catch(() => undefined);
          } else if (engine !== 'browser' && blob) {
            await playKokoro(blob, runId);
          } else {
            await playBrowser(clean, runId);
          }
        });
      };

      // Camera frame is used only when the user explicitly has Camera Vision open.
      // Normal chat never waits on camera or captures the screen.
      let image = (visionRef.current && visionFrame.grab()) || null;
      for (let i = 0; i < 6 && !image && onPhone() && visionRef.current; i++) {
        await new Promise((r) => setTimeout(r, 120));
        if (runId !== runIdRef.current) return;
        image = visionFrame.grab();
      }
      const body = { model: s.model, messages, temperature: 0.6, max_tokens: s.replyStyle === 'short' ? 300 : 900 };
      const routes: Array<[string, object, HeadersInit]> = !isSynced()
        ? [] // the phone's own brains answer below
        : onPhone()
          ? [[`${hub()}/v1/chat/completions`, { ...body, model: LOCAL_MODEL }, authHeaders()]] // /omni is the PC's dev proxy only
          : s.model === LOCAL_MODEL
          ? [['/v1/chat/completions', body, authHeaders()]]
          : [
              // reasoning_effort none skips silent thinking tokens for faster first-word latency.
              ['/omni/v1/chat/completions', { ...body, model: import.meta.env.VITE_ULTRON_CLOUD_MODEL || 'ultron-free', reasoning_effort: 'none' }, {}],
              // ponytail: local fallback only if the cloud fails before the first token.
              ['/v1/chat/completions', { ...body, model: LOCAL_MODEL }, authHeaders()],
            ];

      // Resolve phone-side Gemma readiness in the background: cloud streaming and
      // the reply bubble must never wait on a native bridge round-trip first.
      const gemmaReadyP: Promise<boolean> = isSynced()
        ? Promise.resolve(false)
        : gemmaState()
            .then((g) => g.state === 'ready')
            .catch(() => false);
      const brainExtra = { temperature: body.temperature, max_tokens: body.max_tokens };
      const cloudAlone = isSynced() ? [] : phoneRoutes(loadLink(), pcKeys(), messages, image, false, brainExtra);
      if (!isSynced() && !cloudAlone.length) {
        // No cloud key on the phone: only on-device Gemma can answer, so wait for it.
        const gemmaReady = await gemmaReadyP;
        if (runId !== runIdRef.current) return;
        if (!gemmaReady) {
          historyRef.current.pop();
          say({ role: 'system', text: 'Pehle free AI API key add karo (OpenRouter, NVIDIA ya Google Gemini).' });
          setSetup('start');
          abortRef.current = null;
          return resume();
        }
      }

      let full = '';
      let pending = '';
      let firstSpoken = false;
      const looksLikeRawJson = (t: string) => {
        const tr = t.trimStart();
        return tr.startsWith('{') || tr.startsWith('```') || /"action"\s*:/.test(t);
      };
      say({ role: 'ultron', text: '' });
      // Show and voice text as it arrives, starting on the first clause/sentence
      // (~1s time-to-first-audio) while NEVER speaking raw tool-action JSON.
      const feed = (delta: string) => {
        full += delta;
        pending += delta;
        if (looksLikeRawJson(full)) {
          const stripped = cleanForSpeech(full, s.creator, aname, allowBackend);
          if (!stripped) return; // hold back until non-JSON prose or post-stream tool execution
          spokenRef.current = stripped;
          replyRef.current = stripped;
          setLog((l) => [...l.slice(0, -1), { role: 'ultron', text: stripped }]);
          return;
        }
        const shown = cleanForSpeech(full, s.creator, aname, allowBackend);
        spokenRef.current = shown;
        replyRef.current = shown;
        setLog((l) => [...l.slice(0, -1), { role: 'ultron', text: shown }]);
        // Merge short phrases (e.g. "Hello, haan.") with the next phrase so TTS
        // sends one continuous utterance instead of pausing between tiny chunks.
        const MIN_STREAM_CHUNK_CHARS = 48;
        let m: RegExpMatchArray | null;
        while (pending.trim().length >= MIN_STREAM_CHUNK_CHARS && (m = pending.match(/^([\s\S]*?[.!?…।])(?:\s+|$)/))) {
          if (m[1].trim().length >= 2) {
            if (m[1].trim().length < 24) {
              const nextMatch = pending.slice(m[0].length).match(/^([\s\S]*?[.!?…।])(?:\s+|$)/);
              if (nextMatch) {
                const merged = pending.slice(0, m[0].length + nextMatch[0].length);
                speak(merged);
                firstSpoken = true;
                pending = pending.slice(merged.length);
                continue;
              }
              break;
            }
            speak(m[1]);
            firstSpoken = true;
            pending = pending.slice(m[0].length);
          } else {
            break;
          }
        }
        // Long opener without sentence punctuation: split cleanly on a clause boundary.
        if (!firstSpoken && pending.trim().length >= 72) {
          const cm = pending.match(/^([\s\S]{40,}?[,;:—\n])\s+/);
          if (cm) {
            speak(cm[1]);
            firstSpoken = true;
            pending = pending.slice(cm[0].length);
          }
        }
      };
      // The brain adds live data, Gmail, PC control, memory and reminders,
      // streamed so speech starts on the first sentence. If it fails before
      // answering, we fall back to plain streaming chat below.
      if (s.model !== LOCAL_MODEL && isSynced()) {
        try {
          const r = await fetch(hub() + '/v1/ultron/reply/stream', {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            // events: status frames (effort, tool use) for the orb, mixed into the text
            body: JSON.stringify({
              conversation_id: 'voice',
              spoken, // heard, not typed: answering a pending action needs a voice match
              messages,
              events: true,
              image: image || undefined,
            }),
            signal: abort.signal,
          });
          if (!r.ok || !r.body) throw new Error(`brain ${r.status}`);
          const reader = r.body.getReader();
          const dec = new TextDecoder();
          let partial = '';
          const onEvent = (ev: OrbEvent) => {
            if (runId !== runIdRef.current) return;
            const o = orbRef.current;
            if (ev.type === 'effort') o.effort = ev.level;
            else if (ev.type === 'tool') {
              o.tools = Math.max(0, o.tools + (ev.phase === 'start' ? 1 : -1));
              // Ultron is about to drive the PC: shrink the camera to a floating window.
              if (ev.phase === 'start' && visionRef.current && /^(browser_|desktop_|open_app|open_website)/.test(ev.name))
                visionMini.current?.();
            }
            else if (ev.type === 'error') orbBeat('errorAt');
          };
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const { text: chunk, events, rest } = splitStatusFrames(partial + dec.decode(value, { stream: true }));
            partial = rest;
            events.forEach(onEvent);
            if (chunk) feed(chunk);
          }
        } catch {
          if (runId !== runIdRef.current) return;
        } finally {
          orbRef.current.tools = 0;
          pollRef.current?.(); // "vision mode" and similar commands show at once
        }
      }
      for (const [url, req, headers] of full ? [] : routes) {
        try {
          for await (const { delta } of streamTokens(url, req, abort.signal, headers)) feed(delta);
          break;
        } catch (e) {
          if (runId !== runIdRef.current) return;
          if (full) break; // never splice a reply from two models
          // Insert the notice above the (still empty) reply line that deltas fill.
          const note: Line = { role: 'system', text: `Cloud unavailable, using local model (${(e as Error).message}).` };
          setLog((l) => [...l.slice(0, -1), note, l[l.length - 1]]);
        }
      }
      // Phone without the PC: race the top 2–3 healthy cloud providers in parallel
      // (fastest-wins, aborting slower losers, 5s per-provider / 8s total turn cap).
      // Cooled-down dead keys (401/402/429/503) are skipped in 0ms.
      const alone = isSynced()
        ? []
        : phoneRoutes(loadLink(), pcKeys(), messages, image, await gemmaReadyP, brainExtra);
      if (runId !== runIdRef.current) return;
      const reasons: string[] = [];
      if (alone.length) {
        for await (const delta of raceAnswers(alone, messages, image, abort.signal, {
          buildMessages: (route) =>
            route.name === 'Gemma'
              ? [{ role: 'system', content: `${systemPrompt(s, true, jpRef.current.assistantName)}\n\n${agentPersona}` }, ...historyRef.current.slice(-HISTORY_LIMIT)]
              : messages,
          onRouteSelected: (route) => setLocal(route.name === 'Gemma'),
          onFailure: (route, e) => reasons.push(why(route.name, e)),
        })) {
          if (runId !== runIdRef.current) return;
          feed(delta);
        }
      }
      if (image && reasons.length && !loadLink().google) reasons.push('A free Google key helps with photos: Settings, Set up Ultron’s brain.');
      if (alone.length && !full)
        setLog((l) => [...l.slice(0, -1), { role: 'system', text: [...new Set(reasons)].join(' ') }, l[l.length - 1]]);
      if (!full && runId === runIdRef.current) {
        // An empty answer means the server heard Ultron's own voice (from this or the
        // desktop app) and dropped it: take the misheard line back out, quietly.
        // (Real failures never come back empty: they say sorry or use the local model.)
        historyRef.current.pop();
        if (!isSynced()) setLog((l) => l.slice(0, -1)); // standalone: keep the note saying why
        else setLog((l) => [...l.slice(0, -2), { role: 'system', text: `Ignored “${text}” (my own voice).` }]);
      }
      if (!looksLikeRawJson(full)) {
        // Speak trailing remainder as one call (speakAsAgent handles chunking + prefetch internally).
        const tail = pending.trim();
        if (tail) speak(tail);
      }
      // Never block text reply completion on Railway VelvetVoice synthesis/playback.

      // If an AI chat reply emitted a structured tool action JSON, execute it silently
      // and replace any empty placeholder bubble with the clean human confirmation.
      const toolAction = full ? extractStructuredAction(full) : null;
      let actionReplyText = '';
      if (toolAction && runId === runIdRef.current) {
        try {
          if (toolAction.action === 'open_app') {
            const sysTarget = resolveSettingsAlias(toolAction.app);
            const r = sysTarget
              ? await runIntent({ kind: 'openSystemSettings', what: sysTarget as Exclude<SystemSettingsTarget, 'appInfo'> })
              : await runIntent({ kind: 'openApp', app: toolAction.app as TargetApp });
            actionReplyText = r.text;
          } else if (toolAction.action === 'message') {
            const r = await runIntent({ kind: toolAction.app, to: toolAction.to, message: toolAction.message, send: true });
            if (r?.pending) setPendingBoth(r.pending);
            actionReplyText = r.text;
          } else if (toolAction.action === 'play_music') {
            const r = await runIntent({ kind: 'music', query: toolAction.query });
            actionReplyText = r.text;
          } else if (toolAction.action === 'search') {
            const r = await runIntent({ kind: 'search', query: toolAction.query });
            actionReplyText = r.text;
          } else if (toolAction.action === 'camera_vision') {
            setVision(true);
            actionReplyText = 'Camera Vision khol raha hoon.';
          } else if (toolAction.action === 'screen_vision') {
            const r = await runIntent({ kind: 'screen', ask: toolAction.ask || text });
            actionReplyText = r.text;
          } else if (toolAction.action === 'check_update') {
            const r = await runIntent({ kind: 'checkUpdate' });
            actionReplyText = r.text;
          } else if (toolAction.action === 'repo_registry') {
            const r = await runIntent({ kind: 'repoRegistry', ...(toolAction.query ? { query: toolAction.query } : {}) });
            actionReplyText = r.text;
          }
        } catch (e) {
          actionReplyText = `Action fail hua: ${(e as Error)?.message || String(e)}`;
        }
        if (actionReplyText) {
          const cleanAct = cleanForSpeech(actionReplyText, s.creator, aname, allowBackend);
          spokenRef.current = cleanAct;
          replyRef.current = cleanAct;
          setLog((l) => [...l.slice(0, -1), { role: 'ultron', text: cleanAct }]);
          speak(cleanAct);
        }
      }

      if (runId !== runIdRef.current) return;
      if (full) orbBeat('doneAt');
      orbRef.current.effort = 'easy';
      // History goes back to the cloud, so store it without the creator's name or raw JSON.
      const cleanFull = actionReplyText
        ? cleanForSpeech(actionReplyText, s.creator, aname, allowBackend)
        : cleanForSpeech(full, s.creator, aname, allowBackend);
      if (cleanFull) historyRef.current.push({ role: 'assistant', content: cleanFull });
      if (full && cleanFull) {
        pushContextTurn('user', text);
        pushContextTurn('assistant', cleanFull, activeId);
        void rememberTurn(text, cleanFull).catch(() => undefined);
        void recordAgentTurn(activeId, text, cleanFull).catch(() => undefined);
      }
      if (full && cleanFull && !onPhone()) void logTurn(text, cleanFull);
      awakeRef.current = Date.now() + FOLLOW_UP_MS;
      setAwakeUntil(awakeRef.current);
      abortRef.current = null;
      // Wait for queued audio cleanup in the background so text replies never stall.
      void playing.finally(() => {
        if (onPhone() && playedAnyPhone && runId === runIdRef.current) {
          playedAnyPhone = false;
          void UltronAutomation.setJarvisSpeaking({ speaking: false }).catch(() => undefined);
        }
        if (runId !== runIdRef.current) return;
        markSpoke();
        endTurn();
      });
    },
    [endTurn, go, orbBeat, playBrowser, playKokoro, resume, say, setPendingBoth],
  );

  /** Speak a server event (fired reminder, morning brief) without asking the model. */
  const announce = useCallback(
    async (text: string) => {
      const runId = ++runIdRef.current;
      const s = settingsRef.current;
      const shown = cleanForSpeech(text, s.creator, jpRef.current.assistantName);
      say({ role: 'ultron', text: shown });
      spokenRef.current = shown;
      go('speaking');
      const activeSpeaker = getActiveAgentId();
      // Speak only clean text — strip raw accessibility label dumps (e.g. "Radio Group All filter, 99+...").
      const spoken = cleanSpokenReply(shown, 600);
      for (const part of spoken ? chunkForSmoothSpeech(spoken, 250) : []) {
        if (runId !== runIdRef.current) return;
        if (onPhone()) {
          await speakAsAgent(part, activeSpeaker, /[\u0900-\u097f]/.test(part) ? 'hi-IN' : s.lang).catch(() => undefined);
        } else if (s.engine !== 'browser') {
          const blob = await (s.engine === 'ultron'
            ? ultronSpeech(part)
            : synthesizeSpeech(part, { voiceId: s.kokoroVoice, speed: s.rate })).catch(() => null);
          if (blob) await playKokoro(blob, runId);
          else await playBrowser(part, runId);
        } else await playBrowser(part, runId);
      }
      markSpoke();
      if (runId === runIdRef.current) endTurn();
    },
    [endTurn, go, playBrowser, playKokoro, say],
  );

  /** On-screen / typed yes or no for pending WhatsApp/Instagram sends or posts. */
  const confirmSend = useCallback(
    async (ok: boolean) => {
      const action = pendingActionRef.current;
      if (!action && !ok) return;
      setPendingBoth(null);
      if (!ok) {
        if (action === 'fulfillmentOrder') {
          setPendingFulfillment(null);
          void announce('Theek hai, order/booking finalize nahi kiya.');
          return;
        }
        if (action === 'startRepeatTap') {
          setPendingRepeatTap(null);
          void announce('Theek hai, auto-tap start nahi kiya.');
          return;
        }
        if (action === 'sendAntigravity') {
          consumePendingAntigravityPrompt();
          void announce('Cancel. Prompt clipboard mein safe hai.');
          return;
        }
        const where = action === 'sendWhatsApp' ? 'WhatsApp' : 'Instagram';
        void announce(`Theek hai, nahi bheja. Draft ${where} me khula rakha hai.`);
        return;
      }
      try {
        if (action === 'fulfillmentOrder') {
          const res = await finalizePendingFulfillment();
          void announce(res.text);
        } else if (action === 'startRepeatTap') {
          const res = await startPendingRepeatTap();
          void announce(res.summary);
        } else if (action === 'sendAntigravity') {
          const p = getPendingAntigravityPrompt() || '';
          const res = await sendPromptToAntigravity(p, { approved: true });
          void announce(res.text);
        } else if (action === 'sendWhatsApp') {
          const sent = await UltronAutomation.whatsappSend();
          if (sent && (sent.sent === false || sent.cleared === false)) {
            void announce('Send verify nahi hua — message box clear nahi hua, kripya manually check karein.');
            return;
          }
          void announce('Bhej diya.');
        } else if (action === 'sendInstagram') {
          await UltronAutomation.instagramSend();
          void announce('Instagram par bhej diya.');
        } else if (action === 'publishReel') {
          await UltronAutomation.tap({ text: 'Publish' })
            .catch(() => UltronAutomation.tap({ text: 'Share' }))
            .catch(() => UltronAutomation.tap({ text: 'Post' }));
          void announce('Publish / Share tap kar diya.');
        } else {
          await UltronAutomation.tap({ text: 'Share' }).catch(() => UltronAutomation.tap({ text: 'Post' }));
          void announce('Instagram share tap kar diya.');
        }
      } catch (e) {
        void announce(`Send nahi hua: ${(e as Error)?.message || String(e)}`);
      }
    },
    [announce, setPendingBoth],
  );

  // Reminders and the morning brief (desktop companion polling skipped on mobile).
  useEffect(() => {
    if (onPhone()) return;
    const tick = () => {
      // While the setup records your voice the desktop app must not answer it either.
      const listening = streamRef.current || tourRef.current !== null ? 1 : 0;
      fetch(`${hub()}/v1/ultron/events?client=hud&listening=${listening}`, { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!onPhone() && (d?.look === 'humanoid' || d?.look === 'orb')) setLookState(d.look);
          setPilot(d?.pilot_on ? d.pilot_status || 'ready' : '');
          // "learn my voice" said to the desktop app: open the voice setup here
          const at = d?.voice_setup_at ?? 0;
          if (voiceSetupSeen.current >= 0 && at > voiceSetupSeen.current) setTour(VOICE);
          voiceSetupSeen.current = at;
          // "vision mode" / "exit vision mode", said here or to the desktop app
          const va = d?.vision_at ?? 0;
          // (the PC never opens the phone's camera: the phone hears its own commands)
          if (!onPhone() && visionSeen.current >= 0 && va > visionSeen.current) setVision(!!d?.vision_on);
          visionSeen.current = va;
          for (const ev of d?.events ?? []) {
            if (phaseRef.current === 'idle' || phaseRef.current === 'listening') void announce(ev.text);
            else say({ role: 'system', text: ev.text });
          }
        })
        .catch(() => undefined);
    };
    pollRef.current = tick;
    tick(); // at once, so the saved look (orb or humanoid) shows on open
    const id = setInterval(tick, 4000);
    return () => clearInterval(id);
  }, [announce, say]);

  /** Shared by both ears: filter noise, apply the wake word, then answer. */
  const handleHeard = useCallback(
    async (raw: string) => {
      let said = raw.trim();
      console.info('[ultron] heard:', JSON.stringify(said));
      // Always listening: speaking over Ultron interrupts it (echo of its own
      // voice was already filtered out by the recognizer).
      if (phaseRef.current === 'thinking' || phaseRef.current === 'speaking') {
        if (!settingsRef.current.bargeIn) return;
        // Only you stop it: a stop word, or words that are mostly not its own.
        if (!STOP_WORDS.test(said) && !isBargeIn(said, spokenRef.current)) return;
        interrupt();
      }
      // "stop" / "wait" just silences Ultron (already done above); no reply.
      if (STOP_WORDS.test(said)) return resume();
      // Silently ignore non-wake speech & noise — zero spam bubbles, zero AI call, zero TTS.
      const silentResume = () => {
        resume();
      };
      if (said.length < 2 || /^(thank you\.?|you\.?|bye\.?|\.+)$/i.test(said)) return silentResume();
      const aname = jpRef.current.assistantName;
      if (jpRef.current.wakeWord) {
        const split = splitWake(said, aname);
        const awake = Date.now() < awakeRef.current;
        if (!awake && !split.matched) {
          return silentResume();
        }
        if (!awake) orbBeat('wakeAt');
        if (split.matched && !split.command) {
          // Bare wake word ("Hey Jarvis" / "Hello Jarvis" / "हे जार्विस"):
          // reply immediately with "Haan bolo, Boss" and open an 8s command window.
          const owner = loadExtendedPrefs().ownerTitle || 'Boss';
          const ack = `Haan bolo, ${owner}`;
          awakeRef.current = Date.now() + 8000;
          setAwakeUntil(awakeRef.current);
          go('speaking');
          if (onPhone()) {
            await speakAsAgent(ack, getActiveAgentId(), jpRef.current.ttsLang).catch(() => undefined);
          } else {
            await playBrowser(ack, runIdRef.current);
          }
          resume();
          return;
        }
        if (split.matched) {
          said = split.command;
          awakeRef.current = 0;
          setAwakeUntil(0);
        } else {
          // Real command inside the 8s active window — consume window afterward.
          awakeRef.current = 0;
          setAwakeUntil(0);
        }
      }
      await respond(said, true);
    },
    [interrupt, orbBeat, playBrowser, go, respond, resume],
  );
  heardRef.current = (said) => void handleHeard(said);
  bargeRef.current = () => {
    interrupt();
    resume();
  };

  const finishUtterance = useCallback(async () => {
    go('thinking');
    const blob = await stopRecorder();
    console.info('[ultron] utterance recorded:', blob?.size ?? 0, 'bytes');
    if (!blob || blob.size < 2000) return resume();
    try {
      // Only the owner's voice gets answered here too (a no-op until a voice is learned).
      const [{ text }, owner] = await Promise.all([transcribeAudio(blob, 'utterance.webm'), isOwnerBlob(blob)]);
      const said = (text || '').trim();
      if (said && !owner.owner && !STOP_WORDS.test(said)) {
        say({ role: 'system', text: ignoredNote(said, owner) });
        return resume();
      }
      await handleHeard(text || '');
    } catch (e) {
      orbBeat('errorAt');
      say({ role: 'system', text: `Didn't catch that: ${(e as Error).message}` });
      resume();
    }
  }, [go, handleHeard, orbBeat, resume, say, stopRecorder]);

  // ---------------------------------------------------------------- session
  const startMic = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const ctx = ctxRef.current ?? new AudioContext();
      ctxRef.current = ctx;
      await ctx.resume().catch(() => undefined); // created suspended in some browsers
      const mic = ctx.createAnalyser();
      mic.fftSize = 1024;
      const src = ctx.createMediaStreamSource(stream);
      src.connect(mic);
      // Keep the last 20 s of raw mic audio, so the voice check gets exactly the
      // sentence the browser ears heard. ponytail: ScriptProcessor is deprecated but
      // needs no extra worklet file; AudioWorklet if browsers ever drop it.
      const tap = ctx.createScriptProcessor(4096, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      const ring: Ring = {
        buf: new Float32Array(ctx.sampleRate * 20),
        pos: 0,
        rate: ctx.sampleRate,
        stop: () => (src.disconnect(), tap.disconnect()),
      };
      tap.onaudioprocess = (e) => {
        const x = e.inputBuffer.getChannelData(0);
        for (let i = 0; i < x.length; i++) ring.buf[(ring.pos + i) % ring.buf.length] = x[i];
        ring.pos += x.length;
      };
      src.connect(tap);
      tap.connect(mute);
      mute.connect(ctx.destination);
      pcmRef.current?.stop();
      pcmRef.current = ring;
      streamRef.current = stream;
      micAnalyserRef.current = mic;
      vadRef.current.floor = 0.01;
      if (phaseRef.current === 'idle') resume();
    } catch (e) {
      orbBeat('errorAt');
      say({ role: 'system', text: `Microphone unavailable: ${(e as Error).message}` });
    }
  }, [orbBeat, resume, say]);

  const stopMic = useCallback(() => {
    void stopRecorder();
    phoneEarsRef.current = false;
    void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    pcmRef.current?.stop();
    pcmRef.current = null;
    micAnalyserRef.current = null;
    if (phaseRef.current === 'listening') go('idle');
  }, [go, stopRecorder]);

  const shutdown = useCallback(() => {
    interrupt();
    stopMic();
    void ctxRef.current?.close();
    ctxRef.current = null;
    outAnalyserRef.current = null;
    go('idle');
  }, [go, interrupt, stopMic]);

  /** Core / Space: start listening, stop listening, or interrupt a reply. */
  const onCore = useCallback(() => {
    const p = phaseRef.current;
    if (p === 'thinking' || p === 'speaking') {
      interrupt();
      resume();
    } else if (onPhone()) {
      phoneEarsRef.current = !phoneEarsRef.current;
      if (!phoneEarsRef.current) {
        stopNative();
        void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
      } else {
        void UltronAutomation.setVoiceState?.({ state: 'LISTENING' })?.catch(() => undefined);
      }
      resume();
    } else if (streamRef.current) stopMic();
    else void startMic();
  }, [interrupt, resume, startMic, stopMic]);

  const ask = (t: string) => {
    const text = t.trim();
    if (!text) return;
    if (tryUnlockWorld(text, getActiveAgentId())) {
      setDraft('');
      setWorldUnlockedState(true);
      setAgentsSubTab('world');
      setSheet('agents');
      return;
    }
    const key = text.toLowerCase().replace(/\s+/g, ' ');
    const prev = lastRequestRef.current;
    if (prev.text === key && Date.now() - prev.at < 1500) return;
    interrupt();
    void stopRecorder();
    void respond(text);
  };
  const sendTyped = (e: React.FormEvent) => {
    e.preventDefault();
    const t = draft.trim();
    if (!t) return;
    setDraft('');
    ask(t);
  };
  const savePhoneLink = (l: PhoneLink) => {
    setPhoneLink(l);
    saveLink(l);
    void relink();
    triggerUpdateCheck();
  };
  // Gemma takes a while to load: start that now if it is the one that will answer.
  useEffect(() => {
    if (link !== 'standalone' || setup) return;
    const warm = () => void warmGemma(loadLink());
    warm();
    window.addEventListener('offline', warm);
    return () => window.removeEventListener('offline', warm);
  }, [link, setup]);
  useBack(onPhone() && (repoDialog || voiceDialog || vision || !!sheet || showSettings || scan || !!setup), () =>
    repoDialog ? setRepoDialog(false) : voiceDialog ? setVoiceDialog(false) : scan ? setScan(false) : setup === 'start' ? closeSetup() : setup ? setSetup('start') : showSettings ? setShowSettings(false) : sheet ? setSheet(null) : setVision(false),
  );

  // The Jarvis dashboard (or Agents / Routines tabs) can be opened from anywhere.
  useEffect(
    () =>
      onOpenJarvis((tab) => {
        setShowSettings(false);
        setScan(false);
        if (onPhone() && tab === 'agents') {
          setSheet('agents');
        } else if (onPhone() && tab === 'routines') {
          setSheet('routines');
        } else {
          setJarvisTab(tab);
          setSheet('jarvis');
        }
      }),
    [],
  );

  // Sync background continuous voice + floating orb status on phone.
  useEffect(() => {
    if (!onPhone()) return;
    const sync = () => {
      void Promise.all([
        UltronAutomation.jarvisStatus().catch(() => null),
        UltronAutomation.orbStatus().catch(() => null),
      ]).then(([j, o]) => {
        setBgRunning(!!(j?.running || o?.running));
        // Live sync with AccessibilityService.get() != null so the orb/toggle never lies.
        setAccessibilityLive(!!o?.accessibility);
      });
    };
    sync();
    const onResume = () => {
      sync();
      void voiceLoop.refresh().catch(() => undefined);
    };
    window.addEventListener('ultron:app-resume', onResume);
    document.addEventListener('visibilitychange', onResume);
    const onSleep = () => {
      setBgRunning(false);
      say({ role: 'system', text: 'Sleeping — orb tap ya wake word se dobara jagao.' });
    };
    window.addEventListener('ultron:voice-sleep', onSleep);
    const unbindWake = bindKeepScreenOnLifecycle(() => loadExtendedPrefs().keepScreenOn !== false);
    const stopSub = UltronAutomation.addListener('visualAgentStop', () => {
      cancelRiskyCountdown();
      stopVisualAgent();
      void UltronAutomation.cancelProQueue?.().catch(() => undefined);
      say({ role: 'system', text: 'Live action STOP button dabaya gaya — ruk gaya.' });
    });
    const id = window.setInterval(sync, 12000);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('ultron:app-resume', onResume);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('ultron:voice-sleep', onSleep);
      unbindWake();
      void stopSub.then((h) => h.remove()).catch(() => undefined);
    };
  }, [say]);

  // Scheduled daily routines (AlarmManager -> JS event / cold-start pending).
  useEffect(() => {
    if (!onPhone()) return;
    const fireCommand = (cmd: string) => {
      if (!cmd.trim()) return;
      say({ role: 'system', text: `Scheduled routine firing: ${cmd}` });
      void voiceLoop.runText(cmd);
    };
    const sub = JarvisRoutines.addListener('routineFire', (ev) => {
      if (ev.joinWarRoom) {
        setAgentsSubTab('meet');
        setAutoStartMeet('standup');
        setSheet('agents');
        return;
      }
      fireCommand(ev.command);
    });
    void JarvisRoutines.consumePending()
      .then(async (r) => {
        if (r?.joinWarRoom) {
          setAgentsSubTab('meet');
          setAutoStartMeet('standup');
          setSheet('agents');
          return;
        }
        if (!r?.routineId) return;
        const { routines } = await JarvisRoutines.list().catch(() => ({ routines: [] }));
        const found = routines.find((x) => x.id === r.routineId);
        if (found?.command) fireCommand(found.command);
      })
      .catch(() => undefined);
    const onJoinWarRoom = () => {
      setAgentsSubTab('meet');
      setAutoStartMeet('standup');
      setSheet('agents');
    };
    const onOpenWarRoomEv = (e: Event) => {
      const detail = (e as CustomEvent<WarRoomLaunchDetail>).detail;
      if (detail?.subTab === 'world' && !isWorldUnlocked()) return;
      setAgentsSubTab(
        detail?.subTab === 'board'
          ? 'board'
          : detail?.subTab === 'world'
            ? 'world'
            : detail?.subTab === 'pipeline'
              ? 'agents'
              : 'meet',
      );
      if (detail?.autoStart) setAutoStartMeet(detail.autoStart);
      setSheet('agents');
    };
    const onWinRoutine = async (e: Event) => {
      const detail = (e as CustomEvent<{ command?: string; routineId?: string }>).detail;
      if (detail?.command) {
        fireCommand(detail.command);
      } else if (detail?.routineId) {
        const { routines } = await JarvisRoutines.list().catch(() => ({ routines: [] }));
        const found = routines.find((x) => x.id === detail.routineId);
        if (found?.command) fireCommand(found.command);
      }
    };
    const onCamAsk = (e: Event) => {
      setVision(true);
      const askText = (e as CustomEvent<{ ask?: string }>).detail?.ask;
      if (askText) say({ role: 'system', text: `Camera Vision active: ${askText}` });
    };
    const onUnlock = () => {
      if (!shouldAutoRunMorningBriefing()) return;
      void buildMorningBriefing({ markDone: true })
        .then((res) => announce(res.text))
        .catch(() => undefined);
    };
    window.addEventListener('ultron:routine-run', onWinRoutine);
    window.addEventListener('ultron:camera-ask', onCamAsk);
    window.addEventListener('ultron:phone-unlock', onUnlock);
    window.addEventListener(JOIN_WAR_ROOM_EVENT, onJoinWarRoom);
    window.addEventListener(WAR_ROOM_OPEN_EVENT, onOpenWarRoomEv);
    return () => {
      void sub.then((h) => h.remove()).catch(() => undefined);
      window.removeEventListener('ultron:routine-run', onWinRoutine);
      window.removeEventListener('ultron:camera-ask', onCamAsk);
      window.removeEventListener('ultron:phone-unlock', onUnlock);
      window.removeEventListener(JOIN_WAR_ROOM_EVENT, onJoinWarRoom);
      window.removeEventListener(WAR_ROOM_OPEN_EVENT, onOpenWarRoomEv);
    };
  }, [announce, say]);
  // A tap on the floating orb brings the app forward and starts a one-shot listen.
  // The native flag is consumed once so the warm event and the cold-start check
  // never start two listens for the same tap.
  useEffect(() => {
    const maybeTalk = () => {
      void UltronAutomation.consumeOrbVoice()
        .then((r) => {
          if (!r.orbVoice) return;
          setJarvisTab('voice');
          setShowSettings(false);
          setScan(false);
          setSheet('jarvis');
          if (!voiceLoop.isRunning) void voiceLoop.pushToTalk();
        })
        .catch(() => undefined);
    };
    maybeTalk();
    return onOrbVoice(maybeTalk);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea, select');
      if (e.code === 'Space' && !typing) {
        e.preventDefault();
        onCore();
      } else if (e.key === 'Escape') {
        if (showSettings) setShowSettings(false);
        else if (actions) setActions(null);
        else {
          shutdown();
          navigate('/');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, navigate, onCore, showSettings, shutdown]);

  useEffect(() => () => shutdown(), [shutdown]);
  // The setup's sentences start with "Ultron": don't answer them.
  useEffect(() => {
    if (tour !== null) {
      interrupt();
      stopMic();
    }
  }, [tour, interrupt, stopMic]);

  // Hands-free mode: auto-start listening once per session (and after the tour closes),
  // without overriding an explicit manual mute/stop later in the same session.
  const autoListenAttemptedRef = useRef(false);
  const toggleHandsFree = (next: boolean) => {
    update({ autoListen: next });
    if (!next) {
      autoListenAttemptedRef.current = false;
      if (streamRef.current || phoneEarsRef.current) stopMic();
      return;
    }
    if (
      shouldAutoStartMic({
        autoListen: true,
        tourOpen: tour !== null,
        onPhone: onPhone(),
        alreadyAttempted: false,
        micActive: !!streamRef.current || phoneEarsRef.current,
      })
    ) {
      autoListenAttemptedRef.current = true;
      void startMic();
    }
  };
  useEffect(() => {
    if (!settings.autoListen) {
      autoListenAttemptedRef.current = false;
      return;
    }
    if (
      shouldAutoStartMic({
        autoListen: !!settings.autoListen,
        tourOpen: tour !== null,
        onPhone: onPhone(),
        alreadyAttempted: autoListenAttemptedRef.current,
        micActive: !!streamRef.current || phoneEarsRef.current,
      })
    ) {
      autoListenAttemptedRef.current = true;
      void startMic();
    }
  }, [settings.autoListen, tour, startMic]);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    if (typeof speechSynthesis === 'undefined') return () => clearInterval(id); // Android WebView
    const loadVoices = () => setVoices(speechSynthesis.getVoices());
    loadVoices();
    speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      clearInterval(id);
      speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, []);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [log]);

  // ------------------------------------------------------- VAD + spectrum loop
  useEffect(() => {
    const canvas = canvasRef.current;
    // In Blueprint Helmet mode the canvas isn't mounted (and Android uses native speech).
    if (!canvas) return;
    // The v3 neural orb needs WebGL2; without it (or if chosen in Settings) the classic web is drawn.
    const orb = settingsRef.current.orb === 'neural' ? NeuralOrb.create(canvas) : null;
    const g = orb ? null : canvas.getContext('2d');
    const buf = new Float32Array(1024);
    const mesh = orb ? null : makeMesh();
    const orbParams = new OrbParams();
    const orbDemo = new URLSearchParams(window.location.search).has('orbdemo'); // tour of every state
    let orbState: OrbState = 'idle';
    let orbSince = 0;
    let lastT = 0;
    let lastPhase = '';
    let raf = 0;
    const bargeInController = new VadBargeInController({
      speechThreshold: Math.max(0.035, THRESHOLDS[settingsRef.current.sensitivity - 1] ?? 0.018),
    });

    const rms = (a: AnalyserNode | null) => {
      if (!a) return 0;
      a.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      return Math.sqrt(s / buf.length);
    };

    const frame = (t: number) => {
      cancelAnimationFrame(raf); // the background ticker may call this too
      raf = requestAnimationFrame(frame);
      const p = phaseRef.current;
      const micLevel = rms(micAnalyserRef.current);

      // Isolated VAD/barge-in state machine: while SPEAKING the mic stays live
      // and a speech-energy frame immediately cuts the assistant speech stream.
      if (settingsRef.current.bargeIn) {
        if (p === 'speaking') {
          if (bargeInController.state === 'LISTENING') {
            bargeInController.startSpeaking(() => bargeRef.current());
          }
          if (bargeInController.state === 'SPEAKING') {
            bargeInController.feedEnergy(micLevel);
          }
        } else if (bargeInController.state !== 'LISTENING') {
          bargeInController.startListening();
        }
      } else if (bargeInController.state !== 'LISTENING') {
        bargeInController.startListening();
      }

      if (p === 'listening' && recorderRef.current) {
        const v = vadRef.current;
        const thr = Math.max(THRESHOLDS[settingsRef.current.sensitivity - 1] ?? 0.018, v.floor * 3);
        if (!v.speech) v.floor = v.floor * 0.98 + Math.min(micLevel, 0.05) * 0.02;
        if (micLevel > thr) {
          v.belowSince = 0;
          if (!v.aboveSince) v.aboveSince = t;
          if (!v.speech && t - v.aboveSince > ONSET_MS) {
            v.speech = true;
            v.speechStart = t;
          }
        } else {
          v.aboveSince = 0;
          if (!v.belowSince) v.belowSince = t;
        }
        if (v.speech && ((v.belowSince && t - v.belowSince > settingsRef.current.pauseMs) || t - v.speechStart > MAX_UTTERANCE_MS)) {
          void finishUtterance();
        } else if (!v.speech && t - v.recStart > IDLE_RECORDER_RESET_MS) {
          void stopRecorder().then(() => phaseRef.current === 'listening' && startRecorder());
        }
      }

      // Browser voices expose no audio stream, so animate a synthetic level.
      const speakingLevel = outAnalyserRef.current && sourceRef.current
        ? rms(outAnalyserRef.current) * 4
        : 0.35 + 0.25 * Math.sin(t / 90) * Math.sin(t / 233);
      const target = p === 'speaking' ? speakingLevel : p === 'listening' ? micLevel * 6 : 0;
      levelRef.current += (Math.min(target, 1) - levelRef.current) * 0.25;
      const lvl = levelRef.current;

      if (coveredRef.current || (onPhone() && t - lastT < 30)) return; // phones: 30 frames a second is plenty
      const dpr = Math.min(window.devicePixelRatio || 1, onPhone() ? 1.6 : 2);
      const size = canvas.clientWidth;
      if (canvas.width !== Math.round(size * dpr)) {
        canvas.width = canvas.height = Math.round(size * dpr);
      }

      if (orb && !orb.contextLost && lookRef.current !== 'humanoid') {
        const o = orbRef.current;
        const tour = orbDemo ? demoFrame(t / 1000) : null;
        const state = tour?.state ?? resolveOrbState({ phase: p, effort: o.effort, tools: o.tools, wakeAt: o.wakeAt, doneAt: o.doneAt, errorAt: o.errorAt, now: t });
        if (state !== orbState) {
          orbState = state;
          orbSince = t;
        }
        const dt = lastT ? (t - lastT) / 1000 : 0;
        lastT = t;
        orb.render({
          t: t / 1000,
          dt,
          params: orbParams.step(state, dt),
          stateAge: (t - orbSince) / 1000,
          amp: tour ? tour.amp : p === 'speaking' ? lvl : 0,
          listen: tour ? tour.listen : p === 'listening' ? lvl : 0,
          sinceWake: tour ? tour.sinceWake : (t - o.wakeAt) / 1000,
          sinceDone: tour ? tour.sinceDone : (t - o.doneAt) / 1000,
          accent: activeAgentRef.current.id === 'jarvis' ? getTheme(jpRef.current.theme).accent : activeAgentRef.current.accent,
        });
        return;
      }
      if (!g || !mesh) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      const c = size / 2;
      const col = activeAgentRef.current.id === 'jarvis' ? getTheme(jpRef.current.theme).accent : activeAgentRef.current.accent;

      // Ultron's mind: synapses fire on each change of state, with the voice, and nonstop while thinking
      if (p !== lastPhase) {
        fire(mesh, p === 'thinking' ? 14 : p === 'idle' ? 2 : 8, 6);
        lastPhase = p;
      }
      const rate = p === 'thinking' ? 0.45 : p === 'idle' ? 0.012 : 0.03 + lvl * 0.9;
      if (Math.random() < rate) fire(mesh, 1 + Math.floor(lvl * 3), 4);
      drawSphere(g, mesh, c, size * 0.26, t, lvl, col);
    };
    raf = requestAnimationFrame(frame);
    // Animation frames stop in a background tab, which would stop voice detection
    // too. A worker's timer keeps running there.
    const ticker = new Worker(new URL('../lib/ticker.worker.ts', import.meta.url), { type: 'module' });
    ticker.onmessage = () => {
      if (document.hidden) frame(performance.now());
    };
    return () => {
      ticker.terminate();
      cancelAnimationFrame(raf);
      orb?.dispose();
    };
  }, [finishUtterance, startRecorder, stopRecorder, settings.orb, look]);

  // ------------------------------------------------------------------- view
  const toggleWakeWord = useCallback(() => {
    const next = !jpRef.current.wakeWord;
    const updated = saveJarvisSettings({ wakeWord: next });
    jpRef.current = updated;
    setJp(updated);
    void voiceLoop.setWakeWord(next);
  }, []);

  const toggleBgService = useCallback(async () => {
    if (!onPhone() || bgBusyRef.current) return;
    bgBusyRef.current = true;
    try {
      const [j, o] = await Promise.all([
        UltronAutomation.jarvisStatus().catch(() => null),
        UltronAutomation.orbStatus().catch(() => null),
      ]);
      setAccessibilityLive(!!o?.accessibility);
      const liveRunning = !!(j?.running || o?.running);
      if (liveRunning) {
        await voiceLoop.stop().catch(() => undefined);
        await UltronAutomation.hideOrb().catch(() => undefined);
        setBgRunning(false);
        say({ role: 'system', text: 'Background voice & orb paused.' });
        return;
      }
      await voiceLoop.start(jpRef.current.wakeWord);
      await UltronAutomation.showOrb().catch(() => undefined);
      setBgRunning(true);
      const after = await UltronAutomation.orbStatus().catch(() => null);
      if (after) setAccessibilityLive(!!after.accessibility);
      say({
        role: 'system',
        text: after?.accessibility
          ? 'Continuous background voice + orb active across apps.'
          : 'Background voice + orb active, par Accessibility service OFF hai — live screen actions ke liye Settings me On karein.',
      });
    } catch (e) {
      say({ role: 'system', text: `Background mic/orb start failed: ${(e as Error)?.message || String(e)}` });
    } finally {
      bgBusyRef.current = false;
    }
  }, [say]);

  const onScreenVision = useCallback(async () => {
    say({ role: 'system', text: 'Scanning live screen…' });
    const activeId = getActiveAgentId();
    try {
      const shot = await captureScreen();
      const ans = await askAboutImage('Is screen par kya open hai? Short Hindi/Hinglish mein batao.', shot.image);
      const shown = cleanForSpeech(ans, settingsRef.current.creator, jpRef.current.assistantName);
      say({ role: 'ultron', text: shown });
      void speakAsAgent(shown, activeId, jpRef.current.ttsLang);
    } catch {
      const r = await readScreen().catch(() => null);
      if (r?.text) {
        const shown = `Screen text (${r.pkg}): ${r.text.slice(0, 400)}`;
        const spoken = cleanSpokenReply(shown, 500);
        if (spoken) {
          say({ role: 'ultron', text: shown });
          void speakAsAgent(spoken, activeId, jpRef.current.ttsLang);
        } else {
          // Raw accessibility label dump — never read it aloud.
          say({ role: 'system', text: 'Screen labels raw hain — saaf text nahi mila. Screen Vision try karein.' });
        }
      } else {
        say({ role: 'system', text: 'Screen Vision failed — Accessibility ya MediaProjection permission enable karo.' });
      }
    }
  }, [say]);

  const theme = getTheme(jp.theme);
  const isDilruba = activeAgent.id === 'dilruba';
  const accent = isDilruba ? '#ff5c9c' : activeAgent.id === 'jarvis' ? theme.accent : activeAgent.accent;
  const accent2 = isDilruba ? '#ff80b5' : theme.accent2;
  const bg = isDilruba ? '#0c030a' : theme.bg;
  const bg2 = isDilruba ? '#1b0716' : theme.bg2;
  const aname = jp.assistantName;
  const listening = (!!streamRef.current || phoneEarsRef.current) && phase !== 'idle';
  const statusText = {
    idle: 'Standby',
    listening:
      settings.wakeWord && now.getTime() >= awakeUntil
        ? `Listening for “${aname}”`
        : settings.wakeWord
          ? `Listening · follow-up ${Math.max(0, Math.ceil((awakeUntil - now.getTime()) / 1000))}s`
          : 'Listening',
    thinking: isDilruba ? 'Dilruba soch rahi hai...' : 'Processing',
    speaking: 'Speaking',
  }[phase];

  return (
    <div
      className={`jv ${onPhone() ? 'jv-phone' : ''} jv-${phase} jv-look-${look} jv-theme-${theme.id} jv-fx-${theme.effect} ${isDilruba ? 'jv-dilruba' : ''} ${vision && !onPhone() && visionFloat === 'none' ? 'jv-vision-full' : ''} ${vision && visionFloat === 'app' ? 'jv-vision-mini' : ''}`}
      data-theme={theme.id}
      style={
        {
          '--acc': accent,
          '--acc2': accent2,
          '--bg': bg,
          '--bg2': bg2,
        } as React.CSSProperties
      }
    >
      {vision && onPhone() && <PhoneVision cam={cam} onCam={setCam} onExit={() => setVision(false)} onAsk={ask} />}
      {vision && !onPhone() && (
        <VisionMode
          onExit={() => setVision(false)}
          onFloat={setVisionFloat}
          miniRef={visionMini}
          busy={phase === 'thinking' || phase === 'speaking'}
          onGesture={(g) => {
            if (g === 'stop') interrupt(); // open palm held while Ultron talks
            else void respond('What is this?'); // finger held up: ask about what's in view
          }}
        />
      )}
      {vision && !onPhone() && visionFloat === 'none' && (
        <div className="jv-captions" aria-live="polite">
          {[...log]
            .filter((l) => l.role !== 'system')
            .slice(-2)
            .map((l, i) => (
              <p key={i} className={`jv-cap jv-cap-${l.role}`}>
                {l.text || '···'}
              </p>
            ))}
        </div>
      )}
      {look === 'humanoid' && !isDilruba && (
        <div className="jv-humanoid" style={covered ? { display: 'none' } : undefined} aria-hidden>
          <iframe ref={humanoidRef} src={`${humanoidOrigin}/sentinel/index.html`} title="Ultron humanoid" tabIndex={-1}
            // its own opaque origin: code it loads from the CDN can never call Ultron's API
            sandbox="allow-scripts"
            // Android shows a blank white page until it has loaded
            style={{ visibility: 'hidden' }} onLoad={(e) => { e.currentTarget.style.visibility = 'visible'; }} />
        </div>
      )}
      <style>{CSS}</style>
      <div className="jv-grid" aria-hidden />
      {/* Credit on every launch */}
      <div className="jv-splash" aria-hidden>
        <div className="jv-brand">J.A.R.V.I.S.</div>
        <div className="jv-sub">MOBILE SYSTEMS ONLINE</div>
      </div>

      {onPhone() ? (
        <PhoneHud
          phase={phase}
          linked={cloudLinked}
          linkMode={cloudLinked ? 'cloud' : 'offline'}
          log={log}
          heard={heardLive}
          callMe={settings.callMe}
          look={look}
          vision={vision}
          draft={draft}
          sheet={sheet}
          assistantName={aname}
          theme={theme}
          listenMode={jp.listenMode}
          wakeWord={jp.wakeWord}
          onToggleWakeWord={toggleWakeWord}
          onQuickApp={(app) => {
            void UltronAutomation.startJarvis({ wakeWord: jpRef.current.wakeWord, assistantName: jpRef.current.assistantName }).catch(() => undefined);
            void UltronAutomation.showOrb().catch(() => undefined);
            setBgRunning(true);
            void UltronAutomation.extendFollowUp({ durationSec: 20 }).catch(() => undefined);
            void UltronAutomation.openApp({ app }).catch((e) => say({ role: 'system', text: `${app} open failed: ${String(e)}` }));
          }}
          lang={settings.lang}
          pendingAction={pendingAction}
          pendingWhatsApp={pendingAction === 'sendWhatsApp'}
          onConfirmSend={(ok) => void confirmSend(ok)}
          onSheet={setSheet}
          onLook={() => setLook(look === 'blueprint' ? 'orb' : look === 'orb' ? 'humanoid' : 'blueprint')}
          onVision={() => setVision((v) => !v)}
          onSettings={() => setShowSettings(true)}
          onCore={onCore}
          onDraft={setDraft}
          onAsk={ask}
          onPickImage={onPickAttachImage}
          onPickVideo={onPickAttachVideo}
          onPickAudio={onPickAttachAudio}
          orb={<canvas key={settings.orb} ref={canvasRef} className="jv-canvas" />}
          agents={
            <AgentsPipelineTab
              initialSubTab={agentsSubTab}
              autoStartMeet={autoStartMeet}
              onClearAutoStartMeet={() => setAutoStartMeet(null)}
              worldUnlocked={worldUnlocked}
              onLockWorld={() => {
                setWorldUnlocked(false);
                setWorldUnlockedState(false);
                setAgentsSubTab('agents');
                setSheet(null);
              }}
            />
          }
          routines={<RoutinesTab />}
          studio={<StudioPanel />}
          jarvis={<SuperAgent tab={jarvisTab} onTab={setJarvisTab} />}
        />
      ) : (
      <>
      <header className="jv-top">
        <div>
          <div className="jv-brand">U·L·T·R·O·N</div>
          <div className="jv-sub">
            {link === 'pc' ? 'Neural interface · online' : link === 'synced' ? 'Phone · linked to PC' : 'Phone · standalone'}
          </div>
          <a className="jv-credit" href={`https://${REPO}`} target="_blank" rel="noopener noreferrer">
            Open Ultron · {REPO}
          </a>
        </div>
        <div className="jv-top-right">
          <div className="jv-clock" aria-label="Current time">
            <span>{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            <small>{now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</small>
          </div>
          <button
            className={`jv-icon ${vision ? 'jv-icon-on' : ''}`}
            onClick={() => setVision((v) => !v)}
            aria-label={vision ? 'Exit vision mode' : 'Vision mode'}
            aria-pressed={vision}
            title="Vision mode: show Ultron anything through your webcam"
          >
            <Eye size={18} />
          </button>
          <button className="jv-icon" onClick={openActions} aria-label="Activity log" title="Everything Ultron did">
            <History size={18} />
          </button>
          <button className="jv-icon" onClick={() => setShowSettings(true)} aria-label="Settings">
            <Settings2 size={18} />
          </button>
          <button
            className="jv-icon"
            onClick={() => {
              shutdown();
              navigate('/');
            }}
            aria-label="Exit voice mode (Esc)"
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <main className="jv-stage">
        <RemoteStreamViewer />
        <aside className={`jv-panel jv-log ${folded.log ? 'jv-folded' : ''}`} aria-label="Transcript">
          <button className="jv-fold" onClick={() => fold('log')} aria-expanded={!folded.log}>
            <h2>Transcript</h2>
            {folded.log && <span className="jv-sum">{[...log].reverse().find((l) => l.role !== 'system' && l.text)?.text ?? 'No messages yet'}</span>}
            <ChevronDown className="jv-chev" size={16} aria-hidden />
          </button>
          <div className="jv-body" inert={folded.log}>
          <div ref={logRef} className="jv-log-body" aria-live="polite">
            {!log.some((l) => l.role !== 'system') && <p className="jv-hint">{transcriptStandbyHint(!!settings.autoListen, !!settings.wakeWord)}</p>}
            {log.map((l, i) => (l.role !== 'system' || isIgnoredNote(l.text)) && (
              <div key={i} className={`jv-line jv-${l.role}`}>
                <b>{l.role === 'user' ? 'You' : l.role === 'ultron' ? 'Ultron' : 'System'}</b>
                {l.imageUrl || l.location || l.remoteFrom
                  ? <ChatLineContent line={l} />
                  : (l.text || <span className="jv-dots" aria-label="thinking">···</span>)}
              </div>
            ))}
          </div>
          </div>
        </aside>

        <div className="jv-core-wrap">
          <button className="jv-core" onClick={onCore} aria-label={phase === 'idle' ? 'Start listening' : phase === 'listening' ? 'Stop listening' : 'Interrupt'}>
            <svg viewBox="0 0 400 400" className="jv-rings" aria-hidden>
              <g className="r1"><circle cx="200" cy="200" r="192" strokeWidth="9" strokeDasharray="1.4 5.3" opacity=".55" /></g>
              <g className="r1"><circle cx="200" cy="200" r="192" strokeWidth="16" strokeDasharray="2.5 98" /></g>
              <g className="r2"><circle cx="200" cy="200" r="172" strokeWidth="2.5" strokeDasharray="290 70" /></g>
              <g className="r3"><circle cx="200" cy="200" r="156" strokeWidth="7" strokeDasharray="38 13" opacity=".3" /></g>
              <g className="r4"><circle cx="200" cy="200" r="140" strokeWidth="1.5" strokeDasharray="210 230" /></g>
              <g className="r5"><circle cx="200" cy="200" r="124" strokeWidth="3" strokeDasharray="60 120" opacity=".8" /></g>
              <circle cx="200" cy="200" r="112" strokeWidth="1" opacity=".5" />
              <g className="jv-spin"><circle cx="200" cy="200" r="132" strokeWidth="4" strokeDasharray="90 740" /></g>
            </svg>
            {/* remounted when the orb style changes: a canvas keeps its first context type */}
            <canvas key={settings.orb} ref={canvasRef} className="jv-canvas" />
          </button>
          <div className="jv-status" role="status">
            <span className="jv-dot" />
            {statusText}
          </div>
          <div className="jv-mode-pills">
            {!onPhone() && (
              <button
                className={`jv-vis-pill ${settings.autoListen ? 'jv-on' : ''}`}
                onClick={() => toggleHandsFree(!settings.autoListen)}
                aria-pressed={!!settings.autoListen}
                title="Hands-free mode: start listening automatically without pressing Space."
              >
                <Mic size={16} aria-hidden /> {settings.autoListen ? 'Hands-free on' : 'Hands-free'}
              </button>
            )}
            <button
              className="jv-vis-pill"
              onClick={() => setRepoDialog(true)}
              title="GitHub Repo Registry — add a repo URL and secure GITHUB_TOKEN"
            >
              <GitBranch size={16} aria-hidden /> GitHub Repo Registry
            </button>
            <button
              className="jv-vis-pill"
              onClick={() => setVoiceDialog(true)}
              title="Upload / Clone Voice — clone any audio sample via the live Render velvetvoice-api and assign it to Jarvis or any of the 9 agents"
            >
              <Upload size={16} aria-hidden /> Upload / Clone Voice
            </button>
            <button className={`jv-vis-pill ${vision ? 'jv-on' : ''}`} onClick={() => setVision((v) => !v)} aria-pressed={vision}>
              <Eye size={16} aria-hidden /> {vision ? 'Exit vision' : 'Vision mode'}
            </button>
            {!onPhone() && (
              <button
                className={`jv-vis-pill ${pilot ? 'jv-on' : ''}`}
                onClick={togglePilot}
                aria-pressed={!!pilot}
                title="Pilot mode: tell Ultron what to do and it drives your mouse and keyboard. Esc twice stops it."
              >
                <Crosshair size={16} aria-hidden /> {pilot ? `Pilot · ${pilot.slice(0, 28)}` : 'Pilot mode'}
              </button>
            )}
          </div>
          <p className="jv-live" aria-live="polite">{heardLive && `“${heardLive}”`}</p>
        </div>

        <div className="jv-right">
        <aside className={`jv-panel jv-sys ${folded.sys ? 'jv-folded' : ''}`} aria-label="System status">
          <button className="jv-fold" onClick={() => fold('sys')} aria-expanded={!folded.sys}>
            <h2>System</h2>
            {folded.sys && stats && (
              <span className="jv-sum jv-sum-meters">
                <Meter mini label="CPU" pct={stats.cpu} />
                <Meter mini label="RAM" pct={(100 * stats.ram_used) / stats.ram_total} />
                {stats.gpu && <Meter mini label="GPU" pct={stats.gpu.util} />}
              </span>
            )}
            <ChevronDown className="jv-chev" size={16} aria-hidden />
          </button>
          <div className="jv-body" inert={folded.sys}>
          <div>
          {stats && (
            <div className="jv-meters">
              <Meter label="CPU" pct={stats.cpu} value={`${Math.round(stats.cpu)}%`} spark={cpuHist} />
              <Meter label="RAM" pct={(100 * stats.ram_used) / stats.ram_total} value={`${stats.ram_used} / ${stats.ram_total} GB`} />
              {stats.gpu && <Meter label="GPU" pct={stats.gpu.util} value={`${Math.round(stats.gpu.util)}%`} />}
              {stats.gpu && <Meter label="VRAM" pct={(100 * stats.gpu.vram_used) / stats.gpu.vram_total} value={`${stats.gpu.vram_used} / ${stats.gpu.vram_total} GB`} />}
            </div>
          )}
          {stats?.health && (
            <div className="jv-health">
              <Ring pct={stats.health.score} label="health" />
              <div className="jv-meters">
                {stats.health.items.map((i) => (
                  <div key={i.name} title={i.detail}><Meter label={i.name} pct={i.score} value={`${i.score}%`} warn="low" /></div>
                ))}
              </div>
            </div>
          )}
          <dl>
            <dt>Model</dt>
            <dd title={stats?.model}>{stats?.model ? stats.model.split('/').pop() : settings.model === 'ultron-free' ? 'Cloud · auto-fallback' : 'Local only'}</dd>
            {stats?.gpu && <><dt>Graphics</dt><dd>{stats.gpu.name}</dd></>}
            <dt>Speed</dt>
            <dd>{!stats ? 'connecting…' : stats.reply_ms ? `${(stats.reply_ms / 1000).toFixed(1)} s to first word` : 'no reply yet'}</dd>
            <dt>Ears</dt>
            <dd>{settings.ears === 'browser' ? `Browser · ${settings.lang}` : 'Whisper · local'}</dd>
            <dt>Voice</dt>
            <dd>{settings.engine === 'ultron' ? 'Ultron' : settings.engine === 'browser' ? pickBrowserVoice(settings.browserVoice)?.name.replace(/^Microsoft /, '') || 'Browser' : `Kokoro · ${settings.kokoroVoice}`}</dd>
            <dt>Uptime</dt>
            <dd>{stats ? uptime(stats.uptime_s) : 'connecting…'}</dd>
          </dl>
          </div>
          </div>
        </aside>

        <aside className={`jv-panel jv-now ${folded.now ? 'jv-folded' : ''}`} aria-label="What Ultron is doing" aria-live="polite">
          <button className="jv-fold" onClick={() => fold('now')} aria-expanded={!folded.now}>
            <h2>Now</h2>
            <span className="jv-sum"><span className={`jv-pulse jv-pulse-${phase}`} />{statusText}</span>
            <ChevronDown className="jv-chev" size={16} aria-hidden />
          </button>
          <div className="jv-body" inert={folded.now}>
          <div>
            {stats?.activity && <p className="jv-activity">{stats.activity}</p>}
            <ol className="jv-feed">
              {(stats?.actions ?? []).map((a) => (
                <li key={a.ts}>
                  <b>{a.tool.replace(/_/g, ' ')}</b>
                  <time>{ago(a.ts)}</time>
                  <span title={a.result}>{a.result.replace(/^UNTRUSTED DATA from ([^:]+):.*/s, '$1')}</span>
                </li>
              ))}
              {!stats?.actions?.length && <li className="jv-hint">Nothing yet. Ask me to do something.</li>}
            </ol>
          </div>
          </div>
        </aside>

        {stats?.test && (stats.test.state === 'running' || Date.now() / 1000 - (stats.test.end ?? 0) < 3600) && (
          <aside className={`jv-panel jv-test ${folded.test ? 'jv-folded' : ''}`} aria-label="Self test">
            <button className="jv-fold" onClick={() => fold('test')} aria-expanded={!folded.test}>
              <h2>Self test</h2>
              <span className={`jv-sum jv-test-${stats.test.state}`}>
                {stats.test.state === 'running' ? `${stats.test.done}${stats.test.total ? ` / ${stats.test.total}` : ''} · ${stats.test.section}` : `${stats.test.state} · ${stats.test.done} checks · ${Math.round(stats.test.took ?? 0)} s`}
              </span>
              <ChevronDown className="jv-chev" size={16} aria-hidden />
            </button>
            <div className="jv-body" inert={folded.test}>
            <div>
              <Meter
                warn="none"
                label={stats.test.state === 'running' ? `Running · ${stats.test.section}` : `Done · ${stats.test.state}`}
                pct={stats.test.state === 'running' ? (stats.test.total ? (100 * stats.test.done) / stats.test.total : 50) : 100}
                value={`${stats.test.done}${stats.test.total ? ` / ${stats.test.total}` : ''}`}
              />
              <ul className="jv-checks">
                {(stats.test.checks ?? []).map((c, i) => (
                  <li key={i} className={c.ok ? 'ok' : 'bad'} title={`${c.section}: ${c.name}`}>
                    <span aria-label={c.ok ? 'passed' : 'failed'}>{c.ok ? '✓' : '✗'}</span>{c.name}
                  </li>
                ))}
              </ul>
            </div>
            </div>
          </aside>
        )}

        {bounty.active && bounty.recent && (
          <aside className={`jv-panel jv-bounty ${folded.bounty ? 'jv-folded' : ''}`} aria-label="Bug bounty">
            <button className="jv-fold" onClick={() => fold('bounty')} aria-expanded={!folded.bounty}>
              <h2>Hunt · {bounty.active}</h2>
              {folded.bounty && <span className="jv-sum">{bounty.findings?.length ?? 0} findings</span>}
              <ChevronDown className="jv-chev" size={16} aria-hidden />
            </button>
            <div className="jv-body" inert={folded.bounty}>
            <div>
              <div className="jv-sev-row">
                {(['critical', 'high', 'medium', 'low', 'info'] as const)
                  .filter((sv) => bounty.counts?.[sv])
                  .map((sv) => (
                    <span key={sv} className={`jv-sev jv-sev-${sv}`}>{bounty.counts![sv]} {sv}</span>
                  ))}
                {!bounty.findings?.length && <span className="jv-hint">No findings yet</span>}
              </div>
              <ul className="jv-finds">
                {(bounty.findings ?? []).slice(0, 8).map((f, i) => (
                  <li key={i} className="jv-find">
                    <span className={`jv-sev-dot jv-sev-${f.severity}`} aria-label={f.severity} />
                    <span className="jv-find-title">{f.title}</span>
                    <span className="jv-find-target">{f.target}</span>
                  </li>
                ))}
              </ul>
            </div>
            </div>
          </aside>
        )}
        </div>
      </main>

      <form className="jv-bar" onSubmit={sendTyped}>
        <button type="button" className={`jv-mic ${listening ? 'on' : ''}`} onClick={onCore} aria-label={listening ? 'Stop listening' : 'Start listening'}>
          {phase === 'speaking' || phase === 'thinking' ? <Square size={18} /> : listening ? <Mic size={20} /> : <MicOff size={20} />}
        </button>
        <label className="sr-only" htmlFor="jv-input">Message Ultron</label>
        <input
          ref={voiceClipInputRef}
          type="file"
          accept=".wav,.mp3,.m4a,.mp4,.webm,.ogg,.oga,.opus,.flac,.aac,audio/*"
          style={{ display: 'none' }}
          onChange={(e) => void onPickVoiceClip(e)}
        />
        <button
          type="button"
          className="jv-icon"
          onClick={() => voiceClipInputRef.current?.click()}
          aria-label="Attach voice sample to clone"
          title="Attach audio (WAV / MP3 / M4A / WebM / OGG / FLAC), then say “Yeh voice Dilruba ko set karo”"
        >
          <Paperclip size={18} />
        </button>
        <input id="jv-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Type a command…" autoComplete="off" />
        <button type="submit" className="jv-icon" aria-label="Send" disabled={!draft.trim()}>
          <Send size={18} />
        </button>
      </form>
      </>
      )}

      {repoDialog && <GitHubRepoRegistryDialog onClose={() => setRepoDialog(false)} />}
      {voiceDialog && <VoiceCloneDialog onClose={() => setVoiceDialog(false)} />}

      {actions && (
        <div className="jv-scrim" onClick={() => setActions(null)}>
          <aside className="jv-drawer jv-actions" role="dialog" aria-label="Activity log" onClick={(e) => e.stopPropagation()}>
            <div className="jv-drawer-head">
              <h2>Activity</h2>
              <button className="jv-icon" onClick={() => setActions(null)} aria-label="Close activity log">
                <X size={18} />
              </button>
            </div>
            <p className="jv-hint">Every tool Ultron used, newest first. Secrets and codes are hidden.</p>
            {actions.length === 0 && <p className="jv-hint">Nothing yet.</p>}
            <ol>
              {actions.map((a, i) => (
                <li key={i}>
                  <div>
                    <b>{a.tool}</b>
                    <time>
                      {new Date(a.ts * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {a.channel}
                    </time>
                  </div>
                  {a.args !== '{}' && <code>{a.args}</code>}
                  <span>{a.result}</span>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      )}

      {tour !== null && <UltronTour key={tour} start={tour} onClose={closeTour} />}
      {setup && <PhoneSetup step={setup} onStep={setSetup} link={phoneLink} onSave={savePhoneLink} onScan={() => (setVision(false), setScan(true))} onClose={closeSetup} />}
      {onPhone() && <AutoUpdatePrompt />}
      {scan && (
        <PhoneScan
          onExit={() => setScan(false)}
          onLink={(l) => {
            setScan(false);
            savePhoneLink({ ...phoneLink, ...l, standalone: false });
            if (setup) closeSetup();
          }}
        />
      )}
      {showSettings && (
        <div className="jv-scrim" onClick={() => setShowSettings(false)}>
          <aside className="jv-drawer" role="dialog" aria-label="Ultron settings" onClick={(e) => e.stopPropagation()}>
            <div className="jv-drawer-head">
              <h2>Settings</h2>
              <button className="jv-icon" onClick={() => setShowSettings(false)} aria-label="Close settings">
                <X size={18} />
              </button>
            </div>

            {!onPhone() && (
              <PhoneLinkSettings link={phoneLink} linked={link === 'synced'} onChange={setPhoneLink} onSave={savePhoneLink} onScan={() => (setVision(false), setScan(true))}
                onSetup={() => setSetup('start')}
                onForget={() => (forgetPcKeys(), savePhoneLink({ ...phoneLink, address: '', key: '', standalone: true, paid: '' }))} />
            )}
            {onPhone() && (
              <button type="button" className="jv-reset jv-go" onClick={() => { setShowSettings(false); setSetup('start'); }}>
                Configure AI & Voice Keys
              </button>
            )}
            <MobileExtras compactMainOnly />
            <fieldset>
              <legend>Theme</legend>
              <div className="jv-swatches">
                {(Object.keys(ACCENTS) as Accent[]).map((k) => (
                  <button
                    key={k}
                    className={settings.accent === k ? 'on' : ''}
                    style={{ '--sw': ACCENTS[k].c } as React.CSSProperties}
                    onClick={() => update({ accent: k })}
                    aria-label={ACCENTS[k].label}
                    aria-pressed={settings.accent === k}
                  />
                ))}
              </div>
            </fieldset>

            <label>
              Look
              <select value={look} onChange={(e) => setLook(e.target.value as Look)}>
                <option value="blueprint">Blueprint Helmet (J.A.R.V.I.S. HUD)</option>
                <option value="orb">Orb</option>
                <option value="humanoid">Humanoid (Sentinel hologram, full screen)</option>
              </select>
            </label>

            <label>
              Core
              <select value={settings.orb} onChange={(e) => update({ orb: e.target.value as Settings['orb'] })}>
                <option value="neural">Neural orb (red dust cloud, reacts to every state)</option>
                <option value="classic">Classic web (lighter, no WebGL)</option>
              </select>
            </label>

            <label>
              Brain
              <select value={settings.model} onChange={(e) => update({ model: e.target.value as Settings['model'] })}>
                <option value="ultron-free">Cloud first (fast, free, auto-fallback)</option>
                <option value="qwen3.5:2b">Local only (private, slower)</option>
              </select>
            </label>

            {!onPhone() && (<>
            <label>
              Speech recognition
              <select value={settings.ears} onChange={(e) => update({ ears: e.target.value as Settings['ears'] })}>
                <option value="browser">Instant (browser, live captions; audio goes to Microsoft/Google)</option>
                <option value="whisper">Private (local Whisper, ~2–4 s slower)</option>
              </select>
            </label>
            </>)}

            <label>
              Language you speak
              <select value={settings.lang} onChange={(e) => update({ lang: e.target.value as Settings['lang'] })}>
                <option value="en-IN">English (India)</option>
                <option value="en-GB">English (UK)</option>
                <option value="en-US">English (US)</option>
                <option value="hi-IN">Hindi (Ultron replies in Hindi)</option>
                <option value="pt-BR">Português (Brasil)</option>
              </select>
            </label>

            <label>
              Voice engine
              <select value={settings.engine} onChange={(e) => update({ engine: e.target.value as Settings['engine'] })}>
                <option value="ultron">Ultron (deep, metallic)</option>
                <option value="browser">Instant (browser neural voices)</option>
                <option value="kokoro">Kokoro (local, ~3 s per sentence)</option>
              </select>
            </label>

            {settings.engine === 'browser' ? (
              <label>
                Voice
                <select value={settings.browserVoice} onChange={(e) => update({ browserVoice: e.target.value })}>
                  <option value="">Auto (best British voice)</option>
                  {voices
                    .filter((v) => /^en/i.test(v.lang))
                    .map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name.replace(/^Microsoft /, '')} · {v.lang}
                      </option>
                    ))}
                </select>
              </label>
            ) : (
              <label>
                Voice
                <select value={settings.kokoroVoice} onChange={(e) => update({ kokoroVoice: e.target.value })}>
                  {KOKORO_VOICES.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label>
              Speaking speed <output>{settings.rate.toFixed(2)}×</output>
              <input type="range" min="0.7" max="1.5" step="0.05" value={settings.rate} onChange={(e) => update({ rate: Number(e.target.value) })} />
            </label>

            <label>
              Replies
              <select value={settings.replyStyle} onChange={(e) => update({ replyStyle: e.target.value as Settings['replyStyle'] })}>
                <option value="short">Short and snappy</option>
                <option value="detailed">Detailed</option>
              </select>
            </label>

            <label>
              Ultron calls you
              <input value={settings.callMe} onChange={(e) => update({ callMe: e.target.value })} placeholder="sir" />
            </label>

            <label>
              Created by (stays on this PC)
              <input value={settings.creator} onChange={(e) => update({ creator: e.target.value })} placeholder="Your name" />
            </label>

            {!onPhone() && (<>
            <label>
              Pause before Ultron answers <output>{(settings.pauseMs / 1000).toFixed(1)} s</output>
              <input type="range" min="800" max="3000" step="100" value={settings.pauseMs} onChange={(e) => update({ pauseMs: Number(e.target.value) })} />
            </label>

            <label className="jv-check">
              <input type="checkbox" checked={settings.bargeIn} onChange={(e) => update({ bargeIn: e.target.checked })} />
              Interrupt Ultron by talking over it (best with headphones)
            </label>

            <label>
              Mic sensitivity <output>{['Noisy room', 'Low', 'Normal', 'High', 'Quiet room'][settings.sensitivity - 1]}</output>
              <input type="range" min="1" max="5" step="1" value={settings.sensitivity} onChange={(e) => update({ sensitivity: Number(e.target.value) })} />
            </label>
            </>)}

            <label className="jv-check">
              <input type="checkbox" checked={!!settings.autoListen} onChange={(e) => toggleHandsFree(e.target.checked)} />
              Hands-free (start listening automatically without pressing Space)
            </label>
            <label className="jv-check">
              <input type="checkbox" checked={settings.wakeWord} onChange={(e) => update({ wakeWord: e.target.checked })} />
              Say “Ultron” to start (follow-ups within 30 s don’t need it)
            </label>

            <details className="mx-details jv-adv-details" style={{ marginTop: 6 }}>
              <summary style={{ fontWeight: 600 }}>Advanced &amp; Developer</summary>
              <MobileAdvancedExtras
                onScreenVision={() => {
                  setShowSettings(false);
                  void onScreenVision();
                }}
                bgRunning={bgRunning}
                accessibilityLive={accessibilityLive}
                onToggleBgService={() => void toggleBgService()}
                brainMode={extPrefs.brainMode}
                onToggleBrainMode={() => {
                  const next = saveExtendedPrefs({ brainMode: extPrefs.brainMode === 'privacy' ? 'cloud' : 'privacy' });
                  setExtPrefs(next);
                  say({
                    role: 'system',
                    text: next.brainMode === 'privacy' ? 'LOCAL brain mode ON (on-device privacy).' : 'CLOUD brain mode ON.',
                  });
                }}
                autonomousEnabled={extPrefs.autonomousEnabled}
                onToggleAutonomous={() => {
                  const next = saveExtendedPrefs({ autonomousEnabled: !extPrefs.autonomousEnabled });
                  setExtPrefs(next);
                  say({ role: 'system', text: next.autonomousEnabled ? 'Autonomous Mode ON (Sentinel safety gate locked ON).' : 'Autonomous Mode OFF.' });
                }}
                keepScreenOn={extPrefs.keepScreenOn}
                onToggleKeepScreenOn={() => {
                  const nextVal = extPrefs.keepScreenOn === false;
                  const next = saveExtendedPrefs({ keepScreenOn: nextVal });
                  setExtPrefs(next);
                  void syncKeepScreenOn(nextVal);
                  say({ role: 'system', text: nextVal ? 'Keep Screen On: ON (foreground only).' : 'Keep Screen On: OFF (battery saver).' });
                }}
                onOpenMeet={() => {
                  setShowSettings(false);
                  setAgentsSubTab('meet');
                  setAutoStartMeet('standup');
                  setSheet('agents');
                }}
                onOpenNotes={() => {
                  setShowSettings(false);
                  setSheet('routines');
                }}
              />
              {!onPhone() && (<>
              <fieldset>
                <legend>Your voice</legend>
                <button className="jv-reset" onClick={() => (setShowSettings(false), setTour(VOICE))}>
                  Record my voice
                </button>
                <button
                  className="jv-reset"
                  onClick={() => {
                    // start fresh: delete the voiceprint, then record a new one
                    void fetch(hub() + '/v1/ultron/voice', { method: 'DELETE', headers: authHeaders() })
                      .catch(() => undefined)
                      .then(() => (setShowSettings(false), setTour(VOICE)));
                  }}
                >
                  Reset my voice and start fresh
                </button>
              </fieldset>
              <fieldset>
                <legend>Owner lock</legend>
                <label className="jv-check">
                  <input type="checkbox" checked={locked} onChange={(e) => toggleOwner(e.target.checked)} />
                  Lock this Ultron to me
                </label>
                <p className="jv-hint">
                  On, only this window can change or restart Ultron. A copied build has no key, so it
                  can’t claim to be yours. Off, Ultron runs open for anyone.
                </p>
              </fieldset>
              </>)}
              {!onPhone() && (
              <fieldset>
                <legend>Phone</legend>
                <button
                  className="jv-reset"
                  onClick={() =>
                    void fetch('/v1/ultron/phone', { method: 'POST', headers: authHeaders() })
                      .then((r) => r.json())
                      .then((d) => setPairing({ key: d.key, address: d.address }))
                  }
                >
                  Pair my phone
                </button>
                {pairing && (
                  <p className="jv-hint jv-pair">
                    {pairing.address && <><LinkQr address={pairing.address} pairKey={pairing.key} /><br />On the phone: Ultron, Settings, Scan the QR code. The phone also gets your AI keys (nothing else), so keep this code to yourself.<br /></>}
                    PC address: {pairing.address ?? 'install Tailscale, sign in, then press Pair again'}
                    <br />
                    Pairing key: <code>{pairing.key}</code>
                    <br />
                    Once, in a terminal on this PC: <code>tailscale serve --bg 8001</code>
                  </p>
                )}
                <button
                  className="jv-reset"
                  onClick={() => void fetch('/v1/ultron/phone', { method: 'DELETE', headers: authHeaders() }).then(() => setPairing(null))}
                >
                  Unpair all phones
                </button>
              </fieldset>
              )}
              <fieldset>
                <legend>Diagnostics</legend>
                <RecentTapsDiagnosticsCard />
              </fieldset>
              {!onPhone() && (
              <button className="jv-reset" onClick={() => (setShowSettings(false), setTour(0))}>
                Replay the setup tour
              </button>
              )}
              <button className="jv-reset" onClick={() => update(DEFAULTS)}>
                Reset to defaults
              </button>
            </details>
          </aside>
        </div>
      )}
    </div>
  );
}

/** A labelled glowing bar; `spark` draws a history line in it, `mini` is the folded chip. */
/** "45s", "12m 5s", "3h 20m" for the Uptime row. */
function uptime(s: number): string {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}

/** "12s ago", "4m ago" for the Now feed. */
function ago(ts: number): string {
  const s = Math.max(0, Date.now() / 1000 - ts);
  return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`;
}

/** A circular score gauge, for the system check's overall health. */
function Ring({ pct, label }: { pct: number; label: string }) {
  const c = 2 * Math.PI * 34;
  return (
    <div className={`jv-ring${pct < 60 ? ' jv-hot' : ''}`} role="img" aria-label={`${Math.round(pct)}% ${label}`}>
      <svg viewBox="0 0 80 80" aria-hidden>
        <circle cx="40" cy="40" r="34" className="bg" />
        <circle cx="40" cy="40" r="34" className="fg" strokeDasharray={`${(c * pct) / 100} ${c}`} />
      </svg>
      <b>{Math.round(pct)}<small>%</small></b><span>{label}</span>
    </div>
  );
}

function Meter({ label, pct, value, spark, mini, warn = 'high' }: { label: string; pct: number; value?: string; spark?: number[]; mini?: boolean; warn?: 'high' | 'low' | 'none' }) {
  const p = Math.max(0, Math.min(100, pct));
  // warn=high: a busy CPU is the worry; warn=low: a low health score is; none: progress
  const hot = (warn === 'high' && p > 85) || (warn === 'low' && p < 30) ? ' jv-hot' : '';
  const v = { '--v': `${p}%` } as React.CSSProperties;
  if (mini) return <span className={`jv-mini${hot}`} title={`${label} ${Math.round(p)}%`}><i>{label}</i><b style={v} /></span>;
  return (
    <div className={`jv-meter${hot}`}>
      <span>{label}</span><b>{value}</b>
      <div className="jv-track" style={v}>
        {spark && spark.length > 1 && (
          <svg viewBox="0 0 39 10" preserveAspectRatio="none" aria-hidden>
            <polyline points={spark.map((x, i) => `${i + 40 - spark.length},${10 - x / 10}`).join(' ')} />
          </svg>
        )}
      </div>
    </div>
  );
}

const CSS = `
.jv{--bg:#070203;--panel:rgba(18,4,6,.42);--line:color-mix(in srgb,var(--acc) 28%,transparent);--text:#ffe8e4;--muted:#c49a95;
  position:fixed;inset:0;display:flex;flex-direction:column;overflow:hidden;color:var(--text);
  background:radial-gradient(ellipse at 50% 45%,color-mix(in srgb,var(--acc) 14%,#160405) 0%,var(--bg) 55%,#000 100%);
  font:15px/1.5 "Segoe UI Variable","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.jv *{box-sizing:border-box}
.jv-grid{position:absolute;inset:0;pointer-events:none;
  background-image:linear-gradient(color-mix(in srgb,var(--acc) 6%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--acc) 6%,transparent) 1px,transparent 1px);
  background-size:56px 56px;mask-image:radial-gradient(ellipse at center,#000 25%,transparent 75%)}
.jv-credit{display:block;margin-top:6px;font:11px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.08em;color:var(--muted);text-decoration:none;opacity:.8}
.jv-credit:hover{color:var(--acc);opacity:1}
.jv-support{width:min(860px,calc(100% - 32px));max-height:calc(100% - 32px);overflow-y:auto;gap:10px;padding:18px 24px;color:var(--text);text-align:center}
.jv-support-top{display:flex;justify-content:space-between;align-items:center;text-align:left}.jv-support-top small{letter-spacing:.18em;color:var(--acc);font:600 11px "Cascadia Mono",Consolas,monospace}


.jv-support h2{margin:4px 0 0;letter-spacing:.14em;text-transform:uppercase;color:var(--acc)}
.jv-support-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:6px}
.jv-support-cards article{display:flex;flex-direction:column;align-items:center;gap:6px;padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--panel)}
.jv-support-cards small{align-self:flex-start;color:var(--acc);font:600 10px "Cascadia Mono",Consolas,monospace;letter-spacing:.12em;text-transform:uppercase}
.jv-support-cards h3{margin:0;font-size:15px}.jv-support-cards p{margin:0;font-size:12px;color:var(--muted)}
.jv-support-cards img{width:120px;height:120px;border-radius:6px}.jv-support-cards code{word-break:break-all;font-size:10px;opacity:.85}
.jv-support-foot{margin:4px 0 0;font-size:11px;color:var(--muted)}
.jv-wrapped{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.jv-wrapped div{border:1px solid var(--line);border-radius:12px;padding:12px;opacity:0;transform:translateY(12px);animation:jv-rise .6s forwards}
.jv-wrapped div:nth-child(2){animation-delay:.3s}.jv-wrapped div:nth-child(3){animation-delay:.6s}
.jv-wrapped big{display:block;font:800 32px/1.1 "Segoe UI",sans-serif;background:linear-gradient(90deg,var(--acc),color-mix(in srgb,var(--acc) 55%,#fff));-webkit-background-clip:text;background-clip:text;color:transparent}.jv-wrapped small{color:var(--muted);font-size:12px}
@keyframes jv-rise{to{opacity:1;transform:none}}
.jv-support .jv-punch{margin:6px 0 2px;font:600 19px/1.4 "Segoe UI",system-ui,sans-serif;letter-spacing:.01em;text-transform:none;color:var(--text)}
.jv-cuppa{display:inline-block;min-width:3.4em;color:color-mix(in srgb,var(--acc) 55%,#fff);animation:jv-rise .3s forwards;opacity:0;transform:translateY(6px)}
.jv-support-foot a{color:color-mix(in srgb,var(--acc) 55%,#fff)}.jv-later{background:none;border:none;color:var(--muted);text-decoration:underline dotted;cursor:pointer;font:inherit}
.jv-support-cards .jv-reset{height:auto;padding:8px 16px;white-space:nowrap;text-decoration:none;font-size:13px;margin-top:auto}
.jv-pair code{user-select:all;word-break:break-all;color:var(--acc)}
.jv-splash{position:fixed;inset:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:var(--bg);pointer-events:none;animation:jv-splash 2.6s ease forwards}
.jv-splash .jv-brand{font-size:34px}
.jv-splash .jv-url{text-transform:none;letter-spacing:.1em}
@keyframes jv-splash{0%,75%{opacity:1}100%{opacity:0;visibility:hidden}}
@media (prefers-reduced-motion:reduce){.jv-splash{display:none}}
.jv-top{position:relative;display:flex;justify-content:space-between;align-items:center;padding:18px 24px}
.jv-brand{font:600 20px/1 "Cascadia Mono",Consolas,ui-monospace,monospace;letter-spacing:.42em;color:var(--acc);text-shadow:0 0 14px color-mix(in srgb,var(--acc) 60%,transparent)}
.jv-sub{margin-top:6px;font:12px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}
.jv-top-right{display:flex;align-items:center;gap:10px}
.jv-clock{display:flex;flex-direction:column;align-items:flex-end;margin-right:8px;font-family:"Cascadia Mono",Consolas,monospace}
.jv-clock span{font-size:22px;letter-spacing:.06em}
.jv-clock small{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.15em}
.jv-icon{display:grid;place-items:center;width:44px;height:44px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--text);cursor:pointer;transition:background .2s,border-color .2s}
.jv-icon:hover:not(:disabled){background:color-mix(in srgb,var(--acc) 14%,transparent);border-color:var(--acc)}
.jv-icon:disabled{opacity:.4;cursor:default}
.jv button:focus-visible,.jv input:focus-visible,.jv select:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.jv-stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 24px}
.jv-panel{display:flex;flex-direction:column;min-height:0;padding:14px 16px;border:1px solid var(--line);border-radius:14px;background:linear-gradient(160deg,color-mix(in srgb,var(--acc) 7%,transparent),transparent 45%),var(--panel);backdrop-filter:blur(10px) saturate(1.2);box-shadow:0 10px 40px rgba(0,0,0,.45),inset 0 1px 0 color-mix(in srgb,var(--acc) 18%,transparent);position:relative;transition:padding .3s ease,box-shadow .3s ease}
.jv-panel::before,.jv-panel::after{content:"";position:absolute;width:14px;height:14px;border-color:var(--acc);border-style:solid}
.jv-panel::before{top:-1px;left:-1px;border-width:2px 0 0 2px;border-top-left-radius:14px}
.jv-panel::after{bottom:-1px;right:-1px;border-width:0 2px 2px 0;border-bottom-right-radius:14px}
.jv-panel h2{margin:0 0 12px;font:600 12px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.3em;text-transform:uppercase;color:var(--acc)}
.jv-log{position:absolute;top:8px;left:24px;width:min(340px,27vw);max-height:calc(100% - 16px)}
.jv-right{position:absolute;top:8px;right:24px;bottom:8px;width:min(360px,40vw);display:flex;flex-direction:column;gap:12px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;padding-bottom:8px;mask-image:linear-gradient(#000 calc(100% - 24px),transparent)}
.jv-right>.jv-panel{flex:none}
.jv-log-body{overflow-y:auto;display:flex;flex-direction:column;gap:12px;padding-right:6px;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.jv-line{flex:none;margin:0;font-size:15px;line-height:1.55}
.jv-line b{display:block;font:600 11px/1.6 "Cascadia Mono",Consolas,monospace;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}
.jv-ultron b{color:var(--acc)}
.jv-system{color:#ffb4a8;font-size:13px}
.jv-hint{margin:0;color:var(--muted);font-size:14px}
.jv-dots{animation:jv-blink 1s steps(2) infinite}
.jv-sys{flex:none}
.jv-sys dd{font-size:12px}
.jv-sys dl{display:grid;grid-template-columns:auto 1fr;gap:5px 12px;margin:12px 0 0;padding-top:10px;border-top:1px solid var(--line);font-size:13px}
.jv-sys dt{color:var(--muted);font:11px/1.7 "Cascadia Mono",Consolas,monospace;letter-spacing:.14em;text-transform:uppercase}
.jv-sys dd{margin:0;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-sev-row{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 10px}
.jv-sev{font:600 10px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.08em;text-transform:uppercase;padding:4px 7px;border-radius:6px;border:1px solid currentColor;white-space:nowrap}
.jv-finds{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:7px;max-height:200px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.jv-find{flex:none;display:grid;grid-template-columns:10px 1fr auto;align-items:center;gap:8px;font-size:12px}
.jv-find-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-find-target{color:var(--muted);font:11px/1.4 "Cascadia Mono",Consolas,monospace;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-sev-dot{width:9px;height:9px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
.jv-sev-critical{color:#ff3b3b}
.jv-sev-high{color:#ff6b3d}
.jv-sev-medium{color:#ffb13d}
.jv-sev-low{color:#ffe14d}
.jv-sev-info{color:#8fb9c9}
.jv-core-wrap{display:flex;flex-direction:column;align-items:center;gap:14px}
.jv-core{position:relative;width:min(56vh,46vw,520px);aspect-ratio:1;padding:0;border:0;border-radius:50%;background:none;cursor:pointer}
.jv-rings{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:var(--acc);overflow:visible;filter:drop-shadow(0 0 6px color-mix(in srgb,var(--acc) 55%,transparent))}
.jv-rings g{transform-origin:200px 200px;will-change:transform}
.jv-canvas{position:absolute;inset:0;width:100%;height:100%}
.jv-humanoid{position:absolute;inset:0;z-index:0;pointer-events:none}
.jv-mode-pills{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.jv-vis-pill{display:inline-flex;align-items:center;gap:8px;padding:9px 18px;border-radius:999px;border:1px solid var(--acc);
  background:rgba(0,0,0,.45);color:#fff;font:600 13px/1 inherit;letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.jv-vis-pill:hover,.jv-vis-pill.jv-on{background:var(--acc);box-shadow:0 0 18px var(--acc)}
.jv-icon-on{color:#fff;background:var(--acc)}
.jv-vision-full{background:transparent}
.jv-vision-full .jv-grid,.jv-vision-full .jv-humanoid{display:none}
.jv-vision-full .jv-stage{pointer-events:none}
.jv-vision-full .jv-stage>*{pointer-events:auto}
.jv-vision-full .jv-core,.jv-vision-full .jv-panel,.jv-vision-full .jv-right,.jv-vision-full .jv-live,.jv-vision-full .jv-credit,.jv-vision-full .jv-sub{display:none}
.jv-vision-full .jv-core-wrap{align-self:end;margin-bottom:6px}
.jv-vision-full .jv-status{background:rgba(0,0,0,.55);padding:6px 12px;border-radius:999px}
.jv-vision-mini>:not(.jv-vis){display:none!important}
.jv-captions{position:fixed;left:50%;bottom:150px;transform:translateX(-50%);z-index:2;width:min(760px,86vw);
  display:flex;flex-direction:column;gap:6px;align-items:center;pointer-events:none;text-align:center}
.jv-cap{margin:0;padding:8px 14px;border-radius:12px;background:rgba(0,0,0,.62);color:#fff;font-size:17px;line-height:1.4;
  max-height:5.6em;overflow:hidden;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical}
.jv-cap-user{font-size:14px;color:rgba(255,255,255,.75)}
.jv-humanoid iframe{width:100%;height:100%;border:0;display:block}
.jv-look-humanoid .jv-grid{display:none}
.jv-look-humanoid .jv-core{display:none}

.jv-look-humanoid .jv-core-wrap{align-self:end;margin-bottom:6px}

.jv-look-humanoid{background:#030102;--panel:rgba(10,2,3,.28)}
.jv-top,.jv-stage,.jv-bar{z-index:1}
.jv-fold{display:flex;align-items:center;gap:10px;width:100%;min-height:28px;padding:0;border:0;background:none;color:var(--acc);cursor:pointer;font:inherit;text-align:left}
.jv-fold h2{margin:0!important}
.jv-fold h2{flex:none}
.jv-chev{margin-left:auto;flex:none;color:var(--muted);transition:transform .35s cubic-bezier(.2,.8,.2,1)}
.jv-folded .jv-chev{transform:rotate(-90deg)}
.jv-fold:hover .jv-chev{color:var(--acc)}
.jv-sum{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:12px;animation:jv-fade .35s ease}
.jv-sum-meters{display:flex;gap:10px;justify-content:flex-end}
.jv-body{display:grid;grid-template-rows:minmax(0,1fr);flex:1;min-height:0;opacity:1;margin-top:12px;transition:grid-template-rows .4s cubic-bezier(.2,.8,.2,1),opacity .3s ease,margin-top .4s ease}
.jv-body>*{min-height:0;overflow:hidden}
.jv-body>.jv-log-body{overflow-y:auto}
.jv-folded .jv-body{grid-template-rows:minmax(0,0fr);opacity:0;margin-top:0}
.jv-meters{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px}
.jv-meter:has(svg){grid-column:1/-1}
.jv-meter{display:grid;grid-template-columns:1fr auto;gap:5px 10px;align-items:baseline}
.jv-meter span{font:11px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-meter b{font:600 12px/1 "Cascadia Mono",Consolas,monospace;color:var(--text);font-variant-numeric:tabular-nums}
.jv-track{grid-column:1/-1;position:relative;height:6px;border-radius:3px;background:color-mix(in srgb,var(--acc) 12%,transparent);overflow:hidden}
.jv-track::before{content:"";position:absolute;inset:0 auto 0 0;width:var(--v);border-radius:3px;background:linear-gradient(90deg,color-mix(in srgb,var(--acc) 55%,transparent),var(--acc));box-shadow:0 0 10px var(--acc);transition:width .8s cubic-bezier(.2,.8,.2,1)}
.jv-meter:has(svg) .jv-track{height:22px;background:color-mix(in srgb,var(--acc) 8%,transparent)}
.jv-meter:has(svg) .jv-track::before{display:none}
.jv-track svg{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:var(--acc);stroke-width:1.2;vector-effect:non-scaling-stroke;filter:drop-shadow(0 0 3px var(--acc))}
.jv-hot b{color:#ffcf6b}
.jv-health{display:grid;grid-template-columns:64px 1fr;gap:12px;align-items:center;margin:14px 0 0;padding-top:12px;border-top:1px solid var(--line)}
.jv-health .jv-meters{grid-template-columns:1fr;gap:6px}
.jv-health .jv-meter{grid-template-columns:92px 1fr 36px;align-items:center;gap:8px}
.jv-health .jv-meter span{grid-column:1;grid-row:1;letter-spacing:.04em}
.jv-health .jv-meter b{grid-column:3;grid-row:1;text-align:right;font-size:11px}
.jv-health .jv-track{grid-column:2;grid-row:1;height:4px}

.jv-ring{position:relative;width:64px;aspect-ratio:1;display:grid;place-items:center;align-content:center}
.jv-ring svg{position:absolute;inset:0;transform:rotate(-90deg);fill:none;stroke-width:6}
.jv-ring .bg{stroke:color-mix(in srgb,var(--acc) 14%,transparent)}
.jv-ring .fg{stroke:var(--acc);stroke-linecap:round;filter:drop-shadow(0 0 5px var(--acc));transition:stroke-dasharray 1s cubic-bezier(.2,.8,.2,1)}
.jv-ring.jv-hot .fg{stroke:#ffb13d;filter:drop-shadow(0 0 5px #ffb13d)}
.jv-ring b{font:600 17px/1 "Cascadia Mono",Consolas,monospace;color:var(--text)}
.jv-ring small{font-size:11px;color:var(--muted)}
.jv-ring span{font:8px/1.6 "Cascadia Mono",Consolas,monospace;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)}
.jv-checks{list-style:none;margin:12px 0 0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:5px 10px;max-height:190px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.jv-checks li{display:flex;gap:6px;align-items:center;min-width:0;font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:jv-fade .35s ease}
.jv-checks li span{flex:none;width:14px;height:14px;display:grid;place-items:center;border-radius:50%;font-size:9px;color:#06110a;background:#5fe08a;box-shadow:0 0 6px #5fe08a}
.jv-checks li.bad{color:var(--text)}
.jv-checks li.bad span{background:#ff3b3b;color:#fff;box-shadow:0 0 6px #ff3b3b}
.jv-test-passed{color:#5fe08a}
.jv-now .jv-sum{display:flex;align-items:center;gap:7px;color:var(--text)}
.jv-pulse{flex:none;width:7px;height:7px;border-radius:50%;background:var(--muted)}
.jv-pulse-listening,.jv-pulse-thinking,.jv-pulse-speaking{background:var(--acc);box-shadow:0 0 8px var(--acc);animation:jv-blink 1.1s ease-in-out infinite}
@keyframes jv-blink{50%{opacity:.35}}
.jv-activity{margin:0 0 10px;padding:8px 10px;border-left:2px solid var(--acc);background:color-mix(in srgb,var(--acc) 8%,transparent);font-size:12px;line-height:1.5}
.jv-feed{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;max-height:200px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.jv-feed li{flex:none;display:grid;grid-template-columns:1fr auto;gap:2px 8px;padding-left:10px;border-left:1px solid var(--line);animation:jv-fade .35s ease}
.jv-feed li:first-child{border-left-color:var(--acc)}
.jv-feed b{font:600 11px/1.4 "Cascadia Mono",Consolas,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--acc)}
.jv-feed time{font:10px/1.4 "Cascadia Mono",Consolas,monospace;color:var(--muted)}
.jv-feed span{grid-column:1/-1;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.jv-test-failed{color:#ff6b6b}

.jv-hot .jv-track::before{background:linear-gradient(90deg,#ff9a3d,#ffcf6b);box-shadow:0 0 10px #ffb13d}
.jv-mini{display:flex;flex-direction:column;gap:3px;width:42px}
.jv-mini i{font:600 9px/1 "Cascadia Mono",Consolas,monospace;font-style:normal;letter-spacing:.12em;color:var(--muted)}
.jv-mini b{position:relative;height:4px;border-radius:2px;background:color-mix(in srgb,var(--acc) 14%,transparent);overflow:hidden}
.jv-mini b::before{content:"";position:absolute;inset:0 auto 0 0;width:var(--v);background:var(--acc);box-shadow:0 0 6px var(--acc);transition:width .8s ease}
.jv-hot.jv-mini b::before{background:#ffb13d}
@keyframes jv-fade{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:none}}
.jv-folded{padding:10px 14px}
.jv-folded:hover{box-shadow:0 10px 40px rgba(0,0,0,.45),0 0 0 1px color-mix(in srgb,var(--acc) 40%,transparent)}
.r1{animation:jv-rot 120s linear infinite}
.r2{animation:jv-rot 40s linear infinite reverse}
.r3{animation:jv-rot 70s linear infinite}
.r4{animation:jv-rot 22s linear infinite reverse}
.r5{animation:jv-rot 30s linear infinite}
.jv-spin{opacity:0;transition:opacity .3s}
.jv-thinking .jv-spin{opacity:1;animation:jv-rot 1.1s linear infinite}
.jv-thinking .r2,.jv-thinking .r4{animation-duration:6s}
.jv-idle .jv-rings{opacity:.12}
.jv-rings{transition:opacity .4s;opacity:.22}
.jv-status{display:flex;align-items:center;gap:10px;font:600 13px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.35em;text-transform:uppercase;color:var(--acc)}
.jv-live{min-height:1.6em;max-width:min(560px,80vw);margin:0;text-align:center;font-size:17px;color:var(--text);opacity:.9}
.jv-dot{width:8px;height:8px;border-radius:50%;background:var(--acc);box-shadow:0 0 10px var(--acc)}
.jv-listening .jv-dot,.jv-speaking .jv-dot{animation:jv-blink 1.2s ease-in-out infinite}
.jv-bar{position:relative;display:flex;gap:10px;align-items:center;width:100%;margin:0 auto 22px;padding:8px;border:1px solid var(--line);border-radius:16px;background:var(--panel);backdrop-filter:blur(6px)}
.jv-bar input{flex:1;min-width:0;height:44px;padding:0 12px;border:0;background:transparent;color:var(--text);font:16px/1 inherit}
.jv-bar input::placeholder{color:var(--muted)}
.jv-bar input:focus-visible{outline:none}
.jv-bar:focus-within{border-color:var(--acc)}
.jv-mic{display:grid;place-items:center;width:48px;height:48px;border-radius:12px;border:1px solid var(--line);background:transparent;color:var(--muted);cursor:pointer;transition:all .2s}
.jv-mic.on{background:var(--acc);color:#001018;border-color:var(--acc);box-shadow:0 0 18px color-mix(in srgb,var(--acc) 60%,transparent)}
.jv-scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;justify-content:flex-end;z-index:10;animation:jv-fade .2s ease-out}
.jv-drawer{width:min(380px,100%);height:100%;overflow-y:auto;display:flex;flex-direction:column;gap:18px;padding:20px 22px;background:#061118;border-left:1px solid var(--line);animation:jv-slide .25s ease-out}
.jv-drawer-head{display:flex;justify-content:space-between;align-items:center}
.jv-actions{width:min(520px,100%)}
.jv-actions ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.jv-actions li{display:flex;flex-direction:column;gap:4px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;font-size:13px;line-height:1.45;color:var(--muted);overflow-wrap:anywhere}
.jv-actions li div{display:flex;justify-content:space-between;gap:8px}
.jv-actions b{color:var(--acc);font-weight:600}
.jv-actions time{font-size:12px}
.jv-actions code{font:12px/1.4 "Cascadia Mono",Consolas,monospace;color:var(--text,#cfe)}
.jv-drawer h2{margin:0;font:600 13px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.3em;text-transform:uppercase;color:var(--acc)}
.jv-drawer label,.jv-drawer fieldset{display:flex;flex-direction:column;gap:8px;margin:0;padding:0;border:0;font-size:14px;color:var(--muted)}
.jv-drawer legend{margin-bottom:8px}
.jv-drawer output{float:right;color:var(--text)}
.jv-drawer select,.jv-drawer label>input:not([type]){height:44px;padding:0 10px;border:1px solid var(--line);border-radius:10px;background:#0a1a22;color:var(--text);font-size:15px}
.jv-drawer input[type=range]{accent-color:var(--acc);height:28px}
.jv-check{flex-direction:row!important;align-items:center;gap:12px!important;min-height:44px;color:var(--text)!important}
.jv-check input{width:20px;height:20px;accent-color:var(--acc)}
.jv-swatches{display:flex;gap:12px}
.jv-swatches button{width:44px;height:44px;border-radius:50%;border:2px solid transparent;background:var(--sw);cursor:pointer;box-shadow:0 0 12px color-mix(in srgb,var(--sw) 50%,transparent)}
.jv-swatches button.on{border-color:#fff}
.jv-reset{height:44px;border:1px solid var(--line);border-radius:10px;background:transparent;color:var(--muted);cursor:pointer}
.jv-reset:hover{color:var(--text);border-color:var(--acc)}
.jv-tour-scrim{justify-content:center;align-items:center;z-index:20;background:rgba(0,0,0,.6)}
.jv-tour{width:min(560px,calc(100% - 32px));max-height:calc(100% - 48px);overflow-y:auto;gap:12px;padding:24px 28px;font-size:15px;line-height:1.55;color:var(--text)}
.jv-tour h2{margin:0;font:600 15px/1.2 "Cascadia Mono",Consolas,monospace;letter-spacing:.25em;text-transform:uppercase;color:var(--acc)}
.jv-tour p,.jv-tour ul{margin:0;color:var(--muted)}
.jv-tour ul{padding-left:20px;display:flex;flex-direction:column;gap:6px}
.jv-tour b{color:var(--text)}
.jv-tour kbd{padding:1px 6px;border:1px solid var(--line);border-radius:4px;font:12px "Cascadia Mono",Consolas,monospace}
.jv-tour-dots{display:flex;gap:6px}
.jv-tour-dots span{width:24px;height:4px;border-radius:2px;background:var(--line)}
.jv-tour-dots .done{background:color-mix(in srgb,var(--acc) 50%,transparent)}
.jv-tour-dots .on{background:var(--acc)}
.jv-tour-count{color:var(--muted);font-size:12px;letter-spacing:.08em}
.jv-tour-foot{display:flex;gap:10px;margin-top:8px}
.jv-tour-foot span{flex:1}
.jv-tour .jv-reset{padding:0 18px}
.jv-go{border-color:var(--acc)!important;color:var(--text)!important;background:color-mix(in srgb,var(--acc) 18%,transparent)!important}
.jv-go:disabled{opacity:.4;cursor:default}
.jv-skills{margin:0;display:flex;flex-direction:column;gap:8px}
.jv-skills div{display:grid;grid-template-columns:130px 1fr;gap:12px}
.jv-skills dt{color:var(--acc);font:600 12px/1.6 "Cascadia Mono",Consolas,monospace;letter-spacing:.06em;text-transform:uppercase}
.jv-skills dd{margin:0;color:var(--muted);font-size:14px;line-height:1.45}
.jv-skills small{display:block;color:var(--text);font-size:13px}
.jv-voice{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.jv-voice li{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:10px}
.jv-voice li.next{border-color:color-mix(in srgb,var(--acc) 60%,transparent)}
.jv-voice li.rec{border-color:var(--acc);box-shadow:0 0 16px color-mix(in srgb,var(--acc) 35%,transparent)}
.jv-voice li.ok .jv-icon{color:#4ade80}
.jv-voice-line{flex:1;min-width:0;color:var(--text)}
.jv-voice-rec{width:100%;color:var(--acc);animation:jv-blink 1s infinite}
.jv-voice-actions{display:flex;gap:10px}
.jv-voice-status{min-height:1.5em;color:var(--text)!important}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@keyframes jv-rot{to{transform:rotate(360deg)}}
@keyframes jv-blink{50%{opacity:.35}}
@keyframes jv-fade{from{opacity:0}}
@keyframes jv-slide{from{transform:translateX(30px);opacity:0}}
@media (max-width:1023px){
  .jv-stage{flex-direction:column;padding:0 16px;gap:8px}
  .jv-right{display:none}
  .jv-log{position:static;order:2;width:100%;max-height:28vh}
  .jv-core{width:min(70vw,46vh)}
  .jv-clock{display:none}
}
@media (prefers-reduced-motion:reduce){
  .jv-rings g,.jv-dots,.jv-dot{animation:none!important}
  .jv-scrim,.jv-drawer{animation:none}
}
`;

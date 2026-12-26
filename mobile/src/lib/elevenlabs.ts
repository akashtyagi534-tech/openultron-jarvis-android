/**
 * Free, Unlimited, Keyless Microsoft Edge Neural TTS for all 9 Jarvis Agents:
 *  - Primary engine: Direct on-device `EdgeTts` Capacitor plugin (pure-Java RFC 6455
 *    TLS WebSocket with v2 Sec-MS-GEC token -> SSML -> MP3 -> MediaPlayer).
 *    Zero external backend, zero API key, zero ElevenLabs HTTP 401 popups.
 *  - Offline fallback: Android built-in `TextToSpeech` (strictly matched pitch, rate,
 *    gender, and locale `hi-IN` / `en-IN`) when offline or WebSocket times out (>3s).
 *
 * Legacy exported symbol names (`ELEVENLABS_*`, `getElevenLabsKey`, etc.) are kept as
 * lightweight compatibility shims so existing callers/imports stay zero-regression.
 */
import { SecureKeys } from './secure-keys';
import { onPhone, speakNative, stopNative } from './phone';
import { UltronAutomation } from '../plugins/automation';
import { EdgeTts } from '../plugins/edge-tts';
import { AGENT_IDS, normalizeAgentId, type AgentId } from './agents/registry';
import { stripLeadingForcedOpener } from './identity';
import { stripSpeechTags } from './tts/speechHumanizer';
import { startSimulatedCadence, stopSpeechLevel } from './tts/audioLevel';
import {
  VELVET_OFFLINE_MSG,
  type VelvetSpeakResult,
  dispatchVelvetFallback,
  getVelvetCircuitReason,
  getVelvetMissingVoiceMessage,
  getVelvetVoiceForAgent,
  isVelvetCircuitOpen,
  isVelvetVoiceMissingError,
  playVelvetAudio,
  stopVelvetPlayback,
  velvetSpeak,
} from './voice/velvetVoice';
import type { ThemeId } from './themes';

export const ELEVENLABS_API_KEY = 'elevenlabs.apiKey';
export const DILRUBA_DEFAULT_VOICE_ID = 'hi-IN-SwaraNeural';
const VOICE_CONFIG_KEY = 'jarvis.edge.voices.v2';
const LEGACY_EDGE_CONFIG_KEY = 'jarvis.edge.voices.v1';
const LEGACY_VOICE_CONFIG_KEY = 'jarvis.elevenlabs.voices.v4';
export const ELEVENLABS_CHANGED_EVENT = 'jarvis:elevenlabs-changed';
export const ELEVENLABS_ERROR_EVENT = 'jarvis:elevenlabs-error';

export type EdgeVoiceOption = {
  id: string;
  label: string;
  locale: string;
  gender: 'F' | 'M';
  style: string;
};

export const EDGE_VOICE_OPTIONS: EdgeVoiceOption[] = [
  { id: 'hi-IN-SwaraNeural', label: 'Swara (Hindi · F)', locale: 'hi-IN', gender: 'F', style: 'Soft, warm, playful Hindi female' },
  { id: 'hi-IN-MadhurNeural', label: 'Madhur (Hindi · M)', locale: 'hi-IN', gender: 'M', style: 'Deep, crisp Hindi male' },
  { id: 'en-IN-PrabhatNeural', label: 'Prabhat (India · M)', locale: 'en-IN', gender: 'M', style: 'Young energetic Indian English/Hinglish male' },
  { id: 'en-US-GuyNeural', label: 'Guy (US · M)', locale: 'en-US', gender: 'M', style: 'Heavy cinematic male' },
  { id: 'en-IN-NeerjaNeural', label: 'Neerja (India · F)', locale: 'en-IN', gender: 'F', style: 'Natural Indian female' },
  { id: 'en-US-AriaNeural', label: 'Aria (US · F)', locale: 'en-US', gender: 'F', style: 'Expressive female' },
  { id: 'en-GB-RyanNeural', label: 'Ryan (UK · M)', locale: 'en-GB', gender: 'M', style: 'Calm British male' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia (UK · F)', locale: 'en-GB', gender: 'F', style: 'Crisp British female' },
  { id: 'en-US-ChristopherNeural', label: 'Christopher (US · M)', locale: 'en-US', gender: 'M', style: 'Confident deep male' },
];

export type AgentVoiceConfig = {
  /** Microsoft Edge Neural Voice ID (e.g. `hi-IN-SwaraNeural`). */
  voiceId: string;
  voiceName?: string;
  /** Locale sent to Edge SSML and offline Android TTS fallback (`hi-IN` / `en-IN` / etc.). */
  lang?: string;
  /** Gender hint for Android offline TTS voice matching. */
  gender?: 'F' | 'M';
  /** Neural speech rate multiplier (0.70..1.30). */
  speed: number;
  /** SSML prosody pitch adjustment in percent (-20..+20). */
  pitchPct?: number;
  /** Legacy sliders retained for backward compatibility with stored overrides. */
  stability: number;
  similarityBoost?: number;
  style?: number;
  /** Fallback pitch/rate on Android native TTS so all 9 voices stay distinct offline. */
  fallbackPitch?: number;
  fallbackRate?: number;
  /** When true, uses Edge Neural TTS first (falling back offline silently). */
  enabled: boolean;
};

// 9 completely distinct Microsoft Edge Neural voices with custom human pitch/rate presets.
export const DEFAULT_AGENT_VOICES: Record<AgentId, AgentVoiceConfig> = {
  dilruba: {
    voiceId: 'hi-IN-SwaraNeural',
    voiceName: 'Swara (Hindi · F)',
    lang: 'hi-IN',
    gender: 'F',
    speed: 1.04,
    pitchPct: 3,
    stability: 0.38,
    similarityBoost: 0.78,
    style: 0.55,
    fallbackPitch: 1.03,
    fallbackRate: 1.04,
    enabled: true,
  },
  hacker: {
    voiceId: 'hi-IN-MadhurNeural',
    voiceName: 'Madhur (Hindi · M)',
    lang: 'hi-IN',
    gender: 'M',
    speed: 1.02,
    pitchPct: -3,
    stability: 0.45,
    similarityBoost: 0.75,
    style: 0.44,
    fallbackPitch: 0.97,
    fallbackRate: 1.02,
    enabled: true,
  },
  spidey: {
    voiceId: 'en-IN-PrabhatNeural',
    voiceName: 'Prabhat (India · M)',
    lang: 'en-IN',
    gender: 'M',
    speed: 1.08,
    pitchPct: 2,
    stability: 0.36,
    similarityBoost: 0.75,
    style: 0.55,
    fallbackPitch: 1.02,
    fallbackRate: 1.08,
    enabled: true,
  },
  thunder: {
    voiceId: 'en-US-GuyNeural',
    voiceName: 'Guy (US · M)',
    lang: 'en-US',
    gender: 'M',
    speed: 0.95,
    pitchPct: -8,
    stability: 0.38,
    similarityBoost: 0.76,
    style: 0.62,
    fallbackPitch: 0.86,
    fallbackRate: 0.95,
    enabled: true,
  },
  vision: {
    voiceId: 'en-IN-NeerjaNeural',
    voiceName: 'Neerja (India · F)',
    lang: 'en-IN',
    gender: 'F',
    speed: 1.0,
    pitchPct: 0,
    stability: 0.46,
    similarityBoost: 0.76,
    style: 0.42,
    fallbackPitch: 1.06,
    fallbackRate: 1.0,
    enabled: true,
  },
  biz: {
    voiceId: 'en-US-AriaNeural',
    voiceName: 'Aria (US · F)',
    lang: 'en-US',
    gender: 'F',
    speed: 1.0,
    pitchPct: 0,
    stability: 0.48,
    similarityBoost: 0.77,
    style: 0.4,
    fallbackPitch: 1.1,
    fallbackRate: 1.01,
    enabled: true,
  },
  jarvis: {
    voiceId: 'en-GB-RyanNeural',
    voiceName: 'Ryan (UK · M)',
    lang: 'en-GB',
    gender: 'M',
    speed: 1.0,
    pitchPct: -2,
    stability: 0.48,
    similarityBoost: 0.76,
    style: 0.42,
    fallbackPitch: 0.92,
    fallbackRate: 1.0,
    enabled: true,
  },
  sentinel: {
    voiceId: 'en-GB-SoniaNeural',
    voiceName: 'Sonia (UK · F)',
    lang: 'en-GB',
    gender: 'F',
    speed: 1.0,
    pitchPct: 0,
    stability: 0.5,
    similarityBoost: 0.78,
    style: 0.45,
    fallbackPitch: 1.08,
    fallbackRate: 0.96,
    enabled: true,
  },
  ultron: {
    voiceId: 'en-US-ChristopherNeural',
    voiceName: 'Christopher (US · M)',
    lang: 'en-US',
    gender: 'M',
    speed: 0.96,
    pitchPct: -6,
    stability: 0.44,
    similarityBoost: 0.78,
    style: 0.58,
    fallbackPitch: 0.78,
    fallbackRate: 0.92,
    enabled: true,
  },
};

function findEdgeOption(voiceId: string): EdgeVoiceOption | undefined {
  return EDGE_VOICE_OPTIONS.find((v) => v.id === voiceId);
}

function clamp(v: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

export function formatPitchPct(pct = 0): string {
  const n = Math.round(clamp(pct, -20, 20, 0));
  return `${n >= 0 ? '+' : ''}${n}%`;
}

export function getLastVoiceError(): string {
  return '';
}

export function clearVoiceCache(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ELEVENLABS_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
}

export function loadVoiceConfigs(): Record<AgentId, AgentVoiceConfig> {
  const out = {} as Record<AgentId, AgentVoiceConfig>;
  let saved: Record<string, Partial<AgentVoiceConfig>> = {};
  let legacyEdge: Record<string, Partial<AgentVoiceConfig>> = {};
  let legacySaved: Record<string, Partial<AgentVoiceConfig>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(VOICE_CONFIG_KEY) ?? '{}') as typeof saved;
  } catch {
    saved = {};
  }
  try {
    legacyEdge = JSON.parse(localStorage.getItem(LEGACY_EDGE_CONFIG_KEY) ?? '{}') as typeof legacyEdge;
  } catch {
    legacyEdge = {};
  }
  try {
    legacySaved = JSON.parse(localStorage.getItem(LEGACY_VOICE_CONFIG_KEY) ?? '{}') as typeof legacySaved;
  } catch {
    legacySaved = {};
  }
  for (const id of AGENT_IDS) {
    const def = DEFAULT_AGENT_VOICES[id];
    const row = saved[id] ?? legacyEdge[id];
    const leg = legacySaved[id];
    const candidateId = typeof row?.voiceId === 'string' ? row.voiceId.trim() : '';
    const isNeural = candidateId.includes('Neural');
    const voiceId = isNeural ? candidateId : def.voiceId;
    const opt = findEdgeOption(voiceId);
    // Upgrade Dilruba cleanly from old v1 default (0.98 / +4) to smoother (1.04 / +3).
    const isOldDilrubaDefault =
      !saved[id] && id === 'dilruba' && Number(legacyEdge[id]?.speed) === 0.98 && Number(legacyEdge[id]?.pitchPct) === 4;
    const speed = isOldDilrubaDefault ? def.speed : clamp(Number(row?.speed ?? leg?.speed), 0.7, 1.3, def.speed);
    const pitchPct = isOldDilrubaDefault ? (def.pitchPct ?? 0) : Math.round(clamp(Number(row?.pitchPct), -20, 20, def.pitchPct ?? 0));
    const derivedPitch = clamp(Number((1 + pitchPct / 100).toFixed(2)), 0.7, 1.3, def.fallbackPitch ?? 1.0);
    out[id] = {
      voiceId,
      voiceName: (typeof row?.voiceName === 'string' && row.voiceName.trim()) || opt?.label || def.voiceName,
      lang: (typeof row?.lang === 'string' && row.lang.trim()) || opt?.locale || def.lang,
      gender: row?.gender === 'F' || row?.gender === 'M' ? row.gender : opt?.gender || def.gender,
      speed,
      pitchPct,
      stability: clamp(Number(row?.stability ?? leg?.stability), 0, 1, def.stability),
      similarityBoost: clamp(Number(row?.similarityBoost ?? leg?.similarityBoost), 0, 1, def.similarityBoost ?? 0.76),
      style: clamp(Number(row?.style ?? leg?.style), 0, 1, def.style ?? 0.45),
      fallbackPitch: isOldDilrubaDefault
        ? (def.fallbackPitch ?? derivedPitch)
        : clamp(Number(row?.fallbackPitch), 0.65, 1.35, row?.pitchPct !== undefined ? derivedPitch : (def.fallbackPitch ?? derivedPitch)),
      fallbackRate: isOldDilrubaDefault
        ? (def.fallbackRate ?? speed)
        : clamp(Number(row?.fallbackRate), 0.7, 1.3, row?.speed !== undefined ? speed : (def.fallbackRate ?? speed)),
      enabled: typeof row?.enabled === 'boolean' ? row.enabled : (typeof leg?.enabled === 'boolean' ? leg.enabled : def.enabled),
    };
  }
  return out;
}

export function saveAgentVoice(
  agentId: AgentId | ThemeId,
  patch: Partial<AgentVoiceConfig>,
): Record<AgentId, AgentVoiceConfig> {
  const norm = normalizeAgentId(agentId);
  const all = loadVoiceConfigs();
  const cur = all[norm];
  const nextVoiceId =
    typeof patch.voiceId === 'string' && patch.voiceId.trim()
      ? patch.voiceId.trim()
      : cur.voiceId;
  const opt = findEdgeOption(nextVoiceId);
  const nextSpeed = patch.speed !== undefined ? clamp(patch.speed, 0.7, 1.3, cur.speed) : cur.speed;
  const nextPitchPct =
    patch.pitchPct !== undefined ? Math.round(clamp(patch.pitchPct, -20, 20, cur.pitchPct ?? 0)) : (cur.pitchPct ?? 0);
  const derivedFallbackPitch = clamp(Number((1 + nextPitchPct / 100).toFixed(2)), 0.7, 1.3, cur.fallbackPitch ?? 1.0);
  all[norm] = {
    ...cur,
    voiceId: nextVoiceId,
    voiceName:
      patch.voiceName !== undefined
        ? (patch.voiceName.trim() || opt?.label || undefined)
        : (patch.voiceId !== undefined ? (opt?.label ?? cur.voiceName) : cur.voiceName),
    lang: patch.lang ?? (patch.voiceId !== undefined ? (opt?.locale ?? cur.lang) : cur.lang),
    gender: patch.gender ?? (patch.voiceId !== undefined ? (opt?.gender ?? cur.gender) : cur.gender),
    speed: nextSpeed,
    pitchPct: nextPitchPct,
    stability: patch.stability !== undefined ? clamp(patch.stability, 0, 1, cur.stability) : cur.stability,
    similarityBoost: patch.similarityBoost !== undefined ? clamp(patch.similarityBoost, 0, 1, cur.similarityBoost ?? 0.76) : cur.similarityBoost,
    style: patch.style !== undefined ? clamp(patch.style, 0, 1, cur.style ?? 0.45) : cur.style,
    fallbackPitch: patch.fallbackPitch !== undefined
      ? clamp(patch.fallbackPitch, 0.65, 1.35, cur.fallbackPitch ?? 1.0)
      : (patch.pitchPct !== undefined ? derivedFallbackPitch : cur.fallbackPitch),
    fallbackRate: patch.fallbackRate !== undefined
      ? clamp(patch.fallbackRate, 0.7, 1.3, cur.fallbackRate ?? cur.speed)
      : (patch.speed !== undefined ? nextSpeed : cur.fallbackRate),
    enabled: patch.enabled !== undefined ? !!patch.enabled : cur.enabled,
  };
  try {
    localStorage.setItem(VOICE_CONFIG_KEY, JSON.stringify(all));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ELEVENLABS_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
  return all;
}

export function resetAllAgentVoices(): Record<AgentId, AgentVoiceConfig> {
  try {
    localStorage.removeItem(VOICE_CONFIG_KEY);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ELEVENLABS_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
  return loadVoiceConfigs();
}

// Compatibility no-ops/helpers (no ElevenLabs key needed anymore).
export async function getElevenLabsKey(): Promise<string> {
  try {
    const { value } = await SecureKeys.get({ key: ELEVENLABS_API_KEY });
    return (value ?? '').trim();
  } catch {
    return '';
  }
}

export async function setElevenLabsKey(key: string): Promise<void> {
  const clean = key.trim();
  if (clean) await SecureKeys.set({ key: ELEVENLABS_API_KEY, value: clean });
  else await SecureKeys.remove({ key: ELEVENLABS_API_KEY });
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ELEVENLABS_CHANGED_EVENT));
}

export type RemoteVoice = { voice_id: string; name: string; labels?: Record<string, string> };

export async function fetchAndAssignElevenLabsVoices(): Promise<{
  assigned: number;
  voices: RemoteVoice[];
}> {
  return {
    assigned: EDGE_VOICE_OPTIONS.length,
    voices: EDGE_VOICE_OPTIONS.map((v) => ({ voice_id: v.id, name: v.label, labels: { gender: v.gender === 'F' ? 'female' : 'male' } })),
  };
}

let playbackSeq = 0;

export function stopAgentSpeech(): void {
  playbackSeq += 1;
  stopVelvetPlayback();
  stopSpeechLevel();
  if (onPhone()) {
    // Release the native half-duplex guard even when speech is interrupted
    // mid-utterance (otherwise JarvisVoiceService would stay in SPEAKING).
    void UltronAutomation.setJarvisSpeaking({ speaking: false }).catch(() => undefined);
    void EdgeTts.stop().catch(() => undefined);
    stopNative();
  } else if (typeof speechSynthesis !== 'undefined') {
    speechSynthesis.cancel();
  }
}

/**
 * Keep short/medium replies as ONE continuous SSML/TTS call (never split on
 * commas, colons, or short sentences). Only split when text exceeds `maxChars`
 * (default 250) on a clean sentence or whitespace boundary.
 */
export function chunkForSmoothSpeech(text: string, maxChars = 250): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const sentences = clean.match(/[^.!?।]+[.!?।]*/g) ?? [clean];
  const chunks: string[] = [];
  let current = '';
  for (const rawPart of sentences) {
    const part = rawPart.trim();
    if (!part) continue;
    if (!current) {
      if (part.length <= maxChars) {
        current = part;
      } else {
        // Long single sentence without period: split strictly on word spaces.
        for (const word of part.split(' ')) {
          if (!current) current = word;
          else if (`${current} ${word}`.length <= maxChars) current = `${current} ${word}`;
          else {
            chunks.push(current);
            current = word;
          }
        }
      }
    } else if (`${current} ${part}`.length <= maxChars) {
      current = `${current} ${part}`;
    } else {
      chunks.push(current);
      if (part.length <= maxChars) {
        current = part;
      } else {
        current = '';
        for (const word of part.split(' ')) {
          if (!current) current = word;
          else if (`${current} ${word}`.length <= maxChars) current = `${current} ${word}`;
          else {
            chunks.push(current);
            current = word;
          }
        }
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export type SpeakResult = {
  engine: 'velvet' | 'edge' | 'native' | 'web';
  voiceId?: string;
  fallbackReason?: string;
};

export type SpeakAsAgentOptions = {
  /** True when chaining the next sentence inside one active reply (skips stop/mic churn). */
  skipPreStop?: boolean;
  /** Keep the native speaking lock held until the caller releases it after the last queued sentence. */
  keepMicMuted?: boolean;
  /** Optional already-started VelvetVoice synthesis promise for zero-gap sentence playback. */
  prefetchedVelvet?: Promise<VelvetSpeakResult | null> | null;
};

export const TTS_STATUS_EVENT = 'ultron:tts-status';

export type TtsStatusRecord = {
  agentId: AgentId;
  engine: SpeakResult['engine'];
  voiceId?: string;
  requestedVelvetVoiceId?: string;
  fallbackReason?: string;
  at: number;
};

let lastTtsUsed: TtsStatusRecord | null = null;

export function getLastTtsUsed(): TtsStatusRecord | null {
  return lastTtsUsed;
}

function recordTtsUsed(info: Omit<TtsStatusRecord, 'at'>): void {
  const entry: TtsStatusRecord = { ...info, at: Date.now() };
  lastTtsUsed = entry;
  console.info('[TTS]', entry);
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent<TtsStatusRecord>(TTS_STATUS_EVENT, { detail: entry }));
    }
  } catch {
    /* ignore non-DOM environments */
  }
}

/**
 * Speak as any of the 9 agents using VelvetVoice (when assigned & healthy),
 * free keyless Microsoft Edge Neural TTS on-device, or Android native TTS.
 * Enforces strict half-duplex locking, logs the actual engine + voice_id used
 * on every utterance, prefetches multi-chunk VelvetVoice audio, and surfaces
 * honest fallback notices whenever a cloned/designed voice cannot play.
 */
export async function speakAsAgent(
  text: string,
  agentId: AgentId | ThemeId = 'jarvis',
  lang = 'hi-IN',
  opts: SpeakAsAgentOptions = {},
): Promise<SpeakResult> {
  const raw = text.trim();
  if (!raw) return { engine: 'native' };
  const norm = normalizeAgentId(agentId);
  const mine = ++playbackSeq;
  if (!opts.skipPreStop) {
    stopAgentSpeech();
    playbackSeq = mine;
  }

  const muteMic = async (speaking: boolean) => {
    if (onPhone()) await UltronAutomation.setJarvisSpeaking({ speaking }).catch(() => undefined);
  };

  if (!opts.skipPreStop) void muteMic(true);
  try {
    const voice = loadVoiceConfigs()[norm];
    const nativeSafe = stripLeadingForcedOpener(stripSpeechTags(raw));
    const chunks = chunkForSmoothSpeech(nativeSafe, 250);
    if (!chunks.length) return { engine: 'native' };
    const hasDevanagari = /[\u0900-\u097f]/.test(nativeSafe);
    const fallbackLocale =
      hasDevanagari || voice.lang === 'hi-IN'
        ? 'hi-IN'
        : lang === 'hi-IN'
          ? 'en-IN'
          : (voice.lang || 'en-IN');

    // Priority engine: user-implemented VelvetVoice cloned/designed profile.
    // Circuit breaker / missing-profile cache skips dead voices in 0ms while
    // emitting an honest fallbackReason instead of silently pretending it spoke.
    const velvetVoiceId = getVelvetVoiceForAgent(norm);
    let velvetFallbackReason: string | undefined;
    if (velvetVoiceId) {
      const missingCached = getVelvetMissingVoiceMessage(velvetVoiceId);
      if (missingCached) {
        velvetFallbackReason = missingCached;
        console.warn('[TTS] VelvetVoice skipped (missing profile)', { agent: norm, voiceId: velvetVoiceId, reason: missingCached });
        dispatchVelvetFallback({ message: missingCached, agentId: norm, voiceId: velvetVoiceId, status: 404, reason: 'missing_profile' });
      } else if (isVelvetCircuitOpen()) {
        const circuitReason = getVelvetCircuitReason();
        velvetFallbackReason = circuitReason.startsWith('Fallback TTS')
          ? circuitReason
          : `Fallback TTS active — ${circuitReason}`;
        console.warn('[TTS] VelvetVoice skipped (circuit open)', { agent: norm, voiceId: velvetVoiceId, reason: velvetFallbackReason });
        dispatchVelvetFallback({ message: velvetFallbackReason, agentId: norm, voiceId: velvetVoiceId, reason: 'circuit_open' });
      } else {
        const velvetChunks = opts.prefetchedVelvet ? [nativeSafe] : chunkForSmoothSpeech(nativeSafe, 320);
        let usedVelvet = false;
        let nextPrefetch: Promise<VelvetSpeakResult> | null = null;
        try {
          for (let i = 0; i < velvetChunks.length; i++) {
            const chunk = velvetChunks[i];
            if (mine !== playbackSeq) return { engine: 'velvet', voiceId: velvetVoiceId };
            let out: VelvetSpeakResult | null;
            if (i === 0 && opts.prefetchedVelvet) {
              out = await opts.prefetchedVelvet;
            } else if (nextPrefetch) {
              out = await nextPrefetch;
              nextPrefetch = null;
            } else {
              out = await velvetSpeak(chunk, velvetVoiceId);
            }
            if (mine !== playbackSeq) return { engine: 'velvet', voiceId: velvetVoiceId };
            if (!out) {
              const cachedMissing = getVelvetMissingVoiceMessage(velvetVoiceId);
              if (cachedMissing) throw new Error(cachedMissing);
              if (isVelvetCircuitOpen()) throw new Error(getVelvetCircuitReason());
              throw new Error('VelvetVoice synthesis returned no audio');
            }
            // Prefetch chunk i+1 while chunk i plays so multi-sentence replies have minimal gap.
            if (i + 1 < velvetChunks.length) {
              const p = velvetSpeak(velvetChunks[i + 1], velvetVoiceId);
              // Attach a no-op rejection handler until awaited so Node/WebView never emits unhandledRejection.
              void p.catch(() => undefined);
              nextPrefetch = p;
            }
            const ok = await playVelvetAudio(out.audioBlob, norm, chunk);
            if (mine !== playbackSeq) return { engine: 'velvet', voiceId: out.voiceId };
            if (!ok) throw new Error('VelvetVoice audio playback failed');
            usedVelvet = true;
          }
          if (usedVelvet) {
            recordTtsUsed({ agentId: norm, engine: 'velvet', voiceId: velvetVoiceId, requestedVelvetVoiceId: velvetVoiceId });
            return { engine: 'velvet', voiceId: velvetVoiceId };
          }
        } catch (e) {
          stopVelvetPlayback();
          const detail = e instanceof Error ? e.message : String(e || 'unknown error');
          if (isVelvetVoiceMissingError(e)) {
            velvetFallbackReason = detail.startsWith('Fallback TTS')
              ? detail
              : `Fallback TTS active — cloned voice "${velvetVoiceId}" missing on server (HTTP 404; re-clone needed)`;
          } else {
            velvetFallbackReason = detail.startsWith('Fallback TTS')
              ? detail
              : `Fallback TTS active — VelvetVoice playback failed (${detail || VELVET_OFFLINE_MSG})`;
          }
          console.warn('[TTS] VelvetVoice failed — falling back', { agent: norm, voiceId: velvetVoiceId, reason: velvetFallbackReason });
          // Only dispatch here when velvetSpeak itself hasn't already dispatched (e.g. local Audio.play() failure).
          const alreadyReported = isVelvetVoiceMissingError(e)
            ? !!getVelvetMissingVoiceMessage(velvetVoiceId)
            : isVelvetCircuitOpen();
          if (!alreadyReported) {
            dispatchVelvetFallback({
              message: velvetFallbackReason,
              agentId: norm,
              voiceId: velvetVoiceId,
              reason: isVelvetVoiceMissingError(e) ? 'missing_profile' : 'playback_failed',
            });
          }
          // Immediate non-blocking fallback to Edge / native TTS below.
        }
      }
    }

    let usedEdge = false;
    // Primary engine on Android: keyless Microsoft Edge Neural TTS WebSocket.
    if (onPhone() && voice.enabled && voice.voiceId) {
      const stopCadence = startSimulatedCadence(norm, nativeSafe);
      try {
        for (const chunk of chunks) {
          if (mine !== playbackSeq) return { engine: 'edge', voiceId: voice.voiceId };
          const res = await EdgeTts.speak({
            text: chunk,
            voice: voice.voiceId,
            rate: voice.speed,
            pitchPct: voice.pitchPct ?? 0,
            lang: voice.lang || fallbackLocale,
          });
          if (mine !== playbackSeq || res?.cancelled) return { engine: 'edge', voiceId: voice.voiceId };
          if (!res?.ok) throw new Error('Edge-TTS playback incomplete');
          usedEdge = true;
        }
        recordTtsUsed({
          agentId: norm,
          engine: 'edge',
          voiceId: voice.voiceId,
          ...(velvetVoiceId ? { requestedVelvetVoiceId: velvetVoiceId } : {}),
          ...(velvetFallbackReason ? { fallbackReason: velvetFallbackReason } : {}),
        });
        return {
          engine: 'edge',
          voiceId: voice.voiceId,
          ...(velvetFallbackReason ? { fallbackReason: velvetFallbackReason } : {}),
        };
      } catch {
        // Silent offline fallback to Android built-in TTS (no 401/error popups).
      } finally {
        stopCadence();
      }
      if (mine !== playbackSeq) return { engine: 'edge', voiceId: voice.voiceId };
      if (usedEdge) {
        recordTtsUsed({
          agentId: norm,
          engine: 'edge',
          voiceId: voice.voiceId,
          ...(velvetVoiceId ? { requestedVelvetVoiceId: velvetVoiceId } : {}),
          ...(velvetFallbackReason ? { fallbackReason: velvetFallbackReason } : {}),
        });
        return {
          engine: 'edge',
          voiceId: voice.voiceId,
          ...(velvetFallbackReason ? { fallbackReason: velvetFallbackReason } : {}),
        };
      }
    }

    // Offline fallback on Android: built-in TextToSpeech with matched locale/gender/pitch/rate.
    if (onPhone()) {
      const nativeId = `android-tts:${fallbackLocale}:${voice.gender ?? 'M'}`;
      const stopCadence = startSimulatedCadence(norm, nativeSafe);
      try {
        for (const chunk of chunks) {
          if (mine !== playbackSeq) break;
          await speakNative(chunk, fallbackLocale, {
            pitch: voice.fallbackPitch ?? 1.0,
            rate: voice.fallbackRate ?? voice.speed,
            preferFemale: voice.gender === 'F',
          }).catch(() => undefined);
        }
      } finally {
        stopCadence();
      }
      recordTtsUsed({
        agentId: norm,
        engine: 'native',
        voiceId: nativeId,
        ...(velvetVoiceId ? { requestedVelvetVoiceId: velvetVoiceId } : {}),
        ...(velvetFallbackReason ? { fallbackReason: velvetFallbackReason } : {}),
      });
      return {
        engine: 'native',
        voiceId: nativeId,
        ...(velvetFallbackReason ? { fallbackReason: velvetFallbackReason } : {}),
      };
    }

    // Web preview fallback (desktop browser / unit tests).
    if (typeof speechSynthesis !== 'undefined') {
      const stopCadence = startSimulatedCadence(norm, nativeSafe);
      try {
        await new Promise<void>((resolve) => {
          const u = new SpeechSynthesisUtterance(nativeSafe);
          u.lang = fallbackLocale;
          u.rate = voice.fallbackRate ?? voice.speed;
          u.pitch = voice.fallbackPitch ?? 1.0;
          u.onend = u.onerror = () => resolve();
          speechSynthesis.speak(u);
        });
      } finally {
        stopCadence();
      }
    }
    recordTtsUsed({
      agentId: norm,
      engine: 'web',
      voiceId: `web:${fallbackLocale}`,
      ...(velvetVoiceId ? { requestedVelvetVoiceId: velvetVoiceId } : {}),
      ...(velvetFallbackReason ? { fallbackReason: velvetFallbackReason } : {}),
    });
    return {
      engine: 'web',
      voiceId: `web:${fallbackLocale}`,
      ...(velvetFallbackReason ? { fallbackReason: velvetFallbackReason } : {}),
    };
  } finally {
    if (mine === playbackSeq && !opts.keepMicMuted) {
      // No JS-side sleep before releasing: JarvisVoiceService's 450ms
      // TTS_TAIL_BUFFER_MS already provides the half-duplex cooldown, so the
      // next streamed sentence or standby resume starts without added delay.
      await muteMic(false);
    }
  }
}

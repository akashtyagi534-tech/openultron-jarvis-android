/**
 * Instant, Zero-Latency On-Device Local TTS for all 9 Jarvis Agents:
 *  - Routes ALL agent speech directly to built-in Android `TextToSpeech`
 *    (on phones) or Web `speechSynthesis` (on desktop/browser) with zero
 *    external server calls (no VelvetVoice, no ElevenLabs, no WebSocket wait,
 *    no HTTP 503 fallback banners).
 *  - Each agent has a distinct, pleasant, natural voice preset (preferring
 *    local `hi-IN` / `en-IN` voices with matched gender, warm pitch, and
 *    conversational pace).
 *
 * Legacy exported symbol names (`ELEVENLABS_*`, `getElevenLabsKey`, etc.) are
 * kept as lightweight compatibility shims so existing callers stay zero-regression.
 */
import { SecureKeys } from './secure-keys';
import { onPhone, speakNative, stopNative } from './phone';
import { UltronAutomation } from '../plugins/automation';
import { AGENT_IDS, normalizeAgentId, type AgentId } from './agents/registry';
import { stripLeadingForcedOpener } from './identity';
import { stripSpeechTags } from './tts/speechHumanizer';
import { attachElementAnalyser, startSimulatedCadence, stopSpeechLevel } from './tts/audioLevel';
import type { ThemeId } from './themes';

export type TtsProvider = 'local' | 'elevenlabs' | 'gemini';

export const ELEVENLABS_API_KEY = 'elevenlabs.apiKey';
export const GEMINI_TTS_KEY = 'gemini.tts.apiKey';
export const TTS_PROVIDER_KEY = 'jarvis.tts.provider.v1';
export const DILRUBA_DEFAULT_VOICE_ID = 'hi-IN-SwaraNeural';
const CLOUD_TTS_TIMEOUT_MS = 8000;
const VOICE_CONFIG_KEY = 'jarvis.local.voices.v3';
const LEGACY_EDGE_CONFIG_KEY = 'jarvis.edge.voices.v2';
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
  { id: 'hi-IN-SwaraNeural', label: 'Swara (Hindi · F)', locale: 'hi-IN', gender: 'F', style: 'Warm, sweet, smooth Hindi female' },
  { id: 'hi-IN-MadhurNeural', label: 'Madhur (Hindi · M)', locale: 'hi-IN', gender: 'M', style: 'Sharp, smooth Hindi male' },
  { id: 'en-IN-PrabhatNeural', label: 'Prabhat (India · M)', locale: 'en-IN', gender: 'M', style: 'Energetic, friendly Indian male' },
  { id: 'en-US-GuyNeural', label: 'Guy (US · M)', locale: 'en-IN', gender: 'M', style: 'Warm deep commanding male' },
  { id: 'en-IN-NeerjaNeural', label: 'Neerja (India · F)', locale: 'en-IN', gender: 'F', style: 'Clear, pleasant Indian female' },
  { id: 'en-US-AriaNeural', label: 'Aria (US · F)', locale: 'en-IN', gender: 'F', style: 'Crisp, warm female' },
  { id: 'en-GB-RyanNeural', label: 'Ryan (UK · M)', locale: 'en-IN', gender: 'M', style: 'Smooth, intelligent male' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia (UK · F)', locale: 'en-IN', gender: 'F', style: 'Calm, poised female' },
  { id: 'en-US-ChristopherNeural', label: 'Christopher (US · M)', locale: 'en-IN', gender: 'M', style: 'Bold, smooth deep male' },
];

export type AgentVoiceConfig = {
  /** Logical voice preset ID (used for UI compatibility & per-agent profile mapping). */
  voiceId: string;
  voiceName?: string;
  /** Preferred on-device TTS locale (`hi-IN` / `en-IN`). */
  lang?: string;
  /** Gender hint for Android / Web local TTS voice matching. */
  gender?: 'F' | 'M';
  /** Speech rate multiplier (0.70..1.30). */
  speed: number;
  /** Prosody pitch adjustment in percent (-20..+20). */
  pitchPct?: number;
  /** Legacy sliders retained for backward compatibility with stored overrides. */
  stability: number;
  similarityBoost?: number;
  style?: number;
  /** Local Android/Web TTS pitch & rate so all 9 agents stay distinct & pleasant. */
  fallbackPitch?: number;
  fallbackRate?: number;
  /** Retained for config compatibility; local TTS is always enabled. */
  enabled: boolean;
  /** Optional BYOK ElevenLabs Voice ID (used only when provider === 'elevenlabs'). */
  elevenLabsVoiceId?: string;
};

// 9 distinct, warm, conversational on-device voice presets tuned for Indian hi-IN / en-IN voices.
export const DEFAULT_AGENT_VOICES: Record<AgentId, AgentVoiceConfig> = {
  dilruba: {
    voiceId: 'hi-IN-SwaraNeural',
    voiceName: 'Swara (Hindi · F)',
    lang: 'hi-IN',
    gender: 'F',
    speed: 1.02,
    pitchPct: 6,
    stability: 0.38,
    similarityBoost: 0.78,
    style: 0.55,
    fallbackPitch: 1.08,
    fallbackRate: 1.02,
    enabled: true,
  },
  hacker: {
    voiceId: 'hi-IN-MadhurNeural',
    voiceName: 'Madhur (Hindi · M)',
    lang: 'hi-IN',
    gender: 'M',
    speed: 1.04,
    pitchPct: -4,
    stability: 0.45,
    similarityBoost: 0.75,
    style: 0.44,
    fallbackPitch: 0.91,
    fallbackRate: 1.04,
    enabled: true,
  },
  spidey: {
    voiceId: 'en-IN-PrabhatNeural',
    voiceName: 'Prabhat (India · M)',
    lang: 'en-IN',
    gender: 'M',
    speed: 1.07,
    pitchPct: 4,
    stability: 0.36,
    similarityBoost: 0.75,
    style: 0.55,
    fallbackPitch: 1.04,
    fallbackRate: 1.07,
    enabled: true,
  },
  thunder: {
    voiceId: 'en-US-GuyNeural',
    voiceName: 'Guy (India · M)',
    lang: 'en-IN',
    gender: 'M',
    speed: 0.99,
    pitchPct: -8,
    stability: 0.38,
    similarityBoost: 0.76,
    style: 0.62,
    fallbackPitch: 0.87,
    fallbackRate: 0.99,
    enabled: true,
  },
  vision: {
    voiceId: 'en-IN-NeerjaNeural',
    voiceName: 'Neerja (India · F)',
    lang: 'en-IN',
    gender: 'F',
    speed: 1.0,
    pitchPct: 2,
    stability: 0.46,
    similarityBoost: 0.76,
    style: 0.42,
    fallbackPitch: 1.04,
    fallbackRate: 1.0,
    enabled: true,
  },
  biz: {
    voiceId: 'en-US-AriaNeural',
    voiceName: 'Aria (India · F)',
    lang: 'en-IN',
    gender: 'F',
    speed: 1.03,
    pitchPct: -1,
    stability: 0.48,
    similarityBoost: 0.77,
    style: 0.4,
    fallbackPitch: 0.99,
    fallbackRate: 1.03,
    enabled: true,
  },
  jarvis: {
    voiceId: 'en-GB-RyanNeural',
    voiceName: 'Ryan (India · M)',
    lang: 'en-IN',
    gender: 'M',
    speed: 1.02,
    pitchPct: -2,
    stability: 0.48,
    similarityBoost: 0.76,
    style: 0.42,
    fallbackPitch: 0.95,
    fallbackRate: 1.02,
    enabled: true,
  },
  sentinel: {
    voiceId: 'en-GB-SoniaNeural',
    voiceName: 'Sonia (India · F)',
    lang: 'en-IN',
    gender: 'F',
    speed: 0.98,
    pitchPct: -4,
    stability: 0.5,
    similarityBoost: 0.78,
    style: 0.45,
    fallbackPitch: 0.95,
    fallbackRate: 0.98,
    enabled: true,
  },
  ultron: {
    voiceId: 'en-US-ChristopherNeural',
    voiceName: 'Christopher (India · M)',
    lang: 'en-IN',
    gender: 'M',
    speed: 0.97,
    pitchPct: -10,
    stability: 0.44,
    similarityBoost: 0.78,
    style: 0.58,
    fallbackPitch: 0.82,
    fallbackRate: 0.97,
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
    const row = saved[id];
    const leg = legacySaved[id];
    const candidateId = typeof row?.voiceId === 'string' ? row.voiceId.trim() : '';
    const isNeural = candidateId.includes('Neural');
    const voiceId = isNeural ? candidateId : def.voiceId;
    const opt = findEdgeOption(voiceId);
    const speed = clamp(Number(row?.speed ?? leg?.speed), 0.7, 1.3, def.speed);
    const pitchPct = Math.round(clamp(Number(row?.pitchPct), -20, 20, def.pitchPct ?? 0));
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
      fallbackPitch: clamp(
        Number(row?.fallbackPitch),
        0.65,
        1.35,
        row?.pitchPct !== undefined ? derivedPitch : (def.fallbackPitch ?? derivedPitch),
      ),
      fallbackRate: clamp(
        Number(row?.fallbackRate),
        0.7,
        1.3,
        row?.speed !== undefined ? speed : (def.fallbackRate ?? speed),
      ),
      enabled:
        typeof row?.enabled === 'boolean'
          ? row.enabled
          : typeof legacyEdge[id]?.enabled === 'boolean'
            ? legacyEdge[id].enabled
            : typeof leg?.enabled === 'boolean'
              ? leg.enabled
              : def.enabled,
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
    ...(patch.elevenLabsVoiceId !== undefined
      ? { elevenLabsVoiceId: patch.elevenLabsVoiceId.trim() }
      : cur.elevenLabsVoiceId
        ? { elevenLabsVoiceId: cur.elevenLabsVoiceId }
        : {}),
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

export function getTtsProvider(): TtsProvider {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(TTS_PROVIDER_KEY) : null;
    if (raw === 'elevenlabs' || raw === 'gemini' || raw === 'local') return raw;
  } catch {
    // ignore
  }
  return 'local';
}

export function setTtsProvider(provider: TtsProvider): TtsProvider {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(TTS_PROVIDER_KEY, provider);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ELEVENLABS_CHANGED_EVENT));
  } catch {
    // ignore
  }
  return provider;
}

export async function getGeminiTtsKey(): Promise<string> {
  try {
    const { value } = await SecureKeys.get({ key: GEMINI_TTS_KEY });
    return (value ?? '').trim();
  } catch {
    return '';
  }
}

export async function setGeminiTtsKey(key: string): Promise<void> {
  const clean = key.trim();
  if (clean) await SecureKeys.set({ key: GEMINI_TTS_KEY, value: clean });
  else await SecureKeys.remove({ key: GEMINI_TTS_KEY });
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ELEVENLABS_CHANGED_EVENT));
}

// Optional BYOK ElevenLabs key helpers (never called when provider === 'local').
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
let activeAudioEl: HTMLAudioElement | null = null;

export function stopAgentSpeech(): void {
  playbackSeq += 1;
  stopSpeechLevel();
  if (activeAudioEl) {
    try {
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }
  if (onPhone()) {
    // Release the native half-duplex guard even when speech is interrupted
    // mid-utterance (otherwise JarvisVoiceService would stay in SPEAKING).
    void UltronAutomation.setJarvisSpeaking({ speaking: false }).catch(() => undefined);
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
  engine: 'velvet' | 'edge' | 'native' | 'web' | 'elevenlabs' | 'gemini';
  voiceId?: string;
  fallbackReason?: string;
};

export type SpeakAsAgentOptions = {
  /** True when chaining the next sentence inside one active reply (skips stop/mic churn). */
  skipPreStop?: boolean;
  /** Keep the native speaking lock held until the caller releases it after the last queued sentence. */
  keepMicMuted?: boolean;
  /** Optional per-call voice overrides (used by AI Team Meeting personas). */
  pitch?: number;
  rate?: number;
  preferFemale?: boolean;
  lang?: string;
  /** Optional provider override for Live Preview in Settings. */
  providerOverride?: TtsProvider;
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

async function playAudioBlobWithLevel(blob: Blob, agentId: AgentId, text: string, mine: number): Promise<void> {
  if (typeof Audio === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('Audio playback unavailable in this environment.');
  }
  const url = URL.createObjectURL(blob);
  const el = new Audio(url);
  activeAudioEl = el;
  const detach = attachElementAnalyser(el, agentId, text);
  try {
    await new Promise<void>((resolve, reject) => {
      el.onended = () => resolve();
      el.onerror = () => reject(new Error('Audio element playback failed.'));
      if (mine !== playbackSeq) {
        resolve();
        return;
      }
      void el.play().catch(reject);
    });
  } finally {
    detach();
    if (activeAudioEl === el) activeAudioEl = null;
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

async function trySpeakElevenLabs(
  text: string,
  voice: AgentVoiceConfig,
  agentId: AgentId,
  mine: number,
): Promise<{ ok: true; voiceId: string } | { ok: false; reason: string }> {
  const apiKey = await getElevenLabsKey();
  if (!apiKey) return { ok: false, reason: 'ElevenLabs API key not set' };
  const voiceId = (voice.elevenLabsVoiceId || '').trim() || 'EXAVITQu4vr4xnSDxMaL';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CLOUD_TTS_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      signal: ac.signal,
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: text.slice(0, 600),
        model_id: 'eleven_multilingual_v2',
        voice_settings: {
          stability: voice.stability ?? 0.45,
          similarity_boost: voice.similarityBoost ?? 0.78,
          style: voice.style ?? 0.5,
        },
      }),
    });
    if (!res.ok) return { ok: false, reason: `ElevenLabs HTTP ${res.status}` };
    const blob = await res.blob();
    if (mine !== playbackSeq) return { ok: true, voiceId };
    await playAudioBlobWithLevel(blob, agentId, text, mine);
    return { ok: true, voiceId };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

function pcmBase64ToWavBlob(b64: string, sampleRate = 24000): Blob {
  const bin = atob(b64);
  const pcmLen = bin.length;
  const buf = new ArrayBuffer(44 + pcmLen);
  const v = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  v.setUint32(4, 36 + pcmLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  writeStr(36, 'data');
  v.setUint32(40, pcmLen, true);
  const bytes = new Uint8Array(buf, 44);
  for (let i = 0; i < pcmLen; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([buf], { type: 'audio/wav' });
}

async function trySpeakGeminiAudio(
  text: string,
  voice: AgentVoiceConfig,
  agentId: AgentId,
  mine: number,
): Promise<{ ok: true; voiceId: string } | { ok: false; reason: string }> {
  const apiKey = await getGeminiTtsKey();
  if (!apiKey) return { ok: false, reason: 'Gemini API key not set' };
  const voiceName = voice.gender === 'F' ? 'Aoede' : 'Charon';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CLOUD_TTS_TIMEOUT_MS);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      signal: ac.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: text.slice(0, 600) }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
        },
      }),
    });
    if (!res.ok) return { ok: false, reason: `Gemini TTS HTTP ${res.status}` };
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>;
    };
    const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    if (!inline?.data) return { ok: false, reason: 'Gemini TTS returned no audio data' };
    const mime = (inline.mimeType || '').toLowerCase();
    const blob = mime.includes('pcm') || !mime.includes('wav')
      ? pcmBase64ToWavBlob(inline.data, 24000)
      : new Blob([Uint8Array.from(atob(inline.data), (c) => c.charCodeAt(0))], { type: 'audio/wav' });
    if (mine !== playbackSeq) return { ok: true, voiceId: voiceName };
    await playAudioBlobWithLevel(blob, agentId, text, mine);
    return { ok: true, voiceId: voiceName };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Speak as any of the 9 agents.
 * Default provider is `'local'` (instant on-device Android `TextToSpeech` / Web
 * `speechSynthesis`, ZERO network fetches, zero HTTP 503 banners).
 * Opt-in `'elevenlabs'` and `'gemini'` providers always fall back cleanly to
 * local TTS on missing key, timeout, or HTTP error.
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

    const provider = opts.providerOverride ?? getTtsProvider();
    let fallbackReason: string | undefined;
    if (provider === 'elevenlabs') {
      const el = await trySpeakElevenLabs(nativeSafe, voice, norm, mine);
      if (el.ok) {
        recordTtsUsed({ agentId: norm, engine: 'elevenlabs', voiceId: el.voiceId });
        return { engine: 'elevenlabs', voiceId: el.voiceId };
      }
      fallbackReason = el.reason;
    } else if (provider === 'gemini') {
      const gm = await trySpeakGeminiAudio(nativeSafe, voice, norm, mine);
      if (gm.ok) {
        recordTtsUsed({ agentId: norm, engine: 'gemini', voiceId: gm.voiceId });
        return { engine: 'gemini', voiceId: gm.voiceId };
      }
      fallbackReason = gm.reason;
    }

    const hasDevanagari = /[\u0900-\u097f]/.test(nativeSafe);
    const effectivePitch = opts.pitch ?? voice.fallbackPitch ?? 1.0;
    const effectiveRate = opts.rate ?? voice.fallbackRate ?? voice.speed;
    const effectiveFemale = opts.preferFemale ?? voice.gender === 'F';
    const preferredLocale =
      opts.lang ||
      (hasDevanagari || voice.lang === 'hi-IN'
        ? 'hi-IN'
        : lang === 'hi-IN'
          ? 'en-IN'
          : (voice.lang || 'en-IN'));

    // Primary default engine on Android: instant on-device built-in TextToSpeech.
    if (onPhone()) {
      const nativeId = `android-tts:${preferredLocale}:${effectiveFemale ? 'F' : 'M'}:${norm}`;
      const stopCadence = startSimulatedCadence(norm, nativeSafe);
      try {
        for (const chunk of chunks) {
          if (mine !== playbackSeq) break;
          await speakNative(chunk, preferredLocale, {
            pitch: effectivePitch,
            rate: effectiveRate,
            preferFemale: effectiveFemale,
            agentId: norm,
          }).catch(() => undefined);
        }
      } finally {
        stopCadence();
      }
      recordTtsUsed({
        agentId: norm,
        engine: 'native',
        voiceId: nativeId,
        ...(fallbackReason ? { fallbackReason } : {}),
      });
      return {
        engine: 'native',
        voiceId: nativeId,
        ...(fallbackReason ? { fallbackReason } : {}),
      };
    }

    // Web preview / desktop browser: instant local speechSynthesis with gender & locale match.
    if (typeof speechSynthesis !== 'undefined') {
      const stopCadence = startSimulatedCadence(norm, nativeSafe);
      try {
        await new Promise<void>((resolve) => {
          const u = new SpeechSynthesisUtterance(nativeSafe);
          try {
            const avail = speechSynthesis.getVoices();
            const target = preferredLocale.toLowerCase();
            const base = target.split('-')[0];
            const preferF = effectiveFemale;
            const fRe = /\b(female|woman|girl|sara|aditi|kalpana|heera|lekha|priya|kavya|neerja|swara|aria|sonia|samantha|zira)\b/i;
            const mRe = /\b(male|man|boy|rishi|amit|deepak|rohan|prabhat|madhur|ryan|guy|christopher|daniel|david|mark)\b/i;
            const wantRe = preferF ? fRe : mRe;
            const hit =
              avail.find((v) => v.lang.toLowerCase() === target && wantRe.test(v.name)) ||
              avail.find((v) => v.lang.toLowerCase().startsWith(base) && wantRe.test(v.name)) ||
              avail.find((v) => (v.lang.toLowerCase() === 'hi-in' || v.lang.toLowerCase() === 'en-in') && wantRe.test(v.name)) ||
              avail.find((v) => v.lang.toLowerCase() === target) ||
              avail.find((v) => v.lang.toLowerCase().startsWith(base));
            if (hit) u.voice = hit;
            u.lang = hit?.lang || preferredLocale;
          } catch {
            u.lang = preferredLocale;
          }
          u.rate = effectiveRate;
          u.pitch = effectivePitch;
          u.onend = u.onerror = () => resolve();
          speechSynthesis.speak(u);
        });
      } finally {
        stopCadence();
      }
    }
    const webId = `web:${preferredLocale}:${effectiveFemale ? 'F' : 'M'}:${norm}`;
    recordTtsUsed({
      agentId: norm,
      engine: 'web',
      voiceId: webId,
      ...(fallbackReason ? { fallbackReason } : {}),
    });
    return {
      engine: 'web',
      voiceId: webId,
      ...(fallbackReason ? { fallbackReason } : {}),
    };
  } finally {
    if (mine === playbackSeq && !opts.keepMicMuted) {
      await muteMic(false);
    }
  }
}

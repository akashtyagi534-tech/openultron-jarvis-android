/**
 * ElevenLabs Multi-Voice TTS for all 9 Jarvis Agents with:
 *  - Secure Android Keystore storage (never hardcoded)
 *  - 9 completely distinct default Voice IDs + dynamic GET /v1/voices assignment
 *  - "Test All 9 Voices" preview support with cancel control
 *  - Automatic fallback to Android native TTS when key is missing, out of quota, or offline.
 */
import { SecureKeys } from './secure-keys';
import { onPhone, speakNative, stopNative } from './phone';
import { UltronAutomation } from '../plugins/automation';
import { AGENT_IDS, normalizeAgentId, type AgentId } from './agents/registry';
import { humanizeSpeech, stripSpeechTags } from './tts/speechHumanizer';
import { attachElementAnalyser, startSimulatedCadence, stopSpeechLevel } from './tts/audioLevel';
import type { ThemeId } from './themes';

export const ELEVENLABS_API_KEY = 'elevenlabs.apiKey';
const VOICE_CONFIG_KEY = 'jarvis.elevenlabs.voices.v4';
const LEGACY_VOICE_CONFIG_KEY = 'jarvis.elevenlabs.voices.v3';
export const ELEVENLABS_CHANGED_EVENT = 'jarvis:elevenlabs-changed';

export type AgentVoiceConfig = {
  voiceId: string;
  voiceName?: string;
  stability: number; // 0..1
  similarityBoost?: number; // 0..1
  style?: number; // 0..1
  speed: number; // 0.7..1.2
  /** Fallback pitch/rate on Android native TTS so all 9 voices stay distinct offline. */
  fallbackPitch?: number;
  fallbackRate?: number;
  enabled: boolean;
};

// Strictly gender-matched: 1 soft expressive Female (Dilruba) + 8 distinct Males.
export const DEFAULT_AGENT_VOICES: Record<AgentId, AgentVoiceConfig> = {
  jarvis: { voiceId: 'JBFqnCBsd6RMkjVDRZzb', voiceName: 'George (M)', stability: 0.48, similarityBoost: 0.76, style: 0.42, speed: 1.0, fallbackPitch: 0.98, fallbackRate: 0.98, enabled: true },
  ultron: { voiceId: 'onwK4e9ZLuTAKqWW03F9', voiceName: 'Daniel (M)', stability: 0.44, similarityBoost: 0.78, style: 0.58, speed: 0.91, fallbackPitch: 0.76, fallbackRate: 0.9, enabled: true },
  spidey: { voiceId: 'TX3LPaxmHKxFdv7VOQHJ', voiceName: 'Liam (M)', stability: 0.36, similarityBoost: 0.75, style: 0.55, speed: 1.08, fallbackPitch: 1.06, fallbackRate: 1.08, enabled: true },
  thunder: { voiceId: 'N2lVS1w4EtoT3dr4eOWO', voiceName: 'Callum (M)', stability: 0.38, similarityBoost: 0.76, style: 0.62, speed: 1.03, fallbackPitch: 0.88, fallbackRate: 1.04, enabled: true },
  vision: { voiceId: 'nPczCjzI2devNBz1zQrb', voiceName: 'Brian (M)', stability: 0.46, similarityBoost: 0.76, style: 0.42, speed: 0.97, fallbackPitch: 0.92, fallbackRate: 0.95, enabled: true },
  hacker: { voiceId: 'IKne3meq5aSn9XLyUdCD', voiceName: 'Charlie (M)', stability: 0.45, similarityBoost: 0.75, style: 0.44, speed: 0.99, fallbackPitch: 1.02, fallbackRate: 0.97, enabled: true },
  biz: { voiceId: 'pNInz6obpgDQGcFmaJgB', voiceName: 'Adam (M)', stability: 0.48, similarityBoost: 0.77, style: 0.4, speed: 1.01, fallbackPitch: 0.84, fallbackRate: 1.01, enabled: true },
  sentinel: { voiceId: 'cjVigY5qzO86Huf0OWal', voiceName: 'Eric (M)', stability: 0.5, similarityBoost: 0.78, style: 0.45, speed: 0.95, fallbackPitch: 0.8, fallbackRate: 0.93, enabled: true },
  dilruba: { voiceId: 'XrExE9yKIg1WjnnlVkGX', voiceName: 'Matilda (F)', stability: 0.38, similarityBoost: 0.78, style: 0.55, speed: 0.94, fallbackPitch: 1.18, fallbackRate: 0.95, enabled: true },
};

let lastVoiceErrorText = '';
export function getLastVoiceError(): string {
  return lastVoiceErrorText;
}

function clamp(v: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

export function loadVoiceConfigs(): Record<AgentId, AgentVoiceConfig> {
  const out = {} as Record<AgentId, AgentVoiceConfig>;
  let saved: Record<string, Partial<AgentVoiceConfig>> = {};
  try {
    const raw = localStorage.getItem(VOICE_CONFIG_KEY) ?? localStorage.getItem(LEGACY_VOICE_CONFIG_KEY) ?? '{}';
    saved = JSON.parse(raw) as typeof saved;
  } catch {
    saved = {};
  }
  for (const id of AGENT_IDS) {
    const def = DEFAULT_AGENT_VOICES[id];
    const row = saved[id] ?? (id === 'hacker' ? saved.memory : undefined);
    out[id] = {
      voiceId: typeof row?.voiceId === 'string' && row.voiceId.trim() ? row.voiceId.trim() : def.voiceId,
      voiceName: typeof row?.voiceName === 'string' && row.voiceName.trim() ? row.voiceName.trim() : def.voiceName,
      stability: clamp(Number(row?.stability), 0, 1, def.stability),
      similarityBoost: clamp(Number(row?.similarityBoost), 0, 1, def.similarityBoost ?? 0.76),
      style: clamp(Number(row?.style), 0, 1, def.style ?? 0.45),
      speed: clamp(Number(row?.speed), 0.7, 1.2, def.speed),
      fallbackPitch: clamp(Number(row?.fallbackPitch), 0.65, 1.35, def.fallbackPitch ?? 1.0),
      fallbackRate: clamp(Number(row?.fallbackRate), 0.7, 1.3, def.fallbackRate ?? def.speed),
      enabled: typeof row?.enabled === 'boolean' ? row.enabled : def.enabled,
    };
  }
  return out;
}

export function saveAgentVoice(agentId: AgentId | ThemeId, patch: Partial<AgentVoiceConfig>): Record<AgentId, AgentVoiceConfig> {
  const norm = normalizeAgentId(agentId);
  const all = loadVoiceConfigs();
  const cur = all[norm];
  all[norm] = {
    voiceId: typeof patch.voiceId === 'string' ? (patch.voiceId.trim() || DEFAULT_AGENT_VOICES[norm].voiceId) : cur.voiceId,
    voiceName: typeof patch.voiceName === 'string' ? patch.voiceName.trim() : cur.voiceName,
    stability: patch.stability !== undefined ? clamp(patch.stability, 0, 1, cur.stability) : cur.stability,
    speed: patch.speed !== undefined ? clamp(patch.speed, 0.7, 1.2, cur.speed) : cur.speed,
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

/**
 * Fetches available voices from GET /v1/voices and ensures all 9 agents get
 * distinct non-overlapping voices matched by style/gender where possible.
 */
export async function fetchAndAssignElevenLabsVoices(apiKey?: string): Promise<{
  assigned: number;
  voices: RemoteVoice[];
}> {
  const key = (apiKey ?? (await getElevenLabsKey())).trim();
  if (!key) return { assigned: 0, voices: [] };
  const res = await fetch('https://api.elevenlabs.io/v1/voices', {
    headers: { 'xi-api-key': key },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`ElevenLabs voices HTTP ${res.status}`);
  const data = (await res.json()) as { voices?: RemoteVoice[] };
  const list = Array.isArray(data.voices) ? data.voices.filter((v) => v?.voice_id) : [];
  if (!list.length) return { assigned: 0, voices: [] };

  const used = new Set<string>();
  const pick = (pred: (v: RemoteVoice) => boolean): RemoteVoice | undefined => {
    const match = list.find((v) => !used.has(v.voice_id) && pred(v));
    if (match) {
      used.add(match.voice_id);
      return match;
    }
    const anyFree = list.find((v) => !used.has(v.voice_id));
    if (anyFree) used.add(anyFree.voice_id);
    return anyFree;
  };

  const labelStr = (v: RemoteVoice) =>
    `${v.name} ${Object.values(v.labels ?? {}).join(' ')}`.toLowerCase();
  const isFemale = (v: RemoteVoice) =>
    (v.labels?.gender || '').toLowerCase() === 'female' ||
    /\b(female|woman|girl|rachel|matilda|bella|lily|sarah|charlotte|aria)\b/.test(labelStr(v));
  const isMale = (v: RemoteVoice) =>
    (v.labels?.gender || '').toLowerCase() === 'male' ||
    (!isFemale(v) && /\b(male|man|boy|george|daniel|liam|callum|brian|charlie|adam|eric|clyde)\b/.test(labelStr(v)));

  const pickStrict = (wantFemale: boolean, pred: (v: RemoteVoice) => boolean): RemoteVoice | undefined => {
    const genderMatch = (v: RemoteVoice) => (wantFemale ? isFemale(v) : isMale(v));
    const exact = list.find((v) => !used.has(v.voice_id) && genderMatch(v) && pred(v));
    if (exact) {
      used.add(exact.voice_id);
      return exact;
    }
    const byGender = list.find((v) => !used.has(v.voice_id) && genderMatch(v));
    if (byGender) {
      used.add(byGender.voice_id);
      return byGender;
    }
    return pick(pred);
  };

  const selectors: Record<AgentId, (v: RemoteVoice) => boolean> = {
    dilruba: (v) => /soft|warm|roman|express|hindi|rachel|matilda|bella/.test(labelStr(v)),
    jarvis: (v) => /british|calm|george|neutral/.test(labelStr(v)),
    ultron: (v) => /deep|intense|command|bold|daniel/.test(labelStr(v)),
    spidey: (v) => /young|energet|sharp|liam|ethan/.test(labelStr(v)),
    thunder: (v) => /dramat|narra|punch|callum|strong/.test(labelStr(v)),
    vision: (v) => /smooth|calm|analy|brian|neutral/.test(labelStr(v)),
    hacker: (v) => /sharp|focus|tech|charlie|warm|clear/.test(labelStr(v)),
    biz: (v) => /profess|news|corpor|adam|confident/.test(labelStr(v)),
    sentinel: (v) => /firm|authorit|eric|clyde|steady/.test(labelStr(v)),
  };

  const current = loadVoiceConfigs();
  let assigned = 0;
  // Strictly prioritize Dilruba (female) first, then assign 8 distinct male voices.
  const order: AgentId[] = ['dilruba', 'jarvis', 'ultron', 'spidey', 'thunder', 'vision', 'hacker', 'biz', 'sentinel'];
  for (const id of order) {
    const chosen = pickStrict(id === 'dilruba', selectors[id]);
    if (chosen) {
      current[id] = {
        ...current[id],
        voiceId: chosen.voice_id,
        voiceName: chosen.name,
      };
      assigned++;
    }
  }
  try {
    localStorage.setItem(VOICE_CONFIG_KEY, JSON.stringify(current));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ELEVENLABS_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
  return { assigned, voices: list };
}

let activeAudio: HTMLAudioElement | null = null;
let activeUrl: string | null = null;
let activeAbort: AbortController | null = null;
let playbackSeq = 0;

export function stopAgentSpeech(): void {
  playbackSeq += 1;
  stopSpeechLevel();
  if (activeAudio) {
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.pause();
    activeAudio.src = '';
    activeAudio = null;
  }
  if (activeUrl) {
    URL.revokeObjectURL(activeUrl);
    activeUrl = null;
  }
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (onPhone()) stopNative();
  else if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

export async function synthesizeElevenLabs(
  text: string,
  voice: AgentVoiceConfig,
  apiKey: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice.voiceId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
      'xi-api-key': apiKey,
    },
    body: JSON.stringify({
      text: text.slice(0, 900),
      model_id: 'eleven_multilingual_v2',
      voice_settings: {
        stability: voice.stability,
        similarity_boost: voice.similarityBoost ?? 0.78,
        style: voice.style ?? 0.45,
        use_speaker_boost: true,
        speed: voice.speed,
      },
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`ElevenLabs HTTP ${res.status}`);
  }
  const blob = await res.blob();
  if (!blob.size) throw new Error('ElevenLabs returned empty audio.');
  return blob;
}

export type SpeakResult = { engine: 'elevenlabs' | 'native' | 'web'; fallbackReason?: string };

/**
 * Speak as any of the 9 agents. Uses Speech Humanizer for natural pacing/pauses,
 * strictly strips audio tags before Android TTS fallback, applies gender-matched
 * pitch/rate fallback, and enforces a ~300ms tail buffer before unmuting the mic.
 */
export async function speakAsAgent(
  text: string,
  agentId: AgentId | ThemeId = 'jarvis',
  lang = 'hi-IN',
): Promise<SpeakResult> {
  const raw = text.trim();
  if (!raw) return { engine: 'native' };
  const norm = normalizeAgentId(agentId);
  const mine = ++playbackSeq;
  stopAgentSpeech();
  playbackSeq = mine;

  const muteMic = async (speaking: boolean) => {
    if (onPhone()) await UltronAutomation.setJarvisSpeaking({ speaking }).catch(() => undefined);
  };

  await muteMic(true);
  let fallbackReason: string | undefined;
  try {
    const voice = loadVoiceConfigs()[norm];
    const humanized = humanizeSpeech(raw, norm, { allowAudioTags: false });
    const nativeSafe = stripSpeechTags(raw);
    const apiKey = await getElevenLabsKey();
    if (apiKey && voice.enabled && voice.voiceId) {
      try {
        const ac = new AbortController();
        activeAbort = ac;
        const blob = await synthesizeElevenLabs(humanized || nativeSafe, voice, apiKey, ac.signal);
        if (mine !== playbackSeq) return { engine: 'elevenlabs' };
        lastVoiceErrorText = '';
        const url = URL.createObjectURL(blob);
        activeUrl = url;
        const el = new Audio(url);
        activeAudio = el;
        const stopLevel = attachElementAnalyser(el, norm, nativeSafe);
        try {
          await new Promise<void>((resolve, reject) => {
            el.onended = () => resolve();
            el.onerror = () => reject(new Error('Audio playback failed'));
            void el.play().catch(reject);
          });
        } finally {
          stopLevel();
        }
        return { engine: 'elevenlabs' };
      } catch (e) {
        if (mine !== playbackSeq) return { engine: 'elevenlabs' };
        fallbackReason = e instanceof Error ? e.message : String(e);
        lastVoiceErrorText = `${norm.toUpperCase()}: ${fallbackReason}`;
      } finally {
        if (activeUrl) {
          URL.revokeObjectURL(activeUrl);
          activeUrl = null;
        }
        activeAudio = null;
        activeAbort = null;
      }
    }

    if (onPhone()) {
      const stopCadence = startSimulatedCadence(norm, nativeSafe);
      try {
        await speakNative(nativeSafe, /[\u0900-\u097f]/.test(nativeSafe) ? 'hi-IN' : lang, {
          pitch: voice.fallbackPitch ?? 1.0,
          rate: voice.fallbackRate ?? voice.speed,
        }).catch(() => undefined);
      } finally {
        stopCadence();
      }
      return { engine: 'native', fallbackReason };
    }
    if (typeof speechSynthesis !== 'undefined') {
      const stopCadence = startSimulatedCadence(norm, nativeSafe);
      try {
        await new Promise<void>((resolve) => {
          const u = new SpeechSynthesisUtterance(nativeSafe);
          u.lang = /[\u0900-\u097f]/.test(nativeSafe) ? 'hi-IN' : lang;
          u.rate = voice.fallbackRate ?? voice.speed;
          u.pitch = voice.fallbackPitch ?? 1.0;
          u.onend = u.onerror = () => resolve();
          speechSynthesis.speak(u);
        });
      } finally {
        stopCadence();
      }
    }
    return { engine: 'web', fallbackReason };
  } finally {
    if (mine === playbackSeq) {
      // Short tail buffer prevents room echo from re-triggering SpeechRecognizer.
      await new Promise((r) => setTimeout(r, 280));
      await muteMic(false);
    }
  }
}

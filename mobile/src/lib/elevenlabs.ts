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
import type { ThemeId } from './themes';

export const ELEVENLABS_API_KEY = 'elevenlabs.apiKey';
const VOICE_CONFIG_KEY = 'jarvis.elevenlabs.voices.v2';
export const ELEVENLABS_CHANGED_EVENT = 'jarvis:elevenlabs-changed';

export type AgentVoiceConfig = {
  voiceId: string;
  voiceName?: string;
  stability: number; // 0..1
  speed: number; // 0.7..1.2
  enabled: boolean;
};

// 9 completely distinct premade ElevenLabs Voice IDs (none share a voice).
export const DEFAULT_AGENT_VOICES: Record<AgentId, AgentVoiceConfig> = {
  jarvis: { voiceId: 'JBFqnCBsd6RMkjVDRZzb', voiceName: 'George', stability: 0.6, speed: 1.0, enabled: true },
  ultron: { voiceId: 'onwK4e9ZLuTAKqWW03F9', voiceName: 'Daniel', stability: 0.7, speed: 0.94, enabled: true },
  spidey: { voiceId: 'TX3LPaxmHKxFdv7VOQHJ', voiceName: 'Liam', stability: 0.4, speed: 1.08, enabled: true },
  thunder: { voiceId: 'N2lVS1w4EtoT3dr4eOWO', voiceName: 'Callum', stability: 0.45, speed: 1.04, enabled: true },
  vision: { voiceId: 'nPczCjzI2devNBz1zQrb', voiceName: 'Brian', stability: 0.62, speed: 0.97, enabled: true },
  memory: { voiceId: 'pFZP5JQG7iQjIQuC4Bku', voiceName: 'Lily', stability: 0.56, speed: 1.0, enabled: true },
  biz: { voiceId: 'EXAVITQu4vr4xnSDxMaL', voiceName: 'Sarah', stability: 0.58, speed: 1.01, enabled: true },
  sentinel: { voiceId: 'cjVigY5qzO86Huf0OWal', voiceName: 'Eric', stability: 0.72, speed: 0.96, enabled: true },
  dilruba: { voiceId: 'XrExE9yKIg1WjnnlVkGX', voiceName: 'Matilda', stability: 0.42, speed: 0.95, enabled: true },
};

function clamp(v: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

export function loadVoiceConfigs(): Record<AgentId, AgentVoiceConfig> {
  const out = {} as Record<AgentId, AgentVoiceConfig>;
  let saved: Partial<Record<AgentId, Partial<AgentVoiceConfig>>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(VOICE_CONFIG_KEY) || '{}') as typeof saved;
  } catch {
    saved = {};
  }
  for (const id of AGENT_IDS) {
    const def = DEFAULT_AGENT_VOICES[id];
    const row = saved[id];
    out[id] = {
      voiceId: typeof row?.voiceId === 'string' && row.voiceId.trim() ? row.voiceId.trim() : def.voiceId,
      voiceName: typeof row?.voiceName === 'string' && row.voiceName.trim() ? row.voiceName.trim() : def.voiceName,
      stability: clamp(Number(row?.stability), 0, 1, def.stability),
      speed: clamp(Number(row?.speed), 0.7, 1.2, def.speed),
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

  const selectors: Record<AgentId, (v: RemoteVoice) => boolean> = {
    dilruba: (v) => /\bfemale\b|soft|warm|roman|express|hindi|rachel|matilda|bella/.test(labelStr(v)),
    jarvis: (v) => /\bmale\b|british|calm|george|daniel|neutral/.test(labelStr(v)),
    ultron: (v) => /\bmale\b|deep|intense|command|bold|authorit/.test(labelStr(v)),
    spidey: (v) => /\bmale\b|young|energet|sharp|liam|ethan/.test(labelStr(v)),
    thunder: (v) => /dramat|narra|punch|callum|strong/.test(labelStr(v)),
    vision: (v) => /smooth|calm|analy|brian|neutral/.test(labelStr(v)),
    memory: (v) => /\bfemale\b|warm|clear|lily|charlotte/.test(labelStr(v)),
    biz: (v) => /profess|news|corpor|sarah|adam/.test(labelStr(v)),
    sentinel: (v) => /\bmale\b|firm|authorit|eric|clyde/.test(labelStr(v)),
  };

  const current = loadVoiceConfigs();
  let assigned = 0;
  // Prioritize Dilruba & Jarvis first so they always receive best-fit voices.
  const order: AgentId[] = ['dilruba', 'jarvis', 'ultron', 'spidey', 'thunder', 'vision', 'memory', 'biz', 'sentinel'];
  for (const id of order) {
    const chosen = pick(selectors[id]);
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
      text: text.slice(0, 800),
      model_id: 'eleven_multilingual_v2',
      voice_settings: {
        stability: voice.stability,
        similarity_boost: 0.78,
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
 * Speak as any of the 9 agents. Tries ElevenLabs first when a key is saved and
 * voice is enabled; seamlessly falls back to Android native TTS / Web Speech.
 */
export async function speakAsAgent(
  text: string,
  agentId: AgentId | ThemeId = 'jarvis',
  lang = 'hi-IN',
): Promise<SpeakResult> {
  const clean = text.trim();
  if (!clean) return { engine: 'native' };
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
    const apiKey = await getElevenLabsKey();
    if (apiKey && voice.enabled && voice.voiceId) {
      try {
        const ac = new AbortController();
        activeAbort = ac;
        const blob = await synthesizeElevenLabs(clean, voice, apiKey, ac.signal);
        if (mine !== playbackSeq) return { engine: 'elevenlabs' };
        const url = URL.createObjectURL(blob);
        activeUrl = url;
        const el = new Audio(url);
        activeAudio = el;
        await new Promise<void>((resolve, reject) => {
          el.onended = () => resolve();
          el.onerror = () => reject(new Error('Audio playback failed'));
          void el.play().catch(reject);
        });
        return { engine: 'elevenlabs' };
      } catch (e) {
        if (mine !== playbackSeq) return { engine: 'elevenlabs' };
        fallbackReason = e instanceof Error ? e.message : String(e);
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
      await speakNative(clean, /[\u0900-\u097f]/.test(clean) ? 'hi-IN' : lang).catch(() => undefined);
      return { engine: 'native', fallbackReason };
    }
    if (typeof speechSynthesis !== 'undefined') {
      await new Promise<void>((resolve) => {
        const u = new SpeechSynthesisUtterance(clean);
        u.lang = /[\u0900-\u097f]/.test(clean) ? 'hi-IN' : lang;
        u.rate = voice.speed;
        u.onend = u.onerror = () => resolve();
        speechSynthesis.speak(u);
      });
    }
    return { engine: 'web', fallbackReason };
  } finally {
    if (mine === playbackSeq) await muteMic(false);
  }
}

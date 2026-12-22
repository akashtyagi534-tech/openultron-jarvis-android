/**
 * ElevenLabs Multi-Voice TTS with Android Keystore key storage and automatic
 * fallback to Android native TTS when the key is missing, out of quota, or offline.
 */
import { SecureKeys } from './secure-keys';
import { onPhone, speakNative, stopNative } from './phone';
import { UltronAutomation } from '../plugins/automation';
import type { ThemeId } from './themes';

export const ELEVENLABS_API_KEY = 'elevenlabs.apiKey';
const VOICE_CONFIG_KEY = 'jarvis.elevenlabs.voices';
export const ELEVENLABS_CHANGED_EVENT = 'jarvis:elevenlabs-changed';

export type AgentVoiceConfig = {
  voiceId: string;
  stability: number; // 0..1
  speed: number; // 0.7..1.2
  enabled: boolean;
};

// Distinct default ElevenLabs premade voice IDs (all user-editable in Settings / Agents & Pipeline).
export const DEFAULT_AGENT_VOICES: Record<ThemeId, AgentVoiceConfig> = {
  jarvis: { voiceId: 'JBFqnCBsd6RMkjVDRZzb', stability: 0.55, speed: 1.0, enabled: true }, // George (commanding British)
  spider: { voiceId: 'TX3LPaxmHKxFdv7VOQHJ', stability: 0.4, speed: 1.08, enabled: true }, // Liam (energetic)
  thunder: { voiceId: 'N2lVS1w4EtoT3dr4eOWO', stability: 0.45, speed: 1.02, enabled: true }, // Callum (bold studio)
  doom: { voiceId: 'onwK4e9ZLuTAKqWW03F9', stability: 0.65, speed: 0.96, enabled: true }, // Daniel (authoritative)
  ultron: { voiceId: 'nPczCjzI2devNBz1zQrb', stability: 0.6, speed: 0.95, enabled: true }, // Brian (deep analyst)
  neon: { voiceId: 'pFZP5JQG7iQjIQuC4Bku', stability: 0.55, speed: 1.0, enabled: true }, // Lily (clear memory keeper)
  violet: { voiceId: 'EXAVITQu4vr4xnSDxMaL', stability: 0.5, speed: 1.02, enabled: true }, // Sarah (crisp business)
  emerald: { voiceId: 'cjVigY5qzO86Huf0OWal', stability: 0.68, speed: 0.98, enabled: true }, // Eric (calm sentinel)
};

function clamp(v: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

export function loadVoiceConfigs(): Record<ThemeId, AgentVoiceConfig> {
  const out = {} as Record<ThemeId, AgentVoiceConfig>;
  let saved: Partial<Record<ThemeId, Partial<AgentVoiceConfig>>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(VOICE_CONFIG_KEY) || '{}') as typeof saved;
  } catch {
    saved = {};
  }
  for (const id of Object.keys(DEFAULT_AGENT_VOICES) as ThemeId[]) {
    const def = DEFAULT_AGENT_VOICES[id];
    const row = saved[id];
    out[id] = {
      voiceId: typeof row?.voiceId === 'string' && row.voiceId.trim() ? row.voiceId.trim() : def.voiceId,
      stability: clamp(Number(row?.stability), 0, 1, def.stability),
      speed: clamp(Number(row?.speed), 0.7, 1.2, def.speed),
      enabled: typeof row?.enabled === 'boolean' ? row.enabled : def.enabled,
    };
  }
  return out;
}

export function saveAgentVoice(agentId: ThemeId, patch: Partial<AgentVoiceConfig>): Record<ThemeId, AgentVoiceConfig> {
  const all = loadVoiceConfigs();
  const cur = all[agentId];
  all[agentId] = {
    voiceId: typeof patch.voiceId === 'string' ? (patch.voiceId.trim() || DEFAULT_AGENT_VOICES[agentId].voiceId) : cur.voiceId,
    stability: patch.stability !== undefined ? clamp(patch.stability, 0, 1, cur.stability) : cur.stability,
    speed: patch.speed !== undefined ? clamp(patch.speed, 0.7, 1.2, cur.speed) : cur.speed,
    enabled: patch.enabled !== undefined ? !!patch.enabled : cur.enabled,
  };
  try {
    localStorage.setItem(VOICE_CONFIG_KEY, JSON.stringify(all));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(ELEVENLABS_CHANGED_EVENT));
  } catch {
    /* ignore storage error */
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

// Single shared audio playback handle so agents never talk over each other.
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
        similarity_boost: 0.75,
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
 * Speak as a specific Jarvis persona/agent.
 * Tries ElevenLabs first when a key is saved and voice is enabled; otherwise
 * seamlessly falls back to Android native TTS (or Web Speech API in browser).
 */
export async function speakAsAgent(
  text: string,
  agentId: ThemeId = 'jarvis',
  lang = 'hi-IN',
): Promise<SpeakResult> {
  const clean = text.trim();
  if (!clean) return { engine: 'native' };
  const mine = ++playbackSeq;
  stopAgentSpeech();
  playbackSeq = mine;

  const muteMic = async (speaking: boolean) => {
    if (onPhone()) await UltronAutomation.setJarvisSpeaking({ speaking }).catch(() => undefined);
  };

  await muteMic(true);
  let fallbackReason: string | undefined;
  try {
    const voice = loadVoiceConfigs()[agentId];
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

    // Automatic fallback: Android native TTS (or browser SpeechSynthesis in dev).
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

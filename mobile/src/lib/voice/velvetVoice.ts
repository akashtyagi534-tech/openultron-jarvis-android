/**
 * VelvetVoice — cloud voice cloning / voice design manager.
 *
 * - Talks to the live Render FastAPI backend (`/health`, `/tts/clone`,
 *   `/tts/design`, `/tts/speak`, `/voices`).
 * - Keeps saved profiles + per-agent active voice assignments in localStorage.
 * - Every VelvetVoice WAV played back here goes through `attachElementAnalyser`
 *   from `tts/audioLevel.ts`, so the existing all-agent lip-sync bus drives
 *   Dilruba / all 9 agents exactly like Edge TTS.
 * - When Render is asleep/offline/failing, callers fall back silently to
 *   Edge Neural TTS -> Android native TTS.
 */
import { attachElementAnalyser, stopSpeechLevel } from '../tts/audioLevel';
import { getActiveAgentId, normalizeAgentId, type AgentId } from '../agents/registry';

export const DEFAULT_VELVET_BACKEND_URL = 'https://velvetvoice-api.onrender.com';
export const VELVET_VOICE_CHANGED_EVENT = 'ultron:velvet-voice-changed';
export const VELVET_CONSENT_TEXT = 'I have permission to clone this voice';

const URL_KEY = 'ultron.velvet.backendUrl';
const PROFILES_KEY = 'ultron.velvet.profiles';
const ACTIVE_KEY = 'ultron.velvet.active';
const CONSENT_KEY = 'ultron.velvet.consent';

export const VELVET_MIN_SECONDS = 3;
export const VELVET_MAX_SECONDS = 180;
export const VELVET_ALLOWED_UPLOAD_EXTS = ['.wav', '.mp3', '.m4a'] as const;
export const VELVET_DEFAULT_TEST_TEXT = 'Namaste! Ab main aapki nayi awaaz mein baat kar raha hoon.';
export const VELVET_TEST_SAMPLES: Array<{ label: string; lang: 'hi' | 'hinglish' | 'en'; text: string }> = [
  { label: 'हिंदी', lang: 'hi', text: 'नमस्ते! अब मैं आपकी नई आवाज़ में बात कर रहा हूँ।' },
  { label: 'Hinglish', lang: 'hinglish', text: 'Hello boss! Ye meri nayi voice hai — ab main isi awaaz mein baat karunga.' },
  { label: 'English', lang: 'en', text: 'Hello! I am now speaking in your cloned voice.' },
];

export type VelvetVoiceProfile = {
  id: string;
  name: string;
  type: 'cloned' | 'designed';
  createdAt: number;
  durationSeconds?: number;
  description?: string;
};

export type VelvetActiveState = {
  enabled: boolean;
  global: string | null;
  agents: Partial<Record<AgentId, string>>;
};

export type VelvetPendingClip = {
  blob: Blob;
  name: string;
  durationSeconds: number;
};

const HEALTH_TIMEOUT_MS = 12000;
const CLONE_TIMEOUT_MS = 180000;
const SPEAK_TIMEOUT_MS = 90000;

function storageGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    /* ignore quota / privacy mode */
  }
}

function storageRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function emitChanged(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(VELVET_VOICE_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
}

function errMsg(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'AbortError') return 'Request timed out';
    return e.message || 'Request failed';
  }
  return String(e) || 'Request failed';
}

// ------------------------------------------------------------------ backend URL
export function getVelvetBackendUrl(): string {
  const saved = (storageGet(URL_KEY) || '').trim().replace(/\/+$/, '');
  return saved || DEFAULT_VELVET_BACKEND_URL;
}

export function setVelvetBackendUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, '');
  if (!clean || clean === DEFAULT_VELVET_BACKEND_URL) storageRemove(URL_KEY);
  else storageSet(URL_KEY, clean);
  emitChanged();
  return clean || DEFAULT_VELVET_BACKEND_URL;
}

// -------------------------------------------------------------------- consent
export function hasVelvetConsent(): boolean {
  return storageGet(CONSENT_KEY) === '1';
}

export function setVelvetConsent(granted: boolean): void {
  if (granted) storageSet(CONSENT_KEY, '1');
  else storageRemove(CONSENT_KEY);
  emitChanged();
}

export function formatClipDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

// -------------------------------------------------------------------- profiles
export function loadVelvetProfiles(): VelvetVoiceProfile[] {
  try {
    const raw = storageGet(PROFILES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p): p is VelvetVoiceProfile => !!p && typeof p === 'object' && typeof (p as VelvetVoiceProfile).id === 'string')
      .map((p) => ({
        id: p.id,
        name: typeof p.name === 'string' && p.name.trim() ? p.name : 'My Voice',
        type: p.type === 'designed' ? 'designed' : 'cloned',
        createdAt: Number(p.createdAt) || Date.now(),
        ...(p.durationSeconds !== undefined ? { durationSeconds: Number(p.durationSeconds) || 0 } : {}),
        ...(p.description ? { description: String(p.description) } : {}),
      }));
  } catch {
    return [];
  }
}

function saveVelvetProfiles(profiles: VelvetVoiceProfile[]): void {
  storageSet(PROFILES_KEY, JSON.stringify(profiles));
  emitChanged();
}

// -------------------------------------------------------------- active voices
export function loadVelvetActiveState(): VelvetActiveState {
  let enabled = true;
  let global: string | null = null;
  let agents: Partial<Record<AgentId, string>> = {};
  try {
    const raw = storageGet(ACTIVE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<VelvetActiveState>) : null;
    if (parsed && typeof parsed === 'object') {
      enabled = parsed.enabled !== false;
      global = typeof parsed.global === 'string' && parsed.global ? parsed.global : null;
      if (parsed.agents && typeof parsed.agents === 'object') {
        for (const [k, v] of Object.entries(parsed.agents)) {
          if (typeof v === 'string' && v) agents[normalizeAgentId(k)] = v;
        }
      }
    }
  } catch {
    /* ignore corrupt state */
  }
  // If the selected profile was deleted, silently clear dangling references.
  const valid = new Set(loadVelvetProfiles().map((p) => p.id));
  if (global && !valid.has(global)) global = null;
  for (const [k, v] of Object.entries(agents)) {
    if (v && !valid.has(v)) delete agents[k as AgentId];
  }
  return { enabled, global, agents };
}

function saveVelvetActiveState(state: VelvetActiveState): void {
  storageSet(ACTIVE_KEY, JSON.stringify(state));
  emitChanged();
}

/** Active VelvetVoice profile ID for an agent, or null to use Edge/native TTS. */
export function getVelvetVoiceForAgent(agentId: AgentId | string): string | null {
  const state = loadVelvetActiveState();
  if (!state.enabled) return null;
  const norm = normalizeAgentId(agentId);
  return state.agents[norm] || state.global || null;
}

export function getActiveVelvetProfile(agentId?: AgentId | string): VelvetVoiceProfile | null {
  const id = agentId ? getVelvetVoiceForAgent(agentId) : loadVelvetActiveState().global;
  if (!id) return null;
  return loadVelvetProfiles().find((p) => p.id === id) || null;
}

export function setVelvetEnabled(enabled: boolean): void {
  const state = loadVelvetActiveState();
  saveVelvetActiveState({ ...state, enabled });
}

export function setVelvetActiveForAll(profileId: string | null): void {
  const state = loadVelvetActiveState();
  saveVelvetActiveState({ ...state, enabled: profileId ? true : state.enabled, global: profileId, agents: {} });
}

export function setVelvetActiveForAgent(agentId: AgentId | string, profileId: string | null): void {
  const state = loadVelvetActiveState();
  const norm = normalizeAgentId(agentId);
  const agents = { ...state.agents };
  if (profileId) agents[norm] = profileId;
  else delete agents[norm];
  saveVelvetActiveState({ ...state, enabled: true, agents });
}

export function resetVelvetVoices(): void {
  saveVelvetActiveState({ enabled: false, global: null, agents: {} });
}

export async function removeVelvetProfile(profileId: string): Promise<void> {
  const profiles = loadVelvetProfiles();
  const next = profiles.filter((p) => p.id !== profileId);
  saveVelvetProfiles(next);
  const state = loadVelvetActiveState();
  const agents = { ...state.agents };
  for (const [k, v] of Object.entries(agents)) {
    if (v === profileId) delete agents[k as AgentId];
  }
  saveVelvetActiveState({
    ...state,
    global: state.global === profileId ? null : state.global,
    agents,
  });
  try {
    await fetchWithTimeout(`${getVelvetBackendUrl()}/voices/${encodeURIComponent(profileId)}`, { method: 'DELETE' }, 8000);
  } catch {
    /* server profile is best-effort cleanup */
  }
}

// --------------------------------------------------------------- pending clip
let pendingVoiceClip: VelvetPendingClip | null = null;

export function setPendingVoiceClip(clip: VelvetPendingClip | null): void {
  pendingVoiceClip = clip;
  emitChanged();
}

export function getPendingVoiceClip(): VelvetPendingClip | null {
  return pendingVoiceClip;
}

export function clearPendingVoiceClip(): void {
  pendingVoiceClip = null;
  emitChanged();
}

// ------------------------------------------------------------------ audio utils
export function extensionOf(name: string): string {
  const m = /\.([a-zA-Z0-9]+)$/.exec(name.trim());
  return m ? `.${m[1].toLowerCase()}` : '';
}

export function isAllowedReferenceUpload(file: { name: string; type?: string }): boolean {
  const ext = extensionOf(file.name);
  if ((VELVET_ALLOWED_UPLOAD_EXTS as readonly string[]).includes(ext)) return true;
  const type = (file.type || '').toLowerCase();
  return type === 'audio/wav' || type === 'audio/x-wav' || type === 'audio/mpeg' || type === 'audio/mp3' || type === 'audio/mp4' || type === 'audio/x-m4a' || type === 'audio/m4a';
}

/** Decode duration client-side; returns 0 when browser metadata is unavailable. */
export async function measureAudioDuration(blob: Blob): Promise<number> {
  try {
    if (typeof window !== 'undefined') {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        const ctx = new Ctor();
        try {
          const buf = await blob.arrayBuffer();
          const decoded = await ctx.decodeAudioData(buf.slice(0));
          if (Number.isFinite(decoded.duration) && decoded.duration > 0) return decoded.duration;
        } finally {
          void ctx.close().catch(() => undefined);
        }
      }
    }
  } catch {
    /* fall through to <audio> metadata */
  }
  try {
    if (typeof Audio !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      return await new Promise<number>((resolve) => {
        const el = new Audio();
        const url = URL.createObjectURL(blob);
        let done = false;
        const finish = (v: number) => {
          if (done) return;
          done = true;
          try {
            URL.revokeObjectURL(url);
          } catch {
            /* ignore */
          }
          resolve(Number.isFinite(v) && v > 0 ? v : 0);
        };
        el.preload = 'metadata';
        el.onloadedmetadata = () => finish(el.duration);
        el.onerror = () => finish(0);
        el.src = url;
        globalThis.setTimeout(() => finish(0), 4000);
      });
    }
  } catch {
    /* ignore */
  }
  return 0;
}

export type ClipValidation =
  | { ok: true; durationSeconds: number }
  | { ok: false; error: string; durationSeconds: number };

/** Enforce the 3 second – 3 minute reference audio rule before calling Render. */
export function validateClipDuration(measuredSeconds: number, hintSeconds = 0): ClipValidation {
  const duration = Number.isFinite(measuredSeconds) && measuredSeconds > 0 ? measuredSeconds : hintSeconds;
  if (duration > 0 && duration < VELVET_MIN_SECONDS) {
    return {
      ok: false,
      durationSeconds: duration,
      error: `Clip is ${duration.toFixed(1)}s — minimum ${VELVET_MIN_SECONDS} seconds chahiye.`,
    };
  }
  if (duration > VELVET_MAX_SECONDS + 0.5) {
    return {
      ok: false,
      durationSeconds: duration,
      error: `Clip is ${formatClipDuration(duration)} — maximum 3 minutes allowed.`,
    };
  }
  return { ok: true, durationSeconds: duration };
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read audio clip'));
      reader.readAsDataURL(blob);
    });
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const type = blob.type || 'audio/wav';
  return `data:${type};base64,${typeof btoa === 'function' ? btoa(binary) : ''}`;
}

function base64ToBlob(b64: string, mime = 'audio/wav'): Blob {
  const clean = b64.replace(/\s+/g, '');
  const binary = typeof atob === 'function' ? atob(clean) : '';
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: ctrl.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function readError(resp: Response): Promise<string> {
  const fallback = `HTTP ${resp.status}`;
  try {
    const text = await resp.text();
    try {
      const json = JSON.parse(text) as { detail?: unknown; message?: unknown };
      const detail = json.detail ?? json.message;
      if (typeof detail === 'string' && detail.trim()) return detail;
      if (detail && typeof detail === 'object') return JSON.stringify(detail);
    } catch {
      /* not JSON */
    }
    return text.trim().slice(0, 240) || fallback;
  } catch {
    return fallback;
  }
}

// ------------------------------------------------------------------ API calls
export type VelvetHealth = { ok: boolean; status: string; url: string; modelLoaded?: boolean };

export async function checkVelvetHealth(baseUrl = getVelvetBackendUrl()): Promise<VelvetHealth> {
  const url = baseUrl.trim().replace(/\/+$/, '') || DEFAULT_VELVET_BACKEND_URL;
  try {
    const resp = await fetchWithTimeout(`${url}/health`, { method: 'GET' }, HEALTH_TIMEOUT_MS);
    if (!resp.ok) return { ok: false, status: `HTTP ${resp.status}`, url };
    const json = (await resp.json().catch(() => ({}))) as { status?: string };
    let modelLoaded: boolean | undefined;
    try {
      const vr = await fetchWithTimeout(`${url}/voices`, { method: 'GET' }, HEALTH_TIMEOUT_MS);
      if (vr.ok) {
        const vj = (await vr.json()) as { model_loaded?: boolean };
        if (typeof vj.model_loaded === 'boolean') modelLoaded = vj.model_loaded;
      }
    } catch {
      /* optional */
    }
    const status = json.status === 'ok' ? 'ok' : (json.status || 'unknown');
    return { ok: json.status === 'ok', status, url, ...(modelLoaded !== undefined ? { modelLoaded } : {}) };
  } catch (e) {
    return { ok: false, status: errMsg(e), url };
  }
}

type AudioJsonResponse = {
  voice_id?: string;
  voice_name?: string;
  voice_type?: string;
  audio_base64?: string;
  mime_type?: string;
  reference_duration_seconds?: number;
  detail?: string;
  message?: string;
};

async function parseAudioJson(resp: Response): Promise<AudioJsonResponse> {
  if (!resp.ok) throw new Error(await readError(resp));
  const json = (await resp.json()) as AudioJsonResponse;
  if (!json.voice_id || !json.audio_base64) throw new Error('VelvetVoice returned an incomplete response');
  return json;
}

export type ImplementVoiceResult =
  | { ok: true; profile: VelvetVoiceProfile; audioBlob: Blob; previewText: string }
  | { ok: false; error: string };

export type ImplementVoiceOptions = {
  name?: string;
  consent?: boolean;
  previewText?: string;
  baseUrl?: string;
  assignToAll?: boolean;
  agentId?: AgentId | string;
};

/**
 * Clone the clip on Render VelvetVoice (`POST /tts/clone`), save the named
 * profile locally, and make it the active voice (all agents by default).
 */
export async function implementVoiceClip(blob: Blob, opts: ImplementVoiceOptions = {}): Promise<ImplementVoiceResult> {
  if (!blob || blob.size < 256) return { ok: false, error: 'Voice clip is empty — record or upload 3s–3m audio.' };
  if (!opts.consent) return { ok: false, error: `Consent required: "${VELVET_CONSENT_TEXT}"` };
  const name = (opts.name || 'My Voice').trim().slice(0, 80) || 'My Voice';
  const previewText = (opts.previewText || VELVET_DEFAULT_TEST_TEXT).trim();
  const base = (opts.baseUrl || getVelvetBackendUrl()).replace(/\/+$/, '');
  try {
    const dataUrl = await blobToDataUrl(blob);
    const resp = await fetchWithTimeout(
      `${base}/tts/clone?response_format=json`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: previewText,
          reference_audio: dataUrl,
          voice_name: name,
          response_format: 'json',
        }),
      },
      CLONE_TIMEOUT_MS,
    );
    const json = await parseAudioJson(resp);
    const profile: VelvetVoiceProfile = {
      id: String(json.voice_id),
      name: String(json.voice_name || name),
      type: 'cloned',
      createdAt: Date.now(),
      ...(json.reference_duration_seconds !== undefined
        ? { durationSeconds: Number(json.reference_duration_seconds) || 0 }
        : {}),
    };
    const profiles = loadVelvetProfiles().filter((p) => p.id !== profile.id);
    saveVelvetProfiles([profile, ...profiles]);
    if (opts.agentId) setVelvetActiveForAgent(opts.agentId, profile.id);
    else if (opts.assignToAll !== false) setVelvetActiveForAll(profile.id);
    return {
      ok: true,
      profile,
      audioBlob: base64ToBlob(String(json.audio_base64), json.mime_type || 'audio/wav'),
      previewText,
    };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

export async function designVelvetVoice(
  description: string,
  opts: { name?: string; text?: string; baseUrl?: string; assignToAll?: boolean; agentId?: string } = {},
): Promise<ImplementVoiceResult> {
  const desc = description.trim();
  if (!desc) return { ok: false, error: 'Voice description likho (e.g. "warm Hindi female, soft and playful").' };
  const previewText = (opts.text || VELVET_DEFAULT_TEST_TEXT).trim();
  const base = (opts.baseUrl || getVelvetBackendUrl()).replace(/\/+$/, '');
  try {
    const resp = await fetchWithTimeout(
      `${base}/tts/design?response_format=json`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: previewText,
          description: desc,
          ...(opts.name?.trim() ? { voice_name: opts.name.trim() } : {}),
          response_format: 'json',
        }),
      },
      CLONE_TIMEOUT_MS,
    );
    const json = await parseAudioJson(resp);
    const profile: VelvetVoiceProfile = {
      id: String(json.voice_id),
      name: String(json.voice_name || opts.name || 'Designed Voice'),
      type: 'designed',
      createdAt: Date.now(),
      description: desc,
    };
    const profiles = loadVelvetProfiles().filter((p) => p.id !== profile.id);
    saveVelvetProfiles([profile, ...profiles]);
    if (opts.agentId) setVelvetActiveForAgent(opts.agentId, profile.id);
    else if (opts.assignToAll !== false) setVelvetActiveForAll(profile.id);
    return {
      ok: true,
      profile,
      audioBlob: base64ToBlob(String(json.audio_base64), json.mime_type || 'audio/wav'),
      previewText,
    };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

export type VelvetSpeakResult = { audioBlob: Blob; voiceId: string; voiceName: string };

/** Generate speech with a saved VelvetVoice profile (`POST /tts/speak`). */
export async function velvetSpeak(
  text: string,
  voiceId: string,
  baseUrl = getVelvetBackendUrl(),
): Promise<VelvetSpeakResult> {
  const clean = text.trim();
  if (!clean) throw new Error('Empty text');
  const base = baseUrl.replace(/\/+$/, '');
  const resp = await fetchWithTimeout(
    `${base}/tts/speak?response_format=json`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean, voice_id: voiceId, response_format: 'json' }),
    },
    SPEAK_TIMEOUT_MS,
  );
  const json = await parseAudioJson(resp);
  if (json.voice_id !== voiceId && !json.audio_base64) throw new Error('VelvetVoice returned no audio');
  return {
    audioBlob: base64ToBlob(String(json.audio_base64), json.mime_type || 'audio/wav'),
    voiceId: String(json.voice_id || voiceId),
    voiceName: String(json.voice_name || 'Voice'),
  };
}

// ------------------------------------------------------------------ playback
type ActiveAudio = { el: HTMLAudioElement; url: string; stop: () => void };
let activeAudio: ActiveAudio | null = null;

export function stopVelvetPlayback(): void {
  const cur = activeAudio;
  activeAudio = null;
  if (cur) {
    try {
      cur.stop();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Play a generated WAV/MP3 blob through the shared speech-level bus so the
 * active agent's lip-sync / motion reacts in real time. Resolves true on
 * completion, false on interruption or playback failure.
 */
export async function playVelvetAudio(blob: Blob, agent: AgentId | string = getActiveAgentId(), text = ''): Promise<boolean> {
  if (typeof Audio === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false;
  }
  stopVelvetPlayback();
  const norm = normalizeAgentId(agent);
  const url = URL.createObjectURL(blob);
  let el: HTMLAudioElement;
  try {
    el = new Audio(url);
  } catch {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
    return false;
  }
  return await new Promise<boolean>((resolve) => {
    let done = false;
    let stopCadence: (() => void) | null = null;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      try {
        stopCadence?.();
      } catch {
        /* ignore */
      }
      stopCadence = null;
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
      } catch {
        /* ignore */
      }
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
      if (activeAudio?.el === el) activeAudio = null;
      resolve(ok);
    };
    activeAudio = { el, url, stop: () => finish(false) };
    el.onended = () => finish(true);
    el.onerror = () => finish(false);
    try {
      stopCadence = attachElementAnalyser(el, norm, text);
    } catch {
      /* cadence is optional */
    }
    try {
      const p = el.play();
      if (p && typeof p.then === 'function') {
        void p.then(() => undefined).catch(() => finish(false));
      }
    } catch {
      finish(false);
    }
  });
}

/** Built-in manual stop used by Voice Lab; leaves audio bus clean. */
export function stopVelvetPreview(): void {
  stopVelvetPlayback();
  stopSpeechLevel();
}

export type ImplementCommandResult = { ok: boolean; text: string; profile?: VelvetVoiceProfile; audioBlob?: Blob };

/**
 * Executor helper for natural voice-command auto-implementation:
 * "ye lo voice isko apne mein implement kar lo", "is awaaz mein baat karo",
 * "copy this voice". Uses the attached/recorded pending clip, clones it on
 * Render, saves the profile, and switches Jarvis/all agents immediately.
 */
export async function runVoiceCloneCommand(name?: string): Promise<ImplementCommandResult> {
  const clip = getPendingVoiceClip();
  if (!clip) {
    return {
      ok: false,
      text: 'Voice clip attach/record karo — Ultron chat me voice clip upload karo ya Settings → Voice Lab me 3s–3m clip record/upload karke "Implement this voice" dabao. Phir bolo "is awaaz mein baat karo".',
    };
  }
  const label = (name || clip.name || 'My Voice').trim().slice(0, 80) || 'My Voice';
  const res = await implementVoiceClip(clip.blob, {
    name: label,
    consent: true,
    previewText: VELVET_DEFAULT_TEST_TEXT,
  });
  if (!res.ok) {
    return { ok: false, text: `Voice implement nahi huyi: ${res.error}` };
  }
  clearPendingVoiceClip();
  return {
    ok: true,
    text: `Ho gaya! "${res.profile.name}" voice implement ho gayi — ab main aur sab agents isi awaaz mein baat karenge.`,
    profile: res.profile,
    audioBlob: res.audioBlob,
  };
}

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
import { getActiveAgentId, getAgent, normalizeAgentId, type AgentId } from '../agents/registry';

export const DEFAULT_VELVET_BACKEND_URL = 'https://velvetvoice-api-production.up.railway.app';
export const VELVET_VOICE_CHANGED_EVENT = 'ultron:velvet-voice-changed';
export const VELVET_CONSENT_TEXT = 'I have permission to clone this voice';

const URL_KEY = 'ultron.velvet.backendUrl';
const PROFILES_KEY = 'ultron.velvet.profiles';
const ACTIVE_KEY = 'ultron.velvet.active';
const CONSENT_KEY = 'ultron.velvet.consent';

export const VELVET_MIN_SECONDS = 3;
export const VELVET_MAX_SECONDS = 180;
export const VELVET_ALLOWED_UPLOAD_EXTS = [
  '.wav',
  '.mp3',
  '.m4a',
  '.webm',
  '.ogg',
  '.oga',
  '.opus',
  '.flac',
  '.aac',
  '.mp4',
] as const;
/** Fast-fail backoff between clone attempts (max 2 quick retries = 3 attempts, ~3s total). */
export const VELVET_CLONE_RETRY_DELAYS_MS = [1000, 2000] as const;
/** Short health-poll schedule so dead/502 Render free instances fail fast instead of stalling. */
export const VELVET_WARMUP_MAX_WAIT_MS = 10_000;
export const VELVET_WARMUP_RETRY_DELAYS_MS = [1500, 2500] as const;
/** Circuit breaker cooldown after 502/503/504/timeout so fallback voice speaks in 0ms. */
export const VELVET_CIRCUIT_COOLDOWN_MS = 60_000;
/** Cooldown per missing profile (HTTP 404 after Render free ephemeral restart). */
export const VELVET_MISSING_VOICE_COOLDOWN_MS = 60_000;
export const VELVET_FALLBACK_EVENT = 'ultron:velvet-fallback';
export const VELVET_OFFLINE_MSG = 'Voice server offline — using fast fallback voice';
export const VELVET_DEFAULT_TEST_TEXT = 'Namaste! Ab main aapki nayi awaaz mein baat kar raha hoon.';

export type VelvetFallbackDetail = {
  message: string;
  agentId?: AgentId;
  voiceId?: string;
  status?: number;
  reason?: string;
};
/** Short preview phrase used during `/tts/clone` so Render free (512 MiB RAM) never OOMs. */
export const VELVET_CLONE_PREVIEW_TEXT = 'Namaste.';
/** Client-side trim/transcode target for `/tts/clone` (above 3s min, safe for Render free RAM). */
export const VELVET_CLONE_MAX_SECONDS = 4.0;
export const VELVET_CLONE_SAMPLE_RATE = 24000;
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

const HEALTH_TIMEOUT_MS = 5000;
const CLONE_TIMEOUT_MS = 45000;
/** Fast 3.5s synthesis cap so slow/cold-starting Railway audio falls back immediately to native TTS. */
export const VELVET_SPEAK_TIMEOUT_MS = 3500;
const SPEAK_TIMEOUT_MS = VELVET_SPEAK_TIMEOUT_MS;

let circuitOpenUntil = 0;
let lastCircuitReason = VELVET_OFFLINE_MSG;
const missingVoiceUntil = new Map<string, { until: number; message: string }>();
const lastFallbackEventByKey = new Map<string, number>();

export function dispatchVelvetFallback(detail: VelvetFallbackDetail, throttleMs = 15_000): void {
  const now = Date.now();
  const key = `${detail.reason || detail.status || 'fallback'}:${detail.voiceId || 'global'}`;
  const prev = lastFallbackEventByKey.get(key) ?? 0;
  if (throttleMs > 0 && now - prev < throttleMs) return;
  lastFallbackEventByKey.set(key, now);
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent<VelvetFallbackDetail>(VELVET_FALLBACK_EVENT, { detail }));
    }
  } catch {
    /* ignore non-DOM environments */
  }
}

export function isVelvetVoiceMissingError(e: unknown): boolean {
  if (e instanceof VelvetRequestError && e.status === 404) return true;
  const msg = errMsg(e).toLowerCase();
  return /\b404\b|voice profile .*not found|profile not found/.test(msg);
}

export function getVelvetMissingVoiceMessage(voiceId: string, now = Date.now()): string | null {
  const entry = missingVoiceUntil.get(voiceId);
  if (!entry) return null;
  if (now >= entry.until) {
    missingVoiceUntil.delete(voiceId);
    return null;
  }
  return entry.message;
}

export function isVelvetVoiceMissingCached(voiceId: string, now = Date.now()): boolean {
  return getVelvetMissingVoiceMessage(voiceId, now) !== null;
}

export function getVelvetCircuitReason(): string {
  return lastCircuitReason || VELVET_OFFLINE_MSG;
}

/** Returns true while the short-circuit breaker is open after a recent 502/timeout/offline failure. */
export function isVelvetCircuitOpen(now = Date.now()): boolean {
  return now < circuitOpenUntil;
}

/** Trips the circuit breaker so TTS falls back instantly to Edge/Android TTS without stalling. */
export function tripVelvetCircuit(
  reason = VELVET_OFFLINE_MSG,
  cooldownMs = VELVET_CIRCUIT_COOLDOWN_MS,
  extra: Omit<VelvetFallbackDetail, 'message'> = {},
): void {
  const now = Date.now();
  circuitOpenUntil = now + Math.max(1000, cooldownMs);
  lastCircuitReason = reason || VELVET_OFFLINE_MSG;
  dispatchVelvetFallback(
    { message: lastCircuitReason, ...extra },
    Math.min(15_000, cooldownMs),
  );
}

export function resetVelvetCircuit(): void {
  circuitOpenUntil = 0;
  lastCircuitReason = VELVET_OFFLINE_MSG;
  missingVoiceUntil.clear();
  lastFallbackEventByKey.clear();
}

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
  resetVelvetCircuit();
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
  if (profileId) {
    agents[norm] = profileId;
    missingVoiceUntil.delete(profileId);
    lastFallbackEventByKey.delete(`missing_profile:${profileId}`);
  } else {
    delete agents[norm];
  }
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
  return (
    type.startsWith('audio/') ||
    type === 'video/webm' ||
    type === 'video/mp4' ||
    type === 'video/ogg'
  );
}

export function audioUploadFileName(blob: Blob, hint = ''): string {
  const mime = (blob.type || '').toLowerCase();
  const extFromMime =
    mime.includes('wav') ? '.wav'
      : mime.includes('mpeg') || mime.includes('mp3') ? '.mp3'
        : mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac') ? '.m4a'
          : mime.includes('webm') ? '.webm'
            : mime.includes('ogg') || mime.includes('opus') ? '.ogg'
              : mime.includes('flac') ? '.flac'
                : '';
  const ext = extensionOf(hint) || extFromMime || '.wav';
  const base = (hint || 'reference').replace(/\.[^.]+$/, '').trim().replace(/[^\w .()-]+/g, '_').slice(0, 60) || 'reference';
  return `${base}${ext}`;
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

/** Pick the loudest `windowSamples` slice so leading silence never wastes the 4s clone window. */
export function pickBestVoiceWindow(samples: Float32Array, sampleRate: number, maxSeconds = VELVET_CLONE_MAX_SECONDS): Float32Array {
  const maxLen = Math.floor(Math.max(1, maxSeconds) * sampleRate);
  if (samples.length <= maxLen) return samples;
  const hop = Math.max(1, Math.floor(sampleRate * 0.5));
  let bestStart = 0;
  let bestEnergy = -1;
  for (let start = 0; start + maxLen <= samples.length; start += hop) {
    let energy = 0;
    for (let i = start; i < start + maxLen; i += 8) {
      const v = samples[i];
      energy += v * v;
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestStart = start;
    }
  }
  return samples.subarray(bestStart, bestStart + maxLen);
}

/** Linear-interpolation mono resampler (zero deps, works cleanly in Android WebView). */
function resampleMono(samples: Float32Array, srcRate: number, dstRate: number): Float32Array {
  if (!samples.length || srcRate === dstRate || srcRate <= 0 || dstRate <= 0) return samples;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[Math.min(idx, samples.length - 1)];
    const b = samples[Math.min(idx + 1, samples.length - 1)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Encode mono float samples [-1..1] into a compact PCM16 RIFF/WAVE Blob. */
export function encodeMonoWav16(samples: Float32Array, sampleRate = VELVET_CLONE_SAMPLE_RATE): Blob {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/**
 * Downmix, trim to the loudest 4.0s window, and re-encode as mono 16kHz PCM16 WAV (~128 KB).
 * Prevents Render free tier (512 MiB RAM) from OOM-crashing with HTTP 502 on 12s+ M4A/MP3 clips.
 * Falls back transparently to the original Blob when Web Audio decoding is unavailable.
 */
export async function prepareCompactCloneBlob(blob: Blob, fileName = ''): Promise<{ blob: Blob; fileName: string; compacted: boolean }> {
  try {
    if (typeof window === 'undefined') return { blob, fileName, compacted: false };
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return { blob, fileName, compacted: false };
    const ctx = new Ctor();
    try {
      const buf = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      const len = decoded.length;
      if (!len || !decoded.sampleRate) return { blob, fileName, compacted: false };
      const mono = new Float32Array(len);
      const chCount = Math.max(1, decoded.numberOfChannels);
      for (let ch = 0; ch < chCount; ch++) {
        const data = decoded.getChannelData(ch);
        for (let i = 0; i < len; i++) mono[i] += data[i] / chCount;
      }
      const trimmed = pickBestVoiceWindow(mono, decoded.sampleRate, VELVET_CLONE_MAX_SECONDS);
      const resampled = resampleMono(trimmed, decoded.sampleRate, VELVET_CLONE_SAMPLE_RATE);
      const wav = encodeMonoWav16(resampled, VELVET_CLONE_SAMPLE_RATE);
      const base = (fileName || 'reference').replace(/\.[^.]+$/, '').trim() || 'reference';
      return { blob: wav, fileName: `${base}.wav`, compacted: true };
    } finally {
      void ctx.close().catch(() => undefined);
    }
  } catch {
    return { blob, fileName, compacted: false };
  }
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

type ResponseErrorInfo = { message: string; retryable: boolean; status: number; retryAfterMs?: number };

class VelvetRequestError extends Error {
  retryable: boolean;
  status: number;
  retryAfterMs?: number;

  constructor(info: ResponseErrorInfo) {
    super(info.message);
    this.name = 'VelvetRequestError';
    this.retryable = info.retryable;
    this.status = info.status;
    if (info.retryAfterMs !== undefined) this.retryAfterMs = info.retryAfterMs;
  }
}

function looksLikeHtml(text: string): boolean {
  return /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<\/html>/i.test(text);
}

function parseRetryAfterMs(resp: Response): number | undefined {
  try {
    const raw = resp.headers?.get?.('Retry-After');
    if (!raw) return undefined;
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs > 0) return Math.min(15000, secs * 1000);
  } catch {
    /* headers unavailable in some test mocks */
  }
  return undefined;
}

function htmlErrorSummary(raw: string, status: number): string {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw);
  const title = titleMatch?.[1]?.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() || '';
  const base =
    status === 502
      ? 'Render returned an HTML 502 page (VelvetVoice service restarting or low on memory)'
      : status === 503
        ? 'Render returned an HTML 503 page (VelvetVoice temporarily unavailable or waking up)'
        : status === 504
          ? 'Render returned an HTML 504 page (gateway timed out waiting for VelvetVoice)'
          : `Render returned an HTML ${status} page instead of JSON`;
  return title && !new RegExp(`^${status}\\b`).test(title) ? `${base} — ${title}` : base;
}

async function readError(resp: Response): Promise<ResponseErrorInfo> {
  const status = resp.status || 0;
  const fallback = `HTTP ${status || 'error'}`;
  const retryAfterMs = parseRetryAfterMs(resp);
  let text = '';
  try {
    text = await resp.text();
  } catch {
    return { message: fallback, retryable: status >= 500 || status === 429, status, ...(retryAfterMs ? { retryAfterMs } : {}) };
  }
  const trimmed = text.trim();
  if (looksLikeHtml(trimmed)) {
    return {
      message: htmlErrorSummary(trimmed, status),
      retryable: status >= 500 || status === 429 || status === 408,
      status,
      ...(retryAfterMs ? { retryAfterMs } : {}),
    };
  }
  let message = '';
  try {
    const json = JSON.parse(trimmed) as { detail?: unknown; message?: unknown };
    const detail = json.detail ?? json.message;
    if (typeof detail === 'string' && detail.trim()) message = detail.trim();
    else if (detail && typeof detail === 'object') message = JSON.stringify(detail);
  } catch {
    /* not JSON */
  }
  if (!message) message = trimmed.slice(0, 240) || fallback;
  const low = message.toLowerCase();
  const retryable =
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /warming up|model.*warm|busy generating|retry in a few|temporarily unavailable|low on memory|gateway time|timed out|timeout/.test(low);
  return { message, retryable, status, ...(retryAfterMs ? { retryAfterMs } : {}) };
}

function errorInfoFromException(e: unknown): ResponseErrorInfo {
  if (e instanceof VelvetRequestError) {
    return {
      message: e.message,
      retryable: e.retryable,
      status: e.status,
      ...(e.retryAfterMs !== undefined ? { retryAfterMs: e.retryAfterMs } : {}),
    };
  }
  const message = errMsg(e);
  const low = message.toLowerCase();
  const retryable = /failed to fetch|network|load failed|fetch failed|socket|connection reset|econn|temporarily unavailable/.test(low);
  return { message, retryable, status: 0 };
}

function cloneFailureMessage(info: ResponseErrorInfo, attempts: number): string {
  const tried = attempts > 1 ? ` after ${attempts} attempts` : '';
  const low = info.message.toLowerCase();
  if (info.status === 502 || info.status === 503 || info.status === 504 || /html 50[234]|502|503|504|bad gateway/.test(low)) {
    return `${VELVET_OFFLINE_MSG} (HTTP ${info.status || 502}${tried}).`;
  }
  if (/warming up|model.*warm/.test(low)) {
    return `${VELVET_OFFLINE_MSG} — model warming up${tried}.`;
  }
  if (/timed out|timeout/.test(low)) {
    return `${VELVET_OFFLINE_MSG} — request timed out. Chhota clip (5–20s) try karo.`;
  }
  return `${info.message}${tried}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms));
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

export type VelvetWarmupResult = {
  ok: boolean;
  health: VelvetHealth;
  attempts: number;
  waitedMs: number;
};

/**
 * Poll `/health` (+ `/voices` `model_loaded`) with backoff for up to ~90s so
 * Render free instances can wake and finish loading VelvetVoice before upload.
 */
export async function waitForVelvetReady(
  baseUrl = getVelvetBackendUrl(),
  opts: {
    maxWaitMs?: number;
    retryDelaysMs?: readonly number[];
    onProgress?: (message: string) => void;
  } = {},
): Promise<VelvetWarmupResult> {
  const url = baseUrl.trim().replace(/\/+$/, '') || DEFAULT_VELVET_BACKEND_URL;
  const maxWaitMs = Math.max(0, opts.maxWaitMs ?? VELVET_WARMUP_MAX_WAIT_MS);
  const delays = opts.retryDelaysMs && opts.retryDelaysMs.length ? opts.retryDelaysMs : VELVET_WARMUP_RETRY_DELAYS_MS;
  const startedAt = Date.now();
  const deadline = startedAt + maxWaitMs;
  let attempts = 0;
  let lastHealth: VelvetHealth = { ok: false, status: 'starting', url };

  opts.onProgress?.('Waking up VelvetVoice server...');
  while (true) {
    attempts += 1;
    lastHealth = await checkVelvetHealth(url);
    const ready = lastHealth.ok && lastHealth.modelLoaded !== false;
    if (ready) {
      resetVelvetCircuit();
      return { ok: true, health: lastHealth, attempts, waitedMs: Date.now() - startedAt };
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return { ok: false, health: lastHealth, attempts, waitedMs: Date.now() - startedAt };
    }
    const baseDelay = delays[Math.min(attempts - 1, delays.length - 1)] ?? 8000;
    const waitMs = Math.min(baseDelay, remainingMs);
    const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const detail = lastHealth.ok
      ? `model loading (${elapsedSec}s)`
      : `${lastHealth.status} (${elapsedSec}s)`;
    opts.onProgress?.(
      `Waking up VelvetVoice server... ${detail} — checking again in ${Math.max(1, Math.ceil(waitMs / 1000))}s`,
    );
    await sleep(waitMs);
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
  if (!resp.ok) throw new VelvetRequestError(await readError(resp));
  const raw = await resp.text();
  let json: AudioJsonResponse;
  try {
    json = JSON.parse(raw) as AudioJsonResponse;
  } catch {
    if (looksLikeHtml(raw)) {
      throw new VelvetRequestError({
        message: htmlErrorSummary(raw, resp.status || 502),
        retryable: true,
        status: resp.status || 502,
      });
    }
    throw new VelvetRequestError({ message: 'VelvetVoice returned a non-JSON response', retryable: true, status: resp.status || 0 });
  }
  if (!json.voice_id || !json.audio_base64) {
    throw new VelvetRequestError({ message: 'VelvetVoice returned an incomplete response', retryable: false, status: resp.status || 0 });
  }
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
  /** Original filename, used for multipart filename/extension. */
  fileName?: string;
  /** Called with readable retry status while Render is warming up/restarting. */
  onProgress?: (message: string) => void;
  /** Poll `/health` (+ `model_loaded`) first so Render wakes before heavy multipart upload. */
  waitForWarmup?: boolean;
  /** Override max health warm-up wait duration in ms (default 90s). */
  warmupMaxWaitMs?: number;
  /** Override warm-up poll backoff schedule (tests). */
  warmupRetryDelaysMs?: readonly number[];
  /** Override backoff schedule (tests). */
  retryDelaysMs?: readonly number[];
  maxAttempts?: number;
};

/**
 * Clone the clip on Render VelvetVoice (`POST /tts/clone?response_format=json`),
 * uploaded as streamed multipart/form-data (much lower RAM than base64 JSON),
 * optionally waking Render via `/health` first (up to 90s), retrying readable
 * 502/503/504/warming-up errors (up to 10 attempts), then save the named profile
 * locally and make it active (all agents by default, or a single agent).
 */
export async function implementVoiceClip(blob: Blob, opts: ImplementVoiceOptions = {}): Promise<ImplementVoiceResult> {
  if (!blob || blob.size < 256) return { ok: false, error: 'Voice clip is empty — record or upload 3s–3m audio.' };
  if (!opts.consent) return { ok: false, error: `Consent required: "${VELVET_CONSENT_TEXT}"` };
  const name = (opts.name || 'My Voice').trim().slice(0, 80) || 'My Voice';
  const previewText = (opts.previewText || VELVET_CLONE_PREVIEW_TEXT).trim();
  const base = (opts.baseUrl || getVelvetBackendUrl()).replace(/\/+$/, '');
  const delays = opts.retryDelaysMs && opts.retryDelaysMs.length ? opts.retryDelaysMs : VELVET_CLONE_RETRY_DELAYS_MS;
  const maxAttempts = Math.max(1, opts.maxAttempts ?? delays.length + 1);
  // Trim/transcode M4A/MP3/long clips to <=4s 16kHz mono WAV (~128 KB) so Render free (512 MiB) doesn't OOM (502).
  const compact = await prepareCompactCloneBlob(blob, opts.fileName || name);
  const uploadBlob = compact.blob;
  const uploadName = compact.fileName || opts.fileName || name;
  if (compact.compacted) {
    opts.onProgress?.('Optimizing clip (4s mono WAV for fast cloning)...');
  }
  if (opts.waitForWarmup) {
    if (isVelvetCircuitOpen()) {
      opts.onProgress?.(VELVET_OFFLINE_MSG);
      return { ok: false, error: `${VELVET_OFFLINE_MSG}.` };
    }
    const warm = await waitForVelvetReady(base, {
      maxWaitMs: opts.warmupMaxWaitMs ?? VELVET_WARMUP_MAX_WAIT_MS,
      retryDelaysMs: opts.warmupRetryDelaysMs,
      onProgress: opts.onProgress,
    });
    if (warm.ok) {
      opts.onProgress?.('VelvetVoice server ready — uploading & cloning voice...');
    } else {
      tripVelvetCircuit(VELVET_OFFLINE_MSG);
      opts.onProgress?.(VELVET_OFFLINE_MSG);
      return { ok: false, error: `${VELVET_OFFLINE_MSG} (${warm.health.status}).` };
    }
  }
  let lastInfo: ResponseErrorInfo = { message: 'Voice clone failed', retryable: false, status: 0 };
  let attempts = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attempts = attempt;
    try {
      const form = new FormData();
      form.append('text', previewText);
      form.append('voice_name', name);
      form.append('response_format', 'json');
      form.append('reference_audio', uploadBlob, audioUploadFileName(uploadBlob, uploadName));
      const resp = await fetchWithTimeout(
        `${base}/tts/clone?response_format=json`,
        { method: 'POST', body: form },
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
      resetVelvetCircuit();
      return {
        ok: true,
        profile,
        audioBlob: base64ToBlob(String(json.audio_base64), json.mime_type || 'audio/wav'),
        previewText,
      };
    } catch (e) {
      const info = errorInfoFromException(e);
      lastInfo = info;
      if (!info.retryable || attempt >= maxAttempts) {
        if (info.retryable || info.status === 502 || info.status === 503 || info.status === 504 || info.status === 0) {
          tripVelvetCircuit(VELVET_OFFLINE_MSG);
          opts.onProgress?.(VELVET_OFFLINE_MSG);
        }
        break;
      }
      const backoff = delays[Math.min(attempt - 1, delays.length - 1)] ?? 1000;
      const waitMs = info.retryAfterMs !== undefined ? Math.min(Math.max(backoff, info.retryAfterMs), 3000) : backoff;
      const isWarming = /warming up|model.*warm|50[234]|unavailable|restarting/i.test(info.message);
      const prefix = isWarming ? `${VELVET_OFFLINE_MSG} — ` : '';
      opts.onProgress?.(
        `${prefix}${info.message} (retry ${attempt}/${maxAttempts - 1} in ${Math.max(1, Math.ceil(waitMs / 1000))}s)`,
      );
      await sleep(waitMs);
    }
  }
  return { ok: false, error: cloneFailureMessage(lastInfo, attempts) };
}

export async function designVelvetVoice(
  description: string,
  opts: {
    name?: string;
    text?: string;
    baseUrl?: string;
    assignToAll?: boolean;
    agentId?: string;
    onProgress?: (message: string) => void;
    waitForWarmup?: boolean;
  } = {},
): Promise<ImplementVoiceResult> {
  const desc = description.trim();
  if (!desc) return { ok: false, error: 'Voice description likho (e.g. "warm Hindi female, soft and playful").' };
  const previewText = (opts.text || VELVET_DEFAULT_TEST_TEXT).trim();
  const base = (opts.baseUrl || getVelvetBackendUrl()).replace(/\/+$/, '');
  if (opts.waitForWarmup) {
    const warm = await waitForVelvetReady(base, {
      maxWaitMs: VELVET_WARMUP_MAX_WAIT_MS,
      onProgress: opts.onProgress,
    });
    if (warm.ok) opts.onProgress?.('VelvetVoice server ready — designing voice...');
  }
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
    return { ok: false, error: cloneFailureMessage(errorInfoFromException(e), 1) };
  }
}

export type VelvetSpeakResult = { audioBlob: Blob; voiceId: string; voiceName: string };

/** Generate speech with a saved VelvetVoice profile (`POST /tts/speak`). Fast-fails via circuit breaker. */
export async function velvetSpeak(
  text: string,
  voiceId: string,
  baseUrl = getVelvetBackendUrl(),
): Promise<VelvetSpeakResult> {
  const clean = text.trim();
  if (!clean) throw new Error('Empty text');
  const missingMsg = getVelvetMissingVoiceMessage(voiceId);
  if (missingMsg) {
    throw new VelvetRequestError({ message: missingMsg, retryable: false, status: 404 });
  }
  if (isVelvetCircuitOpen()) {
    throw new Error(getVelvetCircuitReason());
  }
  const base = baseUrl.replace(/\/+$/, '');
  try {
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
    if (!json.audio_base64) throw new Error('VelvetVoice returned no audio');
    if (json.voice_id && json.voice_id !== voiceId) {
      console.warn('[TTS] VelvetVoice voice_id mismatch', { requested: voiceId, returned: json.voice_id });
    }
    circuitOpenUntil = 0;
    lastCircuitReason = VELVET_OFFLINE_MSG;
    missingVoiceUntil.delete(voiceId);
    return {
      audioBlob: base64ToBlob(String(json.audio_base64), json.mime_type || 'audio/wav'),
      voiceId: String(json.voice_id || voiceId),
      voiceName: String(json.voice_name || 'Voice'),
    };
  } catch (e) {
    if (isVelvetVoiceMissingError(e)) {
      const msg = `Fallback TTS active — cloned voice "${voiceId}" missing on server (HTTP 404; re-clone needed)`;
      missingVoiceUntil.set(voiceId, { until: Date.now() + VELVET_MISSING_VOICE_COOLDOWN_MS, message: msg });
      dispatchVelvetFallback({ message: msg, voiceId, status: 404, reason: 'missing_profile' });
      throw new VelvetRequestError({ message: msg, retryable: false, status: 404 });
    }
    const info = errorInfoFromException(e);
    const detail = info.status ? `HTTP ${info.status}` : info.message;
    const reason =
      info.status === 502 || info.status === 503 || info.status === 504
        ? `${VELVET_OFFLINE_MSG} (${detail})`
        : `Fallback TTS active — VelvetVoice playback failed (${detail})`;
    tripVelvetCircuit(reason, VELVET_CIRCUIT_COOLDOWN_MS, {
      voiceId,
      status: info.status || undefined,
      reason: info.message,
    });
    throw e;
  }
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
  } catch (e) {
    console.warn('[TTS] VelvetVoice Audio init failed', { agent: norm, reason: errMsg(e) });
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
    const finish = (ok: boolean, reason?: string) => {
      if (done) return;
      done = true;
      if (!ok && reason) {
        console.warn('[TTS] VelvetVoice audio playback failed', { agent: norm, reason });
      }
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
    el.onerror = () => finish(false, 'audio element error');
    try {
      stopCadence = attachElementAnalyser(el, norm, text);
    } catch {
      /* cadence is optional */
    }
    try {
      const p = el.play();
      if (p && typeof p.then === 'function') {
        void p.then(() => undefined).catch((e) => finish(false, `play() rejected: ${errMsg(e)}`));
      }
    } catch (e) {
      finish(false, `play() threw: ${errMsg(e)}`);
    }
  });
}

/** Built-in manual stop used by Voice Lab; leaves audio bus clean. */
export function stopVelvetPreview(): void {
  stopVelvetPlayback();
  stopSpeechLevel();
}

export type ImplementCommandResult = {
  ok: boolean;
  text: string;
  profile?: VelvetVoiceProfile;
  audioBlob?: Blob;
  agentId?: AgentId;
};

export type VoiceCloneCommandOptions = {
  /** Target agent parsed from the command (e.g. "Yeh voice Dilruba ko set karo"). */
  agentId?: AgentId | string;
  agentName?: string;
  onProgress?: (message: string) => void;
};

/**
 * Executor helper for natural voice-command auto-implementation:
 * "ye lo voice isko apne mein implement kar lo", "is awaaz mein baat karo",
 * "copy this voice", "Yeh voice Dilruba ko set karo". Uses the attached/recorded
 * pending clip, clones it on Render (multipart + retry), saves the profile, and
 * assigns it to the requested agent (or all agents when no target was named).
 */
export async function runVoiceCloneCommand(
  name?: string,
  opts: VoiceCloneCommandOptions = {},
): Promise<ImplementCommandResult> {
  const clip = getPendingVoiceClip();
  if (!clip) {
    return {
      ok: false,
      text: 'Pehle voice clip attach/record karo (+ → Audio / Voice Sample, ya Settings → Voice Lab me 3s–3m clip). Phir bolo "Yeh voice Dilruba ko set karo" ya "is awaaz mein baat karo".',
    };
  }
  const label = (name || clip.name || 'My Voice').trim().slice(0, 80) || 'My Voice';
  const targetAgent = opts.agentId ? normalizeAgentId(opts.agentId) : null;
  const res = await implementVoiceClip(clip.blob, {
    name: label,
    fileName: clip.name,
    consent: true,
    previewText: VELVET_CLONE_PREVIEW_TEXT,
    ...(targetAgent ? { agentId: targetAgent } : { assignToAll: true }),
    ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
  });
  if (!res.ok) {
    return { ok: false, text: `Voice implement nahi huyi: ${res.error}` };
  }
  clearPendingVoiceClip();
  if (targetAgent) {
    let agentName = (opts.agentName || '').trim();
    if (!agentName) {
      try {
        agentName = getAgent(targetAgent).name;
      } catch {
        agentName = targetAgent;
      }
    }
    return {
      ok: true,
      text: `Ho gaya! "${res.profile.name}" voice clone hokar ${agentName} par set ho gayi (id: ${res.profile.id}).`,
      profile: res.profile,
      audioBlob: res.audioBlob,
      agentId: targetAgent,
    };
  }
  return {
    ok: true,
    text: `Ho gaya! "${res.profile.name}" voice clone hokar sab agents par set ho gayi (id: ${res.profile.id}).`,
    profile: res.profile,
    audioBlob: res.audioBlob,
  };
}

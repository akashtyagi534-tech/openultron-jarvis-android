/**
 * Shared real-time speech amplitude bus for audio-reactive avatars (Dilruba).
 *
 * - Drives Web Audio RMS analysis from ElevenLabs HTMLAudioElement playback.
 * - Falls back seamlessly to a natural syllable-cadence envelope when Android
 *   native TTS / Web SpeechSynthesis runs (or when Web Audio cannot attach).
 * - Updates subscribers directly without forcing React renders per frame.
 */
import type { AgentId } from '../agents/registry';

export type SpeechLevelListener = (level: number, active: boolean, agent: AgentId | null) => void;

let currentLevel = 0;
let currentActive = false;
let currentAgent: AgentId | null = null;
const listeners = new Set<SpeechLevelListener>();

let sharedCtx: AudioContext | null = null;
let stopActiveDriver: (() => void) | null = null;

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

function emit(): void {
  for (const cb of listeners) {
    try {
      cb(currentLevel, currentActive, currentAgent);
    } catch {
      /* isolate visual listeners */
    }
  }
}

export function getSpeechLevel(): number {
  return currentLevel;
}

export function isSpeechLevelActive(): boolean {
  return currentActive;
}

export function getSpeechLevelAgent(): AgentId | null {
  return currentAgent;
}

export function subscribeSpeechLevel(cb: SpeechLevelListener): () => void {
  listeners.add(cb);
  cb(currentLevel, currentActive, currentAgent);
  return () => {
    listeners.delete(cb);
  };
}

export function setSpeechLevel(level: number, active: boolean, agent: AgentId | null): void {
  currentLevel = active ? clamp01(level) : 0;
  currentActive = active;
  currentAgent = active ? agent : null;
  emit();
}

export function stopSpeechLevel(): void {
  if (stopActiveDriver) {
    const fn = stopActiveDriver;
    stopActiveDriver = null;
    fn();
  }
  setSpeechLevel(0, false, null);
}

/**
 * Computes a natural human syllable/breath envelope at time `tSec` for text.
 * Produces crisp vocal swells, brief inter-word dips, and soft sentence pauses
 * so fallback Android TTS feels genuinely expressive.
 */
export function simulatedSpeechAmplitude(tSec: number, seed = 1): number {
  const s = Math.max(0, tSec);
  const phrase = 0.55 + 0.45 * Math.sin(s * 2.05 + seed * 0.7);
  const wordGate = 0.5 + 0.5 * Math.sin(s * 6.4 + Math.sin(s * 1.9 + seed) * 1.4);
  const syllable = 0.5 + 0.5 * Math.sin(s * 14.2 + seed * 1.3);
  const micro = 0.85 + 0.15 * Math.sin(s * 23.0 + seed * 2.1);
  // Brief breath pause every ~3.4s
  const breath = Math.abs(Math.sin(s * 0.92 + seed * 0.35)) < 0.14 ? 0.18 : 1;
  return clamp01((0.12 + 0.88 * phrase * (0.35 + 0.65 * wordGate) * (0.45 + 0.55 * syllable)) * micro * breath);
}

/** Starts a smooth simulated cadence tied to an agent utterance. */
export function startSimulatedCadence(agent: AgentId, text = ''): () => void {
  if (stopActiveDriver) {
    const prev = stopActiveDriver;
    stopActiveDriver = null;
    prev();
  }
  const seed = (text.length % 17) + 1;
  const startMs = Date.now();
  let stopped = false;
  let timer = 0;

  const tick = () => {
    if (stopped) return;
    const tSec = (Date.now() - startMs) / 1000;
    const next = simulatedSpeechAmplitude(tSec, seed);
    const smoothed = currentLevel * 0.38 + next * 0.62;
    setSpeechLevel(smoothed, true, agent);
    timer = globalThis.setTimeout(tick, 45) as unknown as number;
  };

  setSpeechLevel(0.28, true, agent);
  timer = globalThis.setTimeout(tick, 45) as unknown as number;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    globalThis.clearTimeout(timer);
    if (stopActiveDriver === stop) stopActiveDriver = null;
    setSpeechLevel(0, false, null);
  };
  stopActiveDriver = stop;
  return stop;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new Ctor();
    return sharedCtx;
  } catch {
    return null;
  }
}

/**
 * Attaches a real-time Web Audio AnalyserNode to an ElevenLabs HTMLAudioElement.
 * If Web Audio is unavailable or reports flat silence (e.g. suspended context),
 * automatically blends into the natural syllable cadence so playback stays alive.
 */
export function attachElementAnalyser(
  el: HTMLAudioElement,
  agent: AgentId,
  text = '',
): () => void {
  const ctx = getAudioContext();
  if (!ctx) return startSimulatedCadence(agent, text);
  // In Android WebView, routing <audio> through createMediaElementSource while
  // AudioContext is suspended (e.g. after background/voice trigger) silences
  // real WAV playback. Play directly and drive cadence until ctx is running.
  if (ctx.state !== 'running') {
    void ctx.resume().catch(() => undefined);
    return startSimulatedCadence(agent, text);
  }

  if (stopActiveDriver) {
    const prev = stopActiveDriver;
    stopActiveDriver = null;
    prev();
  }

  let source: MediaElementAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  try {
    source = ctx.createMediaElementSource(el);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;
    source.connect(analyser);
    analyser.connect(ctx.destination);
  } catch {
    return startSimulatedCadence(agent, text);
  }

  const samples = new Uint8Array(analyser.fftSize);
  const startMs = Date.now();
  const seed = (text.length % 17) + 1;
  let stopped = false;
  let rafId = 0;
  let fallbackTimer = 0;
  let silentFrames = 0;

  const sampleTick = () => {
    if (stopped || !analyser) return;
    analyser.getByteTimeDomainData(samples);
    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) {
      const norm = (samples[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / samples.length);
    const boosted = clamp01(rms * 4.4);
    let target = boosted;

    if (boosted < 0.015) {
      silentFrames += 1;
      if (silentFrames > 14 && !el.paused && !el.ended) {
        target = simulatedSpeechAmplitude((Date.now() - startMs) / 1000, seed) * 0.85;
      }
    } else {
      silentFrames = 0;
    }

    const smooth = target > currentLevel ? currentLevel * 0.25 + target * 0.75 : currentLevel * 0.62 + target * 0.38;
    setSpeechLevel(smooth, true, agent);

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(sampleTick);
    } else {
      fallbackTimer = globalThis.setTimeout(sampleTick, 45) as unknown as number;
    }
  };

  setSpeechLevel(0.18, true, agent);
  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(sampleTick);
  } else {
    fallbackTimer = globalThis.setTimeout(sampleTick, 45) as unknown as number;
  }

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    if (fallbackTimer) globalThis.clearTimeout(fallbackTimer);
    try {
      source?.disconnect();
    } catch {
      /* ignore */
    }
    try {
      analyser?.disconnect();
    } catch {
      /* ignore */
    }
    if (stopActiveDriver === stop) stopActiveDriver = null;
    setSpeechLevel(0, false, null);
  };
  stopActiveDriver = stop;
  return stop;
}

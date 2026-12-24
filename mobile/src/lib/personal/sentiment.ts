/**
 * JARVIS ULTRA — Optional Sentiment & Stress Signal.
 *
 * Heuristic, on-device, clearly uncertain signal. This is NOT a medical or
 * psychological diagnosis and must never be presented as fact. The user can
 * disable it completely; nothing is sent to any server by this module.
 */

export type SentimentLabel = 'positive' | 'neutral' | 'negative' | 'mixed';

export type SentimentResult = {
  label: SentimentLabel;
  /** 0–1 heuristic confidence. */
  confidence: number;
  /** Simple score in [-1, 1]. */
  score: number;
  signals: string[];
  disclaimer: string;
};

export type VoiceStressResult = {
  /** 0–1 heuristic arousal/stress indicator, or null when not enough signal. */
  stress: number | null;
  label: 'calm' | 'elevated' | 'high' | 'unknown';
  confidence: number;
  signals: string[];
  disclaimer: string;
};

export const SENTIMENT_ENABLED_KEY = 'jarvis.sentiment.enabled.v1';
export const SENTIMENT_EVENT = 'jarvis:sentiment';

export const SENTIMENT_DISCLAIMER =
  'Heuristic signal only, not a medical or psychological diagnosis. Can be wrong; disable anytime in Settings.';
export const VOICE_STRESS_DISCLAIMER =
  'Heuristic estimate from voice energy/pace only, not a health or stress diagnosis. Results vary by mic and environment.';

const POSITIVE = [
  'happy', 'great', 'good', 'awesome', 'excellent', 'love', 'thanks', 'thank', 'nice', 'wonderful',
  'amazing', 'perfect', 'excited', 'khush', 'acha', 'accha', 'badhiya', 'mast', 'shandar', 'dhanyavad',
  'badhiya', 'zabardast', 'sahi', 'khushi',
];
const NEGATIVE = [
  'sad', 'bad', 'terrible', 'awful', 'hate', 'angry', 'tired', 'stressed', 'anxious', 'worried',
  'upset', 'frustrated', 'problem', 'fail', 'failed', 'pain', 'stress', 'dukhi', 'gussa', 'pareshan',
  'thak', 'bura', 'kharab', 'tension', 'chinta', 'dar',
];
const INTENSIFIERS = ['very', 'really', 'too', 'bahut', 'bohot', 'extremely', 'so'];

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function emit(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(SENTIMENT_EVENT));
    }
  } catch {
    /* ignore */
  }
}

export function isSentimentEnabled(): boolean {
  const st = storage();
  if (!st) return false;
  try {
    return st.getItem(SENTIMENT_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSentimentEnabled(enabled: boolean): boolean {
  const st = storage();
  if (st) {
    try {
      if (enabled) st.setItem(SENTIMENT_ENABLED_KEY, '1');
      else st.removeItem(SENTIMENT_ENABLED_KEY);
    } catch {
      /* ignore */
    }
  }
  emit();
  return !!enabled;
}

/** Heuristic sentiment of English/Hinglish text. */
export function analyzeSentiment(text: string): SentimentResult {
  const clean = (text || '').toLowerCase();
  const words = clean.replace(/[^a-z\u0900-\u097F\s]/g, ' ').split(/\s+/).filter(Boolean);
  const signals: string[] = [];
  let pos = 0;
  let neg = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const boosted = i > 0 && INTENSIFIERS.includes(words[i - 1]);
    if (POSITIVE.includes(w)) {
      pos += boosted ? 1.5 : 1;
      if (signals.length < 6) signals.push(`+${w}${boosted ? ' (intensified)' : ''}`);
    } else if (NEGATIVE.includes(w)) {
      neg += boosted ? 1.5 : 1;
      if (signals.length < 6) signals.push(`-${w}${boosted ? ' (intensified)' : ''}`);
    }
  }

  if (/[!]{2,}/.test(clean)) {
    signals.push('multiple exclamation marks');
    pos += 0.25;
  }
  if (/\?\?+/.test(clean)) {
    signals.push('repeated question marks');
    neg += 0.25;
  }

  const total = pos + neg;
  if (total === 0) {
    return { label: 'neutral', confidence: 0.5, score: 0, signals, disclaimer: SENTIMENT_DISCLAIMER };
  }
  const score = Math.max(-1, Math.min(1, (pos - neg) / Math.max(1, total)));
  let label: SentimentLabel;
  if (pos > 0 && neg > 0 && Math.abs(score) < 0.25) label = 'mixed';
  else if (score > 0.15) label = 'positive';
  else if (score < -0.15) label = 'negative';
  else label = 'neutral';
  const confidence = Math.min(0.9, 0.35 + Math.min(0.4, total * 0.1) + Math.abs(score) * 0.15);
  return {
    label,
    confidence: Number(confidence.toFixed(2)),
    score: Number(score.toFixed(2)),
    signals,
    disclaimer: SENTIMENT_DISCLAIMER,
  };
}

/**
 * Estimate stress proxy from raw audio energy samples (e.g. 0–1 RMS per frame).
 * Higher energy variability + frequent loud spikes → elevated signal.
 */
export function analyzeVoiceStress(energySamples: number[]): VoiceStressResult {
  const samples = (energySamples || []).filter((n) => Number.isFinite(n)).map((n) => Math.max(0, n));
  if (samples.length < 12) {
    return {
      stress: null,
      label: 'unknown',
      confidence: 0,
      signals: ['not enough audio frames'],
      disclaimer: VOICE_STRESS_DISCLAIMER,
    };
  }
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  if (mean < 0.015) {
    return {
      stress: null,
      label: 'unknown',
      confidence: 0.1,
      signals: ['very low voice energy (silence?)'],
      disclaimer: VOICE_STRESS_DISCLAIMER,
    };
  }
  const variance = samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length;
  const cv = Math.sqrt(variance) / mean;
  const spikes = samples.filter((s) => s > mean * 1.8).length / samples.length;
  const raw = Math.min(1, cv * 0.9 + spikes * 1.2);
  const stress = Number(raw.toFixed(2));
  const label = stress >= 0.65 ? 'high' : stress >= 0.38 ? 'elevated' : 'calm';
  const signals = [`energy variability ${cv.toFixed(2)}`, `loud spikes ${(spikes * 100).toFixed(0)}%`];
  return {
    stress,
    label,
    confidence: Number(Math.min(0.75, 0.3 + samples.length / 200).toFixed(2)),
    signals,
    disclaimer: VOICE_STRESS_DISCLAIMER,
  };
}

/** Sentiment only if the user has opted in; otherwise null. */
export function maybeAnalyzeSentiment(text: string): SentimentResult | null {
  if (!isSentimentEnabled()) return null;
  return analyzeSentiment(text);
}

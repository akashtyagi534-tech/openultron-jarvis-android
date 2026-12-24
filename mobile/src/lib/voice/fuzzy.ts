/**
 * Fuzzy matching for spoken names: the assistant's wake word and app names.
 *
 * Speech recognizers mishear short words ("whatsap", "yotube", "altol" for
 * "Ultron"). This module keeps the fuzzy rules pure so both the command parser
 * and the tests agree on them; the native voice service mirrors the wake-word
 * checks in Java.
 */
import type { TargetApp } from '../../plugins/automation';

export const DEFAULT_ASSISTANT_NAME = 'Jarvis';

const JARVIS_VARIANTS = [
  'jarvis', 'jarvish', 'jarviss', 'jarvus', 'jarves', 'jarvas',
  'jarviz', 'jarvies', 'jarwish', 'jervish', 'jervis', 'jarvi',
  'jara', 'jar', 'जार्विस', 'जार्विश', 'जार्वेस', 'जारा', 'जार',
];
const ULTRON_VARIANTS = ['ultron', 'ultrons', 'ultran', 'altron', 'altol', 'alltron', 'ऑल्ट्रॉन'];

const FILLERS = new Set(['hey', 'ok', 'okay', 'arre', 'sun', 'suno', 'hi', 'hello', 'oye', 'हे', 'हेलो', 'हाय', 'नमस्ते', 'सुनो']);

/** Lowercase, collapse whitespace, drop most punctuation (keeps Devanagari). */
export function normalizePhrase(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Clean a user-entered assistant name. Falls back to Jarvis when empty and heals known typos. */
export function sanitizeAssistantName(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_ASSISTANT_NAME;
  const cleaned = raw
    .replace(/[\u0000-\u001f<>"'`]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\bdilruba[\s._-]*[il1|]n\b/gi, 'Dilruba')
    .trim()
    .slice(0, 24);
  return cleaned || DEFAULT_ASSISTANT_NAME;
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** 1 = identical, 0 = nothing in common. */
export function similarity(a: string, b: string): number {
  const x = normalizePhrase(a);
  const y = normalizePhrase(b);
  if (!x && !y) return 1;
  const max = Math.max(x.length, y.length);
  if (!max) return 0;
  return 1 - levenshtein(x, y) / max;
}

/** Every spelling accepted as the wake word for this assistant name. */
export function wakeAliases(assistantName = DEFAULT_ASSISTANT_NAME): string[] {
  const name = sanitizeAssistantName(assistantName);
  const lower = normalizePhrase(name);
  const out = new Set<string>([name.toLowerCase(), lower]);
  // The product answers to both classic names and their known speech-to-text
  // mishearings ("altol" -> Ultron) while it still has a classic name.
  if (lower === 'jarvis') {
    for (const v of JARVIS_VARIANTS) out.add(v);
    for (const v of ULTRON_VARIANTS) out.add(v);
  } else if (lower === 'ultron') {
    for (const v of ULTRON_VARIANTS) out.add(v);
    for (const v of JARVIS_VARIANTS) out.add(v);
  }
  return [...out].filter(Boolean);
}

/** Does one spoken token address the assistant? */
export function matchesWakeToken(token: string, assistantName = DEFAULT_ASSISTANT_NAME): boolean {
  const t = normalizePhrase(token);
  if (!t) return false;
  const name = sanitizeAssistantName(assistantName);
  const aliases = wakeAliases(name);
  if (aliases.includes(t)) return true;
  // Custom names get tolerant matching too, but only for reasonably long words
  // so everyday four-letter words do not wake the assistant by accident.
  if (t.length >= 5) {
    const target = normalizePhrase(name);
    if (target.length >= 4 && similarity(t, target) >= 0.72) return true;
  }
  return false;
}

/**
 * Split a leading wake word (optionally preceded by "hey", "ok", "arre"…)
 * from a phrase. Returns `matched: false` when the phrase did not address the
 * assistant; `command` is what remains.
 */
export function splitWake(raw: string, assistantName = DEFAULT_ASSISTANT_NAME): { matched: boolean; command: string } {
  const text = raw.trim();
  if (!text) return { matched: false, command: '' };
  const re = /[\p{L}\p{M}\p{N}]+/gu;
  let first: RegExpExecArray | null;
  let remaining = text;
  let offset = 0;
  while ((first = re.exec(text))) {
    const token = first[0];
    const lower = token.toLowerCase();
    if (lower === 'जार्विस' || lower === 'ऑल्ट्रॉन' || /[\u0900-\u097f]/.test(lower)) {
      if (FILLERS.has(lower) && offset === 0) {
        offset = first.index + token.length;
        remaining = text.slice(offset);
        if (!remaining.trim()) return { matched: false, command: text };
        continue;
      }
      if (matchesWakeToken(token, assistantName)) {
        return { matched: true, command: text.slice(first.index + token.length).replace(/^[\s,.:!\-—]+/, '').trim() };
      }
      return { matched: false, command: text };
    }
    if (FILLERS.has(lower) && offset === 0) {
      offset = first.index + token.length;
      // Only skip a filler if something follows it; a lone "hey" is not a wake.
      remaining = text.slice(offset);
      if (!remaining.trim()) return { matched: false, command: text };
      continue;
    }
    if (matchesWakeToken(token, assistantName)) {
      return { matched: true, command: text.slice(first.index + token.length).replace(/^[\s,.:!\-—]+/, '').trim() };
    }
    break;
  }
  return { matched: false, command: text };
}

// ------------------------------------------------------------------ app names
export type AppSuggestion = { app: TargetApp; label: string; score: number; heard: string };

export const APP_META: Record<TargetApp, { label: string; names: string[] }> = {
  whatsapp: { label: 'WhatsApp', names: ['whatsapp', 'whats app', 'whatsap', 'watsapp', 'whatsup', 'wa'] },
  youtube: { label: 'YouTube', names: ['youtube', 'you tube', 'yotube', 'yt'] },
  gemini: { label: 'Gemini', names: ['gemini', 'gemni', 'जेमिनी'] },
  chatgpt: { label: 'ChatGPT', names: ['chatgpt', 'chat gpt', 'chatgtp', 'gpt'] },
  antigem: { label: 'AntiGem', names: ['antigem', 'anti gem', 'antijem'] },
  instagram: { label: 'Instagram', names: ['instagram', 'insta', 'instgram', 'ig'] },
  gmail: { label: 'Gmail', names: ['gmail', 'mail', 'जीमेल'] },
};

/** Best matching app for a heard name, with a 0..1 confidence score. */
export function fuzzyAppMatch(heard: string): AppSuggestion | null {
  const phrase = normalizePhrase(heard);
  if (!phrase) return null;
  let best: AppSuggestion | null = null;
  for (const app of Object.keys(APP_META) as TargetApp[]) {
    for (const name of APP_META[app].names) {
      const norm = normalizePhrase(name);
      let score = phrase === norm ? 1 : similarity(phrase, norm);
      // One-word spoken names should not score high just because they share letters.
      if (phrase.length < 3) score = 0;
      if (!best || score > best.score) best = { app, label: APP_META[app].label, score, heard: phrase };
    }
  }
  return best && best.score >= 0.45 ? best : null;
}

/** High confidence: open the app. Lower confidence: ask "Did you mean…?". */
export const APP_AUTO_OPEN_SCORE = 0.78;
export const APP_SUGGEST_SCORE = 0.55;

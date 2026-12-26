/**
 * Levenshtein Auto-Correction Pipeline (isolated transcript middleware).
 *
 * Runs on incoming speech-to-text transcripts BEFORE intent parsing. Each word
 * is scored against a known-entity dictionary using Levenshtein edit distance;
 * only low-confidence words (typos/mishearings) that clear the confidence
 * threshold are replaced with the highest-scoring dictionary match. Ordinary
 * words, contact names, and punctuation are preserved.
 *
 * Usage:
 *   const result = autocorrectTranscript('watsapp kholo');
 *   // result.text === 'WhatsApp kholo'
 *   const middleware = createTranscriptAutocorrectMiddleware();
 *   const corrected = middleware(raw, (text, res) => text);
 */
import { levenshtein } from './fuzzy';

export type TranscriptCorrection = {
  original: string;
  replacement: string;
  distance: number;
  confidence: number;
};

export type AutocorrectResult = {
  text: string;
  changed: boolean;
  corrections: TranscriptCorrection[];
};

export type AutocorrectOptions = {
  /** Known entity / command dictionary (canonical spellings). */
  dictionary?: readonly string[];
  /** Exact alias map (lowercase alias -> canonical spelling). */
  aliases?: Record<string, string>;
  /** Minimum Levenshtein similarity (0..1) to accept a fuzzy replacement. Default 0.80. */
  minConfidence?: number;
  /** Ignore words shorter than this unless they match an alias exactly. Default 3. */
  minTokenLength?: number;
};

export type DictionaryMatch = {
  match: string;
  distance: number;
  confidence: number;
};

/**
 * Default known entities: the 9 agents, supported apps and settings
 * destinations. Only proper entities are fuzzy-matched so ordinary English /
 * Hinglish words in a sentence are never rewritten to a lookalike command.
 */
export const DEFAULT_COMMAND_DICTIONARY: readonly string[] = [
  // Core agents + assistant names
  'Jarvis', 'Ultron', 'Dilruba', 'Spidey', 'Thunder', 'Vision', 'Hacker', 'Biz', 'Sentinel',
  // Apps
  'WhatsApp', 'YouTube', 'Instagram', 'Gemini', 'ChatGPT', 'AntiGem', 'Gmail',
  // Settings destinations & device nouns with distinctive spellings
  'Settings', 'Bluetooth', 'Accessibility', 'Display', 'Location', 'Storage', 'Battery',
  'Hotspot', 'Developer', 'Airplane', 'Flashlight', 'Alarm',
];

/** Common phonetic spellings / exact aliases mapped to canonical entities. */
export const DEFAULT_COMMAND_ALIASES: Record<string, string> = {
  yt: 'YouTube',
  ig: 'Instagram',
  gpt: 'ChatGPT',
  wa: 'WhatsApp',
  insta: 'Instagram',
  watsapp: 'WhatsApp',
  watsap: 'WhatsApp',
  whatsap: 'WhatsApp',
  whatsaap: 'WhatsApp',
  whatapp: 'WhatsApp',
  whatsup: 'WhatsApp',
  yotube: 'YouTube',
  youtub: 'YouTube',
  youtbe: 'YouTube',
  instgram: 'Instagram',
  instagran: 'Instagram',
  gemni: 'Gemini',
  chatgtp: 'ChatGPT',
  antijem: 'AntiGem',
  jarves: 'Jarvis',
  jarvish: 'Jarvis',
  jarviz: 'Jarvis',
  ultran: 'Ultron',
  altron: 'Ultron',
  altol: 'Ultron',
  dlruba: 'Dilruba',
  thnder: 'Thunder',
  sentinal: 'Sentinel',
  haker: 'Hacker',
  setings: 'Settings',
  blutooth: 'Bluetooth',
  wifi: 'Wi-Fi',
  wify: 'Wi-Fi',
  wi: 'Wi-Fi',
  opne: 'open',
  serch: 'search',
  rells: 'reels',
  rell: 'reel',
  rils: 'reels',
  ril: 'reel',
  scrol: 'scroll',
  skrol: 'scroll',
  scrole: 'scroll',
  clik: 'click',
  klick: 'click',
  clck: 'click',
  torhc: 'Torch',
  timre: 'Timer',
};

const WORD_RE = /\p{L}[\p{L}\p{M}]*/gu;

function normalizeToken(raw: string): string {
  return raw.normalize('NFKC').toLowerCase();
}

function isSingleWordEntry(entry: string): boolean {
  return !/\s/.test(entry.trim());
}

type VocabEntry = { key: string; canonical: string };

function buildExactMap(
  dictionary: readonly string[],
  aliases: Record<string, string>,
): Map<string, VocabEntry> {
  const seen = new Map<string, VocabEntry>();
  for (const raw of dictionary) {
    const canonical = String(raw ?? '').trim();
    if (!canonical || !isSingleWordEntry(canonical)) continue;
    const key = normalizeToken(canonical);
    if (key && !seen.has(key)) seen.set(key, { key, canonical });
  }
  for (const [alias, canonicalRaw] of Object.entries(aliases)) {
    const canonical = String(canonicalRaw ?? '').trim();
    const key = normalizeToken(alias);
    if (!key || !canonical || !isSingleWordEntry(canonical)) continue;
    // An explicit alias always wins over the plain dictionary entry.
    seen.set(key, { key, canonical });
  }
  return seen;
}

/** Only canonical dictionary entries participate in fuzzy Levenshtein matching. */
function buildFuzzyVocabulary(dictionary: readonly string[]): VocabEntry[] {
  const seen = new Map<string, VocabEntry>();
  for (const raw of dictionary) {
    const canonical = String(raw ?? '').trim();
    if (!canonical || !isSingleWordEntry(canonical)) continue;
    const key = normalizeToken(canonical);
    if (key && !seen.has(key)) seen.set(key, { key, canonical });
  }
  return [...seen.values()];
}

function maxAllowedDistance(len: number): number {
  if (len <= 3) return 1;
  if (len <= 7) return 2;
  return 3;
}

function preserveCase(original: string, canonical: string): string {
  const letters = original.replace(/[^\p{L}]/gu, '');
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) {
    return canonical.toUpperCase();
  }
  return canonical;
}

/**
 * Score a single word against a dictionary using Levenshtein distance.
 * Returns the highest-scoring match that clears `minConfidence`, or null.
 */
export function bestDictionaryMatch(
  token: string,
  dictionary: readonly string[] = DEFAULT_COMMAND_DICTIONARY,
  options: Omit<AutocorrectOptions, 'dictionary' | 'aliases'> & { aliases?: Record<string, string> } = {},
): DictionaryMatch | null {
  const clean = normalizeToken(token);
  if (!clean) return null;
  const aliases = options.aliases ?? DEFAULT_COMMAND_ALIASES;
  const minConfidence = Math.max(0, Math.min(1, options.minConfidence ?? 0.8));
  const minTokenLength = Math.max(1, Math.floor(options.minTokenLength ?? 3));
  const exactMap = buildExactMap(dictionary, aliases);
  const vocab = buildFuzzyVocabulary(dictionary);

  // Exact match (canonical or alias) => confidence 1, distance 0.
  const exact = exactMap.get(clean);
  if (exact) {
    const sameSpelling =
      normalizeToken(exact.canonical) === clean && token.trim() === exact.canonical;
    return {
      match: sameSpelling ? token.trim() : exact.canonical,
      distance: 0,
      confidence: 1,
    };
  }

  if (clean.length < minTokenLength) return null;

  let best: DictionaryMatch | null = null;
  const limit = maxAllowedDistance(clean.length);
  for (const entry of vocab) {
    // Conservative guards against false positives on ordinary words:
    //  - never collapse plurals or inflections ("songs" -> "song");
    //  - skip prefix/suffix variants ("time"/"timer", "under"/"thunder");
    //  - typos almost always keep the first letter ("maker" is not "hacker").
    if (clean === `${entry.key}s` || clean === `${entry.key}es`) continue;
    if (clean[0] !== entry.key[0]) continue;
    if (entry.key.startsWith(clean) || clean.startsWith(entry.key)) continue;
    if (entry.key.endsWith(clean) || clean.endsWith(entry.key)) continue;
    if (Math.abs(clean.length - entry.key.length) > limit) continue;
    const distance = levenshtein(clean, entry.key);
    if (distance > limit) continue;
    const maxLen = Math.max(clean.length, entry.key.length);
    const confidence = maxLen ? 1 - distance / maxLen : 0;
    if (confidence < minConfidence) continue;
    if (
      !best ||
      confidence > best.confidence ||
      (confidence === best.confidence && distance < best.distance)
    ) {
      best = { match: entry.canonical, distance, confidence };
    }
  }
  return best;
}

/**
 * Auto-correct an incoming transcript before intent processing.
 * Preserves whitespace, punctuation, numbers, unknown/contact words, and
 * returns the list of accepted corrections with their scores.
 */
export function autocorrectTranscript(
  raw: string,
  options: AutocorrectOptions = {},
): AutocorrectResult {
  const input = typeof raw === 'string' ? raw : '';
  if (!input.trim()) return { text: input, changed: false, corrections: [] };
  const dictionary = options.dictionary ?? DEFAULT_COMMAND_DICTIONARY;
  const aliases = options.aliases ?? DEFAULT_COMMAND_ALIASES;
  const corrections: TranscriptCorrection[] = [];
  let out = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  WORD_RE.lastIndex = 0;

  while ((match = WORD_RE.exec(input))) {
    out += input.slice(lastIndex, match.index);
    const original = match[0];
    // Never touch slash-command tokens like `/ig-human` or URL path segments.
    if (match.index > 0 && input[match.index - 1] === '/') {
      out += original;
      lastIndex = match.index + original.length;
      continue;
    }
    const hit = bestDictionaryMatch(original, dictionary, {
      aliases,
      minConfidence: options.minConfidence,
      minTokenLength: options.minTokenLength,
    });
    if (!hit || (hit.distance === 0 && normalizeToken(hit.match) === normalizeToken(original))) {
      out += original;
    } else {
      const replacement = preserveCase(original, hit.match);
      if (replacement === original) {
        out += original;
      } else {
        out += replacement;
        corrections.push({
          original,
          replacement,
          distance: hit.distance,
          confidence: Math.round(hit.confidence * 1000) / 1000,
        });
      }
    }
    lastIndex = match.index + original.length;
  }
  out += input.slice(lastIndex);
  return { text: out, changed: corrections.length > 0, corrections };
}

/** Convenience wrapper that returns only the corrected transcript string. */
export function autocorrectTranscriptText(raw: string, options: AutocorrectOptions = {}): string {
  return autocorrectTranscript(raw, options).text;
}

/**
 * Middleware factory for the incoming transcript flow. Calls `next` with the
 * corrected transcript and the full correction result.
 */
export function createTranscriptAutocorrectMiddleware(options: AutocorrectOptions = {}) {
  return function transcriptAutocorrectMiddleware<T>(
    raw: string,
    next: (corrected: string, result: AutocorrectResult) => T,
  ): T {
    const result = autocorrectTranscript(raw, options);
    return next(result.text, result);
  };
}

/** Default middleware instance ready to wrap intent processing. */
export const transcriptAutocorrectMiddleware = createTranscriptAutocorrectMiddleware();

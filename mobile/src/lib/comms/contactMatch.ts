/**
 * Multi-token & fuzzy phone contact matching helper.
 *
 * Bridges phrases like "Amit basket" -> "Amit Big Basket" / "Amit BigBasket"
 * even when an intermediate token ("Big") sits between words, or when speech
 * recognition slightly misspells a contact name.
 */
import type { ContactRow } from '../../plugins/calls-sms';
import { levenshtein } from '../voice/fuzzy';

const CONTACT_FILLERS = new Set([
  'ko', 'ka', 'ke', 'ki', 'ji', 'bhai', 'sir', 'madam', 'maam', 'number', 'num',
  'no', 'phone', 'mobile', 'call', 'dial', 'lagao', 'laga', 'do', 'karo', 'milao',
  'please', 'or', 'aur', 'and',
]);

export type ScoredContact = ContactRow & {
  score: number;
  matchedBy: 'exact' | 'tokens' | 'fuzzy';
};

export function normalizeContactText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeContactQuery(raw: string): string[] {
  const words = normalizeContactText(raw).split(' ').filter(Boolean);
  const meaningful = words.filter((w) => w.length >= 2 && !CONTACT_FILLERS.has(w));
  return meaningful.length ? meaningful : words.filter((w) => w.length >= 2);
}

/**
 * Scores a single contact row against a spoken/typed query.
 * Higher is better; 0 means no useful match.
 */
export function scoreContactMatch(
  query: string,
  name: string,
  number: string,
): { score: number; matchedBy: 'exact' | 'tokens' | 'fuzzy' } {
  const qNorm = normalizeContactText(query);
  const nNorm = normalizeContactText(name);
  const qDigits = query.replace(/[^0-9]/g, '');
  const nDigits = number.replace(/[^0-9]/g, '');

  if (!qNorm && qDigits.length < 4) return { score: 0, matchedBy: 'fuzzy' };
  if (qNorm && nNorm === qNorm) return { score: 100, matchedBy: 'exact' };
  if (qDigits.length >= 4 && nDigits.includes(qDigits)) return { score: 92, matchedBy: 'exact' };

  const qTokens = tokenizeContactQuery(query);
  const nTokens = nNorm.split(' ').filter(Boolean);
  const nCompact = nNorm.replace(/\s+/g, '');

  if (qNorm && qNorm.length >= 3 && nNorm.startsWith(qNorm)) {
    return { score: 88, matchedBy: 'exact' };
  }
  if (qNorm && qNorm.length >= 3 && nNorm.includes(qNorm)) {
    return { score: 82, matchedBy: 'exact' };
  }
  if (!qTokens.length) return { score: 0, matchedBy: 'fuzzy' };

  let exactTokenHits = 0;
  let subTokenHits = 0;
  let fuzzyTokenHits = 0;
  let score = 0;

  for (const qt of qTokens) {
    if (nTokens.includes(qt)) {
      exactTokenHits++;
      score += 28;
      continue;
    }
    if (nTokens.some((nt) => nt.startsWith(qt) || (qt.length >= 3 && nt.includes(qt))) || (qt.length >= 3 && nCompact.includes(qt))) {
      subTokenHits++;
      score += 20;
      continue;
    }
    // Fuzzy Levenshtein check per token (catches small STT typos like "bascket" / "ameet").
    const maxDist = qt.length >= 6 ? 2 : qt.length >= 4 ? 1 : 0;
    if (maxDist > 0 && nTokens.some((nt) => nt.length >= 3 && levenshtein(qt, nt) <= maxDist)) {
      fuzzyTokenHits++;
      score += 14;
    }
  }

  const allTokensHit = exactTokenHits + subTokenHits === qTokens.length;
  if (allTokensHit) {
    return { score: Math.max(72, score + 16), matchedBy: 'tokens' };
  }
  if (exactTokenHits + subTokenHits + fuzzyTokenHits === qTokens.length) {
    return { score: Math.max(52, score + 10), matchedBy: 'fuzzy' };
  }
  if (exactTokenHits > 0 || subTokenHits > 0 || fuzzyTokenHits > 0) {
    return { score, matchedBy: 'fuzzy' };
  }
  return { score: 0, matchedBy: 'fuzzy' };
}

/**
 * Merges results from native `searchContacts` with per-token fallback lookups
 * so multi-word queries like "Amit basket" still find "Amit Big Basket" even
 * on mocks or older APK bridges that only do SQL `LIKE '%query%'`.
 */
export async function lookupContactsFuzzy(
  query: string,
  searchFn: (q: string, limit: number) => Promise<ContactRow[]>,
  limit = 5,
): Promise<ScoredContact[]> {
  const seen = new Map<string, ScoredContact>();

  const ingest = (rows: ContactRow[]) => {
    for (const r of rows) {
      const key = `${normalizeContactText(r.name)}|${r.number.replace(/[^0-9+]/g, '')}`;
      const local = scoreContactMatch(query, r.name, r.number);
      const nativeScore = typeof r.score === 'number' ? r.score : 0;
      // Preserve native exact/token matches when native returned them without a score
      // (e.g. legacy mock returning [{ name: 'Amit', number: '...' }]).
      const effScore = Math.max(local.score, nativeScore, r.score === undefined ? 75 : 0);
      const matchedBy: ScoredContact['matchedBy'] =
        local.score >= 82
          ? 'exact'
          : local.score >= 70
            ? 'tokens'
            : r.matchedBy ?? (r.score === undefined ? 'exact' : local.matchedBy);
      const existing = seen.get(key);
      if (!existing || effScore > existing.score) {
        seen.set(key, { ...r, score: effScore, matchedBy });
      }
    }
  };

  const direct = await searchFn(query, Math.max(limit, 5)).catch(() => []);
  ingest(direct);

  const tokens = tokenizeContactQuery(query);
  const hasStrongMatch = [...seen.values()].some((c) => c.score >= 70);
  if (tokens.length >= 2 && (!seen.size || !hasStrongMatch)) {
    for (const tok of tokens.slice(0, 3)) {
      const rows = await searchFn(tok, 8).catch(() => []);
      ingest(rows);
    }
  } else if (!seen.size && tokens.length === 1 && tokens[0].length >= 4) {
    // Prefix retry for minor ending typos (e.g., "ameet" -> "ame", "basket" -> "bask").
    const prefix = tokens[0].slice(0, Math.max(3, tokens[0].length - 2));
    const rows = await searchFn(prefix, 8).catch(() => []);
    ingest(rows);
  }

  return [...seen.values()]
    .filter((c) => c.score >= 14)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit);
}

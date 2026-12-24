/**
 * JARVIS ULTRA — Trend Scanner.
 *
 * Pure helpers that turn raw search results (from `web/intel.ts` connectors)
 * into a scored, categorised and de-duplicated trend report with video ideas.
 * The scanner only works with whatever the user-supplied search connectors
 * return; it never scrapes sites that disallow automated access.
 */

export type TrendCategory =
  | 'tech'
  | 'ai'
  | 'business'
  | 'finance'
  | 'health'
  | 'entertainment'
  | 'education'
  | 'news'
  | 'other';

export type RawTrend = {
  title: string;
  url?: string;
  snippet?: string;
  source?: string;
  publishedAt?: string | number;
};

export type TrendItem = {
  id: string;
  title: string;
  url?: string;
  snippet: string;
  source?: string;
  publishedAt?: string;
  category: TrendCategory;
  /** 0–100 relevance score (recency + keyword match + source diversity). */
  relevance: number;
  keywords: string[];
  videoIdeas: string[];
};

export type TrendReport = {
  id: string;
  ts: number;
  query: string;
  items: TrendItem[];
  droppedDuplicates: number;
};

export type TrendScanConfig = {
  enabled: boolean;
  frequencyHours: number;
  maxItems: number;
  categories: TrendCategory[];
  /** Keywords the user cares about — boost matching trends and generate ideas. */
  interests: string[];
};

export const TRENDS_CONFIG_KEY = 'jarvis.trends.config.v1';
export const TRENDS_REPORTS_KEY = 'jarvis.trends.reports.v1';
export const TRENDS_EVENT = 'jarvis:trends';

export const DEFAULT_TREND_CONFIG: TrendScanConfig = {
  enabled: false,
  frequencyHours: 12,
  maxItems: 10,
  categories: ['ai', 'tech', 'business', 'entertainment'],
  interests: [],
};

const CATEGORY_KEYWORDS: Record<Exclude<TrendCategory, 'other'>, string[]> = {
  ai: ['ai', 'artificial intelligence', 'gpt', 'llm', 'gemini', 'machine learning', 'neural', 'chatbot', 'agent', 'openai', 'deepseek'],
  tech: ['tech', 'technology', 'android', 'iphone', 'app', 'gadget', 'software', 'chip', 'cloud', 'cyber', 'device'],
  business: ['business', 'startup', 'market', 'ecommerce', 'sales', 'brand', 'product', 'launch', 'revenue', 'company'],
  finance: ['finance', 'stock', 'crypto', 'market', 'invest', 'money', 'bank', 'rupee', 'dollar', 'nifty', 'sensex'],
  health: ['health', 'fitness', 'workout', 'diet', 'sleep', 'mental', 'doctor', 'medicine', 'wellness', 'yoga'],
  entertainment: ['movie', 'film', 'music', 'song', 'celebrity', 'game', 'gaming', 'series', 'trailer', 'ott', 'vlog'],
  education: ['education', 'exam', 'course', 'learn', 'student', 'school', 'college', 'tutorial', 'study', 'upsc'],
  news: ['news', 'breaking', 'update', 'today', 'live', 'report', 'announce', 'release'],
};

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'your', 'you', 'are', 'was',
  'how', 'why', 'what', 'when', 'who', 'will', 'can', 'has', 'have', 'into', 'about',
  'after', 'over', 'new', 'top', 'best', 'its', 'our', 'his', 'her', 'they', 'them',
  'ke', 'ki', 'ka', 'ko', 'se', 'mein', 'me', 'hai', 'aur', 'par', 'ek', 'yeh', 'kya',
]);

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
      window.dispatchEvent(new CustomEvent(TRENDS_EVENT));
    }
  } catch {
    /* ignore */
  }
}

export function tokenize(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

export function classifyTrend(text: string): TrendCategory {
  const lower = ` ${(text || '').toLowerCase()} `;
  let best: TrendCategory = 'other';
  let bestScore = 0;
  for (const [cat, words] of Object.entries(CATEGORY_KEYWORDS) as Array<[Exclude<TrendCategory, 'other'>, string[]]>) {
    let score = 0;
    for (const w of words) {
      if (lower.includes(` ${w} `) || lower.includes(`${w}s `) || lower.includes(`${w},`)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = cat;
    }
  }
  return best;
}

function normaliseTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9\u0900-\u097F\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const sa = new Set(a);
  const sb = new Set(b);
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter += 1;
  return inter / (sa.size + sb.size - inter);
}

function toTime(value?: string | number): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function scoreTrend(
  raw: RawTrend,
  tokens: string[],
  interests: string[],
  now: number,
  sourceCount: Map<string, number>,
): number {
  let score = 30;
  // Recency bonus (up to +30 for very fresh, decaying to 0 after 7 days).
  const published = toTime(raw.publishedAt);
  if (published != null) {
    const ageHours = Math.max(0, (now - published) / 3600000);
    score += Math.max(0, 30 - Math.min(30, ageHours / 5.6));
  } else {
    score += 10;
  }
  // Interest match (+30 max).
  if (interests.length) {
    const lower = `${raw.title} ${raw.snippet ?? ''}`.toLowerCase();
    let hits = 0;
    for (const interest of interests) {
      if (lower.includes(interest.toLowerCase().trim())) hits += 1;
    }
    score += Math.min(30, hits * 12);
  }
  // Keyword richness (+10 max).
  score += Math.min(10, tokens.length);
  // Source diversity bonus.
  if (raw.source) {
    const count = sourceCount.get(raw.source) ?? 0;
    score -= Math.min(15, count * 3);
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function generateVideoIdeas(title: string, category: TrendCategory, keywords: string[]): string[] {
  const topic = title.trim().replace(/[.!?]+$/, '');
  const kw = keywords[0] || category;
  return [
    `60-second explainer: ${topic}`,
    `Top 3 things nobody tells you about ${kw}`,
    ` Hindi/Hinglish quick take: ${topic} — kya aapke liye useful hai?`,
  ];
}

export type ScanOptions = {
  now?: number;
  maxItems?: number;
  interests?: string[];
  categories?: TrendCategory[];
};

/**
 * Turn raw search results into a deduplicated, classified, scored trend report.
 * Items are de-duplicated by normalised title and token-set overlap (> 0.55).
 */
export function scanTrends(query: string, raw: RawTrend[], options: ScanOptions = {}): TrendReport {
  const now = options.now ?? Date.now();
  const interests = (options.interests ?? []).map((s) => s.trim()).filter(Boolean);
  const maxItems = Math.max(1, Math.min(50, options.maxItems ?? 10));
  const allowedCats = options.categories?.length ? new Set(options.categories) : null;

  const sourceCount = new Map<string, number>();
  const seenTitles = new Set<string>();
  const kept: Array<{ item: TrendItem; tokenSet: string[] }> = [];
  let droppedDuplicates = 0;

  for (const r of raw) {
    const title = (r.title || '').trim();
    if (!title) continue;
    const norm = normaliseTitle(title);
    if (!norm) continue;
    const tokens = tokenize(`${title} ${r.snippet ?? ''}`);
    if (seenTitles.has(norm)) {
      droppedDuplicates += 1;
      continue;
    }
    const duplicate = kept.some((k) => {
      const a = Array.from(new Set(tokens));
      const b = k.tokenSet;
      const sim = jaccard(a, b);
      return norm === normaliseTitle(k.item.title) || sim > 0.55 || (tokens.length > 1 && k.item.title.toLowerCase().includes(title.toLowerCase()));
    });
    if (duplicate) {
      droppedDuplicates += 1;
      continue;
    }
    seenTitles.add(norm);

    const category = classifyTrend(`${title} ${r.snippet ?? ''}`);
    if (allowedCats && !allowedCats.has(category) && category !== 'other') continue;

    const keywords = Array.from(new Set(tokens)).slice(0, 8);
    const relevance = scoreTrend(r, tokens, interests, now, sourceCount);
    const item: TrendItem = {
      id: `tr-${now}-${kept.length}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      url: r.url,
      snippet: (r.snippet ?? '').trim().slice(0, 400),
      source: r.source,
      publishedAt: r.publishedAt != null ? String(r.publishedAt) : undefined,
      category,
      relevance,
      keywords,
      videoIdeas: generateVideoIdeas(title, category, keywords),
    };
    kept.push({ item, tokenSet: Array.from(new Set(tokens)) });
    if (r.source) sourceCount.set(r.source, (sourceCount.get(r.source) ?? 0) + 1);
  }

  const items = kept
    .map((k) => k.item)
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, maxItems);

  return {
    id: `report-${now}-${Math.random().toString(36).slice(2, 6)}`,
    ts: now,
    query,
    items,
    droppedDuplicates,
  };
}

export function loadTrendConfig(): TrendScanConfig {
  const st = storage();
  if (!st) return { ...DEFAULT_TREND_CONFIG };
  try {
    const raw = JSON.parse(st.getItem(TRENDS_CONFIG_KEY) || 'null') as Partial<TrendScanConfig> | null;
    const merged = { ...DEFAULT_TREND_CONFIG, ...(raw ?? {}) };
    return {
      enabled: !!merged.enabled,
      frequencyHours: Math.max(1, Math.min(168, Math.floor(Number(merged.frequencyHours) || 12))),
      maxItems: Math.max(1, Math.min(50, Math.floor(Number.isFinite(Number(merged.maxItems)) ? Number(merged.maxItems) : 10))),
      categories: Array.isArray(merged.categories) ? merged.categories : DEFAULT_TREND_CONFIG.categories,
      interests: Array.isArray(merged.interests)
        ? merged.interests.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
        : [],
    };
  } catch {
    return { ...DEFAULT_TREND_CONFIG };
  }
}

export function saveTrendConfig(patch: Partial<TrendScanConfig>): TrendScanConfig {
  const next = { ...loadTrendConfig(), ...patch };
  const clean: TrendScanConfig = {
    enabled: !!next.enabled,
    frequencyHours: Math.max(1, Math.min(168, Math.floor(Number(next.frequencyHours) || 12))),
    maxItems: Math.max(1, Math.min(50, Math.floor(Number.isFinite(Number(next.maxItems)) ? Number(next.maxItems) : 10))),
    categories: Array.isArray(next.categories) ? next.categories : DEFAULT_TREND_CONFIG.categories,
    interests: Array.isArray(next.interests)
      ? next.interests.map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
      : [],
  };
  const st = storage();
  if (st) {
    try {
      st.setItem(TRENDS_CONFIG_KEY, JSON.stringify(clean));
    } catch {
      /* ignore */
    }
  }
  emit();
  return clean;
}

export function loadTrendReports(): TrendReport[] {
  const st = storage();
  if (!st) return [];
  try {
    const raw = JSON.parse(st.getItem(TRENDS_REPORTS_KEY) || '[]');
    return Array.isArray(raw) ? (raw as TrendReport[]).slice(0, 20) : [];
  } catch {
    return [];
  }
}

export function saveTrendReport(report: TrendReport): TrendReport[] {
  const next = [report, ...loadTrendReports()].slice(0, 20);
  const st = storage();
  if (st) {
    try {
      st.setItem(TRENDS_REPORTS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }
  emit();
  return next;
}

export function clearTrendReports(): void {
  const st = storage();
  if (st) {
    try {
      st.removeItem(TRENDS_REPORTS_KEY);
    } catch {
      /* ignore */
    }
  }
  emit();
}

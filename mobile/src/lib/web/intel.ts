/**
 * JARVIS ULTRA Phase 3 — Browser & Web Intelligence:
 *  - Optional Google Custom Search API (CSE) & Bing Search v7 connectors (Keystore-stored)
 *  - Webpage text extractor & multi-URL comparator
 *  - YouTube public caption XML / transcript parser
 *  - Assisted form-fill preview with Sentinel sensitive-field warnings
 *
 * Strictly zero CAPTCHA/auth/paywall bypasses. Honest error reporting on CORS/disabled captions.
 */
import { SecureKeys } from '../secure-keys';
import { webSearch, type Finding } from '../agent/research';

export const GOOGLE_CSE_KEY_STORAGE = 'ultron.search.googleCseKey';
export const GOOGLE_CSE_CX_STORAGE = 'ultron.search.googleCseCx';
export const BING_SEARCH_KEY_STORAGE = 'ultron.search.bingKey';

export async function googleCustomSearch(query: string, limit = 6): Promise<Finding[]> {
  const [{ value: key }, { value: cx }] = await Promise.all([
    SecureKeys.get({ key: GOOGLE_CSE_KEY_STORAGE }).catch(() => ({ value: null })),
    SecureKeys.get({ key: GOOGLE_CSE_CX_STORAGE }).catch(() => ({ value: null })),
  ]);
  if (!key || !cx) return [];
  const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(key)}&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(query)}&num=${Math.min(10, Math.max(1, limit))}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Google CSE HTTP ${res.status}`);
  const j = (await res.json()) as {
    items?: Array<{ title?: string; link?: string; snippet?: string }>;
  };
  return (j.items ?? [])
    .filter((i) => i.link)
    .map((i) => ({
      title: i.title ?? i.link!,
      url: i.link!,
      summary: i.snippet ?? '',
    }));
}

export async function bingWebSearch(query: string, limit = 6): Promise<Finding[]> {
  const { value: key } = await SecureKeys.get({ key: BING_SEARCH_KEY_STORAGE }).catch(() => ({ value: null }));
  if (!key) return [];
  const url = `https://api.bing.microsoft.com/v7.0/search?q=${encodeURIComponent(query)}&count=${Math.min(10, Math.max(1, limit))}`;
  const res = await fetch(url, {
    headers: { 'Ocp-Apim-Subscription-Key': key },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Bing Search HTTP ${res.status}`);
  const j = (await res.json()) as {
    webPages?: { value?: Array<{ name?: string; url?: string; snippet?: string }> };
  };
  return (j.webPages?.value ?? [])
    .filter((i) => i.url)
    .map((i) => ({
      title: i.name ?? i.url!,
      url: i.url!,
      summary: i.snippet ?? '',
    }));
}

/** Unified search: tries Google CSE -> Bing -> existing custom/DuckDuckGo fallback. */
export async function multiEngineSearch(query: string): Promise<{ source: string; findings: Finding[] }> {
  const errors: string[] = [];
  try {
    const g = await googleCustomSearch(query);
    if (g.length) return { source: 'Google CSE', findings: g };
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  }
  try {
    const b = await bingWebSearch(query);
    if (b.length) return { source: 'Bing v7', findings: b };
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  }
  const fallback = await webSearch(query);
  return {
    source: fallback.length ? 'Default/DDG' : errors.length ? `Error (${errors[0]})` : 'No results',
    findings: fallback,
  };
}

const decodeEntities = (s: string): string =>
  s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)));

export function stripHtmlToText(html: string): { title: string; text: string; prices: string[]; headings: string[] } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';
  const headings = [...html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)]
    .map((m) => decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim())
    .filter((h) => h.length >= 3)
    .slice(0, 12);
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(p|div|li|br|tr|h[1-6])[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decodeEntities(stripped)
    .split(/\n+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 12_000);
  const prices = [...new Set([...text.matchAll(/(?:₹|Rs\.?|\$|USD|INR)\s?\d[\d,]*(?:\.\d{1,2})?/gi)].map((m) => m[0]))].slice(0, 12);
  return { title, text, prices, headings };
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function fetchWebpageText(url: string): Promise<{ url: string; title: string; text: string; wordCount: number; prices: string[]; headings: string[] }> {
  if (!isSafeHttpUrl(url)) throw new Error('Only valid http(s) URLs are allowed.');
  const res = await fetch(url.trim(), { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const html = await res.text();
  const parsed = stripHtmlToText(html);
  const wordCount = parsed.text ? parsed.text.split(/\s+/).length : 0;
  return { url: url.trim(), ...parsed, wordCount };
}

export type PageComparisonRow = {
  url: string;
  title: string;
  wordCount: number;
  prices: string[];
  headings: string[];
  snippet: string;
  error?: string;
};

export async function compareWebpages(urls: string[]): Promise<PageComparisonRow[]> {
  const clean = urls.map((u) => u.trim()).filter(Boolean).slice(0, 4);
  return Promise.all(
    clean.map(async (url): Promise<PageComparisonRow> => {
      try {
        const p = await fetchWebpageText(url);
        return {
          url: p.url,
          title: p.title || p.url,
          wordCount: p.wordCount,
          prices: p.prices,
          headings: p.headings,
          snippet: p.text.slice(0, 450),
        };
      } catch (e) {
        return {
          url,
          title: url,
          wordCount: 0,
          prices: [],
          headings: [],
          snippet: '',
          error: e instanceof Error ? e.message : String(e),
        };
      }
    }),
  );
}

export function extractYoutubeVideoId(raw: string): string | null {
  const s = raw.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace(/^\//, '').slice(0, 11);
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    const v = u.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const sm = u.pathname.match(/\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
    if (sm) return sm[1];
  } catch {
    /* ignore */
  }
  return null;
}

export function parseYoutubeCaptionXml(xml: string): string {
  const segments = [...xml.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)]
    .map((m) => decodeEntities(m[1]).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return segments.join(' ');
}

export async function fetchYoutubeTranscript(urlOrId: string): Promise<{ videoId: string; transcript: string; lang: string }> {
  const videoId = extractYoutubeVideoId(urlOrId);
  if (!videoId) throw new Error('Valid YouTube URL ya 11-char Video ID do.');
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const res = await fetch(watchUrl, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`YouTube watch page HTTP ${res.status}`);
  const html = await res.text();
  const trackMatch = html.match(/"captionTracks":(\[[\s\S]*?\])\s*,\s*"/);
  if (!trackMatch) {
    throw new Error('Public captions nahi mile (video captions disabled ya WebView CORS blocked).');
  }
  const tracks = JSON.parse(trackMatch[1]) as Array<{ baseUrl?: string; languageCode?: string }>;
  const chosen =
    tracks.find((t) => t.languageCode?.startsWith('hi')) ??
    tracks.find((t) => t.languageCode?.startsWith('en')) ??
    tracks[0];
  if (!chosen?.baseUrl) throw new Error('Caption track URL unavailable.');
  const capRes = await fetch(chosen.baseUrl, { signal: AbortSignal.timeout(10_000) });
  if (!capRes.ok) throw new Error(`Caption fetch HTTP ${capRes.status}`);
  const xml = await capRes.text();
  const transcript = parseYoutubeCaptionXml(xml);
  if (!transcript) throw new Error('Caption XML empty.');
  return { videoId, transcript, lang: chosen.languageCode || 'auto' };
}

export type FormFieldEntry = { label: string; value: string };
export type FormPreview = {
  url: string;
  fields: Array<FormFieldEntry & { sensitive: boolean }>;
  warnings: string[];
  requiresConfirm: true;
};

const SENSITIVE_FIELD_RE = /(password|passcode|otp|pin|cvv|card\s*num|aadha?ar|pan\s*num|bank\s*acc|secret|token)/i;

export function buildFormPreview(url: string, fields: FormFieldEntry[]): FormPreview {
  const checked = fields
    .filter((f) => f.label.trim())
    .map((f) => ({
      label: f.label.trim(),
      value: f.value,
      sensitive: SENSITIVE_FIELD_RE.test(f.label),
    }));
  const warnings: string[] = [];
  const sens = checked.filter((f) => f.sensitive);
  if (sens.length) {
    warnings.push(`Sensitive fields detected (${sens.map((s) => s.label).join(', ')}): NEVER auto-submitted — type manually or verify carefully.`);
  }
  return { url: url.trim(), fields: checked, warnings, requiresConfirm: true };
}

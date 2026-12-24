/**
 * JARVIS ULTRA v3.0 — Parsers for the public catalog repositories used by
 * Tier 1 resolution:
 *   - public-apis (api-list.json or README markdown tables)
 *   - awesome-chatgpt-prompts (README markdown `## Act as ...` sections)
 *   - free-for-dev (README markdown category headings + bullet links)
 *
 * Pure functions only; network fetching lives in the registry / catalog store.
 */

export type ApiCatalogEntry = {
  name: string;
  description: string;
  link: string;
  auth: string;
  https: boolean;
  cors: string;
  category: string;
};

export type PromptCatalogEntry = {
  title: string;
  prompt: string;
  category?: string;
};

export type FreeServiceEntry = {
  category: string;
  name: string;
  url: string;
  description: string;
};

function cleanCell(v: string): string {
  return v.trim().replace(/^`+|`+$/g, '').trim();
}

function parseLinkCell(cell: string): { name: string; link: string } {
  const m = cell.match(/\[([^\]]+)\]\(([^)]+)\)/);
  if (m) return { name: m[1].trim(), link: m[2].trim() };
  const url = cell.match(/https?:\/\/\S+/);
  return { name: cell.replace(/https?:\/\/\S+/, '').trim(), link: url ? url[0] : '' };
}

/** Parse a boolean-ish cell (`Yes`, `No`, `true`, `false`). */
function parseBool(v: string): boolean {
  return /^(yes|true|1|y)$/i.test(cleanCell(v));
}

/** Parse public-apis README markdown tables into entries. */
export function parsePublicApisMarkdown(md: string): ApiCatalogEntry[] {
  const out: ApiCatalogEntry[] = [];
  let category = 'General';
  for (const raw of (md || '').split(/\r?\n/)) {
    const line = raw.trim();
    const heading = line.match(/^###\s+(.+?)\s*$/);
    if (heading) {
      category = heading[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
      continue;
    }
    if (!line.startsWith('|')) continue;
    // Split table row; tolerate markdown links but not escaped pipes inside URLs.
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (cells.length < 5) continue;
    if (/^-{2,}/.test(cells[0]) || /^api$/i.test(cells[0]) || /^name$/i.test(cells[0])) continue;
    const { name, link } = parseLinkCell(cells[0]);
    if (!name || !link || !/^https?:\/\//i.test(link)) continue;
    const description = cells[1] || '';
    const auth = cleanCell(cells[2] || '');
    const https = parseBool(cells[3] || '');
    const cors = cleanCell(cells[4] || '');
    if (!description && !auth) continue;
    out.push({ name, description, link, auth: auth || 'Unknown', https, cors: cors || 'Unknown', category });
  }
  return out;
}

/** Parse public-apis `api-list.json` (array or `{entries:[...]}`). */
export function parsePublicApisJson(json: unknown): ApiCatalogEntry[] {
  let list: unknown[] = [];
  if (Array.isArray(json)) list = json;
  else if (json && typeof json === 'object') {
    const obj = json as Record<string, unknown>;
    if (Array.isArray(obj.entries)) list = obj.entries;
    else if (Array.isArray(obj.apis)) list = obj.apis;
  }
  const out: ApiCatalogEntry[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const name = String(o.API ?? o.name ?? '').trim();
    const link = String(o.Link ?? o.link ?? o.url ?? '').trim();
    if (!name || !/^https?:\/\//i.test(link)) continue;
    const httpsRaw = o.HTTPS ?? o.https;
    const https = typeof httpsRaw === 'boolean' ? httpsRaw : parseBool(String(httpsRaw ?? ''));
    out.push({
      name,
      description: String(o.Description ?? o.description ?? '').trim(),
      link,
      auth: String(o.Auth ?? o.auth ?? 'Unknown').trim() || 'Unknown',
      https,
      cors: String(o.CORS ?? o.cors ?? 'Unknown').trim() || 'Unknown',
      category: String(o.Category ?? o.category ?? 'General').trim() || 'General',
    });
  }
  return out;
}

/** Parse awesome-chatgpt-prompts README sections (`## Act as ...`). */
export function parseAwesomePromptsMarkdown(md: string): PromptCatalogEntry[] {
  const out: PromptCatalogEntry[] = [];
  const skipTitles = /^(awesome chatgpt prompts|table of contents|contents|contributing|license|credits)$/i;
  const lines = (md || '').split(/\r?\n/);
  let title: string | null = null;
  let body: string[] = [];

  const flush = () => {
    if (!title) return;
    const prompt = body
      .join('\n')
      .replace(/^>\s?/gm, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (prompt && prompt.length >= 20 && !/^\s*[-*]\s*\[[^\]]+\]\(#/.test(prompt)) {
      out.push({ title: title.replace(/^Act as\s+/i, 'Act as ').trim(), prompt: prompt.slice(0, 6000) });
    }
    title = null;
    body = [];
  };

  for (const raw of lines) {
    const heading = raw.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      flush();
      const h = heading[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
      title = skipTitles.test(h) ? null : h;
      continue;
    }
    if (title) body.push(raw);
  }
  flush();
  return out;
}

/** Parse free-for-dev README categories and bullet entries. */
export function parseFreeForDevMarkdown(md: string): FreeServiceEntry[] {
  const out: FreeServiceEntry[] = [];
  let category = 'General';
  for (const raw of (md || '').split(/\r?\n/)) {
    const line = raw.trim();
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      category = heading[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
      continue;
    }
    const bullet = line.match(/^[*+-]\s+\[([^\]]+)\]\(([^)]+)\)\s*(?:[-–—:]\s*(.+))?$/);
    if (!bullet) continue;
    const name = bullet[1].trim();
    const url = bullet[2].trim();
    const description = (bullet[3] || '').trim();
    if (!name || !/^https?:\/\//i.test(url)) continue;
    // Skip table-of-contents bullets that have no description.
    if (!description && /^#/.test(url)) continue;
    if (!description) continue;
    out.push({ category, name, url, description });
  }
  return out;
}

/** Extract one or more markdown links from text (used for repo file discovery). */
export function extractMarkdownLinks(md: string): Array<{ label: string; url: string }> {
  const out: Array<{ label: string; url: string }> = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(md || ''))) out.push({ label: m[1], url: m[2] });
  return out;
}

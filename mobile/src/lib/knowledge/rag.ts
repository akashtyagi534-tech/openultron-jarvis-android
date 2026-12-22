/**
 * Knowledge Base / RAG Document Trainer (`knowledge_chunks` SQLite table):
 *  - Pure chunking & text extraction for uploaded PDFs, TXT/MD files, and URLs
 *  - Fast searchable SQLite storage on Android (`BrainMemory.*KnowledgeChunk*`)
 *    with localStorage fallback in web/tests
 *  - Smart RAG context injection returning top matching snippets + source tags
 *    so chat bubbles display `Source: [PDF Name]`.
 */
import { Capacitor } from '@capacitor/core';
import { BrainMemory, type NativeKnowledgeChunk } from '../../plugins/brain-memory';
import { looksLikeSecret } from '../memory/brain';
import { normalizeAgentId, type AgentId } from '../agents/registry';

export type KnowledgeChunk = NativeKnowledgeChunk;
export const KNOWLEDGE_CHANGED_EVENT = 'jarvis:knowledge-changed';
const LOCAL_KEY = 'jarvis.knowledge.chunks';

function emitChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(KNOWLEDGE_CHANGED_EVENT));
}

function readLocal(): KnowledgeChunk[] {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]') as KnowledgeChunk[];
  } catch {
    return [];
  }
}

function writeLocal(rows: KnowledgeChunk[]): void {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(rows.slice(0, 300)));
  } catch {
    /* ignore */
  }
}

/** Split extracted document text into overlapping ~650-char chunks cleanly. */
export function chunkText(text: string, chunkSize = 650, overlap = 100): string[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!normalized) return [];
  if (normalized.length <= chunkSize) return [normalized];
  const out: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(normalized.length, start + chunkSize);
    if (end < normalized.length) {
      const br = Math.max(
        normalized.lastIndexOf('\n', end),
        normalized.lastIndexOf('. ', end),
        normalized.lastIndexOf(' ', end),
      );
      if (br > start + chunkSize * 0.5) end = br + 1;
    }
    const piece = normalized.slice(start, end).trim();
    if (piece) out.push(piece);
    if (end >= normalized.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return out;
}

/** Lightweight HTML -> clean readable text stripper for Website URL importer. */
export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|br|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extract readable ASCII/UTF-8 text strings from PDF bytes without heavy native libs.
 * Handles literal text operators `(text) Tj` and `[(a) 12 (b)] TJ` plus FlateDecode
 * streams when Web DecompressionStream is available.
 */
export async function extractTextFromPdfBytes(bytes: Uint8Array): Promise<string> {
  const latin = new TextDecoder('latin1').decode(bytes);
  const parts: string[] = [];

  const pullTextOps = (content: string) => {
    const tjMatches = content.match(/\((?:\\.|[^\\()])*\)\s*Tj/g);
    if (tjMatches) {
      for (const m of tjMatches) {
        const inner = m.slice(1, m.lastIndexOf(')'));
        parts.push(unescapePdfLiteral(inner));
      }
    }
    const arrMatches = content.match(/\[(?:[^\[\]]|\((?:\\.|[^\\()])*\))*\]\s*TJ/g);
    if (arrMatches) {
      for (const arr of arrMatches) {
        const lits = arr.match(/\((?:\\.|[^\\()])*\)/g);
        if (lits) parts.push(lits.map((s) => unescapePdfLiteral(s.slice(1, -1))).join(''));
      }
    }
  };

  pullTextOps(latin);

  // Also attempt FlateDecode stream inflation if browser supports DecompressionStream.
  if (parts.join(' ').trim().length < 80 && typeof DecompressionStream !== 'undefined') {
    const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let match: RegExpExecArray | null;
    while ((match = streamRe.exec(latin)) !== null && parts.length < 400) {
      const start = match.index + match[0].indexOf(match[1]);
      const end = start + match[1].length;
      const slice = bytes.slice(start, end);
      try {
        const ds = new DecompressionStream('deflate');
        const writer = ds.writable.getWriter();
        void writer.write(slice).catch(() => undefined);
        void writer.close().catch(() => undefined);
        const rawOut = await new Response(ds.readable).arrayBuffer();
        const decoded = new TextDecoder('latin1').decode(rawOut);
        pullTextOps(decoded);
      } catch {
        /* non-flate stream or encrypted PDF stream */
      }
    }
  }

  const out = parts
    .join(' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u0900-\u097F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out;
}

function unescapePdfLiteral(s: string): string {
  return s
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

export async function addKnowledgeDocument(opts: {
  title: string;
  source: string;
  text: string;
  tags?: string;
  agentId?: AgentId | 'all';
}): Promise<number> {
  const chunks = chunkText(opts.text);
  if (!chunks.length) throw new Error('Is document me readable text nahi mila.');
  const agentId = !opts.agentId || opts.agentId === 'all' ? 'all' : normalizeAgentId(opts.agentId);
  let saved = 0;

  for (let i = 0; i < chunks.length; i++) {
    const content = chunks[i];
    if (looksLikeSecret(content)) continue;
    const chunkTitle = chunks.length > 1 ? `${opts.title} (part ${i + 1}/${chunks.length})` : opts.title;
    if (Capacitor.isNativePlatform()) {
      await BrainMemory.putKnowledgeChunk({
        title: chunkTitle,
        source: opts.source,
        tags: opts.tags ?? '',
        agentId,
        content,
      });
    } else {
      const rows = readLocal();
      rows.unshift({
        id: `kc-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        title: chunkTitle,
        source: opts.source,
        tags: opts.tags ?? '',
        agentId,
        content,
        created: Date.now(),
      });
      writeLocal(rows);
    }
    saved++;
  }
  emitChanged();
  return saved;
}

export async function importWebsiteKnowledge(opts: {
  url: string;
  title?: string;
  tags?: string;
  agentId?: AgentId | 'all';
}): Promise<{ saved: number; title: string }> {
  const cleanUrl = opts.url.trim();
  if (!/^https?:\/\/.+/i.test(cleanUrl)) throw new Error('Valid http/https URL paste karo.');
  const res = await fetch(cleanUrl, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Website fetch failed: HTTP ${res.status}`);
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (opts.title?.trim() || stripHtmlToText(titleMatch?.[1] || '') || new URL(cleanUrl).hostname).slice(0, 80);
  const text = stripHtmlToText(html);
  const saved = await addKnowledgeDocument({
    title,
    source: cleanUrl,
    text,
    tags: opts.tags ?? 'web',
    agentId: opts.agentId ?? 'all',
  });
  return { saved, title };
}

export async function listKnowledgeChunks(agentId = '', limit = 120): Promise<KnowledgeChunk[]> {
  const normFilter = agentId && agentId !== 'all' ? normalizeAgentId(agentId) : '';
  if (Capacitor.isNativePlatform()) {
    const res = await BrainMemory.listKnowledgeChunks({ agentId: normFilter, limit });
    return (res.chunks ?? []).map((c) => ({
      ...c,
      agentId: c.agentId === 'all' ? 'all' : normalizeAgentId(c.agentId),
    }));
  }
  let rows = readLocal().map((r) => ({
    ...r,
    agentId: r.agentId === 'all' ? 'all' : normalizeAgentId(r.agentId),
  }));
  if (normFilter) {
    rows = rows.filter((r) => r.agentId === normFilter || r.agentId === 'all');
  }
  return rows.sort((a, b) => b.created - a.created).slice(0, limit);
}

export async function deleteKnowledgeChunk(id: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await BrainMemory.deleteKnowledgeChunk({ id });
  } else {
    writeLocal(readLocal().filter((r) => r.id !== id));
  }
  emitChanged();
}

export async function clearKnowledgeSource(source = ''): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await BrainMemory.clearKnowledgeChunks({ source });
  } else {
    writeLocal(source ? readLocal().filter((r) => r.source !== source) : []);
  }
  emitChanged();
}

function queryWords(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^(the|and|for|with|mera|mere|meri|pdf|se|batao|kya|hai|ka|ki|ke|from|about)$/.test(w));
}

/**
 * Search `knowledge_chunks` and return compact RAG prompt context + distinct
 * source names so the chat UI can display `Source: [PDF Name]`.
 */
export async function searchKnowledgeContext(
  query: string,
  agentId: AgentId | 'all' = 'all',
  maxChars = 900,
): Promise<{ context: string; sources: string[] }> {
  const words = queryWords(query);
  if (!words.length) return { context: '', sources: [] };

  let pool: KnowledgeChunk[] = [];
  if (Capacitor.isNativePlatform()) {
    const filterId = agentId === 'all' ? '' : normalizeAgentId(agentId);
    const hit = await BrainMemory.searchKnowledgeChunks({ query: words[0], agentId: filterId, limit: 20 });
    pool = (hit.chunks ?? []).map((c) => ({
      ...c,
      agentId: c.agentId === 'all' ? 'all' : normalizeAgentId(c.agentId),
    }));
    if (pool.length < 4) {
      const extra = await listKnowledgeChunks(filterId, 50);
      const ids = new Set(pool.map((p) => p.id));
      for (const e of extra) if (!ids.has(e.id)) pool.push(e);
    }
  } else {
    pool = await listKnowledgeChunks(agentId === 'all' ? '' : agentId, 120);
  }

  const scored = pool
    .map((chunk) => {
      const hay = `${chunk.title} ${chunk.source} ${chunk.tags} ${chunk.content}`.toLowerCase();
      let score = 0;
      for (const w of words) {
        if (hay.includes(w)) score += chunk.title.toLowerCase().includes(w) ? 4 : 2;
      }
      if (agentId !== 'all' && chunk.agentId === agentId) score += 1;
      return { chunk, score };
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  if (!scored.length) return { context: '', sources: [] };

  const sources: string[] = [];
  let out = 'Relevant Knowledge Base snippets (cite accurately, do not fabricate external commands):\n';
  for (const { chunk } of scored) {
    const label = chunk.source || chunk.title;
    if (!sources.includes(label)) sources.push(label);
    const line = `- [${chunk.title}] ${chunk.content.slice(0, 320)}\n`;
    if (out.length + line.length > maxChars) break;
    out += line;
  }
  return { context: out.trim(), sources };
}

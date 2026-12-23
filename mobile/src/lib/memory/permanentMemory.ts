/**
 * Explicit "Permanent Save" Memory (`permanent_memory` SQLite table, is_pinned = 1):
 *  - Never evicted by rolling cleanup.
 *  - Triggered by phrases like "isko permanent save karo", "ye yaad rakhna",
 *    "hamesha ke liye save kar lo", "baad mein batana".
 *  - Automatically injected into EVERY agent's system context so queries like
 *    "maine kya save karwaya tha?" or "wo baat yaad hai?" recall accurately.
 *  - Syncs to Google Drive `/Jarvis-Brain/permanent_memory.json`.
 */
import { Capacitor } from '@capacitor/core';
import { BrainMemory, type NativePermanentMemory } from '../../plugins/brain-memory';
import { looksLikeSecret, scoreMemory } from './brain';
import { getRecentContextTurns } from '../agents/contextBuffer';

export type PermanentMemoryRow = NativePermanentMemory;

const KEY = 'jarvis.permanent_memory';
export const PERMANENT_MEMORY_EVENT = 'jarvis:permanent-memory';

function emitChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PERMANENT_MEMORY_EVENT));
}

function readLocal(): PermanentMemoryRow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]') as PermanentMemoryRow[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeLocal(rows: PermanentMemoryRow[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(rows));
  } catch {
    /* ignore */
  }
}

/** Resolve explicit body or fall back to the latest meaningful turn in contextBuffer. */
export function resolveLastReferencedContent(explicitBody?: string): { content: string; sourceTurn: string } {
  const clean = (explicitBody ?? '').replace(/\s+/g, ' ').trim();
  const turns = getRecentContextTurns(13);
  const lastMeaningful = [...turns]
    .reverse()
    .find(
      (t) =>
        t.text &&
        !/\b(permanent\s+save|ye\s+yaad\s+rakhna|hamesha\s+ke\s+liye\s+save|baad\s+mein\s+batana)\b/i.test(t.text),
    );
  const sourceTurn = lastMeaningful ? `${lastMeaningful.role}: ${lastMeaningful.text}` : '';
  if (clean) return { content: clean, sourceTurn };
  return { content: lastMeaningful?.text ?? '', sourceTurn };
}

export async function savePermanentMemory(input: {
  id?: string;
  content: string;
  category?: string;
  agentId?: string;
  sourceTurn?: string;
  tags?: string;
}): Promise<PermanentMemoryRow> {
  const content = input.content.replace(/\s+/g, ' ').trim();
  if (!content) throw new Error('Save karne ke liye koi fact ya baat nahi mili.');
  if (looksLikeSecret(content) || looksLikeSecret(input.sourceTurn ?? '')) {
    throw new Error('Password/OTP/API key permanent memory me save nahi hota. SecureKeys use karo.');
  }
  if (Capacitor.isNativePlatform()) {
    const { entry } = await BrainMemory.putPermanentMemory({
      id: input.id,
      content,
      category: input.category ?? 'pinned',
      agentId: input.agentId ?? 'all',
      sourceTurn: input.sourceTurn ?? '',
      isPinned: true,
      tags: input.tags ?? 'permanent',
    });
    emitChange();
    return entry;
  }
  const now = Date.now();
  const rows = readLocal();
  const id = input.id || `pm-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const idx = rows.findIndex((r) => r.id === id);
  const row: PermanentMemoryRow = {
    id,
    content,
    category: input.category ?? 'pinned',
    agentId: input.agentId ?? 'all',
    sourceTurn: input.sourceTurn ?? '',
    isPinned: true,
    tags: input.tags ?? 'permanent',
    created: idx >= 0 ? rows[idx].created : now,
    updated: now,
  };
  if (idx >= 0) rows[idx] = row;
  else rows.unshift(row);
  writeLocal(rows);
  emitChange();
  return row;
}

export async function listPermanentMemories(limit = 100): Promise<PermanentMemoryRow[]> {
  if (Capacitor.isNativePlatform()) {
    const { entries } = await BrainMemory.listPermanentMemory({ limit });
    return entries ?? [];
  }
  return readLocal()
    .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || b.updated - a.updated)
    .slice(0, limit);
}

export async function searchPermanentMemories(query: string, limit = 12): Promise<PermanentMemoryRow[]> {
  const q = query.trim();
  if (!q) return listPermanentMemories(limit);
  if (Capacitor.isNativePlatform()) {
    const { entries } = await BrainMemory.searchPermanentMemory({ query: q, limit });
    if (entries?.length) return entries;
    return listPermanentMemories(Math.min(limit, 6));
  }
  const all = readLocal();
  const scored = all
    .map((r) => ({
      r,
      s: scoreMemory(q, { title: r.content, body: r.sourceTurn, tags: `${r.category} ${r.tags}`, updated: r.updated }),
    }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.r);
  return scored.length ? scored : all.slice(0, Math.min(limit, 6));
}

export async function deletePermanentMemory(id: string): Promise<void> {
  if (!id) return;
  if (Capacitor.isNativePlatform()) {
    await BrainMemory.deletePermanentMemory({ id });
    emitChange();
    return;
  }
  writeLocal(readLocal().filter((r) => r.id !== id));
  emitChange();
}

/**
 * Compact pinned context injected into EVERY agent's system prompt so permanent
 * facts/instructions are never forgotten across sessions or rolling cleanups.
 */
export async function permanentMemoryContext(query = '', maxChars = 750): Promise<string> {
  const rows = query.trim() ? await searchPermanentMemories(query, 8) : await listPermanentMemories(8);
  if (!rows.length) return '';
  let out = 'PERMANENT PINNED MEMORY (Boss asked you to remember these forever; honor them faithfully):\n';
  for (const r of rows) {
    const line = `- [PINNED] ${r.content}\n`;
    if (out.length + line.length > maxChars) break;
    out += line;
  }
  return out.trim();
}

/**
 * The memory brain: notes, tasks, reminders, ideas, project configs,
 * checklists and learned rules that the assistant keeps across sessions.
 *
 * Android: SQLite through the BrainMemory Capacitor plugin.
 * Web/dev: IndexedDB when available, localStorage otherwise (tests).
 *
 * Secrets are refused here on purpose: API keys and passwords belong to the
 * Keystore-backed secure store (lib/secure-keys.ts).
 */
import { Capacitor } from '@capacitor/core';
import { BrainMemory } from '../../plugins/brain-memory';

export type MemoryKind =
  | 'note'
  | 'task'
  | 'reminder'
  | 'idea'
  | 'config'
  | 'checklist'
  | 'rule'
  | 'conversation'
  | 'preference';

export type Memory = {
  id: string;
  kind: MemoryKind;
  title: string;
  body: string;
  tags: string;
  created: number;
  updated: number;
};

export type NewMemory = {
  id?: string;
  kind?: MemoryKind;
  title: string;
  body?: string;
  tags?: string[];
};

export interface MemoryStore {
  name: string;
  put(m: NewMemory): Promise<Memory>;
  all(limit?: number, kind?: string): Promise<Memory[]>;
  search(query: string, limit?: number): Promise<Memory[]>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

const SECRET =
  /(?:(password|passwd|pwd|api[_-]?key|secret|token)\s*(?::|=|\bis\b|\bhai\b)\s*\S{4,}|\b(?:otp|pin)\s*(?::|=|\bis\b|\bhai\b)?\s*\d{4,8}\b)/i;

export function looksLikeSecret(text: string): boolean {
  return SECRET.test(text);
}

// ------------------------------------------------------------------ native
const nativeStore: MemoryStore = {
  name: 'sqlite',
  async put(m) {
    const { memory } = await BrainMemory.put({
      id: m.id,
      kind: m.kind,
      title: m.title,
      body: m.body,
      tags: m.tags,
    });
    return { ...memory, kind: memory.kind as MemoryKind };
  },
  async all(limit = 200, kind = '') {
    const { memories } = await BrainMemory.all({ limit, kind });
    return memories.map((m) => ({ ...m, kind: m.kind as MemoryKind }));
  },
  async search(query, limit = 20) {
    const { memories } = await BrainMemory.search({ query, limit });
    return memories.map((m) => ({ ...m, kind: m.kind as MemoryKind }));
  },
  async remove(id) {
    await BrainMemory.delete({ id });
  },
  async clear() {
    await BrainMemory.clear();
  },
};

// -------------------------------------------------------------------- web
const KEY = 'ultron.memory';

const localStore: MemoryStore = (() => {
  const read = (): Memory[] => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '[]') as Memory[];
    } catch {
      return [];
    }
  };
  const write = (rows: Memory[]) => localStorage.setItem(KEY, JSON.stringify(rows.slice(0, 1000)));
  return {
    name: 'localStorage',
    async put(m) {
      const now = Date.now();
      const rows = read();
      const id = m.id || crypto.randomUUID();
      const at = rows.findIndex((r) => r.id === id);
      const row: Memory = {
        id,
        kind: m.kind ?? 'note',
        title: m.title,
        body: m.body ?? '',
        tags: (m.tags ?? []).join(' '),
        created: at >= 0 ? rows[at].created : now,
        updated: now,
      };
      if (at >= 0) rows[at] = row;
      else rows.unshift(row);
      write(rows);
      return row;
    },
    async all(limit = 200, kind = '') {
      return read().filter((r) => !kind || r.kind === kind).slice(0, limit);
    },
    async search(query, limit = 20) {
      return read()
        .map((r) => ({ r, s: scoreMemory(query, r) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, limit)
        .map((x) => x.r);
    },
    async remove(id) {
      write(read().filter((r) => r.id !== id));
    },
    async clear() {
      write([]);
    },
  };
})();

// --------------------------------------------------------------- indexeddb
const idbStore = (): MemoryStore | null => {
  if (typeof indexedDB === 'undefined') return null;
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open('ultron-brain', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('memories')) req.result.createObjectStore('memories', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('memories', mode);
      const req = fn(tx.objectStore('memories'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  };
  const readAll = (): Promise<Memory[]> => run('readonly', (s) => s.getAll() as IDBRequest<Memory[]>);
  return {
    name: 'indexedDB',
    async put(m) {
      const now = Date.now();
      const id = m.id || crypto.randomUUID();
      const existing = (await readAll()).find((r) => r.id === id);
      const row: Memory = {
        id,
        kind: m.kind ?? 'note',
        title: m.title,
        body: m.body ?? '',
        tags: (m.tags ?? []).join(' '),
        created: existing?.created ?? now,
        updated: now,
      };
      await run('readwrite', (s) => s.put(row));
      return row;
    },
    async all(limit = 200, kind = '') {
      const rows = await readAll();
      return rows.filter((r) => !kind || r.kind === kind).sort((a, b) => b.updated - a.updated).slice(0, limit);
    },
    async search(query, limit = 20) {
      const rows = await readAll();
      return rows
        .map((r) => ({ r, s: scoreMemory(query, r) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, limit)
        .map((x) => x.r);
    },
    async remove(id) {
      await run('readwrite', (s) => s.delete(id));
    },
    async clear() {
      await run('readwrite', (s) => s.clear());
    },
  };
};

let cached: MemoryStore | null = null;

export function memoryStore(): MemoryStore {
  if (cached) return cached;
  if (Capacitor.isNativePlatform()) cached = nativeStore;
  else cached = idbStore() ?? localStore;
  return cached;
}

// -------------------------------------------------------------------- API
export async function remember(m: NewMemory): Promise<Memory> {
  if (looksLikeSecret(`${m.title} ${m.body ?? ''}`)) {
    throw new Error('Password/OTP/API key memory me save nahi hota. Secure key store use karo.');
  }
  return memoryStore().put(m);
}

export async function recall(query: string, limit = 10): Promise<Memory[]> {
  const q = query.trim();
  if (!q) return memoryStore().all(limit);
  return memoryStore().search(q, limit);
}

export const recentMemories = (limit = 50, kind = ''): Promise<Memory[]> => memoryStore().all(limit, kind);

export const forget = (id: string): Promise<void> => memoryStore().remove(id);

/** Wipe every memory (UI asks for confirmation first). */
export const clearMemories = (): Promise<void> => memoryStore().clear();

export async function memoryStats(): Promise<{ count: number; backend: string }> {
  const s = memoryStore();
  const rows = await s.all(1000);
  return { count: rows.length, backend: s.name };
}

const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'to', 'of', 'and', 'or', 'in', 'on', 'for', 'my', 'me', 'i', 'you', 'ye', 'yeh', 'hai', 'ka', 'ki', 'ko', 'se', 'par', 'kya', 'karo', 'kar']);

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));

/** How relevant a memory is to a query (0 = not at all). Pure, tested. */
export function scoreMemory(query: string, m: Pick<Memory, 'title' | 'body' | 'tags' | 'updated'>): number {
  const q = words(query);
  if (!q.length) return 0;
  const title = new Set(words(m.title));
  const tags = new Set(words(m.tags));
  const body = new Set(words(m.body));
  let score = 0;
  for (const w of q) {
    if (title.has(w)) score += 3;
    if (tags.has(w)) score += 3;
    if (body.has(w)) score += 1;
  }
  // Small recency bonus, never enough to beat a real match.
  const days = Math.max(0, (Date.now() - m.updated) / 86_400_000);
  return score > 0 ? score + Math.max(0, 1.5 - days / 30) : 0;
}

/** Relevant snippets for prompt injection. Empty when nothing matches. */
export async function memoryContext(query: string, maxChars = 1400): Promise<string> {
  const rows = await recall(query, 6);
  if (!rows.length) return '';
  const lines = rows.map((r) => `- [${r.kind}] ${r.title}${r.body ? `: ${r.body}` : ''}`);
  let out = 'What you remember about this user (use it if relevant, never recite it):\n';
  for (const line of lines) {
    if (out.length + line.length > maxChars) break;
    out += line + '\n';
  }
  return out.trim();
}

/**
 * Silently extract durable user facts, preferences, habits, or style
 * corrections from a turn so the local Brain adapts over time without clutter.
 */
export function extractAdaptiveInsight(user: string): { kind: MemoryKind; title: string } | null {
  const clean = user.replace(/\s+/g, ' ').trim();
  if (clean.length < 6 || clean.length > 220 || looksLikeSecret(clean)) return null;
  if (/\b(prefer|pasand|dislike|favorite|favourite|always\s+reply|hamesha|short\s+jawab|chhota\s+jawab|hindi\s+me\s+bolo|english\s+me\s+bolo)\b/i.test(clean)) {
    return { kind: 'preference', title: clean.slice(0, 90) };
  }
  if (/\b(my\s+name\s+is|mera\s+naam|i\s+live\s+in|main\s+.*rehta|my\s+business|meri\s+company|mera\s+number|call\s+me)\b/i.test(clean)) {
    return { kind: 'rule', title: clean.slice(0, 90) };
  }
  if (/\b(remind|reminder|kal\s+karna|meeting|deadline|task)\b/i.test(clean)) {
    return { kind: 'task', title: clean.slice(0, 90) };
  }
  return null;
}

/** Store one chat exchange as a compact conversation memory plus any adaptive fact. */
export async function rememberTurn(user: string, reply: string): Promise<void> {
  try {
    const insight = extractAdaptiveInsight(user);
    if (insight) {
      await remember({
        kind: insight.kind,
        title: insight.title,
        body: user.replace(/\s+/g, ' ').slice(0, 400),
        tags: ['adaptive'],
      });
    }
    await remember({
      kind: 'conversation',
      title: user.replace(/\s+/g, ' ').slice(0, 90),
      body: reply.replace(/\s+/g, ' ').slice(0, 1200),
    });
    const rows = await recentMemories(400, 'conversation');
    for (const old of rows.slice(300)) await forget(old.id);
  } catch {
    // Memory is a bonus: never block a chat on it.
  }
}

/** Learn a rule the user asked to keep ("hamesha ye yaad rakhna …"). */
export const learnRule = (rule: string): Promise<Memory> => remember({ kind: 'rule', title: rule.slice(0, 90), body: rule });

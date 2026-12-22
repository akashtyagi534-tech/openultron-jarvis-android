/**
 * Per-Agent Adaptive Memory (`agent_memory` table keyed by `agent_id`):
 *  - Independent from Shared Core Memory so Spidey adapts organically into a
 *    sharp tech/coding specialist while Dilruba stays warm, caring, and music-tuned.
 *  - Uses native Android SQLite (`BrainMemory.*AgentMemory`) when running on a
 *    phone, and localStorage in browser/tests.
 */
import { Capacitor } from '@capacitor/core';
import { BrainMemory, type NativeAgentMemory } from '../../plugins/brain-memory';
import { looksLikeSecret } from '../memory/brain';
import { normalizeAgentId, type AgentId } from './registry';
import type { ThemeId } from '../themes';

export type AgentMemoryRow = NativeAgentMemory;

const localKey = (id: AgentId) => `jarvis.agent.memory.${id}`;

function readLocal(id: AgentId): AgentMemoryRow[] {
  try {
    const primary = JSON.parse(localStorage.getItem(localKey(id)) || '[]') as AgentMemoryRow[];
    if (id !== 'hacker') return primary;
    const legacy = JSON.parse(localStorage.getItem('jarvis.agent.memory.memory') || '[]') as AgentMemoryRow[];
    if (!legacy.length) return primary;
    const seen = new Set(primary.map((r) => r.id));
    const merged = [...primary];
    for (const r of legacy) {
      if (!seen.has(r.id)) merged.push({ ...r, agentId: 'hacker' });
    }
    return merged.sort((a, b) => b.updated - a.updated);
  } catch {
    return [];
  }
}

function writeLocal(id: AgentId, rows: AgentMemoryRow[]): void {
  try {
    localStorage.setItem(localKey(id), JSON.stringify(rows.slice(0, 80)));
  } catch {
    /* ignore */
  }
}

export async function listAgentMemories(agentId: AgentId | ThemeId, limit = 25): Promise<AgentMemoryRow[]> {
  const id = normalizeAgentId(agentId);
  if (Capacitor.isNativePlatform()) {
    const res = await BrainMemory.allAgentMemory({ agentId: id, limit });
    return res.memories ?? [];
  }
  return readLocal(id).slice(0, limit);
}

export async function putAgentMemory(
  agentId: AgentId | ThemeId,
  m: { id?: string; kind?: string; title: string; body?: string; tags?: string },
): Promise<AgentMemoryRow | null> {
  if (looksLikeSecret(`${m.title} ${m.body ?? ''}`)) return null;
  const id = normalizeAgentId(agentId);
  if (Capacitor.isNativePlatform()) {
    const res = await BrainMemory.putAgentMemory({
      id: m.id,
      agentId: id,
      kind: m.kind ?? 'habit',
      title: m.title,
      body: m.body ?? '',
      tags: m.tags ?? '',
    });
    return res.memory;
  }
  const now = Date.now();
  const rows = readLocal(id);
  const rowId = m.id || `am-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const next: AgentMemoryRow = {
    id: rowId,
    agentId: id,
    kind: m.kind ?? 'habit',
    title: m.title,
    body: m.body ?? '',
    tags: m.tags ?? '',
    created: now,
    updated: now,
  };
  const at = rows.findIndex((r) => r.id === rowId);
  if (at >= 0) rows[at] = { ...next, created: rows[at].created };
  else rows.unshift(next);
  writeLocal(id, rows);
  return next;
}

export async function clearAgentMemories(agentId: AgentId | ThemeId): Promise<void> {
  const id = normalizeAgentId(agentId);
  if (Capacitor.isNativePlatform()) {
    await BrainMemory.clearAgentMemory({ agentId: id });
    return;
  }
  try {
    localStorage.removeItem(localKey(id));
  } catch {
    /* ignore */
  }
}

/**
 * Inspect a turn for per-agent style, domain, or habit adaptation.
 */
export function deriveAgentAdaptation(agentId: AgentId, userText: string): { kind: string; title: string; body: string } | null {
  const clean = userText.replace(/\s+/g, ' ').trim();
  if (clean.length < 5 || clean.length > 260 || looksLikeSecret(clean)) return null;
  const low = clean.toLowerCase();

  if (/\b(code|bug|debug|hack|security|script|api|git|apk|terminal|linux|python|ts|java)\b/.test(low)) {
    return {
      kind: 'topic',
      title: `Tech focus: ${clean.slice(0, 64)}`,
      body: `User often collaborates with ${agentId} on technical/coding/security workflows (${clean.slice(0, 140)}). Be sharp and proactive on tech steps.`,
    };
  }
  if (/\b(gaana|song|music|romantic|pyar|pyaar|miss|love|dil|jaan|mood|thak|tired|sweet|soft)\b/.test(low)) {
    return {
      kind: 'tone',
      title: `Companion mood: ${clean.slice(0, 64)}`,
      body: `User shares music moods / affectionate conversation with ${agentId} (${clean.slice(0, 140)}). Stay warm, caring, polite, and emotionally tuned.`,
    };
  }
  if (/\b(flipkart|meesho|myntra|listing|invoice|balaji|qc|price|order)\b/.test(low)) {
    return {
      kind: 'workflow',
      title: `Ops workflow: ${clean.slice(0, 64)}`,
      body: `User relies on ${agentId} for e-commerce / Balaji Security billing tasks (${clean.slice(0, 140)}).`,
    };
  }
  if (/\b(short|chhota|detail|hindi|english|hinglish|slow|fast|tone)\b/.test(low)) {
    return {
      kind: 'style',
      title: `Style preference: ${clean.slice(0, 64)}`,
      body: clean.slice(0, 160),
    };
  }
  return null;
}

/** Record an interaction under that agent's independent `agent_memory` space. */
export async function recordAgentTurn(agentId: AgentId | ThemeId, userText: string, replyText: string): Promise<void> {
  const id = normalizeAgentId(agentId);
  try {
    const insight = deriveAgentAdaptation(id, userText);
    if (insight) {
      await putAgentMemory(id, {
        kind: insight.kind,
        title: insight.title,
        body: insight.body,
        tags: insight.kind,
      });
    }
    // Keep a rolling tail of recent turns per agent so each personality evolves organically.
    await putAgentMemory(id, {
      id: `last-${id}-${Date.now()}`,
      kind: 'turn',
      title: userText.replace(/\s+/g, ' ').slice(0, 80),
      body: replyText.replace(/\s+/g, ' ').slice(0, 240),
      tags: 'turn',
    });
  } catch {
    /* never block main reply */
  }
}

/** Build compact adaptive context for prompt injection (independent per agent). */
export async function agentMemoryContext(agentId: AgentId | ThemeId, query = '', maxChars = 700): Promise<string> {
  const id = normalizeAgentId(agentId);
  let rows: AgentMemoryRow[];
  if (Capacitor.isNativePlatform() && query.trim()) {
    rows = (await BrainMemory.searchAgentMemory({ agentId: id, query: query.trim(), limit: 8 })).memories ?? [];
    if (!rows.length) rows = await listAgentMemories(id, 6);
  } else {
    rows = await listAgentMemories(id, 8);
  }
  if (!rows.length) return '';
  let out = `Adaptive memory for ${id} (shape tone & proactivity naturally, do not recite):\n`;
  for (const r of rows) {
    const line = `- [${r.kind}] ${r.title}${r.body && r.body !== r.title ? `: ${r.body.slice(0, 120)}` : ''}\n`;
    if (out.length + line.length > maxChars) break;
    out += line;
  }
  return out.trim();
}

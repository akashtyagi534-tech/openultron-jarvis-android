/**
 * Short-Term Rolling Context Buffer (last 13 conversation turns) + current
 * foreground app package/title, injected into every AI call (Gemini / Groq /
 * DeepSeek / OpenRouter) so follow-ups like "uska naam", "pichle wale mein",
 * "wahi wala", or "baaki ka kaam" are understood naturally across all 9 agents.
 */
import { Capacitor } from '@capacitor/core';
import { UltronAutomation } from '../../plugins/automation';

export type ContextTurn = {
  role: 'user' | 'assistant';
  text: string;
  agentId?: string;
  at: number;
};

export const CONTEXT_WINDOW_TURNS = 13;
const MAX_TURNS = CONTEXT_WINDOW_TURNS;
const KEY = 'jarvis.short_context_turns';
const TOOL_KEY = 'jarvis.last_tool_event';
let memTurns: ContextTurn[] = [];
let memTool: LastToolEvent | null | undefined;
let toolSeq = 0;

/** Monotonic counter incremented on every tool-event record (same-ms safe). */
export function getLastToolSeq(): number {
  return toolSeq;
}

export type LastToolEvent = {
  action: string;
  ok: boolean;
  summary: string;
  query?: string;
  source?: string;
  contactName?: string;
  contactNumber?: string;
  alternatives?: string[];
  at: number;
};

export function recordLastToolEvent(ev: Omit<LastToolEvent, 'at'> & { at?: number }): void {
  const saved: LastToolEvent = {
    ...ev,
    summary: ev.summary.replace(/\s+/g, ' ').trim().slice(0, 260),
    at: ev.at ?? Date.now(),
  };
  memTool = saved;
  toolSeq += 1;
  try {
    localStorage.setItem(TOOL_KEY, JSON.stringify(saved));
  } catch {
    /* ignore */
  }
}

export function getLastToolEvent(maxAgeMs = 10 * 60_000): LastToolEvent | null {
  if (memTool === undefined) {
    try {
      const raw = JSON.parse(localStorage.getItem(TOOL_KEY) || 'null') as LastToolEvent | null;
      memTool = raw && typeof raw.action === 'string' && typeof raw.at === 'number' ? raw : null;
    } catch {
      memTool = null;
    }
  }
  if (!memTool) return null;
  if (maxAgeMs > 0 && Date.now() - memTool.at > maxAgeMs) return null;
  return memTool;
}

export function clearLastToolEvent(): void {
  memTool = null;
  try {
    localStorage.removeItem(TOOL_KEY);
  } catch {
    /* ignore */
  }
}

function load(): ContextTurn[] {
  if (memTurns.length) return memTurns;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]') as ContextTurn[];
    if (Array.isArray(raw)) memTurns = raw.slice(-MAX_TURNS);
  } catch {
    memTurns = [];
  }
  return memTurns;
}

function persist(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(memTurns.slice(-MAX_TURNS)));
  } catch {
    /* ignore */
  }
}

export function pushContextTurn(role: 'user' | 'assistant', text: string, agentId?: string): void {
  const clean = text.replace(/\s+/g, ' ').trim().slice(0, 260);
  if (!clean) return;
  load();
  memTurns.push({ role, text: clean, agentId, at: Date.now() });
  if (memTurns.length > MAX_TURNS) memTurns = memTurns.slice(-MAX_TURNS);
  persist();
}

export function getRecentContextTurns(limit = MAX_TURNS): ContextTurn[] {
  return load().slice(-Math.max(1, Math.min(MAX_TURNS, limit)));
}

export function clearContextTurns(): void {
  memTurns = [];
  clearLastToolEvent();
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export async function getForegroundAppHint(): Promise<string> {
  if (!Capacitor.isNativePlatform()) return '';
  try {
    const st = await UltronAutomation.screenText();
    return st?.pkg ? `Active foreground app: ${st.pkg}` : '';
  } catch {
    return '';
  }
}

export async function formatContextWindow(maxChars = 1400): Promise<string> {
  const turns = getRecentContextTurns(MAX_TURNS);
  const fg = await getForegroundAppHint();
  const lastTool = getLastToolEvent();
  const lines: string[] = [];
  if (fg) lines.push(fg);
  if (lastTool) {
    const srcPart = lastTool.source ? ` [source: ${lastTool.source}]` : '';
    const contactPart =
      lastTool.contactName && lastTool.contactNumber
        ? ` [contact: ${lastTool.contactName} (${lastTool.contactNumber})]`
        : '';
    lines.push(
      `[LATEST TOOL RESULT — anchor follow-ups like "kaise mila" or "search nahi kiya" strictly to THIS latest action, NOT older unrelated errors]`,
    );
    lines.push(`- ${lastTool.action} (${lastTool.ok ? 'ok' : 'failed'}): ${lastTool.summary}${srcPart}${contactPart}`);
  }
  if (turns.length) {
    lines.push('Recent conversation (last 10-13 turns; resolve references like "uska naam", "pichle wale mein", "wahi wala", "baaki ka kaam"):');
    for (const t of turns) {
      const who = t.role === 'user' ? 'Boss' : (t.agentId ? t.agentId.toUpperCase() : 'Jarvis');
      const line = `- ${who}: ${t.text}`;
      if (lines.join('\n').length + line.length > maxChars) break;
      lines.push(line);
    }
  }
  return lines.join('\n');
}

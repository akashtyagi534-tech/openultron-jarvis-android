/**
 * Persistent SQLite Workspace Store for the 9-Agent Team:
 *  - `agent_tasks`: Boss-assigned & daytime background task queue per agent
 *  - `agent_board`: Shared Multi-Agent Message Board / Hangout transcript
 *
 * Uses native SQLite via BrainMemoryPlugin on Android and localStorage in web/tests.
 */
import { Capacitor } from '@capacitor/core';
import {
  BrainMemory,
  type NativeAgentBoardEntry,
  type NativeAgentTask,
} from '../../plugins/brain-memory';
import { looksLikeSecret } from '../memory/brain';
import { normalizeAgentId, type AgentId } from './registry';
import type { ThemeId } from '../themes';

export type AgentTaskStatus = 'pending' | 'running' | 'done' | 'needs_approval' | 'failed';
export type AgentTaskRow = Omit<NativeAgentTask, 'status' | 'agentId'> & {
  agentId: AgentId;
  status: AgentTaskStatus;
};

export type AgentBoardAuthor = AgentId | 'boss';
export type AgentBoardKind = 'meeting' | 'cocreate' | 'task_update' | 'standup' | 'safety' | 'note';
export type AgentBoardEntry = Omit<NativeAgentBoardEntry, 'agentId' | 'kind'> & {
  agentId: AgentBoardAuthor;
  kind: AgentBoardKind;
};

export const AGENT_WORKSPACE_EVENT = 'jarvis:agent-workspace';

const TASKS_KEY = 'jarvis.workspace.agent_tasks';
const BOARD_KEY = 'jarvis.workspace.agent_board';

function emitWorkspaceChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AGENT_WORKSPACE_EVENT));
  }
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    /* ignore */
  }
}

function normStatus(s: unknown): AgentTaskStatus {
  // `completed` is accepted as an alias of the stored completed state `done`.
  if (s === 'completed') return 'done';
  return s === 'running' || s === 'done' || s === 'needs_approval' || s === 'failed' ? s : 'pending';
}

/** Normalized task text used to dedupe identical assignments within a session. */
export function normalizeTaskText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normAuthor(a: unknown): AgentBoardAuthor {
  if (typeof a === 'string' && a.trim().toLowerCase() === 'boss') return 'boss';
  return normalizeAgentId(a);
}

function normBoardKind(k: unknown): AgentBoardKind {
  return k === 'meeting' || k === 'cocreate' || k === 'task_update' || k === 'standup' || k === 'safety'
    ? k
    : 'note';
}

// ------------------------------------------------------------------ Tasks (`agent_tasks`)

export async function listAgentTasks(
  opts: { agentId?: AgentId | ThemeId; status?: AgentTaskStatus; limit?: number } = {},
): Promise<AgentTaskRow[]> {
  const limit = opts.limit ?? 60;
  const filterAgent = opts.agentId ? normalizeAgentId(opts.agentId) : '';
  if (Capacitor.isNativePlatform()) {
    const res = await BrainMemory.listAgentTasks({
      agentId: filterAgent,
      status: opts.status ?? '',
      limit,
    });
    return (res.tasks ?? []).map((t) => ({
      ...t,
      agentId: normalizeAgentId(t.agentId),
      status: normStatus(t.status),
    }));
  }
  let rows = readJson<AgentTaskRow[]>(TASKS_KEY, []).map((r) => ({
    ...r,
    agentId: normalizeAgentId(r.agentId),
    status: normStatus(r.status),
  }));
  if (filterAgent) rows = rows.filter((r) => r.agentId === filterAgent);
  if (opts.status) rows = rows.filter((r) => r.status === opts.status);
  return rows.sort((a, b) => b.updated - a.updated).slice(0, limit);
}

export async function putAgentTask(m: {
  id?: string;
  agentId: AgentId | ThemeId;
  taskTitle: string;
  dueTime?: string;
  status?: AgentTaskStatus;
  result?: string;
  requiresApproval?: boolean;
  source?: string;
}): Promise<AgentTaskRow | null> {
  if (looksLikeSecret(`${m.taskTitle} ${m.result ?? ''}`)) return null;
  const agentId = normalizeAgentId(m.agentId);
  const status = m.status ?? 'pending';
  // Dedupe identical (agent + normalized title/description) tasks before enqueue.
  const taskKey = normalizeTaskText(m.taskTitle);
  if (!m.id && taskKey) {
    try {
      const existing = await listAgentTasks({ limit: 200 });
      const dup = existing.find((t) => {
        if (t.agentId !== agentId) return false;
        if (normalizeTaskText(t.taskTitle) !== taskKey) return false;
        // Dedupe within the same War Room session before enqueue.
        if (m.source && t.source) return t.source === m.source;
        return t.status === 'pending' || t.status === 'running' || t.status === 'needs_approval';
      });
      if (dup) return dup;
    } catch {
      /* if listing fails, proceed with normal insert */
    }
  }
  if (Capacitor.isNativePlatform()) {
    const res = await BrainMemory.putAgentTask({
      id: m.id,
      agentId,
      taskTitle: m.taskTitle,
      dueTime: m.dueTime ?? '',
      status,
      result: m.result ?? '',
      requiresApproval: !!m.requiresApproval,
      source: m.source ?? 'war_room',
    });
    emitWorkspaceChange();
    return {
      ...res.task,
      agentId: normalizeAgentId(res.task.agentId),
      status: normStatus(res.task.status),
    };
  }
  const now = Date.now();
  const rows = readJson<AgentTaskRow[]>(TASKS_KEY, []);
  const id = m.id || `task-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const next: AgentTaskRow = {
    id,
    agentId,
    taskTitle: m.taskTitle.trim(),
    dueTime: (m.dueTime ?? '').trim(),
    status,
    result: m.result ?? '',
    requiresApproval: !!m.requiresApproval,
    source: m.source ?? 'war_room',
    created: now,
    updated: now,
  };
  const idx = rows.findIndex((r) => r.id === id);
  if (idx >= 0) rows[idx] = { ...next, created: rows[idx].created };
  else rows.unshift(next);
  writeJson(TASKS_KEY, rows.slice(0, 80));
  emitWorkspaceChange();
  return next;
}

export async function updateAgentTaskStatus(
  id: string,
  status: AgentTaskStatus,
  result?: string,
): Promise<AgentTaskRow | null> {
  if (!id) return null;
  if (Capacitor.isNativePlatform()) {
    const res = await BrainMemory.updateAgentTaskStatus({ id, status, result });
    emitWorkspaceChange();
    if (!res.task) return null;
    return {
      ...res.task,
      agentId: normalizeAgentId(res.task.agentId),
      status: normStatus(res.task.status),
    };
  }
  const rows = readJson<AgentTaskRow[]>(TASKS_KEY, []);
  const idx = rows.findIndex((r) => r.id === id);
  if (idx < 0) return null;
  rows[idx] = {
    ...rows[idx],
    status,
    result: result !== undefined ? result : rows[idx].result,
    updated: Date.now(),
  };
  writeJson(TASKS_KEY, rows);
  emitWorkspaceChange();
  return rows[idx];
}

export async function deleteAgentTask(id: string): Promise<void> {
  if (!id) return;
  if (Capacitor.isNativePlatform()) {
    await BrainMemory.deleteAgentTask({ id });
    emitWorkspaceChange();
    return;
  }
  const rows = readJson<AgentTaskRow[]>(TASKS_KEY, []).filter((r) => r.id !== id);
  writeJson(TASKS_KEY, rows);
  emitWorkspaceChange();
}

// ------------------------------------------------------------------ Shared Board (`agent_board`)

export async function listAgentBoard(
  opts: { sessionId?: string; limit?: number } = {},
): Promise<AgentBoardEntry[]> {
  const limit = opts.limit ?? 80;
  if (Capacitor.isNativePlatform()) {
    const res = await BrainMemory.listAgentBoard({
      sessionId: opts.sessionId ?? '',
      limit,
    });
    return (res.entries ?? []).map((e) => ({
      ...e,
      agentId: normAuthor(e.agentId),
      kind: normBoardKind(e.kind),
    }));
  }
  let rows = readJson<AgentBoardEntry[]>(BOARD_KEY, []).map((e) => ({
    ...e,
    agentId: normAuthor(e.agentId),
    kind: normBoardKind(e.kind),
  }));
  if (opts.sessionId) rows = rows.filter((r) => r.sessionId === opts.sessionId);
  return rows.sort((a, b) => b.created - a.created).slice(0, limit);
}

export async function postAgentBoard(entry: {
  id?: string;
  sessionId?: string;
  agentId: AgentBoardAuthor;
  kind?: AgentBoardKind;
  message: string;
  round?: number;
}): Promise<AgentBoardEntry | null> {
  const message = entry.message.trim();
  if (!message || looksLikeSecret(message)) return null;
  const sessionId = entry.sessionId || 'general';
  const agentId = normAuthor(entry.agentId);
  const kind = entry.kind ?? 'note';
  const round = entry.round ?? 0;

  if (Capacitor.isNativePlatform()) {
    const res = await BrainMemory.postAgentBoard({
      id: entry.id,
      sessionId,
      agentId,
      kind,
      message,
      round,
    });
    emitWorkspaceChange();
    return {
      ...res.entry,
      agentId: normAuthor(res.entry.agentId),
      kind: normBoardKind(res.entry.kind),
    };
  }
  const now = Date.now();
  const rows = readJson<AgentBoardEntry[]>(BOARD_KEY, []);
  const row: AgentBoardEntry = {
    id: entry.id || `brd-${now}-${Math.random().toString(36).slice(2, 6)}`,
    sessionId,
    agentId,
    kind,
    message,
    round,
    created: now,
  };
  rows.unshift(row);
  writeJson(BOARD_KEY, rows.slice(0, 140));
  emitWorkspaceChange();
  return row;
}

export async function clearAgentBoard(sessionId = ''): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await BrainMemory.clearAgentBoard({ sessionId });
    emitWorkspaceChange();
    return;
  }
  if (!sessionId) {
    writeJson(BOARD_KEY, []);
  } else {
    writeJson(
      BOARD_KEY,
      readJson<AgentBoardEntry[]>(BOARD_KEY, []).filter((r) => r.sessionId !== sessionId),
    );
  }
  emitWorkspaceChange();
}

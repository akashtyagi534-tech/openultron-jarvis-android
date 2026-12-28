/**
 * JARVIS ULTRA Phase 3 — Autonomous Task Queue with P0–P2 Priorities,
 * Pause/Resume Checkpointing, Dependency DAG, Cycle Detection & Retry Backoff.
 *
 * Works alongside existing `workspaceStore.ts` (`agent_tasks` SQLite table)
 * without altering it. Sensitive steps always pause at Sentinel approval gate.
 */
import { askWithMemory } from '../orchestrator';
import { getActiveAgentId, normalizeAgentId, type AgentId } from './registry';
import { getSpecialistSubRole, type SpecialistRoleId } from './specialistRoles';
import { requiresSentinelApproval } from './sentinelGuard';
import { looksLikeSecret } from '../memory/brain';

export type TaskPriority = 'P0' | 'P1' | 'P2';
export type QueueTaskStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'needs_approval';

export type QueueTask = {
  id: string;
  title: string;
  priority: TaskPriority;
  agentId: AgentId;
  specialistRole?: SpecialistRoleId;
  dependsOn: string[];
  status: QueueTaskStatus;
  attempts: number;
  maxRetries: number;
  backoffMs: number;
  nextRetryAt: number;
  checkpointStep: number;
  totalSteps: number;
  output: string;
  lastError: string;
  created: number;
  updated: number;
};

export const TASK_QUEUE_EVENT = 'jarvis:task-queue';
const STORAGE_KEY = 'jarvis.ultra.taskQueue.v1';
const PRIORITY_RANK: Record<TaskPriority, number> = { P0: 0, P1: 1, P2: 2 };

function emitChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(TASK_QUEUE_EVENT));
}

export function loadTaskQueue(): QueueTask[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as QueueTask[]) : [];
  } catch {
    return [];
  }
}

export function saveTaskQueue(tasks: QueueTask[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks.slice(0, 120)));
    }
  } catch {
    /* ignore */
  }
  emitChange();
}

export function computeRetryDelayMs(attempts: number, baseBackoffMs = 2000): number {
  const safeAttempts = Math.max(1, attempts);
  return Math.min(60_000, Math.round(baseBackoffMs * Math.pow(2, safeAttempts - 1)));
}

/** Detect dependency cycles via DFS so DAG execution can never deadlock. */
export function hasDependencyCycle(tasks: QueueTask[]): boolean {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const node = byId.get(id);
    if (node) {
      for (const dep of node.dependsOn) {
        if (byId.has(dep) && dfs(dep)) return true;
      }
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  for (const t of tasks) {
    if (dfs(t.id)) return true;
  }
  return false;
}

/** Return queued tasks whose dependencies are all `done` and backoff elapsed, sorted P0→P1→P2. */
export function getReadyTasks(tasks: QueueTask[], now = Date.now()): QueueTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return tasks
    .filter((t) => {
      if (t.status !== 'queued') return false;
      if (t.nextRetryAt > now) return false;
      return t.dependsOn.every((dep) => byId.get(dep)?.status === 'done');
    })
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.created - b.created);
}

export function enqueueTask(input: {
  title: string;
  priority?: TaskPriority;
  agentId?: AgentId;
  specialistRole?: SpecialistRoleId;
  dependsOn?: string[];
  maxRetries?: number;
  backoffMs?: number;
}): QueueTask {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) throw new Error('Task title khali hai.');
  if (looksLikeSecret(cleanTitle)) throw new Error('Task title looks like a secret/API key — blocked for safety.');
  const existing = loadTaskQueue();
  const now = Date.now();
  const task: QueueTask = {
    id: `q-${now}-${Math.random().toString(36).slice(2, 6)}`,
    title: cleanTitle,
    priority: input.priority ?? 'P1',
    agentId: normalizeAgentId(input.agentId ?? getActiveAgentId()),
    ...(input.specialistRole ? { specialistRole: input.specialistRole } : {}),
    dependsOn: (input.dependsOn ?? []).filter((d) => d.trim().length > 0),
    status: 'queued',
    attempts: 0,
    maxRetries: Math.max(0, Math.min(5, input.maxRetries ?? 2)),
    backoffMs: Math.max(500, Math.min(30_000, input.backoffMs ?? 2000)),
    nextRetryAt: 0,
    checkpointStep: 0,
    totalSteps: 1,
    output: '',
    lastError: '',
    created: now,
    updated: now,
  };
  const next = [task, ...existing];
  if (hasDependencyCycle(next)) {
    throw new Error('Circular dependency detected — task rejected.');
  }
  saveTaskQueue(next);
  return task;
}

export function updateTask(id: string, patch: Partial<QueueTask>): QueueTask | null {
  const tasks = loadTaskQueue();
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx < 0) return null;
  const updated: QueueTask = { ...tasks[idx], ...patch, updated: Date.now() };
  tasks[idx] = updated;
  if (hasDependencyCycle(tasks)) throw new Error('Circular dependency detected.');
  saveTaskQueue(tasks);
  return updated;
}

export function pauseQueueTask(id: string): QueueTask | null {
  const tasks = loadTaskQueue();
  const t = tasks.find((x) => x.id === id);
  if (!t || (t.status !== 'queued' && t.status !== 'running')) return null;
  return updateTask(id, { status: 'paused' });
}

export function resumeQueueTask(id: string): QueueTask | null {
  const tasks = loadTaskQueue();
  const t = tasks.find((x) => x.id === id);
  if (!t || t.status !== 'paused') return null;
  return updateTask(id, { status: 'queued', nextRetryAt: 0 });
}

export function approveQueueTask(id: string): QueueTask | null {
  const tasks = loadTaskQueue();
  const t = tasks.find((x) => x.id === id);
  if (!t || t.status !== 'needs_approval') return null;
  return updateTask(id, { status: 'queued', nextRetryAt: 0 });
}

export function retryQueueTask(id: string): QueueTask | null {
  return updateTask(id, { status: 'queued', nextRetryAt: 0, lastError: '' });
}

export function deleteQueueTask(id: string): void {
  saveTaskQueue(loadTaskQueue().filter((t) => t.id !== id));
}

/** Run the highest-priority ready task, respecting Sentinel gate and retry backoff. */
export async function runNextReadyTask(opts: { bypassApproval?: boolean } = {}): Promise<QueueTask | null> {
  const tasks = loadTaskQueue();
  const ready = getReadyTasks(tasks);
  if (!ready.length) return null;
  const task = ready[0];

  if (!opts.bypassApproval && requiresSentinelApproval(task.title)) {
    return updateTask(task.id, {
      status: 'needs_approval',
      lastError: 'Sentinel Safety Gate: Boss 1-tap approval required before running.',
    });
  }

  updateTask(task.id, { status: 'running', attempts: task.attempts + 1, lastError: '' });
  try {
    const rolePrompt = task.specialistRole ? `\nSpecialist focus: ${getSpecialistSubRole(task.specialistRole).systemPrompt}` : '';
    const answer = await askWithMemory(
      `Execute/analyze this queued task (${task.priority}) concisely in Hinglish/English and output concrete actionable result.${rolePrompt}\nTask: ${task.title}`,
      { agentId: task.agentId, specialistRole: task.specialistRole },
    );
    return updateTask(task.id, {
      status: 'done',
      checkpointStep: 1,
      output: answer.slice(0, 2500),
      lastError: '',
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const nextAttempts = task.attempts + 1;
    if (nextAttempts <= task.maxRetries) {
      const delay = computeRetryDelayMs(nextAttempts, task.backoffMs);
      return updateTask(task.id, {
        status: 'queued',
        nextRetryAt: Date.now() + delay,
        lastError: `${msg} (retry scheduled in ${Math.round(delay / 1000)}s)`,
      });
    }
    return updateTask(task.id, {
      status: 'failed',
      lastError: msg,
    });
  }
}

import type { AgentId } from '../agents/registry';
import type {
  AgentMemoryEntry,
  RoomMessage,
  WorldSnapshotMeta,
  WorldSnapshotRecord,
  WorldStateSnapshot,
} from './types';

export const WORLD_STORAGE_KEY = 'ultron.virtualWorld.v1';
export const WORLD_SNAPSHOTS_KEY = 'ultron.virtualWorld.snapshots.v1';
const MAX_ROOM_MESSAGES = 200;
const MAX_AUDIT_LOGS = 300;
const MAX_ARTIFACTS = 100;
const MAX_MEMORIES_PER_AGENT = 40;
const MAX_SNAPSHOTS = 10;

const memFallback = new Map<string, string>();

function readRaw(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage.getItem(key);
  } catch {
    /* ignore storage errors in restricted environments */
  }
  return memFallback.get(key) ?? null;
}

function writeRaw(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
      return;
    }
  } catch {
    /* fall back to in-memory map */
  }
  memFallback.set(key, value);
}

export function clearWorldStorage(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(WORLD_STORAGE_KEY);
      localStorage.removeItem(WORLD_SNAPSHOTS_KEY);
    }
  } catch {
    /* ignore */
  }
  memFallback.delete(WORLD_STORAGE_KEY);
  memFallback.delete(WORLD_SNAPSHOTS_KEY);
}

export function clearWorldSnapshots(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(WORLD_SNAPSHOTS_KEY);
  } catch {
    /* ignore */
  }
  memFallback.delete(WORLD_SNAPSHOTS_KEY);
}

export function loadWorldState(): WorldStateSnapshot | null {
  const raw = readRaw(WORLD_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<WorldStateSnapshot>;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.agents)) return null;
    return {
      version: 1,
      rooms: Array.isArray(parsed.rooms) && parsed.rooms.length ? parsed.rooms : [],
      agents: parsed.agents,
      roomMessages: Array.isArray(parsed.roomMessages) ? parsed.roomMessages.slice(-MAX_ROOM_MESSAGES) : [],
      agentMemories: Array.isArray(parsed.agentMemories) ? parsed.agentMemories : [],
      artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts.slice(-MAX_ARTIFACTS) : [],
      relationships:
        parsed.relationships && typeof parsed.relationships === 'object' ? parsed.relationships : {},
      projectBoard: Array.isArray(parsed.projectBoard) ? parsed.projectBoard : [],
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(-MAX_AUDIT_LOGS) : [],
      settings: {
        enabled: Boolean(parsed.settings?.enabled),
        tickIntervalSec: Math.max(30, Math.min(120, Number(parsed.settings?.tickIntervalSec) || 45)),
        maxTurnsPerHour: Math.max(1, Math.min(200, Number(parsed.settings?.maxTurnsPerHour) || 40)),
        turnTimestamps: Array.isArray(parsed.settings?.turnTimestamps)
          ? parsed.settings.turnTimestamps.filter((n) => typeof n === 'number' && Number.isFinite(n))
          : [],
      },
      paused: typeof parsed.paused === 'boolean' ? parsed.paused : true,
      pauseReason: typeof parsed.pauseReason === 'string' ? parsed.pauseReason : '',
      lastTickAt: typeof parsed.lastTickAt === 'number' ? parsed.lastTickAt : 0,
      lastSnapshotAt: typeof parsed.lastSnapshotAt === 'number' ? parsed.lastSnapshotAt : 0,
      totalTicks: typeof parsed.totalTicks === 'number' ? parsed.totalTicks : 0,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : '',
    };
  } catch {
    return null;
  }
}

export function saveWorldState(state: WorldStateSnapshot): void {
  const trimmed: WorldStateSnapshot = {
    ...state,
    roomMessages: state.roomMessages.slice(-MAX_ROOM_MESSAGES),
    artifacts: state.artifacts.slice(-MAX_ARTIFACTS),
    auditLog: state.auditLog.slice(-MAX_AUDIT_LOGS),
  };
  writeRaw(WORLD_STORAGE_KEY, JSON.stringify(trimmed));
}

function readSnapshotRecords(): WorldSnapshotRecord[] {
  const raw = readRaw(WORLD_SNAPSHOTS_KEY);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as WorldSnapshotRecord[];
    return Array.isArray(arr) ? arr.filter((r) => r?.meta?.id && r?.state?.version === 1) : [];
  } catch {
    return [];
  }
}

export function listWorldSnapshots(): WorldSnapshotMeta[] {
  return readSnapshotRecords()
    .map((r) => r.meta)
    .sort((a, b) => b.savedAt - a.savedAt);
}

/** Save a rolling snapshot into `world_snapshots` (capped at MAX_SNAPSHOTS). */
export function saveWorldSnapshot(
  state: WorldStateSnapshot,
  label = 'Auto backup',
  now = Date.now(),
): WorldSnapshotMeta {
  const id = `snap-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const meta: WorldSnapshotMeta = {
    id,
    label: label.trim().slice(0, 60) || 'Backup',
    savedAt: now,
    roomCount: state.rooms.length,
    artifactCount: state.artifacts.length,
    messageCount: state.roomMessages.length,
    boardCount: state.projectBoard.length,
    totalTicks: state.totalTicks,
  };
  const copy = JSON.parse(JSON.stringify(state)) as WorldStateSnapshot;
  const existing = readSnapshotRecords();
  const next = [...existing, { meta, state: copy }].slice(-MAX_SNAPSHOTS);
  writeRaw(WORLD_SNAPSHOTS_KEY, JSON.stringify(next));
  return meta;
}

export function loadWorldSnapshotById(snapshotId: string): WorldStateSnapshot | null {
  const found = readSnapshotRecords().find((r) => r.meta.id === snapshotId);
  if (!found) return null;
  return JSON.parse(JSON.stringify(found.state)) as WorldStateSnapshot;
}

/** Short-term memory: last N room messages (default 20). */
export function getAgentShortTermMemory(
  state: WorldStateSnapshot,
  agentId: AgentId,
  limit = 20,
): RoomMessage[] {
  const agent = state.agents.find((a) => a.id === agentId);
  const relevant = state.roomMessages.filter(
    (m) =>
      m.room === agent?.room ||
      m.senderId === agentId ||
      m.senderType === 'user' ||
      (m.mentions ?? []).includes(agentId),
  );
  const source = relevant.length >= 4 ? relevant : state.roomMessages;
  return source.slice(-Math.max(1, limit));
}

/** Long-term persistent memory (`agent_memories`) for one agent, newest first. */
export function getAgentLongTermMemory(
  state: WorldStateSnapshot,
  agentId: AgentId,
  limit = 15,
): AgentMemoryEntry[] {
  return state.agentMemories
    .filter((m) => m.agentId === agentId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
}

/** Upsert a persistent long-term memory entry for an agent with per-agent retention cap. */
export function upsertAgentMemory(
  entries: AgentMemoryEntry[],
  next: Omit<AgentMemoryEntry, 'id' | 'updatedAt'> & { id?: string; updatedAt?: number },
): AgentMemoryEntry[] {
  const content = next.content.trim().slice(0, 320);
  if (!content) return entries;
  const now = next.updatedAt ?? Date.now();
  const normKey = `${next.agentId}|${next.kind}|${(next.subject ?? '').trim().toLowerCase()}`;
  const existingIdx = entries.findIndex(
    (e) =>
      (next.id && e.id === next.id) ||
      (next.subject &&
        `${e.agentId}|${e.kind}|${(e.subject ?? '').trim().toLowerCase()}` === normKey),
  );

  let updated: AgentMemoryEntry[];
  if (existingIdx >= 0) {
    updated = entries.map((e, idx) =>
      idx === existingIdx ? { ...e, content, updatedAt: now } : e,
    );
  } else {
    const id = next.id ?? `mem-${next.agentId}-${now}-${Math.random().toString(36).slice(2, 7)}`;
    updated = [...entries, { id, agentId: next.agentId, kind: next.kind, subject: next.subject, content, updatedAt: now }];
  }

  const counts = new Map<string, number>();
  const sorted = [...updated].sort((a, b) => b.updatedAt - a.updatedAt);
  const kept: AgentMemoryEntry[] = [];
  for (const item of sorted) {
    const c = counts.get(item.agentId) ?? 0;
    if (c < MAX_MEMORIES_PER_AGENT) {
      kept.push(item);
      counts.set(item.agentId, c + 1);
    }
  }
  return kept.reverse();
}

export function exportWorldLogsJson(state: WorldStateSnapshot): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      paused: state.paused,
      pauseReason: state.pauseReason,
      totalTicks: state.totalTicks,
      lastSnapshotAt: state.lastSnapshotAt,
      settings: {
        enabled: state.settings.enabled,
        tickIntervalSec: state.settings.tickIntervalSec,
        maxTurnsPerHour: state.settings.maxTurnsPerHour,
      },
      rooms: state.rooms,
      relationships: state.relationships,
      agents: state.agents.map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        mood: a.mood,
        energy: a.energy,
        room: a.room,
        enabled: a.enabled,
      })),
      artifacts: state.artifacts,
      room_messages: state.roomMessages,
      project_board: state.projectBoard,
      agent_memories: state.agentMemories,
      audit_log: state.auditLog,
      world_snapshots: listWorldSnapshots(),
    },
    null,
    2,
  );
}

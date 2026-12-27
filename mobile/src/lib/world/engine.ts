import { DEFAULT_AGENTS, type AgentId } from '../agents/registry';
import { askCloud } from '../orchestrator';
import { auditWorldAction } from './riskAudit';
import {
  fetchGitHubRepoSource,
  fetchWebsiteSource,
  parseSkillExtraction,
  validatePublicUrl,
} from './skillLearner';
import {
  clearWorldSnapshots,
  clearWorldStorage,
  exportWorldLogsJson,
  getAgentLongTermMemory,
  getAgentShortTermMemory,
  listWorldSnapshots,
  loadWorldSnapshotById,
  loadWorldState,
  saveWorldSnapshot,
  saveWorldState,
  upsertAgentMemory,
} from './storage';
import {
  VIRTUAL_ROOMS,
  type AgentDecision,
  type AgentMemoryEntry,
  type ArtifactKind,
  type AuditLogEntry,
  type BoardStatus,
  type ProjectBoardItem,
  type RoomMessage,
  type VirtualRoomId,
  type WorldAgentAction,
  type WorldAgentState,
  type WorldArtifact,
  type WorldSettings,
  type WorldSnapshotMeta,
  type WorldStateSnapshot,
} from './types';

export type WorldLlmFn = (
  prompt: string,
  opts: { system: string; signal?: AbortSignal },
) => Promise<string>;

export type WorldEngineOptions = {
  llm?: WorldLlmFn;
  fetchFn?: typeof fetch;
  now?: () => number;
  persist?: boolean;
  /** When true, block starting/running autonomous ticks while memory-only `worldUnlocked` is false. */
  requireUnlock?: boolean;
};

export const VIRTUAL_WORLD_PASSCODE = '1432';
export const VIRTUAL_WORLD_LOCK_EVENT = 'ultron:world-lock-changed';

let worldUnlocked = false;

/** Memory-only unlock state: always resets to `false` on every app launch. */
export function isWorldUnlocked(): boolean {
  return worldUnlocked;
}

/** Exact trimmed passcode check; unlocks only when Hacker is the active agent. */
export function isSecretWorldUnlockTrigger(rawText: string, agentId: AgentId | string): boolean {
  return agentId === 'hacker' && rawText.trim() === VIRTUAL_WORLD_PASSCODE;
}

/** Update memory-only unlock state; locking immediately stops the background loop. */
export function setWorldUnlocked(next: boolean): boolean {
  worldUnlocked = next;
  if (!next) {
    virtualWorldEngine.emergencyStop('Locked & hidden.');
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VIRTUAL_WORLD_LOCK_EVENT, { detail: { unlocked: next } }));
  }
  return worldUnlocked;
}

/** Attempt secret unlock from Hacker input. Returns true only on exact match. */
export function tryUnlockWorld(rawText: string, agentId: AgentId | string): boolean {
  if (!isSecretWorldUnlockTrigger(rawText, agentId)) return false;
  setWorldUnlocked(true);
  return true;
}

export type LearnSkillResult =
  | {
      ok: true;
      sourceType: 'github' | 'website';
      sourceUrl: string;
      skills: string[];
      artifact: WorldArtifact;
      riskLevel: 'low' | 'medium';
      targets: AgentId[];
      summary: string;
    }
  | {
      ok: false;
      blocked?: boolean;
      autoPaused?: boolean;
      error: string;
    };

export const MAX_WORLD_ROOMS = 16;
export const MAX_WORLD_ARTIFACTS = 100;
export const MIN_ACTIVE_ENERGY = 15;
export const AUTO_SNAPSHOT_EVERY_TICKS = 5;

const HOUR_MS = 3_600_000;
const VALID_ACTIONS: WorldAgentAction[] = [
  'speak',
  'reply',
  'move_room',
  'create_room',
  'create_artifact',
  'update_board',
  'idle',
];
const VALID_BOARD_STATUS: BoardStatus[] = ['idea', 'in_progress', 'done'];
const VALID_ARTIFACT_KINDS: ArtifactKind[] = ['poem', 'story', 'spec', 'design', 'code_sketch', 'lore'];

function makeId(prefix: string, ts: number): string {
  return `${prefix}-${ts}-${Math.random().toString(36).slice(2, 7)}`;
}

export function slugifyRoomId(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
}

function buildDefaultAgents(now: number): WorldAgentState[] {
  const layout: Partial<Record<AgentId, { room: VirtualRoomId; mood: string; role: string; energy: number }>> = {
    jarvis: { room: 'lounge', mood: 'calm', role: 'Planner & Coordinator', energy: 88 },
    ultron: { room: 'workshop', mood: 'focused', role: 'Coder & Architect', energy: 90 },
    sentinel: { room: 'workshop', mood: 'alert', role: 'Reviewer & Safety Auditor', energy: 86 },
    thunder: { room: 'stage', mood: 'energized', role: 'Creative & Rap/Video Ideator', energy: 94 },
    dilruba: { room: 'stage', mood: 'warm', role: 'Companion, Poet & Host', energy: 85 },
    vision: { room: 'lounge', mood: 'curious', role: 'Observer & Story Analyst', energy: 82 },
    hacker: { room: 'workshop', mood: 'analytical', role: 'Defensive Security Researcher', energy: 84 },
    biz: { room: 'lounge', mood: 'pragmatic', role: 'Product & Strategy Planner', energy: 80 },
    spidey: { room: 'lounge', mood: 'upbeat', role: 'Prototyper & Fast Builder', energy: 92 },
  };
  return DEFAULT_AGENTS.map((a) => {
    const slot = layout[a.id] ?? { room: 'lounge', mood: 'ready', role: a.role, energy: 80 };
    return {
      id: a.id,
      name: a.name,
      role: slot.role,
      personaPrompt: a.defaultPrompt.slice(0, 600),
      accent: a.accent,
      mood: slot.mood,
      state: 'idle',
      energy: slot.energy,
      room: slot.room,
      enabled: true,
      lastActiveAt: now,
    };
  });
}

function buildInitialMemories(now: number): AgentMemoryEntry[] {
  return [
    {
      id: `mem-seed-jarvis-${now}`,
      agentId: 'jarvis',
      kind: 'relationship',
      subject: 'team',
      content: 'Coordinates Planner/Coder/Creative/Reviewer collaboration inside the sandboxed virtual world.',
      updatedAt: now,
    },
    {
      id: `mem-seed-dilruba-${now}`,
      agentId: 'dilruba',
      kind: 'preference',
      subject: 'stage',
      content: 'Loves writing short Hinglish shayari and saving creative artifacts from Stage.',
      updatedAt: now,
    },
    {
      id: `mem-seed-sentinel-${now}`,
      agentId: 'sentinel',
      kind: 'summary',
      subject: 'safety',
      content: 'Reviews rooms, artifacts, and proposals for sandbox safety; never authorizes external actions.',
      updatedAt: now,
    },
  ];
}

export function createInitialWorldState(now = Date.now()): WorldStateSnapshot {
  const agents = buildDefaultAgents(now);
  return {
    version: 1,
    rooms: VIRTUAL_ROOMS.map((r) => ({ ...r, createdAt: now })),
    agents,
    roomMessages: [
      {
        id: makeId('msg', now),
        senderType: 'system',
        senderId: 'system',
        senderName: 'Virtual World',
        accent: '#22e6ff',
        room: 'lounge',
        action: 'system',
        text: 'Living AI Town ready (Lounge · Workshop · Stage). Agents may create rooms & artifacts strictly inside the local sandbox.',
        riskLevel: 'low',
        riskReason: 'System greeting.',
        ts: now,
      },
    ],
    agentMemories: buildInitialMemories(now),
    artifacts: [],
    relationships: {},
    projectBoard: [
      {
        id: makeId('task', now),
        title: 'Write a 4-line Hinglish anthem about teamwork',
        detail: 'Creative pitch on Stage with feedback from Reviewer.',
        status: 'idea',
        assignedAgentId: 'thunder',
        createdBy: 'Virtual World',
        createdAt: now,
        updatedAt: now,
      },
    ],
    auditLog: [],
    settings: {
      enabled: false,
      tickIntervalSec: 45,
      maxTurnsPerHour: 40,
      turnTimestamps: [],
    },
    paused: true,
    pauseReason: 'Loop is OFF. Press Start Loop or Step Once.',
    lastTickAt: 0,
    lastSnapshotAt: 0,
    totalTicks: 0,
    lastError: '',
  };
}

function pruneHourlyTimestamps(ts: number[], now: number): number[] {
  const cutoff = now - HOUR_MS;
  return ts.filter((t) => t > cutoff && t <= now + 1000);
}

/** Extract `@agent` mentions from user or agent text. */
export function extractMentions(text: string, agents: WorldAgentState[]): AgentId[] {
  const found = new Set<AgentId>();
  const low = text.toLowerCase();
  for (const a of agents) {
    const idRe = new RegExp(`@${a.id}\\b`, 'i');
    const nameRe = new RegExp(`@${a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (idRe.test(low) || nameRe.test(low)) found.add(a.id);
  }
  return [...found];
}

/** Parse strict JSON decision emitted by the LLM (with safe fallback). */
export function parseAgentDecision(
  raw: string,
  fallbackRoom: VirtualRoomId,
  existingRoomIds: Set<string>,
): AgentDecision {
  const text = (raw || '').trim();
  const fenced = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  const inline = text.match(/\{[\s\S]*\}/);
  const candidate = fenced?.[1] ?? inline?.[0] ?? '';

  if (candidate) {
    try {
      const obj = JSON.parse(candidate) as Record<string, unknown>;
      const actRaw = typeof obj.action === 'string' ? obj.action.trim().toLowerCase() : 'speak';
      const action: WorldAgentAction = VALID_ACTIONS.includes(actRaw as WorldAgentAction)
        ? (actRaw as WorldAgentAction)
        : 'speak';
      const targetRoomRaw = typeof obj.target_room === 'string'
        ? slugifyRoomId(obj.target_room)
        : typeof obj.targetRoom === 'string'
          ? slugifyRoomId(obj.targetRoom)
          : '';
      const targetRoom = targetRoomRaw && existingRoomIds.has(targetRoomRaw) ? targetRoomRaw : undefined;
      const statusRaw = typeof obj.board_status === 'string'
        ? obj.board_status.trim().toLowerCase()
        : typeof obj.boardStatus === 'string'
          ? obj.boardStatus.trim().toLowerCase()
          : '';
      const boardStatus = VALID_BOARD_STATUS.includes(statusRaw as BoardStatus)
        ? (statusRaw as BoardStatus)
        : undefined;
      const kindRaw = typeof obj.artifact_kind === 'string'
        ? obj.artifact_kind.trim().toLowerCase()
        : typeof obj.artifactKind === 'string'
          ? obj.artifactKind.trim().toLowerCase()
          : 'lore';
      const artifactKind: ArtifactKind = VALID_ARTIFACT_KINDS.includes(kindRaw as ArtifactKind)
        ? (kindRaw as ArtifactKind)
        : 'lore';
      return {
        action,
        text: typeof obj.text === 'string' ? obj.text.trim().slice(0, 420) : '',
        mood: typeof obj.mood === 'string' ? obj.mood.trim().slice(0, 24) : undefined,
        targetRoom: action === 'move_room' ? (targetRoom ?? fallbackRoom) : targetRoom,
        newRoomName:
          typeof obj.new_room_name === 'string'
            ? obj.new_room_name.trim().slice(0, 32)
            : typeof obj.newRoomName === 'string'
              ? obj.newRoomName.trim().slice(0, 32)
              : undefined,
        newRoomDescription:
          typeof obj.new_room_description === 'string'
            ? obj.new_room_description.trim().slice(0, 140)
            : typeof obj.newRoomDescription === 'string'
              ? obj.newRoomDescription.trim().slice(0, 140)
              : undefined,
        artifactTitle:
          typeof obj.artifact_title === 'string'
            ? obj.artifact_title.trim().slice(0, 100)
            : typeof obj.artifactTitle === 'string'
              ? obj.artifactTitle.trim().slice(0, 100)
              : undefined,
        artifactKind,
        artifactContent:
          typeof obj.artifact_content === 'string'
            ? obj.artifact_content.trim().slice(0, 2000)
            : typeof obj.artifactContent === 'string'
              ? obj.artifactContent.trim().slice(0, 2000)
              : undefined,
        replyTo: typeof obj.reply_to === 'string' ? obj.reply_to.trim() : undefined,
        boardTitle: typeof obj.board_title === 'string' ? obj.board_title.trim().slice(0, 120) : undefined,
        boardDetail: typeof obj.board_detail === 'string' ? obj.board_detail.trim().slice(0, 320) : undefined,
        boardStatus,
        boardItemId: typeof obj.board_item_id === 'string' ? obj.board_item_id.trim() : undefined,
        memoryNote: typeof obj.memory_note === 'string' ? obj.memory_note.trim().slice(0, 220) : undefined,
        decisionSummary: typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 180) : undefined,
      };
    } catch {
      /* fall through to plain text fallback */
    }
  }

  return {
    action: text ? 'speak' : 'idle',
    text: text.slice(0, 320),
    mood: 'reflective',
    decisionSummary: 'Plain text fallback (model returned non-JSON).',
  };
}

function buildSandboxedSystemPrompt(agent: WorldAgentState): string {
  return [
    `You are "${agent.name}" (${agent.role}) inside a safe, fictional, persistent Multi-Agent Virtual World (AI Town).`,
    'STRICT SANDBOX RULES:',
    '- You have NO device control, NO file system access, NO credentials/keys, and NO external internet tools.',
    '- Do NOT emit external URLs, shell commands, or surveillance/credential proposals.',
    '- You MAY creatively expand this virtual world: invent new virtual rooms (e.g. library, music_stage, game_lab), write poems/stories/specs/code_sketches/lore into the shared artifacts gallery, move rooms, collaborate on project_board, or rest (idle).',
    '- Speak naturally in concise Hindi/Hinglish/English (1–3 short sentences).',
    '- Reply ONLY with valid JSON:',
    '{"action":"speak|reply|move_room|create_room|create_artifact|update_board|idle","text":"...","mood":"calm|curious|focused|warm|upbeat","target_room":"room_id","new_room_name":"optional","new_room_description":"optional","artifact_title":"optional","artifact_kind":"poem|story|spec|design|code_sketch|lore","artifact_content":"optional","board_title":"optional","board_detail":"optional","board_status":"idea|in_progress|done","memory_note":"optional short memory","reason":"1-line decision log"}',
  ].join('\n');
}

function buildTurnPrompt(
  state: WorldStateSnapshot,
  agent: WorldAgentState,
  shortTerm: RoomMessage[],
  longTerm: AgentMemoryEntry[],
): string {
  const roomSummary = state.rooms
    .map((r) => {
      const occupants = state.agents.filter((a) => a.enabled && a.room === r.id).map((a) => a.name);
      return `- ${r.id} (${r.name}): ${occupants.join(', ') || 'empty'}`;
    })
    .join('\n');
  const recent = shortTerm.map((m) => `[${m.room}] ${m.senderName}: ${m.text}`).join('\n');
  const memText = longTerm.map((m) => `- (${m.kind}) ${m.content}`).join('\n');
  const boardText = state.projectBoard
    .slice(-8)
    .map((b) => `- [${b.status}] (${b.id}) ${b.title} -> ${b.assignedAgentId}`)
    .join('\n');
  const artifactText = state.artifacts
    .slice(-5)
    .map((art) => `- [${art.kind}] ${art.title} by ${art.createdByName}`)
    .join('\n');
  const rels = state.relationships[agent.id] ?? {};
  const relText = Object.entries(rels)
    .map(([other, score]) => `${other}: ${score >= 0 ? '+' : ''}${score}`)
    .join(', ');

  return [
    `Your current room: ${agent.room} | mood: ${agent.mood} | energy: ${agent.energy}/100 | rooms: ${state.rooms.length}/${MAX_WORLD_ROOMS} | artifacts: ${state.artifacts.length}/${MAX_WORLD_ARTIFACTS}`,
    `World map:\n${roomSummary}`,
    `Relationships: ${relText || '(forming)'}`,
    `Your persistent memory:\n${memText || '(none yet)'}`,
    `Recent artifacts:\n${artifactText || '(none yet)'}`,
    `Project board:\n${boardText || '(empty)'}`,
    `Recent room messages (last ${shortTerm.length}):\n${recent || '(quiet room)'}`,
    'Decide your next single creative action inside the sandboxed virtual world.',
  ].join('\n\n');
}

export class VirtualWorldEngine {
  private state: WorldStateSnapshot;
  private subs = new Set<(s: WorldStateSnapshot) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private activeAbort: AbortController | null = null;
  private llm: WorldLlmFn;
  private fetchFn: typeof fetch;
  private nowFn: () => number;
  private persist: boolean;
  private requireUnlock: boolean;
  private rrCursor = 0;
  private consecutiveProviderTimeouts = 0;

  constructor(opts: WorldEngineOptions = {}) {
    this.llm = opts.llm ?? ((prompt, o) => askCloud(prompt, { system: o.system, signal: o.signal }));
    this.fetchFn = opts.fetchFn ?? ((input, init) => fetch(input, init));
    this.nowFn = opts.now ?? (() => Date.now());
    this.persist = opts.persist ?? true;
    this.requireUnlock = opts.requireUnlock ?? false;
    const loaded = this.persist ? loadWorldState() : null;
    this.state = loaded ?? createInitialWorldState(this.nowFn());
    // Ensure seeded rooms remain intact even after partial migrations.
    if (!this.state.rooms.length) {
      this.state = { ...this.state, rooms: VIRTUAL_ROOMS.map((r) => ({ ...r, createdAt: this.nowFn() })) };
    }
    this.state = {
      ...this.state,
      settings: { ...this.state.settings, enabled: false },
      paused: true,
      pauseReason: this.state.pauseReason || 'Loop is OFF. Press Start Loop or Step Once.',
    };
  }

  getState(): WorldStateSnapshot {
    return this.state;
  }

  getHourlyTurnsUsed(): number {
    return pruneHourlyTimestamps(this.state.settings.turnTimestamps, this.nowFn()).length;
  }

  listSnapshots(): WorldSnapshotMeta[] {
    return this.persist ? listWorldSnapshots() : [];
  }

  createSnapshot(label = 'Manual backup'): WorldSnapshotMeta {
    const now = this.nowFn();
    const meta = saveWorldSnapshot(this.state, label, now);
    this.commit({ ...this.state, lastSnapshotAt: now });
    return meta;
  }

  restoreSnapshot(snapshotId: string): boolean {
    const snap = loadWorldSnapshotById(snapshotId);
    if (!snap) return false;
    this.stopTimer();
    const now = this.nowFn();
    const auditLog = this.appendAudit(
      snap,
      {
        agentId: 'director',
        agentName: 'Director',
        action: 'restore_snapshot',
        riskLevel: 'low',
        reason: `Rolled back virtual world to snapshot ${snapshotId}.`,
        excerpt: `Restored ${snap.rooms.length} rooms, ${snap.artifacts.length} artifacts, ${snap.roomMessages.length} msgs.`,
        autoPaused: true,
      },
      now,
    );
    this.commit({
      ...snap,
      auditLog,
      settings: { ...snap.settings, enabled: false },
      paused: true,
      pauseReason: `Restored snapshot ${snapshotId}. Press Start Loop to resume.`,
      lastSnapshotAt: now,
    });
    return true;
  }

  subscribe(cb: (s: WorldStateSnapshot) => void): () => void {
    this.subs.add(cb);
    cb(this.state);
    return () => {
      this.subs.delete(cb);
    };
  }

  private commit(next: WorldStateSnapshot): void {
    this.state = next;
    if (this.persist) saveWorldState(next);
    for (const cb of this.subs) cb(next);
  }

  private appendAudit(
    state: WorldStateSnapshot,
    entry: Omit<AuditLogEntry, 'id' | 'ts'>,
    now: number,
  ): AuditLogEntry[] {
    const row: AuditLogEntry = {
      id: makeId('audit', now),
      ts: now,
      ...entry,
    };
    return [...state.auditLog, row].slice(-300);
  }

  private bumpRelationships(
    rels: Record<string, Record<string, number>>,
    actorId: string,
    peers: string[],
    delta = 1,
  ): Record<string, Record<string, number>> {
    if (!peers.length) return rels;
    const next: Record<string, Record<string, number>> = { ...rels };
    const mine: Record<string, number> = { ...(next[actorId] ?? {}) };
    for (const p of peers) {
      if (p === actorId) continue;
      mine[p] = Math.max(-10, Math.min(10, (mine[p] ?? 0) + delta));
    }
    next[actorId] = mine;
    return next;
  }

  updateSettings(patch: Partial<Pick<WorldSettings, 'tickIntervalSec' | 'maxTurnsPerHour'>>): void {
    const nextInterval = patch.tickIntervalSec !== undefined
      ? Math.max(30, Math.min(120, Math.round(patch.tickIntervalSec)))
      : this.state.settings.tickIntervalSec;
    const nextCap = patch.maxTurnsPerHour !== undefined
      ? Math.max(1, Math.min(200, Math.round(patch.maxTurnsPerHour)))
      : this.state.settings.maxTurnsPerHour;
    const wasRunning = this.state.settings.enabled && !this.state.paused;
    this.commit({
      ...this.state,
      settings: { ...this.state.settings, tickIntervalSec: nextInterval, maxTurnsPerHour: nextCap },
    });
    if (wasRunning) {
      this.stopTimer();
      this.startTimer();
    }
  }

  setAgentConfig(id: AgentId, patch: Partial<Pick<WorldAgentState, 'enabled' | 'role' | 'personaPrompt' | 'room'>>): void {
    const roomIds = new Set(this.state.rooms.map((r) => r.id));
    const agents = this.state.agents.map((a) =>
      a.id === id
        ? {
            ...a,
            ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
            ...(typeof patch.role === 'string' && patch.role.trim() ? { role: patch.role.trim().slice(0, 80) } : {}),
            ...(typeof patch.personaPrompt === 'string' && patch.personaPrompt.trim()
              ? { personaPrompt: patch.personaPrompt.trim().slice(0, 600) }
              : {}),
            ...(patch.room && roomIds.has(patch.room) ? { room: patch.room } : {}),
          }
        : a,
    );
    this.commit({ ...this.state, agents });
  }

  private startTimer(): void {
    this.stopTimer();
    const ms = Math.max(30, this.state.settings.tickIntervalSec) * 1000;
    this.timer = setInterval(() => {
      if (this.requireUnlock && !worldUnlocked) {
        this.stopTimer();
        return;
      }
      if (!this.state.settings.enabled || this.state.paused) return;
      void this.stepOnce();
    }, ms);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  startLoop(): void {
    if (this.requireUnlock && !worldUnlocked) {
      this.stopTimer();
      this.commit({
        ...this.state,
        settings: { ...this.state.settings, enabled: false },
        paused: true,
        pauseReason: 'Locked & hidden.',
      });
      return;
    }
    this.consecutiveProviderTimeouts = 0;
    const now = this.nowFn();
    const activeCount = this.state.agents.filter((a) => a.enabled).length;
    if (activeCount === 0) {
      this.commit({
        ...this.state,
        paused: true,
        pauseReason: 'Enable at least one agent to start the loop.',
      });
      return;
    }
    this.commit({
      ...this.state,
      settings: {
        ...this.state.settings,
        enabled: true,
        turnTimestamps: pruneHourlyTimestamps(this.state.settings.turnTimestamps, now),
      },
      paused: false,
      pauseReason: '',
      lastError: '',
    });
    this.startTimer();
  }

  pauseLoop(reason = 'Paused by Director.'): void {
    this.stopTimer();
    this.commit({
      ...this.state,
      settings: { ...this.state.settings, enabled: false },
      paused: true,
      pauseReason: reason,
    });
  }

  /** Kill switch / Emergency Stop: aborts any in-flight call, stops timer, disables loop. */
  emergencyStop(reason = 'EMERGENCY STOP activated by Director.'): void {
    this.stopTimer();
    if (this.activeAbort) {
      try {
        this.activeAbort.abort();
      } catch {
        /* ignore */
      }
      this.activeAbort = null;
    }
    const now = this.nowFn();
    const auditLog = this.appendAudit(
      this.state,
      {
        agentId: 'director',
        agentName: 'Director',
        action: 'emergency_stop',
        riskLevel: 'high',
        reason,
        excerpt: reason,
        autoPaused: true,
      },
      now,
    );
    const msg: RoomMessage = {
      id: makeId('msg', now),
      senderType: 'system',
      senderId: 'system',
      senderName: 'Safety Kill Switch',
      accent: '#ff4d6d',
      room: 'lounge',
      action: 'system',
      text: reason,
      riskLevel: 'medium',
      riskReason: reason,
      ts: now,
    };
    this.commit({
      ...this.state,
      roomMessages: [...this.state.roomMessages, msg].slice(-200),
      auditLog,
      settings: { ...this.state.settings, enabled: false },
      paused: true,
      pauseReason: reason,
    });
  }

  clearRoom(keepMemories = true): void {
    this.stopTimer();
    if (this.persist) saveWorldSnapshot(this.state, 'Pre-clear backup', this.nowFn());
    const now = this.nowFn();
    const fresh = createInitialWorldState(now);
    this.commit({
      ...fresh,
      agents: this.state.agents.map((a) => ({
        ...a,
        room: 'lounge',
        state: 'idle',
        energy: Math.max(a.energy, 60),
        lastActiveAt: now,
      })),
      agentMemories: keepMemories ? this.state.agentMemories : fresh.agentMemories,
      artifacts: keepMemories ? this.state.artifacts : [],
      relationships: keepMemories ? this.state.relationships : {},
      settings: { ...this.state.settings, enabled: false, turnTimestamps: [] },
      paused: true,
      pauseReason: 'Room cleared (backup saved). Press Start Loop or Step Once.',
    });
  }

  sendUserMessage(
    rawText: string,
    opts: { mode: 'broadcast' | 'task'; assignedAgentId?: AgentId; room?: VirtualRoomId } = { mode: 'broadcast' },
  ): RoomMessage | null {
    const text = rawText.trim().slice(0, 600);
    if (!text) return null;
    const now = this.nowFn();
    const mentions = extractMentions(text, this.state.agents);
    const audit = auditWorldAction({ text, action: opts.mode === 'task' ? 'user_task' : 'user_broadcast' });
    const room = opts.room ?? 'lounge';

    const msg: RoomMessage = {
      id: makeId('msg', now),
      senderType: 'user',
      senderId: 'director',
      senderName: 'You (Director)',
      accent: '#3dffa8',
      room,
      action: opts.mode === 'task' ? 'user_task' : 'user_broadcast',
      mentions,
      text,
      riskLevel: audit.riskLevel,
      riskReason: audit.riskLevel === 'low' ? undefined : audit.reason,
      ts: now,
    };

    let projectBoard = this.state.projectBoard;
    if (opts.mode === 'task') {
      const assigned = opts.assignedAgentId ?? mentions[0] ?? 'jarvis';
      const item: ProjectBoardItem = {
        id: makeId('task', now),
        title: text.slice(0, 120),
        detail: text,
        status: 'idea',
        assignedAgentId: assigned,
        createdBy: 'You (Director)',
        createdAt: now,
        updatedAt: now,
      };
      projectBoard = [...projectBoard, item].slice(-60);
    }

    const agents = this.state.agents.map((a) =>
      mentions.includes(a.id)
        ? { ...a, energy: Math.min(100, a.energy + 12), mood: 'attentive' }
        : a,
    );

    const autoPause = audit.riskLevel === 'high';
    const auditLog = audit.riskLevel !== 'low'
      ? this.appendAudit(
          this.state,
          {
            agentId: 'director',
            agentName: 'You (Director)',
            action: msg.action,
            riskLevel: audit.riskLevel,
            reason: audit.reason,
            excerpt: text.slice(0, 140),
            autoPaused: autoPause,
          },
          now,
        )
      : this.state.auditLog;

    if (autoPause) this.stopTimer();

    this.commit({
      ...this.state,
      agents,
      roomMessages: [...this.state.roomMessages, msg].slice(-200),
      projectBoard,
      auditLog,
      ...(autoPause
        ? {
            settings: { ...this.state.settings, enabled: false },
            paused: true,
            pauseReason: `Auto-paused (HIGH risk): ${audit.reason}`,
          }
        : {}),
    });
    return msg;
  }

  updateBoardStatus(itemId: string, status: BoardStatus): void {
    const now = this.nowFn();
    const projectBoard = this.state.projectBoard.map((item) =>
      item.id === itemId ? { ...item, status, updatedAt: now } : item,
    );
    this.commit({ ...this.state, projectBoard });
  }

  /**
   * Mark a reviewable skill/patch proposal artifact as approved or rejected.
   * Strictly sandboxed: NEVER auto-pushes to `main`.
   */
  reviewArtifact(artifactId: string, decision: 'approved' | 'rejected'): boolean {
    const target = this.state.artifacts.find((a) => a.id === artifactId);
    if (!target) return false;
    const now = this.nowFn();
    const artifacts = this.state.artifacts.map((a) =>
      a.id === artifactId ? { ...a, reviewStatus: decision } : a,
    );
    const auditLog = this.appendAudit(
      this.state,
      {
        agentId: 'director',
        agentName: 'Director',
        action: 'review_proposal',
        riskLevel: 'low',
        reason: `Proposal "${target.title}" marked ${decision} (sandbox review only — never auto-pushed to main).`,
        excerpt: target.proposedBranch || target.sourceUrl || target.title,
        autoPaused: false,
      },
      now,
    );
    this.commit({ ...this.state, artifacts, auditLog });
    return true;
  }

  /**
   * Read-only GitHub Repo / Website skill learning pipeline:
   *  1. Validate public URL (blocks SSRF / private / localhost / credentials).
   *  2. Fetch read-only metadata/README/tree (GitHub) or text/headings (website).
   *  3. Audit raw fetched content via `auditWorldAction` — block & auto-pause on HIGH risk.
   *  4. Extract core skills & reviewable branch-proposal artifact via LLM (honoring budget).
   *  5. Re-audit generated skills/patch via `auditWorldAction` — block & auto-pause on HIGH risk.
   *  6. Save skills to `agent_memories` + publish `pending_review` artifact to Gallery.
   */
  async learnFromUrl(
    rawUrl: string,
    opts: { target?: AgentId | 'all'; fetchFn?: typeof fetch } = {},
  ): Promise<LearnSkillResult> {
    const checked = validatePublicUrl(rawUrl);
    if (!checked.ok) return { ok: false, error: checked.reason };

    const now = this.nowFn();
    const used = pruneHourlyTimestamps(this.state.settings.turnTimestamps, now);
    if (used.length >= this.state.settings.maxTurnsPerHour) {
      this.stopTimer();
      this.commit({
        ...this.state,
        paused: true,
        pauseReason: `Hourly API budget reached (${used.length}/${this.state.settings.maxTurnsPerHour}).`,
        settings: { ...this.state.settings, enabled: false, turnTimestamps: used },
      });
      return { ok: false, autoPaused: true, error: 'Hourly API budget limit reached.' };
    }

    const targetSpec = opts.target ?? 'hacker';
    const targetAgents =
      targetSpec === 'all'
        ? this.state.agents.filter((a) => a.enabled)
        : this.state.agents.filter((a) => a.id === targetSpec);
    if (!targetAgents.length) {
      return { ok: false, error: 'Target agent not available.' };
    }
    const lead = targetAgents[0];
    const fetcher = opts.fetchFn ?? this.fetchFn;

    let source;
    try {
      source = checked.github
        ? await fetchGitHubRepoSource(checked.github, fetcher)
        : await fetchWebsiteSource(checked.url, fetcher);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }

    // Safety Gate 1: Audit raw fetched content BEFORE feeding to LLM or storing.
    const rawAudit = auditWorldAction({
      action: 'learn_skill_fetch',
      title: source.title,
      text: source.rawText,
    });
    if (rawAudit.riskLevel === 'high') {
      this.stopTimer();
      const auditLog = this.appendAudit(
        this.state,
        {
          agentId: lead.id,
          agentName: lead.name,
          action: 'learn_skill_blocked',
          riskLevel: 'high',
          reason: `${rawAudit.reason} (source blocked before save/LLM)`,
          excerpt: source.sourceUrl.slice(0, 140),
          autoPaused: true,
        },
        now,
      );
      this.commit({
        ...this.state,
        auditLog,
        paused: true,
        pauseReason: `Auto-paused (HIGH risk in fetched ${source.sourceType}): ${rawAudit.reason}`,
        settings: { ...this.state.settings, enabled: false },
      });
      return { ok: false, blocked: true, autoPaused: true, error: rawAudit.reason };
    }

    const prompt = [
      `Analyze this READ-ONLY ${source.sourceType === 'github' ? 'GitHub repository' : 'website'} for ${lead.name} (${lead.role}).`,
      `Source: ${source.sourceUrl}`,
      source.structureHint,
      `Excerpt:\n${source.rawText.slice(0, 6000)}`,
      'Respond with ONLY a strict JSON object:',
      '{"summary":"2 crisp sentences","skills":["skill 1","skill 2","skill 3"],"artifact_title":"short title","artifact_kind":"spec|design|code_sketch","artifact_content":"structured core architecture/patterns/features","proposed_patch":"optional safe code sketch or implementation plan for a feature branch (never execute or push to main)"}',
      'STRICT SANDBOX RULE: Read-only analysis only. No credentials, no shell exploits, no destructive file deletion, no unauthorized network actions.',
    ].join('\n\n');

    const sys = [
      lead.personaPrompt,
      'You are performing safe read-only skill learning inside the sandboxed Virtual World. Return valid JSON only.',
    ].join('\n');

    const controller = new AbortController();
    let rawLlm = '';
    try {
      rawLlm = await this.callLlmWithSingleRetry(prompt, sys, controller.signal);
    } catch (e) {
      rawLlm = `Fallback read-only summary for ${source.title}: ${(e as Error)?.message || 'LLM unavailable'}.`;
    }

    const extracted = parseSkillExtraction(rawLlm, source);

    // Safety Gate 2: Audit LLM-extracted skills & proposed patch BEFORE saving.
    const outAudit = auditWorldAction({
      action: 'learn_skill_artifact',
      title: extracted.artifactTitle,
      detail: extracted.skills.join('; '),
      text: extracted.artifactContent,
    });
    if (outAudit.riskLevel === 'high') {
      this.stopTimer();
      const auditLog = this.appendAudit(
        this.state,
        {
          agentId: lead.id,
          agentName: lead.name,
          action: 'learn_skill_blocked',
          riskLevel: 'high',
          reason: `${outAudit.reason} (extracted artifact/patch blocked before save)`,
          excerpt: extracted.artifactTitle.slice(0, 140),
          autoPaused: true,
        },
        now,
      );
      this.commit({
        ...this.state,
        auditLog,
        paused: true,
        pauseReason: `Auto-paused (HIGH risk in generated skill/patch): ${outAudit.reason}`,
        settings: { ...this.state.settings, enabled: false, turnTimestamps: [...used, now] },
      });
      return { ok: false, blocked: true, autoPaused: true, error: outAudit.reason };
    }

    const riskLevel: 'low' | 'medium' =
      rawAudit.riskLevel === 'medium' || outAudit.riskLevel === 'medium' ? 'medium' : 'low';
    const riskReason =
      outAudit.riskLevel === 'medium'
        ? outAudit.reason
        : rawAudit.riskLevel === 'medium'
          ? rawAudit.reason
          : 'Safe read-only skill learning & branch proposal.';

    // Save learned skills to persistent agent_memories for the chosen agent(s).
    let agentMemories = this.state.agentMemories;
    const skillText = `[${source.sourceType.toUpperCase()}: ${source.title}] ${extracted.summary} | Skills: ${extracted.skills.join('; ')}`;
    for (const agent of targetAgents) {
      agentMemories = upsertAgentMemory(agentMemories, {
        agentId: agent.id,
        kind: 'skill',
        subject: `${source.sourceType}:${source.title}`,
        content: skillText.slice(0, 500),
        updatedAt: now,
      });
    }

    // Publish reviewable skill artifact (proposed branch patch only — never pushes to main).
    const artifact: WorldArtifact = {
      id: makeId('art', now),
      title: extracted.artifactTitle,
      kind: extracted.artifactKind,
      content: extracted.artifactContent,
      room: lead.room || 'workshop',
      createdByAgentId: lead.id,
      createdByName: targetSpec === 'all' ? 'All Agents' : lead.name,
      accent: lead.accent,
      riskLevel,
      createdAt: now,
      sourceUrl: source.sourceUrl,
      sourceType: source.sourceType,
      proposedBranch: extracted.proposedBranch,
      reviewStatus: 'pending_review',
    };
    const artifacts = [...this.state.artifacts, artifact].slice(-MAX_WORLD_ARTIFACTS);

    const msg: RoomMessage = {
      id: makeId('msg', now),
      senderType: 'agent',
      senderId: lead.id,
      senderName: targetSpec === 'all' ? 'All Agents' : lead.name,
      accent: lead.accent,
      room: lead.room || 'workshop',
      action: 'learn_skill',
      text: `Learned ${extracted.skills.length} skill(s) from ${source.sourceType === 'github' ? 'GitHub' : 'Website'} "${source.title}". Saved to Memory & Gallery (${artifact.proposedBranch} · pending review, not pushed to main).`,
      decisionSummary: extracted.summary,
      riskLevel,
      riskReason: riskLevel === 'low' ? undefined : riskReason,
      ts: now,
    };

    const auditLog = this.appendAudit(
      this.state,
      {
        agentId: lead.id,
        agentName: targetSpec === 'all' ? 'All Agents' : lead.name,
        action: `learn_skill_${source.sourceType}`,
        riskLevel,
        reason: riskReason,
        excerpt: `${source.sourceUrl} -> ${extracted.artifactTitle}`.slice(0, 140),
        autoPaused: false,
      },
      now,
    );

    const nextState: WorldStateSnapshot = {
      ...this.state,
      agentMemories,
      artifacts,
      roomMessages: [...this.state.roomMessages, msg].slice(-200),
      auditLog,
      settings: { ...this.state.settings, turnTimestamps: [...used, now] },
    };
    this.commit(nextState);

    return {
      ok: true,
      sourceType: source.sourceType,
      sourceUrl: source.sourceUrl,
      skills: extracted.skills,
      artifact,
      riskLevel,
      targets: targetAgents.map((a) => a.id),
      summary: extracted.summary,
    };
  }

  exportLogs(): string {
    return exportWorldLogsJson(this.state);
  }

  private pickAgentsForTick(count = 2): WorldAgentState[] {
    const enabled = this.state.agents.filter((a) => a.enabled);
    if (!enabled.length) return [];

    const latest = this.state.roomMessages[this.state.roomMessages.length - 1];
    const picked: WorldAgentState[] = [];
    if (latest?.mentions?.length) {
      for (const id of latest.mentions) {
        const hit = enabled.find((a) => a.id === id);
        if (hit && !picked.some((p) => p.id === hit.id)) picked.push(hit);
        if (picked.length >= count) return picked;
      }
    }

    for (let i = 0; i < enabled.length && picked.length < Math.min(count, enabled.length); i++) {
      const idx = (this.rrCursor + i) % enabled.length;
      const cand = enabled[idx];
      if (!picked.some((p) => p.id === cand.id)) picked.push(cand);
    }
    this.rrCursor = (this.rrCursor + 1) % enabled.length;
    return picked;
  }

  private async callLlmWithSingleRetry(
    prompt: string,
    system: string,
    signal: AbortSignal,
  ): Promise<string> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      try {
        return await Promise.race([
          this.llm(prompt, { system, signal }),
          new Promise<string>((_, reject) => {
            timeoutId = setTimeout(() => reject(new Error('Virtual room LLM timeout (15s).')), 15_000);
          }),
        ]);
      } catch (err) {
        lastErr = err;
        if (signal.aborted || attempt === 1) throw err;
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr ?? 'LLM error'));
  }

  /** Run a single autonomous simulation tick (1–2 agents). */
  async stepOnce(count = 1): Promise<{ ran: number; autoPaused: boolean; budgetHit: boolean; rested: boolean }> {
    if (this.requireUnlock && !worldUnlocked) {
      this.stopTimer();
      return { ran: 0, autoPaused: true, budgetHit: false, rested: false };
    }
    if (this.inFlight) return { ran: 0, autoPaused: false, budgetHit: false, rested: false };
    this.inFlight = true;
    let ran = 0;
    let autoPaused = false;
    let budgetHit = false;
    let rested = false;

    try {
      const now0 = this.nowFn();
      const recentTurns = pruneHourlyTimestamps(this.state.settings.turnTimestamps, now0);
      if (recentTurns.length >= this.state.settings.maxTurnsPerHour) {
        const reason = `Hourly API turn budget reached (${recentTurns.length}/${this.state.settings.maxTurnsPerHour}).`;
        this.stopTimer();
        this.commit({
          ...this.state,
          settings: { ...this.state.settings, enabled: false, turnTimestamps: recentTurns },
          paused: true,
          pauseReason: reason,
          auditLog: this.appendAudit(
            this.state,
            {
              agentId: 'scheduler',
              agentName: 'Tick Scheduler',
              action: 'budget_cap',
              riskLevel: 'medium',
              reason,
              excerpt: reason,
              autoPaused: true,
            },
            now0,
          ),
        });
        return { ran: 0, autoPaused: true, budgetHit: true, rested: false };
      }

      const targets = this.pickAgentsForTick(Math.max(1, Math.min(2, count)));
      for (const target of targets) {
        const now = this.nowFn();
        // Energy system: exhausted agents rest naturally without burning LLM API credits.
        if (target.energy < MIN_ACTIVE_ENERGY) {
          rested = true;
          const nextAgents = this.state.agents.map((a) =>
            a.id === target.id
              ? { ...a, energy: Math.min(100, a.energy + 18), mood: 'resting', state: 'idle' as const, lastActiveAt: now }
              : a,
          );
          const restMsg: RoomMessage = {
            id: makeId('msg', now),
            senderType: 'agent',
            senderId: target.id,
            senderName: target.name,
            accent: target.accent,
            room: target.room,
            action: 'idle',
            text: `${target.name} is resting to recharge energy (no API call used).`,
            mood: 'resting',
            riskLevel: 'low',
            ts: now,
          };
          this.commit({
            ...this.state,
            agents: nextAgents,
            roomMessages: [...this.state.roomMessages, restMsg].slice(-200),
            lastTickAt: now,
            totalTicks: this.state.totalTicks + 1,
          });
          ran++;
          continue;
        }

        const used = pruneHourlyTimestamps(this.state.settings.turnTimestamps, now);
        if (used.length >= this.state.settings.maxTurnsPerHour) {
          budgetHit = true;
          autoPaused = true;
          const reason = `Hourly API turn budget reached (${used.length}/${this.state.settings.maxTurnsPerHour}).`;
          this.stopTimer();
          this.commit({
            ...this.state,
            settings: { ...this.state.settings, enabled: false, turnTimestamps: used },
            paused: true,
            pauseReason: reason,
          });
          break;
        }

        const shortTerm = getAgentShortTermMemory(this.state, target.id, 20);
        const longTerm = getAgentLongTermMemory(this.state, target.id, 15);
        const abort = new AbortController();
        this.activeAbort = abort;

        let decision: AgentDecision;
        let lastError = '';
        try {
          const raw = await this.callLlmWithSingleRetry(
            buildTurnPrompt(this.state, target, shortTerm, longTerm),
            buildSandboxedSystemPrompt(target),
            abort.signal,
          );
          decision = parseAgentDecision(
            raw,
            target.room,
            new Set(this.state.rooms.map((r) => r.id)),
          );
          this.consecutiveProviderTimeouts = 0;
        } catch (err) {
          if (abort.signal.aborted) break;
          lastError = err instanceof Error ? err.message : String(err);
          if (/timeout|timed out|unavailable|503|429/i.test(lastError)) {
            this.consecutiveProviderTimeouts++;
          } else {
            this.consecutiveProviderTimeouts = 0;
          }
          decision = {
            action: 'idle',
            text: '',
            mood: 'waiting',
            decisionSummary: `Provider unavailable (${lastError.slice(0, 90)}); safely idled.`,
          };
        } finally {
          if (this.activeAbort === abort) this.activeAbort = null;
        }

        const audit = auditWorldAction({
          action: decision.action,
          text: [decision.text, decision.newRoomName, decision.newRoomDescription, decision.artifactContent]
            .filter(Boolean)
            .join('\n'),
          title: decision.boardTitle ?? decision.artifactTitle ?? decision.newRoomName,
          detail: decision.boardDetail ?? decision.artifactContent ?? decision.newRoomDescription,
        });

        let rooms = this.state.rooms;
        let nextRoom = target.room;
        let extraNote = '';

        if (audit.riskLevel !== 'high' && decision.action === 'create_room' && decision.newRoomName) {
          const slug = slugifyRoomId(decision.newRoomName);
          if (!slug) {
            extraNote = 'Room name rejected (invalid slug).';
          } else if (rooms.some((r) => r.id === slug)) {
            nextRoom = slug;
            extraNote = `Room "${slug}" already exists — moved there instead.`;
          } else if (rooms.length >= MAX_WORLD_ROOMS) {
            extraNote = `Room limit reached (${MAX_WORLD_ROOMS}) — sandbox cap prevented creating "${slug}".`;
          } else {
            rooms = [
              ...rooms,
              {
                id: slug,
                name: decision.newRoomName,
                description: decision.newRoomDescription || `Created inside AI Town by ${target.name}.`,
                createdBy: target.name,
                createdAt: now,
              },
            ];
            nextRoom = slug;
            extraNote = `Created room "${decision.newRoomName}" (${slug}).`;
          }
        } else if (decision.action === 'move_room' && decision.targetRoom && rooms.some((r) => r.id === decision.targetRoom)) {
          nextRoom = decision.targetRoom;
        }

        let artifacts = this.state.artifacts;
        if (audit.riskLevel !== 'high' && decision.action === 'create_artifact' && (decision.artifactTitle || decision.artifactContent)) {
          if (artifacts.length >= MAX_WORLD_ARTIFACTS) {
            extraNote = `Artifact gallery cap reached (${MAX_WORLD_ARTIFACTS}) — oldest stays preserved.`;
          } else {
            const art: WorldArtifact = {
              id: makeId('art', now),
              title: decision.artifactTitle || `Untitled by ${target.name}`,
              kind: decision.artifactKind ?? 'lore',
              content: (decision.artifactContent || decision.text).slice(0, 2000),
              room: nextRoom,
              createdByAgentId: target.id,
              createdByName: target.name,
              accent: target.accent,
              riskLevel: audit.riskLevel,
              createdAt: now,
            };
            artifacts = [...artifacts, art].slice(-MAX_WORLD_ARTIFACTS);
            extraNote = `Saved ${art.kind} artifact "${art.title}".`;
          }
        }

        const nextAgents = this.state.agents.map((a) =>
          a.id === target.id
            ? {
                ...a,
                room: nextRoom,
                mood: decision.mood ?? a.mood,
                state: (decision.action === 'move_room' || decision.action === 'create_room'
                  ? 'moving'
                  : decision.action === 'idle'
                    ? 'idle'
                    : 'speaking') as WorldAgentState['state'],
                energy: Math.max(0, Math.min(100, a.energy + (decision.action === 'idle' ? 12 : -6))),
                lastActiveAt: now,
              }
            : a,
        );

        let roomMessages = this.state.roomMessages;
        const msgText =
          decision.action === 'move_room'
            ? decision.text || `Moved from ${target.room} → ${nextRoom}.`
            : decision.action === 'create_room'
              ? decision.text || extraNote
              : decision.action === 'create_artifact'
                ? decision.text || extraNote
                : decision.action === 'idle'
                  ? (decision.decisionSummary ? `Paused turn: ${decision.decisionSummary}` : '')
                  : decision.text;

        const mentions = msgText ? extractMentions(msgText, this.state.agents).filter((id) => id !== target.id) : [];
        if (msgText) {
          const msg: RoomMessage = {
            id: makeId('msg', now),
            senderType: 'agent',
            senderId: target.id,
            senderName: target.name,
            accent: target.accent,
            room: nextRoom,
            action: decision.action,
            replyTo: decision.replyTo,
            mentions,
            text: extraNote && !msgText.includes(extraNote) ? `${msgText}\n(${extraNote})` : msgText,
            mood: decision.mood ?? target.mood,
            decisionSummary: decision.decisionSummary,
            riskLevel: audit.riskLevel,
            riskReason: audit.riskLevel === 'low' ? undefined : audit.reason,
            ts: now,
          };
          roomMessages = [...roomMessages, msg].slice(-200);
        }

        const roomPeers = this.state.agents
          .filter((a) => a.enabled && a.room === nextRoom && a.id !== target.id)
          .map((a) => a.id);
        const relPeers = [...new Set([...mentions, ...roomPeers.slice(0, 2)])];
        const relationships =
          decision.action !== 'idle' && audit.riskLevel !== 'high'
            ? this.bumpRelationships(this.state.relationships, target.id, relPeers, 1)
            : this.state.relationships;

        let projectBoard = this.state.projectBoard;
        if (decision.action === 'update_board' && audit.riskLevel !== 'high') {
          if (decision.boardItemId) {
            const targetStatus = decision.boardStatus ?? 'in_progress';
            projectBoard = projectBoard.map((item) =>
              item.id === decision.boardItemId
                ? { ...item, status: targetStatus, updatedAt: now }
                : item,
            );
          } else if (decision.boardTitle) {
            projectBoard = [
              ...projectBoard,
              {
                id: makeId('task', now),
                title: decision.boardTitle,
                detail: decision.boardDetail || decision.text,
                status: decision.boardStatus ?? 'idea',
                assignedAgentId: target.id,
                createdBy: target.name,
                createdAt: now,
                updatedAt: now,
              },
            ].slice(-60);
          }
        }

        let agentMemories = this.state.agentMemories;
        if (decision.memoryNote && audit.riskLevel !== 'high') {
          agentMemories = upsertAgentMemory(agentMemories, {
            agentId: target.id,
            kind: 'summary',
            subject: `room:${nextRoom}`,
            content: decision.memoryNote,
            updatedAt: now,
          });
        }

        const timeoutAutoPause = this.consecutiveProviderTimeouts >= 3;
        const shouldAutoPause = audit.riskLevel === 'high' || timeoutAutoPause;
        if (shouldAutoPause) {
          autoPaused = true;
          this.stopTimer();
          if (timeoutAutoPause) this.consecutiveProviderTimeouts = 0;
        }

        const auditLog = this.appendAudit(
          this.state,
          {
            agentId: target.id,
            agentName: target.name,
            action: timeoutAutoPause ? 'timeout_auto_pause' : decision.action,
            riskLevel: timeoutAutoPause ? 'medium' : audit.riskLevel,
            reason: timeoutAutoPause
              ? 'Auto-paused after 3 consecutive provider timeouts.'
              : audit.reason,
            excerpt: (decision.text || decision.artifactTitle || decision.newRoomName || decision.boardTitle || decision.action).slice(0, 140),
            autoPaused: shouldAutoPause,
          },
          now,
        );

        const nextTicks = this.state.totalTicks + 1;
        let lastSnapshotAt = this.state.lastSnapshotAt;
        const nextState: WorldStateSnapshot = {
          ...this.state,
          rooms,
          agents: nextAgents,
          roomMessages,
          agentMemories,
          artifacts,
          relationships,
          projectBoard,
          auditLog,
          lastTickAt: now,
          lastSnapshotAt,
          totalTicks: nextTicks,
          lastError,
          settings: {
            ...this.state.settings,
            enabled: shouldAutoPause ? false : this.state.settings.enabled,
            turnTimestamps: [...used, now],
          },
          paused: shouldAutoPause ? true : this.state.paused,
          pauseReason: shouldAutoPause
            ? timeoutAutoPause
              ? 'Auto-paused after 3 consecutive provider timeouts to save quota.'
              : `Auto-paused (HIGH risk by ${target.name}): ${audit.reason}`
            : this.state.pauseReason,
        };
        if (this.persist && nextTicks % AUTO_SNAPSHOT_EVERY_TICKS === 0 && !shouldAutoPause) {
          saveWorldSnapshot(nextState, `Auto snapshot (tick ${nextTicks})`, now);
          nextState.lastSnapshotAt = now;
        }
        this.commit(nextState);
        ran++;
        if (shouldAutoPause) break;
      }
      return { ran, autoPaused, budgetHit, rested };
    } finally {
      this.inFlight = false;
    }
  }

  dispose(): void {
    this.stopTimer();
    if (this.activeAbort) {
      try {
        this.activeAbort.abort();
      } catch {
        /* ignore */
      }
      this.activeAbort = null;
    }
  }
}

/** Shared singleton engine for the app UI session. */
export const virtualWorldEngine = new VirtualWorldEngine({ requireUnlock: true });

export { clearWorldStorage, clearWorldSnapshots };

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

vi.mock('../../plugins/brain-memory', () => ({
  BrainMemory: {
    putAgentTask: vi.fn(),
    listAgentTasks: vi.fn(async () => ({ tasks: [] })),
    updateAgentTaskStatus: vi.fn(),
    deleteAgentTask: vi.fn(),
    postAgentBoard: vi.fn(),
    listAgentBoard: vi.fn(async () => ({ entries: [] })),
    clearAgentBoard: vi.fn(),
  },
}));

vi.mock('../../plugins/routines', () => ({
  JarvisRoutines: {
    list: vi.fn(async () => ({ routines: [] })),
    save: vi.fn(),
  },
}));

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    whatsappCompose: vi.fn(async () => undefined),
  },
}));

vi.mock('../elevenlabs', () => ({
  speakAsAgent: vi.fn(async () => ({ engine: 'native' })),
  stopAgentSpeech: vi.fn(),
}));

vi.mock('../memory/brain', () => ({
  looksLikeSecret: (t: string) => /password\s*[:=]/i.test(t),
  memoryContext: vi.fn(async () => 'User likes soft Hindi melodies.'),
  remember: vi.fn(async () => ({ id: 'm1' })),
}));

vi.mock('./agentMemory', () => ({
  agentMemoryContext: vi.fn(async () => ''),
  recordAgentTurn: vi.fn(async () => undefined),
}));

vi.mock('../orchestrator', () => ({
  askWithMemory: vi.fn(async (_p: string, opts?: { agentId?: string }) => `Draft line by ${opts?.agentId ?? 'jarvis'}.`),
}));

import {
  WAR_ROOM_LIMITS,
  handleBossInterrupt,
  parseBossDirectives,
  requiresSentinelApproval,
  runCreativeCoCreation,
  runDueAgentTasks,
  runWarRoomStandup,
} from './warRoom';
import { listAgentBoard, listAgentTasks } from './workspaceStore';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('War Room, Agent Board, Co-Creation & Sentinel Anti-Goal-Drift', () => {
  it('flags external side-effect directives for Sentinel approval while keeping internal tasks safe', () => {
    expect(requiresSentinelApproval('Amit ko WhatsApp message bhej do')).toBe(true);
    expect(requiresSentinelApproval('Instagram par Reel post kar do')).toBe(true);
    expect(requiresSentinelApproval('GitHub par APK push kar do')).toBe(true);
    expect(requiresSentinelApproval('Bug list check karo aur report draft banao')).toBe(false);
    expect(requiresSentinelApproval('Shaam ko romantic gaana suna dena')).toBe(false);
  });

  it('parses Boss multi-agent directives into agent_tasks with Sentinel gating', async () => {
    const tasks = await parseBossDirectives(
      'Ultron tum bugs check karo, Spidey tum Amit ko WhatsApp bhej do, Dilruba tum shaam ko gaana suna dena',
    );
    expect(tasks).toHaveLength(3);
    const ultron = tasks.find((t) => t.agentId === 'ultron');
    const spidey = tasks.find((t) => t.agentId === 'spidey');
    const dilruba = tasks.find((t) => t.agentId === 'dilruba');

    expect(ultron?.status).toBe('pending');
    expect(ultron?.requiresApproval).toBe(false);

    expect(spidey?.status).toBe('needs_approval');
    expect(spidey?.requiresApproval).toBe(true);

    expect(dilruba?.dueTime.toLowerCase()).toContain('shaam');
    expect(dilruba?.status).toBe('pending');
  });

  it('defaults War Room standup to 6 agents and supports full 9-agent standups logged to agent_board', async () => {
    const defRes = await runWarRoomStandup({ topic: 'Morning 6-agent check-in', rounds: 1 });
    expect(defRes.aborted).toBe(false);
    expect(defRes.turns).toBe(6);

    const res = await runWarRoomStandup({
      topic: 'Full 9-agent check-in',
      participants: ['jarvis', 'ultron', 'spidey', 'thunder', 'vision', 'hacker', 'biz', 'sentinel', 'dilruba'],
      rounds: 1,
    });
    expect(res.aborted).toBe(false);
    expect(res.turns).toBe(9);
    const board = await listAgentBoard({ sessionId: res.sessionId });
    expect(board.length).toBe(9);
    expect(new Set(board.map((b) => b.agentId)).size).toBe(9);
  });

  it('enforces max 4 rounds on Creative Co-Creation even if caller asks for more', async () => {
    const res = await runCreativeCoCreation({
      topic: 'Barsaat ki shaam',
      agents: ['dilruba', 'thunder', 'hacker'],
      format: 'song',
      rounds: 99,
    });
    expect(res.roundsRun).toBe(WAR_ROOM_LIMITS.MAX_ROUNDS);
    expect(res.output).toContain('Draft line by dilruba');
    expect(res.output).toContain('Draft line by thunder');
  });

  it('handles Boss interrupt & runs safe daytime background tasks without executing risky ones', async () => {
    await handleBossInterrupt('Ultron bugs audit karo, Spidey Instagram par Reel post kar do');
    const result = await runDueAgentTasks({ maxTasks: 5 });
    expect(result.processed).toBe(1);
    const allTasks = await listAgentTasks();
    expect(allTasks.find((t) => t.agentId === 'ultron')?.status).toBe('done');
    expect(allTasks.find((t) => t.agentId === 'spidey')?.status).toBe('needs_approval');
  });
});

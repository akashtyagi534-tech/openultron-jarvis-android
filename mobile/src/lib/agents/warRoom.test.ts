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
import { listAgentBoard, listAgentTasks, putAgentTask } from './workspaceStore';
import { askWithMemory } from '../orchestrator';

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

  it('never assigns technical/bug-fix directives to DILRUBA (routes to ULTRON/HACKER)', async () => {
    const bug = await parseBossDirectives('Dilruba yeh bug fix aur code debug kar do', { sessionId: 's-tech' });
    expect(bug).toHaveLength(1);
    expect(bug[0].agentId).toBe('ultron');
    expect(bug[0].status).toBe('pending');

    const sec = await parseBossDirectives('Dilruba security audit aur vulnerability check karo', { sessionId: 's-sec' });
    expect(sec).toHaveLength(1);
    expect(sec[0].agentId).toBe('hacker');

    // Dilruba still owns creative / shayari / song work.
    const creative = await parseBossDirectives('Dilruba ek romantic shayari aur gaana sunao', { sessionId: 's-creative' });
    expect(creative).toHaveLength(1);
    expect(creative[0].agentId).toBe('dilruba');
  });

  it('keeps a pasted multi-line prompt as ONE task card and deduplicates identical tasks per session', async () => {
    const prompt = [
      'Ultron yeh bug fix karo:',
      '- login screen crash on open',
      '- token refresh 401 error',
      '- add regression test',
    ].join('\n');
    const first = await parseBossDirectives(prompt, { sessionId: 'sess-A' });
    expect(first).toHaveLength(1);
    expect(first[0].agentId).toBe('ultron');
    expect(first[0].taskTitle).toContain('login screen crash on open');
    expect(first[0].taskTitle).toContain('add regression test');

    // Same normalized task in the same session must not create a duplicate card.
    const second = await parseBossDirectives(prompt, { sessionId: 'sess-A' });
    expect(second).toHaveLength(1);
    expect(second[0].id).toBe(first[0].id);
    expect((await listAgentTasks()).filter((t) => t.taskTitle.includes('login screen crash'))).toHaveLength(1);

    // Different session is a separate queue and may hold its own task.
    const other = await parseBossDirectives(prompt, { sessionId: 'sess-B' });
    expect(other).toHaveLength(1);
    expect(other[0].id).not.toBe(first[0].id);
    expect((await listAgentTasks()).filter((t) => t.taskTitle.includes('login screen crash'))).toHaveLength(2);
  });

  it('marks background tasks failed with honest text when the model/tool yields no verified result', async () => {
    const task = await putAgentTask({
      agentId: 'ultron',
      taskTitle: 'Fix checkout crash in build',
      status: 'pending',
      source: 'war_room:test-fail',
    });
    vi.mocked(askWithMemory).mockRejectedValueOnce(new Error('network down'));
    const res = await runDueAgentTasks({ maxTasks: 5 });
    expect(res.failed).toBeGreaterThanOrEqual(1);
    expect(res.processed).toBe(0);
    const rows = await listAgentTasks();
    const row = rows.find((t) => t.id === task?.id);
    expect(row?.status).toBe('failed');
    expect(row?.result).toMatch(/complete nahi hua/i);
  });
});

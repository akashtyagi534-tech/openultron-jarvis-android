import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

vi.mock('../../plugins/brain-memory', () => ({
  BrainMemory: {
    putAgentTask: vi.fn(),
    listAgentTasks: vi.fn(async () => ({ tasks: [] })),
    postAgentBoard: vi.fn(),
    listAgentBoard: vi.fn(async () => ({ entries: [] })),
  },
}));

vi.mock('../orchestrator', () => ({
  askWithMemory: vi.fn(async (p: string) => `Safe output for ${p.slice(0, 40)}`),
  askAboutImage: vi.fn(async () => 'vision summary'),
  captureScreen: vi.fn(async () => ({ image: '' })),
  readScreen: vi.fn(async () => ({ text: 'sample', pkg: 'app' })),
}));

vi.mock('../memory/brain', () => ({
  looksLikeSecret: () => false,
  remember: vi.fn(async () => ({ id: 'm1' })),
}));

vi.mock('../knowledge/rag', () => ({
  searchKnowledgeContext: vi.fn(async () => ({ context: '', sources: [] })),
}));

vi.mock('../sync/driveSync', () => ({
  getDriveAccessToken: vi.fn(async () => ''),
  syncBrainToDrive: vi.fn(async () => ({ fileId: 'f1', name: 'jarvis-brain-latest.json', syncedAt: 'now' })),
}));

import { runAutonomousGoal } from './autonomousRunner';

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

describe('safe autonomous goal runner', () => {
  it('pauses risky external actions (WhatsApp send / delete / post) under Sentinel Gate', async () => {
    const res = await runAutonomousGoal('Checklist banao aur Amit ko WhatsApp message bhej do');
    expect(res.ok).toBe(false);
    expect(res.pausedForApproval).toBeDefined();
    expect(res.summary).toContain('Sentinel Gate paused');
  });
});

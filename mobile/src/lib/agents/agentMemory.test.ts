import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
}));

vi.mock('../../plugins/brain-memory', () => ({
  BrainMemory: {
    putAgentMemory: vi.fn(),
    allAgentMemory: vi.fn(async () => ({ memories: [] })),
    searchAgentMemory: vi.fn(async () => ({ memories: [] })),
    clearAgentMemory: vi.fn(),
  },
}));

import {
  agentMemoryContext,
  clearAgentMemories,
  deriveAgentAdaptation,
  listAgentMemories,
  putAgentMemory,
  recordAgentTurn,
} from './agentMemory';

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

describe('per-agent adaptive memory isolation & evolution', () => {
  it('derives sharp technical adaptation for spidey and warm/romantic adaptation for dilruba', () => {
    const tech = deriveAgentAdaptation('spidey', 'Debug this Android APK crash in git');
    expect(tech?.kind).toBe('topic');
    expect(tech?.body).toContain('technical');

    const romance = deriveAgentAdaptation('dilruba', 'Aaj mood tired hai ek soft romantic gaana sunao');
    expect(romance?.kind).toBe('tone');
    expect(romance?.body).toContain('warm');
  });

  it('keeps spidey and dilruba agent_memory completely isolated', async () => {
    await recordAgentTurn('spidey', 'Debug Python API crash please', 'Stack trace fixed.');
    await recordAgentTurn('dilruba', 'Aaj bahut tired hoon romantic gaana bajao', 'Haan ji Boss, suniye.');

    const spideyMem = await listAgentMemories('spidey');
    const dilrubaMem = await listAgentMemories('dilruba');

    expect(spideyMem.some((r) => r.body.includes('technical'))).toBe(true);
    expect(spideyMem.some((r) => r.body.includes('affectionate'))).toBe(false);

    expect(dilrubaMem.some((r) => r.body.includes('affectionate'))).toBe(true);
    expect(dilrubaMem.some((r) => r.body.includes('technical'))).toBe(false);

    const spideyCtx = await agentMemoryContext('spidey');
    const dilrubaCtx = await agentMemoryContext('dilruba');
    expect(spideyCtx).toContain('Adaptive memory for spidey');
    expect(spideyCtx).not.toContain('dilruba');
    expect(dilrubaCtx).toContain('Adaptive memory for dilruba');
    expect(dilrubaCtx).not.toContain('Python API');

    await clearAgentMemories('spidey');
    expect(await listAgentMemories('spidey')).toHaveLength(0);
    expect((await listAgentMemories('dilruba')).length).toBeGreaterThan(0);
  });

  it('never stores OTPs or passwords in per-agent adaptive memory', async () => {
    const res = await putAgentMemory('jarvis', {
      title: 'OTP code',
      body: 'Mera OTP 482910 hai aur password abcdef',
    });
    expect(res).toBeNull();
    expect(await listAgentMemories('jarvis')).toHaveLength(0);
  });
});

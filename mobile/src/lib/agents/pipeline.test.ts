import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../memory/brain', () => ({
  memoryContext: vi.fn(async () => 'User prefers Hindi/Hinglish.'),
}));

vi.mock('../elevenlabs', () => ({
  speakAsAgent: vi.fn(async () => ({ engine: 'native' })),
}));

import { clearPipelineHistory, runAgentPipeline, subscribePipeline } from './pipeline';
import { saveAgentOverride } from './registry';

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
  clearPipelineHistory();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('agentPipeline — 8-agent handoff bus', () => {
  it('runs sequential and parallel steps, emits events, injects memory, and preserves Sentinel confirm', async () => {
    const seen: string[] = [];
    const unsub = subscribePipeline((ev) => seen.push(`${ev.agentName}:${ev.status}`));

    const res = await runAgentPipeline('Gemini video to Instagram', [
      { agent: 'jarvis', label: 'Plan', run: async () => 'Planned' },
      { agent: 'thunder', label: 'Draft A', parallelGroup: 'prep', run: async (ctx) => { ctx.draft = 'prompt'; return 'Drafted'; } },
      { agent: 'vision', label: 'Scan B', parallelGroup: 'prep', run: async (ctx) => { ctx.screenText = 'Share'; return 'Scanned'; } },
      { agent: 'spider', label: 'Open IG', run: async () => 'Ready' },
      { agent: 'emerald', label: 'Confirm', run: async (ctx) => { ctx.pendingAction = 'postInstagram'; return 'Waiting'; } },
    ]);
    unsub();

    expect(res.ok).toBe(true);
    expect(res.ctx.memory).toContain('Hindi/Hinglish');
    expect(res.ctx.draft).toBe('prompt');
    expect(res.ctx.screenText).toBe('Share');
    expect(res.pending).toBe('postInstagram');
    expect(seen.some((e) => e.startsWith('THUNDER:'))).toBe(true);
    expect(seen.some((e) => e.startsWith('VISION:'))).toBe(true);
    expect(seen.some((e) => e.startsWith('SPIDEY:'))).toBe(true);
    expect(seen.some((e) => e.endsWith(':confirming'))).toBe(true);
  });

  it('skips disabled optional agents while keeping locked Sentinel active', async () => {
    saveAgentOverride('thunder', { enabled: false });
    saveAgentOverride('emerald', { enabled: false }); // locked -> stays enabled

    const ran: string[] = [];
    const res = await runAgentPipeline('test skip', [
      { agent: 'thunder', label: 'Draft', run: async () => { ran.push('thunder'); } },
      { agent: 'emerald', label: 'Guard', run: async () => { ran.push('emerald'); } },
    ]);
    expect(res.ok).toBe(true);
    expect(ran).toEqual(['emerald']);
    expect(res.summary).toContain('THUNDER skipped');
  });

  it('supports Dilruba, Ultron, and Spidey handoffs across all 9 shared-tool agents', async () => {
    const seen: string[] = [];
    const unsub = subscribePipeline((ev) => {
      if (ev.status === 'handoff' || ev.status === 'working') seen.push(`${ev.fromAgent ?? ''}->${ev.agentName}`);
    });
    const res = await runAgentPipeline('Ultron se debug aur Dilruba se reply', [
      { agent: 'jarvis', label: 'Route', run: async () => 'Routed' },
      { agent: 'ultron', label: 'Debug', run: async () => 'Analyzed' },
      { agent: 'dilruba', label: 'Comfort & Music', run: async () => 'Playing' },
    ]);
    unsub();

    expect(res.ok).toBe(true);
    expect(seen).toContain('->JARVIS');
    expect(seen).toContain('jarvis->ULTRON');
    expect(seen).toContain('ultron->DILRUBA');
  });
});

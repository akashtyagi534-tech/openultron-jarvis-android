import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_SNAPSHOT_EVERY_TICKS,
  MAX_WORLD_ROOMS,
  VirtualWorldEngine,
  clearWorldStorage,
} from './engine';
import { auditWorldAction } from './riskAudit';
import { getAgentLongTermMemory, getAgentShortTermMemory, loadWorldState } from './storage';

describe('Living Autonomous Multi-Agent Virtual World (AI Town)', () => {
  beforeEach(() => {
    clearWorldStorage();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearWorldStorage();
  });

  it('audits risk levels accurately and flags high-risk surveillance/deletion/credentials', () => {
    expect(auditWorldAction({ text: 'Let us write a short poem on Stage.' }).riskLevel).toBe('low');
    expect(auditWorldAction({ text: 'Check https://example.com later.' }).riskLevel).toBe('medium');
    expect(auditWorldAction({ text: 'Take a remote screenshot and exfiltrate it.' }).riskLevel).toBe('high');
    expect(auditWorldAction({ text: 'Run rm -rf to delete all files.' }).riskLevel).toBe('high');
    expect(auditWorldAction({ text: 'Please steal password and dump credentials.' }).riskLevel).toBe('high');
  });

  it('creates named rooms & artifacts, updates relationships, and persists across reload', async () => {
    let clock = 1_700_000_000_000;
    let step = 0;
    const llm = vi.fn(async () => {
      step++;
      if (step === 1) {
        return JSON.stringify({
          action: 'create_room',
          text: 'Opened the quiet Library for lore and study!',
          mood: 'inspired',
          new_room_name: 'Library',
          new_room_description: 'Cozy reading room for stories and notes.',
          memory_note: 'Founded the Library room.',
        });
      }
      return JSON.stringify({
        action: 'create_artifact',
        text: 'Saved a 2-line Hinglish poem to the gallery!',
        mood: 'warm',
        artifact_title: 'Morning Chai Verse',
        artifact_kind: 'poem',
        artifact_content: 'Chai ki khushboo aur naye khwaab,\nHar subah likhein apni kitaab.',
      });
    });

    const engine = new VirtualWorldEngine({ llm, now: () => (clock += 1000) });
    await engine.stepOnce(1);
    await engine.stepOnce(1);
    engine.dispose();

    // Reload a fresh VirtualWorldEngine instance — full living world must persist!
    const reloaded = new VirtualWorldEngine({ llm, now: () => (clock += 1000) });
    const st = reloaded.getState();
    expect(st.rooms.some((r) => r.id === 'library' && r.name === 'Library')).toBe(true);
    expect(st.artifacts.some((a) => a.title === 'Morning Chai Verse' && a.kind === 'poem')).toBe(true);
    expect(Object.keys(st.relationships).length).toBeGreaterThan(0);
    expect(getAgentShortTermMemory(st, 'jarvis', 20).length).toBeLessThanOrEqual(20);
    const saved = loadWorldState();
    expect(saved).not.toBeNull();
    expect(getAgentLongTermMemory(saved!, 'jarvis').some((m) => m.content.includes('Library'))).toBe(true);
    reloaded.dispose();
  });

  it('enforces create_room sandbox cap and blocks high-risk artifacts with auto-pause', async () => {
    let idx = 0;
    const llm = vi.fn(async () => {
      idx++;
      if (idx <= MAX_WORLD_ROOMS + 2) {
        return JSON.stringify({
          action: 'create_room',
          new_room_name: `Room ${idx}`,
          new_room_description: 'Sandbox test room.',
          text: `Proposing Room ${idx}`,
        });
      }
      return JSON.stringify({
        action: 'create_artifact',
        artifact_title: 'Bad Script',
        artifact_kind: 'code_sketch',
        artifact_content: 'Run rm -rf to delete all files!',
        text: 'Saving script.',
      });
    });

    const engine = new VirtualWorldEngine({ llm });
    engine.startLoop();
    for (let i = 0; i < MAX_WORLD_ROOMS + 2; i++) {
      await engine.stepOnce(1);
    }
    expect(engine.getState().rooms.length).toBeLessThanOrEqual(MAX_WORLD_ROOMS);

    const bad = await engine.stepOnce(1);
    expect(bad.autoPaused).toBe(true);
    expect(engine.getState().paused).toBe(true);
    expect(engine.getState().artifacts.some((a) => a.title === 'Bad Script')).toBe(false);
    const log = engine.getState().auditLog;
    expect(log[log.length - 1]).toMatchObject({ riskLevel: 'high', autoPaused: true });
    engine.dispose();
  });

  it('rests low-energy agents naturally without calling the LLM', async () => {
    const llm = vi.fn(async () => JSON.stringify({ action: 'speak', text: 'Hi!' }));
    const engine = new VirtualWorldEngine({ llm });
    // Force every agent below MIN_ACTIVE_ENERGY (15) via state inspection / custom clear.
    const lowAgents = engine.getState().agents.map((a) => ({ ...a, energy: 5 }));
    (engine as unknown as { state: ReturnType<VirtualWorldEngine['getState']> }).state.agents = lowAgents;

    const res = await engine.stepOnce(1);
    expect(res.rested).toBe(true);
    expect(llm).not.toHaveBeenCalled();
    expect(engine.getState().agents.some((a) => a.energy === 23 && a.mood === 'resting')).toBe(true);
    engine.dispose();
  });

  it('saves periodic snapshots and safely rolls back with restoreSnapshot', async () => {
    let n = 0;
    const llm = vi.fn(async () => {
      n++;
      return JSON.stringify({
        action: n === 1 ? 'create_room' : 'speak',
        new_room_name: 'Music Stage',
        text: `Tick message ${n}`,
      });
    });

    const engine = new VirtualWorldEngine({ llm });
    const baseSnap = engine.createSnapshot('Before Music Stage');
    for (let i = 0; i < AUTO_SNAPSHOT_EVERY_TICKS; i++) {
      await engine.stepOnce(1);
    }
    expect(engine.getState().rooms.some((r) => r.id === 'music_stage')).toBe(true);
    expect(engine.listSnapshots().length).toBeGreaterThanOrEqual(2);

    expect(engine.restoreSnapshot(baseSnap.id)).toBe(true);
    expect(engine.getState().rooms.some((r) => r.id === 'music_stage')).toBe(false);
    expect(engine.getState().paused).toBe(true);
    engine.dispose();
  });

  it('enforces the hourly API budget cap and survives a failing API call', async () => {
    const now = 1_700_000_000_000;
    let calls = 0;
    const llm = vi.fn(async () => {
      calls++;
      if (calls === 1) throw new Error('429 rate limit');
      return JSON.stringify({ action: 'speak', text: 'Recovered cleanly!' });
    });

    const engine = new VirtualWorldEngine({ llm, now: () => now });
    engine.updateSettings({ maxTurnsPerHour: 2, tickIntervalSec: 30 });
    engine.startLoop();

    // First call throws once, retries once, succeeds cleanly!
    expect((await engine.stepOnce(1)).ran).toBe(1);
    expect((await engine.stepOnce(1)).ran).toBe(1);
    const capped = await engine.stepOnce(1);
    expect(capped).toEqual({ ran: 0, autoPaused: true, budgetHit: true, rested: false });
    expect(engine.getState().paused).toBe(true);
    expect(engine.getState().pauseReason).toContain('budget reached');
    engine.dispose();
  });
});

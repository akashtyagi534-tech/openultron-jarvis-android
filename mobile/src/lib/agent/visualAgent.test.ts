import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../memory/brain', () => ({
  recall: vi.fn(async () => []),
  remember: vi.fn(async () => ({ id: 'm-1', kind: 'checklist', title: 'm', body: '{}', tags: 'visual_macro', created: 1, updated: 1 })),
}));

import { recall, remember } from '../memory/brain';
import {
  frameFingerprint,
  isRiskyVisualScreen,
  parseVisualAction,
  runVisualAgentLoop,
  stopVisualAgent,
} from './visualAgent';

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  stopVisualAgent();
});

describe('Pro Autonomous Visual App & Game Agent', () => {
  it('parses relative and pixel Vision actions and flags sensitive screens', () => {
    expect(parseVisualAction('{"action":"tap","x":0.5,"y":0.5,"label":"Play"}', 1000, 2000)).toEqual({
      action: 'tap',
      x: 500,
      y: 1000,
      label: 'Play',
    });
    expect(isRiskyVisualScreen('Enter UPI PIN to pay now')).toBe(true);
    expect(isRiskyVisualScreen('Enter OTP 482910')).toBe(true);
    expect(isRiskyVisualScreen('Play Level 3')).toBe(false);
  });

  it('halts immediately when Sentinel detects OTP/PIN/payment screen', async () => {
    const res = await runVisualAgentLoop(
      { app: 'mygame', goal: 'play game', useMacros: false, throttleMs: 450 },
      {
        signature: async () => ({ pkg: 'com.game', sig: 's1', text: 'Proceed to pay via UPI PIN' }),
        capture: async () => ({ image: 'img1', width: 1000, height: 2000 }),
        setOverlayActive: async () => undefined,
        waitMs: async () => undefined,
      },
    );
    expect(res.pausedForSafety).toBe(true);
    expect(res.ok).toBe(false);
  });

  it('breaks stuck loops after 3 identical screens and asks Boss', async () => {
    let n = 0;
    const res = await runVisualAgentLoop(
      { app: 'mygame', goal: 'play game', useMacros: false, maxSteps: 8, throttleMs: 450 },
      {
        signature: async () => ({ pkg: 'com.game', sig: 'SAME', text: 'Start' }),
        capture: async () => ({ image: 'IDENTICAL_FRAME', width: 1000, height: 2000 }),
        planNext: async () => {
          n++;
          return { action: 'tap', x: 500, y: 1000, label: 'Start' };
        },
        tapText: async () => undefined,
        tapCoords: async () => undefined,
        setOverlayActive: async () => undefined,
        waitMs: async () => undefined,
      },
    );
    expect(res.stuck).toBe(true);
    expect(res.summary).toContain('3 baar');
    expect(n).toBeLessThanOrEqual(2);
  });

  it('retries failed tap with coordinate fallback, finishes, and records a SQLite macro', async () => {
    let stepIdx = 0;
    const tapCoords = vi.fn(async () => undefined);
    const tapText = vi.fn(async () => {
      throw new Error('node missing');
    });
    const res = await runVisualAgentLoop(
      { app: 'ludo', goal: 'play match', maxSteps: 4, throttleMs: 450 },
      {
        signature: async () => ({ pkg: 'com.ludo', sig: `s${stepIdx}`, text: 'Play' }),
        capture: async () => ({ image: `frame-${stepIdx}`, width: 1000, height: 2000 }),
        planNext: async () => {
          stepIdx++;
          if (stepIdx === 1) return { action: 'tap', x: 500, y: 1200, label: 'Play' };
          return { action: 'done', summary: 'Match started!' };
        },
        tapText,
        tapCoords,
        setOverlayActive: async () => undefined,
        waitMs: async () => undefined,
      },
    );
    expect(res.ok).toBe(true);
    expect(tapText).toHaveBeenCalledWith('Play');
    expect(tapCoords).toHaveBeenCalledWith(500, 1200);
    expect(remember).toHaveBeenCalledWith(expect.objectContaining({ kind: 'checklist', tags: expect.arrayContaining(['visual_macro']) }));
  });

  it('replays a learned SQLite macro without calling Vision planNext', async () => {
    vi.mocked(recall).mockResolvedValueOnce([
      {
        id: 'macro-ludo-play',
        kind: 'checklist',
        title: 'Macro: ludo · play',
        body: JSON.stringify({
          id: 'macro-ludo-play',
          app: 'ludo',
          goal: 'play',
          steps: [{ action: 'tap', x: 500, y: 1200, label: 'Play' }],
          successCount: 2,
          updated: Date.now(),
        }),
        tags: 'visual_macro,ludo',
        created: 1,
        updated: 2,
      },
    ]);
    let frame = 0;
    const planNext = vi.fn();
    const res = await runVisualAgentLoop(
      { app: 'ludo', goal: 'play', useMacros: true, throttleMs: 450 },
      {
        signature: async () => ({ pkg: 'com.ludo', sig: `s${frame}`, text: 'Play' }),
        capture: async () => ({ image: `f${frame++}`, width: 1000, height: 2000 }),
        planNext,
        tapText: async () => undefined,
        setOverlayActive: async () => undefined,
        waitMs: async () => undefined,
      },
    );
    expect(res.ok).toBe(true);
    expect(res.replayedMacro).toBe(true);
    expect(planNext).not.toHaveBeenCalled();
    expect(frameFingerprint('abc', 's1')).not.toBe(frameFingerprint('def', 's2'));
  });
});

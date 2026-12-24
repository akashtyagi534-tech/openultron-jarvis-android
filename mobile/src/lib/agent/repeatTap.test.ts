import { describe, expect, it, vi } from 'vitest';
import {
  MAX_REPEAT_DURATION_MS,
  MAX_REPEAT_TAPS,
  MAX_UNCHANGED_TAPS,
  MIN_REPEAT_INTERVAL_MS,
  buildRepeatTapPlan,
  formatRepeatTapPlan,
  parseRepeatTapPhrase,
  runRepeatTapAutomation,
  stopRepeatTapAutomation,
} from './repeatTap';

describe('repeatTap — Domain 2 bounded click automation', () => {
  it('parses Coin Master spins and trigger parameters', () => {
    const parsed = parseRepeatTapPhrase('Coin Master me 50 spins karo har 1 second');
    expect(parsed).toMatchObject({
      action: 'start',
      app: 'Coin Master',
      targetText: 'Spin',
      count: 50,
      intervalMs: 1000,
    });
  });

  it('parses explicit tap target, count and interval and recognizes stop', () => {
    const parsed = parseRepeatTapPhrase('auto tap "Play" 12 times every 500ms');
    expect(parsed).toMatchObject({ action: 'start', targetText: 'Play', count: 12, intervalMs: 500 });
    expect(parseRepeatTapPhrase('auto tap band karo')).toEqual({ action: 'stop' });
    expect(parseRepeatTapPhrase('kal market jana hai')).toBeNull();
  });

  it('clamps trigger parameters into hard safety bounds with ToS notice', () => {
    const plan = buildRepeatTapPlan({ action: 'start', app: 'Coin Master', targetText: 'Spin', count: 99_999, intervalMs: 10 });
    expect(plan.count).toBe(MAX_REPEAT_TAPS);
    expect(plan.intervalMs).toBe(MIN_REPEAT_INTERVAL_MS);
    expect(plan.maxDurationMs).toBeLessThanOrEqual(MAX_REPEAT_DURATION_MS);
    expect(plan.tosNotice).toMatch(/ToS\/policy warning/i);
    expect(formatRepeatTapPlan(plan)).toContain(`hard cap ${MAX_REPEAT_TAPS}`);
  });

  it('runs a bounded sequence and reports completed taps', async () => {
    let sig = 0;
    const tapCenter = vi.fn(async () => undefined);
    const res = await runRepeatTapAutomation(
      { count: 3, intervalMs: 250, maxDurationMs: 5000, label: 'test', tosNotice: '' },
      {
        tapCenter,
        waitMs: async () => undefined,
        getScreen: async () => ({ text: 'game', sig: `sig-${sig++}` }),
      },
    );
    expect(res).toMatchObject({ ok: true, stopped: false, taps: 3, planned: 3, reason: 'completed' });
    expect(tapCenter).toHaveBeenCalledTimes(3);
  });

  it('stops immediately on risky screens (OTP/PIN/payment)', async () => {
    const tapCenter = vi.fn(async () => undefined);
    const res = await runRepeatTapAutomation(
      { count: 10, intervalMs: 250, maxDurationMs: 5000, label: 'test', tosNotice: '' },
      {
        tapCenter,
        waitMs: async () => undefined,
        getScreen: async () => ({ text: 'Enter UPI PIN to pay', sig: 'pay' }),
      },
    );
    expect(res.reason).toBe('risky_screen');
    expect(res.ok).toBe(false);
    expect(tapCenter).not.toHaveBeenCalled();
  });

  it('stops when the screen never changes', async () => {
    const tapCenter = vi.fn(async () => undefined);
    const res = await runRepeatTapAutomation(
      { count: 40, intervalMs: 250, maxDurationMs: 5000, label: 'test', tosNotice: '' },
      {
        tapCenter,
        waitMs: async () => undefined,
        getScreen: async () => ({ text: 'stuck', sig: 'same' }),
      },
    );
    expect(res.reason).toBe('unchanged_screen');
    // First tap establishes the baseline signature, then MAX_UNCHANGED_TAPS unchanged taps stop it.
    expect(res.taps).toBe(MAX_UNCHANGED_TAPS + 1);
  });

  it('honors external stop signal and missing-app errors', async () => {
    stopRepeatTapAutomation();
    const stopRes = await runRepeatTapAutomation(
      { count: 5, intervalMs: 250, maxDurationMs: 5000, label: 'test', tosNotice: '' },
      { shouldStop: () => true, tapCenter: vi.fn(async () => undefined), waitMs: async () => undefined },
    );
    expect(stopRes.reason).toBe('stopped');
    expect(stopRes.taps).toBe(0);

    const missing = await runRepeatTapAutomation(
      { app: 'Coin Master', count: 5, intervalMs: 250, maxDurationMs: 5000, label: 'test', tosNotice: '' },
      {
        openAppByName: async () => {
          throw new Error('Installed app nahi mila: Coin Master');
        },
      },
    );
    expect(missing.reason).toBe('app_not_found');
    expect(missing.taps).toBe(0);
  });
});

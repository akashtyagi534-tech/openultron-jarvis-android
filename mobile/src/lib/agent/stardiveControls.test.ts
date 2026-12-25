import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_RECENT_TAPS,
  StreamingActionBuffer,
  cancelRiskyCountdown,
  clearRecentTaps,
  getRecentTaps,
  groupConsecutiveTaps,
  isSnapshotStale,
  isStaticKeypadLayout,
  matchEarlyStartSafeOpen,
  matchInstantVoiceCommand,
  parseStreamingActionLine,
  recordRecentTap,
  runRiskyCountdown,
  shouldStopNearbyUnchangedTaps,
} from './stardiveControls';

beforeEach(() => {
  clearRecentTaps();
  cancelRiskyCountdown();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('stardiveControls — Android UX & safety adaptations', () => {
  it('matches instant zero-LLM navigation commands and interrupts', () => {
    expect(matchInstantVoiceCommand('stop')).toBe('stop');
    expect(matchInstantVoiceCommand('Hey Jarvis, ruko!')).toBe('stop');
    expect(matchInstantVoiceCommand('home')).toBe('home');
    expect(matchInstantVoiceCommand('back')).toBe('back');
    expect(matchInstantVoiceCommand('scroll down')).toBe('scroll_down');
    expect(matchInstantVoiceCommand('scroll up')).toBe('scroll_up');
    expect(matchInstantVoiceCommand('next reel')).toBe('scroll_down');
    expect(matchInstantVoiceCommand('reel scroll')).toBe('scroll_down');
    expect(matchInstantVoiceCommand('aage badhao')).toBe('scroll_down');
    expect(matchInstantVoiceCommand('upar scroll')).toBe('scroll_up');
    expect(matchInstantVoiceCommand('piche')).toBe('scroll_up');
    expect(matchInstantVoiceCommand('previous reel')).toBe('scroll_up');
    expect(matchInstantVoiceCommand('back jao')).toBe('back');
    expect(matchInstantVoiceCommand('go back')).toBe('back');
    expect(matchInstantVoiceCommand('home jao')).toBe('home');
    expect(matchInstantVoiceCommand('search karo Virat Kohli')).toBeNull();
    expect(matchInstantVoiceCommand('type karo hello')).toBeNull();
    expect(matchInstantVoiceCommand('Instagram open karke neeche scroll karo')).toBeNull();
  });

  it('allows early-start ONLY for safe app opens and holds typing/risky partials', () => {
    expect(matchEarlyStartSafeOpen('open "Maps"')).toEqual({ app: 'maps' });
    expect(matchEarlyStartSafeOpen('open "Instagram"')).toEqual({ app: 'instagram' });
    expect(matchEarlyStartSafeOpen('YouTube kholo')).toEqual({ app: 'youtube' });
    // Hold multi-step, typing, and risky commands until full utterance completes.
    expect(matchEarlyStartSafeOpen('open Instagram and type hello')).toBeNull();
    expect(matchEarlyStartSafeOpen('open WhatsApp aur message bhejo')).toBeNull();
    expect(matchEarlyStartSafeOpen('send payment')).toBeNull();
    expect(matchEarlyStartSafeOpen('type password')).toBeNull();
  });

  it('parses streaming plain action lines incrementally', () => {
    expect(parseStreamingActionLine('tap 14')).toEqual({ kind: 'tap', target: '14' });
    expect(parseStreamingActionLine('tap 0.5,0.5', 1000, 2000)).toEqual({ kind: 'tap', x: 500, y: 1000 });
    expect(parseStreamingActionLine('type "hello world"')).toEqual({ kind: 'type', text: 'hello world' });
    expect(parseStreamingActionLine('open "Instagram"')).toEqual({ kind: 'open', app: 'Instagram' });
    expect(parseStreamingActionLine('scroll down')).toEqual({ kind: 'scroll', direction: 'down' });

    const buf = new StreamingActionBuffer(1000, 2000);
    expect(buf.push('tap "Play"\ntyp')).toEqual([{ kind: 'tap', target: 'Play' }]);
    expect(buf.push('e "hi"\nscroll up')).toEqual([{ kind: 'type', text: 'hi' }]);
    expect(buf.flush()).toEqual([{ kind: 'scroll', direction: 'up' }]);
  });

  it('groups consecutive taps on static keypads, detects >=2s stale snapshots, and blocks 3rd nearby unchanged tap', () => {
    expect(isStaticKeypadLayout('1 2 3 4 5 6 7 8 9 0 + - =', 'com.google.android.calculator')).toBe(true);
    expect(isStaticKeypadLayout('Home Feed Reels Profile', 'com.instagram.android')).toBe(false);

    const steps = [
      { action: 'tap' as const, x: 10, y: 20, label: '1' },
      { action: 'tap' as const, x: 40, y: 20, label: '2' },
      { action: 'swipe' as const, x: 10, y: 20, x2: 10, y2: 100 },
      { action: 'tap' as const, x: 10, y: 20, label: '3' },
    ];
    expect(groupConsecutiveTaps(steps, true).map((g) => g.length)).toEqual([2, 1, 1]);
    expect(groupConsecutiveTaps(steps, false).map((g) => g.length)).toEqual([1, 1, 1, 1]);

    expect(isSnapshotStale(1000, 2999)).toBe(false);
    expect(isSnapshotStale(1000, 3000)).toBe(true);

    const history = [
      { x: 500, y: 1000, sig: 'SAME' },
      { x: 510, y: 1008, sig: 'SAME' },
    ];
    expect(shouldStopNearbyUnchangedTaps(history, { x: 505, y: 1004, sig: 'SAME' }, false)).toBe(true);
    expect(shouldStopNearbyUnchangedTaps(history, { x: 505, y: 1004, sig: 'SAME' }, true)).toBe(false);
    expect(shouldStopNearbyUnchangedTaps(history, { x: 700, y: 1004, sig: 'SAME' }, false)).toBe(false);
  });

  it('supports a cancellable 3-second risky-action countdown', async () => {
    vi.useFakeTimers();
    const donePromise = runRiskyCountdown('Send WhatsApp', { durationMs: 3000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(cancelRiskyCountdown()).toBe(true);
    expect(await donePromise).toBe(false);

    const completePromise = runRiskyCountdown('Post Reel', { durationMs: 3000 });
    await vi.advanceTimersByTimeAsync(3100);
    expect(await completePromise).toBe(true);
  });

  it('keeps at most 20 newest-first recent tap entries and clears cleanly', () => {
    for (let i = 1; i <= 25; i++) {
      recordRecentTap({ target: `btn-${i}`, x: i * 10, y: i * 20, screenAgeMs: i * 100, outcome: 'changed' });
    }
    const rows = getRecentTaps();
    expect(rows).toHaveLength(MAX_RECENT_TAPS);
    expect(rows[0].target).toBe('btn-25');
    expect(rows[19].target).toBe('btn-6');
    clearRecentTaps();
    expect(getRecentTaps()).toEqual([]);
  });
});

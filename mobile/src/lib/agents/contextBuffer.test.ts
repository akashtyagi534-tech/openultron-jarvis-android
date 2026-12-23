import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: { screenText: vi.fn(async () => ({ pkg: 'com.whatsapp', text: '' })) },
}));

import {
  CONTEXT_WINDOW_TURNS,
  clearContextTurns,
  formatContextWindow,
  getRecentContextTurns,
  pushContextTurn,
} from './contextBuffer';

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
  clearContextTurns();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('short-term rolling 13-turn context buffer', () => {
  it('caps history to last 13 turns and formats recent references cleanly', async () => {
    expect(CONTEXT_WINDOW_TURNS).toBe(13);
    for (let i = 1; i <= 16; i++) {
      pushContextTurn('user', `turn ${i}`);
    }
    const turns = getRecentContextTurns();
    expect(turns).toHaveLength(13);
    expect(turns[0].text).toBe('turn 4');
    expect(turns[12].text).toBe('turn 16');

    const formatted = await formatContextWindow(1400);
    expect(formatted).toContain('turn 16');
    expect(formatted).toContain('turn 4');
    expect(formatted).not.toContain('turn 3\n');
    expect(formatted).not.toContain('- Boss: turn 3');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: { screenText: vi.fn(async () => ({ pkg: 'com.whatsapp', text: '' })) },
}));

import { clearContextTurns, formatContextWindow, getRecentContextTurns, pushContextTurn } from './contextBuffer';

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

describe('short-term rolling 10-turn context buffer', () => {
  it('caps history to last 10 turns and formats recent references cleanly', async () => {
    for (let i = 1; i <= 14; i++) {
      pushContextTurn('user', `turn ${i}`);
    }
    const turns = getRecentContextTurns();
    expect(turns).toHaveLength(10);
    expect(turns[0].text).toBe('turn 5');
    expect(turns[9].text).toBe('turn 14');

    const formatted = await formatContextWindow(800);
    expect(formatted).toContain('turn 14');
    expect(formatted).not.toContain('turn 4');
  });
});

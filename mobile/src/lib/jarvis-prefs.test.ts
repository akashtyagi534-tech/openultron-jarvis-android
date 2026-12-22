import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EXTENDED_PREFS, loadExtendedPrefs, saveExtendedPrefs } from './jarvis-prefs';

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

beforeEach(() => vi.stubGlobal('localStorage', new MemoryStorage()));
afterEach(() => vi.unstubAllGlobals());

describe('extended Jarvis prefs (Dual Brain, Owner, Shake, Morning)', () => {
  it('defaults to Cloud mode, Boss owner title, medium shake sensitivity', () => {
    expect(loadExtendedPrefs()).toEqual(DEFAULT_EXTENDED_PREFS);
  });

  it('persists Privacy Mode endpoint, owner title, and shake sensitivity safely', () => {
    const saved = saveExtendedPrefs({
      brainMode: 'privacy',
      localEndpoint: 'http://127.0.0.1:8080/',
      localModel: 'llama3.2:3b',
      ownerTitle: '  Akash Boss  ',
      shakeEnabled: true,
      shakeSensitivity: 'high',
    });
    expect(saved.brainMode).toBe('privacy');
    expect(saved.localEndpoint).toBe('http://127.0.0.1:8080');
    expect(saved.ownerTitle).toBe('Akash Boss');
    expect(saved.shakeEnabled).toBe(true);
    expect(saved.shakeSensitivity).toBe('high');

    // Invalid URL falls back safely.
    expect(saveExtendedPrefs({ localEndpoint: 'not-a-url' }).localEndpoint).toBe(DEFAULT_EXTENDED_PREFS.localEndpoint);
  });
});

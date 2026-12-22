import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SKILLS, isSkillEnabled, loadSkills, setSkillEnabled } from './registry';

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

describe('skills registry', () => {
  it('exposes all 10 required Jarvis skills enabled by default', () => {
    const ids = DEFAULT_SKILLS.map((s) => s.id);
    for (const id of [
      'torch',
      'shake_to_wake',
      'reminder',
      'open_app',
      'quick_note',
      'morning_briefing',
      'daily_reel_post',
      'gemini_fallback',
      'self_upgrade',
      'hinglish_chat',
    ]) {
      expect(ids).toContain(id);
    }
    expect(loadSkills().every((s) => s.enabled)).toBe(true);
  });

  it('toggles individual skills cleanly without affecting others', () => {
    setSkillEnabled('torch', false);
    expect(isSkillEnabled('torch')).toBe(false);
    expect(isSkillEnabled('morning_briefing')).toBe(true);
  });
});

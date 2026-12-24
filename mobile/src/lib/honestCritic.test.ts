import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HONEST_CRITIC_DIRECTIVE,
  assistantIdentityPrompt,
  honestCriticDirective,
} from './identity';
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

describe('Honest Critic / No-Yes-Man mode', () => {
  it('defaults ON and injects the anti-sycophancy directive into the central prompt', () => {
    expect(DEFAULT_EXTENDED_PREFS.honestCritic).toBe(true);
    expect(loadExtendedPrefs().honestCritic).toBe(true);
    expect(honestCriticDirective()).toBe(HONEST_CRITIC_DIRECTIVE);

    const prompt = assistantIdentityPrompt('Jarvis');
    expect(prompt).toContain(HONEST_CRITIC_DIRECTIVE);
    expect(prompt).toContain('Honest Critic / No-Yes-Man');
    expect(prompt).toContain('Sahi baat hai boss');
    expect(prompt).toContain('Great idea!');
    expect(prompt).toContain("You're absolutely right");
    expect(prompt).toContain('Bolo Boss');
    expect(prompt).toContain('reasons and concrete trade-offs');
    expect(prompt).toMatch(/Hindi, Hinglish, and English/);
  });

  it('can be turned OFF and removes the directive from the system prompt', () => {
    const saved = saveExtendedPrefs({ honestCritic: false });
    expect(saved.honestCritic).toBe(false);
    expect(loadExtendedPrefs().honestCritic).toBe(false);
    expect(honestCriticDirective()).toBe('');
    expect(honestCriticDirective(false)).toBe('');

    const prompt = assistantIdentityPrompt('Jarvis');
    expect(prompt).not.toContain(HONEST_CRITIC_DIRECTIVE);
    expect(prompt).not.toContain('Honest Critic / No-Yes-Man');
    // Identity + safety rules remain intact.
    expect(prompt).toContain('You are Jarvis');
    expect(prompt).toContain('NOT Nemotron');
  });

  it('turns back ON explicitly and survives malformed stored values', () => {
    saveExtendedPrefs({ honestCritic: false });
    expect(saveExtendedPrefs({ honestCritic: true }).honestCritic).toBe(true);
    expect(assistantIdentityPrompt('Jarvis')).toContain(HONEST_CRITIC_DIRECTIVE);

    localStorage.setItem('jarvis.extended.prefs', JSON.stringify({ honestCritic: 'nope' }));
    expect(loadExtendedPrefs().honestCritic).toBe(true);
  });
});

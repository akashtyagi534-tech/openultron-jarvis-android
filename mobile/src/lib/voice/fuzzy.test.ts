import { describe, expect, it } from 'vitest';
import {
  APP_AUTO_OPEN_SCORE,
  fuzzyAppMatch,
  levenshtein,
  matchesWakeToken,
  normalizePhrase,
  sanitizeAssistantName,
  similarity,
  splitWake,
  wakeAliases,
} from './fuzzy';

describe('assistant name and wake aliases', () => {
  it('sanitizes names and falls back to Jarvis', () => {
    expect(sanitizeAssistantName('  Friday  ')).toBe('Friday');
    expect(sanitizeAssistantName('')).toBe('Jarvis');
    expect(sanitizeAssistantName(null)).toBe('Jarvis');
    expect(sanitizeAssistantName('<b>Ultron</b>')).toBe('bUltron/b');
    expect(sanitizeAssistantName('x'.repeat(40)).length).toBe(24);
  });

  it('accepts classic Jarvis / Ultron speech-to-text mishearings', () => {
    for (const heard of ['jarvis', 'jarvish', 'jarves', 'jar', 'jara', 'ultron', 'altron', 'altol', 'alltron', 'ऑल्ट्रॉन', 'जार्विस', 'जार्विश', 'जारा']) {
      expect(matchesWakeToken(heard, 'Jarvis'), heard).toBe(true);
    }
    expect(matchesWakeToken('hello', 'Jarvis')).toBe(false);
    expect(wakeAliases('Jarvis')).toContain('altol');
    expect(wakeAliases('Jarvis')).toContain('jarves');
  });

  it('uses fuzzy matching for custom names', () => {
    expect(matchesWakeToken('fryday', 'Friday')).toBe(true);
    expect(matchesWakeToken('friday', 'Friday')).toBe(true);
    expect(matchesWakeToken('monday', 'Friday')).toBe(false);
    expect(matchesWakeToken('hi', 'Jarvis')).toBe(false);
  });

  it('splits leading wake words with fillers, punctuation and Devanagari', () => {
    expect(splitWake('hey Jarvis, open YouTube', 'Jarvis')).toEqual({ matched: true, command: 'open YouTube' });
    expect(splitWake('jara YouTube kholo', 'Jarvis')).toEqual({ matched: true, command: 'YouTube kholo' });
    expect(splitWake('jarves kya time hai', 'Jarvis')).toEqual({ matched: true, command: 'kya time hai' });
    expect(splitWake('jar open WhatsApp', 'Jarvis')).toEqual({ matched: true, command: 'open WhatsApp' });
    expect(splitWake('Friday kya time hai', 'Friday')).toEqual({ matched: true, command: 'kya time hai' });
    expect(splitWake('जार्विस स्क्रीन पर क्या है')).toEqual({ matched: true, command: 'स्क्रीन पर क्या है' });
    expect(splitWake('YouTube kholo', 'Jarvis')).toEqual({ matched: false, command: 'YouTube kholo' });
    expect(splitWake('hey', 'Jarvis')).toEqual({ matched: false, command: 'hey' });
  });
});

describe('normalization helpers', () => {
  it('normalizes phrases and computes similarity', () => {
    expect(normalizePhrase('  Hey,  Jarvis!! ')).toBe('hey jarvis');
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(similarity('Jarvis', 'jarvis')).toBe(1);
    expect(similarity('friday', 'fryday')).toBeGreaterThan(0.8);
    expect(similarity('', '')).toBe(1);
  });
});

describe('fuzzy app matching', () => {
  it('matches common misspellings above the auto-open threshold', () => {
    for (const [heard, app] of [
      ['yotube', 'youtube'],
      ['watsapp', 'whatsapp'],
      ['whatsap', 'whatsapp'],
      ['chat gpt', 'chatgpt'],
      ['instgram', 'instagram'],
    ] as const) {
      const m = fuzzyAppMatch(heard);
      expect(m?.app, heard).toBe(app);
      expect(m?.score ?? 0).toBeGreaterThanOrEqual(APP_AUTO_OPEN_SCORE);
    }
  });

  it('returns null for unrelated or empty names', () => {
    expect(fuzzyAppMatch('')).toBeNull();
    expect(fuzzyAppMatch('calculator')).toBeNull();
  });
});

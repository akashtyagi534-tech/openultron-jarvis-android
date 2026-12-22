import { describe, expect, it } from 'vitest';
import { THEMES, THEME_IDS, getTheme, isThemeId, matchThemeSpeech, themeVoiceLine } from './themes';

describe('themes', () => {
  it('ships eight valid themes with unique ids and colours', () => {
    expect(THEMES).toHaveLength(8);
    expect(new Set(THEME_IDS).size).toBe(8);
    for (const t of THEMES) {
      expect(isThemeId(t.id)).toBe(true);
      expect(t.accent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.accent2).toMatch(/^#[0-9a-f]{6}$/i);
      expect(t.voiceLine).toContain('{name}');
    }
  });

  it('falls back to Jarvis for unknown stored theme ids', () => {
    expect(getTheme('spider').id).toBe('spider');
    expect(getTheme('nope').id).toBe('jarvis');
    expect(getTheme(undefined).id).toBe('jarvis');
    expect(isThemeId('nope')).toBe(false);
  });

  it('templates the voice preview with the assistant name', () => {
    expect(themeVoiceLine(getTheme('jarvis'), 'Friday')).toContain('Friday');
    expect(themeVoiceLine(getTheme('doom'), 'Ultron')).toContain('Ultron');
  });

  it('matches theme commands by voice', () => {
    expect(matchThemeSpeech('Spider Mode')?.id).toBe('spider');
    expect(matchThemeSpeech('activate Doom Mode')?.id).toBe('doom');
    expect(matchThemeSpeech('Thunder Mode')?.id).toBe('thunder');
    expect(matchThemeSpeech('jarvis mode')?.id).toBe('jarvis');
    expect(matchThemeSpeech('Jarvis Mode karo')?.id).toBe('jarvis');
    expect(matchThemeSpeech('arc reactor')?.id).toBe('jarvis');
    expect(matchThemeSpeech('switch to neon blue')?.id).toBe('neon');
    expect(matchThemeSpeech('purple theme lagao')?.id).toBe('violet');
    expect(matchThemeSpeech('play thunder song')).toBeNull();
    expect(matchThemeSpeech('kya haal hai')).toBeNull();
  });
});

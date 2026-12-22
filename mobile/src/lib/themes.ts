/**
 * Eight HUD / voice modes. Four reference personas (Arc Reactor, Spider web,
 * Thunder lightning, Doom hex grid) and four clean accent presets.
 *
 * Pure metadata: the UI reads the colours to set CSS variables, the command
 * parser reads the aliases so "Spider Mode" switches the HUD by voice, and the
 * dashboard cards use `voiceLine` for HEAR VOICE previews.
 */
import { normalizePhrase } from './voice/fuzzy';

export type ThemeId =
  | 'jarvis'
  | 'spider'
  | 'thunder'
  | 'doom'
  | 'ultron'
  | 'neon'
  | 'violet'
  | 'emerald';

export type ThemeEffect = 'reactor' | 'web' | 'lightning' | 'hex' | 'clean';

export type Theme = {
  id: ThemeId;
  /** Display name on the theme card and HUD. */
  name: string;
  tagline: string;
  accent: string;
  accent2: string;
  bg: string;
  bg2: string;
  effect: ThemeEffect;
  /** Spoken aliases that activate this mode. */
  aliases: string[];
  /** Default spoken preview (replace {name} with the assistant's name). */
  voiceLine: string;
  /** Hindi preview line for the second half of HEAR VOICE where useful. */
  voiceLineHi?: string;
};

export const THEMES: Theme[] = [
  {
    id: 'jarvis',
    name: 'Jarvis',
    tagline: 'Cyan Arc Reactor',
    accent: '#22e6ff',
    accent2: '#9af8ff',
    bg: '#020b12',
    bg2: '#041a26',
    effect: 'reactor',
    aliases: ['jarvis', 'jarvis mode', 'jarvis theme', 'arc reactor', 'arc reactor mode', 'cyan reactor', 'default mode', 'default theme'],
    voiceLine: 'Hello, I am {name}. Jarvis mode — Arc Reactor online.',
  },
  {
    id: 'spider',
    name: 'Spider Mode',
    tagline: 'Neon Red / Cyan Web HUD',
    accent: '#ff2d55',
    accent2: '#22e6ff',
    bg: '#0c0207',
    bg2: '#1c0510',
    effect: 'web',
    aliases: ['spider', 'spider mode', 'spider theme', 'spiderman mode', 'spider man mode', 'makkad mode', 'jaala mode'],
    voiceLine: 'Spider Mode active. Web HUD online — main {name} hoon.',
    voiceLineHi: 'स्पाइडर मोड चालू है। जाल तैयार है।',
  },
  {
    id: 'thunder',
    name: 'Thunder',
    tagline: 'Gold Lightning Ring',
    accent: '#ffc531',
    accent2: '#fff2a8',
    bg: '#0c0800',
    bg2: '#1b1200',
    effect: 'lightning',
    aliases: ['thunder', 'thunder mode', 'thunder theme', 'lightning mode', 'lightning theme', 'bijli mode'],
    voiceLine: 'Thunder Mode active. Gold lightning ring charged — {name} online.',
    voiceLineHi: 'थंडर मोड चालू है। बिजली की रिंग तैयार है।',
  },
  {
    id: 'doom',
    name: 'Doom Mode',
    tagline: 'Green Hex Grid',
    accent: '#4dff7a',
    accent2: '#b6ffcc',
    bg: '#020b05',
    bg2: '#05190c',
    effect: 'hex',
    aliases: ['doom', 'doom mode', 'doom theme', 'doctor doom mode', 'hex mode', 'hex grid mode'],
    voiceLine: 'Doom Mode active. Green hex grid engaged — {name} at your command.',
    voiceLineHi: 'डूम मोड चालू है। हरा हेक्स ग्रिड तैयार है।',
  },
  {
    id: 'ultron',
    name: 'Ultron Red',
    tagline: 'Clean crimson accent',
    accent: '#ff3b30',
    accent2: '#ff9a5a',
    bg: '#080202',
    bg2: '#160404',
    effect: 'clean',
    aliases: ['ultron red', 'ultron mode', 'ultron theme', 'red mode', 'red theme', 'crimson mode', 'crimson theme'],
    voiceLine: '{name} online. Ultron Red active.',
  },
  {
    id: 'neon',
    name: 'Neon Blue',
    tagline: 'Clean electric blue accent',
    accent: '#2f9bff',
    accent2: '#8fd0ff',
    bg: '#020610',
    bg2: '#041021',
    effect: 'clean',
    aliases: ['neon blue', 'neon mode', 'neon theme', 'blue mode', 'blue theme'],
    voiceLine: '{name} online. Neon Blue active.',
  },
  {
    id: 'violet',
    name: 'Violet',
    tagline: 'Clean violet accent',
    accent: '#b388ff',
    accent2: '#e0ccff',
    bg: '#070310',
    bg2: '#100722',
    effect: 'clean',
    aliases: ['violet', 'violet mode', 'violet theme', 'purple mode', 'purple theme'],
    voiceLine: '{name} online. Violet active.',
  },
  {
    id: 'emerald',
    name: 'Emerald',
    tagline: 'Clean emerald accent',
    accent: '#3dffa8',
    accent2: '#b0ffd9',
    bg: '#020c07',
    bg2: '#041a0f',
    effect: 'clean',
    aliases: ['emerald', 'emerald mode', 'emerald theme', 'green mode', 'green theme'],
    voiceLine: '{name} online. Emerald active.',
  },
];

export const THEME_IDS: ThemeId[] = THEMES.map((t) => t.id);

const BY_ID = new Map<string, Theme>(THEMES.map((t) => [t.id, t]));

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && BY_ID.has(v);
}

/** Always returns a real theme; unknown/old stored values fall back to Jarvis. */
export function getTheme(id: unknown): Theme {
  return (typeof id === 'string' && BY_ID.get(id)) || THEMES[0];
}

/** Template the spoken preview line with the current assistant name. */
export function themeVoiceLine(theme: Theme, assistantName = 'Jarvis'): string {
  const name = assistantName.trim() || 'Jarvis';
  return theme.voiceLine.replace(/\{name\}/g, name);
}

const MODE_HINT = /\b(mode|theme|hud|style|look|activate|switch|badlo|badal|lagao|set karo|karo)\b/;

/**
 * Match a theme command by voice. Bare aliases only match as the whole phrase
 * (or with a mode/theme hint) so a song called "Thunder" does not switch HUD.
 */
export function matchThemeSpeech(text: string): Theme | null {
  const norm = normalizePhrase(text);
  if (!norm) return null;
  const hinted = MODE_HINT.test(norm);
  // Longest alias first: "thunder mode" before "thunder".
  const candidates = THEMES.flatMap((theme) =>
    theme.aliases.map((alias) => ({ theme, alias: normalizePhrase(alias) })),
  ).sort((a, b) => b.alias.length - a.alias.length);
  for (const { theme, alias } of candidates) {
    if (norm === alias) return theme;
    if (!alias) continue;
    const exact = new RegExp(`(?:^|\\s)${escapeRe(alias)}(?:$|\\s)`);
    if (exact.test(norm) && (hinted || alias.includes('mode') || alias.includes('reactor'))) return theme;
    if (hinted) {
      // "spider" inside "spider mode karo" / "activate doom" etc.
      const loose = alias.replace(/\s+(mode|theme)$/, '');
      if (loose && new RegExp(`(?:^|\\s)${escapeRe(loose)}(?:$|\\s)`).test(norm)) return theme;
    }
  }
  return null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

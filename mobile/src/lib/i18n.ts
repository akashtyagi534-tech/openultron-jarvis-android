/**
 * Tiny language layer for the surfaces this fork adds on top of the HUD.
 *
 * The upstream HUD is English; the mobile additions (updates, capabilities,
 * language setting) speak Hinglish by default and can switch to English or
 * Hindi. See docs/ARCHITECTURE.md for the honest coverage note.
 */
import { useSyncExternalStore } from 'react';

export type Lang = 'hinglish' | 'en' | 'hi';

const KEY = 'ultron.lang';
const listeners = new Set<() => void>();

const read = (): Lang => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'en' || v === 'hi' || v === 'hinglish' ? v : 'hinglish';
  } catch {
    return 'hinglish';
  }
};

let current: Lang = read();

export const getLang = (): Lang => current;

export const setLang = (l: Lang): void => {
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* private mode */
  }
  listeners.forEach((f) => f());
};

export const LANGS: Array<{ id: Lang; label: string }> = [
  { id: 'hinglish', label: 'Hinglish' },
  { id: 'en', label: 'English' },
  { id: 'hi', label: 'हिन्दी' },
];

const subscribe = (f: () => void): (() => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

export const useLang = (): Lang => useSyncExternalStore(subscribe, getLang, getLang);

/** Pick a string for the current language: bi(english, hinglish, hindi). */
export function bi(en: string, hinglish: string, hi?: string): string {
  const l = getLang();
  if (l === 'hinglish') return hinglish;
  if (l === 'hi') return hi ?? hinglish;
  return en;
}

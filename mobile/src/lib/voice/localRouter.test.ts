import { describe, expect, it } from 'vitest';
import {
  ACCESSIBILITY_OFF_MESSAGE,
  NO_INPUT_FIELD_MESSAGE,
  cleanLocalQuery,
  matchLocalCommand,
} from './localRouter';

describe('localRouter — zero-LLM scroll / navigation / active-app search & type', () => {
  it('matches scroll-down / next-reel phrases (English + Hinglish, case-insensitive)', () => {
    for (const phrase of [
      'reel scroll',
      'REEL SCROLL',
      'reel scroll karo',
      'next reel',
      'next reel please',
      'niche scroll',
      'scroll down',
      'real scroll',
      'aage badhao',
      'Hey Jarvis, aage badhao!',
      'Dilruba next reel',
      'agla reel',
      'swipe up',
    ]) {
      expect(matchLocalCommand(phrase), phrase).toEqual({ kind: 'scroll_down' });
    }
  });

  it('matches scroll-up / previous-reel phrases', () => {
    for (const phrase of [
      'upar scroll',
      'UPAR SCROLL',
      'scroll up',
      'upar scroll karo',
      'piche',
      'piche please',
      'previous reel',
      'prev reel',
      'swipe down',
      'pichla reel',
    ]) {
      expect(matchLocalCommand(phrase), phrase).toEqual({ kind: 'scroll_up' });
    }
  });

  it('matches back/home navigation and stop', () => {
    expect(matchLocalCommand('back jao')).toEqual({ kind: 'back' });
    expect(matchLocalCommand('go back')).toEqual({ kind: 'back' });
    expect(matchLocalCommand('Jarvis, piche jao')).toEqual({ kind: 'back' });
    expect(matchLocalCommand('home jao')).toEqual({ kind: 'home' });
    expect(matchLocalCommand('go home')).toEqual({ kind: 'home' });
    expect(matchLocalCommand('stop')).toEqual({ kind: 'stop' });
    expect(matchLocalCommand('Hey Jarvis, ruko!')).toEqual({ kind: 'stop' });
  });

  it('does not hijack multi-action sentences or normal chat', () => {
    expect(matchLocalCommand('Instagram open karke neeche scroll karo')).toBeNull();
    expect(matchLocalCommand('Delhi me kal mausam kaisa hai?')).toBeNull();
    expect(matchLocalCommand('note likho: kal meeting')).toBeNull();
    expect(matchLocalCommand('youtube me best hindi songs search karo')).toBeNull();
    expect(matchLocalCommand('')).toBeNull();
  });

  it('extracts clean queries for "search karo <query>" and "<name> search karo"', () => {
    expect(matchLocalCommand('search karo Virat Kohli')).toEqual({
      kind: 'search_type',
      text: 'Virat Kohli',
      mode: 'search',
    });
    expect(matchLocalCommand('Jarvis, SEARCH KARO best phone under 20000')).toEqual({
      kind: 'search_type',
      text: 'best phone under 20000',
      mode: 'search',
    });
    expect(matchLocalCommand('Virat Kohli search karo')).toEqual({
      kind: 'search_type',
      text: 'Virat Kohli',
      mode: 'search',
    });
    expect(matchLocalCommand('lofi songs search karo')).toEqual({
      kind: 'search_type',
      text: 'lofi songs',
      mode: 'search',
    });
    expect(matchLocalCommand('search karo "lofi songs"')).toEqual({
      kind: 'search_type',
      text: 'lofi songs',
      mode: 'search',
    });
  });

  it('extracts clean queries for "upar search bar me <query> search karo" and strips filler', () => {
    expect(matchLocalCommand('upar search bar me Virat Kohli search karo')).toEqual({
      kind: 'search_type',
      text: 'Virat Kohli',
      mode: 'search',
    });
    expect(matchLocalCommand('upar search bar me best hindi songs search karo')).toEqual({
      kind: 'search_type',
      text: 'best hindi songs',
      mode: 'search',
    });
    expect(matchLocalCommand('search bar me lofi songs')).toEqual({
      kind: 'search_type',
      text: 'lofi songs',
      mode: 'search',
    });
    expect(cleanLocalQuery('upar search bar me Virat Kohli search karo')).toBe('Virat Kohli');
    expect(cleanLocalQuery('upar karo type likho hello')).toBe('hello');
  });

  it('matches "type karo <text>" and "likho <text>"', () => {
    expect(matchLocalCommand('type karo hello world')).toEqual({
      kind: 'search_type',
      text: 'hello world',
      mode: 'type',
    });
    expect(matchLocalCommand('likho kal meeting hai')).toEqual({
      kind: 'search_type',
      text: 'kal meeting hai',
      mode: 'type',
    });
    expect(matchLocalCommand('likho: hello boss')).toEqual({
      kind: 'search_type',
      text: 'hello boss',
      mode: 'type',
    });
    expect(matchLocalCommand('type karo')).toBeNull();
    expect(matchLocalCommand('likho')).toBeNull();
  });

  it('exports the exact honest failure messages', () => {
    expect(ACCESSIBILITY_OFF_MESSAGE).toBe(
      'Accessibility service connected nahi hai — ek baar Settings me Off karke On karein.',
    );
    expect(NO_INPUT_FIELD_MESSAGE).toBe('Screen par search bar ya input box nahi mila.');
  });
});

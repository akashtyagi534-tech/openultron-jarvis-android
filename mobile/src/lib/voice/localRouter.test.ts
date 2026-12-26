import { describe, expect, it } from 'vitest';
import {
  ACCESSIBILITY_OFF_MESSAGE,
  NO_INPUT_FIELD_MESSAGE,
  cleanLocalQuery,
  matchLocalCommand,
  parseLiveStepQueue,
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

  it('parses compound live commands into an ordered StepQueue (Pro Mode)', () => {
    const queue = matchLocalCommand(
      'back button dabao, scroll karo, Amit Big Basket pe click karo, hi likho aur send karo',
    );
    expect(queue).toEqual({
      kind: 'step_queue',
      app: 'whatsapp',
      contact: 'Amit Big Basket',
      steps: [
        { action: 'BACK' },
        { action: 'SCROLL_DOWN' },
        { action: 'FIND_AND_CLICK', text: 'Amit Big Basket' },
        { action: 'TYPE_IN_BOX', text: 'hi', box: 'message' },
        { action: 'CLICK_SEND' },
      ],
    });
    expect(parseLiveStepQueue('scroll karo, back dabao')?.steps).toEqual([
      { action: 'SCROLL_DOWN' },
      { action: 'BACK' },
    ]);
  });

  it('distinguishes the search bar from the message box in a compound queue', () => {
    const queue = parseLiveStepQueue(
      'WhatsApp kholo, search bar me Amit Big Basket likho, Amit Big Basket pe click karo, hi likho aur send karo',
    );
    expect(queue?.steps).toEqual([
      { action: 'OPEN_WHATSAPP' },
      { action: 'TYPE_IN_BOX', text: 'Amit Big Basket', box: 'search' },
      { action: 'FIND_AND_CLICK', text: 'Amit Big Basket' },
      { action: 'TYPE_IN_BOX', text: 'hi', box: 'message' },
      { action: 'CLICK_SEND' },
    ]);
    expect(queue).toMatchObject({ kind: 'step_queue', app: 'whatsapp', contact: 'Amit Big Basket' });
  });

  it('does not hijack single-step or WhatsApp-send intents into the live queue', () => {
    expect(parseLiveStepQueue('back button dabao')).toBeNull();
    expect(parseLiveStepQueue('WhatsApp open karo aur Amit Big Basket ko hi send karo')).toBeNull();
    expect(parseLiveStepQueue('mere phone mein WhatsApp kholo aur Neelam ko hay bhejo')).toBeNull();
    expect(parseLiveStepQueue('note likho: kal meeting')).toBeNull();
  });

  it('exports the exact honest failure messages', () => {
    expect(ACCESSIBILITY_OFF_MESSAGE).toBe(
      'Accessibility service connected nahi hai — ek baar Settings me Off karke On karein.',
    );
    expect(NO_INPUT_FIELD_MESSAGE).toBe('Screen par search bar ya input box nahi mila.');
  });

  it('handles user phrases: chatgpt click, reels up/down typos, scroll, and Hindi STT baith jao', () => {
    expect(matchLocalCommand('chatgpt me click karo')).toEqual({ kind: 'tap_target', text: 'chatgpt' });
    expect(matchLocalCommand('ChatGPT par click karo')).toEqual({ kind: 'tap_target', text: 'ChatGPT' });
    expect(matchLocalCommand('click Allow')).toEqual({ kind: 'tap_target', text: 'Allow' });
    expect(matchLocalCommand('tap on Settings')).toEqual({ kind: 'tap_target', text: 'Settings' });
    expect(matchLocalCommand('send button dabao')).toBeNull();
    expect(matchLocalCommand('ye rells up karo')).toEqual({ kind: 'scroll_up' });
    expect(matchLocalCommand('reels upar karo')).toEqual({ kind: 'scroll_up' });
    expect(matchLocalCommand('reels down karo')).toEqual({ kind: 'scroll_down' });
    expect(matchLocalCommand('scroll karo')).toEqual({ kind: 'scroll_down' });
    expect(matchLocalCommand('baith jao')).toEqual({ kind: 'back' });
    expect(matchLocalCommand('बैठ जाओ')).toEqual({ kind: 'back' });
    expect(matchLocalCommand('पीछे')).toEqual({ kind: 'back' });
    expect(matchLocalCommand('वापस')).toEqual({ kind: 'back' });
  });

  it('handles left/right/daaye/baaye swipes, repeated utterances, and spatial likha-hua open phrases', () => {
    for (const phrase of ['left', 'left karo', 'baaye', 'baayen', 'left scroll', 'बाएं', 'लेफ्ट', 'left left']) {
      expect(matchLocalCommand(phrase), phrase).toEqual({ kind: 'scroll_left' });
    }
    for (const phrase of ['right', 'right karo', 'daaye', 'daayen', 'right scroll', 'दाएं', 'राइट', 'right right']) {
      expect(matchLocalCommand(phrase), phrase).toEqual({ kind: 'scroll_right' });
    }
    expect(matchLocalCommand('swipe left')).toEqual({ kind: 'scroll_right' });
    expect(matchLocalCommand('swipe right')).toEqual({ kind: 'scroll_left' });
    expect(matchLocalCommand('scroll karo scroll karo')).toEqual({ kind: 'scroll_down' });
    expect(matchLocalCommand('right wala jo Big Basket likha hua hai usko open karo')).toEqual({
      kind: 'tap_target',
      text: 'Big Basket',
      position: 'right',
    });
    expect(matchLocalCommand('chess likha hua hai usko open karo')).toEqual({
      kind: 'tap_target',
      text: 'chess',
    });
    expect(matchLocalCommand('left wala Settings click karo')).toEqual({
      kind: 'tap_target',
      text: 'Settings',
      position: 'left',
    });
    expect(matchLocalCommand('दाएं वाला Big Basket लिखा हुआ है उसको ओपन करो')).toEqual({
      kind: 'tap_target',
      text: 'Big Basket',
      position: 'right',
    });
  });
});

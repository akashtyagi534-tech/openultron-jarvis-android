import { describe, expect, it } from 'vitest';
import { hasWakeWord, parseCommand, stripWake, yesNo } from './commands';

describe('wake word', () => {
  it('strips a leading Jarvis (English and Devanagari)', () => {
    expect(stripWake('Jarvis, note likho: kal meeting')).toBe('note likho: kal meeting');
    expect(stripWake('hey jarvis kya haal hai')).toBe('kya haal hai');
    expect(stripWake('जार्विस स्क्रीन पर क्या है')).toBe('स्क्रीन पर क्या है');
    expect(stripWake('note likho')).toBe('note likho');
  });

  it('detects whether a phrase addressed Jarvis', () => {
    expect(hasWakeWord('Jarvis, open YouTube')).toBe(true);
    expect(hasWakeWord('jarvis')).toBe(true);
    expect(hasWakeWord('YouTube kholo')).toBe(false);
  });
});

describe('parseCommand', () => {
  it('writes notes', () => {
    expect(parseCommand('Jarvis, note likho: kal 10 baje meeting')).toEqual({
      kind: 'note',
      body: 'kal 10 baje meeting',
    });
  });

  it('checks notes instead of writing one when asked to recall', () => {
    expect(parseCommand('mera notes check karo').kind).toBe('recall');
    expect(parseCommand('maine kya note kiya').kind).toBe('recall');
  });

  it('learns a rule with "yaad rakho"', () => {
    expect(parseCommand('yaad rakho: mujhe Hindi me jawab dena')).toEqual({
      kind: 'remember',
      body: 'mujhe Hindi me jawab dena',
    });
  });

  it('reads WhatsApp notifications aloud', () => {
    expect(parseCommand('WhatsApp par naye message padho')).toEqual({ kind: 'readWhatsApp' });
    expect(parseCommand('Jarvis, WhatsApp messages sunao')).toEqual({ kind: 'readWhatsApp' });
  });

  it('parses WhatsApp send and compose requests', () => {
    expect(parseCommand('WhatsApp par Amit ko message bhejo ki kal aaunga')).toEqual({
      kind: 'whatsapp',
      to: 'Amit',
      message: 'kal aaunga',
      send: true,
    });
    expect(parseCommand('WhatsApp par 9876543210 ko message bhej do ki aa raha hoon')).toEqual({
      kind: 'whatsapp',
      to: '9876543210',
      message: 'aa raha hoon',
      send: true,
    });
    const compose = parseCommand('WhatsApp par Amit ko message likho ki kal aaunga');
    expect(compose).toMatchObject({ kind: 'whatsapp', to: 'Amit', message: 'kal aaunga', send: false });
  });

  it('does not confuse a composed message that mentions new messages with reading notifications', () => {
    const intent = parseCommand('WhatsApp par Amit ko message bhejo ki naye message aaye');
    expect(intent.kind).toBe('whatsapp');
    expect(intent).toMatchObject({ to: 'Amit', send: true });
  });

  it('passes the screen question to the screen intent', () => {
    const intent = parseCommand('Jarvis, screen par kya hai?');
    expect(intent.kind).toBe('screen');
  });

  it('detects self-upgrade research and keeps the topic', () => {
    const intent = parseCommand('Khud ko upgrade karo: accessibility automation');
    expect(intent).toEqual({ kind: 'upgrade', topic: 'accessibility automation' });
    expect(parseCommand('naya feature research karo voice wake word').kind).toBe('upgrade');
  });

  it('opens apps when asked to kholo / open', () => {
    expect(parseCommand('YouTube kholo')).toEqual({ kind: 'openApp', app: 'youtube' });
    expect(parseCommand('Gemini open karo')).toEqual({ kind: 'openApp', app: 'gemini' });
    expect(parseCommand('ChatGPT kholo')).toEqual({ kind: 'openApp', app: 'chatgpt' });
  });

  it('runs Gemini / ChatGPT macros with the prompt kept intact', () => {
    expect(parseCommand('Gemini se poochho duniya ka sabse bada pahaad')).toEqual({
      kind: 'askApp',
      app: 'gemini',
      prompt: 'duniya ka sabse bada pahaad',
    });
    expect(parseCommand('ChatGPT ko bolo ek shayari likho')).toEqual({
      kind: 'askApp',
      app: 'chatgpt',
      prompt: 'ek shayari likho',
    });
  });

  it('turns a YouTube play/search request into a search query', () => {
    expect(parseCommand('YouTube par lofi songs chalao')).toEqual({
      kind: 'youtube',
      query: 'lofi songs',
    });
    expect(parseCommand('youtube me best hindi songs search karo')).toEqual({
      kind: 'youtube',
      query: 'best hindi songs',
    });
  });

  it('extracts web searches', () => {
    expect(parseCommand('search karo best phone under 20000')).toEqual({
      kind: 'search',
      query: 'best phone under 20000',
    });
  });

  it('falls back to a normal chat question', () => {
    expect(parseCommand('Jarvis, Delhi me kal mausam kaisa hai?')).toEqual({
      kind: 'chat',
      text: 'Delhi me kal mausam kaisa hai?',
    });
    expect(parseCommand('Jarvis')).toEqual({ kind: 'chat', text: '' });
  });
});

describe('yesNo', () => {
  it('accepts Hinglish and English yes', () => {
    for (const s of ['haan', 'Haan bhej do', 'ha', 'yes', 'bhej do', 'bhejo', 'ok', 'kar do', 'Jarvis, haan']) {
      expect(yesNo(s), s).toBe('yes');
    }
  });

  it('accepts no and cancel words', () => {
    for (const s of ['nahi', 'na', 'no', 'mat bhejo', 'cancel', 'ruko', 'rehne do']) {
      expect(yesNo(s), s).toBe('no');
    }
  });

  it('returns unknown for anything else', () => {
    expect(yesNo('kal milte hain')).toBe('unknown');
    expect(yesNo('')).toBe('unknown');
  });
});

import { describe, expect, it } from 'vitest';
import {
  autocorrectTranscript,
  autocorrectTranscriptText,
  bestDictionaryMatch,
  createTranscriptAutocorrectMiddleware,
} from './autocorrect';
import { parseCommand } from './commands';

describe('Levenshtein transcript autocorrect middleware', () => {
  it('fixes common STT typos and phonetic spellings of known entities', () => {
    expect(autocorrectTranscriptText('watsapp kholo')).toBe('WhatsApp kholo');
    expect(autocorrectTranscriptText('watsap kholo')).toBe('WhatsApp kholo');
    expect(autocorrectTranscriptText('yotube open karo')).toBe('YouTube open karo');
    expect(autocorrectTranscriptText('setings kholo')).toBe('Settings kholo');
    expect(autocorrectTranscriptText('gemni open karo')).toBe('Gemini open karo');
    expect(autocorrectTranscriptText('instgram par story daalo')).toBe('Instagram par story daalo');
  });

  it('preserves punctuation, whitespace, case and ordinary words/contact names', () => {
    expect(autocorrectTranscript('Jarves, watsapp kholo!').text).toBe('Jarvis, WhatsApp kholo!');
    expect(autocorrectTranscriptText('call lagao Amit basket')).toBe('call lagao Amit basket');
    expect(autocorrectTranscriptText('mujhe Neelam ko message bhejna hai')).toBe(
      'mujhe Neelam ko message bhejna hai',
    );
    expect(autocorrectTranscriptText('Delhi me kal mausam kaisa hai?')).toBe(
      'Delhi me kal mausam kaisa hai?',
    );
  });

  it('does not rewrite valid Hinglish verbs or plural nouns', () => {
    // "bajao" is one edit from "batao" but is a valid command; must stay intact.
    expect(autocorrectTranscriptText('Gaana bajao Kesariya')).toBe('Gaana bajao Kesariya');
    expect(autocorrectTranscriptText('YouTube par lofi songs chalao')).toBe(
      'YouTube par lofi songs chalao',
    );
    expect(autocorrectTranscriptText('mera notes check karo')).toBe('mera notes check karo');
  });

  it('changing only case reports no correction', () => {
    expect(autocorrectTranscriptText('youtube kholo')).toBe('youtube kholo');
    expect(bestDictionaryMatch('watsapp')?.match).toBe('WhatsApp');
  });

  it('supports a custom dictionary and alias map for known entities', () => {
    const r = autocorrectTranscript('calender pehle kholo', {
      dictionary: ['calendar'],
      aliases: { calender: 'calendar' },
    });
    expect(r.text).toBe('calendar pehle kholo');
    expect(r.changed).toBe(true);
    expect(r.corrections).toEqual([
      { original: 'calender', replacement: 'calendar', distance: 0, confidence: 1 },
    ]);

    const fuzzy = autocorrectTranscript('calndar kholo', { dictionary: ['calendar'], aliases: {} });
    expect(fuzzy.text).toBe('calendar kholo');
    expect(fuzzy.corrections[0]?.original).toBe('calndar');
    expect(fuzzy.corrections[0]?.distance).toBe(1);
  });

  it('runs as a middleware before intent processing', () => {
    const middleware = createTranscriptAutocorrectMiddleware();
    const seen: string[] = [];
    const result = middleware('setings aur watsapp kholo', (corrected, res) => {
      seen.push(corrected);
      return res;
    });
    expect(seen).toEqual(['Settings aur WhatsApp kholo']);
    expect(result.changed).toBe(true);
    expect(result.corrections.map((c) => c.replacement)).toEqual(['Settings', 'WhatsApp']);
  });

  it('routes corrected transcripts through parseCommand without breaking contacts', () => {
    expect(parseCommand('setings kholo')).toEqual({ kind: 'openSystemSettings', what: 'settings' });
    expect(parseCommand('yotube open karo')).toEqual({ kind: 'openApp', app: 'youtube' });
    expect(parseCommand('call lagao Amit basket')).toEqual({ kind: 'call', target: 'Amit basket' });
  });
});

import { describe, expect, it } from 'vitest';
import { containsDevanagari, transliterateDevanagariToHinglish } from './transliterate';

describe('transliterateDevanagariToHinglish', () => {
  it('converts common Hindi WhatsApp phrases to clean Roman Hinglish', () => {
    expect(transliterateDevanagariToHinglish('हाय, कैसे हो')).toBe('hi, kaise ho');
    expect(transliterateDevanagariToHinglish('नमस्ते भाई')).toBe('namaste bhai');
    expect(transliterateDevanagariToHinglish('मैं ठीक हूँ')).toBe('main theek hoon');
    expect(transliterateDevanagariToHinglish('कल मीटिंग है')).toBe('kal meeting hai');
    expect(transliterateDevanagariToHinglish('अमित को मैसेज भेजो।')).toBe('amit ko message bhejo.');
  });

  it('transliterates arbitrary Devanagari words & digits with schwa deletion', () => {
    expect(transliterateDevanagariToHinglish('कमल १२३')).toBe('kamal 123');
    expect(containsDevanagari(transliterateDevanagariToHinglish('हाय, कैसे हो'))).toBe(false);
    expect(containsDevanagari(transliterateDevanagariToHinglish('बढ़िया दोस्त'))).toBe(false);
  });

  it('preserves existing Latin text, punctuation, URLs, and emojis untouched', () => {
    expect(transliterateDevanagariToHinglish('hi, kaise ho 🙂')).toBe('hi, kaise ho 🙂');
    expect(transliterateDevanagariToHinglish('https://example.com?a=1')).toBe('https://example.com?a=1');
    expect(transliterateDevanagariToHinglish('')).toBe('');
  });
});

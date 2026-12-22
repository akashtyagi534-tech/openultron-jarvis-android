import { describe, expect, it } from 'vitest';
import { formatRoutineTime, parseRoutinePhrase } from './scheduler';

describe('routines scheduler — Hindi/Hinglish voice parsing', () => {
  it('parses the user Gemini -> Instagram daily 8:00 AM example cleanly', () => {
    const phrase =
      'Jarvis suno, roz 8:00 baje Google Gemini khol kar mere liye ek achi si video banwana aur mere Instagram Akash Tyagi par post/send kar dena';
    const parsed = parseRoutinePhrase(phrase);
    expect(parsed).not.toBeNull();
    expect(parsed?.hour).toBe(8);
    expect(parsed?.minute).toBe(0);
    expect(parsed?.recurrence).toBe('daily');
    expect(formatRoutineTime(parsed!.hour, parsed!.minute)).toBe('8:00 AM');
    const agents = parsed!.steps.map((s) => s.agent);
    expect(agents).toContain('thunder');
    expect(agents).toContain('ultron');
    expect(agents).toContain('spider');
    expect(agents).toContain('emerald');
    const igStep = parsed!.steps.find((s) => s.agent === 'spider');
    expect(igStep?.target).toBe('Akash Tyagi');
  });

  it('handles evening PM hints and rejects non-scheduled commands', () => {
    const evening = parseRoutinePhrase('roz shaam 7:30 baje gaana bajao Kesariya');
    expect(evening?.hour).toBe(19);
    expect(evening?.minute).toBe(30);
    expect(evening?.recurrence).toBe('daily');
    expect(parseRoutinePhrase('Instagram open karo')).toBeNull();
    expect(parseRoutinePhrase('WhatsApp Amit: kal aaunga')).toBeNull();
  });
});

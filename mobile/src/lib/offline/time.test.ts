import { describe, expect, it } from 'vitest';
import { clockLabel, timeReply } from './time';

const FIXED = new Date(2026, 11, 22, 15, 7, 0); // Tuesday 22 December 2026, 3:07 PM

describe('offline time', () => {
  it('replies in Hindi and English', () => {
    expect(timeReply(FIXED, 'time', 'en')).toBe("It's 3:07 PM.");
    expect(timeReply(FIXED, 'date', 'en')).toBe('Today is Tuesday, 22 December 2026.');
    expect(timeReply(FIXED, 'both', 'en')).toContain('Tuesday');
    expect(timeReply(FIXED, 'time', 'hi')).toContain('3:07 PM');
    expect(timeReply(FIXED, 'date', 'hi')).toContain('मंगलवार');
    expect(timeReply(FIXED, 'date', 'hi')).toContain('दिसंबर');
  });

  it('builds a short clock label', () => {
    expect(clockLabel(FIXED)).toBe('3:07 PM');
    expect(clockLabel(new Date(2026, 0, 1, 0, 5))).toBe('12:05 AM');
  });
});

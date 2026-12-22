import { describe, expect, it } from 'vitest';
import { evaluateMath, formatMathResult, parseMathRequest } from './math';

describe('offline maths', () => {
  it('evaluates expressions with precedence and parentheses safely', () => {
    expect(evaluateMath('2 + 3 * 4')).toBe(14);
    expect(evaluateMath('(2 + 3) * 4')).toBe(20);
    expect(evaluateMath('2 ^ 3 ^ 2')).toBe(512);
    expect(evaluateMath('50%')).toBe(0.5);
    expect(evaluateMath('-5 + 8')).toBe(3);
    expect(() => evaluateMath('2 / 0')).toThrow();
    expect(() => evaluateMath('process.exit()')).toThrow();
  });

  it('parses Hinglish / Devanagari arithmetic and percentages', () => {
    expect(parseMathRequest('2 plus 2 kitna hai')).toMatchObject({ value: 4 });
    expect(parseMathRequest('15% of 200')?.value).toBe(30);
    expect(parseMathRequest('25 ka 10 percent')?.value).toBe(2.5);
    expect(parseMathRequest('12 into 8')?.value).toBe(96);
    expect(parseMathRequest('100 divide by 4')?.value).toBe(25);
    expect(parseMathRequest('५ जोड़ो ७')?.value).toBe(12);
    expect(parseMathRequest('kitne baje hain 5')).toBeNull();
    expect(parseMathRequest('Delhi me kal mausam kaisa hai')).toBeNull();
  });

  it('formats results without floating noise', () => {
    expect(formatMathResult(0.30000000000000004)).toBe('0.3');
    expect(formatMathResult(-0)).toBe('0');
    expect(formatMathResult(4)).toBe('4');
  });
});

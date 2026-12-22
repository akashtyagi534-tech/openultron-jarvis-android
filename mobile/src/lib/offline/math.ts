/**
 * Offline maths: turn Hinglish/English arithmetic into an expression and
 * evaluate it with a small recursive-descent parser. No eval(), no network,
 * so it is safe and unit-tested.
 */

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

function normalizeDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
}

export type MathParse = { expr: string; value: number };

/** Evaluate a plain arithmetic expression. Throws on anything unsafe/invalid. */
export function evaluateMath(input: string): number {
  const src = input.replace(/[×✕]/g, '*').replace(/[÷]/g, '/').replace(/,/g, '').trim();
  if (!src) throw new Error('Empty expression');
  if (!/^[0-9+\-*/^%().\s]+$/.test(src)) throw new Error('Only numbers and + - * / ^ % ( ) are allowed');

  let i = 0;
  const peek = () => src[i];
  const skip = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };

  function parseExpr(): number {
    let v = parseTerm();
    for (;;) {
      skip();
      const c = peek();
      if (c === '+') {
        i++;
        v += parseTerm();
      } else if (c === '-') {
        i++;
        v -= parseTerm();
      } else break;
    }
    return v;
  }

  function parseTerm(): number {
    let v = parsePower();
    for (;;) {
      skip();
      const c = peek();
      if (c === '*') {
        i++;
        v *= parsePower();
      } else if (c === '/') {
        i++;
        const d = parsePower();
        if (d === 0) throw new Error('Division by zero');
        v /= d;
      } else if (c === '%') {
        // Postfix percent: 15% -> 0.15. If a number follows, "15% of 200" is
        // already rewritten to multiplication before parsing.
        i++;
        v /= 100;
      } else break;
    }
    return v;
  }

  function parsePower(): number {
    const base = parseUnary();
    skip();
    if (peek() === '^') {
      i++;
      const exp = parsePower(); // right-associative
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    skip();
    const c = peek();
    if (c === '-') {
      i++;
      return -parseUnary();
    }
    if (c === '+') {
      i++;
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    skip();
    const c = peek();
    if (c === '(') {
      i++;
      const v = parseExpr();
      skip();
      if (peek() !== ')') throw new Error('Missing )');
      i++;
      return v;
    }
    const m = /^(?:\d+\.?\d*|\.\d+)/.exec(src.slice(i));
    if (!m) throw new Error('Expected a number');
    i += m[0].length;
    return Number(m[0]);
  }

  const value = parseExpr();
  skip();
  if (i !== src.length) throw new Error('Unexpected text');
  if (!Number.isFinite(value)) throw new Error('Not a finite number');
  return value;
}

/** Human-friendly result: trim floating noise and round to 8 decimals. */
export function formatMathResult(n: number): string {
  const rounded = Math.round(n * 1e8) / 1e8;
  if (Object.is(rounded, -0)) return '0';
  if (Math.abs(rounded) >= 1e15) return rounded.toExponential(4);
  return String(rounded);
}

const OP_WORDS: Array<[RegExp, string]> = [
  [/\b(?:plus|add|jod(?:o|na|iye)?|जोड़ो|जोड़)\b/gi, ' + '],
  [/\b(?:minus|subtract|ghata(?:o|na)?|ghat(?:a)?|कम|घटाओ)\b/gi, ' - '],
  [/\b(?:multiplied by|times|into|multiply(?: by)?|guna|गुणा)\b/gi, ' * '],
  [/\b(?:divided by|divide(?: by)?|bhag(?:o|na)?|भाग)\b/gi, ' / '],
  [/\b(?:to the power of|power|ghaat|घात)\b/gi, ' ^ '],
  [/\b(?:percent|percentage|pratishat|प्रतिशत)\b/gi, '%'],
  [/×/g, ' * '],
  [/÷/g, ' / '],
];

const FILLER_WORDS =
  /\b(?:kitna|kitne|kitni|hota|hoti|hote|hai|hain|hoga|batao|bata|calculate|calc|solve|karo|kar|do|dena|answer|ans|please|mera|maths?|ganit|ka|ki|ke|equals?|is|what|is|the|value|of|jarvis)\b/gi;

const MATH_HINT = /(?:kitna|kitne|hota hai|hote hain|calculate|calc\b|solve\b|equals?\b|=|batao\b|answer)/i;
const OP_WORD_RE = /\b(?:plus|add|jod|minus|subtract|ghata|times|into|multiply|guna|divide|bhag|power|ghaat|percent|percentage|pratishat)\b|जोड़ो|जोड़|घटाओ|गुणा|भाग|घात|प्रतिशत|[+*/^×÷%]/i;

/**
 * If the text is an arithmetic request, return the cleaned expression and its
 * value; otherwise null. Handles "2 plus 2 kitna hai", "15% of 200",
 * "25 ka 10 percent", "12 into 8", "100 divide by 4".
 */
export function parseMathRequest(raw: string): MathParse | null {
  let text = normalizeDigits(raw).trim();
  if (!text) return null;
  if (!/\d/.test(text)) return null;
  // Must look like arithmetic: an operator word/symbol or an explicit calc hint
  // plus at least two numbers or a percentage.
  const hasOp = OP_WORD_RE.test(text);
  const hinted = MATH_HINT.test(text);
  const numbers = text.match(/\d+(?:\.\d+)?/g) ?? [];
  if (!hasOp && !(hinted && numbers.length >= 2)) return null;
  if (!hasOp && numbers.length < 2) return null;

  // "25 ka 10 percent" / "200 ka 15%" -> 25 * 10 / 100 when "ka" sits between
  // a number and a percentage phrase.
  text = text.replace(
    /(\d+(?:\.\d+)?)\s*(?:ka|ki|ke|of|का|की|के)\s*(\d+(?:\.\d+)?)\s*(?:%|percent|percentage|pratishat|प्रतिशत)/gi,
    '($1 * $2 / 100)',
  );
  // "15% of 200" / "15 percent of 200" -> (15 / 100) * 200
  text = text.replace(
    /(\d+(?:\.\d+)?)\s*(?:%|percent|percentage|pratishat|प्रतिशत)\s*(?:of|ka|का|की|के)?\s*(\d+(?:\.\d+)?)/gi,
    '($1 / 100) * $2',
  );
  // "12 into 8" etc. Devanagari operators are replaced without \b because
  // JavaScript's \b only treats ASCII word characters as word characters.
  text = text
    .replace(/जोड़ो|जोड़/g, ' + ')
    .replace(/घटाओ|कम/g, ' - ')
    .replace(/गुणा/g, ' * ')
    .replace(/भाग/g, ' / ')
    .replace(/घात/g, ' ^ ')
    .replace(/प्रतिशत/g, '%');
  for (const [re, value] of OP_WORDS) text = text.replace(re, value);
  // "100 divided by 4" -> " / " already replaced; collapse "of" left over.
  text = text.replace(FILLER_WORDS, ' ');
  text = text.replace(/[?।!]/g, ' ').replace(/\s+/g, ' ').trim();
  // Strip leading/trailing operators, e.g. "= " or " = " leftovers.
  text = text.replace(/^[=+\-*/^%\s]+/, '').replace(/[=+\-*/^%\s]+$/, '').trim();
  if (!/\d/.test(text)) return null;
  try {
    const value = evaluateMath(text);
    return { expr: text, value };
  } catch {
    return null;
  }
}

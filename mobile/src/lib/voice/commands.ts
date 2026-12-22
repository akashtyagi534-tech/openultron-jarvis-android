/**
 * Hindi/Hinglish voice commands -> structured intents.
 *
 * Pure text in, intent out: no microphone, no network, so it is fully
 * unit-tested. The agent executor then decides what to do (and what needs a
 * spoken confirmation).
 */
import type { TargetApp } from '../../plugins/automation';

export type Intent =
  | { kind: 'note'; body: string }
  | { kind: 'remember'; body: string }
  | { kind: 'recall'; query: string }
  | { kind: 'whatsapp'; to: string; message: string; send: boolean }
  | { kind: 'readWhatsApp' }
  | { kind: 'openApp'; app: TargetApp }
  | { kind: 'askApp'; app: 'gemini' | 'chatgpt'; prompt: string }
  | { kind: 'youtube'; query: string }
  | { kind: 'screen'; ask: string }
  | { kind: 'upgrade'; topic: string }
  | { kind: 'search'; query: string }
  | { kind: 'chat'; text: string };

const WAKE = /^(?:(?:hey|ok|okay|arre|sun|suno)\s+)?(?:jarvis|जार्विस|jarvish)[\s,.:!-]*/i;

export const stripWake = (raw: string): string => raw.replace(WAKE, '').trim();

export const hasWakeWord = (raw: string): boolean => WAKE.test(raw.trim());

const APPS: Array<[RegExp, TargetApp]> = [
  [/whats\s?app|व्हाट्स/, 'whatsapp'],
  [/you\s?tube|यूट्यूब/, 'youtube'],
  [/gemini|जेमिनी/, 'gemini'],
  [/chat\s?gpt|चैटजीपीटी/, 'chatgpt'],
  [/anti\s?gem|एंटीजेम/, 'antigem'],
  [/insta(gram)?|इंस्टा/, 'instagram'],
  [/gmail|mail|मेल/, 'gmail'],
];

/** Lowercase only for matching; the intent keeps the original text. */
export function parseCommand(raw: string): Intent {
  const clean = stripWake(raw);
  const low = clean.toLowerCase();
  if (!clean) return { kind: 'chat', text: '' };

  // 1. Read WhatsApp notifications aloud.
  if (
    /whats\s?app|व्हाट्स/.test(low) &&
    !/\b(bhej|send|likh|type)\w*/.test(low) &&
    /(naye?|new|incoming|aaye)\s*(message|msg|sandesh)|(message|msg|sandesh)s?\s*(padho|sunao|read)/.test(low)
  ) {
    return { kind: 'readWhatsApp' };
  }

  // 2. WhatsApp compose / send.
  if (/whats\s?app|व्हाट्स/.test(low)) {
    const wa = clean.replace(/whats\s?app(?:\s+(?:par|pe|se|pr))?/gi, ' ');
    const toMatch = wa.match(/(.+?)\s+ko\b/i) ?? wa.match(/\bko\s+(.+)/i);
    const to = (toMatch?.[1] ?? '')
      .replace(/\b(message|msg|sandesh|text|karo|bhejo|likho)\b/gi, '')
      .replace(/[:\-]+/g, ' ')
      .trim();
    const msgMatch =
      wa.match(/(?:message|msg|sandesh|text)?\s*(?:bhejo|bhej do|send karo|likho|kaho)\s*(?:ki|:|-)?\s*(.+)$/i) ??
      wa.match(/(?:ki|:)\s*(.+)$/i);
    let message = (msgMatch?.[1] ?? '').trim();
    if (!message) {
      message = wa
        .replace(toMatch?.[0] ?? '', '')
        .replace(/\b(message|msg|sandesh|bhejo|bhej|do|dena|send|karo|likho|ki)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
    const send = /\b(bhej\w*|send\w*)\b/i.test(low) && !/mat bhej|na bhej|bhejna nahi/i.test(low);
    return { kind: 'whatsapp', to, message, send };
  }

  // 2b. App macros: ask Gemini / ChatGPT, or search YouTube (explicit app name wins).
  const aiMacro = clean.match(
    /^(?:hey\s+|ok\s+|okay\s+)?(gemini|जेमिनी|chat\s?gpt|चैटजीपीटी)\s*(?:se|ko|me|par|से|को|में)?\s*(?:poochho|puchho|poocho|pucho|ask\s*(?:karo|kar\s*do)?|batao|bolo|bole|bol|likho|likh\s*do|type\s*karo|bhejo|bhej\s*do|bhejna)\s*[:\-]?\s*(.+)$/i,
  );
  if (aiMacro && aiMacro[2].trim()) {
    const app = /^g|^जे/i.test(aiMacro[1]) ? 'gemini' : 'chatgpt';
    return { kind: 'askApp', app, prompt: aiMacro[2].trim() };
  }
  if (
    /(you\s?tube|यूट्यूब)/.test(low) &&
    /(search|dhundo|dhoondo|khojo|chalao|chala\s*do|play|sunao|bajao)/.test(low)
  ) {
    const query = clean
      .replace(/(you\s?tube|यूट्यूब)/i, ' ')
      .replace(/\b(par|pe|me|on|search|karo|kar|do|dhundo|dhoondo|khojo|chalao|chala|play|sunao|bajao)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (query) return { kind: 'youtube', query };
  }

  // 3. Recall before note: "mera note check karo" is not "write a note".
  if (/(?:mera|meri|mere|my)?\s*notes?\b/.test(low) && /(check|batao|dikhao|padho|kya|yaad)/.test(low)) {
    const query = clean.replace(/\b(mera|meri|mere|my|note|notes|check|karo|batao|dikhao|padho|kya|yaad|hai)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    return { kind: 'recall', query };
  }
  if (/maine kya note kiya|yaad hai kya|mujhe kya yaad/.test(low)) {
    return { kind: 'recall', query: '' };
  }

  // 4. Write a note.
  const note = clean.match(/(?:ek\s+)?note\s*(?:likho|likh do|likh|karo|save karo|save)?\s*[:\-]?\s*(.+)$/i);
  if (note && note[1].trim() && !/check|batao|dikhao|padho/.test(note[1].toLowerCase())) {
    return { kind: 'note', body: note[1].trim() };
  }

  // 5. Remember a rule.
  const mem = clean.match(/(?:hamesha\s+)?(?:ye\s+)?yaad\s+(?:rakhna|rakho|rakh|rkhna)\s*[:\-]?\s*(.+)$/i);
  if (mem && mem[1].trim()) return { kind: 'remember', body: mem[1].trim() };
  const rem = clean.match(/remember\s*[:\-]?\s*(.+)$/i);
  if (rem && rem[1].trim()) return { kind: 'remember', body: rem[1].trim() };

  // 6. Screen.
  if (/(screen|स्क्रीन|screenshot)/.test(low) && /(dekho|padho|kya|batao|kaun|hai)/.test(low)) {
    const ask = clean.replace(/\b(screen|screenshot|dekho|padho|batao|kaun|kya|hai|par|pe|me)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    return { kind: 'screen', ask };
  }

  // 7. Self upgrade / research.
  if (/(khud ko|apne aap ko|self)\s*(upgrade|update)|(upgrade|update)\s*(karo|kar do)|naya feature|new feature|research karo/.test(low)) {
    const topic = clean
      .replace(/\b(khud|apne|aap|ko|upgrade|update|karo|kar|do|naya|new|feature|features|research|search|dhundo)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s:,-]+|[\s:,-]+$/g, '')
      .trim();
    return { kind: 'upgrade', topic };
  }

  // 8. Open an app.
  if (/(kholo|open|launch|chalao|chalu karo)/.test(low)) {
    for (const [re, app] of APPS) {
      if (re.test(low)) return { kind: 'openApp', app };
    }
  }

  // 9. Web search.
  const search = clean.match(/(?:search|google|dhundo|khojo|dhoondo)\s*(?:karo|kar do|karke)?\s*[:\-]?\s*(.+)$/i);
  if (search && search[1].trim()) return { kind: 'search', query: search[1].trim() };

  // 10. Everything else is a normal question.
  return { kind: 'chat', text: clean };
}

/** Spoken yes/no for the confirmation gate. */
export function yesNo(raw: string): 'yes' | 'no' | 'unknown' {
  const t = stripWake(raw).toLowerCase().trim();
  if (/^(haan|han|ha|haa|yes|yeah|bhej do|bhejo|bhej dena|karo|kar do|ok|okay|sure|confirm)\b/.test(t)) return 'yes';
  if (/^(nahi|na|no|nope|cancel|mat|ruko|rehne do|band karo)\b/.test(t)) return 'no';
  return 'unknown';
}

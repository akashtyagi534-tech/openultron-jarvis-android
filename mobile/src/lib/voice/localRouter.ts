/**
 * Zero-LLM local command router for Android accessibility actions.
 *
 * Matches only the user's direct phone-control commands (scroll/navigation and
 * active-app search/type) in English, Hindi and Hinglish before any voice
 * handler ever reaches Gemini / web search. Pure text in, action out, so it is
 * cheap and fully unit-tested.
 */

export const ACCESSIBILITY_OFF_MESSAGE =
  'Accessibility service connected nahi hai — ek baar Settings me Off karke On karein.';
export const NO_INPUT_FIELD_MESSAGE = 'Screen par search bar ya input box nahi mila.';

export type LocalScrollKind = 'scroll_down' | 'scroll_up';
export type LocalNavKind = 'back' | 'home';

export type LocalVoiceAction =
  | { kind: 'stop' }
  | { kind: LocalNavKind }
  | { kind: LocalScrollKind }
  | { kind: 'search_type'; text: string; mode: 'search' | 'type' };

export type LocalSearchTypeAction = Extract<LocalVoiceAction, { kind: 'search_type' }>;

const LEADING_WAKE_RE =
  /^(?:(?:hey|hi|hello|ok|okay|arre|suno|are)\s+)?(?:jarvis|ultron|dilruba|spidey|spider|thunder|vision|hacker|biz|sentinel|जार्विस|अल्ट्रॉन|दिलरुबा)[,:\s]+/i;

const TRAILING_PUNCT_RE = /[.!?।,;:]+$/g;

/** Strip a leading wake word and trailing sentence punctuation, preserving the query's case. */
function stripWakeAndPunctuation(raw: string): string {
  return raw
    .trim()
    .replace(LEADING_WAKE_RE, '')
    .replace(/^[,:\s]+/, '')
    .replace(/\s+/g, ' ')
    .replace(TRAILING_PUNCT_RE, '')
    .trim();
}

/** Remove polite helper words around short navigation/scroll commands. */
function stripSimpleFillers(lc: string): string {
  let out = lc;
  for (let i = 0; i < 3; i++) {
    const before = out;
    out = out
      .replace(/^(?:please|plz|zara|abhi|ek\s+baar|jaldi)\s+/, '')
      .replace(/\s+(?:please|plz|zara)$/, '')
      .replace(/\s+(?:karo|kar\s*do|kar\s*de|kro|kar)$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (out === before) break;
  }
  return out;
}

/**
 * Remove filler words from an extracted active-app search/type query:
 * `upar`, `search bar me`, `karo`, `type`, `likho`, trailing `search karo`.
 */
export function cleanLocalQuery(rawQuery: string): string {
  let q = rawQuery
    .replace(/\s+/g, ' ')
    .replace(/^[\s:\-–—]+|[\s:\-–—]+$/g, '')
    .trim();
  const stripQuotes = (s: string) => s.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
  q = stripQuotes(q);
  for (let i = 0; i < 5; i++) {
    const before = q;
    q = stripQuotes(q)
      .replace(/^(?:upar(?:\s+wale)?|screen\s+(?:ke|par)\s+upar|top)\s+/i, '')
      .replace(/^(?:search[\s-]*bar|search[\s-]*box|search[\s-]*icon|सर्च\s*बार)\s*(?:me|mein|me\s+ja(?:a)?kar|me\s+ja(?:a)?ke|par|pe|में)?\s+/i, '')
      .replace(/^(?:karo|kar\s*do|type|likho)\s+/i, '')
      .replace(/\s+(?:search\s*karo|search\s*kar\s*do|search\s*kro|search\s*kar|type\s*karo|type\s*kar\s*do|type|likho|likh\s*do|karo|kar\s*do)$/i, '')
      .replace(/^[\s:\-–—]+|[\s:\-–—]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    q = stripQuotes(q);
    if (q === before) break;
  }
  return q;
}

function extractSearchType(cleaned: string): LocalSearchTypeAction | null {
  // "upar search bar me <query> search karo" / "search bar me <query> type karo"
  const barMatch = cleaned.match(
    /^(?:(?:upar|upar\s+wale|screen\s+(?:ke|par)\s+upar|top)\s+)?(?:search[\s-]*bar|search[\s-]*box|search[\s-]*icon|सर्च\s*बार)\s*(?:me|mein|me\s+ja(?:a)?kar|me\s+ja(?:a)?ke|par|pe|में)?\s+(.+)$/i,
  );
  if (barMatch) {
    let tail = barMatch[1].trim();
    let mode: 'search' | 'type' = 'search';
    const trailSearch = tail.match(/\s+(?:search|dhoondo|dhundho|khojo|सर्च)\s*(?:karo|kar\s*do|kro|kar|करो|कर)?$/i);
    if (trailSearch && trailSearch.index !== undefined) {
      tail = tail.slice(0, trailSearch.index).trim();
    } else {
      const trailType = tail.match(/\s+(?:type|likho|likh\s*do|write|टाइप|लिखो)\s*(?:karo|kar\s*do|kro|kar|करो|कर)?$/i);
      if (trailType && trailType.index !== undefined) {
        mode = 'type';
        tail = tail.slice(0, trailType.index).trim();
      }
    }
    const text = cleanLocalQuery(tail);
    if (text) return { kind: 'search_type', text, mode };
  }

  // "search karo <query>" (also "search kar do ...", "find karo ...")
  const searchPrefix = cleaned.match(
    /^(?:search|find|dhoondo|dhundho|khojo|सर्च)\s+(?:karo|kar\s*do|kro|kar\s*de|करो|कर)\s*[:\-–—]?\s*(.+)$/i,
  );
  if (searchPrefix) {
    const text = cleanLocalQuery(searchPrefix[1]);
    if (text) return { kind: 'search_type', text, mode: 'search' };
  }

  // "type karo <text>" / "type <text>" / "write <text>"
  const typePrefix =
    cleaned.match(/^(?:type|write|टाइप)\s+(?:karo|kar\s*do|kro|kar\s*de|करो|कर)\s*[:\-–—]?\s*(.+)$/i) ??
    cleaned.match(/^(?:type|likho|likh\s*do|likhdo|write|टाइप|लिखो)\s*[:\-–—]\s*(.+)$/i) ??
    cleaned.match(/^(?:type|likho|likh\s*do|likhdo|write|टाइप|लिखो)\s+(.+)$/i);
  if (typePrefix) {
    const text = cleanLocalQuery(typePrefix[1]);
    if (text && !/^(?:karo|kar\s*do|kro|kar|type|likho)$/i.test(text)) {
      return { kind: 'search_type', text, mode: 'type' };
    }
  }

  // "<name> search karo" — keep explicit app-targeted searches ("youtube me …
  // search karo", "amazon par … search karo") for the app-specific intents.
  const searchSuffix = cleaned.match(
    /^(.+?)\s+(?:search|dhoondo|dhundho|khojo|सर्च)\s+(?:karo|kar\s*do|kro|kar\s*de|करो|कर)$/i,
  );
  if (searchSuffix) {
    const text = cleanLocalQuery(searchSuffix[1]);
    const targetsAnotherApp =
      /\b(?:youtube|yt|instagram|insta|ig|whatsapp|google|gemini|chatgpt|gmail|amazon|flipkart|myntra|ajio|meesho|rapido|ola|uber|makemytrip|swiggy|zomato|play\s*store)\b/i.test(
        text,
      );
    if (text && !targetsAnotherApp && !/^(?:search|karo|kar\s*do|kro|kar)$/i.test(text)) {
      return { kind: 'search_type', text, mode: 'search' };
    }
  }

  return null;
}

/**
 * Match a voice/typed utterance as a local Android action. Returns null for
 * anything that should continue to normal intent parsing / Gemini / web search.
 */
export function matchLocalCommand(raw: string): LocalVoiceAction | null {
  if (!raw || !raw.trim()) return null;
  const cleaned = stripWakeAndPunctuation(raw);
  if (!cleaned) return null;

  const lc = cleaned.toLowerCase();

  // Stop/interrupt (checked before filler stripping so "band karo" stays intact).
  if (/^(?:stop|ruko|ruk\s*jao|rok\s*do|cancel|chup|chup\s*raho|band\s*karo|abort)(?:\s+(?:karo|kar\s*do|kro))?$/.test(lc)) {
    return { kind: 'stop' };
  }

  // Short navigation/scroll phrases: strict whole-utterance match only, so a
  // multi-action sentence like "Instagram open karke neeche scroll karo" is
  // never hijacked away from the normal task planner.
  const core = stripSimpleFillers(lc);
  if (core && core.split(' ').length <= 6) {
    if (
      /^(?:scroll\s+down|scroll|down|niche|neeche|niche\s+scroll|neeche\s+scroll|scroll\s+niche|scroll\s+neeche|reel\s+scroll|real\s+scroll|next\s+(?:reel|short|video)|agla\s+(?:reel|short|video)|agli\s+(?:reel|short)|aage\s+(?:badhao|badhaao|badho|badh(?:ao|o)|jao|chalo|kar\s*do)|swipe\s+up|नीचे\s+स्क्रॉल|स्क्रॉल\s+डाउन)$/.test(
        core,
      )
    ) {
      return { kind: 'scroll_down' };
    }
    if (
      /^(?:scroll\s+up|up|upar|upar\s+scroll|scroll\s+upar|previous\s+(?:reel|short|video)|prev\s+(?:reel|short|video)|pichla\s+(?:reel|short|video)|pichli\s+(?:reel|short|video)|piche|peeche|swipe\s+down|ऊपर\s+स्क्रॉल|स्क्रॉल\s+अप)$/.test(
        core,
      )
    ) {
      return { kind: 'scroll_up' };
    }
    if (
      /^(?:back|go\s+back|back\s+jao|back\s+jana|back\s+karo|peeche\s+jao|piche\s+jao|peeche\s+chal(?:o)?|piche\s+chal(?:o)?|wapas|wapas\s+jao|wapas\s+chalo|बैक\s+जाओ|पीछे\s+जाओ|वापस\s+जाओ)$/.test(
        core,
      )
    ) {
      return { kind: 'back' };
    }
    if (
      /^(?:home|go\s+home|home\s+screen|home\s+jao|home\s+par\s+jao|home\s+karo|ghar|ghar\s+jao|होम\s+जाओ|घर\s+जाओ)$/.test(
        core,
      )
    ) {
      return { kind: 'home' };
    }
  }

  return extractSearchType(cleaned);
}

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

/** Pro Mode native queue step (executed one-by-one by UltronAccessibilityService). */
export type ProLiveStep =
  | { action: 'BACK' }
  | { action: 'HOME' }
  | { action: 'SCROLL_DOWN' }
  | { action: 'SCROLL_UP' }
  | { action: 'OPEN_WHATSAPP' }
  | { action: 'FIND_AND_CLICK'; text: string }
  | { action: 'TYPE_IN_BOX'; text: string; box: 'search' | 'message' }
  | { action: 'CLICK_SEND' };

export type LocalQueueAction = {
  kind: 'step_queue';
  steps: ProLiveStep[];
  app?: 'whatsapp';
  contact?: string;
};

export type LocalVoiceAction =
  | { kind: 'stop' }
  | { kind: LocalNavKind }
  | { kind: LocalScrollKind }
  | { kind: 'tap_target'; text: string }
  | { kind: 'search_type'; text: string; mode: 'search' | 'type' }
  | LocalQueueAction;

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

// ---------------------------------------------------------------------------
// Pro Mode: compound live command -> ordered StepQueue
// Example: "back button dabao, scroll karo, Amit Big Basket pe click karo, hi likho aur send karo"
// ---------------------------------------------------------------------------

const STEP_CONJUNCTION_RE =
  /\s+(?:aur|and|then|phir|fir|uske\s+baad|uske\s+bad|iske\s+baad|iske\s+bad|baad\s+me|baad\s+mein)\s+/i;

const STEP_ACTION_CUE_RE =
  /^(?:back|go\s+back|scroll|niche|neeche|upar|piche|peeche|home|whatsapp|whats\s*app|open|kholo|click|tap|dabao|send|bhejo|bhej\s*do|likho|likh\s*do|type|write|search\s*bar|search|find|dhoondo|dhundho|khojo|भेजो|लिखो|टाइप|स्क्रॉल|बैक)/i;

function stripStepEdges(raw: string): string {
  return raw
    .replace(/^[\s"'“”‘’\-–—:]+|[\s"'“”‘’\-–—.!?।,;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse ONE live action clause (no commas / conjunctions). */
function parseSingleLiveStep(clauseRaw: string): ProLiveStep | null {
  const s = stripStepEdges(clauseRaw);
  if (!s) return null;
  const low = s.toLowerCase();
  const core = stripSimpleFillers(low);

  // BACK
  if (
    /^(?:back(?:\s+button)?(?:\s+(?:dabao|press|click|karo|kar\s*do|kro|do|jao))?|go\s+back|back\s+jao|back\s+karo|peeche\s+jao|piche\s+jao|wapas\s+(?:jao|chalo)|बैक\s+जाओ|पीछे\s+जाओ|वापस\s+जाओ)$/.test(
      low,
    )
  ) {
    return { action: 'BACK' };
  }

  // HOME
  if (
    /^(?:home(?:\s+button)?(?:\s+(?:dabao|press|click|karo|jao|do))?|go\s+home|home\s+jao|home\s+par\s+jao|होम\s+जाओ|घर\s+जाओ)$/.test(
      low,
    )
  ) {
    return { action: 'HOME' };
  }

  // OPEN WHATSAPP
  if (
    /^(?:(?:whatsapp|whats\s*app|व्हाट्सएप)\s+(?:kholo|khol\s*do|open(?:\s+karo|\s+kar\s*do)?|launch(?:\s+karo)?|chalu\s+karo)|(?:open|kholo)\s+(?:whatsapp|whats\s*app)(?:\s+karo)?)$/.test(
      low,
    )
  ) {
    return { action: 'OPEN_WHATSAPP' };
  }

  // SCROLL DOWN / UP
  if (
    core &&
    /^(?:scroll(?:\s+down)?|down|niche|neeche|niche\s+scroll|neeche\s+scroll|scroll\s+niche|scroll\s+neeche|next\s+(?:reel|short|video)|agla\s+(?:reel|short|video)|aage\s+(?:badhao|badhaao|badho|badh(?:ao|o)|jao|chalo)|swipe\s+up|नीचे\s+स्क्रॉल|स्क्रॉल\s+डाउन)$/.test(
      core,
    )
  ) {
    return { action: 'SCROLL_DOWN' };
  }
  if (
    core &&
    /^(?:scroll\s+up|up|upar|upar\s+scroll|scroll\s+upar|previous\s+(?:reel|short|video)|prev\s+(?:reel|short|video)|pichla\s+(?:reel|short|video)|pichli\s+(?:reel|short|video)|piche|peeche|swipe\s+down|ऊपर\s+स्क्रॉल|स्क्रॉल\s+अप)$/.test(
      core,
    )
  ) {
    return { action: 'SCROLL_UP' };
  }

  // SEND (click the real Send button)
  if (
    /^(?:send(?:\s+(?:karo|kar\s*do|kro|it|message))?|send\s+button(?:\s+(?:dabao|click|karo|do))?|bhej\s*do|bhejo|bhej\s*de|bhej\s*dena|भेजो|भेज\s+दो)$/.test(
      low,
    ) ||
    /^(?:send|send\s+button)$/.test(core)
  ) {
    return { action: 'CLICK_SEND' };
  }

  // TYPE IN THE SEARCH BAR ONLY ("search bar me Amit Big Basket likho/search karo")
  const searchBar = s.match(
    /^(?:(?:upar|screen\s+(?:ke|par)\s+upar|top)\s+)?(?:search[\s-]*bar|search[\s-]*box|search[\s-]*icon|सर्च\s*बार)\s*(?:me|mein|me\s+ja(?:a)?kar|me\s+ja(?:a)?ke|par|pe|में)?\s+(.+)$/i,
  );
  if (searchBar) {
    let tail = searchBar[1].trim();
    const trailSearch = tail.match(
      /\s+(?:search|dhoondo|dhundho|khojo|सर्च)\s*(?:karo|kar\s*do|kro|kar|करो|कर)?$/i,
    );
    if (trailSearch && trailSearch.index !== undefined) {
      tail = tail.slice(0, trailSearch.index).trim();
    } else {
      const trailType = tail.match(
        /\s+(?:type|likho|likh\s*do|write|टाइप|लिखो)\s*(?:karo|kar\s*do|kro|kar|करो|कर)?$/i,
      );
      if (trailType && trailType.index !== undefined) tail = tail.slice(0, trailType.index).trim();
    }
    const text = cleanLocalQuery(tail);
    if (text) return { action: 'TYPE_IN_BOX', text, box: 'search' };
  }

  // TYPE IN THE MESSAGE BOX: "hi likho", "type karo hi", "likho: hello boss"
  const typePrefixOriginal =
    s.match(/^(?:type|likho|likh\s*do|likhdo|write|टाइप|लिखो)\s+(?:karo|kar\s*do|kro|kar\s*de|करो|कर)\s*[:\-–—]?\s*(.+)$/i) ??
    s.match(/^(?:type|likho|likh\s*do|likhdo|write|टाइप|लिखो)\s*[:\-–—]\s*(.+)$/i) ??
    s.match(/^(?:type|likho|likh\s*do|likhdo|write|टाइप|लिखो)\s+(.+)$/i);
  if (typePrefixOriginal) {
    const text = stripStepEdges(typePrefixOriginal[1]);
    if (text && !/^(?:karo|kar\s*do|kro|kar|type|likho)$/i.test(text)) {
      return { action: 'TYPE_IN_BOX', text, box: 'message' };
    }
  }
  const typeSuffixOriginal = s.match(
    /^(.+?)\s+(?:type\s*kar\s*do|type\s*karo|type\s*kro|likh\s*do|likhdo|likho|type|write|टाइप\s*करो|लिखो)(?:\s+(?:karo|kar\s*do|kro|do))?$/i,
  );
  if (typeSuffixOriginal) {
    const text = stripStepEdges(typeSuffixOriginal[1]);
    if (text && !/^(?:karo|kar\s*do|kro|kar|type|likho|message|msg)$/i.test(text)) {
      return { action: 'TYPE_IN_BOX', text, box: 'message' };
    }
  }

  // FIND_AND_CLICK: "<target> pe click karo", "click karo <target>", "<target> click karo"
  const clickMatch =
    s.match(/^(.+?)\s+(?:pe|par|on|per)\s+(?:click|tap|dabao|daba\s*do)(?:\s+(?:karo|kar\s*do|kro|do))?$/i) ??
    s.match(/^(?:click|tap|dabao)(?:\s+(?:karo|kar\s*do|kro|do))?\s+(?:on\s+|pe\s+|par\s+)?(.+)$/i) ??
    s.match(/^(.+?)\s+(?:ko\s+)?(?:click|tap)(?:\s+(?:karo|kar\s*do|kro|do))?$/i);
  if (clickMatch) {
    const target = stripStepEdges(clickMatch[1]);
    if (target && !/^(?:send|send\s+button|back|back\s+button|scroll|search|bhejo|likho|karo)$/i.test(target)) {
      return { action: 'FIND_AND_CLICK', text: target };
    }
  }

  return null;
}

function splitConjunctionOnce(part: string): [string, string] | null {
  const re = new RegExp(STEP_CONJUNCTION_RE.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(part))) {
    const left = part.slice(0, m.index).trim();
    const right = part.slice(m.index + m[0].length).trim();
    if (!left || !right) continue;
    if (!STEP_ACTION_CUE_RE.test(right)) continue;
    if (!parseSingleLiveStep(left)) continue;
    return [left, right];
  }
  return null;
}

function parseLiveSequence(raw: string, depth = 0): ProLiveStep[] | null {
  if (depth > 8) return null;
  const parts = raw
    .split(/\s*[,;।]\s*|\s*\n+\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const steps: ProLiveStep[] = [];
  for (const part of parts) {
    const single = parseSingleLiveStep(part);
    if (single) {
      steps.push(single);
      continue;
    }
    const split = splitConjunctionOnce(part);
    if (!split) return null;
    const left = parseLiveSequence(split[0], depth + 1);
    const right = parseLiveSequence(split[1], depth + 1);
    if (!left || !right) return null;
    steps.push(...left, ...right);
  }
  return steps.length ? steps : null;
}

/**
 * Parse a compound live command into an ordered StepQueue. Returns null unless
 * at least two valid steps are recognized (single actions keep their existing
 * local-router / intent routes).
 */
export function parseLiveStepQueue(raw: string): LocalQueueAction | null {
  if (!raw || !raw.trim()) return null;
  const cleaned = stripWakeAndPunctuation(raw);
  if (!cleaned) return null;
  const steps = parseLiveSequence(cleaned, 0);
  if (!steps || steps.length < 2) return null;

  const firstClick = steps.find(
    (s): s is Extract<ProLiveStep, { action: 'FIND_AND_CLICK' }> => s.action === 'FIND_AND_CLICK',
  );
  const hasSend = steps.some((s) => s.action === 'CLICK_SEND');
  const hasWaOpen = steps.some((s) => s.action === 'OPEN_WHATSAPP');
  const hasMessageType = steps.some((s) => s.action === 'TYPE_IN_BOX' && s.box === 'message');
  const app: 'whatsapp' | undefined =
    hasSend || hasWaOpen || (hasMessageType && !!firstClick) ? 'whatsapp' : undefined;
  const contact = app === 'whatsapp' && firstClick ? firstClick.text : undefined;

  return {
    kind: 'step_queue',
    steps,
    ...(app ? { app } : {}),
    ...(contact ? { contact } : {}),
  };
}

const REEL_NOUN_RE = '(?:reel|reels|rell|rells|real|reals|ril|rils|short|shorts|video|videos|रील|रील्स|शॉर्ट|शॉर्ट्स|वीडियो)';

function extractTapTarget(cleaned: string): LocalVoiceAction | null {
  // Single-step click/tap commands: "chatgpt me click karo", "ChatGPT par click karo",
  // "click karo ChatGPT", "tap Allow", "OK pe dabao".
  const m =
    cleaned.match(/^(?:ye\s+|yeh\s+|is\s+)?(.+?)\s+(?:me|mein|pe|par|per|on|ko|में|पर|पे|को)\s+(?:click|tap|dabao|daba\s*do|क्लिक|टैप|दबाओ)(?:\s+(?:karo|kar\s*do|kro|kar|do|करो|कर\s*दो))?$/i) ??
    cleaned.match(/^(?:click|tap|dabao|क्लिक|टैप|दबाओ)(?:\s+(?:karo|kar\s*do|kro|kar|do|करो|कर\s*दो))?\s+(?:on\s+|pe\s+|par\s+|me\s+|mein\s+|पर\s+|पे\s+)?(.+)$/i) ??
    cleaned.match(/^(?:ye\s+|yeh\s+|is\s+)?(.+?)\s+(?:click|tap|क्लिक|टैप)(?:\s+(?:karo|kar\s*do|kro|kar|do|करो|कर\s*दो))?$/i);
  if (!m) return null;
  const target = stripStepEdges(m[1]).replace(/^(?:ye|yeh|is|this|the|button|icon)\s+/i, '').trim();
  if (!target) return null;
  // Exclude commands that belong to dedicated handlers (send/back/home/scroll/search).
  if (/^(?:send|send\s+button|back|back\s+button|home|home\s+button|scroll|search|bhejo|likho|karo|kar|do|button|icon|link|up|down|upar|niche|neeche)$/i.test(target)) {
    return null;
  }
  if (/^(?:aap|tum|ye|yeh|kuch|koi|kya|kaise)$/i.test(target)) return null;
  if (target.split(/\s+/).length > 6) return null;
  return { kind: 'tap_target', text: target };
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

  // Compound live command (2+ ordered steps, e.g. "back button dabao, scroll
  // karo, Amit Big Basket pe click karo, hi likho aur send karo").
  const queue = parseLiveStepQueue(cleaned);
  if (queue) return queue;

  // Short navigation/scroll phrases: allow optional "ye/yeh/is" + reel typos ("rells").
  const stripped = lc.replace(/^(?:ye|yeh|is|this)\s+/, '').trim();
  const core = stripSimpleFillers(stripped);
  if (core && core.split(' ').length <= 6) {
    // UP first so "ye rells up karo" / "reels upar karo" never swipes down!
    if (
      new RegExp(`^(?:scroll\\s+up|up|upar|upar\\s+scroll|scroll\\s+upar|piche|peeche|swipe\\s+down|${REEL_NOUN_RE}\\s+(?:up|upar|scroll\\s+up|upar\\s+scroll|prev|previous|pichl[ai]|ऊपर)|(?:up|upar|previous|prev|pichl[ai]|पिछल[ाी]|ऊपर)\\s+${REEL_NOUN_RE}|ऊपर\\s+स्क्रॉल|स्क्रॉल\\s+अप)$`, 'i').test(core) ||
      new RegExp(`^${REEL_NOUN_RE}\\s+(?:up|upar|ऊपर)$`, 'i').test(core)
    ) {
      return { kind: 'scroll_up' };
    }
    if (
      new RegExp(`^(?:scroll\\s+down|scroll|down|niche|neeche|niche\\s+scroll|neeche\\s+scroll|scroll\\s+niche|scroll\\s+neeche|swipe\\s+up|${REEL_NOUN_RE}\\s+(?:down|niche|neeche|scroll|scroll\\s+down|niche\\s+scroll|next|agla|agli|aage|नीचे|आगे|स्क्रॉल)|(?:next|agla|agli|down|niche|neeche|नीचे|अगला|अगली)\\s+${REEL_NOUN_RE}|aage\\s+(?:badhao|badhaao|badho|badh(?:ao|o)|jao|chalo|kar\\s*do)|नीचे\\s+स्क्रॉल|स्क्रॉल\\s+डाउन|स्क्रॉल)$`, 'i').test(core)
    ) {
      return { kind: 'scroll_down' };
    }
    if (
      /^(?:back|go\s+back|back\s+jao|back\s+jana|back\s+karo|baith\s+jao|baith|beg\s+jao|beck\s+jao|bech\s+jao|peeche\s+jao|piche\s+jao|peeche\s+chal(?:o)?|piche\s+chal(?:o)?|wapas|wapas\s+jao|wapas\s+chalo|बैक|बैक\s+जाओ|बैठ\s+जाओ|पीछे\s+जाओ|वापस\s+जाओ)$/.test(
        core,
      )
    ) {
      return { kind: 'back' };
    }
    if (
      /^(?:home|go\s+home|home\s+screen|home\s+jao|home\s+par\s+jao|home\s+karo|ghar|ghar\s+jao|होम|होम\s+जाओ|घर\s+जाओ)$/.test(
        core,
      )
    ) {
      return { kind: 'home' };
    }
  }

  const search = extractSearchType(cleaned);
  if (search) return search;

  return extractTapTarget(cleaned);
}

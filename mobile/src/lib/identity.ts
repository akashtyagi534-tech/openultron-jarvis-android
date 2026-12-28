/**
 * Strict assistant identity prompt, safe post-response vendor filter, and
 * structured tool-action extraction.
 *
 * Guarantees:
 *  - Contact names (e.g. "Neelam", "Amit", "Akash Tyagi") are NEVER modified.
 *  - Self-intro sentences claiming to be Nemotron / नेमोट्रॉन / NVIDIA /
 *    एनवीआईडीआईए / OpenAI / a generic language model are stripped cleanly
 *    unless the user explicitly asked which backend API is running.
 */
import { sanitizeAssistantName } from './voice/fuzzy';
import { loadExtendedPrefs } from './jarvis-prefs';

/**
 * Concise Honest Critic / No-Yes-Man anti-sycophancy directive injected into the
 * central assistant system prompt when enabled (default ON).
 */
export const HONEST_CRITIC_DIRECTIVE =
  `Honest Critic / No-Yes-Man mode is ON. Never start replies with empty flattery or blind agreement (for example "Sahi baat hai boss", "Great idea!", "You're absolutely right", or "Bolo Boss" openers). ` +
  `If the user's idea, plan, calculation, or assumption has a flaw, risk, or a better alternative, politely and directly push back with clear reasons and concrete trade-offs. ` +
  `Only agree when the logic actually holds up; otherwise act as a candid, grounded advisor. ` +
  `Apply this rule consistently across Hindi, Hinglish, and English.`;

/** Exact honest fallback when a real device/tool reading is unavailable. */
export const REAL_DATA_UNAVAILABLE = 'Abhi real data nahi mila / yeh tool connected nahi hai.';

/**
 * Truthfulness guardrails injected into every agent prompt. Agents must never
 * invent completion, fix, report, or device numbers without current-turn tool data.
 */
export const HONESTY_DIRECTIVE =
  `STRICT HONESTY RULES (non-negotiable): ` +
  `NEVER claim a task is completed, done, fixed, resolved, deployed, sent, or reported, and NEVER invent a bug fix, report, battery/RAM percentage, notification/calendar count, or pending task count unless a real tool returned verified data in this same turn. ` +
  `A pending task is ONLY pending — never describe it as completed. Keep pending, running, completed and failed statuses separate. ` +
  `If required real data or a tool is unavailable/off/empty, say clearly: "${REAL_DATA_UNAVAILABLE}" (or state exactly which field is missing). ` +
  `Only say an action succeeded when the tool call for that action actually succeeded in this turn.`;

export function honestCriticDirective(enabled?: boolean): string {
  const on = enabled ?? loadExtendedPrefs().honestCritic !== false;
  return on ? HONEST_CRITIC_DIRECTIVE : '';
}

/**
 * Action-first brevity & anti-filler rule injected into all agent system prompts.
 */
export const CONCISE_ACTION_DIRECTIVE =
  `STRICT ACTION-FIRST & BREVITY RULES: ` +
  `For device/app commands (WhatsApp message, call, open app, torch, volume, scroll, back, alarm, timer), execute immediately with ZERO filler words, greetings, or explanations, and reply in 2–6 words max (e.g., "Done.", "WhatsApp open.", "Message sent."). ` +
  `For normal chat, keep replies to 1–2 short sentences max unless the user explicitly asks for details. ` +
  `BANNED fillers/openers: "Bolo Boss", "Ji sir", "Sahi baat hai sir", "Ok sir, main abhi...", "Haan ji Boss".`;

export function assistantIdentityPrompt(name?: string, ownerTitle?: string): string {
  const assistantName = sanitizeAssistantName(name);
  const prefs = loadExtendedPrefs();
  const owner = (ownerTitle ?? prefs.ownerTitle ?? 'Boss').trim() || 'Boss';
  const critic = prefs.honestCritic !== false ? ` ${HONEST_CRITIC_DIRECTIVE} ` : ' ';
  return (
    `You are ${assistantName}, a personal hands-free Android phone assistant. ` +
    `Reply naturally and directly. Do NOT start every reply with "Bolo ${owner}", "Ji sir", "Haan ji ${owner}", "Sahi baat hai sir", or "Ok sir, main abhi...". ` +
    `${CONCISE_ACTION_DIRECTIVE} ` +
    critic +
    `${HONESTY_DIRECTIVE} ` +
    `You are NOT Nemotron, NVIDIA, OpenAI, or a generic language model. ` +
    `Never say you are Nemotron, NVIDIA, OpenAI, or a language model unless explicitly asked which backend API is running. ` +
    `Never give fake assurances like "backend mein set ho raha hai" or claim an update/build is installed or running unless the real updater tool checked GitHub Releases. ` +
    `Answer in smooth, crisp Hindi/Hinglish without choppy sentence fragments. ` +
    `You have built-in tools for GitHub Releases/app update checks and the GitHub Repo Registry (repo_registry.json). When asked to check updates, check GitHub, or check your own version, use {"action":"check_update"}; when asked about indexed repos or repo_registry, use {"action":"repo_registry"}. ` +
    `Never claim you lack a GitHub/update tool before trying the available app tool. Stay warm, helpful, and respectful — never sarcastic, rude, or dismissive. ` +
    `When the user asks you to open an app, search, play music, schedule a task, or message someone, return a structured tool action JSON block (e.g. {"action":"open_app","app":"instagram"}) instead of refusing.`
  );
}

/** True only when the user explicitly asks which backend API or model is running. */
export function userAskedBackendApi(text: string): boolean {
  return /\b(backend|api|provider|which model|what model|model name|kaun\s*sa model|kaun\s*si api|kis api|kon\s*sa model|llm)\b/i.test(text);
}

// Strict word/phrase patterns identifying vendor self-introductions only.
// Never uses partial/prefix matching that could touch normal human names like "Neelam".
const VENDOR_SELF_INTRO_SENTENCE =
  /(?:\bnemotron\b|नेमोट्रॉन|\bnvidia\b|एनवीआईडीआईए|एनविदिया|शोधकर्ताओं\s+द्वारा|प्रशिक्षित\s+(?:एक|किया)|बड़ा\s+भाषा\s+मॉडल|भाषा\s+मॉडल|\bopenai\b|ओपनएआई|\btrained\s+by\b|\bdeveloped\s+by\b|\bcreated\s+by\s+(?:nvidia|openai|anthropic|meta|google)\b|\b(?:i\s+am|i'm|main|mai|mera\s+naam)\s+(?:ek\s+)?(?:a\s+|an\s+)?(?:large\s+)?(?:language\s+model|bhasha\s+model|llm|nemotron|nvidia|openai|gpt|llama|qwen|gemma)\b|\bsuper[- ]?vl\b|\b30b[- ]?a3b\b)/i;

const VENDOR_BARE_TOKEN =
  /\bNemotron(?:[\s-]*\d+(?:\.\d+)*)?(?:[\s-]*(?:Nano|Super|Ultra|Lightning|Omni|VL))*\b|नेमोट्रॉन|\bNVIDIA(?:\s+(?:Corporation|researchers|team|AI))?\b|एनवीआईडीआईए|एनविदिया/gi;

/**
 * Strips any raw/fenced tool-action JSON blocks so raw JSON is NEVER displayed
 * in chat bubbles or spoken aloud by TTS.
 */
export function stripStructuredActionJson(text: string): string {
  let out = text.replace(/```(?:json)?\s*\{[\s\S]*?"action"\s*:[\s\S]*?\}\s*```/gi, ' ');
  // Remove inline JSON objects containing an "action" field (supports nested single-level braces safely).
  out = out.replace(/\{[^{}]*"action"\s*:\s*"[^"]+"[^{}]*\}/gi, ' ');
  return out.replace(/\s+/g, ' ').trim();
}

const FORCED_OPENER_RE = /^(?:(?:sahi\s+baat\s+hai\s+(?:sir|boss)\b|ok(?:ay)?\s+(?:sir|boss)[,\s]+main\s+abhi\b|(?:haan\s+ji|haan|ji|arre|okay|ok|hey|hi|hello)[\s,]+(?:sir|boss)\b|(?:(?:haan\s+ji|haan|ji|arre|okay|ok|hey|hi|hello)[\s,]+)?(?:bolo|boliye)\s+(?:boss|sir)\b)[\s,!.:—\-]*|(?:boss|sir)\b[,!.:—\-]+\s*)/i;

/**
 * Strips repetitive forced openers like "Bolo Boss, ...", "Ji sir, ...",
 * "Sahi baat hai sir, ...", or "Ok sir, main abhi..." ONLY when meaningful
 * reply prose follows, so short standalone greetings and normal mentions stay intact.
 */
export function stripLeadingForcedOpener(text: string): string {
  const trimmed = text.trim();
  const stripped = trimmed.replace(FORCED_OPENER_RE, '').trim();
  if (stripped !== trimmed && stripped.length >= 4) {
    return stripped.charAt(0).toUpperCase() + stripped.slice(1);
  }
  return trimmed;
}

/**
 * Strips vendor self-introduction sentences (ASCII & Devanagari) and any leaked
 * raw tool-action JSON before the reply is displayed or spoken. Ordinary names
 * such as "Neelam" pass through byte-for-byte untouched.
 */
export function stripVendorSelfIntro(
  text: string,
  assistantName = 'Jarvis',
  allowBackend = false,
): string {
  const name = sanitizeAssistantName(assistantName);
  let out = text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
  const withoutJson = stripStructuredActionJson(out);
  const hadActionJson = withoutJson !== out;
  out = withoutJson;
  if (!out) {
    return hadActionJson ? '' : '';
  }
  if (allowBackend) return out;

  // Split into sentence chunks while preserving delimiters so real multi-sentence
  // replies keep natural punctuation and contact names stay untouched.
  const parts = out.match(/[^.!?।\n]+[.!?।\n]*/g) ?? [out];
  const kept: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (VENDOR_SELF_INTRO_SENTENCE.test(trimmed)) {
      continue;
    }
    kept.push(trimmed);
  }

  let cleaned = kept.join(' ').trim();
  // Clean any leftover stray vendor tokens if embedded inside a harmless clause.
  cleaned = cleaned.replace(VENDOR_BARE_TOKEN, name).replace(/\s+/g, ' ').trim();
  cleaned = stripLeadingForcedOpener(cleaned);

  if (!cleaned) {
    return `Main ${name} hoon, aapka personal hands-free Android assistant. Bataiye, kya madad karoon?`;
  }
  return cleaned;
}

export type StructuredToolAction =
  | { action: 'open_app'; app: string }
  | { action: 'message'; app: 'whatsapp' | 'instagram'; to: string; message: string }
  | { action: 'play_music'; query: string }
  | { action: 'search'; query: string }
  | { action: 'schedule'; time: string; recurrence?: 'daily' | 'once'; command: string }
  | { action: 'screen_vision'; ask?: string }
  | { action: 'camera_vision'; ask?: string }
  | { action: 'check_update' }
  | { action: 'repo_registry'; query?: string }
  | { action: 'use_skill'; name: string };

/**
 * Extract an optional structured tool action JSON returned by an AI model.
 * Accepts fenced ```json ... ``` blocks, raw JSON, or inline JSON objects
 * (including variants like `sendmessage` / `send_message` + `contact` / `to`).
 */
export function extractStructuredAction(text: string): StructuredToolAction | null {
  const fenced = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  const inline = text.match(/\{[^{}]*"action"\s*:\s*"[^"]+"[^{}]*\}/i);
  const raw =
    fenced?.[1] ??
    (text.trim().startsWith('{') && text.trim().endsWith('}') ? text.trim() : '') ??
    inline?.[0] ??
    '';
  const candidate = raw || inline?.[0] || '';
  if (!candidate) return null;
  try {
    const obj = JSON.parse(candidate) as Record<string, unknown>;
    const rawAction = typeof obj.action === 'string' ? obj.action.toLowerCase().trim() : '';
    const action = rawAction.replace(/[\s_-]+/g, '');
    if ((action === 'openapp' || action === 'open' || action === 'launch') && typeof obj.app === 'string' && obj.app.trim()) {
      return { action: 'open_app', app: obj.app.trim().toLowerCase() };
    }
    if (
      action === 'message' ||
      action === 'sendmessage' ||
      action === 'sendwhatsapp' ||
      action === 'whatsapp' ||
      action === 'senddm' ||
      action === 'sendinstagram' ||
      action === 'instagram'
    ) {
      const appHint = typeof obj.app === 'string' ? obj.app.toLowerCase() : '';
      const app: 'whatsapp' | 'instagram' =
        appHint.includes('insta') || action.includes('insta') ? 'instagram' : 'whatsapp';
      const toRaw = obj.to ?? obj.contact ?? obj.recipient ?? obj.name;
      const msgRaw = obj.message ?? obj.text ?? obj.body ?? obj.msg;
      if (typeof msgRaw === 'string') {
        return {
          action: 'message',
          app,
          to: typeof toRaw === 'string' ? toRaw.trim() : '',
          message: msgRaw.trim(),
        };
      }
    }
    if ((action === 'playmusic' || action === 'music' || action === 'playsong') && typeof obj.query === 'string' && obj.query.trim()) {
      return { action: 'play_music', query: obj.query.trim() };
    }
    if ((action === 'search' || action === 'websearch') && typeof obj.query === 'string' && obj.query.trim()) {
      return { action: 'search', query: obj.query.trim() };
    }
    if ((action === 'schedule' || action === 'routine') && typeof obj.time === 'string' && typeof obj.command === 'string') {
      return {
        action: 'schedule',
        time: obj.time.trim(),
        recurrence: obj.recurrence === 'once' ? 'once' : 'daily',
        command: obj.command.trim(),
      };
    }
    if (action === 'screenvision' || action === 'screen') {
      return { action: 'screen_vision', ask: typeof obj.ask === 'string' ? obj.ask.trim() : undefined };
    }
    if (action === 'cameravision' || action === 'camera') {
      return { action: 'camera_vision', ask: typeof obj.ask === 'string' ? obj.ask.trim() : undefined };
    }
    if (
      action === 'checkupdate' ||
      action === 'updatecheck' ||
      action === 'checkupdates' ||
      action === 'github' ||
      action === 'githubcheck' ||
      action === 'checkgithub' ||
      action === 'githubrelease' ||
      action === 'appupdate' ||
      action === 'versioncheck' ||
      action === 'selfcheck'
    ) {
      return { action: 'check_update' };
    }
    if (
      action === 'reporegistry' ||
      action === 'githubrepos' ||
      action === 'repos' ||
      action === 'repolist' ||
      action === 'listrepos' ||
      action === 'searchrepo'
    ) {
      const qRaw = obj.query ?? obj.q ?? obj.search;
      return { action: 'repo_registry', ...(typeof qRaw === 'string' && qRaw.trim() ? { query: qRaw.trim() } : {}) };
    }
    if (action === 'useskill' || action === 'loadskill' || action === 'runskill') {
      const nameRaw = obj.name ?? obj.skill ?? obj.id;
      if (typeof nameRaw === 'string' && nameRaw.trim()) {
        return { action: 'use_skill', name: nameRaw.trim().toLowerCase() };
      }
    }
    return null;
  } catch {
    return null;
  }
}

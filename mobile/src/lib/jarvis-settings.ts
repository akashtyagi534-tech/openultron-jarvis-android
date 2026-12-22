/**
 * Small persisted preferences for the Jarvis super-agent layer.
 *
 * Only non-secret switches live in localStorage. Tokens and search API keys go
 * to the Keystore-backed SecureKeys store (lib/secure-keys.ts).
 */
import { GITHUB_REPO } from './updater';
import { DEFAULT_ASSISTANT_NAME, sanitizeAssistantName } from './voice/fuzzy';
import { getTheme, isThemeId, type ThemeId } from './themes';

export type TtsLang = 'hi-IN' | 'en-IN';

/** How the native hands-free listener waits for you. */
export type ListenMode = 'ON' | 'QUIET' | 'SHAKE';

export const LISTEN_MODES: Array<{ id: ListenMode; label: string; hint: string }> = [
  {
    id: 'ON',
    label: 'ON',
    hint: 'Continuous wake-word listening. Say the assistant name to run a command; the mic stays open.',
  },
  {
    id: 'QUIET',
    label: 'QUIET',
    hint: 'Speech-energy gate: the recognizer starts only when the microphone hears speech, saving battery.',
  },
  {
    id: 'SHAKE',
    label: 'SHAKE',
    hint: 'No microphone waiting. Double-shake the phone to wake, then speak without the wake word for 8 seconds.',
  },
];

export type JarvisSettings = {
  /** Require the assistant name before a hands-free phrase is executed. */
  wakeWord: boolean;
  /** Language passed to Android's text-to-speech for spoken replies. */
  ttsLang: TtsLang;
  /** Optional speaker check when a PC is linked and a voice is learned there. */
  speakerVerify: boolean;
  /** What the assistant calls itself (header, greetings, TTS, wake-word matcher). */
  assistantName: string;
  /** ON / QUIET / SHAKE native listening behaviour. */
  listenMode: ListenMode;
  /** One of the eight HUD / voice modes (lib/themes.ts). */
  theme: ThemeId;
};

const JARVIS_KEY = 'ultron.jarvis.settings';
const SEARCH_KEY = 'ultron.search';
const GH_REPO_KEY = 'ultron.github.repo';
const GH_BASE_KEY = 'ultron.github.base';

export const SEARCH_SECRET_KEY = 'search.key';
export const GITHUB_TOKEN_KEY = 'github.token';

export const JARVIS_SETTINGS_EVENT = 'ultron:jarvis-settings';

export const DEFAULT_JARVIS_SETTINGS: JarvisSettings = {
  wakeWord: true,
  ttsLang: 'hi-IN',
  speakerVerify: false,
  assistantName: DEFAULT_ASSISTANT_NAME,
  listenMode: 'ON',
  theme: 'jarvis',
};

export function loadJarvisSettings(): JarvisSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(JARVIS_KEY) || '{}') as Partial<JarvisSettings>;
    return {
      wakeWord: typeof raw.wakeWord === 'boolean' ? raw.wakeWord : DEFAULT_JARVIS_SETTINGS.wakeWord,
      ttsLang: raw.ttsLang === 'en-IN' ? 'en-IN' : 'hi-IN',
      speakerVerify: raw.speakerVerify === true,
      assistantName: sanitizeAssistantName(raw.assistantName),
      listenMode: raw.listenMode === 'QUIET' || raw.listenMode === 'SHAKE' ? raw.listenMode : 'ON',
      theme: getTheme(raw.theme).id,
    };
  } catch {
    return { ...DEFAULT_JARVIS_SETTINGS };
  }
}

export function saveJarvisSettings(patch: Partial<JarvisSettings>): JarvisSettings {
  const next = { ...loadJarvisSettings(), ...patch };
  next.assistantName = sanitizeAssistantName(next.assistantName);
  if (!isThemeId(next.theme)) next.theme = 'jarvis';
  if (next.listenMode !== 'QUIET' && next.listenMode !== 'SHAKE') next.listenMode = 'ON';
  if (next.ttsLang !== 'en-IN') next.ttsLang = 'hi-IN';
  next.wakeWord = next.wakeWord !== false;
  next.speakerVerify = next.speakerVerify === true;
  try {
    localStorage.setItem(JARVIS_KEY, JSON.stringify(next));
  } catch {
    /* private mode: just don't persist */
  }
  // The HUD listens for this so a change from the dashboard (or by voice) updates
  // the header, orb colour and theme immediately.
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(JARVIS_SETTINGS_EVENT));
  } catch {
    /* not in a browser */
  }
  return next;
}

// ------------------------------------------------------------ web search cfg
export function getSearchEndpoint(): string {
  try {
    const cfg = JSON.parse(localStorage.getItem(SEARCH_KEY) || '{}') as { endpoint?: string };
    return typeof cfg.endpoint === 'string' ? cfg.endpoint : '';
  } catch {
    return '';
  }
}

export function setSearchEndpoint(endpoint: string): void {
  const clean = endpoint.trim();
  if (clean) localStorage.setItem(SEARCH_KEY, JSON.stringify({ endpoint: clean }));
  else localStorage.removeItem(SEARCH_KEY);
}

// ------------------------------------------------------------ GitHub cfg
export function getGithubRepo(): string {
  const saved = (localStorage.getItem(GH_REPO_KEY) || '').trim();
  return /^[\w.-]+\/[\w.-]+$/.test(saved) ? saved : GITHUB_REPO;
}

export function setGithubRepo(repo: string): void {
  const clean = repo.trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(clean)) localStorage.setItem(GH_REPO_KEY, clean);
  else localStorage.removeItem(GH_REPO_KEY);
}

export function getGithubBase(): string {
  return (localStorage.getItem(GH_BASE_KEY) || 'main').trim() || 'main';
}

export function setGithubBase(branch: string): void {
  const clean = branch.trim();
  if (clean) localStorage.setItem(GH_BASE_KEY, clean);
  else localStorage.removeItem(GH_BASE_KEY);
}

/**
 * Strict identity system prompt injected into every AI call so cloud models
 * (Nemotron/OpenRouter/Gemini/etc.) answer as the user's configured assistant.
 */
export function assistantIdentityPrompt(name?: string): string {
  const assistantName = sanitizeAssistantName(name ?? loadJarvisSettings().assistantName);
  return (
    `You are ${assistantName}, my personal hands-free Android assistant. ` +
    'Never say you are Nemotron, NVIDIA, OpenAI, or a language model unless explicitly asked which backend API is running. ' +
    'Answer in natural short Hindi/Hinglish.'
  );
}

/** True only when the user explicitly asks which backend API or model is running. */
export function userAskedBackendApi(text: string): boolean {
  return /\b(backend|api|provider|which model|what model|model name|kaun\s*sa model|kaun\s*si api|kis api|kon\s*sa model|llm)\b/i.test(text);
}

export const isRepoSlug = (s: string): boolean => /^[\w.-]+\/[\w.-]+$/.test(s.trim());

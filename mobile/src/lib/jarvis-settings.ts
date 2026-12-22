/**
 * Small persisted preferences for the Jarvis super-agent layer.
 *
 * Only non-secret switches live in localStorage. Tokens and search API keys go
 * to the Keystore-backed SecureKeys store (lib/secure-keys.ts).
 */
import { GITHUB_REPO } from './updater';

export type TtsLang = 'hi-IN' | 'en-IN';

export type JarvisSettings = {
  /** Require "Jarvis …" before a hands-free phrase is executed. */
  wakeWord: boolean;
  /** Language passed to Android's text-to-speech for spoken replies. */
  ttsLang: TtsLang;
  /** Optional speaker check when a PC is linked and a voice is learned there. */
  speakerVerify: boolean;
};

const JARVIS_KEY = 'ultron.jarvis.settings';
const SEARCH_KEY = 'ultron.search';
const GH_REPO_KEY = 'ultron.github.repo';
const GH_BASE_KEY = 'ultron.github.base';

export const SEARCH_SECRET_KEY = 'search.key';
export const GITHUB_TOKEN_KEY = 'github.token';

export const DEFAULT_JARVIS_SETTINGS: JarvisSettings = {
  wakeWord: true,
  ttsLang: 'hi-IN',
  speakerVerify: false,
};

export function loadJarvisSettings(): JarvisSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(JARVIS_KEY) || '{}') as Partial<JarvisSettings>;
    return {
      wakeWord: typeof raw.wakeWord === 'boolean' ? raw.wakeWord : DEFAULT_JARVIS_SETTINGS.wakeWord,
      ttsLang: raw.ttsLang === 'en-IN' ? 'en-IN' : 'hi-IN',
      speakerVerify: raw.speakerVerify === true,
    };
  } catch {
    return { ...DEFAULT_JARVIS_SETTINGS };
  }
}

export function saveJarvisSettings(patch: Partial<JarvisSettings>): JarvisSettings {
  const next = { ...loadJarvisSettings(), ...patch };
  try {
    localStorage.setItem(JARVIS_KEY, JSON.stringify(next));
  } catch {
    /* private mode: just don't persist */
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

export const isRepoSlug = (s: string): boolean => /^[\w.-]+\/[\w.-]+$/.test(s.trim());

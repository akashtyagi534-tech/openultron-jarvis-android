/**
 * Extended preferences for Dual Brain (Privacy Local LLM vs Cloud Failover),
 * Owner Title ("Boss"), Shake-to-Wake sensitivity, Morning Briefing, and
 * autonomous Gemini fallback.
 *
 * Stored separately from `jarvis-settings.ts` so the legacy core settings
 * contract stays intact.
 */
export type BrainMode = 'cloud' | 'privacy';
export type ShakeSensitivity = 'low' | 'medium' | 'high';

export type ExtendedJarvisPrefs = {
  brainMode: BrainMode;
  localEndpoint: string;
  localModel: string;
  ownerTitle: string;
  shakeEnabled: boolean;
  shakeSensitivity: ShakeSensitivity;
  morningEnabled: boolean;
  morningHour: number;
  morningMinute: number;
  morningOnUnlock: boolean;
  autoGeminiFallback: boolean;
};

const KEY = 'jarvis.extended.prefs';
export const EXTENDED_PREFS_EVENT = 'jarvis:extended-prefs';

export const DEFAULT_EXTENDED_PREFS: ExtendedJarvisPrefs = {
  brainMode: 'cloud',
  localEndpoint: 'http://127.0.0.1:11434',
  localModel: 'qwen2.5:3b',
  ownerTitle: 'Boss',
  shakeEnabled: false,
  shakeSensitivity: 'medium',
  morningEnabled: true,
  morningHour: 7,
  morningMinute: 30,
  morningOnUnlock: true,
  autoGeminiFallback: true,
};

function sanitizeTitle(raw: unknown): string {
  if (typeof raw !== 'string') return 'Boss';
  const clean = raw.replace(/[\u0000-\u001f<>"'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
  return clean || 'Boss';
}

function sanitizeEndpoint(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_EXTENDED_PREFS.localEndpoint;
  const clean = raw.trim().replace(/\/+$/, '');
  return /^https?:\/\/.+/.test(clean) ? clean : DEFAULT_EXTENDED_PREFS.localEndpoint;
}

export function loadExtendedPrefs(): ExtendedJarvisPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<ExtendedJarvisPrefs>;
    return {
      brainMode: raw.brainMode === 'privacy' ? 'privacy' : 'cloud',
      localEndpoint: sanitizeEndpoint(raw.localEndpoint),
      localModel: typeof raw.localModel === 'string' && raw.localModel.trim() ? raw.localModel.trim() : DEFAULT_EXTENDED_PREFS.localModel,
      ownerTitle: sanitizeTitle(raw.ownerTitle),
      shakeEnabled: raw.shakeEnabled === true,
      shakeSensitivity: raw.shakeSensitivity === 'low' || raw.shakeSensitivity === 'high' ? raw.shakeSensitivity : 'medium',
      morningEnabled: typeof raw.morningEnabled === 'boolean' ? raw.morningEnabled : true,
      morningHour: Number.isFinite(Number(raw.morningHour)) ? Math.max(0, Math.min(23, Math.floor(Number(raw.morningHour)))) : 7,
      morningMinute: Number.isFinite(Number(raw.morningMinute)) ? Math.max(0, Math.min(59, Math.floor(Number(raw.morningMinute)))) : 30,
      morningOnUnlock: typeof raw.morningOnUnlock === 'boolean' ? raw.morningOnUnlock : true,
      autoGeminiFallback: typeof raw.autoGeminiFallback === 'boolean' ? raw.autoGeminiFallback : true,
    };
  } catch {
    return { ...DEFAULT_EXTENDED_PREFS };
  }
}

export function saveExtendedPrefs(patch: Partial<ExtendedJarvisPrefs>): ExtendedJarvisPrefs {
  const next: ExtendedJarvisPrefs = {
    ...loadExtendedPrefs(),
    ...patch,
  };
  next.ownerTitle = sanitizeTitle(next.ownerTitle);
  next.localEndpoint = sanitizeEndpoint(next.localEndpoint);
  next.brainMode = next.brainMode === 'privacy' ? 'privacy' : 'cloud';
  next.shakeSensitivity =
    next.shakeSensitivity === 'low' || next.shakeSensitivity === 'high' ? next.shakeSensitivity : 'medium';
  next.morningHour = Math.max(0, Math.min(23, Math.floor(next.morningHour)));
  next.morningMinute = Math.max(0, Math.min(59, Math.floor(next.morningMinute)));
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EXTENDED_PREFS_EVENT));
  } catch {
    /* private mode / test */
  }
  return next;
}

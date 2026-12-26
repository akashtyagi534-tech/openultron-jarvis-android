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
export type AiRoutingMode = 'auto' | 'fast' | 'powerful';
export type AppearanceMode = 'dark' | 'light';

export type ExtendedJarvisPrefs = {
  brainMode: BrainMode;
  aiRoutingMode: AiRoutingMode;
  verifyClaims: boolean;
  /** Honest Critic / No-Yes-Man anti-sycophancy directive (default ON). */
  honestCritic: boolean;
  appearance: AppearanceMode;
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
  // War Room, Autonomous Mode, Voice Lock & Google Drive Auto-Sync
  warRoomSize: number;
  voiceLockEnabled: boolean;
  voiceLockThreshold: number;
  autonomousEnabled: boolean;
  autonomousMaxSteps: number;
  autonomousTimeLimitSec: number;
  driveAutoSync: boolean;
  /** Keep screen awake via FLAG_KEEP_SCREEN_ON + JS Wake Lock while Jarvis is in foreground. */
  keepScreenOn: boolean;
  /** Skip local Sentinel confirmation gates on user-initiated actions (never bypasses remoteBridge target guard). */
  unrestrictedMode: boolean;
  /** Optional OpenRouter model ID override (e.g. cognitivecomputations/dolphin-mistral-24b-venice-edition). */
  openRouterModel: string;
  /** When true, try OpenRouter first before Gemini across cloud requests. */
  preferOpenRouter: boolean;
  /** Optional custom system prompt prepended to every cloud AI request. */
  customSystemPrompt: string;
};

const KEY = 'jarvis.extended.prefs';
export const EXTENDED_PREFS_EVENT = 'jarvis:extended-prefs';

export const DEFAULT_EXTENDED_PREFS: ExtendedJarvisPrefs = {
  brainMode: 'cloud',
  aiRoutingMode: 'auto',
  verifyClaims: false,
  honestCritic: true,
  appearance: 'dark',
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
  warRoomSize: 6,
  voiceLockEnabled: false,
  voiceLockThreshold: 72,
  autonomousEnabled: false,
  autonomousMaxSteps: 6,
  autonomousTimeLimitSec: 90,
  driveAutoSync: false,
  keepScreenOn: true,
  unrestrictedMode: false,
  openRouterModel: '',
  preferOpenRouter: false,
  customSystemPrompt: '',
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
      aiRoutingMode: raw.aiRoutingMode === 'fast' || raw.aiRoutingMode === 'powerful' ? raw.aiRoutingMode : 'auto',
      verifyClaims: raw.verifyClaims === true,
      honestCritic: raw.honestCritic !== false,
      appearance: raw.appearance === 'light' ? 'light' : 'dark',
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
      warRoomSize: Number.isFinite(Number(raw.warRoomSize)) ? Math.max(2, Math.min(9, Math.floor(Number(raw.warRoomSize)))) : 6,
      voiceLockEnabled: raw.voiceLockEnabled === true,
      voiceLockThreshold: Number.isFinite(Number(raw.voiceLockThreshold))
        ? Math.max(45, Math.min(95, Math.floor(Number(raw.voiceLockThreshold))))
        : 72,
      autonomousEnabled: raw.autonomousEnabled === true,
      autonomousMaxSteps: Number.isFinite(Number(raw.autonomousMaxSteps))
        ? Math.max(1, Math.min(12, Math.floor(Number(raw.autonomousMaxSteps))))
        : 6,
      autonomousTimeLimitSec: Number.isFinite(Number(raw.autonomousTimeLimitSec))
        ? Math.max(20, Math.min(300, Math.floor(Number(raw.autonomousTimeLimitSec))))
        : 90,
      driveAutoSync: raw.driveAutoSync === true,
      keepScreenOn: raw.keepScreenOn !== false,
      unrestrictedMode: raw.unrestrictedMode === true,
      openRouterModel: typeof raw.openRouterModel === 'string' ? raw.openRouterModel.trim().slice(0, 120) : '',
      preferOpenRouter: raw.preferOpenRouter === true,
      customSystemPrompt: typeof raw.customSystemPrompt === 'string' ? raw.customSystemPrompt.trim().slice(0, 4000) : '',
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
  next.aiRoutingMode = next.aiRoutingMode === 'fast' || next.aiRoutingMode === 'powerful' ? next.aiRoutingMode : 'auto';
  next.verifyClaims = next.verifyClaims === true;
  next.honestCritic = next.honestCritic !== false;
  next.appearance = next.appearance === 'light' ? 'light' : 'dark';
  next.shakeSensitivity =
    next.shakeSensitivity === 'low' || next.shakeSensitivity === 'high' ? next.shakeSensitivity : 'medium';
  next.morningHour = Math.max(0, Math.min(23, Math.floor(next.morningHour)));
  next.morningMinute = Math.max(0, Math.min(59, Math.floor(next.morningMinute)));
  next.warRoomSize = Math.max(2, Math.min(9, Math.floor(next.warRoomSize)));
  next.voiceLockThreshold = Math.max(45, Math.min(95, Math.floor(next.voiceLockThreshold)));
  next.autonomousMaxSteps = Math.max(1, Math.min(12, Math.floor(next.autonomousMaxSteps)));
  next.autonomousTimeLimitSec = Math.max(20, Math.min(300, Math.floor(next.autonomousTimeLimitSec)));
  next.keepScreenOn = next.keepScreenOn !== false;
  next.unrestrictedMode = next.unrestrictedMode === true;
  next.openRouterModel = typeof next.openRouterModel === 'string' ? next.openRouterModel.trim().slice(0, 120) : '';
  next.preferOpenRouter = next.preferOpenRouter === true;
  next.customSystemPrompt = typeof next.customSystemPrompt === 'string' ? next.customSystemPrompt.trim().slice(0, 4000) : '';
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(EXTENDED_PREFS_EVENT));
  } catch {
    /* private mode / test */
  }
  return next;
}

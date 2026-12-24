/**
 * Domain 2 — Bounded Continuous Tap / Click Automation.
 *
 * Trigger-parameter driven repeated taps (e.g. "Coin Master 50 spins karo",
 * "auto tap 100 times every 500ms") with hard safety bounds:
 *  - Hard cap on tap count (MAX_REPEAT_TAPS) and wall-clock duration.
 *  - Clamped interval so it can never become a tight CPU/UI loop.
 *  - Explicit strict "OK" confirmation before starting + 1-tap STOP.
 *  - Halts immediately on risky screens (OTP/PIN/payment/delete/install).
 *  - Halts if the screen stays unchanged for too many taps or taps keep failing.
 *  - Honest ToS warning: auto-spin/repeated taps may violate a game/app's terms;
 *    runs only on user's own explicit responsibility, bounded and user-stoppable.
 */
import { UltronAutomation } from '../../plugins/automation';
import { isRiskyVisualScreen } from './visualAgent';

export const MAX_REPEAT_TAPS = 300;
export const MIN_REPEAT_INTERVAL_MS = 250;
export const MAX_REPEAT_INTERVAL_MS = 10_000;
export const DEFAULT_REPEAT_INTERVAL_MS = 700;
export const DEFAULT_REPEAT_COUNT = 20;
export const MAX_REPEAT_DURATION_MS = 180_000;
export const MAX_UNCHANGED_TAPS = 15;
export const MAX_CONSECUTIVE_TAP_FAILURES = 3;

export type RepeatTapParse = {
  action: 'start' | 'stop';
  app?: string;
  targetText?: string;
  x?: number;
  y?: number;
  count?: number;
  intervalMs?: number;
};

export type RepeatTapPlan = {
  app?: string;
  targetText?: string;
  x?: number;
  y?: number;
  count: number;
  intervalMs: number;
  maxDurationMs: number;
  label: string;
  tosNotice: string;
};

const GAME_APPS: Array<[RegExp, string]> = [
  [/coin\s*master/i, 'Coin Master'],
  [/ludo\s*king/i, 'Ludo King'],
  [/\bludo\b/i, 'Ludo King'],
  [/candy\s*crush/i, 'Candy Crush Saga'],
  [/subway\s*surfers?/i, 'Subway Surfers'],
  [/temple\s*run/i, 'Temple Run 2'],
  [/free\s*fire/i, 'Free Fire'],
  [/\bbgmi\b/i, 'BGMI'],
];

function parseCount(low: string): number | undefined {
  const m =
    low.match(/\b(\d{1,4})\s*(?:times?|baar|baaar|taps?|clicks?|spins?)\b/i) ??
    low.match(/\b(?:spins?|taps?|clicks?)\s*[x×:-]?\s*(\d{1,4})\b/i) ??
    low.match(/[x×]\s*(\d{1,4})\b/i);
  if (!m) return undefined;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function parseInterval(low: string): number | undefined {
  const m =
    low.match(/\b(?:every|har|interval|gap|after)\s*(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?)\b/i) ??
    low.match(/\b(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?)\b/i);
  if (!m) return undefined;
  const value = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const ms = unit.startsWith('m') ? value : value * 1000;
  return Math.round(Math.min(MAX_REPEAT_INTERVAL_MS, Math.max(MIN_REPEAT_INTERVAL_MS, ms)));
}

function parseCoords(text: string): { x?: number; y?: number } {
  const m =
    text.match(/\bx\s*=?\s*(\d{2,4})\D+y\s*=?\s*(\d{2,4})\b/i) ??
    text.match(/\b(?:at|par|pe|on)\s*(\d{2,4})\s*[, ]\s*(\d{2,4})\b/i);
  if (!m) return {};
  const x = parseInt(m[1], 10);
  const y = parseInt(m[2], 10);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x > 5000 || y > 5000) return {};
  return { x, y };
}

/**
 * Parses repeat-tap / auto-spin phrases. Returns null for unrelated text so it
 * never hijacks normal tap commands or app opens.
 */
export function parseRepeatTapPhrase(raw: string): RepeatTapParse | null {
  const text = raw.trim();
  if (!text) return null;
  const low = text.toLowerCase();

  // Stop / cancel triggers
  const stopWord = /\b(?:stop|band|ruko|rok\s*do|band\s*karo|abort|cancel)\b/i.test(low);
  const loopWord = /\b(?:auto\s*(?:tap|click)|repeat\s*(?:tap|click)|continuous\s*(?:tap|click)|tap\s*loop|click\s*loop|auto\s*spin|spins?|spin\s*loop|repeat\s*automation)\b/i.test(
    low,
  );
  if (stopWord && loopWord) return { action: 'stop' };

  const autoCue = /\b(?:auto\s*(?:tap|click|spins?)|repeat\s*(?:tap|click)|continuous\s*(?:tap|click)|click\s*loop|tap\s*loop|spin\s*loop)\b/i.test(
    low,
  );
  const gameSpinCue = /\bcoin\s*master\b/i.test(low) && /\bspins?\b/i.test(low);
  const repeatedPhrase =
    /\b(?:baar\s*baar|baaar\s*baaar|baar\s*baaar|continuously|non[\s-]?stop|lagataar)\b.*\b(?:tap|click|spin)\b|\b(?:tap|click|spin)\b.*\b(?:baaar\s*baaar|baar\s*baar|continuously|non[\s-]?stop|lagataar)\b/i.test(
      low,
    );
  const countCue =
    /\b(?:tap|click|spins?)\b/i.test(low) && /\b\d{1,4}\s*(?:times?|baar|baaar|taps?|clicks?|spins?)\b/i.test(low);
  if (!(autoCue || gameSpinCue || repeatedPhrase || countCue)) return null;

  const game = GAME_APPS.find(([re]) => re.test(low))?.[1];
  const explicitApp = low.match(/\bapp\s*[:=]\s*([a-z0-9 ]{2,24})/i)?.[1]?.trim();
  const app = game ?? (explicitApp ? explicitApp.replace(/\b(karo|chalao|start)\b/gi, '').trim() : undefined);

  const quoted = text.match(/["“']([^"”']{1,30})["”']/)?.[1]?.trim();
  const targetFromPhrase = low.match(/\b(?:tap|click|press)\s+(?:on\s+)?["']?([a-z][a-z ]{1,20})["']?$/i)?.[1]?.trim();
  let targetText: string | undefined;
  if (quoted) targetText = quoted;
  else if (/\bcoin\s*master\b/i.test(low) && /\bspins?\b/i.test(low)) targetText = 'Spin';
  else if (targetFromPhrase && !/^(?:karo|kar do|automatically|continuously)$/i.test(targetFromPhrase)) {
    targetText = targetFromPhrase;
  }

  const coords = parseCoords(text);
  return {
    action: 'start',
    ...(app ? { app } : {}),
    ...(targetText ? { targetText } : {}),
    ...coords,
    ...(parseCount(low) ? { count: parseCount(low) } : {}),
    ...(parseInterval(low) ? { intervalMs: parseInterval(low) } : {}),
  };
}

/** Clamps trigger parameters into a safe, bounded execution plan. */
export function buildRepeatTapPlan(parsed: RepeatTapParse): RepeatTapPlan {
  const count = Math.min(MAX_REPEAT_TAPS, Math.max(1, Math.floor(parsed.count ?? DEFAULT_REPEAT_COUNT)));
  const intervalMs = Math.min(
    MAX_REPEAT_INTERVAL_MS,
    Math.max(MIN_REPEAT_INTERVAL_MS, Math.round(parsed.intervalMs ?? (parsed.targetText === 'Spin' ? 900 : DEFAULT_REPEAT_INTERVAL_MS))),
  );
  const maxDurationMs = Math.min(MAX_REPEAT_DURATION_MS, Math.max(5_000, count * intervalMs + 5_000));
  const appPart = parsed.app ?? (parsed.targetText ? `"${parsed.targetText}"` : 'center');
  const label = `${appPart} auto-tap`;
  const gameLike = !!parsed.app || parsed.targetText === 'Spin';
  const tosNotice = gameLike
    ? 'ToS/policy warning: game me auto-spin ya repeated auto-tap se app/game ki terms violate ho sakti hain aur account restrict ho sakta hai. Sirf apni responsibility par, bounded count me chalega.'
    : 'Repeated UI taps bounded count/time me chalenge; risky screen ya screen unchanged hone par khud stop ho jayenge.';
  return {
    ...(parsed.app ? { app: parsed.app } : {}),
    ...(parsed.targetText ? { targetText: parsed.targetText } : {}),
    ...(parsed.x !== undefined ? { x: parsed.x } : {}),
    ...(parsed.y !== undefined ? { y: parsed.y } : {}),
    count,
    intervalMs,
    maxDurationMs,
    label,
    tosNotice,
  };
}

export function formatRepeatTapPlan(plan: RepeatTapPlan): string {
  const action = plan.targetText
    ? `"${plan.targetText}" tap`
    : plan.x !== undefined && plan.y !== undefined
      ? `(${plan.x}, ${plan.y}) tap`
      : 'center tap';
  const interval = `${(plan.intervalMs / 1000).toFixed(plan.intervalMs % 1000 === 0 ? 0 : 1)}s`;
  return `${plan.app ? `${plan.app} me ` : ''}${plan.count} baar ${action}, har ${interval} (max ${Math.round(plan.maxDurationMs / 1000)}s, hard cap ${MAX_REPEAT_TAPS}).`;
}

// ---------------------------------------------------------- pending request store
let pendingRepeatTap: RepeatTapPlan | null = null;

export function setPendingRepeatTap(plan: RepeatTapPlan | null): void {
  pendingRepeatTap = plan;
}
export function getPendingRepeatTap(): RepeatTapPlan | null {
  return pendingRepeatTap;
}
export function consumePendingRepeatTap(): RepeatTapPlan | null {
  const p = pendingRepeatTap;
  pendingRepeatTap = null;
  return p;
}

// ---------------------------------------------------------- bounded runner
let abortFlag = false;
let running = false;

export function stopRepeatTapAutomation(): void {
  abortFlag = true;
}
export function isRepeatTapRunning(): boolean {
  return running;
}

export type RepeatTapReason =
  | 'completed'
  | 'stopped'
  | 'timeout'
  | 'risky_screen'
  | 'unchanged_screen'
  | 'tap_not_found'
  | 'app_not_found'
  | 'already_running';

export type RepeatTapResult = {
  ok: boolean;
  stopped: boolean;
  taps: number;
  planned: number;
  reason: RepeatTapReason;
  summary: string;
};

export type RepeatTapDeps = {
  openAppByName?: (name: string) => Promise<unknown>;
  tapText?: (label: string) => Promise<unknown>;
  tapCenter?: () => Promise<unknown>;
  tapCoords?: (x: number, y: number) => Promise<unknown>;
  getScreen?: () => Promise<{ text: string; sig?: string }>;
  waitMs?: (ms: number) => Promise<void>;
  onProgress?: (done: number, total: number, label: string) => void;
  shouldStop?: () => boolean;
  setOverlayActive?: (active: boolean, label?: string) => Promise<unknown>;
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function defaultTapText(label: string): Promise<void> {
  await UltronAutomation.tap({ text: label });
}
async function defaultTapCenter(): Promise<void> {
  if (typeof UltronAutomation.tapCenter === 'function') {
    await UltronAutomation.tapCenter();
    return;
  }
  throw new Error('tapCenter unavailable');
}
async function defaultTapCoords(x: number, y: number): Promise<void> {
  await UltronAutomation.tap({ x, y });
}
async function defaultGetScreen(): Promise<{ text: string; sig?: string }> {
  try {
    const sig = await UltronAutomation.actionSignature();
    return { text: sig?.text || '', sig: sig?.sig || '' };
  } catch {
    return { text: '', sig: '' };
  }
}
async function defaultOverlayActive(active: boolean, label?: string): Promise<void> {
  try {
    await UltronAutomation.setVisualLoopActive?.({ active, ...(label ? { label } : {}) });
  } catch {
    /* overlay is best-effort */
  }
}

export async function runRepeatTapAutomation(
  plan: RepeatTapPlan,
  deps: RepeatTapDeps = {},
): Promise<RepeatTapResult> {
  if (running) {
    return { ok: false, stopped: true, taps: 0, planned: plan.count, reason: 'already_running', summary: 'Auto-tap pehle se chal raha hai.' };
  }
  running = true;
  abortFlag = false;
  const total = Math.min(MAX_REPEAT_TAPS, Math.max(1, plan.count));
  const intervalMs = Math.min(MAX_REPEAT_INTERVAL_MS, Math.max(MIN_REPEAT_INTERVAL_MS, plan.intervalMs));
  const maxDurationMs = Math.min(MAX_REPEAT_DURATION_MS, Math.max(1000, plan.maxDurationMs));
  const start = Date.now();

  const openApp = deps.openAppByName ?? ((name: string) => UltronAutomation.openAppByName({ name }));
  if (plan.app) {
    try {
      await openApp(plan.app);
    } catch (e) {
      running = false;
      const reason = e instanceof Error ? e.message : String(e);
      return {
        ok: false,
        stopped: true,
        taps: 0,
        planned: total,
        reason: 'app_not_found',
        summary: `${plan.app} open nahi hua (${reason}), auto-tap start nahi kiya.`,
      };
    }
  }

  const getScreen = deps.getScreen ?? defaultGetScreen;
  const wait = deps.waitMs ?? sleep;
  const setOverlay = deps.setOverlayActive ?? defaultOverlayActive;
  let taps = 0;
  let unchanged = 0;
  let lastSig = '';
  let consecutiveFailures = 0;
  let reason: RepeatTapReason = 'completed';

  void Promise.resolve(setOverlay(true, `${plan.label} 0/${total}`)).catch(() => undefined);
  deps.onProgress?.(0, total, plan.label);

  try {
    for (let i = 0; i < total; i++) {
      if (abortFlag || deps.shouldStop?.()) {
        reason = 'stopped';
        break;
      }
      if (Date.now() - start > maxDurationMs) {
        reason = 'timeout';
        break;
      }

      const scr = await getScreen().catch(() => ({ text: '', sig: '' }));
      if (scr.text && isRiskyVisualScreen(scr.text)) {
        reason = 'risky_screen';
        break;
      }

      try {
        if (plan.targetText) await (deps.tapText ?? defaultTapText)(plan.targetText);
        else if (plan.x !== undefined && plan.y !== undefined) await (deps.tapCoords ?? defaultTapCoords)(plan.x, plan.y);
        else await (deps.tapCenter ?? defaultTapCenter)();
        consecutiveFailures = 0;
        taps++;
      } catch {
        consecutiveFailures++;
        if (consecutiveFailures >= MAX_CONSECUTIVE_TAP_FAILURES) {
          reason = 'tap_not_found';
          break;
        }
      }

      // Screen-change guard: if the accessibility signature/text stays identical
      // for many taps, assume the control is not responding and stop safely.
      const sig = scr.sig || scr.text;
      if (sig) {
        if (sig === lastSig) unchanged++;
        else {
          unchanged = 0;
          lastSig = sig;
        }
        if (unchanged >= MAX_UNCHANGED_TAPS) {
          reason = 'unchanged_screen';
          break;
        }
      }

      deps.onProgress?.(taps, total, plan.label);
      void Promise.resolve(setOverlay(true, `${plan.label} ${taps}/${total}`)).catch(() => undefined);
      if (i < total - 1 && reason === 'completed') await wait(intervalMs);
    }
  } finally {
    running = false;
    void Promise.resolve(setOverlay(false)).catch(() => undefined);
  }

  const stopped = reason !== 'completed';
  const summary =
    reason === 'completed'
      ? `${taps}/${total} taps complete${plan.app ? ` (${plan.app})` : ''}.`
      : reason === 'stopped'
        ? `Auto-tap stop ho gaya — ${taps}/${total} taps hue.`
        : reason === 'timeout'
          ? `Time cap lag gaya — ${taps}/${total} taps hue.`
          : reason === 'risky_screen'
            ? `Risky screen (OTP/PIN/payment/delete/install) detect hui — auto-tap turant rok diya (${taps}/${total} taps).`
            : reason === 'unchanged_screen'
              ? `Screen ${MAX_UNCHANGED_TAPS} taps tak change nahi hua — loop rok diya (${taps}/${total} taps).`
              : reason === 'tap_not_found'
                ? `Tap target "${plan.targetText ?? 'center'}" baar-baar nahi mila — auto-tap rok diya (${taps}/${total} taps).`
                : `Auto-tap nahi chala (${taps}/${total} taps).`;

  return { ok: reason === 'completed', stopped, taps, planned: total, reason, summary };
}

export async function startPendingRepeatTap(deps: RepeatTapDeps = {}): Promise<RepeatTapResult> {
  const plan = consumePendingRepeatTap();
  if (!plan) {
    return { ok: false, stopped: true, taps: 0, planned: 0, reason: 'stopped', summary: 'Koi pending auto-tap plan nahi mila.' };
  }
  return runRepeatTapAutomation(plan, deps);
}

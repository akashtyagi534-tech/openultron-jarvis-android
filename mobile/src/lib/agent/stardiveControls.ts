/**
 * StarDive-inspired Android UX & Speed Controls (Apache-2.0 concept adaptation;
 * zero iOS/Swift/iCTRL code). Wired strictly to existing Android Accessibility,
 * Floating Orb, Visual Agent, and Voice Loop layers with zero new permissions.
 *
 * Includes:
 *  1. Instant zero-LLM voice commands & interrupts (`stop`, `home`, `back`, `scroll down`, `scroll up`)
 *  2. Early-start safe app-open matching + streaming plain action line parser
 *  3. Smart tap safety: static keypad/calculator tap grouping, >=2s snapshot freshness recheck,
 *     auto-stop before 3rd nearby unchanged coordinate tap (outside keypads), and a 3s Cancel
 *     countdown for risky actions on top of Sentinel confirmation
 *  4. In-memory Recent Taps diagnostics ring buffer (max 20 newest-first)
 */
import type { TargetApp } from '../../plugins/automation';
import type { VisualAction } from './visualAgent';
import type { VisualMacroStep } from './visualMacros';

export const STALE_SNAPSHOT_MS = 2_000;
export const NEARBY_TAP_PX = 48;
export const RISKY_COUNTDOWN_MS = 3_000;
export const MAX_RECENT_TAPS = 20;

export const RISKY_COUNTDOWN_EVENT = 'jarvis:risky-countdown';
export const RECENT_TAPS_EVENT = 'jarvis:recent-taps';

// ------------------------------------------------ 1. Instant Zero-LLM Commands
export type InstantCommand = 'stop' | 'home' | 'back' | 'scroll_down' | 'scroll_up';

const LEADING_WAKE_RE = /^(?:(?:hey|hi|hello|ok|okay|arre|suno)\s+)?(?:jarvis|ultron|dilruba|spidey|thunder|vision|hacker|biz|sentinel)[,\s]+/i;

export function matchInstantVoiceCommand(raw: string): InstantCommand | null {
  const cleaned = raw
    .trim()
    .replace(LEADING_WAKE_RE, '')
    .replace(/[.!?।,]+$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  if (!cleaned) return null;
  if (cleaned.split(' ').length > 4) return null;

  if (/^(?:stop|ruko|ruk jao|rok do|cancel|chup|band karo|abort)$/.test(cleaned)) return 'stop';
  if (/^(?:home|go home|home screen|home jao|ghar|ghar jao)$/.test(cleaned)) return 'home';
  if (/^(?:back|go back|peeche|piche|peeche jao|piche jao|wapas|wapas jao)$/.test(cleaned)) return 'back';
  if (/^(?:scroll down|down|neeche scroll|niche scroll|neeche karo|niche karo|scroll niche|scroll neeche|aur neeche)$/.test(cleaned)) {
    return 'scroll_down';
  }
  if (/^(?:scroll up|up|upar scroll|upar karo|scroll upar|aur upar)$/.test(cleaned)) {
    return 'scroll_up';
  }
  return null;
}

// ------------------------------------------------ 2. Early-Start Safe Actions + Streaming Lines
const UNSAFE_PARTIAL_RE =
  /\b(type|write|likho|send|bhejo|message|msg|dm|post|share|publish|pay|upi|transfer|money|delete|remove|uninstall|install|call|dial|sms|otp|pin|password|passcode|cvv|format|reset|and|aur|or|phir|fir|then|search|dhundho|ko)\b/i;

const KNOWN_OPEN_APPS: Array<{ re: RegExp; app: TargetApp | string }> = [
  { re: /^(?:maps?|google maps?)$/i, app: 'maps' },
  { re: /^instagram|insta$/i, app: 'instagram' },
  { re: /^whatsapp|watsapp$/i, app: 'whatsapp' },
  { re: /^youtube|yt$/i, app: 'youtube' },
  { re: /^gemini|bard$/i, app: 'gemini' },
  { re: /^gmail|mail$/i, app: 'gmail' },
  { re: /^chatgpt|gpt$/i, app: 'chatgpt' },
  { re: /^antigem$/i, app: 'antigem' },
];

/**
 * Matches ONLY safe standalone app-open intents inside a partial transcript
 * (e.g. `open "Maps"`, `open "Instagram"`, `Instagram kholo`), strictly holding
 * typing, multi-step phrases, and any risky actions until the full utterance ends.
 */
export function matchEarlyStartSafeOpen(partialRaw: string): { app: string } | null {
  const cleaned = partialRaw
    .trim()
    .replace(LEADING_WAKE_RE, '')
    .replace(/[.!?।,]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!cleaned || UNSAFE_PARTIAL_RE.test(cleaned)) return null;

  const openMatch =
    cleaned.match(/^open\s+["“']?([a-zA-Z ]{2,24})["”']?$/i) ??
    cleaned.match(/^["“']?([a-zA-Z ]{2,24})["”']?\s+(?:open\s+karo|kholo|khol\s+do)$/i);
  if (!openMatch) return null;

  const target = openMatch[1].trim();
  const known = KNOWN_OPEN_APPS.find((k) => k.re.test(target));
  return known ? { app: known.app } : null;
}

export type StreamingAction =
  | { kind: 'tap'; target?: string; x?: number; y?: number }
  | { kind: 'type'; text: string }
  | { kind: 'open'; app: string }
  | { kind: 'scroll'; direction: 'down' | 'up' }
  | { kind: 'nav'; action: 'back' | 'home' | 'stop' }
  | { kind: 'done' };

/**
 * Parse a single streaming plain action line emitted by a vision/action model:
 *   - `tap <id>` / `tap "Play"` / `tap 540,1200` / `tap 0.5,0.6`
 *   - `type "hello"` / `type hello`
 *   - `open "Instagram"` / `open Maps`
 *   - `scroll down` / `scroll up`
 *   - `back` / `home` / `stop` / `done`
 */
export function parseStreamingActionLine(
  rawLine: string,
  width = 1080,
  height = 2400,
): StreamingAction | null {
  const line = rawLine.trim().replace(/^[-*•]\s*/, '').replace(/^`+|`+$/g, '').trim();
  if (!line) return null;

  if (/^scroll\s+down$/i.test(line)) return { kind: 'scroll', direction: 'down' };
  if (/^scroll\s+up$/i.test(line)) return { kind: 'scroll', direction: 'up' };
  if (/^back$/i.test(line)) return { kind: 'nav', action: 'back' };
  if (/^home$/i.test(line)) return { kind: 'nav', action: 'home' };
  if (/^stop$/i.test(line)) return { kind: 'nav', action: 'stop' };
  if (/^done$/i.test(line)) return { kind: 'done' };

  const openM = line.match(/^open\s+(?:"([^"]+)"|'([^']+)'|(.+))$/i);
  if (openM) {
    const app = (openM[1] ?? openM[2] ?? openM[3] ?? '').trim();
    if (app) return { kind: 'open', app };
  }

  const typeM = line.match(/^type\s+(?:"([^"]*)"|'([^']*)'|(.+))$/i);
  if (typeM) {
    const text = (typeM[1] ?? typeM[2] ?? typeM[3] ?? '').trim();
    if (text) return { kind: 'type', text };
  }

  const coordM = line.match(/^tap\s+(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)$/i);
  if (coordM) {
    const rawX = Number(coordM[1]);
    const rawY = Number(coordM[2]);
    const x = rawX >= 0 && rawX <= 1 ? Math.round(rawX * width) : Math.max(0, Math.min(width, Math.round(rawX)));
    const y = rawY >= 0 && rawY <= 1 ? Math.round(rawY * height) : Math.max(0, Math.min(height, Math.round(rawY)));
    return { kind: 'tap', x, y };
  }

  const tapM = line.match(/^tap\s+(?:"([^"]+)"|'([^']+)'|(.+))$/i);
  if (tapM) {
    const target = (tapM[1] ?? tapM[2] ?? tapM[3] ?? '').trim();
    if (target) return { kind: 'tap', target };
  }

  return null;
}

/** Convert a plain `StreamingAction` into a `VisualAction` when usable inside `visualAgent.ts`. */
export function streamingActionToVisual(
  act: StreamingAction,
  width = 1080,
  height = 2400,
): VisualAction | null {
  if (act.kind === 'tap') {
    return {
      action: 'tap',
      x: act.x ?? Math.round(width / 2),
      y: act.y ?? Math.round(height / 2),
      ...(act.target ? { label: act.target.slice(0, 60) } : {}),
    };
  }
  if (act.kind === 'type') return { action: 'type', text: act.text };
  if (act.kind === 'scroll') {
    const cx = Math.round(width / 2);
    return act.direction === 'down'
      ? { action: 'swipe', x: cx, y: Math.round(height * 0.72), x2: cx, y2: Math.round(height * 0.28), durationMs: 300, label: 'scroll down' }
      : { action: 'swipe', x: cx, y: Math.round(height * 0.30), x2: cx, y2: Math.round(height * 0.74), durationMs: 300, label: 'scroll up' };
  }
  if (act.kind === 'done') return { action: 'done', summary: 'Action line done.' };
  if (act.kind === 'nav' && act.action === 'stop') return { action: 'done', summary: 'Stopped by action stream.' };
  return null;
}

/** Incremental newline-delimited parser emitting plain actions as tokens stream in. */
export class StreamingActionBuffer {
  private buf = '';
  private width: number;
  private height: number;

  constructor(width = 1080, height = 2400) {
    this.width = width;
    this.height = height;
  }

  push(delta: string): StreamingAction[] {
    this.buf += delta;
    const out: StreamingAction[] = [];
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      const act = parseStreamingActionLine(line, this.width, this.height);
      if (act) out.push(act);
    }
    return out;
  }

  flush(): StreamingAction[] {
    const tail = this.buf;
    this.buf = '';
    const act = parseStreamingActionLine(tail, this.width, this.height);
    return act ? [act] : [];
  }
}

// ------------------------------------------------ 3. Smart Tap Safety & Grouping
const STATIC_KEYPAD_PKG_RE =
  /calculator|calc|dialer|phone\.ui|contacts\.dialer|keypad|numpad|keyboard|inputmethod|gboard|latinime/i;

export function isStaticKeypadLayout(screenText: string, pkg = ''): boolean {
  if (STATIC_KEYPAD_PKG_RE.test(pkg || '')) return true;
  const t = screenText || '';
  if (/\b(calculator|keypad|dial pad|numpad|clear|backspace)\b/i.test(t) && /[0-9].*[0-9].*[0-9]/.test(t)) {
    return true;
  }
  // Classic digit-cluster heuristic (e.g. 1 2 3 4 5 6 7 8 9 0 all visible).
  const digits = new Set((t.match(/\d/g) ?? []).filter(Boolean));
  return digits.size >= 8 && /[+\-×÷=/*]/.test(t);
}

/**
 * Safely group consecutive tap steps when operating on a static layout (like a
 * calculator/keypad) so digits can replay rapidly without unnecessary re-captures.
 * Non-static layouts keep every step isolated (group size 1).
 */
export function groupConsecutiveTaps(steps: VisualMacroStep[], isStatic: boolean): VisualMacroStep[][] {
  if (!steps.length) return [];
  if (!isStatic) return steps.map((s) => [s]);
  const groups: VisualMacroStep[][] = [];
  for (const s of steps) {
    const last = groups[groups.length - 1];
    if (s.action === 'tap' && last && last[0]?.action === 'tap') {
      last.push(s);
    } else {
      groups.push([s]);
    }
  }
  return groups;
}

export function isSnapshotStale(capturedAtMs: number, nowMs = Date.now()): boolean {
  return Math.max(0, nowMs - capturedAtMs) >= STALE_SNAPSHOT_MS;
}

export type UnchangedCoordTap = { x: number; y: number; sig: string };

/**
 * Auto-stop guard: outside keyboards/keypads, if two consecutive coordinate taps
 * within `NEARBY_TAP_PX` left the screen controls unchanged, block a 3rd attempt.
 */
export function shouldStopNearbyUnchangedTaps(
  recentUnchanged: UnchangedCoordTap[],
  next: UnchangedCoordTap,
  isStaticLayout: boolean,
): boolean {
  if (isStaticLayout) return false;
  if (recentUnchanged.length < 2) return false;
  const a = recentUnchanged[recentUnchanged.length - 2];
  const b = recentUnchanged[recentUnchanged.length - 1];
  const dist = (p: UnchangedCoordTap, q: UnchangedCoordTap) => Math.hypot(p.x - q.x, p.y - q.y);
  return a.sig === b.sig && b.sig === next.sig && dist(a, next) <= NEARBY_TAP_PX && dist(b, next) <= NEARBY_TAP_PX;
}

// ------------------------------------------------ 3-Second Cancel Countdown (Risky Actions)
export type RiskyCountdownState = {
  active: boolean;
  label: string;
  secondsLeft: number;
};

let countdownState: RiskyCountdownState = { active: false, label: '', secondsLeft: 0 };
let countdownAbort: (() => void) | null = null;
const countdownListeners = new Set<(s: RiskyCountdownState) => void>();

function emitCountdown(next: RiskyCountdownState): void {
  countdownState = next;
  for (const fn of countdownListeners) fn(next);
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(RISKY_COUNTDOWN_EVENT, { detail: next }));
    }
  } catch {
    /* non-browser / test */
  }
}

export function getRiskyCountdown(): RiskyCountdownState {
  return countdownState;
}

export function subscribeRiskyCountdown(fn: (s: RiskyCountdownState) => void): () => void {
  countdownListeners.add(fn);
  fn(countdownState);
  return () => {
    countdownListeners.delete(fn);
  };
}

/** Cancel any active 3-second risky-action countdown immediately. */
export function cancelRiskyCountdown(): boolean {
  if (!countdownState.active) return false;
  const abort = countdownAbort;
  countdownAbort = null;
  emitCountdown({ active: false, label: '', secondsLeft: 0 });
  abort?.();
  return true;
}

/**
 * Wait `durationMs` (default 3000ms) displaying a live Cancel/Stop countdown.
 * Returns `true` if the countdown completed uncancelled, `false` if cancelled.
 */
export function runRiskyCountdown(
  label: string,
  opts: { durationMs?: number; onOverlay?: (active: boolean, text?: string) => void } = {},
): Promise<boolean> {
  cancelRiskyCountdown();
  const totalMs = Math.max(0, opts.durationMs ?? RISKY_COUNTDOWN_MS);
  if (totalMs === 0) return Promise.resolve(true);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const endAt = Date.now() + totalMs;

    const finish = (proceed: boolean) => {
      if (settled) return;
      settled = true;
      clearInterval(tickTimer);
      clearTimeout(doneTimer);
      if (countdownAbort === onCancel) countdownAbort = null;
      emitCountdown({ active: false, label: '', secondsLeft: 0 });
      opts.onOverlay?.(false);
      resolve(proceed);
    };

    const onCancel = () => finish(false);
    countdownAbort = onCancel;

    const updateTick = () => {
      const secs = Math.max(1, Math.ceil((endAt - Date.now()) / 1000));
      emitCountdown({ active: true, label, secondsLeft: secs });
      opts.onOverlay?.(true, `CANCEL ${secs}s`);
    };

    updateTick();
    const tickTimer = setInterval(updateTick, 250);
    const doneTimer = setTimeout(() => finish(true), totalMs);
  });
}

// ------------------------------------------------ 4. Diagnostics — Recent Taps Log (Max 20)
export type RecentTapEntry = {
  id: string;
  ts: number;
  target: string;
  x?: number;
  y?: number;
  screenAgeMs: number;
  outcome: 'ok' | 'changed' | 'unchanged' | 'blocked_repeat' | 'refreshed' | 'error';
  pkg?: string;
};

let recentTaps: RecentTapEntry[] = [];
const tapListeners = new Set<(rows: RecentTapEntry[]) => void>();

function emitTaps(): void {
  const snap = [...recentTaps];
  for (const fn of tapListeners) fn(snap);
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(RECENT_TAPS_EVENT, { detail: snap }));
    }
  } catch {
    /* non-browser / test */
  }
}

export function recordRecentTap(entry: Omit<RecentTapEntry, 'id' | 'ts'>): RecentTapEntry {
  const row: RecentTapEntry = {
    ...entry,
    target: (entry.target || 'coord tap').slice(0, 60),
    screenAgeMs: Math.max(0, Math.round(entry.screenAgeMs || 0)),
    id: `tap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ts: Date.now(),
  };
  recentTaps = [row, ...recentTaps].slice(0, MAX_RECENT_TAPS);
  emitTaps();
  return row;
}

export function getRecentTaps(): RecentTapEntry[] {
  return [...recentTaps];
}

export function clearRecentTaps(): void {
  recentTaps = [];
  emitTaps();
}

export function subscribeRecentTaps(fn: (rows: RecentTapEntry[]) => void): () => void {
  tapListeners.add(fn);
  fn([...recentTaps]);
  return () => {
    tapListeners.delete(fn);
  };
}

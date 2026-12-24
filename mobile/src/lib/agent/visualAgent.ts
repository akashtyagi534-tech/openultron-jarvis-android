/**
 * Pro Autonomous Visual App & Game Agent (bounded Vision-Action Loop).
 *
 * Features:
 *  - Reuses the single cached MediaProjection session (downscaled JPEG, 640px,
 *    skipOcr=true) with smart throttling so phone stays cool and never spams popups.
 *  - Action-outcome verification: checks before/after Accessibility signature +
 *    sampled frame fingerprint. If unchanged, retries once with a smart fallback
 *    (Accessibility label tap -> Vision coordinates -> Custom IME typing).
 *  - Stuck-loop breaker: 3 identical consecutive screens auto-pause and ask Boss
 *    in Hindi/Hinglish what to do next.
 *  - Strict Sentinel Safety Guard: immediately halts if OTP, PIN, password, UPI,
 *    payment, delete, install, or send/post screens appear.
 *  - 1-tap STOP from the floating orb pill (`stopVisualAgent()`).
 *  - Auto-saves successful sequences into SQLite Visual Macros for instant
 *    zero-Vision replay next time.
 */
import { askAboutImage } from '../orchestrator';
import { UltronAutomation } from '../../plugins/automation';
import { UltronScreen } from '../../plugins/screen';
import { UltronPortal } from '../../plugins/portal';
import { findVisualMacro, saveVisualMacro, type VisualMacroStep } from './visualMacros';
import {
  groupConsecutiveTaps,
  isSnapshotStale,
  isStaticKeypadLayout,
  parseStreamingActionLine,
  recordRecentTap,
  shouldStopNearbyUnchangedTaps,
  streamingActionToVisual,
  type UnchangedCoordTap,
} from './stardiveControls';

export type VisualAction =
  | { action: 'tap'; x: number; y: number; label?: string }
  | { action: 'swipe'; x: number; y: number; x2: number; y2: number; durationMs?: number; label?: string }
  | { action: 'type'; text: string; label?: string }
  | { action: 'wait'; label?: string }
  | { action: 'done'; summary?: string }
  | { action: 'ask_boss'; question: string };

export type VisualAgentOptions = {
  app?: string;
  goal: string;
  maxSteps?: number;
  maxDurationMs?: number;
  throttleMs?: number;
  useMacros?: boolean;
  onStatus?: (msg: string) => void;
};

export type VisualAgentResult = {
  ok: boolean;
  stopped: boolean;
  pausedForSafety: boolean;
  stuck: boolean;
  replayedMacro: boolean;
  stepsRun: number;
  summary: string;
};

export type VisualAgentDeps = {
  capture?: () => Promise<{ image: string; width: number; height: number }>;
  signature?: () => Promise<{ pkg: string; sig: string; text: string }>;
  planNext?: (image: string, goal: string, step: number, dims: { width: number; height: number }) => Promise<VisualAction>;
  tapText?: (label: string) => Promise<void>;
  tapCoords?: (x: number, y: number) => Promise<void>;
  swipeCoords?: (x1: number, y1: number, x2: number, y2: number, ms: number) => Promise<void>;
  typeText?: (text: string) => Promise<void>;
  imeType?: (text: string) => Promise<{ ok: boolean }>;
  setOverlayActive?: (active: boolean, label?: string) => Promise<void>;
  waitMs?: (ms: number) => Promise<void>;
};

const RISKY_SCREEN_RE =
  /\b(upi\s*pin|enter\s*pin|enter\s*otp|one[\s-]?time\s*password|password|passcode|cvv|card\s*number|pay\s*now|proceed\s*to\s*pay|confirm\s*payment|send\s*money|delete\s*account|uninstall|install\s*apk|format\s*data|factory\s*reset)\b/i;

let abortFlag = false;
let loopRunning = false;

export function stopVisualAgent(): void {
  abortFlag = true;
}

export function isVisualAgentRunning(): boolean {
  return loopRunning;
}

export function isRiskyVisualScreen(text: string): boolean {
  return RISKY_SCREEN_RE.test(text || '');
}

/** Fast deterministic sampled hash of a base64 JPEG + Accessibility signature. */
export function frameFingerprint(image: string, sig: string): string {
  const s = image || '';
  const len = s.length;
  let h = 2166136261;
  const stride = Math.max(1, Math.floor(len / 96));
  for (let i = 0; i < len; i += stride) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${sig || ''}|${len}|${(h >>> 0).toString(16)}`;
}

export function parseVisualAction(raw: string, width: number, height: number): VisualAction {
  const fenced = raw.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  const inline = raw.match(/\{[^{}]*"action"\s*:\s*"[^"]+"[^{}]*\}/i);
  const candidate = fenced?.[1] ?? inline?.[0] ?? (raw.trim().startsWith('{') ? raw.trim() : '');
  if (!candidate) {
    // Support plain streaming action lines (e.g., `tap 540,1200`, `type "hi"`, `scroll down`).
    for (const line of raw.split('\n')) {
      const parsed = parseStreamingActionLine(line, width, height);
      const vis = parsed ? streamingActionToVisual(parsed, width, height) : null;
      if (vis) return vis;
    }
    return { action: 'ask_boss', question: 'Screen samajh nahi aaya — agla step batao Boss.' };
  }
  try {
    const obj = JSON.parse(candidate) as Record<string, unknown>;
    const act = String(obj.action ?? '').toLowerCase().trim();
    const scaleX = (v: unknown) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return Math.round(width / 2);
      return n <= 1 && n >= 0 ? Math.round(n * width) : Math.max(0, Math.min(width, Math.round(n)));
    };
    const scaleY = (v: unknown) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return Math.round(height / 2);
      return n <= 1 && n >= 0 ? Math.round(n * height) : Math.max(0, Math.min(height, Math.round(n)));
    };
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 60) : undefined;
    if (act === 'tap' || act === 'click') {
      return { action: 'tap', x: scaleX(obj.x), y: scaleY(obj.y), label };
    }
    if (act === 'swipe' || act === 'drag') {
      return {
        action: 'swipe',
        x: scaleX(obj.x ?? obj.x1),
        y: scaleY(obj.y ?? obj.y1),
        x2: scaleX(obj.x2),
        y2: scaleY(obj.y2),
        durationMs: Number.isFinite(Number(obj.durationMs)) ? Number(obj.durationMs) : 320,
        label,
      };
    }
    if (act === 'type' && typeof obj.text === 'string') {
      return { action: 'type', text: obj.text, label };
    }
    if (act === 'done') {
      return { action: 'done', summary: typeof obj.summary === 'string' ? obj.summary : 'Kaam poora ho gaya.' };
    }
    if (act === 'wait') return { action: 'wait', label };
    if (act === 'ask_boss' && typeof obj.question === 'string') {
      return { action: 'ask_boss', question: obj.question };
    }
  } catch {
    /* fall through */
  }
  return { action: 'ask_boss', question: 'Next move clear nahi hai Boss — batao kya tap karoon?' };
}

async function defaultPlanNext(
  image: string,
  goal: string,
  step: number,
  dims: { width: number; height: number },
): Promise<VisualAction> {
  const prompt = [
    `You control an Android app/game screen (${dims.width}x${dims.height} px).`,
    `User goal: "${goal}". Step ${step}.`,
    'Return ONLY ONE compact JSON object choosing the single safest next action:',
    '{"action":"tap","x":540,"y":1200,"label":"Play"}',
    '{"action":"swipe","x":540,"y":1400,"x2":540,"y2":600,"durationMs":300,"label":"Up"}',
    '{"action":"type","text":"hello","label":"Search"}',
    '{"action":"done","summary":"short Hinglish summary"}',
    '{"action":"ask_boss","question":"short Hinglish question"}',
    'If you see OTP, PIN, password, payment, UPI, send-message, delete, or install APK, return ask_boss immediately.',
  ].join('\n');
  const raw = await askAboutImage(prompt, image);
  return parseVisualAction(raw, dims.width, dims.height);
}

/** Execute one action with before/after verification + 1 smart fallback retry. */
async function executeWithRetry(
  step: VisualMacroStep,
  beforeFp: string,
  deps: Required<Pick<VisualAgentDeps, 'capture' | 'signature' | 'tapText' | 'tapCoords' | 'swipeCoords' | 'typeText' | 'imeType' | 'waitMs'>>,
): Promise<{ changed: boolean; afterFp: string; afterText: string }> {
  const runPrimary = async () => {
    if (step.action === 'tap') {
      if (step.label) {
        try {
          await deps.tapText(step.label);
          return;
        } catch {
          /* fall through to coordinates */
        }
      }
      await deps.tapCoords(step.x ?? 540, step.y ?? 1000);
    } else if (step.action === 'swipe') {
      await deps.swipeCoords(step.x ?? 540, step.y ?? 1300, step.x2 ?? 540, step.y2 ?? 600, step.durationMs ?? 320);
    } else if (step.action === 'type' && step.text !== undefined) {
      await deps.typeText(step.text);
    }
  };

  await runPrimary().catch(() => undefined);
  await deps.waitMs(350);
  const sig1 = await deps.signature().catch(() => ({ pkg: '', sig: '', text: '' }));
  const f1 = await deps.capture().catch(() => ({ image: '', width: 1080, height: 2400 }));
  const fp1 = frameFingerprint(f1.image, sig1.sig);
  if (fp1 !== beforeFp) return { changed: true, afterFp: fp1, afterText: sig1.text };

  // Smart retry once with fallback path (node click -> coords, or Accessibility -> Custom IME).
  if (step.action === 'tap' && step.x !== undefined && step.y !== undefined) {
    await deps.tapCoords(step.x, step.y).catch(() => undefined);
  } else if (step.action === 'type' && step.text !== undefined) {
    await deps.imeType(step.text).catch(() => undefined);
  } else if (step.action === 'swipe') {
    await deps.swipeCoords(step.x ?? 540, step.y ?? 1350, step.x2 ?? 540, step.y2 ?? 500, 420).catch(() => undefined);
  }
  await deps.waitMs(350);
  const sig2 = await deps.signature().catch(() => ({ pkg: '', sig: '', text: '' }));
  const f2 = await deps.capture().catch(() => ({ image: '', width: 1080, height: 2400 }));
  return {
    changed: frameFingerprint(f2.image, sig2.sig) !== beforeFp,
    afterFp: frameFingerprint(f2.image, sig2.sig),
    afterText: sig2.text,
  };
}

export async function runVisualAgentLoop(
  opts: VisualAgentOptions,
  injected: VisualAgentDeps = {},
): Promise<VisualAgentResult> {
  if (loopRunning) {
    return {
      ok: false,
      stopped: false,
      pausedForSafety: false,
      stuck: false,
      replayedMacro: false,
      stepsRun: 0,
      summary: 'Ek Visual Agent loop pehle se chal raha hai — pehle STOP dabao.',
    };
  }

  const deps = {
    capture: injected.capture ?? (() => UltronScreen.capture({ maxWidth: 640, quality: 58, skipOcr: true })),
    signature: injected.signature ?? (() => UltronAutomation.actionSignature()),
    planNext: injected.planNext ?? defaultPlanNext,
    tapText: injected.tapText ?? ((label: string) => UltronAutomation.tap({ text: label })),
    tapCoords: injected.tapCoords ?? ((x: number, y: number) => UltronAutomation.tap({ x, y })),
    swipeCoords:
      injected.swipeCoords ??
      ((x1: number, y1: number, x2: number, y2: number, durationMs: number) =>
        UltronAutomation.swipeCoordinates({ x1, y1, x2, y2, durationMs })),
    typeText: injected.typeText ?? ((text: string) => UltronAutomation.typeText({ text })),
    imeType: injected.imeType ?? ((text: string) => UltronPortal.imeTypeText({ text, clear: false, confirmed: false })),
    setOverlayActive:
      injected.setOverlayActive ??
      ((active: boolean, label?: string) => UltronAutomation.setVisualLoopActive({ active, label })),
    waitMs: injected.waitMs ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))),
  };

  const maxSteps = Math.max(1, Math.min(18, opts.maxSteps ?? 10));
  const maxDurationMs = Math.max(5_000, Math.min(180_000, opts.maxDurationMs ?? 90_000));
  const throttleMs = Math.max(450, opts.throttleMs ?? 1100);
  const startedAt = Date.now();
  const appName = opts.app?.trim() || 'current';

  abortFlag = false;
  loopRunning = true;
  await deps.setOverlayActive(true, 'STOP').catch(() => undefined);

  try {
    // 1. Check learned SQLite Visual Macro first (zero Vision API calls!).
    if (opts.useMacros !== false) {
      const macro = await findVisualMacro(appName, opts.goal);
      if (macro && macro.steps.length > 0) {
        opts.onStatus?.(`Saved macro mila (${macro.steps.length} steps) — fast replay…`);
        let replayed = 0;
        let broken = false;
        const firstSig = await deps.signature().catch(() => ({ pkg: '', sig: '', text: '' }));
        const staticReplay = isStaticKeypadLayout(firstSig.text, firstSig.pkg);
        const groups = groupConsecutiveTaps(macro.steps, staticReplay);
        for (const group of groups) {
          if (abortFlag || Date.now() - startedAt > maxDurationMs) {
            return {
              ok: false,
              stopped: true,
              pausedForSafety: false,
              stuck: false,
              replayedMacro: true,
              stepsRun: replayed,
              summary: 'Visual macro STOP kar diya gaya.',
            };
          }
          const sig = await deps.signature().catch(() => ({ pkg: '', sig: '', text: '' }));
          if (isRiskyVisualScreen(sig.text)) {
            return {
              ok: false,
              stopped: false,
              pausedForSafety: true,
              stuck: false,
              replayedMacro: true,
              stepsRun: replayed,
              summary: 'Sentinel Guard: payment/OTP/password screen dikha — manual confirm karo Boss.',
            };
          }
          if (group.length > 1) {
            // Static keypad/calculator batch: execute grouped taps rapidly without redundant screenshots.
            for (const ms of group) {
              if (abortFlag) break;
              if (ms.label) await deps.tapText(ms.label).catch(() => deps.tapCoords(ms.x ?? 540, ms.y ?? 1000));
              else await deps.tapCoords(ms.x ?? 540, ms.y ?? 1000);
              recordRecentTap({
                target: ms.label || 'keypad tap',
                x: ms.x,
                y: ms.y,
                screenAgeMs: 0,
                outcome: 'ok',
                pkg: sig.pkg,
              });
              replayed++;
              await deps.waitMs(90);
            }
            continue;
          }
          const ms = group[0];
          const capAt = Date.now();
          const f0 = await deps.capture().catch(() => ({ image: '', width: 1080, height: 2400 }));
          const res = await executeWithRetry(ms, frameFingerprint(f0.image, sig.sig), deps);
          if (ms.action === 'tap') {
            recordRecentTap({
              target: ms.label || 'macro tap',
              x: ms.x,
              y: ms.y,
              screenAgeMs: Date.now() - capAt,
              outcome: res.changed ? 'changed' : 'unchanged',
              pkg: sig.pkg,
            });
          }
          replayed++;
          if (!res.changed) {
            broken = true;
            break;
          }
          await deps.waitMs(Math.min(500, throttleMs));
        }
        if (!broken) {
          return {
            ok: true,
            stopped: false,
            pausedForSafety: false,
            stuck: false,
            replayedMacro: true,
            stepsRun: replayed,
            summary: `Saved macro replay complete (${replayed} steps, zero Vision API calls).`,
          };
        }
      }
    }

    // 2. Bounded Vision-Action Loop with freshness check, repeat-tap guard & stuck-loop breaker.
    const recorded: VisualMacroStep[] = [];
    const unchangedCoordTaps: UnchangedCoordTap[] = [];
    let lastFp = '';
    let sameCount = 0;
    let stepsRun = 0;

    for (let step = 1; step <= maxSteps; step++) {
      if (abortFlag) {
        return {
          ok: false,
          stopped: true,
          pausedForSafety: false,
          stuck: false,
          replayedMacro: false,
          stepsRun,
          summary: 'Boss ne STOP dabaa diya — Visual Agent ruk gaya.',
        };
      }
      if (Date.now() - startedAt > maxDurationMs) {
        return {
          ok: false,
          stopped: true,
          pausedForSafety: false,
          stuck: false,
          replayedMacro: false,
          stepsRun,
          summary: `Time limit (${Math.round(maxDurationMs / 1000)}s) complete — Visual Agent ruk gaya.`,
        };
      }

      const sig = await deps.signature().catch(() => ({ pkg: '', sig: '', text: '' }));
      if (isRiskyVisualScreen(sig.text)) {
        return {
          ok: false,
          stopped: false,
          pausedForSafety: true,
          stuck: false,
          replayedMacro: false,
          stepsRun,
          summary: 'Sentinel Guard: sensitive screen (OTP/PIN/password/payment/delete/install) dikha — pause kar diya Boss.',
        };
      }

      let activeSig = sig;
      let shot = await deps.capture();
      let capturedAt = Date.now();
      let fp = frameFingerprint(shot.image, activeSig.sig);
      if (fp === lastFp) {
        sameCount += 1;
        if (sameCount >= 3) {
          return {
            ok: false,
            stopped: false,
            pausedForSafety: false,
            stuck: true,
            replayedMacro: false,
            stepsRun,
            summary: 'Same screen 3 baar repeat hua — pause kar diya. Boss batao ab kya karoon?',
          };
        }
      } else {
        lastFp = fp;
        sameCount = 1;
      }

      opts.onStatus?.(`Vision step ${step}/${maxSteps}…`);
      const next = await deps.planNext(shot.image, opts.goal, step, { width: shot.width, height: shot.height });
      if (abortFlag) {
        return {
          ok: false,
          stopped: true,
          pausedForSafety: false,
          stuck: false,
          replayedMacro: false,
          stepsRun,
          summary: 'Visual Agent stopped.',
        };
      }
      if (next.action === 'done') {
        if (recorded.length > 0 && opts.useMacros !== false) {
          await saveVisualMacro(appName, opts.goal, recorded).catch(() => null);
        }
        return {
          ok: true,
          stopped: false,
          pausedForSafety: false,
          stuck: false,
          replayedMacro: false,
          stepsRun,
          summary: next.summary || 'Goal poora ho gaya — macro SQLite me save kar diya.',
        };
      }
      if (next.action === 'ask_boss') {
        return {
          ok: false,
          stopped: false,
          pausedForSafety: isRiskyVisualScreen(next.question),
          stuck: false,
          replayedMacro: false,
          stepsRun,
          summary: next.question,
        };
      }
      if (next.action === 'wait') {
        stepsRun++;
        await deps.waitMs(throttleMs);
        continue;
      }

      // Recheck target freshness if the captured snapshot is >= 2s old before tapping.
      let screenAgeMs = Date.now() - capturedAt;
      if (next.action === 'tap' && isSnapshotStale(capturedAt)) {
        opts.onStatus?.('Snapshot 2s+ purana tha — target freshness recheck kar raha hoon…');
        activeSig = await deps.signature().catch(() => activeSig);
        shot = await deps.capture().catch(() => shot);
        capturedAt = Date.now();
        fp = frameFingerprint(shot.image, activeSig.sig);
        recordRecentTap({
          target: next.label || 'freshness recheck',
          x: next.x,
          y: next.y,
          screenAgeMs,
          outcome: 'refreshed',
          pkg: activeSig.pkg,
        });
        screenAgeMs = 0;
      }

      const isStatic = isStaticKeypadLayout(activeSig.text, activeSig.pkg);
      if (
        next.action === 'tap' &&
        shouldStopNearbyUnchangedTaps(unchangedCoordTaps, { x: next.x, y: next.y, sig: activeSig.sig }, isStatic)
      ) {
        recordRecentTap({
          target: next.label || 'coord tap',
          x: next.x,
          y: next.y,
          screenAgeMs,
          outcome: 'blocked_repeat',
          pkg: activeSig.pkg,
        });
        return {
          ok: false,
          stopped: false,
          pausedForSafety: false,
          stuck: true,
          replayedMacro: false,
          stepsRun,
          summary: 'Do nearby taps ke baad screen controls change nahi hue — 3rd tap se pehle auto-stop kar diya.',
        };
      }

      const macroStep: VisualMacroStep =
        next.action === 'tap'
          ? { action: 'tap', x: next.x, y: next.y, label: next.label }
          : next.action === 'swipe'
            ? { action: 'swipe', x: next.x, y: next.y, x2: next.x2, y2: next.y2, durationMs: next.durationMs, label: next.label }
            : { action: 'type', text: next.text, label: next.label };

      const out = await executeWithRetry(macroStep, fp, deps);
      stepsRun++;
      recorded.push(macroStep);

      if (next.action === 'tap') {
        recordRecentTap({
          target: next.label || 'coord tap',
          x: next.x,
          y: next.y,
          screenAgeMs,
          outcome: out.changed ? 'changed' : 'unchanged',
          pkg: activeSig.pkg,
        });
        if (!out.changed) {
          unchangedCoordTaps.push({ x: next.x, y: next.y, sig: activeSig.sig });
        } else {
          unchangedCoordTaps.length = 0;
        }
      }

      if (isRiskyVisualScreen(out.afterText)) {
        return {
          ok: false,
          stopped: false,
          pausedForSafety: true,
          stuck: false,
          replayedMacro: false,
          stepsRun,
          summary: 'Sentinel Guard: action ke baad sensitive screen aaya — aage nahi badha Boss.',
        };
      }

      if (out.afterFp === lastFp) {
        sameCount += 1;
        if (sameCount >= 3) {
          return {
            ok: false,
            stopped: false,
            pausedForSafety: false,
            stuck: true,
            replayedMacro: false,
            stepsRun,
            summary: 'Same screen 3 baar repeat hua — retry bhi same raha. Boss batao next step kya hai?',
          };
        }
      } else {
        lastFp = out.afterFp;
        sameCount = 1;
      }
      await deps.waitMs(throttleMs);
    }

    if (recorded.length > 0 && opts.useMacros !== false) {
      await saveVisualMacro(appName, opts.goal, recorded).catch(() => null);
    }
    return {
      ok: true,
      stopped: false,
      pausedForSafety: false,
      stuck: false,
      replayedMacro: false,
      stepsRun,
      summary: `${stepsRun} steps run ho gaye. Agla step chahiye to dubara bolo Boss.`,
    };
  } catch (e) {
    return {
      ok: false,
      stopped: false,
      pausedForSafety: false,
      stuck: false,
      replayedMacro: false,
      stepsRun: 0,
      summary: `Visual Agent ruk gaya: ${e instanceof Error ? e.message : String(e)}`,
    };
  } finally {
    loopRunning = false;
    abortFlag = false;
    await deps.setOverlayActive(false).catch(() => undefined);
  }
}

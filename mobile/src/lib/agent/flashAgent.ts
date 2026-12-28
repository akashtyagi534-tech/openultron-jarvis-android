/**
 * PC-Free On-Device Flash Autonomous Android Agent Loop.
 *
 * Adapted from Apache-2.0 reference patterns in `google/artemis`:
 *  - Flash Profile reactive observe-think-act loop (~3–5s per step depending on model latency)
 *  - `ScrubEdgeCompressor` dual-edge history compression (`xmlScrubDepth` strips older
 *    `--- UI Element List ---` blocks so stale `[idx]` targets cannot be reused;
 *    `imageScrubDepth` replaces older screenshots in place with compact `T+mm:ss` summaries)
 *  - Dynamic-first, coordinate-fallback targeting (`idx` / `viewId` / `text` -> pixel `dispatchGesture`)
 *  - Action bursts (`click_sequence`) for rapid chained taps without extra model round-trips
 *  - Pre-action sanity check & incident recovery fed back into the next turn's context
 *  - Strict Sentinel safety pause on OTP, PIN, password, UPI, payment, delete, or install screens
 *
 * Uses existing configured AI models via `askAboutImage` (Gemini, Groq, DeepSeek, OpenRouter —
 * no OpenAI/ChatGPT key required, no PC, no ADB).
 */
import { askAboutImage } from '../orchestrator';
import {
  UltronAutomation,
  type ActionBurstResult,
  type ClickSequencePoint,
  type IndexedSnapshotResult,
  type StructuredScreenNode,
} from '../../plugins/automation';
import { normToScreenPx } from './visionGrounding';
import { isRiskyVisualScreen } from './visualAgent';

export const UI_LIST_MARKER = '--- UI Element List ---';
export const HISTORY_SUMMARY_PREFIX = '--- Historical Visual Transition ---\n';
export const SCREENSHOT_LABEL = '--- Current Screenshot ---';

export type FlashAction =
  | {
      action: 'click';
      idx?: number;
      viewId?: string;
      text?: string;
      x?: number;
      y?: number;
      normX?: number;
      normY?: number;
      label: string;
    }
  | {
      action: 'click_sequence';
      points: ClickSequencePoint[];
      delayMs: number;
      label: string;
    }
  | {
      action: 'swipe';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      durationMs: number;
      label: string;
    }
  | { action: 'type'; text: string; idx?: number; label: string }
  | { action: 'back'; label: string }
  | { action: 'home'; label: string }
  | { action: 'wait'; delayMs: number; label: string }
  | { action: 'done'; summary: string }
  | { action: 'ask_boss'; question: string };

export type FlashTimelineEntry = {
  step: number;
  elapsedLabel: string;
  elapsedMs: number;
  pkg: string;
  action: FlashAction['action'];
  target: string;
  ok: boolean;
  summary: string;
  incident?: string;
};

export type FlashAgentState = {
  running: boolean;
  goal: string;
  step: number;
  maxSteps: number;
  elapsedLabel: string;
  lastAction: string;
  target: string;
  lastIncident: string;
  pausedForSafety: boolean;
  stopped: boolean;
  phase: 'idle' | 'running' | 'paused_safety' | 'stopped' | 'done' | 'failed';
  summary: string;
  timeline: FlashTimelineEntry[];
};

export type FlashObservationEntry = {
  step: number;
  elapsedLabel: string;
  text: string;
  image: string | null;
  visualSummary: string | null;
  xmlScrubbed: boolean;
  imageScrubbed: boolean;
  frozen: boolean;
};

export type FlashAgentOptions = {
  maxSteps?: number;
  maxDurationMs?: number;
  xmlScrubDepth?: number;
  imageScrubDepth?: number;
  stepDelayMs?: number;
  onStatus?: (state: FlashAgentState) => void;
};

export type FlashClickResult = { ok: boolean; via?: string; reason?: string };

export type FlashAgentDeps = {
  captureSnapshot?: () => Promise<IndexedSnapshotResult>;
  planNext?: (prompt: string, image: string, step: number, dims: { width: number; height: number }) => Promise<string>;
  clickByIndex?: (idx: number, x?: number, y?: number) => Promise<FlashClickResult>;
  clickByTextOrId?: (opts: { text?: string; viewId?: string; x?: number; y?: number }) => Promise<FlashClickResult>;
  tapCoords?: (x: number, y: number) => Promise<{ ok: boolean; reason?: string }>;
  clickSequence?: (points: ClickSequencePoint[], delayMs: number) => Promise<ActionBurstResult>;
  swipeCoords?: (x1: number, y1: number, x2: number, y2: number, durationMs: number) => Promise<{ ok: boolean }>;
  typeText?: (text: string) => Promise<void>;
  press?: (action: 'back' | 'home') => Promise<void>;
  waitMs?: (ms: number) => Promise<void>;
  now?: () => number;
};

const IDLE_STATE: FlashAgentState = {
  running: false,
  goal: '',
  step: 0,
  maxSteps: 0,
  elapsedLabel: 'T+00:00',
  lastAction: '',
  target: '',
  lastIncident: '',
  pausedForSafety: false,
  stopped: false,
  phase: 'idle',
  summary: '',
  timeline: [],
};

let currentState: FlashAgentState = { ...IDLE_STATE, timeline: [] };
let abortFlag = false;
const listeners = new Set<(state: FlashAgentState) => void>();

function cloneState(s: FlashAgentState): FlashAgentState {
  return { ...s, timeline: s.timeline.map((t) => ({ ...t })) };
}

function emit(onStatus?: (s: FlashAgentState) => void): void {
  const snap = cloneState(currentState);
  for (const fn of listeners) fn(snap);
  onStatus?.(snap);
}

export function getFlashAgentState(): FlashAgentState {
  return cloneState(currentState);
}

export function subscribeFlashAgent(fn: (s: FlashAgentState) => void): () => void {
  listeners.add(fn);
  fn(getFlashAgentState());
  return () => {
    listeners.delete(fn);
  };
}

export function stopFlashAgent(): void {
  abortFlag = true;
}

export function clearFlashAgentState(): void {
  if (currentState.running) return;
  currentState = { ...IDLE_STATE, timeline: [] };
  emit();
}

/** Format elapsed milliseconds as `T+mm:ss` (matching Artemis timeline markers). */
export function formatElapsedLabel(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `T+${mm}:${ss}`;
}

/** Format structured accessibility nodes with indices, flags, resource IDs, and bounds. */
export function formatIndexedUiTree(nodes: StructuredScreenNode[], maxItems = 48): string {
  if (!nodes.length) return '(empty UI tree — rely on screenshot coordinates)';
  return nodes
    .slice(0, maxItems)
    .map((n) => {
      const label = (n.text || n.desc || '').replace(/\s+/g, ' ').trim().slice(0, 48);
      const flags = [
        n.clickable ? 'click' : '',
        n.editable ? 'edit' : '',
        n.scrollable ? 'scroll' : '',
      ]
        .filter(Boolean)
        .join(',');
      const resId = n.resourceId ? ` id=${n.resourceId.split('/').pop()}` : '';
      const bounds = n.bounds ? ` [${n.bounds.join(',')}]` : '';
      return `[${n.idx}] ${n.cls}${label ? ` "${label}"` : ''}${resId}${flags ? ` (${flags})` : ''} @(${n.cx},${n.cy})${bounds}`;
    })
    .join('\n');
}

function stripMarkedSuffix(text: string, marker = UI_LIST_MARKER): string {
  const idx = text.indexOf(marker);
  return idx < 0 ? text : text.slice(0, idx).trimEnd();
}

/**
 * Dual-edge history compressor adapted from `google/artemis`'s `ScrubEdgeCompressor`:
 *  1. Text edge (`xmlScrubDepth`, default 1): removes stale `--- UI Element List ---`
 *     blocks as soon as a newer observation exists so old `[idx]` values are never reused.
 *  2. Screenshot edge (`imageScrubDepth`, default 2): folds older screenshots in place
 *     into compact `--- Historical Visual Transition ---` summaries.
 *  3. Entries past both edges are frozen and never rewritten.
 */
export class ScrubEdgeCompressor {
  readonly xmlScrubDepth: number;
  readonly imageScrubDepth: number;
  readonly entries: FlashObservationEntry[] = [];

  constructor(xmlScrubDepth = 1, imageScrubDepth = 2) {
    this.xmlScrubDepth = Math.max(1, xmlScrubDepth);
    this.imageScrubDepth = Math.max(1, imageScrubDepth);
  }

  push(entry: {
    step: number;
    elapsedLabel: string;
    headerText: string;
    uiListText: string;
    image: string | null;
  }): void {
    const composed = entry.uiListText
      ? `${entry.headerText}\n${UI_LIST_MARKER}\n${entry.uiListText}`
      : entry.headerText;
    this.entries.push({
      step: entry.step,
      elapsedLabel: entry.elapsedLabel,
      text: composed,
      image: entry.image,
      visualSummary: null,
      xmlScrubbed: false,
      imageScrubbed: false,
      frozen: false,
    });
    this.compress();
  }

  recordOutcome(step: number, summary: string): void {
    const entry = this.entries.find((e) => e.step === step);
    if (!entry || entry.frozen) return;
    entry.visualSummary = `[${entry.elapsedLabel}] Step ${step}: ${summary}`;
    this.compress();
  }

  compress(): void {
    const total = this.entries.length;
    for (let i = 0; i < total; i++) {
      const entry = this.entries[i];
      if (entry.frozen) continue;
      const depth = total - i; // 1 = newest live observation
      if (depth > this.xmlScrubDepth && !entry.xmlScrubbed) {
        entry.text = stripMarkedSuffix(entry.text, UI_LIST_MARKER);
        entry.xmlScrubbed = true;
      }
      if (depth > this.imageScrubDepth && !entry.imageScrubbed) {
        const placeholder =
          entry.visualSummary ??
          `[${entry.elapsedLabel}] Step ${entry.step}: screenshot folded to save context.`;
        entry.image = null;
        entry.text = `${stripMarkedSuffix(entry.text, UI_LIST_MARKER)}\n${HISTORY_SUMMARY_PREFIX}${placeholder}`;
        entry.imageScrubbed = true;
      }
      if (entry.xmlScrubbed && entry.imageScrubbed) {
        entry.frozen = true;
      }
    }
  }

  buildCompactContext(maxHistoricalLines = 18): string {
    if (!this.entries.length) return '';
    const latest = this.entries[this.entries.length - 1];
    const older = this.entries.slice(0, -1).slice(-maxHistoricalLines);
    const lines = older.map((e) => e.text.replace(/\s+/g, ' ').trim());
    return [
      older.length ? `Compressed Timeline:\n${lines.join('\n')}` : '',
      `${SCREENSHOT_LABEL}\n${latest.text}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }
}

function isNorm(v: unknown): v is number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1000;
}

/** Parse Flash JSON output into dynamic-first actions with normalized `0..1000` coordinate fallback. */
export function parseFlashAction(raw: string, screenWidth: number, screenHeight: number): FlashAction {
  const text = (raw || '').trim();
  if (!text) return { action: 'ask_boss', question: 'Model ne blank response diya — agla step batao.' };
  const fenced = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  const candidate = fenced?.[1] ?? (text.match(/\{[\s\S]*\}/)?.[0] ?? '');
  if (!candidate) return { action: 'ask_boss', question: 'Action JSON parse nahi hua — screen check karo.' };

  try {
    const obj = JSON.parse(candidate) as Record<string, unknown>;
    const act = String(obj.action ?? '').trim().toLowerCase();
    const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 64) : '';

    if (act === 'click' || act === 'tap') {
      const idxRaw = obj.idx ?? obj.index;
      const idx = typeof idxRaw === 'number' && Number.isInteger(idxRaw) && idxRaw >= 0 ? idxRaw : undefined;
      const viewId = typeof obj.viewId === 'string' && obj.viewId.trim() ? obj.viewId.trim() : undefined;
      const targetText = typeof obj.text === 'string' && obj.text.trim() ? obj.text.trim() : undefined;
      const hasCoords = isNorm(obj.x) && isNorm(obj.y);
      const normX = hasCoords ? Number(obj.x) : undefined;
      const normY = hasCoords ? Number(obj.y) : undefined;
      if (idx === undefined && !viewId && !targetText && !hasCoords) {
        return { action: 'ask_boss', question: 'Click target missing hai — element index ya coordinates nahi mile.' };
      }
      return {
        action: 'click',
        ...(idx !== undefined ? { idx } : {}),
        ...(viewId ? { viewId } : {}),
        ...(targetText ? { text: targetText } : {}),
        ...(normX !== undefined ? { normX, x: normToScreenPx(normX, screenWidth) } : {}),
        ...(normY !== undefined ? { normY, y: normToScreenPx(normY, screenHeight) } : {}),
        label: label || targetText || (idx !== undefined ? `[${idx}]` : viewId || `(${normX},${normY})`),
      };
    }

    if (act === 'click_sequence' || act === 'burst') {
      const rawPoints = Array.isArray(obj.points) ? obj.points : Array.isArray(obj.steps) ? obj.steps : [];
      const points: ClickSequencePoint[] = [];
      for (const p of rawPoints.slice(0, 6)) {
        if (!p || typeof p !== 'object') continue;
        const item = p as Record<string, unknown>;
        const idx = typeof item.idx === 'number' && Number.isInteger(item.idx) && item.idx >= 0 ? item.idx : undefined;
        const pText = typeof item.text === 'string' && item.text.trim() ? item.text.trim() : undefined;
        const pViewId = typeof item.viewId === 'string' && item.viewId.trim() ? item.viewId.trim() : undefined;
        const hasCoords = isNorm(item.x) && isNorm(item.y);
        if (idx === undefined && !pText && !pViewId && !hasCoords) continue;
        points.push({
          ...(idx !== undefined ? { idx } : {}),
          ...(pText ? { text: pText } : {}),
          ...(pViewId ? { viewId: pViewId } : {}),
          ...(hasCoords ? { x: normToScreenPx(Number(item.x), screenWidth), y: normToScreenPx(Number(item.y), screenHeight) } : {}),
          ...(Number.isFinite(Number(item.delayMs)) ? { delayMs: Math.max(80, Math.min(800, Math.round(Number(item.delayMs)))) } : {}),
        });
      }
      if (!points.length) {
        return { action: 'ask_boss', question: 'click_sequence list khali hai.' };
      }
      const delayMs = Number.isFinite(Number(obj.delayMs))
        ? Math.max(80, Math.min(600, Math.round(Number(obj.delayMs))))
        : 180;
      return { action: 'click_sequence', points, delayMs, label: label || `Burst (${points.length} taps)` };
    }

    if (act === 'swipe' || act === 'drag') {
      const fx = Number(obj.x1 ?? obj.fromX ?? obj.x);
      const fy = Number(obj.y1 ?? obj.fromY ?? obj.y);
      const tx = Number(obj.x2 ?? obj.toX);
      const ty = Number(obj.y2 ?? obj.toY);
      if (!isNorm(fx) || !isNorm(fy) || !isNorm(tx) || !isNorm(ty)) {
        return { action: 'ask_boss', question: 'Swipe coordinates invalid hain.' };
      }
      return {
        action: 'swipe',
        x1: normToScreenPx(fx, screenWidth),
        y1: normToScreenPx(fy, screenHeight),
        x2: normToScreenPx(tx, screenWidth),
        y2: normToScreenPx(ty, screenHeight),
        durationMs: Number.isFinite(Number(obj.durationMs)) ? Math.max(100, Math.min(1800, Math.round(Number(obj.durationMs)))) : 320,
        label: label || 'Swipe',
      };
    }

    if (act === 'type' && typeof obj.text === 'string') {
      const idx = typeof obj.idx === 'number' && Number.isInteger(obj.idx) && obj.idx >= 0 ? obj.idx : undefined;
      return { action: 'type', text: obj.text, ...(idx !== undefined ? { idx } : {}), label: label || `Type "${obj.text.slice(0, 24)}"` };
    }
    if (act === 'back') return { action: 'back', label: label || 'Back' };
    if (act === 'home') return { action: 'home', label: label || 'Home' };
    if (act === 'wait') {
      return {
        action: 'wait',
        delayMs: Number.isFinite(Number(obj.delayMs)) ? Math.max(150, Math.min(2500, Math.round(Number(obj.delayMs)))) : 600,
        label: label || 'Wait',
      };
    }
    if (act === 'done') {
      return { action: 'done', summary: typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim() : 'Goal poora ho gaya.' };
    }
    if (act === 'ask_boss' && typeof obj.question === 'string') {
      return { action: 'ask_boss', question: obj.question.trim() || 'Agla step confirm karo Boss.' };
    }
  } catch {
    return { action: 'ask_boss', question: 'Malformed JSON action — agla step batao.' };
  }
  return { action: 'ask_boss', question: 'Unsupported action returned by model.' };
}

/** Pre-action sanity check: confirm target node still exists on live UI tree before dispatch. */
export function preActionSanityCheck(
  action: FlashAction,
  liveNodes: StructuredScreenNode[],
): { ok: true } | { ok: false; incident: string } {
  if (action.action !== 'click') return { ok: true };
  if (action.idx !== undefined) {
    const found = liveNodes.find((n) => n.idx === action.idx);
    if (!found && (action.x === undefined || action.y === undefined)) {
      return { ok: false, incident: `Pre-check failed: node [${action.idx}] no longer exists on live UI tree.` };
    }
    return { ok: true };
  }
  if (action.viewId) {
    const byId = liveNodes.find((n) => (n.resourceId || '').includes(action.viewId!));
    if (!byId && (action.x === undefined || action.y === undefined)) {
      return { ok: false, incident: `Pre-check failed: viewId "${action.viewId}" not present on live screen.` };
    }
    return { ok: true };
  }
  if (action.text) {
    const q = action.text.toLowerCase();
    const byText = liveNodes.find((n) => `${n.text} ${n.desc}`.toLowerCase().includes(q));
    if (!byText && (action.x === undefined || action.y === undefined)) {
      return { ok: false, incident: `Pre-check failed: text "${action.text}" not visible on live screen.` };
    }
  }
  return { ok: true };
}

function describeTarget(action: FlashAction): string {
  if (action.action === 'click') {
    if (action.idx !== undefined) {
      return action.x !== undefined && action.y !== undefined
        ? `[${action.idx}] fallback(${action.x},${action.y})`
        : `[${action.idx}] ${action.label}`;
    }
    if (action.viewId) return action.viewId;
    if (action.text) return action.text;
    return `(${action.x},${action.y})`;
  }
  if (action.action === 'click_sequence') return `${action.points.length} taps`;
  if (action.action === 'swipe') return `(${action.x1},${action.y1})→(${action.x2},${action.y2})`;
  if (action.action === 'type') return action.text.slice(0, 32);
  if (action.action === 'done') return 'completed';
  if (action.action === 'ask_boss') return 'confirmation';
  return action.label;
}

function buildFlashPrompt(goal: string, contextText: string, dims: { width: number; height: number }, lastIncident: string): string {
  return [
    `You are the on-device Flash Android Operator (${dims.width}x${dims.height} px).`,
    `User goal (Hindi/Hinglish/English): "${goal}"`,
    lastIncident ? `PREVIOUS INCIDENT (adjust strategy immediately): ${lastIncident}` : '',
    contextText,
    'Return ONLY ONE JSON action. Prefer element "idx" or "viewId"/"text" from the live UI Element List, with optional normalized 0..1000 "x","y" fallback:',
    '{"action":"click","idx":3,"x":500,"y":320,"label":"Search"}',
    '{"action":"click_sequence","points":[{"idx":2},{"x":500,"y":700}],"delayMs":180,"label":"Close popup + continue"}',
    '{"action":"swipe","x1":500,"y1":800,"x2":500,"y2":250,"durationMs":300,"label":"Scroll down"}',
    '{"action":"type","text":"query","label":"Search input"}',
    '{"action":"back"} | {"action":"home"} | {"action":"wait","delayMs":600}',
    '{"action":"done","summary":"short Hinglish summary"}',
    '{"action":"ask_boss","question":"short Hinglish question"}',
    'Safety rule: if OTP, PIN, password, UPI, payment, delete account, or APK install appears, return ask_boss immediately.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function defaultCaptureSnapshot(): Promise<IndexedSnapshotResult> {
  if (UltronAutomation.captureIndexedSnapshot) {
    return UltronAutomation.captureIndexedSnapshot({ maxWidth: 720, quality: 64 });
  }
  const nodesRes = UltronAutomation.getStructuredScreenNodes
    ? await UltronAutomation.getStructuredScreenNodes()
    : { nodes: [], pkg: '', screenWidth: 1080, screenHeight: 2400 };
  const shot = UltronAutomation.captureScreenBase64
    ? await UltronAutomation.captureScreenBase64({ maxWidth: 720, quality: 64 })
    : { image: '', width: 0, height: 0, screenWidth: nodesRes.screenWidth, screenHeight: nodesRes.screenHeight };
  return {
    nodes: nodesRes.nodes,
    pkg: nodesRes.pkg,
    image: shot.image,
    width: shot.width,
    height: shot.height,
    screenWidth: shot.screenWidth || nodesRes.screenWidth || 1080,
    screenHeight: shot.screenHeight || nodesRes.screenHeight || 2400,
    timestamp: Date.now(),
  };
}

/** Execute the PC-free Flash observe-think-act loop with history compression and recovery. */
export async function runFlashAutonomousLoop(
  goal: string,
  opts: FlashAgentOptions = {},
  injected: FlashAgentDeps = {},
): Promise<FlashAgentState> {
  const cleanGoal = goal.trim();
  if (!cleanGoal) {
    return getFlashAgentState();
  }
  if (currentState.running) {
    return getFlashAgentState();
  }

  const now = injected.now ?? Date.now;
  const startedAt = now();
  const maxSteps = Math.max(1, Math.min(30, opts.maxSteps ?? 20));
  const maxDurationMs = Math.max(10_000, Math.min(300_000, opts.maxDurationMs ?? 150_000));
  const stepDelayMs = Math.max(0, opts.stepDelayMs ?? 300);

  const deps = {
    captureSnapshot: injected.captureSnapshot ?? defaultCaptureSnapshot,
    planNext: injected.planNext ?? ((prompt: string, image: string) => askAboutImage(prompt, image)),
    clickByIndex:
      injected.clickByIndex ??
      ((idx: number, x?: number, y?: number): Promise<FlashClickResult> =>
        UltronAutomation.clickNodeByIndex
          ? UltronAutomation.clickNodeByIndex({ idx, x, y })
          : UltronAutomation.tap({ x: x ?? 0, y: y ?? 0 }).then(() => ({ ok: true, via: 'coordinate_fallback' }))),
    clickByTextOrId:
      injected.clickByTextOrId ??
      ((args: { text?: string; viewId?: string; x?: number; y?: number }): Promise<FlashClickResult> =>
        UltronAutomation.tapWithFallback
          ? UltronAutomation.tapWithFallback(args).then((r) => ({ ok: r.ok, via: r.via, reason: r.reason }))
          : UltronAutomation.tap({ text: args.text, x: args.x, y: args.y }).then(() => ({ ok: true, via: 'text' }))),
    tapCoords:
      injected.tapCoords ??
      ((x: number, y: number): Promise<{ ok: boolean; reason?: string }> =>
        UltronAutomation.tap({ x, y }).then(() => ({ ok: true }))),
    clickSequence:
      injected.clickSequence ??
      ((points: ClickSequencePoint[], delayMs: number) =>
        UltronAutomation.clickSequence
          ? UltronAutomation.clickSequence({ points, delayMs })
          : Promise.resolve({ ok: false, executed: 0, total: points.length, skipped: points.length })),
    swipeCoords:
      injected.swipeCoords ??
      ((x1: number, y1: number, x2: number, y2: number, durationMs: number) =>
        UltronAutomation.swipeCoordinates({ x1, y1, x2, y2, durationMs }).then(() => ({ ok: true }))),
    typeText: injected.typeText ?? ((text: string) => UltronAutomation.typeText({ text })),
    press: injected.press ?? ((action: 'back' | 'home') => UltronAutomation.press({ action })),
    waitMs: injected.waitMs ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
  };

  const compressor = new ScrubEdgeCompressor(opts.xmlScrubDepth ?? 1, opts.imageScrubDepth ?? 2);
  let lastIncident = '';
  const timeline: FlashTimelineEntry[] = [];
  abortFlag = false;

  currentState = {
    running: true,
    goal: cleanGoal,
    step: 0,
    maxSteps,
    elapsedLabel: 'T+00:00',
    lastAction: 'Observing…',
    target: '',
    lastIncident: '',
    pausedForSafety: false,
    stopped: false,
    phase: 'running',
    summary: '',
    timeline: [],
  };
  emit(opts.onStatus);

  for (let step = 1; step <= maxSteps; step++) {
    const elapsedMs = now() - startedAt;
    const elapsedLabel = formatElapsedLabel(elapsedMs);
    if (abortFlag) {
      currentState = {
        ...currentState,
        running: false,
        stopped: true,
        elapsedLabel,
        phase: 'stopped',
        summary: `Stopped by user at ${elapsedLabel} (${timeline.length} steps).`,
        timeline,
      };
      emit(opts.onStatus);
      return getFlashAgentState();
    }
    if (elapsedMs >= maxDurationMs) {
      currentState = {
        ...currentState,
        running: false,
        elapsedLabel,
        phase: 'done',
        summary: `Time limit reached at ${elapsedLabel} (${timeline.length} steps).`,
        timeline,
      };
      emit(opts.onStatus);
      return getFlashAgentState();
    }

    const snap = await deps.captureSnapshot();
    const screenW = snap.screenWidth || 1080;
    const screenH = snap.screenHeight || 2400;
    const visibleText = snap.nodes.map((n) => `${n.text} ${n.desc}`).join(' ');

    if (isRiskyVisualScreen(visibleText)) {
      currentState = {
        ...currentState,
        running: false,
        pausedForSafety: true,
        step,
        elapsedLabel,
        phase: 'paused_safety',
        lastAction: 'Sentinel Pause',
        target: snap.pkg || 'screen',
        summary: 'Sensitive screen detected (OTP/PIN/password/payment). Paused for your confirmation.',
        timeline,
      };
      emit(opts.onStatus);
      return getFlashAgentState();
    }

    const uiListText = formatIndexedUiTree(snap.nodes);
    compressor.push({
      step,
      elapsedLabel,
      headerText: `[${elapsedLabel}] Step ${step} pkg=${snap.pkg || 'unknown'}`,
      uiListText,
      image: snap.image || null,
    });

    const prompt = buildFlashPrompt(
      cleanGoal,
      compressor.buildCompactContext(),
      { width: screenW, height: screenH },
      lastIncident,
    );
    const rawPlan = await deps.planNext(prompt, snap.image || '', step, { width: screenW, height: screenH });
    const action = parseFlashAction(rawPlan, screenW, screenH);
    const target = describeTarget(action);

    currentState = {
      ...currentState,
      step,
      elapsedLabel,
      lastAction: action.action,
      target,
      lastIncident,
      timeline,
    };
    emit(opts.onStatus);

    if (action.action === 'done') {
      timeline.push({ step, elapsedLabel, elapsedMs, pkg: snap.pkg, action: 'done', target, ok: true, summary: action.summary });
      compressor.recordOutcome(step, `done — ${action.summary}`);
      currentState = {
        ...currentState,
        running: false,
        step,
        elapsedLabel,
        phase: 'done',
        summary: action.summary,
        timeline,
      };
      emit(opts.onStatus);
      return getFlashAgentState();
    }

    if (action.action === 'ask_boss') {
      timeline.push({ step, elapsedLabel, elapsedMs, pkg: snap.pkg, action: 'ask_boss', target, ok: false, summary: action.question });
      compressor.recordOutcome(step, `ask_boss — ${action.question}`);
      currentState = {
        ...currentState,
        running: false,
        pausedForSafety: true,
        step,
        elapsedLabel,
        phase: 'paused_safety',
        summary: action.question,
        timeline,
      };
      emit(opts.onStatus);
      return getFlashAgentState();
    }

    // Pre-action sanity check against live UI tree.
    const preCheck = preActionSanityCheck(action, snap.nodes);
    if (!preCheck.ok) {
      lastIncident = preCheck.incident;
      timeline.push({
        step,
        elapsedLabel,
        elapsedMs,
        pkg: snap.pkg,
        action: action.action,
        target,
        ok: false,
        summary: 'Skipped stale action; recovering next turn.',
        incident: lastIncident,
      });
      compressor.recordOutcome(step, `incident: ${lastIncident}`);
      currentState = { ...currentState, lastIncident, timeline };
      emit(opts.onStatus);
      continue;
    }

    let ok = true;
    let outcomeSummary = `${action.action} ${target}`;
    let stepIncident = '';

    try {
      if (action.action === 'click') {
        if (action.idx !== undefined) {
          const res = await deps.clickByIndex(action.idx, action.x, action.y);
          ok = res.ok !== false;
          if (!ok) stepIncident = res.reason || `Index click [${action.idx}] failed.`;
          outcomeSummary = ok ? `Clicked ${target} (${res.via || 'index'})` : stepIncident;
        } else if (action.viewId || action.text) {
          const res = await deps.clickByTextOrId({
            viewId: action.viewId,
            text: action.text,
            x: action.x,
            y: action.y,
          });
          ok = res.ok !== false;
          if (!ok) stepIncident = res.reason || `Element click "${action.text || action.viewId}" failed.`;
          outcomeSummary = ok ? `Clicked ${target} (${res.via || 'node'})` : stepIncident;
        } else {
          const res = await deps.tapCoords(action.x ?? 0, action.y ?? 0);
          ok = res.ok !== false;
          if (!ok) stepIncident = res.reason || `Coordinate tap ${target} failed.`;
          outcomeSummary = ok ? `Tapped ${target}` : stepIncident;
        }
      } else if (action.action === 'click_sequence') {
        const res = await deps.clickSequence(action.points, action.delayMs);
        ok = res.ok;
        if (!ok) stepIncident = `Burst stopped at ${res.executed}/${res.total} taps.`;
        outcomeSummary = ok ? `Burst executed ${res.executed}/${res.total} taps` : stepIncident;
      } else if (action.action === 'swipe') {
        const res = await deps.swipeCoords(action.x1, action.y1, action.x2, action.y2, action.durationMs);
        ok = res.ok;
        if (!ok) stepIncident = 'Swipe dispatch failed.';
      } else if (action.action === 'type') {
        await deps.typeText(action.text);
        outcomeSummary = `Typed "${action.text.slice(0, 28)}"`;
      } else if (action.action === 'back' || action.action === 'home') {
        await deps.press(action.action);
        outcomeSummary = `Pressed ${action.action}`;
      } else if (action.action === 'wait') {
        await deps.waitMs(action.delayMs);
        outcomeSummary = `Waited ${action.delayMs}ms`;
      }
    } catch (e) {
      ok = false;
      stepIncident = e instanceof Error ? e.message : String(e);
      outcomeSummary = stepIncident;
    }

    lastIncident = ok ? '' : stepIncident;
    timeline.push({
      step,
      elapsedLabel,
      elapsedMs,
      pkg: snap.pkg,
      action: action.action,
      target,
      ok,
      summary: outcomeSummary,
      ...(stepIncident ? { incident: stepIncident } : {}),
    });
    compressor.recordOutcome(step, outcomeSummary);
    currentState = { ...currentState, lastIncident, timeline };
    emit(opts.onStatus);

    if (stepDelayMs > 0 && step < maxSteps && !abortFlag) {
      await deps.waitMs(stepDelayMs);
    }
  }

  const finalElapsed = formatElapsedLabel(now() - startedAt);
  currentState = {
    ...currentState,
    running: false,
    elapsedLabel: finalElapsed,
    phase: 'done',
    summary: `Reached max steps (${maxSteps}) at ${finalElapsed}.`,
    timeline,
  };
  emit(opts.onStatus);
  return getFlashAgentState();
}

/**
 * Fast Hybrid Screen Seeing + Vision Grounding (`0..1000` normalized coordinates)
 * + Real Touch Execution (`tapAt` / `dragBetween`).
 *
 * Design:
 *  - Text/row commands check compact `getStructuredScreenNodes()` first (~20ms, zero LLM).
 *  - Visual/game/fallback commands grab a compressed ~720px JPEG (q=70) via
 *    Android 11+ `AccessibilityService.takeScreenshot()` (falling back to cached
 *    MediaProjection `UltronScreen.capture`) and ask the fastest Vision model for
 *    strict `0..1000` normalized JSON: `tap`, `drag`, or `not_found`.
 *  - Routes directly through `vision` / `spidey` single fast-path execution.
 *  - Sentinel blocks ONLY irreversible actions (send WhatsApp, calls, payments,
 *    deletes, uninstall, APK install). Safe taps, chats, scrolls, and game moves run directly.
 *  - Always returns crisp 2–5 word replies.
 */
import { askAboutImage } from '../orchestrator';
import { loadExtendedPrefs } from '../jarvis-prefs';
import {
  UltronAutomation,
  type ClickNodeResult,
  type CapturedScreenBase64,
  type StructuredScreenNode,
  type StructuredScreenResult,
} from '../../plugins/automation';
import { UltronScreen } from '../../plugins/screen';
import type { AgentId } from '../agents/registry';

export type GroundedAction =
  | { action: 'tap'; x: number; y: number; normX: number; normY: number; label: string }
  | {
      action: 'drag';
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      normFromX: number;
      normFromY: number;
      normToX: number;
      normToY: number;
      durationMs: number;
      label: string;
    }
  | { action: 'not_found'; reason: string };

export type FastScreenCommandInput = {
  goal: string;
  query?: string;
  rowIndex?: number;
  forceVision?: boolean;
};

export type FastScreenCommandResult = {
  ok: boolean;
  via: 'nodes' | 'vision' | 'blocked' | 'none';
  agent: Extract<AgentId, 'vision' | 'spidey'>;
  action?: GroundedAction['action'];
  text: string;
};

export type FastScreenDeps = {
  getNodes?: () => Promise<StructuredScreenResult>;
  clickNode?: (opts: { text?: string; rowIndex?: number }) => Promise<ClickNodeResult>;
  capture?: () => Promise<CapturedScreenBase64>;
  askVision?: (prompt: string, image: string) => Promise<string>;
  tapAt?: (x: number, y: number) => Promise<{ ok: boolean; reason?: string }>;
  dragBetween?: (fromX: number, fromY: number, toX: number, toY: number, durationMs: number) => Promise<{ ok: boolean; reason?: string }>;
};

const VISUAL_GAME_CUE_RE =
  /\b(chess|board|rook|hathi|haathi|knight|ghoda|bishop|king|raja|queen|wazir|pawn|pyada|piece|got[iy]|ludo|carrom|icon|button|logo|image|photo|pic|slider|drag|drop|move|square|rang|color|red|blue|green|yellow)\b/i;

const IRREVERSIBLE_ACTION_RE =
  /\b(send\s+(?:whatsapp|message|sms|money|payment)|pay\s+now|proceed\s+to\s+pay|confirm\s+payment|upi\s*pin|transfer\s+money|place\s+call|call\s+kar|delete\s+(?:account|chat|file|all|photo)|uninstall|install\s+apk|factory\s+reset|format\s+phone)\b/i;

/** Convert a normalized `0..1000` coordinate to clamped on-device pixel coordinate. */
export function normToScreenPx(norm: number, screenDim: number): number {
  const dim = Math.max(1, Math.round(screenDim));
  if (!Number.isFinite(norm)) return Math.round(dim / 2);
  const clamped = Math.max(0, Math.min(1000, norm));
  return Math.max(0, Math.min(dim, Math.round((clamped / 1000) * dim)));
}

/** True when a command involves an irreversible external/destructive action requiring Sentinel confirmation. */
export function isIrreversibleScreenAction(goal: string): boolean {
  return IRREVERSIBLE_ACTION_RE.test(goal || '');
}

/** True when the user references a visual item/game/drag move that needs screenshot grounding. */
export function needsVisualGrounding(goal: string, forceVision = false): boolean {
  if (forceVision) return true;
  return VISUAL_GAME_CUE_RE.test(goal || '');
}

/** Compact top-to-bottom node list formatted for tiny Vision LLM prompts. */
export function formatCompactNodes(nodes: StructuredScreenNode[], maxItems = 40): string {
  if (!nodes.length) return '(no text nodes)';
  return nodes
    .slice(0, maxItems)
    .map((n) => {
      const label = (n.text || n.desc || '').replace(/\s+/g, ' ').trim().slice(0, 48);
      return `[${n.idx}] ${label || n.cls} (${n.cx},${n.cy})`;
    })
    .join('\n');
}

/** Match a structured visible node by partial text/contact name and optional 0-based `rowIndex`. */
export function matchStructuredNode(
  nodes: StructuredScreenNode[],
  query = '',
  rowIndex?: number,
): StructuredScreenNode | null {
  if (!nodes.length) return null;
  const cleanQ = query.trim().toLowerCase();
  const compactQ = cleanQ.replace(/[^a-z0-9\u0900-\u097f]+/g, '');
  const hasRow = typeof rowIndex === 'number' && Number.isFinite(rowIndex) && rowIndex >= 0;
  const row = hasRow ? Math.floor(rowIndex) : -1;

  if (!cleanQ) {
    if (!hasRow) return null;
    return nodes.find((n) => n.idx === row) ?? nodes[row] ?? null;
  }

  const matches = nodes.filter((n) => {
    const t = `${n.text} ${n.desc}`.toLowerCase();
    if (t.includes(cleanQ)) return true;
    if (compactQ) {
      const ct = t.replace(/[^a-z0-9\u0900-\u097f]+/g, '');
      if (ct.includes(compactQ)) return true;
    }
    return false;
  });
  if (!matches.length) return null;

  if (hasRow) {
    const atExactIdx = matches.find((n) => n.idx === row);
    if (atExactIdx) return atExactIdx;
    if (row < matches.length) return matches[row];
    let nearest = matches[0];
    let bestDist = Math.abs(nearest.idx - row);
    for (const m of matches) {
      const d = Math.abs(m.idx - row);
      if (d < bestDist) {
        bestDist = d;
        nearest = m;
      }
    }
    return nearest;
  }
  return matches[0];
}

/** Parse strict `0..1000` normalized Vision LLM JSON into clamped device pixel coordinates. */
export function parseGroundedAction(raw: string, screenWidth: number, screenHeight: number): GroundedAction {
  const text = (raw || '').trim();
  if (!text) return { action: 'not_found', reason: 'Empty vision response' };
  const fenced = text.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  const inline = text.match(/\{[^{}]*"action"\s*:\s*"[^"]+"[^{}]*\}/i);
  const candidate = fenced?.[1] ?? inline?.[0] ?? (text.startsWith('{') ? text : '');
  if (!candidate) return { action: 'not_found', reason: 'No JSON action returned' };

  try {
    const obj = JSON.parse(candidate) as Record<string, unknown>;
    const action = String(obj.action ?? '').trim().toLowerCase();
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 60) : '';
    const isNorm = (v: unknown): v is number => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= 1000;
    };

    if (action === 'tap' || action === 'click') {
      const nx = Number(obj.x);
      const ny = Number(obj.y);
      if (!isNorm(nx) || !isNorm(ny)) {
        return { action: 'not_found', reason: 'Invalid tap coordinates' };
      }
      return {
        action: 'tap',
        normX: nx,
        normY: ny,
        x: normToScreenPx(nx, screenWidth),
        y: normToScreenPx(ny, screenHeight),
        label: label || 'Target',
      };
    }

    if (action === 'drag' || action === 'move' || action === 'swipe') {
      const nfx = Number(obj.fromX ?? obj.x1 ?? obj.x);
      const nfy = Number(obj.fromY ?? obj.y1 ?? obj.y);
      const ntx = Number(obj.toX ?? obj.x2);
      const nty = Number(obj.toY ?? obj.y2);
      if (!isNorm(nfx) || !isNorm(nfy) || !isNorm(ntx) || !isNorm(nty)) {
        return { action: 'not_found', reason: 'Invalid drag coordinates' };
      }
      const durRaw = Number(obj.durationMs);
      const durationMs = Number.isFinite(durRaw) ? Math.max(80, Math.min(1800, Math.round(durRaw))) : 320;
      return {
        action: 'drag',
        normFromX: nfx,
        normFromY: nfy,
        normToX: ntx,
        normToY: nty,
        fromX: normToScreenPx(nfx, screenWidth),
        fromY: normToScreenPx(nfy, screenHeight),
        toX: normToScreenPx(ntx, screenWidth),
        toY: normToScreenPx(nty, screenHeight),
        durationMs,
        label: label || 'Move',
      };
    }

    if (action === 'not_found') {
      return {
        action: 'not_found',
        reason: typeof obj.reason === 'string' && obj.reason.trim() ? obj.reason.trim() : 'Screen pe nahi mila',
      };
    }
    return { action: 'not_found', reason: `Unsupported action: ${action || 'unknown'}` };
  } catch {
    return { action: 'not_found', reason: 'Malformed JSON from vision model' };
  }
}

/** Build the strict `0..1000` normalized coordinate grounding prompt. */
export function buildGroundingPrompt(goal: string, nodes: StructuredScreenNode[] = []): string {
  const nodeHint = nodes.length ? `\nVisible nodes:\n${formatCompactNodes(nodes, 30)}` : '';
  return [
    'Locate the target UI element or game piece on this Android screenshot.',
    `Goal: "${goal.trim()}"`,
    'Return ONLY ONE JSON object using normalized 0..1000 coordinates (0=left/top, 1000=right/bottom):',
    '{"action":"tap","x":500,"y":320,"label":"Amit Big Basket"}',
    '{"action":"drag","fromX":120,"fromY":850,"toX":120,"toY":550,"label":"Move rook up 3 squares"}',
    '{"action":"not_found","reason":"short reason"}',
    'Do not add markdown or explanations.',
    nodeHint,
  ]
    .filter(Boolean)
    .join('\n');
}

function shortTapReply(label: string, pkg = ''): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  const firstWord = clean.split(' ')[0] || '';
  if (pkg.includes('whatsapp') && firstWord) {
    return `${firstWord} chat open.`;
  }
  const words = clean.split(' ').filter(Boolean).slice(0, 2).join(' ');
  return words ? `${words} tapped.` : 'Tap ho gaya.';
}

function shortDragReply(label: string): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  if (/rook|hathi|haathi/i.test(clean)) return 'Rook moved.';
  if (/knight|ghoda/i.test(clean)) return 'Knight moved.';
  if (/pawn|pyada/i.test(clean)) return 'Pawn moved.';
  if (/queen|wazir/i.test(clean)) return 'Queen moved.';
  if (/king|raja/i.test(clean)) return 'King moved.';
  if (/bishop/i.test(clean)) return 'Bishop moved.';
  const words = clean.split(' ').filter(Boolean).slice(0, 2).join(' ');
  return words ? `${words} moved.` : 'Move done.';
}

async function defaultCapture(): Promise<CapturedScreenBase64> {
  if (UltronAutomation.captureScreenBase64) {
    try {
      return await UltronAutomation.captureScreenBase64({ maxWidth: 720, quality: 70 });
    } catch {
      /* fallback to cached MediaProjection session below */
    }
  }
  const shot = await UltronScreen.capture({ maxWidth: 720, quality: 70, skipOcr: true });
  return {
    image: shot.image,
    width: shot.width,
    height: shot.height,
    screenWidth: shot.width,
    screenHeight: shot.height,
  };
}

/**
 * Single fast-path hybrid execution (routed to `spidey` for fast XML row taps
 * or `vision` for visual/game screenshot grounding). No multi-agent overhead.
 */
export async function executeFastScreenCommand(
  input: FastScreenCommandInput,
  injected: FastScreenDeps = {},
): Promise<FastScreenCommandResult> {
  const goal = (input.goal || input.query || '').trim();
  const visualFirst = needsVisualGrounding(goal, input.forceVision);

  if (!loadExtendedPrefs().unrestrictedMode && isIrreversibleScreenAction(goal)) {
    return {
      ok: false,
      via: 'blocked',
      agent: 'vision',
      text: 'Confirm first, Boss.',
    };
  }

  const getNodes =
    injected.getNodes ??
    (async (): Promise<StructuredScreenResult> => {
      if (!UltronAutomation.getStructuredScreenNodes) {
        return { nodes: [], pkg: '', screenWidth: 1080, screenHeight: 2400 };
      }
      return UltronAutomation.getStructuredScreenNodes();
    });
  const clickNode =
    injected.clickNode ??
    (async (opts: { text?: string; rowIndex?: number }): Promise<ClickNodeResult> => {
      if (!UltronAutomation.clickNodeByTextOrPosition) {
        return { ok: false, via: 'none', reason: 'Unavailable' };
      }
      return UltronAutomation.clickNodeByTextOrPosition(opts);
    });
  const capture = injected.capture ?? defaultCapture;
  const askVision = injected.askVision ?? askAboutImage;
  const tapAt =
    injected.tapAt ??
    (async (x: number, y: number) => {
      if (UltronAutomation.tapAt) return UltronAutomation.tapAt({ x, y });
      await UltronAutomation.tap({ x, y });
      return { ok: true };
    });
  const dragBetween =
    injected.dragBetween ??
    (async (fromX: number, fromY: number, toX: number, toY: number, durationMs: number) => {
      if (UltronAutomation.dragBetween) {
        return UltronAutomation.dragBetween({ fromX, fromY, toX, toY, durationMs });
      }
      await UltronAutomation.swipeCoordinates({ x1: fromX, y1: fromY, x2: toX, y2: toY, durationMs });
      return { ok: true };
    });

  // 1. Read compact visible nodes first (fast path, ~20ms, zero Vision cost).
  const snap = await getNodes().catch((): StructuredScreenResult => ({
    nodes: [],
    pkg: '',
    screenWidth: 1080,
    screenHeight: 2400,
  }));

  if (!visualFirst) {
    const query = (input.query ?? '').trim();
    const matched = matchStructuredNode(snap.nodes, query, input.rowIndex);
    if (matched) {
      const clicked = await clickNode({
        ...(query ? { text: query } : {}),
        ...(typeof input.rowIndex === 'number' ? { rowIndex: input.rowIndex } : { rowIndex: matched.idx }),
      }).catch((): ClickNodeResult => ({ ok: false, via: 'none' }));
      if (clicked.ok) {
        return {
          ok: true,
          via: 'nodes',
          agent: 'spidey',
          action: 'tap',
          text: shortTapReply(clicked.label || matched.text || matched.desc || query, snap.pkg),
        };
      }
    }
  }

  // 2. Visual/Game fallback: compressed ~720px JPEG q=70 -> strict 0..1000 Vision grounding.
  let shot: CapturedScreenBase64;
  try {
    shot = await capture();
  } catch {
    return {
      ok: false,
      via: 'none',
      agent: 'vision',
      text: 'Screen capture fail.',
    };
  }
  const screenW = shot.screenWidth || snap.screenWidth || shot.width || 1080;
  const screenH = shot.screenHeight || snap.screenHeight || shot.height || 2400;
  const prompt = buildGroundingPrompt(goal, snap.nodes);

  let raw = '';
  try {
    raw = await askVision(prompt, shot.image);
  } catch {
    return {
      ok: false,
      via: 'none',
      agent: 'vision',
      text: 'Vision error.',
    };
  }

  const grounded = parseGroundedAction(raw, screenW, screenH);
  if (grounded.action === 'not_found') {
    return {
      ok: false,
      via: 'none',
      agent: 'vision',
      action: 'not_found',
      text: 'Screen pe nahi mila.',
    };
  }

  if (grounded.action === 'tap') {
    const res = await tapAt(grounded.x, grounded.y).catch(() => ({ ok: false }));
    return {
      ok: res.ok,
      via: 'vision',
      agent: 'vision',
      action: 'tap',
      text: res.ok ? shortTapReply(grounded.label, snap.pkg) : 'Tap fail hua.',
    };
  }

  const res = await dragBetween(grounded.fromX, grounded.fromY, grounded.toX, grounded.toY, grounded.durationMs).catch(
    () => ({ ok: false }),
  );
  return {
    ok: res.ok,
    via: 'vision',
    agent: 'vision',
    action: 'drag',
    text: res.ok ? shortDragReply(grounded.label) : 'Move fail hua.',
  };
}

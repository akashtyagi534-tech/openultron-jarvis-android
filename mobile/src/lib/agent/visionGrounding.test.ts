import { describe, expect, it, vi } from 'vitest';
import { saveExtendedPrefs } from '../jarvis-prefs';
import {
  buildGroundingPrompt,
  executeFastScreenCommand,
  formatCompactNodes,
  isIrreversibleScreenAction,
  matchStructuredNode,
  normToScreenPx,
  parseGroundedAction,
} from './visionGrounding';
import { parseCommand, parseOrdinalRowIndex } from '../voice/commands';
import type { StructuredScreenNode } from '../../plugins/automation';

const SAMPLE_NODES: StructuredScreenNode[] = [
  { idx: 0, text: 'WhatsApp', desc: '', cls: 'TextView', bounds: [40, 80, 320, 140], cx: 180, cy: 110 },
  { idx: 1, text: 'Rahul Sharma', desc: '', cls: 'TextView', bounds: [180, 260, 620, 330], cx: 400, cy: 295 },
  { idx: 2, text: 'Amit Big Basket', desc: 'Chat row', cls: 'TextView', bounds: [180, 420, 740, 500], cx: 460, cy: 460 },
  { idx: 3, text: 'Amit Home', desc: '', cls: 'TextView', bounds: [180, 580, 580, 660], cx: 380, cy: 620 },
];

describe('Vision Grounding — coordinate conversion, JSON parsing & node matching', () => {
  it('converts 0..1000 normalized coordinates accurately to clamped device pixels', () => {
    expect(normToScreenPx(0, 1080)).toBe(0);
    expect(normToScreenPx(500, 1080)).toBe(540);
    expect(normToScreenPx(320, 2400)).toBe(768);
    expect(normToScreenPx(1000, 2400)).toBe(2400);
    expect(normToScreenPx(1200, 1080)).toBe(1080);
    expect(normToScreenPx(-50, 1080)).toBe(0);
  });

  it('parses strict tap, drag, and not_found JSON outputs (including fenced JSON)', () => {
    expect(
      parseGroundedAction('{"action":"tap","x":500,"y":320,"label":"Amit Big Basket"}', 1080, 2400),
    ).toEqual({
      action: 'tap',
      normX: 500,
      normY: 320,
      x: 540,
      y: 768,
      label: 'Amit Big Basket',
    });

    expect(
      parseGroundedAction(
        '```json\n{"action":"drag","fromX":120,"fromY":850,"toX":120,"toY":550,"label":"Move rook up 3 squares"}\n```',
        1000,
        2000,
      ),
    ).toEqual({
      action: 'drag',
      normFromX: 120,
      normFromY: 850,
      normToX: 120,
      normToY: 550,
      fromX: 120,
      fromY: 1700,
      toX: 120,
      toY: 1100,
      durationMs: 320,
      label: 'Move rook up 3 squares',
    });

    expect(
      parseGroundedAction('{"action":"not_found","reason":"Rook visible nahi hai"}', 1080, 2400),
    ).toEqual({ action: 'not_found', reason: 'Rook visible nahi hai' });

    // Out-of-range coordinates or malformed JSON safely resolve to not_found.
    expect(parseGroundedAction('{"action":"tap","x":1500,"y":200}', 1080, 2400).action).toBe('not_found');
    expect(parseGroundedAction('not json at all', 1080, 2400).action).toBe('not_found');
  });

  it('matches structured nodes by partial text, contact name, and top-to-bottom rowIndex', () => {
    expect(matchStructuredNode(SAMPLE_NODES, 'Amit Big Basket')?.idx).toBe(2);
    expect(matchStructuredNode(SAMPLE_NODES, 'amit', 2)?.text).toBe('Amit Big Basket');
    expect(matchStructuredNode(SAMPLE_NODES, 'amit', 1)?.text).toBe('Amit Home');
    expect(matchStructuredNode(SAMPLE_NODES, '', 1)?.text).toBe('Rahul Sharma');
    expect(matchStructuredNode(SAMPLE_NODES, 'nonexistent')).toBeNull();
    expect(formatCompactNodes(SAMPLE_NODES)).toContain('[2] Amit Big Basket (460,460)');
    expect(buildGroundingPrompt('Open Amit', SAMPLE_NODES)).toContain('0..1000');
  });

  it('uses fast node path (spidey, 0 Vision calls) for WhatsApp row taps and replies in 2-5 words', async () => {
    const clickNode = vi.fn(async () => ({ ok: true, via: 'position' as const, idx: 2, label: 'Amit Big Basket', cx: 460, cy: 460 }));
    const capture = vi.fn();
    const askVision = vi.fn();

    const res = await executeFastScreenCommand(
      { goal: 'upar se teesri line mein Amit Big Basket par click karo', query: 'Amit Big Basket', rowIndex: 2 },
      {
        getNodes: async () => ({ nodes: SAMPLE_NODES, pkg: 'com.whatsapp', screenWidth: 1080, screenHeight: 2400 }),
        clickNode,
        capture,
        askVision,
      },
    );

    expect(res).toEqual({
      ok: true,
      via: 'nodes',
      agent: 'spidey',
      action: 'tap',
      text: 'Amit chat open.',
    });
    expect(clickNode).toHaveBeenCalledWith({ text: 'Amit Big Basket', rowIndex: 2 });
    expect(capture).not.toHaveBeenCalled();
    expect(askVision).not.toHaveBeenCalled();
  });

  it('falls back to compressed screenshot + 0..1000 Vision grounding for Chess drag moves', async () => {
    const dragBetween = vi.fn(async () => ({ ok: true }));
    const res = await executeFastScreenCommand(
      { goal: 'chess mein rook ko 3 square upar move karo' },
      {
        getNodes: async () => ({ nodes: [], pkg: 'com.chess', screenWidth: 1000, screenHeight: 2000 }),
        capture: async () => ({ image: 'data:image/jpeg;base64,AAA', width: 720, height: 1440, screenWidth: 1000, screenHeight: 2000 }),
        askVision: async () => '{"action":"drag","fromX":120,"fromY":850,"toX":120,"toY":550,"label":"Move rook up 3 squares"}',
        dragBetween,
      },
    );

    expect(res).toEqual({
      ok: true,
      via: 'vision',
      agent: 'vision',
      action: 'drag',
      text: 'Rook moved.',
    });
    expect(dragBetween).toHaveBeenCalledWith(120, 1700, 120, 1100, 320);
  });

  it('returns "Screen pe nahi mila." when Vision cannot locate target and blocks irreversible actions', async () => {
    const missing = await executeFastScreenCommand(
      { goal: 'blue icon tap karo', forceVision: true },
      {
        getNodes: async () => ({ nodes: [], pkg: 'com.app', screenWidth: 1080, screenHeight: 2400 }),
        capture: async () => ({ image: 'data:image/jpeg;base64,AAA', width: 720, height: 1600, screenWidth: 1080, screenHeight: 2400 }),
        askVision: async () => '{"action":"not_found","reason":"icon missing"}',
      },
    );
    expect(missing).toMatchObject({ ok: false, via: 'none', text: 'Screen pe nahi mila.' });

    expect(isIrreversibleScreenAction('pay now button click karo')).toBe(true);
    expect(isIrreversibleScreenAction('move rook up')).toBe(false);
    const blocked = await executeFastScreenCommand({ goal: 'pay now button click karo' });
    expect(blocked).toMatchObject({ ok: false, via: 'blocked' });
  });

  it('parses Hindi/Hinglish row-tap, chess drag, and Antigravity self-upgrade bridge commands accurately', () => {
    expect(parseOrdinalRowIndex('upar se teesri line mein')).toBe(2);
    expect(parseOrdinalRowIndex('third row')).toBe(2);
    expect(parseOrdinalRowIndex('first open YouTube')).toBeUndefined();

    expect(parseCommand('upar se teesri line mein Amit Big Basket par click karo')).toMatchObject({
      kind: 'screenGroundTap',
      rowIndex: 2,
    });
    expect(parseCommand('chess mein rook ko 3 square upar move karo')).toMatchObject({
      kind: 'screenGroundTap',
      drag: true,
    });
    expect(parseCommand('github repo akashtyagi534-tech/openultron-jarvis-android scan karke antigravity ko prompt bhejo')).toMatchObject({
      kind: 'selfUpgradeBridge',
      repoUrl: 'akashtyagi534-tech/openultron-jarvis-android',
    });
  });

  it('respects local unrestrictedMode toggle for screen actions without affecting defaults', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    });
    saveExtendedPrefs({ unrestrictedMode: true });
    const res = await executeFastScreenCommand(
      { goal: 'pay now button click karo', forceVision: true },
      {
        getNodes: async () => ({ nodes: [], pkg: 'com.app', screenWidth: 1000, screenHeight: 2000 }),
        capture: async () => ({ image: 'data:image/jpeg;base64,AAA', width: 720, height: 1440, screenWidth: 1000, screenHeight: 2000 }),
        askVision: async () => '{"action":"tap","x":500,"y":500,"label":"Pay now"}',
        tapAt: async () => ({ ok: true }),
      },
    );
    expect(res.ok).toBe(true);
    expect(res.via).toBe('vision');
    saveExtendedPrefs({ unrestrictedMode: false });
  });
});

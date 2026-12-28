import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AutonomousTaskCard } from '../../components/AutonomousTaskCard';
import {
  HISTORY_SUMMARY_PREFIX,
  ScrubEdgeCompressor,
  UI_LIST_MARKER,
  formatElapsedLabel,
  formatIndexedUiTree,
  parseFlashAction,
  preActionSanityCheck,
  runFlashAutonomousLoop,
} from './flashAgent';
import type { StructuredScreenNode } from '../../plugins/automation';

const sampleNodes: StructuredScreenNode[] = [
  {
    idx: 0,
    text: 'Search',
    desc: 'Search button',
    cls: 'Button',
    resourceId: 'com.demo:id/search_btn',
    clickable: true,
    editable: false,
    scrollable: false,
    enabled: true,
    bounds: [40, 120, 1040, 240],
    cx: 540,
    cy: 180,
  },
  {
    idx: 1,
    text: 'Continue',
    desc: '',
    cls: 'Button',
    resourceId: 'com.demo:id/continue_btn',
    clickable: true,
    bounds: [120, 1800, 960, 1960],
    cx: 540,
    cy: 1880,
  },
];

describe('ARTEMIS Flash Autonomous Agent port', () => {
  it('formats indexed UI trees with resourceId, flags, centers, and bounds', () => {
    const out = formatIndexedUiTree(sampleNodes);
    expect(out).toContain('[0] Button "Search" id=search_btn (click) @(540,180) [40,120,1040,240]');
    expect(out).toContain('[1] Button "Continue" id=continue_btn (click) @(540,1880) [120,1800,960,1960]');
    expect(formatElapsedLabel(125_400)).toBe('T+02:05');
  });

  it('parses dynamic index clicks with normalized 0..1000 coordinate fallback and click_sequence bursts', () => {
    const click = parseFlashAction('{"action":"click","idx":0,"x":500,"y":250,"label":"Search"}', 1080, 2400);
    expect(click).toMatchObject({
      action: 'click',
      idx: 0,
      normX: 500,
      normY: 250,
      x: 540,
      y: 600,
      label: 'Search',
    });

    const burst = parseFlashAction(
      '```json\n{"action":"click_sequence","points":[{"idx":1},{"x":250,"y":500,"delayMs":140}],"delayMs":160,"label":"Dismiss popup"}\n```',
      1080,
      2400,
    );
    expect(burst).toEqual({
      action: 'click_sequence',
      delayMs: 160,
      label: 'Dismiss popup',
      points: [
        { idx: 1 },
        { x: 270, y: 1200, delayMs: 140 },
      ],
    });

    expect(parseFlashAction('not json', 1080, 2400).action).toBe('ask_boss');
  });

  it('compresses 20+ step histories along text and screenshot edges (ScrubEdgeCompressor)', () => {
    const c = new ScrubEdgeCompressor(1, 2);
    for (let step = 1; step <= 22; step++) {
      c.push({
        step,
        elapsedLabel: formatElapsedLabel(step * 4000),
        headerText: `[${formatElapsedLabel(step * 4000)}] Step ${step}`,
        uiListText: `[0] Button "Item ${step}" @(100,200)`,
        image: `data:image/jpeg;base64,FRAME_${step}`,
      });
      c.recordOutcome(step, `Tapped Item ${step}`);
    }

    // Only newest observation keeps UI list marker; older frames are folded to text summaries.
    expect(c.entries[21].text).toContain(UI_LIST_MARKER);
    expect(c.entries[21].image).toBe('data:image/jpeg;base64,FRAME_22');
    expect(c.entries[20].xmlScrubbed).toBe(true);
    expect(c.entries[20].text).not.toContain(UI_LIST_MARKER);
    expect(c.entries[0].imageScrubbed).toBe(true);
    expect(c.entries[0].image).toBeNull();
    expect(c.entries[0].text).toContain(HISTORY_SUMMARY_PREFIX);
    expect(c.entries[0].frozen).toBe(true);

    const ctx = c.buildCompactContext(10);
    expect(ctx).toContain('Compressed Timeline:');
    expect(ctx).toContain('[0] Button "Item 22"');
  });

  it('performs pre-action sanity checks and recovers by recording stale incidents for next turn', async () => {
    expect(preActionSanityCheck({ action: 'click', idx: 99, label: 'Missing' }, sampleNodes).ok).toBe(false);
    expect(preActionSanityCheck({ action: 'click', idx: 99, x: 540, y: 180, label: 'Fallback' }, sampleNodes).ok).toBe(true);

    const prompts: string[] = [];
    let turn = 0;
    const clickSequence = vi.fn(async () => ({ ok: true, executed: 2, total: 2, skipped: 0 }));

    const result = await runFlashAutonomousLoop(
      'Popup band karo aur continue karo',
      { maxSteps: 5, stepDelayMs: 0 },
      {
        captureSnapshot: async () => ({
          nodes: sampleNodes,
          pkg: 'com.demo.app',
          image: 'data:image/jpeg;base64,ABC',
          width: 720,
          height: 1600,
          screenWidth: 1080,
          screenHeight: 2400,
          timestamp: Date.now(),
        }),
        planNext: async (prompt) => {
          prompts.push(prompt);
          turn += 1;
          if (turn === 1) return '{"action":"click","idx":42,"label":"Stale Button"}';
          if (turn === 2) return '{"action":"click_sequence","points":[{"idx":0},{"idx":1}],"delayMs":150,"label":"Open & continue"}';
          return '{"action":"done","summary":"Popup band aur continue done."}';
        },
        clickSequence,
        waitMs: async () => undefined,
      },
    );

    expect(result.phase).toBe('done');
    expect(result.timeline[0].ok).toBe(false);
    expect(result.timeline[0].incident).toContain('[42]');
    expect(prompts[1]).toContain('PREVIOUS INCIDENT');
    expect(clickSequence).toHaveBeenCalledTimes(1);
    expect(result.summary).toBe('Popup band aur continue done.');
  });

  it('renders live Flash execution state and Stop button in AutonomousTaskCard', () => {
    const html = renderToStaticMarkup(
      createElement(AutonomousTaskCard, {
        initialFlashState: {
          running: true,
          goal: 'Open YouTube and search music',
          step: 3,
          maxSteps: 20,
          elapsedLabel: 'T+00:12',
          lastAction: 'click',
          target: '[0] Search',
          lastIncident: 'Recovered stale node [42]',
          pausedForSafety: false,
          stopped: false,
          phase: 'running',
          summary: '',
          timeline: [],
        },
      }),
    );
    expect(html).toContain('Flash T+00:12 · Step 3/20');
    expect(html).toContain('click → [0] Search');
    expect(html).toContain('Recovery: Recovered stale node [42]');
    expect(html).toContain('Stop');
  });
});

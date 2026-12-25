import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UltronAutomation } from '../../plugins/automation';
import { executeLocalAction } from './localActions';
import { cleanSpokenReply, isAccessibilityLabelJunk } from './loop';
import { parseCommand } from './commands';

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    press: vi.fn(async () => undefined),
    scrollDown: vi.fn(async () => undefined),
    scrollUp: vi.fn(async () => undefined),
    searchOrType: vi.fn(async () => ({ ok: true })),
    runProQueue: vi.fn(),
  },
}));

const mocked = vi.mocked(UltronAutomation);

describe('Pro Mode live queue (TS bridge + clean speech)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('routes compound commands through runProQueue with ordered steps and contact/app hints', async () => {
    mocked.runProQueue.mockResolvedValueOnce({
      ok: true,
      message: 'Bhej diya.',
      stepsRun: 5,
      total: 5,
      sent: true,
    });
    const intent = parseCommand('back button dabao, scroll karo, Amit Big Basket pe click karo, hi likho aur send karo');
    expect(intent.kind).toBe('liveQueue');
    if (intent.kind !== 'liveQueue') return;
    const res = await executeLocalAction({
      kind: 'step_queue',
      steps: intent.steps,
      ...(intent.app ? { app: intent.app } : {}),
      ...(intent.contact ? { contact: intent.contact } : {}),
    });
    expect(mocked.runProQueue).toHaveBeenCalledWith({
      steps: [
        { action: 'BACK' },
        { action: 'SCROLL_DOWN' },
        { action: 'FIND_AND_CLICK', text: 'Amit Big Basket' },
        { action: 'TYPE_IN_BOX', text: 'hi', box: 'message' },
        { action: 'CLICK_SEND' },
      ],
      app: 'whatsapp',
      contact: 'Amit Big Basket',
    });
    expect(res).toEqual({ ok: true, text: 'Bhej diya.' });
  });

  it('returns the exact honest not-found message without claiming success', async () => {
    mocked.runProQueue.mockResolvedValueOnce({
      ok: false,
      message: 'Amit Big Basket nahi mila, kripya manually check karein.',
      stepsRun: 0,
      total: 5,
    });
    const res = await executeLocalAction({
      kind: 'step_queue',
      steps: [
        { action: 'BACK' },
        { action: 'FIND_AND_CLICK', text: 'Amit Big Basket' },
      ],
      app: 'whatsapp',
      contact: 'Amit Big Basket',
    });
    expect(res.ok).toBe(false);
    expect(res.text).toBe('Amit Big Basket nahi mila, kripya manually check karein.');
  });

  it('maps ACCESSIBILITY_OFF to the exact honest accessibility message', async () => {
    mocked.runProQueue.mockRejectedValueOnce(Object.assign(new Error('off'), { code: 'ACCESSIBILITY_OFF' }));
    const res = await executeLocalAction({
      kind: 'step_queue',
      steps: [
        { action: 'BACK' },
        { action: 'SCROLL_DOWN' },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.text).toBe('Accessibility service connected nahi hai — ek baar Settings me Off karke On karein.');
  });

  it('flags raw accessibility label dumps and never speaks them aloud', () => {
    const junk = 'Radio Group All filter, 99+, unselected. Chats, selected, tab 1 of 4. Button, clickable, enabled.';
    expect(isAccessibilityLabelJunk(junk)).toBe(true);
    expect(cleanSpokenReply(junk)).toBe('');
    expect(cleanSpokenReply('Step 2/5: Scrolling for Amit Big Basket...')).toBe(
      'Step 2/5: Scrolling for Amit Big Basket...',
    );
    expect(cleanSpokenReply('Amit Big Basket nahi mila, kripya manually check karein.')).toBe(
      'Amit Big Basket nahi mila, kripya manually check karein.',
    );
  });
});

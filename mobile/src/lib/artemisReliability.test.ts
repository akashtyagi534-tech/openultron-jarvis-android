import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearIncidentOnSuccess,
  createProChecklist,
  formatIncidentContext,
  fromNativeIncident,
  nextFallbackStrategy,
  recordIncident,
  selectExecutionProfile,
  updateProChecklistStep,
  verifyProFinalGoal,
} from './orchestrator';
import { UltronAutomation } from '../plugins/automation';
import { executeLocalAction } from './voice/localActions';
import { VoiceLoop } from './voice/loop';

vi.mock('../plugins/automation', () => ({
  UltronAutomation: {
    offlineCommand: vi.fn(async () => ({ handled: false })),
    runProQueue: vi.fn(),
    whatsappCompose: vi.fn(),
    updateOverlay: vi.fn(async () => undefined),
    setVoiceState: vi.fn(async () => undefined),
    press: vi.fn(async () => undefined),
    scrollDown: vi.fn(async () => undefined),
    scrollUp: vi.fn(async () => undefined),
    searchOrType: vi.fn(async () => ({ ok: true })),
    tapWithFallback: vi.fn(),
    runActionBurst: vi.fn(),
    clickSequence: vi.fn(),
  },
}));

vi.mock('./elevenlabs', () => ({
  speakAsAgent: vi.fn(async () => undefined),
  stopAgentSpeech: vi.fn(),
}));

vi.mock('./agent/executor', () => ({
  runIntent: vi.fn(async () => ({ text: 'AI reply.' })),
}));

const mocked = vi.mocked(UltronAutomation);

describe('ARTEMIS reliability patterns', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.offlineCommand.mockResolvedValue({ handled: false });
  });

  describe('Execution profile routing (Flash vs Pro)', () => {
    it('defaults to flash for simple routine commands', () => {
      expect(selectExecutionProfile({ command: 'scroll down' })).toBe('flash');
      expect(selectExecutionProfile({ command: 'what is the weather today' })).toBe('flash');
      expect(selectExecutionProfile({ command: 'home jao', stepsCount: 1 })).toBe('flash');
    });

    it('routes multi-step workflows to pro', () => {
      expect(selectExecutionProfile({ command: 'back button dabao, scroll karo, send karo' })).toBe('pro');
      expect(selectExecutionProfile({ command: 'open WhatsApp aur Amit ko hi send karo' })).toBe('pro');
      expect(selectExecutionProfile({ command: 'single', stepsCount: 3 })).toBe('pro');
      expect(selectExecutionProfile({ command: 'single', hasMultiStep: true })).toBe('pro');
      expect(selectExecutionProfile({ command: 'simple', explicit: 'pro' })).toBe('pro');
    });
  });

  describe('Execution incidents & fallback progression', () => {
    it('escalates consecutive failures and rotates locator strategies', () => {
      const first = recordIncident(null, {
        step: 'FIND_AND_CLICK',
        target: 'Amit',
        reason: 'Node missing',
        strategy: 'resource_id',
      });
      expect(first.consecutiveFailures).toBe(1);
      expect(nextFallbackStrategy(first)).toBe('text_desc');

      const second = recordIncident(first, {
        step: 'FIND_AND_CLICK',
        target: 'Amit',
        reason: 'Content desc not found',
        strategy: nextFallbackStrategy(first),
      });
      expect(second.consecutiveFailures).toBe(2);
      expect(nextFallbackStrategy(second)).toBe('coordinate');

      const ctx = formatIncidentContext(second);
      expect(ctx).toContain('ACTIVE EXECUTION INCIDENT');
      expect(ctx).toContain('Next recommended fallback strategy: coordinate');
      expect(ctx).toContain('Consecutive failures: 2');

      const cleared = clearIncidentOnSuccess(second);
      expect(cleared.incident).toBeNull();
      expect(cleared.closedNote).toContain('Amit');
    });

    it('converts native Android incidents cleanly', () => {
      const inc = fromNativeIncident(null, {
        step: 'tap',
        target: 'com.whatsapp:id/send',
        reason: 'Blocked sensitive node by PortalSafetyGuard.',
        kind: 'safety_net',
        strategy: 'resource_id',
        consecutiveFailures: 1,
        at: 123456,
      });
      expect(inc?.kind).toBe('safety_net');
      expect(inc?.target).toBe('com.whatsapp:id/send');
      expect(inc?.consecutiveFailures).toBe(1);
    });
  });

  describe('Pro Mode checklist & final goal verification', () => {
    it('blocks fake "Ho gaya." / "Bhej diya." when send post-condition fails', () => {
      let cl = createProChecklist('send hi to Amit', [
        { action: 'OPEN_WHATSAPP' },
        { action: 'TYPE_IN_BOX', text: 'hi', box: 'message' },
        { action: 'CLICK_SEND' },
      ], 'Amit');
      cl = updateProChecklistStep(cl, 0, true, { evidence: 'WhatsApp active' });
      cl = updateProChecklistStep(cl, 1, true, { evidence: 'Composer populated' });
      cl = updateProChecklistStep(cl, 2, false, { evidence: 'Composer still populated' });
      const res = verifyProFinalGoal(cl, { sent: false });
      expect(res.passed).toBe(false);
      expect(res.message).not.toBe('Ho gaya.');
      expect(res.message).not.toBe('Bhej diya.');
    });

    it('passes only when every step is verified and composer cleared', () => {
      let cl = createProChecklist('send hi to Amit', [
        { action: 'OPEN_WHATSAPP' },
        { action: 'TYPE_IN_BOX', text: 'hi', box: 'message' },
        { action: 'CLICK_SEND' },
      ], 'Amit');
      cl = updateProChecklistStep(cl, 0, true, { evidence: 'WhatsApp active' });
      cl = updateProChecklistStep(cl, 1, true, { evidence: 'Composer populated' });
      cl = updateProChecklistStep(cl, 2, true, { evidence: 'Composer cleared' });
      const res = verifyProFinalGoal(cl, { sent: true });
      expect(res.passed).toBe(true);
      expect(res.message).toBe('Bhej diya.');
    });
  });

  describe('VoiceLoop & localActions integration', () => {
    it('never says "Ho gaya." when offlineCommand fails and keeps incident until recovery', async () => {
      const loop = new VoiceLoop();
      mocked.offlineCommand.mockResolvedValueOnce({
        handled: true,
        ok: false,
        action: 'SEND',
        reason: 'Send button nahi mila — WhatsApp me check karein.',
        incident: {
          step: 'offline_send',
          target: 'send_button',
          reason: 'Send button nahi mila',
          kind: 'safety_net',
          strategy: 'resource_id',
          consecutiveFailures: 1,
          at: Date.now(),
        },
      });
      await loop.runText('send karo');
      expect(loop.getState().reply).toBe('Send button nahi mila — WhatsApp me check karein.');
      expect(loop.getState().incident?.step).toBe('offline_send');
      expect(loop.getState().profile).toBe('flash');

      // Subsequent successful action clears the open incident.
      mocked.offlineCommand.mockResolvedValueOnce({ handled: true, ok: true, action: 'REEL_SWIPE' });
      await loop.runText('reel chalao');
      expect(loop.getState().reply).toBe('Ho gaya.');
      expect(loop.getState().incident).toBeNull();
    });

    it('records Pro checklist verification and native incident from runProQueue', async () => {
      mocked.runProQueue.mockResolvedValueOnce({
        ok: false,
        message: 'Send nahi hua — message box clear nahi hua, kripya manually check karein.',
        stepsRun: 2,
        total: 3,
        sent: false,
        verification: [
          { index: 0, action: 'OPEN_WHATSAPP', target: 'WhatsApp', postCondition: 'fg', verified: true, strategy: 'action' },
          { index: 1, action: 'TYPE_IN_BOX', target: 'hi', postCondition: 'typed', verified: true, strategy: 'resource_id' },
          { index: 2, action: 'CLICK_SEND', target: 'Amit', postCondition: 'cleared', verified: false, strategy: 'coordinate' },
        ],
        incident: {
          step: 'Step 3/3: CLICK_SEND',
          target: 'Amit',
          reason: 'Composer still populated after send',
          kind: 'verify_failed',
          strategy: 'coordinate',
          consecutiveFailures: 1,
          at: Date.now(),
        },
      });
      const localRes = await executeLocalAction({
        kind: 'step_queue',
        app: 'whatsapp',
        contact: 'Amit',
        steps: [
          { action: 'OPEN_WHATSAPP' },
          { action: 'TYPE_IN_BOX', text: 'hi', box: 'message' },
          { action: 'CLICK_SEND' },
        ],
      });
      expect(localRes.ok).toBe(false);
      expect(localRes.incident?.kind).toBe('verify_failed');
      expect(localRes.verification).toHaveLength(3);
    });

    it('opens incident when whatsappCompose returns sent=false', async () => {
      const loop = new VoiceLoop();
      mocked.whatsappCompose.mockResolvedValueOnce({ ok: false, typed: true, sent: false });
      await loop.runText('WhatsApp par Amit ko hi bhejo');
      expect(loop.getState().reply).toBe('Message type ho gaya, par send verify nahi hua — WhatsApp me check karein.');
      expect(loop.getState().incident?.step).toBe('whatsapp_send');
      expect(loop.getState().checklist?.finalGoalPassed).toBe(false);
    });
  });
});

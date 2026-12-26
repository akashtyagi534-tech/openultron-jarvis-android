import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockHandoff = vi.fn(async (_opts: unknown) => ({
  copied: true,
  accessibility: true,
  appFound: true,
  packageName: 'com.google.antigravity',
  launched: true,
  armed: true,
  autoSendRequested: false,
  message: 'Anti Gravity khul raha hai — prompt fill hoga (Send Sentinel approval par rukega).',
}));
const mockPressSend = vi.fn(async () => ({ sent: true, cleared: true }));

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    handoffToAntiGravity: (opts: unknown) => mockHandoff(opts),
    pressSend: () => mockPressSend(),
  },
}));

import {
  consumePendingAntigravityPrompt,
  getPendingAntigravityPrompt,
  scanIdeasAndBuildPrompt,
  sendPromptToAntigravity,
} from './selfUpgradeBridge';

beforeEach(() => {
  vi.clearAllMocks();
  consumePendingAntigravityPrompt();
});

describe('Self-Upgrade Bridge (Research -> Prompt -> Antigravity)', () => {
  it('scans a GitHub repo and YouTube notes via Hacker/Ultron and builds a ready-to-paste prompt', async () => {
    const plan = await scanIdeasAndBuildPrompt(
      {
        repoUrl: 'https://github.com/google/artemis',
        topic: 'android accessibility speed',
        youtubeNotes: 'Use 0..1000 normalized coordinates for Vision grounding.',
      },
      {
        fetchGithubRepo: async (slug) => ({
          name: slug,
          description: 'Android agent testing toolkit',
          readme: 'Normalized grounding and action bursts.',
          tree: ['README.md', 'artemis/'],
        }),
        searchWeb: async () => [{ title: 'YouTube Demo', url: 'https://youtube.com/watch?v=123', summary: 'Fast tap demo' }],
        askLlm: async (prompt) => {
          expect(prompt).toContain('google/artemis');
          expect(prompt).toContain('0..1000');
          return 'Upgrade openultron-jarvis-android with fast 0..1000 Vision grounding and verify via npx tsc --noEmit and vitest.';
        },
      },
    );

    expect(plan.agent).toBe('ultron');
    expect(plan.repoSlug).toBe('google/artemis');
    expect(plan.findings.length).toBeGreaterThanOrEqual(2);
    expect(plan.prompt).toContain('openultron-jarvis-android');
  });

  it('falls back to the deterministic template if LLM fails and routes security scans to Hacker', async () => {
    const plan = await scanIdeasAndBuildPrompt(
      { topic: 'OWASP security audit improvements' },
      {
        searchGithub: async () => [{ title: 'sec-tool', url: 'https://github.com/o/sec-tool', summary: 'Audit helper' }],
        searchWeb: async () => [],
        askLlm: async () => {
          throw new Error('offline');
        },
      },
    );
    expect(plan.agent).toBe('hacker');
    expect(plan.prompt).toContain('npx tsc --noEmit');
    expect(plan.prompt).toContain('openultron-jarvis-android');
  });

  it('copies, fills Antigravity input box with pasteOnly=true, pauses at Sentinel gate, then sends on approval', async () => {
    const promptText = 'Upgrade openultron-jarvis-android with fast dragBetween.';
    const staged = await sendPromptToAntigravity(promptText, {
      approved: false,
      copyText: async () => true,
    });
    expect(staged).toMatchObject({
      ok: true,
      copied: true,
      pasted: true,
      sent: false,
      pendingApproval: true,
    });
    expect(mockHandoff).toHaveBeenCalledWith({
      prompt: promptText,
      autoSend: false,
      pasteOnly: true,
    });
    expect(getPendingAntigravityPrompt()).toBe(promptText);
    expect(mockPressSend).not.toHaveBeenCalled();

    const approved = await sendPromptToAntigravity(promptText, { approved: true });
    expect(approved).toMatchObject({ ok: true, sent: true, pendingApproval: false });
    expect(mockPressSend).toHaveBeenCalledTimes(1);
    expect(getPendingAntigravityPrompt()).toBeNull();
  });

  it('rejects empty prompt safely', async () => {
    const res = await sendPromptToAntigravity('   ');
    expect(res.ok).toBe(false);
    expect(mockHandoff).not.toHaveBeenCalled();
  });
});

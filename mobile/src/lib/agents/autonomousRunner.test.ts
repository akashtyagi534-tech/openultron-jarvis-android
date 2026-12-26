import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  askWithMemory: vi.fn(async (p: string) => `Safe output for ${p.slice(0, 40)}`),
  askAboutImage: vi.fn(async () => 'Vision summary from screenshot'),
  captureScreen: vi.fn(async () => ({ image: 'base64-img' })),
  readScreen: vi.fn(async () => ({ text: 'sample screen text', pkg: 'com.whatsapp' })),
  openApp: vi.fn(async () => undefined),
  recentNotifications: vi.fn(async () => ({
    notifications: [{ id: '1', pkg: 'com.whatsapp', title: 'Amit', text: 'Hi Boss', sub: '', ts: 1, ongoing: false }],
  })),
  getTelemetry: vi.fn(async () => ({
    battery: { pct: 78, charging: false, tempC: 30, voltageMv: 4000, health: 'good' },
    ram: { usedBytes: 1, availBytes: 1, totalBytes: 2, pct: 52, lowMemory: false },
    storage: { usedBytes: 1, freeBytes: 1, totalBytes: 2, pct: 40 },
    cpu: { cores: 8, arch: 'arm64', load1m: null },
    network: { connected: true, type: 'wifi' as const, rxBytes: 0, txBytes: 0, rxBps: 0, txBps: 0 },
    dnd: { granted: false, mode: 'all' as const },
    display: { brightnessPct: 50, canWriteSettings: false },
    audio: { music: 5, musicMax: 15, ring: 5, ringMax: 15, alarm: 5, alarmMax: 15 },
    device: { model: 'Test', androidVersion: '14', sdk: 34 },
  })),
  multiEngineSearch: vi.fn(async () => ({
    source: 'Google CSE',
    findings: [{ title: 'AI Update', url: 'https://example.com', summary: 'Fresh summary' }],
  })),
  putAgentTask: vi.fn(),
  postAgentBoard: vi.fn(),
  recordAgentTurn: vi.fn(async () => undefined),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

vi.mock('../../plugins/brain-memory', () => ({
  BrainMemory: {
    putAgentTask: mocks.putAgentTask,
    listAgentTasks: vi.fn(async () => ({ tasks: [] })),
    postAgentBoard: mocks.postAgentBoard,
    listAgentBoard: vi.fn(async () => ({ entries: [] })),
  },
}));

vi.mock('../../plugins/device-control', () => ({
  DeviceControl: {
    getTelemetry: mocks.getTelemetry,
  },
}));

vi.mock('../orchestrator', () => ({
  askWithMemory: mocks.askWithMemory,
  askAboutImage: mocks.askAboutImage,
  captureScreen: mocks.captureScreen,
  readScreen: mocks.readScreen,
  openApp: mocks.openApp,
  recentNotifications: mocks.recentNotifications,
}));

vi.mock('../web/intel', () => ({
  multiEngineSearch: mocks.multiEngineSearch,
}));

vi.mock('../routines/scheduler', () => ({
  parseRoutinePhrase: vi.fn(() => null),
  saveRoutine: vi.fn(async (x: { label: string; hour: number; minute: number }) => x),
}));

vi.mock('../voice/localActions', () => ({
  executeLocalAction: vi.fn(async () => ({ ok: true, text: 'Done.' })),
}));

vi.mock('./agentMemory', () => ({
  agentMemoryContext: vi.fn(async () => ''),
  recordAgentTurn: mocks.recordAgentTurn,
}));

vi.mock('../memory/brain', () => ({
  looksLikeSecret: () => false,
  remember: vi.fn(async () => ({ id: 'm1' })),
}));

vi.mock('../knowledge/rag', () => ({
  searchKnowledgeContext: vi.fn(async () => ({ context: '', sources: [] })),
}));

vi.mock('../sync/driveSync', () => ({
  getDriveAccessToken: vi.fn(async () => ''),
  syncBrainToDrive: vi.fn(async () => ({ fileId: 'f1', name: 'jarvis-brain-latest.json', syncedAt: 'now' })),
}));

import {
  approveAndResumeAutonomous,
  detectStepTool,
  getAutonomousState,
  isRiskyExternalStep,
  runAutonomousGoal,
  selectAgentForStep,
  skipPausedAutonomousStep,
  stopAutonomousGoal,
} from './autonomousRunner';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  vi.clearAllMocks();
  stopAutonomousGoal();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('advanced 9-agent autonomous goal runner', () => {
  it('delegates steps across all 9 specialists and never routes coding/security to Dilruba', () => {
    expect(selectAgentForStep('Fix TypeScript crash bug', 'dilruba')).toBe('ultron');
    expect(selectAgentForStep('Run OWASP security checklist', 'dilruba')).toBe('hacker');
    expect(selectAgentForStep('Check battery and RAM health')).toBe('sentinel');
    expect(selectAgentForStep('Read screen UI layout')).toBe('vision');
    expect(selectAgentForStep('Open YouTube app')).toBe('spidey');
    expect(selectAgentForStep('Check recent notifications')).toBe('spidey');
    expect(selectAgentForStep('Draft viral Instagram Reel hook')).toBe('thunder');
    expect(selectAgentForStep('Prepare Flipkart listing QC checklist')).toBe('biz');
    expect(selectAgentForStep('Write heartfelt Hindi shayari')).toBe('dilruba');
    expect(selectAgentForStep('Search latest AI news')).toBe('jarvis');
  });

  it('distinguishes safe app open/draft from risky external actions under Sentinel Gate', () => {
    expect(isRiskyExternalStep('WhatsApp open karo')).toBe(false);
    expect(detectStepTool('WhatsApp open karo')).toBe('open_app');
    expect(isRiskyExternalStep('Draft a WhatsApp message to Amit')).toBe(false);

    expect(isRiskyExternalStep('Amit ko WhatsApp message bhej do')).toBe(true);
    expect(isRiskyExternalStep('Call Rahul')).toBe(true);
    expect(isRiskyExternalStep('Delete old files')).toBe(true);
    expect(isRiskyExternalStep('Pay 500 on GPay')).toBe(true);
    expect(isRiskyExternalStep('Instagram par post karo')).toBe(true);
    expect(isRiskyExternalStep('nmap scan target')).toBe(true);
  });

  it('executes real safe tools across specialists and falls back from empty readScreen to Screen Vision', async () => {
    mocks.askWithMemory.mockResolvedValueOnce(
      [
        '1. [sentinel] Check battery and RAM status',
        '2. [spidey] Check recent notifications',
        '3. [jarvis] Search latest AI updates',
        '4. [vision] Check screen text right now',
      ].join('\n'),
    );
    mocks.readScreen.mockResolvedValueOnce({ text: '', pkg: 'com.test' });

    const res = await runAutonomousGoal('Full phone briefing aur web check');
    expect(res.ok).toBe(true);
    expect(res.completedSteps).toBe(4);
    expect(res.agentsUsed).toEqual(expect.arrayContaining(['sentinel', 'spidey', 'jarvis', 'vision']));
    expect(mocks.getTelemetry).toHaveBeenCalledTimes(1);
    expect(mocks.recentNotifications).toHaveBeenCalledTimes(1);
    expect(mocks.multiEngineSearch).toHaveBeenCalledTimes(1);
    expect(mocks.captureScreen).toHaveBeenCalledTimes(1);
    expect(mocks.askAboutImage).toHaveBeenCalledTimes(1);
    expect(res.incidents).toHaveLength(1);
    expect(res.incidents[0].fallbackUsed).toBe('Screen Vision capture');
    expect(res.traces.find((t) => t.tool === 'screen')?.output).toBe('Vision summary from screenshot');
  });

  it('pauses risky external actions under Sentinel Gate and resumes remaining steps after Skip', async () => {
    mocks.askWithMemory.mockResolvedValueOnce(
      [
        '1. [jarvis] Checklist banao',
        '2. [sentinel] Amit ko WhatsApp message bhej do',
        '3. [sentinel] Check battery status',
      ].join('\n'),
    );

    const paused = await runAutonomousGoal('Checklist banao aur Amit ko WhatsApp message bhej do');
    expect(paused.ok).toBe(false);
    expect(paused.pausedForApproval).toBe('Amit ko WhatsApp message bhej do');
    expect(paused.summary).toContain('Sentinel Gate paused');
    expect(getAutonomousState().pausedStepIndex).toBe(2);

    const resumed = await skipPausedAutonomousStep();
    expect(resumed.ok).toBe(true);
    expect(resumed.traces.map((t) => t.status)).toEqual(['done', 'skipped', 'done']);
    expect(resumed.summary).toContain('1 step skipped');
    expect(mocks.getTelemetry).toHaveBeenCalledTimes(1);
  });

  it('honestly opens the app on Approve without faking message sent, and resumes remaining steps', async () => {
    mocks.askWithMemory.mockResolvedValueOnce(
      [
        '1. [sentinel] Amit ko WhatsApp message bhej do',
        '2. [spidey] Check recent notifications',
      ].join('\n'),
    );

    const paused = await runAutonomousGoal('Amit ko WhatsApp message bhej do aur notifications check karo');
    expect(paused.pausedForApproval).toBe('Amit ko WhatsApp message bhej do');

    const resumed = await approveAndResumeAutonomous();
    expect(resumed.ok).toBe(true);
    expect(mocks.openApp).toHaveBeenCalledWith('whatsapp');
    const approvedTrace = resumed.traces.find((t) => t.index === 1);
    expect(approvedTrace?.status).toBe('approved');
    expect(approvedTrace?.output).toContain('manual tap');
    expect(approvedTrace?.output.toLowerCase()).not.toContain('message sent');
    expect(mocks.recentNotifications).toHaveBeenCalledTimes(1);
  });

  it('clears pending paused session when STOP is pressed', async () => {
    mocks.askWithMemory.mockResolvedValueOnce('1. [sentinel] Delete old backup files\n2. [jarvis] Wrap up');
    await runAutonomousGoal('Delete old backup files');
    stopAutonomousGoal();
    const after = await approveAndResumeAutonomous();
    expect(after.ok).toBe(false);
    expect(after.summary).toContain('No paused');
  });
});

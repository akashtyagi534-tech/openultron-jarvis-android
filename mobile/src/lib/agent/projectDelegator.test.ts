import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    openApp: vi.fn(async () => undefined),
    openUrl: vi.fn(async () => ({ opened: 'url' })),
    typeText: vi.fn(async () => undefined),
    pressSend: vi.fn(async () => undefined),
    startJarvis: vi.fn(async () => ({ running: true })),
    showOrb: vi.fn(async () => undefined),
    extendFollowUp: vi.fn(async () => undefined),
    openGeminiNotebook: vi.fn(async () => ({ opened: true, notebookFound: true, text: 'Logged', screen: '' })),
  },
}));

vi.mock('../orchestrator', () => ({
  readScreen: vi.fn(async () => ({ pkg: 'ai.antigem', text: 'Build passed. Tests green. Pending: push APK release.' })),
  captureScreen: vi.fn(async () => ({ image: '' })),
  askAboutImage: vi.fn(async () => ''),
  askWithMemory: vi.fn(async () =>
    JSON.stringify({
      summary: 'Build aur tests green hain, bas APK release pending hai.',
      done: 'Build & tests passed',
      pending: 'Push APK release',
    }),
  ),
}));

import { UltronAutomation } from '../../plugins/automation';
import {
  checkProjectProgress,
  delegateToProjectApp,
  hasDestructiveCodeIntent,
  listProjectStatusLogs,
} from './projectDelegator';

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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Cross-App Project Manager & Coding Delegation', () => {
  it('detects destructive/code-push prompts and holds behind Sentinel confirmation', async () => {
    expect(hasDestructiveCodeIntent('git push --force origin main')).toBe(true);
    expect(hasDestructiveCodeIntent('fix CSS alignment')).toBe(false);

    const res = await delegateToProjectApp({
      targetApp: 'antigem',
      project: 'openultron',
      instruction: 'run git push --force origin main',
    });
    expect(UltronAutomation.openApp).toHaveBeenCalledWith({ app: 'antigem' });
    expect(UltronAutomation.pressSend).not.toHaveBeenCalled();
    expect(res.pending).toBe('sendDelegation');
    expect(res.text).toContain('Sentinel');
  });

  it('checks project progress, saves snapshot to project_status_logs, and syncs J.A.R.V.I.S notebook when requested', async () => {
    const res = await checkProjectProgress({ project: 'openultron', syncNotebook: true });
    expect(res.text).toContain('Build aur tests green hain');
    expect(res.log.notebookSynced).toBe(true);
    expect(UltronAutomation.openGeminiNotebook).toHaveBeenCalled();
    const logs = await listProjectStatusLogs('openultron', 5);
    expect(logs).toHaveLength(1);
    expect(logs[0].doneItems).toBe('Build & tests passed');
  });
});

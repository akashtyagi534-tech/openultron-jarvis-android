import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const telemetryMock = vi.fn();
const permissionStatusMock = vi.fn();
const listEventsMock = vi.fn();
const listAgentTasksMock = vi.fn();

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    status: vi.fn(async () => ({ notifications: true, accessibility: true, canCapture: true })),
    deviceStats: vi.fn(async () => ({ power: null, memoryPct: null, charging: false })),
    notifications: vi.fn(async () => ({
      notifications: [
        { id: '1', pkg: 'com.whatsapp', title: 'Amit', text: 'Kal milte hain', sub: '', ts: 1, ongoing: false },
        { id: '2', pkg: 'com.instagram.android', title: 'Akash', text: 'New reel DM', sub: '', ts: 2, ongoing: false },
      ],
    })),
  },
}));

vi.mock('../../plugins/device-control', () => ({
  DeviceControl: {
    getTelemetry: (...args: unknown[]) => telemetryMock(...args),
  },
}));

vi.mock('../../plugins/calendar', () => ({
  Calendar: {
    permissionStatus: (...args: unknown[]) => permissionStatusMock(...args),
    listEvents: (...args: unknown[]) => listEventsMock(...args),
  },
}));

vi.mock('../agents/workspaceStore', () => ({
  listAgentTasks: (...args: unknown[]) => listAgentTasksMock(...args),
}));

vi.mock('../memory/brain', () => ({
  recall: vi.fn(async () => [
    { id: 't1', kind: 'reminder', title: 'Client call 10 AM', body: '', tags: '', created: 1, updated: 1 },
  ]),
}));

import { buildLiveSystemStatus, buildMorningBriefing, hasBriefedToday, shouldAutoRunMorningBriefing } from './morningBriefing';
import { saveExtendedPrefs } from '../jarvis-prefs';
import { REAL_DATA_UNAVAILABLE } from '../identity';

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
  telemetryMock.mockReset();
  permissionStatusMock.mockReset();
  listEventsMock.mockReset();
  listAgentTasksMock.mockReset();

  telemetryMock.mockResolvedValue({
    battery: { pct: 73, charging: true },
    ram: { pct: 64, usedBytes: 7_680_000_000, totalBytes: 12_000_000_000 },
  });
  permissionStatusMock.mockResolvedValue({ read: true, write: true });
  listEventsMock.mockResolvedValue({
    events: [{ id: 'e1', title: 'Team standup', startMs: new Date('2026-12-22T10:00:00').getTime() }],
  });
  listAgentTasksMock.mockResolvedValue([
    { id: 't1', agentId: 'ultron', taskTitle: 'Fix login bug', status: 'pending' },
    { id: 't2', agentId: 'hacker', taskTitle: 'Audit OWASP checklist', status: 'running' },
    { id: 't3', agentId: 'dilruba', taskTitle: 'Shayari', status: 'done' },
    { id: 't4', agentId: 'ultron', taskTitle: 'Refactor build', status: 'failed' },
  ]);
});

afterEach(() => vi.unstubAllGlobals());

describe('morning briefing', () => {
  it('groups overnight notifications + reminders and greets owner title once per morning', async () => {
    saveExtendedPrefs({ ownerTitle: 'Boss', morningEnabled: true, morningOnUnlock: true });
    const morning = new Date('2026-12-22T07:30:00');
    expect(shouldAutoRunMorningBriefing(morning)).toBe(true);
    expect(shouldAutoRunMorningBriefing(new Date('2026-12-22T23:30:00'))).toBe(false);

    const res = await buildMorningBriefing({ markDone: true });
    expect(res.text).toContain('Good morning Boss');
    expect(res.text).toContain('WhatsApp');
    expect(res.text).toContain('Amit');
    expect(res.text).toContain('Instagram');
    expect(res.text).toContain('Client call 10 AM');
    expect(res.notificationCount).toBe(2);
    expect(res.reminderCount).toBe(1);

    // Real telemetry + task + calendar numbers instead of fake claims.
    expect(res.text).toContain('Battery 73% (charging).');
    expect(res.text).toContain('RAM 64% used (7.7 GB / 12.0 GB).');
    expect(res.text).toContain('Tasks: pending 1, running 1, completed 1, failed 1.');
    expect(res.text).toContain('Team standup');
    expect(res.calendarCount).toBe(1);
    expect(res.morningTaskCount).toBe(4);
    expect(res.batteryPct).toBe(73);
    expect(res.ramPct).toBe(64);
    expect(res.morningTaskCounts).toEqual({ pending: 1, running: 1, completed: 1, failed: 1, needsApproval: 0, total: 4 });

    expect(hasBriefedToday()).toBe(true);
    expect(shouldAutoRunMorningBriefing(new Date())).toBe(false);
  });

  it('uses explicit honest fallbacks when real device, task or calendar tools fail', async () => {
    telemetryMock.mockRejectedValue(new Error('native bridge unavailable'));
    listAgentTasksMock.mockRejectedValue(new Error('db unavailable'));
    permissionStatusMock.mockRejectedValue(new Error('calendar unavailable'));
    saveExtendedPrefs({ ownerTitle: 'Boss', morningEnabled: true, morningOnUnlock: true });

    const res = await buildMorningBriefing({ markDone: false });
    expect(res.text).toContain(`${REAL_DATA_UNAVAILABLE} (battery)`);
    expect(res.text).toContain(`${REAL_DATA_UNAVAILABLE} (RAM)`);
    expect(res.text).toContain(`${REAL_DATA_UNAVAILABLE} (task list)`);
    expect(res.text).toContain(`${REAL_DATA_UNAVAILABLE} (calendar tool).`);
    expect(res.batteryPct).toBeNull();
    expect(res.ramPct).toBeNull();
    expect(res.morningTaskCounts).toBeNull();
    // Never claim status normal / report complete without data.
    expect(res.text).not.toMatch(/saare system normal|sab system normal/i);
  });

  it('builds live system status with exact battery, RAM and pending task counts', async () => {
    const status = await buildLiveSystemStatus();
    expect(status.text).toContain('Battery 73% (charging)');
    expect(status.text).toContain('RAM 64% used');
    expect(status.text).toContain('7.7 GB used / 12.0 GB total');
    expect(status.text).toContain(
      'Tasks: pending 1, running 1, completed 1, failed 1 (total 4)',
    );
    expect(status.batteryPct).toBe(73);
    expect(status.ramPct).toBe(64);
    expect(status.taskCounts?.pending).toBe(1);
  });

  it('live system status is honest when readings are unavailable', async () => {
    telemetryMock.mockRejectedValue(new Error('no bridge'));
    listAgentTasksMock.mockRejectedValue(new Error('no db'));
    const status = await buildLiveSystemStatus();
    expect(status.text).toContain(`Battery: ${REAL_DATA_UNAVAILABLE}`);
    expect(status.text).toContain(`RAM: ${REAL_DATA_UNAVAILABLE}`);
    expect(status.text).toContain(`Tasks: ${REAL_DATA_UNAVAILABLE}`);
  });
});

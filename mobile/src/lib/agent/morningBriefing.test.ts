import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    status: vi.fn(async () => ({ notifications: true, accessibility: true, canCapture: true })),
    notifications: vi.fn(async () => ({
      notifications: [
        { id: '1', pkg: 'com.whatsapp', title: 'Amit', text: 'Kal milte hain', sub: '', ts: 1, ongoing: false },
        { id: '2', pkg: 'com.instagram.android', title: 'Akash', text: 'New reel DM', sub: '', ts: 2, ongoing: false },
      ],
    })),
  },
}));

vi.mock('../memory/brain', () => ({
  recall: vi.fn(async () => [
    { id: 't1', kind: 'reminder', title: 'Client call 10 AM', body: '', tags: '', created: 1, updated: 1 },
  ]),
}));

import { buildMorningBriefing, hasBriefedToday, shouldAutoRunMorningBriefing } from './morningBriefing';
import { saveExtendedPrefs } from '../jarvis-prefs';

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

beforeEach(() => vi.stubGlobal('localStorage', new MemoryStorage()));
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

    expect(hasBriefedToday()).toBe(true);
    expect(shouldAutoRunMorningBriefing(new Date())).toBe(false);
  });
});

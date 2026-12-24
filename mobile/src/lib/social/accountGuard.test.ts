import { describe, expect, it, vi } from 'vitest';
import {
  assertPublishingIdentity,
  buildWaMeLink,
  normalizeHandle,
  resolvePhoneE164,
  verifyPublishingIdentity,
} from './accountGuard';
import { bestPostingSlots, buildPostingSchedule, suggestNextSlot, type EngagementSample } from './scheduling';

describe('publishing identity guard', () => {
  it('normalizes handles from raw text and profile URLs', () => {
    expect(normalizeHandle('@AkashTyagi')).toBe('akashtyagi');
    expect(normalizeHandle('https://youtube.com/@AkashTyagi/')).toBe('akashtyagi');
    expect(normalizeHandle('https://www.instagram.com/akash.tyagi?hl=en')).toBe('akash.tyagi');
    expect(normalizeHandle('  ')).toBe('');
  });

  it('allows publishing only when the active handle matches the target', () => {
    const ok = verifyPublishingIdentity('youtube', '@akashtyagi534', { platform: 'youtube', handle: 'AkashTyagi534' });
    expect(ok.ok).toBe(true);
    expect(ok.status).toBe('verified');
    expect(ok.steps).toEqual([]);
    expect(ok.autoSwitchSupported).toBe(false);
  });

  it('blocks on mismatch and returns manual switching steps without auto credential entry', () => {
    const v = verifyPublishingIdentity('instagram', '@target.account', { platform: 'instagram', handle: 'other.account' });
    expect(v.ok).toBe(false);
    expect(v.status).toBe('mismatch');
    expect(v.reason).toContain('@other.account');
    expect(v.reason).toContain('@target.account');
    expect(v.steps.join(' ')).toMatch(/manually/i);
    expect(v.steps.join(' ')).toMatch(/will not enter passwords/i);
    expect(() => assertPublishingIdentity('instagram', '@target.account', { platform: 'instagram', handle: 'other.account' })).toThrow(
      /does not match/,
    );
  });

  it('blocks when identity is unknown, wrong platform, or target missing', () => {
    expect(verifyPublishingIdentity('telegram', '@mychannel', null).status).toBe('unverified');
    expect(verifyPublishingIdentity('telegram', '@mychannel', { platform: 'youtube', handle: 'mychannel' }).ok).toBe(false);
    expect(verifyPublishingIdentity('facebook', '@page', { platform: 'facebook', handle: 'x' }).ok).toBe(false);
    expect(verifyPublishingIdentity('facebook', '123456', { platform: 'facebook', pageId: '123456' }).ok).toBe(true);
    expect(verifyPublishingIdentity('youtube', '', { platform: 'youtube', handle: 'x' }).ok).toBe(false);
  });
});

describe('WhatsApp draft helpers', () => {
  it('resolves local numbers with country code and strips formatting', () => {
    expect(resolvePhoneE164('98765 43210')).toBe('919876543210');
    expect(resolvePhoneE164('+91 98765-43210')).toBe('919876543210');
    expect(resolvePhoneE164('09876543210')).toBe('919876543210');
    expect(resolvePhoneE164('00919876543210')).toBe('919876543210');
    expect(resolvePhoneE164('+1 (415) 555-2671', '91')).toBe('14155552671');
    expect(resolvePhoneE164('9876543210', '44')).toBe('449876543210');
    expect(() => resolvePhoneE164('12345')).toThrow(/10–15 digits/);
    expect(() => resolvePhoneE164('')).toThrow(/empty/i);
  });

  it('builds wa.me chat draft links with URL-encoded text', () => {
    expect(buildWaMeLink('9876543210', 'Namaste boss!')).toBe('https://wa.me/919876543210?text=Namaste%20boss!');
    expect(buildWaMeLink('+91 9876543210')).toBe('https://wa.me/919876543210');
  });
});

describe('proactive posting-time advisory', () => {
  const localDate = (day: number, hour: number) => new Date(2026, 11, day, hour, 0, 0, 0).getTime();

  it('computes best local hours from supplied engagement history', () => {
    const samples: EngagementSample[] = [];
    for (let d = 1; d <= 5; d++) {
      samples.push({ platform: 'instagram', postedAt: localDate(d, 20), engagement: 100 + d });
      samples.push({ platform: 'instagram', postedAt: localDate(d, 9), engagement: 10 });
    }
    const slots = bestPostingSlots(samples);
    expect(slots[0].hour).toBe(20);
    expect(slots[0].samples).toBe(5);
    expect(slots[0].averageEngagement).toBeGreaterThan(90);

    const now = new Date(2026, 11, 20, 10, 0, 0, 0).getTime();
    const next = suggestNextSlot(samples, 'instagram', now);
    expect(next.basis).toBe('local-history');
    expect(next.hour).toBe(20);
    expect(next.ts).toBe(new Date(2026, 11, 20, 20, 0, 0, 0).getTime());
    expect(next.confidence).toBeGreaterThan(0.3);
  });

  it('falls back to labelled generic heuristic when history is thin', () => {
    const s1 = suggestNextSlot([], 'youtube', new Date(2026, 11, 20, 10, 0, 0, 0).getTime());
    expect(s1.basis).toBe('default-heuristic');
    expect(s1.hour).toBe(13);
    expect(s1.note).toMatch(/generic windows/i);
    expect(s1.note).toMatch(/not measured analytics/i);

    const now = new Date(2026, 11, 20, 21, 0, 0, 0).getTime();
    const s2 = suggestNextSlot([], 'youtube', now);
    expect(s2.hour).toBe(8);
    expect(s2.ts).toBe(new Date(2026, 11, 21, 8, 0, 0, 0).getTime());
  });

  it('builds strictly increasing schedules', () => {
    const now = new Date(2026, 11, 20, 9, 0, 0, 0).getTime();
    const schedule = buildPostingSchedule([], 'youtube', now, 3);
    expect(schedule).toHaveLength(3);
    expect(schedule[0].hour).toBe(13);
    expect(schedule[1].hour).toBe(20);
    expect(schedule[2].ts).toBeGreaterThan(schedule[1].ts);
  });
});

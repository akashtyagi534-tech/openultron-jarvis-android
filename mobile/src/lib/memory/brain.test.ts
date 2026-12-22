import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearMemories,
  forget,
  learnRule,
  looksLikeSecret,
  memoryContext,
  memoryStats,
  recall,
  remember,
  rememberTurn,
  scoreMemory,
} from './brain';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(k: string): string | null {
    return this.store.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.store.set(k, v);
  }
  removeItem(k: string): void {
    this.store.delete(k);
  }
  clear(): void {
    this.store.clear();
  }
}

beforeEach(async () => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  await clearMemories();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('looksLikeSecret', () => {
  it('refuses passwords, OTPs, tokens and API keys', () => {
    expect(looksLikeSecret('password=hunter2')).toBe(true);
    expect(looksLikeSecret('Password: hunter2')).toBe(true);
    expect(looksLikeSecret('OTP: 123456')).toBe(true);
    expect(looksLikeSecret('api_key: sk-123456789')).toBe(true);
    expect(looksLikeSecret('token=abcdef123')).toBe(true);
  });

  it('does not flag ordinary notes', () => {
    expect(looksLikeSecret('Client meeting notes for tomorrow')).toBe(false);
    expect(looksLikeSecret('Mera password yaad rakhna')).toBe(false);
    expect(looksLikeSecret('Order #1234 delivered')).toBe(false);
  });
});

describe('remember / recall / forget', () => {
  it('saves a memory and finds it by title or tag keywords', async () => {
    const saved = await remember({
      kind: 'note',
      title: 'Client meeting with Acme',
      body: 'Discuss guard deployment in Noida',
      tags: ['work', 'acme'],
    });
    expect(saved.id).toBeTruthy();
    expect(saved.kind).toBe('note');
    expect(saved.tags).toBe('work acme');

    const byTitle = await recall('meeting');
    expect(byTitle.map((m) => m.id)).toContain(saved.id);

    const byTag = await recall('acme');
    expect(byTag[0].id).toBe(saved.id);

    const byBody = await recall('noida');
    expect(byBody.map((m) => m.id)).toContain(saved.id);
  });

  it('returns everything for an empty query and filters by kind', async () => {
    await remember({ kind: 'note', title: 'Alpha note' });
    await remember({ kind: 'idea', title: 'Beta idea' });
    expect(await recall('')).toHaveLength(2);
    const ideas = await recall('idea');
    expect(ideas.map((m) => m.title)).toEqual(['Beta idea']);
  });

  it('updates an existing memory in place when the id matches', async () => {
    const a = await remember({ kind: 'task', title: 'Call client', body: 'first' });
    const b = await remember({ id: a.id, kind: 'task', title: 'Call client', body: 'second' });
    expect(b.id).toBe(a.id);
    expect(b.created).toBe(a.created);
    expect(await recall('')).toHaveLength(1);
    expect((await recall('second'))[0].body).toBe('second');
  });

  it('forgets one memory and reports stats', async () => {
    const a = await remember({ kind: 'note', title: 'First note' });
    await remember({ kind: 'note', title: 'Second note' });
    expect(await memoryStats()).toEqual({ count: 2, backend: 'localStorage' });
    await forget(a.id);
    const rows = await recall('');
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Second note');
  });

  it('refuses to store secrets such as passwords and API keys', async () => {
    await expect(remember({ kind: 'config', title: 'WiFi', body: 'password: hunter2' })).rejects.toThrow(
      /Password\/OTP\/API key/i,
    );
    expect(await recall('')).toEqual([]);

    // A secret hidden in the title is refused too.
    await expect(remember({ kind: 'note', title: 'api_key=sk-live-9999' })).rejects.toThrow();
    expect(await recall('')).toEqual([]);
  });

  it('learns a rule as a rule memory', async () => {
    const r = await learnRule('Hamesha Hinglish me jawab dena');
    expect(r.kind).toBe('rule');
    expect((await recall('hinglish'))[0].kind).toBe('rule');
  });
});

describe('scoreMemory', () => {
  const now = Date.now();
  const m = (title: string, body: string, tags: string, updated = now) => ({ title, body, tags, updated });

  it('is zero with no usable query words', () => {
    expect(scoreMemory('', m('Client meeting', '', ''))).toBe(0);
    expect(scoreMemory('the and of', m('Client meeting', '', ''))).toBe(0);
    expect(scoreMemory('budget', m('Client meeting', '', ''))).toBe(0);
  });

  it('weights title/tags above body, with a small recency bonus', () => {
    const recentTitle = scoreMemory('meeting', m('Client meeting', '', ''));
    const recentBody = scoreMemory('meeting', m('Client note', 'meeting at 5', ''));
    const recentTag = scoreMemory('meeting', m('Client note', '', 'meeting'));
    expect(recentTitle).toBeGreaterThan(recentBody);
    expect(recentTag).toBeGreaterThan(recentBody);
    expect(recentTitle).toBeGreaterThan(4);
    expect(recentTitle).toBeLessThanOrEqual(4.5);
  });

  it('never lets the recency bonus beat a real match', () => {
    const old = now - 90 * 86_400_000;
    const oldTitle = scoreMemory('meeting', m('Client meeting', '', '', old));
    const recentBody = scoreMemory('meeting', m('Client note', 'meeting at 5', '', now));
    expect(oldTitle).toBe(3);
    expect(recentBody).toBeGreaterThan(2);
    expect(recentBody).toBeLessThan(3);
    expect(oldTitle).toBeGreaterThan(recentBody);
  });
});

describe('memoryContext', () => {
  it('returns relevant memories in a prompt-ready block', async () => {
    await remember({ kind: 'preference', title: 'Reply language', body: 'Always answer in Hinglish' });
    await remember({ kind: 'note', title: 'Grocery list', body: 'milk and eggs' });
    const ctx = await memoryContext('which language should you reply in');
    expect(ctx).toContain('What you remember about this user');
    expect(ctx).toContain('[preference] Reply language');
    expect(ctx).toContain('Always answer in Hinglish');
    expect(ctx).not.toContain('Grocery');
  });

  it('returns an empty string when nothing matches', async () => {
    await remember({ kind: 'note', title: 'Grocery list' });
    expect(await memoryContext('kubernetes ingress')).toBe('');
  });

  it('respects the maxChars budget', async () => {
    await remember({ kind: 'note', title: 'Big note', body: 'x'.repeat(500) });
    await remember({ kind: 'note', title: 'Big note two', body: 'y'.repeat(500) });
    const ctx = await memoryContext('big note', 120);
    expect(ctx.length).toBeLessThan(300);
  });
});

describe('rememberTurn', () => {
  it('stores a compact conversation memory plus adaptive durable insight and recalls it later', async () => {
    await rememberTurn('Mera naam Akash hai', 'Namaste Akash! Main aapki madad kar sakta hoon.');
    const rows = await recall('Akash');
    const kinds = rows.map((r) => r.kind);
    expect(kinds).toContain('conversation');
    expect(kinds).toContain('rule');
    const conv = rows.find((r) => r.kind === 'conversation')!;
    expect(conv.title).toBe('Mera naam Akash hai');
    expect(conv.body).toContain('Namaste Akash');
  });

  it('never throws when memory refuses the entry', async () => {
    await expect(rememberTurn('password: hunter2', 'ok')).resolves.toBeUndefined();
  });
});

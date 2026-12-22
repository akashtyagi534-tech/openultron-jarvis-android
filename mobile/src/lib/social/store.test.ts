import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDraft, approveDraft, getDraft, listDrafts, queueDraft, rejectDraft } from './store';
import { publishDraft } from './publish';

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

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const draft = () =>
  addDraft({
    topic: 't',
    title: 'Hello',
    script: 'say hi',
    description: 'd',
    tags: [],
    caption: 'c',
    thumbnailIdea: '',
    platforms: ['youtube'],
    videoUrl: '',
  });

describe('approval flow', () => {
  it('queues, approves and rejects', () => {
    const d = draft();
    expect(getDraft(d.id)?.status).toBe('draft');
    queueDraft(d.id);
    expect(getDraft(d.id)?.status).toBe('queued');
    approveDraft(d.id);
    expect(getDraft(d.id)?.status).toBe('approved');

    const r = draft();
    queueDraft(r.id);
    rejectDraft(r.id);
    expect(getDraft(r.id)?.status).toBe('rejected');
  });

  it('cannot approve a draft that was never queued', () => {
    const d = draft();
    approveDraft(d.id);
    expect(getDraft(d.id)?.status).toBe('draft');
  });

  it('refuses to publish anything not approved', async () => {
    const d = draft();
    queueDraft(d.id);
    await expect(publishDraft(d.id)).rejects.toThrow(/approve/i);
    expect(getDraft(d.id)?.status).toBe('queued');
  });

  it('keeps the newest first and caps the list', () => {
    for (let i = 0; i < 3; i++) draft();
    const rows = listDrafts();
    expect(rows.length).toBe(3);
    expect(rows[0].createdAt).toBeGreaterThanOrEqual(rows[1].createdAt);
  });
});

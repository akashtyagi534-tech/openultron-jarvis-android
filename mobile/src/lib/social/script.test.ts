import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseGenerated } from './script';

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

describe('parseGenerated', () => {
  it('reads clean JSON', () => {
    const g = parseGenerated('{"title":"T","script":"S","description":"D","tags":["a","b"],"caption":"C","thumbnailIdea":"I"}');
    expect(g.title).toBe('T');
    expect(g.tags).toEqual(['a', 'b']);
    expect(g.caption).toBe('C');
  });

  it('ignores prose and code fences around the object', () => {
    const g = parseGenerated('Here you go:\n```json\n{"title":"T2","script":"S2"}\n```\nbye');
    expect(g.title).toBe('T2');
    expect(g.script).toBe('S2');
  });

  it('keeps the raw text when the model returns no JSON', () => {
    const g = parseGenerated('just some words');
    expect(g.script).toBe('just some words');
    expect(g.title).toBe('');
  });

  it('survives broken JSON', () => {
    const g = parseGenerated('{not json');
    expect(g.title).toBe('');
    expect(g.tags).toEqual([]);
  });
});

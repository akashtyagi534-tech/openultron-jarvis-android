import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));

import { clearContextTurns, pushContextTurn } from '../agents/contextBuffer';
import {
  deletePermanentMemory,
  listPermanentMemories,
  permanentMemoryContext,
  resolveLastReferencedContent,
  savePermanentMemory,
} from './permanentMemory';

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
  clearContextTurns();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('permanentMemory', () => {
  it('saves pinned memories, refuses secrets, injects into prompt context, and supports delete', async () => {
    const saved = await savePermanentMemory({ content: 'Client Amit ka GST Friday ko file karna hai' });
    expect(saved.isPinned).toBe(true);

    await expect(savePermanentMemory({ content: 'password: mySecretPassword123' })).rejects.toThrow(/password/i);

    const rows = await listPermanentMemories(10);
    expect(rows).toHaveLength(1);

    const ctx = await permanentMemoryContext('Amit GST', 600);
    expect(ctx).toContain('PERMANENT PINNED MEMORY');
    expect(ctx).toContain('Client Amit ka GST Friday ko file karna hai');

    await deletePermanentMemory(saved.id);
    expect(await listPermanentMemories(10)).toHaveLength(0);
  });

  it('resolves "isko permanent save karo" from the latest meaningful context turn', () => {
    pushContextTurn('assistant', 'Meeting link tomorrow at 10 AM is ready.');
    pushContextTurn('user', 'isko permanent save karo');
    const resolved = resolveLastReferencedContent('');
    expect(resolved.content).toBe('Meeting link tomorrow at 10 AM is ready.');
  });
});

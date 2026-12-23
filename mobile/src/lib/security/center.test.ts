import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearCrashLogs,
  decryptBackupPayload,
  encryptBackupPayload,
  hashPin,
  loadCrashLogs,
  logErrorEntry,
  selectiveWipeCategory,
} from './center';

const memStorage = (() => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
})();
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true });

describe('security center', () => {
  beforeEach(() => memStorage.clear());

  it('hashes PINs deterministically with salt', async () => {
    const h1 = await hashPin('1234', 'salt-a');
    const h2 = await hashPin('1234', 'salt-b');
    expect(h1).not.toBe('1234');
    expect(h1).not.toBe(h2);
    expect(await hashPin('1234', 'salt-a')).toBe(h1);
  });

  it('encrypts & decrypts backups via PBKDF2 + AES-256-GCM', async () => {
    const env = await encryptBackupPayload('{"hello":"jarvis"}', 'StrongPass99');
    expect(env.format).toBe('jarvis-ultra-backup-v1');
    expect(env.cipherB64).not.toContain('jarvis');
    const dec = await decryptBackupPayload(env, 'StrongPass99');
    expect(dec).toBe('{"hello":"jarvis"}');
  });

  it('redacts secret-looking crash messages and selectively wipes categories', () => {
    logErrorEntry('error', 'Failed with key sk-1234567890abcdefghijklmnop12345');
    expect(loadCrashLogs()[0].message).toContain('redacted');
    localStorage.setItem('jarvis.ultra.todos.v1', '[]');
    expect(selectiveWipeCategory('personal')).toBe(1);
    clearCrashLogs();
    expect(loadCrashLogs()).toHaveLength(0);
  });
});

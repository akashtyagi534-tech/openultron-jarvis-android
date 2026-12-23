/**
 * JARVIS ULTRA Phase 6 — Security, Privacy, Audit & Crash Center:
 *  - Salted SHA-256 PIN App Lock (hash stored in Android Keystore, NEVER plaintext)
 *  - Global Uncaught Crash & Rejection Logger (secrets redacted via `looksLikeSecret`)
 *  - Unified Action Audit Log
 *  - Real Web Crypto PBKDF2 + AES-256-GCM encrypted backup export / decrypt
 */
import { SecureKeys } from '../secure-keys';
import { looksLikeSecret } from '../memory/brain';

export const APP_PIN_HASH_KEY = 'ultron.security.pinHash';
export const APP_PIN_SALT_KEY = 'ultron.security.pinSalt';
const CRASH_KEY = 'jarvis.ultra.crashLogs.v1';
const AUDIT_KEY = 'jarvis.ultra.auditLog.v1';

export type CrashLogEntry = { ts: number; kind: 'error' | 'rejection' | 'manual'; message: string; source?: string };
export type AuditEntry = { ts: number; actor: string; action: string; detail: string };

const toHex = (buf: ArrayBuffer | Uint8Array): string =>
  [...(buf instanceof Uint8Array ? buf : new Uint8Array(buf))].map((b) => b.toString(16).padStart(2, '0')).join('');

const fromB64 = (b64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

const toB64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function hashPin(pin: string, saltHex: string): Promise<string> {
  const data = new TextEncoder().encode(`${saltHex}:${pin}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(digest);
}

export async function setAppPin(pin: string): Promise<void> {
  if (!/^\d{4,8}$/.test(pin.trim())) throw new Error('PIN 4–8 digits ka hona chahiye.');
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const saltHex = toHex(salt);
  const digest = await hashPin(pin.trim(), saltHex);
  await SecureKeys.set({ key: APP_PIN_SALT_KEY, value: saltHex });
  await SecureKeys.set({ key: APP_PIN_HASH_KEY, value: digest });
  recordAuditEvent('boss', 'pin_set', 'Salted SHA-256 App PIN updated in Keystore');
}

export async function isPinSet(): Promise<boolean> {
  const { value } = await SecureKeys.get({ key: APP_PIN_HASH_KEY }).catch(() => ({ value: null }));
  return !!value;
}

export async function verifyAppPin(pin: string): Promise<boolean> {
  const [{ value: salt }, { value: savedHash }] = await Promise.all([
    SecureKeys.get({ key: APP_PIN_SALT_KEY }).catch(() => ({ value: null })),
    SecureKeys.get({ key: APP_PIN_HASH_KEY }).catch(() => ({ value: null })),
  ]);
  if (!salt || !savedHash) return false;
  const computed = await hashPin(pin.trim(), salt);
  return computed === savedHash;
}

export async function clearAppPin(): Promise<void> {
  await SecureKeys.remove({ key: APP_PIN_SALT_KEY }).catch(() => undefined);
  await SecureKeys.remove({ key: APP_PIN_HASH_KEY }).catch(() => undefined);
  recordAuditEvent('boss', 'pin_cleared', 'App PIN removed');
}

// ------------------------------------------------ Global Crash Logger
export function loadCrashLogs(): CrashLogEntry[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CRASH_KEY) : null;
    return raw ? (JSON.parse(raw) as CrashLogEntry[]) : [];
  } catch {
    return [];
  }
}

const TOKEN_LEAK_RE = /\b(sk-[a-zA-Z0-9_-]{16,}|AIza[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|Bearer\s+\S{12,})\b/;

const hasSensitiveText = (text: string): boolean => looksLikeSecret(text) || TOKEN_LEAK_RE.test(text);

export function logErrorEntry(kind: CrashLogEntry['kind'], message: string, source?: string): void {
  const safeMsg = hasSensitiveText(message) ? '[redacted secret-like error text]' : String(message || 'Unknown error').slice(0, 500);
  const entry: CrashLogEntry = { ts: Date.now(), kind, message: safeMsg, ...(source ? { source: source.slice(0, 120) } : {}) };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CRASH_KEY, JSON.stringify([entry, ...loadCrashLogs()].slice(0, 80)));
    }
  } catch {
    /* ignore */
  }
}

export function clearCrashLogs(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(CRASH_KEY);
  } catch {
    /* ignore */
  }
}

let crashInstalled = false;
export function installCrashLogger(): void {
  if (crashInstalled || typeof window === 'undefined') return;
  crashInstalled = true;
  window.addEventListener('error', (ev) => {
    logErrorEntry('error', ev.message || String(ev.error || 'Window error'), ev.filename);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    logErrorEntry('rejection', reason instanceof Error ? reason.message : String(reason));
  });
}

// ------------------------------------------------ Unified Action Audit Log
export function loadAuditLog(): AuditEntry[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(AUDIT_KEY) : null;
    return raw ? (JSON.parse(raw) as AuditEntry[]) : [];
  } catch {
    return [];
  }
}

export function recordAuditEvent(actor: string, action: string, detail: string): void {
  const entry: AuditEntry = { ts: Date.now(), actor, action, detail: hasSensitiveText(detail) ? '[redacted]' : detail.slice(0, 220) };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUDIT_KEY, JSON.stringify([entry, ...loadAuditLog()].slice(0, 150)));
    }
  } catch {
    /* ignore */
  }
}

export function clearAuditLog(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(AUDIT_KEY);
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------ AES-256-GCM Encrypted Backup
export type EncryptedBackupEnvelope = {
  format: 'jarvis-ultra-backup-v1';
  saltB64: string;
  ivB64: string;
  cipherB64: string;
  created: string;
};

async function deriveAesKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBackupPayload(plaintextJson: string, passphrase: string): Promise<EncryptedBackupEnvelope> {
  if (passphrase.length < 6) throw new Error('Passphrase kam se kam 6 characters ka ho.');
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);
  const key = await deriveAesKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintextJson));
  return {
    format: 'jarvis-ultra-backup-v1',
    saltB64: toB64(salt),
    ivB64: toB64(iv),
    cipherB64: toB64(new Uint8Array(cipher)),
    created: new Date().toISOString(),
  };
}

export async function decryptBackupPayload(env: EncryptedBackupEnvelope, passphrase: string): Promise<string> {
  const key = await deriveAesKey(passphrase, fromB64(env.saltB64));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(env.ivB64) }, key, fromB64(env.cipherB64));
  return new TextDecoder().decode(plain);
}

/** Collect non-secret local app data for encrypted export (never reads Keystore secrets). */
export function exportSafeLocalDataJson(): string {
  const out: Record<string, string> = {};
  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.startsWith('jarvis.ultra.') || k === 'ultron.jarvis.settings' || k === 'ultron.jarvis.extPrefs') {
        const v = localStorage.getItem(k);
        if (v !== null && !looksLikeSecret(k)) out[k] = v;
      }
    }
  }
  return JSON.stringify({ exportedAt: new Date().toISOString(), entries: out }, null, 2);
}

export function selectiveWipeCategory(category: 'logs' | 'tasks' | 'personal' | 'learning'): number {
  if (typeof localStorage === 'undefined') return 0;
  const map: Record<typeof category, string[]> = {
    logs: [CRASH_KEY, AUDIT_KEY, 'jarvis.ultra.smartRuleLogs.v1'],
    tasks: ['jarvis.ultra.taskQueue.v1', 'jarvis.ultra.smartRules.v1'],
    personal: ['jarvis.ultra.todos.v1', 'jarvis.ultra.birthdays.v1', 'jarvis.ultra.expenses.v1', 'jarvis.ultra.habits.v1', 'jarvis.ultra.voiceNotes.v1'],
    learning: ['jarvis.ultra.quizHistory.v1', 'jarvis.ultra.learningPlans.v1'],
  };
  let removed = 0;
  for (const k of map[category]) {
    if (localStorage.getItem(k) !== null) {
      localStorage.removeItem(k);
      removed++;
    }
  }
  recordAuditEvent('boss', 'selective_wipe', `Cleared ${category} (${removed} buckets)`);
  return removed;
}

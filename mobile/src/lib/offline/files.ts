/**
 * Offline file toolbox: a small app-private vault (capacitor Filesystem Data
 * directory) with list, details, gzip compress and undoable delete.
 *
 * Pure helpers are exported for tests; the async functions are thin wrappers
 * around @capacitor/filesystem so they never touch the network. Nothing is
 * deleted permanently: delete moves a file into `.trash` and undo moves it back.
 */
import { Directory, Filesystem } from '@capacitor/filesystem';
import { gzipSync } from 'fflate';

export const FILES_BASE = 'ultron-files';
export const FILES_TRASH = `${FILES_BASE}/.trash`;

export type OfflineFile = {
  name: string;
  size: number;
  mtime?: number;
  type: string;
  compressed: boolean;
};

const join = (...parts: string[]): string => parts.filter(Boolean).join('/');

/** Strip directories and dangerous characters so every tool stays inside the vault. */
export function sanitizeFileName(raw: string): string {
  const base = String(raw || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()!
    .replace(/[\u0000-\u001f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  return base.slice(0, 80) || 'note.txt';
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function fileType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.gz')) return 'Gzip archive';
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.log')) return 'Text';
  if (lower.endsWith('.json')) return 'JSON';
  if (lower.endsWith('.csv')) return 'CSV';
  if (lower.endsWith('.pdf')) return 'PDF';
  if (/\.(png|jpe?g|webp|gif)$/.test(lower)) return 'Image';
  return 'File';
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function ensureDir(path: string): Promise<void> {
  try {
    await Filesystem.mkdir({ path, directory: Directory.Data, recursive: true });
  } catch {
    /* already exists */
  }
}

async function readBytes(name: string): Promise<Uint8Array> {
  const res = await Filesystem.readFile({ path: join(FILES_BASE, sanitizeFileName(name)), directory: Directory.Data });
  return base64ToBytes(typeof res.data === 'string' ? res.data : '');
}

async function writeBytes(name: string, bytes: Uint8Array): Promise<void> {
  await ensureDir(FILES_BASE);
  await Filesystem.writeFile({
    path: join(FILES_BASE, sanitizeFileName(name)),
    data: bytesToBase64(bytes),
    directory: Directory.Data,
    recursive: true,
  });
}

export async function listOfflineFiles(): Promise<OfflineFile[]> {
  try {
    await ensureDir(FILES_BASE);
    const res = await Filesystem.readdir({ path: FILES_BASE, directory: Directory.Data });
    const rows = res.files
      .filter((f) => f.type !== 'directory' && !f.name.startsWith('.'))
      .map((f) => ({
        name: f.name,
        size: f.size ?? 0,
        mtime: f.mtime,
        type: fileType(f.name),
        compressed: f.name.toLowerCase().endsWith('.gz'),
      }));
    return rows.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0) || a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

export async function saveOfflineText(name: string, text: string): Promise<OfflineFile> {
  const clean = sanitizeFileName(name);
  const bytes = new TextEncoder().encode(text);
  await writeBytes(clean, bytes);
  return { name: clean, size: bytes.length, type: fileType(clean), compressed: clean.toLowerCase().endsWith('.gz') };
}

export async function readOfflineText(name: string): Promise<string> {
  const bytes = await readBytes(name);
  return new TextDecoder().decode(bytes);
}

/** Gzip a vault file next to the original and report the real before/after sizes. */
export async function compressOfflineFile(name: string): Promise<{ name: string; before: number; after: number }> {
  const clean = sanitizeFileName(name);
  const bytes = await readBytes(clean);
  const gz = gzipSync(bytes);
  const out = `${clean}.gz`;
  await writeBytes(out, gz);
  return { name: out, before: bytes.length, after: gz.length };
}

/** Soft delete: move the file into the `.trash` folder so it can be restored. */
let lastDeleted: string | null = null;

export async function deleteOfflineFile(name: string): Promise<string> {
  const clean = sanitizeFileName(name);
  await ensureDir(FILES_TRASH);
  const to = join(FILES_TRASH, clean);
  try {
    await Filesystem.deleteFile({ path: to, directory: Directory.Data });
  } catch {
    /* no older trashed copy */
  }
  await Filesystem.rename({
    from: join(FILES_BASE, clean),
    to,
    directory: Directory.Data,
    toDirectory: Directory.Data,
  });
  lastDeleted = clean;
  return clean;
}

export async function undoDeleteOfflineFile(): Promise<string | null> {
  const name = lastDeleted;
  if (!name) return null;
  await Filesystem.rename({
    from: join(FILES_TRASH, name),
    to: join(FILES_BASE, name),
    directory: Directory.Data,
    toDirectory: Directory.Data,
  });
  lastDeleted = null;
  return name;
}

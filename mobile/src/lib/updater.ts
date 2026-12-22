/**
 * Approval-based self-updater.
 *
 * Rules it follows (see docs/ARCHITECTURE.md):
 *  - a check may only recommend, never install;
 *  - the manifest must be signed by the user's trusted Ed25519 key;
 *  - the APK is downloaded only after the user approves, and is checked
 *    against the signed SHA-256 before anything is handed to Android;
 *  - Android's own installer confirmation is the last step;
 *  - every step is written to a visible audit log.
 *
 * Manifest envelope (served as JSON):
 *   {
 *     "payload":   "<base64 of the manifest JSON>",
 *     "signature": "<base64 Ed25519 signature over the payload bytes>"
 *   }
 * Manifest JSON:
 *   {
 *     "version": "1.1.0", "versionCode": 2,
 *     "apkUrl": "https://…/ultron.apk", "sha256": "<hex>", "size": 12345,
 *     "notes": "what changed", "securityChanges": ["…"], "minAndroid": 26,
 *     "recommended": "why you should care", "publishedAt": "2026-12-22"
 *   }
 */
import { verifyAsync } from '@noble/ed25519';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { ApkInstaller } from '../plugins/apk-installer';
import { APP_VERSION } from './version';

export type UpdateManifest = {
  version: string;
  versionCode?: number;
  apkUrl: string;
  sha256: string;
  size?: number;
  notes?: string;
  securityChanges?: string[];
  minAndroid?: number;
  recommended?: string;
  publishedAt?: string;
};

export type SignedManifest = { payload: string; signature: string };

const PUBKEY_KEY = 'ultron.update.pubkey';
const URL_KEY = 'ultron.update.url';
const AUDIT_KEY = 'ultron.update.audit';
/** The project's releases are the update source. */
export const GITHUB_REPO = 'akashtyagi534-tech/openultron-jarvis-android';
const DEFAULT_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/update-manifest.json`;
const APK_FILE = 'ultron-update.apk';

// ------------------------------------------------------------------ settings
export const getUpdatePublicKey = (): string =>
  localStorage.getItem(PUBKEY_KEY) ?? (import.meta.env.VITE_UPDATE_PUBKEY as string | undefined) ?? '';

export const setUpdatePublicKey = (key: string): void => {
  const k = key.trim();
  if (k) localStorage.setItem(PUBKEY_KEY, k);
  else localStorage.removeItem(PUBKEY_KEY);
};

export const getManifestUrl = (): string => localStorage.getItem(URL_KEY) || DEFAULT_URL;

export const setManifestUrl = (url: string): void => {
  const u = url.trim();
  if (u) localStorage.setItem(URL_KEY, u);
  else localStorage.removeItem(URL_KEY);
};

// ------------------------------------------------------------------ audit log
export type AuditEntry = { ts: number; action: string; version?: string; detail: string };

export function readAudit(): AuditEntry[] {
  try {
    return JSON.parse(localStorage.getItem(AUDIT_KEY) || '[]') as AuditEntry[];
  } catch {
    return [];
  }
}

export function audit(action: string, detail: string, version?: string): void {
  const rows = readAudit();
  rows.unshift({ ts: Date.now(), action, version, detail });
  localStorage.setItem(AUDIT_KEY, JSON.stringify(rows.slice(0, 100)));
}

export const clearAudit = (): void => localStorage.removeItem(AUDIT_KEY);

// ------------------------------------------------------------------- helpers
const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

const fromHex = (s: string): Uint8Array => {
  const clean = s.trim().replace(/^0x/, '');
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2) throw new Error('Not a hex key.');
  return Uint8Array.from(clean.match(/../g)!.map((x) => parseInt(x, 16)));
};

const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) {
    s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  }
  return btoa(s);
};

/** -1 / 0 / 1 for dotted versions like 1.10.2 vs 1.9.0, with semver-style prereleases. */
export function compareVersions(a: string, b: string): number {
  const core = (v: string) => v.split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  const pre = (v: string) => (v.includes('-') ? v.slice(v.indexOf('-') + 1) : '');
  const pa = core(a);
  const pb = core(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  const ra = pre(a);
  const rb = pre(b);
  if (!ra && !rb) return 0;
  if (!ra) return 1; // a release beats a prerelease of the same core
  if (!rb) return -1;
  const ia = ra.split('.');
  const ib = rb.split('.');
  for (let i = 0; i < Math.max(ia.length, ib.length); i++) {
    if (ia[i] === undefined) return -1;
    if (ib[i] === undefined) return 1;
    const na = /^\d+$/.test(ia[i]);
    const nb = /^\d+$/.test(ib[i]);
    if (na && nb) {
      const d = Number(ia[i]) - Number(ib[i]);
      if (d) return d > 0 ? 1 : -1;
    } else if (ia[i] !== ib[i]) {
      return ia[i] > ib[i] ? 1 : -1;
    }
  }
  return 0;
}

// ----------------------------------------------------------------- verification
export async function verifyManifest(
  envelope: SignedManifest,
  publicKeyHex: string,
): Promise<UpdateManifest> {
  if (!publicKeyHex) {
    throw new Error('No update public key is set. Add your trusted key in Settings first.');
  }
  if (!envelope?.payload || !envelope?.signature) {
    throw new Error('The update manifest is malformed.');
  }
  const payload = b64(envelope.payload);
  let ok = false;
  try {
    ok = await verifyAsync(b64(envelope.signature), payload, fromHex(publicKeyHex));
  } catch {
    ok = false;
  }
  if (!ok) throw new Error('The update signature is not valid. This manifest is NOT from your trusted key.');
  const manifest = JSON.parse(new TextDecoder().decode(payload)) as UpdateManifest;
  if (!manifest.version || !manifest.apkUrl || !manifest.sha256) {
    throw new Error('The signed manifest is missing version, apkUrl or sha256.');
  }
  return manifest;
}

export async function checkForUpdate(): Promise<{ manifest: UpdateManifest; envelope: SignedManifest } | null> {
  const url = getManifestUrl();
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`The update server answered ${res.status}.`);
  const envelope = (await res.json()) as SignedManifest;
  const manifest = await verifyManifest(envelope, getUpdatePublicKey());
  if (compareVersions(manifest.version, APP_VERSION) <= 0) {
    audit('up-to-date', `Checked ${url}; ${manifest.version} is not newer than ${APP_VERSION}.`);
    return null;
  }
  audit('update-found', `Signed manifest offers ${manifest.version} (you have ${APP_VERSION}).`, manifest.version);
  return { manifest, envelope };
}

// ------------------------------------------------------- GitHub release info
export type GitHubRelease = {
  tag: string;
  name: string;
  body: string;
  url: string;
  publishedAt: string;
  assets: Array<{ name: string; url: string; size: number }>;
  hasManifest: boolean;
  hasApk: boolean;
};

/**
 * What's new, from GitHub Releases. Informational only: installing still needs
 * the signed manifest and your approval.
 */
export async function latestGitHubRelease(repo: string = GITHUB_REPO): Promise<GitHubRelease> {
  const slug = /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : GITHUB_REPO;
  const res = await fetch(`https://api.github.com/repos/${slug}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store',
  });
  if (res.status === 404) throw new Error('Is repo me abhi koi release nahi hai.');
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  const j = (await res.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    html_url?: string;
    published_at?: string;
    assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
  };
  const assets = (j.assets ?? [])
    .filter((a) => a.name && a.browser_download_url)
    .map((a) => ({ name: a.name!, url: a.browser_download_url!, size: a.size ?? 0 }));
  return {
    tag: j.tag_name ?? '',
    name: j.name ?? j.tag_name ?? '',
    body: j.body ?? '',
    url: j.html_url ?? `https://github.com/${slug}/releases`,
    publishedAt: j.published_at ?? '',
    assets,
    hasManifest: assets.some((a) => a.name === 'update-manifest.json'),
    hasApk: assets.some((a) => a.name.endsWith('.apk')),
  };
}

// --------------------------------------------------------------------- download
export type DownloadProgress = (got: number, total: number) => void;

/**
 * Download after approval, streaming into the app cache, hashing as it goes.
 * The signed manifest's SHA-256 must match or the file is deleted and the
 * update is refused.
 */
export async function downloadUpdate(manifest: UpdateManifest, onProgress?: DownloadProgress): Promise<string> {
  const res = await fetch(manifest.apkUrl, { cache: 'no-store' });
  if (!res.ok || !res.body) throw new Error(`The download failed (${res.status}).`);
  const total = Number(res.headers.get('content-length') || manifest.size || 0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress?.(got, total);
  }
  const bytes = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.length;
  }
  const digest = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  if (digest.toLowerCase() !== manifest.sha256.trim().toLowerCase()) {
    audit('download-refused', `Checksum mismatch for ${manifest.version}: downloaded ${digest}.`, manifest.version);
    throw new Error('The APK does not match the signed checksum. It was discarded and nothing was installed.');
  }
  await Filesystem.writeFile({
    path: APK_FILE,
    directory: Directory.Cache,
    data: toBase64(bytes),
    recursive: true,
  });
  const uri = (await Filesystem.getUri({ path: APK_FILE, directory: Directory.Cache })).uri;
  audit('downloaded', `${manifest.version}: ${got} bytes, SHA-256 verified.`, manifest.version);
  return uri;
}

/** Hand the verified APK to Android's installer (the user still confirms there). */
export async function installUpdate(apkUri: string, version: string): Promise<void> {
  const path = decodeURIComponent(apkUri.replace(/^file:\/\//, ''));
  await ApkInstaller.install({ path });
  audit('install-requested', `Android's installer was opened for ${version}; the OS asks for final confirmation.`, version);
}

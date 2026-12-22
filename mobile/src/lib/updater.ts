/**
 * In-app updater backed by GitHub Releases (with optional Ed25519 manifest
 * verification for power users).
 *
 * Default flow (1-tap auto-update):
 *  - checks GitHub Releases (`latest`) on app launch, setup/link completion,
 *    app resume, and manual check;
 *  - compares the real installed Android versionCode / versionName against the
 *    latest release (`update-info.json` + GitHub asset metadata);
 *  - downloads the APK natively over HTTPS (GitHub domains only) into app
 *    cache while computing SHA-256 and checking package identity;
 *  - hands the APK to Android's system installer via FileProvider +
 *    REQUEST_INSTALL_PACKAGES (Android verifies the persistent keystore
 *    signature before installing in-place over the existing app).
 *
 * Optional signed manifest flow (Ed25519):
 *  - when the user sets a trusted public key, checkForUpdate() verifies the
 *    signed envelope before downloading.
 */
import { Capacitor } from '@capacitor/core';
import { verifyAsync } from '@noble/ed25519';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { ApkInstaller } from '../plugins/apk-installer';
import { APP_VERSION, APP_VERSION_CODE } from './version';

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

export type AvailableReleaseUpdate = {
  version: string;
  versionCode?: number;
  tag: string;
  apkUrl: string;
  apkName: string;
  sha256?: string;
  size?: number;
  notes?: string;
  minAndroid?: number;
  publishedAt?: string;
  releaseUrl: string;
};

export type InstalledVersion = {
  version: string;
  versionCode: number;
  sdkInt?: number;
};

export const CHECK_UPDATE_EVENT = 'ultron:check-update';

const PUBKEY_KEY = 'ultron.update.pubkey';
const URL_KEY = 'ultron.update.url';
const AUDIT_KEY = 'ultron.update.audit';
/** The project's releases are the update source. */
export const GITHUB_REPO = 'akashtyagi534-tech/openultron-jarvis-android';
const DEFAULT_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/update-manifest.json`;
const APK_FILE = 'ultron-update.apk';
const PREFERRED_APK_NAME = 'ultron-mobile.apk';
const UPDATE_INFO_NAME = 'update-info.json';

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

/** Trigger an immediate background update check (used after setup/link/sign-in). */
export function triggerUpdateCheck(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(CHECK_UPDATE_EVENT));
}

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

export function normalizeSha256(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toLowerCase().replace(/^sha256:/, '').trim();
  return /^[0-9a-f]{64}$/.test(clean) ? clean : undefined;
}

export function isAllowedApkUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'github.com' || h === 'api.github.com' || h.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

export function parseReleaseVersion(tagOrName: string): string {
  return tagOrName.trim().replace(/^v/i, '');
}

/** -1 / 0 / 1 for dotted versions like 1.10.2 vs 1.9.0, with semver-style prereleases. */
export function compareVersions(a: string, b: string): number {
  const cleanA = parseReleaseVersion(a);
  const cleanB = parseReleaseVersion(b);
  const core = (v: string) => v.split('-')[0].split('.').map((x) => parseInt(x, 10) || 0);
  const pre = (v: string) => (v.includes('-') ? v.slice(v.indexOf('-') + 1) : '');
  const pa = core(cleanA);
  const pb = core(cleanB);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  const ra = pre(cleanA);
  const rb = pre(cleanB);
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

export function isUpdateNewer(
  candidate: { version: string; versionCode?: number },
  installed: InstalledVersion,
): boolean {
  if (candidate.versionCode && installed.versionCode && candidate.versionCode > 0 && installed.versionCode > 0) {
    if (candidate.versionCode !== installed.versionCode) {
      return candidate.versionCode > installed.versionCode;
    }
    return false;
  }
  return compareVersions(candidate.version, installed.version) > 0;
}

const ANDROID_RELEASE_TO_API: Record<number, number> = {
  8: 26,
  9: 28,
  10: 29,
  11: 30,
  12: 31,
  13: 33,
  14: 34,
  15: 35,
  16: 36,
  17: 37,
};

/**
 * Checks Android OS compatibility whether minAndroid is specified as a
 * marketing version (e.g. 8 for Android 8.0) or an API level (e.g. 26).
 */
export function isAndroidCompatible(minAndroid?: number, installedSdkInt?: number): boolean {
  if (!minAndroid || minAndroid <= 0) return true;
  const requiredApi = minAndroid >= 21 ? minAndroid : (ANDROID_RELEASE_TO_API[minAndroid] ?? 0);
  if (requiredApi <= 0) return true;
  if (installedSdkInt && installedSdkInt > 0) return installedSdkInt >= requiredApi;
  if (typeof navigator !== 'undefined') {
    const m = navigator.userAgent.match(/Android\s+(\d+)/i);
    if (m) {
      const release = Number(m[1]);
      const approxApi = ANDROID_RELEASE_TO_API[release] ?? (release >= 17 ? 37 : 0);
      if (approxApi > 0) return approxApi >= requiredApi;
    }
  }
  return true;
}

export async function getInstalledVersion(): Promise<InstalledVersion> {
  if (Capacitor.getPlatform() === 'android') {
    try {
      const info = await ApkInstaller.appInfo();
      if (info?.versionName) {
        return {
          version: info.versionName,
          versionCode: Number(info.versionCode) || APP_VERSION_CODE,
          sdkInt: typeof info.sdkInt === 'number' && info.sdkInt > 0 ? info.sdkInt : undefined,
        };
      }
    } catch {
      // Fallback to build-time constants.
    }
  }
  return { version: APP_VERSION, versionCode: APP_VERSION_CODE };
}

export function isNeedsInstallPermissionError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'NEEDS_PERMISSION') {
    return true;
  }
  const m = err instanceof Error ? err.message : String(err);
  return /install unknown apps|NEEDS_PERMISSION/i.test(m);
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
  const installed = await getInstalledVersion();
  if (!isUpdateNewer(manifest, installed)) {
    audit('up-to-date', `Checked ${url}; ${manifest.version} is not newer than ${installed.version}.`);
    return null;
  }
  audit('update-found', `Signed manifest offers ${manifest.version} (you have ${installed.version}).`, manifest.version);
  return { manifest, envelope };
}

// ------------------------------------------------------- GitHub release info
export type GitHubReleaseAsset = {
  name: string;
  url: string;
  size: number;
  sha256?: string;
};

export type GitHubRelease = {
  tag: string;
  name: string;
  body: string;
  url: string;
  publishedAt: string;
  assets: GitHubReleaseAsset[];
  hasManifest: boolean;
  hasApk: boolean;
  apkAsset?: GitHubReleaseAsset;
  infoAsset?: GitHubReleaseAsset;
};

type ReleaseInfoJson = {
  version?: string;
  versionCode?: number;
  apkUrl?: string;
  sha256?: string;
  size?: number;
  notes?: string;
  minAndroid?: number;
  publishedAt?: string;
};

/**
 * Latest release info from GitHub Releases.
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
    assets?: Array<{ name?: string; browser_download_url?: string; size?: number; digest?: string }>;
  };
  const assets: GitHubReleaseAsset[] = (j.assets ?? [])
    .filter((a) => a.name && a.browser_download_url)
    .map((a) => ({
      name: a.name!,
      url: a.browser_download_url!,
      size: a.size ?? 0,
      sha256: normalizeSha256(a.digest),
    }));
  const apkAsset =
    assets.find((a) => a.name === PREFERRED_APK_NAME) ??
    assets.find((a) => a.name.toLowerCase().endsWith('.apk'));
  const infoAsset = assets.find((a) => a.name === UPDATE_INFO_NAME);
  return {
    tag: j.tag_name ?? '',
    name: j.name ?? j.tag_name ?? '',
    body: j.body ?? '',
    url: j.html_url ?? `https://github.com/${slug}/releases`,
    publishedAt: j.published_at ?? '',
    assets,
    hasManifest: assets.some((a) => a.name === 'update-manifest.json'),
    hasApk: !!apkAsset,
    apkAsset,
    infoAsset,
  };
}

/**
 * Checks GitHub Releases (`latest`) against the installed Android version.
 * Returns null when already up to date (or when no APK asset exists).
 */
export async function checkGitHubReleaseUpdate(repo: string = GITHUB_REPO): Promise<AvailableReleaseUpdate | null> {
  const release = await latestGitHubRelease(repo);
  if (!release.apkAsset) {
    audit('up-to-date', `Latest release ${release.tag || release.name} has no APK asset.`);
    return null;
  }

  let info: ReleaseInfoJson | null = null;
  if (release.infoAsset && isAllowedApkUrl(release.infoAsset.url)) {
    try {
      const r = await fetch(release.infoAsset.url, { cache: 'no-store' });
      if (r.ok) info = (await r.json()) as ReleaseInfoJson;
    } catch {
      // Fall back to GitHub release API metadata.
    }
  }

  const apkUrl = info?.apkUrl && isAllowedApkUrl(info.apkUrl) ? info.apkUrl : release.apkAsset.url;
  if (!isAllowedApkUrl(apkUrl)) {
    throw new Error('Release APK URL is not a trusted GitHub HTTPS link.');
  }

  const version = parseReleaseVersion(info?.version || release.tag || release.name);
  const versionCode = typeof info?.versionCode === 'number' && info.versionCode > 0 ? info.versionCode : undefined;
  const installed = await getInstalledVersion();

  if (!version || !isUpdateNewer({ version, versionCode }, installed)) {
    audit(
      'up-to-date',
      `Checked GitHub Releases; v${version || release.tag} (code ${versionCode ?? '?'}) is not newer than v${installed.version} (code ${installed.versionCode}).`,
    );
    return null;
  }

  const update: AvailableReleaseUpdate = {
    version,
    versionCode,
    tag: release.tag || `v${version}`,
    apkUrl,
    apkName: release.apkAsset.name,
    sha256: normalizeSha256(info?.sha256) ?? release.apkAsset.sha256,
    size: info?.size || release.apkAsset.size || undefined,
    notes: (info?.notes || release.body || '').trim(),
    minAndroid: info?.minAndroid,
    publishedAt: info?.publishedAt || release.publishedAt,
    releaseUrl: release.url,
  };
  audit(
    'update-found',
    `GitHub release offers v${update.version}${update.versionCode ? ` (build ${update.versionCode})` : ''} — installed v${installed.version} (build ${installed.versionCode}).`,
    update.version,
  );
  return update;
}

// --------------------------------------------------------------------- download
export type DownloadProgress = (got: number, total: number) => void;

/**
 * Download a GitHub release APK natively on Android (streaming straight to
 * app cache with live progress events and SHA-256 + package verification).
 */
export async function downloadReleaseApk(
  update: AvailableReleaseUpdate,
  onProgress?: DownloadProgress,
): Promise<string> {
  if (!isAllowedApkUrl(update.apkUrl)) {
    throw new Error('Updates can only be downloaded over HTTPS from GitHub.');
  }
  if (Capacitor.getPlatform() === 'android') {
    const handle = await ApkInstaller.addListener('downloadProgress', (ev) => {
      onProgress?.(ev.received, ev.total || update.size || 0);
    });
    try {
      const res = await ApkInstaller.download({
        url: update.apkUrl,
        expectedSha256: update.sha256,
      });
      audit(
        'downloaded',
        `${update.version}: ${res.size} bytes downloaded${update.sha256 ? ', SHA-256 verified' : ''}.`,
        update.version,
      );
      return res.path;
    } finally {
      await handle.remove().catch(() => undefined);
    }
  }
  if (!update.sha256) {
    throw new Error('Direct APK download requires Android.');
  }
  return downloadUpdate(
    {
      version: update.version,
      versionCode: update.versionCode,
      apkUrl: update.apkUrl,
      sha256: update.sha256,
      size: update.size,
      notes: update.notes,
      minAndroid: update.minAndroid,
      publishedAt: update.publishedAt,
    },
    onProgress,
  );
}

/**
 * Download after approval, streaming into the app cache, hashing as it goes.
 * The signed manifest's SHA-256 must match or the file is deleted and the
 * update is refused.
 */
export async function downloadUpdate(manifest: UpdateManifest, onProgress?: DownloadProgress): Promise<string> {
  if (Capacitor.getPlatform() === 'android' && isAllowedApkUrl(manifest.apkUrl)) {
    const handle = await ApkInstaller.addListener('downloadProgress', (ev) => {
      onProgress?.(ev.received, ev.total || manifest.size || 0);
    });
    try {
      const res = await ApkInstaller.download({
        url: manifest.apkUrl,
        expectedSha256: manifest.sha256,
      });
      audit('downloaded', `${manifest.version}: ${res.size} bytes, SHA-256 verified.`, manifest.version);
      return res.path;
    } finally {
      await handle.remove().catch(() => undefined);
    }
  }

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
export async function installUpdate(apkUriOrPath: string, version: string): Promise<void> {
  const path = apkUriOrPath.startsWith('file://')
    ? decodeURIComponent(apkUriOrPath.slice('file://'.length))
    : apkUriOrPath;
  await ApkInstaller.install({ path });
  audit('install-requested', `Android's installer was opened for ${version}; the OS asks for final confirmation.`, version);
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keygenAsync, signAsync } from '@noble/ed25519';
import {
  checkForUpdate,
  checkGitHubReleaseUpdate,
  compareVersions,
  isAllowedApkUrl,
  isAndroidCompatible,
  isUpdateNewer,
  parseReleaseVersion,
  readAudit,
  verifyManifest,
} from './updater';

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

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (b: Uint8Array): string => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};

const manifest = {
  version: '1.1.0',
  apkUrl: 'https://example.com/ultron.apk',
  sha256: 'ab'.repeat(32),
  notes: 'test',
};

async function envelope(secretKey: Uint8Array, payload: Uint8Array) {
  return { payload: b64(payload), signature: b64(await signAsync(payload, secretKey)) };
}

describe('compareVersions', () => {
  it('orders dotted versions numerically', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9', '1.0')).toBe(-1);
    expect(compareVersions('2.0.0-beta.2', '2.0.0')).toBe(-1);
  });
});

describe('verifyManifest', () => {
  it('accepts a manifest signed by the trusted key', async () => {
    const { secretKey, publicKey } = await keygenAsync();
    const payload = new TextEncoder().encode(JSON.stringify(manifest));
    const got = await verifyManifest(await envelope(secretKey, payload), hex(publicKey));
    expect(got.version).toBe('1.1.0');
    expect(got.apkUrl).toBe(manifest.apkUrl);
  });

  it('rejects a tampered payload', async () => {
    const { secretKey, publicKey } = await keygenAsync();
    const payload = new TextEncoder().encode(JSON.stringify(manifest));
    const env = await envelope(secretKey, payload);
    const evil = new TextEncoder().encode(JSON.stringify({ ...manifest, apkUrl: 'https://evil.example/x.apk' }));
    await expect(verifyManifest({ ...env, payload: b64(evil) }, hex(publicKey))).rejects.toThrow(/signature/i);
  });

  it('rejects a manifest signed by a different key', async () => {
    const signer = await keygenAsync();
    const other = await keygenAsync();
    const payload = new TextEncoder().encode(JSON.stringify(manifest));
    const env = await envelope(signer.secretKey, payload);
    await expect(verifyManifest(env, hex(other.publicKey))).rejects.toThrow(/signature/i);
  });

  it('refuses when no trusted key is configured', async () => {
    const { secretKey } = await keygenAsync();
    const payload = new TextEncoder().encode(JSON.stringify(manifest));
    await expect(verifyManifest(await envelope(secretKey, payload), '')).rejects.toThrow(/public key/i);
  });

  it('refuses an unsigned manifest missing the required fields', async () => {
    const { secretKey, publicKey } = await keygenAsync();
    const payload = new TextEncoder().encode(JSON.stringify({ version: '9.9.9' }));
    await expect(verifyManifest(await envelope(secretKey, payload), hex(publicKey))).rejects.toThrow(/missing/i);
  });
});

describe('checkForUpdate', () => {
  const serve = (env: unknown) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(env), { status: 200, headers: { 'Content-Type': 'application/json' } })),
    );

  it('offers a newer signed manifest and logs it', async () => {
    const { secretKey, publicKey } = await keygenAsync();
    localStorage.setItem('ultron.update.pubkey', hex(publicKey));
    localStorage.setItem('ultron.update.url', 'https://example.com/update-manifest.json');
    const payload = new TextEncoder().encode(JSON.stringify({ ...manifest, version: '9.9.9' }));
    serve(await envelope(secretKey, payload));

    const found = await checkForUpdate();
    expect(found?.manifest.version).toBe('9.9.9');
    expect(readAudit()[0].action).toBe('update-found');
  });

  it('returns null for an older signed manifest', async () => {
    const { secretKey, publicKey } = await keygenAsync();
    localStorage.setItem('ultron.update.pubkey', hex(publicKey));
    const payload = new TextEncoder().encode(JSON.stringify({ ...manifest, version: '0.0.1' }));
    serve(await envelope(secretKey, payload));

    expect(await checkForUpdate()).toBeNull();
    expect(readAudit()[0].action).toBe('up-to-date');
  });

  it('never trusts an unsigned manifest', async () => {
    const { publicKey } = await keygenAsync();
    localStorage.setItem('ultron.update.pubkey', hex(publicKey));
    const payload = new TextEncoder().encode(JSON.stringify({ ...manifest, version: '9.9.9' }));
    const fake = { payload: b64(payload), signature: b64(new Uint8Array(64)) };
    serve(fake);

    await expect(checkForUpdate()).rejects.toThrow(/signature/i);
  });
});

describe('GitHub Releases auto-updater helpers', () => {
  it('parses release versions and enforces trusted GitHub HTTPS URLs', () => {
    expect(parseReleaseVersion('v1.2.15')).toBe('1.2.15');
    expect(parseReleaseVersion('V2.0.0')).toBe('2.0.0');
    expect(isAllowedApkUrl('https://github.com/akashtyagi534-tech/openultron-jarvis-android/releases/download/v1.2.0/ultron-mobile.apk')).toBe(true);
    expect(isAllowedApkUrl('https://objects.githubusercontent.com/some/file.apk')).toBe(true);
    expect(isAllowedApkUrl('http://github.com/foo/bar.apk')).toBe(false);
    expect(isAllowedApkUrl('https://evil.example/ultron-mobile.apk')).toBe(false);
  });

  it('prefers versionCode when available and falls back to semver comparison', () => {
    expect(isUpdateNewer({ version: '1.2.0', versionCode: 105 }, { version: '1.2.0', versionCode: 104 })).toBe(true);
    expect(isUpdateNewer({ version: '1.2.9', versionCode: 104 }, { version: '1.2.0', versionCode: 104 })).toBe(false);
    expect(isUpdateNewer({ version: '1.3.0' }, { version: '1.2.9', versionCode: 104 })).toBe(true);
    expect(isUpdateNewer({ version: '1.1.0' }, { version: '1.2.0', versionCode: 104 })).toBe(false);
  });

  it('compares minAndroid cleanly for both API levels and Android release numbers', () => {
    expect(isAndroidCompatible(26, 35)).toBe(true); // Android 15 (API 35) vs minSdk 26
    expect(isAndroidCompatible(8, 35)).toBe(true);  // Android 15 (API 35) vs Android 8
    expect(isAndroidCompatible(26, 26)).toBe(true); // Android 8.0 exact match
    expect(isAndroidCompatible(28, 26)).toBe(false);
    expect(isAndroidCompatible(14, 33)).toBe(false);
    expect(isAndroidCompatible(undefined, 26)).toBe(true);
  });

  it('returns an available GitHub release update using update-info.json metadata', async () => {
    const sha = 'cd'.repeat(32);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('api.github.com')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v9.9.9',
              name: 'Ultron Mobile v9.9.9',
              body: 'Release notes here',
              html_url: 'https://github.com/akashtyagi534-tech/openultron-jarvis-android/releases/tag/v9.9.9',
              published_at: '2026-12-22T09:00:00Z',
              assets: [
                {
                  name: 'ultron-mobile.apk',
                  browser_download_url: 'https://github.com/akashtyagi534-tech/openultron-jarvis-android/releases/download/v9.9.9/ultron-mobile.apk',
                  size: 50_000_000,
                  digest: `sha256:${sha}`,
                },
                {
                  name: 'update-info.json',
                  browser_download_url: 'https://github.com/akashtyagi534-tech/openultron-jarvis-android/releases/download/v9.9.9/update-info.json',
                  size: 320,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            version: '9.9.9',
            versionCode: 999,
            apkUrl: 'https://github.com/akashtyagi534-tech/openultron-jarvis-android/releases/download/v9.9.9/ultron-mobile.apk',
            sha256: sha,
            size: 50_000_000,
            minAndroid: 26,
            notes: 'Bug fixes and auto-update',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const found = await checkGitHubReleaseUpdate();
    expect(found).not.toBeNull();
    expect(found?.version).toBe('9.9.9');
    expect(found?.versionCode).toBe(999);
    expect(found?.sha256).toBe(sha);
    expect(found?.notes).toBe('Bug fixes and auto-update');
    expect(readAudit()[0].action).toBe('update-found');
  });
});

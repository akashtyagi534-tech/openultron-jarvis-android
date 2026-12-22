import { describe, expect, it } from 'vitest';
import { keygenAsync, signAsync } from '@noble/ed25519';
import { compareVersions, verifyManifest } from './updater';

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

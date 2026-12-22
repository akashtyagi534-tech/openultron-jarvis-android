#!/usr/bin/env node
/**
 * Ed25519 signing for Ultron Mobile updates.
 *
 *   node scripts/sign-update.mjs keygen
 *     Creates update-key.json (SECRET, gitignored) and prints the public key.
 *     Paste the public key into the app (Settings > Updates) or VITE_UPDATE_PUBKEY.
 *
 *   node scripts/sign-update.mjs sha256 path/to/app-debug.apk
 *     Prints the SHA-256 and size to put in the manifest.
 *
 *   node scripts/sign-update.mjs sign manifest.json [update-key.json]
 *     Writes update-manifest.json: the signed envelope the app checks.
 *
 * The manifest is a JSON file like:
 *   {
 *     "version": "1.1.0",
 *     "versionCode": 2,
 *     "apkUrl": "https://github.com/you/repo/releases/download/v1.1.0/app-debug.apk",
 *     "sha256": "…",
 *     "size": 123456,
 *     "notes": "What changed",
 *     "securityChanges": ["…"],
 *     "minAndroid": 26,
 *     "recommended": "Why this update matters",
 *     "publishedAt": "2026-12-22"
 *   }
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const KEY_FILE = 'update-key.json';

const hex = (b) => Buffer.from(b).toString('hex');
const unhex = (s) => Uint8Array.from(Buffer.from(s.trim().replace(/^0x/, ''), 'hex'));

async function ed() {
  return await import('@noble/ed25519');
}

async function keygen() {
  if (existsSync(KEY_FILE)) {
    console.error(`${KEY_FILE} already exists. Move it away first if you really want a new key.`);
    console.error('A new key means every published update must be re-signed, and old ones stop trusting.');
    process.exit(1);
  }
  const lib = await ed();
  const { secretKey, publicKey } = await lib.keygenAsync();
  writeFileSync(
    KEY_FILE,
    JSON.stringify({ publicKey: hex(publicKey), secretKey: hex(secretKey), createdAt: new Date().toISOString() }, null, 2) + '\n',
    { mode: 0o600 },
  );
  console.log(`Wrote ${KEY_FILE} (keep it secret, never commit it).`);
  console.log(`Public key: ${hex(publicKey)}`);
}

function sha256(file) {
  const p = resolve(file);
  const data = readFileSync(p);
  const digest = createHash('sha256').update(data).digest('hex');
  console.log(`sha256: ${digest}`);
  console.log(`size:   ${data.length}`);
  console.log(`file:   ${p}`);
}

async function sign(manifestPath, keyPath = KEY_FILE) {
  const manifestBytes = readFileSync(resolve(manifestPath));
  JSON.parse(manifestBytes.toString('utf8')); // fail early on broken JSON
  const key = JSON.parse(readFileSync(resolve(keyPath), 'utf8'));
  if (!key.secretKey) throw new Error(`${keyPath} has no secretKey.`);
  const lib = await ed();
  const signature = await lib.signAsync(manifestBytes, unhex(key.secretKey));
  const envelope = {
    payload: manifestBytes.toString('base64'),
    signature: Buffer.from(signature).toString('base64'),
  };
  const out = resolve('update-manifest.json');
  writeFileSync(out, JSON.stringify(envelope, null, 2) + '\n');
  console.log(`Wrote ${out}`);
  console.log(`Signed with public key ${key.publicKey}.`);
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === 'keygen') await keygen();
  else if (cmd === 'sha256' && args[0]) sha256(args[0]);
  else if (cmd === 'sign' && args[0]) await sign(args[0], args[1]);
  else {
    console.log('usage: node scripts/sign-update.mjs keygen | sha256 <apk> | sign <manifest.json> [key.json]');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}

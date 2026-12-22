/**
 * The secure key store, exposed to the web layer.
 *
 * Android implementation: plugins/secure-keys.ts talks to the app-local
 * SecureKeys Capacitor plugin, which keeps values encrypted with an AES-GCM
 * key that never leaves the Android Keystore (see android/.../SecureKeysPlugin.java).
 *
 * In a browser (dev / tests) it falls back to localStorage so the HUD still
 * runs; that fallback is never used inside the Android app.
 */
import { Capacitor } from '@capacitor/core';
import { SecureKeys as NativeSecureKeys } from '../plugins/secure-keys-plugin';

const WEB_PREFIX = 'ultron.secure.';

const webKeys = (): string[] =>
  Object.keys(localStorage)
    .filter((k) => k.startsWith(WEB_PREFIX))
    .map((k) => k.slice(WEB_PREFIX.length));

export const SecureKeys = {
  async get(options: { key: string }): Promise<{ value: string | null }> {
    if (Capacitor.isNativePlatform()) return NativeSecureKeys.get(options);
    return { value: localStorage.getItem(WEB_PREFIX + options.key) };
  },
  async set(options: { key: string; value: string }): Promise<void> {
    if (Capacitor.isNativePlatform()) return NativeSecureKeys.set(options);
    localStorage.setItem(WEB_PREFIX + options.key, options.value);
  },
  async remove(options: { key: string }): Promise<void> {
    if (Capacitor.isNativePlatform()) return NativeSecureKeys.remove(options);
    localStorage.removeItem(WEB_PREFIX + options.key);
  },
  async keys(): Promise<{ keys: string[] }> {
    if (Capacitor.isNativePlatform()) return NativeSecureKeys.keys();
    return { keys: webKeys() };
  },
};

import { registerPlugin } from '@capacitor/core';

/** Native SecureKeys plugin (Android Keystore AES-GCM, see android/.../SecureKeysPlugin.java). */
export interface SecureKeysPlugin {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
  keys(): Promise<{ keys: string[] }>;
}

export const SecureKeys = registerPlugin<SecureKeysPlugin>('SecureKeys');

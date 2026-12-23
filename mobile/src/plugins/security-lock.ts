import { registerPlugin } from '@capacitor/core';

export interface SecurityLockPlugin {
  canUseBiometric(): Promise<{ biometricReady: boolean; deviceSecure: boolean; available: boolean }>;
  authenticate(options?: { title?: string; subtitle?: string }): Promise<{ authenticated: boolean; reason?: string }>;
}

export const SecurityLock = registerPlugin<SecurityLockPlugin>('SecurityLock');

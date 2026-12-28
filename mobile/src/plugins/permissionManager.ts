import { registerPlugin } from '@capacitor/core';

export type SpecialPermissionKey = 'battery' | 'overlay' | 'accessibility';

export type PermissionManagerStatus = {
  runtime: {
    camera: boolean;
    microphone: boolean;
    location: boolean;
    notifications: boolean;
    contacts: boolean;
    callPhone: boolean;
    callLog: boolean;
    readSms: boolean;
    sendSms: boolean;
    readCalendar: boolean;
    writeCalendar: boolean;
  };
  missingRuntime: string[];
  special: {
    batteryUnrestricted: boolean;
    overlay: boolean;
    accessibility: boolean;
  };
  missingSpecial: SpecialPermissionKey[];
  setupCompleted: boolean;
  remoteBridgeReady: boolean;
  sdkInt: number;
  prompted?: boolean;
};

export interface PermissionManagerPlugin {
  getStatus(): Promise<PermissionManagerStatus>;
  requestMissingRuntime(): Promise<PermissionManagerStatus>;
  openNextSpecialSetting(options?: { skip?: SpecialPermissionKey[] }): Promise<{
    opened: SpecialPermissionKey | null;
    status: PermissionManagerStatus;
  }>;
  completeQuickSetup(): Promise<{
    ok: boolean;
    setupCompleted: boolean;
    remoteBridgeStarted: boolean;
    status: PermissionManagerStatus;
  }>;
  savePreset(options: { preset: Record<string, unknown> }): Promise<{
    ok: boolean;
    preset: Record<string, unknown>;
  }>;
  loadPreset(): Promise<{ preset: Record<string, unknown> | null }>;
}

export const PermissionManager = registerPlugin<PermissionManagerPlugin>('PermissionManager');

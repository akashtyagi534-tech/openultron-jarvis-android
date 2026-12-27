import { registerPlugin } from '@capacitor/core';

export type DeviceTelemetry = {
  battery: {
    pct: number | null;
    charging: boolean;
    tempC: number;
    voltageMv: number;
    health: string;
  };
  ram: {
    usedBytes: number;
    availBytes: number;
    totalBytes: number;
    pct: number;
    lowMemory: boolean;
  };
  storage: {
    usedBytes: number;
    freeBytes: number;
    totalBytes: number;
    pct: number;
  };
  cpu: {
    cores: number;
    arch: string;
    load1m: number | null;
  };
  network: {
    connected: boolean;
    type: 'wifi' | 'cellular' | 'ethernet' | 'vpn' | 'other' | 'none';
    rxBytes: number;
    txBytes: number;
    rxBps: number;
    txBps: number;
  };
  dnd: {
    granted: boolean;
    mode: 'all' | 'priority' | 'none' | 'alarms';
  };
  display: {
    brightnessPct: number;
    canWriteSettings: boolean;
  };
  audio: {
    music: number;
    musicMax: number;
    ring: number;
    ringMax: number;
    alarm: number;
    alarmMax: number;
  };
  device: {
    model: string;
    androidVersion: string;
    sdk: number;
  };
};

export type SystemSettingsTarget =
  | 'settings'
  | 'hotspot'
  | 'dnd'
  | 'wifi'
  | 'bluetooth'
  | 'display'
  | 'sound'
  | 'storage'
  | 'battery'
  | 'apps'
  | 'accessibility'
  | 'location'
  | 'developer'
  | 'appInfo'
  | 'autoStart';

export type InstalledAppSummary = {
  name: string;
  pkg: string;
  versionName: string;
  isSystem: boolean;
  requestedCount: number;
  dangerousGrantedCount: number;
};

export type AppPermissionsDetail = {
  pkg: string;
  name: string;
  versionName: string;
  granted: string[];
  denied: string[];
  dangerousGranted: string[];
};

export interface DeviceControlPlugin {
  getTelemetry(): Promise<DeviceTelemetry>;
  setDnd(options: { on: boolean }): Promise<{ granted: boolean; openedSettings: boolean; on?: boolean; mode: string }>;
  setTimer(options: { seconds: number; label?: string }): Promise<{ ok: boolean; seconds: number }>;
  openSystemSettings(options: { what: SystemSettingsTarget; pkg?: string }): Promise<{ ok: boolean; what?: string; fallback?: boolean }>;
  powerDialog(): Promise<{ ok: boolean }>;
  listInstalledApps(options?: { includeSystem?: boolean }): Promise<{ apps: InstalledAppSummary[]; total: number }>;
  getAppPermissions(options: { pkg: string }): Promise<AppPermissionsDetail>;
}

export const DeviceControl = registerPlugin<DeviceControlPlugin>('DeviceControl');

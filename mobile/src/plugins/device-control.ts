import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type DeviceTelemetry = {
  battery: {
    pct: number | null;
    charging: boolean;
    plugged?: 'ac' | 'usb' | 'wireless' | 'none';
    status?: 'charging' | 'full' | 'not_charging' | 'discharging' | 'unknown';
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
    musicPct?: number;
    ring: number;
    ringMax: number;
    alarm: number;
    alarmMax: number;
    ringerMode?: 'normal' | 'vibrate' | 'silent';
  };
  capabilities?: {
    hasFlashlight: boolean;
    canWriteSettings: boolean;
    dndGranted: boolean;
    notificationAccess: boolean;
    accessibilityEnabled: boolean;
    bluetoothConnectGranted: boolean;
  };
  device: {
    model: string;
    androidVersion: string;
    sdk: number;
  };
};

export type EventAnnouncementConfig = {
  chargerConnected: boolean;
  chargerDisconnected: boolean;
  batteryLow: boolean;
  batteryFull: boolean;
  headset: boolean;
  bluetooth: boolean;
  notifications: boolean;
  ownerName: string;
};

export type NativeDeviceEvent = {
  type:
    | 'charger_connected'
    | 'charger_disconnected'
    | 'battery_low'
    | 'battery_critical'
    | 'battery_full'
    | 'headset_connected'
    | 'headset_disconnected'
    | 'bluetooth_connected'
    | 'bluetooth_disconnected'
    | 'test';
  message: string;
  timestamp: number;
  charging: boolean;
  source: string;
  batteryPct?: number;
  deviceName?: string;
  spokenNatively?: boolean;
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
  | 'accessibilityShortcut'
  | 'location'
  | 'nfc'
  | 'privacy'
  | 'downloads'
  | 'appPermissions'
  | 'mediaControls'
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
  getEventAnnouncementConfig?(): Promise<EventAnnouncementConfig>;
  setEventAnnouncementConfig?(options: Partial<EventAnnouncementConfig>): Promise<EventAnnouncementConfig>;
  consumePendingDeviceEvents?(): Promise<{ events: NativeDeviceEvent[] }>;
  testEventAnnouncement?(): Promise<{ ok: boolean }>;
  addListener?(event: 'deviceEvent', cb: (ev: NativeDeviceEvent) => void): Promise<PluginListenerHandle>;
}

export const DeviceControl = registerPlugin<DeviceControlPlugin>('DeviceControl');

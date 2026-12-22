import { registerPlugin } from '@capacitor/core';

export type ImeStatus = {
  available: boolean;
  selected: boolean;
  hasInputConnection: boolean;
};

export type WatchdogStatus = {
  enabled: boolean;
  screenAwake: boolean;
  loopActive: boolean;
  voiceRunning: boolean;
  orbRunning: boolean;
  notifDebounce: boolean;
  notifPending: number;
  notifQueued: number;
  lastError: string;
};

export type RpcStatus = {
  running: boolean;
  httpPort: number;
  wsPort: number;
  loopbackOnly: boolean;
  allowLan: boolean;
  hasToken: boolean;
};

export type DeepLinkFilter = {
  activity: string;
  enabled: boolean;
  exported: boolean;
  callable: boolean;
  actions: string[];
  categories: string[];
  autoVerify: boolean;
  data: Array<Record<string, string>>;
  source: string;
};

export type DeepLinkDiscovery = {
  package: string;
  versionCode: number;
  scope: 'manifest';
  declarationsComplete: boolean;
  filters: DeepLinkFilter[];
  warnings: string[];
};

export type DeepLinkResolution = {
  package: string;
  deepLink: string;
  canResolve: boolean;
  requiresConfirmation: boolean;
  matches: Array<{ activity: string; enabled: boolean; exported: boolean; callable: boolean }>;
  warnings: string[];
};

export type NotificationBatch = {
  pkg: string;
  sender: string;
  count: number;
  firstTs: number;
  flushedTs: number;
  messages: Array<{ text: string; ts: number }>;
};

export interface UltronPortalPlugin {
  // Module A: Custom Keyboard IME & Explicit Clipboard Bridge
  imeStatus(): Promise<ImeStatus>;
  openImeSettings(): Promise<void>;
  imeTypeText(options: { text: string; clear?: boolean; confirmed?: boolean }): Promise<{ result: string; ok: boolean }>;
  imeClearText(options?: { confirmed?: boolean }): Promise<{ result: string }>;
  clipboardRead(): Promise<{ text: string }>;
  clipboardWrite(options: { text: string }): Promise<{ ok: boolean }>;
  clipboardClear(): Promise<{ ok: boolean }>;

  // Module B: Deep-Link Manifest Inspector & Safe Resolver
  discoverDeepLinks(options: { package: string }): Promise<DeepLinkDiscovery>;
  resolveDeepLink(options: { package: string; deepLink: string; action?: string }): Promise<DeepLinkResolution>;
  openDeepLink(options: { package?: string; deepLink: string; confirmed?: boolean }): Promise<{ opened: boolean; requiresConfirmation?: boolean; reason?: string; uri?: string }>;

  // Module C: Notification Debounce/Queue + Opt-in Keep-Alive / Screen-Awake Watchdog
  watchdogStatus(): Promise<WatchdogStatus>;
  setWatchdog(options: { enabled: boolean; screenAwake: boolean }): Promise<WatchdogStatus>;
  setNotificationDebounce(options: { enabled: boolean; maskSecrets?: boolean }): Promise<{ enabled: boolean; maskSecrets: boolean }>;
  getQueuedNotifications(options?: { limit?: number; drain?: boolean }): Promise<{ batches: NotificationBatch[]; pending: number }>;
  clearQueuedNotifications(): Promise<void>;

  // Module D: Local Authenticated HTTP (8080) / WebSocket (8081) JSON-RPC Adapter
  rpcStatus(): Promise<RpcStatus>;
  startRpc(options?: { allowLan?: boolean }): Promise<{ running: boolean; httpPort: number; wsPort: number; loopbackOnly: boolean }>;
  stopRpc(): Promise<{ running: boolean }>;
  getRpcToken(): Promise<{ token: string }>;
  rotateRpcToken(): Promise<{ token: string }>;
}

export const UltronPortal = registerPlugin<UltronPortalPlugin>('UltronPortal');

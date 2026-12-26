import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type RemoteLocation = {
  latitude: number;
  longitude: number;
  accuracy?: number;
  timestamp?: number;
};

export type RemoteBridgeNativeConfig = {
  enabled?: boolean;
  relayUrl?: string;
  deviceId?: string;
  deviceName?: string;
  passcodeHash?: string;
  allowScreenshot?: boolean;
  allowLocation?: boolean;
  allowTasks?: boolean;
};

export type RemoteBridgeNativeStatus = {
  running: boolean;
  enabled: boolean;
  hasPasscode: boolean;
  hasLocationPermission: boolean;
  hasAccessibility: boolean;
};

export type RemoteCommandReceivedEvent = {
  commandId: string;
  remoteTask: string;
  controllerName: string;
};

export type RemoteTaskResultInput = {
  commandId: string;
  ok: boolean;
  statusText: string;
  imageBase64?: string | null;
};

export interface RemoteBridgePlugin {
  configure(options: RemoteBridgeNativeConfig): Promise<{ ok: boolean; running: boolean }>;
  getStatus(): Promise<RemoteBridgeNativeStatus>;
  startService(): Promise<{ ok: boolean }>;
  stopService(): Promise<{ ok: boolean }>;
  requestLocationPermission(): Promise<{ granted: boolean }>;
  getCurrentLocation(): Promise<RemoteLocation>;
  submitTaskResult(options: RemoteTaskResultInput): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'remoteCommandReceived',
    listenerFunc: (event: RemoteCommandReceivedEvent) => void,
  ): Promise<PluginListenerHandle>;
}

export const RemoteBridge = registerPlugin<RemoteBridgePlugin>('RemoteBridge');

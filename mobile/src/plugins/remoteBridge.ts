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
  allowCamera?: boolean;
  allowMic?: boolean;
  restartOnBoot?: boolean;
};

export type RemoteBridgeNativeStatus = {
  running: boolean;
  enabled: boolean;
  hasPasscode: boolean;
  hasLocationPermission: boolean;
  hasCameraPermission?: boolean;
  hasMicPermission?: boolean;
  hasAccessibility: boolean;
  cameraStreaming?: boolean;
  micStreaming?: boolean;
  cameraLens?: string;
  cameraController?: string;
  micController?: string;
  restartOnBoot?: boolean;
  deviceModel?: string;
};

export type RemoteStreamStateEvent = {
  cameraStreaming: boolean;
  micStreaming: boolean;
  cameraLens: string;
  cameraController: string;
  micController: string;
};

export type RemoteCommandReceivedEvent = {
  commandId: string;
  remoteTask: string;
  controllerName: string;
};

export type RemoteActivityLogEntry = {
  id: string;
  timestamp: number;
  controllerName: string;
  summary: string;
  outcome: string;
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
  stopStreams(): Promise<{ ok: boolean; cameraStreaming: boolean; micStreaming: boolean }>;
  requestLocationPermission(): Promise<{ granted: boolean }>;
  requestCameraPermission(): Promise<{ granted: boolean }>;
  requestMicPermission(): Promise<{ granted: boolean }>;
  getCurrentLocation(): Promise<RemoteLocation>;
  getActivityLog(): Promise<{ entries: RemoteActivityLogEntry[] }>;
  clearActivityLog(): Promise<{ ok: boolean }>;
  submitTaskResult(options: RemoteTaskResultInput): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'remoteCommandReceived',
    listenerFunc: (event: RemoteCommandReceivedEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'streamStateChanged',
    listenerFunc: (event: RemoteStreamStateEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'activityLogUpdated',
    listenerFunc: (event: { entries: RemoteActivityLogEntry[] }) => void,
  ): Promise<PluginListenerHandle>;
}

export const RemoteBridge = registerPlugin<RemoteBridgePlugin>('RemoteBridge');

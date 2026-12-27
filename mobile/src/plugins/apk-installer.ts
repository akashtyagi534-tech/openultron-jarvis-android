import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface AppVersionInfo {
  versionName: string;
  versionCode: number;
  sdkInt?: number;
}

export interface DownloadProgressEvent {
  received: number;
  total: number;
  percent: number;
}

export interface DownloadResult {
  path: string;
  size: number;
  sha256: string;
}

/** Native APK download and install hand-off (see android/.../ApkInstallerPlugin.java). */
export interface ApkInstallerPlugin {
  /** Real installed Android versionName / versionCode. */
  appInfo(): Promise<AppVersionInfo>;
  /** True when the user has enabled "Install unknown apps" for Ultron. */
  canInstall(): Promise<{ allowed: boolean }>;
  /** Opens Android's "Install unknown apps" settings screen for Ultron. */
  openInstallSettings(): Promise<void>;
  /** Streams an APK from GitHub HTTPS directly into app cache and verifies SHA-256. */
  download(options: { url: string; expectedSha256?: string }): Promise<DownloadResult>;
  /** Opens Android's installer for an APK already in the app's cache. */
  install(options: { path: string }): Promise<void>;
  /** Opens Android's user-confirmed PackageInstaller.Session flow for an APK already in app cache. */
  installWithSession?(options: { path: string }): Promise<{ ok: boolean; sessionId?: number }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: DownloadProgressEvent) => void,
  ): Promise<PluginListenerHandle>;
}

export const ApkInstaller = registerPlugin<ApkInstallerPlugin>('ApkInstaller');

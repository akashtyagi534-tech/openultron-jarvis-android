import { registerPlugin } from '@capacitor/core';

/** Native APK install hand-off (see android/.../ApkInstallerPlugin.java). */
export interface ApkInstallerPlugin {
  /** Opens Android's installer for an APK already in the app's cache. */
  install(options: { path: string }): Promise<void>;
}

export const ApkInstaller = registerPlugin<ApkInstallerPlugin>('ApkInstaller');

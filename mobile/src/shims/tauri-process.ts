/**
 * Capacitor shim for `@tauri-apps/plugin-process`.
 * Android has no "relaunch this app" API without a native helper, so this
 * closes the app the way the OS would; the user reopens it.
 */
import { App } from '@capacitor/app';

export async function relaunch(): Promise<void> {
  await App.exitApp();
}

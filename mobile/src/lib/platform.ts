/** What this build is: one Android app (Capacitor), not the Tauri desktop app. */
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';

export const isCapacitor = (): boolean => Capacitor.isNativePlatform();
export const isAndroid = (): boolean => Capacitor.getPlatform() === 'android';

/** Open a link outside the WebView (Capacitor Browser) or in a tab (dev). */
export async function openExternal(url: string): Promise<void> {
  if (isCapacitor()) await Browser.open({ url });
  else window.open(url, '_blank', 'noopener');
}

/** The phone HUD renders when we are on Android (same switch as the Tauri phone app). */
export const isPhone = (): boolean => isAndroid();

/**
 * On-phone Gemma needs the Tauri Rust/Brain plugin and a 2.5 GB model.
 * The Capacitor build does not include either; the capability screen says so.
 */
export const onDeviceModelSupported = (): boolean => false;

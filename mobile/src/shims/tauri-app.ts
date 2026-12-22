/** Capacitor shim for the back-button listener from `@tauri-apps/api/app`. */
import { App } from '@capacitor/app';

export type Unlisten = { unregister: () => void };

/** Android's back button. Returns a handle whose unregister() removes it. */
export async function onBackButtonPress(handler: () => void): Promise<Unlisten> {
  const listener = await App.addListener('backButton', () => handler());
  return { unregister: () => void listener.remove() };
}

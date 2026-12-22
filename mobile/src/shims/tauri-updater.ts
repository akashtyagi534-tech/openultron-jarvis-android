/**
 * Capacitor shim for `@tauri-apps/plugin-updater`.
 *
 * Updates on Android go through the approval-based updater screen
 * (src/lib/updater.ts + the Updates entry in Settings), never silently.
 * This shim exists only so the desktop update button compiles.
 */
export type Update = {
  version: string;
  body?: string;
  downloadAndInstall: () => Promise<void>;
};

export async function check(): Promise<Update | null> {
  return null;
}

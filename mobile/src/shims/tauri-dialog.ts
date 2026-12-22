/**
 * Capacitor shim for `@tauri-apps/plugin-dialog`.
 * The only caller is the desktop data-source picker, which is hidden on the
 * phone; picking files there is not part of the mobile build.
 */
export async function open(_options?: unknown): Promise<string | string[] | null> {
  return null;
}

export async function save(_options?: unknown): Promise<string | null> {
  return null;
}

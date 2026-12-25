/** The version this build reports. Overridden in CI via VITE_APP_VERSION / VITE_APP_VERSION_CODE. */
export const APP_VERSION = (import.meta.env.VITE_APP_VERSION as string | undefined) || '1.2.65';
export const APP_VERSION_CODE = Number(import.meta.env.VITE_APP_VERSION_CODE || 163) || 163;
export const APP_BUILD_TIME = (import.meta.env.VITE_BUILD_TIME as string | undefined) || 'dev';

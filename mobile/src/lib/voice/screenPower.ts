/**
 * Foreground Keep-Screen-Awake coordinator (native FLAG_KEEP_SCREEN_ON + Web Wake Lock API).
 * Automatically releases WakeLock when hidden/backgrounded or toggled OFF to prevent battery drain.
 */
import { UltronAutomation } from '../../plugins/automation';

type WakeLockSentinelLike = {
  released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
};

type NavigatorWithWakeLock = Navigator & {
  wakeLock?: {
    request(type: 'screen'): Promise<WakeLockSentinelLike>;
  };
};

let sentinel: WakeLockSentinelLike | null = null;

export async function releaseJsWakeLock(): Promise<void> {
  const cur = sentinel;
  sentinel = null;
  if (!cur || cur.released) return;
  try {
    await cur.release();
  } catch {
    /* ignore already released sentinel */
  }
}

async function requestJsWakeLock(): Promise<void> {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return;
  if (document.visibilityState !== 'visible') return;
  const nav = navigator as NavigatorWithWakeLock;
  if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') return;
  if (sentinel && !sentinel.released) return;
  try {
    const acquired = await nav.wakeLock.request('screen');
    sentinel = acquired;
    acquired.addEventListener?.('release', () => {
      if (sentinel === acquired) sentinel = null;
    });
  } catch {
    /* WebView or battery saver may refuse JS Wake Lock; native FLAG_KEEP_SCREEN_ON still covers Android. */
  }
}

/** Sync both Android FLAG_KEEP_SCREEN_ON and Web Wake Lock API with the user preference. */
export async function syncKeepScreenOn(on: boolean): Promise<void> {
  try {
    await UltronAutomation.setKeepScreenOn?.({ on });
  } catch {
    /* web / unavailable in tests */
  }
  if (on) await requestJsWakeLock();
  else await releaseJsWakeLock();
}

/** Keep WakeLock synced with foreground visibility and clean up on unmount. */
export function bindKeepScreenOnLifecycle(getEnabled: () => boolean): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const onVis = () => {
    if (document.visibilityState === 'visible' && getEnabled()) {
      void syncKeepScreenOn(true);
    } else {
      void releaseJsWakeLock();
    }
  };
  document.addEventListener('visibilitychange', onVis);
  void syncKeepScreenOn(getEnabled());
  return () => {
    document.removeEventListener('visibilitychange', onVis);
    void releaseJsWakeLock();
  };
}

package com.ultron.mobile.automation;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.view.WindowManager;

import org.json.JSONObject;

/**
 * Module C (Part 2): Opt-in Keep-Alive / Screen-Awake Watchdog.
 *
 * Adapted cleanly from mobilerun-portal's KeepAliveServiceRuntime policy.
 * Gently reconciles JarvisVoiceService and FloatingOrbService when the user
 * explicitly enabled Keep-Alive, catches Android 12+ background start
 * restrictions without crashing, and manages optional FLAG_KEEP_SCREEN_ON +
 * bounded partial wake lock.
 */
public final class KeepAliveWatchdog {

    private static final String TAG = "KeepAliveWatchdog";
    private static final String PREFS = "ultron_portal_prefs";
    private static final String KEY_ENABLED = "keep_alive_enabled";
    private static final String KEY_SCREEN_AWAKE = "keep_screen_awake";
    private static final String KEY_NOTIF_DEBOUNCE = "notif_debounce_enabled";
    private static final String KEY_LAN_ALLOWED = "rpc_allow_lan";
    private static final long CHECK_INTERVAL_MS = 45_000L;
    private static final long MAX_WAKELOCK_MS = 30 * 60_000L; // 30m safety cap

    private static final Handler HANDLER = new Handler(Looper.getMainLooper());
    private static volatile boolean loopActive = false;
    private static volatile boolean wantVoice = false;
    private static volatile boolean wantOrb = false;
    private static volatile String lastError = "";
    private static volatile PowerManager.WakeLock wakeLock = null;

    private static final Runnable TICK = new Runnable() {
        @Override
        public void run() {
            if (!loopActive) return;
            Context ctx = savedCtx;
            if (ctx != null) reconcile(ctx);
            HANDLER.postDelayed(this, CHECK_INTERVAL_MS);
        }
    };
    private static volatile Context savedCtx = null;

    private KeepAliveWatchdog() {
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, false);
    }

    public static boolean isScreenAwake(Context ctx) {
        return prefs(ctx).getBoolean(KEY_SCREEN_AWAKE, false);
    }

    public static boolean isNotifDebounceEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_NOTIF_DEBOUNCE, false);
    }

    public static void setNotifDebounceEnabled(Context ctx, boolean on) {
        prefs(ctx).edit().putBoolean(KEY_NOTIF_DEBOUNCE, on).apply();
        NotificationDebounceQueue.setEnabled(on);
    }

    public static boolean isLanAllowed(Context ctx) {
        return prefs(ctx).getBoolean(KEY_LAN_ALLOWED, false);
    }

    public static void setLanAllowed(Context ctx, boolean allow) {
        prefs(ctx).edit().putBoolean(KEY_LAN_ALLOWED, allow).apply();
    }

    public static void setDesiredServices(boolean voice, boolean orb) {
        wantVoice = voice;
        wantOrb = orb;
    }

    public static void configure(Context ctx, boolean enabled, boolean keepScreenAwake, Activity activity) {
        savedCtx = ctx.getApplicationContext();
        prefs(ctx).edit()
                .putBoolean(KEY_ENABLED, enabled)
                .putBoolean(KEY_SCREEN_AWAKE, keepScreenAwake)
                .apply();
        applyScreenAwake(savedCtx, activity, keepScreenAwake);
        if (enabled) {
            lastError = "";
            if (!loopActive) {
                loopActive = true;
                HANDLER.removeCallbacks(TICK);
                HANDLER.postDelayed(TICK, CHECK_INTERVAL_MS);
            }
            reconcile(savedCtx);
        } else {
            loopActive = false;
            HANDLER.removeCallbacks(TICK);
            releaseWakeLock();
        }
    }

    public static void applySavedOnStartup(Context ctx, Activity activity) {
        savedCtx = ctx.getApplicationContext();
        NotificationDebounceQueue.setEnabled(isNotifDebounceEnabled(savedCtx));
        boolean awake = isScreenAwake(savedCtx);
        applyScreenAwake(savedCtx, activity, awake);
        if (isEnabled(savedCtx) && !loopActive) {
            loopActive = true;
            HANDLER.removeCallbacks(TICK);
            HANDLER.postDelayed(TICK, CHECK_INTERVAL_MS);
        }
    }

    public static void reconcile(Context ctx) {
        if (!isEnabled(ctx)) return;
        Context app = ctx.getApplicationContext();
        if (wantVoice && !JarvisVoiceService.isRunning()) {
            safeStartService(app, new Intent(app, JarvisVoiceService.class), "JarvisVoiceService");
        }
        if (wantOrb && !FloatingOrbService.isRunning() && Settings.canDrawOverlays(app)) {
            safeStartService(app, new Intent(app, FloatingOrbService.class), "FloatingOrbService");
        }
    }

    private static void safeStartService(Context ctx, Intent intent, String label) {
        try {
            ctx.startForegroundService(intent);
        } catch (IllegalStateException e) {
            lastError = label + ": background start blocked by Android";
            Log.w(TAG, lastError, e);
        } catch (SecurityException e) {
            lastError = label + ": permission missing";
            Log.w(TAG, lastError, e);
        } catch (Throwable t) {
            lastError = label + ": " + t.getMessage();
            Log.w(TAG, lastError, t);
        }
    }

    private static void applyScreenAwake(Context ctx, Activity activity, boolean on) {
        if (activity != null) {
            activity.runOnUiThread(() -> {
                try {
                    if (on) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } catch (Throwable ignored) {
                }
            });
        }
        if (on) {
            try {
                if (wakeLock == null) {
                    PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                    if (pm != null) {
                        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jarvis:portal-keepalive");
                        wakeLock.setReferenceCounted(false);
                    }
                }
                if (wakeLock != null && !wakeLock.isHeld()) {
                    wakeLock.acquire(MAX_WAKELOCK_MS);
                }
            } catch (Throwable t) {
                lastError = "WakeLock failed: " + t.getMessage();
            }
        } else {
            releaseWakeLock();
        }
    }

    private static void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Throwable ignored) {
        }
    }

    public static JSONObject status(Context ctx) {
        JSONObject o = new JSONObject();
        try {
            o.put("enabled", isEnabled(ctx));
            o.put("screenAwake", isScreenAwake(ctx));
            o.put("loopActive", loopActive);
            o.put("voiceRunning", JarvisVoiceService.isRunning());
            o.put("orbRunning", FloatingOrbService.isRunning());
            o.put("notifDebounce", NotificationDebounceQueue.isEnabled());
            o.put("notifPending", NotificationDebounceQueue.pendingCount());
            o.put("notifQueued", NotificationDebounceQueue.queuedCount());
            o.put("lastError", lastError);
        } catch (Throwable ignored) {
        }
        return o;
    }
}

package com.ultron.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.ultron.mobile.automation.BrainMemoryPlugin;
import com.ultron.mobile.automation.CalendarPlugin;
import com.ultron.mobile.automation.CallsSmsPlugin;
import com.ultron.mobile.automation.DeviceControlPlugin;
import com.ultron.mobile.automation.EdgeTtsPlugin;
import com.ultron.mobile.automation.RemoteBridgePlugin;
import com.ultron.mobile.automation.RoutinePlugin;
import com.ultron.mobile.automation.SafFilesPlugin;
import com.ultron.mobile.automation.SecurityLockPlugin;
import com.ultron.mobile.automation.UltronAutomationPlugin;
import com.ultron.mobile.automation.UltronPortalPlugin;
import com.ultron.mobile.automation.UltronScreenPlugin;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "MainActivity";
    public static final String PREFS_NAME = "ultron_prefs";
    public static final String KEY_KEEP_SCREEN_ON = "keep_screen_on";
    private static volatile MainActivity activeInstance;
    private BroadcastReceiver unlockReceiver;

    public static boolean isKeepScreenOnEnabled(Context ctx) {
        try {
            SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            return sp.getBoolean(KEY_KEEP_SCREEN_ON, true);
        } catch (Exception e) {
            return true;
        }
    }

    public static void setKeepScreenOnPreference(Context ctx, boolean on) {
        try {
            ctx.getApplicationContext()
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putBoolean(KEY_KEEP_SCREEN_ON, on)
                    .apply();
        } catch (Exception e) {
            Log.w(TAG, "Failed to persist keep_screen_on pref", e);
        }
        MainActivity inst = activeInstance;
        if (inst != null) inst.applyKeepScreenOn(on);
    }

    public void applyKeepScreenOn(final boolean on) {
        runOnUiThread(() -> {
            try {
                if (on) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            } catch (Exception e) {
                Log.w(TAG, "Failed to toggle FLAG_KEEP_SCREEN_ON", e);
            }
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // App-local plugins must be registered before the bridge starts.
        registerPlugin(SecureKeysPlugin.class);
        registerPlugin(ApkInstallerPlugin.class);
        registerPlugin(UltronAutomationPlugin.class);
        registerPlugin(UltronScreenPlugin.class);
        registerPlugin(BrainMemoryPlugin.class);
        registerPlugin(RoutinePlugin.class);
        registerPlugin(UltronPortalPlugin.class);
        registerPlugin(DeviceControlPlugin.class);
        registerPlugin(EdgeTtsPlugin.class);
        registerPlugin(RemoteBridgePlugin.class);
        registerPlugin(CallsSmsPlugin.class);
        registerPlugin(SafFilesPlugin.class);
        registerPlugin(CalendarPlugin.class);
        registerPlugin(SecurityLockPlugin.class);
        super.onCreate(savedInstanceState);
        activeInstance = this;
        EdgeToEdge.enable(this);
        applyKeepScreenOn(isKeepScreenOnEnabled(this));
        // Allow VelvetVoice WAV playback + Web Audio lip-sync to start after async
        // Render generation without requiring a second WebView tap gesture.
        try {
            Bridge bridge = getBridge();
            WebView web = bridge != null ? bridge.getWebView() : null;
            if (web != null) web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        } catch (Exception e) {
            Log.w(TAG, "Failed to relax WebView media gesture requirement", e);
        }

        // Dynamic ACTION_USER_PRESENT listener (Android 8+ restricts manifest receivers).
        unlockReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent != null && Intent.ACTION_USER_PRESENT.equals(intent.getAction())) {
                    emitWebEvent("window.dispatchEvent(new CustomEvent('ultron:phone-unlock'))");
                }
            }
        };
        try {
            registerReceiver(unlockReceiver, new IntentFilter(Intent.ACTION_USER_PRESENT));
        } catch (Exception e) {
            Log.w(TAG, "Failed to register ACTION_USER_PRESENT receiver", e);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        activeInstance = this;
        applyKeepScreenOn(isKeepScreenOnEnabled(this));
        // Immediately re-sync background voice, orb, and AccessibilityService status
        // whenever the user returns from WhatsApp / Instagram / Settings.
        emitWebEvent("window.dispatchEvent(new CustomEvent('ultron:app-resume'))");
    }

    @Override
    public void onDestroy() {
        if (activeInstance == this) activeInstance = null;
        if (unlockReceiver != null) {
            try {
                unregisterReceiver(unlockReceiver);
            } catch (Exception e) {
                Log.w(TAG, "Failed to unregister ACTION_USER_PRESENT receiver", e);
            }
            unlockReceiver = null;
        }
        super.onDestroy();
    }

    private void emitWebEvent(String js) {
        try {
            Bridge b = getBridge();
            WebView web = b != null ? b.getWebView() : null;
            if (web == null) return;
            web.post(() -> {
                try {
                    web.evaluateJavascript(js, null);
                } catch (Exception e) {
                    Log.w(TAG, "Failed to dispatch web event via evaluateJavascript", e);
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "emitWebEvent bridge lookup failed", e);
        }
    }

    /**
     * A tap on the floating orb brings the activity forward with extra orbVoice=true,
     * and a routine notification brings extra routineId=<id>.
     */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null) return;
        boolean orb = intent.getBooleanExtra("orbVoice", false);
        boolean joinWarRoom = intent.getBooleanExtra("joinWarRoom", false);
        String routineId = intent.getStringExtra("routineId");
        if (!orb && !joinWarRoom && (routineId == null || routineId.isEmpty())) return;
        setIntent(intent);
        if (orb) {
            emitWebEvent("window.dispatchEvent(new CustomEvent('ultron:orb-voice'))");
        }
        if (joinWarRoom) {
            String safe = routineId != null ? routineId.replaceAll("[^a-zA-Z0-9._-]", "") : "daily-war-room";
            emitWebEvent("window.dispatchEvent(new CustomEvent('ultron:join-war-room',{detail:{routineId:'" + safe + "'}}))");
        } else if (routineId != null && !routineId.isEmpty()) {
            String safe = routineId.replaceAll("[^a-zA-Z0-9._-]", "");
            emitWebEvent("window.dispatchEvent(new CustomEvent('ultron:routine-run',{detail:{routineId:'" + safe + "'}}))");
        }
    }
}

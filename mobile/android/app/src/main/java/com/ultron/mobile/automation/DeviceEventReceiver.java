package com.ultron.mobile.automation;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.BatteryManager;
import android.os.Build;
import android.util.Log;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;

/**
 * Lifecycle-safe BroadcastReceiver for VANI/Jarvis offline background intelligence:
 * - Charger connected (AC / USB / Wireless source) & disconnected
 * - Battery low (<=20%), critical (<=10%), and fully charged (100% / FULL)
 * - Wired headset connected / disconnected
 * - Bluetooth device connected / disconnected (degrades safely if BLUETOOTH_CONNECT is denied)
 *
 * Uses zero polling loops. Speaks via existing JarvisVoiceService TTS when active,
 * forwards live events to DeviceControlPlugin when the WebView is open, and optionally
 * posts a quiet local notification when POST_NOTIFICATIONS is granted.
 */
public class DeviceEventReceiver extends BroadcastReceiver {
    private static final String TAG = "DeviceEventReceiver";
    public static final String PREFS = "ultron.device_events";
    private static final String CHANNEL_ID = "ultron_device_events";
    private static final int MAX_PENDING = 30;
    private static final int MAX_EVENTS = 100;

    public interface EventListener {
        void onDeviceEvent(JSONObject event);
    }

    private static volatile EventListener liveListener = null;
    private static final ArrayDeque<JSONObject> PENDING = new ArrayDeque<>();
    private static volatile boolean lastChargingStateKnown = false;
    private static volatile boolean lastChargingState = false;
    private static volatile int lastHeadsetState = -1;
    private static volatile boolean announcedLow = false;
    private static volatile boolean announcedCritical = false;
    private static volatile boolean announcedFull = false;
    private static volatile long lastAnnounceMs = 0L;
    private static volatile String lastAnnounceKey = "";

    public static void setLiveListener(EventListener listener) {
        liveListener = listener;
    }

    public static IntentFilter buildDynamicFilter() {
        IntentFilter f = new IntentFilter();
        f.addAction(Intent.ACTION_BATTERY_CHANGED);
        f.addAction(Intent.ACTION_POWER_CONNECTED);
        f.addAction(Intent.ACTION_POWER_DISCONNECTED);
        f.addAction(Intent.ACTION_HEADSET_PLUG);
        f.addAction(BluetoothDevice.ACTION_ACL_CONNECTED);
        f.addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED);
        return f;
    }

    public static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static JSONObject getConfig(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        JSONObject out = new JSONObject();
        try {
            out.put("chargerConnected", sp.getBoolean("chargerConnected", true));
            out.put("chargerDisconnected", sp.getBoolean("chargerDisconnected", true));
            out.put("batteryLow", sp.getBoolean("batteryLow", true));
            out.put("batteryFull", sp.getBoolean("batteryFull", true));
            out.put("headset", sp.getBoolean("headset", true));
            out.put("bluetooth", sp.getBoolean("bluetooth", true));
            out.put("notifications", sp.getBoolean("notifications", true));
            out.put("ownerName", sp.getString("ownerName", "Akash"));
        } catch (Exception ignored) {
        }
        return out;
    }

    public static JSONObject updateConfig(Context ctx, JSONObject patch) {
        SharedPreferences.Editor ed = prefs(ctx).edit();
        String[] boolKeys = new String[]{
                "chargerConnected", "chargerDisconnected", "batteryLow",
                "batteryFull", "headset", "bluetooth", "notifications"
        };
        for (String k : boolKeys) {
            if (patch.has(k)) ed.putBoolean(k, patch.optBoolean(k, true));
        }
        if (patch.has("ownerName")) {
            String owner = patch.optString("ownerName", "Akash").trim();
            if (owner.length() > 32) owner = owner.substring(0, 32);
            ed.putString("ownerName", owner.isEmpty() ? "Akash" : owner);
        }
        ed.apply();
        return getConfig(ctx);
    }

    public static JSONArray consumePending() {
        JSONArray arr = new JSONArray();
        synchronized (PENDING) {
            while (!PENDING.isEmpty()) {
                arr.put(PENDING.removeFirst());
            }
        }
        return arr;
    }

    public static void emitTestEvent(Context ctx) {
        String owner = prefs(ctx).getString("ownerName", "Akash");
        String msg = owner + ", battery aur device event announcements active hain.";
        dispatch(ctx, "test", msg, null, -1, false, "none");
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        SharedPreferences sp = prefs(context);
        String owner = sp.getString("ownerName", "Akash").trim();
        if (owner.isEmpty()) owner = "Akash";

        try {
            if (Intent.ACTION_POWER_CONNECTED.equals(action)) {
                String source = readPluggedLabel(context);
                announcedLow = false;
                announcedCritical = false;
                lastChargingStateKnown = true;
                lastChargingState = true;
                if (sp.getBoolean("chargerConnected", true)) {
                    String srcNote = !"none".equals(source) ? " (" + source.toUpperCase() + ")" : "";
                    dispatch(context, "charger_connected",
                            owner + ", phone charging par lag gaya hai" + srcNote + ".",
                            null, readBatteryPct(context), true, source);
                }
            } else if (Intent.ACTION_POWER_DISCONNECTED.equals(action)) {
                announcedFull = false;
                lastChargingStateKnown = true;
                lastChargingState = false;
                if (sp.getBoolean("chargerDisconnected", true)) {
                    dispatch(context, "charger_disconnected",
                            owner + ", charging disconnect ho gayi hai.",
                            null, readBatteryPct(context), false, "none");
                }
            } else if (Intent.ACTION_BATTERY_CHANGED.equals(action)) {
                handleBatteryChanged(context, intent, sp, owner);
            } else if (Intent.ACTION_HEADSET_PLUG.equals(action)) {
                if (isInitialStickyBroadcast()) return;
                int state = intent.getIntExtra("state", -1);
                if (state == -1 || state == lastHeadsetState) return;
                lastHeadsetState = state;
                if (sp.getBoolean("headset", true)) {
                    String msg = state == 1
                            ? owner + ", headphones connect ho gaye hain."
                            : owner + ", headphones disconnect ho gaye hain.";
                    dispatch(context, state == 1 ? "headset_connected" : "headset_disconnected",
                            msg, null, readBatteryPct(context), lastChargingState, readPluggedLabel(context));
                }
            } else if (BluetoothDevice.ACTION_ACL_CONNECTED.equals(action)
                    || BluetoothDevice.ACTION_ACL_DISCONNECTED.equals(action)) {
                if (!sp.getBoolean("bluetooth", true)) return;
                boolean connected = BluetoothDevice.ACTION_ACL_CONNECTED.equals(action);
                String btName = readBluetoothName(context, intent);
                String label = (btName == null || btName.isEmpty()) ? "Bluetooth device" : btName;
                String msg = connected
                        ? owner + ", " + label + " connect ho gaya hai."
                        : owner + ", " + label + " disconnect ho gaya hai.";
                dispatch(context, connected ? "bluetooth_connected" : "bluetooth_disconnected",
                        msg, label, readBatteryPct(context), lastChargingState, readPluggedLabel(context));
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed handling event " + action, e);
        }
    }

    private void handleBatteryChanged(Context context, Intent intent, SharedPreferences sp, String owner) {
        int level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        int pct = (level >= 0 && scale > 0) ? Math.round((level * 100f) / scale) : -1;
        int status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        int plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
        boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING
                || status == BatteryManager.BATTERY_STATUS_FULL
                || plugged > 0;
        String source = pluggedLabel(plugged);

        if (!lastChargingStateKnown) {
            lastChargingStateKnown = true;
            lastChargingState = charging;
            return;
        }
        lastChargingState = charging;

        if (pct < 0) return;

        if (charging) {
            announcedLow = false;
            announcedCritical = false;
            if ((status == BatteryManager.BATTERY_STATUS_FULL || pct >= 100) && !announcedFull) {
                announcedFull = true;
                if (sp.getBoolean("batteryFull", true)) {
                    dispatch(context, "battery_full",
                            owner + ", phone fully charged ho gaya hai.",
                            null, pct, true, source);
                }
            }
        } else {
            announcedFull = false;
            if (pct <= 10 && !announcedCritical) {
                announcedCritical = true;
                announcedLow = true;
                if (sp.getBoolean("batteryLow", true)) {
                    dispatch(context, "battery_critical",
                            owner + ", battery critical hai — sirf " + pct + " percent reh gayi hai.",
                            null, pct, false, "none");
                }
            } else if (pct <= 20 && !announcedLow) {
                announcedLow = true;
                if (sp.getBoolean("batteryLow", true)) {
                    dispatch(context, "battery_low",
                            owner + ", battery " + pct + " percent reh gayi hai.",
                            null, pct, false, "none");
                }
            } else if (pct > 25) {
                announcedLow = false;
                announcedCritical = false;
            }
        }
    }

    private static void dispatch(
            Context ctx,
            String type,
            String message,
            String deviceName,
            int batteryPct,
            boolean charging,
            String source
    ) {
        long now = System.currentTimeMillis();
        String key = type + ":" + (deviceName == null ? "" : deviceName);
        if (key.equals(lastAnnounceKey) && now - lastAnnounceMs < 3_000L && !"test".equals(type)) {
            return;
        }
        lastAnnounceKey = key;
        lastAnnounceMs = now;

        JSONObject ev = new JSONObject();
        try {
            ev.put("type", type);
            ev.put("message", message);
            ev.put("timestamp", now);
            ev.put("charging", charging);
            ev.put("source", source == null ? "none" : source);
            if (batteryPct >= 0) ev.put("batteryPct", batteryPct);
            if (deviceName != null && !deviceName.isEmpty()) ev.put("deviceName", deviceName);
        } catch (Exception ignored) {
        }

        // 1. Try existing JarvisVoiceService native TTS (zero duplicate voice engine).
        boolean spokenNatively = JarvisVoiceService.speakEvent(ctx, message);
        try {
            ev.put("spokenNatively", spokenNatively);
        } catch (Exception ignored) {
        }

        // 2. Deliver live to open WebView (if attached), else queue for next resume.
        EventListener listener = liveListener;
        if (listener != null) {
            listener.onDeviceEvent(ev);
        } else {
            synchronized (PENDING) {
                while (PENDING.size() >= MAX_PENDING) PENDING.removeFirst();
                PENDING.addLast(ev);
            }
        }

        // 3. Quiet local notification when enabled and permitted (no forced persistent service).
        if (!spokenNatively && prefs(ctx).getBoolean("notifications", true)) {
            postQuietNotification(ctx, type, message);
        }
    }

    private static void postQuietNotification(Context ctx, String type, String message) {
        try {
            if (Build.VERSION.SDK_INT >= 33
                    && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                return;
            }
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm == null) return;
            NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID, "Device & battery alerts", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("Offline announcements for charging, battery, headset and Bluetooth events.");
            nm.createNotificationChannel(ch);
            Notification n = new Notification.Builder(ctx, CHANNEL_ID)
                    .setContentTitle("Jarvis Device Alert")
                    .setContentText(message)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setAutoCancel(true)
                    .build();
            int id = 8100 + Math.abs(type.hashCode() % MAX_EVENTS);
            nm.notify(id, n);
        } catch (Exception e) {
            Log.w(TAG, "Quiet notification skipped", e);
        }
    }

    private static String readBluetoothName(Context ctx, Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT)
                    != PackageManager.PERMISSION_GRANTED) {
                return null;
            }
            BluetoothDevice dev = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice.class)
                    : intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
            if (dev == null) return null;
            return dev.getName();
        } catch (Exception ignored) {
            return null;
        }
    }

    private static int readBatteryPct(Context ctx) {
        try {
            Intent bat = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (bat == null) return -1;
            int level = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = bat.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            return (level >= 0 && scale > 0) ? Math.round((level * 100f) / scale) : -1;
        } catch (Exception ignored) {
            return -1;
        }
    }

    private static String readPluggedLabel(Context ctx) {
        try {
            Intent bat = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (bat == null) return "none";
            return pluggedLabel(bat.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0));
        } catch (Exception ignored) {
            return "none";
        }
    }

    public static String pluggedLabel(int plugged) {
        if (plugged == BatteryManager.BATTERY_PLUGGED_AC) return "ac";
        if (plugged == BatteryManager.BATTERY_PLUGGED_USB) return "usb";
        if (plugged == BatteryManager.BATTERY_PLUGGED_WIRELESS) return "wireless";
        return "none";
    }
}

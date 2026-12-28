package com.ultron.mobile.automation;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.ultron.mobile.MainActivity;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

/**
 * Centralized Android permission checker, batched runtime requester, special-
 * permission Settings intent builder, and non-secret Quick Setup persistence.
 *
 * Security rules:
 *  - Never stores API keys or Remote Bridge passcodes in plain SharedPreferences
 *    (API keys belong in Keystore-backed SecureKeys; bridge passcodes belong in
 *    RemoteBridgeService's salted SHA-256 hash).
 *  - Never auto-enables Remote Bridge or fabricates a passcode. Only starts
 *    RemoteBridgeService after setup if the owner already opted in and saved a
 *    passcode hash.
 */
@CapacitorPlugin(
        name = "PermissionManager",
        permissions = {
                @Permission(alias = "camera", strings = {Manifest.permission.CAMERA}),
                @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO}),
                @Permission(alias = "location", strings = {
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }),
                @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS}),
                @Permission(alias = "contacts", strings = {Manifest.permission.READ_CONTACTS}),
                @Permission(alias = "callPhone", strings = {Manifest.permission.CALL_PHONE}),
                @Permission(alias = "callLog", strings = {Manifest.permission.READ_CALL_LOG}),
                @Permission(alias = "readSms", strings = {Manifest.permission.READ_SMS}),
                @Permission(alias = "sendSms", strings = {Manifest.permission.SEND_SMS}),
                @Permission(alias = "readCalendar", strings = {Manifest.permission.READ_CALENDAR}),
                @Permission(alias = "writeCalendar", strings = {Manifest.permission.WRITE_CALENDAR})
        }
)
public class PermissionManagerPlugin extends Plugin {

    private static final String KEY_SETUP_COMPLETED = "quick_setup_completed";
    private static final String KEY_PRESET_JSON = "quick_setup_preset_json";
    private static final String[] SPECIAL_ORDER = new String[]{"battery", "overlay", "accessibility"};

    private static final Set<String> SECRET_KEYS = new HashSet<>(Arrays.asList(
            "key", "apikey", "api_key", "apikeys", "api_keys", "token", "secret",
            "groq", "google", "openrouter", "nvidia", "claude", "openai", "cloudkey", "cloud_key",
            "passcode", "passcodehash", "passcode_hash", "passcodesalt", "passcode_salt"
    ));

    public static boolean hasPermission(Context ctx, String permission) {
        if (ctx == null || permission == null || permission.isEmpty()) return false;
        if (Manifest.permission.POST_NOTIFICATIONS.equals(permission)
                && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return true;
        }
        return ContextCompat.checkSelfPermission(ctx, permission) == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasLocationPermission(Context ctx) {
        return hasPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
                || hasPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    public static String[] missingPermissions(Context ctx, String[] permissions) {
        if (permissions == null || permissions.length == 0) return new String[0];
        List<String> missing = new ArrayList<>();
        for (String perm : permissions) {
            if (!hasPermission(ctx, perm)) {
                missing.add(perm);
            }
        }
        return missing.toArray(new String[0]);
    }

    public static boolean canDrawOverlays(Context ctx) {
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            return Settings.canDrawOverlays(ctx);
        } catch (Exception e) {
            return false;
        }
    }

    public static boolean isIgnoringBatteryOptimizations(Context ctx) {
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    public static boolean isAccessibilityEnabled() {
        return UltronAccessibilityService.get() != null;
    }

    public static Intent buildSpecialSettingsIntent(Context ctx, String what) {
        Intent i;
        String pkgUri = "package:" + ctx.getPackageName();
        if ("accessibility".equals(what)) {
            i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        } else if ("notifications".equals(what)) {
            i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
        } else if ("overlay".equals(what)) {
            i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse(pkgUri));
        } else if ("install".equals(what)) {
            i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse(pkgUri));
        } else if ("battery".equals(what)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse(pkgUri));
                if (i.resolveActivity(ctx.getPackageManager()) == null) {
                    i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                }
            } else {
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse(pkgUri));
            }
        } else if ("assist".equals(what)) {
            i = new Intent(Settings.ACTION_VOICE_INPUT_SETTINGS);
            if (i.resolveActivity(ctx.getPackageManager()) == null) {
                i = new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS);
            }
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse(pkgUri));
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return i;
    }

    private static SharedPreferences appPrefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(MainActivity.PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static boolean isSetupCompleted(Context ctx) {
        return appPrefs(ctx).getBoolean(KEY_SETUP_COMPLETED, false);
    }

    public static void setSetupCompleted(Context ctx, boolean done) {
        appPrefs(ctx).edit().putBoolean(KEY_SETUP_COMPLETED, done).apply();
    }

    private static boolean isRemoteBridgeReady(Context ctx) {
        SharedPreferences sp = RemoteBridgeService.prefs(ctx);
        return sp.getBoolean("enabled", false) && !sp.getString("passcode_hash", "").trim().isEmpty();
    }

    private List<String> missingRuntimeAliases(Context ctx) {
        List<String> missing = new ArrayList<>();
        if (!hasPermission(ctx, Manifest.permission.CAMERA)) missing.add("camera");
        if (!hasPermission(ctx, Manifest.permission.RECORD_AUDIO)) missing.add("microphone");
        if (!hasLocationPermission(ctx)) missing.add("location");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && !hasPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)) {
            missing.add("notifications");
        }
        if (!hasPermission(ctx, Manifest.permission.READ_CONTACTS)) missing.add("contacts");
        if (!hasPermission(ctx, Manifest.permission.CALL_PHONE)) missing.add("callPhone");
        if (!hasPermission(ctx, Manifest.permission.READ_CALL_LOG)) missing.add("callLog");
        if (!hasPermission(ctx, Manifest.permission.READ_SMS)) missing.add("readSms");
        if (!hasPermission(ctx, Manifest.permission.SEND_SMS)) missing.add("sendSms");
        if (!hasPermission(ctx, Manifest.permission.READ_CALENDAR)) missing.add("readCalendar");
        if (!hasPermission(ctx, Manifest.permission.WRITE_CALENDAR)) missing.add("writeCalendar");
        return missing;
    }

    private List<String> missingSpecialKeys(Context ctx) {
        List<String> missing = new ArrayList<>();
        if (!isIgnoringBatteryOptimizations(ctx)) missing.add("battery");
        if (!canDrawOverlays(ctx)) missing.add("overlay");
        if (!isAccessibilityEnabled()) missing.add("accessibility");
        return missing;
    }

    private JSObject buildStatusObject(Context ctx) {
        JSObject runtime = new JSObject();
        runtime.put("camera", hasPermission(ctx, Manifest.permission.CAMERA));
        runtime.put("microphone", hasPermission(ctx, Manifest.permission.RECORD_AUDIO));
        runtime.put("location", hasLocationPermission(ctx));
        runtime.put("notifications", Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || hasPermission(ctx, Manifest.permission.POST_NOTIFICATIONS));
        runtime.put("contacts", hasPermission(ctx, Manifest.permission.READ_CONTACTS));
        runtime.put("callPhone", hasPermission(ctx, Manifest.permission.CALL_PHONE));
        runtime.put("callLog", hasPermission(ctx, Manifest.permission.READ_CALL_LOG));
        runtime.put("readSms", hasPermission(ctx, Manifest.permission.READ_SMS));
        runtime.put("sendSms", hasPermission(ctx, Manifest.permission.SEND_SMS));
        runtime.put("readCalendar", hasPermission(ctx, Manifest.permission.READ_CALENDAR));
        runtime.put("writeCalendar", hasPermission(ctx, Manifest.permission.WRITE_CALENDAR));

        JSObject special = new JSObject();
        special.put("batteryUnrestricted", isIgnoringBatteryOptimizations(ctx));
        special.put("overlay", canDrawOverlays(ctx));
        special.put("accessibility", isAccessibilityEnabled());

        JSArray missingRuntime = new JSArray();
        for (String alias : missingRuntimeAliases(ctx)) missingRuntime.put(alias);

        JSArray missingSpecial = new JSArray();
        for (String key : missingSpecialKeys(ctx)) missingSpecial.put(key);

        JSObject ret = new JSObject();
        ret.put("runtime", runtime);
        ret.put("missingRuntime", missingRuntime);
        ret.put("special", special);
        ret.put("missingSpecial", missingSpecial);
        ret.put("setupCompleted", isSetupCompleted(ctx));
        ret.put("remoteBridgeReady", isRemoteBridgeReady(ctx));
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        return ret;
    }

    private static JSONObject stripSecretFields(JSONObject src) {
        JSONObject clean = new JSONObject();
        Iterator<String> keys = src.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (SECRET_KEYS.contains(key.toLowerCase())) continue;
            Object val = src.opt(key);
            try {
                if (val instanceof JSONObject) {
                    clean.put(key, stripSecretFields((JSONObject) val));
                } else {
                    clean.put(key, val);
                }
            } catch (Exception ignored) {
            }
        }
        return clean;
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatusObject(getContext()));
    }

    @PluginMethod
    public void requestMissingRuntime(PluginCall call) {
        List<String> missing = missingRuntimeAliases(getContext());
        if (missing.isEmpty()) {
            JSObject ret = buildStatusObject(getContext());
            ret.put("prompted", false);
            call.resolve(ret);
            return;
        }
        requestPermissionForAliases(missing.toArray(new String[0]), call, "onRuntimeResult");
    }

    @PermissionCallback
    private void onRuntimeResult(PluginCall call) {
        JSObject ret = buildStatusObject(getContext());
        ret.put("prompted", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openNextSpecialSetting(PluginCall call) {
        Context ctx = getContext();
        Set<String> skip = new HashSet<>();
        JSArray skipArr = call.getArray("skip");
        if (skipArr != null) {
            for (int i = 0; i < skipArr.length(); i++) {
                String s = skipArr.optString(i, "");
                if (!s.isEmpty()) skip.add(s);
            }
        }
        String next = null;
        for (String key : SPECIAL_ORDER) {
            if (skip.contains(key)) continue;
            boolean granted = "battery".equals(key)
                    ? isIgnoringBatteryOptimizations(ctx)
                    : "overlay".equals(key)
                    ? canDrawOverlays(ctx)
                    : isAccessibilityEnabled();
            if (!granted) {
                next = key;
                break;
            }
        }
        if (next != null) {
            try {
                ctx.startActivity(buildSpecialSettingsIntent(ctx, next));
            } catch (Exception e) {
                call.reject("Could not open settings for " + next + ": " + e.getMessage());
                return;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", next == null ? JSONObject.NULL : next);
        ret.put("status", buildStatusObject(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void completeQuickSetup(PluginCall call) {
        Context ctx = getContext();
        setSetupCompleted(ctx, true);
        boolean startedBridge = false;
        if (isRemoteBridgeReady(ctx)) {
            RemoteBridgeService.startBridge(ctx);
            startedBridge = true;
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("setupCompleted", true);
        ret.put("remoteBridgeStarted", startedBridge);
        ret.put("status", buildStatusObject(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void savePreset(PluginCall call) {
        JSObject preset = call.getObject("preset");
        if (preset == null) {
            call.reject("preset object is required.");
            return;
        }
        JSONObject sanitized = stripSecretFields(preset);
        appPrefs(getContext()).edit().putString(KEY_PRESET_JSON, sanitized.toString()).apply();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("preset", sanitized);
        call.resolve(ret);
    }

    @PluginMethod
    public void loadPreset(PluginCall call) {
        String raw = appPrefs(getContext()).getString(KEY_PRESET_JSON, null);
        JSObject ret = new JSObject();
        if (raw == null || raw.trim().isEmpty()) {
            ret.put("preset", JSONObject.NULL);
            call.resolve(ret);
            return;
        }
        try {
            ret.put("preset", new JSONObject(raw));
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("preset", JSONObject.NULL);
            call.resolve(ret);
        }
    }
}

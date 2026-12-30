package com.ultron.mobile.automation;

import android.Manifest;
import android.accessibilityservice.AccessibilityService;
import android.app.ActivityManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.PermissionInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.TrafficStats;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.AlarmClock;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.FileReader;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * JARVIS ULTRA Phase 2 — Device Control Center plugin (pure Java).
 *
 * Provides live Android telemetry (Battery/temp/voltage/health, RAM, StatFs storage,
 * best-effort CPU load, Network type & TrafficStats throughput), DND toggle, timers,
 * extended system settings shortcuts (Hotspot, Storage, Battery, App Info, Location,
 * Developer Options), Power Dialog assist (GLOBAL_ACTION_POWER_DIALOG — Android's
 * non-root alternative to restart/shutdown), installed apps listing, and per-app
 * permission inspection.
 */
@CapacitorPlugin(name = "DeviceControl")
public class DeviceControlPlugin extends Plugin {

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private long lastRxBytes = -1L;
    private long lastTxBytes = -1L;
    private long lastSampleMs = 0L;
    private DeviceEventReceiver pluginEventReceiver;

    @Override
    public void load() {
        super.load();
        DeviceEventReceiver.setLiveListener(event -> {
            try {
                JSObject payload = JSObject.fromJSONObject(event);
                notifyListeners("deviceEvent", payload, true);
            } catch (Exception ignored) {
            }
        });
        try {
            pluginEventReceiver = new DeviceEventReceiver();
            Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ctx.registerReceiver(pluginEventReceiver, DeviceEventReceiver.buildDynamicFilter(), Context.RECEIVER_NOT_EXPORTED);
            } else {
                ctx.registerReceiver(pluginEventReceiver, DeviceEventReceiver.buildDynamicFilter());
            }
        } catch (Exception ignored) {
            pluginEventReceiver = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        DeviceEventReceiver.setLiveListener(null);
        if (pluginEventReceiver != null) {
            try {
                getContext().unregisterReceiver(pluginEventReceiver);
            } catch (Exception ignored) {
            }
            pluginEventReceiver = null;
        }
        worker.shutdownNow();
    }

    @PluginMethod
    public void getTelemetry(PluginCall call) {
        try {
            Context ctx = getContext();
            JSObject out = new JSObject();

            // Battery
            IntentFilter bf = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
            Intent bat = ctx.registerReceiver(null, bf);
            JSObject batObj = new JSObject();
            if (bat != null) {
                int level = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = bat.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                int pct = (level >= 0 && scale > 0) ? Math.round((level * 100f) / scale) : -1;
                int status = bat.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                boolean charging = status == BatteryManager.BATTERY_STATUS_CHARGING
                        || status == BatteryManager.BATTERY_STATUS_FULL;
                int tempTenths = bat.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0);
                int voltageMv = bat.getIntExtra(BatteryManager.EXTRA_VOLTAGE, 0);
                int health = bat.getIntExtra(BatteryManager.EXTRA_HEALTH, BatteryManager.BATTERY_HEALTH_UNKNOWN);
                int plugged = bat.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
                batObj.put("pct", pct >= 0 ? pct : JSONObjectNull());
                batObj.put("charging", charging);
                batObj.put("plugged", DeviceEventReceiver.pluggedLabel(plugged));
                batObj.put("status", batteryStatusLabel(status));
                batObj.put("tempC", Math.round(tempTenths) / 10.0);
                batObj.put("voltageMv", voltageMv);
                batObj.put("health", batteryHealthLabel(health));
            }
            out.put("battery", batObj);

            // RAM
            JSObject ramObj = new JSObject();
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                long used = Math.max(0L, mi.totalMem - mi.availMem);
                int pct = mi.totalMem > 0 ? Math.round((used * 100f) / mi.totalMem) : 0;
                ramObj.put("usedBytes", used);
                ramObj.put("availBytes", mi.availMem);
                ramObj.put("totalBytes", mi.totalMem);
                ramObj.put("pct", pct);
                ramObj.put("lowMemory", mi.lowMemory);
            }
            out.put("ram", ramObj);

            // Storage (internal data partition via StatFs)
            JSObject storageObj = new JSObject();
            try {
                StatFs stat = new StatFs(Environment.getDataDirectory().getPath());
                long total = stat.getTotalBytes();
                long avail = stat.getAvailableBytes();
                long used = Math.max(0L, total - avail);
                int pct = total > 0 ? Math.round((used * 100f) / total) : 0;
                storageObj.put("usedBytes", used);
                storageObj.put("freeBytes", avail);
                storageObj.put("totalBytes", total);
                storageObj.put("pct", pct);
            } catch (Exception ignored) {
            }
            out.put("storage", storageObj);

            // CPU (best-effort; SELinux may block /proc/loadavg on newer Android)
            JSObject cpuObj = new JSObject();
            cpuObj.put("cores", Runtime.getRuntime().availableProcessors());
            cpuObj.put("arch", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "unknown");
            cpuObj.put("load1m", readLoadAvg());
            out.put("cpu", cpuObj);

            // Network type + throughput delta from TrafficStats
            JSObject netObj = new JSObject();
            String netType = "none";
            boolean connected = false;
            try {
                ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) {
                    Network active = cm.getActiveNetwork();
                    if (active != null) {
                        NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                        if (caps != null) {
                            connected = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) netType = "wifi";
                            else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) netType = "cellular";
                            else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) netType = "ethernet";
                            else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) netType = "vpn";
                            else netType = connected ? "other" : "none";
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            long rx = TrafficStats.getTotalRxBytes();
            long tx = TrafficStats.getTotalTxBytes();
            long now = System.currentTimeMillis();
            double rxBps = 0.0;
            double txBps = 0.0;
            if (rx >= 0 && tx >= 0 && lastRxBytes >= 0 && lastTxBytes >= 0 && now > lastSampleMs) {
                double sec = (now - lastSampleMs) / 1000.0;
                if (sec >= 0.25) {
                    rxBps = Math.max(0.0, (rx - lastRxBytes) / sec);
                    txBps = Math.max(0.0, (tx - lastTxBytes) / sec);
                }
            }
            if (rx >= 0 && tx >= 0) {
                lastRxBytes = rx;
                lastTxBytes = tx;
                lastSampleMs = now;
            }
            netObj.put("connected", connected);
            netObj.put("type", netType);
            netObj.put("rxBytes", Math.max(0L, rx));
            netObj.put("txBytes", Math.max(0L, tx));
            netObj.put("rxBps", Math.round(rxBps));
            netObj.put("txBps", Math.round(txBps));
            out.put("network", netObj);

            // DND
            JSObject dndObj = new JSObject();
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                boolean granted = nm.isNotificationPolicyAccessGranted();
                dndObj.put("granted", granted);
                dndObj.put("mode", dndModeLabel(nm.getCurrentInterruptionFilter()));
            }
            out.put("dnd", dndObj);

            // Brightness & volumes
            int brightnessPct = 50;
            try {
                int rawB = Settings.System.getInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS);
                brightnessPct = Math.round((rawB * 100f) / 255f);
            } catch (Exception ignored) {
            }
            JSObject dispObj = new JSObject();
            dispObj.put("brightnessPct", brightnessPct);
            dispObj.put("canWriteSettings", Settings.System.canWrite(ctx));
            out.put("display", dispObj);

            JSObject audioObj = new JSObject();
            AudioManager aud = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (aud != null) {
                int music = aud.getStreamVolume(AudioManager.STREAM_MUSIC);
                int musicMax = aud.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                audioObj.put("music", music);
                audioObj.put("musicMax", musicMax);
                audioObj.put("musicPct", musicMax > 0 ? Math.round((music * 100f) / musicMax) : 0);
                audioObj.put("ring", aud.getStreamVolume(AudioManager.STREAM_RING));
                audioObj.put("ringMax", aud.getStreamMaxVolume(AudioManager.STREAM_RING));
                audioObj.put("alarm", aud.getStreamVolume(AudioManager.STREAM_ALARM));
                audioObj.put("alarmMax", aud.getStreamMaxVolume(AudioManager.STREAM_ALARM));
                audioObj.put("ringerMode", ringerModeLabel(aud.getRingerMode()));
            }
            out.put("audio", audioObj);

            // Live device capabilities (honest OS permission & hardware flags)
            JSObject capObj = new JSObject();
            capObj.put("hasFlashlight", hasBackFlashlight(ctx));
            capObj.put("canWriteSettings", Settings.System.canWrite(ctx));
            capObj.put("dndGranted", nm != null && nm.isNotificationPolicyAccessGranted());
            capObj.put("notificationAccess", UltronNotificationListener.isConnected());
            capObj.put("accessibilityEnabled", UltronAccessibilityService.get() != null);
            capObj.put("bluetoothConnectGranted", Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT)
                    == PackageManager.PERMISSION_GRANTED);
            out.put("capabilities", capObj);

            // Device info
            JSObject devObj = new JSObject();
            devObj.put("model", Build.MANUFACTURER + " " + Build.MODEL);
            devObj.put("androidVersion", Build.VERSION.RELEASE);
            devObj.put("sdk", Build.VERSION.SDK_INT);
            out.put("device", devObj);

            call.resolve(out);
        } catch (Exception e) {
            call.reject("Telemetry failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setDnd(PluginCall call) {
        boolean on = call.getBoolean("on", true);
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) {
            call.reject("NotificationManager unavailable.");
            return;
        }
        if (!nm.isNotificationPolicyAccessGranted()) {
            Intent i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("openedSettings", true);
            ret.put("mode", dndModeLabel(nm.getCurrentInterruptionFilter()));
            call.resolve(ret);
            return;
        }
        try {
            nm.setInterruptionFilter(on
                    ? NotificationManager.INTERRUPTION_FILTER_PRIORITY
                    : NotificationManager.INTERRUPTION_FILTER_ALL);
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("openedSettings", false);
            ret.put("on", on);
            ret.put("mode", dndModeLabel(nm.getCurrentInterruptionFilter()));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("DND toggle failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setTimer(PluginCall call) {
        int seconds = Math.max(5, Math.min(86400, call.getInt("seconds", 60)));
        String label = call.getString("label", "Jarvis Timer");
        try {
            Intent i = new Intent(AlarmClock.ACTION_SET_TIMER)
                    .putExtra(AlarmClock.EXTRA_LENGTH, seconds)
                    .putExtra(AlarmClock.EXTRA_MESSAGE, label)
                    .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("seconds", seconds);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Timer set nahi hua: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openSystemSettings(PluginCall call) {
        String what = call.getString("what", "");
        String pkg = call.getString("pkg", "").trim();
        try {
            Intent i;
            switch (what) {
                case "hotspot":
                    i = new Intent("android.settings.TETHER_SETTINGS");
                    break;
                case "dnd":
                    i = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
                    break;
                case "wifi":
                    i = new Intent(Settings.ACTION_WIFI_SETTINGS);
                    break;
                case "bluetooth":
                    i = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                    break;
                case "display":
                    i = new Intent(Settings.ACTION_DISPLAY_SETTINGS);
                    break;
                case "sound":
                    i = new Intent(Settings.ACTION_SOUND_SETTINGS);
                    break;
                case "storage":
                    i = new Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS);
                    break;
                case "battery":
                    i = new Intent(Intent.ACTION_POWER_USAGE_SUMMARY);
                    break;
                case "apps":
                    i = new Intent(Settings.ACTION_APPLICATION_SETTINGS);
                    break;
                case "accessibility":
                    i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                    break;
                case "accessibilityShortcut":
                    i = new Intent("android.settings.ACCESSIBILITY_DETAILS_SETTINGS");
                    break;
                case "location":
                    i = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                    break;
                case "nfc":
                    i = new Intent(Settings.ACTION_NFC_SETTINGS);
                    break;
                case "privacy":
                    i = new Intent(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                            ? Settings.ACTION_PRIVACY_SETTINGS
                            : Settings.ACTION_SECURITY_SETTINGS);
                    break;
                case "downloads":
                    i = new Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS);
                    break;
                case "appPermissions":
                    i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                            .setData(Uri.parse("package:" + (pkg.isEmpty() ? getContext().getPackageName() : pkg)));
                    break;
                case "mediaControls":
                    i = new Intent(Settings.ACTION_SOUND_SETTINGS);
                    break;
                case "developer":
                    i = new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS);
                    break;
                case "appInfo":
                    String target = pkg.isEmpty() ? getContext().getPackageName() : pkg;
                    i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                            .setData(Uri.parse("package:" + target));
                    break;
                case "autoStart": {
                    boolean opened = tryOpenVendorAutoStart(getContext());
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("what", "autoStart");
                    ret.put("fallback", !opened);
                    call.resolve(ret);
                    return;
                }
                default:
                    i = new Intent(Settings.ACTION_SETTINGS);
                    break;
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("what", what);
            call.resolve(ret);
        } catch (Exception e) {
            try {
                getContext().startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("fallback", true);
                call.resolve(ret);
            } catch (Exception e2) {
                call.reject("Settings open failed: " + e2.getMessage());
            }
        }
    }

    private static boolean tryOpenVendorAutoStart(android.content.Context ctx) {
        String[][] candidates = new String[][]{
                {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
                {"com.letv.android.letvsafe", "com.letv.android.letvsafe.AutobootManageActivity"},
                {"com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"},
                {"com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"},
                {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},
                {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
                {"com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"},
                {"com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"},
                {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
        };
        for (String[] pair : candidates) {
            try {
                Intent intent = new Intent();
                intent.setComponent(new android.content.ComponentName(pair[0], pair[1]));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(ctx.getPackageManager()) != null) {
                    ctx.startActivity(intent);
                    return true;
                }
            } catch (Exception ignored) {
            }
        }
        Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                .setData(Uri.parse("package:" + ctx.getPackageName()))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(fallback);
        return false;
    }

    /**
     * Honest non-root restart/shutdown assist: opens Android's native Power Dialog
     * via AccessibilityService.GLOBAL_ACTION_POWER_DIALOG.
     */
    @PluginMethod
    public void powerDialog(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc == null) {
            call.reject("Accessibility service off hai. Power menu ke liye Ultron Accessibility on karo.");
            return;
        }
        boolean ok = svc.pressAction(AccessibilityService.GLOBAL_ACTION_POWER_DIALOG);
        if (ok) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } else {
            call.reject("Power dialog khol nahi paya.");
        }
    }

    @PluginMethod
    public void listInstalledApps(PluginCall call) {
        final boolean includeSystem = call.getBoolean("includeSystem", false);
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                PackageManager pm = getContext().getPackageManager();
                List<PackageInfo> pkgs = pm.getInstalledPackages(PackageManager.GET_PERMISSIONS);
                List<JSObject> rows = new ArrayList<>();
                for (PackageInfo pi : pkgs) {
                    if (pi.applicationInfo == null) continue;
                    boolean isSystem = (pi.applicationInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                    if (isSystem && !includeSystem) continue;
                    String label = pi.applicationInfo.loadLabel(pm).toString();
                    int grantedDangerous = 0;
                    int reqCount = pi.requestedPermissions != null ? pi.requestedPermissions.length : 0;
                    if (pi.requestedPermissions != null && pi.requestedPermissionsFlags != null) {
                        for (int i = 0; i < Math.min(pi.requestedPermissions.length, pi.requestedPermissionsFlags.length); i++) {
                            boolean granted = (pi.requestedPermissionsFlags[i] & PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0;
                            if (granted && isDangerousPermission(pm, pi.requestedPermissions[i])) {
                                grantedDangerous++;
                            }
                        }
                    }
                    JSObject item = new JSObject();
                    item.put("name", label);
                    item.put("pkg", pi.packageName);
                    item.put("versionName", pi.versionName == null ? "" : pi.versionName);
                    item.put("isSystem", isSystem);
                    item.put("requestedCount", reqCount);
                    item.put("dangerousGrantedCount", grantedDangerous);
                    rows.add(item);
                }
                Collections.sort(rows, (a, b) -> {
                    String la = a.getString("name", "");
                    String lb = b.getString("name", "");
                    return la.compareToIgnoreCase(lb);
                });
                JSArray arr = new JSArray();
                int cap = Math.min(rows.size(), 250);
                for (int i = 0; i < cap; i++) arr.put(rows.get(i));
                JSObject ret = new JSObject();
                ret.put("apps", arr);
                ret.put("total", rows.size());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("App list failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void getAppPermissions(PluginCall call) {
        String pkg = call.getString("pkg", "").trim();
        if (pkg.isEmpty()) {
            call.reject("Package name missing.");
            return;
        }
        try {
            PackageManager pm = getContext().getPackageManager();
            PackageInfo pi = pm.getPackageInfo(pkg, PackageManager.GET_PERMISSIONS);
            String label = pi.applicationInfo != null ? pi.applicationInfo.loadLabel(pm).toString() : pkg;
            JSArray granted = new JSArray();
            JSArray denied = new JSArray();
            JSArray dangerousGranted = new JSArray();
            if (pi.requestedPermissions != null && pi.requestedPermissionsFlags != null) {
                for (int i = 0; i < Math.min(pi.requestedPermissions.length, pi.requestedPermissionsFlags.length); i++) {
                    String perm = pi.requestedPermissions[i];
                    boolean isGranted = (pi.requestedPermissionsFlags[i] & PackageInfo.REQUESTED_PERMISSION_GRANTED) != 0;
                    if (isGranted) {
                        granted.put(perm);
                        if (isDangerousPermission(pm, perm)) dangerousGranted.put(perm);
                    } else {
                        denied.put(perm);
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("pkg", pkg);
            ret.put("name", label);
            ret.put("versionName", pi.versionName == null ? "" : pi.versionName);
            ret.put("granted", granted);
            ret.put("denied", denied);
            ret.put("dangerousGranted", dangerousGranted);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Permissions padh nahi paya: " + e.getMessage());
        }
    }

    private static boolean isDangerousPermission(PackageManager pm, String perm) {
        try {
            PermissionInfo info = pm.getPermissionInfo(perm, 0);
            int base = info.protectionLevel & PermissionInfo.PROTECTION_MASK_BASE;
            return base == PermissionInfo.PROTECTION_DANGEROUS;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static Object JSONObjectNull() {
        return org.json.JSONObject.NULL;
    }

    private static Double readLoadAvg() {
        try (BufferedReader br = new BufferedReader(new FileReader("/proc/loadavg"))) {
            String line = br.readLine();
            if (line == null || line.trim().isEmpty()) return null;
            return Double.parseDouble(line.trim().split("\\s+")[0]);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String batteryHealthLabel(int health) {
        switch (health) {
            case BatteryManager.BATTERY_HEALTH_GOOD: return "Good";
            case BatteryManager.BATTERY_HEALTH_OVERHEAT: return "Overheat";
            case BatteryManager.BATTERY_HEALTH_DEAD: return "Dead";
            case BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE: return "Over-voltage";
            case BatteryManager.BATTERY_HEALTH_COLD: return "Cold";
            default: return "Unknown";
        }
    }

    @PluginMethod
    public void getEventAnnouncementConfig(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(DeviceEventReceiver.getConfig(getContext())));
        } catch (Exception e) {
            call.reject("Config read failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setEventAnnouncementConfig(PluginCall call) {
        try {
            JSONObject patch = new JSONObject();
            String[] boolKeys = new String[]{
                    "chargerConnected", "chargerDisconnected", "batteryLow",
                    "batteryFull", "headset", "bluetooth", "notifications"
            };
            for (String k : boolKeys) {
                Boolean v = call.getBoolean(k);
                if (v != null) patch.put(k, v);
            }
            if (call.getData().has("ownerName")) {
                patch.put("ownerName", call.getString("ownerName", "Akash"));
            }
            JSONObject updated = DeviceEventReceiver.updateConfig(getContext(), patch);
            call.resolve(JSObject.fromJSONObject(updated));
        } catch (Exception e) {
            call.reject("Config update failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void consumePendingDeviceEvents(PluginCall call) {
        try {
            JSONArray raw = DeviceEventReceiver.consumePending();
            JSArray out = new JSArray();
            for (int i = 0; i < raw.length(); i++) {
                JSONObject row = raw.optJSONObject(i);
                if (row != null) out.put(JSObject.fromJSONObject(row));
            }
            JSObject ret = new JSObject();
            ret.put("events", out);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Event queue read failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void testEventAnnouncement(PluginCall call) {
        DeviceEventReceiver.emitTestEvent(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private static boolean hasBackFlashlight(Context ctx) {
        try {
            CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return false;
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                Boolean hasFlash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer lens = cc.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(hasFlash)
                        && (lens == null || lens == CameraCharacteristics.LENS_FACING_BACK)) {
                    return true;
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private static String batteryStatusLabel(int status) {
        switch (status) {
            case BatteryManager.BATTERY_STATUS_CHARGING: return "charging";
            case BatteryManager.BATTERY_STATUS_FULL: return "full";
            case BatteryManager.BATTERY_STATUS_NOT_CHARGING: return "not_charging";
            case BatteryManager.BATTERY_STATUS_DISCHARGING: return "discharging";
            default: return "unknown";
        }
    }

    private static String ringerModeLabel(int mode) {
        switch (mode) {
            case AudioManager.RINGER_MODE_SILENT: return "silent";
            case AudioManager.RINGER_MODE_VIBRATE: return "vibrate";
            default: return "normal";
        }
    }

    private static String dndModeLabel(int filter) {
        switch (filter) {
            case NotificationManager.INTERRUPTION_FILTER_NONE: return "none";
            case NotificationManager.INTERRUPTION_FILTER_PRIORITY: return "priority";
            case NotificationManager.INTERRUPTION_FILTER_ALARMS: return "alarms";
            default: return "all";
        }
    }
}

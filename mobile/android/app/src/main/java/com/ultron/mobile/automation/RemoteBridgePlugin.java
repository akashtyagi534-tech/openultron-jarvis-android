package com.ultron.mobile.automation;

import android.Manifest;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

/**
 * Capacitor plugin exposing the opt-in Paired-Device Remote Command Bridge.
 * Manages hashed passcode config, per-capability toggles, runtime location
 * permission, Foreground Service lifecycle, and JS task handoff events.
 */
@CapacitorPlugin(
        name = "RemoteBridge",
        permissions = {
                @Permission(alias = "location", strings = {
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                })
        }
)
public class RemoteBridgePlugin extends Plugin {

    @Override
    public void load() {
        super.load();
        RemoteBridgeService.setTaskListener(payload -> {
            JSObject ev = new JSObject();
            ev.put("commandId", payload.optString("commandId", ""));
            ev.put("remoteTask", payload.optString("remoteTask", ""));
            ev.put("controllerName", payload.optString("controllerName", "Paired device"));
            notifyListeners("remoteCommandReceived", ev);
        });
    }

    @Override
    protected void handleOnDestroy() {
        RemoteBridgeService.setTaskListener(null);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void configure(PluginCall call) {
        SharedPreferences.Editor ed = RemoteBridgeService.prefs(getContext()).edit();
        JSObject data = call.getData();
        if (data != null) {
            if (data.has("enabled") && !data.isNull("enabled")) ed.putBoolean("enabled", Boolean.TRUE.equals(call.getBoolean("enabled", false)));
            if (data.has("relayUrl") && !data.isNull("relayUrl")) ed.putString("relay_url", call.getString("relayUrl", ""));
            if (data.has("deviceId") && !data.isNull("deviceId")) ed.putString("device_id", call.getString("deviceId", ""));
            if (data.has("deviceName") && !data.isNull("deviceName")) ed.putString("device_name", call.getString("deviceName", "Jarvis Phone"));
            if (data.has("passcodeHash") && !data.isNull("passcodeHash")) ed.putString("passcode_hash", call.getString("passcodeHash", ""));
            if (data.has("allowScreenshot") && !data.isNull("allowScreenshot")) ed.putBoolean("allow_screenshot", Boolean.TRUE.equals(call.getBoolean("allowScreenshot", false)));
            if (data.has("allowLocation") && !data.isNull("allowLocation")) ed.putBoolean("allow_location", Boolean.TRUE.equals(call.getBoolean("allowLocation", false)));
            if (data.has("allowTasks") && !data.isNull("allowTasks")) ed.putBoolean("allow_tasks", Boolean.TRUE.equals(call.getBoolean("allowTasks", false)));
        }
        ed.apply();

        boolean enabled = RemoteBridgeService.prefs(getContext()).getBoolean("enabled", false);
        String hash = RemoteBridgeService.prefs(getContext()).getString("passcode_hash", "").trim();
        if (enabled && !hash.isEmpty()) {
            RemoteBridgeService.startBridge(getContext());
        } else {
            RemoteBridgeService.stopBridge(getContext());
        }

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("running", RemoteBridgeService.isRunning());
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        SharedPreferences sp = RemoteBridgeService.prefs(getContext());
        boolean fine = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("running", RemoteBridgeService.isRunning());
        ret.put("enabled", sp.getBoolean("enabled", false));
        ret.put("hasPasscode", !sp.getString("passcode_hash", "").trim().isEmpty());
        ret.put("hasLocationPermission", fine || coarse);
        ret.put("hasAccessibility", UltronAccessibilityService.get() != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void startService(PluginCall call) {
        SharedPreferences sp = RemoteBridgeService.prefs(getContext());
        if (sp.getString("passcode_hash", "").trim().isEmpty()) {
            call.reject("Set a passcode first before starting the Remote Bridge.");
            return;
        }
        sp.edit().putBoolean("enabled", true).apply();
        RemoteBridgeService.startBridge(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopService(PluginCall call) {
        RemoteBridgeService.prefs(getContext()).edit().putBoolean("enabled", false).apply();
        RemoteBridgeService.stopBridge(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("location", call, "locationPermCallback");
    }

    @PermissionCallback
    private void locationPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("location") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void getCurrentLocation(PluginCall call) {
        JSONObject loc = RemoteBridgeService.readLastLocation(getContext());
        if (loc == null) {
            call.reject("Location permission not granted or GPS fix unavailable.");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("latitude", loc.optDouble("latitude"));
        ret.put("longitude", loc.optDouble("longitude"));
        ret.put("accuracy", loc.optDouble("accuracy", 0));
        ret.put("timestamp", loc.optLong("timestamp", System.currentTimeMillis()));
        call.resolve(ret);
    }

    @PluginMethod
    public void submitTaskResult(PluginCall call) {
        String commandId = call.getString("commandId", "");
        boolean ok = Boolean.TRUE.equals(call.getBoolean("ok", true));
        String statusText = call.getString("statusText", "");
        String imageBase64 = call.getString("imageBase64", null);
        RemoteBridgeService svc = RemoteBridgeService.get();
        if (svc == null) {
            call.reject("RemoteBridgeService is not running.");
            return;
        }
        try {
            JSONObject res = new JSONObject();
            res.put("ok", ok);
            res.put("statusText", statusText);
            if (imageBase64 != null && !imageBase64.isEmpty()) {
                res.put("imageBase64", imageBase64);
            }
            svc.deliverTaskResult(commandId, res);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Failed to deliver task result." : e.getMessage());
        }
    }
}

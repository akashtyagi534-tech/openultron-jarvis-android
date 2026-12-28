package com.ultron.mobile.automation;

import android.Manifest;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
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
                }),
                @Permission(alias = "camera", strings = {
                        Manifest.permission.CAMERA
                }),
                @Permission(alias = "microphone", strings = {
                        Manifest.permission.RECORD_AUDIO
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
        RemoteBridgeService.setStreamStateListener(state -> {
            JSObject ev = new JSObject();
            ev.put("cameraStreaming", state.optBoolean("cameraStreaming", false));
            ev.put("micStreaming", state.optBoolean("micStreaming", false));
            ev.put("cameraLens", state.optString("cameraLens", "back"));
            ev.put("cameraController", state.optString("cameraController", ""));
            ev.put("micController", state.optString("micController", ""));
            notifyListeners("streamStateChanged", ev);
        });
        RemoteBridgeService.setActivityLogListener(entries -> {
            JSObject ev = new JSObject();
            ev.put("entries", entries == null ? new JSONArray() : entries);
            notifyListeners("activityLogUpdated", ev);
        });
    }

    @Override
    protected void handleOnDestroy() {
        RemoteBridgeService.setTaskListener(null);
        RemoteBridgeService.setStreamStateListener(null);
        RemoteBridgeService.setActivityLogListener(null);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void configure(PluginCall call) {
        SharedPreferences sp = RemoteBridgeService.prefs(getContext());
        SharedPreferences.Editor ed = sp.edit();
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
            if (data.has("allowCamera") && !data.isNull("allowCamera")) ed.putBoolean("allow_camera", Boolean.TRUE.equals(call.getBoolean("allowCamera", false)));
            if (data.has("allowMic") && !data.isNull("allowMic")) ed.putBoolean("allow_mic", Boolean.TRUE.equals(call.getBoolean("allowMic", false)));
            if (data.has("restartOnBoot") && !data.isNull("restartOnBoot")) ed.putBoolean("restart_on_boot", Boolean.TRUE.equals(call.getBoolean("restartOnBoot", false)));
        }
        ed.apply();

        RemoteBridgeService activeSvc = RemoteBridgeService.get();
        if (activeSvc != null) {
            if (!sp.getBoolean("allow_camera", false) && RemoteBridgeService.isCameraStreaming()) {
                activeSvc.stopCameraStream(true);
            }
            if (!sp.getBoolean("allow_mic", false) && RemoteBridgeService.isMicStreaming()) {
                activeSvc.stopMicStream(true);
            }
        }

        boolean enabled = sp.getBoolean("enabled", false);
        String hash = sp.getString("passcode_hash", "").trim();
        if (enabled && !hash.isEmpty()) {
            RemoteBridgeService.startBridge(getContext());
        } else {
            if (activeSvc != null) activeSvc.stopAllStreams(true);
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
        boolean fine = PermissionManagerPlugin.hasPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION);
        boolean coarse = PermissionManagerPlugin.hasPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION);
        boolean cam = PermissionManagerPlugin.hasPermission(getContext(), Manifest.permission.CAMERA);
        boolean mic = PermissionManagerPlugin.hasPermission(getContext(), Manifest.permission.RECORD_AUDIO);
        JSObject ret = new JSObject();
        ret.put("running", RemoteBridgeService.isRunning());
        ret.put("enabled", sp.getBoolean("enabled", false));
        ret.put("hasPasscode", !sp.getString("passcode_hash", "").trim().isEmpty());
        ret.put("hasLocationPermission", fine || coarse);
        ret.put("hasCameraPermission", cam);
        ret.put("hasMicPermission", mic);
        ret.put("hasAccessibility", UltronAccessibilityService.get() != null);
        ret.put("cameraStreaming", RemoteBridgeService.isCameraStreaming());
        ret.put("micStreaming", RemoteBridgeService.isMicStreaming());
        ret.put("cameraLens", RemoteBridgeService.getActiveCameraLens());
        ret.put("cameraController", RemoteBridgeService.getCameraControllerName());
        ret.put("micController", RemoteBridgeService.getMicControllerName());
        ret.put("restartOnBoot", sp.getBoolean("restart_on_boot", false));
        ret.put("deviceModel", resolveDeviceModel());
        call.resolve(ret);
    }

    private static String resolveDeviceModel() {
        String manufacturer = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.trim();
        String model = Build.MODEL == null ? "" : Build.MODEL.trim();
        if (model.isEmpty()) return manufacturer.isEmpty() ? "Android Phone" : capitalizeFirst(manufacturer);
        if (manufacturer.isEmpty()) return model;
        if (model.toLowerCase().startsWith(manufacturer.toLowerCase())) {
            return capitalizeFirst(model);
        }
        return capitalizeFirst(manufacturer) + " " + model;
    }

    private static String capitalizeFirst(String s) {
        if (s == null || s.isEmpty()) return "";
        return Character.toUpperCase(s.charAt(0)) + s.substring(1);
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
        RemoteBridgeService svc = RemoteBridgeService.get();
        if (svc != null) svc.stopAllStreams(true);
        RemoteBridgeService.prefs(getContext()).edit().putBoolean("enabled", false).apply();
        RemoteBridgeService.stopBridge(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopStreams(PluginCall call) {
        RemoteBridgeService svc = RemoteBridgeService.get();
        if (svc != null) svc.stopAllStreams(true);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("cameraStreaming", RemoteBridgeService.isCameraStreaming());
        ret.put("micStreaming", RemoteBridgeService.isMicStreaming());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (PermissionManagerPlugin.hasLocationPermission(getContext())) {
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
        ret.put("granted", PermissionManagerPlugin.hasLocationPermission(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestCameraPermission(PluginCall call) {
        if (PermissionManagerPlugin.hasPermission(getContext(), Manifest.permission.CAMERA)) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("camera", call, "cameraPermCallback");
    }

    @PermissionCallback
    private void cameraPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", PermissionManagerPlugin.hasPermission(getContext(), Manifest.permission.CAMERA));
        call.resolve(ret);
    }

    @PluginMethod
    public void requestMicPermission(PluginCall call) {
        if (PermissionManagerPlugin.hasPermission(getContext(), Manifest.permission.RECORD_AUDIO)) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("microphone", call, "micPermCallback");
    }

    @PermissionCallback
    private void micPermCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", PermissionManagerPlugin.hasPermission(getContext(), Manifest.permission.RECORD_AUDIO));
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
    public void getActivityLog(PluginCall call) {
        JSONArray entries = RemoteBridgeService.readActivityLog(getContext());
        JSObject ret = new JSObject();
        ret.put("entries", entries);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearActivityLog(PluginCall call) {
        RemoteBridgeService.clearActivityLog(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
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

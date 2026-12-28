package com.ultron.mobile.automation;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageFormat;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.location.Location;
import android.location.LocationManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.Image;
import android.media.ImageReader;
import android.media.MediaRecorder;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import android.util.Base64;
import android.util.Log;
import android.util.Size;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.ultron.mobile.MainActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Persistent Foreground Service for the opt-in Paired-Device Remote Command Bridge.
 *
 * Security & transparency rules:
 *  - OFF by default; starts only after the device owner configures a passcode
 *    (stored locally as a salted SHA-256 hash — never plaintext or hardcoded)
 *    and turns the bridge ON in Settings.
 *  - Always displays a persistent visible notification with a Stop button.
 *  - Per-capability switches (`allow_screenshot`, `allow_location`, `allow_tasks`,
 *    `allow_camera`, `allow_mic`) default to false and are checked independently
 *    on every incoming request.
 *  - Verifies SHA-256 command signature + 5-minute timestamp window + unseen nonce
 *    (replay protection) before executing any action, and shows a visible Toast
 *    plus grouped alert notifications whenever a remote request executes, while
 *    recording non-sensitive entries in the local in-app activity log.
 *  - Live Camera & Audio Intercom streams display unmistakable ongoing
 *    notifications ("Live Camera Active" / "Audio Intercom Active") with a Stop
 *    action that immediately releases camera and microphone hardware.
 */
public class RemoteBridgeService extends Service {

    private static final String TAG = "RemoteBridgeService";
    public static final String PREFS_NAME = "ultron_remote_bridge";
    public static final String ACTION_STOP = "com.ultron.mobile.ACTION_STOP_REMOTE_BRIDGE";
    public static final String ACTION_STOP_STREAM = "com.ultron.mobile.ACTION_STOP_REMOTE_STREAM";
    private static final String CHANNEL_ID = "ultron_remote_bridge";
    private static final String STREAM_CHANNEL_ID = "ultron_remote_bridge_stream";
    private static final String ALERT_CHANNEL_ID = "ultron_remote_bridge_alerts";
    private static final String ALERT_GROUP_KEY = "com.ultron.mobile.REMOTE_BRIDGE_ALERTS";
    private static final String ACTIVITY_LOG_KEY = "activity_log_json";
    private static final int MAX_ACTIVITY_LOG = 50;
    private static final int NOTIF_ID = 4401;
    private static final int ALERT_SUMMARY_NOTIF_ID = 4499;
    private static final int ALERT_NOTIF_BASE = 4500;
    private static final long POLL_INTERVAL_SEC = 5L;
    private static final long MAX_CLOCK_SKEW_MS = 5 * 60_000L;
    private static final int MAX_NONCES = 200;

    private static final long CAMERA_FRAME_INTERVAL_MS = 1500L;
    private static final int CAMERA_MAX_LONG_EDGE = 640;
    private static final int CAMERA_MAX_SHORT_EDGE = 480;
    private static final int CAMERA_JPEG_QUALITY = 55;

    private static final int AUDIO_SAMPLE_RATE = 16000;
    private static final int AUDIO_SEGMENT_SECONDS = 3;
    private static final int AUDIO_SEGMENT_BYTES = AUDIO_SAMPLE_RATE * 2 * AUDIO_SEGMENT_SECONDS;

    private static volatile boolean running = false;
    private static volatile RemoteBridgeService instance = null;
    private static volatile RemoteTaskListener taskListener = null;
    private static volatile StreamStateListener streamStateListener = null;
    private static volatile ActivityLogListener activityLogListener = null;
    private static final Object ACTIVITY_LOG_LOCK = new Object();

    private static volatile boolean cameraStreaming = false;
    private static volatile boolean micStreaming = false;
    private static volatile String activeCameraLens = "back";
    private static volatile String cameraControllerName = "";
    private static volatile String micControllerName = "";

    public interface RemoteTaskListener {
        void onRemoteTask(JSONObject payload);
    }

    public interface StreamStateListener {
        void onStreamStateChanged(JSONObject state);
    }

    public interface ActivityLogListener {
        void onActivityLogUpdated(JSONArray entries);
    }

    public static void setTaskListener(RemoteTaskListener listener) {
        taskListener = listener;
    }

    public static void setStreamStateListener(StreamStateListener listener) {
        streamStateListener = listener;
    }

    public static void setActivityLogListener(ActivityLogListener listener) {
        activityLogListener = listener;
    }

    public static boolean isRunning() {
        return running;
    }

    public static boolean isCameraStreaming() {
        return cameraStreaming;
    }

    public static boolean isMicStreaming() {
        return micStreaming;
    }

    public static String getActiveCameraLens() {
        return activeCameraLens;
    }

    public static String getCameraControllerName() {
        return cameraControllerName;
    }

    public static String getMicControllerName() {
        return micControllerName;
    }

    public static RemoteBridgeService get() {
        return instance;
    }

    private final Map<String, Long> seenNonces = new LinkedHashMap<String, Long>(32, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Long> eldest) {
            return size() > MAX_NONCES;
        }
    };
    private final Map<String, JSONObject> pendingTaskResults = new LinkedHashMap<>();
    private final Map<String, CountDownLatch> pendingTaskLatches = new LinkedHashMap<>();
    private final Object streamLock = new Object();
    private final Object camLock = new Object();
    private final Object micLock = new Object();
    private final AtomicInteger camGeneration = new AtomicInteger(0);
    private final AtomicInteger micGeneration = new AtomicInteger(0);
    private final AtomicBoolean frameUploadInFlight = new AtomicBoolean(false);
    private final AtomicBoolean audioUploadInFlight = new AtomicBoolean(false);

    private HandlerThread camThread;
    private Handler camHandler;
    private CameraDevice cameraDevice;
    private CameraCaptureSession captureSession;
    private ImageReader imageReader;
    private volatile String camRelayUrl = "";
    private volatile String camDeviceId = "";
    private volatile String camCommandId = "";
    private volatile String camStreamKey = "";
    private volatile int camSensorOrientation = 90;

    private Thread micThread;
    private AudioRecord audioRecord;
    private volatile String micRelayUrl = "";
    private volatile String micDeviceId = "";
    private volatile String micCommandId = "";
    private volatile String micStreamKey = "";

    private ScheduledExecutorService scheduler;
    private ExecutorService worker;
    private ExecutorService streamUploadExecutor;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private int alertSeq = 0;

    public static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static void startBridge(Context ctx) {
        Intent i = new Intent(ctx.getApplicationContext(), RemoteBridgeService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ContextCompat.startForegroundService(ctx.getApplicationContext(), i);
        } else {
            ctx.getApplicationContext().startService(i);
        }
    }

    public static void stopBridge(Context ctx) {
        Intent i = new Intent(ctx.getApplicationContext(), RemoteBridgeService.class);
        ctx.getApplicationContext().stopService(i);
    }

    public void deliverTaskResult(String commandId, JSONObject result) {
        if (commandId == null || result == null) return;
        synchronized (pendingTaskLatches) {
            pendingTaskResults.put(commandId, result);
            CountDownLatch latch = pendingTaskLatches.get(commandId);
            if (latch != null) latch.countDown();
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        ensureChannels();
        worker = Executors.newSingleThreadExecutor();
        scheduler = Executors.newSingleThreadScheduledExecutor();
        streamUploadExecutor = Executors.newFixedThreadPool(2);
        registerNetworkCallback();
    }

    private void registerNetworkCallback() {
        try {
            connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    if (!running || scheduler == null || scheduler.isShutdown()) return;
                    scheduler.execute(() -> {
                        try {
                            pollOnce();
                        } catch (Exception e) {
                            Log.w(TAG, "Reconnect poll error: " + e.getMessage());
                        }
                    });
                }
            };
            connectivityManager.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception e) {
            Log.w(TAG, "NetworkCallback registration failed: " + e.getMessage());
        }
    }

    private String readNetworkType() {
        try {
            ConnectivityManager cm = connectivityManager != null
                    ? connectivityManager
                    : (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return "unknown";
            Network active = cm.getActiveNetwork();
            if (active == null) return "offline";
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            if (caps == null) return "offline";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "wifi";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "mobile";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) return "ethernet";
            return "other";
        } catch (Exception e) {
            return "unknown";
        }
    }

    private int readBatteryPct() {
        try {
            Intent bat = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (bat == null) return -1;
            int level = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = bat.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
            if (level < 0 || scale <= 0) return -1;
            return Math.max(0, Math.min(100, Math.round((level * 100f) / scale)));
        } catch (Exception e) {
            return -1;
        }
    }

    private boolean isCharging() {
        try {
            Intent bat = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (bat == null) return false;
            int status = bat.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            return status == BatteryManager.BATTERY_STATUS_CHARGING
                    || status == BatteryManager.BATTERY_STATUS_FULL;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP_STREAM.equals(intent.getAction())) {
            stopAllStreams(true);
            return START_STICKY;
        }
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopAllStreams(true);
            prefs(this).edit().putBoolean("enabled", false).apply();
            stopSelf();
            return START_NOT_STICKY;
        }

        SharedPreferences sp = prefs(this);
        boolean enabled = sp.getBoolean("enabled", false);
        String passcodeHash = sp.getString("passcode_hash", "").trim();
        if (!enabled || passcodeHash.isEmpty()) {
            Log.i(TAG, "RemoteBridgeService refused to start: disabled or passcode not set.");
            stopAllStreams(false);
            stopSelf();
            return START_NOT_STICKY;
        }

        if (!startForegroundWithTypes(buildCurrentNotification(sp.getString("device_name", "Jarvis Phone")), false, false)) {
            Log.w(TAG, "Failed starting RemoteBridgeService in foreground.");
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!running) {
            running = true;
            schedulePolling();
        }
        return START_STICKY;
    }

    private void schedulePolling() {
        if (scheduler == null || scheduler.isShutdown()) return;
        scheduler.scheduleWithFixedDelay(() -> {
            if (!running) return;
            try {
                pollOnce();
            } catch (Exception e) {
                Log.w(TAG, "Poll error: " + e.getMessage());
            }
        }, 1L, POLL_INTERVAL_SEC, TimeUnit.SECONDS);
    }

    private void pollOnce() throws Exception {
        SharedPreferences sp = prefs(this);
        if (!sp.getBoolean("enabled", false)) return;
        String relayUrl = sp.getString("relay_url", "").trim().replaceAll("/+$", "");
        String deviceId = sp.getString("device_id", "").trim();
        String localHash = sp.getString("passcode_hash", "").trim();
        if (relayUrl.isEmpty() || deviceId.isEmpty() || localHash.isEmpty()) return;

        String encodedId = URLEncoder.encode(deviceId, "UTF-8");
        int batteryPct = readBatteryPct();
        boolean charging = isCharging();
        String networkType = readNetworkType();
        StringBuilder qs = new StringBuilder("deviceId=").append(encodedId)
                .append("&charging=").append(charging ? "true" : "false")
                .append("&networkType=").append(URLEncoder.encode(networkType, "UTF-8"));
        if (batteryPct >= 0) {
            qs.append("&batteryPct=").append(batteryPct);
        }
        String body = httpGet(relayUrl + "/relay/poll?" + qs, 8000);
        if (body == null || body.isEmpty()) {
            body = httpGet(relayUrl + "/relay/commands/poll?" + qs, 8000);
        }
        if (body == null || body.isEmpty()) return;

        JSONObject json = new JSONObject(body);
        JSONArray commands = json.optJSONArray("commands");
        if (commands == null || commands.length() == 0) return;

        for (int i = 0; i < commands.length(); i++) {
            JSONObject cmd = commands.optJSONObject(i);
            if (cmd == null) continue;
            final JSONObject copy = cmd;
            worker.execute(() -> handleCommand(copy, relayUrl, localHash, sp));
        }
    }

    private void handleCommand(JSONObject cmd, String relayUrl, String localHash, SharedPreferences sp) {
        String commandId = cmd.optString("commandId", "").trim();
        String batchJobId = cmd.optString("batchJobId", cmd.optString("jobId", "")).trim();
        String controllerName = cmd.optString("controllerName", "Paired device").trim();
        String authSignature = cmd.optString("authSignature", "").trim().toLowerCase();
        String nonce = cmd.optString("nonce", "").trim();
        long timestamp = cmd.optLong("timestamp", 0L);

        if (commandId.isEmpty() || nonce.isEmpty() || authSignature.isEmpty()) return;
        long now = System.currentTimeMillis();
        if (Math.abs(now - timestamp) > MAX_CLOCK_SKEW_MS) {
            Log.w(TAG, "Ignored stale remote command: " + commandId);
            return;
        }
        synchronized (seenNonces) {
            if (seenNonces.containsKey(nonce)) {
                Log.w(TAG, "Ignored replayed remote nonce: " + commandId);
                return;
            }
            seenNonces.put(nonce, now);
        }

        String expected = sha256Hex(localHash + ":" + commandId + ":" + timestamp + ":" + nonce);
        if (!constantTimeEquals(expected, authSignature)) {
            Log.w(TAG, "Rejected remote command with mismatched passcode signature: " + commandId);
            return;
        }

        boolean wantScreenshot = cmd.optBoolean("screenshot", false);
        boolean wantLocation = cmd.optBoolean("location", false);
        String cameraAction = cmd.optString("cameraAction", "").trim().toLowerCase();
        String micAction = cmd.optString("micAction", "").trim().toLowerCase();
        String remoteTask = cmd.optString("remoteTask", "").trim();
        String deviceId = sp.getString("device_id", "").trim();

        boolean allowShot = sp.getBoolean("allow_screenshot", false);
        boolean allowLoc = sp.getBoolean("allow_location", false);
        boolean allowTasks = sp.getBoolean("allow_tasks", false);
        boolean allowCam = sp.getBoolean("allow_camera", false);
        boolean allowMic = sp.getBoolean("allow_mic", false);

        notifyRemoteExecution(commandId, controllerName, wantScreenshot, wantLocation, !remoteTask.isEmpty(), cameraAction, micAction);

        JSONObject result = new JSONObject();
        StringBuilder status = new StringBuilder();
        boolean ok = true;

        try {
            if ("off".equals(cameraAction)) {
                stopCameraStream(true);
                status.append("Live Camera stopped. ");
            } else if ("front".equals(cameraAction) || "back".equals(cameraAction)) {
                if (!allowCam) {
                    ok = false;
                    status.append("Live Camera sharing is OFF on target device. ");
                } else if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                        != PackageManager.PERMISSION_GRANTED) {
                    ok = false;
                    status.append("Camera permission missing on target device. ");
                } else {
                    String streamKey = sha256Hex(localHash + ":stream:" + commandId);
                    String camErr = startCameraStream(relayUrl, deviceId, commandId, streamKey, cameraAction, controllerName);
                    if (camErr == null) {
                        status.append("Live Camera Active (").append(activeCameraLens).append("). ");
                    } else {
                        ok = false;
                        status.append(camErr).append(' ');
                    }
                }
            }

            if ("off".equals(micAction)) {
                stopMicStream(true);
                status.append("Audio Intercom stopped. ");
            } else if ("on".equals(micAction)) {
                if (!allowMic) {
                    ok = false;
                    status.append("Audio Intercom sharing is OFF on target device. ");
                } else if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                        != PackageManager.PERMISSION_GRANTED) {
                    ok = false;
                    status.append("Microphone permission missing on target device. ");
                } else {
                    String streamKey = sha256Hex(localHash + ":stream:" + commandId);
                    String micErr = startMicStream(relayUrl, deviceId, commandId, streamKey, controllerName);
                    if (micErr == null) {
                        status.append("Audio Intercom Active. ");
                    } else {
                        ok = false;
                        status.append(micErr).append(' ');
                    }
                }
            }

            if (!remoteTask.isEmpty()) {
                if (!allowTasks) {
                    ok = false;
                    status.append("Remote tasks disabled on target device. ");
                } else {
                    JSONObject taskOut = dispatchRemoteTaskToJs(commandId, remoteTask, controllerName);
                    if (taskOut != null) {
                        status.append(taskOut.optString("statusText", "Task executed.")).append(' ');
                        if (!taskOut.optBoolean("ok", true)) ok = false;
                        if (taskOut.has("imageBase64") && !taskOut.isNull("imageBase64")) {
                            result.put("imageBase64", taskOut.optString("imageBase64"));
                        }
                    } else {
                        ok = false;
                        status.append("Open Jarvis app on target device to run automation task. ");
                    }
                }
            }

            if (wantLocation) {
                if (!allowLoc) {
                    ok = false;
                    status.append("GPS location sharing is OFF on target device. ");
                } else {
                    JSONObject loc = readLastLocation(this);
                    if (loc != null) {
                        result.put("location", loc);
                        status.append("Location captured. ");
                    } else {
                        ok = false;
                        status.append("Location permission missing or GPS unavailable. ");
                    }
                }
            }

            if (wantScreenshot) {
                if (!allowShot) {
                    ok = false;
                    status.append("Screenshot sharing is OFF on target device. ");
                } else {
                    String img = captureScreenshotSync();
                    if (img != null && !img.isEmpty()) {
                        result.put("imageBase64", img);
                        status.append("Screenshot captured. ");
                    } else {
                        ok = false;
                        status.append("Accessibility screenshot unavailable. ");
                    }
                }
            }

            String finalStatus = status.toString().trim();
            if (finalStatus.isEmpty()) finalStatus = ok ? "Remote request completed." : "Remote request declined.";
            result.put("ok", ok);
            result.put("statusText", finalStatus);
            result.put("executedBy", sp.getString("device_name", "Jarvis Phone"));
            result.put("completedAt", System.currentTimeMillis());
            if (!batchJobId.isEmpty()) {
                result.put("jobId", batchJobId);
                result.put("batchJobId", batchJobId);
            }

            httpPostJson(relayUrl + "/relay/commands/" + URLEncoder.encode(commandId, "UTF-8") + "/result", result.toString(), 15_000);
            updateActivityOutcome(commandId, ok ? "ok" : "failed");
        } catch (Exception e) {
            Log.w(TAG, "Failed handling remote command: " + e.getMessage());
            updateActivityOutcome(commandId, "error");
        }
    }

    private JSONObject dispatchRemoteTaskToJs(String commandId, String remoteTask, String controllerName) {
        RemoteTaskListener listener = taskListener;
        if (listener == null) return null;
        CountDownLatch latch = new CountDownLatch(1);
        synchronized (pendingTaskLatches) {
            pendingTaskLatches.put(commandId, latch);
        }
        try {
            JSONObject ev = new JSONObject();
            ev.put("commandId", commandId);
            ev.put("remoteTask", remoteTask);
            ev.put("controllerName", controllerName);
            mainHandler.post(() -> listener.onRemoteTask(ev));
            latch.await(25L, TimeUnit.SECONDS);
            synchronized (pendingTaskLatches) {
                pendingTaskLatches.remove(commandId);
                return pendingTaskResults.remove(commandId);
            }
        } catch (Exception e) {
            synchronized (pendingTaskLatches) {
                pendingTaskLatches.remove(commandId);
                pendingTaskResults.remove(commandId);
            }
            return null;
        }
    }

    private String captureScreenshotSync() {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc == null) return null;
        CountDownLatch latch = new CountDownLatch(1);
        AtomicReference<String> ref = new AtomicReference<>(null);
        svc.captureScreenBase64(720, 70, new UltronAccessibilityService.ScreenshotResultCallback() {
            @Override
            public void onSuccess(String dataUrl, int width, int height, int screenWidth, int screenHeight) {
                ref.set(dataUrl);
                latch.countDown();
            }

            @Override
            public void onFailure(String reason) {
                Log.w(TAG, "Remote screenshot failed: " + reason);
                latch.countDown();
            }
        });
        try {
            latch.await(8L, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        return ref.get();
    }

    public static JSONObject readLastLocation(Context ctx) {
        boolean fine = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) return null;
        try {
            LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return null;
            Location best = null;
            for (String p : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER}) {
                try {
                    if (!lm.isProviderEnabled(p) && !LocationManager.PASSIVE_PROVIDER.equals(p)) continue;
                    Location loc = lm.getLastKnownLocation(p);
                    if (loc == null) continue;
                    if (best == null || loc.getTime() > best.getTime()) best = loc;
                } catch (SecurityException ignored) {
                }
            }
            if (best == null) return null;
            JSONObject obj = new JSONObject();
            obj.put("latitude", best.getLatitude());
            obj.put("longitude", best.getLongitude());
            obj.put("accuracy", best.getAccuracy());
            obj.put("timestamp", best.getTime());
            return obj;
        } catch (Exception e) {
            return null;
        }
    }

    // --------------------------------------------------- live camera streaming

    private String startCameraStream(
            String relayUrl,
            String deviceId,
            String commandId,
            String streamKey,
            String requestedLens,
            String controllerName
    ) {
        stopCameraStream(false);
        if (relayUrl.isEmpty() || deviceId.isEmpty() || streamKey.isEmpty()) {
            return "Remote relay configuration incomplete for camera streaming.";
        }
        CameraManager cm = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
        if (cm == null) return "CameraManager unavailable on this device.";

        String chosenId = null;
        String resolvedLens = "front".equals(requestedLens) ? "front" : "back";
        int wantedFacing = "front".equals(resolvedLens)
                ? CameraCharacteristics.LENS_FACING_FRONT
                : CameraCharacteristics.LENS_FACING_BACK;
        int sensorOrientation = 90;
        Size captureSize = new Size(CAMERA_MAX_LONG_EDGE, CAMERA_MAX_SHORT_EDGE);
        try {
            String fallbackId = null;
            String fallbackLens = resolvedLens;
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == wantedFacing) {
                    chosenId = id;
                    break;
                }
                if (fallbackId == null) {
                    fallbackId = id;
                    if (facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT) {
                        fallbackLens = "front";
                    } else if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                        fallbackLens = "back";
                    }
                }
            }
            if (chosenId == null) {
                chosenId = fallbackId;
                resolvedLens = fallbackLens;
            }
            if (chosenId == null) return "No camera found on target device.";
            CameraCharacteristics cc = cm.getCameraCharacteristics(chosenId);
            Integer orient = cc.get(CameraCharacteristics.SENSOR_ORIENTATION);
            if (orient != null) sensorOrientation = orient;
            StreamConfigurationMap map = cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            if (map != null) {
                Size[] sizes = map.getOutputSizes(ImageFormat.JPEG);
                if (sizes != null && sizes.length > 0) {
                    captureSize = pickCamera480pSize(sizes);
                }
            }
        } catch (Exception e) {
            return "Failed inspecting camera: " + safeMsg(e);
        }

        final int gen = camGeneration.incrementAndGet();
        camRelayUrl = relayUrl;
        camDeviceId = deviceId;
        camCommandId = commandId;
        camStreamKey = streamKey;
        camSensorOrientation = sensorOrientation;
        activeCameraLens = resolvedLens;
        cameraControllerName = controllerName == null || controllerName.isEmpty() ? "Paired device" : controllerName;
        cameraStreaming = true;

        if (!updateForegroundState(true, micStreaming)) {
            cameraStreaming = false;
            cameraControllerName = "";
            return "Android blocked Live Camera foreground service — open Jarvis app on target phone and retry.";
        }

        CountDownLatch openLatch = new CountDownLatch(1);
        AtomicReference<String> openError = new AtomicReference<>(null);

        synchronized (camLock) {
            camThread = new HandlerThread("RemoteCamThread");
            camThread.start();
            camHandler = new Handler(camThread.getLooper());
            imageReader = ImageReader.newInstance(captureSize.getWidth(), captureSize.getHeight(), ImageFormat.JPEG, 2);
            imageReader.setOnImageAvailableListener(reader -> {
                Image img = null;
                try {
                    img = reader.acquireLatestImage();
                    if (img == null) return;
                    if (!cameraStreaming || gen != camGeneration.get()) return;
                    ByteBuffer buf = img.getPlanes()[0].getBuffer();
                    byte[] rawBytes = new byte[buf.remaining()];
                    buf.get(rawBytes);
                    if (frameUploadInFlight.compareAndSet(false, true)) {
                        final byte[] copy = rawBytes;
                        ExecutorService exec = streamUploadExecutor;
                        if (exec != null && !exec.isShutdown()) {
                            exec.execute(() -> {
                                try {
                                    uploadCameraFrame(gen, copy);
                                } finally {
                                    frameUploadInFlight.set(false);
                                }
                            });
                        } else {
                            frameUploadInFlight.set(false);
                        }
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Camera frame read error: " + e.getMessage());
                } finally {
                    if (img != null) img.close();
                }
            }, camHandler);

            try {
                cm.openCamera(chosenId, new CameraDevice.StateCallback() {
                    @Override
                    public void onOpened(@NonNull CameraDevice camera) {
                        if (!cameraStreaming || gen != camGeneration.get()) {
                            try {
                                camera.close();
                            } catch (Exception ignored) {
                            }
                            openLatch.countDown();
                            return;
                        }
                        synchronized (camLock) {
                            cameraDevice = camera;
                            if (imageReader == null || camHandler == null) {
                                openError.set("Camera surface closed unexpectedly.");
                                openLatch.countDown();
                                return;
                            }
                            try {
                                camera.createCaptureSession(
                                        Collections.singletonList(imageReader.getSurface()),
                                        new CameraCaptureSession.StateCallback() {
                                            @Override
                                            public void onConfigured(@NonNull CameraCaptureSession session) {
                                                if (!cameraStreaming || gen != camGeneration.get()) {
                                                    try {
                                                        session.close();
                                                    } catch (Exception ignored) {
                                                    }
                                                    openLatch.countDown();
                                                    return;
                                                }
                                                synchronized (camLock) {
                                                    captureSession = session;
                                                }
                                                openLatch.countDown();
                                                scheduleCameraCaptureLoop(gen);
                                            }

                                            @Override
                                            public void onConfigureFailed(@NonNull CameraCaptureSession session) {
                                                openError.set("Camera capture session configuration failed.");
                                                openLatch.countDown();
                                            }
                                        },
                                        camHandler
                                );
                            } catch (Exception e) {
                                openError.set("Camera session failed: " + safeMsg(e));
                                openLatch.countDown();
                            }
                        }
                    }

                    @Override
                    public void onDisconnected(@NonNull CameraDevice camera) {
                        try {
                            camera.close();
                        } catch (Exception ignored) {
                        }
                        if (gen == camGeneration.get()) {
                            openError.set("Camera disconnected.");
                            openLatch.countDown();
                            stopCameraStream(true);
                        }
                    }

                    @Override
                    public void onError(@NonNull CameraDevice camera, int error) {
                        try {
                            camera.close();
                        } catch (Exception ignored) {
                        }
                        if (gen == camGeneration.get()) {
                            openError.set("Camera error code " + error + ".");
                            openLatch.countDown();
                            stopCameraStream(true);
                        }
                    }
                }, camHandler);
            } catch (SecurityException se) {
                openError.set("Camera permission missing on target device.");
                openLatch.countDown();
            } catch (Exception e) {
                openError.set("Failed opening camera: " + safeMsg(e));
                openLatch.countDown();
            }
        }

        try {
            if (!openLatch.await(6L, TimeUnit.SECONDS)) {
                stopCameraStream(false);
                return "Timed out opening target camera.";
            }
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
            stopCameraStream(false);
            return "Interrupted while opening target camera.";
        }

        String err = openError.get();
        if (err != null || !cameraStreaming) {
            stopCameraStream(false);
            return err != null ? err : "Camera failed to start.";
        }
        notifyStreamState();
        return null;
    }

    private void scheduleCameraCaptureLoop(int gen) {
        Handler h;
        synchronized (camLock) {
            h = camHandler;
        }
        if (h == null || !cameraStreaming || gen != camGeneration.get()) return;
        Runnable tick = new Runnable() {
            @Override
            public void run() {
                if (!cameraStreaming || gen != camGeneration.get()) return;
                try {
                    CameraDevice dev;
                    CameraCaptureSession sess;
                    ImageReader reader;
                    Handler ch;
                    synchronized (camLock) {
                        dev = cameraDevice;
                        sess = captureSession;
                        reader = imageReader;
                        ch = camHandler;
                    }
                    if (dev != null && sess != null && reader != null && ch != null) {
                        CaptureRequest.Builder req = dev.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                        req.addTarget(reader.getSurface());
                        req.set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO);
                        req.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                        req.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                        req.set(CaptureRequest.JPEG_QUALITY, (byte) CAMERA_JPEG_QUALITY);
                        req.set(CaptureRequest.JPEG_ORIENTATION, camSensorOrientation);
                        sess.capture(req.build(), null, ch);
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Camera capture tick failed: " + e.getMessage());
                }
                Handler nextH;
                synchronized (camLock) {
                    nextH = camHandler;
                }
                if (nextH != null && cameraStreaming && gen == camGeneration.get()) {
                    nextH.postDelayed(this, CAMERA_FRAME_INTERVAL_MS);
                }
            }
        };
        h.postDelayed(tick, 250L);
    }

    private void uploadCameraFrame(int gen, byte[] jpegBytes) {
        if (!cameraStreaming || gen != camGeneration.get()) return;
        String relay = camRelayUrl;
        String devId = camDeviceId;
        String cmdId = camCommandId;
        String sKey = camStreamKey;
        if (relay.isEmpty() || devId.isEmpty() || cmdId.isEmpty() || sKey.isEmpty()) return;
        byte[] finalJpeg = compressTo480pJpeg(jpegBytes);
        if (finalJpeg == null || finalJpeg.length == 0 || !cameraStreaming || gen != camGeneration.get()) return;
        try {
            JSONObject body = new JSONObject();
            body.put("deviceId", devId);
            body.put("lens", activeCameraLens);
            body.put("jpegBase64", Base64.encodeToString(finalJpeg, Base64.NO_WRAP));
            body.put("timestamp", System.currentTimeMillis());
            httpPostJsonWithHeaders(relay + "/relay/stream/frame", body.toString(), cmdId, sKey, 6000);
        } catch (Exception e) {
            Log.w(TAG, "Camera frame upload error: " + e.getMessage());
        }
    }

    private static byte[] compressTo480pJpeg(byte[] rawJpeg) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(rawJpeg, 0, rawJpeg.length, bounds);
            int w = bounds.outWidth;
            int h = bounds.outHeight;
            if (w <= 0 || h <= 0) return rawJpeg;

            int longEdge = Math.max(w, h);
            int shortEdge = Math.min(w, h);
            if (longEdge <= CAMERA_MAX_LONG_EDGE && shortEdge <= CAMERA_MAX_SHORT_EDGE && rawJpeg.length <= 90_000) {
                return rawJpeg;
            }

            BitmapFactory.Options opts = new BitmapFactory.Options();
            int sample = 1;
            while ((w / (sample * 2)) >= CAMERA_MAX_SHORT_EDGE && (h / (sample * 2)) >= CAMERA_MAX_SHORT_EDGE) {
                sample *= 2;
            }
            opts.inSampleSize = sample;
            Bitmap bmp = BitmapFactory.decodeByteArray(rawJpeg, 0, rawJpeg.length, opts);
            if (bmp == null) return rawJpeg;

            int bw = bmp.getWidth();
            int bh = bmp.getHeight();
            float scale = 1f;
            if (bw >= bh) {
                scale = Math.min((float) CAMERA_MAX_LONG_EDGE / bw, (float) CAMERA_MAX_SHORT_EDGE / bh);
            } else {
                scale = Math.min((float) CAMERA_MAX_SHORT_EDGE / bw, (float) CAMERA_MAX_LONG_EDGE / bh);
            }
            Bitmap outBmp = bmp;
            if (scale < 0.99f) {
                int tw = Math.max(1, Math.round(bw * scale));
                int th = Math.max(1, Math.round(bh * scale));
                outBmp = Bitmap.createScaledBitmap(bmp, tw, th, true);
                if (outBmp != bmp) bmp.recycle();
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            outBmp.compress(Bitmap.CompressFormat.JPEG, CAMERA_JPEG_QUALITY, baos);
            outBmp.recycle();
            return baos.toByteArray();
        } catch (Throwable t) {
            Log.w(TAG, "JPEG resize failed: " + t.getMessage());
            return rawJpeg;
        }
    }

    private static Size pickCamera480pSize(Size[] sizes) {
        Size best = null;
        int bestDiff = Integer.MAX_VALUE;
        int targetArea = CAMERA_MAX_LONG_EDGE * CAMERA_MAX_SHORT_EDGE;
        for (Size s : sizes) {
            int maxE = Math.max(s.getWidth(), s.getHeight());
            int minE = Math.min(s.getWidth(), s.getHeight());
            if (minE >= 320 && maxE <= 960) {
                int diff = Math.abs((s.getWidth() * s.getHeight()) - targetArea);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    best = s;
                }
            }
        }
        if (best != null) return best;
        for (Size s : sizes) {
            int area = s.getWidth() * s.getHeight();
            int diff = Math.abs(area - targetArea);
            if (diff < bestDiff) {
                bestDiff = diff;
                best = s;
            }
        }
        return best != null ? best : new Size(CAMERA_MAX_LONG_EDGE, CAMERA_MAX_SHORT_EDGE);
    }

    public void stopCameraStream(boolean clearRelay) {
        final String oldRelay;
        final String oldDev;
        final String oldCmd;
        final String oldKey;
        final boolean wasActive;
        synchronized (camLock) {
            wasActive = cameraStreaming || cameraDevice != null || captureSession != null || imageReader != null;
            cameraStreaming = false;
            camGeneration.incrementAndGet();
            oldRelay = camRelayUrl;
            oldDev = camDeviceId;
            oldCmd = camCommandId;
            oldKey = camStreamKey;
            camRelayUrl = "";
            camDeviceId = "";
            camCommandId = "";
            camStreamKey = "";
            cameraControllerName = "";

            if (captureSession != null) {
                try {
                    captureSession.stopRepeating();
                } catch (Exception ignored) {
                }
                try {
                    captureSession.close();
                } catch (Exception ignored) {
                }
                captureSession = null;
            }
            if (cameraDevice != null) {
                try {
                    cameraDevice.close();
                } catch (Exception ignored) {
                }
                cameraDevice = null;
            }
            if (imageReader != null) {
                try {
                    imageReader.close();
                } catch (Exception ignored) {
                }
                imageReader = null;
            }
            if (camHandler != null) {
                camHandler.removeCallbacksAndMessages(null);
                camHandler = null;
            }
            if (camThread != null) {
                camThread.quitSafely();
                camThread = null;
            }
        }
        frameUploadInFlight.set(false);
        if (clearRelay && !oldRelay.isEmpty() && !oldDev.isEmpty() && !oldCmd.isEmpty() && !oldKey.isEmpty()) {
            sendAsyncDelete(oldRelay + "/relay/stream/frame/" + encodePath(oldDev), oldCmd, oldKey);
        }
        if (wasActive) {
            updateForegroundState(false, micStreaming);
            notifyStreamState();
        }
    }

    // ---------------------------------------------------- audio intercom stream

    private String startMicStream(
            String relayUrl,
            String deviceId,
            String commandId,
            String streamKey,
            String controllerName
    ) {
        stopMicStream(false);
        if (relayUrl.isEmpty() || deviceId.isEmpty() || streamKey.isEmpty()) {
            return "Remote relay configuration incomplete for audio intercom.";
        }
        int minBuf = AudioRecord.getMinBufferSize(
                AUDIO_SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
        );
        if (minBuf <= 0) return "AudioRecord buffer unavailable on this device.";

        int bufSize = Math.max(minBuf * 2, AUDIO_SAMPLE_RATE * 2); // >= 1s buffer
        AudioRecord rec = null;
        int[] sources = new int[]{
                MediaRecorder.AudioSource.MIC,
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                MediaRecorder.AudioSource.VOICE_RECOGNITION
        };
        for (int src : sources) {
            try {
                AudioRecord candidate = new AudioRecord(
                        src,
                        AUDIO_SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufSize
                );
                if (candidate.getState() == AudioRecord.STATE_INITIALIZED) {
                    rec = candidate;
                    break;
                }
                candidate.release();
            } catch (SecurityException se) {
                return "Microphone permission missing on target device.";
            } catch (Exception ignored) {
            }
        }
        if (rec == null) {
            return "Microphone busy or failed to initialize.";
        }

        final int gen = micGeneration.incrementAndGet();
        micRelayUrl = relayUrl;
        micDeviceId = deviceId;
        micCommandId = commandId;
        micStreamKey = streamKey;
        micControllerName = controllerName == null || controllerName.isEmpty() ? "Paired device" : controllerName;
        micStreaming = true;

        if (!updateForegroundState(cameraStreaming, true)) {
            micStreaming = false;
            micControllerName = "";
            try {
                rec.release();
            } catch (Exception ignored) {
            }
            return "Android blocked Audio Intercom foreground service — open Jarvis app on target phone and retry.";
        }

        try {
            rec.startRecording();
        } catch (Exception e) {
            micStreaming = false;
            micControllerName = "";
            try {
                rec.release();
            } catch (Exception ignored) {
            }
            updateForegroundState(cameraStreaming, false);
            return "Failed starting microphone recording: " + safeMsg(e);
        }

        final AudioRecord activeRec = rec;
        synchronized (micLock) {
            audioRecord = activeRec;
            micThread = new Thread(() -> runMicCaptureLoop(gen, activeRec), "RemoteMicThread");
            micThread.start();
        }
        notifyStreamState();
        return null;
    }

    private void runMicCaptureLoop(int gen, AudioRecord rec) {
        byte[] chunk = new byte[3200]; // 100ms at 16kHz 16-bit mono
        ByteArrayOutputStream segBuf = new ByteArrayOutputStream(AUDIO_SEGMENT_BYTES + 4096);
        try {
            while (micStreaming && running && gen == micGeneration.get()) {
                int read = rec.read(chunk, 0, chunk.length);
                if (read > 0) {
                    segBuf.write(chunk, 0, read);
                    if (segBuf.size() >= AUDIO_SEGMENT_BYTES) {
                        byte[] pcm = segBuf.toByteArray();
                        segBuf.reset();
                        if (micStreaming && gen == micGeneration.get() && audioUploadInFlight.compareAndSet(false, true)) {
                            ExecutorService exec = streamUploadExecutor;
                            if (exec != null && !exec.isShutdown()) {
                                exec.execute(() -> {
                                    try {
                                        uploadAudioSegment(gen, pcm);
                                    } finally {
                                        audioUploadInFlight.set(false);
                                    }
                                });
                            } else {
                                audioUploadInFlight.set(false);
                            }
                        }
                    }
                } else if (read < 0) {
                    Log.w(TAG, "AudioRecord read error: " + read);
                    break;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Mic loop stopped: " + e.getMessage());
        } finally {
            if (gen == micGeneration.get() && micStreaming) {
                stopMicStream(true);
            }
        }
    }

    private void uploadAudioSegment(int gen, byte[] pcmBytes) {
        if (!micStreaming || gen != micGeneration.get()) return;
        String relay = micRelayUrl;
        String devId = micDeviceId;
        String cmdId = micCommandId;
        String sKey = micStreamKey;
        if (relay.isEmpty() || devId.isEmpty() || cmdId.isEmpty() || sKey.isEmpty()) return;
        try {
            byte[] wav = wrapPcm16AsWav(pcmBytes, AUDIO_SAMPLE_RATE, 1);
            int durationMs = Math.max(100, (int) Math.round((pcmBytes.length / 2.0 / AUDIO_SAMPLE_RATE) * 1000.0));
            JSONObject body = new JSONObject();
            body.put("deviceId", devId);
            body.put("audioBase64", Base64.encodeToString(wav, Base64.NO_WRAP));
            body.put("mimeType", "audio/wav");
            body.put("durationMs", durationMs);
            body.put("timestamp", System.currentTimeMillis());
            httpPostJsonWithHeaders(relay + "/relay/stream/audio", body.toString(), cmdId, sKey, 8000);
        } catch (Exception e) {
            Log.w(TAG, "Audio segment upload error: " + e.getMessage());
        }
    }

    private static byte[] wrapPcm16AsWav(byte[] pcmData, int sampleRate, int channels) {
        int byteRate = sampleRate * channels * 2;
        int blockAlign = channels * 2;
        int dataLen = pcmData.length;
        int totalLen = 36 + dataLen;
        byte[] out = new byte[44 + dataLen];
        // RIFF header
        out[0] = 'R'; out[1] = 'I'; out[2] = 'F'; out[3] = 'F';
        writeLeInt(out, 4, totalLen);
        out[8] = 'W'; out[9] = 'A'; out[10] = 'V'; out[11] = 'E';
        // fmt chunk
        out[12] = 'f'; out[13] = 'm'; out[14] = 't'; out[15] = ' ';
        writeLeInt(out, 16, 16); // PCM chunk size
        writeLeShort(out, 20, (short) 1); // PCM format
        writeLeShort(out, 22, (short) channels);
        writeLeInt(out, 24, sampleRate);
        writeLeInt(out, 28, byteRate);
        writeLeShort(out, 32, (short) blockAlign);
        writeLeShort(out, 34, (short) 16); // bits per sample
        // data chunk
        out[36] = 'd'; out[37] = 'a'; out[38] = 't'; out[39] = 'a';
        writeLeInt(out, 40, dataLen);
        System.arraycopy(pcmData, 0, out, 44, dataLen);
        return out;
    }

    private static void writeLeInt(byte[] buf, int offset, int v) {
        buf[offset] = (byte) (v & 0xff);
        buf[offset + 1] = (byte) ((v >>> 8) & 0xff);
        buf[offset + 2] = (byte) ((v >>> 16) & 0xff);
        buf[offset + 3] = (byte) ((v >>> 24) & 0xff);
    }

    private static void writeLeShort(byte[] buf, int offset, short v) {
        buf[offset] = (byte) (v & 0xff);
        buf[offset + 1] = (byte) ((v >>> 8) & 0xff);
    }

    public void stopMicStream(boolean clearRelay) {
        final String oldRelay;
        final String oldDev;
        final String oldCmd;
        final String oldKey;
        final boolean wasActive;
        final AudioRecord recToRelease;
        final Thread threadToJoin;
        synchronized (micLock) {
            wasActive = micStreaming || audioRecord != null || micThread != null;
            micStreaming = false;
            micGeneration.incrementAndGet();
            oldRelay = micRelayUrl;
            oldDev = micDeviceId;
            oldCmd = micCommandId;
            oldKey = micStreamKey;
            micRelayUrl = "";
            micDeviceId = "";
            micCommandId = "";
            micStreamKey = "";
            micControllerName = "";
            recToRelease = audioRecord;
            audioRecord = null;
            threadToJoin = micThread;
            micThread = null;
        }
        if (recToRelease != null) {
            try {
                recToRelease.stop();
            } catch (Exception ignored) {
            }
            try {
                recToRelease.release();
            } catch (Exception ignored) {
            }
        }
        if (threadToJoin != null) {
            threadToJoin.interrupt();
        }
        audioUploadInFlight.set(false);
        if (clearRelay && !oldRelay.isEmpty() && !oldDev.isEmpty() && !oldCmd.isEmpty() && !oldKey.isEmpty()) {
            sendAsyncDelete(oldRelay + "/relay/stream/audio/" + encodePath(oldDev), oldCmd, oldKey);
        }
        if (wasActive) {
            updateForegroundState(cameraStreaming, false);
            notifyStreamState();
        }
    }

    public void stopAllStreams(boolean clearRelay) {
        stopCameraStream(clearRelay);
        stopMicStream(clearRelay);
        updateForegroundState(false, false);
        notifyStreamState();
    }

    private void sendAsyncDelete(String urlStr, String cmdId, String streamKey) {
        ExecutorService exec = streamUploadExecutor;
        if (exec == null || exec.isShutdown()) return;
        exec.execute(() -> {
            try {
                httpDeleteWithHeaders(urlStr, cmdId, streamKey, 5000);
            } catch (Exception ignored) {
            }
        });
    }

    private void notifyStreamState() {
        StreamStateListener listener = streamStateListener;
        if (listener == null) return;
        try {
            JSONObject ev = new JSONObject();
            ev.put("cameraStreaming", cameraStreaming);
            ev.put("micStreaming", micStreaming);
            ev.put("cameraLens", activeCameraLens);
            ev.put("cameraController", cameraControllerName);
            ev.put("micController", micControllerName);
            mainHandler.post(() -> listener.onStreamStateChanged(ev));
        } catch (Exception ignored) {
        }
    }

    private boolean updateForegroundState(boolean camActive, boolean micActive) {
        synchronized (streamLock) {
            String devName = prefs(this).getString("device_name", "Jarvis Phone");
            Notification notif = buildCurrentNotification(devName);
            boolean ok = startForegroundWithTypes(notif, camActive, micActive);
            try {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(NOTIF_ID, notif);
            } catch (Exception ignored) {
            }
            return ok;
        }
    }

    private boolean startForegroundWithTypes(Notification notif, boolean camActive, boolean micActive) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE;
                if (camActive) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
                if (micActive) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                startForeground(NOTIF_ID, notif, types);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && (camActive || micActive)) {
                int types = 0;
                if (camActive) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
                if (micActive) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                startForeground(NOTIF_ID, notif, types);
            } else {
                startForeground(NOTIF_ID, notif);
            }
            return true;
        } catch (SecurityException | IllegalStateException e) {
            Log.w(TAG, "startForegroundWithTypes failed (cam=" + camActive + ", mic=" + micActive + "): " + e.getMessage());
            return false;
        }
    }

    private static String trimField(String value, int maxLen) {
        if (value == null) return "";
        String clean = value.trim();
        return clean.length() > maxLen ? clean.substring(0, maxLen) : clean;
    }

    public static JSONArray readActivityLog(Context ctx) {
        synchronized (ACTIVITY_LOG_LOCK) {
            String raw = prefs(ctx).getString(ACTIVITY_LOG_KEY, "[]");
            try {
                return new JSONArray(raw);
            } catch (Exception e) {
                return new JSONArray();
            }
        }
    }

    public static void clearActivityLog(Context ctx) {
        JSONArray empty = new JSONArray();
        synchronized (ACTIVITY_LOG_LOCK) {
            prefs(ctx).edit().remove(ACTIVITY_LOG_KEY).apply();
        }
        ActivityLogListener listener = activityLogListener;
        if (listener != null) {
            new Handler(Looper.getMainLooper()).post(() -> listener.onActivityLogUpdated(empty));
        }
    }

    private void recordActivity(String commandId, String controllerName, String summary, String outcome) {
        JSONArray snapshot;
        synchronized (ACTIVITY_LOG_LOCK) {
            JSONArray existing = readActivityLog(this);
            JSONArray next = new JSONArray();
            try {
                JSONObject entry = new JSONObject();
                entry.put("id", trimField(commandId, 80));
                entry.put("timestamp", System.currentTimeMillis());
                entry.put("controllerName", trimField(controllerName, 80));
                entry.put("summary", trimField(summary, 160));
                entry.put("outcome", trimField(outcome, 24));
                next.put(entry);
            } catch (Exception ignored) {
            }
            for (int i = 0; i < existing.length() && next.length() < MAX_ACTIVITY_LOG; i++) {
                JSONObject item = existing.optJSONObject(i);
                if (item != null) next.put(item);
            }
            prefs(this).edit().putString(ACTIVITY_LOG_KEY, next.toString()).apply();
            snapshot = next;
        }
        emitActivityLog(snapshot);
    }

    private void updateActivityOutcome(String commandId, String outcome) {
        if (commandId == null || commandId.trim().isEmpty()) return;
        JSONArray snapshot = null;
        synchronized (ACTIVITY_LOG_LOCK) {
            JSONArray existing = readActivityLog(this);
            for (int i = 0; i < existing.length(); i++) {
                JSONObject item = existing.optJSONObject(i);
                if (item != null && commandId.equals(item.optString("id", ""))) {
                    try {
                        item.put("outcome", trimField(outcome, 24));
                        prefs(this).edit().putString(ACTIVITY_LOG_KEY, existing.toString()).apply();
                        snapshot = existing;
                    } catch (Exception ignored) {
                    }
                    break;
                }
            }
        }
        if (snapshot != null) emitActivityLog(snapshot);
    }

    private void emitActivityLog(JSONArray snapshot) {
        ActivityLogListener listener = activityLogListener;
        if (listener == null || snapshot == null) return;
        final String serialized = snapshot.toString();
        mainHandler.post(() -> {
            ActivityLogListener current = activityLogListener;
            if (current == null) return;
            try {
                current.onActivityLogUpdated(new JSONArray(serialized));
            } catch (Exception ignored) {
            }
        });
    }

    private int countActiveGroupedAlerts(NotificationManager nm) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null) {
            try {
                int count = 0;
                for (StatusBarNotification sbn : nm.getActiveNotifications()) {
                    if (sbn.getId() != ALERT_SUMMARY_NOTIF_ID
                            && ALERT_GROUP_KEY.equals(sbn.getNotification().getGroup())) {
                        count++;
                    }
                }
                if (count > 0) return count;
            } catch (Exception ignored) {
            }
        }
        return Math.max(1, Math.min(alertSeq, 5));
    }

    private void notifyRemoteExecution(
            String commandId,
            String controllerName,
            boolean shot,
            boolean loc,
            boolean task,
            String cameraAction,
            String micAction
    ) {
        StringBuilder what = new StringBuilder();
        if (shot) what.append("screenshot");
        if (loc) {
            if (what.length() > 0) what.append(", ");
            what.append("location");
        }
        if (cameraAction != null && !cameraAction.isEmpty()) {
            if (what.length() > 0) what.append(", ");
            what.append("off".equals(cameraAction) ? "camera off" : "live camera (" + cameraAction + ")");
        }
        if (micAction != null && !micAction.isEmpty()) {
            if (what.length() > 0) what.append(", ");
            what.append("off".equals(micAction) ? "mic off" : "audio intercom");
        }
        if (task) {
            if (what.length() > 0) what.append(", ");
            what.append("task");
        }
        final String summary = what.length() > 0 ? what.toString() : "command";
        final String safeController = (controllerName == null || controllerName.trim().isEmpty())
                ? "Paired device"
                : controllerName.trim();
        final String msg = "Remote request from " + safeController + ": " + summary;
        recordActivity(commandId, safeController, summary, "received");
        mainHandler.post(() -> {
            try {
                Toast.makeText(getApplicationContext(), msg, Toast.LENGTH_LONG).show();
            } catch (Exception ignored) {
            }
            try {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    Intent openIntent = new Intent(this, MainActivity.class);
                    PendingIntent openPi = PendingIntent.getActivity(
                            this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
                    int childId = ALERT_NOTIF_BASE + (alertSeq++ % 5);
                    Notification n = new NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                            .setSmallIcon(android.R.drawable.ic_dialog_info)
                            .setContentTitle("Jarvis Remote Bridge")
                            .setContentText(msg)
                            .setContentIntent(openPi)
                            .setGroup(ALERT_GROUP_KEY)
                            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
                            .setAutoCancel(true)
                            .build();
                    nm.notify(childId, n);

                    int activeCount = countActiveGroupedAlerts(nm);
                    NotificationCompat.InboxStyle inbox = new NotificationCompat.InboxStyle();
                    JSONArray logEntries = readActivityLog(this);
                    int maxLines = Math.min(logEntries.length(), 5);
                    for (int i = 0; i < maxLines; i++) {
                        JSONObject item = logEntries.optJSONObject(i);
                        if (item == null) continue;
                        String who = item.optString("controllerName", "Paired device");
                        String whatItem = item.optString("summary", "command");
                        inbox.addLine(who + ": " + whatItem);
                    }
                    String summaryTitle = "Jarvis Remote Bridge";
                    String summaryText = activeCount + " remote request" + (activeCount == 1 ? "" : "s") + " — latest: " + summary;
                    inbox.setBigContentTitle(summaryTitle);
                    inbox.setSummaryText(logEntries.length() + " logged in app");
                    Notification groupSummary = new NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                            .setSmallIcon(android.R.drawable.ic_dialog_info)
                            .setContentTitle(summaryTitle)
                            .setContentText(summaryText)
                            .setStyle(inbox)
                            .setNumber(activeCount)
                            .setContentIntent(openPi)
                            .setGroup(ALERT_GROUP_KEY)
                            .setGroupSummary(true)
                            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
                            .setOnlyAlertOnce(true)
                            .setAutoCancel(true)
                            .build();
                    nm.notify(ALERT_SUMMARY_NOTIF_ID, groupSummary);
                }
            } catch (Exception ignored) {
            }
        });
    }

    private Notification buildCurrentNotification(String deviceName) {
        boolean cam = cameraStreaming;
        boolean mic = micStreaming;
        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent openPi = PendingIntent.getActivity(
                this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        if (!cam && !mic) {
            Intent stopIntent = new Intent(this, RemoteBridgeService.class).setAction(ACTION_STOP);
            PendingIntent stopPi = PendingIntent.getService(
                    this, 1, stopIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            return new NotificationCompat.Builder(this, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_menu_share)
                    .setContentTitle("Remote Bridge active (" + deviceName + ")")
                    .setContentText("Paired device requests enabled — tap Stop to turn off.")
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setContentIntent(openPi)
                    .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPi)
                    .build();
        }

        String title;
        String body;
        if (cam && mic) {
            title = "Live Camera Active · Audio Intercom Active";
            String who = !cameraControllerName.isEmpty() ? cameraControllerName : micControllerName;
            body = "Sharing " + activeCameraLens + " camera & live audio with " + who + " — tap Stop to end.";
        } else if (cam) {
            title = "Live Camera Active";
            body = "Sharing " + activeCameraLens + " camera with " + cameraControllerName + " — tap Stop to end.";
        } else {
            title = "Audio Intercom Active";
            body = "Sharing live audio with " + micControllerName + " — tap Stop to end.";
        }

        Intent stopStreamIntent = new Intent(this, RemoteBridgeService.class).setAction(ACTION_STOP_STREAM);
        PendingIntent stopStreamPi = PendingIntent.getService(
                this, 2, stopStreamIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stopBridgeIntent = new Intent(this, RemoteBridgeService.class).setAction(ACTION_STOP);
        PendingIntent stopBridgePi = PendingIntent.getService(
                this, 1, stopBridgeIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        return new NotificationCompat.Builder(this, STREAM_CHANNEL_ID)
                .setSmallIcon(cam ? android.R.drawable.ic_menu_camera : android.R.drawable.ic_btn_speak_now)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(openPi)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopStreamPi)
                .addAction(android.R.drawable.ic_lock_power_off, "Turn Off Bridge", stopBridgePi)
                .build();
    }

    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel main = new NotificationChannel(CHANNEL_ID, "Remote Paired-Device Bridge", NotificationManager.IMPORTANCE_LOW);
        main.setDescription("Shown while paired-device remote requests are turned on.");
        nm.createNotificationChannel(main);
        NotificationChannel stream = new NotificationChannel(STREAM_CHANNEL_ID, "Live Camera & Audio Intercom", NotificationManager.IMPORTANCE_HIGH);
        stream.setDescription("Shown unmistakably whenever your camera or microphone is being shared with a paired device.");
        stream.setSound(null, null);
        nm.createNotificationChannel(stream);
        NotificationChannel alerts = new NotificationChannel(ALERT_CHANNEL_ID, "Remote Bridge Alerts", NotificationManager.IMPORTANCE_DEFAULT);
        alerts.setDescription("Alerts whenever a paired device runs a remote command.");
        nm.createNotificationChannel(alerts);
    }

    public static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a == null || b == null || a.length() != b.length()) return false;
        int diff = 0;
        for (int i = 0; i < a.length(); i++) {
            diff |= a.charAt(i) ^ b.charAt(i);
        }
        return diff == 0;
    }

    private static String encodePath(String segment) {
        try {
            return URLEncoder.encode(segment, "UTF-8");
        } catch (Exception e) {
            return segment;
        }
    }

    private static String safeMsg(Throwable t) {
        String m = t.getMessage();
        return (m == null || m.trim().isEmpty()) ? t.getClass().getSimpleName() : m.trim();
    }

    private static String httpGet(String urlStr, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return null;
            return readStream(conn.getInputStream());
        } finally {
            conn.disconnect();
        }
    }

    private static void httpPostJson(String urlStr, String jsonBody, int timeoutMs) throws Exception {
        httpPostJsonWithHeaders(urlStr, jsonBody, null, null, timeoutMs);
    }

    private static void httpPostJsonWithHeaders(String urlStr, String jsonBody, String commandId, String streamKey, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json");
        if (commandId != null && !commandId.isEmpty()) conn.setRequestProperty("X-Command-Id", commandId);
        if (streamKey != null && !streamKey.isEmpty()) conn.setRequestProperty("X-Stream-Key", streamKey);
        try {
            byte[] bytes = jsonBody.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            conn.getResponseCode();
        } finally {
            conn.disconnect();
        }
    }

    private static void httpDeleteWithHeaders(String urlStr, String commandId, String streamKey, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("DELETE");
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        if (commandId != null && !commandId.isEmpty()) conn.setRequestProperty("X-Command-Id", commandId);
        if (streamKey != null && !streamKey.isEmpty()) conn.setRequestProperty("X-Stream-Key", streamKey);
        try {
            conn.getResponseCode();
        } finally {
            conn.disconnect();
        }
    }

    private static String readStream(InputStream is) throws Exception {
        if (is == null) return "";
        try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            return sb.toString();
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        stopCameraStream(false);
        stopMicStream(false);
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
            }
            networkCallback = null;
        }
        if (instance == this) instance = null;
        if (scheduler != null) scheduler.shutdownNow();
        if (worker != null) worker.shutdownNow();
        if (streamUploadExecutor != null) streamUploadExecutor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

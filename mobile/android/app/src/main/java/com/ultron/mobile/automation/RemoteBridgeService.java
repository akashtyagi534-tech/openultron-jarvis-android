package com.ultron.mobile.automation;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import android.widget.Toast;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.ultron.mobile.MainActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Persistent Foreground Service for the opt-in Paired-Device Remote Command Bridge.
 *
 * Security & transparency rules:
 *  - OFF by default; starts only after the device owner configures a passcode
 *    (stored locally as a salted SHA-256 hash — never plaintext or hardcoded)
 *    and turns the bridge ON in Settings.
 *  - Always displays a persistent visible notification with a Stop button.
 *  - Per-capability switches (`allow_screenshot`, `allow_location`, `allow_tasks`)
 *    default to false and are checked independently on every incoming request.
 *  - Verifies SHA-256 command signature + 5-minute timestamp window + unseen nonce
 *    (replay protection) before executing any action, and shows a visible Toast
 *    plus alert notification whenever a remote request executes.
 */
public class RemoteBridgeService extends Service {

    private static final String TAG = "RemoteBridgeService";
    public static final String PREFS_NAME = "ultron_remote_bridge";
    public static final String ACTION_STOP = "com.ultron.mobile.ACTION_STOP_REMOTE_BRIDGE";
    private static final String CHANNEL_ID = "ultron_remote_bridge";
    private static final String ALERT_CHANNEL_ID = "ultron_remote_bridge_alerts";
    private static final int NOTIF_ID = 4401;
    private static final int ALERT_NOTIF_BASE = 4500;
    private static final long POLL_INTERVAL_SEC = 5L;
    private static final long MAX_CLOCK_SKEW_MS = 5 * 60_000L;
    private static final int MAX_NONCES = 200;

    private static volatile boolean running = false;
    private static volatile RemoteBridgeService instance = null;
    private static volatile RemoteTaskListener taskListener = null;

    public interface RemoteTaskListener {
        void onRemoteTask(JSONObject payload);
    }

    public static void setTaskListener(RemoteTaskListener listener) {
        taskListener = listener;
    }

    public static boolean isRunning() {
        return running;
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
    private ScheduledExecutorService scheduler;
    private ExecutorService worker;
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
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            prefs(this).edit().putBoolean("enabled", false).apply();
            stopSelf();
            return START_NOT_STICKY;
        }

        SharedPreferences sp = prefs(this);
        boolean enabled = sp.getBoolean("enabled", false);
        String passcodeHash = sp.getString("passcode_hash", "").trim();
        if (!enabled || passcodeHash.isEmpty()) {
            Log.i(TAG, "RemoteBridgeService refused to start: disabled or passcode not set.");
            stopSelf();
            return START_NOT_STICKY;
        }

        startForeground(NOTIF_ID, buildPersistentNotification(sp.getString("device_name", "Jarvis Phone")));
        running = true;
        schedulePolling();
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

        String url = relayUrl + "/relay/commands/poll?deviceId=" + URLEncoder.encode(deviceId, "UTF-8");
        String body = httpGet(url, 8000);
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
        String remoteTask = cmd.optString("remoteTask", "").trim();

        boolean allowShot = sp.getBoolean("allow_screenshot", false);
        boolean allowLoc = sp.getBoolean("allow_location", false);
        boolean allowTasks = sp.getBoolean("allow_tasks", false);

        notifyRemoteExecution(controllerName, wantScreenshot, wantLocation, !remoteTask.isEmpty());

        JSONObject result = new JSONObject();
        StringBuilder status = new StringBuilder();
        boolean ok = true;

        try {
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

            httpPostJson(relayUrl + "/relay/commands/" + URLEncoder.encode(commandId, "UTF-8") + "/result", result.toString(), 15_000);
        } catch (Exception e) {
            Log.w(TAG, "Failed handling remote command: " + e.getMessage());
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

    private void notifyRemoteExecution(String controllerName, boolean shot, boolean loc, boolean task) {
        StringBuilder what = new StringBuilder();
        if (shot) what.append("screenshot");
        if (loc) {
            if (what.length() > 0) what.append(", ");
            what.append("location");
        }
        if (task) {
            if (what.length() > 0) what.append(", ");
            what.append("task");
        }
        final String msg = "Remote request from " + controllerName + ": " + (what.length() > 0 ? what : "command");
        mainHandler.post(() -> {
            try {
                Toast.makeText(getApplicationContext(), msg, Toast.LENGTH_LONG).show();
            } catch (Exception ignored) {
            }
            try {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    Notification n = new NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
                            .setSmallIcon(android.R.drawable.ic_dialog_info)
                            .setContentTitle("Jarvis Remote Bridge")
                            .setContentText(msg)
                            .setAutoCancel(true)
                            .build();
                    nm.notify(ALERT_NOTIF_BASE + (alertSeq++ % 5), n);
                }
            } catch (Exception ignored) {
            }
        });
    }

    private Notification buildPersistentNotification(String deviceName) {
        Intent openIntent = new Intent(this, MainActivity.class);
        PendingIntent openPi = PendingIntent.getActivity(
                this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stopIntent = new Intent(this, RemoteBridgeService.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(
                this, 1, stopIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_menu_share)
                .setContentTitle("Remote Bridge active (" + deviceName + ")")
                .setContentText("Paired device requests enabled — tap Stop to turn off.")
                .setOngoing(true)
                .setContentIntent(openPi)
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopPi)
                .build();
    }

    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel main = new NotificationChannel(CHANNEL_ID, "Remote Paired-Device Bridge", NotificationManager.IMPORTANCE_LOW);
        main.setDescription("Shown while paired-device remote requests are turned on.");
        nm.createNotificationChannel(main);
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
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(timeoutMs);
        conn.setReadTimeout(timeoutMs);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json");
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
        if (instance == this) instance = null;
        if (scheduler != null) scheduler.shutdownNow();
        if (worker != null) worker.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

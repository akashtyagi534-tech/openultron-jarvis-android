package com.ultron.mobile.automation;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Module C (Part 1): Opt-in Notification Debounce / Batching Queue.
 *
 * Adapted cleanly from mobilerun-portal's NotificationDebounceBuffer. Batches
 * rapid bursts from the same app + sender (5s debounce, 30s hard cap) into a
 * bounded FIFO queue without changing UltronNotificationListener.recent().
 * Default OFF (strictly user opt-in).
 */
public final class NotificationDebounceQueue {

    private static final long DEBOUNCE_MS = 5_000L;
    private static final long HARD_CAP_MS = 30_000L;
    private static final int MAX_BATCHES = 50;

    private static final class PendingBucket {
        final String pkg;
        final String sender;
        final long firstTs;
        final List<JSONObject> messages = new ArrayList<>();

        PendingBucket(String pkg, String sender, long firstTs) {
            this.pkg = pkg;
            this.sender = sender;
            this.firstTs = firstTs;
        }
    }

    private static final Object LOCK = new Object();
    private static final Map<String, PendingBucket> PENDING = new HashMap<>();
    private static final Map<String, ScheduledFuture<?>> DEBOUNCE_TIMERS = new HashMap<>();
    private static final Map<String, ScheduledFuture<?>> HARD_CAP_TIMERS = new HashMap<>();
    private static final ArrayDeque<JSONObject> QUEUED_BATCHES = new ArrayDeque<>();
    private static final ScheduledExecutorService EXEC = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "jarvis-notif-debounce");
        t.setDaemon(true);
        return t;
    });

    private static volatile boolean enabled = false;
    private static volatile boolean maskSecrets = true;

    private NotificationDebounceQueue() {
    }

    public static void setEnabled(boolean on) {
        enabled = on;
        if (!on) {
            flushAllNow();
        }
    }

    public static boolean isEnabled() {
        return enabled;
    }

    public static void setMaskSecrets(boolean mask) {
        maskSecrets = mask;
    }

    public static boolean isMaskSecrets() {
        return maskSecrets;
    }

    public static void enqueue(JSONObject notif) {
        if (!enabled || notif == null) return;
        String pkg = notif.optString("pkg", "");
        String sender = notif.optString("title", "Unknown");
        if (pkg.isEmpty() || notif.optBoolean("ongoing", false)) return;

        String rawText = notif.optString("text", "");
        String safeText = maskSecrets ? PortalSafetyGuard.maskSensitiveText(rawText) : rawText;
        long ts = notif.optLong("ts", System.currentTimeMillis());
        String key = pkg + "|" + sender;

        synchronized (LOCK) {
            PendingBucket bucket = PENDING.get(key);
            if (bucket == null) {
                bucket = new PendingBucket(pkg, sender, ts);
                PENDING.put(key, bucket);
                ScheduledFuture<?> hard = EXEC.schedule(() -> flushKey(key), HARD_CAP_MS, TimeUnit.MILLISECONDS);
                HARD_CAP_TIMERS.put(key, hard);
            }
            JSONObject msg = new JSONObject();
            try {
                msg.put("text", safeText);
                msg.put("ts", ts);
            } catch (Exception ignored) {
            }
            bucket.messages.add(msg);

            ScheduledFuture<?> prevDebounce = DEBOUNCE_TIMERS.remove(key);
            if (prevDebounce != null) prevDebounce.cancel(false);
            ScheduledFuture<?> nextDebounce = EXEC.schedule(() -> flushKey(key), DEBOUNCE_MS, TimeUnit.MILLISECONDS);
            DEBOUNCE_TIMERS.put(key, nextDebounce);
        }
    }

    private static void flushKey(String key) {
        PendingBucket bucket;
        synchronized (LOCK) {
            bucket = PENDING.remove(key);
            ScheduledFuture<?> d = DEBOUNCE_TIMERS.remove(key);
            if (d != null) d.cancel(false);
            ScheduledFuture<?> h = HARD_CAP_TIMERS.remove(key);
            if (h != null) h.cancel(false);
            if (bucket == null || bucket.messages.isEmpty()) return;

            JSONObject batch = new JSONObject();
            try {
                batch.put("pkg", bucket.pkg);
                batch.put("sender", bucket.sender);
                batch.put("count", bucket.messages.size());
                batch.put("firstTs", bucket.firstTs);
                batch.put("flushedTs", System.currentTimeMillis());
                JSONArray msgs = new JSONArray();
                for (JSONObject m : bucket.messages) msgs.put(m);
                batch.put("messages", msgs);
            } catch (Exception ignored) {
                return;
            }
            QUEUED_BATCHES.addFirst(batch);
            while (QUEUED_BATCHES.size() > MAX_BATCHES) QUEUED_BATCHES.removeLast();
        }
    }

    public static void flushAllNow() {
        List<String> keys;
        synchronized (LOCK) {
            keys = new ArrayList<>(PENDING.keySet());
        }
        for (String k : keys) flushKey(k);
    }

    public static JSONArray peekBatches(int limit) {
        int cap = Math.max(1, Math.min(limit, MAX_BATCHES));
        JSONArray out = new JSONArray();
        synchronized (LOCK) {
            for (JSONObject b : QUEUED_BATCHES) {
                if (out.length() >= cap) break;
                out.put(b);
            }
        }
        return out;
    }

    public static JSONArray drainBatches(int limit) {
        flushAllNow();
        int cap = Math.max(1, Math.min(limit, MAX_BATCHES));
        JSONArray out = new JSONArray();
        synchronized (LOCK) {
            while (!QUEUED_BATCHES.isEmpty() && out.length() < cap) {
                out.put(QUEUED_BATCHES.removeFirst());
            }
        }
        return out;
    }

    public static int pendingCount() {
        synchronized (LOCK) {
            return PENDING.size();
        }
    }

    public static int queuedCount() {
        synchronized (LOCK) {
            return QUEUED_BATCHES.size();
        }
    }

    public static void clear() {
        synchronized (LOCK) {
            for (ScheduledFuture<?> f : DEBOUNCE_TIMERS.values()) f.cancel(false);
            for (ScheduledFuture<?> f : HARD_CAP_TIMERS.values()) f.cancel(false);
            DEBOUNCE_TIMERS.clear();
            HARD_CAP_TIMERS.clear();
            PENDING.clear();
            QUEUED_BATCHES.clear();
        }
    }
}

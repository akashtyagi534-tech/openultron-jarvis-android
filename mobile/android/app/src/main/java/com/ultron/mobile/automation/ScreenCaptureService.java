package com.ultron.mobile.automation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.Nullable;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Keeps the "I am looking at your screen" foreground notification alive for the
 * few seconds a MediaProjection capture takes. Android 14+ requires a
 * mediaProjection-typed foreground service to have called startForeground()
 * BEFORE getMediaProjection() is invoked.
 */
public class ScreenCaptureService extends Service {

    private static final String TAG = "UltronScreen";
    static final String CHANNEL = "ultron-screen";
    static final int NOTIFICATION_ID = 73;
    private static final String EXTRA_REQ_ID = "req_id";
    private static final long START_TIMEOUT_MS = 3000L;

    interface ReadyCallback {
        void onReady();
        void onError(String message);
    }

    private static final class Waiter {
        final int reqId;
        final AtomicBoolean done;
        final Runnable timeout;
        final ReadyCallback callback;

        Waiter(int reqId, AtomicBoolean done, Runnable timeout, ReadyCallback callback) {
            this.reqId = reqId;
            this.done = done;
            this.timeout = timeout;
            this.callback = callback;
        }
    }

    private static final Object LOCK = new Object();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final AtomicInteger NEXT_REQ = new AtomicInteger(0);
    private static final List<Waiter> WAITERS = new ArrayList<>();
    private static volatile boolean foregroundReady;

    static void startAndWait(Context ctx, ReadyCallback callback) {
        final int reqId = NEXT_REQ.incrementAndGet();
        final AtomicBoolean done = new AtomicBoolean(false);
        final Runnable timeout = () -> {
            if (done.compareAndSet(false, true)) {
                removeWaiter(reqId);
                callback.onError("Screen capture service timed out starting.");
            }
        };
        synchronized (LOCK) {
            WAITERS.add(new Waiter(reqId, done, timeout, callback));
        }
        MAIN.postDelayed(timeout, START_TIMEOUT_MS);
        try {
            Intent intent = new Intent(ctx.getApplicationContext(), ScreenCaptureService.class);
            intent.putExtra(EXTRA_REQ_ID, reqId);
            ctx.getApplicationContext().startForegroundService(intent);
        } catch (Throwable t) {
            Log.e(TAG, "Failed to start ScreenCaptureService", t);
            if (done.compareAndSet(false, true)) {
                MAIN.removeCallbacks(timeout);
                removeWaiter(reqId);
                callback.onError(safeMessage(t, "Could not start screen capture service."));
            }
        }
    }

    private static void removeWaiter(int reqId) {
        synchronized (LOCK) {
            Iterator<Waiter> it = WAITERS.iterator();
            while (it.hasNext()) {
                if (it.next().reqId == reqId) {
                    it.remove();
                    break;
                }
            }
        }
    }

    private static void flushReady(int reqId) {
        List<Waiter> ready = new ArrayList<>();
        synchronized (LOCK) {
            Iterator<Waiter> it = WAITERS.iterator();
            while (it.hasNext()) {
                Waiter w = it.next();
                if (reqId <= 0 || w.reqId <= reqId) {
                    it.remove();
                    ready.add(w);
                }
            }
        }
        for (Waiter w : ready) {
            MAIN.removeCallbacks(w.timeout);
            if (w.done.compareAndSet(false, true)) {
                MAIN.post(w.callback::onReady);
            }
        }
    }

    private static void flushError(String message) {
        List<Waiter> failed;
        synchronized (LOCK) {
            failed = new ArrayList<>(WAITERS);
            WAITERS.clear();
        }
        for (Waiter w : failed) {
            MAIN.removeCallbacks(w.timeout);
            if (w.done.compareAndSet(false, true)) {
                MAIN.post(() -> w.callback.onError(message));
            }
        }
    }

    private static String safeMessage(Throwable t, String fallback) {
        String m = t == null ? null : t.getMessage();
        return (m == null || m.trim().isEmpty()) ? fallback : m;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        int reqId = intent == null ? 0 : intent.getIntExtra(EXTRA_REQ_ID, 0);
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) {
                throw new IllegalStateException("Notification service unavailable.");
            }
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Screen capture", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown only while Ultron takes the screenshot you asked for.");
            nm.createNotificationChannel(ch);
            Notification n = new Notification.Builder(this, CHANNEL)
                    .setContentTitle("Ultron is looking at your screen")
                    .setContentText("Only for the screenshot you asked for.")
                    .setSmallIcon(android.R.drawable.ic_menu_view)
                    .setOngoing(true)
                    .build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
            foregroundReady = true;
            flushReady(reqId);
        } catch (Throwable t) {
            foregroundReady = false;
            Log.e(TAG, "startForeground(mediaProjection) failed", t);
            flushError(safeMessage(t, "Could not enter screen capture foreground mode."));
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        foregroundReady = false;
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Throwable ignored) {
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

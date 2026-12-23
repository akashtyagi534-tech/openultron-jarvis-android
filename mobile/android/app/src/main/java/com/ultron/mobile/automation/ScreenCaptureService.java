package com.ultron.mobile.automation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.WindowManager;

import androidx.annotation.Nullable;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Persistent mediaProjection foreground service that caches one active
 * MediaProjection session across multiple screen-vision / game-loop captures
 * so Android does NOT re-prompt "Start recording or casting?" every time.
 *
 * Android 14/15+ safety order:
 *   1. startForeground(..., FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION) completes
 *   2. MediaProjectionManager.getMediaProjection(resultCode, data) runs ONCE
 *   3. MediaProjection.Callback is registered BEFORE createVirtualDisplay()
 *   4. Frames are downscaled + throttled (450ms min gap) to prevent overheating
 */
public class ScreenCaptureService extends Service {

    private static final String TAG = "UltronScreen";
    static final String CHANNEL = "ultron-screen";
    static final int NOTIFICATION_ID = 73;
    private static final String EXTRA_REQ_ID = "req_id";
    private static final long START_TIMEOUT_MS = 3000L;
    private static final long MIN_FRAME_INTERVAL_MS = 450L;

    interface ReadyCallback {
        void onReady();
        void onError(String message);
    }

    interface FrameCallback {
        void onFrame(Bitmap bitmap, int width, int height, String cachedJpeg, boolean fromCache);
        void onError(String message, Throwable err);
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
    private static volatile MediaProjection projection;
    private static volatile MediaProjection.Callback projectionCallback;
    private static volatile VirtualDisplay display;
    private static volatile ImageReader reader;
    private static volatile HandlerThread thread;
    private static volatile Handler captureHandler;
    private static volatile int dispWidth;
    private static volatile int dispHeight;
    private static volatile long lastFrameAt;
    private static volatile String lastJpeg;
    private static volatile int lastMaxWidth;
    private static volatile int lastQuality;

    static boolean hasActiveSession() {
        synchronized (LOCK) {
            return projection != null && reader != null && display != null && captureHandler != null;
        }
    }

    static int sessionWidth() {
        return dispWidth;
    }

    static int sessionHeight() {
        return dispHeight;
    }

    static void startAndWait(Context ctx, ReadyCallback callback) {
        if (foregroundReady && hasActiveSession()) {
            MAIN.post(callback::onReady);
            return;
        }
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

    static boolean initSession(Context ctx, int resultCode, Intent resultData) throws Exception {
        final Context appCtx = ctx.getApplicationContext();
        synchronized (LOCK) {
            if (projection != null && reader != null && display != null && captureHandler != null) {
                return true;
            }
        }

        MediaProjectionManager mpm = (MediaProjectionManager) appCtx.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) throw new IllegalStateException("Screen capture service unavailable.");

        final MediaProjection proj = mpm.getMediaProjection(resultCode, resultData);
        if (proj == null) throw new IllegalStateException("Android refused the screen capture.");

        WindowManager wm = (WindowManager) appCtx.getSystemService(Context.WINDOW_SERVICE);
        if (wm == null) throw new IllegalStateException("Window manager unavailable.");

        int w;
        int h;
        int density = appCtx.getResources().getDisplayMetrics().densityDpi;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Rect bounds = wm.getMaximumWindowMetrics().getBounds();
            w = bounds.width();
            h = bounds.height();
        } else {
            DisplayMetrics m = new DisplayMetrics();
            wm.getDefaultDisplay().getRealMetrics(m);
            w = m.widthPixels;
            h = m.heightPixels;
            density = m.densityDpi;
        }
        if (w <= 0 || h <= 0) throw new IllegalStateException("Invalid display dimensions.");

        HandlerThread ht = new HandlerThread("ultron-screen-session");
        ht.start();
        Handler handler = new Handler(ht.getLooper());

        // Android 14+: registerCallback() MUST happen before createVirtualDisplay().
        MediaProjection.Callback cb = new MediaProjection.Callback() {
            @Override
            public void onStop() {
                Log.i(TAG, "Cached MediaProjection session stopped/revoked");
                synchronized (LOCK) {
                    if (projection == proj) {
                        clearSessionLocked(appCtx, false);
                    }
                }
            }
        };

        try {
            proj.registerCallback(cb, handler);
            ImageReader ir = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
            VirtualDisplay vd = proj.createVirtualDisplay(
                    "ultron-screen-cached",
                    w,
                    h,
                    density,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    ir.getSurface(),
                    null,
                    handler
            );
            synchronized (LOCK) {
                clearSessionLocked(null, false);
                projection = proj;
                projectionCallback = cb;
                reader = ir;
                display = vd;
                thread = ht;
                captureHandler = handler;
                dispWidth = w;
                dispHeight = h;
                lastFrameAt = 0L;
                lastJpeg = null;
            }
            return true;
        } catch (Throwable t) {
            try {
                proj.unregisterCallback(cb);
            } catch (Throwable ignored) {
            }
            try {
                proj.stop();
            } catch (Throwable ignored) {
            }
            try {
                ht.quitSafely();
            } catch (Throwable ignored) {
            }
            if (t instanceof Exception) throw (Exception) t;
            throw new IllegalStateException(safeMessage(t, "Screen capture init failed."), t);
        }
    }

    static void captureFrame(int maxWidth, int quality, boolean needBitmap, FrameCallback cb) {
        final int safeMaxW = Math.max(240, Math.min(1440, maxWidth));
        final int safeQuality = Math.max(35, Math.min(90, quality));
        final long now = System.currentTimeMillis();

        // Throttle rapid re-captures so the phone stays cool and battery-friendly.
        if (!needBitmap && lastJpeg != null && lastMaxWidth == safeMaxW && lastQuality == safeQuality
                && (now - lastFrameAt) < MIN_FRAME_INTERVAL_MS) {
            cb.onFrame(null, dispWidth, dispHeight, lastJpeg, true);
            return;
        }

        Handler localHandler;
        synchronized (LOCK) {
            localHandler = captureHandler;
        }
        if (localHandler == null) {
            cb.onError("No active screen capture session.", null);
            return;
        }
        localHandler.post(() -> grabAttempt(safeMaxW, safeQuality, needBitmap, 0, cb));
    }

    private static void grabAttempt(int maxWidth, int quality, boolean needBitmap, int attempt, FrameCallback cb) {
        ImageReader localReader;
        Handler localHandler;
        int w;
        int h;
        synchronized (LOCK) {
            localReader = reader;
            localHandler = captureHandler;
            w = dispWidth;
            h = dispHeight;
        }
        if (localReader == null || localHandler == null || w <= 0 || h <= 0) {
            cb.onError("Screen capture session closed.", null);
            return;
        }
        Image image = null;
        try {
            image = localReader.acquireLatestImage();
        } catch (Throwable t) {
            cb.onError(safeMessage(t, "Could not acquire screen frame."), t);
            return;
        }
        if (image == null) {
            // Reuse last encoded JPEG if a cached frame exists and this isn't the first capture.
            if (attempt >= 2 && !needBitmap && lastJpeg != null) {
                cb.onFrame(null, w, h, lastJpeg, true);
                return;
            }
            if (attempt < 8) {
                localHandler.postDelayed(() -> grabAttempt(maxWidth, quality, needBitmap, attempt + 1, cb), 180);
            } else if (lastJpeg != null && !needBitmap) {
                cb.onFrame(null, w, h, lastJpeg, true);
            } else {
                cb.onError("The screen did not produce a frame.", null);
            }
            return;
        }

        Bitmap padded = null;
        Bitmap cropped = null;
        Bitmap scaled = null;
        try {
            Image.Plane[] planes = image.getPlanes();
            if (planes == null || planes.length == 0) {
                throw new IllegalStateException("Screen image had no pixel plane.");
            }
            Image.Plane plane = planes[0];
            ByteBuffer buffer = plane.getBuffer();
            int pixelStride = plane.getPixelStride();
            int rowStride = plane.getRowStride();
            if (pixelStride <= 0) throw new IllegalStateException("Invalid pixel stride.");

            int rowPadding = Math.max(0, rowStride - pixelStride * w);
            int paddedWidth = w + rowPadding / pixelStride;
            padded = Bitmap.createBitmap(paddedWidth, h, Bitmap.Config.ARGB_8888);
            padded.copyPixelsFromBuffer(buffer);
            if (paddedWidth != w) {
                cropped = Bitmap.createBitmap(padded, 0, 0, w, h);
                padded.recycle();
                padded = null;
            } else {
                cropped = padded;
                padded = null;
            }

            if (w > maxWidth) {
                int targetH = Math.max(1, Math.round((h * (float) maxWidth) / w));
                scaled = Bitmap.createScaledBitmap(cropped, maxWidth, targetH, true);
                cropped.recycle();
                cropped = null;
            } else {
                scaled = cropped;
                cropped = null;
            }

            String encoded = encodeJpeg(scaled, quality);
            lastJpeg = encoded;
            lastFrameAt = System.currentTimeMillis();
            lastMaxWidth = maxWidth;
            lastQuality = quality;

            if (needBitmap) {
                Bitmap pass = scaled;
                scaled = null; // caller recycles after OCR
                cb.onFrame(pass, w, h, encoded, false);
            } else {
                scaled.recycle();
                scaled = null;
                cb.onFrame(null, w, h, encoded, false);
            }
        } catch (Throwable t) {
            if (padded != null) padded.recycle();
            if (cropped != null) cropped.recycle();
            if (scaled != null) scaled.recycle();
            Log.e(TAG, "Frame capture failed", t);
            cb.onError(safeMessage(t, "Could not read screen frame."), t);
        } finally {
            try {
                image.close();
            } catch (Throwable ignored) {
            }
        }
    }

    static String encodeJpeg(Bitmap b, int quality) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, quality, out);
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    static void stopSession(Context ctx) {
        synchronized (LOCK) {
            clearSessionLocked(ctx == null ? null : ctx.getApplicationContext(), true);
        }
    }

    private static void clearSessionLocked(Context appCtx, boolean stopService) {
        VirtualDisplay vd = display;
        ImageReader ir = reader;
        MediaProjection proj = projection;
        MediaProjection.Callback cb = projectionCallback;
        HandlerThread ht = thread;

        display = null;
        reader = null;
        projection = null;
        projectionCallback = null;
        thread = null;
        captureHandler = null;
        lastJpeg = null;
        lastFrameAt = 0L;

        try {
            if (vd != null) vd.release();
        } catch (Throwable ignored) {
        }
        try {
            if (ir != null) ir.close();
        } catch (Throwable ignored) {
        }
        if (proj != null) {
            try {
                if (cb != null) proj.unregisterCallback(cb);
            } catch (Throwable ignored) {
            }
            try {
                proj.stop();
            } catch (Throwable ignored) {
            }
        }
        if (ht != null) {
            try {
                ht.quitSafely();
            } catch (Throwable ignored) {
            }
        }
        if (stopService && appCtx != null) {
            try {
                appCtx.stopService(new Intent(appCtx, ScreenCaptureService.class));
            } catch (Throwable ignored) {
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
            if (nm == null) throw new IllegalStateException("Notification service unavailable.");
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Screen capture", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Active while J.A.R.V.I.S. screen vision session is cached.");
            nm.createNotificationChannel(ch);
            Notification n = new Notification.Builder(this, CHANNEL)
                    .setContentTitle("J.A.R.V.I.S. Screen Vision ready")
                    .setContentText("Single cached session active — no repeat popups.")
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
        synchronized (LOCK) {
            clearSessionLocked(null, false);
        }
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

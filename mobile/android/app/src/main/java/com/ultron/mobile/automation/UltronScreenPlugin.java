package com.ultron.mobile.automation;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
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
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.WindowManager;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Module 3: see and read the screen.
 *
 * Android shows its own consent dialog through MediaProjection; after that this
 * starts the mediaProjection foreground service, waits until startForeground()
 * has completed, registers a MediaProjection.Callback before creating the
 * VirtualDisplay, captures one frame, runs on-device ML Kit OCR, and returns
 * both the text and the JPEG so the assistant can forward it to a vision model.
 */
@CapacitorPlugin(name = "UltronScreen")
public class UltronScreenPlugin extends Plugin {

    private static final String TAG = "UltronScreen";

    private final Object lock = new Object();
    private MediaProjection projection;
    private MediaProjection.Callback projectionCallback;
    private VirtualDisplay display;
    private ImageReader reader;
    private HandlerThread thread;
    private Handler captureHandler;
    private PluginCall activeCall;
    private AtomicBoolean activeSettled;
    private int width;
    private int height;
    private boolean busy;

    @PluginMethod
    public void capture(PluginCall call) {
        synchronized (lock) {
            if (busy) {
                call.reject("A screenshot is already in progress.");
                return;
            }
        }
        try {
            MediaProjectionManager mpm = (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (mpm == null) {
                call.reject("Screen capture is not available on this device.");
                return;
            }
            startActivityForResult(call, mpm.createScreenCaptureIntent(), "captureResult");
        } catch (Throwable t) {
            Log.e(TAG, "Failed to launch screen capture consent", t);
            call.reject(safeMessage(t, "Screen capture is not available."));
        }
    }

    @ActivityCallback
    private void captureResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Screen capture was cancelled.");
            return;
        }
        final Context appCtx = getContext().getApplicationContext();
        final int resultCode = result.getResultCode();
        final Intent resultData = result.getData();
        final AtomicBoolean settled = new AtomicBoolean(false);

        synchronized (lock) {
            if (busy) {
                call.reject("A screenshot is already in progress.");
                return;
            }
            busy = true;
            activeCall = call;
            activeSettled = settled;
        }

        // Android 14/15+: ScreenCaptureService MUST finish startForeground(...,
        // FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION) BEFORE getMediaProjection().
        ScreenCaptureService.startAndWait(appCtx, new ScreenCaptureService.ReadyCallback() {
            @Override
            public void onReady() {
                if (settled.get()) return;
                startProjection(call, settled, appCtx, resultCode, resultData);
            }

            @Override
            public void onError(String message) {
                finishError(call, settled, message, null);
            }
        });
    }

    private void startProjection(
            PluginCall call,
            AtomicBoolean settled,
            Context appCtx,
            int resultCode,
            Intent resultData
    ) {
        try {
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

            HandlerThread ht = new HandlerThread("ultron-screen");
            ht.start();
            Handler handler = new Handler(ht.getLooper());

            // Android 14+: registerCallback() MUST be called before createVirtualDisplay().
            MediaProjection.Callback cb = new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    Log.i(TAG, "MediaProjection stopped");
                    PluginCall callToReject = null;
                    AtomicBoolean settledToReject = null;
                    synchronized (lock) {
                        if (projection == proj) {
                            callToReject = activeCall;
                            settledToReject = activeSettled;
                            cleanupLocked(appCtx);
                        }
                    }
                    if (callToReject != null && settledToReject != null && settledToReject.compareAndSet(false, true)) {
                        callToReject.reject("Screen capture stopped before a frame was captured.");
                    }
                }
            };

            synchronized (lock) {
                projection = proj;
                projectionCallback = cb;
                thread = ht;
                captureHandler = handler;
                width = w;
                height = h;
            }

            proj.registerCallback(cb, handler);

            ImageReader ir = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2);
            synchronized (lock) {
                reader = ir;
            }

            VirtualDisplay vd = proj.createVirtualDisplay(
                    "ultron-screen",
                    w,
                    h,
                    density,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    ir.getSurface(),
                    null,
                    handler);
            synchronized (lock) {
                display = vd;
            }

            handler.postDelayed(() -> grab(call, settled, 0), 450);
        } catch (Throwable t) {
            Log.e(TAG, "MediaProjection startup failed", t);
            finishError(call, settled, safeMessage(t, "Screen capture failed."), t);
        }
    }

    /** The first frames can be empty; retry briefly before giving up. */
    private void grab(PluginCall call, AtomicBoolean settled, int attempt) {
        if (settled.get()) return;
        ImageReader localReader;
        Handler localHandler;
        int w;
        int h;
        synchronized (lock) {
            localReader = reader;
            localHandler = captureHandler;
            w = width;
            h = height;
        }
        if (localReader == null || localHandler == null || w <= 0 || h <= 0) {
            finishError(call, settled, "Screen capture was closed before a frame arrived.", null);
            return;
        }

        Image image = null;
        try {
            image = localReader.acquireLatestImage();
        } catch (Throwable t) {
            Log.e(TAG, "acquireLatestImage failed", t);
            finishError(call, settled, safeMessage(t, "Could not read screen frame."), t);
            return;
        }

        if (image == null) {
            if (attempt < 10) {
                try {
                    localHandler.postDelayed(() -> grab(call, settled, attempt + 1), 250);
                } catch (Throwable t) {
                    finishError(call, settled, "Screen capture handler stopped.", t);
                }
            } else {
                finishError(call, settled, "The screen did not produce a frame.", null);
            }
            return;
        }

        Bitmap cropped = null;
        Bitmap padded = null;
        try {
            Image.Plane[] planes = image.getPlanes();
            if (planes == null || planes.length == 0) {
                throw new IllegalStateException("Screen image had no pixel plane.");
            }
            Image.Plane plane = planes[0];
            ByteBuffer buffer = plane.getBuffer();
            int pixelStride = plane.getPixelStride();
            int rowStride = plane.getRowStride();
            if (pixelStride <= 0) {
                throw new IllegalStateException("Invalid pixel stride.");
            }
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
        } catch (Throwable t) {
            if (padded != null) padded.recycle();
            if (cropped != null) cropped.recycle();
            Log.e(TAG, "Could not read screen frame", t);
            finishError(call, settled, "Could not read the screen frame.", t);
            return;
        } finally {
            try {
                image.close();
            } catch (Throwable ignored) {
            }
        }

        final Bitmap bitmap = cropped;
        final int capturedW = w;
        final int capturedH = h;
        try {
            InputImage ii = InputImage.fromBitmap(bitmap, 0);
            TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
                    .process(ii)
                    .addOnSuccessListener(vision -> resolveWithBitmap(call, settled, bitmap, vision.getText(), capturedW, capturedH, null))
                    .addOnFailureListener(e -> resolveWithBitmap(call, settled, bitmap, "", capturedW, capturedH, e.getMessage()));
        } catch (Throwable t) {
            // OCR is optional; still return the captured JPEG if possible.
            Log.w(TAG, "ML Kit OCR unavailable, returning raw screen frame", t);
            resolveWithBitmap(call, settled, bitmap, "", capturedW, capturedH, t.getMessage());
        }
    }

    private void resolveWithBitmap(
            PluginCall call,
            AtomicBoolean settled,
            Bitmap bitmap,
            String text,
            int w,
            int h,
            String ocrError
    ) {
        String encoded = null;
        Throwable encodeErr = null;
        try {
            encoded = jpeg(bitmap);
        } catch (Throwable t) {
            encodeErr = t;
            Log.e(TAG, "Failed to encode screen JPEG", t);
        } finally {
            try {
                bitmap.recycle();
            } catch (Throwable ignored) {
            }
        }
        if (encodeErr != null || encoded == null) {
            finishError(call, settled, "Could not encode the screen frame.", encodeErr);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("text", text == null ? "" : text);
        ret.put("image", "data:image/jpeg;base64," + encoded);
        ret.put("width", w);
        ret.put("height", h);
        if (ocrError != null) ret.put("ocrError", ocrError);

        cleanup();
        if (settled.compareAndSet(false, true)) {
            call.resolve(ret);
        }
    }

    private void finishError(PluginCall call, AtomicBoolean settled, String message, Throwable err) {
        cleanup();
        if (settled.compareAndSet(false, true)) {
            if (err != null) {
                call.reject(message, err instanceof Exception ? (Exception) err : null);
            } else {
                call.reject(message);
            }
        }
    }

    private static String jpeg(Bitmap b) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, 72, out);
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    private static String safeMessage(Throwable t, String fallback) {
        String m = t == null ? null : t.getMessage();
        return (m == null || m.trim().isEmpty()) ? fallback : m;
    }

    private void cleanup() {
        Context appCtx = null;
        try {
            if (getContext() != null) appCtx = getContext().getApplicationContext();
        } catch (Throwable ignored) {
        }
        synchronized (lock) {
            cleanupLocked(appCtx);
        }
    }

    private void cleanupLocked(Context appCtx) {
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
        activeCall = null;
        activeSettled = null;
        busy = false;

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
        if (appCtx != null) {
            try {
                appCtx.stopService(new Intent(appCtx, ScreenCaptureService.class));
            } catch (Throwable ignored) {
            }
        }
        if (ht != null) {
            try {
                ht.quitSafely();
            } catch (Throwable ignored) {
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        cleanup();
        super.handleOnDestroy();
    }
}

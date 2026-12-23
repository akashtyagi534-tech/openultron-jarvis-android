package com.ultron.mobile.automation;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.media.projection.MediaProjectionManager;
import android.util.Log;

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

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Module 3: see and read the screen with a cached MediaProjection session.
 *
 * Prompts Android's consent dialog ONLY once per active session, keeps the
 * projection alive inside ScreenCaptureService (Android 14/15+ foreground type
 * mediaProjection), throttles & downscales captured frames to stay cool, and
 * exposes sessionStatus() / stopSession() so the user stays in full control.
 */
@CapacitorPlugin(name = "UltronScreen")
public class UltronScreenPlugin extends Plugin {

    private static final String TAG = "UltronScreen";

    private int pendingMaxWidth = 720;
    private int pendingQuality = 62;
    private boolean pendingSkipOcr = false;

    @PluginMethod
    public void sessionStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", ScreenCaptureService.hasActiveSession());
        ret.put("width", ScreenCaptureService.sessionWidth());
        ret.put("height", ScreenCaptureService.sessionHeight());
        call.resolve(ret);
    }

    @PluginMethod
    public void stopSession(PluginCall call) {
        ScreenCaptureService.stopSession(getContext());
        JSObject ret = new JSObject();
        ret.put("active", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void capture(PluginCall call) {
        int maxWidth = call.getInt("maxWidth", 720);
        int quality = call.getInt("quality", 62);
        boolean skipOcr = call.getBoolean("skipOcr", false);

        // Reuse the cached MediaProjection session instantly (zero repeat popup).
        if (ScreenCaptureService.hasActiveSession()) {
            grabCached(call, maxWidth, quality, skipOcr);
            return;
        }

        pendingMaxWidth = maxWidth;
        pendingQuality = quality;
        pendingSkipOcr = skipOcr;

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
        final int maxWidth = pendingMaxWidth;
        final int quality = pendingQuality;
        final boolean skipOcr = pendingSkipOcr;
        final AtomicBoolean done = new AtomicBoolean(false);

        ScreenCaptureService.startAndWait(appCtx, new ScreenCaptureService.ReadyCallback() {
            @Override
            public void onReady() {
                if (done.get()) return;
                try {
                    ScreenCaptureService.initSession(appCtx, resultCode, resultData);
                    if (done.compareAndSet(false, true)) {
                        grabCached(call, maxWidth, quality, skipOcr);
                    }
                } catch (Throwable t) {
                    Log.e(TAG, "Cached MediaProjection init failed", t);
                    ScreenCaptureService.stopSession(appCtx);
                    if (done.compareAndSet(false, true)) {
                        call.reject(safeMessage(t, "Screen capture failed."));
                    }
                }
            }

            @Override
            public void onError(String message) {
                if (done.compareAndSet(false, true)) {
                    call.reject(message);
                }
            }
        });
    }

    private void grabCached(PluginCall call, int maxWidth, int quality, boolean skipOcr) {
        final AtomicBoolean settled = new AtomicBoolean(false);
        ScreenCaptureService.captureFrame(maxWidth, quality, !skipOcr, new ScreenCaptureService.FrameCallback() {
            @Override
            public void onFrame(Bitmap bitmap, int width, int height, String encodedJpeg, boolean fromCache) {
                if (skipOcr || bitmap == null) {
                    resolveJson(call, settled, "", encodedJpeg, width, height, fromCache, null);
                    return;
                }
                try {
                    InputImage ii = InputImage.fromBitmap(bitmap, 0);
                    TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
                            .process(ii)
                            .addOnSuccessListener(vision -> {
                                safeRecycle(bitmap);
                                resolveJson(call, settled, vision.getText(), encodedJpeg, width, height, fromCache, null);
                            })
                            .addOnFailureListener(e -> {
                                safeRecycle(bitmap);
                                resolveJson(call, settled, "", encodedJpeg, width, height, fromCache, e.getMessage());
                            });
                } catch (Throwable t) {
                    safeRecycle(bitmap);
                    resolveJson(call, settled, "", encodedJpeg, width, height, fromCache, t.getMessage());
                }
            }

            @Override
            public void onError(String message, Throwable err) {
                if (settled.compareAndSet(false, true)) {
                    call.reject(message, err instanceof Exception ? (Exception) err : null);
                }
            }
        });
    }

    private static void resolveJson(
            PluginCall call,
            AtomicBoolean settled,
            String text,
            String jpeg,
            int w,
            int h,
            boolean fromCache,
            String ocrError
    ) {
        if (!settled.compareAndSet(false, true)) return;
        JSObject ret = new JSObject();
        ret.put("text", text == null ? "" : text);
        ret.put("image", "data:image/jpeg;base64," + (jpeg == null ? "" : jpeg));
        ret.put("width", w);
        ret.put("height", h);
        ret.put("cached", fromCache);
        if (ocrError != null) ret.put("ocrError", ocrError);
        call.resolve(ret);
    }

    private static void safeRecycle(Bitmap b) {
        try {
            if (b != null && !b.isRecycled()) b.recycle();
        } catch (Throwable ignored) {
        }
    }

    private static String safeMessage(Throwable t, String fallback) {
        String m = t == null ? null : t.getMessage();
        return (m == null || m.trim().isEmpty()) ? fallback : m;
    }
}

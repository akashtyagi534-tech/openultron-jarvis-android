package com.ultron.mobile.automation;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Base64;
import android.util.DisplayMetrics;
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

/**
 * Module 3: see and read the screen.
 *
 * Android shows its own consent dialog through MediaProjection; after that this
 * captures one frame, runs on-device ML Kit OCR, and returns both the text and
 * the JPEG so the assistant can forward it to a vision model if the user asked
 * a visual question. One shot per request, with a visible notification, and
 * nothing is stored.
 */
@CapacitorPlugin(name = "UltronScreen")
public class UltronScreenPlugin extends Plugin {

    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private HandlerThread thread;
    private int width;
    private int height;
    private boolean busy;

    @PluginMethod
    public void capture(PluginCall call) {
        if (busy) {
            call.reject("A screenshot is already in progress.");
            return;
        }
        MediaProjectionManager mpm = (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        if (mpm == null) {
            call.reject("Screen capture is not available on this device.");
            return;
        }
        startActivityForResult(call, mpm.createScreenCaptureIntent(), "captureResult");
    }

    @ActivityCallback
    private void captureResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Screen capture was cancelled.");
            return;
        }
        Context ctx = getContext();
        try {
            busy = true;
            // Android 14+: a mediaProjection foreground service must be running
            // before the projection is used.
            ctx.startForegroundService(new Intent(ctx, ScreenCaptureService.class));
            MediaProjectionManager mpm = (MediaProjectionManager) ctx.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            projection = mpm.getMediaProjection(result.getResultCode(), result.getData());
            if (projection == null) throw new IllegalStateException("Android refused the screen capture.");

            WindowManager wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
            DisplayMetrics m = new DisplayMetrics();
            wm.getDefaultDisplay().getRealMetrics(m);
            width = m.widthPixels;
            height = m.heightPixels;
            int density = m.densityDpi;

            reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
            display = projection.createVirtualDisplay("ultron-screen", width, height, density,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, null);

            thread = new HandlerThread("ultron-screen");
            thread.start();
            new Handler(thread.getLooper()).postDelayed(() -> grab(call, 0), 450);
        } catch (Exception e) {
            busy = false;
            cleanup();
            call.reject(e.getMessage() == null ? "Screen capture failed." : e.getMessage(), e);
        }
    }

    /** The first frames can be empty; retry briefly before giving up. */
    private void grab(PluginCall call, int attempt) {
        Image image = reader == null ? null : reader.acquireLatestImage();
        if (image == null) {
            if (attempt < 10) {
                new Handler(thread.getLooper()).postDelayed(() -> grab(call, attempt + 1), 250);
            } else {
                busy = false;
                cleanup();
                call.reject("The screen did not produce a frame.");
            }
            return;
        }
        Bitmap cropped = null;
        try {
            Image.Plane plane = image.getPlanes()[0];
            ByteBuffer buffer = plane.getBuffer();
            int pixelStride = plane.getPixelStride();
            int rowStride = plane.getRowStride();
            int rowPadding = rowStride - pixelStride * width;
            Bitmap padded = Bitmap.createBitmap(width + rowPadding / pixelStride, height, Bitmap.Config.ARGB_8888);
            padded.copyPixelsFromBuffer(buffer);
            cropped = Bitmap.createBitmap(padded, 0, 0, width, height);
        } catch (Exception e) {
            image.close();
            busy = false;
            cleanup();
            call.reject("Could not read the screen frame.", e);
            return;
        }
        image.close();
        final Bitmap bitmap = cropped;

        InputImage ii = InputImage.fromBitmap(bitmap, 0);
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
                .process(ii)
                .addOnSuccessListener(vision -> {
                    JSObject ret = new JSObject();
                    ret.put("text", vision.getText());
                    ret.put("image", "data:image/jpeg;base64," + jpeg(bitmap));
                    ret.put("width", width);
                    ret.put("height", height);
                    busy = false;
                    cleanup();
                    call.resolve(ret);
                })
                .addOnFailureListener(e -> {
                    // OCR is a bonus: an image with no readable text still goes to the vision model.
                    JSObject ret = new JSObject();
                    ret.put("text", "");
                    ret.put("image", "data:image/jpeg;base64," + jpeg(bitmap));
                    ret.put("width", width);
                    ret.put("height", height);
                    ret.put("ocrError", e.getMessage());
                    busy = false;
                    cleanup();
                    call.resolve(ret);
                });
    }

    private static String jpeg(Bitmap b) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, 72, out);
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    private void cleanup() {
        try {
            if (display != null) display.release();
        } catch (Exception ignored) {
        }
        display = null;
        try {
            if (reader != null) reader.close();
        } catch (Exception ignored) {
        }
        reader = null;
        try {
            if (projection != null) projection.stop();
        } catch (Exception ignored) {
        }
        projection = null;
        try {
            getContext().stopService(new Intent(getContext(), ScreenCaptureService.class));
        } catch (Exception ignored) {
        }
        if (thread != null) {
            thread.quitSafely();
            thread = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        cleanup();
        super.handleOnDestroy();
    }
}

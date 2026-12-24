package com.ultron.mobile.automation;

import android.accessibilityservice.AccessibilityService;
import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.LinearInterpolator;
import android.view.animation.PathInterpolator;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Smooth AI pointer overlay shown above every app while accessibility actions run.
 *
 * Uses a full-screen pass-through window of type TYPE_ACCESSIBILITY_OVERLAY (added
 * from UltronAccessibilityService, so it needs no extra overlay permission) with
 * FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE | FLAG_LAYOUT_IN_SCREEN. The white arrow
 * glides from its current (x, y) to each target using a distance-scaled
 * FastOutSlowInInterpolator glide (180-280ms), pulses with a quick scale-down +
 * ripple at the exact tap point, and fades out after ~2.5s of idle time.
 */
public class FloatingCursorOverlay {

    private static final String TAG = "UltronCursor";
    private static final long AUTO_HIDE_MS = 2500L;
    private static final long GLIDE_TIMEOUT_MS = 950L;

    private final AccessibilityService service;
    private final Handler main = new Handler(Looper.getMainLooper());

    private WindowManager wm;
    private CursorView view;
    private WindowManager.LayoutParams params;

    private volatile boolean attached = false;
    private volatile boolean destroyed = false;
    private volatile String lastAttachError = "";
    private volatile int windowType = 0;
    private int attachAttempts = 0;
    private boolean attachRetryScheduled = false;
    private float x = 0f;
    private float y = 0f;

    private ValueAnimator motionAnimator;
    private ValueAnimator fadeAnimator;
    private ValueAnimator pulseAnimator;

    private final Runnable hideRunnable = new Runnable() {
        @Override
        public void run() {
            if (destroyed || view == null) return;
            if ((motionAnimator != null && motionAnimator.isRunning())
                    || (pulseAnimator != null && pulseAnimator.isRunning())) {
                resetHideTimer();
                return;
            }
            fadeOut();
        }
    };

    public FloatingCursorOverlay(AccessibilityService service) {
        this.service = service;
        DisplayMetrics dm = service.getResources().getDisplayMetrics();
        x = dm.widthPixels * 0.5f;
        y = dm.heightPixels * 0.5f;
    }

    public void attach() {
        destroyed = false;
        attachAttempts = 0;
        lastAttachError = "";
        if (probablyOnMain()) {
            ensureAttached();
        } else {
            main.post(this::ensureAttached);
        }
    }

    private void ensureAttached() {
        if (destroyed || attached) return;
        if (!probablyOnMain()) {
            main.post(this::ensureAttached);
            return;
        }
        // Primary: accessibility overlay (no extra permission while the service is on).
        // Fallback: draw-over-apps overlay if the user granted it (covers OEM quirks
        // where TYPE_ACCESSIBILITY_OVERLAY is rejected).
        int[] candidates;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            candidates = new int[]{
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            };
        } else {
            candidates = new int[]{
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.TYPE_PHONE,
            };
        }
        Context ctx = service;
        for (int type : candidates) {
            if (type == WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                    && !android.provider.Settings.canDrawOverlays(service)) {
                continue;
            }
            try {
                wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
                if (wm == null && ctx.getApplicationContext() != null) {
                    wm = (WindowManager) ctx.getApplicationContext().getSystemService(Context.WINDOW_SERVICE);
                }
                if (wm == null) throw new IllegalStateException("WindowManager unavailable");
                DisplayMetrics dm = service.getResources().getDisplayMetrics();
                if (x <= 0f || y <= 0f) {
                    x = dm.widthPixels * 0.5f;
                    y = dm.heightPixels * 0.5f;
                }
                CursorView v = new CursorView(service);
                v.setCursor(x, y);
                v.setOverlayAlpha(1f);
                v.setVisibility(View.VISIBLE);
                WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                        WindowManager.LayoutParams.MATCH_PARENT,
                        WindowManager.LayoutParams.MATCH_PARENT,
                        type,
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                                | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                                | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                        PixelFormat.TRANSLUCENT);
                lp.gravity = Gravity.TOP | Gravity.START;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                }
                wm.addView(v, lp);
                view = v;
                params = lp;
                windowType = type;
                attached = true;
                attachAttempts = 0;
                attachRetryScheduled = false;
                lastAttachError = "";
                Log.i(TAG, "Floating cursor overlay attached (type=" + type + ")");
                // Show briefly on attach so the user can see the cursor is active,
                // then auto-fade after 2.5s idle unless an automation action arrives.
                resetHideTimer();
                return;
            } catch (Throwable e) {
                lastAttachError = e.getClass().getSimpleName() + ": " + e.getMessage();
                Log.w(TAG, "Unable to attach floating cursor overlay (type=" + type + ")", e);
                view = null;
                params = null;
                attached = false;
            }
        }
        // Retry a few times: the window token can be momentarily unavailable while
        // the accessibility service is still binding after boot/unlock.
        if (!destroyed && attachAttempts < 8 && !attachRetryScheduled) {
            attachAttempts++;
            attachRetryScheduled = true;
            long delay = 300L + attachAttempts * 250L;
            main.postDelayed(() -> {
                attachRetryScheduled = false;
                ensureAttached();
            }, delay);
        }
    }

    public boolean isAttached() {
        return attached;
    }

    public String getLastAttachError() {
        return lastAttachError;
    }

    public int getWindowType() {
        return windowType;
    }

    private static boolean probablyOnMain() {
        return Looper.myLooper() == Looper.getMainLooper();
    }

    /**
     * Smoothly glide the pointer to (targetX, targetY). Blocks the calling
     * background automation thread until the glide finishes so the follow-up
     * tap/click is dispatched immediately after the pointer arrives.
     */
    public void glideToSync(float targetX, float targetY) {
        if (destroyed) return;
        if (probablyOnMain()) {
            ensureAttached();
            if (view == null) return;
            startGlide(targetX, targetY, null);
            return;
        }
        final CountDownLatch done = new CountDownLatch(1);
        main.post(() -> {
            if (destroyed) {
                done.countDown();
                return;
            }
            ensureAttached();
            if (view == null) {
                done.countDown();
                return;
            }
            startGlide(targetX, targetY, done::countDown);
        });
        try {
            done.await(GLIDE_TIMEOUT_MS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private void startGlide(float targetX, float targetY, Runnable onDone) {
        if (destroyed || view == null) {
            if (onDone != null) onDone.run();
            return;
        }
        cancelMotion();
        showInternal();

        final float startX = x;
        final float startY = y;
        // Keep the pointer inside the visible screen bounds.
        int sw = view.getWidth() > 0 ? view.getWidth() : service.getResources().getDisplayMetrics().widthPixels;
        int sh = view.getHeight() > 0 ? view.getHeight() : service.getResources().getDisplayMetrics().heightPixels;
        final float tx = Math.max(0f, Math.min(Math.max(0, sw - 1), targetX));
        final float ty = Math.max(0f, Math.min(Math.max(0, sh - 1), targetY));
        final float dx = tx - startX;
        final float dy = ty - startY;
        float distance = (float) Math.hypot(dx, dy);
        float diag = (float) Math.hypot(sw, sh);
        // 180ms for short hops, up to 280ms for cross-screen glides.
        long duration = 180L + (long) (100f * Math.min(1f, distance / Math.max(240f, diag * 0.45f)));

        ValueAnimator anim = ValueAnimator.ofFloat(0f, 1f);
        anim.setDuration(duration);
        // Material fast-out-slow-in cubic bezier (0.4, 0, 0.2, 1).
        anim.setInterpolator(new PathInterpolator(0.4f, 0f, 0.2f, 1f));
        anim.addUpdateListener(a -> {
            if (view == null || destroyed) return;
            float f = (Float) a.getAnimatedValue();
            x = startX + dx * f;
            y = startY + dy * f;
            view.setCursor(x, y);
            view.invalidate();
        });
        anim.addListener(new AnimatorListenerAdapter() {
            private boolean ended = false;
            private boolean cancelled = false;

            @Override
            public void onAnimationCancel(Animator animation) {
                cancelled = true;
            }

            @Override
            public void onAnimationEnd(Animator animation) {
                if (ended) return;
                ended = true;
                if (motionAnimator == animation) motionAnimator = null;
                if (cancelled || destroyed || view == null) {
                    if (onDone != null) onDone.run();
                    return;
                }
                x = tx;
                y = ty;
                view.setCursor(x, y);
                view.invalidate();
                resetHideTimer();
                if (onDone != null) onDone.run();
            }
        });
        motionAnimator = anim;
        anim.start();
    }

    /** Animate the pointer along an eased swipe path (matches the finger gesture). */
    public void animateAlongPath(float[] xs, float[] ys, long durationMs) {
        if (destroyed || xs == null || ys == null || xs.length < 2 || xs.length != ys.length) return;
        final float[] px = xs.clone();
        final float[] py = ys.clone();
        final long duration = Math.max(80L, durationMs);
        Runnable r = () -> {
            if (destroyed) return;
            ensureAttached();
            if (view == null) return;
            cancelMotion();
            showInternal();
            ValueAnimator anim = ValueAnimator.ofFloat(0f, 1f);
            anim.setDuration(duration);
            anim.setInterpolator(new LinearInterpolator());
            anim.addUpdateListener(a -> {
                if (view == null || destroyed) return;
                float t = (Float) a.getAnimatedValue();
                float f = t * (px.length - 1);
                int i = Math.min(px.length - 2, (int) Math.floor(f));
                float local = f - i;
                x = px[i] + (px[i + 1] - px[i]) * local;
                y = py[i] + (py[i + 1] - py[i]) * local;
                view.setCursor(x, y);
                view.invalidate();
            });
            anim.addListener(new AnimatorListenerAdapter() {
                private boolean ended = false;
                private boolean cancelled = false;

                @Override
                public void onAnimationCancel(Animator animation) {
                    cancelled = true;
                }

                @Override
                public void onAnimationEnd(Animator animation) {
                    if (ended) return;
                    ended = true;
                    if (motionAnimator == animation) motionAnimator = null;
                    if (cancelled || destroyed || view == null) return;
                    x = px[px.length - 1];
                    y = py[py.length - 1];
                    view.setCursor(x, y);
                    view.invalidate();
                    resetHideTimer();
                }
            });
            motionAnimator = anim;
            anim.start();
        };
        if (probablyOnMain()) r.run();
        else main.post(r);
    }

    /**
     * Quick scale-down + ripple pulse at the pointer tip when a tap is dispatched.
     * Blocks briefly on background threads so the pulse starts at the exact same
     * moment the tap/click action is sent (not after it).
     */
    public void tapPulse() {
        if (destroyed) return;
        if (probablyOnMain()) {
            ensureAttached();
            if (view != null) {
                showInternal();
                startPulseInternal();
            }
            return;
        }
        final CountDownLatch started = new CountDownLatch(1);
        main.post(() -> {
            try {
                if (!destroyed) {
                    ensureAttached();
                    if (view != null) {
                        showInternal();
                        startPulseInternal();
                    }
                }
            } finally {
                started.countDown();
            }
        });
        try {
            started.await(220L, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private void startPulseInternal() {
        if (destroyed || view == null) return;
        showInternal();
        if (pulseAnimator != null) {
            ValueAnimator old = pulseAnimator;
            pulseAnimator = null;
            old.cancel();
        }
        view.setPulseOrigin(x, y);
        view.setPulse(0f);
        view.invalidate();
        ValueAnimator anim = ValueAnimator.ofFloat(0f, 1f);
        anim.setDuration(260L);
        anim.setInterpolator(new LinearInterpolator());
        anim.addUpdateListener(a -> {
            if (view == null || destroyed) return;
            view.setPulse((Float) a.getAnimatedValue());
            view.invalidate();
        });
        anim.addListener(new AnimatorListenerAdapter() {
            private boolean ended = false;
            private boolean cancelled = false;

            @Override
            public void onAnimationCancel(Animator animation) {
                cancelled = true;
            }

            @Override
            public void onAnimationEnd(Animator animation) {
                if (ended) return;
                ended = true;
                if (pulseAnimator == animation) pulseAnimator = null;
                if (cancelled) return;
                if (view != null && !destroyed) {
                    view.setPulse(0f);
                    view.invalidate();
                }
                resetHideTimer();
            }
        });
        pulseAnimator = anim;
        anim.start();
    }

    private void showInternal() {
        if (destroyed || view == null) return;
        main.removeCallbacks(hideRunnable);
        boolean wasHidden = view.getVisibility() != View.VISIBLE;
        view.setVisibility(View.VISIBLE);
        if (fadeAnimator != null) {
            ValueAnimator old = fadeAnimator;
            fadeAnimator = null;
            old.cancel();
        }
        if (wasHidden) view.setOverlayAlpha(0f);
        if (view.getOverlayAlpha() < 0.99f) {
            animateAlpha(1f, 140L);
        }
        view.invalidate();
        resetHideTimer();
    }

    private void animateAlpha(float target, long duration) {
        if (view == null || destroyed) return;
        if (fadeAnimator != null) {
            ValueAnimator old = fadeAnimator;
            fadeAnimator = null;
            old.cancel();
        }
        final float start = view.getOverlayAlpha();
        ValueAnimator anim = ValueAnimator.ofFloat(start, target);
        anim.setDuration(duration);
        anim.setInterpolator(new LinearInterpolator());
        anim.addUpdateListener(a -> {
            if (view == null || destroyed) return;
            view.setOverlayAlpha((Float) a.getAnimatedValue());
            view.invalidate();
        });
        anim.addListener(new AnimatorListenerAdapter() {
            private boolean ended = false;
            private boolean cancelled = false;

            @Override
            public void onAnimationCancel(Animator animation) {
                cancelled = true;
            }

            @Override
            public void onAnimationEnd(Animator animation) {
                if (ended) return;
                ended = true;
                if (fadeAnimator == animation) fadeAnimator = null;
                if (cancelled || view == null || destroyed) return;
                view.setOverlayAlpha(target);
                if (target <= 0f) view.setVisibility(View.INVISIBLE);
                view.invalidate();
            }
        });
        fadeAnimator = anim;
        anim.start();
    }

    private void fadeOut() {
        if (createdAndHidden()) return;
        animateAlpha(0f, 240L);
    }

    private boolean createdAndHidden() {
        return view == null || view.getVisibility() != View.VISIBLE;
    }

    private void resetHideTimer() {
        main.removeCallbacks(hideRunnable);
        main.postDelayed(hideRunnable, AUTO_HIDE_MS);
    }

    private void cancelMotion() {
        if (motionAnimator != null) {
            ValueAnimator old = motionAnimator;
            motionAnimator = null;
            old.cancel();
        }
    }

    public void destroy() {
        destroyed = true;
        Runnable r = () -> {
            main.removeCallbacks(hideRunnable);
            cancelMotion();
            if (fadeAnimator != null) {
                ValueAnimator old = fadeAnimator;
                fadeAnimator = null;
                old.cancel();
            }
            if (pulseAnimator != null) {
                ValueAnimator old = pulseAnimator;
                pulseAnimator = null;
                old.cancel();
            }
            if (wm != null && view != null) {
                try {
                    wm.removeView(view);
                } catch (Exception ignored) {
                }
            }
            view = null;
            params = null;
            attached = false;
        };
        if (probablyOnMain()) r.run();
        else main.post(r);
    }

    /** Canvas-drawn crisp white arrow pointer with dark outline and tap ripple. */
    static class CursorView extends View {
        private final float density;
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint ripplePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint rippleFillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path arrow = new Path();

        private float cursorX;
        private float cursorY;
        private float overlayAlpha = 1f;
        private float pulse = 0f;
        private float pulseX;
        private float pulseY;

        CursorView(Context c) {
            super(c);
            density = c.getResources().getDisplayMetrics().density;

            // Classic arrow pointer, tip exactly at (0, 0).
            arrow.moveTo(0f, 0f);
            arrow.lineTo(0f, 21f * density);
            arrow.lineTo(5.2f * density, 16.2f * density);
            arrow.lineTo(8.9f * density, 24f * density);
            arrow.lineTo(11.7f * density, 22.7f * density);
            arrow.lineTo(8.0f * density, 14.9f * density);
            arrow.lineTo(14.6f * density, 14.9f * density);
            arrow.close();

            fillPaint.setStyle(Paint.Style.FILL);
            fillPaint.setColor(Color.WHITE);
            strokePaint.setStyle(Paint.Style.STROKE);
            strokePaint.setStrokeWidth(1.8f * density);
            strokePaint.setStrokeJoin(Paint.Join.ROUND);
            strokePaint.setStrokeCap(Paint.Cap.ROUND);
            strokePaint.setColor(Color.argb(230, 6, 12, 20));
            ripplePaint.setStyle(Paint.Style.STROKE);
            ripplePaint.setStrokeWidth(2.1f * density);
            ripplePaint.setColor(Color.WHITE);
            rippleFillPaint.setStyle(Paint.Style.FILL);
            rippleFillPaint.setColor(Color.WHITE);
            setBackgroundColor(Color.TRANSPARENT);
        }

        void setCursor(float x, float y) {
            cursorX = x;
            cursorY = y;
        }

        void setOverlayAlpha(float a) {
            overlayAlpha = Math.max(0f, Math.min(1f, a));
        }

        float getOverlayAlpha() {
            return overlayAlpha;
        }

        void setPulseOrigin(float x, float y) {
            pulseX = x;
            pulseY = y;
        }

        void setPulse(float p) {
            pulse = Math.max(0f, Math.min(1f, p));
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float a = overlayAlpha;
            if (a <= 0.01f) return;

            if (pulse > 0f) {
                float p = Math.min(1f, pulse);
                float radius = (4f + 25f * p) * density;
                float fade = (1f - p) * (1f - p);
                ripplePaint.setColor(Color.argb((int) (200f * fade * a), 255, 255, 255));
                canvas.drawCircle(pulseX, pulseY, radius, ripplePaint);
                rippleFillPaint.setColor(Color.argb((int) (55f * fade * a), 255, 255, 255));
                canvas.drawCircle(pulseX, pulseY, radius * 0.72f, rippleFillPaint);
            }

            // Brief press-in scale during the first 55% of the pulse.
            float press = 0f;
            if (pulse > 0f && pulse < 0.55f) {
                press = (float) Math.sin(Math.PI * (pulse / 0.55f));
            }
            float scale = 1f - 0.18f * press;
            fillPaint.setColor(Color.argb((int) (255f * a), 255, 255, 255));
            strokePaint.setColor(Color.argb((int) (232f * a), 6, 12, 20));

            canvas.save();
            canvas.translate(cursorX, cursorY);
            canvas.scale(scale, scale);
            canvas.drawPath(arrow, strokePaint);
            canvas.drawPath(arrow, fillPaint);
            canvas.restore();
        }
    }
}

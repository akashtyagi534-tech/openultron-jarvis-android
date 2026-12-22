package com.ultron.mobile.automation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;

import androidx.annotation.Nullable;

import com.ultron.mobile.MainActivity;

/**
 * Module 4: a small glowing orb that floats over other apps.
 *
 * Needs the overlay permission (Settings.canDrawOverlays). A tap brings Ultron
 * to the front so you can speak; a drag moves it; a long press removes it.
 * It is a normal foreground service with a visible notification, and it never
 * reads the screen or the microphone by itself.
 */
public class FloatingOrbService extends Service {

    static final String CHANNEL = "jarvis-orb";
    static final int NOTIFICATION_ID = 75;
    static volatile boolean running;

    private WindowManager wm;
    private View orb;
    private WindowManager.LayoutParams params;

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Floating orb", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while the Ultron orb floats over your apps.");
            nm.createNotificationChannel(ch);
            Notification n = new Notification.Builder(this, CHANNEL)
                    .setContentTitle("Ultron orb is showing")
                    .setContentText("Tap it to talk. Long-press it to remove.")
                    .setSmallIcon(android.R.drawable.ic_menu_view)
                    .setOngoing(true)
                    .build();
            startForeground(NOTIFICATION_ID, n);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        running = true;
        if (!Settings.canDrawOverlays(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (orb == null) show();
        return START_STICKY;
    }

    private void show() {
        wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (wm == null) return;
        OrbView v = new OrbView(this);
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = 24;
        params.y = 320;

        final float[] down = new float[2];
        final long[] at = new long[1];
        final boolean[] dragged = new boolean[1];
        v.setOnTouchListener((view, e) -> {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    down[0] = e.getRawX();
                    down[1] = e.getRawY();
                    at[0] = System.currentTimeMillis();
                    dragged[0] = false;
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    float dx = e.getRawX() - down[0];
                    float dy = e.getRawY() - down[1];
                    if (Math.abs(dx) + Math.abs(dy) > 12) dragged[0] = true;
                    params.x += (int) dx;
                    params.y += (int) dy;
                    down[0] = e.getRawX();
                    down[1] = e.getRawY();
                    wm.updateViewLayout(view, params);
                    return true;
                }
                case MotionEvent.ACTION_UP:
                    if (!dragged[0]) {
                        long held = System.currentTimeMillis() - at[0];
                        if (held > 900) {
                            stopSelf();
                        } else {
                            Intent open = new Intent(FloatingOrbService.this, MainActivity.class);
                            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                            open.putExtra("orbVoice", true);
                            startActivity(open);
                        }
                    }
                    return true;
            }
            return false;
        });
        orb = v;
        try {
            wm.addView(orb, params);
        } catch (Exception e) {
            orb = null;
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        if (orb != null && wm != null) {
            try {
                wm.removeView(orb);
            } catch (Exception ignored) {
            }
        }
        orb = null;
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** The orb itself: a soft red core with a thin ring, drawn by hand. */
    static class OrbView extends View {
        private final Paint core = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int size;

        OrbView(Context c) {
            super(c);
            size = Math.round(52 * getResources().getDisplayMetrics().density);
            ring.setStyle(Paint.Style.STROKE);
            ring.setStrokeWidth(2f * getResources().getDisplayMetrics().density);
            ring.setColor(Color.argb(200, 255, 90, 70));
        }

        @Override
        protected void onMeasure(int w, int h) {
            setMeasuredDimension(size, size);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float r = size / 2f;
            core.setShader(new RadialGradient(r, r, r * 0.9f,
                    new int[]{Color.argb(255, 255, 120, 90), Color.argb(220, 255, 42, 31), Color.argb(40, 90, 0, 0)},
                    new float[]{0f, 0.45f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawCircle(r, r, r * 0.82f, core);
            canvas.drawCircle(r, r, r * 0.9f, ring);
            postInvalidateDelayed(60);
        }
    }
}

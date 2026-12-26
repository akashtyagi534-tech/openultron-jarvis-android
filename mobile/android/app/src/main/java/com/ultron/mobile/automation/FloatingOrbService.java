package com.ultron.mobile.automation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.text.TextPaint;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;

import androidx.annotation.Nullable;

import com.ultron.mobile.MainActivity;

import java.util.ArrayList;
import java.util.List;

/**
 * Module 4: a floating orb plus a pass-through HUD transcript overlay.
 *
 * Two windows:
 *  - The HUD overlay is full-screen and uses FLAG_NOT_TOUCHABLE | FLAG_NOT_FOCUSABLE,
 *    so every touch passes straight through to YouTube / Browser / WhatsApp
 *    underneath. It only draws the latest transcript line while the assistant
 *    is active.
 *  - The small orb window is the only tappable part: tap brings the app forward
 *    to talk, drag moves it, long-press removes it.
 *
 * Needs the overlay permission (Settings.canDrawOverlays). A normal foreground
 * service with a visible notification; it never reads the screen or mic itself.
 */
public class FloatingOrbService extends Service {

    private static final String TAG = "FloatingOrbService";
    static final String CHANNEL = "jarvis-orb";
    static final int NOTIFICATION_ID = 75;
    static volatile boolean running;

    public static boolean isRunning() {
        return running;
    }

    private static volatile FloatingOrbService instance;
    private static volatile String hudTitle = "";
    private static volatile String hudLine = "";
    private static volatile boolean hudVisible = false;
    private static volatile int accent = Color.rgb(34, 230, 255);
    private static volatile String voiceState = "IDLE";
    private static volatile boolean visualLoopActive = false;
    private static volatile String visualLoopLabel = "STOP";
    private static volatile Runnable stopLoopListener = null;

    /** HUD transcript lines auto-dismiss after 4.5s instead of staying stuck on screen. */
    private static final long HUD_AUTO_DISMISS_MS = 4500L;
    private static final Object HUD_TIMER_LOCK = new Object();
    private static final Handler HUD_TIMER = new Handler(Looper.getMainLooper());
    private static final Runnable HUD_AUTO_DISMISS = new Runnable() {
        @Override
        public void run() {
            hudVisible = false;
            FloatingOrbService svc = instance;
            if (svc != null) svc.main.post(svc::refreshHud);
        }
    };

    /** Update the orb's live turn-taking state: LISTENING (glowing), THINKING (pulsing), SPEAKING (locked mic). */
    public static void setVoiceState(String state) {
        voiceState = (state == null || state.trim().isEmpty()) ? "IDLE" : state.trim().toUpperCase();
        FloatingOrbService svc = instance;
        if (svc != null) svc.main.post(svc::refreshHud);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private WindowManager wm;
    private View orb;
    private HudView hud;
    private View stopPill;
    private WindowManager.LayoutParams params;
    private WindowManager.LayoutParams hudParams;
    private WindowManager.LayoutParams stopParams;

    public static void setStopLoopListener(Runnable r) {
        stopLoopListener = r;
    }

    /** Live AccessibilityService connection state, so the orb never looks alive while automation is off. */
    public static boolean isAccessibilitySynced() {
        return UltronAccessibilityService.get() != null;
    }

    /** Short, clean Pro Mode status line on the overlay (never raw accessibility label dumps). */
    public static void setLiveStatus(String line, boolean active) {
        voiceState = active ? "THINKING" : "IDLE";
        updateHud("PRO MODE", line == null ? "" : line, "#22e6ff", active && line != null && !line.trim().isEmpty());
    }

    /** Show/hide a crisp 1-tap STOP pill floating over games/apps while Visual Agent runs. */
    public static void setVisualLoopActive(boolean active, String label) {
        visualLoopActive = active;
        visualLoopLabel = (label == null || label.trim().isEmpty()) ? "STOP" : label.trim();
        FloatingOrbService svc = instance;
        if (svc != null) svc.main.post(svc::syncStopPill);
    }

    /** Called from the plugin when the voice loop has a transcript line. */
    public static void updateHud(String title, String line, String colorHex, boolean visible) {
        hudTitle = title == null ? "" : title;
        hudLine = line == null ? "" : line;
        hudVisible = visible;
        if (colorHex != null && !colorHex.trim().isEmpty()) {
            try {
                accent = Color.parseColor(colorHex.trim());
            } catch (Exception e) {
                Log.w(TAG, "Invalid orb accent color: " + colorHex, e);
            }
        }
        synchronized (HUD_TIMER_LOCK) {
            HUD_TIMER.removeCallbacks(HUD_AUTO_DISMISS);
            if (visible) HUD_TIMER.postDelayed(HUD_AUTO_DISMISS, HUD_AUTO_DISMISS_MS);
        }
        FloatingOrbService svc = instance;
        if (svc != null) svc.main.post(svc::refreshHud);
    }

    private void refreshHud() {
        if (hud != null) {
            hud.invalidate();
        }
        if (orb != null) orb.invalidate();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Floating orb", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while the Ultron orb floats over your apps.");
            nm.createNotificationChannel(ch);
            Notification n = new Notification.Builder(this, CHANNEL)
                    .setContentTitle("J.A.R.V.I.S. orb active")
                    .setContentText("Tap to talk across apps. Long-press to remove.")
                    .setSmallIcon(android.R.drawable.ic_menu_view)
                    .setOngoing(true)
                    .build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        running = true;
        KeepAliveWatchdog.setDesiredServices(JarvisVoiceService.isRunning(), true);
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
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;

        // 1. Pass-through transcript HUD: touches go to the app underneath.
        hud = new HudView(this);
        hudParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                type,
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
                        | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        hudParams.gravity = Gravity.TOP | Gravity.START;
        try {
            wm.addView(hud, hudParams);
        } catch (Exception e) {
            Log.w(TAG, "Failed to add HUD overlay window", e);
            hud = null;
            hudParams = null;
        }

        // 2. The only tappable window: the small orb.
        OrbView v = new OrbView(this);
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
                            // Tap-to-interrupt: if assistant is speaking, immediately barge in!
                            if (JarvisVoiceService.isSpeaking()) {
                                JarvisVoiceService.triggerBargeIn();
                            }
                            boolean hasMic = androidx.core.content.ContextCompat.checkSelfPermission(
                                    FloatingOrbService.this, android.Manifest.permission.RECORD_AUDIO)
                                    == android.content.pm.PackageManager.PERMISSION_GRANTED;
                            if (hasMic && JarvisVoiceService.isRunning()) {
                                // Stay INSIDE WhatsApp / Instagram / any app — listen directly in place!
                                JarvisVoiceService.triggerListenNow();
                                if (!isAccessibilitySynced()) {
                                    updateHud(JarvisVoiceService.assistantName(),
                                            "Sun raha hoon — (Accessibility OFF: Settings > Ultron ON karein)",
                                            "#ff5a76", true);
                                }
                            } else if (hasMic) {
                                // Try starting background voice listener in place without leaving the active app.
                                try {
                                    Intent svc = new Intent(FloatingOrbService.this, JarvisVoiceService.class);
                                    svc.putExtra("listenNow", true);
                                    startForegroundService(svc);
                                    updateHud(JarvisVoiceService.assistantName(), "Sun raha hoon…", "#22e6ff", true);
                                } catch (Exception startErr) {
                                    Log.w(TAG, "In-place background voice start blocked; opening app", startErr);
                                    Intent open = new Intent(FloatingOrbService.this, MainActivity.class);
                                    open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                                    open.putExtra("orbVoice", true);
                                    startActivity(open);
                                }
                            } else {
                                Intent open = new Intent(FloatingOrbService.this, MainActivity.class);
                                open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                                open.putExtra("orbVoice", true);
                                startActivity(open);
                            }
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
            Log.w(TAG, "Failed to add floating orb overlay window", e);
            orb = null;
            stopSelf();
        }
        syncStopPill();
    }

    private void syncStopPill() {
        if (wm == null) return;
        if (!visualLoopActive) {
            if (stopPill != null) {
                try {
                    wm.removeView(stopPill);
                } catch (Exception ignored) {
                }
                stopPill = null;
                stopParams = null;
            }
            return;
        }
        if (stopPill != null) return;
        float d = getResources().getDisplayMetrics().density;
        android.widget.TextView pill = new android.widget.TextView(this);
        pill.setText("■ " + (visualLoopLabel.length() > 14 ? visualLoopLabel.substring(0, 14) : visualLoopLabel));
        pill.setTextColor(Color.WHITE);
        pill.setTextSize(12f);
        pill.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        int padH = Math.round(14 * d);
        int padV = Math.round(8 * d);
        pill.setPadding(padH, padV, padH, padV);
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(Color.argb(235, 220, 38, 60));
        bg.setCornerRadius(999f);
        bg.setStroke(Math.round(1.5f * d), Color.argb(220, 255, 190, 195));
        pill.setBackground(bg);
        pill.setOnClickListener(view -> {
            visualLoopActive = false;
            syncStopPill();
            Runnable cb = stopLoopListener;
            if (cb != null) cb.run();
        });
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        stopParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        stopParams.gravity = Gravity.TOP | Gravity.END;
        stopParams.x = Math.round(16 * d);
        stopParams.y = Math.round(330 * d);
        stopPill = pill;
        try {
            wm.addView(stopPill, stopParams);
        } catch (Exception e) {
            stopPill = null;
            stopParams = null;
        }
    }

    @Override
    public void onDestroy() {
        running = false;
        if (instance == this) instance = null;
        if (wm != null) {
            if (stopPill != null) {
                try {
                    wm.removeView(stopPill);
                } catch (Exception ignored) {
                }
            }
            if (hud != null) {
                try {
                    wm.removeView(hud);
                } catch (Exception ignored) {
                }
            }
            if (orb != null) {
                try {
                    wm.removeView(orb);
                } catch (Exception ignored) {
                }
            }
        }
        stopPill = null;
        stopParams = null;
        hud = null;
        orb = null;
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** The orb itself: a soft accent core with a thin ring, drawn by hand. */
    static class OrbView extends View {
        private final Paint core = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int size;

        OrbView(Context c) {
            super(c);
            size = Math.round(52 * getResources().getDisplayMetrics().density);
            ring.setStyle(Paint.Style.STROKE);
            ring.setStrokeWidth(2f * getResources().getDisplayMetrics().density);
        }

        @Override
        protected void onMeasure(int w, int h) {
            setMeasuredDimension(size, size);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            float r = size / 2f;
            String st = FloatingOrbService.voiceState;
            long t = android.os.SystemClock.uptimeMillis();
            float pulse = (float) (0.5 + 0.5 * Math.sin(t / 180.0));
            int base = FloatingOrbService.accent;
            boolean accessibilityLive = FloatingOrbService.isAccessibilitySynced();
            if (!accessibilityLive) {
                // Synced with AccessibilityService.get(): dim neutral orb when automation is disconnected.
                base = Color.rgb(120, 128, 145);
            } else if ("SPEAKING".equals(st)) {
                // Locked-mic indicator: warm rose/crimson ring so Boss sees mic is locked during TTS.
                base = Color.rgb(255, 72, 118);
            } else if ("THINKING".equals(st)) {
                // Pulsing amber/gold double-ring while AI thinks.
                base = Color.rgb(255, 197, 49);
            }
            int br = Math.min(255, Color.red(base) + 35);
            int bg = Math.min(255, Color.green(base) + 35);
            int bb = Math.min(255, Color.blue(base) + 35);
            int bright = Color.rgb(br, bg, bb);
            int dim = Color.argb(40, Color.red(base) / 3, Color.green(base) / 3, Color.blue(base) / 3);
            float coreRadius = "LISTENING".equals(st)
                    ? r * (0.76f + 0.08f * pulse)
                    : "THINKING".equals(st)
                            ? r * (0.68f + 0.12f * pulse)
                            : r * 0.78f;
            core.setShader(new RadialGradient(r, r, r * 0.92f,
                    new int[]{bright, Color.argb(235, Color.red(base), Color.green(base), Color.blue(base)), dim},
                    new float[]{0f, 0.45f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawCircle(r, r, coreRadius, core);
            if ("THINKING".equals(st)) {
                ring.setStrokeWidth(2.4f * getResources().getDisplayMetrics().density);
                ring.setColor(Color.argb((int) (110 + 130 * pulse), Color.red(base), Color.green(base), Color.blue(base)));
                canvas.drawCircle(r, r, r * (0.72f + 0.22f * pulse), ring);
            } else if ("SPEAKING".equals(st)) {
                // Solid locked outer ring + tiny white lock bar in center.
                float d = getResources().getDisplayMetrics().density;
                ring.setStrokeWidth(3.2f * d);
                ring.setColor(Color.argb(245, 255, 110, 145));
                canvas.drawCircle(r, r, r * 0.89f, ring);
                Paint lockPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
                lockPaint.setColor(Color.WHITE);
                lockPaint.setStyle(Paint.Style.FILL);
                canvas.drawRoundRect(new RectF(r - 6f * d, r - 2f * d, r + 6f * d, r + 7f * d), 2f * d, 2f * d, lockPaint);
                Paint shackle = new Paint(Paint.ANTI_ALIAS_FLAG);
                shackle.setColor(Color.WHITE);
                shackle.setStyle(Paint.Style.STROKE);
                shackle.setStrokeWidth(2f * d);
                canvas.drawArc(new RectF(r - 4f * d, r - 8f * d, r + 4f * d, r + 1f * d), 180, 180, false, shackle);
            } else {
                ring.setStrokeWidth((("LISTENING".equals(st) ? 2.6f : 2f)) * getResources().getDisplayMetrics().density);
                ring.setColor(Color.argb("LISTENING".equals(st) ? 240 : 200, Color.red(base), Color.green(base), Color.blue(base)));
                canvas.drawCircle(r, r, r * ("LISTENING".equals(st) ? 0.90f + 0.04f * pulse : 0.9f), ring);
            }
            if (!accessibilityLive) {
                ring.setStrokeWidth(1.6f * getResources().getDisplayMetrics().density);
                ring.setColor(Color.argb(150, 170, 176, 190));
                canvas.drawLine(r * 0.66f, r * 0.66f, r * 1.34f, r * 1.34f, ring);
            }
            // Live mic-service health dot (green = BG listener alive, amber = mic error, grey = OFF).
            float d = getResources().getDisplayMetrics().density;
            boolean micRunning = JarvisVoiceService.isRunning();
            boolean micErr = !JarvisVoiceService.lastMicError().isEmpty();
            Paint dot = new Paint(Paint.ANTI_ALIAS_FLAG);
            dot.setStyle(Paint.Style.FILL);
            dot.setColor(micRunning
                    ? (micErr ? Color.rgb(255, 197, 49) : Color.rgb(61, 255, 168))
                    : Color.rgb(120, 128, 145));
            canvas.drawCircle(size - 9f * d, size - 9f * d, 5f * d, dot);
            dot.setStyle(Paint.Style.STROKE);
            dot.setStrokeWidth(1.4f * d);
            dot.setColor(Color.argb(220, 8, 12, 20));
            canvas.drawCircle(size - 9f * d, size - 9f * d, 5f * d, dot);
            // Battery saver: throttle orb redraw to 1 Hz while IDLE, 60ms (~16 fps) while active.
            long nextDelay = "IDLE".equals(st) ? 1000L : 60L;
            postInvalidateDelayed(nextDelay);
        }
    }

    /**
     * Full-screen transparent overlay. Draws nothing unless there is a live
     * transcript line; because the window is NOT_TOUCHABLE every tap/drag goes
     * through to whatever app is underneath.
     */
    static class HudView extends View {
        private final TextPaint titlePaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        private final TextPaint linePaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        private final Paint panel = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint border = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint bar = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float density;

        HudView(Context c) {
            super(c);
            density = getResources().getDisplayMetrics().density;
            titlePaint.setColor(Color.WHITE);
            titlePaint.setTextSize(11f * density);
            titlePaint.setLetterSpacing(0.18f);
            titlePaint.setFakeBoldText(true);
            linePaint.setColor(Color.WHITE);
            linePaint.setTextSize(15f * density);
            panel.setColor(Color.argb(205, 6, 8, 14));
            border.setStyle(Paint.Style.STROKE);
            border.setStrokeWidth(1f * density);
            bar.setStyle(Paint.Style.FILL);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            boolean visible = hudVisible && !(hudLine.trim().isEmpty() && hudTitle.trim().isEmpty());
            if (!visible) return;
            int w = getWidth();
            if (w <= 0) return;
            float margin = 14f * density;
            float pad = 12f * density;
            float maxTextW = w - margin * 2 - pad * 2 - 6f * density;
            List<String> lines = wrap(hudLine, linePaint, maxTextW, 4);
            float lineH = linePaint.getTextSize() * 1.3f;
            float titleH = titlePaint.getTextSize() * 1.6f;
            float panelW = w - margin * 2;
            float panelH = pad * 2 + titleH + Math.max(1, lines.size()) * lineH;
            float top = 86f * density;
            RectF r = new RectF(margin, top, margin + panelW, top + panelH);
            float rad = 18f * density;
            canvas.drawRoundRect(r, rad, rad, panel);
            border.setColor(Color.argb(150, Color.red(accent), Color.green(accent), Color.blue(accent)));
            canvas.drawRoundRect(r, rad, rad, border);
            bar.setColor(Color.argb(230, Color.red(accent), Color.green(accent), Color.blue(accent)));
            canvas.drawRoundRect(new RectF(margin + pad, top + pad, margin + pad + 3f * density, top + panelH - pad), 2f * density, 2f * density, bar);
            float x = margin + pad + 10f * density;
            float y = top + pad + titlePaint.getTextSize();
            titlePaint.setColor(Color.argb(235, Color.red(accent), Color.green(accent), Color.blue(accent)));
            canvas.drawText(hudTitle.toUpperCase(), x, y, titlePaint);
            y += titleH - titlePaint.getTextSize() * 0.3f;
            linePaint.setColor(Color.WHITE);
            for (String line : lines) {
                y += lineH;
                canvas.drawText(line, x, y, linePaint);
            }
        }

        private static List<String> wrap(String text, TextPaint paint, float maxW, int maxLines) {
            List<String> out = new ArrayList<>();
            String rest = text == null ? "" : text.replace('\n', ' ').trim();
            if (rest.isEmpty()) {
                out.add("");
                return out;
            }
            int guard = 0;
            while (!rest.isEmpty() && out.size() < maxLines && guard++ < 20) {
                int count = paint.breakText(rest, true, maxW, null);
                if (count <= 0) break;
                if (count >= rest.length()) {
                    out.add(rest);
                    rest = "";
                } else {
                    int sp = rest.lastIndexOf(' ', count);
                    int cut = sp > count / 2 ? sp : count;
                    out.add(rest.substring(0, cut).trim());
                    rest = rest.substring(cut).trim();
                }
            }
            if (!rest.isEmpty() && !out.isEmpty()) {
                String last = out.remove(out.size() - 1);
                out.add(last.length() > 1 ? last.substring(0, last.length() - 1) + "…" : "…");
            }
            return out;
        }
    }
}

package com.ultron.mobile.automation;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.json.JSONObject;

/**
 * Module 1: the hands-free listener.
 *
 * A microphone-typed foreground service with three user-selectable modes:
 *  - ON:    passive AudioRecord VAD gate in standby. Only after speech is
 *           detected (or a manual mic tap) does a one-shot SpeechRecognizer
 *           start; the wake word is still required before a command runs.
 *  - QUIET: same passive AudioRecord gate, silent standby until speech.
 *  - SHAKE: no microphone waiting at all. A double shake of the accelerometer
 *           wakes the assistant, then it listens for 15 seconds without needing
 *           the wake word.
 *
 * There is NO permanent SpeechRecognizer restart loop: each capture is one
 * cycle, then the recognizer is released and the service returns to standby.
 * After one command + answer it returns to passive standby (wake word or
 * manual tap needed again).
 *
 * The assistant name (default "Jarvis") is configurable. Wake-word matching is
 * fuzzy (Levenshtein) so speech-to-text mishearings like "altol"/"jarvish"
 * still wake it.
 */
public class JarvisVoiceService extends Service implements RecognitionListener, SensorEventListener {

    private static final String TAG = "JarvisVoiceService";
    static final String CHANNEL = "jarvis-voice";
    static final int NOTIFICATION_ID = 74;

    public interface Consumer {
        void onCommand(String text);
    }

    private static final String MODE_ON = "ON";
    private static final String MODE_QUIET = "QUIET";
    private static final String MODE_SHAKE = "SHAKE";
    private static final long SHAKE_FOLLOW_UP_MS = 15_000L;
    private static final long ACTIVE_ACTION_FOLLOW_UP_MS = 20_000L;
    private static final ExecutorService NATIVE_CMD_EXEC = Executors.newSingleThreadExecutor();
    private static final ExecutorService INSTANT_NAV_EXEC = Executors.newSingleThreadExecutor();
    // Paired with JS 100ms tail => ~550ms strict half-duplex cooldown after TTS finishes.
    private static final long TTS_TAIL_BUFFER_MS = 450L;
    private static final long BARGE_IN_GRACE_MS = 350L;
    private static final double BARGE_IN_RMS = 1800.0;
    private static final int BARGE_IN_FRAMES = 3;

    public static final String STATE_IDLE = "IDLE";
    public static final String STATE_LISTENING = "LISTENING";
    public static final String STATE_THINKING = "THINKING";
    public static final String STATE_SPEAKING = "SPEAKING";

    private static final String[] JARVIS_VARIANTS = {
            "jarvis", "jarvish", "jarviss", "jarvus", "jarves", "jarvas",
            "jarviz", "jarvies", "jarwish", "jervish", "jervis", "jarvi",
            "jara", "jar", "जार्विस", "जार्विश", "जार्वेस", "जारा", "जार"
    };
    private static final String[] ULTRON_VARIANTS = {
            "ultron", "ultrons", "ultran", "altron", "altol", "alltron", "all tron",
            "ul tron", "ultra on", "ऑल्ट्रॉन"
    };

    private static volatile Consumer hook;
    private static volatile Consumer partialHook;
    private static volatile Runnable bargeInHook;
    private static volatile boolean running;
    private static volatile boolean wakeWord = true;
    private static volatile String lastHeard = "";
    private static volatile String lastPartialSent = "";
    private static volatile String lastMicError = "";
    private static volatile String assistantName = "Jarvis";
    private static volatile String listenMode = MODE_ON;
    private static volatile boolean shakeEnabled = false;
    private static volatile double shakeThreshold = 12.5;
    private static volatile boolean speaking = false;
    private static volatile boolean pausedForOneShot = false;
    private static volatile String voiceState = STATE_IDLE;
    private static volatile JarvisVoiceService instance;

    public static void setHook(Consumer c) {
        hook = c;
    }

    public static void setPartialHook(Consumer c) {
        partialHook = c;
    }

    public static void setBargeInHook(Runnable r) {
        bargeInHook = r;
    }

    /** Immediately interrupt TTS playback (native Edge TTS + JS TTS) and switch straight to listening. */
    public static void triggerBargeIn() {
        EdgeTtsPlugin.stopPlaybackNow();
        Runnable cb = bargeInHook;
        if (cb != null) {
            try {
                cb.run();
            } catch (Exception ignored) {
            }
        }
        speaking = false;
        JarvisVoiceService svc = instance;
        if (svc == null) return;
        svc.handler.post(() -> {
            if (svc.stopped) return;
            if (svc.nativeTts != null) {
                try {
                    svc.nativeTts.stop();
                } catch (Exception ignored) {
                }
            }
            svc.stopBargeInMonitor();
            svc.stopQuietGate();
            svc.releaseRecognizer();
            svc.followUpUntil = System.currentTimeMillis() + ACTIVE_ACTION_FOLLOW_UP_MS;
            svc.handler.removeCallbacks(svc.restartRunnable);
            FloatingOrbService.updateHud(assistantName, "Sun raha hoon…", "#22e6ff", true);
            svc.setVoiceStateInternal(STATE_LISTENING);
            svc.beginRecognition();
        });
    }

    public static boolean isRunning() {
        return running;
    }

    public static void setWakeWord(boolean on) {
        wakeWord = on;
        notifyUpdate();
    }

    public static boolean wakeWord() {
        return wakeWord;
    }

    public static String lastHeard() {
        return lastHeard;
    }

    public static String lastMicError() {
        return lastMicError == null ? "" : lastMicError;
    }

    public static String assistantName() {
        return assistantName;
    }

    public static void setAssistantName(String name) {
        String clean = sanitizeName(name);
        assistantName = clean;
        notifyUpdate();
    }

    public static String listenMode() {
        return listenMode;
    }

    public static void setListenMode(String mode) {
        listenMode = normalizeMode(mode);
        notifyUpdate();
    }

    public static void setShakeConfig(boolean enabled, String sensitivity) {
        shakeEnabled = enabled;
        String s = sensitivity == null ? "medium" : sensitivity.trim().toLowerCase(Locale.ROOT);
        if ("high".equals(s)) shakeThreshold = 9.5;
        else if ("low".equals(s)) shakeThreshold = 16.0;
        else shakeThreshold = 12.5;
        JarvisVoiceService svc = instance;
        if (svc != null) {
            svc.handler.post(() -> {
                if (enabled || MODE_SHAKE.equals(listenMode)) svc.registerSensor();
                else svc.unregisterSensor();
            });
        }
    }

    public static boolean isShakeEnabled() {
        return shakeEnabled;
    }

    private static void setVoiceStateInternal(String state) {
        voiceState = state;
        FloatingOrbService.setVoiceState(state);
    }

    /** Mute/unmute while the web layer speaks TTS so the loop never hears itself. */
    public static void setSpeaking(boolean on) {
        speaking = on;
        setVoiceStateInternal(on ? STATE_SPEAKING : STATE_IDLE);
        JarvisVoiceService svc = instance;
        if (svc != null) svc.handler.post(() -> svc.onSpeakingChanged(on));
    }

    /** Temporarily pause continuous recognition so War Room / push-to-talk listenOnce gets exclusive mic. */
    public static void pauseForOneShot(boolean pause) {
        pausedForOneShot = pause;
        JarvisVoiceService svc = instance;
        if (svc == null) return;
        svc.handler.post(() -> {
            if (pause) {
                svc.handler.removeCallbacks(svc.restartRunnable);
                svc.stopBargeInMonitor();
                svc.stopQuietGate();
                svc.releaseRecognizer();
                svc.abandonFocus();
            } else if (!svc.stopped && running && !speaking) {
                svc.restartLater(TTS_TAIL_BUFFER_MS);
            }
        });
    }

    public static String voiceState() {
        return voiceState;
    }

    public static void extendFollowUpWindow(long durationMs) {
        JarvisVoiceService svc = instance;
        if (svc != null) {
            svc.followUpUntil = Math.max(svc.followUpUntil, System.currentTimeMillis() + Math.max(3000L, durationMs));
        }
    }

    /** Trigger immediate in-place listening over WhatsApp / Instagram / any app (orb tap). */
    public static void triggerListenNow() {
        JarvisVoiceService svc = instance;
        if (svc == null) return;
        svc.handler.post(() -> {
            if (svc.stopped) return;
            speaking = false;
            pausedForOneShot = false;
            svc.followUpUntil = System.currentTimeMillis() + ACTIVE_ACTION_FOLLOW_UP_MS;
            svc.handler.removeCallbacks(svc.restartRunnable);
            svc.stopQuietGate();
            svc.releaseRecognizer();
            FloatingOrbService.updateHud(assistantName, "Sun raha hoon…", "#22e6ff", true);
            svc.beginRecognition();
        });
    }

    public static boolean isSpeaking() {
        return speaking;
    }

    private static void notifyUpdate() {
        JarvisVoiceService svc = instance;
        if (svc != null) svc.handler.post(svc::updateNotification);
    }

    private static String sanitizeName(String raw) {
        if (raw == null) return "Jarvis";
        String clean = raw.replaceAll("[\\u0000-\\u001f<>\"'`]", "").replaceAll("\\s+", " ").trim();
        if (clean.isEmpty()) return "Jarvis";
        return clean.length() > 24 ? clean.substring(0, 24) : clean;
    }

    private static String normalizeMode(String raw) {
        if (raw == null) return MODE_ON;
        String up = raw.trim().toUpperCase(Locale.ROOT);
        if (MODE_QUIET.equals(up) || MODE_SHAKE.equals(up)) return up;
        return MODE_ON;
    }

    private SpeechRecognizer recognizer;
    private int recognizerGen;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean stopped;
    private boolean recognizing;
    private String lastDispatched = "";
    private long lastDispatchedAt;
    private long lastStartAt;
    private int restartAttempts;
    private long followUpUntil;
    private PowerManager.WakeLock cmdWakeLock;
    private static PowerManager.WakeLock screenWakeLock;
    private volatile boolean sleepingMode = false;
    private TextToSpeech nativeTts;
    private volatile boolean nativeTtsReady = false;

    private void initNativeTts() {
        if (nativeTts != null) return;
        try {
            nativeTts = new TextToSpeech(getApplicationContext(), status -> {
                if (status == TextToSpeech.SUCCESS && nativeTts != null) {
                    try {
                        nativeTts.setLanguage(new Locale("en", "IN"));
                        nativeTts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                            @Override
                            public void onStart(String utteranceId) {
                                speaking = true;
                                setVoiceStateInternal(STATE_SPEAKING);
                            }

                            @Override
                            public void onDone(String utteranceId) {
                                speaking = false;
                                handler.post(() -> onSpeakingChanged(false));
                            }

                            @Override
                            public void onError(String utteranceId) {
                                speaking = false;
                                handler.post(() -> onSpeakingChanged(false));
                            }
                        });
                        nativeTtsReady = true;
                    } catch (Exception ignored) {
                    }
                }
            });
        } catch (Exception e) {
            Log.w(TAG, "Native TTS init skipped", e);
        }
    }

    private void speakNativeFeedback(String text) {
        if (text == null || text.trim().isEmpty() || !nativeTtsReady || nativeTts == null) return;
        handler.post(() -> {
            if (stopped) return;
            try {
                speaking = true;
                stopBargeInMonitor();
                stopQuietGate();
                releaseRecognizer();
                setVoiceStateInternal(STATE_SPEAKING);
                Bundle params = new Bundle();
                params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
                nativeTts.speak(text.trim(), TextToSpeech.QUEUE_FLUSH, params,
                        "ultron-native-" + System.currentTimeMillis());
            } catch (Exception e) {
                speaking = false;
                onSpeakingChanged(false);
            }
        });
    }

    // Temporary mute of Android recognizer chime ("tok-tok") during startListening().
    // CRITICAL: NEVER mute STREAM_MUSIC here — muting STREAM_MUSIC causes cut-cut TTS audio!
    private static final int[] BEEP_STREAMS = {
            AudioManager.STREAM_SYSTEM,
            AudioManager.STREAM_NOTIFICATION
    };
    private boolean beepMuted;
    private final boolean[] streamMutedByUs = new boolean[BEEP_STREAMS.length];
    private final Runnable restoreBeepRunnable = this::restoreBeepStreams;

    private void muteBeepStreamsBriefly() {
        handler.removeCallbacks(restoreBeepRunnable);
        if (!beepMuted) {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                for (int i = 0; i < BEEP_STREAMS.length; i++) {
                    streamMutedByUs[i] = false;
                    try {
                        if (!am.isStreamMute(BEEP_STREAMS[i])) {
                            am.adjustStreamVolume(BEEP_STREAMS[i], AudioManager.ADJUST_MUTE, 0);
                            streamMutedByUs[i] = true;
                        }
                    } catch (SecurityException | IllegalArgumentException ignored) {
                    }
                }
                beepMuted = true;
            }
        }
        // Always schedule a safety restore so device audio is never left muted.
        handler.postDelayed(restoreBeepRunnable, 550L);
    }

    private void restoreBeepStreams() {
        handler.removeCallbacks(restoreBeepRunnable);
        if (!beepMuted) return;
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            for (int i = 0; i < BEEP_STREAMS.length; i++) {
                if (streamMutedByUs[i]) {
                    try {
                        am.adjustStreamVolume(BEEP_STREAMS[i], AudioManager.ADJUST_UNMUTE, 0);
                    } catch (SecurityException | IllegalArgumentException ignored) {
                    }
                    streamMutedByUs[i] = false;
                }
            }
        }
        beepMuted = false;
    }

    /** Check whether a Bluetooth SCO / BLE headset microphone is connected (no BLUETOOTH_CONNECT needed). */
    public static boolean hasBluetoothInputDevice(Context ctx) {
        try {
            AudioManager am = (AudioManager) ctx.getApplicationContext().getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            AudioDeviceInfo[] inputs = am.getDevices(AudioManager.GET_DEVICES_INPUTS);
            for (AudioDeviceInfo d : inputs) {
                int type = d.getType();
                if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) return true;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && type == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                    return true;
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Bluetooth input device check failed", e);
        }
        return false;
    }

    private void acquireCmdWakeLock() {
        try {
            if (cmdWakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    cmdWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jarvis:cmd-wake");
                    cmdWakeLock.setReferenceCounted(false);
                }
            }
            if (cmdWakeLock != null) cmdWakeLock.acquire(15_000L);
        } catch (Exception e) {
            Log.w(TAG, "Failed to acquire command WakeLock", e);
        }
    }

    private void releaseCmdWakeLock() {
        try {
            if (cmdWakeLock != null && cmdWakeLock.isHeld()) cmdWakeLock.release();
        } catch (Exception e) {
            Log.w(TAG, "Failed to release command WakeLock", e);
        }
    }

    /** Bounded screen wake-up (auto-releases after 4s so battery never leaks). */
    @SuppressWarnings("deprecation")
    public static void wakeScreenAndBringForward(Context ctx) {
        if (ctx == null) return;
        Context app = ctx.getApplicationContext();
        try {
            PowerManager pm = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                if (screenWakeLock == null) {
                    screenWakeLock = pm.newWakeLock(
                            PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                            "jarvis:screen-wake");
                    screenWakeLock.setReferenceCounted(false);
                }
                screenWakeLock.acquire(4_000L);
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed to acquire screen WakeLock", e);
        }
        try {
            Intent launch = app.getPackageManager().getLaunchIntentForPackage(app.getPackageName());
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
                        | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                app.startActivity(launch);
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed to bring MainActivity forward on wake", e);
        }
    }

    public static void releaseScreenWakeLock() {
        try {
            if (screenWakeLock != null && screenWakeLock.isHeld()) screenWakeLock.release();
        } catch (Exception e) {
            Log.w(TAG, "Failed to release screen WakeLock", e);
        }
    }

    public static void sleepIfRunning() {
        JarvisVoiceService inst = instance;
        if (inst != null) inst.enterSleepMode();
    }

    /**
     * Reuse the existing on-device TextToSpeech engine for offline device event
     * announcements (charger, battery low/full, headset, Bluetooth). Returns true
     * only when the running service accepted the utterance.
     */
    public static boolean speakEvent(Context ctx, String text) {
        JarvisVoiceService inst = instance;
        if (inst == null || text == null || text.trim().isEmpty()) return false;
        if (!inst.nativeTtsReady || inst.nativeTts == null || inst.stopped) return false;
        final String clean = text.trim();
        inst.handler.post(() -> {
            if (inst.nativeTts == null || !inst.nativeTtsReady) return;
            try {
                Bundle params = new Bundle();
                params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
                inst.nativeTts.speak(clean, TextToSpeech.QUEUE_ADD, params, "ultron-evt-" + System.currentTimeMillis());
            } catch (Exception ignored) {
            }
        });
        return true;
    }

    private DeviceEventReceiver deviceEventReceiver;

    /** Quiet sleep mode: pauses listener, cancels watchdog restart, releases all WakeLocks. */
    private void enterSleepMode() {
        handler.post(() -> {
            if (sleepingMode && stopped) return;
            sleepingMode = true;
            stopped = true;
            running = false;
            KeepAliveWatchdog.setDesiredServices(false, FloatingOrbService.isRunning());
            handler.removeCallbacks(restartRunnable);
            stopBargeInMonitor();
            stopQuietGate();
            releaseRecognizer();
            abandonFocus();
            unregisterSensor();
            releaseCmdWakeLock();
            releaseScreenWakeLock();
            FloatingOrbService.updateHud(assistantName, "Sleeping — tap orb to wake.", "#94a3b8", true);
            Consumer c = hook;
            if (c != null) c.onCommand("__SLEEP__");
            setVoiceStateInternal(STATE_IDLE);
            if (nativeTtsReady && nativeTts != null) {
                try {
                    Bundle params = new Bundle();
                    params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
                    nativeTts.speak("Sleeping.", TextToSpeech.QUEUE_FLUSH, params, "ultron-sleep");
                } catch (Exception ignored) {
                }
            }
            // Give short TTS ack a moment, then stop the foreground microphone service cleanly.
            handler.postDelayed(() -> {
                if (sleepingMode) stopSelf();
            }, nativeTtsReady ? 900L : 80L);
        });
    }

    // QUIET mode energy gate
    private volatile boolean gateActive;
    private volatile boolean gateStop;
    private volatile AudioRecord gateRecord;
    // Consecutive AudioRecord init/read failures: back off and stop retrying so a
    // busy/unavailable mic can never turn into a rapid mic-indicator flicker loop.
    private volatile int gateFailures;
    private Thread gateThread;

    // Continuous full-duplex barge-in acoustic monitor (active ONLY while speaking == true)
    private volatile boolean bargeActive;
    private volatile boolean bargeStop;
    private volatile AudioRecord bargeRecord;
    private Thread bargeThread;

    // SHAKE mode accelerometer
    private SensorManager sensorManager;
    private boolean sensorRegistered;
    private long lastShakePeakAt;
    private long shakeWindowStart;
    private int shakePeaks;

    /** Always returns to passive standby, never straight back into SpeechRecognizer. */
    private final Runnable restartRunnable = new Runnable() {
        @Override
        public void run() {
            startStandby();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        initNativeTts();
        try {
            deviceEventReceiver = new DeviceEventReceiver();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(deviceEventReceiver, DeviceEventReceiver.buildDynamicFilter(), Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(deviceEventReceiver, DeviceEventReceiver.buildDynamicFilter());
            }
        } catch (Exception ignored) {
            deviceEventReceiver = null;
        }
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Jarvis voice", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while the hands-free listener is on.");
            nm.createNotificationChannel(ch);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } else {
                startForeground(NOTIFICATION_ID, buildNotification());
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String prevMode = listenMode;
        boolean wasRunning = running && !stopped;
        boolean listenNow = false;
        if (intent != null) {
            if (intent.hasExtra("wakeWord")) wakeWord = intent.getBooleanExtra("wakeWord", true);
            if (intent.hasExtra("listenMode")) listenMode = normalizeMode(intent.getStringExtra("listenMode"));
            if (intent.hasExtra("assistantName")) assistantName = sanitizeName(intent.getStringExtra("assistantName"));
            if (intent.hasExtra("shakeEnabled")) {
                setShakeConfig(intent.getBooleanExtra("shakeEnabled", shakeEnabled),
                        intent.getStringExtra("shakeSensitivity"));
            }
            listenNow = intent.getBooleanExtra("listenNow", false);
        }
        sleepingMode = false;
        stopped = false;
        running = true;
        KeepAliveWatchdog.setDesiredServices(true, FloatingOrbService.isRunning());
        if (listenNow) {
            updateNotification();
            triggerListenNow();
            return START_STICKY;
        }
        // Single-instance guard: avoid tearing down and restarting SpeechRecognizer on redundant start intents.
        if (wasRunning && prevMode.equals(listenMode)
                && (recognizing || gateActive || speaking || STATE_THINKING.equals(voiceState) || MODE_SHAKE.equals(listenMode))) {
            updateNotification();
            return START_STICKY;
        }
        applyMode();
        return START_STICKY;
    }

    private Notification buildNotification() {
        String name = sanitizeName(assistantName);
        String text;
        if (MODE_QUIET.equals(listenMode)) {
            text = wakeWord
                    ? "Quiet standby: bolo \"" + name + " …\"."
                    : "Quiet standby: bolne par sununga.";
        } else if (MODE_SHAKE.equals(listenMode)) {
            text = "Shake mode: phone ko do baar hilao, phir 8 second tak bolo.";
        } else {
            text = wakeWord ? "Standby: say \"" + name + " …\" to give a command." : "Standby: speak your command.";
        }
        return new Notification.Builder(this, CHANNEL)
                .setContentTitle(name + " standby")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .build();
    }

    private void updateNotification() {
        if (stopped) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            try {
                nm.notify(NOTIFICATION_ID, buildNotification());
            } catch (Exception e) {
                Log.w(TAG, "Failed to update voice notification", e);
            }
        }
    }

    /** Re-arm passive standby after a start request or a mode change. Runs on the main looper. */
    private void applyMode() {
        handler.removeCallbacks(restartRunnable);
        stopBargeInMonitor();
        stopQuietGate();
        releaseRecognizer();
        unregisterSensor();
        followUpUntil = 0;
        restartAttempts = 0;
        setVoiceStateInternal(STATE_IDLE);
        updateNotification();
        if (stopped) return;
        if (MODE_SHAKE.equals(listenMode)) {
            registerSensor();
            // No microphone waiting: a double shake starts active listening.
            return;
        }
        if (shakeEnabled) {
            registerSensor();
        }
        startStandby();
    }

    // AudioFocus for clean half-duplex turn-taking (TTS vs SpeechRecognizer)
    private AudioFocusRequest focusRequest;
    private boolean hasFocus;
    private volatile short[] lastGatePcm;
    private volatile byte[] lastRecognizedBuffer;

    private void requestFocus() {
        if (hasFocus) return;
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (focusRequest == null) {
                    focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                            .setAudioAttributes(new AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                    .build())
                            .setOnAudioFocusChangeListener(change -> {})
                            .build();
                }
                hasFocus = am.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            } else {
                hasFocus = am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
                        == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            }
        } catch (Exception e) {
            Log.w(TAG, "AudioFocus request failed", e);
        }
    }

    private void abandonFocus() {
        if (!hasFocus) return;
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
                    am.abandonAudioFocusRequest(focusRequest);
                } else {
                    am.abandonAudioFocus(null);
                }
            } catch (Exception e) {
                Log.w(TAG, "AudioFocus abandon failed", e);
            }
        }
        hasFocus = false;
    }

    private void onSpeakingChanged(boolean on) {
        if (stopped) return;
        if (on) {
            setVoiceStateInternal(STATE_SPEAKING);
            handler.removeCallbacks(restartRunnable);
            stopQuietGate();
            // Cut SpeechRecognizer + focus so TTS plays cleanly, while keeping
            // lightweight AEC barge-in monitoring live so user speech interrupts TTS.
            releaseRecognizer();
            abandonFocus();
            startBargeInMonitor();
            return;
        }
        stopBargeInMonitor();
        if (!running || pausedForOneShot) return;
        setVoiceStateInternal(STATE_IDLE);
        // Continuously re-arm smoothly after TTS ends (keep warm during active follow-up window).
        if (MODE_SHAKE.equals(listenMode)) {
            if (System.currentTimeMillis() <= followUpUntil) restartLater(TTS_TAIL_BUFFER_MS);
            return;
        }
        restartLater(System.currentTimeMillis() <= followUpUntil ? 180L : TTS_TAIL_BUFFER_MS);
    }

    private boolean canRecord() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * Passive standby: ON/QUIET modes run only the lightweight AudioRecord VAD
     * gate while voiceState stays IDLE (no glowing listening ring, no recognizer
     * restart loop). Active SpeechRecognizer capture starts only after speech is
     * detected, a wake-word follow-up, a double shake, or a manual listenOnce.
     */
    private void startStandby() {
        if (stopped || speaking || pausedForOneShot || !canRecord()) {
            if (!canRecord() && !stopped) stopSelf();
            return;
        }
        if (Looper.myLooper() != Looper.getMainLooper()) {
            handler.post(this::startStandby);
            return;
        }
        handler.removeCallbacks(restartRunnable);
        if (MODE_SHAKE.equals(listenMode)) {
            if (System.currentTimeMillis() > followUpUntil) {
                releaseRecognizer();
                setVoiceStateInternal(STATE_IDLE);
                return;
            }
            beginRecognition();
            return;
        }
        // Keep SpeechRecognizer warm during active follow-up window (after orb tap or
        // command) so back-to-back commands like "send karo", "ok karo", "left", "right"
        // never lose their first syllable to an AudioRecord cold-start gap.
        if (System.currentTimeMillis() <= followUpUntil) {
            beginRecognition();
            return;
        }
        if (!recognizing) {
            setVoiceStateInternal(STATE_IDLE);
            startStandbyGate();
        }
    }

    private void beginRecognition() {
        if (stopped || speaking || recognizing || pausedForOneShot || !canRecord()) {
            if (!canRecord() && !stopped) stopSelf();
            return;
        }
        if (Looper.myLooper() != Looper.getMainLooper()) {
            handler.post(this::beginRecognition);
            return;
        }
        try {
            // Release the barge-in monitor / VAD AudioRecord before the recognizer opens the mic.
            stopBargeInMonitor();
            stopQuietGate();
            if (recognizer == null) {
                recognizer = SpeechRecognizer.createSpeechRecognizer(this);
                recognizer.setRecognitionListener(new GenListener(++recognizerGen));
            }
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN");
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "en-IN");
            i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
            i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
            // Snappy endpointer so short commands ("send karo", "ok karo", "left", "right")
            // fire immediately in one go instead of stalling 2.5s while the user repeats them.
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 900L);
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 750L);
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 600L);
            lastRecognizedBuffer = null;
            requestFocus();
            muteBeepStreamsBriefly();
            lastStartAt = SystemClock.elapsedRealtime();
            recognizing = true;
            setVoiceStateInternal(STATE_LISTENING);
            recognizer.startListening(i);
        } catch (Exception e) {
            Log.w(TAG, "SpeechRecognizer start failed; returning to passive standby", e);
            recognizing = false;
            restoreBeepStreams();
            releaseRecognizer();
            setVoiceStateInternal(STATE_IDLE);
            restartLater(700L);
        }
    }

    private void releaseRecognizer() {
        recognizing = false;
        recognizerGen++;
        restoreBeepStreams();
        if (recognizer != null) {
            try {
                recognizer.cancel();
                recognizer.destroy();
            } catch (Exception ignored) {
            }
            recognizer = null;
        }
    }

    /** Ignores callbacks from a recognizer we already cancelled/replaced. */
    private final class GenListener implements RecognitionListener {
        private final int gen;

        GenListener(int gen) {
            this.gen = gen;
        }

        private boolean stale() {
            return gen != recognizerGen;
        }

        @Override
        public void onReadyForSpeech(Bundle params) {
            if (!stale()) JarvisVoiceService.this.onReadyForSpeech(params);
        }

        @Override
        public void onBeginningOfSpeech() {
            if (!stale()) JarvisVoiceService.this.onBeginningOfSpeech();
        }

        @Override
        public void onRmsChanged(float rmsdB) {
            if (!stale()) JarvisVoiceService.this.onRmsChanged(rmsdB);
        }

        @Override
        public void onBufferReceived(byte[] buffer) {
            if (!stale()) JarvisVoiceService.this.onBufferReceived(buffer);
        }

        @Override
        public void onEndOfSpeech() {
            if (!stale()) JarvisVoiceService.this.onEndOfSpeech();
        }

        @Override
        public void onError(int error) {
            if (!stale()) JarvisVoiceService.this.onError(error);
        }

        @Override
        public void onPartialResults(Bundle partialResults) {
            if (!stale()) JarvisVoiceService.this.onPartialResults(partialResults);
        }

        @Override
        public void onResults(Bundle results) {
            if (!stale()) JarvisVoiceService.this.onResults(results);
        }

        @Override
        public void onEvent(int eventType, Bundle params) {
            if (!stale()) JarvisVoiceService.this.onEvent(eventType, params);
        }
    }

    private void restartLater(long ms) {
        if (stopped || speaking) return;
        handler.removeCallbacks(restartRunnable);
        handler.postDelayed(restartRunnable, ms);
    }

    /** Called after one recognizer cycle; frees the mic and returns to passive standby. */
    private void onCycleEnd(long delay) {
        if (stopped) return;
        releaseRecognizer();
        if (speaking) return; // onSpeakingChanged(false) resumes passive standby
        setVoiceStateInternal(STATE_IDLE);
        if (MODE_SHAKE.equals(listenMode)) {
            if (System.currentTimeMillis() > followUpUntil) {
                updateNotification();
                return; // back to waiting for a double shake
            }
            restartLater(delay);
            return;
        }
        restartLater(delay);
    }

    // ---------------------------------------------------- Passive AudioRecord VAD gate
    private void startStandbyGate() {
        if (gateActive || stopped || speaking || pausedForOneShot || recognizing || !canRecord()) return;
        if (MODE_SHAKE.equals(listenMode)) return;
        gateStop = false;
        gateActive = true;
        gateThread = new Thread(() -> {
            AudioRecord rec = null;
            boolean triggered = false;
            try {
                int min = AudioRecord.getMinBufferSize(
                        16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                int bufSize = Math.max(min, 3200);
                // Try VOICE_RECOGNITION first; fall back to MIC for OEMs that mute or block it.
                int source = (gateFailures % 2 == 1)
                        ? MediaRecorder.AudioSource.MIC
                        : MediaRecorder.AudioSource.VOICE_RECOGNITION;
                rec = new AudioRecord(source,
                        16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufSize);
                if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
                    rec.release();
                    rec = new AudioRecord(
                            source == MediaRecorder.AudioSource.MIC
                                    ? MediaRecorder.AudioSource.VOICE_RECOGNITION
                                    : MediaRecorder.AudioSource.MIC,
                            16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufSize);
                }
                if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
                    lastMicError = "Mic init failed (busy or blocked by OS)";
                    return;
                }
                gateRecord = rec;
                rec.startRecording();
                lastMicError = "";
                gateFailures = 0;
                short[] buf = new short[800]; // 50 ms at 16 kHz
                short[] ring = new short[16000]; // rolling 1s buffer for Boss Voiceprint verification
                int ringPos = 0;
                int loud = 0;
                int zeroReads = 0;
                while (!gateStop && !stopped && !speaking && !pausedForOneShot && !recognizing
                        && !MODE_SHAKE.equals(listenMode)) {
                    int n = rec.read(buf, 0, buf.length);
                    if (n <= 0) {
                        lastMicError = "Mic read stopped (" + n + ")";
                        break;
                    }
                    for (int k = 0; k < n; k++) {
                        ring[ringPos] = buf[k];
                        ringPos = (ringPos + 1) % ring.length;
                    }
                    double sum = 0;
                    for (int k = 0; k < n; k++) sum += (double) buf[k] * buf[k];
                    double rms = Math.sqrt(sum / n);
                    if (rms < 1.0) {
                        zeroReads++;
                        if (zeroReads >= 40) {
                            lastMicError = "Mic silent — switching source";
                            break;
                        }
                    } else {
                        zeroReads = 0;
                        lastMicError = "";
                    }
                    // Tuned for normal phone-distance speech over WhatsApp / Instagram (30-50cm).
                    if (rms > 750) {
                        loud++;
                        if (loud >= 2) {
                            // Unwrap rolling buffer and gate by Boss Voiceprint when locked.
                            short[] snap = new short[ring.length];
                            int first = ring.length - ringPos;
                            System.arraycopy(ring, ringPos, snap, 0, first);
                            System.arraycopy(ring, 0, snap, first, ringPos);
                            lastGatePcm = snap;
                            if (SpeakerVerifier.allowCommand(JarvisVoiceService.this, snap)) {
                                triggered = true;
                                break;
                            } else {
                                loud = 0; // silently ignore unrecognized speakers
                            }
                        }
                    } else {
                        loud = 0;
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Standby AudioRecord VAD gate failed", e);
                lastMicError = e.getMessage() == null ? "VAD gate error" : e.getMessage();
                triggered = false;
            } finally {
                if (rec != null) {
                    try {
                        rec.stop();
                    } catch (Exception ignored) {
                    }
                    try {
                        rec.release();
                    } catch (Exception ignored) {
                    }
                }
                gateRecord = null;
                gateActive = false;
                final boolean go = triggered;
                final boolean shouldRetry = !go && !gateStop && !stopped && !speaking && !pausedForOneShot
                        && !MODE_SHAKE.equals(listenMode);
                final int failureCount = shouldRetry ? ++gateFailures : 0;
                handler.post(() -> {
                    if (stopped || speaking || pausedForOneShot) return;
                    if (go && !MODE_SHAKE.equals(listenMode)) beginRecognition();
                    else if (shouldRetry) {
                        // Never die permanently after transient WhatsApp/system mic contention.
                        restartLater(Math.min(1200L * Math.min(failureCount, 8), 10_000L));
                    }
                });
            }
        }, "ultron-standby-gate");
        gateThread.start();
    }

    private void stopQuietGate() {
        gateStop = true;
        gateActive = false;
        AudioRecord rec = gateRecord;
        if (rec != null) {
            try {
                rec.stop();
            } catch (Exception ignored) {
            }
        }
    }

    // ---------------------------------------------------- Full-duplex AEC barge-in monitor
    private void startBargeInMonitor() {
        if (bargeActive || stopped || !speaking || pausedForOneShot || !canRecord()) return;
        if (MODE_SHAKE.equals(listenMode)) return;
        bargeStop = false;
        bargeActive = true;
        final long startedAt = SystemClock.elapsedRealtime();
        bargeThread = new Thread(() -> {
            AudioRecord rec = null;
            AcousticEchoCanceler aec = null;
            boolean interrupted = false;
            try {
                int min = AudioRecord.getMinBufferSize(
                        16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                int bufSize = Math.max(min, 3200);
                // Prefer VOICE_COMMUNICATION so hardware Acoustic Echo Cancellation dampens TTS.
                rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                        16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufSize);
                if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
                    rec.release();
                    rec = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,
                            16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufSize);
                }
                if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
                    return;
                }
                if (AcousticEchoCanceler.isAvailable()) {
                    try {
                        aec = AcousticEchoCanceler.create(rec.getAudioSessionId());
                        if (aec != null) aec.setEnabled(true);
                    } catch (Exception ignored) {
                    }
                }
                bargeRecord = rec;
                rec.startRecording();
                short[] buf = new short[640]; // 40 ms at 16 kHz
                short[] ring = new short[16000];
                int ringPos = 0;
                int loud = 0;
                while (!bargeStop && !stopped && speaking && !pausedForOneShot) {
                    int n = rec.read(buf, 0, buf.length);
                    if (n <= 0) break;
                    for (int k = 0; k < n; k++) {
                        ring[ringPos] = buf[k];
                        ringPos = (ringPos + 1) % ring.length;
                    }
                    // Ignore initial speaker click / TTS ramp-up so the assistant never self-interrupts.
                    if (SystemClock.elapsedRealtime() - startedAt < BARGE_IN_GRACE_MS) {
                        loud = 0;
                        continue;
                    }
                    double sum = 0;
                    for (int k = 0; k < n; k++) sum += (double) buf[k] * buf[k];
                    double rms = Math.sqrt(sum / n);
                    if (rms > BARGE_IN_RMS) {
                        loud++;
                        if (loud >= BARGE_IN_FRAMES) {
                            short[] snap = new short[ring.length];
                            int first = ring.length - ringPos;
                            System.arraycopy(ring, ringPos, snap, 0, first);
                            System.arraycopy(ring, 0, snap, first, ringPos);
                            if (!SpeakerVerifier.isEnabled(JarvisVoiceService.this)
                                    || SpeakerVerifier.isBypassActive()
                                    || !SpeakerVerifier.isEnrolled(JarvisVoiceService.this)
                                    || SpeakerVerifier.allowCommand(JarvisVoiceService.this, snap)) {
                                interrupted = true;
                                break;
                            }
                            loud = 0;
                        }
                    } else {
                        loud = 0;
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Barge-in monitor failed", e);
            } finally {
                if (aec != null) {
                    try {
                        aec.release();
                    } catch (Exception ignored) {
                    }
                }
                if (rec != null) {
                    try {
                        rec.stop();
                    } catch (Exception ignored) {
                    }
                    try {
                        rec.release();
                    } catch (Exception ignored) {
                    }
                }
                bargeRecord = null;
                bargeActive = false;
                if (interrupted && !bargeStop && !stopped && speaking) {
                    triggerBargeIn();
                }
            }
        }, "ultron-barge-in");
        bargeThread.start();
    }

    private void stopBargeInMonitor() {
        bargeStop = true;
        bargeActive = false;
        AudioRecord rec = bargeRecord;
        if (rec != null) {
            try {
                rec.stop();
            } catch (Exception ignored) {
            }
        }
    }

    // ------------------------------------------------------------ SHAKE sensor
    private void registerSensor() {
        if (sensorRegistered) return;
        if (sensorManager == null) sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager == null) return;
        Sensor accel = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        if (accel == null) {
            updateNotification();
            return;
        }
        sensorRegistered = sensorManager.registerListener(this, accel, SensorManager.SENSOR_DELAY_UI);
    }

    private void unregisterSensor() {
        if (sensorRegistered && sensorManager != null) {
            try {
                sensorManager.unregisterListener(this);
            } catch (Exception ignored) {
            }
        }
        sensorRegistered = false;
        shakePeaks = 0;
        shakeWindowStart = 0;
        lastShakePeakAt = 0;
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (stopped || speaking || (!MODE_SHAKE.equals(listenMode) && !shakeEnabled)) return;
        float x = event.values[0], y = event.values[1], z = event.values[2];
        double g = Math.sqrt(x * x + y * y + z * z);
        double linear = Math.abs(g - SensorManager.GRAVITY_EARTH);
        if (linear < shakeThreshold) return;
        long now = SystemClock.elapsedRealtime();
        if (now - lastShakePeakAt < 180) return; // one peak per strong movement
        lastShakePeakAt = now;
        if (now - shakeWindowStart > 1300) {
            shakeWindowStart = now;
            shakePeaks = 0;
        }
        shakePeaks++;
        if (shakePeaks >= 2) {
            shakePeaks = 0;
            shakeWindowStart = 0;
            followUpUntil = System.currentTimeMillis() + SHAKE_FOLLOW_UP_MS;
            updateNotification();
            startStandby();
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
    }

    // ------------------------------------------------------ wake-word matching
    private static String normalizePhrase(String s) {
        if (s == null) return "";
        return s.toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{M}\\p{N}\\s]", " ")
                .replaceAll("\\s+", " ")
                .trim();
    }

    private static Set<String> wakeAliases(String name) {
        String clean = sanitizeName(name);
        String lower = normalizePhrase(clean);
        Set<String> out = new HashSet<>();
        out.add(clean.toLowerCase(Locale.ROOT));
        out.add(lower);
        if ("jarvis".equals(lower)) {
            out.addAll(Arrays.asList(JARVIS_VARIANTS));
            out.addAll(Arrays.asList(ULTRON_VARIANTS));
        } else if ("ultron".equals(lower)) {
            out.addAll(Arrays.asList(ULTRON_VARIANTS));
            out.addAll(Arrays.asList(JARVIS_VARIANTS));
        }
        out.remove("");
        return out;
    }

    private static int levenshtein(String a, String b) {
        int[] prev = new int[b.length() + 1];
        int[] cur = new int[b.length() + 1];
        for (int j = 0; j <= b.length(); j++) prev[j] = j;
        for (int i = 1; i <= a.length(); i++) {
            cur[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                int cost = a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1;
                cur[j] = Math.min(Math.min(prev[j] + 1, cur[j - 1] + 1), prev[j - 1] + cost);
            }
            int[] t = prev;
            prev = cur;
            cur = t;
        }
        return prev[b.length()];
    }

    private static boolean matchesWakeToken(String token, String name) {
        String t = normalizePhrase(token);
        if (t.isEmpty()) return false;
        Set<String> aliases = wakeAliases(name);
        if (aliases.contains(t)) return true;
        // Custom names tolerate fuzzy speech-to-text errors on reasonably long words.
        if (t.length() >= 5) {
            String target = normalizePhrase(sanitizeName(name));
            if (target.length() >= 4) {
                int max = Math.max(t.length(), target.length());
                double sim = 1.0 - (double) levenshtein(t, target) / max;
                if (sim >= 0.72) return true;
            }
        }
        return false;
    }

    // Android's ICU regex engine enables Unicode character classes by default and
    // throws IllegalArgumentException if Pattern.UNICODE_CHARACTER_CLASS is passed.
    private static final Pattern TOKEN = Pattern.compile("[\\p{L}\\p{M}\\p{N}]+");

    /** Index just after the wake token in the phrase, or -1 when none matched. */
    private static int wakeEndIndex(String text, String name) {
        Matcher m = TOKEN.matcher(text);
        while (m.find()) {
            if (matchesWakeToken(m.group(), name)) return m.end();
        }
        return -1;
    }

    private static String stripLeadingPunctuation(String s) {
        return s.replaceFirst("^[\\s,.:!\\-—]+", "").trim();
    }

    private boolean lastHandledNatively = false;

    private static boolean isLikelyPhoneControlAction(String raw) {
        if (raw == null) return false;
        String cmd = UltronAccessibilityService.normalizeRepeatedPhrase(raw).toLowerCase(Locale.ROOT).trim();
        if (cmd.isEmpty() || raw.contains(",") || raw.contains(";")) return false;
        if (cmd.matches(".*\\b(?:aur|and|then|phir|fir|banao|bana|post|upload|script|caption|hook|note)\\b.*")) {
            return false;
        }
        return cmd.matches(".*\\b(?:back|baith\\s+jao|beg\\s+jao|beck\\s+jao|bech\\s+jao|peeche|piche|wapas|home|scroll|skrol|scrol|niche|neeche|upar|swipe|left|right|baaye|baayen|daaye|daayen|reel|reels|rell|rells|real|reals|ril|rils|short|shorts|click|clik|tap|dabao|open|kholo|send|sent|sand|sendo|bhejo|bhej\\s+do|ok|okay|okey|confirm|done|allow|dhoondo|dhoondho|dhundho|khojo|search|haathi|hathi|rook|ghoda|knight|oont|bishop|wazir|queen|pyada|pawn|likha|time|date|battery|torch|flashlight|volume|awaaz|mute|unmute|brightness|alarm|timer|wifi|bluetooth|camera|selfie|call|dial|pause|play|next|previous|navigate|maps|google|youtube|screen|padho)\\b.*")
                || cmd.contains("बैक") || cmd.contains("बैठ जाओ") || cmd.contains("होम")
                || cmd.contains("स्क्रॉल") || cmd.contains("नीचे") || cmd.contains("ऊपर")
                || cmd.contains("लेफ्ट") || cmd.contains("राइट") || cmd.contains("बाएं") || cmd.contains("दाएं")
                || cmd.contains("रील") || cmd.contains("शॉर्ट") || cmd.contains("क्लिक")
                || cmd.contains("टैप") || cmd.contains("दबाओ") || cmd.contains("खोलो") || cmd.contains("ओपन")
                || cmd.contains("भेज") || cmd.contains("सेंड") || cmd.contains("सेंट")
                || cmd.contains("ओके") || cmd.contains("अलाउ") || cmd.contains("ठीक है")
                || cmd.contains("ढूंढ") || cmd.contains("खोज") || cmd.contains("लिखा")
                || cmd.contains("हाथी") || cmd.contains("घोड़ा") || cmd.contains("ऊंट")
                || cmd.contains("वज़ीर") || cmd.contains("प्यादा")
                || cmd.contains("टाइम") || cmd.contains("तारीख") || cmd.contains("बैटरी")
                || cmd.contains("टॉर्च") || cmd.contains("आवाज") || cmd.contains("अलार्म")
                || cmd.contains("टाइमर") || cmd.contains("कैमरा") || cmd.contains("स्क्रीन");
    }

    /** Pick the N-best recognition hypothesis most likely to be an actionable command. */
    private static String chooseBestCandidate(ArrayList<String> results) {
        if (results == null || results.isEmpty()) return "";
        String first = "";
        for (String cand : results) {
            if (cand == null) continue;
            String trimmed = cand.trim();
            if (trimmed.isEmpty()) continue;
            if (first.isEmpty()) first = trimmed;
            if (isLikelyPhoneControlAction(trimmed)) return trimmed;
        }
        return first;
    }

    private boolean tryInstantNavFast(String raw, UltronAccessibilityService acc) {
        if (raw == null || raw.contains(",") || raw.contains(";")) return false;
        String cmd = UltronAccessibilityService.normalizeRepeatedPhrase(raw).toLowerCase(Locale.ROOT).trim();
        if (cmd.isEmpty() || cmd.split("\\s+").length > 6) return false;
        if (cmd.matches(".*\\b(?:aur|and|then|phir|fir|open|kholo|search|dhoondo|dhoondho|dhundho|send|bhejo|likho|type)\\b.*")) {
            return false;
        }
        final String kind;
        final String hudMsg;
        if (cmd.matches("^(?:back|back\\s+jao|go\\s+back|back\\s+karo|peeche|piche|peeche\\s+jao|piche\\s+jao|wapas|wapas\\s+jao|baith\\s+jao|beg\\s+jao|beck\\s+jao|bech\\s+jao|बैक|बैक\\s+जाओ|पीछे|पीछे\\s+जाओ|वापस|वापस\\s+जाओ|बैठ\\s+जाओ)$")) {
            kind = "back";
            hudMsg = "Back.";
        } else if (cmd.matches("^(?:home|go\\s+home|home\\s+jao|home\\s+screen|होम|होम\\s+जाओ)$")) {
            kind = "home";
            hudMsg = "Home.";
        } else if (cmd.matches("^(?:scroll\\s+up|up|upar|upar\\s+scroll|scroll\\s+upar|swipe\\s+down|ऊपर|ऊपर\\s+स्क्रॉल|स्क्रॉल\\s+अप)$")
                || cmd.matches(".*\\b(?:reel|reels|rell|rells|short|shorts)\\b.*\\b(?:up|upar|prev|previous|pichla|pichli)\\b.*")) {
            kind = "up";
            hudMsg = "Upar scroll.";
        } else if (cmd.matches("^(?:scroll|scroll\\s+down|down|niche|neeche|niche\\s+scroll|neeche\\s+scroll|scroll\\s+niche|scroll\\s+neeche|swipe\\s+up|स्क्रॉल|नीचे|नीचे\\s+स्क्रॉल|स्क्रॉल\\s+डाउन)$")
                || cmd.matches(".*\\b(?:reel|reels|rell|rells|short|shorts)\\b.*\\b(?:down|niche|neeche|next|agla|agli|scroll)\\b.*")) {
            kind = "down";
            hudMsg = "Scroll down.";
        } else if (cmd.matches("^(?:left|left\\s+scroll|scroll\\s+left|baaye|baayen|swipe\\s+right|लेफ्ट|बाएं)$")) {
            kind = "left";
            hudMsg = "Left scroll.";
        } else if (cmd.matches("^(?:right|right\\s+scroll|scroll\\s+right|daaye|daayen|swipe\\s+left|राइट|दाएं)$")) {
            kind = "right";
            hudMsg = "Right scroll.";
        } else {
            return false;
        }
        acquireCmdWakeLock();
        INSTANT_NAV_EXEC.execute(() -> {
            boolean ok;
            if ("back".equals(kind)) {
                ok = acc.performFastBack();
            } else if ("home".equals(kind)) {
                ok = acc.pressAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME);
            } else {
                ok = acc.performFastSwipe(kind);
            }
            FloatingOrbService.updateHud(assistantName,
                    ok ? hudMsg : (hudMsg.replace(".", "") + " nahi hua."),
                    ok ? "#22e6ff" : "#ff5a76", true);
            followUpUntil = System.currentTimeMillis() + ACTIVE_ACTION_FOLLOW_UP_MS;
            handler.post(() -> {
                releaseCmdWakeLock();
                setVoiceStateInternal(STATE_IDLE);
                if (!stopped && !speaking) restartLater(180L);
            });
        });
        return true;
    }

    private boolean tryOpenAppFromService(String raw) {
        String low = raw == null ? "" : raw.toLowerCase(Locale.ROOT).trim();
        boolean openVerb = low.matches(".*\\b(?:open|kholo|khol\\s*do|launch|chalu\\s*karo|chalao)\\b.*")
                || low.contains("खोलो") || low.contains("ओपन");
        if (!openVerb || low.contains(",") || low.matches(".*\\b(?:aur|and|phir|fir|send|bhejo|likho|type|search)\\b.*")) {
            return false;
        }
        String pkg = null;
        String label = null;
        if (low.contains("whatsapp") || low.contains("व्हाट्सएप") || low.contains("watsapp")) { pkg = "com.whatsapp"; label = "WhatsApp"; }
        else if (low.contains("instagram") || low.contains("insta") || low.contains("इंस्टाग्राम")) { pkg = "com.instagram.android"; label = "Instagram"; }
        else if (low.contains("youtube") || low.contains("यूट्यूब")) { pkg = "com.google.android.youtube"; label = "YouTube"; }
        else if (low.contains("chatgpt") || low.contains("chat gpt")) { pkg = "com.openai.chatgpt"; label = "ChatGPT"; }
        else if (low.contains("gemini") || low.contains("जेमिनी")) { pkg = "com.google.android.apps.bard"; label = "Gemini"; }
        else if (low.contains("gmail") || low.contains("जीमेल")) { pkg = "com.google.android.gm"; label = "Gmail"; }
        else if (low.contains("chrome") || low.contains("क्रोम")) { pkg = "com.android.chrome"; label = "Chrome"; }
        else if (low.contains("settings") || low.contains("सेटिंग")) { pkg = "com.android.settings"; label = "Settings"; }
        if (pkg == null) return false;
        try {
            PackageManager pm = getPackageManager();
            Intent launch = pm.getLaunchIntentForPackage(pkg);
            if (launch == null && "com.whatsapp".equals(pkg)) launch = pm.getLaunchIntentForPackage("com.whatsapp.w4b");
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(launch);
                FloatingOrbService.updateHud(assistantName, label + " khol diya.", "#22e6ff", true);
                followUpUntil = System.currentTimeMillis() + ACTIVE_ACTION_FOLLOW_UP_MS;
                return true;
            }
        } catch (Exception e) {
            Log.w(TAG, "Direct background app launch failed", e);
        }
        return false;
    }

    /**
     * Native Hindi/Hinglish/English (fuzzy/typo-tolerant) Screen, Sleep & Power commands.
     * Runs with 0ms WebView & 0ms LLM delay directly in the background service.
     */
    private boolean tryScreenOrPowerCommand(String rawText, String commandText) {
        String raw = rawText == null ? "" : rawText.toLowerCase(Locale.ROOT).replaceAll("[.!?।,]+$", "").trim();
        String cmd = commandText == null ? "" : commandText.toLowerCase(Locale.ROOT).replaceAll("[.!?।,]+$", "").trim();
        if (cmd.isEmpty() && raw.isEmpty()) return false;

        // 1. Sleep / Stop Listening ("jarvis off ho jao", "so jao jarvis", "stop listening").
        boolean isSleep = raw.matches(".*\\b(?:so\\s*jao|so\\s*ja|sleep\\s+mode|stop\\s+listen(?:ing)?|sunna\\s+band|chup\\s+ho\\s+jao|off\\s+ho\\s+jao|of\\s+ho\\s+jao|band\\s+ho\\s+jao)\\b.*")
                || cmd.matches("^(?:sleep|so\\s*jao|so\\s*ja|stop\\s+listen(?:ing)?|pause\\s+listen(?:ing)?|off\\s+ho\\s+jao|of\\s+ho\\s+jao|band\\s+ho\\s+jao|quiet\\s+sleep|chup\\s+ho\\s+jao|sunna\\s+band(?:\\s+karo)?)$")
                || raw.contains("सो जाओ") || raw.contains("सुनना बंद") || raw.contains("ऑफ हो जाओ") || raw.contains("बंद हो जाओ");
        if (isSleep) {
            enterSleepMode();
            return true;
        }

        // 2. Wake / Screen On ("screen on", "screen jala do", "wake up").
        boolean isWake = cmd.matches("^(?:s[ck]?reen|sereen|display)\\s+(?:on|jala(?:\\s*do|o)?|jla(?:\\s*do)?|chalu(?:\\s*karo)?|light\\s+on)$")
                || cmd.matches("^(?:wake\\s+up|wake\\s+screen|turn\\s+on\\s+(?:the\\s+)?screen|light\\s+up\\s+screen|jaago|jago)$")
                || cmd.contains("स्क्रीन ऑन") || cmd.contains("स्क्रीन जला") || cmd.contains("स्क्रीन चालू") || cmd.equals("जागो");
        if (isWake) {
            wakeScreenAndBringForward(this);
            FloatingOrbService.updateHud(assistantName, "Screen on.", "#22e6ff", true);
            followUpUntil = System.currentTimeMillis() + ACTIVE_ACTION_FOLLOW_UP_MS;
            speakNativeFeedback("Screen on.");
            return true;
        }

        // 3. Screen Off / Lock Screen ("screen off", "lock screen", "screen band karo").
        boolean isLock = cmd.matches("^(?:s[ck]?reen|sereen|display)\\s+(?:off|of|band(?:\\s*karo|\\s*kar\\s*do)?|lock(?:\\s*karo|\\s*kar\\s*do)?|lok)$")
                || cmd.matches("^(?:phone|device)\\s+(?:lock(?:\\s*karo|\\s*kar\\s*do)?|lok)$")
                || cmd.matches("^(?:lock|lok)\\s+(?:the\\s+)?(?:s[ck]?reen|sereen|phone|display|device)$")
                || cmd.matches("^turn\\s+off\\s+(?:the\\s+)?(?:s[ck]?reen|display)$")
                || cmd.contains("स्क्रीन ऑफ") || cmd.contains("स्क्रीन बंद") || cmd.contains("लॉक स्क्रीन") || cmd.contains("फोन लॉक");
        if (isLock) {
            releaseCmdWakeLock();
            releaseScreenWakeLock();
            UltronAccessibilityService acc = UltronAccessibilityService.get();
            if (acc == null) {
                String msg = "Accessibility OFF hai — Settings me Ultron ON karo.";
                FloatingOrbService.updateHud(assistantName, msg, "#ff5a76", true);
                speakNativeFeedback(msg);
                return true;
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
                FloatingOrbService.updateHud(assistantName, "Android 9+ required to lock screen.", "#ff5a76", true);
                return true;
            }
            boolean ok = acc.pressAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN);
            FloatingOrbService.updateHud(assistantName,
                    ok ? "Screen locked." : "Screen lock nahi hua.",
                    ok ? "#22e6ff" : "#ff5a76", true);
            if (!ok) speakNativeFeedback("Screen lock nahi hua.");
            return true;
        }

        // 4. Shutdown / Power Menu -> honest GLOBAL_ACTION_POWER_DIALOG (Android blocks direct power-off).
        boolean isPower = cmd.matches("^(?:sh[ua]t\\s*down|power\\s+off|power\\s+of|switch\\s+off|svitch\\s+off|power\\s+menu|powar\\s+menu|power\\s+dialog|restart(?:\\s+phone|\\s+menu)?|reboot)(?:\\s+(?:phone|device|karo|kar\\s*do|kholo))?$")
                || cmd.matches("^(?:phone|mobile|device)\\s+(?:band|off|of|shutdown|shut\\s+down|switch\\s+off)(?:\\s+(?:karo|kar\\s*do))?$")
                || cmd.contains("शट डाउन") || cmd.contains("शटडाउन") || cmd.contains("फोन बंद") || cmd.contains("स्विच ऑफ") || cmd.contains("पावर मेनू") || cmd.contains("रीस्टार्ट");
        if (isPower) {
            UltronAccessibilityService acc = UltronAccessibilityService.get();
            if (acc == null) {
                String msg = "Accessibility OFF hai — Power menu ke liye ON karo.";
                FloatingOrbService.updateHud(assistantName, msg, "#ff5a76", true);
                speakNativeFeedback(msg);
                return true;
            }
            boolean ok = acc.pressAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_POWER_DIALOG);
            String msg = ok ? "Power menu khol diya." : "Power menu nahi khula.";
            FloatingOrbService.updateHud(assistantName, msg, ok ? "#22e6ff" : "#ff5a76", true);
            followUpUntil = System.currentTimeMillis() + ACTIVE_ACTION_FOLLOW_UP_MS;
            speakNativeFeedback(msg);
            return true;
        }
        return false;
    }

    /** @return true when the command (or bare wake) was handled natively or handed to the JS layer. */
    private boolean dispatch(String raw) {
        lastHandledNatively = false;
        String text = raw == null ? "" : raw.trim();
        if (text.isEmpty()) return false;
        // Boss Voiceprint Lock check on captured audio (when enrolled & enabled & not bypassed).
        if (SpeakerVerifier.isEnabled(this) && !SpeakerVerifier.isBypassActive() && SpeakerVerifier.isEnrolled(this)) {
            short[] sample = lastGatePcm;
            if (sample == null && lastRecognizedBuffer != null && lastRecognizedBuffer.length >= 1600) {
                sample = SpeakerVerifier.bytesToShorts(lastRecognizedBuffer);
            }
            if (sample != null && !SpeakerVerifier.allowCommand(this, sample)) {
                lastGatePcm = null;
                lastRecognizedBuffer = null;
                return false; // silently ignore mismatched speaker
            }
        }
        lastGatePcm = null;
        lastRecognizedBuffer = null;
        lastHeard = text;
        long now = System.currentTimeMillis();
        boolean inActiveWindow = now <= followUpUntil;
        String command = text;
        boolean requireWake = wakeWord && !inActiveWindow;
        int wakeEnd = wakeEndIndex(text, assistantName);
        if (requireWake) {
            // Silently ignore all non-wake speech (no spam, no reply, no AI call).
            if (wakeEnd < 0) return false;
            command = stripLeadingPunctuation(text.substring(wakeEnd));
            followUpUntil = now + ACTIVE_ACTION_FOLLOW_UP_MS;
            if (command.isEmpty()) {
                // Bare wake word ("Hey Jarvis" / "Hello Jarvis" / "हे जार्विस")
                // triggers a short ack + active follow-up window right over any app.
                FloatingOrbService.updateHud(assistantName, "Haan bolo…", "#22e6ff", true);
                setVoiceStateInternal(STATE_THINKING);
                acquireCmdWakeLock();
                Consumer c = hook;
                if (c != null) c.onCommand("__WAKE__");
                handler.postDelayed(this::releaseCmdWakeLock, 3500L);
                return true;
            }
        } else if (inActiveWindow) {
            if (wakeEnd >= 0) {
                String rest = stripLeadingPunctuation(text.substring(wakeEnd));
                if (!rest.isEmpty()) command = rest;
            }
        }
        if (command.equals(lastDispatched) && now - lastDispatchedAt < 700) return false; // echo guard (fast repeats allowed)
        lastDispatched = command;
        lastDispatchedAt = now;

        // 0. Native Screen, Sleep & Power commands (work over any app with 0ms LLM delay).
        if (tryScreenOrPowerCommand(text, command)) {
            lastHandledNatively = true;
            return true;
        }

        // 1. Direct background app launch works even when WebView is paused or Accessibility is off.
        if (tryOpenAppFromService(command)) {
            lastHandledNatively = true;
            return true;
        }

        // 2. INSTANT native navigation/scroll lane (0ms LLM, 0ms WebView, never blocked by slow searches/compose).
        final UltronAccessibilityService acc = UltronAccessibilityService.get();
        if (acc != null && tryInstantNavFast(command, acc)) {
            lastHandledNatively = true;
            return true;
        }
        // 2b. Google Assistant-grade native everyday actions (0ms WebView, 0ms LLM, spoken TTS feedback).
        final GoogleAssistantActions.ActionResult assistRes = GoogleAssistantActions.execute(this, command);
        if (assistRes.handled) {
            lastHandledNatively = true;
            FloatingOrbService.updateHud(assistantName, assistRes.message, assistRes.ok ? "#22e6ff" : "#ff5a76", true);
            followUpUntil = System.currentTimeMillis() + ACTIVE_ACTION_FOLLOW_UP_MS;
            if (assistRes.speak && !assistRes.message.isEmpty()) {
                speakNativeFeedback(assistRes.message);
            } else {
                handler.post(() -> {
                    setVoiceStateInternal(STATE_IDLE);
                    if (!stopped && !speaking) restartLater(220L);
                });
            }
            return true;
        }

        if (acc == null && isLikelyPhoneControlAction(command)) {
            lastHandledNatively = true;
            FloatingOrbService.updateHud(
                    assistantName,
                    "Accessibility OFF — Settings me Ultron ON karein",
                    "#ff5a76",
                    true);
            return true;
        }

        final String finalCmd = command;
        if (acc != null) {
            lastHandledNatively = true;
            acquireCmdWakeLock();
            NATIVE_CMD_EXEC.execute(() -> {
                boolean handled = false;
                try {
                    JSONObject res = acc.executeNativeVoiceCommand(finalCmd);
                    handled = res != null && res.optBoolean("handled", false);
                    if (handled) {
                        boolean ok = res.optBoolean("ok", false);
                        String msg = res.optString("message", ok ? "Ho gaya." : "Action nahi ho paya.");
                        FloatingOrbService.updateHud(assistantName, msg, ok ? "#22e6ff" : "#ff5a76", true);
                        // Keep continuous hands-free window alive for back-to-back scroll/left/right/send/ok/tap!
                        followUpUntil = System.currentTimeMillis() + ACTIVE_ACTION_FOLLOW_UP_MS;
                        handler.post(() -> {
                            releaseCmdWakeLock();
                            setVoiceStateInternal(STATE_IDLE);
                            if (!stopped && !speaking) restartLater(220L);
                        });
                        return;
                    }
                } catch (Exception e) {
                    Log.w(TAG, "Native background command execution failed", e);
                }
                // Not a simple native action -> hand off to WebView JS (AI / multi-step / WhatsApp send).
                handler.post(() -> {
                    if (stopped) {
                        releaseCmdWakeLock();
                        return;
                    }
                    Consumer c = hook;
                    if (c != null) {
                        setVoiceStateInternal(STATE_THINKING);
                        c.onCommand(finalCmd);
                        handler.postDelayed(this::releaseCmdWakeLock, 3_500L);
                        restartLater(3_500L);
                    } else {
                        FloatingOrbService.updateHud(assistantName, "AI jawab ke liye app open karein.", "#ff5a76", true);
                        releaseCmdWakeLock();
                        setVoiceStateInternal(STATE_IDLE);
                        restartLater(500L);
                    }
                });
            });
            return true;
        }

        // No AccessibilityService and not a phone-control command -> forward to JS/AI.
        setVoiceStateInternal(STATE_THINKING);
        acquireCmdWakeLock();
        Consumer c = hook;
        if (c != null) c.onCommand(command);
        else FloatingOrbService.updateHud(assistantName, "AI jawab ke liye app open karein.", "#ff5a76", true);
        handler.postDelayed(this::releaseCmdWakeLock, 3_500L);
        return true;
    }

    // ------------------------------------------------------- RecognitionListener
    @Override
    public void onReadyForSpeech(Bundle params) {
        handler.postDelayed(restoreBeepRunnable, 120L);
    }

    @Override
    public void onBeginningOfSpeech() {
        restoreBeepStreams();
    }

    @Override
    public void onRmsChanged(float rmsdB) {
    }

    @Override
    public void onBufferReceived(byte[] buffer) {
        if (buffer != null && buffer.length > 0 && (lastRecognizedBuffer == null || lastRecognizedBuffer.length < 32000)) {
            int prevLen = lastRecognizedBuffer == null ? 0 : lastRecognizedBuffer.length;
            byte[] merged = new byte[Math.min(32000, prevLen + buffer.length)];
            if (prevLen > 0) System.arraycopy(lastRecognizedBuffer, 0, merged, 0, prevLen);
            System.arraycopy(buffer, 0, merged, prevLen, merged.length - prevLen);
            lastRecognizedBuffer = merged;
        }
    }

    @Override
    public void onEndOfSpeech() {
    }

    @Override
    public void onError(int error) {
        if (speaking) {
            recognizing = false;
            return; // muted for TTS: onSpeakingChanged(false) will resume
        }
        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
            stopSelf();
            return;
        }
        restartAttempts++;
        boolean inActiveWindow = System.currentTimeMillis() <= followUpUntil;
        long delay;
        if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
            // Stay snappy during active follow-up window; gently back off when truly idle.
            delay = inActiveWindow
                    ? Math.min(250L + (restartAttempts * 80L), 700L)
                    : Math.min(900L + restartAttempts * 350L, 4000L);
        } else if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
            delay = inActiveWindow ? 650L : 1400L;
        } else {
            delay = inActiveWindow
                    ? Math.min(500L + restartAttempts * 150L, 1800L)
                    : Math.min(1200L + restartAttempts * 400L, 5000L);
        }
        releaseRecognizer(); // recreate on the main looper for a clean next cycle
        onCycleEnd(delay);
    }

    @Override
    public void onPartialResults(Bundle partialResults) {
        ArrayList<String> got = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (got == null || got.isEmpty() || got.get(0) == null) return;
        String partial = got.get(0).trim();
        lastHeard = partial;
        if (partial.isEmpty() || speaking) return;
        // Skip early-start partials while Boss Voiceprint Lock requires full verification.
        if (SpeakerVerifier.isEnabled(this) && !SpeakerVerifier.isBypassActive() && SpeakerVerifier.isEnrolled(this)) {
            return;
        }
        boolean inActiveWindow = System.currentTimeMillis() <= followUpUntil;
        int wakeEnd = wakeEndIndex(partial, assistantName);
        if (wakeWord && !inActiveWindow && wakeEnd < 0) return;
        String stripped = wakeEnd >= 0 ? stripLeadingPunctuation(partial.substring(wakeEnd)) : partial;
        if (stripped.isEmpty() || stripped.equals(lastPartialSent)) return;
        lastPartialSent = stripped;
        Consumer pc = partialHook;
        if (pc != null) pc.onCommand(stripped);
    }

    @Override
    public void onResults(Bundle results) {
        recognizing = false;
        lastPartialSent = "";
        restoreBeepStreams();
        if (speaking) return;
        restartAttempts = 0;
        ArrayList<String> got = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        String best = chooseBestCandidate(got);
        boolean dispatched = !best.isEmpty() && dispatch(best);
        if (dispatched) {
            releaseRecognizer();
            restoreBeepStreams();
            handler.removeCallbacks(restartRunnable);
            // Native actions re-arm standby in ~220ms themselves; keep only a short safety fallback.
            handler.postDelayed(restartRunnable, lastHandledNatively ? 1_800L : 3_500L);
            return;
        }
        onCycleEnd(System.currentTimeMillis() <= followUpUntil ? 220L : 700L);
    }

    @Override
    public void onEvent(int eventType, Bundle params) {
    }

    @Override
    public void onDestroy() {
        stopped = true;
        running = false;
        if (instance == this) instance = null;
        if (deviceEventReceiver != null) {
            try {
                unregisterReceiver(deviceEventReceiver);
            } catch (Exception ignored) {
            }
            deviceEventReceiver = null;
        }
        restoreBeepStreams();
        handler.removeCallbacksAndMessages(null);
        stopBargeInMonitor();
        stopQuietGate();
        releaseRecognizer();
        abandonFocus();
        unregisterSensor();
        releaseCmdWakeLock();
        releaseScreenWakeLock();
        if (nativeTts != null) {
            try {
                nativeTts.stop();
                nativeTts.shutdown();
            } catch (Exception ignored) {
            }
            nativeTts = null;
            nativeTtsReady = false;
        }
        setVoiceStateInternal(STATE_IDLE);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

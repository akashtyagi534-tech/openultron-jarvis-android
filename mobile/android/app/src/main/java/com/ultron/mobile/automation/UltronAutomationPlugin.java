package com.ultron.mobile.automation;

import android.Manifest;
import android.accessibilityservice.AccessibilityService;
import android.app.ActivityManager;
import android.app.NotificationManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.AlarmClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.view.KeyEvent;

import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import java.io.File;
import java.util.ArrayList;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadLocalRandom;

/**
 * Module 1, 2 and 4 (native side): notifications, screen reading/control and the
 * app bridge for AntiGem, Gemini, ChatGPT, WhatsApp, Instagram and YouTube.
 *
 * Every method is on-demand and user-triggered. Nothing listens, types, taps or
 * sends unless the HUD calls it after the user asked. The web layer adds the
 * confirmation step for messages and posts.
 */
@CapacitorPlugin(name = "UltronAutomation")
public class UltronAutomationPlugin extends Plugin {

    private static final Map<String, String> PACKAGES = new HashMap<>();
    static {
        PACKAGES.put("antigem", "ai.antigem");
        PACKAGES.put("gemini", "com.google.android.apps.bard");
        PACKAGES.put("chatgpt", "com.openai.chatgpt");
        PACKAGES.put("whatsapp", "com.whatsapp");
        PACKAGES.put("instagram", "com.instagram.android");
        PACKAGES.put("youtube", "com.google.android.youtube");
        PACKAGES.put("gmail", "com.google.android.gm");
    }

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        UltronNotificationListener.setHook(() -> notifyListeners("notification", new JSObject()));
        JarvisVoiceService.setHook(text -> {
            JSObject o = new JSObject();
            o.put("text", text);
            notifyListeners("voiceCommand", o);
        });
        JarvisVoiceService.setPartialHook(text -> {
            JSObject o = new JSObject();
            o.put("text", text);
            notifyListeners("voicePartial", o);
        });
        JarvisVoiceService.setBargeInHook(() -> {
            // Immediately tell the web layer to cut Android TTS / VelvetVoice / queues.
            new Handler(Looper.getMainLooper()).post(() -> notifyListeners("bargeIn", new JSObject()));
        });
        FloatingOrbService.setStopLoopListener(() -> {
            // Orb STOP pill: immediately cancel any running Pro Mode queue too.
            UltronAccessibilityService running = UltronAccessibilityService.get();
            if (running != null) running.cancelProQueue();
            FloatingOrbService.setVisualLoopActive(false, "STOP");
            FloatingOrbService.setLiveStatus("", false);
            notifyListeners("visualAgentStop", new JSObject());
        });
        // Pro Mode live status: short clean step lines on the overlay + liveStatus event (never raw labels).
        UltronAccessibilityService.setProStatusListener((status, step, total, done, ok, message) -> {
            FloatingOrbService.setLiveStatus(status, !done);
            JSObject o = new JSObject();
            o.put("status", status == null ? "" : status);
            o.put("step", step);
            o.put("total", total);
            o.put("done", done);
            o.put("ok", ok);
            o.put("message", message == null ? "" : message);
            new Handler(Looper.getMainLooper()).post(() -> notifyListeners("liveStatus", o));
        });
        // One-time Anti Gravity handoff outcome (sent / failed / expired) from the
        // AccessibilityService; forwarded to the HUD on the main thread.
        UltronAccessibilityService.setHandoffListener((ok, stage, message) -> {
            JSObject o = new JSObject();
            o.put("ok", ok);
            o.put("stage", stage);
            o.put("message", message);
            new Handler(Looper.getMainLooper()).post(() -> notifyListeners("antiGravityHandoff", o));
        });
    }

    @Override
    protected void handleOnDestroy() {
        UltronAccessibilityService.setHandoffListener(null);
        UltronAccessibilityService.setProStatusListener(null);
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc != null) {
            svc.cancelAntiGravityHandoff();
            svc.cancelProQueue();
        }
        UltronNotificationListener.setHook(null);
        JarvisVoiceService.setHook(null);
        JarvisVoiceService.setPartialHook(null);
        FloatingOrbService.setStopLoopListener(null);
        FloatingOrbService.setVisualLoopActive(false, "STOP");
        FloatingOrbService.setLiveStatus("", false);
        worker.shutdownNow();
    }

    // ------------------------------------------------------------ status
    @PluginMethod
    public void status(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        boolean accessibility = svc != null;
        if (svc != null) svc.ensureCursorOverlay();
        JSObject ret = new JSObject();
        ret.put("notifications", UltronNotificationListener.isConnected());
        ret.put("accessibility", accessibility);
        ret.put("cursor", svc != null && svc.isCursorAttached());
        ret.put("cursorError", svc == null ? "Accessibility service is off" : svc.cursorError());
        ret.put("cursorWindowType", svc == null ? 0 : svc.cursorWindowType());
        ret.put("canCapture", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String what = call.getString("what", "");
        Intent i = PermissionManagerPlugin.buildSpecialSettingsIntent(getContext(), what);
        getContext().startActivity(i);
        call.resolve();
    }

    // ------------------------------------------- GitHub skill -> Anti Gravity
    /** Live AccessibilityService connection state (used by the Auto-Send toggle). */
    @PluginMethod
    public void accessibilityEnabled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", UltronAccessibilityService.get() != null);
        call.resolve(ret);
    }

    /**
     * User-triggered handoff: copies the generated prompt, launches the Anti
     * Gravity app (or the share chooser if no app is installed), and arms a
     * single, short-lived AccessibilityService paste + Send click only when
     * autoSend is requested AND the service is connected. Never claims sent.
     */
    @PluginMethod
    public void handoffToAntiGravity(PluginCall call) {
        final String prompt = call.getString("prompt", "");
        final boolean autoSend = Boolean.TRUE.equals(call.getBoolean("autoSend", false));
        final boolean pasteOnly = Boolean.TRUE.equals(call.getBoolean("pasteOnly", false));
        if (prompt == null || prompt.trim().isEmpty()) {
            call.reject("Prompt khali hai — pehle GitHub skill import karein.");
            return;
        }
        final Context ctx = getContext();
        JSObject ret = new JSObject();

        boolean copied = false;
        try {
            ClipboardManager cm = (ClipboardManager) ctx.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("Anti Gravity prompt", prompt));
                copied = true;
            }
        } catch (Exception ignored) {
        }

        UltronAccessibilityService svc = UltronAccessibilityService.get();
        final boolean accessibility = svc != null;
        final String targetPkg = findAntiGravityPackage(ctx);
        final boolean appFound = targetPkg != null && !targetPkg.isEmpty();

        boolean launched = false;
        if (appFound) {
            try {
                Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(targetPkg);
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(launch);
                    launched = true;
                }
            } catch (Exception ignored) {
            }
        }
        if (!launched) {
            // Share fallback: user picks Anti Gravity (or any app) from the chooser.
            try {
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType("text/plain");
                share.putExtra(Intent.EXTRA_SUBJECT, "Anti Gravity integration prompt");
                share.putExtra(Intent.EXTRA_TEXT, prompt);
                Intent chooser = Intent.createChooser(share, "Anti Gravity ko prompt bhejein");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(chooser);
                launched = true;
            } catch (Exception ignored) {
            }
        }

        boolean armed = false;
        if ((autoSend || pasteOnly) && accessibility && appFound && svc != null) {
            armed = svc.armAntiGravityHandoff(prompt, targetPkg, autoSend && !pasteOnly);
        }

        final String message;
        if (armed && pasteOnly) {
            message = "Anti Gravity khul raha hai — prompt fill hoga (Send Sentinel approval par rukega).";
        } else if (armed) {
            message = "Anti Gravity khul raha hai — prompt paste + Send try ho raha hai…";
        } else if (autoSend && !accessibility) {
            message = appFound
                    ? "Accessibility service OFF hai — Anti Gravity khol diya, prompt copied hai; paste karke send karein."
                    : "Prompt ready & copied — Accessibility OFF hai aur Anti Gravity app installed nahi mili; paste/send karein.";
        } else if (autoSend && appFound && !armed) {
            message = "Auto-Send arm nahi ho paya — Prompt ready & copied, Anti Gravity mein paste/send karein.";
        } else if (appFound) {
            message = "Prompt copied hai — Anti Gravity khol diya, paste karke send karein.";
        } else if (launched) {
            message = "Prompt ready & copied — Anti Gravity app installed nahi mili, share menu khol diya.";
        } else {
            message = "Prompt ready & copied — Anti Gravity mein paste/send karein.";
        }

        ret.put("copied", copied);
        ret.put("accessibility", accessibility);
        ret.put("appFound", appFound);
        ret.put("packageName", targetPkg == null ? "" : targetPkg);
        ret.put("launched", launched);
        ret.put("armed", armed);
        ret.put("autoSendRequested", autoSend);
        ret.put("message", message);
        call.resolve(ret);
    }

    private static final String[] ANTIGRAVITY_PACKAGES = new String[]{
            "com.google.antigravity",
            "com.google.android.antigravity",
            "ai.antigravity",
            "ai.antigravity.app",
            "com.antigravity",
            "com.antigravity.app",
            "dev.antigravity",
            "app.antigravity"
    };

    /**
     * Locate the installed Anti Gravity app: first by launcher label / package
     * containing "antigravity" ("anti gravity"), then by known package ids.
     */
    private String findAntiGravityPackage(Context ctx) {
        PackageManager pm = ctx.getPackageManager();
        if (pm == null) return null;
        try {
            Intent launcher = new Intent(Intent.ACTION_MAIN);
            launcher.addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> apps = pm.queryIntentActivities(launcher, 0);
            if (apps != null) {
                for (ResolveInfo ri : apps) {
                    if (ri == null || ri.activityInfo == null) continue;
                    String pkg = ri.activityInfo.packageName;
                    if (pkg == null || pkg.equals(ctx.getPackageName())) continue;
                    CharSequence labelCs = null;
                    try {
                        labelCs = ri.loadLabel(pm);
                    } catch (Exception ignored) {
                    }
                    String label = labelCs == null ? "" : labelCs.toString().toLowerCase();
                    String flat = label.replaceAll("[\\s_\\-]+", "");
                    if (flat.contains("antigravity") || pkg.toLowerCase().contains("antigravity")) {
                        return pkg;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        for (String pkg : ANTIGRAVITY_PACKAGES) {
            try {
                if (pm.getLaunchIntentForPackage(pkg) != null) return pkg;
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    // ---------------------------------------------------- hands-free listener
    @PluginMethod
    public void startJarvis(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("Microphone permission is off. Allow Microphone for Ultron first.");
            return;
        }
        String mode = call.getString("listenMode", "");
        String name = call.getString("assistantName", "");
        boolean wake = call.getBoolean("wakeWord", true);
        // Single-instance fast path: avoid tearing down SpeechRecognizer if already running in the same mode.
        if (JarvisVoiceService.isRunning()
                && (mode == null || mode.isEmpty() || mode.equalsIgnoreCase(JarvisVoiceService.listenMode()))) {
            JarvisVoiceService.setWakeWord(wake);
            if (name != null && !name.isEmpty()) JarvisVoiceService.setAssistantName(name);
            JSObject ret = new JSObject();
            ret.put("running", true);
            call.resolve(ret);
            return;
        }
        Intent i = new Intent(getContext(), JarvisVoiceService.class);
        i.putExtra("wakeWord", wake);
        if (mode != null && !mode.isEmpty()) i.putExtra("listenMode", mode);
        if (name != null && !name.isEmpty()) i.putExtra("assistantName", name);
        getContext().startForegroundService(i);
        JSObject ret = new JSObject();
        ret.put("running", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopJarvis(PluginCall call) {
        getContext().stopService(new Intent(getContext(), JarvisVoiceService.class));
        call.resolve();
    }

    @PluginMethod
    public void setWakeWord(PluginCall call) {
        JarvisVoiceService.setWakeWord(call.getBoolean("on", true));
        call.resolve();
    }

    @PluginMethod
    public void setListenMode(PluginCall call) {
        JarvisVoiceService.setListenMode(call.getString("mode", "ON"));
        Intent i = new Intent(getContext(), JarvisVoiceService.class);
        i.putExtra("listenMode", call.getString("mode", "ON"));
        if (JarvisVoiceService.isRunning()) {
            // onStartCommand re-applies the mode (stops the quiet gate / recognizer,
            // registers or unregisters the shake sensor).
            getContext().startService(i);
        }
        call.resolve();
    }

    @PluginMethod
    public void setAssistantName(PluginCall call) {
        JarvisVoiceService.setAssistantName(call.getString("name", "Jarvis"));
        call.resolve();
    }

    @PluginMethod
    public void setJarvisSpeaking(PluginCall call) {
        JarvisVoiceService.setSpeaking(call.getBoolean("speaking", false));
        call.resolve();
    }

    @PluginMethod
    public void setVoiceState(PluginCall call) {
        FloatingOrbService.setVoiceState(call.getString("state", "IDLE"));
        call.resolve();
    }

    @PluginMethod
    public void jarvisStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("running", JarvisVoiceService.isRunning());
        ret.put("wakeWord", JarvisVoiceService.wakeWord());
        ret.put("lastHeard", JarvisVoiceService.lastHeard());
        ret.put("listenMode", JarvisVoiceService.listenMode());
        ret.put("assistantName", JarvisVoiceService.assistantName());
        ret.put("voiceState", JarvisVoiceService.voiceState());
        ret.put("micAlive", JarvisVoiceService.isRunning() && JarvisVoiceService.lastMicError().isEmpty());
        ret.put("lastMicError", JarvisVoiceService.lastMicError());
        call.resolve(ret);
    }

    /**
     * One-shot SpeechRecognizer for the main HUD / floating orb push-to-talk.
     * Always created and started on the Android main looper and resolves with
     * an empty string for silence/no-match instead of throwing a scary error.
     */
    @PluginMethod
    public void listenOnce(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("Microphone permission is off. Allow Microphone for Ultron.");
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("Speech recognition is not available on this phone.");
            return;
        }
        final String lang = call.getString("lang", "hi-IN");
        final Handler main = new Handler(Looper.getMainLooper());
        call.setKeepAlive(true);
        // Pause background JarvisVoiceService so War Room / push-to-talk gets exclusive mic
        // instead of failing silently with ERROR_RECOGNIZER_BUSY ("Kuch sunai nahi diya").
        JarvisVoiceService.pauseForOneShot(true);
        SpeakerVerifier.grantManualBypass(20_000L);
        main.postDelayed(() -> {
            final SpeechRecognizer[] rec = new SpeechRecognizer[1];
            final boolean[] done = new boolean[1];
            Runnable cleanupAndResume = () -> {
                try {
                    if (rec[0] != null) rec[0].destroy();
                } catch (Exception ignored) {
                }
                rec[0] = null;
                JarvisVoiceService.pauseForOneShot(false);
            };
            Runnable finishEmpty = () -> {
                if (done[0]) return;
                done[0] = true;
                cleanupAndResume.run();
                JSObject ret = new JSObject();
                ret.put("text", "");
                call.resolve(ret);
            };
            try {
                rec[0] = SpeechRecognizer.createSpeechRecognizer(getContext());
                rec[0].setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle params) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {}
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onEvent(int eventType, Bundle params) {}
                    @Override public void onPartialResults(Bundle partialResults) {}

                    @Override
                    public void onError(int error) {
                        if (done[0]) return;
                        done[0] = true;
                        cleanupAndResume.run();
                        JSObject ret = new JSObject();
                        ret.put("text", "");
                        call.resolve(ret);
                    }

                    @Override
                    public void onResults(Bundle results) {
                        if (done[0]) return;
                        done[0] = true;
                        ArrayList<String> got = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        String text = got != null && !got.isEmpty() ? got.get(0) : "";
                        cleanupAndResume.run();
                        JSObject ret = new JSObject();
                        ret.put("text", text);
                        call.resolve(ret);
                    }
                });
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getContext().getPackageName());
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2200L);
                i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 1500L);
                rec[0].startListening(i);
                // Generous 10s safety cap so users can finish a full Hindi/Hinglish directive.
                main.postDelayed(() -> {
                    if (done[0]) return;
                    try {
                        if (rec[0] != null) rec[0].cancel();
                    } catch (Exception ignored) {
                    }
                    finishEmpty.run();
                }, 10_000L);
            } catch (Exception e) {
                finishEmpty.run();
            }
        }, 160L);
    }

    /** Real battery percentage and RAM usage for the HUD status bar. */
    @PluginMethod
    public void deviceStats(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            BatteryManager bm = (BatteryManager) getContext().getSystemService(Context.BATTERY_SERVICE);
            int pct = bm != null ? bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) : -1;
            Intent batt = getContext().registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            boolean charging = false;
            if (batt != null) {
                int status = batt.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                charging = status == BatteryManager.BATTERY_STATUS_CHARGING
                        || status == BatteryManager.BATTERY_STATUS_FULL;
                if (pct < 0) {
                    int level = batt.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                    int scale = batt.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                    if (level >= 0 && scale > 0) pct = Math.round(level * 100f / scale);
                }
            }
            if (pct >= 0) ret.put("power", pct);
            else ret.put("power", JSONObject.NULL);
            ret.put("charging", charging);
        } catch (Exception e) {
            ret.put("power", JSONObject.NULL);
            ret.put("charging", false);
        }
        try {
            ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            if (am != null) am.getMemoryInfo(mi);
            if (mi.totalMem > 0) {
                ret.put("memoryPct", Math.round((mi.totalMem - mi.availMem) * 100f / mi.totalMem));
            } else {
                ret.put("memoryPct", JSONObject.NULL);
            }
        } catch (Exception e) {
            ret.put("memoryPct", JSONObject.NULL);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void batteryOptStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ignoring", PermissionManagerPlugin.isIgnoringBatteryOptimizations(getContext()));
        call.resolve(ret);
    }

    // --------------------------------------------------------- floating orb
    @PluginMethod
    public void showOrb(PluginCall call) {
        if (!PermissionManagerPlugin.canDrawOverlays(getContext())) {
            call.reject("Overlay permission is off. Enable \"Display over other apps\" for Ultron.");
            return;
        }
        if (FloatingOrbService.running) {
            call.resolve();
            return;
        }
        getContext().startForegroundService(new Intent(getContext(), FloatingOrbService.class));
        call.resolve();
    }

    @PluginMethod
    public void hideOrb(PluginCall call) {
        getContext().stopService(new Intent(getContext(), FloatingOrbService.class));
        call.resolve();
    }

    @PluginMethod
    public void orbStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("permission", PermissionManagerPlugin.canDrawOverlays(getContext()));
        ret.put("running", FloatingOrbService.running);
        // Live sync with AccessibilityService instance: the HUD/orb toggle can show the real state.
        ret.put("accessibility", UltronAccessibilityService.get() != null);
        ret.put("proRunning", UltronAccessibilityService.get() != null
                && UltronAccessibilityService.get().isProQueueRunning());
        call.resolve(ret);
    }

    // ------------------------------------------------------------ Pro Mode queue
    /**
     * Run an ordered live step queue natively: one step at a time, settle
     * 400-700ms, re-read rootInActiveWindow, max 3 attempts/step, cancelable
     * from the floating STOP pill. Steps: BACK, HOME, SCROLL_DOWN, SCROLL_UP,
     * OPEN_WHATSAPP, FIND_AND_CLICK{text}, TYPE_IN_BOX{text,box}, CLICK_SEND.
     */
    @PluginMethod
    public void runProQueue(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        final JSArray steps;
        try {
            steps = call.getArray("steps");
        } catch (Exception e) {
            call.reject("Live steps padh nahi paya.");
            return;
        }
        if (steps == null || steps.length() == 0) {
            call.reject("Koi live step nahi mila.");
            return;
        }
        final String app = call.getString("app", "");
        final String contact = call.getString("contact", "");
        call.setKeepAlive(true);
        FloatingOrbService.setVisualLoopActive(true, "STOP");
        worker.execute(() -> {
            try {
                JSONObject res = svc.runStepQueue(steps, app, contact);
                FloatingOrbService.setVisualLoopActive(false, "STOP");
                if (res == null) {
                    call.reject("Live action poora nahi hua.");
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("ok", res.optBoolean("ok", false));
                ret.put("cancelled", res.optBoolean("cancelled", false));
                ret.put("message", res.optString("message", ""));
                ret.put("stepsRun", res.optInt("stepsRun", 0));
                ret.put("total", res.optInt("total", 0));
                ret.put("sent", res.optBoolean("sent", false));
                ret.put("lastAction", res.optString("lastAction", ""));
                if (res.has("incident") && !res.isNull("incident")) {
                    ret.put("incident", res.optJSONObject("incident"));
                }
                if (res.has("verification") && !res.isNull("verification")) {
                    ret.put("verification", res.optJSONArray("verification"));
                }
                call.resolve(ret);
            } catch (Exception e) {
                FloatingOrbService.setVisualLoopActive(false, "STOP");
                FloatingOrbService.setLiveStatus("", false);
                call.reject(e.getMessage() == null ? "Live action poora nahi hua." : e.getMessage());
            }
        });
    }

    /** Stop/Cancel button for Pro Mode live actions. */
    @PluginMethod
    public void cancelProQueue(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc != null) svc.cancelProQueue();
        FloatingOrbService.setVisualLoopActive(false, "STOP");
        FloatingOrbService.setLiveStatus("", false);
        call.resolve();
    }

    @PluginMethod
    public void proStatus(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        JSObject ret = new JSObject();
        ret.put("running", svc != null && svc.isProQueueRunning());
        ret.put("status", svc == null ? "" : svc.proQueueStatus());
        ret.put("accessibility", svc != null);
        call.resolve(ret);
    }

    /** True once when the app was opened by tapping the floating orb; clears the flag. */
    /** Update the pass-through transcript overlay (touches still go to the app underneath). */
    @PluginMethod
    public void updateOverlay(PluginCall call) {
        String title = call.getString("title", "");
        String line = call.getString("line", "");
        String color = call.getString("color", "");
        boolean visible = call.getBoolean("visible", line != null && !line.isEmpty());
        FloatingOrbService.updateHud(title, line, color, visible);
        call.resolve();
    }

    @PluginMethod
    public void consumeOrbVoice(PluginCall call) {
        boolean voice = false;
        try {
            Intent intent = getActivity().getIntent();
            if (intent != null && intent.getBooleanExtra("orbVoice", false)) {
                voice = true;
                intent.removeExtra("orbVoice");
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("orbVoice", voice);
        call.resolve(ret);
    }

    // ------------------------------------------------------ notifications
    @PluginMethod
    public void notifications(PluginCall call) {
        int limit = call.getInt("limit", 50);
        String pkg = call.getString("pkg", "");
        JSONArray rows = UltronNotificationListener.recent(limit, pkg);
        JSObject ret = new JSObject();
        ret.put("notifications", rows);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearNotifications(PluginCall call) {
        UltronNotificationListener.clear();
        call.resolve();
    }

    // ------------------------------------------------------- screen read
    @PluginMethod
    public void screenText(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc == null) {
            call.reject("Accessibility is off. Turn on Ultron under Android accessibility settings.");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("text", svc.screenText());
        ret.put("pkg", svc.activePackage());
        call.resolve(ret);
    }

    @PluginMethod
    public void screenNodes(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc == null) {
            call.reject("Accessibility is off. Turn on Ultron under Android accessibility settings.");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("nodes", svc.screenNodes());
        ret.put("pkg", svc.activePackage());
        call.resolve(ret);
    }

    /** Compact top-to-bottom visible nodes `{ idx, text, desc, cls, bounds, cx, cy }`. */
    @PluginMethod
    public void getStructuredScreenNodes(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        JSObject ret = new JSObject();
        ret.put("nodes", svc.getStructuredScreenNodes());
        ret.put("pkg", svc.activePackage());
        ret.put("screenWidth", svc.getResources().getDisplayMetrics().widthPixels);
        ret.put("screenHeight", svc.getResources().getDisplayMetrics().heightPixels);
        call.resolve(ret);
    }

    /** Match by partial text/contact name and optional 0-based top-to-bottom rowIndex. */
    @PluginMethod
    public void clickNodeByTextOrPosition(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final String text = call.getString("text", "");
        final int rowIndex = call.getInt("rowIndex", -1);
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                JSONObject res = svc.clickNodeByTextOrPosition(text, rowIndex);
                JSObject ret = new JSObject();
                ret.put("ok", res.optBoolean("ok", false));
                ret.put("via", res.optString("via", "none"));
                if (res.has("idx")) ret.put("idx", res.optInt("idx"));
                if (res.has("label")) ret.put("label", res.optString("label"));
                if (res.has("cx")) ret.put("cx", res.optInt("cx"));
                if (res.has("cy")) ret.put("cy", res.optInt("cy"));
                if (res.has("reason")) ret.put("reason", res.optString("reason"));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Node click failed." : e.getMessage());
            }
        });
    }

    /** Fast Android 11+ AccessibilityService.takeScreenshot() compressed to ~720px JPEG q=70. */
    @PluginMethod
    public void captureScreenBase64(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final int maxWidth = call.getInt("maxWidth", 720);
        final int quality = call.getInt("quality", 70);
        call.setKeepAlive(true);
        svc.captureScreenBase64(maxWidth, quality, new UltronAccessibilityService.ScreenshotResultCallback() {
            @Override
            public void onSuccess(String dataUrl, int width, int height, int screenWidth, int screenHeight) {
                JSObject ret = new JSObject();
                ret.put("image", dataUrl);
                ret.put("width", width);
                ret.put("height", height);
                ret.put("screenWidth", screenWidth);
                ret.put("screenHeight", screenHeight);
                call.resolve(ret);
            }

            @Override
            public void onFailure(String reason) {
                call.reject(reason == null ? "Screenshot failed." : reason);
            }
        });
    }

    /** Crisp 60ms single-finger touch tap at screen pixel coordinates. */
    @PluginMethod
    public void tapAt(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        Integer x = call.getInt("x");
        Integer y = call.getInt("y");
        if (x == null || y == null) {
            call.reject("Give x and y coordinates to tapAt.");
            return;
        }
        boolean ok = svc.tapAt(x, y);
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        ret.put("x", x);
        ret.put("y", y);
        if (!ok) ret.put("reason", "Tap blocked or gesture dispatch failed.");
        call.resolve(ret);
    }

    /** Real GestureDescription drag (default 320ms) for lists, browsers, and games like Chess. */
    @PluginMethod
    public void dragBetween(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        Integer fromX = call.getInt("fromX");
        Integer fromY = call.getInt("fromY");
        Integer toX = call.getInt("toX");
        Integer toY = call.getInt("toY");
        int durationMs = call.getInt("durationMs", 320);
        if (fromX == null || fromY == null || toX == null || toY == null) {
            call.reject("Give fromX, fromY, toX, and toY to dragBetween.");
            return;
        }
        boolean ok = svc.dragBetween(fromX, fromY, toX, toY, durationMs);
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        ret.put("fromX", fromX);
        ret.put("fromY", fromY);
        ret.put("toX", toX);
        ret.put("toY", toY);
        ret.put("durationMs", durationMs);
        if (!ok) ret.put("reason", "Drag blocked or gesture dispatch failed.");
        call.resolve(ret);
    }

    // ------------------------------------------------------- screen act
    @PluginMethod
    public void tap(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        String text = call.getString("text", "");
        boolean ok;
        if (!text.isEmpty()) {
            ok = svc.tapText(text);
        } else if (call.getInt("x") != null && call.getInt("y") != null) {
            ok = svc.tap(call.getInt("x"), call.getInt("y"));
        } else {
            call.reject("Give text or x/y to tap.");
            return;
        }
        resolveOk(call, ok, "Nothing matching that was found on screen.");
    }

    /** ARTEMIS XML-first tap with PortalSafetyGuard pre-check and coordinate fallback. */
    @PluginMethod
    public void tapWithFallback(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final String text = call.getString("text", "");
        final String viewId = call.getString("viewId", "");
        final String position = call.getString("position", "");
        final int x = call.getInt("x") != null ? call.getInt("x") : -1;
        final int y = call.getInt("y") != null ? call.getInt("y") : -1;
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                JSONObject res = (position != null && !position.trim().isEmpty())
                        ? svc.tapSpatialMatch(text, position.trim())
                        : svc.tapWithFallback(text, viewId, x, y);
                JSObject ret = new JSObject();
                ret.put("ok", res.optBoolean("ok", false));
                ret.put("via", res.optString("via", "none"));
                if (res.has("healedX")) ret.put("healedX", res.optInt("healedX"));
                if (res.has("healedY")) ret.put("healedY", res.optInt("healedY"));
                if (res.has("reason")) ret.put("reason", res.optString("reason"));
                if (res.has("incident") && !res.isNull("incident")) {
                    ret.put("incident", res.optJSONObject("incident"));
                }
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Tap failed." : e.getMessage());
            }
        });
    }

    /** ARTEMIS index-first tap with dynamic XML lookup and pixel gesture fallback. */
    @PluginMethod
    public void clickNodeByIndex(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final int idx = call.getInt("idx", -1);
        final int x = call.getInt("x") != null ? call.getInt("x") : -1;
        final int y = call.getInt("y") != null ? call.getInt("y") : -1;
        if (idx < 0 && (x < 0 || y < 0)) {
            call.reject("Give idx or fallback x/y coordinates.");
            return;
        }
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                JSONObject res = svc.clickNodeByIndex(idx, x, y);
                JSObject ret = JSObject.fromJSONObject(res);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Index tap failed." : e.getMessage());
            }
        });
    }

    /** Atomic indexed UI hierarchy tree + live screenshot capture (ARTEMIS Flash snapshot). */
    @PluginMethod
    public void captureIndexedSnapshot(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final int maxWidth = call.getInt("maxWidth", 720);
        final int quality = call.getInt("quality", 64);
        final JSONArray nodes = svc.getStructuredScreenNodes();
        final String pkg = svc.activePackage();
        call.setKeepAlive(true);
        svc.captureScreenBase64(maxWidth, quality, new UltronAccessibilityService.ScreenshotResultCallback() {
            @Override
            public void onSuccess(String dataUrl, int width, int height, int screenWidth, int screenHeight) {
                JSObject ret = new JSObject();
                ret.put("nodes", nodes);
                ret.put("pkg", pkg == null ? "" : pkg);
                ret.put("image", dataUrl);
                ret.put("width", width);
                ret.put("height", height);
                ret.put("screenWidth", screenWidth);
                ret.put("screenHeight", screenHeight);
                ret.put("timestamp", System.currentTimeMillis());
                call.resolve(ret);
            }

            @Override
            public void onFailure(String reason) {
                JSObject ret = new JSObject();
                ret.put("nodes", nodes);
                ret.put("pkg", pkg == null ? "" : pkg);
                ret.put("image", "");
                ret.put("width", 0);
                ret.put("height", 0);
                ret.put("screenWidth", svc.getResources().getDisplayMetrics().widthPixels);
                ret.put("screenHeight", svc.getResources().getDisplayMetrics().heightPixels);
                ret.put("screenshotError", reason);
                ret.put("timestamp", System.currentTimeMillis());
                call.resolve(ret);
            }
        });
    }

    /** ARTEMIS click_sequence: 2-3+ rapid back-to-back taps (120-250ms spacing) for transient UI. */
    @PluginMethod
    public void clickSequence(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final JSArray points;
        try {
            points = call.getArray("points");
        } catch (Exception e) {
            call.reject("Invalid click sequence points.");
            return;
        }
        final int delayMs = call.getInt("delayMs", 180);
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                JSONObject res = svc.clickSequence(points, delayMs);
                JSObject ret = new JSObject();
                ret.put("ok", res.optBoolean("ok", false));
                ret.put("executed", res.optInt("executed", 0));
                ret.put("total", res.optInt("total", 0));
                ret.put("skipped", res.optInt("skipped", 0));
                if (res.has("abortedAt")) ret.put("abortedAt", res.optInt("abortedAt"));
                if (res.has("incident") && !res.isNull("incident")) {
                    ret.put("incident", res.optJSONObject("incident"));
                }
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Click sequence failed." : e.getMessage());
            }
        });
    }

    /** ARTEMIS fast-action burst: back-to-back taps/swipes/waits with no LLM round-trip. */
    @PluginMethod
    public void runActionBurst(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final JSArray actions;
        try {
            actions = call.getArray("actions");
        } catch (Exception e) {
            call.reject("Invalid action burst list.");
            return;
        }
        final int delayMs = call.getInt("delayMs", 180);
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                JSONObject res = svc.runActionBurst(actions, delayMs);
                JSObject ret = new JSObject();
                ret.put("ok", res.optBoolean("ok", false));
                ret.put("executed", res.optInt("executed", 0));
                ret.put("total", res.optInt("total", 0));
                ret.put("skipped", res.optInt("skipped", 0));
                if (res.has("abortedAt")) ret.put("abortedAt", res.optInt("abortedAt"));
                if (res.has("incident") && !res.isNull("incident")) {
                    ret.put("incident", res.optJSONObject("incident"));
                }
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Action burst failed." : e.getMessage());
            }
        });
    }

    @PluginMethod
    public void lastIncident(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        JSObject ret = new JSObject();
        JSONObject inc = svc == null ? null : svc.getLastIncident();
        if (inc != null) {
            ret.put("incident", inc);
        } else {
            ret.put("incident", JSONObject.NULL);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void scroll(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        resolveOk(call, svc.scroll(call.getString("direction", "forward")), "Could not scroll this screen.");
    }

    @PluginMethod
    public void typeText(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        String text = call.getString("text", "");
        resolveOk(call, svc.typeText(text), "No text field found on screen.");
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        com.ultron.mobile.MainActivity.setKeepScreenOnPreference(getContext(), on);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("on", on);
        call.resolve(ret);
    }

    @PluginMethod
    public void getKeepScreenOn(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("on", com.ultron.mobile.MainActivity.isKeepScreenOnEnabled(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void wakeScreen(PluginCall call) {
        JarvisVoiceService.wakeScreenAndBringForward(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void lockScreen(PluginCall call) {
        JarvisVoiceService.releaseScreenWakeLock();
        UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.P) {
            call.reject("Android 9+ required to lock screen.");
            return;
        }
        resolveOk(call, svc.pressAction(AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN), "Android refused lock screen action.");
    }

    @PluginMethod
    public void sleepVoice(PluginCall call) {
        JarvisVoiceService.sleepIfRunning();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void press(PluginCall call) {
        UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        int action;
        String kind = call.getString("action", "back");
        if ("home".equals(kind)) {
            action = AccessibilityService.GLOBAL_ACTION_HOME;
        } else if ("recents".equals(kind)) {
            action = AccessibilityService.GLOBAL_ACTION_RECENTS;
        } else if ("notifications".equals(kind)) {
            action = AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS;
        } else if ("quickSettings".equals(kind)) {
            action = AccessibilityService.GLOBAL_ACTION_QUICK_SETTINGS;
        } else if ("screenshot".equals(kind)) {
            if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.P) {
                call.reject("Android 9+ required for screenshot action.");
                return;
            }
            action = AccessibilityService.GLOBAL_ACTION_TAKE_SCREENSHOT;
        } else if ("power".equals(kind)) {
            action = AccessibilityService.GLOBAL_ACTION_POWER_DIALOG;
        } else if ("lock".equals(kind)) {
            if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.P) {
                call.reject("Android 9+ required to lock screen.");
                return;
            }
            action = AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN;
        } else {
            action = AccessibilityService.GLOBAL_ACTION_BACK;
        }
        resolveOk(call, svc.pressAction(action), "Android refused that action.");
    }

    /**
     * Offline Instant Command Router: runs before any LLM call. Returns
     * { handled: true, ok: true|false, action, reason?, incident? } when a
     * local phone command matched, otherwise { handled: false } so the caller
     * forwards the query to Live Brain. Never fakes ok=true on failure.
     */
    @PluginMethod
    public void offlineCommand(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        String text = call.getString("text", "");
        JSObject ret = new JSObject();
        if (svc == null || text == null || text.trim().isEmpty()) {
            ret.put("handled", false);
            call.resolve(ret);
            return;
        }
        JSONObject res = svc.handleOfflineCommandDetailed(text, svc);
        ret.put("handled", res.optBoolean("handled", false));
        if (res.has("ok")) ret.put("ok", res.optBoolean("ok", false));
        if (res.has("action")) ret.put("action", res.optString("action", ""));
        if (res.has("reason")) ret.put("reason", res.optString("reason", ""));
        if (res.has("incident") && !res.isNull("incident")) {
            ret.put("incident", res.optJSONObject("incident"));
        }
        call.resolve(ret);
    }

    /**
     * Active-app search/type with zero LLM: focuses an editable field (or taps
     * a search icon then waits ~300ms), fills it with ACTION_SET_TEXT, and only
     * falls back to clipboard + ACTION_PASTE when ACTION_SET_TEXT returns false.
     */
    @PluginMethod
    public void searchOrType(PluginCall call) {
        final String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.reject("Text khali hai.");
            return;
        }
        final UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                int res = svc.searchOrType(text);
                if (res == 1 || res == 2) {
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("via", res == 1 ? "set_text" : "paste");
                    call.resolve(ret);
                } else if (res == 0) {
                    call.reject("Screen par search bar ya input box nahi mila.", "NO_INPUT_FIELD");
                } else {
                    call.reject("Search bar mila, par text type nahi ho paya.", "TYPE_FAILED");
                }
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Type nahi ho paya." : e.getMessage());
            }
        });
    }

    // ------------------------------------------------------- app bridge
    /**
     * Maps Android system settings phrases directly to native Settings intents so
     * "open settings" / "wifi settings" / "accessibility settings" never reject
     * with "Unknown app: settings". Needs zero extra permissions.
     */
    private Intent resolveSystemSettingsIntent(String raw) {
        if (raw == null) return null;
        String key = raw.trim().toLowerCase().replaceAll("[_\\-]+", " ").replaceAll("\\s+", " ");
        if (key.isEmpty()) return null;
        String action = null;
        switch (key) {
            case "settings":
            case "setting":
            case "phone settings":
            case "phone setting":
            case "android settings":
            case "android setting":
            case "system settings":
            case "mobile settings":
            case "device settings":
                action = Settings.ACTION_SETTINGS;
                break;
            case "wifi":
            case "wi fi":
            case "wifi settings":
            case "wi fi settings":
                action = Settings.ACTION_WIFI_SETTINGS;
                break;
            case "bluetooth":
            case "bluetooth settings":
                action = Settings.ACTION_BLUETOOTH_SETTINGS;
                break;
            case "accessibility":
            case "accessibility settings":
                action = Settings.ACTION_ACCESSIBILITY_SETTINGS;
                break;
            case "app settings":
            case "apps settings":
            case "application settings":
            case "applications settings":
                action = Settings.ACTION_APPLICATION_SETTINGS;
                break;
            case "display settings":
                action = Settings.ACTION_DISPLAY_SETTINGS;
                break;
            case "sound settings":
                action = Settings.ACTION_SOUND_SETTINGS;
                break;
            case "location settings":
                action = Settings.ACTION_LOCATION_SOURCE_SETTINGS;
                break;
            case "storage settings":
                action = Settings.ACTION_INTERNAL_STORAGE_SETTINGS;
                break;
            case "battery settings":
                action = Intent.ACTION_POWER_USAGE_SUMMARY;
                break;
            case "developer settings":
            case "developer options":
                action = Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS;
                break;
            case "notification settings":
            case "notifications settings":
                action = "android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS";
                break;
            default:
                return null;
        }
        return new Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private boolean launchSettingsIntent(Intent i) {
        try {
            getContext().startActivity(i);
            return true;
        } catch (Exception first) {
            try {
                getContext().startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                return true;
            } catch (Exception second) {
                return false;
            }
        }
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String app = call.getString("app", "");
        Intent settingsIntent = resolveSystemSettingsIntent(app);
        if (settingsIntent != null) {
            if (launchSettingsIntent(settingsIntent)) {
                call.resolve();
            } else {
                call.reject("Settings open nahi ho paya.");
            }
            return;
        }
        String pkg = PACKAGES.get(app);
        if (pkg == null) {
            call.reject("Unknown app: " + app);
            return;
        }
        Intent i = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null) {
            call.reject(app + " is not installed on this phone.");
            return;
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** Open an http(s) link in whatever app handles it (YouTube app, browser…). */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://") && !url.startsWith("http://")) {
            call.reject("Only http(s) links are allowed.");
            return;
        }
        boolean isYouTube = false;
        try {
            String host = Uri.parse(url).getHost();
            isYouTube = host != null && (host.endsWith("youtube.com") || host.endsWith("youtu.be"));
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        // For YouTube links, prefer the installed YouTube app directly; some
        // phones have no browser or the browser drops the app link.
        if (isYouTube) {
            Intent yt = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            yt.setPackage("com.google.android.youtube");
            yt.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(yt);
                ret.put("opened", "youtube-search");
                call.resolve(ret);
                return;
            } catch (Exception ignored) {
                // fall through to generic / home launch
            }
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            ret.put("opened", "url");
            call.resolve(ret);
        } catch (Exception e) {
            if (isYouTube) {
                Intent home = getContext().getPackageManager().getLaunchIntentForPackage("com.google.android.youtube");
                if (home != null) {
                    home.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(home);
                    ret.put("opened", "youtube-home");
                    call.resolve(ret);
                    return;
                }
            }
            call.reject("Koi app is link ko nahi khol paya.");
        }
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        String app = call.getString("app", "");
        String text = call.getString("text", "");
        String pkg = PACKAGES.get(app);
        if (pkg == null) {
            call.reject("Unknown app: " + app);
            return;
        }
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_TEXT, text);
        send.setPackage(pkg);
        send.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (send.resolveActivity(getContext().getPackageManager()) == null) {
            call.reject(app + " does not accept shared text.");
            return;
        }
        getContext().startActivity(send);
        call.resolve();
    }

    /**
     * Open an app, type the prompt into its field, press send, then read the
     * answer off the screen. Best effort: every app lays its UI out
     * differently, and it needs the accessibility service.
     */
    @PluginMethod
    public void askApp(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final String app = call.getString("app", "");
        final String prompt = call.getString("prompt", "");
        final String pkg = PACKAGES.get(app);
        if (pkg == null) {
            call.reject("Unknown app: " + app);
            return;
        }
        if (prompt.isEmpty()) {
            call.reject("Nothing to ask.");
            return;
        }
        call.setKeepAlive(true);
        Intent i = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
        if (i == null) {
            call.reject(app + " is not installed on this phone.");
            return;
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);

        worker.execute(() -> {
            try {
                sleep(1800);
                String before = svc.screenText();
                if (!svc.typeText(prompt)) throw new Exception("No text field found in " + app + ".");
                sleep(600);
                if (!tapSend(svc)) throw new Exception("No send button found in " + app + ".");
                String last = "";
                int stable = 0;
                long deadline = System.currentTimeMillis() + 60_000;
                while (System.currentTimeMillis() < deadline) {
                    sleep(900);
                    String now = svc.screenText();
                    if (now.equals(last)) {
                        stable++;
                        if (stable >= 3) break;
                    } else {
                        stable = 0;
                        last = now;
                    }
                }
                JSObject ret = new JSObject();
                ret.put("text", newLines(before, last));
                ret.put("screen", last);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "The app did not answer." : e.getMessage());
            }
        });
    }

    /**
     * Exact Gemini Notebook navigation:
     *  1. Launch Google Gemini (`com.google.android.apps.bard`)
     *  2. Open left navigation drawer / menu
     *  3. Scroll to "Notebooks" and tap it
     *  4. Tap the exact notebook titled `notebookTitle` (default: "J.A.R.V.I.S")
     *  5. Optionally type/send a prompt or workspace update and read back reply
     *
     * Never crashes if Gemini tweaks its UI layout: returns `notebookFound: false`
     * + live screen text so the web layer triggers MediaProjection vision fallback.
     */
    @PluginMethod
    public void openGeminiNotebook(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        final String notebookTitle = call.getString("notebookTitle", "J.A.R.V.I.S").trim();
        final String prompt = call.getString("prompt", "").trim();
        final String pkg = PACKAGES.get("gemini");
        Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
        if (launch == null) {
            call.reject("Google Gemini app installed nahi hai.");
            return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(launch);
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                // Wait up to 3.5s for Gemini to come to foreground.
                long fgDeadline = System.currentTimeMillis() + 3500L;
                while (System.currentTimeMillis() < fgDeadline) {
                    if (pkg.equals(svc.activePackage())) break;
                    sleep(250);
                }
                sleep(900);

                boolean notebookFound = svc.tapTextExact(notebookTitle) || svc.tapText(notebookTitle);
                if (!notebookFound) {
                    // Step 2: open left navigation drawer / menu.
                    if (!svc.openNavigationDrawer()) {
                        // Gentle top-left hamburger gesture fallback.
                        int w = getContext().getResources().getDisplayMetrics().widthPixels;
                        int h = getContext().getResources().getDisplayMetrics().heightPixels;
                        svc.tap(Math.max(56, w / 12), Math.max(120, h / 14));
                    }
                    sleep(800);

                    // Step 3: scroll drawer to find "Notebooks".
                    boolean tappedNotebooks = svc.tapTextExact("Notebooks") || svc.tapText("Notebooks");
                    for (int pass = 0; pass < 4 && !tappedNotebooks; pass++) {
                        svc.scroll("forward");
                        sleep(500);
                        tappedNotebooks = svc.tapTextExact("Notebooks") || svc.tapText("Notebooks");
                    }
                    if (tappedNotebooks) sleep(750);

                    // Step 4: find exact notebook title ("J.A.R.V.I.S").
                    notebookFound = svc.tapTextExact(notebookTitle);
                    if (!notebookFound) {
                        notebookFound = svc.tapText(notebookTitle);
                    }
                    for (int pass = 0; pass < 4 && !notebookFound; pass++) {
                        svc.scroll("forward");
                        sleep(500);
                        notebookFound = svc.tapTextExact(notebookTitle) || svc.tapText(notebookTitle);
                    }
                }

                String replyText = "";
                if (notebookFound) sleep(900);
                String before = svc.screenText();
                if (notebookFound && !prompt.isEmpty()) {
                    boolean typed = svc.focusAndTypeMessageBox(prompt) || svc.typeText(prompt);
                    if (typed) {
                        sleep(500);
                        if (tapSend(svc) || svc.clickSendButton()) {
                            String last = before;
                            int stable = 0;
                            long deadline = System.currentTimeMillis() + 45_000L;
                            while (System.currentTimeMillis() < deadline) {
                                sleep(900);
                                String now = svc.screenText();
                                if (now.equals(last)) {
                                    stable++;
                                    if (stable >= 3) break;
                                } else {
                                    stable = 0;
                                    last = now;
                                }
                            }
                            replyText = newLines(before, last);
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("opened", true);
                ret.put("notebookFound", notebookFound);
                ret.put("text", replyText);
                ret.put("screen", svc.screenText());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Gemini notebook navigation failed." : e.getMessage());
            }
        });
    }

    // ---------------------------------------------------------- WhatsApp
    private String whatsappPackage() {
        for (String p : new String[]{"com.whatsapp", "com.whatsapp.w4b"}) {
            if (getContext().getPackageManager().getLaunchIntentForPackage(p) != null) return p;
        }
        return "com.whatsapp";
    }

    /**
     * Open a chat and type the message. Default never sends; with
     * {@code autoSend:true} it types in the WhatsApp entry box (fallback:
     * first visible EditText via ACTION_SET_TEXT), calls
     * autoSendWhatsAppAfterTyping(500L), and verifies the composer cleared.
     * With a number, wa.me prefills the text; with a contact name,
     * accessibility searches inside WhatsApp.
     */
    @PluginMethod
    public void whatsappCompose(PluginCall call) {
        final String to = call.getString("to", "").trim();
        final String message = DevanagariTransliterator.toHinglish(call.getString("message", ""));
        final boolean autoSend = Boolean.TRUE.equals(call.getBoolean("autoSend", false));
        final String pkg = whatsappPackage();
        String digits = to.replaceAll("[^0-9]", "");
        if (!to.isEmpty() && digits.length() >= 7) {
            final UltronAccessibilityService numSvc = autoSend ? needAccessibility(call) : null;
            if (autoSend && numSvc == null) return;
            String url = "https://wa.me/" + digits + (message.isEmpty() ? "" : "?text=" + Uri.encode(message));
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.setPackage(pkg);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(i);
            } catch (Exception e) {
                call.reject("WhatsApp could not open: " + e.getMessage());
                return;
            }
            if (!autoSend) {
                call.resolve();
                return;
            }
            call.setKeepAlive(true);
            worker.execute(() -> {
                try {
                    long waitUntil = System.currentTimeMillis() + 3500L;
                    while (System.currentTimeMillis() < waitUntil) {
                        String active = numSvc.activePackage();
                        if ("com.whatsapp".equals(active) || "com.whatsapp.w4b".equals(active)) break;
                        sleep(250);
                    }
                    sleep(600);
                    long populateUntil = System.currentTimeMillis() + 2200L;
                    String draft = "";
                    while (System.currentTimeMillis() < populateUntil) {
                        draft = numSvc.getComposerText();
                        if (!draft.isEmpty()) break;
                        sleep(200);
                    }
                    JSObject ret = new JSObject();
                    if (draft.isEmpty()) {
                        ret.put("ok", false);
                        ret.put("typed", false);
                        ret.put("sent", false);
                        call.resolve(ret);
                        return;
                    }
                    numSvc.autoSendWhatsAppAfterTyping(500L);
                    sleep(1200L);
                    boolean cleared = numSvc.getComposerText().isEmpty();
                    ret.put("ok", cleared);
                    ret.put("typed", true);
                    ret.put("sent", cleared);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject(e.getMessage() == null ? "WhatsApp could not be sent." : e.getMessage());
                }
            });
            return;
        }
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
        if (launch == null) {
            call.reject("WhatsApp is not installed.");
            return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(launch);
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                // Wait up to 3.5s for WhatsApp to become active on screen.
                long waitUntil = System.currentTimeMillis() + 3500L;
                while (System.currentTimeMillis() < waitUntil) {
                    String active = svc.activePackage();
                    if (pkg.equals(active) || "com.whatsapp".equals(active) || "com.whatsapp.w4b".equals(active)) break;
                    sleep(250);
                }
                sleep(600);
                if (!to.isEmpty()) {
                    if (!openChatByName(svc, to)) {
                        throw new Exception(to + " nahi mila, kripya manually check karein.");
                    }
                } else if (!message.isEmpty() && !svc.ensureWhatsAppActive()) {
                    // Never type a message while some other app is in front.
                    throw new Exception("WhatsApp open nahi ho paya, kripya manually check karein.");
                }
                if (!message.isEmpty()) {
                    sleep(400);
                    // Message goes ONLY into the verified chat composer (never a search bar or wrong chat).
                    boolean typed = autoSend
                            ? svc.typeWhatsAppAndAutoSend(null, message)
                            : svc.focusAndTypeMessageBox(message);
                    if (!typed) {
                        throw new Exception("Message box nahi mila ya text set nahi hua — kripya manually check karein.");
                    }
                    if (autoSend) {
                        sleep(1200L);
                        boolean cleared = svc.getComposerText().isEmpty();
                        JSObject ret = new JSObject();
                        ret.put("ok", cleared);
                        ret.put("typed", true);
                        ret.put("sent", cleared);
                        call.resolve(ret);
                        return;
                    }
                }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "WhatsApp could not be prepared." : e.getMessage());
            }
        });
    }

    /**
     * Press Send only after explicit user confirmation, and resolve ONLY when
     * the click fired AND the WhatsApp composer actually cleared. Never fakes "sent".
     */
    @PluginMethod
    public void whatsappSend(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                sleep(220);
                boolean sent = svc.clickSendAndVerify();
                if (!sent) {
                    call.reject("Send nahi hua — message box clear nahi hua ya chat open nahi hai, kripya manually check karein.",
                            "SEND_NOT_VERIFIED");
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("sent", true);
                ret.put("cleared", true);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Send nahi hua." : e.getMessage());
            }
        });
    }

    private static boolean isStrayWord(String s) {
        String low = s == null ? "" : s.trim().toLowerCase();
        return low.isEmpty() || low.equals("bhejo") || low.equals("send") || low.equals("open")
                || low.equals("search") || low.equals("karo") || low.equals("kholo")
                || low.equals("message") || low.equals("msg");
    }

    private boolean openChatByName(UltronAccessibilityService svc, String name) throws Exception {
        if (name.isEmpty()) return true; // already in a chat
        if (isStrayWord(name)) throw new Exception("Sahi contact naam batao (e.g. Ayush).");
        // Verify app + Chats list, search via the search bar ONLY, open the row,
        // then verify the top header matches the contact (retries up to 3).
        return svc.openChatWithVerification(name);
    }

    // ---------------------------------------------------------- Instagram
    /**
     * Open Instagram, navigate to Direct Messages / search for the contact,
     * paste the draft message and clear the clipboard. NEVER taps Send.
     */
    @PluginMethod
    public void instagramCompose(PluginCall call) {
        final String to = call.getString("to", "").trim();
        final String message = call.getString("message", "");
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        Intent launch = getContext().getPackageManager().getLaunchIntentForPackage("com.instagram.android");
        if (launch == null) {
            call.reject("Instagram is not installed.");
            return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(launch);
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                sleep(1900);
                // Open Direct Messages inbox (top-right paper plane icon / Messages label).
                if (!svc.tapDescription("message") && !svc.tapDescription("direct")
                        && !svc.tapText("Messages") && !svc.tapIdSuffix("action_bar_inbox_button")) {
                    // Already inside DMs or alternate layout — continue to search.
                }
                sleep(900);
                if (!to.isEmpty()) {
                    if (svc.tapText("Search") || svc.tapDescription("search") || svc.tapIdSuffix("search_edit_text")) {
                        sleep(700);
                    }
                    if (!svc.pasteAndClear(to) && !svc.typeText(to)) {
                        throw new Exception("Instagram search box nahi mila.");
                    }
                    sleep(1200);
                    if (!svc.tapText(to) && !svc.tapDescription(to)) {
                        throw new Exception("Instagram par contact nahi mila: " + to);
                    }
                    sleep(900);
                }
                if (!message.isEmpty()) {
                    if (!svc.pasteAndClear(message) && !svc.typeText(message)) {
                        throw new Exception("Instagram message box nahi mila. Pehle chat kholo.");
                    }
                }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Instagram draft prepare nahi hua." : e.getMessage());
            }
        });
    }

    /** Tap Instagram's Send button after explicit user confirmation. */
    @PluginMethod
    public void instagramSend(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        worker.execute(() -> {
            try {
                sleep(300);
                if (!svc.clickInstagramSendButton()) throw new Exception("Instagram Send button nahi mila.");
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    // ---------------------------------------------------------- Music
    /**
     * Play requested music via YouTube app search or MediaStore music intent
     * while keeping JarvisVoiceService alive in the background.
     */
    @PluginMethod
    public void playMusic(PluginCall call) {
        final String query = call.getString("query", "").trim();
        if (query.isEmpty()) {
            call.reject("Kaun sa gaana bajana hai?");
            return;
        }
        JSObject ret = new JSObject();
        try {
            Intent media = new Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH);
            media.putExtra(android.app.SearchManager.QUERY, query);
            media.putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*");
            media.setPackage("com.google.android.youtube");
            media.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (media.resolveActivity(getContext().getPackageManager()) != null) {
                getContext().startActivity(media);
                ret.put("opened", "youtube-play");
                call.resolve(ret);
                return;
            }
        } catch (Exception ignored) {
        }
        try {
            Intent ytSearch = new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://www.youtube.com/results?search_query=" + Uri.encode(query)));
            ytSearch.setPackage("com.google.android.youtube");
            ytSearch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(ytSearch);
            ret.put("opened", "youtube-search");
            call.resolve(ret);
            return;
        } catch (Exception ignored) {
        }
        try {
            Intent anyMedia = new Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH);
            anyMedia.putExtra(android.app.SearchManager.QUERY, query);
            anyMedia.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(anyMedia);
            ret.put("opened", "media");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Koi music/YouTube app gaana nahi chala paya.");
        }
    }

    // --------------------------------------------------- hardware & phone controls
    private boolean torchState = false;

    /** Toggle or explicitly set the device flashlight via CameraManager. */
    @PluginMethod
    public void setTorch(PluginCall call) {
        try {
            CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) {
                call.reject("Camera service unavailable.");
                return;
            }
            String chosen = null;
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                Boolean hasFlash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer lens = cc.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(hasFlash)
                        && (lens == null || lens == CameraCharacteristics.LENS_FACING_BACK)) {
                    chosen = id;
                    break;
                }
            }
            if (chosen == null) {
                call.reject("Is phone me flash/torch available nahi mila.");
                return;
            }
            boolean target = call.getBoolean("on", !torchState);
            cm.setTorchMode(chosen, target);
            torchState = target;
            JSObject ret = new JSObject();
            ret.put("on", target);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Torch toggle nahi ho paya: " + (e.getMessage() == null ? "camera busy ya permission off" : e.getMessage()));
        }
    }

    /** Configure Shake-to-Wake accelerometer sensitivity live. */
    @PluginMethod
    public void setShakeConfig(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        String sensitivity = call.getString("sensitivity", "medium");
        JarvisVoiceService.setShakeConfig(enabled, sensitivity);
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        ret.put("sensitivity", sensitivity);
        call.resolve(ret);
    }

    /** Direct native device controls: volume, media, brightness, alarms, settings shortcuts. */
    @PluginMethod
    public void deviceControl(PluginCall call) {
        String action = call.getString("action", "");
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        try {
            switch (action) {
                case "volume_up":
                    if (am != null) am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI);
                    break;
                case "volume_down":
                    if (am != null) am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI);
                    break;
                case "mute":
                    if (am != null) am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI);
                    break;
                case "unmute":
                    if (am != null) am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI);
                    break;
                case "volume_set": {
                    int pct = Math.max(0, Math.min(100, call.getInt("value", 50)));
                    if (am != null) {
                        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                        am.setStreamVolume(AudioManager.STREAM_MUSIC, Math.round(max * pct / 100f), AudioManager.FLAG_SHOW_UI);
                    }
                    break;
                }
                case "alarm_volume_set": {
                    int pct = Math.max(0, Math.min(100, call.getInt("value", 70)));
                    if (am != null) {
                        int max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM);
                        am.setStreamVolume(AudioManager.STREAM_ALARM, Math.round(max * pct / 100f), AudioManager.FLAG_SHOW_UI);
                    }
                    break;
                }
                case "ring_volume_set": {
                    int pct = Math.max(0, Math.min(100, call.getInt("value", 60)));
                    if (am != null) {
                        int max = am.getStreamMaxVolume(AudioManager.STREAM_RING);
                        am.setStreamVolume(AudioManager.STREAM_RING, Math.round(max * pct / 100f), AudioManager.FLAG_SHOW_UI);
                    }
                    break;
                }
                case "set_ringer_mode": {
                    String mode = call.getString("mode", "normal").trim().toLowerCase();
                    if (am == null) {
                        call.reject("AudioManager unavailable.");
                        return;
                    }
                    if ("silent".equals(mode)) {
                        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
                        if (nm != null && !nm.isNotificationPolicyAccessGranted()) {
                            getContext().startActivity(new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                            JSObject r = new JSObject();
                            r.put("ok", false);
                            r.put("openedSettings", true);
                            r.put("reason", "DND Access permission required for silent mode.");
                            call.resolve(r);
                            return;
                        }
                        am.setRingerMode(AudioManager.RINGER_MODE_SILENT);
                    } else if ("vibrate".equals(mode)) {
                        am.setRingerMode(AudioManager.RINGER_MODE_VIBRATE);
                    } else {
                        am.setRingerMode(AudioManager.RINGER_MODE_NORMAL);
                    }
                    break;
                }
                case "media_play_pause":
                    dispatchMediaKey(am, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE);
                    break;
                case "media_play":
                case "media_resume":
                    dispatchMediaKey(am, KeyEvent.KEYCODE_MEDIA_PLAY);
                    break;
                case "media_pause":
                    dispatchMediaKey(am, KeyEvent.KEYCODE_MEDIA_PAUSE);
                    break;
                case "media_stop":
                    dispatchMediaKey(am, KeyEvent.KEYCODE_MEDIA_STOP);
                    break;
                case "media_next":
                    dispatchMediaKey(am, KeyEvent.KEYCODE_MEDIA_NEXT);
                    break;
                case "media_prev":
                    dispatchMediaKey(am, KeyEvent.KEYCODE_MEDIA_PREVIOUS);
                    break;
                case "media_seek_forward":
                    dispatchMediaKey(am, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD);
                    break;
                case "media_seek_backward":
                    dispatchMediaKey(am, KeyEvent.KEYCODE_MEDIA_REWIND);
                    break;
                case "media_now_playing": {
                    JSObject np = queryNowPlaying(getContext());
                    call.resolve(np);
                    return;
                }
                case "has_flashlight": {
                    boolean has = hasFlashlightAvailable(getContext());
                    JSObject r = new JSObject();
                    r.put("ok", true);
                    r.put("hasFlashlight", has);
                    r.put("on", torchState);
                    call.resolve(r);
                    return;
                }
                case "torch_toggle": {
                    setTorch(call);
                    return;
                }
                case "brightness_up":
                case "brightness_down": {
                    int delta = "brightness_up".equals(action) ? 15 : -15;
                    if (Settings.System.canWrite(getContext())) {
                        int raw = 128;
                        try {
                            raw = Settings.System.getInt(getContext().getContentResolver(), Settings.System.SCREEN_BRIGHTNESS);
                        } catch (Exception ignored) {
                        }
                        int pct = Math.max(5, Math.min(100, Math.round(raw * 100f / 255f) + delta));
                        Settings.System.putInt(getContext().getContentResolver(),
                                Settings.System.SCREEN_BRIGHTNESS, Math.round(pct * 2.55f));
                        JSObject r = new JSObject();
                        r.put("ok", true);
                        r.put("action", action);
                        r.put("brightnessPct", pct);
                        call.resolve(r);
                        return;
                    } else {
                        Intent disp = new Intent(Settings.ACTION_DISPLAY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getContext().startActivity(disp);
                        JSObject r = new JSObject();
                        r.put("ok", true);
                        r.put("openedSettings", true);
                        call.resolve(r);
                        return;
                    }
                }
                case "open_camera_front":
                case "open_camera_rear":
                case "open_camera_video": {
                    Intent cam = "open_camera_video".equals(action)
                            ? new Intent(MediaStore.INTENT_ACTION_VIDEO_CAMERA)
                            : new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA);
                    if ("open_camera_front".equals(action)) {
                        cam.putExtra("android.intent.extras.CAMERA_FACING", 1);
                        cam.putExtra("android.intent.extras.LENS_FACING_FRONT", 1);
                        cam.putExtra("android.intent.extra.USE_FRONT_CAMERA", true);
                    } else if ("open_camera_rear".equals(action)) {
                        cam.putExtra("android.intent.extras.CAMERA_FACING", 0);
                        cam.putExtra("android.intent.extra.USE_FRONT_CAMERA", false);
                    }
                    cam.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(cam);
                    break;
                }
                case "copy_text": {
                    String clip = call.getString("label", "");
                    ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm == null) {
                        call.reject("Clipboard unavailable.");
                        return;
                    }
                    cm.setPrimaryClip(ClipData.newPlainText("Jarvis", clip));
                    break;
                }
                case "set_brightness": {
                    int pct = Math.max(5, Math.min(100, call.getInt("value", 50)));
                    if (Settings.System.canWrite(getContext())) {
                        Settings.System.putInt(getContext().getContentResolver(),
                                Settings.System.SCREEN_BRIGHTNESS, Math.round(pct * 2.55f));
                    } else {
                        Intent disp = new Intent(Settings.ACTION_DISPLAY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getContext().startActivity(disp);
                        JSObject r = new JSObject();
                        r.put("openedSettings", true);
                        call.resolve(r);
                        return;
                    }
                    break;
                }
                case "wifi_settings":
                    getContext().startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    break;
                case "bluetooth_settings":
                    getContext().startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    break;
                case "display_settings":
                    getContext().startActivity(new Intent(Settings.ACTION_DISPLAY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    break;
                case "sound_settings":
                    getContext().startActivity(new Intent(Settings.ACTION_SOUND_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    break;
                case "set_alarm": {
                    int hour = Math.max(0, Math.min(23, call.getInt("hour", 7)));
                    int minute = Math.max(0, Math.min(59, call.getInt("minute", 0)));
                    String label = call.getString("label", "Jarvis Alarm");
                    Intent alarm = new Intent(AlarmClock.ACTION_SET_ALARM)
                            .putExtra(AlarmClock.EXTRA_HOUR, hour)
                            .putExtra(AlarmClock.EXTRA_MINUTES, minute)
                            .putExtra(AlarmClock.EXTRA_MESSAGE, label)
                            .putExtra(AlarmClock.EXTRA_SKIP_UI, false)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(alarm);
                    break;
                }
                default:
                    call.reject("Unknown device control action: " + action);
                    return;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("action", action);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Device action failed: " + e.getMessage());
        }
    }

    private static void dispatchMediaKey(AudioManager am, int keyCode) {
        if (am == null) return;
        am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, keyCode));
        am.dispatchMediaKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, keyCode));
    }

    private static boolean hasFlashlightAvailable(Context ctx) {
        try {
            CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return false;
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                Boolean hasFlash = cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer lens = cc.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(hasFlash)
                        && (lens == null || lens == CameraCharacteristics.LENS_FACING_BACK)) {
                    return true;
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private static JSObject queryNowPlaying(Context ctx) {
        JSObject ret = new JSObject();
        if (!UltronNotificationListener.isConnected()) {
            ret.put("ok", false);
            ret.put("needsNotificationAccess", true);
            ret.put("reason", "Notification Access ON nahi hai — active media metadata padhne ke liye allow karo.");
            return ret;
        }
        try {
            MediaSessionManager msm = (MediaSessionManager) ctx.getSystemService(Context.MEDIA_SESSION_SERVICE);
            if (msm == null) {
                ret.put("ok", false);
                ret.put("reason", "MediaSessionManager unavailable.");
                return ret;
            }
            ComponentName cn = new ComponentName(ctx, UltronNotificationListener.class);
            java.util.List<MediaController> controllers = msm.getActiveSessions(cn);
            if (controllers == null || controllers.isEmpty()) {
                ret.put("ok", true);
                ret.put("playing", false);
                ret.put("title", "");
                ret.put("artist", "");
                ret.put("app", "");
                return ret;
            }
            MediaController picked = controllers.get(0);
            for (MediaController mc : controllers) {
                PlaybackState st = mc.getPlaybackState();
                if (st != null && st.getState() == PlaybackState.STATE_PLAYING) {
                    picked = mc;
                    break;
                }
            }
            MediaMetadata meta = picked.getMetadata();
            PlaybackState st = picked.getPlaybackState();
            boolean playing = st != null && st.getState() == PlaybackState.STATE_PLAYING;
            ret.put("ok", true);
            ret.put("playing", playing);
            ret.put("app", picked.getPackageName() == null ? "" : picked.getPackageName());
            ret.put("title", meta == null ? "" : String.valueOf(meta.getText(MediaMetadata.METADATA_KEY_TITLE) == null ? "" : meta.getText(MediaMetadata.METADATA_KEY_TITLE)));
            ret.put("artist", meta == null ? "" : String.valueOf(meta.getText(MediaMetadata.METADATA_KEY_ARTIST) == null ? "" : meta.getText(MediaMetadata.METADATA_KEY_ARTIST)));
            return ret;
        } catch (Exception e) {
            ret.put("ok", false);
            ret.put("reason", e.getMessage() == null ? "Media query failed." : e.getMessage());
            return ret;
        }
    }

    /** Launch ANY installed app by fuzzy label match (requires QUERY_ALL_PACKAGES). */
    @PluginMethod
    public void openAppByName(PluginCall call) {
        String wanted = call.getString("name", "").trim().toLowerCase();
        if (wanted.isEmpty()) {
            call.reject("App ka naam batao.");
            return;
        }
        Intent settingsIntent = resolveSystemSettingsIntent(wanted);
        if (settingsIntent != null) {
            if (launchSettingsIntent(settingsIntent)) {
                JSObject ret = new JSObject();
                ret.put("app", "Settings");
                ret.put("pkg", "com.android.settings");
                call.resolve(ret);
            } else {
                call.reject("Settings open nahi ho paya.");
            }
            return;
        }
        PackageManager pm = getContext().getPackageManager();
        Intent query = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        String bestPkg = null;
        String bestLabel = null;
        int bestScore = 0;
        for (ResolveInfo ri : pm.queryIntentActivities(query, 0)) {
            if (ri.activityInfo == null) continue;
            String label = ri.loadLabel(pm).toString();
            String low = label.toLowerCase();
            int score = 0;
            if (low.equals(wanted)) score = 100;
            else if (low.startsWith(wanted)) score = 80;
            else if (low.contains(wanted)) score = 60;
            if (score > bestScore) {
                bestScore = score;
                bestPkg = ri.activityInfo.packageName;
                bestLabel = label;
            }
        }
        if (bestPkg == null) {
            call.reject("Installed app nahi mila: " + wanted);
            return;
        }
        Intent launch = pm.getLaunchIntentForPackage(bestPkg);
        if (launch == null) {
            call.reject(bestLabel + " launch nahi ho paya.");
            return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(launch);
        JSObject ret = new JSObject();
        ret.put("app", bestLabel);
        ret.put("pkg", bestPkg);
        call.resolve(ret);
    }

    /**
     * Stage a Reel/Short upload on Instagram or YouTube: copies caption + hashtags
     * to clipboard, opens the app, and attempts to open Create/Reel/Shorts.
     * NEVER taps the final public Post / Share / Publish button.
     */
    @PluginMethod
    public void prepareReelUpload(PluginCall call) {
        final String app = call.getString("app", "instagram");
        final String caption = call.getString("caption", "");
        final String videoPath = call.getString("videoPath", "").trim();
        final String pkg = "youtube".equals(app) ? "com.google.android.youtube" : "com.instagram.android";
        if (!caption.isEmpty()) {
            ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Jarvis Caption", caption));
        }
        // If a local .mp4 file exists and can be shared safely via FileProvider, pass it directly
        // into Instagram/YouTube's share composer (NEVER taps final Post / Share).
        if (!videoPath.isEmpty()) {
            try {
                File mp4 = new File(videoPath);
                if (mp4.exists() && mp4.isFile()) {
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", mp4);
                    Intent share = new Intent(Intent.ACTION_SEND);
                    share.setType("video/mp4");
                    share.putExtra(Intent.EXTRA_STREAM, uri);
                    if (!caption.isEmpty()) share.putExtra(Intent.EXTRA_TEXT, caption);
                    share.setPackage(pkg);
                    share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (share.resolveActivity(getContext().getPackageManager()) != null) {
                        getContext().startActivity(share);
                        JSObject ret = new JSObject();
                        ret.put("staged", true);
                        ret.put("note", "Video + caption share composer me khol diya. Final Share/Post se pehle confirm bolo.");
                        call.resolve(ret);
                        return;
                    }
                }
            } catch (Exception ignored) {
                // Fall back to opening Create/Reel picker with caption copied.
            }
        }
        Intent launch = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
        if (launch == null) {
            call.reject(app + " installed nahi hai.");
            return;
        }
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(launch);
        final UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc == null) {
            JSObject ret = new JSObject();
            ret.put("staged", true);
            ret.put("note", "Caption clipboard me copy kar diya hai; Create/Reel manual tap karo (Accessibility off hai).");
            call.resolve(ret);
            return;
        }
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                sleep(1900);
                if (!svc.tapDescription("create") && !svc.tapText("Create") && !svc.tapDescription("new post")) {
                    // Leave app open on home screen honestly.
                } else {
                    sleep(800);
                    if ("youtube".equals(app)) {
                        svc.tapText("Create a Short");
                    } else {
                        svc.tapText("Reel");
                    }
                }
                JSObject ret = new JSObject();
                ret.put("staged", true);
                ret.put("note", "App open kar diya aur caption clipboard me copy hai. Video choose karke confirm bolo.");
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("staged", true);
                ret.put("note", "App khol diya aur caption ready hai.");
                call.resolve(ret);
            }
        });
    }

    // --------------------------------------------------------- Boss Voiceprint Lock
    @PluginMethod
    public void getVoiceLockStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", SpeakerVerifier.isEnabled(getContext()));
        ret.put("enrolled", SpeakerVerifier.isEnrolled(getContext()));
        ret.put("samples", SpeakerVerifier.getSampleCount(getContext()));
        ret.put("threshold", SpeakerVerifier.getThreshold(getContext()));
        ret.put("bypassActive", SpeakerVerifier.isBypassActive());
        call.resolve(ret);
    }

    @PluginMethod
    public void setVoiceLockConfig(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", SpeakerVerifier.isEnabled(getContext()));
        int threshold = call.getInt("threshold", SpeakerVerifier.getThreshold(getContext()));
        SpeakerVerifier.setConfig(getContext(), enabled, threshold);
        JSObject ret = new JSObject();
        ret.put("enabled", SpeakerVerifier.isEnabled(getContext()));
        ret.put("threshold", SpeakerVerifier.getThreshold(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void enrollVoiceSample(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("Allow Microphone permission first.");
            return;
        }
        int durationMs = call.getInt("durationMs", 2400);
        call.setKeepAlive(true);
        worker.execute(() -> {
            JarvisVoiceService.pauseForOneShot(true);
            try {
                sleep(160);
                int count = SpeakerVerifier.enrollSample(getContext(), durationMs);
                JSObject ret = new JSObject();
                ret.put("samples", count);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Enrollment sample failed." : e.getMessage());
            } finally {
                JarvisVoiceService.pauseForOneShot(false);
            }
        });
    }

    @PluginMethod
    public void finishVoiceEnrollment(PluginCall call) {
        try {
            int count = SpeakerVerifier.finishEnrollment(getContext());
            JSObject ret = new JSObject();
            ret.put("enrolled", true);
            ret.put("samples", count);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Could not finish enrollment." : e.getMessage());
        }
    }

    @PluginMethod
    public void clearVoiceprint(PluginCall call) {
        SpeakerVerifier.clear(getContext());
        call.resolve();
    }

    @PluginMethod
    public void testVoiceMatch(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("Allow Microphone permission first.");
            return;
        }
        int durationMs = call.getInt("durationMs", 2200);
        call.setKeepAlive(true);
        worker.execute(() -> {
            JarvisVoiceService.pauseForOneShot(true);
            try {
                sleep(160);
                short[] pcm = SpeakerVerifier.recordPcm(durationMs);
                int score = SpeakerVerifier.matchScore(getContext(), pcm);
                int threshold = SpeakerVerifier.getThreshold(getContext());
                JSObject ret = new JSObject();
                ret.put("score", score);
                ret.put("threshold", threshold);
                ret.put("matched", score >= threshold);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Match test failed." : e.getMessage());
            } finally {
                JarvisVoiceService.pauseForOneShot(false);
            }
        });
    }

    @PluginMethod
    public void bypassVoiceLock(PluginCall call) {
        long ms = call.getInt("durationSec", 60) * 1000L;
        SpeakerVerifier.grantManualBypass(ms);
        JSObject ret = new JSObject();
        ret.put("bypassActive", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void extendFollowUp(PluginCall call) {
        long ms = call.getInt("durationSec", 15) * 1000L;
        JarvisVoiceService.extendFollowUpWindow(ms);
        call.resolve();
    }

    @PluginMethod
    public void scrollDown(PluginCall call) {
        UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        String pkg = svc.activePackage();
        boolean isReelApp = pkg != null && (pkg.contains("instagram") || pkg.contains("youtube") || pkg.contains("tiktok") || pkg.contains("josh") || pkg.contains("moj"));
        boolean ok = isReelApp ? svc.reelSwipe("down") : (svc.reelSwipe("down") || svc.scroll("forward"));
        resolveOk(call, ok, "Could not scroll down.");
    }

    @PluginMethod
    public void scrollUp(PluginCall call) {
        UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        String pkg = svc.activePackage();
        boolean isReelApp = pkg != null && (pkg.contains("instagram") || pkg.contains("youtube") || pkg.contains("tiktok") || pkg.contains("josh") || pkg.contains("moj"));
        boolean ok = isReelApp ? svc.reelSwipe("up") : (svc.reelSwipe("up") || svc.scroll("back"));
        resolveOk(call, ok, "Could not scroll up.");
    }

    @PluginMethod
    public void scrollLeft(PluginCall call) {
        UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        resolveOk(call, svc.horizontalSwipe("left"), "Could not swipe left.");
    }

    @PluginMethod
    public void scrollRight(PluginCall call) {
        UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        resolveOk(call, svc.horizontalSwipe("right"), "Could not swipe right.");
    }

    @PluginMethod
    public void confirmOk(PluginCall call) {
        UltronAccessibilityService svc = needAccessibilityLocal(call);
        if (svc == null) return;
        resolveOk(call, svc.clickConfirmOrOk(), "OK/Confirm button screen par nahi mila.");
    }

    @PluginMethod
    public void tapCenter(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        resolveOk(call, svc.tapCenter(), "Center tap failed.");
    }

    @PluginMethod
    public void doubleTapCenter(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        resolveOk(call, svc.doubleTapCenter(), "Double tap failed.");
    }

    @PluginMethod
    public void pressSend(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                String before = svc.getComposerText();
                boolean clicked = svc.clickSendButton() || svc.clickInstagramSendButton() || tapSend(svc);
                if (!clicked) {
                    call.reject("Send button nahi mila.");
                    return;
                }
                sleep(380);
                String after = svc.getComposerText();
                boolean cleared = before.isEmpty() || after.isEmpty() || !after.equals(before);
                if (!cleared) {
                    // One safe retry if composer still holds the unsent message.
                    clicked = svc.clickSendButton() || svc.clickInstagramSendButton();
                    sleep(320);
                    after = svc.getComposerText();
                    cleared = after.isEmpty() || !after.equals(before);
                }
                JSObject ret = new JSObject();
                ret.put("sent", clicked);
                ret.put("cleared", cleared);
                if (!cleared) {
                    call.reject("Send tap hua, par message box clear nahi hua — ek baar chat screen check karo.");
                    return;
                }
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Send button nahi mila." : e.getMessage());
            }
        });
    }

    // ------------------------------------------------------------ helpers
    @PluginMethod
    public void swipeCoordinates(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        int x1 = call.getInt("x1", 500);
        int y1 = call.getInt("y1", 1200);
        int x2 = call.getInt("x2", 500);
        int y2 = call.getInt("y2", 500);
        int ms = call.getInt("durationMs", 320);
        resolveOk(call, svc.swipe(x1, y1, x2, y2, Math.max(80, Math.min(1800, ms))), "Swipe gesture failed.");
    }

    @PluginMethod
    public void setVisualLoopActive(PluginCall call) {
        boolean active = call.getBoolean("active", false);
        String label = call.getString("label", "STOP");
        FloatingOrbService.setVisualLoopActive(active, label);
        call.resolve();
    }

    @PluginMethod
    public void actionSignature(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        JSObject ret = new JSObject();
        if (svc == null) {
            ret.put("pkg", "");
            ret.put("sig", "");
            ret.put("text", "");
            call.resolve(ret);
            return;
        }
        String pkg = svc.activePackage();
        String text = svc.screenText();
        String raw = (pkg == null ? "" : pkg) + "|" + (text == null ? "" : text);
        ret.put("pkg", pkg == null ? "" : pkg);
        ret.put("sig", Integer.toHexString(raw.hashCode()) + ":" + raw.length());
        ret.put("text", text == null ? "" : (text.length() > 800 ? text.substring(0, 800) : text));
        call.resolve(ret);
    }

    private UltronAccessibilityService needAccessibility(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc == null) {
            // Clean, actionable prompt: the UI turns this into "Enable Accessibility" CTA.
            call.reject(
                    "Accessibility is off. Turn on Ultron under Android accessibility settings.",
                    "ACCESSIBILITY_OFF");
            return null;
        }
        svc.ensureCursorOverlay();
        return svc;
    }

    /** Same connection check with the exact honest Hinglish message for local scroll/nav/search/type commands. */
    private UltronAccessibilityService needAccessibilityLocal(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc == null) {
            call.reject(
                    "Accessibility service connected nahi hai — ek baar Settings me Off karke On karein.",
                    "ACCESSIBILITY_OFF");
            return null;
        }
        svc.ensureCursorOverlay();
        return svc;
    }

    private void resolveOk(PluginCall call, boolean ok, String why) {
        if (ok) call.resolve();
        else call.reject(why);
    }

    private boolean tapSend(UltronAccessibilityService svc) {
        for (String label : new String[]{"Send", "send", "Submit", "Ask", "Search"}) {
            if (svc.tapText(label)) return true;
        }
        return false;
    }

    /** Lines on the screen now that were not there before the prompt. */
    private static String newLines(String before, String after) {
        StringBuilder sb = new StringBuilder();
        for (String line : after.split("\n")) {
            if (line.trim().isEmpty()) continue;
            if (before.contains(line)) continue;
            if (sb.indexOf(line) >= 0) continue;
            if (sb.length() > 0) sb.append('\n');
            sb.append(line);
        }
        return sb.toString();
    }

    private static void sleep(long ms) throws InterruptedException {
        Thread.sleep(ms + ThreadLocalRandom.current().nextLong(0, 120));
    }
}

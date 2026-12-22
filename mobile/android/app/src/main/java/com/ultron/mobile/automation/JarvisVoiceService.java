package com.ultron.mobile.automation;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import java.util.ArrayList;

/**
 * Module 1: the hands-free "Jarvis …" listener.
 *
 * A microphone-typed foreground service that keeps Android's speech recognizer
 * running while the app is alive, checks each final phrase for the wake word,
 * and passes the command to the WebView (JarvisVoicePlugin hook) where the
 * agent decides what to do and speaks the answer.
 *
 * This is deliberately a thin, visible service: a notification is always
 * shown, it stops when you stop it, and it does nothing with the audio itself.
 * Recognition quality, batteries and language support are the device's.
 */
public class JarvisVoiceService extends Service implements RecognitionListener {

    static final String CHANNEL = "jarvis-voice";
    static final int NOTIFICATION_ID = 74;

    public interface Consumer {
        void onCommand(String text);
    }

    private static volatile Consumer hook;
    private static volatile boolean running;
    private static volatile boolean wakeWord = true;
    private static volatile String lastHeard = "";

    public static void setHook(Consumer c) {
        hook = c;
    }

    public static boolean isRunning() {
        return running;
    }

    public static void setWakeWord(boolean on) {
        wakeWord = on;
    }

    public static boolean wakeWord() {
        return wakeWord;
    }

    public static String lastHeard() {
        return lastHeard;
    }

    private SpeechRecognizer recognizer;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean stopped;
    private long lastErrorAt;
    private String lastDispatched = "";
    private long lastDispatchedAt;

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Jarvis voice", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while the hands-free listener is on.");
            nm.createNotificationChannel(ch);
            Notification n = new Notification.Builder(this, CHANNEL)
                    .setContentTitle("Jarvis is listening")
                    .setContentText(wakeWord ? "Say \"Jarvis …\" to give a command." : "Listening for your next command.")
                    .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                    .setOngoing(true)
                    .build();
            startForeground(NOTIFICATION_ID, n);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.hasExtra("wakeWord")) wakeWord = intent.getBooleanExtra("wakeWord", true);
        stopped = false;
        running = true;
        startListening();
        return START_NOT_STICKY;
    }

    private boolean canRecord() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void startListening() {
        if (stopped || !canRecord()) return;
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            recognizer.setRecognitionListener(this);
        }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN");
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            recognizer.startListening(i);
        } catch (Exception e) {
            handler.postDelayed(this::startListening, 1500);
        }
    }

    private void dispatch(String raw) {
        String text = raw == null ? "" : raw.trim();
        if (text.isEmpty()) return;
        lastHeard = text;
        String command = text;
        if (wakeWord) {
            String lower = text.toLowerCase();
            int at = -1;
            int wakeLen = 0;
            for (String w : new String[]{"jarvis", "जार्विस"}) {
                int i = lower.indexOf(w);
                if (i >= 0) {
                    at = i;
                    wakeLen = w.length();
                    break;
                }
            }
            if (at < 0) return; // no wake word: ignore background speech
            command = text.substring(at + wakeLen).trim();
            if (command.isEmpty()) return;
        }
        long now = System.currentTimeMillis();
        if (command.equals(lastDispatched) && now - lastDispatchedAt < 4000) return; // echo guard
        lastDispatched = command;
        lastDispatchedAt = now;
        Consumer c = hook;
        if (c != null) c.onCommand(command);
    }

    private void restartLater(long ms) {
        if (!stopped) handler.postDelayed(this::startListening, ms);
    }

    // ------------------------------------------------------- RecognitionListener
    @Override
    public void onReadyForSpeech(Bundle params) {
    }

    @Override
    public void onBeginningOfSpeech() {
    }

    @Override
    public void onRmsChanged(float rmsdB) {
    }

    @Override
    public void onBufferReceived(byte[] buffer) {
    }

    @Override
    public void onEndOfSpeech() {
    }

    @Override
    public void onError(int error) {
        lastErrorAt = System.currentTimeMillis();
        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
            stopSelf();
            return;
        }
        // Busy/no-match/timeouts are normal in a continuous loop.
        restartLater(error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ? 1200 : 350);
    }

    @Override
    public void onPartialResults(Bundle partialResults) {
        ArrayList<String> got = partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (got != null && !got.isEmpty()) lastHeard = got.get(0);
    }

    @Override
    public void onResults(Bundle results) {
        ArrayList<String> got = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (got != null && !got.isEmpty()) dispatch(got.get(0));
        restartLater(250);
    }

    @Override
    public void onEvent(int eventType, Bundle params) {
    }

    @Override
    public void onDestroy() {
        stopped = true;
        running = false;
        if (recognizer != null) {
            try {
                recognizer.stopListening();
                recognizer.destroy();
            } catch (Exception ignored) {
            }
            recognizer = null;
        }
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

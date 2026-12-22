package com.ultron.mobile.automation;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.inputmethodservice.InputMethodService;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.ExtractedText;
import android.view.inputmethod.ExtractedTextRequest;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.Toast;

import com.ultron.mobile.R;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Module A: Optional Custom Keyboard IME & Explicit Clipboard Bridge.
 *
 * Adapted cleanly in pure Java from mobilerun-portal's MobilerunKeyboardIME +
 * InputConnectionTextEditor. Provides verified InputConnection typing when
 * Accessibility ACTION_SET_TEXT misses focus (e.g. WhatsApp/custom composers),
 * tracks input session generations, includes a 1-tap "Switch Keyboard" button,
 * and enforces PortalSafetyGuard so password/OTP/PIN fields are never typed
 * into without explicit user confirmation.
 */
public class JarvisKeyboardIME extends InputMethodService {

    private static final String TAG = "JarvisIME";
    private static final long RETRY_DELAY_MS = 100L;
    private static final int MAX_ATTEMPTS = 2;
    private static final char ZERO_WIDTH_SPACE = '\u200B';
    private static final char ZERO_WIDTH_NBSP = '\uFEFF';

    public enum InputResult {
        VERIFIED,
        ACCEPTED_UNVERIFIED,
        REJECTED,
        SESSION_CHANGED,
        COMMIT_OUTCOME_UNKNOWN,
        BLOCKED_SENTINEL
    }

    private static volatile JarvisKeyboardIME instance;
    private volatile long inputGeneration = 0L;

    public static JarvisKeyboardIME getInstance() {
        return instance;
    }

    public static boolean isAvailable() {
        return instance != null;
    }

    public static boolean isSelected(Context ctx) {
        if (ctx == null) return false;
        try {
            String current = Settings.Secure.getString(
                    ctx.getContentResolver(),
                    Settings.Secure.DEFAULT_INPUT_METHOD
            );
            String mine = new ComponentName(ctx, JarvisKeyboardIME.class).flattenToShortString();
            return mine.equals(current);
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        Log.d(TAG, "JarvisKeyboardIME created");
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public void onStartInput(EditorInfo attribute, boolean restarting) {
        inputGeneration++;
        super.onStartInput(attribute, restarting);
    }

    @Override
    public void onFinishInput() {
        inputGeneration++;
        super.onFinishInput();
    }

    @Override
    public View onCreateInputView() {
        View v = getLayoutInflater().inflate(R.layout.jarvis_keyboard_view, null);
        Button switchBtn = v.findViewById(R.id.jarvis_switch_keyboard_btn);
        if (switchBtn != null) {
            switchBtn.setOnClickListener(view -> handleSwitchKeyboard());
        }
        return v;
    }

    public boolean hasInputConnection() {
        return getCurrentInputConnection() != null;
    }

    public InputResult inputBase64(String base64Text, boolean clear, boolean confirmed) {
        try {
            byte[] decoded = Base64.decode(base64Text, Base64.DEFAULT);
            return inputText(new String(decoded, StandardCharsets.UTF_8), clear, confirmed);
        } catch (Throwable t) {
            Log.w(TAG, "Base64 decode failed", t);
            return InputResult.REJECTED;
        }
    }

    public InputResult inputText(String text, boolean clear, boolean confirmed) {
        if (text == null) text = "";
        if (!confirmed && PortalSafetyGuard.isSensitiveField(getCurrentInputEditorInfo())) {
            Log.w(TAG, "Sentinel blocked automated input on sensitive field");
            return InputResult.BLOCKED_SENTINEL;
        }
        final long gen = inputGeneration;
        for (int attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
            if (inputGeneration != gen) return InputResult.SESSION_CHANGED;
            InputConnection ic = getCurrentInputConnection();
            if (ic == null) {
                if (attempt < MAX_ATTEMPTS - 1) {
                    SystemClock.sleep(RETRY_DELAY_MS);
                    continue;
                }
                return InputResult.REJECTED;
            }
            boolean finished = false;
            try {
                finished = ic.finishComposingText();
            } catch (Throwable ignored) {
            }
            if (!finished) {
                if (!clear) {
                    InputResult res = commitUnverified(ic, text, gen);
                    if (res == InputResult.REJECTED && attempt < MAX_ATTEMPTS - 1) {
                        SystemClock.sleep(RETRY_DELAY_MS);
                        continue;
                    }
                    return res;
                }
                if (inputGeneration != gen) return InputResult.SESSION_CHANGED;
                if (attempt < MAX_ATTEMPTS - 1) {
                    SystemClock.sleep(RETRY_DELAY_MS);
                    continue;
                }
                return InputResult.REJECTED;
            }

            Snapshot before = readSnapshot(ic, clear);
            if (before == null && !clear) {
                InputResult res = commitUnverified(ic, text, gen);
                if (res == InputResult.REJECTED && attempt < MAX_ATTEMPTS - 1) {
                    SystemClock.sleep(RETRY_DELAY_MS);
                    continue;
                }
                return res;
            }
            if (before == null || (clear && !before.coversEntireField())) {
                if (attempt < MAX_ATTEMPTS - 1) {
                    SystemClock.sleep(RETRY_DELAY_MS);
                    continue;
                }
                return InputResult.REJECTED;
            }

            int selStart = before.startOffset + (clear ? 0 : Math.min(before.selStart, before.selEnd));
            int selEnd = before.startOffset + (clear ? before.text.length() : Math.max(before.selStart, before.selEnd));
            String expected = clear
                    ? text
                    : before.text.substring(0, Math.min(before.selStart, before.selEnd))
                    + text
                    + before.text.substring(Math.max(before.selStart, before.selEnd));

            boolean selOk;
            try {
                selOk = ic.setSelection(selStart, selEnd);
            } catch (Throwable ignored) {
                selOk = false;
            }
            if (!selOk) {
                if (inputGeneration != gen) return InputResult.SESSION_CHANGED;
                if (attempt < MAX_ATTEMPTS - 1) {
                    SystemClock.sleep(RETRY_DELAY_MS);
                    continue;
                }
                return InputResult.REJECTED;
            }
            if (inputGeneration != gen) return InputResult.SESSION_CHANGED;

            boolean commitOk;
            try {
                commitOk = ic.commitText(text, 1);
            } catch (Throwable ignored) {
                return inputGeneration == gen
                        ? InputResult.COMMIT_OUTCOME_UNKNOWN
                        : InputResult.SESSION_CHANGED;
            }
            if (!commitOk) {
                if (inputGeneration != gen) return InputResult.SESSION_CHANGED;
                if (attempt < MAX_ATTEMPTS - 1) {
                    SystemClock.sleep(RETRY_DELAY_MS);
                    continue;
                }
                return InputResult.REJECTED;
            }

            SystemClock.sleep(RETRY_DELAY_MS);
            if (inputGeneration != gen) return InputResult.SESSION_CHANGED;
            InputConnection afterIc = getCurrentInputConnection();
            Snapshot after = afterIc == null ? null : readSnapshot(afterIc, clear);
            if (inputGeneration != gen) return InputResult.SESSION_CHANGED;
            if (after != null && canVerify(before, after, clear) && matches(after.text, expected, text)) {
                return InputResult.VERIFIED;
            }
            return InputResult.ACCEPTED_UNVERIFIED;
        }
        return InputResult.REJECTED;
    }

    public InputResult clearText(boolean confirmed) {
        return inputText("", true, confirmed);
    }

    public boolean sendKeyEventDirect(int keyCode, boolean confirmed) {
        if (!confirmed && PortalSafetyGuard.isSensitiveField(getCurrentInputEditorInfo())) {
            return false;
        }
        try {
            InputConnection ic = getCurrentInputConnection();
            if (ic == null) return false;
            ic.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_DOWN, keyCode));
            ic.sendKeyEvent(new KeyEvent(KeyEvent.ACTION_UP, keyCode));
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "sendKeyEventDirect failed", t);
            return false;
        }
    }

    private InputResult commitUnverified(InputConnection ic, String text, long gen) {
        if (inputGeneration != gen) return InputResult.SESSION_CHANGED;
        try {
            boolean ok = ic.commitText(text, 1);
            if (inputGeneration != gen) return InputResult.SESSION_CHANGED;
            return ok ? InputResult.ACCEPTED_UNVERIFIED : InputResult.REJECTED;
        } catch (Throwable ignored) {
            return inputGeneration == gen
                    ? InputResult.COMMIT_OUTCOME_UNKNOWN
                    : InputResult.SESSION_CHANGED;
        }
    }

    private static Snapshot readSnapshot(InputConnection ic, boolean requireFieldEnd) {
        try {
            ExtractedText et = ic.getExtractedText(new ExtractedTextRequest(), 0);
            if (et == null) return null;
            String val = et.text == null ? "" : et.text.toString();
            int s = et.selectionStart;
            int e = et.selectionEnd;
            if (s < 0 || e < 0 || s > val.length() || e > val.length()) return null;
            boolean complete = et.startOffset == 0 && et.partialStartOffset == -1;
            boolean fieldEnd = !requireFieldEnd || (complete && reachesFieldEnd(ic, val, s, e));
            return new Snapshot(val, et.startOffset, et.partialStartOffset, s, e, fieldEnd);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static boolean reachesFieldEnd(InputConnection ic, String text, int selStart, int selEnd) {
        int cursor = Math.max(selStart, selEnd);
        String suffix = text.substring(cursor);
        CharSequence after = ic.getTextAfterCursor(suffix.length() + 1, 0);
        return after != null && suffix.equals(after.toString());
    }

    private static boolean canVerify(Snapshot before, Snapshot after, boolean clear) {
        if (clear) return after.coversEntireField();
        return before.partialStartOffset == -1
                && after.partialStartOffset == -1
                && before.startOffset == after.startOffset;
    }

    private static boolean matches(String actual, String expected, String requested) {
        if (containsZeroWidth(requested)) return actual.equals(expected);
        return stripZeroWidth(actual).equals(stripZeroWidth(expected));
    }

    private static boolean containsZeroWidth(String s) {
        return s.indexOf(ZERO_WIDTH_SPACE) >= 0 || s.indexOf(ZERO_WIDTH_NBSP) >= 0;
    }

    private static String stripZeroWidth(String s) {
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c != ZERO_WIDTH_SPACE && c != ZERO_WIDTH_NBSP) sb.append(c);
        }
        return sb.toString();
    }

    private static final class Snapshot {
        final String text;
        final int startOffset;
        final int partialStartOffset;
        final int selStart;
        final int selEnd;
        final boolean reachesFieldEnd;

        Snapshot(String text, int startOffset, int partialStartOffset, int selStart, int selEnd, boolean reachesFieldEnd) {
            this.text = text;
            this.startOffset = startOffset;
            this.partialStartOffset = partialStartOffset;
            this.selStart = selStart;
            this.selEnd = selEnd;
            this.reachesFieldEnd = reachesFieldEnd;
        }

        boolean coversEntireField() {
            return startOffset == 0 && partialStartOffset == -1 && reachesFieldEnd;
        }
    }

    // -------------------------------------------------------- Explicit Clipboard Bridge

    public static String readClipboard(Context ctx) {
        final Context app = ctx.getApplicationContext();
        return onMainBlocking(() -> {
            ClipboardManager cm = (ClipboardManager) app.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) return null;
            ClipData clip = cm.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return "";
            CharSequence cs = clip.getItemAt(0).coerceToText(app);
            return cs == null ? "" : cs.toString();
        }, null);
    }

    public static boolean writeClipboard(Context ctx, String text) {
        final Context app = ctx.getApplicationContext();
        final String safe = text == null ? "" : text;
        Boolean ok = onMainBlocking(() -> {
            ClipboardManager cm = (ClipboardManager) app.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) return false;
            cm.setPrimaryClip(ClipData.newPlainText("jarvis", safe));
            return true;
        }, false);
        return Boolean.TRUE.equals(ok);
    }

    public static boolean clearClipboard(Context ctx) {
        final Context app = ctx.getApplicationContext();
        Boolean ok = onMainBlocking(() -> {
            ClipboardManager cm = (ClipboardManager) app.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                cm.clearPrimaryClip();
            } else {
                cm.setPrimaryClip(ClipData.newPlainText("", ""));
            }
            return true;
        }, false);
        return Boolean.TRUE.equals(ok);
    }

    private interface Supplier<T> {
        T get();
    }

    private static <T> T onMainBlocking(Supplier<T> fn, T fallback) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            try {
                return fn.get();
            } catch (Throwable ignored) {
                return fallback;
            }
        }
        final AtomicReference<T> ref = new AtomicReference<>(fallback);
        final CountDownLatch latch = new CountDownLatch(1);
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                ref.set(fn.get());
            } catch (Throwable ignored) {
            } finally {
                latch.countDown();
            }
        });
        try {
            latch.await(2, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        return ref.get();
    }

    private void handleSwitchKeyboard() {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null && imm.getEnabledInputMethodList().size() > 1) {
                imm.showInputMethodPicker();
                return;
            }
        } catch (Throwable ignored) {
        }
        try {
            Intent i = new Intent(Settings.ACTION_INPUT_METHOD_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            Toast.makeText(this, "Pick another keyboard in Input Method settings.", Toast.LENGTH_LONG).show();
        } catch (Throwable ignored) {
            Toast.makeText(this, "Could not open keyboard settings.", Toast.LENGTH_SHORT).show();
        }
    }
}

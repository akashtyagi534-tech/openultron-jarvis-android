package com.ultron.mobile.automation;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.ColorSpace;
import android.graphics.Path;
import android.graphics.Rect;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Module 2: the app controller and text reader.
 *
 * It exposes the screen's AccessibilityNodeInfo hierarchy (all visible text),
 * taps by text/id/coordinates, scrolls, types into fields and presses global
 * buttons. Every action is triggered by a user command in the HUD - the
 * service never acts on its own.
 *
 * Only available when the user turns on "Ultron" in Android's accessibility
 * settings; the app checks that and says so instead of pretending.
 */
public class UltronAccessibilityService extends AccessibilityService {

    private static volatile UltronAccessibilityService instance = null;
    private FloatingCursorOverlay cursorOverlay = null;

    // ---- One-time Anti Gravity handoff (armed only by an explicit user tap) ----
    public interface HandoffListener {
        void onHandoffResult(boolean ok, String stage, String message);
    }

    private static volatile HandoffListener handoffListener = null;
    private static final long HANDOFF_TTL_MS = 60_000L;
    private static final int HANDOFF_MAX_ATTEMPTS = 12;
    private static final long HANDOFF_RETRY_MS = 450L;
    private static final String FALLBACK_PROMPT_MSG =
            "Prompt ready & copied — Anti Gravity mein paste/send karein";

    private final Handler handoffHandler = new Handler(Looper.getMainLooper());
    private volatile String handoffPrompt = null;
    private volatile String handoffPkg = null;
    private volatile long handoffArmedAt = 0L;
    private volatile boolean handoffBusy = false;
    private boolean handoffPasted = false;
    private boolean handoffSendAfterPaste = true;
    private int handoffAttempts = 0;
    private final ExecutorService screenshotExecutor = Executors.newSingleThreadExecutor();

    public interface ScreenshotResultCallback {
        void onSuccess(String dataUrl, int width, int height, int screenWidth, int screenHeight);
        void onFailure(String reason);
    }

    public static void setHandoffListener(HandoffListener listener) {
        handoffListener = listener;
    }

    // ---- Pro Mode: screen-aware live step queue ----
    public interface ProStatusListener {
        void onProStatus(String status, int step, int total, boolean done, boolean ok, String message);
    }

    private static volatile ProStatusListener proStatusListener = null;
    private static volatile boolean proCancelled = false;
    private static volatile boolean proRunning = false;
    private static volatile String proStatus = "";
    private static final int PRO_MAX_ATTEMPTS = 3;
    private static final long PRO_SETTLE_MS = 520L;
    private static final String[] WHATSAPP_PKGS = new String[]{"com.whatsapp", "com.whatsapp.w4b"};

    // ---- ARTEMIS Reliability Layer: Pre-Execution Safety Net, Bounds Cache & Incidents ----
    private static final int MAX_BOUNDS_CACHE = 48;
    private static final int BURST_MAX_ACTIONS = 8;
    private static final int BURST_DEFAULT_DELAY_MS = 180;
    private static final int BURST_MIN_AUTO_DELAY_MS = 120;
    private static final int BURST_MAX_AUTO_DELAY_MS = 250;

    private final Object boundsLock = new Object();
    private String boundsCachePkg = "";
    private final Map<String, Rect> lastKnownBounds = new LinkedHashMap<String, Rect>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Rect> eldest) {
            return size() > MAX_BOUNDS_CACHE;
        }
    };
    private volatile JSONObject lastIncident = null;

    private enum PreCheckStatus {
        PASS,
        BLOCKED_SENSITIVE,
        BLOCKED_DISABLED,
        BLOCKED_MISSING,
        BYPASSED_TO_COORDS
    }

    private static final class PreCheckResult {
        final PreCheckStatus status;
        final String reason;
        final AccessibilityNodeInfo node;
        final Rect bounds;
        final int healedX;
        final int healedY;
        final String strategy;

        PreCheckResult(PreCheckStatus status, String reason, AccessibilityNodeInfo node,
                       Rect bounds, int healedX, int healedY, String strategy) {
            this.status = status;
            this.reason = reason == null ? "" : reason;
            this.node = node;
            this.bounds = bounds;
            this.healedX = healedX;
            this.healedY = healedY;
            this.strategy = strategy == null ? "action" : strategy;
        }
    }

    private void recordNativeIncident(String step, String target, String reason, String kind, String strategy) {
        try {
            int consecutive = 1;
            JSONObject prev = lastIncident;
            if (prev != null) {
                consecutive = Math.max(1, prev.optInt("consecutiveFailures", 0) + 1);
            }
            JSONObject inc = new JSONObject();
            inc.put("step", step == null ? "" : step);
            inc.put("target", target == null ? "" : target);
            inc.put("reason", reason == null ? "" : reason);
            inc.put("kind", kind == null ? "exec_error" : kind);
            inc.put("strategy", strategy == null ? "action" : strategy);
            inc.put("consecutiveFailures", consecutive);
            inc.put("at", System.currentTimeMillis());
            lastIncident = inc;
        } catch (Exception ignored) {
        }
    }

    private void clearNativeIncident() {
        lastIncident = null;
    }

    public JSONObject getLastIncident() {
        JSONObject cur = lastIncident;
        if (cur == null) return null;
        try {
            return new JSONObject(cur.toString());
        } catch (Exception e) {
            return cur;
        }
    }

    private String normalizeCacheKey(String key) {
        return key == null ? "" : key.trim().toLowerCase(Locale.ROOT);
    }

    private void rememberBounds(String pkg, String key, Rect bounds) {
        String norm = normalizeCacheKey(key);
        if (norm.isEmpty() || bounds == null || bounds.width() <= 0 || bounds.height() <= 0) return;
        synchronized (boundsLock) {
            String curPkg = pkg == null ? "" : pkg;
            if (!curPkg.equals(boundsCachePkg)) {
                lastKnownBounds.clear();
                boundsCachePkg = curPkg;
            }
            lastKnownBounds.put(norm, new Rect(bounds));
        }
    }

    private Rect recallBounds(String pkg, String key) {
        String norm = normalizeCacheKey(key);
        if (norm.isEmpty()) return null;
        synchronized (boundsLock) {
            String curPkg = pkg == null ? "" : pkg;
            if (!curPkg.equals(boundsCachePkg)) return null;
            Rect r = lastKnownBounds.get(norm);
            return r == null ? null : new Rect(r);
        }
    }

    /** Check whether a live node is visible to user, enabled, and has positive screen bounds. */
    private static boolean isNodeVisibleAndUsable(AccessibilityNodeInfo node, Rect outBounds) {
        if (node == null) return false;
        try {
            if (!node.isVisibleToUser()) return false;
            if (!node.isEnabled()) return false;
            if (outBounds != null) {
                node.getBoundsInScreen(outBounds);
                return outBounds.width() > 0 && outBounds.height() > 0;
            }
            Rect r = new Rect();
            node.getBoundsInScreen(r);
            return r.width() > 0 && r.height() > 0;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isSensitiveSelfOrParent(AccessibilityNodeInfo node) {
        AccessibilityNodeInfo p = node;
        for (int i = 0; p != null && i < 3; i++, p = p.getParent()) {
            try {
                if (PortalSafetyGuard.isSensitiveNode(p)) return true;
            } catch (Exception ignored) {
            }
        }
        return false;
    }

    private void findSmallestOccupant(AccessibilityNodeInfo n, int x, int y,
                                      AccessibilityNodeInfo[] best, long[] bestArea, int depth) {
        if (n == null || depth > 40) return;
        try {
            if (n.isVisibleToUser()) {
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                if (r.width() > 0 && r.height() > 0 && r.contains(x, y)) {
                    long area = (long) r.width() * (long) r.height();
                    if (area < bestArea[0]) {
                        bestArea[0] = area;
                        best[0] = n;
                    }
                    for (int i = 0; i < n.getChildCount(); i++) {
                        findSmallestOccupant(n.getChild(i), x, y, best, bestArea, depth + 1);
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    private boolean isCoordinateSensitive(AccessibilityNodeInfo root, int x, int y) {
        if (root == null) return false;
        AccessibilityNodeInfo[] best = new AccessibilityNodeInfo[1];
        long[] bestArea = new long[]{Long.MAX_VALUE};
        findSmallestOccupant(root, x, y, best, bestArea, 0);
        return best[0] != null && isSensitiveSelfOrParent(best[0]);
    }

    /**
     * Pre-Execution Safety Net for editable inputs: verifies live visibility,
     * enabled state, and non-sensitivity before typing or pasting.
     */
    private PreCheckResult verifyInputTarget(AccessibilityNodeInfo node, String step, String label) {
        if (node == null) {
            recordNativeIncident(step, label, "Input node missing on active window.", "safety_net", "resource_id");
            return new PreCheckResult(PreCheckStatus.BLOCKED_MISSING,
                    "Input node missing on active window.", null, null, -1, -1, "resource_id");
        }
        try {
            node.refresh();
        } catch (Exception ignored) {
        }
        if (PortalSafetyGuard.isSensitiveNode(node)) {
            recordNativeIncident(step, label, "Blocked sensitive input field (password/OTP/PIN/CVV).", "safety_net", "resource_id");
            return new PreCheckResult(PreCheckStatus.BLOCKED_SENSITIVE,
                    "Blocked sensitive input field (password/OTP/PIN/CVV).", node, null, -1, -1, "resource_id");
        }
        Rect bounds = new Rect();
        if (!isNodeVisibleAndUsable(node, bounds)) {
            recordNativeIncident(step, label, "Input node is hidden or disabled.", "safety_net", "resource_id");
            return new PreCheckResult(PreCheckStatus.BLOCKED_DISABLED,
                    "Input node is hidden or disabled.", node, bounds, -1, -1, "resource_id");
        }
        return new PreCheckResult(PreCheckStatus.PASS, "", node, bounds, bounds.centerX(), bounds.centerY(), "resource_id");
    }

    /**
     * ARTEMIS XML-first Pre-Execution Safety Net with coordinate fallback for
     * custom Canvas / Flutter / Compose UIs where AccessibilityNodeInfo is absent.
     * Never bypasses PortalSafetyGuard.isSensitiveNode.
     */
    private PreCheckResult verifyClickTarget(AccessibilityNodeInfo root, String targetText,
                                             String viewId, int fallbackX, int fallbackY) {
        String pkg = "";
        try {
            pkg = root != null && root.getPackageName() != null ? root.getPackageName().toString() : "";
        } catch (Exception ignored) {
        }
        String label = (viewId != null && !viewId.trim().isEmpty()) ? viewId.trim()
                : (targetText != null && !targetText.trim().isEmpty()) ? targetText.trim()
                : ("(" + fallbackX + "," + fallbackY + ")");

        if (root != null) {
            boolean sawSensitive = false;
            boolean sawDisabled = false;

            // 1. Dynamic locator: exact view ID first.
            if (viewId != null && !viewId.trim().isEmpty()) {
                List<AccessibilityNodeInfo> byId = null;
                try {
                    byId = root.findAccessibilityNodeInfosByViewId(viewId.trim());
                } catch (Exception ignored) {
                }
                if (byId != null) {
                    for (AccessibilityNodeInfo n : byId) {
                        if (n == null) continue;
                        if (isSensitiveSelfOrParent(n)) {
                            sawSensitive = true;
                            continue;
                        }
                        Rect r = new Rect();
                        if (isNodeVisibleAndUsable(n, r)) {
                            rememberBounds(pkg, viewId, r);
                            if (targetText != null && !targetText.trim().isEmpty()) rememberBounds(pkg, targetText, r);
                            return new PreCheckResult(PreCheckStatus.PASS, "", n, r,
                                    r.centerX(), r.centerY(), "resource_id");
                        }
                        sawDisabled = true;
                    }
                }
            }

            // 2. Dynamic locator: text / contentDescription fallback.
            if (targetText != null && !targetText.trim().isEmpty()) {
                List<AccessibilityNodeInfo> byText = null;
                try {
                    byText = root.findAccessibilityNodeInfosByText(targetText.trim());
                } catch (Exception ignored) {
                }
                if (byText != null) {
                    for (AccessibilityNodeInfo n : byText) {
                        if (n == null) continue;
                        if (isSensitiveSelfOrParent(n)) {
                            sawSensitive = true;
                            continue;
                        }
                        Rect r = new Rect();
                        if (isNodeVisibleAndUsable(n, r)) {
                            rememberBounds(pkg, targetText, r);
                            return new PreCheckResult(PreCheckStatus.PASS, "", n, r,
                                    r.centerX(), r.centerY(), "text_desc");
                        }
                        sawDisabled = true;
                    }
                }
                ScoredNode scored = new ScoredNode();
                scoreClickNode(root, targetText.trim().toLowerCase(Locale.ROOT), scored, 0);
                if (scored.node != null) {
                    if (isSensitiveSelfOrParent(scored.node)) {
                        sawSensitive = true;
                    } else {
                        Rect r = new Rect();
                        if (isNodeVisibleAndUsable(scored.node, r)) {
                            rememberBounds(pkg, targetText, r);
                            return new PreCheckResult(PreCheckStatus.PASS, "", scored.node, r,
                                    r.centerX(), r.centerY(), "text_desc");
                        }
                        sawDisabled = true;
                    }
                }
            }

            // Never fall back to coordinate tap to bypass a sensitive block.
            if (sawSensitive) {
                return new PreCheckResult(PreCheckStatus.BLOCKED_SENSITIVE,
                        "Target blocked by PortalSafetyGuard (sensitive node).", null, null, -1, -1, "resource_id");
            }
            if (sawDisabled && fallbackX < 0 && fallbackY < 0) {
                return new PreCheckResult(PreCheckStatus.BLOCKED_DISABLED,
                        "Target node found but hidden or disabled.", null, null, -1, -1, "text_desc");
            }
        }

        // 3. Coordinate fallback (custom Canvas / Flutter / Compose or last known bounds).
        int tx = fallbackX;
        int ty = fallbackY;
        if (tx < 0 || ty < 0) {
            Rect cached = recallBounds(pkg, viewId != null && !viewId.trim().isEmpty() ? viewId : targetText);
            if (cached != null && cached.width() > 0 && cached.height() > 0) {
                tx = cached.centerX();
                ty = cached.centerY();
            }
        }
        if (tx >= 0 && ty >= 0) {
            if (isCoordinateSensitive(root, tx, ty)) {
                return new PreCheckResult(PreCheckStatus.BLOCKED_SENSITIVE,
                        "Coordinate target hits a sensitive field (PortalSafetyGuard).", null, null, -1, -1, "coordinate");
            }
            return new PreCheckResult(PreCheckStatus.BYPASSED_TO_COORDS,
                    root == null ? "Live window tree unavailable; using coordinate fallback."
                            : "No matching AccessibilityNodeInfo; using coordinate fallback.",
                    null, null, tx, ty, "coordinate");
        }
        return new PreCheckResult(PreCheckStatus.BLOCKED_MISSING,
                root == null ? "Live window tree unavailable." : ("Target '" + label + "' not found on screen."),
                null, null, -1, -1, "text_desc");
    }

    public static void setProStatusListener(ProStatusListener listener) {
        proStatusListener = listener;
    }

    public void cancelProQueue() {
        proCancelled = true;
    }

    public boolean isProQueueRunning() {
        return proRunning;
    }

    public String proQueueStatus() {
        return proStatus;
    }

    public static UltronAccessibilityService get() {
        return instance;
    }

    /** True when the floating arrow overlay window is alive. */
    public boolean isCursorAttached() {
        return cursorOverlay != null && cursorOverlay.isAttached();
    }

    /** Last overlay attach failure (empty when healthy) for status diagnostics. */
    public String cursorError() {
        return cursorOverlay == null ? "service not ready" : cursorOverlay.getLastAttachError();
    }

    public int cursorWindowType() {
        return cursorOverlay == null ? 0 : cursorOverlay.getWindowType();
    }

    /** Re-attach the cursor overlay if it was dropped (e.g. after display/rotation change). */
    public void ensureCursorOverlay() {
        if (cursorOverlay == null) {
            cursorOverlay = new FloatingCursorOverlay(this);
            cursorOverlay.attach();
        } else if (!cursorOverlay.isAttached()) {
            cursorOverlay.attach();
        }
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        cursorOverlay = new FloatingCursorOverlay(this);
        cursorOverlay.attach();
    }

    @Override
    public void onDestroy() {
        cancelAntiGravityHandoff();
        if (cursorOverlay != null) {
            cursorOverlay.destroy();
            cursorOverlay = null;
        }
        if (instance == this) instance = null;
        super.onDestroy();
    }

    /** Smooth pointer overlay gliding to the target node's bounds center. */
    private void glideCursorTo(int x, int y) {
        if (cursorOverlay == null) ensureCursorOverlay();
        if (cursorOverlay != null) cursorOverlay.glideToSync(x, y);
    }

    private void glideCursorToNode(AccessibilityNodeInfo node) {
        if (node == null || cursorOverlay == null) return;
        Rect r = new Rect();
        try {
            node.getBoundsInScreen(r);
            if (r.width() > 0 && r.height() > 0) {
                cursorOverlay.glideToSync(r.centerX(), r.centerY());
            }
        } catch (Exception ignored) {
        }
    }

    /** Subtle scale/ripple pulse at the pointer tip exactly when a tap is sent. */
    private void pulseCursor() {
        if (cursorOverlay == null) ensureCursorOverlay();
        if (cursorOverlay != null) cursorOverlay.tapPulse();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // The HUD reads the hierarchy on demand; events are not stored. The
        // single event-driven path is the short-lived, user-triggered Anti
        // Gravity prompt handoff (armed below), which expires after TTL.
        final String prompt = handoffPrompt;
        final String pkg = handoffPkg;
        if (prompt == null || pkg == null) return;
        if (SystemClock.uptimeMillis() - handoffArmedAt > HANDOFF_TTL_MS) {
            finishHandoff(false, "expired", FALLBACK_PROMPT_MSG);
            return;
        }
        if (event == null || event.getPackageName() == null) return;
        if (!pkg.contentEquals(event.getPackageName())) return;
        int type = event.getEventType();
        if (type != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                && type != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED
                && type != AccessibilityEvent.TYPE_VIEW_FOCUSED) return;
        scheduleHandoffAttempt(140L);
    }

    /**
     * Arm a single, one-time paste + Send click for the Anti Gravity window.
     * The caller is the HUD's user-triggered "Send to Anti Gravity" tap. The
     * prompt is cleared immediately after the click, on TTL expiry, or when the
     * field/button cannot be found (honest fallback is reported instead).
     */
    public boolean armAntiGravityHandoff(String prompt, String targetPkg) {
        return armAntiGravityHandoff(prompt, targetPkg, true);
    }

    /**
     * Arm a single, one-time paste (and optional Send click) for the Anti Gravity
     * window. When `sendAfterPaste` is false, stops cleanly after filling the input
     * box so Sentinel can wait for 1-tap user approval before tapping Send.
     */
    public boolean armAntiGravityHandoff(String prompt, String targetPkg, boolean sendAfterPaste) {
        if (instance != this) return false;
        if (prompt == null || prompt.trim().isEmpty()) return false;
        if (targetPkg == null || targetPkg.trim().isEmpty()) return false;
        handoffPrompt = prompt;
        handoffPkg = targetPkg;
        handoffArmedAt = SystemClock.uptimeMillis();
        handoffBusy = false;
        handoffPasted = false;
        handoffSendAfterPaste = sendAfterPaste;
        handoffAttempts = 0;
        handoffHandler.removeCallbacksAndMessages(null);
        handoffHandler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (handoffPrompt != null) finishHandoff(false, "expired", FALLBACK_PROMPT_MSG);
            }
        }, HANDOFF_TTL_MS);
        return true;
    }

    public void cancelAntiGravityHandoff() {
        handoffPrompt = null;
        handoffPkg = null;
        handoffBusy = false;
        handoffPasted = false;
        handoffSendAfterPaste = true;
        handoffAttempts = 0;
        handoffHandler.removeCallbacksAndMessages(null);
    }

    private void finishHandoff(final boolean ok, final String stage, final String message) {
        handoffPrompt = null;
        handoffPkg = null;
        handoffBusy = false;
        handoffPasted = false;
        handoffSendAfterPaste = true;
        handoffAttempts = 0;
        handoffHandler.removeCallbacksAndMessages(null);
        final HandoffListener listener = handoffListener;
        if (listener != null) {
            try {
                listener.onHandoffResult(ok, stage, message);
            } catch (Exception ignored) {
            }
        }
        try {
            Toast.makeText(getApplicationContext(), message, Toast.LENGTH_LONG).show();
        } catch (Exception ignored) {
        }
    }

    private void scheduleHandoffAttempt(long delayMs) {
        if (handoffBusy || handoffPrompt == null || handoffPkg == null) return;
        handoffHandler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (handoffPrompt == null || handoffPkg == null) return;
                handoffBusy = true;
                try {
                    boolean finished = attemptHandoffStep();
                    if (finished) return;
                    if (handoffPrompt == null) {
                        handoffBusy = false;
                        return;
                    }
                    handoffAttempts++;
                    if (handoffAttempts >= HANDOFF_MAX_ATTEMPTS) {
                        finishHandoff(false, "failed", FALLBACK_PROMPT_MSG);
                        return;
                    }
                    handoffBusy = false;
                    scheduleHandoffAttempt(HANDOFF_RETRY_MS);
                } catch (Exception e) {
                    handoffBusy = false;
                    finishHandoff(false, "failed", FALLBACK_PROMPT_MSG);
                }
            }
        }, Math.max(0L, delayMs));
    }

    /** One retry tick: paste into the editable field, then click Send on a later tick. */
    private boolean attemptHandoffStep() {
        final String prompt = handoffPrompt;
        if (prompt == null) return false;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;

        if (!handoffPasted) {
            AccessibilityNodeInfo edit = findHandoffEditable(root);
            if (edit == null) return false;
            if (PortalSafetyGuard.isSensitiveNode(edit)) {
                finishHandoff(false, "failed", FALLBACK_PROMPT_MSG);
                return true;
            }
            if (!setHandoffText(edit, prompt)) return false;
            handoffPasted = true;
            handoffAttempts = 0;
            glideCursorToNode(edit);
            pulseCursor();
            if (!handoffSendAfterPaste) {
                finishHandoff(true, "pasted", "Prompt Antigravity mein fill ho gaya — Send ke liye confirm karo.");
                return true;
            }
            // Next tick (after HANDOFF_RETRY_MS) looks for Send once the UI settles.
            return false;
        }

        if (clickHandoffSend(root)) {
            // Flag is cleared inside finishHandoff right after the click action.
            finishHandoff(true, "sent", "Prompt paste + Send click ho gaya.");
            return true;
        }
        return false;
    }

    /** Best editable field for the prompt (prefers prompt/message/chat inputs, skips sensitive fields). */
    private AccessibilityNodeInfo findHandoffEditable(AccessibilityNodeInfo root) {
        if (root == null) return null;
        AccessibilityNodeInfo best = null;
        int bestScore = -1;
        List<AccessibilityNodeInfo> stack = new ArrayList<>();
        stack.add(root);
        int guard = 0;
        while (!stack.isEmpty() && guard++ < 600) {
            AccessibilityNodeInfo cur = stack.remove(stack.size() - 1);
            if (cur == null) continue;
            for (int i = 0; i < cur.getChildCount(); i++) {
                try {
                    stack.add(cur.getChild(i));
                } catch (Exception ignored) {
                }
            }
            if (!cur.isEditable() || !cur.isEnabled()) continue;
            if (PortalSafetyGuard.isSensitiveNode(cur)) continue;
            String hint = cur.getHintText() == null ? "" : cur.getHintText().toString();
            String desc = cur.getContentDescription() == null ? "" : cur.getContentDescription().toString();
            String id = cur.getViewIdResourceName() == null ? "" : cur.getViewIdResourceName();
            String text = cur.getText() == null ? "" : cur.getText().toString();
            String label = (hint + " " + desc + " " + id + " " + text).toLowerCase();
            int score = 1;
            if (label.matches("(?s).*(prompt|message|ask|chat|input|type|question|goal|task|compose).*")) score += 3;
            if (label.matches("(?s).*(search|password|pin|otp).*")) score -= 2;
            if (score > bestScore) {
                bestScore = score;
                best = cur;
            }
        }
        return best;
    }

    private boolean setHandoffText(AccessibilityNodeInfo edit, String prompt) {
        try {
            edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
            Bundle args = new Bundle();
            args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, prompt);
            if (edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return true;
        } catch (Exception ignored) {
        }
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("Anti Gravity prompt", prompt));
                edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
                edit.performAction(AccessibilityNodeInfo.ACTION_PASTE);
                edit.refresh();
                CharSequence now = edit.getText();
                if (now != null && now.length() > 0) return true;
            }
        } catch (Exception ignored) {
        }
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        if (ime != null && ime.hasInputConnection()) {
            JarvisKeyboardIME.InputResult r = ime.inputText(prompt, true, false);
            return r == JarvisKeyboardIME.InputResult.VERIFIED
                    || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED;
        }
        return false;
    }

    /** Find and click the Send/Submit/arrow button inside the Anti Gravity window. */
    private boolean clickHandoffSend(AccessibilityNodeInfo root) {
        if (root == null) return false;
        AccessibilityNodeInfo best = null;
        int bestScore = 0;
        List<AccessibilityNodeInfo> stack = new ArrayList<>();
        stack.add(root);
        int guard = 0;
        while (!stack.isEmpty() && guard++ < 600) {
            AccessibilityNodeInfo cur = stack.remove(stack.size() - 1);
            if (cur == null) continue;
            for (int i = 0; i < cur.getChildCount(); i++) {
                try {
                    stack.add(cur.getChild(i));
                } catch (Exception ignored) {
                }
            }
            if (!cur.isEnabled() || cur.isEditable()) continue;
            String text = cur.getText() == null ? "" : cur.getText().toString().trim();
            String desc = cur.getContentDescription() == null ? "" : cur.getContentDescription().toString().trim();
            String id = cur.getViewIdResourceName() == null ? "" : cur.getViewIdResourceName();
            String lowText = text.toLowerCase();
            String lowDesc = desc.toLowerCase();
            String lowId = id.toLowerCase();
            int score = 0;
            if (lowText.matches("^(send|submit|bhejo|भेजें)$")) score = 6;
            else if (lowText.matches("^(send\\s*(message|prompt)?|submit\\s*(prompt|message|task)?)$")) score = 5;
            else if (text.length() <= 3 && (text.contains("➤") || text.contains("↑") || text.contains("→") || text.contains("▶"))) score = 4;
            if (lowDesc.matches(".*\\b(send|submit)\\b.*") && lowDesc.length() <= 60) score = Math.max(score, 5);
            if (lowDesc.length() <= 3 && (desc.contains("➤") || desc.contains("↑") || desc.contains("→"))) score = Math.max(score, 4);
            if (lowId.endsWith(":id/send") || lowId.endsWith(":id/send_button") || lowId.endsWith(":id/send_btn")
                    || lowId.endsWith(":id/btn_send") || lowId.endsWith(":id/submit")
                    || lowId.endsWith(":id/submit_button")) score = Math.max(score, 6);
            if (score > 0 && (cur.isClickable() || hasClickableParent(cur))) {
                if (score > bestScore) {
                    bestScore = score;
                    best = cur;
                }
            }
        }
        if (best == null) return false;
        return clickSelfOrParent(best);
    }

    @Override
    public void onInterrupt() {
    }

    // ------------------------------------------------------------- reading
    private void collect(AccessibilityNodeInfo n, JSONArray out, int depth) {
        if (n == null || depth > 40) return;
        try {
            Rect r = new Rect();
            n.getBoundsInScreen(r);
            String text = n.getText() == null ? "" : n.getText().toString().trim();
            String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim();
            String hint = n.getHintText() == null ? "" : n.getHintText().toString().trim();
            if (!text.isEmpty() || !desc.isEmpty() || n.isEditable()) {
                JSONObject o = new JSONObject();
                o.put("text", text);
                o.put("desc", desc);
                o.put("hint", hint);
                o.put("cls", n.getClassName() == null ? "" : n.getClassName().toString());
                o.put("id", n.getViewIdResourceName() == null ? "" : n.getViewIdResourceName());
                o.put("clickable", n.isClickable());
                o.put("editable", n.isEditable());
                o.put("scrollable", n.isScrollable());
                o.put("enabled", n.isEnabled());
                o.put("x", r.centerX());
                o.put("y", r.centerY());
                o.put("left", r.left);
                o.put("top", r.top);
                o.put("right", r.right);
                o.put("bottom", r.bottom);
                out.put(o);
            }
            for (int i = 0; i < n.getChildCount(); i++) collect(n.getChild(i), out, depth + 1);
        } catch (Exception ignored) {
            // A node can vanish while we walk the tree.
        }
    }

    /** Every text-bearing node on screen, with its bounds. */
    public JSONArray screenNodes() {
        JSONArray out = new JSONArray();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root != null) collect(root, out, 0);
        return out;
    }

    private static String shortClassName(CharSequence raw) {
        if (raw == null) return "";
        String s = raw.toString();
        int dot = s.lastIndexOf('.');
        return dot >= 0 && dot + 1 < s.length() ? s.substring(dot + 1) : s;
    }

    private void collectCompactVisible(AccessibilityNodeInfo n, List<JSONObject> out, Set<String> seen, int screenW, int screenH, int depth) {
        if (n == null || depth > 45 || out.size() >= 260) return;
        try {
            if (n.isVisibleToUser()) {
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                boolean inBounds = r.width() > 0 && r.height() > 0
                        && r.right > 0 && r.bottom > 0
                        && r.left < screenW && r.top < screenH;
                String text = n.getText() == null ? "" : n.getText().toString().trim();
                String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim();
                String resId = n.getViewIdResourceName() == null ? "" : n.getViewIdResourceName().trim();
                boolean clickable = n.isClickable();
                boolean editable = n.isEditable();
                boolean scrollable = n.isScrollable();
                boolean keep = inBounds && (
                        !text.isEmpty() || !desc.isEmpty() || editable
                                || (clickable && !resId.isEmpty())
                );
                if (keep) {
                    int left = Math.max(0, r.left);
                    int top = Math.max(0, r.top);
                    int right = Math.min(screenW, r.right);
                    int bottom = Math.min(screenH, r.bottom);
                    String shortCls = shortClassName(n.getClassName());
                    String dedupeKey = shortCls + "|" + text + "|" + desc + "|" + resId + "|" + left + "," + top + "," + right + "," + bottom;
                    if (seen.add(dedupeKey)) {
                        JSONObject o = new JSONObject();
                        o.put("text", text.length() > 120 ? text.substring(0, 120) : text);
                        o.put("desc", desc.length() > 120 ? desc.substring(0, 120) : desc);
                        o.put("cls", shortCls);
                        o.put("resourceId", resId.length() > 120 ? resId.substring(0, 120) : resId);
                        o.put("clickable", clickable);
                        o.put("editable", editable);
                        o.put("scrollable", scrollable);
                        o.put("enabled", n.isEnabled());
                        JSONArray bounds = new JSONArray();
                        bounds.put(left);
                        bounds.put(top);
                        bounds.put(right);
                        bounds.put(bottom);
                        o.put("bounds", bounds);
                        o.put("cx", Math.max(0, Math.min(screenW, r.centerX())));
                        o.put("cy", Math.max(0, Math.min(screenH, r.centerY())));
                        out.add(o);
                    }
                }
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                collectCompactVisible(n.getChild(i), out, seen, screenW, screenH, depth + 1);
            }
        } catch (Exception ignored) {
            // Node may vanish mid-traversal.
        }
    }

    /**
     * Compact JSON list of visible screen nodes across active windows (dialogs,
     * app UI, IME overlays — ARTEMIS HierarchyDumper pattern), sorted top-to-bottom
     * with stable `idx`, `resourceId`, `clickable`, `editable`, `scrollable`, and bounds.
     */
    public JSONArray getStructuredScreenNodes() {
        JSONArray result = new JSONArray();
        int screenW = getResources().getDisplayMetrics().widthPixels;
        int screenH = getResources().getDisplayMetrics().heightPixels;
        List<JSONObject> raw = new ArrayList<>();
        Set<String> seen = new HashSet<>();

        List<AccessibilityWindowInfo> windows = null;
        try {
            windows = getWindows();
        } catch (Exception ignored) {
        }
        if (windows != null && !windows.isEmpty()) {
            for (AccessibilityWindowInfo win : windows) {
                if (win == null) continue;
                AccessibilityNodeInfo wRoot = win.getRoot();
                if (wRoot != null) collectCompactVisible(wRoot, raw, seen, screenW, screenH, 0);
            }
        }
        if (raw.isEmpty()) {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root != null) collectCompactVisible(root, raw, seen, screenW, screenH, 0);
        }

        Collections.sort(raw, (a, b) -> {
            JSONArray ba = a.optJSONArray("bounds");
            JSONArray bb = b.optJSONArray("bounds");
            int topA = ba != null ? ba.optInt(1, 0) : a.optInt("cy", 0);
            int topB = bb != null ? bb.optInt(1, 0) : b.optInt("cy", 0);
            if (Math.abs(topA - topB) > 12) return Integer.compare(topA, topB);
            int leftA = ba != null ? ba.optInt(0, 0) : a.optInt("cx", 0);
            int leftB = bb != null ? bb.optInt(0, 0) : b.optInt("cx", 0);
            return Integer.compare(leftA, leftB);
        });
        int limit = Math.min(raw.size(), 120);
        for (int i = 0; i < limit; i++) {
            JSONObject item = raw.get(i);
            try {
                item.put("idx", i);
                result.put(item);
            } catch (Exception ignored) {
            }
        }
        return result;
    }

    /**
     * Dynamic-first, coordinate-fallback targeting by structured UI tree index
     * (`idx`). Resolves the live node's `resourceId`/`text` via `tapWithFallback`
     * first, then falls back to exact pixel `dispatchGesture` at node center or
     * caller-provided `(fallbackX, fallbackY)`.
     */
    public JSONObject clickNodeByIndex(int idx, int fallbackX, int fallbackY) {
        JSONObject out = new JSONObject();
        try {
            JSONArray nodes = getStructuredScreenNodes();
            JSONObject match = null;
            for (int i = 0; i < nodes.length(); i++) {
                JSONObject item = nodes.optJSONObject(i);
                if (item != null && item.optInt("idx", -1) == idx) {
                    match = item;
                    break;
                }
            }
            if (match != null) {
                String resId = match.optString("resourceId", "").trim();
                String text = match.optString("text", "").trim();
                if (text.isEmpty()) text = match.optString("desc", "").trim();
                int cx = match.optInt("cx", fallbackX);
                int cy = match.optInt("cy", fallbackY);
                if (!resId.isEmpty() || !text.isEmpty()) {
                    JSONObject res = tapWithFallback(text, resId, cx, cy);
                    if (res != null && res.optBoolean("ok", false)) {
                        res.put("idx", idx);
                        res.put("x", cx);
                        res.put("y", cy);
                        return res;
                    }
                }
                if (cx >= 0 && cy >= 0) {
                    boolean ok = tapAt(cx, cy);
                    out.put("ok", ok);
                    out.put("via", ok ? "coordinate_node_center" : "none");
                    out.put("idx", idx);
                    out.put("x", cx);
                    out.put("y", cy);
                    if (!ok) {
                        recordNativeIncident("click_index[" + idx + "]", text.isEmpty() ? resId : text,
                                "Center gesture dispatch failed.", "exec_error", "coordinate");
                        out.put("incident", getLastIncident());
                    }
                    return out;
                }
            }
            if (fallbackX >= 0 && fallbackY >= 0) {
                boolean ok = tapAt(fallbackX, fallbackY);
                out.put("ok", ok);
                out.put("via", ok ? "coordinate_fallback" : "none");
                out.put("idx", idx);
                out.put("x", fallbackX);
                out.put("y", fallbackY);
                out.put("staleIndex", true);
                if (!ok) {
                    recordNativeIncident("click_index[" + idx + "]", "(" + fallbackX + "," + fallbackY + ")",
                            "Index stale and coordinate fallback failed.", "exec_error", "coordinate");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            recordNativeIncident("click_index[" + idx + "]", "idx:" + idx,
                    "Node index not found in live UI tree and no fallback coordinates supplied.", "not_found", "index");
            out.put("ok", false);
            out.put("via", "none");
            out.put("reason", "Node index not found.");
            out.put("incident", getLastIncident());
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("via", "none");
                out.put("reason", e.getMessage() == null ? "Index click failed." : e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    /**
     * Match a visible node by partial text/contact name and optional 0-based `rowIndex`
     * (row order from top-to-bottom). Taps exact center `(cx, cy)` after safety check.
     */
    public JSONObject clickNodeByTextOrPosition(String query, int rowIndex) {
        JSONObject out = new JSONObject();
        try {
            JSONArray nodes = getStructuredScreenNodes();
            if (nodes.length() == 0) {
                out.put("ok", false);
                out.put("via", "none");
                out.put("reason", "Screen nodes unavailable.");
                return out;
            }
            String lowQ = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
            String compactQ = compactNorm(query == null ? "" : query);
            JSONObject chosen = null;

            if (!lowQ.isEmpty()) {
                List<JSONObject> matches = new ArrayList<>();
                for (int i = 0; i < nodes.length(); i++) {
                    JSONObject o = nodes.optJSONObject(i);
                    if (o == null) continue;
                    String text = o.optString("text", "").toLowerCase(Locale.ROOT);
                    String desc = o.optString("desc", "").toLowerCase(Locale.ROOT);
                    String compactText = compactNorm(text);
                    String compactDesc = compactNorm(desc);
                    boolean hit = text.contains(lowQ) || desc.contains(lowQ)
                            || (!compactQ.isEmpty() && (compactText.contains(compactQ) || compactDesc.contains(compactQ)));
                    if (hit) matches.add(o);
                }
                if (rowIndex >= 0 && rowIndex < nodes.length()) {
                    JSONObject atRow = nodes.optJSONObject(rowIndex);
                    if (atRow != null) {
                        String rt = atRow.optString("text", "").toLowerCase(Locale.ROOT);
                        String rd = atRow.optString("desc", "").toLowerCase(Locale.ROOT);
                        if (rt.contains(lowQ) || rd.contains(lowQ)
                                || (!compactQ.isEmpty() && (compactNorm(rt).contains(compactQ) || compactNorm(rd).contains(compactQ)))) {
                            chosen = atRow;
                        }
                    }
                }
                if (chosen == null && !matches.isEmpty()) {
                    if (rowIndex >= 0 && rowIndex < matches.size()) {
                        chosen = matches.get(rowIndex);
                    } else if (rowIndex >= 0) {
                        int bestDist = Integer.MAX_VALUE;
                        for (JSONObject m : matches) {
                            int dist = Math.abs(m.optInt("idx", 0) - rowIndex);
                            if (dist < bestDist) {
                                bestDist = dist;
                                chosen = m;
                            }
                        }
                    } else {
                        chosen = matches.get(0);
                    }
                }
            } else if (rowIndex >= 0 && rowIndex < nodes.length()) {
                chosen = nodes.optJSONObject(rowIndex);
            }

            if (chosen == null) {
                out.put("ok", false);
                out.put("via", "none");
                out.put("reason", "Target node not found.");
                return out;
            }
            int cx = chosen.optInt("cx", -1);
            int cy = chosen.optInt("cy", -1);
            String label = chosen.optString("text", "");
            if (label.isEmpty()) label = chosen.optString("desc", "");
            boolean ok = tapAt(cx, cy);
            out.put("ok", ok);
            out.put("via", ok ? (rowIndex >= 0 ? "position" : "text_desc") : "blocked");
            out.put("idx", chosen.optInt("idx", -1));
            out.put("label", label);
            out.put("cx", cx);
            out.put("cy", cy);
            if (!ok) out.put("reason", "Tap blocked or gesture failed.");
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("via", "none");
                out.put("reason", e.getMessage() == null ? "Node click failed." : e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    /**
     * Capture the live screen via Android 11+ AccessibilityService.takeScreenshot(),
     * downscale to `maxWidth` (~720px) and compress to JPEG (`quality` ~70%).
     */
    public void captureScreenBase64(int maxWidth, int quality, final ScreenshotResultCallback cb) {
        if (cb == null) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            cb.onFailure("takeScreenshot requires Android 11+ (API 30).");
            return;
        }
        final int targetW = Math.max(320, Math.min(1280, maxWidth));
        final int jpegQ = Math.max(40, Math.min(92, quality));
        final int screenW = getResources().getDisplayMetrics().widthPixels;
        final int screenH = getResources().getDisplayMetrics().heightPixels;
        try {
            takeScreenshot(Display.DEFAULT_DISPLAY, screenshotExecutor, new TakeScreenshotCallback() {
                @Override
                public void onSuccess(ScreenshotResult result) {
                    HardwareBuffer buffer = null;
                    Bitmap hw = null;
                    Bitmap sw = null;
                    Bitmap scaled = null;
                    try {
                        buffer = result.getHardwareBuffer();
                        ColorSpace cs = result.getColorSpace();
                        hw = Bitmap.wrapHardwareBuffer(buffer, cs);
                        if (hw == null) {
                            cb.onFailure("Failed to wrap screenshot buffer.");
                            return;
                        }
                        sw = hw.copy(Bitmap.Config.ARGB_8888, false);
                        if (sw == null) {
                            cb.onFailure("Failed to copy screenshot bitmap.");
                            return;
                        }
                        int outW = sw.getWidth();
                        int outH = sw.getHeight();
                        Bitmap toEncode = sw;
                        if (outW > targetW && outW > 0) {
                            float ratio = targetW / (float) outW;
                            outW = targetW;
                            outH = Math.max(1, Math.round(sw.getHeight() * ratio));
                            scaled = Bitmap.createScaledBitmap(sw, outW, outH, true);
                            toEncode = scaled;
                        }
                        ByteArrayOutputStream baos = new ByteArrayOutputStream(64 * 1024);
                        toEncode.compress(Bitmap.CompressFormat.JPEG, jpegQ, baos);
                        String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                        cb.onSuccess("data:image/jpeg;base64," + b64, outW, outH, screenW, screenH);
                    } catch (Throwable t) {
                        cb.onFailure(t.getMessage() == null ? "Screenshot encode failed." : t.getMessage());
                    } finally {
                        if (scaled != null && scaled != sw) scaled.recycle();
                        if (sw != null) sw.recycle();
                        if (hw != null) hw.recycle();
                        if (buffer != null) buffer.close();
                    }
                }

                @Override
                public void onFailure(int errorCode) {
                    cb.onFailure("takeScreenshot failed (code " + errorCode + ").");
                }
            });
        } catch (Throwable t) {
            cb.onFailure(t.getMessage() == null ? "takeScreenshot unavailable." : t.getMessage());
        }
    }

    /** All visible text, one line per node, for the assistant to read. */
    public String screenText() {
        JSONArray nodes = screenNodes();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < nodes.length(); i++) {
            JSONObject o = nodes.optJSONObject(i);
            if (o == null) continue;
            String t = o.optString("text");
            if (t.isEmpty()) t = o.optString("desc");
            if (t.isEmpty()) continue;
            if (sb.indexOf(t) >= 0) continue; // de-duplicate repeated labels
            if (sb.length() > 0) sb.append('\n');
            sb.append(t);
        }
        return sb.toString();
    }

    public String activePackage() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        return root == null || root.getPackageName() == null ? "" : root.getPackageName().toString();
    }

    // ------------------------------------------------------------- acting
    private AccessibilityNodeInfo findNode(String query, String role) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return null;
        List<AccessibilityNodeInfo> matches = new ArrayList<>();
        if (!query.isEmpty()) {
            List<AccessibilityNodeInfo> byText = root.findAccessibilityNodeInfosByText(query);
            if (byText != null) matches.addAll(byText);
            List<AccessibilityNodeInfo> byId = root.findAccessibilityNodeInfosByViewId(query);
            if (byId != null) matches.addAll(byId);
        }
        if (matches.isEmpty() && !query.isEmpty()) return null;
        for (AccessibilityNodeInfo n : matches) {
            if (n == null) continue;
            if ("editable".equals(role) && !n.isEditable()) continue;
            if ("clickable".equals(role) && !n.isClickable() && !hasClickableParent(n)) continue;
            return n;
        }
        return matches.isEmpty() ? null : matches.get(0);
    }

    private boolean hasClickableParent(AccessibilityNodeInfo n) {
        for (AccessibilityNodeInfo p = n.getParent(); p != null; p = p.getParent()) {
            if (p.isClickable()) return true;
        }
        return false;
    }

    /**
     * Smart node tap with Pre-Execution Safety Net: verify live visibility,
     * enabled state, and non-sensitivity (PortalSafetyGuard), glide cursor to
     * bounds center, pulse, then try ACTION_CLICK and fall back to coordinate
     * dispatchGesture at the healed bounds center.
     */
    private boolean clickSelfOrParent(AccessibilityNodeInfo n) {
        if (n == null) return false;
        try {
            n.refresh();
        } catch (Exception ignored) {
        }
        if (isSensitiveSelfOrParent(n)) {
            recordNativeIncident("click", String.valueOf(n.getViewIdResourceName()),
                    "Blocked sensitive node by PortalSafetyGuard.", "safety_net", "resource_id");
            return false;
        }
        AccessibilityNodeInfo clickable = null;
        AccessibilityNodeInfo p = n;
        for (int i = 0; p != null && i < 8; i++, p = p.getParent()) {
            if (PortalSafetyGuard.isSensitiveNode(p)) {
                recordNativeIncident("click", String.valueOf(p.getViewIdResourceName()),
                        "Blocked sensitive clickable ancestor by PortalSafetyGuard.", "safety_net", "resource_id");
                return false;
            }
            if (p.isClickable() && p.isEnabled() && p.isVisibleToUser()) {
                clickable = p;
                break;
            }
        }
        Rect target = new Rect();
        boolean usable = isNodeVisibleAndUsable(n, target);
        if (!usable && clickable != null) {
            target = new Rect();
            usable = isNodeVisibleAndUsable(clickable, target);
        }
        if (usable && target.width() > 0 && target.height() > 0) {
            String pkg = activePackage();
            String cacheKey = n.getViewIdResourceName() != null ? n.getViewIdResourceName()
                    : (n.getText() != null ? n.getText().toString()
                    : (n.getContentDescription() != null ? n.getContentDescription().toString() : ""));
            if (!cacheKey.isEmpty()) rememberBounds(pkg, cacheKey, target);
            int cx = target.centerX();
            int cy = target.centerY();
            glideCursorTo(cx, cy);
            pulseCursor();
            if (clickable != null && clickable.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                clearNativeIncident();
                return true;
            }
            boolean dispatched = dispatchTapGesture(cx, cy);
            if (dispatched) clearNativeIncident();
            return dispatched;
        }
        if (clickable != null && clickable.isVisibleToUser() && clickable.isEnabled()) {
            boolean ok = clickable.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            if (ok) clearNativeIncident();
            return ok;
        }
        return false;
    }

    private boolean verifySubtreeContainsQuery(AccessibilityNodeInfo node, String query) {
        if (node == null || query == null || query.trim().isEmpty()) return false;
        String qCompact = compactNorm(query);
        String qLow = query.trim().toLowerCase(Locale.ROOT);
        List<AccessibilityNodeInfo> stack = new ArrayList<>();
        stack.add(node);
        int guard = 0;
        while (!stack.isEmpty() && guard++ < 60) {
            AccessibilityNodeInfo cur = stack.remove(stack.size() - 1);
            if (cur == null) continue;
            String txt = cur.getText() == null ? "" : cur.getText().toString().trim();
            String desc = cur.getContentDescription() == null ? "" : cur.getContentDescription().toString().trim();
            if (!txt.isEmpty() && (txt.toLowerCase(Locale.ROOT).contains(qLow)
                    || (!qCompact.isEmpty() && compactNorm(txt).contains(qCompact)))) {
                return true;
            }
            if (!desc.isEmpty() && (desc.toLowerCase(Locale.ROOT).contains(qLow)
                    || (!qCompact.isEmpty() && compactNorm(desc).contains(qCompact)))) {
                return true;
            }
            for (int i = 0; i < cur.getChildCount(); i++) {
                try {
                    stack.add(cur.getChild(i));
                } catch (Exception ignored) {
                }
            }
        }
        return false;
    }

    /**
     * Exact verified node click: refreshes the matched node right before dispatch,
     * confirms its text still matches `query` (never clicks a stale neighbor row),
     * restricts clickable ancestor walk to a single row container (height <= 28% screen),
     * and falls back to the EXACT matched text node's center coordinates.
     */
    private boolean clickExactVerifiedNode(AccessibilityNodeInfo matchedNode, String query) {
        if (matchedNode == null) return false;
        try {
            matchedNode.refresh();
        } catch (Exception ignored) {
        }
        if (isSensitiveSelfOrParent(matchedNode)) {
            recordNativeIncident("click_exact", query == null ? "" : query,
                    "Blocked sensitive node by PortalSafetyGuard.", "safety_net", "resource_id");
            return false;
        }
        Rect nodeBounds = new Rect();
        if (!isNodeVisibleAndUsable(matchedNode, nodeBounds)) return false;
        int screenH = getResources().getDisplayMetrics().heightPixels;
        int screenW = getResources().getDisplayMetrics().widthPixels;
        if (nodeBounds.bottom <= 0 || nodeBounds.top >= screenH
                || nodeBounds.right <= 0 || nodeBounds.left >= screenW) {
            return false;
        }
        if (query != null && !query.trim().isEmpty() && !verifySubtreeContainsQuery(matchedNode, query)) {
            recordNativeIncident("click_exact", query,
                    "Node text changed before click (stale row rejected).", "safety_net", "text_desc");
            return false;
        }
        AccessibilityNodeInfo rowClickable = null;
        int maxRowHeight = Math.round(screenH * 0.28f);
        AccessibilityNodeInfo p = matchedNode;
        for (int i = 0; p != null && i < 4; i++, p = p.getParent()) {
            try {
                p.refresh();
            } catch (Exception ignored) {
            }
            if (PortalSafetyGuard.isSensitiveNode(p)) {
                recordNativeIncident("click_exact", query == null ? "" : query,
                        "Blocked sensitive ancestor by PortalSafetyGuard.", "safety_net", "resource_id");
                return false;
            }
            if (p.isClickable() && p.isEnabled() && p.isVisibleToUser()) {
                Rect pr = new Rect();
                p.getBoundsInScreen(pr);
                if (pr.width() > 0 && pr.height() > 0 && pr.height() <= maxRowHeight
                        && (query == null || query.trim().isEmpty() || verifySubtreeContainsQuery(p, query))) {
                    rowClickable = p;
                    break;
                }
            }
        }
        // Save exact text node bounds (never a bloated parent container).
        if (query != null && !query.trim().isEmpty()) {
            rememberBounds(activePackage(), query, nodeBounds);
        }
        int cx = Math.max(nodeBounds.left + 2, Math.min(nodeBounds.right - 2, nodeBounds.centerX()));
        int cy = Math.max(nodeBounds.top + 2, Math.min(nodeBounds.bottom - 2, nodeBounds.centerY()));
        if (rowClickable != null && rowClickable.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            clearNativeIncident();
            return true;
        }
        // Fallback: dispatch tap directly at the EXACT matched text node's live center.
        boolean ok = dispatchTapGesture(cx, cy);
        if (ok) clearNativeIncident();
        return ok;
    }

    /** Instant non-blocking swipe helper (skips cursor latch & full-tree findScrollable walks). */
    public boolean performFastSwipe(String direction) {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        Path path = new Path();
        if ("left".equalsIgnoreCase(direction)) {
            float y = h * 0.50f;
            path.moveTo(w * 0.18f, y);
            path.lineTo(w * 0.82f, y);
        } else if ("right".equalsIgnoreCase(direction)) {
            float y = h * 0.50f;
            path.moveTo(w * 0.82f, y);
            path.lineTo(w * 0.18f, y);
        } else if ("up".equalsIgnoreCase(direction) || "prev".equalsIgnoreCase(direction)) {
            float x = w * 0.50f;
            path.moveTo(x, h * 0.25f);
            path.lineTo(x, h * 0.78f);
        } else {
            float x = w * 0.50f;
            path.moveTo(x, h * 0.74f);
            path.lineTo(x, h * 0.26f);
        }
        GestureDescription gesture = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, 260))
                .build();
        return dispatchGesture(gesture, null, null);
    }

    /** Instant native GLOBAL_ACTION_BACK (zero LLM / WebView / cursor delay). */
    public boolean performFastBack() {
        return performGlobalAction(GLOBAL_ACTION_BACK);
    }

    /**
     * XML-first tap with PortalSafetyGuard pre-execution check and clean
     * GestureDescription coordinate fallback for custom Canvas / Flutter / Compose UI.
     */
    public JSONObject tapWithFallback(String text, String viewId, int fallbackX, int fallbackY) {
        JSONObject out = new JSONObject();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        PreCheckResult check = verifyClickTarget(root, text, viewId, fallbackX, fallbackY);
        String label = (viewId != null && !viewId.trim().isEmpty()) ? viewId.trim()
                : (text != null && !text.trim().isEmpty()) ? text.trim()
                : ("(" + fallbackX + "," + fallbackY + ")");
        try {
            if (check.status == PreCheckStatus.BLOCKED_SENSITIVE
                    || check.status == PreCheckStatus.BLOCKED_DISABLED
                    || check.status == PreCheckStatus.BLOCKED_MISSING) {
                recordNativeIncident("tap", label, check.reason, "safety_net", check.strategy);
                out.put("ok", false);
                out.put("via", check.status == PreCheckStatus.BLOCKED_SENSITIVE ? "blocked" : "none");
                out.put("reason", check.reason);
                out.put("incident", getLastIncident());
                return out;
            }
            if (check.status == PreCheckStatus.PASS && check.node != null) {
                boolean exactOk = (text != null && !text.trim().isEmpty())
                        ? clickExactVerifiedNode(check.node, text)
                        : clickSelfOrParent(check.node);
                if (exactOk) {
                    clearNativeIncident();
                    out.put("ok", true);
                    out.put("via", check.strategy);
                    out.put("healedX", check.healedX);
                    out.put("healedY", check.healedY);
                    return out;
                }
                if (text == null || text.trim().isEmpty()) {
                    if (check.healedX >= 0 && check.healedY >= 0 && tap(check.healedX, check.healedY)) {
                        clearNativeIncident();
                        out.put("ok", true);
                        out.put("via", "coordinate");
                        out.put("healedX", check.healedX);
                        out.put("healedY", check.healedY);
                        return out;
                    }
                }
                recordNativeIncident("tap", label, "Node matched but verified click failed (row rejected or gesture failed).", "exec_error", check.strategy);
                out.put("ok", false);
                out.put("via", "none");
                out.put("reason", "Node matched but verified click failed.");
                out.put("incident", getLastIncident());
                return out;
            }
            // BYPASSED_TO_COORDS (Canvas / Flutter / Compose or last-known bounds).
            boolean ok = check.healedX >= 0 && check.healedY >= 0 && dispatchTapGesture(check.healedX, check.healedY);
            if (ok) {
                glideCursorTo(check.healedX, check.healedY);
                pulseCursor();
                clearNativeIncident();
                out.put("ok", true);
                out.put("via", "coordinate");
                out.put("healedX", check.healedX);
                out.put("healedY", check.healedY);
                return out;
            }
            recordNativeIncident("tap", label, "Coordinate gesture dispatch failed.", "exec_error", "coordinate");
            out.put("ok", false);
            out.put("via", "none");
            out.put("reason", "Coordinate gesture dispatch failed.");
            out.put("incident", getLastIncident());
        } catch (Exception ignored) {
        }
        return out;
    }

    /**
     * Action Burst (ARTEMIS click_sequence / fast-action burst): execute 2-3+
     * back-to-back taps/swipes with short 120-250ms delays in one native call
     * (no LLM round-trip between transient UI frames). Aborts on first failure.
     */
    public JSONObject runActionBurst(JSONArray actions, int defaultDelayMs) {
        JSONObject out = new JSONObject();
        int rawTotal = actions == null ? 0 : actions.length();
        int total = Math.min(rawTotal, BURST_MAX_ACTIONS);
        int baseDelay = defaultDelayMs <= 0
                ? BURST_DEFAULT_DELAY_MS
                : Math.max(BURST_MIN_AUTO_DELAY_MS, Math.min(BURST_MAX_AUTO_DELAY_MS, defaultDelayMs));
        if (actions == null || total == 0) {
            recordNativeIncident("action_burst", "burst", "Action burst list is empty.", "exec_error", "action");
            try {
                out.put("ok", false);
                out.put("executed", 0);
                out.put("total", 0);
                out.put("skipped", 0);
                out.put("incident", getLastIncident());
            } catch (Exception ignored) {
            }
            return out;
        }
        int executed = 0;
        int abortedAt = -1;
        for (int i = 0; i < total; i++) {
            JSONObject act = actions.optJSONObject(i);
            if (act == null) {
                abortedAt = i;
                recordNativeIncident("action_burst[" + i + "]", "action", "Invalid burst action entry.", "exec_error", "action");
                break;
            }
            String type = act.optString("type", "tap").trim().toLowerCase(Locale.ROOT);
            int stepDelay = act.has("delayMs") ? Math.max(0, Math.min(1000, act.optInt("delayMs", baseDelay))) : baseDelay;
            boolean ok = false;
            if ("wait".equals(type)) {
                SystemClock.sleep(Math.max(0, Math.min(1500, act.optInt("delayMs", baseDelay))));
                ok = true;
            } else if ("swipe".equals(type)) {
                int x1 = act.optInt("x1", -1);
                int y1 = act.optInt("y1", -1);
                int x2 = act.optInt("x2", -1);
                int y2 = act.optInt("y2", -1);
                int dur = act.optInt("durationMs", 360);
                if (x1 >= 0 && y1 >= 0 && x2 >= 0 && y2 >= 0) {
                    ok = swipe(x1, y1, x2, y2, dur);
                    if (!ok) {
                        recordNativeIncident("action_burst[" + i + "]", "swipe",
                                "Swipe gesture failed to dispatch.", "exec_error", "coordinate");
                    }
                } else {
                    recordNativeIncident("action_burst[" + i + "]", "swipe",
                            "Missing swipe coordinates.", "exec_error", "coordinate");
                }
            } else {
                // Default: tap (index-first -> XML-first -> coordinate fallback).
                int idx = act.has("idx") ? act.optInt("idx", -1) : -1;
                String text = act.optString("text", "");
                String viewId = act.optString("viewId", "");
                int x = act.has("x") ? act.optInt("x", -1) : -1;
                int y = act.has("y") ? act.optInt("y", -1) : -1;
                if (idx >= 0) {
                    JSONObject idxRes = clickNodeByIndex(idx, x, y);
                    ok = idxRes != null && idxRes.optBoolean("ok", false);
                } else if (!text.isEmpty() || !viewId.isEmpty()) {
                    JSONObject tapRes = tapWithFallback(text, viewId, x, y);
                    ok = tapRes != null && tapRes.optBoolean("ok", false);
                } else if (x >= 0 && y >= 0) {
                    ok = tap(x, y);
                    if (!ok) {
                        recordNativeIncident("action_burst[" + i + "]", "(" + x + "," + y + ")",
                                "Burst tap blocked or failed.", "exec_error", "coordinate");
                    }
                } else {
                    recordNativeIncident("action_burst[" + i + "]", "tap",
                            "Burst tap missing target text/viewId/coordinates.", "exec_error", "coordinate");
                }
            }
            if (!ok) {
                abortedAt = i;
                break;
            }
            executed++;
            if (i < total - 1 && !"wait".equals(type) && stepDelay > 0) {
                SystemClock.sleep(stepDelay);
            }
        }
        boolean allOk = abortedAt < 0 && executed == total;
        int skipped = Math.max(0, total - executed - (abortedAt >= 0 ? 1 : 0));
        if (allOk) clearNativeIncident();
        try {
            out.put("ok", allOk);
            out.put("executed", executed);
            out.put("total", total);
            out.put("skipped", skipped);
            if (abortedAt >= 0) {
                out.put("abortedAt", abortedAt);
                out.put("incident", getLastIncident());
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    /** Convenience ARTEMIS click_sequence helper delegating to runActionBurst. */
    public JSONObject clickSequence(JSONArray points, int delayMs) {
        JSONArray actions = new JSONArray();
        if (points != null) {
            for (int i = 0; i < points.length(); i++) {
                JSONObject p = points.optJSONObject(i);
                if (p == null) continue;
                try {
                    JSONObject a = new JSONObject();
                    a.put("type", "tap");
                    if (p.has("idx")) a.put("idx", p.optInt("idx", -1));
                    if (p.has("x")) a.put("x", p.optInt("x", -1));
                    if (p.has("y")) a.put("y", p.optInt("y", -1));
                    if (p.has("text")) a.put("text", p.optString("text", ""));
                    if (p.has("viewId")) a.put("viewId", p.optString("viewId", ""));
                    if (p.has("delayMs")) a.put("delayMs", p.optInt("delayMs", BURST_DEFAULT_DELAY_MS));
                    actions.put(a);
                } catch (Exception ignored) {
                }
            }
        }
        return runActionBurst(actions, delayMs);
    }

    /** Raw single-finger tap gesture at the given screen coordinates. */
    private boolean dispatchTapGesture(int x, int y) {
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription g = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, 80))
                .build();
        return dispatchGesture(g, null, null);
    }

    private static float easeInOutCubic(float t) {
        return t < 0.5f
                ? 4f * t * t * t
                : 1f - (float) Math.pow(-2f * t + 2f, 3f) / 2f;
    }

    /**
     * Smooth eased swipe: glides the cursor to the start point, samples a
     * natural ease-in-out cubic path (so the finger/pointer accelerates and
     * decelerates), dispatches GestureDescription.StrokeDescription and animates
     * the floating cursor along the exact same path for the full duration.
     */
    private boolean smoothSwipe(int x1, int y1, int x2, int y2, int ms) {
        if (x1 == x2 && y1 == y2) return false;
        // Eased swipe/slide glide duration is kept in the 350–450 ms window so the
        // pointer animation stays in lockstep with the GestureDescription stroke.
        int duration = Math.max(350, Math.min(450, ms));
        glideCursorTo(x1, y1);
        pulseCursor();
        int steps = 24;
        float[] xs = new float[steps + 1];
        float[] ys = new float[steps + 1];
        Path path = new Path();
        for (int i = 0; i <= steps; i++) {
            float t = i / (float) steps;
            float e = easeInOutCubic(t);
            float px = x1 + (x2 - x1) * e;
            float py = y1 + (y2 - y1) * e;
            xs[i] = px;
            ys[i] = py;
            if (i == 0) path.moveTo(px, py);
            else path.lineTo(px, py);
        }
        GestureDescription g = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, duration))
                .build();
        boolean ok = dispatchGesture(g, null, null);
        if (ok && cursorOverlay != null) {
            cursorOverlay.animateAlongPath(xs, ys, duration);
        }
        return ok;
    }

    public boolean tapText(String text) {
        JSONObject res = tapWithFallback(text, null, -1, -1);
        return res != null && res.optBoolean("ok", false);
    }

    /** Tap a node whose visible text or contentDescription matches exactly (case-insensitive, trimmed). */
    public boolean tapTextExact(String text) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || text == null || text.trim().isEmpty()) {
            recordNativeIncident("tap_exact", text == null ? "" : text,
                    root == null ? "Live window tree unavailable." : "Empty target text.",
                    "safety_net", "text_desc");
            return false;
        }
        String wanted = text.trim().toLowerCase(Locale.ROOT);
        boolean ok = clickExactNode(root, wanted, 0);
        if (ok) {
            clearNativeIncident();
        } else {
            recordNativeIncident("tap_exact", text, "Exact text node not found or blocked.", "safety_net", "text_desc");
        }
        return ok;
    }

    private boolean clickExactNode(AccessibilityNodeInfo n, String wanted, int depth) {
        if (n == null || depth > 40) return false;
        try {
            String txt = n.getText() == null ? "" : n.getText().toString().trim().toLowerCase(Locale.ROOT);
            String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim().toLowerCase(Locale.ROOT);
            if (txt.equals(wanted) || desc.equals(wanted)) {
                if (isSensitiveSelfOrParent(n)) return false;
                Rect r = new Rect();
                if (isNodeVisibleAndUsable(n, r)) {
                    if (clickSelfOrParent(n)) return true;
                    return tap(r.centerX(), r.centerY());
                }
                if (clickSelfOrParent(n)) return true;
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                if (clickExactNode(n.getChild(i), wanted, depth + 1)) return true;
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    /** Try opening an app's left navigation drawer / hamburger menu. */
    public boolean openNavigationDrawer() {
        for (String desc : new String[]{"open navigation", "navigation drawer", "drawer", "menu", "sidebar", "main menu", "मेन्यू"}) {
            if (tapDescription(desc)) return true;
        }
        for (String suffix : new String[]{"drawer_button", "navigation_button", "menu_button", "hamburger", "open_drawer"}) {
            if (tapIdSuffix(suffix)) return true;
        }
        return false;
    }

    public boolean tap(int x, int y) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (isCoordinateSensitive(root, x, y)) {
            recordNativeIncident("tap", "(" + x + "," + y + ")",
                    "Coordinate target blocked by PortalSafetyGuard (sensitive node).",
                    "safety_net", "coordinate");
            return false;
        }
        glideCursorTo(x, y);
        pulseCursor();
        boolean ok = dispatchTapGesture(x, y);
        if (ok) {
            clearNativeIncident();
        } else {
            recordNativeIncident("tap", "(" + x + "," + y + ")",
                    "GestureDescription tap failed to dispatch.", "exec_error", "coordinate");
        }
        return ok;
    }

    /** Fast 60ms single-finger touch tap at exact screen pixel coordinates. */
    public boolean tapAt(int x, int y) {
        if (x < 0 || y < 0) return false;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (isCoordinateSensitive(root, x, y)) {
            recordNativeIncident("tap_at", "(" + x + "," + y + ")",
                    "Coordinate target blocked by PortalSafetyGuard (sensitive node).",
                    "safety_net", "coordinate");
            return false;
        }
        glideCursorTo(x, y);
        pulseCursor();
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription g = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, 60))
                .build();
        boolean ok = dispatchGesture(g, null, null);
        if (ok) {
            clearNativeIncident();
        } else {
            recordNativeIncident("tap_at", "(" + x + "," + y + ")",
                    "GestureDescription tapAt failed to dispatch.", "exec_error", "coordinate");
        }
        return ok;
    }

    /**
     * Smooth drag/drop gesture (default 320ms) for lists, browsers, and games like Chess.
     * Unlike `smoothSwipe`, keeps exact requested duration down to 80ms so piece moves stay crisp.
     */
    public boolean dragBetween(int fromX, int fromY, int toX, int toY, int durationMs) {
        if (fromX == toX && fromY == toY) return false;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (isCoordinateSensitive(root, fromX, fromY)) {
            recordNativeIncident("drag_between", "(" + fromX + "," + fromY + ")",
                    "Drag start blocked by PortalSafetyGuard (sensitive node).",
                    "safety_net", "coordinate");
            return false;
        }
        int duration = Math.max(80, Math.min(1800, durationMs > 0 ? durationMs : 320));
        glideCursorTo(fromX, fromY);
        pulseCursor();
        int steps = 20;
        float[] xs = new float[steps + 1];
        float[] ys = new float[steps + 1];
        Path path = new Path();
        for (int i = 0; i <= steps; i++) {
            float t = i / (float) steps;
            float e = easeInOutCubic(t);
            float px = fromX + (toX - fromX) * e;
            float py = fromY + (toY - fromY) * e;
            xs[i] = px;
            ys[i] = py;
            if (i == 0) path.moveTo(px, py);
            else path.lineTo(px, py);
        }
        GestureDescription g = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, duration))
                .build();
        boolean ok = dispatchGesture(g, null, null);
        if (ok && cursorOverlay != null) {
            cursorOverlay.animateAlongPath(xs, ys, duration);
        }
        if (ok) {
            clearNativeIncident();
        } else {
            recordNativeIncident("drag_between", "(" + fromX + "," + fromY + ")->(" + toX + "," + toY + ")",
                    "GestureDescription dragBetween failed to dispatch.", "exec_error", "coordinate");
        }
        return ok;
    }

    public boolean swipe(int x1, int y1, int x2, int y2, int ms) {
        return smoothSwipe(x1, y1, x2, y2, Math.max(80, Math.min(1800, ms)));
    }

    private AccessibilityNodeInfo findScrollable(AccessibilityNodeInfo n, int depth) {
        if (n == null || depth > 40) return null;
        if (n.isScrollable()) return n;
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo found = findScrollable(n.getChild(i), depth + 1);
            if (found != null) return found;
        }
        return null;
    }

    public boolean scroll(String direction) {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        boolean back = "back".equals(direction);
        AccessibilityNodeInfo root = getRootInActiveWindow();
        AccessibilityNodeInfo target = findScrollable(root, 0);
        int x = w / 2;
        int top = Math.round(h * 0.30f);
        int bottom = Math.round(h * 0.70f);
        if (target != null) {
            Rect r = new Rect();
            try {
                target.getBoundsInScreen(r);
                if (r.width() > w / 4 && r.height() > h / 4) {
                    int inset = Math.max(48, r.height() / 8);
                    if (r.bottom - inset > r.top + inset + 80) {
                        x = r.centerX();
                        top = r.top + inset;
                        bottom = r.bottom - inset;
                    }
                }
            } catch (Exception ignored) {
            }
        }
        int y1 = back ? top : bottom;
        int y2 = back ? bottom : top;
        // Smooth cursor-following swipe gesture (400ms ease-in-out curve) for feeds/lists.
        if (smoothSwipe(x, y1, x, y2, 400)) return true;
        if (target != null) {
            int action = back
                    ? AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                    : AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
            if (target.performAction(action)) return true;
        }
        return false;
    }

    /**
     * Smooth vertical GestureDescription swipe for Instagram Reels / YouTube Shorts / TikTok:
     *  - "down" / "next": finger swipes UP (y = 78% -> 22% at x = 50%, 380ms)
     *  - "up" / "prev":   finger swipes DOWN (y = 22% -> 78% at x = 50%, 380ms)
     * The floating cursor glides along the same eased path.
     */
    public boolean reelSwipe(String direction) {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        int x = w / 2;
        if ("up".equalsIgnoreCase(direction) || "prev".equalsIgnoreCase(direction) || "back".equalsIgnoreCase(direction)) {
            return smoothSwipe(x, Math.round(h * 0.22f), x, Math.round(h * 0.78f), 380);
        }
        return smoothSwipe(x, Math.round(h * 0.78f), x, Math.round(h * 0.22f), 380);
    }

    /** Horizontal swipe gesture for left/right scrolling, carousels, tabs, and pages. */
    public boolean horizontalSwipe(String direction) {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        int y = Math.round(h * 0.50f);
        boolean goRight = "right".equalsIgnoreCase(direction);
        // "right" / "daaye" reveals items to the right (finger drags right -> left).
        // "left" / "baaye" reveals items to the left (finger drags left -> right).
        int x1 = goRight ? Math.round(w * 0.82f) : Math.round(w * 0.18f);
        int x2 = goRight ? Math.round(w * 0.18f) : Math.round(w * 0.82f);
        return smoothSwipe(x1, y, x2, y, 360);
    }

    /** Single center tap (play/pause toggle on Reels/Shorts). */
    public boolean tapCenter() {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        return tap(w / 2, h / 2);
    }

    /** Double tap center (like gesture on Reels/Shorts) with cursor glide + double pulse. */
    public boolean doubleTapCenter() {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        int x = w / 2;
        int y = h / 2;
        glideCursorTo(x, y);
        pulseCursor();
        final FloatingCursorOverlay cursor = cursorOverlay;
        if (cursor != null) {
            new Handler(Looper.getMainLooper()).postDelayed(cursor::tapPulse, 110);
        }
        Path p1 = new Path();
        p1.moveTo(x, y);
        Path p2 = new Path();
        p2.moveTo(x, y);
        GestureDescription g = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(p1, 0, 50))
                .addStroke(new GestureDescription.StrokeDescription(p2, 110, 50))
                .build();
        return dispatchGesture(g, null, null);
    }

    /** Current text inside the chat composer (entry first, then visible EditText fallback). */
    public String getComposerText() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return "";
        for (String id : new String[]{"com.whatsapp:id/entry", "com.whatsapp.w4b:id/entry"}) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
            if (nodes != null && !nodes.isEmpty()) {
                CharSequence t = nodes.get(0).getText();
                return t == null ? "" : t.toString().trim();
            }
        }
        AccessibilityNodeInfo box = findMessageBoxStrict(root);
        if (box == null) return "";
        CharSequence t = box.getText();
        return t == null ? "" : t.toString().trim();
    }

    private static boolean isEditableNode(AccessibilityNodeInfo n) {
        if (n == null || !n.isEnabled()) return false;
        String cls = n.getClassName() == null ? "" : n.getClassName().toString();
        return n.isEditable() || "android.widget.EditText".equals(cls);
    }

    private AccessibilityNodeInfo findEditable(AccessibilityNodeInfo n, int depth) {
        if (n == null || depth > 40) return null;
        if (isEditableNode(n)) return n;
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo found = findEditable(n.getChild(i), depth + 1);
            if (found != null) return found;
        }
        return null;
    }

    /** Find an editable input field for active-app search/type (skips password/sensitive fields). */
    private AccessibilityNodeInfo findSearchEditable(AccessibilityNodeInfo n, int depth) {
        if (n == null || depth > 40) return null;
        if (isEditableNode(n) && !PortalSafetyGuard.isSensitiveNode(n)) return n;
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo found = findSearchEditable(n.getChild(i), depth + 1);
            if (found != null) return found;
        }
        return null;
    }

    /** Locate a visible search button/icon by text, contentDescription, or view id. */
    private AccessibilityNodeInfo findSearchControl(AccessibilityNodeInfo root) {
        if (root == null) return null;
        AccessibilityNodeInfo best = null;
        int bestScore = 0;
        List<AccessibilityNodeInfo> stack = new ArrayList<>();
        stack.add(root);
        int guard = 0;
        while (!stack.isEmpty() && guard++ < 800) {
            AccessibilityNodeInfo cur = stack.remove(stack.size() - 1);
            if (cur == null) continue;
            for (int i = 0; i < cur.getChildCount(); i++) {
                try {
                    stack.add(cur.getChild(i));
                } catch (Exception ignored) {
                }
            }
            if (!cur.isEnabled() || isEditableNode(cur)) continue;
            String text = cur.getText() == null ? "" : cur.getText().toString().trim();
            String desc = cur.getContentDescription() == null ? "" : cur.getContentDescription().toString().trim();
            String id = cur.getViewIdResourceName() == null ? "" : cur.getViewIdResourceName();
            String label = (text + " " + desc).toLowerCase();
            String idLow = id.toLowerCase();
            int score = 0;
            if (idLow.contains("menuitem_search") || idLow.contains("search_button")
                    || idLow.contains("search_action") || idLow.contains("search_icon")) {
                score = 12;
            } else if (label.contains("ask meta ai or search")) {
                score = 11;
            } else if (label.matches("(?s)^\\s*(?:search|खोजें|search\\.\\.\\.|search…)\\s*$")) {
                score = 10;
            } else if (label.contains("search") || label.contains("खोजें")) {
                score = 7;
            } else if (idLow.contains("search") && !idLow.contains("src_text")
                    && !idLow.contains("search_src") && !idLow.contains("edit")) {
                score = 6;
            }
            if (score == 0) continue;
            if (cur.isClickable() || hasClickableParent(cur)) score += 2;
            else score -= 2;
            Rect r = new Rect();
            try {
                cur.getBoundsInScreen(r);
            } catch (Exception ignored) {
            }
            if (r.width() <= 0 || r.height() <= 0) continue;
            if (score > bestScore) {
                bestScore = score;
                best = cur;
            }
        }
        return best;
    }

    private boolean clickSearchControl(AccessibilityNodeInfo root) {
        AccessibilityNodeInfo control = findSearchControl(root);
        if (control == null) return false;
        glideCursorToNode(control);
        pulseCursor();
        if (control.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
        // Click the clickable parent/icon container, or fall back to a tap gesture.
        return clickSelfOrParent(control);
    }

    /**
     * Search/type in the active app:
     *  A. Find an editable field (isEditable or EditText). If none, click the
     *     search button/icon, wait ~300ms, re-read rootInActiveWindow.
     *  B. Focus the field (ACTION_FOCUS + ACTION_CLICK) and fill it with
     *     ACTION_SET_TEXT.
     *  C. Only when ACTION_SET_TEXT returns false: clipboard + ACTION_PASTE.
     *
     * @return 0 = no editable field/search icon, 1 = set text ok, 2 = paste ok,
     *         -1 = input field found but text insertion failed.
     */
    public int searchOrType(String text) {
        if (text == null || text.trim().isEmpty()) return -1;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        AccessibilityNodeInfo edit = findSearchEditable(root, 0);
        if (edit == null) {
            if (!clickSearchControl(root)) return 0;
            SystemClock.sleep(320L);
            root = getRootInActiveWindow();
            edit = findSearchEditable(root, 0);
            if (edit == null) {
                // Give an app-opened search screen one short extra frame to settle.
                SystemClock.sleep(220L);
                root = getRootInActiveWindow();
                edit = findSearchEditable(root, 0);
            }
            if (edit == null) return 0;
        }
        glideCursorToNode(edit);
        pulseCursor();
        edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        edit.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return 1;

        // C. Fallback ONLY when ACTION_SET_TEXT returned false: clipboard + paste.
        edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        edit.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) return -1;
            cm.setPrimaryClip(ClipData.newPlainText("Ultron", text));
            boolean pasted = edit.performAction(AccessibilityNodeInfo.ACTION_PASTE);
            scheduleClipboardClear(cm);
            return pasted ? 2 : -1;
        } catch (Exception ignored) {
            return -1;
        }
    }

    public boolean typeText(String text) {
        AccessibilityNodeInfo edit = findEditable(getRootInActiveWindow(), 0);
        if (edit == null) {
            // If Accessibility focus missed, try the optional custom IME InputConnection.
            JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
            if (ime != null && ime.hasInputConnection()) {
                JarvisKeyboardIME.InputResult r = ime.inputText(text, false, false);
                boolean ok = r == JarvisKeyboardIME.InputResult.VERIFIED
                        || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED;
                if (ok) clearNativeIncident();
                else recordNativeIncident("type_text", "ime", "IME inputText failed.", "exec_error", "action");
                return ok;
            }
            recordNativeIncident("type_text", "input", "No editable input field found.", "safety_net", "resource_id");
            return false;
        }
        PreCheckResult check = verifyInputTarget(edit, "type_text", String.valueOf(edit.getViewIdResourceName()));
        if (check.status != PreCheckStatus.PASS) return false;
        glideCursorToNode(edit);
        pulseCursor();
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) {
            clearNativeIncident();
            return true;
        }
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        if (ime != null && ime.hasInputConnection()) {
            JarvisKeyboardIME.InputResult r = ime.inputText(text, false, false);
            if (r == JarvisKeyboardIME.InputResult.VERIFIED
                    || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED) {
                clearNativeIncident();
                return true;
            }
        }
        // Fallback for fields that refuse ACTION_SET_TEXT: focus, paste, then
        // clear the clipboard so private message text does not linger.
        edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm == null) {
            recordNativeIncident("type_text", "input", "ACTION_SET_TEXT and clipboard unavailable.", "exec_error", "resource_id");
            return false;
        }
        cm.setPrimaryClip(ClipData.newPlainText("Ultron", text));
        boolean ok = edit.performAction(AccessibilityNodeInfo.ACTION_PASTE);
        scheduleClipboardClear(cm);
        if (ok) clearNativeIncident();
        else recordNativeIncident("type_text", "input", "ACTION_SET_TEXT and ACTION_PASTE both failed.", "exec_error", "resource_id");
        return ok;
    }

    /**
     * Paste text into the focused editable field through the clipboard and
     * always clear the clipboard shortly afterwards (WhatsApp messages etc.).
     */
    public boolean pasteAndClear(String text) {
        AccessibilityNodeInfo edit = findEditable(getRootInActiveWindow(), 0);
        if (edit == null) {
            recordNativeIncident("paste_text", "input", "No editable input field found.", "safety_net", "resource_id");
            return false;
        }
        PreCheckResult check = verifyInputTarget(edit, "paste_text", String.valueOf(edit.getViewIdResourceName()));
        if (check.status != PreCheckStatus.PASS) return false;
        glideCursorToNode(edit);
        pulseCursor();
        edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm == null) return typeText(text);
        cm.setPrimaryClip(ClipData.newPlainText("Ultron", text));
        boolean ok = edit.performAction(AccessibilityNodeInfo.ACTION_PASTE);
        if (!ok) {
            Bundle args = new Bundle();
            args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
            ok = edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        }
        scheduleClipboardClear(cm);
        if (ok) clearNativeIncident();
        else recordNativeIncident("paste_text", "input", "Paste and SET_TEXT fallback failed.", "exec_error", "resource_id");
        return ok;
    }

    private void scheduleClipboardClear(ClipboardManager cm) {
        final Context app = getApplicationContext();
        new Handler(Looper.getMainLooper()).postDelayed(() -> clearClipboard(cm, app), 600);
    }

    private static void clearClipboard(ClipboardManager cm, Context ctx) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                cm.clearPrimaryClip();
            } else {
                cm.setPrimaryClip(ClipData.newPlainText("", ""));
            }
        } catch (Exception ignored) {
            try {
                cm.setPrimaryClip(ClipData.newPlainText("", ""));
            } catch (Exception ignored2) {
            }
        }
        if (ctx != null && Build.VERSION.SDK_INT < Build.VERSION_CODES.P && cm != null) {
            // Old Android versions keep the empty primary clip; nothing else to clear.
        }
    }

    /** Click any clickable node whose view id ends with ":id/<suffix>". */
    public boolean tapIdSuffix(String suffix) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || suffix == null || suffix.isEmpty()) return false;
        return clickByIdSuffix(root, suffix, 0);
    }

    public boolean pressAction(int action) {
        // Global navigation actions still pulse the pointer at its current tip so
        // the overlay visibly confirms every automation step.
        pulseCursor();
        return performGlobalAction(action);
    }

    /**
     * Clear any existing text in the focused/first editable field, paste/set the
     * new text cleanly, and clear the clipboard shortly afterwards.
     */
    public boolean clearAndTypeText(String text) {
        AccessibilityNodeInfo edit = findEditable(getRootInActiveWindow(), 0);
        if (edit == null) {
            JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
            if (ime != null && ime.hasInputConnection()) {
                JarvisKeyboardIME.InputResult r = ime.inputText(text, true, false);
                boolean ok = r == JarvisKeyboardIME.InputResult.VERIFIED
                        || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED;
                if (ok) clearNativeIncident();
                else recordNativeIncident("clear_and_type", "ime", "IME clearAndType failed.", "exec_error", "action");
                return ok;
            }
            recordNativeIncident("clear_and_type", "input", "No editable input field found.", "safety_net", "resource_id");
            return false;
        }
        PreCheckResult check = verifyInputTarget(edit, "clear_and_type", String.valueOf(edit.getViewIdResourceName()));
        if (check.status != PreCheckStatus.PASS) return false;
        glideCursorToNode(edit);
        pulseCursor();
        Bundle clearArgs = new Bundle();
        clearArgs.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "");
        edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, clearArgs);
        edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle setArgs = new Bundle();
        setArgs.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, setArgs)) {
            clearNativeIncident();
            return true;
        }
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        if (ime != null && ime.hasInputConnection()) {
            JarvisKeyboardIME.InputResult r = ime.inputText(text, true, false);
            if (r == JarvisKeyboardIME.InputResult.VERIFIED
                    || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED) {
                clearNativeIncident();
                return true;
            }
        }
        return pasteAndClear(text);
    }

    /** Tap a matching non-editable label (so WhatsApp taps the chat row, not the search box). */
    public boolean tapNonEditableText(String text) {
        return tapBestContactRow(text);
    }

    private static boolean isHeaderOrSearchNode(AccessibilityNodeInfo n, Rect r) {
        String id = n.getViewIdResourceName() == null ? "" : n.getViewIdResourceName().toLowerCase();
        if (id.contains("search_") || id.contains("my_search_bar") || id.contains("toolbar")
                || id.contains("action_bar") || id.contains("menuitem_search")) {
            return true;
        }
        return r.top < 150 && r.bottom < 260;
    }

    private static boolean isContactRowId(String idLow) {
        return idLow.contains("conversations_row_contact_name")
                || idLow.contains("contactpicker_row_name")
                || idLow.contains("contact_row_container")
                || idLow.contains("row_user_primary_name")
                || idLow.contains("contact_name")
                || idLow.contains("list_item");
    }

    private static final class ScoredNode {
        AccessibilityNodeInfo node;
        int score;
        Rect bounds;
    }

    private void scoreContactNodes(AccessibilityNodeInfo n, String lowQuery, ScoredNode best, int screenW, int screenH, int depth) {
        if (n == null || depth > 40) return;
        try {
            if (!n.isEditable() && n.isVisibleToUser() && n.isEnabled()) {
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                boolean onScreen = r.width() > 0 && r.height() > 0
                        && r.bottom > 0 && r.top < screenH
                        && r.right > 0 && r.left < screenW;
                if (onScreen && !isHeaderOrSearchNode(n, r)) {
                    String txt = n.getText() == null ? "" : n.getText().toString().trim();
                    String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim();
                    String label = !txt.isEmpty() ? txt : desc;
                    if (!label.isEmpty() && r.height() <= Math.round(screenH * 0.22f)) {
                        String low = label.toLowerCase(Locale.ROOT);
                        String cLabel = compactNorm(label);
                        String cQuery = compactNorm(lowQuery);
                        int score = 0;
                        if (low.equals(lowQuery) || (!cQuery.isEmpty() && cLabel.equals(cQuery))) score = 120;
                        else if (low.startsWith(lowQuery + " ") || low.startsWith(lowQuery + ",")) score = 95;
                        else if (low.startsWith(lowQuery) || (!cQuery.isEmpty() && cLabel.startsWith(cQuery))) score = 82;
                        else if (low.contains(" " + lowQuery + " ") || low.endsWith(" " + lowQuery)) score = 70;
                        else if (low.contains(lowQuery) || (cQuery.length() >= 3 && cLabel.contains(cQuery))) score = 48;
                        if (score > 0 && !isSensitiveSelfOrParent(n)) {
                            String idLow = n.getViewIdResourceName() == null ? "" : n.getViewIdResourceName().toLowerCase(Locale.ROOT);
                            if (isContactRowId(idLow)) score += 20;
                            // Prefer exact compact text node (shorter label = tighter row title, avoids message snippet rows).
                            if (label.length() > lowQuery.length() + 30) score -= 24;
                            if (!txt.isEmpty()) score += 4;
                            if (n.isClickable() || hasClickableParent(n)) score += 5;
                            if (score > best.score || (score == best.score && best.bounds != null && r.height() < best.bounds.height())) {
                                best.score = score;
                                best.node = n;
                                best.bounds = r;
                            }
                        }
                    }
                }
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                scoreContactNodes(n.getChild(i), lowQuery, best, screenW, screenH, depth + 1);
            }
        } catch (Exception ignored) {
        }
    }

    /** Order-Bot contact search row selector: exact visible node, verified before dispatch, rejects neighbor rows. */
    public boolean tapBestContactRow(String query) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || query == null || query.trim().isEmpty()) return false;
        int screenW = getResources().getDisplayMetrics().widthPixels;
        int screenH = getResources().getDisplayMetrics().heightPixels;
        ScoredNode best = new ScoredNode();
        scoreContactNodes(root, query.trim().toLowerCase(Locale.ROOT), best, screenW, screenH, 0);
        if (best.node == null) return false;
        return clickExactVerifiedNode(best.node, query.trim());
    }

    /** Tap WhatsApp's search bar using view IDs first, then common labels and descriptions. */
    public boolean tapSearchBar() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        for (String id : new String[]{
                "com.whatsapp:id/menuitem_search",
                "com.whatsapp.w4b:id/menuitem_search",
                "com.whatsapp:id/my_search_bar",
                "com.whatsapp.w4b:id/my_search_bar",
                "com.whatsapp:id/search_src_text",
                "com.whatsapp.w4b:id/search_src_text",
                "com.whatsapp:id/toolbar_search",
                "com.whatsapp.w4b:id/toolbar_search"
        }) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
            if (nodes != null) {
                for (AccessibilityNodeInfo n : nodes) {
                    if (n == null) continue;
                    if (clickSelfOrParent(n)) return true;
                    Rect r = new Rect();
                    n.getBoundsInScreen(r);
                    if (r.width() > 0 && r.height() > 0) return tap(r.centerX(), r.centerY());
                }
            }
        }
        return tapText("Ask Meta AI or Search") || tapText("Search") || tapText("खोजें") || tapDescription("search");
    }

    private AccessibilityNodeInfo findLowestEditable(AccessibilityNodeInfo n, AccessibilityNodeInfo[] best, int[] bestY, int depth) {
        if (n == null || depth > 40) return best[0];
        try {
            if (n.isEditable() && n.isEnabled()) {
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                if (r.centerY() > bestY[0]) {
                    bestY[0] = r.centerY();
                    best[0] = n;
                }
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                findLowestEditable(n.getChild(i), best, bestY, depth + 1);
            }
        } catch (Exception ignored) {
        }
        return best[0];
    }

    /**
     * First visible EditText / editable node on screen (skips disabled/password/
     * sensitive fields). Used only as the fallback when WhatsApp's :id/entry
     * composer id is missing after an app update or OEM skin.
     */
    private AccessibilityNodeInfo findFirstVisibleEditable(AccessibilityNodeInfo n, int depth) {
        if (n == null || depth > 40) return null;
        try {
            if (isEditableNode(n) && !PortalSafetyGuard.isSensitiveNode(n)) {
                boolean visible = n.isVisibleToUser();
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                if (visible && r.width() > 0 && r.height() > 0) return n;
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                AccessibilityNodeInfo found = findFirstVisibleEditable(n.getChild(i), depth + 1);
                if (found != null) return found;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    /** True once a WhatsApp chat composer input box is visible on screen in WhatsApp itself. */
    public boolean isWhatsAppChatOpen() {
        if (!isWhatsAppActive()) return false;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        for (String id : new String[]{"com.whatsapp:id/entry", "com.whatsapp.w4b:id/entry"}) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
            if (nodes != null && !nodes.isEmpty()) return true;
        }
        int h = getResources().getDisplayMetrics().heightPixels;
        AccessibilityNodeInfo lowest = findLowestEditable(root, new AccessibilityNodeInfo[1], new int[]{-1}, 0);
        if (lowest != null) {
            Rect r = new Rect();
            lowest.getBoundsInScreen(r);
            String idLow = lowest.getViewIdResourceName() == null ? "" : lowest.getViewIdResourceName().toLowerCase();
            if (!idLow.contains("search") && r.centerY() > h / 3) return true;
        }
        AccessibilityNodeInfo fallback = findFirstVisibleEditable(root, 0);
        if (fallback == null) return false;
        String idLow = fallback.getViewIdResourceName() == null ? "" : fallback.getViewIdResourceName().toLowerCase();
        String hint = fallback.getHintText() == null ? "" : fallback.getHintText().toString().toLowerCase();
        String desc = fallback.getContentDescription() == null ? "" : fallback.getContentDescription().toString().toLowerCase();
        return !idLow.contains("search") && !hint.contains("search") && !desc.contains("search");
    }

    /**
     * Find the chat message composer: WhatsApp :id/entry first, then the lowest
     * visible editable below the top third, then the first visible EditText /
     * ACTION_SET_TEXT editable node on screen as fallback.
     */
    private AccessibilityNodeInfo findMessageBoxStrict(AccessibilityNodeInfo root) {
        if (root == null) return null;
        for (String id : new String[]{"com.whatsapp:id/entry", "com.whatsapp.w4b:id/entry"}) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
            if (nodes != null) {
                for (AccessibilityNodeInfo n : nodes) {
                    if (n != null && n.isEnabled()) return n;
                }
            }
        }
        int h = getResources().getDisplayMetrics().heightPixels;
        AccessibilityNodeInfo lowest = findLowestEditable(root, new AccessibilityNodeInfo[1], new int[]{-1}, 0);
        if (lowest != null) {
            String idLow = lowest.getViewIdResourceName() == null ? "" : lowest.getViewIdResourceName().toLowerCase();
            Rect r = new Rect();
            lowest.getBoundsInScreen(r);
            String hint = lowest.getHintText() == null ? "" : lowest.getHintText().toString().toLowerCase();
            String desc = lowest.getContentDescription() == null ? "" : lowest.getContentDescription().toString().toLowerCase();
            boolean notSearch = !idLow.contains("search") && !hint.contains("search") && !desc.contains("search");
            if (notSearch && r.centerY() > h / 3) return lowest;
        }
        // Fallback: first visible EditText / ACTION_SET_TEXT editable node on screen.
        return findFirstVisibleEditable(root, 0);
    }

    /** Focus the bottom chat composer (never the top search box), transliterate Devanagari -> Hinglish, type/paste message, verify, and clear clipboard. */
    public boolean focusAndTypeMessageBox(String rawText) {
        final String text = DevanagariTransliterator.toHinglish(rawText);
        if (text.isEmpty()) return false;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            recordNativeIncident("type_message", "composer", "Live window tree unavailable.", "safety_net", "resource_id");
            return false;
        }
        AccessibilityNodeInfo box = findMessageBoxStrict(root);
        if (box == null) {
            recordNativeIncident("type_message", "composer", "Message box not found on screen.", "safety_net", "resource_id");
            return false;
        }
        PreCheckResult check = verifyInputTarget(box, "type_message",
                box.getViewIdResourceName() == null ? "composer" : box.getViewIdResourceName());
        if (check.status != PreCheckStatus.PASS) return false;
        glideCursorToNode(box);
        pulseCursor();
        box.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        box.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle clearArgs = new Bundle();
        clearArgs.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "");
        box.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, clearArgs);
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        boolean ok = box.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        if (!ok) {
            JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
            if (ime != null && ime.hasInputConnection()) {
                JarvisKeyboardIME.InputResult r = ime.inputText(text, false, false);
                if (r == JarvisKeyboardIME.InputResult.VERIFIED
                        || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED) {
                    ok = true;
                }
            }
        }
        if (!ok) {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) {
                recordNativeIncident("type_message", "composer", "Clipboard unavailable after ACTION_SET_TEXT failed.", "exec_error", "resource_id");
                return false;
            }
            cm.setPrimaryClip(ClipData.newPlainText("Ultron", text));
            ok = box.performAction(AccessibilityNodeInfo.ACTION_PASTE);
            scheduleClipboardClear(cm);
        }
        if (!ok) {
            recordNativeIncident("type_message", "composer", "Failed to populate message composer.", "exec_error", "resource_id");
            return false;
        }
        SystemClock.sleep(180L);
        String now = getComposerText();
        boolean verified = textsMatch(now, text);
        if (verified) clearNativeIncident();
        else recordNativeIncident("type_message", "composer", "Composer text did not verify after typing.", "verify_failed", "resource_id");
        return verified;
    }

    /**
     * Instant WhatsApp message: ensure the correct chat, type through
     * :id/entry first (fallback: first visible EditText / ACTION_SET_TEXT
     * editable node), verify the text, then auto-send 500ms later.
     */
    public boolean typeWhatsAppAndAutoSend(String contact, String rawMessage) {
        final String message = DevanagariTransliterator.toHinglish(rawMessage);
        if (message == null || message.trim().isEmpty()) return false;
        if (!ensureWhatsAppActive()) return false;
        if (!isWhatsAppChatOpen()) return false;
        if (contact != null && !contact.trim().isEmpty() && !isInChatWith(contact)) {
            if (!ensureContactChat(contact)) return false;
            if (!isWhatsAppChatOpen()) return false;
        }
        if (!focusAndTypeMessageBox(message)) return false;
        SystemClock.sleep(120L);
        String now = getComposerText();
        if (now.isEmpty() || !textsMatch(now, message)) return false;
        autoSendWhatsAppAfterTyping(500L);
        return true;
    }

    private static String compactNorm(String s) {
        return normName(s).replace(" ", "");
    }

    private static boolean textsMatch(String a, String b) {
        if (a == null || b == null) return false;
        String x = a.trim();
        String y = b.trim();
        if (x.isEmpty() || y.isEmpty()) return false;
        if (x.equalsIgnoreCase(y) || x.toLowerCase().contains(y.toLowerCase()) || y.toLowerCase().contains(x.toLowerCase())) {
            return true;
        }
        String nx = normName(x);
        String ny = normName(y);
        if (!nx.isEmpty() && !ny.isEmpty() && (nx.equals(ny) || nx.contains(ny) || ny.contains(nx))) {
            return true;
        }
        String cx = nx.replace(" ", "");
        String cy = ny.replace(" ", "");
        return !cx.isEmpty() && !cy.isEmpty() && (cx.equals(cy) || cx.contains(cy) || cy.contains(cx));
    }

    private void findComposerRightButton(
            AccessibilityNodeInfo n, Rect editBounds, int screenW,
            AccessibilityNodeInfo[] best, int[] bestX, Rect[] bestBounds, int depth) {
        if (n == null || depth > 40) return;
        try {
            String cls = n.getClassName() == null ? "" : n.getClassName().toString();
            boolean isBtnLike = cls.contains("ImageButton") || cls.contains("ImageView") || cls.contains("Button") || n.isClickable();
            if (isBtnLike && n.isEnabled() && !n.isEditable()) {
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                int cy = r.centerY();
                int editCy = editBounds.centerY();
                boolean rightOfComposer = r.left >= editBounds.right - 30 && r.right <= screenW + 10;
                boolean sameRow = Math.abs(cy - editCy) <= Math.max(90, editBounds.height() + 40);
                boolean saneSize = r.width() >= 36 && r.height() >= 36 && r.width() <= screenW / 3;
                if (rightOfComposer && sameRow && saneSize && r.centerX() > bestX[0]) {
                    bestX[0] = r.centerX();
                    best[0] = n;
                    bestBounds[0] = r;
                }
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                findComposerRightButton(n.getChild(i), editBounds, screenW, best, bestX, bestBounds, depth + 1);
            }
        } catch (Exception ignored) {
        }
    }

    /** Click the chat's send button by view id, contentDescription, label, bottom-right ImageButton/ImageView fallback, then id suffix. */
    public boolean clickSendButton() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        // 1. Exact View IDs
        for (String id : new String[]{
                "com.whatsapp:id/send",
                "com.whatsapp.w4b:id/send",
                "com.whatsapp:id/send_container",
                "com.whatsapp.w4b:id/send_container"
        }) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
            if (nodes != null) {
                for (AccessibilityNodeInfo n : nodes) {
                    if (clickSelfOrParent(n)) return true;
                    Rect r = new Rect();
                    n.getBoundsInScreen(r);
                    if (r.width() > 0 && r.height() > 0 && tap(r.centerX(), r.centerY())) return true;
                }
            }
        }
        // 2. ContentDescription & text labels
        for (String desc : new String[]{"Send", "भेजें", "Send message", "Bhejo"}) {
            if (tapDescription(desc)) return true;
        }
        for (String label : new String[]{"Send", "भेजें", "Bhejo"}) {
            if (tapText(label)) return true;
        }
        // 3. Bottom-right clickable ImageButton / ImageView next to the active EditText (coordinate tap fallback)
        AccessibilityNodeInfo edit = findLowestEditable(root, new AccessibilityNodeInfo[1], new int[]{-1}, 0);
        if (edit != null) {
            Rect er = new Rect();
            edit.getBoundsInScreen(er);
            int w = getResources().getDisplayMetrics().widthPixels;
            AccessibilityNodeInfo[] best = new AccessibilityNodeInfo[1];
            Rect[] bestBounds = new Rect[1];
            findComposerRightButton(root, er, w, best, new int[]{-1}, bestBounds, 0);
            if (best[0] != null) {
                if (clickSelfOrParent(best[0])) return true;
                if (bestBounds[0] != null && tap(bestBounds[0].centerX(), bestBounds[0].centerY())) return true;
            }
            // Final coordinate fallback directly to the right of the active composer box
            int tapX = Math.min(w - 48, er.right + Math.max(48, (w - er.right) / 2));
            int tapY = er.centerY();
            if (tapX > er.right && tap(tapX, tapY)) return true;
        }
        return clickByIdSuffix(root, "send", 0) || clickByIdSuffix(root, "send_btn", 0);
    }

    /** Click Instagram's DM Send button by view id, label, or content description. */
    public boolean clickInstagramSendButton() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        for (String id : new String[]{
                "com.instagram.android:id/row_thread_composer_button_send",
                "com.instagram.android:id/direct_thread_composer_send_button",
                "com.instagram.android:id/send_button"
        }) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
            if (nodes != null) {
                for (AccessibilityNodeInfo n : nodes) {
                    if (clickSelfOrParent(n)) return true;
                }
            }
        }
        for (String label : new String[]{"Send", "भेजें", "Bhejo"}) {
            if (tapText(label)) return true;
        }
        return clickByIdSuffix(root, "row_thread_composer_button_send", 0)
                || clickByIdSuffix(root, "send", 0);
    }

    /** Click a clickable node matching a contentDescription substring (case-insensitive). */
    public boolean tapDescription(String query) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || query == null || query.trim().isEmpty()) return false;
        return clickByDesc(root, query.toLowerCase(), 0);
    }

    private boolean clickByDesc(AccessibilityNodeInfo n, String lowQuery, int depth) {
        if (n == null || depth > 40) return false;
        CharSequence desc = n.getContentDescription();
        if (desc != null && desc.toString().toLowerCase().contains(lowQuery)) {
            if (clickSelfOrParent(n)) return true;
            Rect r = new Rect();
            n.getBoundsInScreen(r);
            return tap(r.centerX(), r.centerY());
        }
        for (int i = 0; i < n.getChildCount(); i++) {
            if (clickByDesc(n.getChild(i), lowQuery, depth + 1)) return true;
        }
        return false;
    }

    private boolean clickByIdSuffix(AccessibilityNodeInfo n, String suffix, int depth) {
        if (n == null || depth > 40) return false;
        String id = n.getViewIdResourceName();
        if (id != null && id.endsWith(":id/" + suffix) && clickSelfOrParent(n)) return true;
        for (int i = 0; i < n.getChildCount(); i++) {
            if (clickByIdSuffix(n.getChild(i), suffix, depth + 1)) return true;
        }
        return false;
    }

    // ============================================================================
    // Pro Mode: screen & app verification + sequential live step queue
    // ============================================================================

    private static String normName(String s) {
        if (s == null) return "";
        return s.toLowerCase()
                .replaceAll("[^\\p{L}\\p{N}]+", " ")
                .replaceAll("\\s+", " ")
                .trim();
    }

    private static boolean isWhatsAppPkg(String pkg) {
        if (pkg == null) return false;
        for (String p : WHATSAPP_PKGS) {
            if (p.equals(pkg)) return true;
        }
        return false;
    }

    public boolean isWhatsAppActive() {
        return isWhatsAppPkg(activePackage());
    }

    private void emitProStatus(String status, int step, int total, boolean done, boolean ok, String message) {
        proStatus = status == null ? "" : status;
        ProStatusListener l = proStatusListener;
        if (l != null) {
            try {
                l.onProStatus(proStatus, step, total, done, ok, message == null ? "" : message);
            } catch (Exception ignored) {
            }
        }
    }

    /** Verify WhatsApp is the active app; if not, launch it, wait ~500ms+ and re-verify. */
    public boolean ensureWhatsAppActive() {
        if (isWhatsAppActive()) return true;
        String pkg = null;
        PackageManager pm = getPackageManager();
        for (String p : WHATSAPP_PKGS) {
            try {
                if (pm.getLaunchIntentForPackage(p) != null) {
                    pkg = p;
                    break;
                }
            } catch (Exception ignored) {
            }
        }
        if (pkg == null) pkg = WHATSAPP_PKGS[0];
        try {
            Intent launch = pm.getLaunchIntentForPackage(pkg);
            if (launch == null) return false;
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
            startActivity(launch);
        } catch (Exception e) {
            return false;
        }
        long deadline = SystemClock.uptimeMillis() + 3600L;
        while (SystemClock.uptimeMillis() < deadline && !proCancelled) {
            if (isWhatsAppActive()) {
                SystemClock.sleep(560L);
                return isWhatsAppActive();
            }
            SystemClock.sleep(250L);
        }
        return isWhatsAppActive();
    }

    private static boolean isGenericHeaderLabel(String low) {
        if (low.isEmpty()) return true;
        if (low.matches("^\\d{1,2}[:.]\\d{2}.*$")) return true;
        return low.equals("whatsapp") || low.equals("chats") || low.equals("chat") || low.equals("calls")
                || low.equals("updates") || low.equals("communities") || low.equals("settings")
                || low.equals("search") || low.equals("ask meta ai or search") || low.equals("new chat")
                || low.equals("meta ai") || low.equals("you") || low.equals("back") || low.equals("menu")
                || low.equals("more options") || low.equals("camera") || low.equals("video call")
                || low.equals("voice call") || low.equals("call") || low.equals("attach")
                || low.equals("emoji") || low.equals("profile photo") || low.equals("status");
    }

    private static boolean headerMatchesContact(String header, String contact) {
        String h = normName(header);
        String c = normName(contact);
        if (h.isEmpty() || c.isEmpty()) return false;
        if (h.equals(c) || h.contains(c) || c.contains(h)) return true;
        String[] tokens = c.split(" ");
        int hit = 0;
        int counted = 0;
        for (String t : tokens) {
            if (t.length() < 2) continue;
            counted++;
            if (h.contains(t)) hit++;
        }
        return counted > 0 && hit == counted;
    }

    /** Visible title in WhatsApp's top app bar (chat contact name or screen title). */
    public String whatsAppHeaderTitle() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return "";
        for (String base : new String[]{"com.whatsapp:id/", "com.whatsapp.w4b:id/"}) {
            for (String suffix : new String[]{"conversation_contact_name", "conversation_title", "title"}) {
                try {
                    List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(base + suffix);
                    if (nodes != null) {
                        for (AccessibilityNodeInfo n : nodes) {
                            if (n == null) continue;
                            String t = n.getText() == null ? "" : n.getText().toString().trim();
                            if (t.isEmpty() && n.getContentDescription() != null) {
                                t = n.getContentDescription().toString().trim();
                            }
                            if (!t.isEmpty() && !isGenericHeaderLabel(t.toLowerCase())) return t;
                        }
                    }
                } catch (Exception ignored) {
                }
            }
        }
        int h = getResources().getDisplayMetrics().heightPixels;
        ScoredNode best = new ScoredNode();
        scoreHeaderTitle(root, h, best, 0);
        if (best.node != null) {
            String t = best.node.getText() == null ? "" : best.node.getText().toString().trim();
            if (t.isEmpty() && best.node.getContentDescription() != null) {
                t = best.node.getContentDescription().toString().trim();
            }
            return t;
        }
        return "";
    }

    private void scoreHeaderTitle(AccessibilityNodeInfo n, int screenH, ScoredNode best, int depth) {
        if (n == null || depth > 40) return;
        try {
            if (!n.isEditable()) {
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                boolean inTopBand = r.width() > 0 && r.height() > 0
                        && r.top >= 30 && r.centerY() > screenH * 0.035 && r.centerY() < screenH * 0.20;
                if (inTopBand) {
                    String txt = n.getText() == null ? "" : n.getText().toString().trim();
                    String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim();
                    String label = !txt.isEmpty() ? txt : desc;
                    if (!label.isEmpty() && label.length() <= 60) {
                        String low = label.toLowerCase();
                        if (!isGenericHeaderLabel(low)) {
                            String idLow = n.getViewIdResourceName() == null ? "" : n.getViewIdResourceName().toLowerCase();
                            int score = 1;
                            if (idLow.contains("conversation") || idLow.contains("contact")
                                    || idLow.contains("title") || idLow.contains("name")) score += 6;
                            if (n.isClickable() || hasClickableParent(n)) score += 2;
                            if (txt.isEmpty()) score -= 1;
                            if (score > best.score) {
                                best.score = score;
                                best.node = n;
                                best.bounds = r;
                            }
                        }
                    }
                }
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                scoreHeaderTitle(n.getChild(i), screenH, best, depth + 1);
            }
        } catch (Exception ignored) {
        }
    }

    /** True when inside a WhatsApp chat with this contact's top header visible. */
    public boolean isInChatWith(String contact) {
        if (!isWhatsAppChatOpen()) return false;
        if (contact == null || contact.trim().isEmpty()) return true;
        return headerMatchesContact(whatsAppHeaderTitle(), contact);
    }

    /** Poll until the opened chat's top header matches the contact (or timeout / cancel). */
    private boolean waitForChatWith(String contact, long timeoutMs) {
        long deadline = System.currentTimeMillis() + Math.max(400L, timeoutMs);
        do {
            if (isInChatWith(contact)) return true;
            if (proCancelled) return false;
            // Wrong chat opened: go back to the list immediately instead of waiting it out.
            if (isWhatsAppChatOpen() && !headerMatchesContact(whatsAppHeaderTitle(), contact)) {
                pressAction(GLOBAL_ACTION_BACK);
                SystemClock.sleep(500L);
                return false;
            }
            SystemClock.sleep(220L);
        } while (System.currentTimeMillis() < deadline);
        return isInChatWith(contact);
    }

    private boolean isWhatsAppChatListVisible() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        if (isWhatsAppChatOpen()) return false;
        for (String id : new String[]{
                "com.whatsapp:id/menuitem_search", "com.whatsapp.w4b:id/menuitem_search",
                "com.whatsapp:id/my_search_bar", "com.whatsapp.w4b:id/my_search_bar"
        }) {
            try {
                List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
                if (nodes != null && !nodes.isEmpty()) return true;
            } catch (Exception ignored) {
            }
        }
        return findSearchControl(root) != null;
    }

    /** Return to WhatsApp's Chats list from a chat/other screen, bounded to at most 3 backs. */
    public boolean ensureWhatsAppChatList() {
        if (!ensureWhatsAppActive()) return false;
        for (int i = 0; i < 3; i++) {
            if (proCancelled) return false;
            if (isWhatsAppChatOpen()) {
                pressAction(GLOBAL_ACTION_BACK);
                SystemClock.sleep(520L);
                continue;
            }
            if (isWhatsAppChatListVisible()) return true;
            // Not in a chat and not on the list (e.g. contact info / settings): go back once.
            pressAction(GLOBAL_ACTION_BACK);
            SystemClock.sleep(520L);
            if (!isWhatsAppActive()) return ensureWhatsAppActive();
        }
        SystemClock.sleep(320L);
        return isWhatsAppActive() && (!isWhatsAppChatOpen() || isWhatsAppChatListVisible());
    }

    private AccessibilityNodeInfo findSearchBoxStrict(AccessibilityNodeInfo root) {
        if (root == null) return null;
        for (String id : new String[]{
                "com.whatsapp:id/search_src_text", "com.whatsapp.w4b:id/search_src_text",
                "com.whatsapp:id/search_field", "com.whatsapp:id/search_input",
                "com.whatsapp:id/search_bar_edit_text", "android:id/search_src_text"
        }) {
            try {
                List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
                if (nodes != null) {
                    for (AccessibilityNodeInfo n : nodes) {
                        if (n != null && isEditableNode(n) && !PortalSafetyGuard.isSensitiveNode(n)) return n;
                    }
                }
            } catch (Exception ignored) {
            }
        }
        int h = getResources().getDisplayMetrics().heightPixels;
        AccessibilityNodeInfo best = null;
        int bestScore = 0;
        List<AccessibilityNodeInfo> stack = new ArrayList<>();
        stack.add(root);
        int guard = 0;
        while (!stack.isEmpty() && guard++ < 800) {
            AccessibilityNodeInfo cur = stack.remove(stack.size() - 1);
            if (cur == null) continue;
            for (int i = 0; i < cur.getChildCount(); i++) {
                try {
                    stack.add(cur.getChild(i));
                } catch (Exception ignored) {
                }
            }
            if (!isEditableNode(cur) || PortalSafetyGuard.isSensitiveNode(cur)) continue;
            String idLow = cur.getViewIdResourceName() == null ? "" : cur.getViewIdResourceName().toLowerCase();
            if (idLow.endsWith(":id/entry")) continue; // WhatsApp message composer
            String hint = cur.getHintText() == null ? "" : cur.getHintText().toString().toLowerCase();
            String desc = cur.getContentDescription() == null ? "" : cur.getContentDescription().toString().toLowerCase();
            Rect r = new Rect();
            try {
                cur.getBoundsInScreen(r);
            } catch (Exception ignored) {
            }
            if (r.width() <= 0 || r.height() <= 0) continue;
            boolean searchWords = idLow.contains("search") || hint.contains("search") || desc.contains("search");
            boolean topArea = r.centerY() < h * 0.34;
            int score = 0;
            if (searchWords) score += 10;
            if (topArea) score += 4;
            if (r.centerY() > h * 0.45) score -= 10;
            if (score > bestScore) {
                bestScore = score;
                best = cur;
            }
        }
        return best;
    }

    /** Type into the SEARCH bar only (never the chat message box). Taps the search icon first if needed. */
    public boolean focusAndTypeSearchBox(String text) {
        if (text == null || text.trim().isEmpty()) return false;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        AccessibilityNodeInfo box = findSearchBoxStrict(root);
        if (box == null) {
            if (!tapSearchBar()) return false;
            SystemClock.sleep(640L);
            root = getRootInActiveWindow();
            box = findSearchBoxStrict(root);
            if (box == null) {
                SystemClock.sleep(260L);
                root = getRootInActiveWindow();
                box = findSearchBoxStrict(root);
            }
        }
        PreCheckResult check = verifyInputTarget(box, "type_search",
                box == null || box.getViewIdResourceName() == null ? "search_box" : box.getViewIdResourceName());
        if (check.status != PreCheckStatus.PASS) return false;
        glideCursorToNode(box);
        pulseCursor();
        box.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        box.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle clearArgs = new Bundle();
        clearArgs.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "");
        box.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, clearArgs);
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        boolean ok = box.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
        if (!ok) {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("Ultron", text));
                    ok = box.performAction(AccessibilityNodeInfo.ACTION_PASTE);
                    scheduleClipboardClear(cm);
                }
            } catch (Exception ignored) {
            }
        }
        if (!ok) {
            recordNativeIncident("type_search", "search_box", "Failed to populate search bar.", "exec_error", "resource_id");
            return false;
        }
        SystemClock.sleep(160L);
        AccessibilityNodeInfo root2 = getRootInActiveWindow();
        AccessibilityNodeInfo box2 = findSearchBoxStrict(root2);
        if (box2 == null) {
            clearNativeIncident();
            return true;
        }
        CharSequence now = box2.getText();
        String nowStr = now == null ? "" : now.toString().trim();
        boolean verified = nowStr.isEmpty() || textsMatch(nowStr, text);
        if (verified) clearNativeIncident();
        else recordNativeIncident("type_search", "search_box", "Search box text did not verify after typing.", "verify_failed", "resource_id");
        return verified;
    }

    private void scoreClickNode(AccessibilityNodeInfo n, String lowQuery, ScoredNode best, int depth) {
        if (n == null || depth > 40) return;
        try {
            if (!n.isEditable() && n.isVisibleToUser() && n.isEnabled()) {
                int screenH = getResources().getDisplayMetrics().heightPixels;
                int screenW = getResources().getDisplayMetrics().widthPixels;
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                boolean onScreen = r.width() > 0 && r.height() > 0
                        && r.bottom > 0 && r.top < screenH
                        && r.right > 0 && r.left < screenW;
                if (onScreen && !isHeaderOrSearchNode(n, r)) {
                    String txt = n.getText() == null ? "" : n.getText().toString().trim();
                    String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim();
                    String label = !txt.isEmpty() ? txt : desc;
                    String low = label.toLowerCase();
                    String compactLabel = compactNorm(label);
                    String compactQuery = compactNorm(lowQuery);
                    if (!label.isEmpty() && lowQuery != null && !lowQuery.isEmpty()) {
                        int score = 0;
                        if (low.equals(lowQuery) || (!compactQuery.isEmpty() && compactLabel.equals(compactQuery))) score = 100;
                        else if (low.startsWith(lowQuery) || (!compactQuery.isEmpty() && compactLabel.startsWith(compactQuery))) score = 84;
                        else if (low.contains(lowQuery) || (compactQuery.length() >= 3 && compactLabel.contains(compactQuery))) score = 68;
                        else if (lowQuery.length() >= 4 && low.contains(lowQuery.split(" ")[0])) score = 34;
                        if (score > 0) {
                            // Prefer compact labels (avoid tapping a whole paragraph containing the word).
                            if (low.length() > lowQuery.length() + 36) score -= 25;
                            String idLow = n.getViewIdResourceName() == null ? "" : n.getViewIdResourceName().toLowerCase();
                            if (isContactRowId(idLow)) score += 16;
                            if (n.isClickable() || hasClickableParent(n)) score += 8;
                            if (score > best.score) {
                                best.score = score;
                                best.node = n;
                                best.bounds = r;
                            }
                        }
                    }
                }
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                scoreClickNode(n.getChild(i), lowQuery, best, depth + 1);
            }
        } catch (Exception ignored) {
        }
    }

    /** Click a visible node whose text/contentDescription matches (case-insensitive, partial). */
    public boolean clickVisibleMatch(String query) {
        if (query == null || query.trim().isEmpty()) return false;
        String lowQuery = query.trim().toLowerCase();
        // Contact rows get the proven Order-Bot selector first.
        if (tapBestContactRow(query)) return true;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        ScoredNode best = new ScoredNode();
        scoreClickNode(root, lowQuery, best, 0);
        if (best.node == null) return false;
        if (clickSelfOrParent(best.node)) return true;
        if (best.bounds != null && best.bounds.width() > 0 && best.bounds.height() > 0) {
            return tap(best.bounds.centerX(), best.bounds.centerY());
        }
        return false;
    }

    /** Search a contact inside WhatsApp's search bar, tap the result, and verify the chat header. */
    private boolean searchAndOpenContact(String contact) {
        if (contact == null || contact.trim().isEmpty()) return false;
        if (!ensureWhatsAppChatList()) return false;
        if (!tapSearchBar()) {
            SystemClock.sleep(450L);
            if (!tapSearchBar()) return false;
        }
        SystemClock.sleep(640L);
        if (!focusAndTypeSearchBox(contact)) {
            if (!tapSearchBar()) return false;
            SystemClock.sleep(600L);
            if (!focusAndTypeSearchBox(contact)) return false;
        }
        long deadline = System.currentTimeMillis() + 3600L;
        while (System.currentTimeMillis() < deadline && !proCancelled) {
            SystemClock.sleep(420L);
            if (tapBestContactRow(contact)) {
                return waitForChatWith(contact, 2800L);
            }
        }
        return false;
    }

    /** Open a WhatsApp chat for contact with clean search + header verification (up to 3 attempts). */
    public boolean openChatWithVerification(String contact) {
        if (contact == null || contact.trim().isEmpty()) return isWhatsAppChatOpen();
        if (!ensureWhatsAppActive()) return false;
        for (int attempt = 0; attempt < PRO_MAX_ATTEMPTS; attempt++) {
            if (proCancelled) return false;
            if (isInChatWith(contact)) return true;
            if (searchAndOpenContact(contact)) return true;
            if (!isWhatsAppActive()) ensureWhatsAppActive();
        }
        return isInChatWith(contact);
    }

    private boolean proFindAndClick(String text, boolean whatsapp, String contact, int attempt) {
        if (text == null || text.trim().isEmpty()) return false;
        boolean contactTarget = whatsapp && contact != null && !contact.trim().isEmpty()
                && headerMatchesContact(contact, text);
        if (whatsapp) {
            if (!ensureWhatsAppActive()) return false;
            if (contactTarget && isWhatsAppChatOpen()) {
                if (isInChatWith(text)) return true;
                // Wrong chat is open: go Back to the Chats list, re-read root, then find target.
                pressAction(GLOBAL_ACTION_BACK);
                SystemClock.sleep(540L);
            }
        }
        if (clickVisibleMatch(text)) {
            if (contactTarget) {
                if (waitForChatWith(text, 2400L)) return true;
            } else {
                return true;
            }
        }
        if (contactTarget && attempt >= PRO_MAX_ATTEMPTS) {
            return searchAndOpenContact(text);
        }
        if (attempt < PRO_MAX_ATTEMPTS) {
            boolean scrolled = scroll("forward");
            SystemClock.sleep(520L);
            if (scrolled && clickVisibleMatch(text)) {
                if (contactTarget) {
                    return waitForChatWith(text, 2400L);
                }
                return true;
            }
        }
        return false;
    }

    private boolean proTypeInBox(String text, String box, boolean whatsapp, String contact) {
        if (text == null || text.trim().isEmpty()) return false;
        boolean searchBox = box != null && box.toLowerCase().contains("search");
        if (searchBox) {
            if (whatsapp) {
                if (!ensureWhatsAppActive()) return false;
                if (isWhatsAppChatOpen()) {
                    pressAction(GLOBAL_ACTION_BACK);
                    SystemClock.sleep(520L);
                }
            }
            return focusAndTypeSearchBox(text);
        }
        // Message box: never fall back to a search bar or a different chat.
        if (whatsapp) {
            if (!ensureWhatsAppActive()) return false;
            // Ensure we are in the correct contact's chat before typing.
            // This is critical: avoid typing into the message box on the Chats list.
            if (!ensureContactChat(contact)) return false;
            if (!isWhatsAppChatOpen()) return false;
            // Double-check we are in the correct contact's chat.
            if (contact != null && !contact.trim().isEmpty() && !isInChatWith(contact)) {
                // Should not reach here ensureContactChat already handled it,
                // but just in case, try openChatWithVerification as fallback.
                if (!openChatWithVerification(contact)) return false;
            }
        }
        boolean typed = focusAndTypeMessageBox(text);
        if (!typed) return false;
        SystemClock.sleep(160L);
        String now = getComposerText();
        return !now.isEmpty() && textsMatch(now, text);
    }

    /** Ensure we are inside the correct contact's WhatsApp chat.
     *  1. Verify WhatsApp is active.
     *  2. Check if we are already in the contact's chat via header title match.
     *  3. If not, find the contact on the visible screen and click it.
     *  4. Wait ~600ms and verify the chat screen is now showing (header title matches).
     *  5. Return true only when successfully in the correct chat.
     */
    private boolean ensureContactChat(String contact) {
        if (!ensureWhatsAppActive()) return false;
        // Already in the correct chat?
        if (isInChatWith(contact)) return true;
        // Not in a chat at all: go to Chats list and search for the contact
        if (!isWhatsAppChatOpen()) {
            if (!ensureWhatsAppChatList()) return false;
        }
        // Search for the contact name on the visible screen (case-insensitive partial match)
        String contactLower = contact.trim().toLowerCase();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        // Try tapping the contact row first (order-bot selector)
        if (tapBestContactRow(contact)) {
            long chatDeadline = System.currentTimeMillis() + 3000L;
            while (System.currentTimeMillis() < chatDeadline) {
                if (isInChatWith(contact)) return true;
                if (proCancelled) return false;
                // Wrong chat opened: go back to list and retry
                if (isWhatsAppChatOpen() && !headerMatchesContact(whatsAppHeaderTitle(), contact)) {
                    pressAction(GLOBAL_ACTION_BACK);
                    SystemClock.sleep(500L);
                    // Re-search from Chats list
                    if (!ensureWhatsAppChatList()) return false;
                    if (!tapBestContactRow(contact)) {
                        // Fall back to coordinate tap at screen center-down area
                        int h = getResources().getDisplayMetrics().heightPixels;
                        int w = getResources().getDisplayMetrics().widthPixels;
                        int x = w / 2;
                        int y = Math.round(h * 0.60f);
                        return tap(x, y); // coordinate tap to reveal chats/scroll
                    }
                    SystemClock.sleep(500L);
                } else {
                    SystemClock.sleep(400L);
                }
            }
            return isInChatWith(contact);
        }
        // We are in a WhatsApp chat but NOT the correct one: find and click the correct contact
        if (clickVisibleMatch(contact)) {
            long chatDeadline = System.currentTimeMillis() + 3000L;
            while (System.currentTimeMillis() < chatDeadline) {
                if (isInChatWith(contact)) return true;
                if (proCancelled) return false;
                // Wrong chat opened: go back to list and retry
                if (isWhatsAppChatOpen() && !headerMatchesContact(whatsAppHeaderTitle(), contact)) {
                    pressAction(GLOBAL_ACTION_BACK);
                    SystemClock.sleep(500L);
                    if (!ensureWhatsAppChatList()) return false;
                    if (!clickVisibleMatch(contact)) {
                        if (!tapBestContactRow(contact)) return false;
                    }
                    SystemClock.sleep(500L);
                } else {
                    SystemClock.sleep(400L);
                }
            }
            return isInChatWith(contact);
        }
        // Fallback: try coordinate tap at bottom area where contacts might be
        return false;
    }

    /** Click Send, then verify BOTH that the click fired AND the message box cleared. */
    public boolean clickSendAndVerify() {
        if (!isWhatsAppActive()) return false;
        if (!isWhatsAppChatOpen()) return false;
        String before = getComposerText();
        if (before.isEmpty()) {
            SystemClock.sleep(160L);
            before = getComposerText();
        }
        if (before.isEmpty()) return false; // nothing verified in composer -> never claim sent
        for (int attempt = 0; attempt < PRO_MAX_ATTEMPTS; attempt++) {
            if (proCancelled) return false;
            boolean clicked = clickSendButton();
            if (!clicked) {
                SystemClock.sleep(320L);
                continue;
            }
            SystemClock.sleep(attempt == 0 ? 460L : 380L);
            String after = getComposerText();
            if (after.isEmpty()) return true; // verified: composer cleared
        }
        return false;
    }

    private boolean proClickSend(boolean whatsapp, String contact) {
        if (whatsapp) {
            if (!ensureWhatsAppActive()) return false;
            if (!isWhatsAppChatOpen()) return false;
            if (contact != null && !contact.trim().isEmpty() && !isInChatWith(contact)) {
                // Never send in the wrong chat.
                return false;
            }
        }
        return clickSendAndVerify();
    }

    private String screenSignature() {
        String pkg = activePackage();
        String text = screenText();
        return (pkg == null ? "" : pkg) + "|" + (text == null ? 0 : text.hashCode()) + ":" + (text == null ? 0 : text.length());
    }

    private static String proStepStatus(int index, int total, String action, String text, String box, String contact) {
        String prefix = "Step " + index + "/" + total + ": ";
        String who = contact == null ? "" : contact.trim();
        if ("BACK".equals(action)) return prefix + "Back...";
        if ("HOME".equals(action)) return prefix + "Home...";
        if ("SCROLL_DOWN".equals(action)) {
            return prefix + "Scrolling" + (who.isEmpty() ? "" : " for " + who) + "...";
        }
        if ("SCROLL_UP".equals(action)) {
            return prefix + "Scrolling up" + (who.isEmpty() ? "" : " for " + who) + "...";
        }
        if ("OPEN_WHATSAPP".equals(action)) return prefix + "Opening WhatsApp...";
        if ("FIND_AND_CLICK".equals(action)) return prefix + "Looking for " + (text == null ? "" : text.trim()) + "...";
        if ("TYPE_IN_BOX".equals(action)) {
            boolean search = box != null && box.toLowerCase().contains("search");
            return prefix + (search ? "Typing in search bar..." : "Typing message...");
        }
        if ("CLICK_SEND".equals(action)) return prefix + "Sending...";
        return prefix + "Working...";
    }

    private static String proStepFailure(String action, String text, String box, String contact) {
        if ("FIND_AND_CLICK".equals(action)) {
            String target = text == null ? "" : text.trim();
            if (target.isEmpty()) target = contact == null ? "Target" : contact.trim();
            return target + " nahi mila, kripya manually check karein.";
        }
        if ("TYPE_IN_BOX".equals(action)) {
            if (box != null && box.toLowerCase().contains("search")) {
                return "Search bar nahi mila, kripya manually check karein.";
            }
            return "Message box nahi mila, kripya manually check karein.";
        }
        if ("CLICK_SEND".equals(action)) {
            return "Send nahi hua — message box clear nahi hua, kripya manually check karein.";
        }
        if ("OPEN_WHATSAPP".equals(action)) {
            return "WhatsApp open nahi ho paya, kripya manually check karein.";
        }
        if ("BACK".equals(action)) return "Back action nahi hua.";
        if ("SCROLL_DOWN".equals(action) || "SCROLL_UP".equals(action)) return "Screen scroll nahi hua.";
        return "Live action poora nahi hua.";
    }

    private boolean executeProStep(String action, String text, String box, boolean whatsapp,
                                   String contact, int attempt, int index, int total) {
        switch (action) {
            case "BACK":
                return pressAction(GLOBAL_ACTION_BACK);
            case "HOME":
                return pressAction(GLOBAL_ACTION_HOME);
            case "SCROLL_DOWN":
                return scroll("forward");
            case "SCROLL_UP":
                return scroll("back");
            case "OPEN_WHATSAPP":
                return ensureWhatsAppActive();
            case "FIND_AND_CLICK":
                return proFindAndClick(text, whatsapp, contact, attempt);
            case "TYPE_IN_BOX":
                return proTypeInBox(text, box, whatsapp, contact);
            case "CLICK_SEND":
                return proClickSend(whatsapp, contact);
            default:
                return false;
        }
    }

    /**
     * Sequential live action queue: ONE step at a time -> settle 400-700ms ->
     * re-read rootInActiveWindow / verify -> next step. Max 3 attempts per step.
     * Returns {ok, cancelled, message, stepsRun, total, lastAction}.
     */
    public JSONObject runStepQueue(JSONArray steps, String appHint, String contact) {
        JSONObject out = new JSONObject();
        int total = steps == null ? 0 : steps.length();
        if (steps == null || total == 0) {
            try {
                out.put("ok", false);
                out.put("cancelled", false);
                out.put("message", "Koi live step nahi mila.");
                out.put("stepsRun", 0);
                out.put("total", 0);
            } catch (Exception ignored) {
            }
            return out;
        }
        proCancelled = false;
        proRunning = true;
        String contactName = contact == null ? "" : contact.trim();
        String hint = appHint == null ? "" : appHint.trim().toLowerCase();
        boolean whatsapp = hint.contains("whatsapp");
        if (!whatsapp) {
            for (int i = 0; i < total; i++) {
                JSONObject s = steps.optJSONObject(i);
                if (s == null) continue;
                String a = s.optString("action", "").toUpperCase();
                if ("CLICK_SEND".equals(a) || "OPEN_WHATSAPP".equals(a)) {
                    whatsapp = true;
                    break;
                }
            }
        }
        int completed = 0;
        String failMessage = "";
        boolean cancelled = false;
        boolean didSend = false;
        String lastAction = "";
        String firstAction = "";
        JSONArray verification = new JSONArray();
        JSONObject firstStep = steps.optJSONObject(0);
        if (firstStep != null) firstAction = firstStep.optString("action", "").toUpperCase();
        try {
            // Pre-launch WhatsApp before app-specific steps, but never before a leading BACK:
            // launching then immediately pressing Back would just exit WhatsApp again.
            // Every WhatsApp-specific step still re-verifies the live package + header itself.
            if (whatsapp && !"BACK".equals(firstAction)) {
                emitProStatus("Checking WhatsApp...", 0, total, false, false, "");
                if (!ensureWhatsAppActive()) {
                    failMessage = "WhatsApp open nahi ho paya, kripya manually check karein.";
                    recordNativeIncident("open_whatsapp", "WhatsApp", failMessage, "verify_failed", "action");
                }
            }
            if (failMessage.isEmpty()) {
                for (int i = 0; i < total; i++) {
                    if (proCancelled) {
                        cancelled = true;
                        failMessage = "Live action cancel kar diya.";
                        break;
                    }
                    JSONObject st = steps.optJSONObject(i);
                    String action = st == null ? "" : st.optString("action", "").toUpperCase();
                    String text = st == null ? "" : st.optString("text", st.optString("value", ""));
                    String box = st == null ? "" : st.optString("box", st.optString("mode", ""));
                    if ("TYPE_IN_BOX".equals(action) && box.isEmpty()) {
                        box = (text != null && text.toLowerCase().contains("search")) ? "search" : "message";
                    }
                    lastAction = action;
                    String status = proStepStatus(i + 1, total, action, text, box, contactName);
                    emitProStatus(status, i + 1, total, false, false, "");
                    int maxAttempts = "CLICK_SEND".equals(action) ? 1 : PRO_MAX_ATTEMPTS;
                    boolean ok = false;
                    String usedStrategy = "resource_id";
                    String evidence = "";
                    for (int attempt = 1; attempt <= maxAttempts; attempt++) {
                        if (proCancelled) {
                            cancelled = true;
                            break;
                        }
                        usedStrategy = attempt == 1 ? "resource_id" : (attempt == 2 ? "text_desc" : "coordinate");
                        String beforeSig = screenSignature();
                        ok = executeProStep(action, text, box, whatsapp, contactName, attempt, i + 1, total);
                        // Incident-driven locator fallback: if primary selector failed on FIND_AND_CLICK,
                        // retry with text/content-desc then cached coordinate fallback instead of repeating blindly.
                        if (!ok && "FIND_AND_CLICK".equals(action) && !proCancelled) {
                            if (attempt == 2) {
                                ok = tapDescription(text) || tapTextExact(text);
                            } else if (attempt >= 3) {
                                Rect cached = recallBounds(activePackage(), text);
                                if (cached != null && cached.width() > 0 && cached.height() > 0) {
                                    ok = tap(cached.centerX(), cached.centerY());
                                }
                            }
                        }
                        if (ok) {
                            // Wait 400-700ms and re-read rootInActiveWindow before the next step.
                            SystemClock.sleep(PRO_SETTLE_MS + (attempt * 45L));
                            AccessibilityNodeInfo afterRoot = getRootInActiveWindow();
                            if (afterRoot == null && !"CLICK_SEND".equals(action)) {
                                ok = false;
                                evidence = "Window root unavailable after action";
                            }
                            String afterSig = screenSignature();
                            boolean verifyChange = "BACK".equals(action) || "SCROLL_DOWN".equals(action)
                                    || "SCROLL_UP".equals(action);
                            if (verifyChange && beforeSig.equals(afterSig) && attempt < maxAttempts) {
                                ok = false; // step did not change the screen: retry, never loop forever
                                evidence = "Screen signature unchanged";
                            } else if ("CLICK_SEND".equals(action)) {
                                ok = getComposerText().isEmpty();
                                evidence = ok ? "Composer cleared after send" : "Composer still populated after send";
                            } else if ("OPEN_WHATSAPP".equals(action)) {
                                ok = isWhatsAppActive();
                                evidence = ok ? "WhatsApp foreground verified" : "WhatsApp not active";
                            } else if ("TYPE_IN_BOX".equals(action) && !"search".equalsIgnoreCase(box)) {
                                String composer = getComposerText();
                                ok = !composer.isEmpty() && textsMatch(composer, text);
                                evidence = ok ? "Composer populated" : "Composer text mismatch";
                            } else if (ok) {
                                evidence = verifyChange ? "Screen signature changed" : "Step verified";
                            }
                        } else {
                            evidence = "Step action returned false via " + usedStrategy;
                            recordNativeIncident("Step " + (i + 1) + "/" + total + ": " + action,
                                    text.isEmpty() ? contactName : text,
                                    proStepFailure(action, text, box, contactName),
                                    "exec_error", usedStrategy);
                            SystemClock.sleep(320L);
                        }
                        if (!ok && attempt < maxAttempts && !proCancelled) {
                            emitProStatus(status + " (retry " + attempt + "/" + (maxAttempts - 1) + ")",
                                    i + 1, total, false, false, "");
                        }
                        if (ok) break;
                    }
                    if (cancelled || proCancelled) {
                        cancelled = true;
                        failMessage = "Live action cancel kar diya.";
                        break;
                    }
                    try {
                        JSONObject v = new JSONObject();
                        v.put("index", i);
                        v.put("action", action);
                        v.put("target", text.isEmpty() ? contactName : text);
                        v.put("postCondition", proStepPostCondition(action, box));
                        v.put("verified", ok);
                        v.put("strategy", usedStrategy);
                        v.put("evidence", evidence);
                        verification.put(v);
                    } catch (Exception ignored) {
                    }
                    if (!ok) {
                        failMessage = proStepFailure(action, text, box, contactName);
                        recordNativeIncident("Step " + (i + 1) + "/" + total + ": " + action,
                                text.isEmpty() ? contactName : text,
                                failMessage, "verify_failed", usedStrategy);
                        break;
                    }
                    clearNativeIncident();
                    completed = i + 1;
                    if ("CLICK_SEND".equals(action)) didSend = true;
                }
            }
        } catch (Exception e) {
            failMessage = "Live action error: " + (e.getMessage() == null ? "unknown" : e.getMessage());
            recordNativeIncident("pro_queue", lastAction, failMessage, "exec_error", "action");
        } finally {
            proRunning = false;
            proCancelled = false;
        }
        boolean success = failMessage.isEmpty() && completed >= total;
        String message;
        if (cancelled) message = "Live action cancel kar diya.";
        else if (!success) message = failMessage.isEmpty() ? "Live action poora nahi hua." : failMessage;
        else message = didSend ? "Bhej diya." : "Kaam ho gaya.";
        try {
            out.put("ok", success);
            out.put("cancelled", cancelled);
            out.put("message", message);
            out.put("stepsRun", completed);
            out.put("total", total);
            out.put("lastAction", lastAction);
            out.put("sent", didSend && success);
            out.put("verification", verification);
            if (!success && !cancelled) {
                JSONObject inc = getLastIncident();
                if (inc != null) out.put("incident", inc);
            }
        } catch (Exception ignored) {
        }
        emitProStatus(message, completed, total, true, success, message);
        return out;
    }

    private static String proStepPostCondition(String action, String box) {
        if ("OPEN_WHATSAPP".equals(action)) return "Target app (WhatsApp) is active in foreground";
        if ("FIND_AND_CLICK".equals(action)) return "Target selected / chat header matched";
        if ("TYPE_IN_BOX".equals(action)) {
            return (box != null && box.toLowerCase().contains("search"))
                    ? "Search box populated"
                    : "Message composer populated";
        }
        if ("CLICK_SEND".equals(action)) return "Composer cleared after send";
        if ("BACK".equals(action) || "SCROLL_DOWN".equals(action) || "SCROLL_UP".equals(action)) {
            return "Screen state changed";
        }
        return "Action dispatched";
    }

    /** ------------------------------------------------------------
     *  OFFLINE INSTANT COMMAND ROUTER (Android Accessibility Service)
     *  Before sending any voice/text input to the LLM/API, pass it through
     *  handleOfflineCommand(rawText, service). If it returns true, execute
     *  instantly offline (0ms LLM delay) and DO NOT call the backend AI.
     *  ------------------------------------------------------------------*/
    public boolean handleOfflineCommand(String rawText, AccessibilityService service) {
        JSONObject res = handleOfflineCommandDetailed(rawText, service);
        return res != null && res.optBoolean("handled", false);
    }

    /**
     * Collapse immediate user repetitions caused by slow STT endpointers, e.g.:
     * "send karo send karo" -> "send karo", "ok ok ok" -> "ok", "right right" -> "right".
     */
    static String normalizeRepeatedPhrase(String raw) {
        if (raw == null) return "";
        String clean = raw.replaceAll("[.!?।,;:]+", " ").replaceAll("\\s+", " ").trim();
        if (clean.isEmpty()) return "";
        String[] words = clean.split(" ");
        if (words.length < 2) return clean;
        // Collapse repeated 2-word chunks (e.g. "send karo send karo") and 1-word chunks ("ok ok").
        for (int span = 3; span >= 1; span--) {
            if (words.length < span * 2) continue;
            List<String> out = new ArrayList<>();
            int i = 0;
            while (i < words.length) {
                boolean same = true;
                if (i + span * 2 <= words.length) {
                    for (int k = 0; k < span; k++) {
                        if (!words[i + k].equalsIgnoreCase(words[i + span + k])) {
                            same = false;
                            break;
                        }
                    }
                    if (same) {
                        i += span;
                        continue;
                    }
                }
                out.add(words[i]);
                i++;
            }
            words = out.toArray(new String[0]);
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < words.length; i++) {
            if (i > 0) sb.append(' ');
            sb.append(words[i]);
        }
        return sb.toString().trim();
    }

    /**
     * Detailed Offline Instant Command Router: returns { handled, ok, action,
     * reason?, incident? } so callers never say "Ho gaya." when an offline
     * action (e.g. send/ok/swipe/back) failed to dispatch.
     */
    public JSONObject handleOfflineCommandDetailed(String rawText, AccessibilityService service) {
        JSONObject out = new JSONObject();
        try {
            out.put("handled", false);
            if (rawText == null || service == null) return out;
            String deduped = normalizeRepeatedPhrase(rawText);
            String cmd = deduped.toLowerCase(Locale.ROOT).trim();
            if (cmd.isEmpty()) return out;
            // Never hijack multi-step commands, app-open combos, search/type, or reel-creation prompts.
            boolean hasComplexClause = rawText.contains(",") || rawText.contains(";")
                    || cmd.matches(".*\\b(?:aur|and|then|phir|fir|karke|open|kholo|khol|launch|banao|bana|post|upload|script|caption|hook|search|find|dhoondo|dhoondho|dhundho|khojo|likho|type)\\b.*")
                    || cmd.contains("खोलो") || cmd.contains("ओपन") || cmd.contains("ढूंढ") || cmd.contains("खोज")
                    || cmd.split("\\s+").length > 8;
            if (hasComplexClause) return out;

            if (cmd.contains("back") || cmd.contains("baith jao") || cmd.contains("beg jao")
                    || cmd.contains("beck jao") || cmd.contains("bech jao")
                    || cmd.contains("peeche") || cmd.contains("piche") || cmd.contains("wapas")
                    || cmd.contains("बैक") || cmd.contains("बैठ जाओ") || cmd.contains("पीछे") || cmd.contains("वापस")) {
                boolean ok = performFastBack();
                if (ok) clearNativeIncident();
                else recordNativeIncident("offline_back", "BACK", "Android refused BACK action.", "exec_error", "action");
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", "BACK");
                if (!ok) {
                    out.put("reason", "Back action nahi hua.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            if (cmd.contains("home") || cmd.contains("होम")) {
                boolean ok = service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME);
                if (ok) clearNativeIncident();
                else recordNativeIncident("offline_home", "HOME", "Android refused HOME action.", "exec_error", "action");
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", "HOME");
                if (!ok) {
                    out.put("reason", "Home action nahi hua.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            boolean isReel = cmd.matches(".*\\b(?:reel|reels|rell|rells|real|reals|ril|rils|short|shorts)\\b.*")
                    || cmd.contains("रील") || cmd.contains("शॉर्ट");
            boolean wantsUp = cmd.matches(".*\\b(?:up|upar|prev|previous|pichla|pichli)\\b.*")
                    || cmd.contains("ऊपर") || cmd.contains("पिछल");
            boolean wantsScroll = cmd.matches(".*\\b(?:scroll|skrol|scrol|niche|neeche|down|swipe)\\b.*")
                    || cmd.contains("स्क्रॉल") || cmd.contains("नीचे");
            boolean wantsLeft = cmd.matches("^(?:swipe\\s+left|left\\s+swipe|left\\s+scroll|scroll\\s+left|left\\s+side|left\\s+karo|left\\s+jao|left|baaye|baayen|baye|bayen|baya|baayein)(?:\\s+(?:karo|kar\\s*do|kro|jao|chalo|side|taraf|scroll))?$")
                    || cmd.matches("^(?:लेफ्ट|बाएं|बाएँ|बायें)(?:\\s+(?:करो|कर\\s*दो|जाओ|चलो|स्क्रॉल|तरफ))?$");
            boolean wantsRight = cmd.matches("^(?:swipe\\s+right|right\\s+swipe|right\\s+scroll|scroll\\s+right|right\\s+side|right\\s+karo|right\\s+jao|right|daaye|daayen|daye|dayen|daya|daayein)(?:\\s+(?:karo|kar\\s*do|kro|jao|chalo|side|taraf|scroll))?$")
                    || cmd.matches("^(?:राइट|दाएं|दाएँ|दायें)(?:\\s+(?:करो|कर\\s*दो|जाओ|चलो|स्क्रॉल|तरफ))?$");
            if (wantsLeft) {
                // "swipe left" drags right->left (reveals right); plain "left"/"baaye" reveals left.
                String dir = cmd.contains("swipe left") ? "right" : "left";
                boolean ok = performFastSwipe(dir);
                String act = "left".equals(dir) ? "SCROLL_LEFT" : "SCROLL_RIGHT";
                if (ok) clearNativeIncident();
                else recordNativeIncident("offline_left", act, "Left swipe gesture failed.", "exec_error", "coordinate");
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", act);
                if (!ok) {
                    out.put("reason", "Left swipe nahi hua.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            if (wantsRight) {
                String dir = cmd.contains("swipe right") ? "left" : "right";
                boolean ok = performFastSwipe(dir);
                String act = "right".equals(dir) ? "SCROLL_RIGHT" : "SCROLL_LEFT";
                if (ok) clearNativeIncident();
                else recordNativeIncident("offline_right", act, "Right swipe gesture failed.", "exec_error", "coordinate");
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", act);
                if (!ok) {
                    out.put("reason", "Right swipe nahi hua.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            if (isReel) {
                boolean ok = performFastSwipe(wantsUp ? "up" : "down");
                String act = wantsUp ? "REEL_SWIPE_UP" : "REEL_SWIPE_DOWN";
                if (ok) clearNativeIncident();
                else recordNativeIncident("offline_reel", act, "Reel swipe gesture failed.", "exec_error", "coordinate");
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", act);
                if (!ok) {
                    out.put("reason", wantsUp ? "Reel upar scroll nahi hua." : "Reel scroll nahi hua.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            if (wantsUp && !cmd.contains("search")) {
                boolean ok = performFastSwipe("up");
                if (ok) clearNativeIncident();
                else recordNativeIncident("offline_scroll_up", "scroll_up", "Swipe up gesture failed.", "exec_error", "coordinate");
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", "SCROLL_UP");
                if (!ok) {
                    out.put("reason", "Screen upar scroll nahi hua.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            if (wantsScroll && !cmd.contains("search")) {
                boolean ok = performFastSwipe("down");
                if (ok) clearNativeIncident();
                else recordNativeIncident("offline_scroll_down", "scroll_down", "Scroll down gesture failed.", "exec_error", "coordinate");
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", "SCROLL_DOWN");
                if (!ok) {
                    out.put("reason", "Screen scroll nahi hua.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            // Only short pure send commands hit the instant router; full WhatsApp
            // compose/send sentences go to the WhatsApp flow so they can type first.
            String bare = cmd.replaceAll("\\s+", " ").trim();
            if (bare.matches("(?:(?:send|sent|sand|sendo)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|de|do|button|it|now|message|msg|dabao|click|press|please))*|bhej(?:o|\\s*do|\\s*de|\\s*dena)?|सेंड(?:\\s+(?:करो|कर\\s*दो|करदो|बटन|दबाओ|दो|कर))?|सेंट(?:\\s+(?:करो|कर\\s*दो|दो))?|भेजो|भेज\\s+दो|भेज\\s+दे)")) {
                boolean ok = clickWhatsAppSend(service);
                if (ok) {
                    clearNativeIncident();
                } else {
                    recordNativeIncident("offline_send", "send_button",
                            "Send button nahi mila ya click verify nahi hua.", "safety_net", "resource_id");
                }
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", "SEND");
                if (!ok) {
                    out.put("reason", "Send button nahi mila — screen par check karein.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
            // Short OK / Okay / Confirm / Allow / Done button click (safe non-destructive labels only).
            if (bare.matches("(?:(?:ok|okay|okey|confirm|done|allow|got\\s+it|accept|agree|continue|theek\\s+hai|thik\\s+hai|haan|han|yes)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|de|do|button|dabao|click|press|pe|par|please))*|ओके(?:\\s+(?:करो|कर\\s*दो|करदो|बटन|दबाओ|दो|कर))?|ठीक\\s+है|हाँ|हां|अलाउ(?:\\s+करो)?|डन(?:\\s+करो)?)")) {
                boolean ok = clickConfirmOrOk();
                if (ok) {
                    clearNativeIncident();
                } else {
                    recordNativeIncident("offline_ok", "ok_button",
                            "OK/Confirm button screen par nahi mila.", "safety_net", "text_desc");
                }
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", "CONFIRM_OK");
                if (!ok) {
                    out.put("reason", "OK/Confirm button nahi mila — screen par check karein.");
                    out.put("incident", getLastIncident());
                }
                return out;
            }
        } catch (Exception e) {
            try {
                out.put("handled", false);
                out.put("ok", false);
                out.put("reason", e.getMessage() == null ? "Offline router error." : e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return out; // No offline match -> Forward query to Live Brain (Gemini API)
    }

    /**
     * Full native background voice command runner (ZERO WebView dependency).
     * Handles offline nav/scroll/left/right/reels/send/ok, chess piece moves
     * (honest fallback if pure Canvas), native search-and-open ("Amit Big
     * Basket dhoondho"), spatial screen-text open/click ("right wala jo Big
     * Basket likha hua hai usko open karo", "chess likha hua hai usko open
     * karo"), and installed app launches over WhatsApp / Instagram / any app.
     */
    public JSONObject executeNativeVoiceCommand(String rawText) {
        JSONObject out = new JSONObject();
        try {
            out.put("handled", false);
            if (rawText == null || rawText.trim().isEmpty()) return out;
            String trimmed = normalizeRepeatedPhrase(rawText.trim());
            if (trimmed.isEmpty()) return out;
            String cmd = trimmed.toLowerCase(Locale.ROOT);

            // 1. Offline nav / scroll / left / right / reels / send / ok (0ms, zero LLM).
            JSONObject offline = handleOfflineCommandDetailed(rawText.trim(), this);
            if (offline != null && offline.optBoolean("handled", false)) {
                boolean ok = offline.optBoolean("ok", false);
                String act = offline.optString("action", "");
                if (!offline.has("message")) {
                    offline.put("message", ok ? nativeOfflineSuccessLabel(act)
                            : offline.optString("reason", "Action nahi ho paya."));
                }
                return offline;
            }

            // Skip complex multi-step compose/note prompts (let JS/AI handle them).
            boolean isComplex = rawText.contains(",") || rawText.contains(";")
                    || cmd.matches(".*\\b(?:aur|and|then|phir|fir|karke|note|banao|bana|post|upload|script|caption)\\b.*");
            if (isComplex) return out;

            // 2. Chess piece move ("हाथी चलो", "haathi chalo", "haathi a4 pe chalo", "rook move").
            String[] chessMove = extractChessMoveCommand(trimmed);
            if (chessMove != null) {
                return executeChessMoveHint(chessMove[0], chessMove[1]);
            }

            // 3. Native search / find ("Amit Big Basket dhoondho", "अमित बिग बास्केट ढूंढो", "Amit BigBasket search karo").
            String[] searchReq = extractNativeSearchRequest(trimmed);
            if (searchReq != null) {
                return executeNativeSearchAndMaybeOpen(searchReq[0], "find".equals(searchReq[1]));
            }

            // 4. Spatial / positional click or open ("right wala jo Big Basket likha hua hai usko open karo",
            //    "chess likha hua hai usko open karo", "chatgpt me click karo", "click Allow", "Big Basket open karo").
            SpatialTapRequest tapReq = extractNativeSpatialTap(trimmed);
            if (tapReq != null && !tapReq.target.isEmpty()) {
                JSONObject tapRes = tapSpatialMatch(tapReq.target, tapReq.position);
                boolean ok = tapRes != null && tapRes.optBoolean("ok", false);
                if (!ok && tapReq.wantsOpen && tapReq.position == null) {
                    String openPkg = matchNativeAppPackage("open " + tapReq.target);
                    if (openPkg == null) openPkg = findInstalledAppByLabel(tapReq.target);
                    if (openPkg != null && launchPackageDirect(openPkg)) {
                        clearNativeIncident();
                        out.put("handled", true);
                        out.put("ok", true);
                        out.put("action", "OPEN_APP");
                        out.put("message", openPkgLabel(openPkg) + " khol diya.");
                        return out;
                    }
                }
                out.put("handled", true);
                out.put("ok", ok);
                out.put("action", "TAP_TARGET");
                out.put("target", tapReq.target);
                String posLabel = tapReq.position == null ? "" : (tapReq.position + " wala ");
                out.put("message", ok
                        ? (posLabel + tapReq.target + (tapReq.wantsOpen ? " open kiya." : " par click kiya."))
                        : (posLabel + tapReq.target + " screen par nahi mila."));
                if (!ok && tapRes != null && tapRes.has("incident")) {
                    out.put("incident", tapRes.optJSONObject("incident"));
                }
                return out;
            }

            // 5. Quick direct app open (hardcoded shortcuts + any installed launcher app label).
            if (!cmd.matches(".*\\b(?:bhejo|send|likho|type)\\b.*")) {
                String openPkg = matchNativeAppPackage(cmd);
                String fallbackLabel = null;
                if (openPkg == null) {
                    fallbackLabel = extractOpenAppQuery(trimmed);
                    if (fallbackLabel != null) openPkg = findInstalledAppByLabel(fallbackLabel);
                }
                if (openPkg != null) {
                    boolean ok = launchPackageDirect(openPkg);
                    String appLabel = fallbackLabel != null ? fallbackLabel : openPkgLabel(openPkg);
                    out.put("handled", true);
                    out.put("ok", ok);
                    out.put("action", "OPEN_APP");
                    out.put("message", ok
                            ? (appLabel + " khol diya.")
                            : (appLabel + " open nahi ho paya."));
                    return out;
                }
            }
        } catch (Exception e) {
            try {
                out.put("handled", false);
                out.put("ok", false);
                out.put("reason", e.getMessage() == null ? "Native voice error." : e.getMessage());
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static String nativeOfflineSuccessLabel(String action) {
        if ("BACK".equals(action)) return "Back.";
        if ("HOME".equals(action)) return "Home.";
        if ("REEL_SWIPE_UP".equals(action) || "SCROLL_UP".equals(action)) return "Upar scroll.";
        if ("REEL_SWIPE_DOWN".equals(action) || "SCROLL_DOWN".equals(action)) return "Scroll down.";
        if ("SCROLL_LEFT".equals(action)) return "Left scroll.";
        if ("SCROLL_RIGHT".equals(action)) return "Right scroll.";
        if ("SEND".equals(action)) return "Bhej diya.";
        if ("CONFIRM_OK".equals(action)) return "OK click kiya.";
        return "Ho gaya.";
    }

    /** Safe positive confirmation button tap (never taps delete/pay/uninstall/cancel). */
    public boolean clickConfirmOrOk() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        String[] labels = new String[]{
                "OK", "Okay", "ठीक है", "Confirm", "Allow", "While using the app",
                "Only this time", "Done", "Got it", "Continue", "Next", "Accept",
                "Agree", "Yes", "हाँ", "हां", "Save"
        };
        for (String label : labels) {
            if (clickSafeExactLabel(root, label.toLowerCase(Locale.ROOT))) {
                clearNativeIncident();
                return true;
            }
        }
        // Fallback: Android standard dialog positive button ID.
        for (String id : new String[]{"android:id/button1", "com.android.permissioncontroller:id/permission_allow_button",
                "com.android.permissioncontroller:id/permission_allow_foreground_only_button",
                "com.android.permissioncontroller:id/permission_allow_one_time_button"}) {
            try {
                List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
                if (nodes != null) {
                    for (AccessibilityNodeInfo n : nodes) {
                        if (n != null && n.isVisibleToUser() && n.isEnabled() && !isSensitiveSelfOrParent(n)) {
                            if (clickSelfOrParent(n)) return true;
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }
        return false;
    }

    private boolean clickSafeExactLabel(AccessibilityNodeInfo n, String wanted) {
        if (n == null) return false;
        List<AccessibilityNodeInfo> stack = new ArrayList<>();
        stack.add(n);
        int guard = 0;
        while (!stack.isEmpty() && guard++ < 700) {
            AccessibilityNodeInfo cur = stack.remove(stack.size() - 1);
            if (cur == null) continue;
            for (int i = 0; i < cur.getChildCount(); i++) {
                try {
                    stack.add(cur.getChild(i));
                } catch (Exception ignored) {
                }
            }
            if (!cur.isVisibleToUser() || !cur.isEnabled() || cur.isEditable()) continue;
            String txt = cur.getText() == null ? "" : cur.getText().toString().trim().toLowerCase(Locale.ROOT);
            String desc = cur.getContentDescription() == null ? "" : cur.getContentDescription().toString().trim().toLowerCase(Locale.ROOT);
            if (!txt.equals(wanted) && !desc.equals(wanted)) continue;
            if (isSensitiveSelfOrParent(cur)) continue;
            if (clickSelfOrParent(cur)) return true;
        }
        return false;
    }

    private static final class SpatialTapRequest {
        final String target;
        final String position; // "left" | "right" | "top" | "bottom" | "second" | null
        final boolean wantsOpen;

        SpatialTapRequest(String target, String position, boolean wantsOpen) {
            this.target = target;
            this.position = position;
            this.wantsOpen = wantsOpen;
        }
    }

    private static String detectPositionHint(String raw) {
        String low = raw.toLowerCase(Locale.ROOT);
        if (low.matches(".*\\b(?:right|daaye|daayen|daye|dayen|daya)\\b.*") || low.contains("राइट") || low.contains("दाएं") || low.contains("दाएँ") || low.contains("दायें")) {
            return "right";
        }
        if (low.matches(".*\\b(?:left|baaye|baayen|baye|bayen|baya)\\b.*") || low.contains("लेफ्ट") || low.contains("बाएं") || low.contains("बाएँ") || low.contains("बायें")) {
            return "left";
        }
        if (low.matches(".*\\b(?:upar|first|pehla|pahla|top)\\b.*") || low.contains("ऊपर") || low.contains("पहला")) {
            return "top";
        }
        if (low.matches(".*\\b(?:niche|neeche|last|aakhiri|bottom)\\b.*") || low.contains("नीचे") || low.contains("आखिरी")) {
            return "bottom";
        }
        if (low.matches(".*\\b(?:second|dusra|doosra|2nd)\\b.*") || low.contains("दूसरा")) {
            return "second";
        }
        return null;
    }

    /**
     * Collect matching visible nodes across the screen and select the best one
     * honoring any spatial hint ("left", "right", "top", "bottom", "second").
     */
    public JSONObject tapSpatialMatch(String target, String positionHint) {
        if (positionHint == null || positionHint.trim().isEmpty()) {
            return tapWithFallback(target, null, -1, -1);
        }
        JSONObject out = new JSONObject();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || target == null || target.trim().isEmpty()) {
            try {
                out.put("ok", false);
                out.put("reason", "Screen tree unavailable.");
            } catch (Exception ignored) {
            }
            return out;
        }
        String lowQuery = target.trim().toLowerCase(Locale.ROOT);
        String compactQuery = compactNorm(target);
        int screenW = getResources().getDisplayMetrics().widthPixels;
        List<ScoredNode> candidates = new ArrayList<>();
        collectSpatialCandidates(root, lowQuery, compactQuery, candidates, 0);
        if (candidates.isEmpty()) {
            recordNativeIncident("tap_spatial", target, positionHint + " wala '" + target + "' screen par nahi mila.", "safety_net", "text_desc");
            try {
                out.put("ok", false);
                out.put("via", "none");
                out.put("reason", positionHint + " wala " + target + " screen par nahi mila.");
                out.put("incident", getLastIncident());
            } catch (Exception ignored) {
            }
            return out;
        }
        ScoredNode chosen = pickSpatialCandidate(candidates, positionHint, screenW);
        if (chosen == null || chosen.node == null) {
            try {
                out.put("ok", false);
                out.put("via", "none");
                out.put("reason", target + " select nahi ho paya.");
            } catch (Exception ignored) {
            }
            return out;
        }
        if (isSensitiveSelfOrParent(chosen.node)) {
            recordNativeIncident("tap_spatial", target, "Blocked sensitive node (PortalSafetyGuard).", "safety_net", "text_desc");
            try {
                out.put("ok", false);
                out.put("via", "blocked");
                out.put("reason", "Target blocked by PortalSafetyGuard.");
                out.put("incident", getLastIncident());
            } catch (Exception ignored) {
            }
            return out;
        }
        boolean ok = clickExactVerifiedNode(chosen.node, target);
        if (ok) {
            clearNativeIncident();
        } else {
            recordNativeIncident("tap_spatial", target, "Verified spatial tap rejected or dispatch failed.", "exec_error", "text_desc");
        }
        try {
            out.put("ok", ok);
            out.put("via", ok ? "text_desc" : "none");
            if (chosen.bounds != null) {
                out.put("healedX", chosen.bounds.centerX());
                out.put("healedY", chosen.bounds.centerY());
            }
            if (!ok) out.put("incident", getLastIncident());
        } catch (Exception ignored) {
        }
        return out;
    }

    private void collectSpatialCandidates(AccessibilityNodeInfo n, String lowQuery, String compactQuery,
                                          List<ScoredNode> out, int depth) {
        if (n == null || depth > 40) return;
        try {
            if (!n.isEditable() && n.isVisibleToUser() && n.isEnabled()) {
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                if (r.width() > 0 && r.height() > 0 && !isHeaderOrSearchNode(n, r)) {
                    String txt = n.getText() == null ? "" : n.getText().toString().trim();
                    String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim();
                    String label = !txt.isEmpty() ? txt : desc;
                    String low = label.toLowerCase(Locale.ROOT);
                    String cLabel = compactNorm(label);
                    if (!label.isEmpty()) {
                        int score = 0;
                        if (low.equals(lowQuery) || (!compactQuery.isEmpty() && cLabel.equals(compactQuery))) score = 100;
                        else if (low.startsWith(lowQuery) || (!compactQuery.isEmpty() && cLabel.startsWith(compactQuery))) score = 84;
                        else if (low.contains(lowQuery) || (compactQuery.length() >= 3 && cLabel.contains(compactQuery))) score = 68;
                        if (score > 0 && !isSensitiveSelfOrParent(n)) {
                            if (low.length() > lowQuery.length() + 40) score -= 20;
                            if (n.isClickable() || hasClickableParent(n)) score += 8;
                            ScoredNode s = new ScoredNode();
                            s.node = n;
                            s.bounds = r;
                            s.score = score;
                            out.add(s);
                        }
                    }
                }
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                collectSpatialCandidates(n.getChild(i), lowQuery, compactQuery, out, depth + 1);
            }
        } catch (Exception ignored) {
        }
    }

    private static ScoredNode pickSpatialCandidate(List<ScoredNode> list, String positionHint, int screenW) {
        if (list.isEmpty()) return null;
        if ("right".equals(positionHint)) {
            ScoredNode best = null;
            for (ScoredNode s : list) {
                if (best == null) { best = s; continue; }
                int scX = s.bounds.centerX();
                int bX = best.bounds.centerX();
                boolean sRight = scX >= screenW * 0.45f;
                boolean bRight = bX >= screenW * 0.45f;
                if (sRight != bRight) { if (sRight) best = s; }
                else if (scX > bX + 20) best = s;
                else if (Math.abs(scX - bX) <= 20 && s.score > best.score) best = s;
            }
            return best;
        }
        if ("left".equals(positionHint)) {
            ScoredNode best = null;
            for (ScoredNode s : list) {
                if (best == null) { best = s; continue; }
                int scX = s.bounds.centerX();
                int bX = best.bounds.centerX();
                boolean sLeft = scX <= screenW * 0.55f;
                boolean bLeft = bX <= screenW * 0.55f;
                if (sLeft != bLeft) { if (sLeft) best = s; }
                else if (scX < bX - 20) best = s;
                else if (Math.abs(scX - bX) <= 20 && s.score > best.score) best = s;
            }
            return best;
        }
        // Sort top-to-bottom for top / bottom / second.
        list.sort((a, b) -> {
            int dy = Integer.compare(a.bounds.centerY(), b.bounds.centerY());
            if (Math.abs(a.bounds.centerY() - b.bounds.centerY()) > 24) return dy;
            return Integer.compare(b.score, a.score);
        });
        if ("bottom".equals(positionHint)) return list.get(list.size() - 1);
        if ("second".equals(positionHint)) return list.size() >= 2 ? list.get(1) : list.get(0);
        return list.get(0);
    }

    private static final java.util.regex.Pattern NATIVE_SPATIAL_DESC = java.util.regex.Pattern.compile(
            "^(?:(?:ye|yeh|is|wo|woh|that|the)\\s+)?(?:(right|left|daaye|daayen|baaye|baayen|upar|niche|neeche|first|second|pehla|dusra|राइट|लेफ्ट|दाएं|दाएँ|बाएं|बाएँ|ऊपर|नीचे|पहला|दूसरा)\\s+(?:wala|wali|wale|side\\s+wala|taraf\\s+wala|वाला|वाली|वाले)\\s+)?(?:jo\\s+|जो\\s+)?(.+?)\\s+(?:likha|likhi|likhe|लिखा|लिखी|लिखे)(?:\\s+(?:hua|hui|hue|हुआ|हुई|हुए))?(?:\\s+(?:hai|he|हैं|है))?(?:\\s+(?:usko|usse|use|isko|ise|wo|woh|उसको|उसे|इसको|इसे))?\\s+(open|kholo|khol\\s*do|click|tap|dabao|ओपन|खोलो|क्लिक|टैप|दबाओ)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|do|करो|कर\\s*दो))?$",
            java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);
    private static final java.util.regex.Pattern NATIVE_TAP_SUFFIX = java.util.regex.Pattern.compile(
            "^(?:ye\\s+|yeh\\s+|is\\s+)?(.+?)\\s+(?:me|mein|pe|par|per|on|ko|में|पर|पे|को)\\s+(?:click|tap|dabao|daba\\s*do|क्लिक|टैप|दबाओ)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|do|करो|कर\\s*दो))?$",
            java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);
    private static final java.util.regex.Pattern NATIVE_TAP_PREFIX = java.util.regex.Pattern.compile(
            "^(?:click|tap|dabao|क्लिक|टैप|दबाओ)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|do|करो|कर\\s*दो))?\\s+(?:on\\s+|pe\\s+|par\\s+|me\\s+|mein\\s+|पर\\s+|पे\\s+)?(.+)$",
            java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);
    private static final java.util.regex.Pattern NATIVE_TAP_PLAIN = java.util.regex.Pattern.compile(
            "^(?:ye\\s+|yeh\\s+|is\\s+)?(.+?)\\s+(?:click|tap|क्लिक|टैप)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|do|करो|कर\\s*दो))?$",
            java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);
    private static final java.util.regex.Pattern NATIVE_POS_OPEN = java.util.regex.Pattern.compile(
            "^(?:(right|left|daaye|daayen|baaye|baayen|upar|niche|neeche|first|second|pehla|dusra|राइट|लेफ्ट|दाएं|बाएं|ऊपर|नीचे|पहला|दूसरा)\\s+(?:wala|wali|wale|side|वाला|वाली|वाले)\\s+)(?:jo\\s+)?(.+?)\\s+(?:usko\\s+)?(open|kholo|khol\\s*do|click|tap|dabao|ओपन|खोलो|क्लिक|टैप|दबाओ)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|do|करो|कर\\s*दो))?$",
            java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);
    private static final java.util.regex.Pattern NATIVE_OPEN_LABEL = java.util.regex.Pattern.compile(
            "^(?:(?:open|kholo|khol\\s*do|ओपन|खोलो)(?:\\s+(?:karo|kar\\s*do|kro|करो))?\\s+(.+)|(.+?)\\s+(?:ko\\s+)?(?:open|kholo|khol\\s*do|ओपन|खोलो)(?:\\s+(?:karo|kar\\s*do|kardo|kro|करो|कर\\s*दो))?)$",
            java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);

    private static String cleanTapTarget(String raw) {
        if (raw == null) return "";
        String t = raw.trim()
                .replaceAll("^(?i)(?:ye|yeh|is|wo|woh|this|that|the|button|icon|jo|जो)\\s+", "")
                .replaceAll("\\s+(?i)(?:ko|usko|usse|use|wala|wali|wale|likha|hua|hai|he|को|उसको|वाला|वाली|वाले)$", "")
                .trim();
        return t;
    }

    private static SpatialTapRequest extractNativeSpatialTap(String raw) {
        String clean = raw.replaceAll("[.!?।,;:]+$", "").trim();
        java.util.regex.Matcher md = NATIVE_SPATIAL_DESC.matcher(clean);
        if (md.matches()) {
            String pos = md.group(1) == null ? null : detectPositionHint(md.group(1));
            String target = cleanTapTarget(md.group(2));
            String verb = md.group(3) == null ? "" : md.group(3).toLowerCase(Locale.ROOT);
            boolean wantsOpen = verb.contains("open") || verb.contains("khol") || verb.contains("ओपन") || verb.contains("खोल");
            if (!target.isEmpty() && target.split("\\s+").length <= 6) {
                return new SpatialTapRequest(target, pos, wantsOpen);
            }
        }
        java.util.regex.Matcher mp = NATIVE_POS_OPEN.matcher(clean);
        if (mp.matches()) {
            String pos = detectPositionHint(mp.group(1));
            String target = cleanTapTarget(mp.group(2));
            String verb = mp.group(3) == null ? "" : mp.group(3).toLowerCase(Locale.ROOT);
            boolean wantsOpen = verb.contains("open") || verb.contains("khol") || verb.contains("ओपन") || verb.contains("खोल");
            if (!target.isEmpty() && target.split("\\s+").length <= 6) {
                return new SpatialTapRequest(target, pos, wantsOpen);
            }
        }
        java.util.regex.Matcher m = NATIVE_TAP_SUFFIX.matcher(clean);
        if (!m.matches()) m = NATIVE_TAP_PREFIX.matcher(clean);
        if (!m.matches()) m = NATIVE_TAP_PLAIN.matcher(clean);
        if (m.matches()) {
            String rawTarget = m.group(1) == null ? "" : m.group(1).trim();
            String pos = detectPositionHint(rawTarget);
            String target = cleanTapTarget(rawTarget.replaceAll("(?i)^(?:right|left|daaye|baaye|upar|niche|neeche|first|second|pehla|dusra|राइट|लेफ्ट|दाएं|बाएं|ऊपर|नीचे)\\s+(?:wala|wali|wale|वाला|वाली|वाले)\\s+", ""));
            if (!target.isEmpty()
                    && !target.matches("(?i)(?:send|send\\s+button|ok|okay|back|back\\s+button|home|home\\s+button|scroll|search|bhejo|likho|karo|kar|do|button|icon|link|up|down|upar|niche|neeche|left|right|aap|tum|ye|yeh|kuch|koi|kya|kaise)")
                    && target.split("\\s+").length <= 6) {
                return new SpatialTapRequest(target, pos, false);
            }
        }
        // "<screen text> open karo" (e.g., "Big Basket open karo", "chess open karo"):
        // checks visible screen node first, then falls back to launching installed app.
        java.util.regex.Matcher mo = NATIVE_OPEN_LABEL.matcher(clean);
        if (mo.matches()) {
            String rawTarget = mo.group(1) != null ? mo.group(1) : mo.group(2);
            String pos = detectPositionHint(rawTarget == null ? "" : rawTarget);
            String target = cleanTapTarget(rawTarget);
            if (!target.isEmpty()
                    && !target.matches("(?i)(?:whatsapp|instagram|insta|youtube|chatgpt|chat\\s*gpt|gemini|gmail|chrome|settings|व्हाट्सएप|इंस्टाग्राम|यूट्यूब|जेमिनी|जीमेल|क्रोम|सेटिंग)")
                    && target.split("\\s+").length <= 5) {
                return new SpatialTapRequest(target, pos, true);
            }
        }
        return null;
    }

    /** Extract native search/find command: "Amit Big Basket dhoondho", "अमित बिग बास्केट ढूंढो", "Amit search karo". */
    private static String[] extractNativeSearchRequest(String raw) {
        String clean = raw.replaceAll("[.!?।,;:]+$", "").trim();
        java.util.regex.Matcher m = java.util.regex.Pattern.compile(
                "^(?:(.+?)\\s+(dhoondo|dhoondho|dhundho|khojo|search|ढूंढो|ढूँढो|ढूंढ|खोजो|सर्च)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|करो|कर\\s*दो|कर))?|(dhoondo|dhoondho|dhundho|khojo|search|ढूंढो|खोजो|सर्च)(?:\\s+(?:karo|kar\\s*do|kardo|kro|kar|करो|कर\\s*दो|कर))?\\s+(.+))$",
                java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE).matcher(clean);
        if (!m.matches()) return null;
        String query = m.group(1) != null ? m.group(1) : m.group(4);
        String verb = (m.group(2) != null ? m.group(2) : m.group(3)).toLowerCase(Locale.ROOT);
        if (query == null) return null;
        query = query.replaceAll("(?i)\\b(?:search\\s*bar|search\\s*box|me|mein|par|pe|को|में|पर)\\b", " ")
                .replaceAll("\\s+", " ").trim();
        if (query.isEmpty() || query.split("\\s+").length > 6) return null;
        if (query.toLowerCase(Locale.ROOT).matches(".*\\b(?:youtube|instagram|google|amazon|flipkart|myntra)\\b.*")) {
            return null;
        }
        boolean isFind = verb.contains("dhoon") || verb.contains("dhund") || verb.contains("khoj")
                || verb.contains("ढूंढ") || verb.contains("ढूँढ") || verb.contains("खोज");
        return new String[]{query, isFind ? "find" : "search"};
    }

    /** Execute native search in active app, and open strong/exact result rows immediately (no stuck search screen). */
    private JSONObject executeNativeSearchAndMaybeOpen(String query, boolean openResult) {
        JSONObject out = new JSONObject();
        try {
            out.put("handled", true);
            out.put("action", openResult ? "FIND_AND_OPEN" : "SEARCH");
            // 1. If the user asked to find/dhoondho and the exact/strong match is already visible on screen, tap it directly!
            if (openResult && clickStrongVisibleMatch(query, true)) {
                out.put("ok", true);
                out.put("message", query + " open kar diya.");
                return out;
            }
            // 2. Otherwise search in the active app's search bar (0ms native).
            int r = searchOrType(query);
            if (r <= 0) {
                out.put("ok", false);
                out.put("message", "Search bar screen par nahi mila.");
                return out;
            }
            // Wait briefly for search results (e.g., WhatsApp contact list) and open a clear matching row.
            SystemClock.sleep(580L);
            boolean opened = clickStrongVisibleMatch(query, openResult);
            out.put("ok", true);
            out.put("message", opened
                    ? (query + " khol diya.")
                    : (query + " search kar diya."));
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("message", "Search nahi ho paya.");
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private boolean clickStrongVisibleMatch(String query, boolean allowPartial) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        ScoredNode best = new ScoredNode();
        scoreClickNode(root, query.trim().toLowerCase(Locale.ROOT), best, 0);
        int minScore = allowPartial ? 68 : 95;
        if (best.node != null && best.score >= minScore && !isSensitiveSelfOrParent(best.node)) {
            return clickSelfOrParent(best.node)
                    || (best.bounds != null && tap(best.bounds.centerX(), best.bounds.centerY()));
        }
        return false;
    }

    /** Extract chess piece move commands like "हाथी चलो", "haathi chalo", "haathi a4 pe chalo", "rook move". */
    private static String[] extractChessMoveCommand(String raw) {
        String low = raw.toLowerCase(Locale.ROOT).replaceAll("[.!?।,;:]+$", "").trim();
        boolean hasMoveVerb = low.matches(".*\\b(?:chalo|chal|move|khelo|aage|uthhao|uthao|badao|badhao)\\b.*")
                || low.contains("चलो") || low.contains("चल") || low.contains("खेलो") || low.contains("बढ़ाओ");
        if (!hasMoveVerb) return null;
        String piece = null;
        if (low.matches(".*\\b(?:haathi|hathi|elephant|rook|castle)\\b.*") || low.contains("हाथी") || low.contains("किला")) piece = "rook";
        else if (low.matches(".*\\b(?:ghoda|ghora|horse|knight)\\b.*") || low.contains("घोड़ा") || low.contains("घोडा")) piece = "knight";
        else if (low.matches(".*\\b(?:oont|unt|camel|bishop)\\b.*") || low.contains("ऊंट") || low.contains("ऊँट")) piece = "bishop";
        else if (low.matches(".*\\b(?:wazir|vazir|queen|rani)\\b.*") || low.contains("वज़ीर") || low.contains("वजीर") || low.contains("रानी")) piece = "queen";
        else if (low.matches(".*\\b(?:raja|king|badshah)\\b.*") || low.contains("राजा") || low.contains("बादशाह")) piece = "king";
        else if (low.matches(".*\\b(?:pyada|piyada|sipahi|pawn)\\b.*") || low.contains("प्यादा") || low.contains("सिपाही")) piece = "pawn";
        if (piece == null) return null;
        java.util.regex.Matcher sq = java.util.regex.Pattern.compile("\\b([a-h][1-8])\\b").matcher(low);
        String square = sq.find() ? sq.group(1) : "";
        return new String[]{piece, square};
    }

    private JSONObject executeChessMoveHint(String piece, String square) {
        JSONObject out = new JSONObject();
        try {
            out.put("handled", true);
            out.put("action", "CHESS_MOVE");
            String[] aliases;
            String hiName;
            switch (piece) {
                case "rook": aliases = new String[]{"rook", "haathi", "hathi", "elephant", "castle", "हाथी"}; hiName = "Haathi (Rook)"; break;
                case "knight": aliases = new String[]{"knight", "ghoda", "horse", "घोड़ा"}; hiName = "Ghoda (Knight)"; break;
                case "bishop": aliases = new String[]{"bishop", "oont", "camel", "ऊंट"}; hiName = "Oont (Bishop)"; break;
                case "queen": aliases = new String[]{"queen", "wazir", "rani", "वज़ीर", "रानी"}; hiName = "Wazir (Queen)"; break;
                case "king": aliases = new String[]{"king", "raja", "राजा"}; hiName = "Raja (King)"; break;
                default: aliases = new String[]{"pawn", "pyada", "sipahi", "प्यादा"}; hiName = "Pyada (Pawn)"; break;
            }
            AccessibilityNodeInfo root = getRootInActiveWindow();
            if (root == null) {
                recordNativeIncident("chess_move", hiName, "Live screen tree unavailable.", "safety_net", "text_desc");
                out.put("ok", false);
                out.put("message", "Screen tree nahi mila — chess board check karein.");
                return out;
            }
            boolean tappedPiece = false;
            for (String a : aliases) {
                JSONObject res = tapWithFallback(a, null, -1, -1);
                if (res != null && res.optBoolean("ok", false)) {
                    tappedPiece = true;
                    break;
                }
            }
            if (!tappedPiece) {
                recordNativeIncident("chess_move", hiName,
                        "Chess board me Accessibility piece label nahi mila (Canvas board).", "safety_net", "text_desc");
                out.put("ok", false);
                out.put("message", hiName + " label nahi mila — Canvas chess board ke liye Screen Vision chahiye.");
                out.put("incident", getLastIncident());
                return out;
            }
            if (square != null && !square.isEmpty()) {
                SystemClock.sleep(260L);
                JSONObject sqRes = tapWithFallback(square, null, -1, -1);
                boolean sqOk = sqRes != null && sqRes.optBoolean("ok", false);
                out.put("ok", sqOk);
                out.put("message", sqOk
                        ? (hiName + " ko " + square + " pe chala diya.")
                        : (hiName + " select kiya, par " + square + " square nahi mila."));
                return out;
            }
            out.put("ok", true);
            out.put("message", hiName + " select kar diya — square bolo (e.g. a4).");
        } catch (Exception e) {
            try {
                out.put("ok", false);
                out.put("message", "Chess move nahi ho paya.");
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static String extractOpenAppQuery(String raw) {
        String clean = raw.replaceAll("[.!?।,;:]+$", "").trim();
        java.util.regex.Matcher m = NATIVE_OPEN_LABEL.matcher(clean);
        if (!m.matches()) return null;
        String q = m.group(1) != null ? m.group(1) : m.group(2);
        return cleanTapTarget(q);
    }

    /** Match any installed launcher app by label (space-insensitive, e.g., "BigBasket", "Chess"). */
    private String findInstalledAppByLabel(String query) {
        if (query == null || query.trim().isEmpty()) return null;
        String target = compactNorm(query);
        if (target.length() < 2) return null;
        try {
            PackageManager pm = getPackageManager();
            Intent launcher = new Intent(Intent.ACTION_MAIN);
            launcher.addCategory(Intent.CATEGORY_LAUNCHER);
            List<android.content.pm.ResolveInfo> apps = pm.queryIntentActivities(launcher, 0);
            if (apps == null) return null;
            String bestPkg = null;
            int bestScore = 0;
            for (android.content.pm.ResolveInfo ri : apps) {
                if (ri == null || ri.activityInfo == null) continue;
                String pkg = ri.activityInfo.packageName;
                if (pkg == null || pkg.equals(getPackageName())) continue;
                CharSequence cs = ri.loadLabel(pm);
                String lbl = cs == null ? "" : compactNorm(cs.toString());
                if (lbl.isEmpty()) continue;
                int score = 0;
                if (lbl.equals(target)) score = 100;
                else if (lbl.startsWith(target)) score = 80;
                else if (target.length() >= 4 && lbl.contains(target)) score = 60;
                if (score > bestScore) {
                    bestScore = score;
                    bestPkg = pkg;
                }
            }
            return bestScore >= 80 ? bestPkg : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static String matchNativeAppPackage(String low) {
        boolean openVerb = low.matches(".*\\b(?:open|kholo|khol\\s*do|launch|chalu\\s*karo|chalao)\\b.*")
                || low.contains("खोलो") || low.contains("ओपन");
        if (!openVerb) return null;
        if (low.contains("whatsapp") || low.contains("व्हाट्सएप") || low.contains("watsapp")) return "com.whatsapp";
        if (low.contains("instagram") || low.contains("insta") || low.contains("इंस्टाग्राम")) return "com.instagram.android";
        if (low.contains("youtube") || low.contains("यूट्यूब")) return "com.google.android.youtube";
        if (low.contains("chatgpt") || low.contains("chat gpt")) return "com.openai.chatgpt";
        if (low.contains("gemini") || low.contains("जेमिनी")) return "com.google.android.apps.bard";
        if (low.contains("gmail") || low.contains("जीमेल")) return "com.google.android.gm";
        if (low.contains("chrome") || low.contains("क्रोम")) return "com.android.chrome";
        if (low.contains("settings") || low.contains("सेटिंग")) return "com.android.settings";
        return null;
    }

    private static String openPkgLabel(String pkg) {
        if ("com.whatsapp".equals(pkg)) return "WhatsApp";
        if ("com.instagram.android".equals(pkg)) return "Instagram";
        if ("com.google.android.youtube".equals(pkg)) return "YouTube";
        if ("com.openai.chatgpt".equals(pkg)) return "ChatGPT";
        if ("com.google.android.apps.bard".equals(pkg)) return "Gemini";
        if ("com.google.android.gm".equals(pkg)) return "Gmail";
        if ("com.android.chrome".equals(pkg)) return "Chrome";
        if ("com.android.settings".equals(pkg)) return "Settings";
        return "App";
    }

    private boolean launchPackageDirect(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            Intent i = pm.getLaunchIntentForPackage(pkg);
            if (i == null && "com.whatsapp".equals(pkg)) {
                i = pm.getLaunchIntentForPackage("com.whatsapp.w4b");
            }
            if (i == null) return false;
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Perform a vertical swipe gesture for reel/previous navigation. */
    private boolean performSwipe(AccessibilityService service, float startY, float endY) {
        float x = getResources().getDisplayMetrics().widthPixels / 2f;
        Path path = new Path();
        path.moveTo(x, getResources().getDisplayMetrics().heightPixels * startY);
        path.lineTo(x, getResources().getDisplayMetrics().heightPixels * endY);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 280))
            .build();
        return service.dispatchGesture(gesture, null, null);
    }

    /** Click Send button across WhatsApp, WhatsApp Business, Instagram DM, ChatGPT, Gemini, Telegram, SMS. */
    private boolean clickWhatsAppSend(AccessibilityService service) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        // Method A: WhatsApp / Business / Instagram Send View IDs (node or clickable parent)
        for (String id : new String[]{
                "com.whatsapp:id/send", "com.whatsapp.w4b:id/send",
                "com.whatsapp:id/send_container", "com.whatsapp.w4b:id/send_container",
                "com.instagram.android:id/row_thread_composer_button_send",
                "com.instagram.android:id/direct_thread_composer_send_button",
                "com.instagram.android:id/send_button"
        }) {
            try {
                List<AccessibilityNodeInfo> byId = root.findAccessibilityNodeInfosByViewId(id);
                if (byId == null) continue;
                for (AccessibilityNodeInfo n : byId) {
                    if (n == null || !n.isEnabled() || !n.isVisibleToUser()) continue;
                    if (isSensitiveSelfOrParent(n)) continue;
                    if (clickSelfOrParent(n)) return true;
                    if (n.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
                }
            } catch (Exception ignored) {
            }
        }
        // Method B: Content Description / text fallback ("Send" / Hindi / Bhejo)
        for (String label : new String[]{"Send", "भेजें", "Send message", "Bhejo"}) {
            List<AccessibilityNodeInfo> byText = root.findAccessibilityNodeInfosByText(label);
            if (byText == null) continue;
            for (AccessibilityNodeInfo node : byText) {
                if (node == null || !node.isEnabled() || !node.isVisibleToUser()) continue;
                if (isSensitiveSelfOrParent(node)) continue;
                if (clickSelfOrParent(node)) return true;
                if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true;
            }
            if (tapDescription(label)) return true;
        }
        // Method C: Generic composer-right button & id-suffix fallback (works in ChatGPT, Gemini, Telegram, SMS).
        return clickInstagramSendButton() || clickSendButton();
    }

    /** Auto-send helper: call this right after typing/pasting message in WhatsApp. */
    public void autoSendWhatsAppAfterTyping(long delayMs) {
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {
            @Override
            public void run() {
                if (!clickWhatsAppSend(UltronAccessibilityService.this)) {
                    clickSendButton();
                }
            }
        }, delayMs);
    }
}

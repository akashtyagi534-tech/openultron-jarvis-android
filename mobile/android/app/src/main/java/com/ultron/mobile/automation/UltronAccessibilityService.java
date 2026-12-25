package com.ultron.mobile.automation;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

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
    private int handoffAttempts = 0;

    public static void setHandoffListener(HandoffListener listener) {
        handoffListener = listener;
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
        if (instance != this) return false;
        if (prompt == null || prompt.trim().isEmpty()) return false;
        if (targetPkg == null || targetPkg.trim().isEmpty()) return false;
        handoffPrompt = prompt;
        handoffPkg = targetPkg;
        handoffArmedAt = SystemClock.uptimeMillis();
        handoffBusy = false;
        handoffPasted = false;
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
        handoffAttempts = 0;
        handoffHandler.removeCallbacksAndMessages(null);
    }

    private void finishHandoff(final boolean ok, final String stage, final String message) {
        handoffPrompt = null;
        handoffPkg = null;
        handoffBusy = false;
        handoffPasted = false;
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
     * Smart node tap: find the clickable node (self or ancestor), glide the
     * floating cursor to the target node's bounds center, pulse, then try
     * ACTION_CLICK and fall back to a coordinate dispatchGesture at the cursor.
     */
    private boolean clickSelfOrParent(AccessibilityNodeInfo n) {
        if (n == null) return false;
        AccessibilityNodeInfo clickable = null;
        AccessibilityNodeInfo p = n;
        for (int i = 0; p != null && i < 8; i++, p = p.getParent()) {
            if (p.isClickable() && p.isEnabled()) {
                clickable = p;
                break;
            }
        }
        Rect target = new Rect();
        try {
            n.getBoundsInScreen(target);
        } catch (Exception ignored) {
        }
        if ((target.width() <= 0 || target.height() <= 0) && clickable != null) {
            target = new Rect();
            try {
                clickable.getBoundsInScreen(target);
            } catch (Exception ignored) {
            }
        }
        if (target.width() > 0 && target.height() > 0) {
            int cx = target.centerX();
            int cy = target.centerY();
            glideCursorTo(cx, cy);
            pulseCursor();
            if (clickable != null && clickable.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                return true;
            }
            return dispatchTapGesture(cx, cy);
        }
        if (clickable != null) {
            return clickable.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        }
        return false;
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
        AccessibilityNodeInfo n = findNode(text, "");
        if (n == null) return false;
        if (clickSelfOrParent(n)) return true;
        Rect r = new Rect();
        n.getBoundsInScreen(r);
        return tap(r.centerX(), r.centerY());
    }

    /** Tap a node whose visible text or contentDescription matches exactly (case-insensitive, trimmed). */
    public boolean tapTextExact(String text) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || text == null || text.trim().isEmpty()) return false;
        String wanted = text.trim().toLowerCase();
        return clickExactNode(root, wanted, 0);
    }

    private boolean clickExactNode(AccessibilityNodeInfo n, String wanted, int depth) {
        if (n == null || depth > 40) return false;
        try {
            String txt = n.getText() == null ? "" : n.getText().toString().trim().toLowerCase();
            String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim().toLowerCase();
            if (txt.equals(wanted) || desc.equals(wanted)) {
                if (clickSelfOrParent(n)) return true;
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                if (r.width() > 0 && r.height() > 0) return tap(r.centerX(), r.centerY());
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
        glideCursorTo(x, y);
        pulseCursor();
        return dispatchTapGesture(x, y);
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

    /** Current text inside the lowest editable chat composer (empty if cleared or missing). */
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
        AccessibilityNodeInfo lowest = findLowestEditable(root, new AccessibilityNodeInfo[1], new int[]{-1}, 0);
        if (lowest == null) return "";
        CharSequence t = lowest.getText();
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
                return r == JarvisKeyboardIME.InputResult.VERIFIED
                        || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED;
            }
            return false;
        }
        if (PortalSafetyGuard.isSensitiveNode(edit)) return false;
        glideCursorToNode(edit);
        pulseCursor();
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return true;
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        if (ime != null && ime.hasInputConnection()) {
            JarvisKeyboardIME.InputResult r = ime.inputText(text, false, false);
            if (r == JarvisKeyboardIME.InputResult.VERIFIED
                    || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED) {
                return true;
            }
        }
        // Fallback for fields that refuse ACTION_SET_TEXT: focus, paste, then
        // clear the clipboard so private message text does not linger.
        edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm == null) return false;
        cm.setPrimaryClip(ClipData.newPlainText("Ultron", text));
        boolean ok = edit.performAction(AccessibilityNodeInfo.ACTION_PASTE);
        scheduleClipboardClear(cm);
        return ok;
    }

    /**
     * Paste text into the focused editable field through the clipboard and
     * always clear the clipboard shortly afterwards (WhatsApp messages etc.).
     */
    public boolean pasteAndClear(String text) {
        AccessibilityNodeInfo edit = findEditable(getRootInActiveWindow(), 0);
        if (edit == null) return false;
        if (PortalSafetyGuard.isSensitiveNode(edit)) return false;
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
                return r == JarvisKeyboardIME.InputResult.VERIFIED
                        || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED;
            }
            return false;
        }
        if (PortalSafetyGuard.isSensitiveNode(edit)) return false;
        glideCursorToNode(edit);
        pulseCursor();
        Bundle clearArgs = new Bundle();
        clearArgs.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, "");
        edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, clearArgs);
        edit.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle setArgs = new Bundle();
        setArgs.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, setArgs)) return true;
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        if (ime != null && ime.hasInputConnection()) {
            JarvisKeyboardIME.InputResult r = ime.inputText(text, true, false);
            if (r == JarvisKeyboardIME.InputResult.VERIFIED
                    || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED) {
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

    private void scoreContactNodes(AccessibilityNodeInfo n, String lowQuery, ScoredNode best, int depth) {
        if (n == null || depth > 40) return;
        try {
            if (!n.isEditable()) {
                Rect r = new Rect();
                n.getBoundsInScreen(r);
                if (r.width() > 0 && r.height() > 0 && !isHeaderOrSearchNode(n, r)) {
                    String txt = n.getText() == null ? "" : n.getText().toString().trim();
                    String desc = n.getContentDescription() == null ? "" : n.getContentDescription().toString().trim();
                    String label = !txt.isEmpty() ? txt : desc;
                    if (!label.isEmpty()) {
                        String low = label.toLowerCase();
                        int score = 0;
                        if (low.equals(lowQuery)) score = 100;
                        else if (low.startsWith(lowQuery + " ") || low.startsWith(lowQuery)) score = 80;
                        else if (low.contains(" " + lowQuery + " ") || low.endsWith(" " + lowQuery)) score = 68;
                        else if (low.contains(lowQuery)) score = 45;
                        if (score > 0) {
                            String idLow = n.getViewIdResourceName() == null ? "" : n.getViewIdResourceName().toLowerCase();
                            if (isContactRowId(idLow)) score += 20;
                            if (n.isClickable() || hasClickableParent(n)) score += 5;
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
                scoreContactNodes(n.getChild(i), lowQuery, best, depth + 1);
            }
        } catch (Exception ignored) {
        }
    }

    /** Order-Bot contact search row selector: exact > startsWith > word match > contains; skips search input & headers. */
    public boolean tapBestContactRow(String query) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || query == null || query.trim().isEmpty()) return false;
        ScoredNode best = new ScoredNode();
        scoreContactNodes(root, query.trim().toLowerCase(), best, 0);
        if (best.node == null) return false;
        if (clickSelfOrParent(best.node)) return true;
        if (best.bounds != null && best.bounds.width() > 0 && best.bounds.height() > 0) {
            return tap(best.bounds.centerX(), best.bounds.centerY());
        }
        return false;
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

    /** True once a WhatsApp chat composer input box is visible on screen. */
    public boolean isWhatsAppChatOpen() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        for (String id : new String[]{"com.whatsapp:id/entry", "com.whatsapp.w4b:id/entry"}) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
            if (nodes != null && !nodes.isEmpty()) return true;
        }
        int h = getResources().getDisplayMetrics().heightPixels;
        AccessibilityNodeInfo lowest = findLowestEditable(root, new AccessibilityNodeInfo[1], new int[]{-1}, 0);
        if (lowest == null) return false;
        Rect r = new Rect();
        lowest.getBoundsInScreen(r);
        String idLow = lowest.getViewIdResourceName() == null ? "" : lowest.getViewIdResourceName().toLowerCase();
        return !idLow.contains("search") && r.centerY() > h / 3;
    }

    /** Focus the bottom chat composer (never the top search box), type/paste message, and clear clipboard. */
    public boolean focusAndTypeMessageBox(String text) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        AccessibilityNodeInfo box = null;
        for (String id : new String[]{"com.whatsapp:id/entry", "com.whatsapp.w4b:id/entry"}) {
            List<AccessibilityNodeInfo> nodes = root.findAccessibilityNodeInfosByViewId(id);
            if (nodes != null && !nodes.isEmpty()) {
                box = nodes.get(0);
                break;
            }
        }
        if (box == null) {
            box = findLowestEditable(root, new AccessibilityNodeInfo[1], new int[]{-1}, 0);
        }
        if (box == null) return false;
        if (PortalSafetyGuard.isSensitiveNode(box)) return false;
        glideCursorToNode(box);
        pulseCursor();
        box.performAction(AccessibilityNodeInfo.ACTION_CLICK);
        box.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (box.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return true;
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        if (ime != null && ime.hasInputConnection()) {
            JarvisKeyboardIME.InputResult r = ime.inputText(text, false, false);
            if (r == JarvisKeyboardIME.InputResult.VERIFIED
                    || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED) {
                return true;
            }
        }
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm == null) return false;
        cm.setPrimaryClip(ClipData.newPlainText("Ultron", text));
        boolean ok = box.performAction(AccessibilityNodeInfo.ACTION_PASTE);
        scheduleClipboardClear(cm);
        return ok;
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
}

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
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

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

    public static UltronAccessibilityService get() {
        return instance;
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // The HUD reads the hierarchy on demand; events are not stored.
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

    private boolean clickSelfOrParent(AccessibilityNodeInfo n) {
        for (int i = 0; n != null && i < 8; i++, n = n.getParent()) {
            if (n.isClickable() && n.isEnabled()) {
                return n.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            }
        }
        return false;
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
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription g = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, 80))
                .build();
        return dispatchGesture(g, null, null);
    }

    public boolean swipe(int x1, int y1, int x2, int y2, int ms) {
        Path path = new Path();
        path.moveTo(x1, y1);
        path.lineTo(x2, y2);
        GestureDescription g = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, Math.max(50, ms)))
                .build();
        return dispatchGesture(g, null, null);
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
        AccessibilityNodeInfo root = getRootInActiveWindow();
        AccessibilityNodeInfo target = findScrollable(root, 0);
        if (target != null) {
            int action = "back".equals(direction)
                    ? AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                    : AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
            if (target.performAction(action)) return true;
        }
        // Gesture fallback: swipe up is "forward" (content moves down).
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        return "back".equals(direction)
                ? swipe(w / 2, h / 3, w / 2, (h * 2) / 3, 300)
                : swipe(w / 2, (h * 2) / 3, w / 2, h / 3, 300);
    }

    /**
     * Smooth vertical GestureDescription swipe for Instagram Reels / YouTube Shorts / TikTok:
     *  - "down" / "next": finger swipes UP (y = 78% -> 22% at x = 50%, 280ms)
     *  - "up" / "prev":   finger swipes DOWN (y = 22% -> 78% at x = 50%, 280ms)
     */
    public boolean reelSwipe(String direction) {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        int x = w / 2;
        if ("up".equalsIgnoreCase(direction) || "prev".equalsIgnoreCase(direction) || "back".equalsIgnoreCase(direction)) {
            return swipe(x, Math.round(h * 0.22f), x, Math.round(h * 0.78f), 280);
        }
        return swipe(x, Math.round(h * 0.78f), x, Math.round(h * 0.22f), 280);
    }

    /** Single center tap (play/pause toggle on Reels/Shorts). */
    public boolean tapCenter() {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        return tap(w / 2, h / 2);
    }

    /** Double tap center (like gesture on Reels/Shorts). */
    public boolean doubleTapCenter() {
        int h = getResources().getDisplayMetrics().heightPixels;
        int w = getResources().getDisplayMetrics().widthPixels;
        int x = w / 2;
        int y = h / 2;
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

    private AccessibilityNodeInfo findEditable(AccessibilityNodeInfo n, int depth) {
        if (n == null || depth > 40) return null;
        if (n.isEditable() && n.isEnabled()) return n;
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo found = findEditable(n.getChild(i), depth + 1);
            if (found != null) return found;
        }
        return null;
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

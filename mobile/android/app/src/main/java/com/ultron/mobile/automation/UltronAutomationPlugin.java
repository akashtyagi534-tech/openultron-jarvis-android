package com.ultron.mobile.automation;

import android.accessibilityservice.AccessibilityService;
import android.content.ComponentName;
import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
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
    protected void load() {
        UltronNotificationListener.setHook(() -> notifyListeners("notification", new JSObject()));
    }

    @Override
    protected void handleOnDestroy() {
        UltronNotificationListener.setHook(null);
        worker.shutdownNow();
    }

    // ------------------------------------------------------------ status
    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("notifications", UltronNotificationListener.isConnected());
        ret.put("accessibility", UltronAccessibilityService.get() != null);
        ret.put("canCapture", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String what = call.getString("what", "");
        Intent i;
        if ("accessibility".equals(what)) {
            i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
        } else if ("notifications".equals(what)) {
            i = new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS");
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(android.net.Uri.parse("package:" + getContext().getPackageName()));
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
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
    public void press(PluginCall call) {
        UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        int action;
        switch (call.getString("action", "back")) {
            case "home": action = AccessibilityService.GLOBAL_ACTION_HOME; break;
            case "recents": action = AccessibilityService.GLOBAL_ACTION_RECENTS; break;
            default: action = AccessibilityService.GLOBAL_ACTION_BACK;
        }
        resolveOk(call, svc.pressAction(action), "Android refused that action.");
    }

    // ------------------------------------------------------- app bridge
    @PluginMethod
    public void openApp(PluginCall call) {
        String app = call.getString("app", "");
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

    // ------------------------------------------------------------ helpers
    private UltronAccessibilityService needAccessibility(PluginCall call) {
        UltronAccessibilityService svc = UltronAccessibilityService.get();
        if (svc == null) {
            call.reject("Accessibility is off. Turn on Ultron under Android accessibility settings.");
        }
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

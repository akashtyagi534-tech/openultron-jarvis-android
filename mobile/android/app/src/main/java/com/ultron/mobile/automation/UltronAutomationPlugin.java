package com.ultron.mobile.automation;

import android.accessibilityservice.AccessibilityService;
import android.content.Intent;
import android.net.Uri;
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
    public void load() {
        UltronNotificationListener.setHook(() -> notifyListeners("notification", new JSObject()));
        JarvisVoiceService.setHook(text -> {
            JSObject o = new JSObject();
            o.put("text", text);
            notifyListeners("voiceCommand", o);
        });
    }

    @Override
    protected void handleOnDestroy() {
        UltronNotificationListener.setHook(null);
        JarvisVoiceService.setHook(null);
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
        } else if ("overlay".equals(what)) {
            i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    android.net.Uri.parse("package:" + getContext().getPackageName()));
        } else if ("install".equals(what)) {
            i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    android.net.Uri.parse("package:" + getContext().getPackageName()));
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(android.net.Uri.parse("package:" + getContext().getPackageName()));
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    // ---------------------------------------------------- hands-free listener
    @PluginMethod
    public void startJarvis(PluginCall call) {
        Intent i = new Intent(getContext(), JarvisVoiceService.class);
        i.putExtra("wakeWord", call.getBoolean("wakeWord", true));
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
    public void jarvisStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("running", JarvisVoiceService.isRunning());
        ret.put("wakeWord", JarvisVoiceService.wakeWord());
        ret.put("lastHeard", JarvisVoiceService.lastHeard());
        call.resolve(ret);
    }

    // --------------------------------------------------------- floating orb
    @PluginMethod
    public void showOrb(PluginCall call) {
        if (!Settings.canDrawOverlays(getContext())) {
            call.reject("Overlay permission is off. Enable \"Display over other apps\" for Ultron.");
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
        ret.put("permission", Settings.canDrawOverlays(getContext()));
        ret.put("running", FloatingOrbService.running);
        call.resolve(ret);
    }

    /** True once when the app was opened by tapping the floating orb; clears the flag. */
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

    /** Open an http(s) link in whatever app handles it (YouTube app, browser…). */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (!url.startsWith("https://") && !url.startsWith("http://")) {
            call.reject("Only http(s) links are allowed.");
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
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

    // ---------------------------------------------------------- WhatsApp
    private String whatsappPackage() {
        for (String p : new String[]{"com.whatsapp", "com.whatsapp.w4b"}) {
            if (getContext().getPackageManager().getLaunchIntentForPackage(p) != null) return p;
        }
        return "com.whatsapp";
    }

    /**
     * Open a chat and type the message - never sends. With a number, wa.me
     * lets WhatsApp fill the text itself; with a contact name, accessibility
     * searches inside WhatsApp.
     */
    @PluginMethod
    public void whatsappCompose(PluginCall call) {
        final String to = call.getString("to", "").trim();
        final String message = call.getString("message", "");
        final String pkg = whatsappPackage();
        String digits = to.replaceAll("[^0-9]", "");
        if (!to.isEmpty() && digits.length() >= 7) {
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
            call.resolve();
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
                sleep(1800);
                if (!openChatByName(svc, to)) throw new Exception("Contact nahi mila: " + to);
                sleep(900);
                if (!svc.typeText(message)) throw new Exception("Message box nahi mila.");
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "WhatsApp could not be prepared." : e.getMessage());
            }
        });
    }

    /** Press the send button. Only after the user confirmed the drafted message. */
    @PluginMethod
    public void whatsappSend(PluginCall call) {
        final UltronAccessibilityService svc = needAccessibility(call);
        if (svc == null) return;
        worker.execute(() -> {
            try {
                sleep(300);
                if (!svc.clickSendButton()) throw new Exception("Send button nahi mila.");
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    private boolean openChatByName(UltronAccessibilityService svc, String name) throws InterruptedException {
        if (name.isEmpty()) return true; // already in a chat
        if (svc.tapText("Search") || svc.tapText("खोजें")) sleep(700);
        if (!svc.typeText(name)) return false;
        sleep(1000);
        return svc.tapText(name);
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

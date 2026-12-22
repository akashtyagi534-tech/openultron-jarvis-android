package com.ultron.mobile.automation;

import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Clean modular Capacitor plugin exposing the 4 adapted mobilerun-portal
 * capabilities without bloating UltronAutomationPlugin:
 *   A. Custom Keyboard IME & Explicit Clipboard Bridge
 *   B. Deep-Link Manifest Inspector & Safe Resolver
 *   C. Notification Debounce/Queue + Opt-in Keep-Alive / Screen-Awake Watchdog
 *   D. Local Authenticated HTTP (8080) / WebSocket (8081) JSON-RPC Adapter
 */
@CapacitorPlugin(name = "UltronPortal")
public class UltronPortalPlugin extends Plugin {

    private DeepLinkResolver deepLinks;

    @Override
    public void load() {
        deepLinks = new DeepLinkResolver(getContext());
        KeepAliveWatchdog.applySavedOnStartup(getContext(), getActivity());
    }

    // --------------------------------------------------------- A. IME & Clipboard

    @PluginMethod
    public void imeStatus(PluginCall call) {
        JSObject ret = new JSObject();
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        ret.put("available", ime != null);
        ret.put("selected", JarvisKeyboardIME.isSelected(getContext()));
        ret.put("hasInputConnection", ime != null && ime.hasInputConnection());
        call.resolve(ret);
    }

    @PluginMethod
    public void openImeSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_INPUT_METHOD_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Throwable t) {
            call.reject("Could not open keyboard settings.", t instanceof Exception ? (Exception) t : null);
        }
    }

    @PluginMethod
    public void imeTypeText(PluginCall call) {
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        if (ime == null) {
            call.reject("Jarvis Keyboard IME is not active.");
            return;
        }
        String text = call.getString("text", "");
        boolean clear = call.getBoolean("clear", false);
        boolean confirmed = call.getBoolean("confirmed", false);
        JarvisKeyboardIME.InputResult r = ime.inputText(text, clear, confirmed);
        JSObject ret = new JSObject();
        ret.put("result", r.name());
        ret.put("ok", r == JarvisKeyboardIME.InputResult.VERIFIED || r == JarvisKeyboardIME.InputResult.ACCEPTED_UNVERIFIED);
        call.resolve(ret);
    }

    @PluginMethod
    public void imeClearText(PluginCall call) {
        JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
        if (ime == null) {
            call.reject("Jarvis Keyboard IME is not active.");
            return;
        }
        boolean confirmed = call.getBoolean("confirmed", false);
        JSObject ret = new JSObject();
        ret.put("result", ime.clearText(confirmed).name());
        call.resolve(ret);
    }

    @PluginMethod
    public void clipboardRead(PluginCall call) {
        String text = JarvisKeyboardIME.readClipboard(getContext());
        JSObject ret = new JSObject();
        ret.put("text", text == null ? "" : text);
        call.resolve(ret);
    }

    @PluginMethod
    public void clipboardWrite(PluginCall call) {
        boolean ok = JarvisKeyboardIME.writeClipboard(getContext(), call.getString("text", ""));
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void clipboardClear(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", JarvisKeyboardIME.clearClipboard(getContext()));
        call.resolve(ret);
    }

    // --------------------------------------------------------- B. Deep Links

    @PluginMethod
    public void discoverDeepLinks(PluginCall call) {
        String pkg = call.getString("package", "");
        try {
            JSONObject obj = deepLinks.discover(pkg);
            call.resolve(JSObject.fromJSONObject(obj));
        } catch (Throwable t) {
            call.reject(t.getMessage() == null ? "Deep link discovery failed." : t.getMessage());
        }
    }

    @PluginMethod
    public void resolveDeepLink(PluginCall call) {
        String pkg = call.getString("package", "");
        String uri = call.getString("deepLink", "");
        String action = call.getString("action", "");
        try {
            JSONObject obj = deepLinks.resolve(pkg, uri, action);
            call.resolve(JSObject.fromJSONObject(obj));
        } catch (Throwable t) {
            call.reject(t.getMessage() == null ? "Deep link resolution failed." : t.getMessage());
        }
    }

    @PluginMethod
    public void openDeepLink(PluginCall call) {
        String pkg = call.getString("package", "");
        String uri = call.getString("deepLink", "");
        boolean confirmed = call.getBoolean("confirmed", false);
        try {
            JSONObject obj = deepLinks.openDeepLink(pkg, uri, confirmed);
            call.resolve(JSObject.fromJSONObject(obj));
        } catch (Throwable t) {
            call.reject(t.getMessage() == null ? "Could not open deep link." : t.getMessage());
        }
    }

    // --------------------------------------------------------- C. Watchdog & Notif Queue

    @PluginMethod
    public void watchdogStatus(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(KeepAliveWatchdog.status(getContext())));
        } catch (Throwable t) {
            call.reject("Could not read watchdog status.");
        }
    }

    @PluginMethod
    public void setWatchdog(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        boolean awake = call.getBoolean("screenAwake", false);
        KeepAliveWatchdog.configure(getContext(), enabled, awake, getActivity());
        try {
            call.resolve(JSObject.fromJSONObject(KeepAliveWatchdog.status(getContext())));
        } catch (Throwable t) {
            call.resolve();
        }
    }

    @PluginMethod
    public void setNotificationDebounce(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        boolean maskSecrets = call.getBoolean("maskSecrets", true);
        NotificationDebounceQueue.setMaskSecrets(maskSecrets);
        KeepAliveWatchdog.setNotifDebounceEnabled(getContext(), enabled);
        JSObject ret = new JSObject();
        ret.put("enabled", NotificationDebounceQueue.isEnabled());
        ret.put("maskSecrets", NotificationDebounceQueue.isMaskSecrets());
        call.resolve(ret);
    }

    @PluginMethod
    public void getQueuedNotifications(PluginCall call) {
        int limit = call.getInt("limit", 25);
        boolean drain = call.getBoolean("drain", false);
        JSONArray arr = drain ? NotificationDebounceQueue.drainBatches(limit) : NotificationDebounceQueue.peekBatches(limit);
        JSObject ret = new JSObject();
        ret.put("batches", arr);
        ret.put("pending", NotificationDebounceQueue.pendingCount());
        call.resolve(ret);
    }

    @PluginMethod
    public void clearQueuedNotifications(PluginCall call) {
        NotificationDebounceQueue.clear();
        call.resolve();
    }

    // --------------------------------------------------------- D. Local HTTP/WS JSON-RPC

    @PluginMethod
    public void rpcStatus(PluginCall call) {
        LocalJsonRpcServer srv = LocalJsonRpcServer.get(getContext());
        String token = PortalAuthTokenStore.readToken(getContext());
        JSObject ret = new JSObject();
        ret.put("running", srv.isRunning());
        ret.put("httpPort", LocalJsonRpcServer.HTTP_PORT);
        ret.put("wsPort", LocalJsonRpcServer.WS_PORT);
        ret.put("loopbackOnly", srv.isLoopbackOnly());
        ret.put("allowLan", KeepAliveWatchdog.isLanAllowed(getContext()));
        ret.put("hasToken", token != null && !token.isEmpty());
        call.resolve(ret);
    }

    @PluginMethod
    public void startRpc(PluginCall call) {
        boolean allowLan = call.getBoolean("allowLan", false);
        KeepAliveWatchdog.setLanAllowed(getContext(), allowLan);
        boolean ok = LocalJsonRpcServer.get(getContext()).start(allowLan);
        JSObject ret = new JSObject();
        ret.put("running", ok);
        ret.put("httpPort", LocalJsonRpcServer.HTTP_PORT);
        ret.put("wsPort", LocalJsonRpcServer.WS_PORT);
        ret.put("loopbackOnly", !allowLan);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopRpc(PluginCall call) {
        LocalJsonRpcServer.get(getContext()).stop();
        JSObject ret = new JSObject();
        ret.put("running", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void getRpcToken(PluginCall call) {
        String token = PortalAuthTokenStore.getOrCreateToken(getContext());
        JSObject ret = new JSObject();
        ret.put("token", token);
        call.resolve(ret);
    }

    @PluginMethod
    public void rotateRpcToken(PluginCall call) {
        String token = PortalAuthTokenStore.rotateToken(getContext());
        JSObject ret = new JSObject();
        ret.put("token", token);
        call.resolve(ret);
    }
}

package com.ultron.mobile.automation;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.Iterator;

/**
 * Module 1: reads incoming notifications (WhatsApp, Gmail, Instagram, system
 * apps and anything else) into a small in-memory ring buffer the assistant can
 * read through UltronAutomationPlugin.
 *
 * Privacy: nothing leaves the device by itself, the buffer is capped, the user
 * can clear it, and the service only runs when the user enabled notification
 * access in Android settings.
 */
public class UltronNotificationListener extends NotificationListenerService {

    private static final int MAX = 200;
    private static final ArrayDeque<JSONObject> RECENT = new ArrayDeque<>();
    private static volatile boolean connected = false;
    private static volatile Runnable hook = null;

    @Override
    public void onListenerConnected() {
        connected = true;
    }

    @Override
    public void onListenerDisconnected() {
        connected = false;
    }

    public static boolean isConnected() {
        return connected;
    }

    /** The plugin sets this to ping the WebView when a notification arrives. */
    public static void setHook(Runnable r) {
        hook = r;
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        JSONObject o = describe(sbn);
        if (o == null) return;
        synchronized (RECENT) {
            RECENT.addFirst(o);
            while (RECENT.size() > MAX) RECENT.removeLast();
        }
        NotificationDebounceQueue.enqueue(o);
        Runnable h = hook;
        if (h != null) h.run();
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        // Kept in the buffer on purpose: the assistant may still need to read it.
    }

    private static JSONObject describe(StatusBarNotification sbn) {
        try {
            Notification n = sbn.getNotification();
            if (n == null) return null;
            Bundle e = n.extras;
            String title = str(e.getCharSequence(Notification.EXTRA_TITLE));
            String text = str(e.getCharSequence(Notification.EXTRA_TEXT));
            String big = str(e.getCharSequence(Notification.EXTRA_BIG_TEXT));
            String sub = str(e.getCharSequence(Notification.EXTRA_SUB_TEXT));
            if (title.isEmpty() && text.isEmpty() && big.isEmpty()) return null;
            JSONObject o = new JSONObject();
            o.put("id", sbn.getKey());
            o.put("pkg", sbn.getPackageName());
            o.put("title", title);
            o.put("text", big.isEmpty() ? text : big);
            o.put("sub", sub);
            o.put("ts", sbn.getPostTime());
            o.put("ongoing", (n.flags & Notification.FLAG_ONGOING_EVENT) != 0);
            return o;
        } catch (Exception ex) {
            return null;
        }
    }

    private static String str(CharSequence c) {
        return c == null ? "" : c.toString();
    }

    /** Newest first. pkgFilter empty means every app. */
    public static JSONArray recent(int limit, String pkgFilter) {
        JSONArray out = new JSONArray();
        synchronized (RECENT) {
            Iterator<JSONObject> it = RECENT.iterator();
            while (it.hasNext() && out.length() < limit) {
                JSONObject o = it.next();
                if (pkgFilter != null && !pkgFilter.isEmpty() && !pkgFilter.equals(o.optString("pkg"))) continue;
                out.put(o);
            }
        }
        return out;
    }

    public static void clear() {
        synchronized (RECENT) {
            RECENT.clear();
        }
    }
}

package com.ultron.mobile.automation;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.CallLog;
import android.provider.ContactsContract;
import android.provider.Telephony;
import android.telephony.SmsManager;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * JARVIS ULTRA Phase 2 (Option B — Personal Sideload APK).
 *
 * Full Contacts, Phone Call, Call Log, and SMS bridge with runtime permission requests.
 * Safety:
 * - Always supports permissionless ACTION_DIAL and ACTION_SENDTO fallbacks.
 * - Direct ACTION_CALL / SmsManager.sendTextMessage are only invoked when explicitly
 *   requested by the TypeScript layer AFTER Sentinel confirmation.
 */
@CapacitorPlugin(
        name = "CallsSms",
        permissions = {
                @Permission(strings = {Manifest.permission.READ_CONTACTS}, alias = "contacts"),
                @Permission(strings = {Manifest.permission.CALL_PHONE}, alias = "callPhone"),
                @Permission(strings = {Manifest.permission.READ_CALL_LOG}, alias = "callLog"),
                @Permission(strings = {Manifest.permission.READ_SMS}, alias = "readSms"),
                @Permission(strings = {Manifest.permission.SEND_SMS}, alias = "sendSms"),
        }
)
public class CallsSmsPlugin extends Plugin {

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }

    private boolean has(String perm) {
        return ContextCompat.checkSelfPermission(getContext(), perm) == PackageManager.PERMISSION_GRANTED;
    }

    private JSObject buildStatus() {
        JSObject s = new JSObject();
        s.put("contacts", has(Manifest.permission.READ_CONTACTS));
        s.put("callPhone", has(Manifest.permission.CALL_PHONE));
        s.put("callLog", has(Manifest.permission.READ_CALL_LOG));
        s.put("readSms", has(Manifest.permission.READ_SMS));
        s.put("sendSms", has(Manifest.permission.SEND_SMS));
        return s;
    }

    @PluginMethod
    public void permissionStatus(PluginCall call) {
        call.resolve(buildStatus());
    }

    @PluginMethod
    public void requestAccess(PluginCall call) {
        String scope = call.getString("scope", "all");
        if ("contacts".equals(scope)) {
            requestPermissionForAlias("contacts", call, "onAccessResult");
        } else if ("callPhone".equals(scope)) {
            requestPermissionForAlias("callPhone", call, "onAccessResult");
        } else if ("callLog".equals(scope)) {
            requestPermissionForAlias("callLog", call, "onAccessResult");
        } else if ("readSms".equals(scope)) {
            requestPermissionForAlias("readSms", call, "onAccessResult");
        } else if ("sendSms".equals(scope)) {
            requestPermissionForAlias("sendSms", call, "onAccessResult");
        } else {
            requestPermissionForAliases(
                    new String[]{"contacts", "callPhone", "callLog", "readSms", "sendSms"},
                    call,
                    "onAccessResult"
            );
        }
    }

    @PermissionCallback
    private void onAccessResult(PluginCall call) {
        // Also surface raw Android grant state so UI updates immediately.
        JSObject ret = buildStatus();
        ret.put("contactsState", getPermissionState("contacts") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void searchContacts(PluginCall call) {
        if (!has(Manifest.permission.READ_CONTACTS)) {
            call.reject("Contacts permission off hai. Pehle Contacts allow karo.");
            return;
        }
        final String query = call.getString("query", "").trim().toLowerCase();
        final int limit = Math.max(1, Math.min(50, call.getInt("limit", 15)));
        call.setKeepAlive(true);
        worker.execute(() -> {
            JSArray out = new JSArray();
            Set<String> seen = new HashSet<>();
            String[] proj = new String[]{
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER,
                    ContactsContract.CommonDataKinds.Phone.TYPE
            };
            String sel = query.isEmpty()
                    ? null
                    : "LOWER(" + ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + ") LIKE ? OR "
                    + ContactsContract.CommonDataKinds.Phone.NUMBER + " LIKE ?";
            String[] args = query.isEmpty() ? null : new String[]{"%" + query + "%", "%" + query + "%"};
            try (Cursor c = getContext().getContentResolver().query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    proj, sel, args,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC")) {
                if (c != null) {
                    while (c.moveToNext() && out.length() < limit) {
                        String name = safeStr(c.getString(0));
                        String number = safeStr(c.getString(1));
                        int type = c.getInt(2);
                        String norm = name.toLowerCase() + "|" + number.replaceAll("[^0-9+]", "");
                        if (seen.contains(norm)) continue;
                        seen.add(norm);
                        JSObject row = new JSObject();
                        row.put("name", name.isEmpty() ? number : name);
                        row.put("number", number);
                        row.put("type", phoneTypeLabel(type));
                        out.put(row);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("contacts", out);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Contact search failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void dialOrCall(PluginCall call) {
        String raw = call.getString("number", "");
        String number = sanitizeNumber(raw);
        if (number.isEmpty()) {
            call.reject("Valid phone number nahi mila.");
            return;
        }
        boolean direct = call.getBoolean("direct", false);
        try {
            if (direct && has(Manifest.permission.CALL_PHONE)) {
                Intent i = new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + Uri.encode(number)));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                JSObject ret = new JSObject();
                ret.put("mode", "call");
                ret.put("number", number);
                call.resolve(ret);
                return;
            }
            Intent dial = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(number)));
            dial.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(dial);
            JSObject ret = new JSObject();
            ret.put("mode", "dial");
            ret.put("number", number);
            ret.put("reason", direct ? "CALL_PHONE permission missing, dialer opened." : "");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Call start nahi hua: " + e.getMessage());
        }
    }

    @PluginMethod
    public void recentCallLog(PluginCall call) {
        if (!has(Manifest.permission.READ_CALL_LOG)) {
            call.reject("Call Log permission off hai. Pehle Call Log allow karo.");
            return;
        }
        final int limit = Math.max(1, Math.min(80, call.getInt("limit", 20)));
        call.setKeepAlive(true);
        worker.execute(() -> {
            JSArray out = new JSArray();
            String[] proj = new String[]{
                    CallLog.Calls.CACHED_NAME,
                    CallLog.Calls.NUMBER,
                    CallLog.Calls.TYPE,
                    CallLog.Calls.DATE,
                    CallLog.Calls.DURATION
            };
            try (Cursor c = getContext().getContentResolver().query(
                    CallLog.Calls.CONTENT_URI,
                    proj, null, null,
                    CallLog.Calls.DATE + " DESC")) {
                if (c != null) {
                    while (c.moveToNext() && out.length() < limit) {
                        JSObject row = new JSObject();
                        String name = safeStr(c.getString(0));
                        String num = safeStr(c.getString(1));
                        row.put("name", name.isEmpty() ? num : name);
                        row.put("number", num);
                        row.put("type", callTypeLabel(c.getInt(2)));
                        row.put("date", c.getLong(3));
                        row.put("durationSec", c.getLong(4));
                        out.put(row);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("calls", out);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Call log read failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void readSms(PluginCall call) {
        if (!has(Manifest.permission.READ_SMS)) {
            call.reject("SMS Read permission off hai. Pehle Read SMS allow karo.");
            return;
        }
        final int limit = Math.max(1, Math.min(80, call.getInt("limit", 25)));
        final String query = call.getString("query", "").trim().toLowerCase();
        call.setKeepAlive(true);
        worker.execute(() -> {
            JSArray out = new JSArray();
            String[] proj = new String[]{
                    Telephony.Sms._ID,
                    Telephony.Sms.ADDRESS,
                    Telephony.Sms.BODY,
                    Telephony.Sms.DATE,
                    Telephony.Sms.TYPE,
                    Telephony.Sms.READ
            };
            try (Cursor c = getContext().getContentResolver().query(
                    Telephony.Sms.CONTENT_URI,
                    proj, null, null,
                    Telephony.Sms.DATE + " DESC")) {
                if (c != null) {
                    while (c.moveToNext() && out.length() < limit) {
                        String addr = safeStr(c.getString(1));
                        String body = safeStr(c.getString(2));
                        if (!query.isEmpty()
                                && !addr.toLowerCase().contains(query)
                                && !body.toLowerCase().contains(query)) {
                            continue;
                        }
                        JSObject row = new JSObject();
                        row.put("id", String.valueOf(c.getLong(0)));
                        row.put("address", addr);
                        row.put("body", body);
                        row.put("date", c.getLong(3));
                        row.put("type", c.getInt(4) == Telephony.Sms.MESSAGE_TYPE_SENT ? "sent" : "inbox");
                        row.put("read", c.getInt(5) == 1);
                        out.put(row);
                    }
                }
                JSObject ret = new JSObject();
                ret.put("messages", out);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("SMS read failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void sendSms(PluginCall call) {
        String number = sanitizeNumber(call.getString("number", ""));
        String body = safeStr(call.getString("body", ""));
        boolean direct = call.getBoolean("direct", false);
        if (number.isEmpty()) {
            call.reject("Valid phone number nahi mila.");
            return;
        }
        if (body.isEmpty()) {
            call.reject("SMS message khali hai.");
            return;
        }
        try {
            if (direct && has(Manifest.permission.SEND_SMS)) {
                SmsManager mgr = getSmsManager(getContext());
                ArrayList<String> parts = mgr.divideMessage(body);
                if (parts.size() > 1) {
                    mgr.sendMultipartTextMessage(number, null, parts, null, null);
                } else {
                    mgr.sendTextMessage(number, null, body, null, null);
                }
                JSObject ret = new JSObject();
                ret.put("mode", "sent");
                ret.put("number", number);
                call.resolve(ret);
                return;
            }
            Intent draft = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(number)));
            draft.putExtra("sms_body", body);
            draft.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(draft);
            JSObject ret = new JSObject();
            ret.put("mode", "draft");
            ret.put("number", number);
            ret.put("reason", direct ? "SEND_SMS permission missing, SMS app opened." : "");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("SMS bhejne me error: " + e.getMessage());
        }
    }

    @SuppressWarnings("deprecation")
    private static SmsManager getSmsManager(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            SmsManager m = ctx.getSystemService(SmsManager.class);
            if (m != null) return m;
        }
        return SmsManager.getDefault();
    }

    private static String sanitizeNumber(String raw) {
        if (raw == null) return "";
        String cleaned = raw.replaceAll("[^0-9+*#]", "");
        if (cleaned.replaceAll("[^0-9]", "").length() < 3) return "";
        return cleaned;
    }

    private static String safeStr(String s) {
        return s == null ? "" : s;
    }

    private static String callTypeLabel(int type) {
        switch (type) {
            case CallLog.Calls.INCOMING_TYPE: return "incoming";
            case CallLog.Calls.OUTGOING_TYPE: return "outgoing";
            case CallLog.Calls.MISSED_TYPE: return "missed";
            case CallLog.Calls.REJECTED_TYPE: return "rejected";
            default: return "other";
        }
    }

    private static String phoneTypeLabel(int type) {
        switch (type) {
            case ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE: return "mobile";
            case ContactsContract.CommonDataKinds.Phone.TYPE_HOME: return "home";
            case ContactsContract.CommonDataKinds.Phone.TYPE_WORK: return "work";
            default: return "other";
        }
    }
}

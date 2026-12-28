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
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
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
        return PermissionManagerPlugin.hasPermission(getContext(), perm);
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
        List<String> requested = new ArrayList<>();
        if ("contacts".equals(scope)) {
            if (!has(Manifest.permission.READ_CONTACTS)) requested.add("contacts");
        } else if ("callPhone".equals(scope)) {
            if (!has(Manifest.permission.CALL_PHONE)) requested.add("callPhone");
        } else if ("callLog".equals(scope)) {
            if (!has(Manifest.permission.READ_CALL_LOG)) requested.add("callLog");
        } else if ("readSms".equals(scope)) {
            if (!has(Manifest.permission.READ_SMS)) requested.add("readSms");
        } else if ("sendSms".equals(scope)) {
            if (!has(Manifest.permission.SEND_SMS)) requested.add("sendSms");
        } else {
            if (!has(Manifest.permission.READ_CONTACTS)) requested.add("contacts");
            if (!has(Manifest.permission.CALL_PHONE)) requested.add("callPhone");
            if (!has(Manifest.permission.READ_CALL_LOG)) requested.add("callLog");
            if (!has(Manifest.permission.READ_SMS)) requested.add("readSms");
            if (!has(Manifest.permission.SEND_SMS)) requested.add("sendSms");
        }
        if (requested.isEmpty()) {
            JSObject ret = buildStatus();
            ret.put("contactsState", has(Manifest.permission.READ_CONTACTS));
            call.resolve(ret);
            return;
        }
        if (requested.size() == 1) {
            requestPermissionForAlias(requested.get(0), call, "onAccessResult");
        } else {
            requestPermissionForAliases(requested.toArray(new String[0]), call, "onAccessResult");
        }
    }

    @PermissionCallback
    private void onAccessResult(PluginCall call) {
        // Also surface raw Android grant state so UI updates immediately.
        JSObject ret = buildStatus();
        ret.put("contactsState", getPermissionState("contacts") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    private static final Set<String> CONTACT_FILLERS = new HashSet<>(Arrays.asList(
            "ko", "ka", "ke", "ki", "ji", "bhai", "sir", "madam", "number", "num", "no",
            "phone", "mobile", "call", "dial", "lagao", "laga", "do", "karo", "milao",
            "please", "or", "aur", "and"
    ));

    private static String normalizeName(String raw) {
        if (raw == null) return "";
        return raw.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}\\s]", " ").replaceAll("\\s+", " ").trim();
    }

    private static List<String> contactTokens(String raw) {
        String norm = normalizeName(raw);
        if (norm.isEmpty()) return Collections.emptyList();
        List<String> all = new ArrayList<>();
        List<String> meaningful = new ArrayList<>();
        for (String w : norm.split(" ")) {
            if (w.length() < 2) continue;
            all.add(w);
            if (!CONTACT_FILLERS.contains(w)) meaningful.add(w);
        }
        return meaningful.isEmpty() ? all : meaningful;
    }

    private static int levenshtein(String a, String b) {
        int m = a.length(), n = b.length();
        int[] prev = new int[n + 1];
        int[] cur = new int[n + 1];
        for (int j = 0; j <= n; j++) prev[j] = j;
        for (int i = 1; i <= m; i++) {
            cur[0] = i;
            for (int j = 1; j <= n; j++) {
                int cost = a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1;
                cur[j] = Math.min(Math.min(prev[j] + 1, cur[j - 1] + 1), prev[j - 1] + cost);
            }
            int[] tmp = prev; prev = cur; cur = tmp;
        }
        return prev[n];
    }

    private static final class ScoredRow {
        final String name;
        final String number;
        final String type;
        final int score;
        final String matchedBy;

        ScoredRow(String name, String number, String type, int score, String matchedBy) {
            this.name = name;
            this.number = number;
            this.type = type;
            this.score = score;
            this.matchedBy = matchedBy;
        }
    }

    private static ScoredRow scoreRow(String rawQuery, String qNorm, String qDigits, List<String> qTokens, String name, String number, int type) {
        String nNorm = normalizeName(name);
        String nCompact = nNorm.replace(" ", "");
        String nDigits = number.replaceAll("[^0-9]", "");
        String label = phoneTypeLabel(type);
        if (rawQuery.isEmpty()) return new ScoredRow(name.isEmpty() ? number : name, number, label, 50, "exact");
        if (!qNorm.isEmpty() && nNorm.equals(qNorm)) return new ScoredRow(name, number, label, 100, "exact");
        if (qDigits.length() >= 4 && nDigits.contains(qDigits)) return new ScoredRow(name, number, label, 92, "exact");
        if (!qNorm.isEmpty() && qNorm.length() >= 3 && nNorm.startsWith(qNorm)) return new ScoredRow(name, number, label, 88, "exact");
        if (!qNorm.isEmpty() && qNorm.length() >= 3 && nNorm.contains(qNorm)) return new ScoredRow(name, number, label, 82, "exact");
        if (qTokens.isEmpty()) return null;

        String[] nTokens = nNorm.isEmpty() ? new String[0] : nNorm.split(" ");
        int exactHits = 0, subHits = 0, fuzzyHits = 0, score = 0;
        for (String qt : qTokens) {
            boolean matched = false;
            for (String nt : nTokens) {
                if (nt.equals(qt)) { exactHits++; score += 28; matched = true; break; }
            }
            if (matched) continue;
            for (String nt : nTokens) {
                if (nt.startsWith(qt) || (qt.length() >= 3 && nt.contains(qt))) {
                    subHits++; score += 20; matched = true; break;
                }
            }
            if (!matched && qt.length() >= 3 && nCompact.contains(qt)) {
                subHits++; score += 20; matched = true;
            }
            if (matched) continue;
            int maxDist = qt.length() >= 6 ? 2 : qt.length() >= 4 ? 1 : 0;
            if (maxDist > 0) {
                for (String nt : nTokens) {
                    if (nt.length() >= 3 && levenshtein(qt, nt) <= maxDist) {
                        fuzzyHits++; score += 14; break;
                    }
                }
            }
        }
        int totalHits = exactHits + subHits + fuzzyHits;
        if (totalHits == 0) return null;
        if (exactHits + subHits == qTokens.size()) {
            return new ScoredRow(name, number, label, Math.max(72, score + 16), "tokens");
        }
        if (totalHits == qTokens.size()) {
            return new ScoredRow(name, number, label, Math.max(52, score + 10), "fuzzy");
        }
        return new ScoredRow(name, number, label, score, "fuzzy");
    }

    @PluginMethod
    public void searchContacts(PluginCall call) {
        if (!has(Manifest.permission.READ_CONTACTS)) {
            call.reject("Contacts permission off hai. Pehle Contacts allow karo.");
            return;
        }
        final String query = call.getString("query", "").trim().toLowerCase(Locale.ROOT);
        final String qNorm = normalizeName(query);
        final String qDigits = query.replaceAll("[^0-9]", "");
        final List<String> qTokens = contactTokens(query);
        final int limit = Math.max(1, Math.min(50, call.getInt("limit", 15)));
        call.setKeepAlive(true);
        worker.execute(() -> {
            List<ScoredRow> scored = new ArrayList<>();
            Set<String> seen = new HashSet<>();
            String[] proj = new String[]{
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER,
                    ContactsContract.CommonDataKinds.Phone.TYPE
            };
            // Always scan cleanly when searching by name so multi-token queries
            // like "Amit basket" still find "Amit Big Basket" or minor STT typos.
            try (Cursor c = getContext().getContentResolver().query(
                    ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                    proj, null, null,
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC")) {
                if (c != null) {
                    while (c.moveToNext()) {
                        String name = safeStr(c.getString(0));
                        String number = safeStr(c.getString(1));
                        int type = c.getInt(2);
                        String normKey = name.toLowerCase(Locale.ROOT) + "|" + number.replaceAll("[^0-9+]", "");
                        if (seen.contains(normKey)) continue;
                        ScoredRow row = scoreRow(query, qNorm, qDigits, qTokens, name, number, type);
                        if (row == null) continue;
                        seen.add(normKey);
                        scored.add(row);
                        if (query.isEmpty() && scored.size() >= limit) break;
                    }
                }
                Collections.sort(scored, (a, b) -> {
                    int cmp = Integer.compare(b.score, a.score);
                    return cmp != 0 ? cmp : a.name.compareToIgnoreCase(b.name);
                });
                JSArray out = new JSArray();
                int take = Math.min(limit, scored.size());
                for (int i = 0; i < take; i++) {
                    ScoredRow r = scored.get(i);
                    JSObject row = new JSObject();
                    row.put("name", r.name.isEmpty() ? r.number : r.name);
                    row.put("number", r.number);
                    row.put("type", r.type);
                    row.put("score", r.score);
                    row.put("matchedBy", r.matchedBy);
                    out.put(row);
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

package com.ultron.mobile.automation;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * BrainMemoryPlugin: the assistant's persistent notes / knowledge vault.
 *
 * Backed by SQLite (MemoryDb) on Android and by IndexedDB (localStorage in
 * tests) in the web layer. Raw passwords are never accepted here - the
 * put() call strips obvious secret keys and points the caller at SecureKeys.
 */
@CapacitorPlugin(name = "BrainMemory")
public class BrainMemoryPlugin extends Plugin {

    private MemoryDb db;

    @Override
    public void load() {
        db = new MemoryDb(getContext());
    }

    private static boolean looksLikeSecret(String title, String body) {
        String all = (title + " " + body).toLowerCase();
        return all.contains("password:") || all.contains("password =") || all.contains("पासवर्ड")
                || all.matches("(?s).*\\b(otp|pin)\\s*[:=]\\s*\\d{4,8}\\b.*");
    }

    @PluginMethod
    public void put(PluginCall call) {
        String title = call.getString("title", "");
        String body = call.getString("body", "");
        if (looksLikeSecret(title, body)) {
            call.reject("Yahan password/OTP/PIN save nahi hota. Use the secure key store (Settings > Secrets).");
            return;
        }
        try {
            String tags = "";
            JSArray t = call.getArray("tags");
            if (t != null) {
                StringBuilder tb = new StringBuilder();
                for (int i = 0; i < t.length(); i++) {
                    if (tb.length() > 0) tb.append(' ');
                    tb.append(t.optString(i));
                }
                tags = tb.toString();
            }
            org.json.JSONObject m = db.put(call.getString("id", ""), call.getString("kind", "note"), title, body, tags);
            JSObject ret = new JSObject();
            ret.put("memory", m);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save to the memory brain.", e);
        }
    }

    @PluginMethod
    public void get(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("memory", db.get(call.getString("id", "")));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read the memory brain.", e);
        }
    }

    @PluginMethod
    public void all(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("memories", db.all(call.getInt("limit", 200), call.getString("kind", "")));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read the memory brain.", e);
        }
    }

    @PluginMethod
    public void search(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("memories", db.search(call.getString("query", ""), call.getInt("limit", 20)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not search the memory brain.", e);
        }
    }

    @PluginMethod
    public void delete(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("deleted", db.delete(call.getString("id", "")));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not delete that memory.", e);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        db.clear();
        call.resolve();
    }

    @PluginMethod
    public void stats(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("count", db.count());
        ret.put("db", "sqlite:ultron-memory.db");
        call.resolve(ret);
    }

    // --------------------------------------------------- Per-Agent Adaptive Memory
    @PluginMethod
    public void putAgentMemory(PluginCall call) {
        String agentId = call.getString("agentId", "jarvis");
        String title = call.getString("title", "");
        String body = call.getString("body", "");
        if (looksLikeSecret(title, body)) {
            call.reject("Password/OTP/PIN agent memory me save nahi hota.");
            return;
        }
        try {
            org.json.JSONObject m = db.putAgent(
                    call.getString("id", ""),
                    agentId,
                    call.getString("kind", "habit"),
                    title,
                    body,
                    call.getString("tags", "")
            );
            JSObject ret = new JSObject();
            ret.put("memory", m);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save agent memory.", e);
        }
    }

    @PluginMethod
    public void allAgentMemory(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("memories", db.allAgent(call.getString("agentId", "jarvis"), call.getInt("limit", 40)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read agent memory.", e);
        }
    }

    @PluginMethod
    public void searchAgentMemory(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("memories", db.searchAgent(
                    call.getString("agentId", "jarvis"),
                    call.getString("query", ""),
                    call.getInt("limit", 12)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not search agent memory.", e);
        }
    }

    @PluginMethod
    public void clearAgentMemory(PluginCall call) {
        db.clearAgent(call.getString("agentId", "jarvis"));
        call.resolve();
    }
}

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

    // --------------------------------------------------- War Room Tasks & Board
    @PluginMethod
    public void putAgentTask(PluginCall call) {
        String taskTitle = call.getString("taskTitle", "");
        String result = call.getString("result", "");
        if (looksLikeSecret(taskTitle, result)) {
            call.reject("Password/OTP/PIN task me save nahi hota.");
            return;
        }
        try {
            org.json.JSONObject task = db.putAgentTask(
                    call.getString("id", ""),
                    call.getString("agentId", "jarvis"),
                    taskTitle,
                    call.getString("dueTime", ""),
                    call.getString("status", "pending"),
                    result,
                    call.getBoolean("requiresApproval", false),
                    call.getString("source", "war_room")
            );
            JSObject ret = new JSObject();
            ret.put("task", task);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save agent task.", e);
        }
    }

    @PluginMethod
    public void listAgentTasks(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("tasks", db.listAgentTasks(
                    call.getString("agentId", ""),
                    call.getString("status", ""),
                    call.getInt("limit", 60)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list agent tasks.", e);
        }
    }

    @PluginMethod
    public void updateAgentTaskStatus(PluginCall call) {
        try {
            org.json.JSONObject task = db.updateAgentTaskStatus(
                    call.getString("id", ""),
                    call.getString("status", "done"),
                    call.getString("result", ""));
            JSObject ret = new JSObject();
            ret.put("task", task);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not update agent task.", e);
        }
    }

    @PluginMethod
    public void deleteAgentTask(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("deleted", db.deleteAgentTask(call.getString("id", "")));
        call.resolve(ret);
    }

    @PluginMethod
    public void postAgentBoard(PluginCall call) {
        String message = call.getString("message", "");
        if (looksLikeSecret(message, "")) {
            call.reject("Password/OTP/PIN agent board par post nahi hota.");
            return;
        }
        try {
            org.json.JSONObject entry = db.postAgentBoard(
                    call.getString("id", ""),
                    call.getString("sessionId", "general"),
                    call.getString("agentId", "jarvis"),
                    call.getString("kind", "note"),
                    message,
                    call.getInt("round", 0)
            );
            JSObject ret = new JSObject();
            ret.put("entry", entry);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not post to agent board.", e);
        }
    }

    @PluginMethod
    public void listAgentBoard(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("entries", db.listAgentBoard(
                    call.getString("sessionId", ""),
                    call.getInt("limit", 80)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read agent board.", e);
        }
    }

    @PluginMethod
    public void clearAgentBoard(PluginCall call) {
        db.clearAgentBoard(call.getString("sessionId", ""));
        call.resolve();
    }

    // --------------------------------------------------- Knowledge Base / RAG
    @PluginMethod
    public void putKnowledgeChunk(PluginCall call) {
        String title = call.getString("title", "");
        String content = call.getString("content", "");
        if (looksLikeSecret(title, content)) {
            call.reject("Password/OTP/PIN knowledge base me save nahi hota.");
            return;
        }
        try {
            org.json.JSONObject chunk = db.putKnowledgeChunk(
                    call.getString("id", ""),
                    title,
                    call.getString("source", ""),
                    call.getString("tags", ""),
                    call.getString("agentId", "all"),
                    content
            );
            JSObject ret = new JSObject();
            ret.put("chunk", chunk);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save knowledge chunk.", e);
        }
    }

    @PluginMethod
    public void listKnowledgeChunks(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("chunks", db.listKnowledgeChunks(
                    call.getString("agentId", ""),
                    call.getInt("limit", 120)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list knowledge chunks.", e);
        }
    }

    @PluginMethod
    public void searchKnowledgeChunks(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("chunks", db.searchKnowledgeChunks(
                    call.getString("query", ""),
                    call.getString("agentId", ""),
                    call.getInt("limit", 12)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not search knowledge chunks.", e);
        }
    }

    @PluginMethod
    public void deleteKnowledgeChunk(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("deleted", db.deleteKnowledgeChunk(call.getString("id", "")));
        call.resolve(ret);
    }

    @PluginMethod
    public void clearKnowledgeChunks(PluginCall call) {
        db.clearKnowledgeChunks(call.getString("source", ""));
        call.resolve();
    }

    // --------------------------------------------------- Explicit Permanent Memory (`permanent_memory`)
    @PluginMethod
    public void putPermanentMemory(PluginCall call) {
        String content = call.getString("content", "");
        String sourceTurn = call.getString("sourceTurn", "");
        if (looksLikeSecret(content, sourceTurn)) {
            call.reject("Password/OTP/PIN permanent memory me save nahi hota. SecureKeys use karo.");
            return;
        }
        try {
            org.json.JSONObject entry = db.putPermanentMemory(
                    call.getString("id", ""),
                    content,
                    call.getString("category", "fact"),
                    call.getString("agentId", "all"),
                    sourceTurn,
                    call.getBoolean("isPinned", true),
                    call.getString("tags", "")
            );
            JSObject ret = new JSObject();
            ret.put("entry", entry);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save permanent memory.", e);
        }
    }

    @PluginMethod
    public void listPermanentMemory(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("entries", db.listPermanentMemory(call.getInt("limit", 100)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list permanent memory.", e);
        }
    }

    @PluginMethod
    public void searchPermanentMemory(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("entries", db.searchPermanentMemory(call.getString("query", ""), call.getInt("limit", 20)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not search permanent memory.", e);
        }
    }

    @PluginMethod
    public void deletePermanentMemory(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("deleted", db.deletePermanentMemory(call.getString("id", "")));
        call.resolve(ret);
    }

    // --------------------------------------------------- Project Status Logs (`project_status_logs`)
    @PluginMethod
    public void putProjectStatusLog(PluginCall call) {
        String instruction = call.getString("instruction", "");
        String statusSummary = call.getString("statusSummary", "");
        if (looksLikeSecret(instruction, statusSummary)) {
            call.reject("Password/OTP/PIN project log me save nahi hota.");
            return;
        }
        try {
            org.json.JSONObject log = db.putProjectStatusLog(
                    call.getString("id", ""),
                    call.getString("project", "default"),
                    call.getString("targetApp", "antigem"),
                    instruction,
                    statusSummary,
                    call.getString("doneItems", ""),
                    call.getString("pendingItems", ""),
                    call.getBoolean("notebookSynced", false)
            );
            JSObject ret = new JSObject();
            ret.put("log", log);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save project status log.", e);
        }
    }

    @PluginMethod
    public void listProjectStatusLogs(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("logs", db.listProjectStatusLogs(call.getString("project", ""), call.getInt("limit", 40)));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not list project status logs.", e);
        }
    }

    @PluginMethod
    public void deleteProjectStatusLog(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("deleted", db.deleteProjectStatusLog(call.getString("id", "")));
        call.resolve(ret);
    }
}

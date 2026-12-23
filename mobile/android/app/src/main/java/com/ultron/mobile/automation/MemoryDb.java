package com.ultron.mobile.automation;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.UUID;

/**
 * The persistent "memory brain": one small SQLite table for notes, tasks,
 * reminders, ideas, project configs, checklists and learned rules.
 *
 * It never stores passwords. Secrets belong to SecureKeysPlugin (Keystore).
 */
public class MemoryDb extends SQLiteOpenHelper {

    private static final String NAME = "ultron-memory.db";
    private static final int VERSION = 6;

    public MemoryDb(Context c) {
        super(c, NAME, null, VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE memories (" +
                "id TEXT PRIMARY KEY," +
                "kind TEXT NOT NULL," +
                "title TEXT NOT NULL," +
                "body TEXT NOT NULL," +
                "tags TEXT NOT NULL DEFAULT ''," +
                "created INTEGER NOT NULL," +
                "updated INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX memories_kind ON memories(kind)");
        db.execSQL("CREATE INDEX memories_updated ON memories(updated)");
        createAgentTable(db);
        createWorkspaceTables(db);
        createKnowledgeTable(db);
        createV6Tables(db);
    }

    private static void createAgentTable(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS agent_memory (" +
                "id TEXT PRIMARY KEY," +
                "agent_id TEXT NOT NULL," +
                "kind TEXT NOT NULL," +
                "title TEXT NOT NULL," +
                "body TEXT NOT NULL," +
                "tags TEXT NOT NULL DEFAULT ''," +
                "created INTEGER NOT NULL," +
                "updated INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS agent_memory_agent ON agent_memory(agent_id, updated)");
    }

    private static void createWorkspaceTables(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS agent_tasks (" +
                "id TEXT PRIMARY KEY," +
                "agent_id TEXT NOT NULL," +
                "task_title TEXT NOT NULL," +
                "due_time TEXT NOT NULL DEFAULT ''," +
                "status TEXT NOT NULL DEFAULT 'pending'," +
                "result TEXT NOT NULL DEFAULT ''," +
                "requires_approval INTEGER NOT NULL DEFAULT 0," +
                "source TEXT NOT NULL DEFAULT 'war_room'," +
                "created INTEGER NOT NULL," +
                "updated INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS agent_tasks_agent ON agent_tasks(agent_id, status, updated)");

        db.execSQL("CREATE TABLE IF NOT EXISTS agent_board (" +
                "id TEXT PRIMARY KEY," +
                "session_id TEXT NOT NULL DEFAULT 'general'," +
                "agent_id TEXT NOT NULL," +
                "kind TEXT NOT NULL DEFAULT 'note'," +
                "message TEXT NOT NULL," +
                "round INTEGER NOT NULL DEFAULT 0," +
                "created INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS agent_board_created ON agent_board(created DESC)");
    }

    private static void createKnowledgeTable(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS knowledge_chunks (" +
                "id TEXT PRIMARY KEY," +
                "title TEXT NOT NULL," +
                "source TEXT NOT NULL," +
                "tags TEXT NOT NULL DEFAULT ''," +
                "agent_id TEXT NOT NULL DEFAULT 'all'," +
                "content TEXT NOT NULL," +
                "created INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS knowledge_agent_created ON knowledge_chunks(agent_id, created DESC)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) {
            createAgentTable(db);
        }
        if (oldVersion < 3) {
            createWorkspaceTables(db);
        }
        if (oldVersion < 4) {
            createKnowledgeTable(db);
        }
        if (oldVersion < 5) {
            migrateMemoryAgentToHacker(db);
        }
        if (oldVersion < 6) {
            createV6Tables(db);
        }
    }

    private static void createV6Tables(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS permanent_memory (" +
                "id TEXT PRIMARY KEY," +
                "content TEXT NOT NULL," +
                "category TEXT NOT NULL DEFAULT 'fact'," +
                "agent_id TEXT NOT NULL DEFAULT 'all'," +
                "source_turn TEXT NOT NULL DEFAULT ''," +
                "is_pinned INTEGER NOT NULL DEFAULT 1," +
                "tags TEXT NOT NULL DEFAULT ''," +
                "created INTEGER NOT NULL," +
                "updated INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS permanent_memory_updated ON permanent_memory(is_pinned DESC, updated DESC)");

        db.execSQL("CREATE TABLE IF NOT EXISTS project_status_logs (" +
                "id TEXT PRIMARY KEY," +
                "project TEXT NOT NULL," +
                "target_app TEXT NOT NULL," +
                "instruction TEXT NOT NULL DEFAULT ''," +
                "status_summary TEXT NOT NULL," +
                "done_items TEXT NOT NULL DEFAULT ''," +
                "pending_items TEXT NOT NULL DEFAULT ''," +
                "notebook_synced INTEGER NOT NULL DEFAULT 0," +
                "created INTEGER NOT NULL," +
                "updated INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS project_status_updated ON project_status_logs(updated DESC)");
    }

    /**
     * Cleanly renames legacy `agent_id = 'memory'` rows to `'hacker'` without
     * losing any saved memories, knowledge chunks, tasks, or board transcripts.
     */
    private static void migrateMemoryAgentToHacker(SQLiteDatabase db) {
        try {
            db.execSQL("UPDATE agent_memory SET agent_id = 'hacker' WHERE lower(agent_id) = 'memory'");
        } catch (Exception ignored) {
        }
        try {
            db.execSQL("UPDATE knowledge_chunks SET agent_id = 'hacker' WHERE lower(agent_id) = 'memory'");
        } catch (Exception ignored) {
        }
        try {
            db.execSQL("UPDATE agent_tasks SET agent_id = 'hacker' WHERE lower(agent_id) = 'memory'");
        } catch (Exception ignored) {
        }
        try {
            db.execSQL("UPDATE agent_board SET agent_id = 'hacker' WHERE lower(agent_id) = 'memory'");
        } catch (Exception ignored) {
        }
    }

    private static JSONObject row(Cursor c) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0));
        o.put("kind", c.getString(1));
        o.put("title", c.getString(2));
        o.put("body", c.getString(3));
        o.put("tags", c.getString(4));
        o.put("created", c.getLong(5));
        o.put("updated", c.getLong(6));
        return o;
    }

    public JSONObject put(String id, String kind, String title, String body, String tags) throws Exception {
        long now = System.currentTimeMillis();
        String realId = id == null || id.isEmpty() ? UUID.randomUUID().toString() : id;
        ContentValues v = new ContentValues();
        v.put("kind", kind);
        v.put("title", title);
        v.put("body", body);
        v.put("tags", tags);
        v.put("updated", now);
        SQLiteDatabase db = getWritableDatabase();
        int updated = db.update("memories", v, "id = ?", new String[]{realId});
        if (updated == 0) {
            v.put("id", realId);
            v.put("created", now);
            db.insert("memories", null, v);
        }
        return get(realId);
    }

    public JSONObject get(String id) throws Exception {
        try (Cursor c = getReadableDatabase().query("memories", null, "id = ?", new String[]{id}, null, null, null)) {
            return c.moveToFirst() ? row(c) : null;
        }
    }

    public JSONArray all(int limit, String kind) throws Exception {
        String where = kind == null || kind.isEmpty() ? null : "kind = ?";
        String[] args = where == null ? null : new String[]{kind};
        return read(limit, where, args, null);
    }

    public JSONArray search(String q, int limit) throws Exception {
        String like = "%" + (q == null ? "" : q) + "%";
        return read(limit, "title LIKE ? OR body LIKE ? OR tags LIKE ?", new String[]{like, like, like}, null);
    }

    private JSONArray read(int limit, String where, String[] args, String order) throws Exception {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query("memories", null, where, args, null, null, "updated DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(row(c));
        }
        return out;
    }

    public int delete(String id) {
        return getWritableDatabase().delete("memories", "id = ?", new String[]{id});
    }

    public void clear() {
        getWritableDatabase().delete("memories", null, null);
    }

    public int count() {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM memories", null)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    // ------------------------------------------------------ Per-Agent Adaptive Memory
    private static JSONObject agentRow(Cursor c) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0));
        o.put("agentId", c.getString(1));
        o.put("kind", c.getString(2));
        o.put("title", c.getString(3));
        o.put("body", c.getString(4));
        o.put("tags", c.getString(5));
        o.put("created", c.getLong(6));
        o.put("updated", c.getLong(7));
        return o;
    }

    public JSONObject putAgent(String id, String agentId, String kind, String title, String body, String tags) throws Exception {
        long now = System.currentTimeMillis();
        String realId = id == null || id.isEmpty() ? UUID.randomUUID().toString() : id;
        ContentValues v = new ContentValues();
        v.put("agent_id", agentId);
        v.put("kind", kind);
        v.put("title", title);
        v.put("body", body);
        v.put("tags", tags);
        v.put("updated", now);
        SQLiteDatabase db = getWritableDatabase();
        int updated = db.update("agent_memory", v, "id = ?", new String[]{realId});
        if (updated == 0) {
            v.put("id", realId);
            v.put("created", now);
            db.insert("agent_memory", null, v);
        }
        try (Cursor c = db.query("agent_memory", null, "id = ?", new String[]{realId}, null, null, null)) {
            return c.moveToFirst() ? agentRow(c) : null;
        }
    }

    public JSONArray allAgent(String agentId, int limit) throws Exception {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "agent_memory", null, "agent_id = ?", new String[]{agentId}, null, null,
                "updated DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(agentRow(c));
        }
        return out;
    }

    public JSONArray searchAgent(String agentId, String q, int limit) throws Exception {
        String like = "%" + (q == null ? "" : q) + "%";
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "agent_memory", null,
                "agent_id = ? AND (title LIKE ? OR body LIKE ? OR tags LIKE ?)",
                new String[]{agentId, like, like, like}, null, null,
                "updated DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(agentRow(c));
        }
        return out;
    }

    public void clearAgent(String agentId) {
        getWritableDatabase().delete("agent_memory", "agent_id = ?", new String[]{agentId});
    }

    // ------------------------------------------------------ War Room Tasks (`agent_tasks`)
    private static JSONObject taskRow(Cursor c) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0));
        o.put("agentId", c.getString(1));
        o.put("taskTitle", c.getString(2));
        o.put("dueTime", c.getString(3));
        o.put("status", c.getString(4));
        o.put("result", c.getString(5));
        o.put("requiresApproval", c.getInt(6) != 0);
        o.put("source", c.getString(7));
        o.put("created", c.getLong(8));
        o.put("updated", c.getLong(9));
        return o;
    }

    public JSONObject putAgentTask(
            String id, String agentId, String taskTitle, String dueTime,
            String status, String result, boolean requiresApproval, String source) throws Exception {
        long now = System.currentTimeMillis();
        String realId = id == null || id.isEmpty() ? UUID.randomUUID().toString() : id;
        ContentValues v = new ContentValues();
        v.put("agent_id", agentId);
        v.put("task_title", taskTitle);
        v.put("due_time", dueTime == null ? "" : dueTime);
        v.put("status", status == null || status.isEmpty() ? "pending" : status);
        v.put("result", result == null ? "" : result);
        v.put("requires_approval", requiresApproval ? 1 : 0);
        v.put("source", source == null || source.isEmpty() ? "war_room" : source);
        v.put("updated", now);
        SQLiteDatabase db = getWritableDatabase();
        int updated = db.update("agent_tasks", v, "id = ?", new String[]{realId});
        if (updated == 0) {
            v.put("id", realId);
            v.put("created", now);
            db.insert("agent_tasks", null, v);
        }
        try (Cursor c = db.query("agent_tasks", null, "id = ?", new String[]{realId}, null, null, null)) {
            return c.moveToFirst() ? taskRow(c) : null;
        }
    }

    public JSONArray listAgentTasks(String agentId, String status, int limit) throws Exception {
        StringBuilder where = new StringBuilder();
        java.util.ArrayList<String> args = new java.util.ArrayList<>();
        if (agentId != null && !agentId.isEmpty()) {
            where.append("agent_id = ?");
            args.add(agentId);
        }
        if (status != null && !status.isEmpty()) {
            if (where.length() > 0) where.append(" AND ");
            where.append("status = ?");
            args.add(status);
        }
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "agent_tasks",
                null,
                where.length() == 0 ? null : where.toString(),
                args.isEmpty() ? null : args.toArray(new String[0]),
                null, null,
                "updated DESC",
                String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(taskRow(c));
        }
        return out;
    }

    public JSONObject updateAgentTaskStatus(String id, String status, String result) throws Exception {
        if (id == null || id.isEmpty()) return null;
        ContentValues v = new ContentValues();
        v.put("status", status == null || status.isEmpty() ? "done" : status);
        if (result != null) v.put("result", result);
        v.put("updated", System.currentTimeMillis());
        SQLiteDatabase db = getWritableDatabase();
        db.update("agent_tasks", v, "id = ?", new String[]{id});
        try (Cursor c = db.query("agent_tasks", null, "id = ?", new String[]{id}, null, null, null)) {
            return c.moveToFirst() ? taskRow(c) : null;
        }
    }

    public int deleteAgentTask(String id) {
        return getWritableDatabase().delete("agent_tasks", "id = ?", new String[]{id});
    }

    // ------------------------------------------------------ Shared Agent Board (`agent_board`)
    private static JSONObject boardRow(Cursor c) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0));
        o.put("sessionId", c.getString(1));
        o.put("agentId", c.getString(2));
        o.put("kind", c.getString(3));
        o.put("message", c.getString(4));
        o.put("round", c.getInt(5));
        o.put("created", c.getLong(6));
        return o;
    }

    public JSONObject postAgentBoard(
            String id, String sessionId, String agentId, String kind, String message, int round) throws Exception {
        long now = System.currentTimeMillis();
        String realId = id == null || id.isEmpty() ? UUID.randomUUID().toString() : id;
        ContentValues v = new ContentValues();
        v.put("id", realId);
        v.put("session_id", sessionId == null || sessionId.isEmpty() ? "general" : sessionId);
        v.put("agent_id", agentId == null || agentId.isEmpty() ? "jarvis" : agentId);
        v.put("kind", kind == null || kind.isEmpty() ? "note" : kind);
        v.put("message", message == null ? "" : message);
        v.put("round", round);
        v.put("created", now);
        SQLiteDatabase db = getWritableDatabase();
        db.insertWithOnConflict("agent_board", null, v, SQLiteDatabase.CONFLICT_REPLACE);
        try (Cursor c = db.query("agent_board", null, "id = ?", new String[]{realId}, null, null, null)) {
            return c.moveToFirst() ? boardRow(c) : null;
        }
    }

    public JSONArray listAgentBoard(String sessionId, int limit) throws Exception {
        String where = sessionId == null || sessionId.isEmpty() ? null : "session_id = ?";
        String[] args = where == null ? null : new String[]{sessionId};
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "agent_board", null, where, args, null, null,
                "created DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(boardRow(c));
        }
        return out;
    }

    public void clearAgentBoard(String sessionId) {
        SQLiteDatabase db = getWritableDatabase();
        if (sessionId == null || sessionId.isEmpty()) {
            db.delete("agent_board", null, null);
        } else {
            db.delete("agent_board", "session_id = ?", new String[]{sessionId});
        }
    }

    // ------------------------------------------------------ Knowledge Base / RAG (`knowledge_chunks`)
    private static JSONObject knowledgeRow(Cursor c) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0));
        o.put("title", c.getString(1));
        o.put("source", c.getString(2));
        o.put("tags", c.getString(3));
        o.put("agentId", c.getString(4));
        o.put("content", c.getString(5));
        o.put("created", c.getLong(6));
        return o;
    }

    public JSONObject putKnowledgeChunk(
            String id, String title, String source, String tags, String agentId, String content) throws Exception {
        long now = System.currentTimeMillis();
        String realId = id == null || id.isEmpty() ? UUID.randomUUID().toString() : id;
        ContentValues v = new ContentValues();
        v.put("id", realId);
        v.put("title", title == null ? "" : title);
        v.put("source", source == null ? "" : source);
        v.put("tags", tags == null ? "" : tags);
        v.put("agent_id", agentId == null || agentId.isEmpty() ? "all" : agentId);
        v.put("content", content == null ? "" : content);
        v.put("created", now);
        SQLiteDatabase db = getWritableDatabase();
        db.insertWithOnConflict("knowledge_chunks", null, v, SQLiteDatabase.CONFLICT_REPLACE);
        try (Cursor c = db.query("knowledge_chunks", null, "id = ?", new String[]{realId}, null, null, null)) {
            return c.moveToFirst() ? knowledgeRow(c) : null;
        }
    }

    public JSONArray listKnowledgeChunks(String agentId, int limit) throws Exception {
        boolean filter = agentId != null && !agentId.isEmpty() && !"all".equalsIgnoreCase(agentId);
        String where = filter ? "(agent_id = ? OR agent_id = 'all')" : null;
        String[] args = filter ? new String[]{agentId} : null;
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "knowledge_chunks", null, where, args, null, null,
                "created DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(knowledgeRow(c));
        }
        return out;
    }

    public JSONArray searchKnowledgeChunks(String query, String agentId, int limit) throws Exception {
        String like = "%" + (query == null ? "" : query.trim()) + "%";
        boolean filter = agentId != null && !agentId.isEmpty() && !"all".equalsIgnoreCase(agentId);
        String where = filter
                ? "(agent_id = ? OR agent_id = 'all') AND (title LIKE ? OR source LIKE ? OR tags LIKE ? OR content LIKE ?)"
                : "(title LIKE ? OR source LIKE ? OR tags LIKE ? OR content LIKE ?)";
        String[] args = filter
                ? new String[]{agentId, like, like, like, like}
                : new String[]{like, like, like, like};
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "knowledge_chunks", null, where, args, null, null,
                "created DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(knowledgeRow(c));
        }
        return out;
    }

    public int deleteKnowledgeChunk(String id) {
        return getWritableDatabase().delete("knowledge_chunks", "id = ?", new String[]{id});
    }

    public void clearKnowledgeChunks(String source) {
        SQLiteDatabase db = getWritableDatabase();
        if (source == null || source.isEmpty()) db.delete("knowledge_chunks", null, null);
        else db.delete("knowledge_chunks", "source = ?", new String[]{source});
    }

    // ------------------------------------------------------ Explicit Permanent Memory (`permanent_memory`)
    private static JSONObject permanentRow(Cursor c) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0));
        o.put("content", c.getString(1));
        o.put("category", c.getString(2));
        o.put("agentId", c.getString(3));
        o.put("sourceTurn", c.getString(4));
        o.put("isPinned", c.getInt(5) != 0);
        o.put("tags", c.getString(6));
        o.put("created", c.getLong(7));
        o.put("updated", c.getLong(8));
        return o;
    }

    public JSONObject putPermanentMemory(
            String id, String content, String category, String agentId,
            String sourceTurn, boolean isPinned, String tags) throws Exception {
        long now = System.currentTimeMillis();
        String realId = id == null || id.isEmpty() ? UUID.randomUUID().toString() : id;
        ContentValues v = new ContentValues();
        v.put("content", content == null ? "" : content);
        v.put("category", category == null || category.isEmpty() ? "fact" : category);
        v.put("agent_id", agentId == null || agentId.isEmpty() ? "all" : agentId);
        v.put("source_turn", sourceTurn == null ? "" : sourceTurn);
        v.put("is_pinned", isPinned ? 1 : 0);
        v.put("tags", tags == null ? "" : tags);
        v.put("updated", now);
        SQLiteDatabase db = getWritableDatabase();
        int updated = db.update("permanent_memory", v, "id = ?", new String[]{realId});
        if (updated == 0) {
            v.put("id", realId);
            v.put("created", now);
            db.insert("permanent_memory", null, v);
        }
        try (Cursor c = db.query("permanent_memory", null, "id = ?", new String[]{realId}, null, null, null)) {
            return c.moveToFirst() ? permanentRow(c) : null;
        }
    }

    public JSONArray listPermanentMemory(int limit) throws Exception {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "permanent_memory", null, null, null, null, null,
                "is_pinned DESC, updated DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(permanentRow(c));
        }
        return out;
    }

    public JSONArray searchPermanentMemory(String query, int limit) throws Exception {
        String like = "%" + (query == null ? "" : query.trim()) + "%";
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "permanent_memory", null,
                "content LIKE ? OR category LIKE ? OR tags LIKE ? OR source_turn LIKE ?",
                new String[]{like, like, like, like}, null, null,
                "is_pinned DESC, updated DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(permanentRow(c));
        }
        return out;
    }

    public int deletePermanentMemory(String id) {
        return getWritableDatabase().delete("permanent_memory", "id = ?", new String[]{id});
    }

    // ------------------------------------------------------ Project Status Logs (`project_status_logs`)
    private static JSONObject projectStatusRow(Cursor c) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0));
        o.put("project", c.getString(1));
        o.put("targetApp", c.getString(2));
        o.put("instruction", c.getString(3));
        o.put("statusSummary", c.getString(4));
        o.put("doneItems", c.getString(5));
        o.put("pendingItems", c.getString(6));
        o.put("notebookSynced", c.getInt(7) != 0);
        o.put("created", c.getLong(8));
        o.put("updated", c.getLong(9));
        return o;
    }

    public JSONObject putProjectStatusLog(
            String id, String project, String targetApp, String instruction,
            String statusSummary, String doneItems, String pendingItems, boolean notebookSynced) throws Exception {
        long now = System.currentTimeMillis();
        String realId = id == null || id.isEmpty() ? UUID.randomUUID().toString() : id;
        ContentValues v = new ContentValues();
        v.put("project", project == null || project.isEmpty() ? "default" : project);
        v.put("target_app", targetApp == null || targetApp.isEmpty() ? "antigem" : targetApp);
        v.put("instruction", instruction == null ? "" : instruction);
        v.put("status_summary", statusSummary == null ? "" : statusSummary);
        v.put("done_items", doneItems == null ? "" : doneItems);
        v.put("pending_items", pendingItems == null ? "" : pendingItems);
        v.put("notebook_synced", notebookSynced ? 1 : 0);
        v.put("updated", now);
        SQLiteDatabase db = getWritableDatabase();
        int updated = db.update("project_status_logs", v, "id = ?", new String[]{realId});
        if (updated == 0) {
            v.put("id", realId);
            v.put("created", now);
            db.insert("project_status_logs", null, v);
        }
        try (Cursor c = db.query("project_status_logs", null, "id = ?", new String[]{realId}, null, null, null)) {
            return c.moveToFirst() ? projectStatusRow(c) : null;
        }
    }

    public JSONArray listProjectStatusLogs(String project, int limit) throws Exception {
        boolean filter = project != null && !project.trim().isEmpty();
        String where = filter ? "project LIKE ?" : null;
        String[] args = filter ? new String[]{"%" + project.trim() + "%"} : null;
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query(
                "project_status_logs", null, where, args, null, null,
                "updated DESC", String.valueOf(Math.max(1, limit)))) {
            while (c.moveToNext()) out.put(projectStatusRow(c));
        }
        return out;
    }

    public int deleteProjectStatusLog(String id) {
        return getWritableDatabase().delete("project_status_logs", "id = ?", new String[]{id});
    }
}

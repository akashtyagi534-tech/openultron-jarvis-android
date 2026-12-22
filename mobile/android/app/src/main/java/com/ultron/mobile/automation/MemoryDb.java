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
    private static final int VERSION = 2;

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

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) {
            createAgentTable(db);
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
}

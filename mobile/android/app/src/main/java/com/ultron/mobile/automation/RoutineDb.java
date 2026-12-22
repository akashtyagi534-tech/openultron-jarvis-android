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
 * Persistent SQLite store for daily and one-shot scheduled voice routines.
 */
public class RoutineDb extends SQLiteOpenHelper {

    private static final String NAME = "jarvis-routines.db";
    private static final int VERSION = 1;

    public RoutineDb(Context c) {
        super(c, NAME, null, VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE routines (" +
                "id TEXT PRIMARY KEY," +
                "label TEXT NOT NULL," +
                "command TEXT NOT NULL," +
                "hour INTEGER NOT NULL," +
                "minute INTEGER NOT NULL," +
                "recurrence TEXT NOT NULL," +
                "enabled INTEGER NOT NULL DEFAULT 1," +
                "steps_json TEXT NOT NULL DEFAULT '[]'," +
                "last_run INTEGER NOT NULL DEFAULT 0," +
                "created INTEGER NOT NULL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
    }

    private static JSONObject row(Cursor c) throws Exception {
        JSONObject o = new JSONObject();
        o.put("id", c.getString(0));
        o.put("label", c.getString(1));
        o.put("command", c.getString(2));
        o.put("hour", c.getInt(3));
        o.put("minute", c.getInt(4));
        o.put("recurrence", c.getString(5));
        o.put("enabled", c.getInt(6) != 0);
        o.put("stepsJson", c.getString(7));
        o.put("lastRun", c.getLong(8));
        o.put("created", c.getLong(9));
        return o;
    }

    public JSONObject save(String id, String label, String command, int hour, int minute,
                           String recurrence, boolean enabled, String stepsJson) throws Exception {
        long now = System.currentTimeMillis();
        String realId = (id == null || id.isEmpty()) ? UUID.randomUUID().toString() : id;
        ContentValues v = new ContentValues();
        v.put("label", label == null ? command : label);
        v.put("command", command == null ? "" : command);
        v.put("hour", Math.max(0, Math.min(23, hour)));
        v.put("minute", Math.max(0, Math.min(59, minute)));
        v.put("recurrence", "once".equals(recurrence) ? "once" : "daily");
        v.put("enabled", enabled ? 1 : 0);
        v.put("steps_json", stepsJson == null || stepsJson.isEmpty() ? "[]" : stepsJson);

        SQLiteDatabase db = getWritableDatabase();
        int updated = db.update("routines", v, "id = ?", new String[]{realId});
        if (updated == 0) {
            v.put("id", realId);
            v.put("last_run", 0L);
            v.put("created", now);
            db.insert("routines", null, v);
        }
        return get(realId);
    }

    public JSONObject get(String id) throws Exception {
        try (Cursor c = getReadableDatabase().query("routines", null, "id = ?", new String[]{id}, null, null, null)) {
            return c.moveToFirst() ? row(c) : null;
        }
    }

    public JSONArray all() throws Exception {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().query("routines", null, null, null, null, null, "hour ASC, minute ASC")) {
            while (c.moveToNext()) out.put(row(c));
        }
        return out;
    }

    public JSONObject setEnabled(String id, boolean enabled) throws Exception {
        ContentValues v = new ContentValues();
        v.put("enabled", enabled ? 1 : 0);
        getWritableDatabase().update("routines", v, "id = ?", new String[]{id});
        return get(id);
    }

    public void markRun(String id, boolean disableIfOnce) {
        try {
            JSONObject r = get(id);
            if (r == null) return;
            ContentValues v = new ContentValues();
            v.put("last_run", System.currentTimeMillis());
            if (disableIfOnce && "once".equals(r.optString("recurrence"))) {
                v.put("enabled", 0);
            }
            getWritableDatabase().update("routines", v, "id = ?", new String[]{id});
        } catch (Exception ignored) {
        }
    }

    public int delete(String id) {
        return getWritableDatabase().delete("routines", "id = ?", new String[]{id});
    }
}

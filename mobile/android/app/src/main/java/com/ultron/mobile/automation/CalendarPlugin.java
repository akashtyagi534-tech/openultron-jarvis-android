package com.ultron.mobile.automation;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.List;
import java.util.TimeZone;

/**
 * JARVIS ULTRA Phase 4 — Android Calendar plugin (pure Java).
 * Supports runtime consent, listing upcoming events, and creating events
 * (falls back cleanly to permissionless ACTION_INSERT when write permission is off).
 */
@CapacitorPlugin(
        name = "Calendar",
        permissions = {
                @Permission(strings = {Manifest.permission.READ_CALENDAR}, alias = "read"),
                @Permission(strings = {Manifest.permission.WRITE_CALENDAR}, alias = "write"),
        }
)
public class CalendarPlugin extends Plugin {

    private boolean has(String perm) {
        return PermissionManagerPlugin.hasPermission(getContext(), perm);
    }

    private JSObject statusObj() {
        JSObject o = new JSObject();
        o.put("read", has(Manifest.permission.READ_CALENDAR));
        o.put("write", has(Manifest.permission.WRITE_CALENDAR));
        return o;
    }

    @PluginMethod
    public void permissionStatus(PluginCall call) {
        call.resolve(statusObj());
    }

    @PluginMethod
    public void requestAccess(PluginCall call) {
        List<String> missing = new ArrayList<>();
        if (!has(Manifest.permission.READ_CALENDAR)) missing.add("read");
        if (!has(Manifest.permission.WRITE_CALENDAR)) missing.add("write");
        if (missing.isEmpty()) {
            call.resolve(statusObj());
            return;
        }
        requestPermissionForAliases(missing.toArray(new String[0]), call, "onPermResult");
    }

    @PermissionCallback
    private void onPermResult(PluginCall call) {
        call.resolve(statusObj());
    }

    @PluginMethod
    public void listEvents(PluginCall call) {
        if (!has(Manifest.permission.READ_CALENDAR)) {
            call.reject("Calendar Read permission off hai. Allow Calendar first.");
            return;
        }
        int daysAhead = Math.max(1, Math.min(90, call.getInt("daysAhead", 14)));
        int limit = Math.max(1, Math.min(100, call.getInt("limit", 30)));
        long now = System.currentTimeMillis();
        long until = now + (long) daysAhead * 86_400_000L;

        JSArray events = new JSArray();
        String[] proj = new String[]{
                CalendarContract.Events._ID,
                CalendarContract.Events.TITLE,
                CalendarContract.Events.DTSTART,
                CalendarContract.Events.DTEND,
                CalendarContract.Events.EVENT_LOCATION,
                CalendarContract.Events.DESCRIPTION
        };
        String sel = CalendarContract.Events.DTSTART + " >= ? AND " + CalendarContract.Events.DTSTART + " <= ?";
        String[] args = new String[]{String.valueOf(now - 3_600_000L), String.valueOf(until)};

        try (Cursor c = getContext().getContentResolver().query(
                CalendarContract.Events.CONTENT_URI,
                proj, sel, args,
                CalendarContract.Events.DTSTART + " ASC")) {
            if (c != null) {
                while (c.moveToNext() && events.length() < limit) {
                    JSObject row = new JSObject();
                    row.put("id", String.valueOf(c.getLong(0)));
                    row.put("title", c.getString(1) == null ? "(Untitled)" : c.getString(1));
                    row.put("startMs", c.getLong(2));
                    row.put("endMs", c.isNull(3) ? c.getLong(2) + 3_600_000L : c.getLong(3));
                    row.put("location", c.getString(4) == null ? "" : c.getString(4));
                    row.put("notes", c.getString(5) == null ? "" : c.getString(5));
                    events.put(row);
                }
            }
            JSObject ret = new JSObject();
            ret.put("events", events);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Calendar read failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void createEvent(PluginCall call) {
        String title = call.getString("title", "").trim();
        long startMs = call.getLong("startMs", System.currentTimeMillis() + 3_600_000L);
        long endMs = call.getLong("endMs", startMs + 3_600_000L);
        String location = call.getString("location", "");
        String notes = call.getString("notes", "");
        if (title.isEmpty()) {
            call.reject("Event title missing.");
            return;
        }
        try {
            if (has(Manifest.permission.WRITE_CALENDAR)) {
                long calId = findPrimaryCalendarId(getContext().getContentResolver());
                if (calId > 0) {
                    ContentValues vals = new ContentValues();
                    vals.put(CalendarContract.Events.DTSTART, startMs);
                    vals.put(CalendarContract.Events.DTEND, Math.max(startMs + 60_000L, endMs));
                    vals.put(CalendarContract.Events.TITLE, title);
                    vals.put(CalendarContract.Events.EVENT_LOCATION, location);
                    vals.put(CalendarContract.Events.DESCRIPTION, notes);
                    vals.put(CalendarContract.Events.CALENDAR_ID, calId);
                    vals.put(CalendarContract.Events.EVENT_TIMEZONE, TimeZone.getDefault().getID());
                    Uri uri = getContext().getContentResolver().insert(CalendarContract.Events.CONTENT_URI, vals);
                    JSObject ret = new JSObject();
                    ret.put("mode", "inserted");
                    ret.put("id", uri != null ? uri.getLastPathSegment() : "");
                    call.resolve(ret);
                    return;
                }
            }
            Intent intent = new Intent(Intent.ACTION_INSERT)
                    .setData(CalendarContract.Events.CONTENT_URI)
                    .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, startMs)
                    .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, Math.max(startMs + 60_000L, endMs))
                    .putExtra(CalendarContract.Events.TITLE, title)
                    .putExtra(CalendarContract.Events.EVENT_LOCATION, location)
                    .putExtra(CalendarContract.Events.DESCRIPTION, notes)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("mode", "intent");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Event create failed: " + e.getMessage());
        }
    }

    private static long findPrimaryCalendarId(ContentResolver cr) {
        String[] proj = new String[]{
                CalendarContract.Calendars._ID,
                CalendarContract.Calendars.IS_PRIMARY
        };
        long firstId = -1L;
        try (Cursor c = cr.query(
                CalendarContract.Calendars.CONTENT_URI,
                proj,
                CalendarContract.Calendars.VISIBLE + " = 1",
                null,
                null)) {
            if (c != null) {
                while (c.moveToNext()) {
                    long id = c.getLong(0);
                    if (firstId < 0) firstId = id;
                    if (!c.isNull(1) && c.getInt(1) == 1) return id;
                }
            }
        } catch (Exception ignored) {
        }
        return firstId;
    }
}

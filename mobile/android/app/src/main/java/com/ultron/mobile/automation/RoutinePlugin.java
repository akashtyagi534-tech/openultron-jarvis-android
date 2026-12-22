package com.ultron.mobile.automation;

import android.content.Intent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * Capacitor plugin exposing SQLite + AlarmManager daily scheduled routines.
 */
@CapacitorPlugin(name = "JarvisRoutines")
public class RoutinePlugin extends Plugin {

    private RoutineDb db;

    @Override
    public void load() {
        db = new RoutineDb(getContext());
        RoutineAlarmReceiver.setHook((id, label, command, joinWarRoom) -> {
            JSObject o = new JSObject();
            o.put("routineId", id);
            o.put("label", label);
            o.put("command", command);
            o.put("joinWarRoom", joinWarRoom);
            notifyListeners("routineFire", o);
        });
    }

    @Override
    protected void handleOnDestroy() {
        RoutineAlarmReceiver.setHook(null);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void list(PluginCall call) {
        try {
            JSObject ret = new JSObject();
            ret.put("routines", db.all());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read routines.", e);
        }
    }

    @PluginMethod
    public void save(PluginCall call) {
        try {
            JSONObject saved = db.save(
                    call.getString("id", ""),
                    call.getString("label", "Routine"),
                    call.getString("command", ""),
                    call.getInt("hour", 8),
                    call.getInt("minute", 0),
                    call.getString("recurrence", "daily"),
                    call.getBoolean("enabled", true),
                    call.getString("stepsJson", "[]")
            );
            if (saved != null) RoutineScheduler.schedule(getContext(), saved);
            JSObject ret = new JSObject();
            ret.put("routine", saved);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not save routine.", e);
        }
    }

    @PluginMethod
    public void toggle(PluginCall call) {
        try {
            String id = call.getString("id", "");
            boolean enabled = call.getBoolean("enabled", true);
            JSONObject updated = db.setEnabled(id, enabled);
            if (updated != null) {
                if (enabled) RoutineScheduler.schedule(getContext(), updated);
                else RoutineScheduler.cancel(getContext(), id);
            }
            JSObject ret = new JSObject();
            ret.put("routine", updated);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not update routine.", e);
        }
    }

    @PluginMethod
    public void delete(PluginCall call) {
        try {
            String id = call.getString("id", "");
            RoutineScheduler.cancel(getContext(), id);
            JSObject ret = new JSObject();
            ret.put("deleted", db.delete(id));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not delete routine.", e);
        }
    }

    @PluginMethod
    public void consumePending(PluginCall call) {
        String id = "";
        boolean joinWarRoom = false;
        try {
            Intent intent = getActivity().getIntent();
            if (intent != null) {
                if (intent.hasExtra("routineId")) {
                    String got = intent.getStringExtra("routineId");
                    if (got != null && !got.isEmpty()) id = got;
                    intent.removeExtra("routineId");
                }
                if (intent.hasExtra("joinWarRoom")) {
                    joinWarRoom = intent.getBooleanExtra("joinWarRoom", false);
                    intent.removeExtra("joinWarRoom");
                }
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("routineId", id);
        ret.put("joinWarRoom", joinWarRoom);
        call.resolve(ret);
    }
}

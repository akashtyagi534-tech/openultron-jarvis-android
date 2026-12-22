package com.ultron.mobile.automation;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;

/**
 * Schedules/cancels AlarmManager wakeups for Jarvis voice routines.
 * Uses setExactAndAllowWhileIdle when permitted and gracefully falls back to
 * setAndAllowWhileIdle on Android 12+ if exact-alarm access is not granted.
 */
public final class RoutineScheduler {

    public static final String ACTION_FIRE = "com.ultron.mobile.ACTION_RUN_ROUTINE";
    public static final String EXTRA_ID = "routineId";
    public static final String EXTRA_LABEL = "routineLabel";
    public static final String EXTRA_COMMAND = "routineCommand";

    private RoutineScheduler() {}

    public static long nextTriggerMillis(int hour, int minute) {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        cal.set(Calendar.HOUR_OF_DAY, Math.max(0, Math.min(23, hour)));
        cal.set(Calendar.MINUTE, Math.max(0, Math.min(59, minute)));
        if (cal.getTimeInMillis() <= System.currentTimeMillis() + 1000L) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }
        return cal.getTimeInMillis();
    }

    private static PendingIntent pendingIntent(Context ctx, String id, String label, String command) {
        Intent i = new Intent(ctx, RoutineAlarmReceiver.class);
        i.setAction(ACTION_FIRE);
        i.putExtra(EXTRA_ID, id);
        i.putExtra(EXTRA_LABEL, label);
        i.putExtra(EXTRA_COMMAND, command);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx, id.hashCode(), i, flags);
    }

    public static void schedule(Context ctx, JSONObject routine) {
        if (routine == null) return;
        String id = routine.optString("id", "");
        if (id.isEmpty()) return;
        if (!routine.optBoolean("enabled", true)) {
            cancel(ctx, id);
            return;
        }
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        long at = nextTriggerMillis(routine.optInt("hour", 8), routine.optInt("minute", 0));
        PendingIntent pi = pendingIntent(ctx, id, routine.optString("label", "Routine"), routine.optString("command", ""));
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            }
        } catch (SecurityException se) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    public static void cancel(Context ctx, String id) {
        if (id == null || id.isEmpty()) return;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        am.cancel(pendingIntent(ctx, id, "", ""));
    }

    public static void rescheduleAll(Context ctx) {
        try {
            RoutineDb db = new RoutineDb(ctx);
            JSONArray rows = db.all();
            for (int i = 0; i < rows.length(); i++) {
                JSONObject r = rows.optJSONObject(i);
                if (r != null && r.optBoolean("enabled", false)) schedule(ctx, r);
            }
        } catch (Exception ignored) {
        }
    }
}

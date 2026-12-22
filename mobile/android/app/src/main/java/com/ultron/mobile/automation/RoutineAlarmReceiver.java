package com.ultron.mobile.automation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import com.ultron.mobile.MainActivity;

import org.json.JSONObject;

/**
 * Fires scheduled voice routines and re-arms alarms after device reboot.
 */
public class RoutineAlarmReceiver extends BroadcastReceiver {

    public static final String CHANNEL = "jarvis-routines";

    public interface FireHook {
        void onRoutineFire(String id, String label, String command);
    }

    private static volatile FireHook hook;

    public static void setHook(FireHook h) {
        hook = h;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)) {
            RoutineScheduler.rescheduleAll(context);
            return;
        }
        if (!RoutineScheduler.ACTION_FIRE.equals(action)) return;

        String id = intent.getStringExtra(RoutineScheduler.EXTRA_ID);
        String label = intent.getStringExtra(RoutineScheduler.EXTRA_LABEL);
        String command = intent.getStringExtra(RoutineScheduler.EXTRA_COMMAND);
        if (id == null || id.isEmpty()) return;

        RoutineDb db = new RoutineDb(context);
        db.markRun(id, true);
        try {
            JSONObject r = db.get(id);
            if (r != null && r.optBoolean("enabled", false) && "daily".equals(r.optString("recurrence"))) {
                RoutineScheduler.schedule(context, r);
            }
        } catch (Exception ignored) {
        }

        // Notify live JS layer if app is running.
        FireHook h = hook;
        if (h != null) h.onRoutineFire(id, label == null ? "" : label, command == null ? "" : command);

        // Post an actionable notification that opens MainActivity to run the routine.
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Jarvis routines", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Daily scheduled voice routines.");
            nm.createNotificationChannel(ch);

            Intent open = new Intent(context, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            open.putExtra("routineId", id);
            PendingIntent pi = PendingIntent.getActivity(
                    context,
                    id.hashCode(),
                    open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            Notification n = new Notification.Builder(context, CHANNEL)
                    .setContentTitle("J.A.R.V.I.S. Routine Ready")
                    .setContentText(label != null && !label.isEmpty() ? label : (command == null ? "Tap to run routine" : command))
                    .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build();
            try {
                nm.notify(id.hashCode(), n);
            } catch (Exception ignored) {
            }
        }
    }
}

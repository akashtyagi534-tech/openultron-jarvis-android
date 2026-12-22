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
        void onRoutineFire(String id, String label, String command, boolean joinWarRoom);
    }

    private static volatile FireHook hook;

    public static void setHook(FireHook h) {
        hook = h;
    }

    private static boolean isWarRoomStandup(String id, String label, String command) {
        if ("daily-war-room".equalsIgnoreCase(id)) return true;
        String combo = ((label == null ? "" : label) + " " + (command == null ? "" : command)).toLowerCase();
        return combo.contains("war room") || combo.contains("war_room") || combo.contains("sabki meeting");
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
        boolean joinWarRoom = isWarRoomStandup(id, label, command);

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
        if (h != null) h.onRoutineFire(id, label == null ? "" : label, command == null ? "" : command, joinWarRoom);

        // Post an actionable notification that opens MainActivity to run the routine or join War Room.
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Jarvis routines", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("Daily scheduled voice routines and War Room standups.");
            nm.createNotificationChannel(ch);

            Intent open = new Intent(context, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            open.putExtra("routineId", id);
            if (joinWarRoom) open.putExtra("joinWarRoom", true);
            PendingIntent pi = PendingIntent.getActivity(
                    context,
                    id.hashCode(),
                    open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            String title = joinWarRoom ? "War Room Meeting Ready" : "J.A.R.V.I.S. Routine Ready";
            String body = joinWarRoom
                    ? "Boss, War Room meeting ready — sabhi 9 agents join karne wale hain"
                    : (label != null && !label.isEmpty() ? label : (command == null ? "Tap to run routine" : command));
            Notification.Builder nb = new Notification.Builder(context, CHANNEL)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                    .setAutoCancel(true)
                    .setContentIntent(pi);
            if (joinWarRoom) {
                PendingIntent joinPi = PendingIntent.getActivity(
                        context,
                        (id + ":join").hashCode(),
                        open,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                nb.addAction(new Notification.Action.Builder(null, "Join Meet", joinPi).build());
            }
            try {
                nm.notify(id.hashCode(), nb.build());
            } catch (Exception ignored) {
            }
        }
    }
}

package com.ultron.mobile.automation;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.os.IBinder;

import androidx.annotation.Nullable;

/**
 * Keeps the "I am looking at your screen" foreground notification alive for the
 * few seconds a MediaProjection capture takes. Android 14+ requires a
 * mediaProjection-typed foreground service before getMediaProjection().
 */
public class ScreenCaptureService extends Service {

    static final String CHANNEL = "ultron-screen";
    static final int NOTIFICATION_ID = 73;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Screen capture", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown only while Ultron takes the screenshot you asked for.");
            nm.createNotificationChannel(ch);
            Notification n = new Notification.Builder(this, CHANNEL)
                    .setContentTitle("Ultron is looking at your screen")
                    .setContentText("Only for the screenshot you asked for.")
                    .setSmallIcon(android.R.drawable.ic_menu_view)
                    .setOngoing(true)
                    .build();
            startForeground(NOTIFICATION_ID, n);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopForeground(true);
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

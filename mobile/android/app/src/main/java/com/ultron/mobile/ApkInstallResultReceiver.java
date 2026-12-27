package com.ultron.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.util.Log;
import android.widget.Toast;

/**
 * Receives status callbacks from Android's standard PackageInstaller.Session
 * updater helper. Always launches the system user-confirmation prompt when
 * Android reports STATUS_PENDING_USER_ACTION (never installs silently).
 */
public class ApkInstallResultReceiver extends BroadcastReceiver {

    private static final String TAG = "ApkInstallResult";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmIntent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                    : intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirmIntent != null) {
                confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    context.startActivity(confirmIntent);
                } catch (Exception e) {
                    Log.w(TAG, "Failed opening package installer confirmation: " + e.getMessage());
                }
            }
            return;
        }
        if (status == PackageInstaller.STATUS_SUCCESS) {
            Log.i(TAG, "App update installed via PackageInstaller session.");
            return;
        }
        String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        Log.w(TAG, "PackageInstaller status " + status + (msg != null ? ": " + msg : ""));
        if (status != PackageInstaller.STATUS_FAILURE_ABORTED) {
            Toast.makeText(context, "Update install did not complete (" + status + ").", Toast.LENGTH_SHORT).show();
        }
    }
}

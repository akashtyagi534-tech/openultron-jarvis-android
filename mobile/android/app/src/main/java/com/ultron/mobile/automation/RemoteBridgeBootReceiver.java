package com.ultron.mobile.automation;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

/**
 * Restarts RemoteBridgeService after device reboot ONLY when the device owner
 * has explicitly enabled the bridge, opted into "Restart after reboot", and
 * configured their own passcode hash.
 */
public class RemoteBridgeBootReceiver extends BroadcastReceiver {

    private static final String TAG = "RemoteBridgeBoot";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        SharedPreferences sp = RemoteBridgeService.prefs(context);
        boolean enabled = sp.getBoolean("enabled", false);
        boolean restartOnBoot = sp.getBoolean("restart_on_boot", false);
        String passcodeHash = sp.getString("passcode_hash", "").trim();
        if (!enabled || !restartOnBoot || passcodeHash.isEmpty()) {
            Log.i(TAG, "Skipping RemoteBridgeService restart: disabled, restartOnBoot OFF, or passcode not set.");
            return;
        }
        try {
            RemoteBridgeService.startBridge(context);
        } catch (Exception e) {
            Log.w(TAG, "Failed restarting RemoteBridgeService after boot: " + e.getMessage());
        }
    }
}

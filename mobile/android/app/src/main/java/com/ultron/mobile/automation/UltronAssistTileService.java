package com.ultron.mobile.automation;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

import androidx.annotation.RequiresApi;
import androidx.core.content.ContextCompat;

/**
 * Quick Settings Shade Tile ("Ask J.A.R.V.I.S."): pull down the shade from ANY
 * app and tap once to trigger in-place background listening immediately.
 */
@RequiresApi(api = Build.VERSION_CODES.N)
public class UltronAssistTileService extends TileService {

    @Override
    public void onStartListening() {
        super.onStartListening();
        Tile t = getQsTile();
        if (t != null) {
            t.setState(JarvisVoiceService.isRunning() ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
            t.setLabel("Ask J.A.R.V.I.S.");
            t.updateTile();
        }
    }

    @Override
    public void onClick() {
        super.onClick();
        boolean hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        if (!hasMic) {
            Intent open = new Intent(this, AssistTriggerActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startActivityAndCollapse(android.app.PendingIntent.getActivity(
                        this, 0, open, android.app.PendingIntent.FLAG_IMMUTABLE));
            } else {
                startActivityAndCollapse(open);
            }
            return;
        }
        try {
            if (JarvisVoiceService.isRunning()) {
                JarvisVoiceService.triggerListenNow();
            } else {
                Intent svc = new Intent(this, JarvisVoiceService.class).putExtra("listenNow", true);
                startForegroundService(svc);
            }
            FloatingOrbService.updateHud(JarvisVoiceService.assistantName(), "Sun raha hoon…", "#22e6ff", true);
        } catch (Exception ignored) {
        }
        Tile t = getQsTile();
        if (t != null) {
            t.setState(Tile.STATE_ACTIVE);
            t.updateTile();
        }
    }
}

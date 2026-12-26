package com.ultron.mobile.automation;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.ultron.mobile.MainActivity;

/**
 * Translucent Android Default Digital Assistant (`ACTION_ASSIST`) entry point.
 * When the user selects J.A.R.V.I.S. as their Default Digital Assistant in
 * Android Settings, holding Home / Power / Corner Swipe from ANY app triggers
 * immediate in-place listening without switching away from WhatsApp/Instagram.
 */
public class AssistTriggerActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        boolean hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;

        if (!hasMic) {
            Intent open = new Intent(this, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            open.putExtra("orbVoice", true);
            startActivity(open);
            finish();
            return;
        }

        try {
            if (Settings.canDrawOverlays(this) && !FloatingOrbService.isRunning()) {
                startForegroundService(new Intent(this, FloatingOrbService.class));
            }
        } catch (Exception ignored) {
        }

        try {
            if (JarvisVoiceService.isRunning()) {
                JarvisVoiceService.triggerListenNow();
            } else {
                Intent svc = new Intent(this, JarvisVoiceService.class);
                svc.putExtra("listenNow", true);
                startForegroundService(svc);
            }
            FloatingOrbService.updateHud(JarvisVoiceService.assistantName(), "Sun raha hoon…", "#22e6ff", true);
        } catch (Exception e) {
            Intent open = new Intent(this, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            open.putExtra("orbVoice", true);
            startActivity(open);
        }
        finish();
        overridePendingTransition(0, 0);
    }
}

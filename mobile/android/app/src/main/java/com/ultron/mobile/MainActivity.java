package com.ultron.mobile;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.ultron.mobile.automation.BrainMemoryPlugin;
import com.ultron.mobile.automation.RoutinePlugin;
import com.ultron.mobile.automation.UltronAutomationPlugin;
import com.ultron.mobile.automation.UltronScreenPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // App-local plugins must be registered before the bridge starts.
        registerPlugin(SecureKeysPlugin.class);
        registerPlugin(ApkInstallerPlugin.class);
        registerPlugin(UltronAutomationPlugin.class);
        registerPlugin(UltronScreenPlugin.class);
        registerPlugin(BrainMemoryPlugin.class);
        registerPlugin(RoutinePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /**
     * A tap on the floating orb brings the activity forward with extra orbVoice=true,
     * and a routine notification brings extra routineId=<id>.
     */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null) return;
        boolean orb = intent.getBooleanExtra("orbVoice", false);
        String routineId = intent.getStringExtra("routineId");
        if (!orb && (routineId == null || routineId.isEmpty())) return;
        setIntent(intent);
        try {
            Bridge b = getBridge();
            WebView web = b != null ? b.getWebView() : null;
            if (web == null) return;
            web.post(() -> {
                try {
                    if (orb) {
                        web.evaluateJavascript(
                                "window.dispatchEvent(new CustomEvent('ultron:orb-voice'))", null);
                    }
                    if (routineId != null && !routineId.isEmpty()) {
                        String safe = routineId.replaceAll("[^a-zA-Z0-9._-]", "");
                        web.evaluateJavascript(
                                "window.dispatchEvent(new CustomEvent('ultron:routine-run',{detail:'" + safe + "'}))", null);
                    }
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }
}

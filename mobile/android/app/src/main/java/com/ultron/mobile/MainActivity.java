package com.ultron.mobile;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.ultron.mobile.automation.BrainMemoryPlugin;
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
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /**
     * A tap on the floating orb brings the activity forward with extra orbVoice=true.
     * Tell the web layer so it can open the Voice Orb tab and start a one-shot listen.
     * (Cold starts are picked up in JS through UltronAutomation.consumeOrbVoice.)
     */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent == null || !intent.getBooleanExtra("orbVoice", false)) return;
        setIntent(intent);
        try {
            Bridge b = getBridge();
            WebView web = b != null ? b.getWebView() : null;
            if (web == null) return;
            web.post(() -> {
                try {
                    web.evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('ultron:orb-voice'))", null);
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }
}

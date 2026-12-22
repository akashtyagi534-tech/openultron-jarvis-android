package com.ultron.mobile;

import android.os.Bundle;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;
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
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}

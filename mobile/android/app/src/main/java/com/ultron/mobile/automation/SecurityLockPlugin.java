package com.ultron.mobile.automation;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executor;

/**
 * JARVIS ULTRA Phase 6 — Native Biometric / Device Credential Lock (pure Java).
 * Uses platform android.hardware.biometrics.BiometricPrompt on API 28+ with
 * KeyguardManager fallback on API 26–27 (zero extra Gradle dependencies).
 */
@CapacitorPlugin(name = "SecurityLock")
public class SecurityLockPlugin extends Plugin {

    @PluginMethod
    public void canUseBiometric(PluginCall call) {
        JSObject ret = new JSObject();
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        boolean deviceSecure = km != null && km.isDeviceSecure();
        boolean biometricReady = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                BiometricManager bm = getContext().getSystemService(BiometricManager.class);
                if (bm != null) {
                    int can = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                            ? bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG
                            | BiometricManager.Authenticators.BIOMETRIC_WEAK)
                            : bm.canAuthenticate();
                    biometricReady = can == BiometricManager.BIOMETRIC_SUCCESS;
                }
            } catch (Exception ignored) {
            }
        }
        ret.put("biometricReady", biometricReady);
        ret.put("deviceSecure", deviceSecure);
        ret.put("available", biometricReady || deviceSecure);
        call.resolve(ret);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        final String title = call.getString("title", "Unlock J.A.R.V.I.S.");
        final String subtitle = call.getString("subtitle", "Verify identity to access Security Center");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            new Handler(Looper.getMainLooper()).post(() -> {
                try {
                    BiometricPrompt.Builder b = new BiometricPrompt.Builder(getContext())
                            .setTitle(title)
                            .setSubtitle(subtitle);
                    Executor exec = getContext().getMainExecutor();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        b.setAllowedAuthenticators(
                                BiometricManager.Authenticators.BIOMETRIC_STRONG
                                        | BiometricManager.Authenticators.BIOMETRIC_WEAK
                                        | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                        );
                    } else {
                        b.setNegativeButton("Cancel", exec, (d, w) -> {
                            JSObject ret = new JSObject();
                            ret.put("authenticated", false);
                            ret.put("reason", "cancelled");
                            call.resolve(ret);
                        });
                    }
                    b.build().authenticate(new CancellationSignal(), exec, new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            JSObject ret = new JSObject();
                            ret.put("authenticated", true);
                            call.resolve(ret);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, CharSequence errString) {
                            JSObject ret = new JSObject();
                            ret.put("authenticated", false);
                            ret.put("reason", errString == null ? "error" : errString.toString());
                            call.resolve(ret);
                        }

                        @Override
                        public void onAuthenticationFailed() {
                            // Keep dialog open so user can retry.
                        }
                    });
                } catch (Exception e) {
                    call.reject("Biometric prompt failed: " + e.getMessage());
                }
            });
            return;
        }
        // API 26–27 fallback
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        if (km == null || !km.isDeviceSecure()) {
            call.reject("No device lock/biometric enrolled on this phone.");
            return;
        }
        Intent i = km.createConfirmDeviceCredentialIntent(title, subtitle);
        if (i == null) {
            call.reject("Device credential prompt unavailable.");
            return;
        }
        startActivityForResult(call, i, "onCredentialResult");
    }

    @ActivityCallback
    private void onCredentialResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        ret.put("authenticated", result.getResultCode() == Activity.RESULT_OK);
        call.resolve(ret);
    }
}

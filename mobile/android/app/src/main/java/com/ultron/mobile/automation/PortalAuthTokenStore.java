package com.ultron.mobile.automation;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Generates and stores the Local JSON-RPC API bearer token encrypted inside
 * Android Keystore (AES-256-GCM, same pattern as SecureKeysPlugin).
 */
public final class PortalAuthTokenStore {

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "ultron-mobile-secrets-v1";
    private static final String PREFS = "ultron_secrets";
    private static final String TOKEN_KEY = "portal.local.rpc.token";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int TAG_BITS = 128;

    private PortalAuthTokenStore() {
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        kg.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    public static synchronized String getOrCreateToken(Context ctx) {
        String existing = readToken(ctx);
        if (existing != null && existing.length() >= 32) return existing;
        return rotateToken(ctx);
    }

    public static synchronized String rotateToken(Context ctx) {
        byte[] rnd = new byte[32];
        new SecureRandom().nextBytes(rnd);
        String token = Base64.encodeToString(rnd, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        try {
            Cipher c = Cipher.getInstance(CIPHER);
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] ct = c.doFinal(token.getBytes(StandardCharsets.UTF_8));
            String enc = Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":"
                    + Base64.encodeToString(ct, Base64.NO_WRAP);
            ctx.getApplicationContext()
                    .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(TOKEN_KEY, enc)
                    .apply();
        } catch (Throwable t) {
            throw new IllegalStateException("Could not save portal auth token in Keystore.", t);
        }
        return token;
    }

    public static String readToken(Context ctx) {
        SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String stored = sp.getString(TOKEN_KEY, null);
        if (stored == null || !stored.contains(":")) return null;
        try {
            String[] parts = stored.split(":", 2);
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] ct = Base64.decode(parts[1], Base64.NO_WRAP);
            Cipher c = Cipher.getInstance(CIPHER);
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(TAG_BITS, iv));
            return new String(c.doFinal(ct), StandardCharsets.UTF_8);
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static boolean matches(Context ctx, String candidate) {
        if (candidate == null || candidate.isEmpty()) return false;
        String stored = readToken(ctx);
        if (stored == null || stored.isEmpty()) return false;
        return MessageDigest.isEqual(
                stored.getBytes(StandardCharsets.UTF_8),
                candidate.getBytes(StandardCharsets.UTF_8)
        );
    }
}

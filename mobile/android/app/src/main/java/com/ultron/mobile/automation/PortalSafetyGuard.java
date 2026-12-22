package com.ultron.mobile.automation;

import android.text.InputType;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Shared Sentinel Safety Guard for all portal / IME / deep-link / RPC actions.
 *
 * Enforces explicit user confirmation before irreversible external actions
 * (SMS/message send, APK install, data wipe, sensitive URI schemes) and blocks
 * automated typing into password, OTP, PIN, or CVV fields.
 */
public final class PortalSafetyGuard {

    private static final Set<String> CONFIRM_METHODS = new HashSet<>(Arrays.asList(
            "send_sms",
            "sms.send",
            "send_message",
            "whatsapp.send",
            "instagram.send",
            "install_apk",
            "apk.install",
            "uninstall",
            "package.delete",
            "delete_data",
            "clear_all",
            "data.wipe"
    ));

    private static final Set<String> SENSITIVE_SCHEMES = new HashSet<>(Arrays.asList(
            "sms",
            "smsto",
            "mms",
            "mmsto",
            "tel",
            "package",
            "market",
            "file",
            "content"
    ));

    private static final Pattern SENSITIVE_LABEL = Pattern.compile(
            "\\b(password|passwd|passcode|otp|one[\\s-]?time|pin\\b|cvv|cvc|secret|mpin|upi\\s*pin)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern OTP_DIGITS = Pattern.compile(
            "(?i)(otp|pin|code|passcode|verification)([^0-9]{0,18})(\\d{4,8})"
    );

    private PortalSafetyGuard() {
    }

    public static boolean requiresConfirmationMethod(String method) {
        if (method == null) return true;
        String m = method.trim().toLowerCase(Locale.ROOT);
        if (m.startsWith("/action/")) m = m.substring(8);
        if (m.startsWith("action.")) m = m.substring(7);
        return CONFIRM_METHODS.contains(m);
    }

    public static boolean requiresConfirmationScheme(String scheme) {
        if (scheme == null) return true;
        return SENSITIVE_SCHEMES.contains(scheme.trim().toLowerCase(Locale.ROOT));
    }

    public static boolean isSensitiveField(EditorInfo info) {
        if (info == null) return false;
        int inputType = info.inputType;
        int cls = inputType & InputType.TYPE_MASK_CLASS;
        int variation = inputType & InputType.TYPE_MASK_VARIATION;
        if (cls == InputType.TYPE_CLASS_TEXT) {
            if (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD
                    || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                    || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD) {
                return true;
            }
        } else if (cls == InputType.TYPE_CLASS_NUMBER) {
            if (variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD) {
                return true;
            }
        }
        String hint = info.hintText == null ? "" : info.hintText.toString();
        String label = info.label == null ? "" : info.label.toString();
        return SENSITIVE_LABEL.matcher(hint + " " + label).find();
    }

    public static boolean isSensitiveNode(AccessibilityNodeInfo node) {
        if (node == null) return false;
        if (node.isPassword()) return true;
        String hint = node.getHintText() == null ? "" : node.getHintText().toString();
        String desc = node.getContentDescription() == null ? "" : node.getContentDescription().toString();
        String id = node.getViewIdResourceName() == null ? "" : node.getViewIdResourceName();
        return SENSITIVE_LABEL.matcher(hint + " " + desc + " " + id).find();
    }

    public static String maskSensitiveText(String text) {
        if (text == null || text.isEmpty()) return "";
        return OTP_DIGITS.matcher(text).replaceAll("$1$2••••");
    }
}

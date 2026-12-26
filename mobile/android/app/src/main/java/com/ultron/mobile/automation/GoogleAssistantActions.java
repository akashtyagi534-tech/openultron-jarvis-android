package com.ultron.mobile.automation;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.SystemClock;
import android.provider.AlarmClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.KeyEvent;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Native Google Assistant-grade everyday phone actions executed 100% locally in
 * Java (0ms WebView, 0ms LLM) from ANY foreground app (WhatsApp, Instagram,
 * Home, Browser). Every action is strictly user-triggered and safe (calls use
 * ACTION_DIAL so the user confirms placing the call).
 */
public final class GoogleAssistantActions {

    public static final class ActionResult {
        public final boolean handled;
        public final boolean ok;
        public final String message;
        public final boolean speak;

        public ActionResult(boolean handled, boolean ok, String message, boolean speak) {
            this.handled = handled;
            this.ok = ok;
            this.message = message == null ? "" : message;
            this.speak = speak;
        }

        public static ActionResult notHandled() {
            return new ActionResult(false, false, "", false);
        }
    }

    private static volatile boolean torchOn = false;

    private static final Pattern ALARM_RE = Pattern.compile(
            "(?:alarm|अलार्म).*?(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|सुबह|शाम|रात|दोपहर|baje|बजे)?",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern TIMER_RE = Pattern.compile(
            "(\\d{1,3})\\s*(second|sec|seconds|minute|min|minutes|hour|hr|hours|मिनट|सेकंड|घंटे|घंटा).*?(?:timer|टाइमर)|(?:timer|टाइमर).*?(\\d{1,3})\\s*(second|sec|seconds|minute|min|minutes|hour|hr|hours|मिनट|सेकंड|घंटे|घंटा)?",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern MATH_RE = Pattern.compile(
            "^\\s*(?:what\\s+is\\s+|kitna\\s+hota\\s+hai\\s+|calculate\\s+)?(-?\\d+(?:\\.\\d+)?)\\s*(\\+|-|\\*|/|x|×|÷|plus|minus|times|into|guna|divided\\s+by|by|bhag|जोड़|घटा)\\s*(-?\\d+(?:\\.\\d+)?)(?:\\s*(?:kitna|equals|\\?|=))?\\s*$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern CALL_NUM_RE = Pattern.compile(
            "^(?:call|dial|phone\\s+lagao|कॉल\\s*करो|डायल)\\s+([+\\d][\\d\\s\\-]{6,15})$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern MAPS_RE = Pattern.compile(
            "^(?:navigate\\s+to|directions\\s+to|route\\s+to|map\\s+par|maps\\s+pe)\\s+(.+)$|^(.+?)\\s+(?:ka\\s+rasta|jaane\\s+ka\\s+rasta|navigate\\s+karo)$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern GOOGLE_RE = Pattern.compile(
            "^(?:google\\s+(?:search|karo|pe\\s+search|par\\s+search)|search\\s+google\\s+(?:for)?|गूगल\\s+सर्च)\\s+(.+)$|^(.+?)\\s+google\\s+(?:pe|par|me)\\s+(?:search|dhoondo|dhoondho)(?:\\s+karo)?$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern YT_PLAY_RE = Pattern.compile(
            "^(?:play|bajao|chalao)\\s+(.+?)\\s+(?:on\\s+youtube|youtube\\s+par|youtube\\s+pe|in\\s+youtube|यूट्यूब\\s+पर)$|^(?:youtube\\s+par|youtube\\s+pe)\\s+(.+?)\\s+(?:play|bajao|chalao)(?:\\s+karo)?$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private GoogleAssistantActions() {}

    public static ActionResult execute(Context ctx, String rawText) {
        if (ctx == null || rawText == null) return ActionResult.notHandled();
        String trimmed = rawText.trim();
        if (trimmed.isEmpty()) return ActionResult.notHandled();
        String low = trimmed.toLowerCase(Locale.ROOT).replaceAll("[.!?।,]+$", "").trim();

        // 1. Time & Date
        if (low.matches(".*\\b(?:time|clock|kitne\\s+baje|samay)\\b.*")
                || low.contains("टाइम") || low.contains("कितने बजे") || low.contains("समय")) {
            if (!low.contains("timer") && !low.contains("टाइमर") && !low.contains("alarm") && !low.contains("अलार्म")) {
                String t = new SimpleDateFormat("h:mm a", Locale.getDefault()).format(new Date());
                return new ActionResult(true, true, "Abhi " + t + " ho rahe hain.", true);
            }
        }
        if (low.matches(".*\\b(?:date|aaj\\s+ki\\s+tarikh|today|tarikh|din\\s+kya)\\b.*")
                || low.contains("तारीख") || low.contains("आज कौन सा दिन")) {
            String d = new SimpleDateFormat("EEEE, d MMMM yyyy", Locale.getDefault()).format(new Date());
            return new ActionResult(true, true, "Aaj " + d + " hai.", true);
        }

        // 2. Battery & Charging
        if (low.matches(".*\\b(?:battery|charge\\s+kitna|charging\\s+status|power\\s+kitni)\\b.*")
                || low.contains("बैटरी")) {
            return readBattery(ctx);
        }

        // 3. Flashlight / Torch
        if (low.matches(".*\\b(?:torch|flashlight|flash\\s+light)\\b.*")
                || low.contains("टॉर्च") || low.contains("फ्लैशलाइट")) {
            boolean turnOff = low.matches(".*\\b(?:off|band|close|stop|बंद)\\b.*");
            boolean turnOn = low.matches(".*\\b(?:on|chalu|start|open|jalao|चालू|जलाओ)\\b.*");
            boolean target = turnOff ? false : (turnOn ? true : !torchOn);
            return setTorch(ctx, target);
        }

        // 4. Volume & Mute
        if (low.matches(".*\\b(?:volume|awaaz|awaz|sound)\\b.*") || low.contains("आवाज") || low.contains("वॉल्यूम")) {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                if (low.matches(".*\\b(?:mute|silent|band|चुप|साइलेंट)\\b.*")) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI);
                    return new ActionResult(true, true, "Media mute kar diya.", true);
                }
                if (low.matches(".*\\b(?:unmute|on|chalu|चालू)\\b.*")) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, AudioManager.FLAG_SHOW_UI);
                    return new ActionResult(true, true, "Media unmute kar diya.", true);
                }
                if (low.matches(".*\\b(?:full|max|100|zyada\\s+full)\\b.*")) {
                    int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                    am.setStreamVolume(AudioManager.STREAM_MUSIC, max, AudioManager.FLAG_SHOW_UI);
                    return new ActionResult(true, true, "Volume full kar diya.", true);
                }
                if (low.matches(".*\\b(?:down|kam|low|decrease|slow|कम)\\b.*")) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI);
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, 0);
                    return new ActionResult(true, true, "Volume kam kar diya.", false);
                }
                if (low.matches(".*\\b(?:up|badhao|badha|high|increase|tez|ज़्यादा|बढ़ाओ)\\b.*")) {
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI);
                    am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, 0);
                    return new ActionResult(true, true, "Volume badha diya.", false);
                }
            }
        }
        if (low.matches("^(?:mute|silent|mute\\s+karo|silent\\s+karo|साइलेंट|म्यूट)$")) {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI);
                return new ActionResult(true, true, "Mute kar diya.", false);
            }
        }

        // 5. Brightness
        if (low.contains("brightness") || low.contains("ब्राइटनेस") || low.contains("रोशनी")) {
            return adjustBrightness(ctx, low);
        }

        // 6. Alarm & Timer
        if (low.contains("alarm") || low.contains("अलार्म")) {
            Matcher am = ALARM_RE.matcher(low);
            if (am.find()) {
                int hour = Integer.parseInt(am.group(1));
                int min = am.group(2) != null ? Integer.parseInt(am.group(2)) : 0;
                String meridiem = am.group(3) == null ? "" : am.group(3).toLowerCase(Locale.ROOT);
                if (("pm".equals(meridiem) || meridiem.contains("शाम") || meridiem.contains("रात") || meridiem.contains("दोपहर")) && hour < 12) {
                    hour += 12;
                } else if (("am".equals(meridiem) || meridiem.contains("सुबह")) && hour == 12) {
                    hour = 0;
                }
                if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
                    Intent alarm = new Intent(AlarmClock.ACTION_SET_ALARM)
                            .putExtra(AlarmClock.EXTRA_HOUR, hour)
                            .putExtra(AlarmClock.EXTRA_MINUTES, min)
                            .putExtra(AlarmClock.EXTRA_MESSAGE, "J.A.R.V.I.S. Alarm")
                            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (tryStart(ctx, alarm)) {
                        return new ActionResult(true, true,
                                String.format(Locale.ROOT, "Alarm %02d:%02d par laga diya.", hour, min), true);
                    }
                }
            }
        }
        if (low.contains("timer") || low.contains("टाइमर")) {
            Matcher tm = TIMER_RE.matcher(low);
            if (tm.find()) {
                String numStr = tm.group(1) != null ? tm.group(1) : tm.group(3);
                String unit = (tm.group(2) != null ? tm.group(2) : (tm.group(4) != null ? tm.group(4) : "minute")).toLowerCase(Locale.ROOT);
                if (numStr != null) {
                    int val = Integer.parseInt(numStr);
                    int seconds = unit.startsWith("sec") || unit.contains("सेकंड") ? val
                            : (unit.startsWith("h") || unit.contains("घंट") ? val * 3600 : val * 60);
                    Intent timer = new Intent(AlarmClock.ACTION_SET_TIMER)
                            .putExtra(AlarmClock.EXTRA_LENGTH, Math.max(1, seconds))
                            .putExtra(AlarmClock.EXTRA_MESSAGE, "J.A.R.V.I.S. Timer")
                            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (tryStart(ctx, timer)) {
                        return new ActionResult(true, true, val + " " + unit + " ka timer laga diya.", true);
                    }
                }
            }
        }

        // 7. System Settings shortcuts
        if (low.matches(".*\\b(?:wifi|wi-fi|वाईफाई)\\b.*(?:settings|setting|kholo|open|on|off|सेटिंग|खोलो)?")) {
            if (tryStart(ctx, new Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))) {
                return new ActionResult(true, true, "Wi-Fi settings khol di.", true);
            }
        }
        if (low.matches(".*\\b(?:bluetooth|ब्लूटूथ)\\b.*")) {
            if (tryStart(ctx, new Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))) {
                return new ActionResult(true, true, "Bluetooth settings khol di.", true);
            }
        }
        if (low.matches(".*\\b(?:default\\s+assistant|assistant\\s+settings|डिफ़ॉल्ट\\s+असिस्टेंट)\\b.*")) {
            Intent assist = new Intent(Settings.ACTION_VOICE_INPUT_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (tryStart(ctx, assist) || tryStart(ctx, new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))) {
                return new ActionResult(true, true, "Default Assistant settings khol di — Ultron select karein.", true);
            }
        }

        // 8. Media controls (Play / Pause / Next / Previous)
        if (low.matches("^(?:pause|gaana\\s+roko|music\\s+pause|stop\\s+music|गाना\\s+रोको|पॉज़)$")) {
            dispatchMediaKey(ctx, KeyEvent.KEYCODE_MEDIA_PAUSE);
            return new ActionResult(true, true, "Music pause kar diya.", false);
        }
        if (low.matches("^(?:play\\s+music|resume\\s+music|gaana\\s+chalao|music\\s+play|गाना\\s+चलाओ)$")) {
            dispatchMediaKey(ctx, KeyEvent.KEYCODE_MEDIA_PLAY);
            return new ActionResult(true, true, "Music play kar diya.", false);
        }
        if (low.matches("^(?:next\\s+song|agla\\s+gaana|skip\\s+song|next\\s+track|अगला\\s+गाना)$")) {
            dispatchMediaKey(ctx, KeyEvent.KEYCODE_MEDIA_NEXT);
            return new ActionResult(true, true, "Agla gaana chala diya.", false);
        }
        if (low.matches("^(?:previous\\s+song|pichla\\s+gaana|prev\\s+song|पिछला\\s+गाना)$")) {
            dispatchMediaKey(ctx, KeyEvent.KEYCODE_MEDIA_PREVIOUS);
            return new ActionResult(true, true, "Pichla gaana chala diya.", false);
        }

        // 9. Safe Dialer (never auto-places calls without user tap)
        Matcher cm = CALL_NUM_RE.matcher(trimmed);
        if (cm.matches()) {
            String num = cm.group(1).replaceAll("[^+\\d]", "");
            Intent dial = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + num))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (tryStart(ctx, dial)) {
                return new ActionResult(true, true, num + " dialer me khol diya.", true);
            }
        }

        // 10. Camera / Selfie
        if (low.matches("^(?:open\\s+camera|camera\\s+kholo|camera\\s+open|camera|selfie|selfie\\s+lo|कैमरा\\s+खोलो|कैमरा|सेल्फी)$")) {
            Intent cam = new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (tryStart(ctx, cam)) {
                return new ActionResult(true, true, "Camera khol diya.", true);
            }
        }

        // 11. Maps Navigation
        Matcher mm = MAPS_RE.matcher(trimmed);
        if (mm.matches()) {
            String place = (mm.group(1) != null ? mm.group(1) : mm.group(2)).trim();
            Intent nav = new Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + Uri.encode(place)))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (!tryStart(ctx, nav)) {
                nav = new Intent(Intent.ACTION_VIEW, Uri.parse("https://maps.google.com/?q=" + Uri.encode(place)))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            }
            if (tryStart(ctx, nav)) {
                return new ActionResult(true, true, place + " ka route Maps me khol diya.", true);
            }
        }

        // 12. Google Search
        Matcher gm = GOOGLE_RE.matcher(trimmed);
        if (gm.matches()) {
            String q = (gm.group(1) != null ? gm.group(1) : gm.group(2)).trim();
            Intent web = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.google.com/search?q=" + Uri.encode(q)))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (tryStart(ctx, web)) {
                return new ActionResult(true, true, q + " Google par search kiya.", true);
            }
        }

        // 13. YouTube Play
        Matcher ym = YT_PLAY_RE.matcher(trimmed);
        if (ym.matches()) {
            String q = (ym.group(1) != null ? ym.group(1) : ym.group(2)).trim();
            Intent yt = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/results?search_query=" + Uri.encode(q)))
                    .setPackage("com.google.android.youtube")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (!tryStart(ctx, yt)) {
                yt = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/results?search_query=" + Uri.encode(q)))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            }
            if (tryStart(ctx, yt)) {
                return new ActionResult(true, true, q + " YouTube par khol diya.", true);
            }
        }

        // 14. Quick Calculator / Math
        Matcher mathM = MATH_RE.matcher(low);
        if (mathM.matches()) {
            double a = Double.parseDouble(mathM.group(1));
            String op = mathM.group(2).toLowerCase(Locale.ROOT);
            double b = Double.parseDouble(mathM.group(3));
            Double val = null;
            if (op.equals("+") || op.equals("plus") || op.contains("जोड़")) val = a + b;
            else if (op.equals("-") || op.equals("minus") || op.contains("घटा")) val = a - b;
            else if (op.equals("*") || op.equals("x") || op.equals("×") || op.equals("times") || op.equals("into") || op.equals("guna")) val = a * b;
            else if (op.equals("/") || op.equals("÷") || op.contains("divided") || op.equals("by") || op.equals("bhag")) {
                if (b == 0) return new ActionResult(true, false, "Zero se divide nahi ho sakta.", true);
                val = a / b;
            }
            if (val != null) {
                String ans = Math.abs(val - Math.rint(val)) < 1e-9
                        ? String.valueOf((long) Math.rint(val))
                        : String.format(Locale.ROOT, "%.2f", val);
                return new ActionResult(true, true, "Jawab hai " + ans + ".", true);
            }
        }

        // 15. Read Screen ("screen par kya hai", "read screen", "padho")
        if (low.matches("^(?:read\\s+screen|whats\\s+on\\s+(?:my\\s+)?screen|what's\\s+on\\s+(?:my\\s+)?screen|screen\\s+par\\s+kya\\s+hai|screen\\s+padho|padho|स्क्रीन\\s+पढ़ो)$")) {
            UltronAccessibilityService acc = UltronAccessibilityService.get();
            if (acc == null) {
                return new ActionResult(true, false, "Accessibility OFF hai — Settings me Ultron ON karein.", true);
            }
            String txt = acc.screenText();
            if (txt == null || txt.trim().isEmpty()) {
                return new ActionResult(true, true, "Screen par koi readable text nahi mila.", true);
            }
            String summary = txt.replace('\n', ' ').replaceAll("\\s+", " ").trim();
            if (summary.length() > 180) summary = summary.substring(0, 180) + "…";
            return new ActionResult(true, true, summary, true);
        }

        // 16. Open ANY installed app by label (when phrase is purely "open <app>" / "<app> kholo")
        if (low.matches("^(?:open|launch|kholo|khol\\s+do|ओपन|खोलो)\\s+.+$")
                || low.matches("^.+\\s+(?:open\\s+karo|kholo|khol\\s+do|launch\\s+karo|ओपन\\s+करो|खोलो)$")) {
            if (!low.matches(".*\\b(?:and|aur|then|phir|send|bhejo|search|likho|type|likha)\\b.*")) {
                String label = low
                        .replaceAll("^(?:open|launch|kholo|khol\\s+do|ओपन|खोलो)\\s+", "")
                        .replaceAll("\\s+(?:open\\s+karo|kholo|khol\\s+do|launch\\s+karo|ओपन\\s+करो|खोलो)$", "")
                        .trim();
                Intent app = findLaunchIntentByLabel(ctx, label);
                if (app != null && tryStart(ctx, app)) {
                    return new ActionResult(true, true, label + " khol diya.", true);
                }
            }
        }

        return ActionResult.notHandled();
    }

    private static ActionResult readBattery(Context ctx) {
        Intent status = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (status == null) return new ActionResult(true, false, "Battery status nahi mil paya.", true);
        int level = status.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = status.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        int st = status.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        boolean charging = st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL;
        int pct = (level >= 0 && scale > 0) ? Math.round((level * 100f) / scale) : -1;
        if (pct < 0) return new ActionResult(true, false, "Battery percentage read nahi hua.", true);
        return new ActionResult(true, true,
                "Battery " + pct + " percent hai" + (charging ? " (charging)." : "."), true);
    }

    private static ActionResult setTorch(Context ctx, boolean on) {
        try {
            CameraManager cm = (CameraManager) ctx.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return new ActionResult(true, false, "Flashlight unavailable.", true);
            for (String id : cm.getCameraIdList()) {
                Boolean hasFlash = cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                if (Boolean.TRUE.equals(hasFlash)) {
                    cm.setTorchMode(id, on);
                    torchOn = on;
                    return new ActionResult(true, true, on ? "Torch ON kar diya." : "Torch OFF kar diya.", true);
                }
            }
            return new ActionResult(true, false, "Is device me flashlight nahi mili.", true);
        } catch (Exception e) {
            return new ActionResult(true, false, "Torch toggle nahi ho paya.", true);
        }
    }

    private static ActionResult adjustBrightness(Context ctx, String low) {
        if (!Settings.System.canWrite(ctx)) {
            tryStart(ctx, new Intent(Settings.ACTION_DISPLAY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return new ActionResult(true, true, "Display settings khol di (Modify Settings permission chahiye).", true);
        }
        try {
            int cur = Settings.System.getInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, 128);
            int next = cur;
            if (low.matches(".*\\b(?:full|max|100)\\b.*")) next = 255;
            else if (low.matches(".*\\b(?:low|min|zero|kam|कम)\\b.*")) next = Math.max(15, cur - 60);
            else if (low.matches(".*\\b(?:up|high|badhao|badha|tez|बढ़ाओ)\\b.*")) next = Math.min(255, cur + 60);
            Settings.System.putInt(ctx.getContentResolver(), Settings.System.SCREEN_BRIGHTNESS, next);
            int pct = Math.round((next * 100f) / 255f);
            return new ActionResult(true, true, "Brightness " + pct + " percent set kar di.", true);
        } catch (Exception e) {
            tryStart(ctx, new Intent(Settings.ACTION_DISPLAY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return new ActionResult(true, false, "Display settings khol di.", true);
        }
    }

    private static void dispatchMediaKey(Context ctx, int keyCode) {
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        long t = SystemClock.uptimeMillis();
        am.dispatchMediaKeyEvent(new KeyEvent(t, t, KeyEvent.ACTION_DOWN, keyCode, 0));
        am.dispatchMediaKeyEvent(new KeyEvent(t, t + 20, KeyEvent.ACTION_UP, keyCode, 0));
    }

    private static Intent findLaunchIntentByLabel(Context ctx, String query) {
        String target = query.replaceAll("[^a-z0-9]", "");
        if (target.length() < 2) return null;
        try {
            PackageManager pm = ctx.getPackageManager();
            Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> apps = pm.queryIntentActivities(q, 0);
            if (apps == null) return null;
            String bestPkg = null;
            int bestScore = 0;
            for (ResolveInfo ri : apps) {
                if (ri == null || ri.activityInfo == null) continue;
                String pkg = ri.activityInfo.packageName;
                if (pkg == null || pkg.equals(ctx.getPackageName())) continue;
                CharSequence cs = ri.loadLabel(pm);
                String lbl = cs == null ? "" : cs.toString().toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
                if (lbl.isEmpty()) continue;
                int score = lbl.equals(target) ? 100 : (lbl.startsWith(target) ? 80 : 0);
                if (score > bestScore) {
                    bestScore = score;
                    bestPkg = pkg;
                }
            }
            if (bestPkg == null) return null;
            Intent launch = pm.getLaunchIntentForPackage(bestPkg);
            if (launch != null) launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            return launch;
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean tryStart(Context ctx, Intent i) {
        try {
            ctx.startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}

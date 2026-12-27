package com.ultron.mobile;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native APK download and install hand-off for the in-app updater.
 *
 * Downloads stream directly to app cache on a background thread (avoiding
 * WebView CORS issues and large base64 buffers in JS memory), compute SHA-256
 * while writing, confirm the archive belongs to this package, and open
 * Android's system installer via FileProvider + REQUEST_INSTALL_PACKAGES.
 */
@CapacitorPlugin(name = "ApkInstaller")
public class ApkInstallerPlugin extends Plugin {

    private static final String UPDATES_DIR = "updates";
    private static final String APK_NAME = "ultron-update.apk";
    private static final String PART_NAME = "ultron-update.apk.part";
    private static final int MAX_REDIRECTS = 6;
    private static final int BUFFER_SIZE = 16 * 1024;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean downloading = false;

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void appInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
            ret.put("versionCode", code);
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read app version.", e);
        }
    }

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("allowed", getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            openUnknownSourcesSettings();
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open install settings.", e);
        }
    }

    @PluginMethod
    public void download(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        String expectedRaw = call.getString("expectedSha256", "");
        if (rawUrl.isEmpty()) {
            call.reject("No APK download URL given.");
            return;
        }
        final URL startUrl;
        try {
            startUrl = new URL(rawUrl);
        } catch (Exception e) {
            call.reject("Invalid APK download URL.");
            return;
        }
        if (!isAllowedUrl(startUrl)) {
            call.reject("Updates can only be downloaded over HTTPS from GitHub.");
            return;
        }
        if (downloading) {
            call.reject("An update download is already in progress.");
            return;
        }
        final String expectedSha = normalizeSha(expectedRaw);
        downloading = true;
        call.setKeepAlive(true);

        worker.execute(() -> {
            File dir = new File(getContext().getCacheDir(), UPDATES_DIR);
            File part = new File(dir, PART_NAME);
            File target = new File(dir, APK_NAME);
            HttpURLConnection conn = null;
            try {
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IllegalStateException("Could not create update cache folder.");
                }
                if (part.exists() && !part.delete()) {
                    // Best-effort cleanup; FileOutputStream will overwrite below.
                }

                conn = openFollowingRedirects(startUrl);
                int status = conn.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) {
                    throw new IllegalStateException("Update server answered HTTP " + status + ".");
                }
                long total = conn.getContentLengthLong();
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] buf = new byte[BUFFER_SIZE];
                byte[] magic = new byte[4];
                int magicLen = 0;
                long received = 0;
                long lastEmit = 0;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(part, false)) {
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        if (magicLen < 4) {
                            int take = Math.min(4 - magicLen, n);
                            System.arraycopy(buf, 0, magic, magicLen, take);
                            magicLen += take;
                        }
                        out.write(buf, 0, n);
                        digest.update(buf, 0, n);
                        received += n;

                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= 150) {
                            lastEmit = now;
                            emitProgress(received, total);
                        }
                    }
                    out.flush();
                }

                emitProgress(received, total > 0 ? total : received);

                if (received <= 0 || magicLen < 4
                        || magic[0] != 0x50 || magic[1] != 0x4B
                        || magic[2] != 0x03 || magic[3] != 0x04) {
                    safeDelete(part);
                    throw new IllegalStateException("Downloaded file is not a valid APK.");
                }

                String actualSha = toHex(digest.digest());
                if (!expectedSha.isEmpty() && !expectedSha.equals(actualSha)) {
                    safeDelete(part);
                    throw new IllegalStateException("Checksum mismatch. The downloaded APK was discarded.");
                }

                PackageManager pm = getContext().getPackageManager();
                PackageInfo archive = pm.getPackageArchiveInfo(part.getAbsolutePath(), 0);
                if (archive == null || archive.packageName == null
                        || !getContext().getPackageName().equals(archive.packageName)) {
                    safeDelete(part);
                    throw new IllegalStateException("Downloaded APK does not match this app package.");
                }

                if (target.exists()) safeDelete(target);
                if (!part.renameTo(target)) {
                    throw new IllegalStateException("Could not finalize the downloaded APK.");
                }

                JSObject ret = new JSObject();
                ret.put("path", target.getAbsolutePath());
                ret.put("size", received);
                ret.put("sha256", actualSha);
                call.resolve(ret);
            } catch (Exception e) {
                safeDelete(part);
                call.reject(e.getMessage() == null ? "Download failed." : e.getMessage(), e);
            } finally {
                if (conn != null) conn.disconnect();
                downloading = false;
            }
        });
    }

    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        if (path == null) {
            call.reject("No APK path given.");
            return;
        }
        try {
            Context ctx = getContext();
            File file = new File(path);
            String cache = ctx.getCacheDir().getCanonicalPath();
            if (!file.getCanonicalPath().startsWith(cache + File.separator)) {
                call.reject("The update file must be in the app's cache.");
                return;
            }
            if (!file.exists() || file.length() == 0) {
                call.reject("The update file is missing.");
                return;
            }
            PackageInfo archive = ctx.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), 0);
            if (archive == null || !ctx.getPackageName().equals(archive.packageName)) {
                call.reject("The update file is not a valid package for Ultron.");
                return;
            }
            if (!ctx.getPackageManager().canRequestPackageInstalls()) {
                openUnknownSourcesSettings();
                call.reject(
                        "Allow \"Install unknown apps\" for Ultron, then tap Install Now.",
                        "NEEDS_PERMISSION"
                );
                return;
            }
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the installer.", e);
        }
    }

    /**
     * Optional PackageInstaller.Session-based installer helper.
     * Always triggers Android's standard user-confirmation prompt via
     * ApkInstallResultReceiver (STATUS_PENDING_USER_ACTION -> startActivity).
     */
    @PluginMethod
    public void installWithSession(PluginCall call) {
        String path = call.getString("path");
        if (path == null) {
            call.reject("No APK path given.");
            return;
        }
        worker.execute(() -> {
            PackageInstaller.Session session = null;
            try {
                Context ctx = getContext();
                File file = new File(path);
                String cache = ctx.getCacheDir().getCanonicalPath();
                if (!file.getCanonicalPath().startsWith(cache + File.separator)) {
                    call.reject("The update file must be in the app's cache.");
                    return;
                }
                if (!file.exists() || file.length() == 0) {
                    call.reject("The update file is missing.");
                    return;
                }
                PackageManager pm = ctx.getPackageManager();
                PackageInfo archive = pm.getPackageArchiveInfo(file.getAbsolutePath(), 0);
                if (archive == null || !ctx.getPackageName().equals(archive.packageName)) {
                    call.reject("The update file is not a valid package for Ultron.");
                    return;
                }
                if (!pm.canRequestPackageInstalls()) {
                    openUnknownSourcesSettings();
                    call.reject(
                            "Allow \"Install unknown apps\" for Ultron, then tap Install Now.",
                            "NEEDS_PERMISSION"
                    );
                    return;
                }

                PackageInstaller installer = pm.getPackageInstaller();
                PackageInstaller.SessionParams params =
                        new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(ctx.getPackageName());
                int sessionId = installer.createSession(params);
                session = installer.openSession(sessionId);

                try (InputStream in = new BufferedInputStream(new FileInputStream(file));
                     OutputStream out = session.openWrite("ultron-update.apk", 0, file.length())) {
                    byte[] buf = new byte[BUFFER_SIZE];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                    }
                    session.fsync(out);
                }

                Intent statusIntent = new Intent(ctx, ApkInstallResultReceiver.class);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT
                        | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent pi = PendingIntent.getBroadcast(ctx, sessionId, statusIntent, flags);
                session.commit(pi.getIntentSender());
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("sessionId", sessionId);
                call.resolve(ret);
            } catch (Exception e) {
                if (session != null) {
                    try {
                        session.abandon();
                    } catch (Exception ignored) {
                    }
                }
                call.reject(e.getMessage() == null ? "Session installer failed." : e.getMessage(), e);
            }
        });
    }

    private void openUnknownSourcesSettings() {
        Intent allow = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
        );
        allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(allow);
    }

    private void emitProgress(long received, long total) {
        JSObject data = new JSObject();
        data.put("received", received);
        data.put("total", total > 0 ? total : 0);
        data.put("percent", total > 0 ? (int) Math.min(100, (received * 100L) / total) : -1);
        notifyListeners("downloadProgress", data);
    }

    private static HttpURLConnection openFollowingRedirects(URL initial) throws Exception {
        URL current = initial;
        for (int i = 0; i <= MAX_REDIRECTS; i++) {
            if (!isAllowedUrl(current)) {
                throw new SecurityException("Blocked redirect outside GitHub HTTPS hosts.");
            }
            HttpURLConnection conn = (HttpURLConnection) current.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20_000);
            conn.setReadTimeout(60_000);
            conn.setRequestProperty("User-Agent", "UltronMobile");
            conn.setRequestProperty("Accept", "application/octet-stream");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.trim().isEmpty()) {
                    throw new IllegalStateException("Redirect missing Location header.");
                }
                current = new URL(current, loc.trim());
                continue;
            }
            return conn;
        }
        throw new IllegalStateException("Too many redirects while downloading update.");
    }

    private static boolean isAllowedUrl(URL url) {
        if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
        String host = url.getHost();
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return "github.com".equals(h)
                || "api.github.com".equals(h)
                || h.endsWith(".githubusercontent.com");
    }

    private static String normalizeSha(String raw) {
        if (raw == null) return "";
        String clean = raw.trim().toLowerCase(Locale.ROOT);
        if (clean.startsWith("sha256:")) clean = clean.substring("sha256:".length()).trim();
        return clean.matches("^[0-9a-f]{64}$") ? clean : "";
    }

    private static String toHex(byte[] bytes) {
        char[] hex = "0123456789abcdef".toCharArray();
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xFF;
            out[i * 2] = hex[v >>> 4];
            out[i * 2 + 1] = hex[v & 0x0F];
        }
        return new String(out);
    }

    private static void safeDelete(File f) {
        try {
            if (f != null && f.exists()) f.delete();
        } catch (Exception ignored) {
        }
    }
}

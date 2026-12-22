package com.ultron.mobile;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

/**
 * Opens Android's own installer for an APK the user already approved and
 * verified in the update screen. It never downloads or decides anything:
 * the JS updater does the manifest signature check, the checksum check and the
 * explicit approval; this only hands the verified file to the system dialog.
 */
@CapacitorPlugin(name = "ApkInstaller")
public class ApkInstallerPlugin extends Plugin {

    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        if (path == null) {
            call.reject("No APK path given.");
            return;
        }
        try {
            File file = new File(path);
            String cache = getContext().getCacheDir().getCanonicalPath();
            if (!file.getCanonicalPath().startsWith(cache + File.separator)) {
                call.reject("The update file must be in the app's cache.");
                return;
            }
            if (!file.exists() || file.length() == 0) {
                call.reject("The update file is missing.");
                return;
            }
            if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName()));
                allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(allow);
                call.reject("Allow \"Install unknown apps\" for Ultron, then approve the update again.");
                return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(),
                    getContext().getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the installer.", e);
        }
    }
}

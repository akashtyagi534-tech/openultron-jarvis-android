package com.ultron.mobile.automation;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.Resources;
import android.net.Uri;
import android.os.Build;
import android.os.PatternMatcher;
import android.os.Process;
import android.util.TypedValue;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Module B: Read-only Deep-Link Manifest Inspector & Safe Resolver.
 *
 * Adapted cleanly in pure Java from mobilerun-portal's DeepLinkInspector.
 * Discovers ACTION_VIEW intent-filters from installed apps' base/split APKs
 * without starting any activity, resolves URIs via PackageManager, and guards
 * sensitive schemes (sms/tel/package/market/file/content) with PortalSafetyGuard.
 */
public final class DeepLinkResolver {

    private static final String ANDROID_NS = "http://schemas.android.com/apk/res/android";
    private static final Pattern PKG_PATTERN = Pattern.compile("[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*");
    private static final Pattern SCHEME_PATTERN = Pattern.compile("[A-Za-z][A-Za-z0-9+.-]*");
    private static final int MAX_URI_LEN = 8192;
    private static final int MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
    private static final int MAX_TOTAL_BYTES = 16 * 1024 * 1024;
    private static final int MAX_APKS = 64;
    private static final int MAX_FILTERS = 400;

    private static final class CachedEntry {
        final String fingerprint;
        final JSONArray filters;
        final JSONArray warnings;

        CachedEntry(String fingerprint, JSONArray filters, JSONArray warnings) {
            this.fingerprint = fingerprint;
            this.filters = filters;
            this.warnings = warnings;
        }
    }

    private final Context ctx;
    private final PackageManager pm;
    private final Map<String, CachedEntry> cache = new LinkedHashMap<String, CachedEntry>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, CachedEntry> eldest) {
            return size() > 16;
        }
    };

    public DeepLinkResolver(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.pm = this.ctx.getPackageManager();
    }

    public JSONObject discover(String packageName) throws Exception {
        PackageInfo info = getPkgInfo(packageName);
        ApplicationInfo app = info.applicationInfo;
        if (app == null) throw new IllegalArgumentException("Package metadata unavailable.");

        List<String> paths = new ArrayList<>();
        String base = app.publicSourceDir != null ? app.publicSourceDir : app.sourceDir;
        if (base != null) paths.add(base);
        String[] splits = app.splitPublicSourceDirs != null ? app.splitPublicSourceDirs : app.splitSourceDirs;
        if (splits != null) paths.addAll(Arrays.asList(splits));

        long vc = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
        String fp = vc + ":" + info.lastUpdateTime + ":" + paths.size();

        CachedEntry cached;
        synchronized (cache) {
            cached = cache.get(packageName);
            if (cached != null && !fp.equals(cached.fingerprint)) cached = null;
        }
        if (cached == null) {
            cached = scanApks(packageName, info, paths, fp);
            if (cached.warnings.length() == 0) {
                synchronized (cache) {
                    cache.put(packageName, cached);
                }
            }
        }

        JSONObject out = new JSONObject();
        out.put("package", packageName);
        out.put("versionCode", vc);
        out.put("scope", "manifest");
        out.put("declarationsComplete", cached.warnings.length() == 0);
        out.put("filters", cached.filters);
        out.put("warnings", cached.warnings);
        return out;
    }

    public JSONObject resolve(String packageName, String deepLink, String action) throws Exception {
        getPkgInfo(packageName);
        validateUri(deepLink);
        Uri uri = Uri.parse(deepLink);
        String act = (action == null || action.trim().isEmpty()) ? Intent.ACTION_VIEW : action.trim();
        Intent intent = new Intent(act);
        intent.setData(uri);
        intent.setPackage(packageName);

        int flags = PackageManager.MATCH_DEFAULT_ONLY | PackageManager.GET_RESOLVED_FILTER;
        List<ResolveInfo> resolved = Build.VERSION.SDK_INT >= 33
                ? pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(flags))
                : pm.queryIntentActivities(intent, flags);

        boolean fileExposed = "file".equalsIgnoreCase(uri.getScheme()) && !packageName.equals(ctx.getPackageName());
        JSONArray matches = new JSONArray();
        boolean callable = false;
        for (ResolveInfo ri : resolved) {
            ActivityInfo ai = ri.activityInfo;
            if (ai == null || !packageName.equals(ai.packageName)) continue;
            JSONObject entry = componentJson(ai, ai.name);
            if (fileExposed) entry.put("callable", false);
            callable = callable || entry.optBoolean("callable", false);
            if (ri.filter != null) entry.put("filter", filterJson(ri.filter));
            matches.put(entry);
        }

        JSONObject out = new JSONObject();
        out.put("package", packageName);
        out.put("deepLink", deepLink);
        out.put("canResolve", callable);
        out.put("requiresConfirmation", PortalSafetyGuard.requiresConfirmationScheme(uri.getScheme()));
        out.put("matches", matches);
        JSONArray warnings = new JSONArray();
        if (fileExposed) warnings.put("file_uri_exposed");
        out.put("warnings", warnings);
        return out;
    }

    public JSONObject openDeepLink(String packageName, String deepLink, boolean confirmed) throws Exception {
        validateUri(deepLink);
        Uri uri = Uri.parse(deepLink);
        JSONObject out = new JSONObject();
        if (!confirmed && PortalSafetyGuard.requiresConfirmationScheme(uri.getScheme())) {
            out.put("opened", false);
            out.put("requiresConfirmation", true);
            out.put("reason", "Sentinel requires confirmation for scheme: " + uri.getScheme());
            return out;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (packageName != null && !packageName.trim().isEmpty()) {
            intent.setPackage(packageName.trim());
        }
        ctx.startActivity(intent);
        out.put("opened", true);
        out.put("uri", deepLink);
        return out;
    }

    private CachedEntry scanApks(String pkg, PackageInfo info, List<String> paths, String fp) {
        JSONArray filters = new JSONArray();
        Set<String> warnings = new LinkedHashSet<>();
        Map<String, ActivityInfo> actMap = new HashMap<>();
        if (info.activities != null) {
            for (ActivityInfo ai : info.activities) actMap.put(ai.name, ai);
        }
        Resources res = null;
        try {
            res = pm.getResourcesForApplication(pkg);
        } catch (Throwable ignored) {
        }
        int totalBytes = 0;
        int limit = Math.min(paths.size(), MAX_APKS);
        if (paths.size() > MAX_APKS) warnings.add("manifest_limit_exceeded");
        outer:
        for (int idx = 0; idx < limit; idx++) {
            String src = idx == 0 ? "base" : "split:" + idx;
            if (totalBytes >= MAX_TOTAL_BYTES) {
                warnings.add("manifest_limit_exceeded");
                break;
            }
            try (ZipFile zip = new ZipFile(paths.get(idx))) {
                ZipEntry entry = zip.getEntry("AndroidManifest.xml");
                if (entry == null) {
                    warnings.add("manifest_missing:" + src);
                    continue;
                }
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                try (InputStream is = zip.getInputStream(entry)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        totalBytes += n;
                        if (bos.size() + n > MAX_MANIFEST_BYTES || totalBytes > MAX_TOTAL_BYTES) {
                            throw new IllegalStateException("Manifest too large");
                        }
                        bos.write(buf, 0, n);
                    }
                }
                BinaryManifestReader.ManifestElement root = BinaryManifestReader.read(bos.toByteArray());
                for (BinaryManifestReader.ManifestElement app : root.children) {
                    if (!"application".equals(app.name)) continue;
                    for (BinaryManifestReader.ManifestElement comp : app.children) {
                        if (!"activity".equals(comp.name) && !"activity-alias".equals(comp.name)) continue;
                        String rawName = androidAttr(comp, "name", res);
                        if (rawName == null || rawName.isEmpty()) continue;
                        String actName = rawName.startsWith(".") ? pkg + rawName
                                : rawName.indexOf('.') < 0 ? pkg + "." + rawName : rawName;
                        for (BinaryManifestReader.ManifestElement flt : comp.children) {
                            if (!"intent-filter".equals(flt.name)) continue;
                            JSONArray actions = new JSONArray();
                            boolean hasView = false;
                            JSONArray categories = new JSONArray();
                            boolean hasDefault = false;
                            JSONArray dataArr = new JSONArray();
                            for (BinaryManifestReader.ManifestElement ch : flt.children) {
                                if ("action".equals(ch.name)) {
                                    String a = androidAttr(ch, "name", res);
                                    if (a != null) {
                                        actions.put(a);
                                        if (Intent.ACTION_VIEW.equals(a)) hasView = true;
                                    }
                                } else if ("category".equals(ch.name)) {
                                    String cat = androidAttr(ch, "name", res);
                                    if (cat != null) {
                                        categories.put(cat);
                                        if (Intent.CATEGORY_DEFAULT.equals(cat)) hasDefault = true;
                                    }
                                } else if ("data".equals(ch.name)) {
                                    JSONObject d = new JSONObject();
                                    for (BinaryManifestReader.ManifestAttribute at : ch.attributes) {
                                        if (!ANDROID_NS.equals(at.namespaceUri)) continue;
                                        String v = resolveAttr(at, res, true);
                                        if (v != null) d.put(at.name, v);
                                    }
                                    if (d.length() > 0) dataArr.put(d);
                                }
                            }
                            if (!hasView || dataArr.length() == 0) continue;
                            if (filters.length() >= MAX_FILTERS) {
                                warnings.add("filter_limit_exceeded");
                                break outer;
                            }
                            JSONObject item = componentJson(actMap.get(actName), actName);
                            item.put("callable", item.optBoolean("callable", false) && hasDefault);
                            item.put("actions", actions);
                            item.put("categories", categories);
                            String av = androidAttr(flt, "autoVerify", res);
                            item.put("autoVerify", "true".equals(av) || "1".equals(av));
                            item.put("data", dataArr);
                            item.put("source", src);
                            filters.put(item);
                        }
                    }
                }
            } catch (Throwable ignored) {
                warnings.add("manifest_unreadable:" + src);
            }
        }
        return new CachedEntry(fp, filters, new JSONArray(warnings));
    }

    private String androidAttr(BinaryManifestReader.ManifestElement el, String attrName, Resources res) {
        for (BinaryManifestReader.ManifestAttribute a : el.attributes) {
            if (ANDROID_NS.equals(a.namespaceUri) && attrName.equals(a.name)) {
                return resolveAttr(a, res, false);
            }
        }
        return null;
    }

    private static String resolveAttr(BinaryManifestReader.ManifestAttribute a, Resources res, boolean skipConfigDep) {
        if (a.resourceId != null && res != null) {
            try {
                TypedValue tv = new TypedValue();
                res.getValue(a.resourceId, tv, true);
                if (skipConfigDep && tv.changingConfigurations != 0) return null;
                CharSequence cs = tv.coerceToString();
                if (cs != null) return cs.toString();
            } catch (Throwable ignored) {
            }
        }
        return a.value;
    }

    private PackageInfo getPkgInfo(String packageName) throws PackageManager.NameNotFoundException {
        if (packageName == null || packageName.length() > 255 || !PKG_PATTERN.matcher(packageName).matches()) {
            throw new IllegalArgumentException("Invalid package name.");
        }
        int flags = PackageManager.GET_ACTIVITIES | PackageManager.MATCH_DISABLED_COMPONENTS;
        return Build.VERSION.SDK_INT >= 33
                ? pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(flags))
                : pm.getPackageInfo(packageName, flags);
    }

    private static void validateUri(String deepLink) {
        if (deepLink == null || deepLink.isEmpty() || deepLink.length() > MAX_URI_LEN) {
            throw new IllegalArgumentException("Invalid deepLink URI.");
        }
        for (int i = 0; i < deepLink.length(); i++) {
            if (Character.isISOControl(deepLink.charAt(i))) {
                throw new IllegalArgumentException("Control character in deepLink URI.");
            }
        }
        Uri u = Uri.parse(deepLink);
        String scheme = u.getScheme();
        if (scheme == null || !SCHEME_PATTERN.matcher(scheme).matches()) {
            throw new IllegalArgumentException("deepLink must include a valid URI scheme.");
        }
    }

    private JSONObject componentJson(ActivityInfo ai, String fallback) {
        JSONObject o = new JSONObject();
        try {
            boolean enabled = false;
            boolean exported = false;
            String perm = null;
            if (ai != null) {
                int setting = PackageManager.COMPONENT_ENABLED_STATE_DEFAULT;
                try {
                    setting = pm.getComponentEnabledSetting(new ComponentName(ai.packageName, ai.name));
                } catch (Throwable ignored) {
                }
                boolean compOn = setting == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                        || (setting == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && ai.enabled);
                enabled = compOn && ai.applicationInfo != null && ai.applicationInfo.enabled;
                exported = ai.exported;
                perm = ai.permission;
            }
            boolean sameUid = ai != null && ai.applicationInfo != null && ai.applicationInfo.uid == Process.myUid();
            boolean hasPerm = perm == null || perm.isEmpty()
                    || ctx.checkSelfPermission(perm) == PackageManager.PERMISSION_GRANTED;
            o.put("activity", ai != null ? ai.name : fallback);
            o.put("enabled", enabled);
            o.put("exported", exported);
            o.put("callable", enabled && (sameUid || (exported && hasPerm)));
        } catch (Throwable ignored) {
        }
        return o;
    }

    private static JSONObject filterJson(IntentFilter f) throws Exception {
        JSONObject o = new JSONObject();
        JSONArray schemes = new JSONArray();
        for (int i = 0; i < f.countDataSchemes(); i++) schemes.put(f.getDataScheme(i));
        JSONArray hosts = new JSONArray();
        for (int i = 0; i < f.countDataAuthorities(); i++) hosts.put(f.getDataAuthority(i).getHost());
        JSONArray paths = new JSONArray();
        for (int i = 0; i < f.countDataPaths(); i++) {
            PatternMatcher pm = f.getDataPath(i);
            paths.put(pm.getPath());
        }
        o.put("schemes", schemes);
        o.put("hosts", hosts);
        o.put("paths", paths);
        return o;
    }
}

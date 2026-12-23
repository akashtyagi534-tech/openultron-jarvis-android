package com.ultron.mobile.automation;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * JARVIS ULTRA Phase 2 — Storage Access Framework (SAF) File Manager (pure Java).
 *
 * Uses official Android DocumentsContract + ACTION_OPEN_DOCUMENT_TREE so no broad
 * MANAGE_EXTERNAL_STORAGE permission is needed and zero new Gradle dependencies are added.
 */
@CapacitorPlugin(name = "SafFiles")
public class SafFilesPlugin extends Plugin {

    private static final String PREFS = "ultron_saf_folders";
    private static final String KEY_URIS = "tree_uris";
    private static final long MAX_READ_BYTES = 20L * 1024L * 1024L;
    private static final long MAX_HASH_BYTES = 100L * 1024L * 1024L;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @Override
    protected void handleOnDestroy() {
        worker.shutdownNow();
    }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        startActivityForResult(call, i, "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            JSObject ret = new JSObject();
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("Folder URI nahi mila.");
            return;
        }
        try {
            int flags = result.getData().getFlags()
                    & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (flags == 0) {
                flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            }
            getContext().getContentResolver().takePersistableUriPermission(treeUri, flags);
            saveTreeUri(treeUri.toString());
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri rootDoc = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            String name = queryDisplayName(getContext().getContentResolver(), rootDoc, docId);
            JSObject ret = new JSObject();
            ret.put("cancelled", false);
            ret.put("uri", treeUri.toString());
            ret.put("rootDocUri", rootDoc.toString());
            ret.put("name", name);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Folder save failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void listSavedFolders(PluginCall call) {
        ContentResolver cr = getContext().getContentResolver();
        List<UriPermission> persisted = cr.getPersistedUriPermissions();
        List<String> valid = new ArrayList<>();
        JSArray out = new JSArray();
        for (String s : loadTreeUris()) {
            Uri uri = Uri.parse(s);
            boolean ok = false;
            for (UriPermission up : persisted) {
                if (up.getUri().equals(uri) && up.isReadPermission()) {
                    ok = true;
                    break;
                }
            }
            if (!ok) continue;
            valid.add(s);
            try {
                String docId = DocumentsContract.getTreeDocumentId(uri);
                Uri rootDoc = DocumentsContract.buildDocumentUriUsingTree(uri, docId);
                JSObject row = new JSObject();
                row.put("uri", s);
                row.put("rootDocUri", rootDoc.toString());
                row.put("name", queryDisplayName(cr, rootDoc, docId));
                out.put(row);
            } catch (Exception ignored) {
            }
        }
        persistTreeList(valid);
        JSObject ret = new JSObject();
        ret.put("folders", out);
        call.resolve(ret);
    }

    @PluginMethod
    public void removeSavedFolder(PluginCall call) {
        String raw = call.getString("uri", "").trim();
        if (raw.isEmpty()) {
            call.resolve();
            return;
        }
        try {
            Uri uri = Uri.parse(raw);
            getContext().getContentResolver().releasePersistableUriPermission(
                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        } catch (Exception ignored) {
        }
        List<String> list = loadTreeUris();
        list.remove(raw);
        persistTreeList(list);
        call.resolve();
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        final String treeStr = call.getString("treeUri", "").trim();
        final String parentStr = call.getString("parentUri", "").trim();
        if (treeStr.isEmpty()) {
            call.reject("Select a folder first.");
            return;
        }
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                Uri treeUri = Uri.parse(treeStr);
                String parentDocId = parentStr.isEmpty()
                        ? DocumentsContract.getTreeDocumentId(treeUri)
                        : DocumentsContract.getDocumentId(Uri.parse(parentStr));
                List<JSObject> items = listChildren(getContext().getContentResolver(), treeUri, parentDocId);
                Collections.sort(items, (a, b) -> {
                    boolean da = a.optBoolean("isDir", false);
                    boolean db = b.optBoolean("isDir", false);
                    if (da != db) return da ? -1 : 1;
                    return a.getString("name", "").compareToIgnoreCase(b.getString("name", ""));
                });
                JSArray arr = new JSArray();
                for (JSObject it : items) arr.put(it);
                JSObject ret = new JSObject();
                ret.put("files", arr);
                ret.put("parentDocUri", DocumentsContract.buildDocumentUriUsingTree(treeUri, parentDocId).toString());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("List files failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void searchFiles(PluginCall call) {
        final String treeStr = call.getString("treeUri", "").trim();
        final String query = call.getString("query", "").trim().toLowerCase();
        final int maxDepth = Math.max(1, Math.min(5, call.getInt("maxDepth", 3)));
        final int maxResults = Math.max(1, Math.min(250, call.getInt("maxResults", 120)));
        if (treeStr.isEmpty()) {
            call.reject("Select a folder first.");
            return;
        }
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                Uri treeUri = Uri.parse(treeStr);
                String rootId = DocumentsContract.getTreeDocumentId(treeUri);
                List<JSObject> found = new ArrayList<>();
                walkSearch(getContext().getContentResolver(), treeUri, rootId, "", query, 0, maxDepth, maxResults, found);
                JSArray arr = new JSArray();
                for (JSObject f : found) arr.put(f);
                JSObject ret = new JSObject();
                ret.put("files", arr);
                ret.put("capped", found.size() >= maxResults);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Search failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void readFileBase64(PluginCall call) {
        final String uriStr = call.getString("uri", "").trim();
        final long maxBytes = Math.min(MAX_READ_BYTES, Math.max(1024L, call.getLong("maxBytes", MAX_READ_BYTES)));
        if (uriStr.isEmpty()) {
            call.reject("File URI missing.");
            return;
        }
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                Uri uri = Uri.parse(uriStr);
                ContentResolver cr = getContext().getContentResolver();
                String name = queryDisplayName(cr, uri, "file");
                String mime = cr.getType(uri);
                try (InputStream is = cr.openInputStream(uri)) {
                    if (is == null) throw new Exception("Could not open stream.");
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    byte[] buf = new byte[16 * 1024];
                    long total = 0;
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > maxBytes) throw new Exception("File size limit se badi hai (" + (maxBytes / (1024 * 1024)) + " MB).");
                        bos.write(buf, 0, n);
                    }
                    byte[] data = bos.toByteArray();
                    JSObject ret = new JSObject();
                    ret.put("name", name);
                    ret.put("mime", mime == null ? "application/octet-stream" : mime);
                    ret.put("size", data.length);
                    ret.put("base64", Base64.encodeToString(data, Base64.NO_WRAP));
                    call.resolve(ret);
                }
            } catch (Exception e) {
                call.reject("Read failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void writeFileBase64(PluginCall call) {
        final String treeStr = call.getString("treeUri", "").trim();
        final String parentStr = call.getString("parentUri", "").trim();
        final String rawName = call.getString("name", "document.txt");
        final String mime = call.getString("mime", "application/octet-stream");
        final String b64 = call.getString("base64", "");
        if (treeStr.isEmpty()) {
            call.reject("Select a folder first.");
            return;
        }
        final String cleanName = sanitizeName(rawName);
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                Uri treeUri = Uri.parse(treeStr);
                String parentDocId = parentStr.isEmpty()
                        ? DocumentsContract.getTreeDocumentId(treeUri)
                        : DocumentsContract.getDocumentId(Uri.parse(parentStr));
                Uri parentDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentDocId);
                ContentResolver cr = getContext().getContentResolver();
                Uri created = DocumentsContract.createDocument(cr, parentDocUri, mime, cleanName);
                if (created == null) throw new Exception("Could not create document.");
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                try (OutputStream os = cr.openOutputStream(created, "w")) {
                    if (os == null) throw new Exception("Could not open output stream.");
                    os.write(bytes);
                    os.flush();
                }
                JSObject ret = new JSObject();
                ret.put("uri", created.toString());
                ret.put("name", queryDisplayName(cr, created, cleanName));
                ret.put("size", bytes.length);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Write failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void createFolder(PluginCall call) {
        final String treeStr = call.getString("treeUri", "").trim();
        final String parentStr = call.getString("parentUri", "").trim();
        final String name = sanitizeName(call.getString("name", "New Folder"));
        if (treeStr.isEmpty()) {
            call.reject("Select a folder first.");
            return;
        }
        try {
            Uri treeUri = Uri.parse(treeStr);
            String parentDocId = parentStr.isEmpty()
                    ? DocumentsContract.getTreeDocumentId(treeUri)
                    : DocumentsContract.getDocumentId(Uri.parse(parentStr));
            Uri parentDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentDocId);
            Uri created = DocumentsContract.createDocument(
                    getContext().getContentResolver(),
                    parentDocUri,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    name
            );
            if (created == null) throw new Exception("Folder create failed.");
            JSObject ret = new JSObject();
            ret.put("uri", created.toString());
            ret.put("name", name);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Create folder failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void renameFile(PluginCall call) {
        String uriStr = call.getString("uri", "").trim();
        String newName = sanitizeName(call.getString("newName", ""));
        if (uriStr.isEmpty() || newName.isEmpty()) {
            call.reject("File URI aur naya naam chahiye.");
            return;
        }
        try {
            Uri updated = DocumentsContract.renameDocument(getContext().getContentResolver(), Uri.parse(uriStr), newName);
            JSObject ret = new JSObject();
            ret.put("uri", updated != null ? updated.toString() : uriStr);
            ret.put("name", newName);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Rename failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        String uriStr = call.getString("uri", "").trim();
        if (uriStr.isEmpty()) {
            call.reject("File URI missing.");
            return;
        }
        try {
            boolean ok = DocumentsContract.deleteDocument(getContext().getContentResolver(), Uri.parse(uriStr));
            if (!ok) {
                call.reject("Delete failed (permission ya read-only file).");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Delete failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void copyFile(PluginCall call) {
        copyOrMove(call, false);
    }

    @PluginMethod
    public void moveFile(PluginCall call) {
        copyOrMove(call, true);
    }

    private void copyOrMove(PluginCall call, boolean deleteSource) {
        final String srcStr = call.getString("sourceUri", "").trim();
        final String dstTreeStr = call.getString("destTreeUri", "").trim();
        final String dstParentStr = call.getString("destParentUri", "").trim();
        final String reqName = call.getString("newName", "").trim();
        if (srcStr.isEmpty() || dstTreeStr.isEmpty()) {
            call.reject("Source aur destination folder chahiye.");
            return;
        }
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                ContentResolver cr = getContext().getContentResolver();
                Uri src = Uri.parse(srcStr);
                String name = reqName.isEmpty() ? queryDisplayName(cr, src, "copy") : sanitizeName(reqName);
                String mime = cr.getType(src);
                if (mime == null) mime = "application/octet-stream";
                Uri dstTree = Uri.parse(dstTreeStr);
                String parentId = dstParentStr.isEmpty()
                        ? DocumentsContract.getTreeDocumentId(dstTree)
                        : DocumentsContract.getDocumentId(Uri.parse(dstParentStr));
                Uri parentDoc = DocumentsContract.buildDocumentUriUsingTree(dstTree, parentId);
                Uri dst = DocumentsContract.createDocument(cr, parentDoc, mime, name);
                if (dst == null) throw new Exception("Destination file create nahi hui.");
                long copied = 0;
                try (InputStream is = cr.openInputStream(src); OutputStream os = cr.openOutputStream(dst, "w")) {
                    if (is == null || os == null) throw new Exception("Stream open failed.");
                    byte[] buf = new byte[32 * 1024];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        os.write(buf, 0, n);
                        copied += n;
                    }
                    os.flush();
                }
                if (deleteSource) {
                    DocumentsContract.deleteDocument(cr, src);
                }
                JSObject ret = new JSObject();
                ret.put("uri", dst.toString());
                ret.put("name", name);
                ret.put("size", copied);
                ret.put("moved", deleteSource);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject((deleteSource ? "Move" : "Copy") + " failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void sha256(PluginCall call) {
        final String uriStr = call.getString("uri", "").trim();
        if (uriStr.isEmpty()) {
            call.reject("File URI missing.");
            return;
        }
        call.setKeepAlive(true);
        worker.execute(() -> {
            try {
                ContentResolver cr = getContext().getContentResolver();
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long total = 0;
                try (InputStream is = cr.openInputStream(Uri.parse(uriStr))) {
                    if (is == null) throw new Exception("Stream unavailable.");
                    byte[] buf = new byte[32 * 1024];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > MAX_HASH_BYTES) throw new Exception("File > 100 MB (hash skipped).");
                        md.update(buf, 0, n);
                    }
                }
                byte[] digest = md.digest();
                StringBuilder hex = new StringBuilder(digest.length * 2);
                for (byte b : digest) hex.append(String.format("%02x", b));
                JSObject ret = new JSObject();
                ret.put("sha256", hex.toString());
                ret.put("size", total);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Hash failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void openWithSystem(PluginCall call) {
        String uriStr = call.getString("uri", "").trim();
        String mime = call.getString("mime", "*/*");
        if (uriStr.isEmpty()) {
            call.reject("File URI missing.");
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(Uri.parse(uriStr), mime == null || mime.isEmpty() ? "*/*" : mime);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Koi app ye file khol nahi paya: " + e.getMessage());
        }
    }

    private List<JSObject> listChildren(ContentResolver cr, Uri treeUri, String parentDocId) {
        List<JSObject> out = new ArrayList<>();
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        String[] proj = new String[]{
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };
        try (Cursor c = cr.query(childrenUri, proj, null, null, null)) {
            if (c != null) {
                while (c.moveToNext()) {
                    String id = c.getString(0);
                    String name = c.getString(1) == null ? id : c.getString(1);
                    String mime = c.getString(2) == null ? "" : c.getString(2);
                    long size = c.isNull(3) ? 0L : c.getLong(3);
                    long mtime = c.isNull(4) ? 0L : c.getLong(4);
                    boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                    Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, id);
                    JSObject item = new JSObject();
                    item.put("uri", docUri.toString());
                    item.put("docId", id);
                    item.put("name", name);
                    item.put("mime", mime);
                    item.put("isDir", isDir);
                    item.put("size", size);
                    item.put("mtime", mtime);
                    out.put(item);
                }
            }
        }
        return out;
    }

    private void walkSearch(
            ContentResolver cr,
            Uri treeUri,
            String dirId,
            String relPrefix,
            String query,
            int depth,
            int maxDepth,
            int maxResults,
            List<JSObject> found
    ) {
        if (depth > maxDepth || found.size() >= maxResults) return;
        for (JSObject item : listChildren(cr, treeUri, dirId)) {
            if (found.size() >= maxResults) return;
            String name = item.getString("name", "");
            String relPath = relPrefix.isEmpty() ? name : relPrefix + "/" + name;
            boolean isDir = item.optBoolean("isDir", false);
            if (!isDir && (query.isEmpty() || name.toLowerCase().contains(query) || relPath.toLowerCase().contains(query))) {
                item.put("relPath", relPath);
                found.add(item);
            } else if (isDir && depth < maxDepth) {
                walkSearch(cr, treeUri, item.getString("docId", ""), relPath, query, depth + 1, maxDepth, maxResults, found);
            }
        }
    }

    private static String queryDisplayName(ContentResolver cr, Uri docUri, String fallback) {
        try (Cursor c = cr.query(docUri, new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (Exception ignored) {
        }
        return fallback;
    }

    private static String sanitizeName(String raw) {
        String s = raw == null ? "" : raw;
        s = s.replace("\\", "/");
        int slash = s.lastIndexOf('/');
        if (slash >= 0) s = s.substring(slash + 1);
        s = s.replaceAll("[\\u0000-\\u001f<>:\"|?*]", "").trim();
        while (s.startsWith(".")) s = s.substring(1).trim();
        if (s.length() > 120) s = s.substring(0, 120);
        return s.isEmpty() ? "file.bin" : s;
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private List<String> loadTreeUris() {
        List<String> list = new ArrayList<>();
        String raw = prefs().getString(KEY_URIS, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String s = arr.optString(i, "");
                if (!s.isEmpty() && !list.contains(s)) list.add(s);
            }
        } catch (Exception ignored) {
        }
        return list;
    }

    private void saveTreeUri(String uri) {
        List<String> list = loadTreeUris();
        if (!list.contains(uri)) list.add(uri);
        persistTreeList(list);
    }

    private void persistTreeList(List<String> list) {
        JSONArray arr = new JSONArray();
        for (String s : list) arr.put(s);
        prefs().edit().putString(KEY_URIS, arr.toString()).apply();
    }
}

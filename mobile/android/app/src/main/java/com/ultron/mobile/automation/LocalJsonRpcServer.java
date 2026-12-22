package com.ultron.mobile.automation;

import android.content.Context;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Module D: Optional Local Authenticated HTTP (8080) & WebSocket (8081) JSON-RPC Adapter.
 *
 * Pure Java — zero external dependencies (no java-websocket / okhttp).
 * Default OFF. Binds strictly to 127.0.0.1 loopback unless the user explicitly
 * enables LAN exposure. Every endpoint except GET /ping requires the Keystore
 * bearer token (constant-time check). Sentinel Safety Guard blocks irreversible
 * actions unless params.confirmed === true.
 */
public final class LocalJsonRpcServer {

    private static final String TAG = "LocalJsonRpcServer";
    public static final int HTTP_PORT = 8080;
    public static final int WS_PORT = 8081;
    private static final int MAX_BODY_BYTES = 64 * 1024;
    private static final int CLIENT_TIMEOUT_MS = 10_000;
    private static final String WS_GUID = "258EAFA5-E914-47DA-95CC-C5AB0DC85B11";

    private static volatile LocalJsonRpcServer instance;

    private final Context ctx;
    private final DeepLinkResolver deepLinks;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private volatile boolean loopbackOnly = true;
    private ServerSocket httpSocket;
    private ServerSocket wsSocket;
    private ExecutorService pool;
    private Thread httpAcceptor;
    private Thread wsAcceptor;

    private LocalJsonRpcServer(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.deepLinks = new DeepLinkResolver(this.ctx);
    }

    public static synchronized LocalJsonRpcServer get(Context ctx) {
        if (instance == null) instance = new LocalJsonRpcServer(ctx);
        return instance;
    }

    public synchronized boolean start(boolean allowLan) {
        if (running.get()) {
            if (this.loopbackOnly == !allowLan) return true;
            stop();
        }
        // Ensure a Keystore-encrypted auth token exists before opening sockets.
        PortalAuthTokenStore.getOrCreateToken(ctx);
        this.loopbackOnly = !allowLan;
        try {
            InetAddress bind = allowLan ? InetAddress.getByName("0.0.0.0") : InetAddress.getByName("127.0.0.1");
            httpSocket = new ServerSocket();
            httpSocket.setReuseAddress(true);
            httpSocket.bind(new InetSocketAddress(bind, HTTP_PORT), 16);
            httpSocket.setSoTimeout(1000);

            wsSocket = new ServerSocket();
            wsSocket.setReuseAddress(true);
            wsSocket.bind(new InetSocketAddress(bind, WS_PORT), 16);
            wsSocket.setSoTimeout(1000);

            pool = new ThreadPoolExecutor(
                    2, 6, 30L, TimeUnit.SECONDS,
                    new ArrayBlockingQueue<>(24),
                    new ThreadPoolExecutor.AbortPolicy()
            );
            running.set(true);

            httpAcceptor = new Thread(() -> acceptLoop(httpSocket, false), "jarvis-rpc-http");
            httpAcceptor.setDaemon(true);
            httpAcceptor.start();

            wsAcceptor = new Thread(() -> acceptLoop(wsSocket, true), "jarvis-rpc-ws");
            wsAcceptor.setDaemon(true);
            wsAcceptor.start();

            Log.i(TAG, "Started HTTP:" + HTTP_PORT + " WS:" + WS_PORT + " loopbackOnly=" + loopbackOnly);
            return true;
        } catch (Throwable t) {
            Log.e(TAG, "Failed to start LocalJsonRpcServer", t);
            stop();
            return false;
        }
    }

    public synchronized void stop() {
        running.set(false);
        closeQuiet(httpSocket);
        closeQuiet(wsSocket);
        httpSocket = null;
        wsSocket = null;
        if (pool != null) {
            pool.shutdownNow();
            pool = null;
        }
        if (httpAcceptor != null) httpAcceptor.interrupt();
        if (wsAcceptor != null) wsAcceptor.interrupt();
        httpAcceptor = null;
        wsAcceptor = null;
    }

    public boolean isRunning() {
        return running.get();
    }

    public boolean isLoopbackOnly() {
        return loopbackOnly;
    }

    private void acceptLoop(ServerSocket server, boolean isWs) {
        while (running.get() && server != null && !server.isClosed()) {
            try {
                Socket client = server.accept();
                try {
                    client.setSoTimeout(CLIENT_TIMEOUT_MS);
                    ExecutorService p = pool;
                    if (p == null) {
                        closeQuiet(client);
                        break;
                    }
                    p.submit(() -> {
                        if (isWs) handleWs(client);
                        else handleHttp(client);
                    });
                } catch (RejectedExecutionException re) {
                    if (!isWs) {
                        try {
                            writeHttp(client.getOutputStream(), 503, "Service Unavailable", "{\"error\":\"Server busy\"}");
                        } catch (Throwable ignored) {
                        }
                    }
                    closeQuiet(client);
                }
            } catch (SocketTimeoutException ignored) {
            } catch (IOException e) {
                if (running.get()) Log.w(TAG, "acceptLoop ended", e);
                break;
            }
        }
    }

    private void handleHttp(Socket socket) {
        try (Socket s = socket;
             BufferedInputStream in = new BufferedInputStream(s.getInputStream());
             OutputStream out = s.getOutputStream()) {

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                writeHttp(out, 400, "Bad Request", "{\"error\":\"Malformed request line\"}");
                return;
            }
            String method = parts[0].toUpperCase(Locale.ROOT);
            String fullPath = parts[1];
            String path = fullPath.contains("?") ? fullPath.substring(0, fullPath.indexOf('?')) : fullPath;

            Map<String, String> headers = readHeaders(in);
            int contentLen = 0;
            String clRaw = headers.get("content-length");
            if (clRaw != null) {
                try {
                    contentLen = Integer.parseInt(clRaw.trim());
                } catch (NumberFormatException e) {
                    writeHttp(out, 400, "Bad Request", "{\"error\":\"Invalid Content-Length\"}");
                    return;
                }
                if (contentLen < 0 || contentLen > MAX_BODY_BYTES) {
                    writeHttp(out, 413, "Payload Too Large", "{\"error\":\"Body exceeds 64KB\"}");
                    return;
                }
            }

            if ("GET".equals(method) && "/ping".equals(path)) {
                JSONObject ping = new JSONObject();
                ping.put("ok", true);
                ping.put("service", "jarvis-portal");
                ping.put("httpPort", HTTP_PORT);
                ping.put("wsPort", WS_PORT);
                ping.put("loopbackOnly", loopbackOnly);
                writeHttp(out, 200, "OK", ping.toString());
                return;
            }

            String token = extractToken(headers, fullPath);
            if (!PortalAuthTokenStore.matches(ctx, token)) {
                writeHttp(out, 401, "Unauthorized", "{\"error\":\"Unauthorized\"}");
                return;
            }

            if ("GET".equals(method) && "/status".equals(path)) {
                writeHttp(out, 200, "OK", buildStatus().toString());
                return;
            }

            if ("POST".equals(method) && "/rpc".equals(path)) {
                byte[] body = readExact(in, contentLen);
                String text = new String(body, StandardCharsets.UTF_8);
                JSONObject resp = handleRpcJson(text);
                writeHttp(out, 200, "OK", resp.toString());
                return;
            }

            writeHttp(out, 404, "Not Found", "{\"error\":\"Unknown endpoint\"}");
        } catch (Throwable t) {
            Log.w(TAG, "HTTP handler error", t);
        }
    }

    private void handleWs(Socket socket) {
        try (Socket s = socket;
             BufferedInputStream in = new BufferedInputStream(s.getInputStream());
             OutputStream out = s.getOutputStream()) {

            s.setSoTimeout(60_000);
            String reqLine = readLine(in);
            if (reqLine == null) return;
            String[] parts = reqLine.split(" ");
            if (parts.length < 2) return;
            String fullPath = parts[1];
            Map<String, String> headers = readHeaders(in);

            String token = extractToken(headers, fullPath);
            if (!PortalAuthTokenStore.matches(ctx, token)) {
                writeHttp(out, 401, "Unauthorized", "{\"error\":\"Unauthorized\"}");
                return;
            }
            String wsKey = headers.get("sec-websocket-key");
            if (wsKey == null || wsKey.isEmpty()) {
                writeHttp(out, 400, "Bad Request", "{\"error\":\"Missing Sec-WebSocket-Key\"}");
                return;
            }
            String accept = Base64.encodeToString(
                    MessageDigest.getInstance("SHA-1")
                            .digest((wsKey.trim() + WS_GUID).getBytes(StandardCharsets.ISO_8859_1)),
                    Base64.NO_WRAP
            );
            String handshake = "HTTP/1.1 101 Switching Protocols\r\n"
                    + "Upgrade: websocket\r\n"
                    + "Connection: Upgrade\r\n"
                    + "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
            out.write(handshake.getBytes(StandardCharsets.ISO_8859_1));
            out.flush();

            while (running.get() && !s.isClosed()) {
                int b0 = in.read();
                if (b0 == -1) break;
                int b1 = in.read();
                if (b1 == -1) break;
                int opcode = b0 & 0x0f;
                boolean masked = (b1 & 0x80) != 0;
                long len = b1 & 0x7f;
                if (len == 126) {
                    int hi = in.read();
                    int lo = in.read();
                    if (hi == -1 || lo == -1) break;
                    len = (hi << 8) | lo;
                } else if (len == 127) {
                    // Reject oversized 64-bit frames (> 64KB cap).
                    break;
                }
                if (len > MAX_BODY_BYTES) break;
                byte[] maskKey = masked ? readExact(in, 4) : null;
                byte[] payload = readExact(in, (int) len);
                if (masked && maskKey != null) {
                    for (int i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
                }
                if (opcode == 0x8) { // Close
                    writeWsFrame(out, 0x8, new byte[0]);
                    break;
                } else if (opcode == 0x9) { // Ping -> Pong
                    writeWsFrame(out, 0xA, payload);
                } else if (opcode == 0x1) { // Text JSON-RPC
                    JSONObject reply = handleRpcJson(new String(payload, StandardCharsets.UTF_8));
                    writeWsFrame(out, 0x1, reply.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private JSONObject handleRpcJson(String raw) {
        Object id = JSONObject.NULL;
        try {
            JSONObject req = new JSONObject(raw);
            if (req.has("id") && !req.isNull("id")) id = req.get("id");
            String method = req.optString("method", "").trim();
            JSONObject params = req.optJSONObject("params");
            if (params == null) params = new JSONObject();
            if (method.isEmpty()) return rpcErr(id, -32600, "Missing method");

            boolean confirmed = params.optBoolean("confirmed", false);
            if (!confirmed && PortalSafetyGuard.requiresConfirmationMethod(method)) {
                return rpcErr(id, -32010, "Sentinel confirmation required for: " + method);
            }

            Object result = dispatch(method, params, confirmed);
            JSONObject ok = new JSONObject();
            ok.put("jsonrpc", "2.0");
            ok.put("id", id);
            ok.put("result", result);
            return ok;
        } catch (IllegalArgumentException e) {
            return rpcErr(id, -32602, e.getMessage());
        } catch (Throwable t) {
            return rpcErr(id, -32000, t.getMessage() == null ? "RPC error" : t.getMessage());
        }
    }

    private Object dispatch(String method, JSONObject p, boolean confirmed) throws Exception {
        switch (method) {
            case "device.status":
                return buildStatus();
            case "device.screenText": {
                UltronAccessibilityService a11y = UltronAccessibilityService.get();
                if (a11y == null) throw new IllegalArgumentException("Accessibility disabled");
                JSONObject o = new JSONObject();
                o.put("text", a11y.screenText());
                return o;
            }
            case "device.screenNodes": {
                UltronAccessibilityService a11y = UltronAccessibilityService.get();
                if (a11y == null) throw new IllegalArgumentException("Accessibility disabled");
                JSONObject o = new JSONObject();
                o.put("nodes", a11y.screenNodes());
                return o;
            }
            case "ime.status": {
                JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
                JSONObject o = new JSONObject();
                o.put("available", ime != null);
                o.put("selected", JarvisKeyboardIME.isSelected(ctx));
                o.put("hasInputConnection", ime != null && ime.hasInputConnection());
                return o;
            }
            case "ime.typeText": {
                JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
                if (ime == null) throw new IllegalArgumentException("Jarvis Keyboard IME not active");
                JarvisKeyboardIME.InputResult r = ime.inputText(p.optString("text", ""), p.optBoolean("clear", false), confirmed);
                JSONObject o = new JSONObject();
                o.put("result", r.name());
                return o;
            }
            case "ime.clearText": {
                JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
                if (ime == null) throw new IllegalArgumentException("Jarvis Keyboard IME not active");
                JSONObject o = new JSONObject();
                o.put("result", ime.clearText(confirmed).name());
                return o;
            }
            case "ime.keyEvent": {
                JarvisKeyboardIME ime = JarvisKeyboardIME.getInstance();
                if (ime == null) throw new IllegalArgumentException("Jarvis Keyboard IME not active");
                JSONObject o = new JSONObject();
                o.put("sent", ime.sendKeyEventDirect(p.optInt("keyCode", 66), confirmed));
                return o;
            }
            case "clipboard.read": {
                if (!confirmed) throw new IllegalArgumentException("Explicit confirmed=true required for clipboard.read");
                JSONObject o = new JSONObject();
                o.put("text", JarvisKeyboardIME.readClipboard(ctx));
                return o;
            }
            case "clipboard.write": {
                if (!confirmed) throw new IllegalArgumentException("Explicit confirmed=true required for clipboard.write");
                JSONObject o = new JSONObject();
                o.put("ok", JarvisKeyboardIME.writeClipboard(ctx, p.optString("text", "")));
                return o;
            }
            case "deeplink.discover":
                return deepLinks.discover(p.optString("package", ""));
            case "deeplink.resolve":
                return deepLinks.resolve(p.optString("package", ""), p.optString("deepLink", ""), p.optString("action", ""));
            case "deeplink.open":
                return deepLinks.openDeepLink(p.optString("package", ""), p.optString("deepLink", ""), confirmed);
            case "notifications.recent": {
                JSONObject o = new JSONObject();
                o.put("notifications", UltronNotificationListener.recent(p.optInt("limit", 20), p.optString("pkg", "")));
                return o;
            }
            case "notifications.queued": {
                JSONObject o = new JSONObject();
                o.put("batches", NotificationDebounceQueue.peekBatches(p.optInt("limit", 20)));
                return o;
            }
            case "watchdog.status":
                return KeepAliveWatchdog.status(ctx);
            default:
                throw new IllegalArgumentException("Method not found: " + method);
        }
    }

    private JSONObject buildStatus() throws Exception {
        JSONObject o = KeepAliveWatchdog.status(ctx);
        o.put("accessibility", UltronAccessibilityService.get() != null);
        o.put("notificationsConnected", UltronNotificationListener.isConnected());
        o.put("imeAvailable", JarvisKeyboardIME.isAvailable());
        o.put("imeSelected", JarvisKeyboardIME.isSelected(ctx));
        o.put("rpcRunning", running.get());
        o.put("loopbackOnly", loopbackOnly);
        o.put("httpPort", HTTP_PORT);
        o.put("wsPort", WS_PORT);
        return o;
    }

    private static JSONObject rpcErr(Object id, int code, String message) {
        JSONObject out = new JSONObject();
        JSONObject err = new JSONObject();
        try {
            err.put("code", code);
            err.put("message", message == null ? "error" : message);
            out.put("jsonrpc", "2.0");
            out.put("id", id == null ? JSONObject.NULL : id);
            out.put("error", err);
        } catch (Throwable ignored) {
        }
        return out;
    }

    private static String extractToken(Map<String, String> headers, String fullPath) {
        String auth = headers.get("authorization");
        if (auth != null) {
            String t = auth.trim();
            if (t.toLowerCase(Locale.ROOT).startsWith("bearer ")) return t.substring(7).trim();
            return t;
        }
        String x = headers.get("x-jarvis-token");
        if (x != null && !x.trim().isEmpty()) return x.trim();
        int q = fullPath.indexOf('?');
        if (q >= 0 && q + 1 < fullPath.length()) {
            String qs = fullPath.substring(q + 1);
            for (String pair : qs.split("&")) {
                if (pair.startsWith("token=")) return pair.substring(6).trim();
            }
        }
        return null;
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int prev = -1;
        while (bos.size() < 8192) {
            int c = in.read();
            if (c == -1) return bos.size() == 0 ? null : bos.toString("ISO-8859-1");
            if (c == '\n') {
                byte[] b = bos.toByteArray();
                int len = (prev == '\r' && b.length > 0) ? b.length - 1 : b.length;
                return new String(b, 0, len, StandardCharsets.ISO_8859_1);
            }
            bos.write(c);
            prev = c;
        }
        return bos.toString("ISO-8859-1");
    }

    private static Map<String, String> readHeaders(InputStream in) throws IOException {
        Map<String, String> map = new HashMap<>();
        String line;
        int count = 0;
        while (count++ < 64 && (line = readLine(in)) != null && !line.isEmpty()) {
            int idx = line.indexOf(':');
            if (idx > 0) {
                map.put(line.substring(0, idx).trim().toLowerCase(Locale.ROOT), line.substring(idx + 1).trim());
            }
        }
        return map;
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] buf = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(buf, off, len - off);
            if (n == -1) throw new EOFException("Unexpected end of stream");
            off += n;
        }
        return buf;
    }

    private static void writeHttp(OutputStream out, int status, String reason, String jsonBody) throws IOException {
        byte[] b = jsonBody.getBytes(StandardCharsets.UTF_8);
        String hdr = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + b.length + "\r\n"
                + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.ISO_8859_1));
        out.write(b);
        out.flush();
    }

    private static void writeWsFrame(OutputStream out, int opcode, byte[] payload) throws IOException {
        out.write(0x80 | (opcode & 0x0f));
        if (payload.length < 126) {
            out.write(payload.length);
        } else {
            out.write(126);
            out.write((payload.length >> 8) & 0xff);
            out.write(payload.length & 0xff);
        }
        if (payload.length > 0) out.write(payload);
        out.flush();
    }

    private static void closeQuiet(java.io.Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (Throwable ignored) {
        }
    }
}

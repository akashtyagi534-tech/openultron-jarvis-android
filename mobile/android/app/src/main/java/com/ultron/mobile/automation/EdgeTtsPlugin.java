package com.ultron.mobile.automation;

import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Free, unlimited, keyless on-device Microsoft Edge Neural TTS client using
 * pure-Java RFC 6455 TLS WebSocket + SSML + Android MediaPlayer.
 *
 * Zero external backend, zero API key, zero new Gradle dependencies, zero new permissions.
 * Enforces a strict 3000ms connect/handshake timeout so callers silently fall back
 * to Android's built-in TextToSpeech when offline or unreachable.
 *
 * Latency: the TLS WebSocket is kept alive between sentences/utterances and reused
 * (same speech.config connection) instead of performing a fresh TCP + TLS + WS
 * handshake per sentence. An idle connection that the server has closed is detected
 * and transparently replaced with one fresh connection retry.
 */
@CapacitorPlugin(name = "EdgeTts")
public class EdgeTtsPlugin extends Plugin {

    private static final String TAG = "EdgeTtsPlugin";
    private static final int CONNECT_TIMEOUT_MS = 3_000;
    private static final int HANDSHAKE_READ_TIMEOUT_MS = 3_000;
    private static final int STREAM_READ_TIMEOUT_MS = 8_000;
    private static final int MAX_TEXT_CHARS = 1_200;
    private static final int MAX_AUDIO_BYTES = 8 * 1024 * 1024;
    /** Keep an idle Edge WebSocket warm briefly so the next sentence skips TCP+TLS+WS handshake. */
    private static final long IDLE_KEEP_MS = 25_000L;
    private static final SecureRandom RNG = new SecureRandom();
    private static final ExecutorService EXEC = Executors.newCachedThreadPool();

    private static final AtomicInteger PLAY_SEQ = new AtomicInteger(0);
    private static final Object LOCK = new Object();
    private static volatile SSLSocket activeSocket;
    // Reusable idle connection (handshake + speech.config already done).
    private static volatile SSLSocket idleSocket;
    private static volatile BufferedInputStream idleIn;
    private static volatile OutputStream idleOut;
    private static volatile long idleAt;
    private static volatile MediaPlayer activePlayer;
    private static volatile File activeTempFile;
    private static volatile PluginCall activeCall;

    @PluginMethod
    public void speak(PluginCall call) {
        final String rawText = call.getString("text", "");
        final String text = sanitizeText(rawText);
        if (text.isEmpty()) {
            JSObject ok = new JSObject();
            ok.put("ok", true);
            ok.put("engine", "edge");
            ok.put("bytes", 0);
            call.resolve(ok);
            return;
        }
        final String voice = safeVoice(call.getString("voice", "en-GB-RyanNeural"));
        final double rate = call.getDouble("rate", 1.0);
        final int pitchPct = call.getInt("pitchPct", 0);
        final String lang = safeLang(call.getString("lang", "en-IN"), voice);

        final int seq = PLAY_SEQ.incrementAndGet();
        stopActiveResources("cancelled_by_new_utterance");
        synchronized (LOCK) {
            activeCall = call;
        }

        EXEC.execute(() -> {
            File mp3File = null;
            try {
                byte[] mp3 = synthesizeWithRetry(seq, text, voice, rate, pitchPct, lang);
                if (seq != PLAY_SEQ.get()) {
                    resolveCancelled(call);
                    return;
                }
                if (mp3 == null || mp3.length == 0) {
                    rejectIfCurrent(seq, call, "Edge-TTS returned empty audio.");
                    return;
                }
                File cacheDir = getContext().getCacheDir();
                mp3File = new File(cacheDir, "edge-tts-" + seq + ".mp3");
                try (FileOutputStream fos = new FileOutputStream(mp3File)) {
                    fos.write(mp3);
                }
                if (seq != PLAY_SEQ.get()) {
                    deleteQuiet(mp3File);
                    resolveCancelled(call);
                    return;
                }
                playMp3(seq, call, mp3File, mp3.length);
            } catch (Exception e) {
                deleteQuiet(mp3File);
                if (seq == PLAY_SEQ.get()) {
                    Log.w(TAG, "Edge-TTS synthesis/playback failed: " + e.getMessage());
                    rejectIfCurrent(seq, call, e.getMessage() != null ? e.getMessage() : "Edge-TTS error");
                } else {
                    resolveCancelled(call);
                }
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        PLAY_SEQ.incrementAndGet();
        stopActiveResources("stopped");
        JSObject ok = new JSObject();
        ok.put("ok", true);
        call.resolve(ok);
    }

    @Override
    protected void handleOnDestroy() {
        PLAY_SEQ.incrementAndGet();
        stopActiveResources("destroyed");
        closeIdleSocket();
        super.handleOnDestroy();
    }

    private static void closeIdleSocket() {
        SSLSocket s;
        synchronized (LOCK) {
            s = idleSocket;
            idleSocket = null;
            idleIn = null;
            idleOut = null;
            idleAt = 0;
        }
        closeQuiet(s);
    }

    private byte[] synthesizeWithRetry(int seq, String text, String voice, double rate, int pitchPct, String lang) throws Exception {
        try {
            return synthesizeOnce(seq, text, voice, rate, pitchPct, lang, false, false);
        } catch (ClockSkewRetryException retry) {
            if (seq != PLAY_SEQ.get()) return new byte[0];
            Log.i(TAG, "Adjusted Edge-TTS clock skew after HTTP 403; retrying once");
            return synthesizeOnce(seq, text, voice, rate, pitchPct, lang, true, true);
        }
    }

    private byte[] synthesizeOnce(int seq, String text, String voice, double rate, int pitchPct, String lang,
                                  boolean isClockRetry, boolean forceFresh) throws Exception {
        SSLSocket socket = null;
        BufferedInputStream in = null;
        OutputStream out = null;
        boolean reused = false;
        try {
            // 0. Reuse a warm keep-alive WebSocket when one is available.
            if (!forceFresh) {
                SSLSocket pooled = null;
                BufferedInputStream pooledIn = null;
                OutputStream pooledOut = null;
                long pooledAt = 0;
                synchronized (LOCK) {
                    if (seq != PLAY_SEQ.get()) return new byte[0];
                    if (idleSocket != null && idleIn != null && idleOut != null) {
                        pooled = idleSocket;
                        pooledIn = idleIn;
                        pooledOut = idleOut;
                        pooledAt = idleAt;
                        idleSocket = null;
                        idleIn = null;
                        idleOut = null;
                        idleAt = 0;
                    }
                }
                if (pooled != null) {
                    long age = System.currentTimeMillis() - pooledAt;
                    boolean usable = age <= IDLE_KEEP_MS && pooled.isConnected() && !pooled.isClosed();
                    if (usable) {
                        socket = pooled;
                        in = pooledIn;
                        out = pooledOut;
                        reused = true;
                        synchronized (LOCK) {
                            if (seq == PLAY_SEQ.get()) activeSocket = socket;
                        }
                        if (seq != PLAY_SEQ.get()) return new byte[0];
                    } else {
                        closeQuiet(pooled);
                    }
                }
            }

            String ts = rfcTimestamp();
            if (socket == null) {
                String gec = EdgeTtsDrm.generateSecMsGec();
                String muid = EdgeTtsDrm.generateMuid();
                String connId = UUID.randomUUID().toString().replace("-", "");
                byte[] keyBytes = new byte[16];
                RNG.nextBytes(keyBytes);
                String wsKey = Base64.encodeToString(keyBytes, Base64.NO_WRAP);

                String path = EdgeTtsDrm.BASE_PATH
                        + "?TrustedClientToken=" + EdgeTtsDrm.TRUSTED_CLIENT_TOKEN
                        + "&Sec-MS-GEC=" + gec
                        + "&Sec-MS-GEC-Version=" + EdgeTtsDrm.SEC_MS_GEC_VERSION
                        + "&ConnectionId=" + connId;

                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                socket = (SSLSocket) factory.createSocket();
                synchronized (LOCK) {
                    if (seq != PLAY_SEQ.get()) {
                        closeQuiet(socket);
                        socket = null;
                        return new byte[0];
                    }
                    activeSocket = socket;
                }
                socket.connect(new InetSocketAddress(EdgeTtsDrm.BASE_HOST, 443), CONNECT_TIMEOUT_MS);
                socket.setSoTimeout(HANDSHAKE_READ_TIMEOUT_MS);
                socket.startHandshake();

                out = socket.getOutputStream();
                String handshake = "GET " + path + " HTTP/1.1\r\n"
                        + "Host: " + EdgeTtsDrm.BASE_HOST + "\r\n"
                        + "Upgrade: websocket\r\n"
                        + "Connection: Upgrade\r\n"
                        + "Sec-WebSocket-Key: " + wsKey + "\r\n"
                        + "Sec-WebSocket-Version: 13\r\n"
                        + "Pragma: no-cache\r\n"
                        + "Cache-Control: no-cache\r\n"
                        + "Origin: " + EdgeTtsDrm.ORIGIN + "\r\n"
                        + "User-Agent: " + EdgeTtsDrm.USER_AGENT + "\r\n"
                        + "Cookie: muid=" + muid + ";\r\n"
                        + "\r\n";
                out.write(handshake.getBytes(StandardCharsets.US_ASCII));
                out.flush();

                in = new BufferedInputStream(socket.getInputStream());
                String statusLine = readAsciiLine(in);
                if (statusLine == null) throw new IOException("Empty Edge-TTS handshake response");
                String dateHeader = null;
                String hdr;
                while ((hdr = readAsciiLine(in)) != null && !hdr.isEmpty()) {
                    if (hdr.length() > 5 && hdr.substring(0, 5).equalsIgnoreCase("date:")) {
                        dateHeader = hdr.substring(5).trim();
                    }
                }
                if (!statusLine.contains(" 101 ")) {
                    if (statusLine.contains(" 403 ") && !isClockRetry && dateHeader != null) {
                        EdgeTtsDrm.adjustSkewFromDateHeader(dateHeader);
                        throw new ClockSkewRetryException();
                    }
                    throw new IOException("Edge-TTS handshake failed: " + statusLine);
                }

                // 1. Send speech.config once per connection.
                String configMsg = "X-Timestamp:" + ts + "\r\n"
                        + "Content-Type:application/json; charset=utf-8\r\n"
                        + "Path:speech.config\r\n\r\n"
                        + "{\"context\":{\"synthesis\":{\"audio\":{\"metadataoptions\":{"
                        + "\"sentenceBoundaryEnabled\":\"false\",\"wordBoundaryEnabled\":\"false\"},"
                        + "\"outputFormat\":\"audio-24khz-48kbitrate-mono-mp3\"}}}}";
                sendWsFrame(out, 0x1, configMsg.getBytes(StandardCharsets.UTF_8));
            }

            socket.setSoTimeout(STREAM_READ_TIMEOUT_MS);

            // 2. Send SSML (fresh request id on every utterance, reused connection included).
            String reqId = UUID.randomUUID().toString().replace("-", "");
            String ssml = buildSsml(text, voice, rate, pitchPct, lang);
            String ssmlMsg = "X-RequestId:" + reqId + "\r\n"
                    + "Content-Type:application/ssml+xml\r\n"
                    + "X-Timestamp:" + ts + "Z\r\n"
                    + "Path:ssml\r\n\r\n"
                    + ssml;
            sendWsFrame(out, 0x1, ssmlMsg.getBytes(StandardCharsets.UTF_8));

            // 3. Receive audio chunks until Path:turn.end
            ByteArrayOutputStream audioOut = new ByteArrayOutputStream(16 * 1024);
            ByteArrayOutputStream fragOut = new ByteArrayOutputStream();
            int fragOpcode = -1;
            boolean turnEnd = false;

            while (seq == PLAY_SEQ.get()) {
                WsFrame frame = readWsFrame(in);
                if (frame == null) break;
                int op = frame.opcode;
                if (op == 0x8) break; // Close
                if (op == 0x9) {
                    sendWsFrame(out, 0xA, frame.payload); // Pong
                    continue;
                }
                if (op == 0xA) continue; // Pong

                byte[] data;
                int effOp;
                if (op == 0x0) {
                    fragOut.write(frame.payload);
                    if (!frame.fin) continue;
                    data = fragOut.toByteArray();
                    effOp = fragOpcode;
                    fragOut.reset();
                    fragOpcode = -1;
                } else if (!frame.fin) {
                    fragOpcode = op;
                    fragOut.reset();
                    fragOut.write(frame.payload);
                    continue;
                } else {
                    data = frame.payload;
                    effOp = op;
                }

                if (effOp == 0x1) {
                    String txt = new String(data, StandardCharsets.UTF_8);
                    if (txt.contains("Path:turn.end")) {
                        turnEnd = true;
                        break;
                    }
                } else if (effOp == 0x2 && data.length > 2) {
                    int hdrLen = ((data[0] & 0xFF) << 8) | (data[1] & 0xFF);
                    int bodyStart = 2 + hdrLen;
                    if (bodyStart <= data.length) {
                        String meta = new String(data, 2, hdrLen, StandardCharsets.UTF_8);
                        if (meta.contains("Path:audio")) {
                            int chunkLen = data.length - bodyStart;
                            if (audioOut.size() + chunkLen > MAX_AUDIO_BYTES) {
                                throw new IOException("Edge-TTS audio exceeded size cap.");
                            }
                            audioOut.write(data, bodyStart, chunkLen);
                        }
                    }
                }
            }

            if (seq != PLAY_SEQ.get()) {
                // Cancelled by a newer utterance/stop: do not keep this connection.
                return new byte[0];
            }
            if (!turnEnd) {
                throw new IOException("Edge-TTS connection closed before turn.end");
            }

            // 4. Park the healthy WebSocket for the next sentence (skip TLS/WS handshake).
            synchronized (LOCK) {
                if (activeSocket == socket) activeSocket = null;
                if (seq == PLAY_SEQ.get() && idleSocket == null) {
                    idleSocket = socket;
                    idleIn = in;
                    idleOut = out;
                    idleAt = System.currentTimeMillis();
                    socket = null; // ownership moved to the idle pool
                }
            }
            return audioOut.toByteArray();
        } catch (ClockSkewRetryException retry) {
            throw retry;
        } catch (Exception e) {
            if (reused && !forceFresh && seq == PLAY_SEQ.get()) {
                // The server closed our warm connection while it was idle (or it went
                // stale): retry this utterance once on a brand-new connection.
                Log.i(TAG, "Edge-TTS warm connection stale, reconnecting: " + e.getMessage());
                synchronized (LOCK) {
                    if (activeSocket == socket) activeSocket = null;
                }
                if (socket != null) {
                    closeQuiet(socket);
                    socket = null;
                }
                return synthesizeOnce(seq, text, voice, rate, pitchPct, lang, isClockRetry, true);
            }
            throw e;
        } finally {
            synchronized (LOCK) {
                if (activeSocket == socket) activeSocket = null;
            }
            if (socket != null) closeQuiet(socket);
        }
    }

    private void playMp3(int seq, PluginCall call, File mp3File, int byteLen) {
        try {
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build());
            mp.setDataSource(mp3File.getAbsolutePath());
            mp.setOnCompletionListener(player -> {
                cleanupPlayer(player, mp3File);
                resolveDone(seq, call, byteLen);
            });
            mp.setOnErrorListener((player, what, extra) -> {
                cleanupPlayer(player, mp3File);
                rejectIfCurrent(seq, call, "MediaPlayer error " + what + "/" + extra);
                return true;
            });
            synchronized (LOCK) {
                if (seq != PLAY_SEQ.get()) {
                    cleanupPlayer(mp, mp3File);
                    resolveCancelled(call);
                    return;
                }
                activePlayer = mp;
                activeTempFile = mp3File;
            }
            mp.prepare();
            if (seq != PLAY_SEQ.get()) {
                cleanupPlayer(mp, mp3File);
                resolveCancelled(call);
                return;
            }
            mp.start();
        } catch (Exception e) {
            deleteQuiet(mp3File);
            rejectIfCurrent(seq, call, "Audio playback failed: " + e.getMessage());
        }
    }

    private void cleanupPlayer(MediaPlayer player, File f) {
        synchronized (LOCK) {
            if (activePlayer == player) activePlayer = null;
            if (activeTempFile == f) activeTempFile = null;
        }
        try {
            player.reset();
        } catch (Exception ignored) {
            // safe teardown
        }
        try {
            player.release();
        } catch (Exception ignored) {
            // safe teardown
        }
        deleteQuiet(f);
    }

    /** Immediately stop active Edge Neural TTS playback from native code (e.g. barge-in). */
    public static void stopPlaybackNow() {
        PLAY_SEQ.incrementAndGet();
        stopActiveResources("barge_in");
    }

    private static void stopActiveResources(String reason) {
        SSLSocket s;
        MediaPlayer mp;
        File f;
        PluginCall prev;
        synchronized (LOCK) {
            s = activeSocket;
            mp = activePlayer;
            f = activeTempFile;
            prev = activeCall;
            activeSocket = null;
            activePlayer = null;
            activeTempFile = null;
            activeCall = null;
        }
        closeQuiet(s);
        if (mp != null) {
            try {
                if (mp.isPlaying()) mp.stop();
            } catch (Exception ignored) {
                // ignore illegal state on stop
            }
            try {
                mp.release();
            } catch (Exception ignored) {
                // safe teardown
            }
        }
        deleteQuiet(f);
        if (prev != null) {
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("cancelled", true);
            ret.put("reason", reason);
            try {
                prev.resolve(ret);
            } catch (Exception ignored) {
                // already settled
            }
        }
    }

    private void resolveDone(int seq, PluginCall call, int byteLen) {
        synchronized (LOCK) {
            if (activeCall == call) activeCall = null;
        }
        if (seq != PLAY_SEQ.get()) return;
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("engine", "edge");
        ret.put("bytes", byteLen);
        try {
            call.resolve(ret);
        } catch (Exception ignored) {
            // already settled
        }
    }

    private void resolveCancelled(PluginCall call) {
        synchronized (LOCK) {
            if (activeCall == call) activeCall = null;
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("cancelled", true);
        try {
            call.resolve(ret);
        } catch (Exception ignored) {
            // already settled
        }
    }

    private void rejectIfCurrent(int seq, PluginCall call, String message) {
        synchronized (LOCK) {
            if (activeCall == call) activeCall = null;
        }
        if (seq != PLAY_SEQ.get()) return;
        try {
            call.reject(message);
        } catch (Exception ignored) {
            // already settled
        }
    }

    private static String buildSsml(String text, String voice, double rate, int pitchPct, String lang) {
        int ratePct = (int) Math.round((Math.max(0.5, Math.min(1.6, rate)) - 1.0) * 100.0);
        int clampedPitch = Math.max(-50, Math.min(50, pitchPct));
        String rateStr = (ratePct >= 0 ? "+" : "") + ratePct + "%";
        String pitchStr = (clampedPitch >= 0 ? "+" : "") + clampedPitch + "%";
        return "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='" + escapeXml(lang) + "'>"
                + "<voice name='" + escapeXml(voice) + "'>"
                + "<prosody pitch='" + pitchStr + "' rate='" + rateStr + "'>"
                + escapeXml(text)
                + "</prosody></voice></speak>";
    }

    private static String sanitizeText(String raw) {
        if (raw == null) return "";
        String clean = raw
                .replaceAll("(?i)<break\\s+[^>]*\\/?>", " ")
                .replaceAll("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]", " ")
                .replaceAll("\\s+", " ")
                .trim();
        return clean.length() > MAX_TEXT_CHARS ? clean.substring(0, MAX_TEXT_CHARS) : clean;
    }

    private static String escapeXml(String s) {
        return s.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&apos;");
    }

    private static String safeVoice(String raw) {
        if (raw == null) return "en-GB-RyanNeural";
        String clean = raw.trim().replaceAll("[^a-zA-Z0-9\\-]", "");
        return clean.isEmpty() ? "en-GB-RyanNeural" : clean;
    }

    private static String safeLang(String raw, String voice) {
        if (voice.length() >= 5 && voice.charAt(2) == '-') {
            String fromVoice = voice.substring(0, 5);
            if (fromVoice.matches("[a-z]{2}-[A-Z]{2}")) return fromVoice;
        }
        String clean = (raw == null ? "en-IN" : raw.trim());
        return clean.matches("[a-z]{2}-[A-Z]{2}") ? clean : "en-IN";
    }

    private static String rfcTimestamp() {
        SimpleDateFormat sdf = new SimpleDateFormat("EEE MMM dd yyyy HH:mm:ss 'GMT+0000 (Coordinated Universal Time)'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date());
    }

    private static String readAsciiLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream(64);
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') buf.write(b);
            if (buf.size() > 8192) throw new IOException("HTTP header line too long");
        }
        if (b == -1 && buf.size() == 0) return null;
        return new String(buf.toByteArray(), StandardCharsets.US_ASCII);
    }

    private static void sendWsFrame(OutputStream out, int opcode, byte[] payload) throws IOException {
        ByteArrayOutputStream frame = new ByteArrayOutputStream(payload.length + 14);
        frame.write(0x80 | (opcode & 0x0F));
        int len = payload.length;
        if (len <= 125) {
            frame.write(0x80 | len);
        } else if (len <= 65535) {
            frame.write(0x80 | 126);
            frame.write((len >>> 8) & 0xFF);
            frame.write(len & 0xFF);
        } else {
            frame.write(0x80 | 127);
            long l = len;
            for (int i = 7; i >= 0; i--) frame.write((int) ((l >>> (8 * i)) & 0xFF));
        }
        byte[] mask = new byte[4];
        RNG.nextBytes(mask);
        frame.write(mask);
        for (int i = 0; i < len; i++) {
            frame.write(payload[i] ^ mask[i & 3]);
        }
        synchronized (out) {
            out.write(frame.toByteArray());
            out.flush();
        }
    }

    private static WsFrame readWsFrame(InputStream in) throws IOException {
        int b0 = in.read();
        if (b0 == -1) return null;
        int b1 = in.read();
        if (b1 == -1) throw new EOFException("Unexpected EOF in WS frame");
        boolean fin = (b0 & 0x80) != 0;
        int opcode = b0 & 0x0F;
        boolean masked = (b1 & 0x80) != 0;
        long len = b1 & 0x7F;
        if (len == 126) {
            int h = in.read(), l = in.read();
            if (h < 0 || l < 0) throw new EOFException("Unexpected EOF in WS len16");
            len = ((h & 0xFF) << 8) | (l & 0xFF);
        } else if (len == 127) {
            long val = 0;
            for (int i = 0; i < 8; i++) {
                int bt = in.read();
                if (bt < 0) throw new EOFException("Unexpected EOF in WS len64");
                val = (val << 8) | (bt & 0xFF);
            }
            len = val;
        }
        if (len < 0 || len > MAX_AUDIO_BYTES) {
            throw new IOException("WS frame too large: " + len);
        }
        byte[] mask = null;
        if (masked) {
            mask = new byte[4];
            readFully(in, mask);
        }
        byte[] payload = new byte[(int) len];
        readFully(in, payload);
        if (mask != null) {
            for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        }
        return new WsFrame(fin, opcode, payload);
    }

    private static void readFully(InputStream in, byte[] dst) throws IOException {
        int off = 0;
        while (off < dst.length) {
            int n = in.read(dst, off, dst.length - off);
            if (n < 0) throw new EOFException("Unexpected EOF reading WS payload");
            off += n;
        }
    }

    private static void closeQuiet(SSLSocket s) {
        if (s != null) {
            try {
                s.close();
            } catch (Exception ignored) {
                // ignore close errors
            }
        }
    }

    private static void deleteQuiet(File f) {
        if (f != null && f.exists()) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private static final class ClockSkewRetryException extends Exception {
    }

    private static final class WsFrame {
        final boolean fin;
        final int opcode;
        final byte[] payload;

        WsFrame(boolean fin, int opcode, byte[] payload) {
            this.fin = fin;
            this.opcode = opcode;
            this.payload = payload;
        }
    }
}

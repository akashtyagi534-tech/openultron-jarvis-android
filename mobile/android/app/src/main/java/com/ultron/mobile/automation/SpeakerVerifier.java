package com.ultron.mobile.automation;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;

import org.json.JSONArray;

/**
 * Lightweight on-device speaker verification ("Boss Voiceprint Lock").
 *
 * Extracts a compact 26-dimensional acoustic voiceprint embedding from 16 kHz
 * mono PCM audio:
 *  - 12 log-energy Mel-spaced band means (normalized)
 *  - 10 DCT cepstral coefficients (MFCC-like envelope proxy)
 *  - Energy std, zero-crossing rate, spectral centroid proxy, spectral rolloff proxy
 *
 * Stored privately per app install. No raw voice recordings ever leave the device.
 */
public final class SpeakerVerifier {

    private static final String PREFS = "jarvis_voiceprint_prefs";
    private static final String KEY_EMBED = "boss_embedding";
    private static final String KEY_SAMPLES = "boss_sample_count";
    private static final String KEY_ENABLED = "voice_lock_enabled";
    private static final String KEY_THRESHOLD = "voice_lock_threshold";
    private static final String KEY_TEMP_SUM = "boss_temp_sum";
    private static final String KEY_TEMP_COUNT = "boss_temp_count";

    private static final int SAMPLE_RATE = 16000;
    private static final int DIM = 26;
    private static final int DEFAULT_THRESHOLD = 72;

    private static volatile long bypassUntilMs = 0L;

    private SpeakerVerifier() {}

    public static void grantManualBypass(long durationMs) {
        bypassUntilMs = System.currentTimeMillis() + Math.max(5_000L, durationMs);
    }

    public static boolean isBypassActive() {
        return System.currentTimeMillis() < bypassUntilMs;
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static boolean isEnabled(Context ctx) {
        return prefs(ctx).getBoolean(KEY_ENABLED, false);
    }

    public static int getThreshold(Context ctx) {
        return Math.max(45, Math.min(95, prefs(ctx).getInt(KEY_THRESHOLD, DEFAULT_THRESHOLD)));
    }

    public static int getSampleCount(Context ctx) {
        return prefs(ctx).getInt(KEY_SAMPLES, 0);
    }

    public static boolean isEnrolled(Context ctx) {
        return loadEmbedding(ctx) != null && getSampleCount(ctx) > 0;
    }

    public static void setConfig(Context ctx, boolean enabled, int threshold) {
        int safe = Math.max(45, Math.min(95, threshold));
        prefs(ctx).edit()
                .putBoolean(KEY_ENABLED, enabled)
                .putInt(KEY_THRESHOLD, safe)
                .apply();
    }

    public static void clear(Context ctx) {
        prefs(ctx).edit()
                .remove(KEY_EMBED)
                .remove(KEY_SAMPLES)
                .remove(KEY_TEMP_SUM)
                .remove(KEY_TEMP_COUNT)
                .putBoolean(KEY_ENABLED, false)
                .apply();
    }

    private static double[] loadEmbedding(Context ctx) {
        try {
            String raw = prefs(ctx).getString(KEY_EMBED, null);
            if (raw == null || raw.isEmpty()) return null;
            JSONArray arr = new JSONArray(raw);
            if (arr.length() != DIM) return null;
            double[] out = new double[DIM];
            for (int i = 0; i < DIM; i++) out[i] = arr.optDouble(i, 0.0);
            return out;
        } catch (Exception e) {
            return null;
        }
    }

    private static String toJson(double[] v) {
        JSONArray arr = new JSONArray();
        for (double x : v) {
            try {
                arr.put(Double.isFinite(x) ? x : 0.0);
            } catch (Exception ignored) {
                try {
                    arr.put(0.0);
                } catch (Exception ignored2) {
                }
            }
        }
        return arr.toString();
    }

    private static double[] parseJsonArray(String raw) {
        try {
            if (raw == null || raw.isEmpty()) return null;
            JSONArray arr = new JSONArray(raw);
            if (arr.length() != DIM) return null;
            double[] out = new double[DIM];
            for (int i = 0; i < DIM; i++) out[i] = arr.optDouble(i, 0.0);
            return out;
        } catch (Exception e) {
            return null;
        }
    }

    private static void normalize(double[] v) {
        double norm = 0.0;
        for (double x : v) norm += x * x;
        norm = Math.sqrt(norm);
        if (norm < 1e-9) return;
        for (int i = 0; i < v.length; i++) v[i] /= norm;
    }

    /** Record ~durationMs of 16 kHz mono PCM from the microphone. */
    public static short[] recordPcm(int durationMs) throws Exception {
        int clamped = Math.max(800, Math.min(4500, durationMs));
        int totalSamples = (SAMPLE_RATE * clamped) / 1000;
        int minBuf = AudioRecord.getMinBufferSize(
                SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufSize = Math.max(minBuf, 4096);
        AudioRecord rec = new AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                bufSize);
        if (rec.getState() != AudioRecord.STATE_INITIALIZED) {
            rec.release();
            throw new Exception("Microphone unavailable for voiceprint capture.");
        }
        short[] out = new short[totalSamples];
        int filled = 0;
        try {
            rec.startRecording();
            short[] chunk = new short[1024];
            while (filled < totalSamples) {
                int n = rec.read(chunk, 0, Math.min(chunk.length, totalSamples - filled));
                if (n <= 0) break;
                System.arraycopy(chunk, 0, out, filled, n);
                filled += n;
            }
        } finally {
            try {
                rec.stop();
            } catch (Exception ignored) {
            }
            rec.release();
        }
        if (filled < SAMPLE_RATE / 3) {
            throw new Exception("Voice sample bahut chhota hai. Thoda zor se bolo.");
        }
        if (filled < totalSamples) {
            short[] trimmed = new short[filled];
            System.arraycopy(out, 0, trimmed, 0, filled);
            return trimmed;
        }
        return out;
    }

    /** Convert raw little-endian 16-bit PCM bytes into short samples. */
    public static short[] bytesToShorts(byte[] pcm) {
        if (pcm == null || pcm.length < 2) return new short[0];
        int count = pcm.length / 2;
        short[] out = new short[count];
        for (int i = 0; i < count; i++) {
            int lo = pcm[i * 2] & 0xFF;
            int hi = pcm[i * 2 + 1];
            out[i] = (short) ((hi << 8) | lo);
        }
        return out;
    }

    /** Extract normalized 26-dim acoustic voiceprint embedding from PCM samples. */
    public static double[] extractEmbedding(short[] pcm) {
        if (pcm == null || pcm.length < 400) return null;
        int frameLen = 320; // 20 ms
        int hop = 160; // 10 ms
        int numBands = 12;
        double[] bandSums = new double[numBands];
        double zcrSum = 0.0;
        double centroidSum = 0.0;
        double rolloffSum = 0.0;
        double rmsSum = 0.0;
        double rmsSqSum = 0.0;
        int activeFrames = 0;

        for (int start = 0; start + frameLen <= pcm.length; start += hop) {
            double energy = 0.0;
            int zcr = 0;
            double prev = pcm[start] / 32768.0;
            double[] frame = new double[frameLen];
            for (int i = 0; i < frameLen; i++) {
                double s = pcm[start + i] / 32768.0;
                frame[i] = s;
                energy += s * s;
                if (i > 0 && ((prev >= 0 && s < 0) || (prev < 0 && s >= 0))) zcr++;
                prev = s;
            }
            double rms = Math.sqrt(energy / frameLen);
            if (rms < 0.012) continue; // skip silence frames

            activeFrames++;
            rmsSum += rms;
            rmsSqSum += rms * rms;
            zcrSum += (double) zcr / frameLen;

            // Lightweight Goertzel-like multi-band energy across human vocal spectrum (120..3800 Hz).
            double bandTotal = 1e-9;
            double weightedFreq = 0.0;
            double[] bandE = new double[numBands];
            for (int b = 0; b < numBands; b++) {
                double frac = (double) b / (numBands - 1);
                double freq = 120.0 * Math.pow(3800.0 / 120.0, frac);
                double omega = 2.0 * Math.PI * freq / SAMPLE_RATE;
                double coeff = 2.0 * Math.cos(omega);
                double s1 = 0.0, s2 = 0.0;
                for (int i = 0; i < frameLen; i++) {
                    double win = 0.54 - 0.46 * Math.cos(2.0 * Math.PI * i / (frameLen - 1));
                    double s0 = frame[i] * win + coeff * s1 - s2;
                    s2 = s1;
                    s1 = s0;
                }
                double p = Math.max(1e-9, s1 * s1 + s2 * s2 - coeff * s1 * s2);
                bandE[b] = Math.log(p);
                bandSums[b] += bandE[b];
                bandTotal += p;
                weightedFreq += p * frac;
            }
            centroidSum += weightedFreq / bandTotal;

            double cum = 0.0;
            double roll = 1.0;
            for (int b = 0; b < numBands; b++) {
                cum += Math.exp(bandE[b]);
                if (cum >= 0.85 * bandTotal) {
                    roll = (double) b / (numBands - 1);
                    break;
                }
            }
            rolloffSum += roll;
        }

        if (activeFrames < 4) return null;

        double[] vec = new double[DIM];
        double bandMean = 0.0;
        for (int b = 0; b < numBands; b++) {
            vec[b] = bandSums[b] / activeFrames;
            bandMean += vec[b];
        }
        bandMean /= numBands;
        for (int b = 0; b < numBands; b++) {
            vec[b] -= bandMean; // subtract loudness offset so volume differences don't skew score
        }

        // 10 DCT cepstral coefficients capture vocal-tract timbre shape.
        for (int c = 0; c < 10; c++) {
            double sum = 0.0;
            for (int b = 0; b < numBands; b++) {
                sum += vec[b] * Math.cos(Math.PI * (c + 1) * (b + 0.5) / numBands);
            }
            vec[12 + c] = sum * Math.sqrt(2.0 / numBands);
        }

        double meanRms = rmsSum / activeFrames;
        double varRms = Math.max(0.0, (rmsSqSum / activeFrames) - meanRms * meanRms);
        vec[22] = Math.sqrt(varRms) * 10.0;
        vec[23] = (zcrSum / activeFrames) * 8.0;
        vec[24] = (centroidSum / activeFrames) * 3.0;
        vec[25] = (rolloffSum / activeFrames) * 3.0;

        normalize(vec);
        return vec;
    }

    /** Record & accumulate one enrollment sample into the temporary centroid. */
    public static int enrollSample(Context ctx, int durationMs) throws Exception {
        short[] pcm = recordPcm(durationMs);
        double[] emb = extractEmbedding(pcm);
        if (emb == null) {
            throw new Exception("Awaaz clear nahi aayi — mic ke paas thoda loud bolo.");
        }
        SharedPreferences p = prefs(ctx);
        double[] sum = parseJsonArray(p.getString(KEY_TEMP_SUM, null));
        int count = p.getInt(KEY_TEMP_COUNT, 0);
        if (sum == null) {
            sum = new double[DIM];
            count = 0;
        }
        for (int i = 0; i < DIM; i++) sum[i] += emb[i];
        count++;
        p.edit()
                .putString(KEY_TEMP_SUM, toJson(sum))
                .putInt(KEY_TEMP_COUNT, count)
                .apply();
        return count;
    }

    /** Finalize enrollment from collected samples and save the normalized voiceprint. */
    public static int finishEnrollment(Context ctx) throws Exception {
        SharedPreferences p = prefs(ctx);
        double[] sum = parseJsonArray(p.getString(KEY_TEMP_SUM, null));
        int count = p.getInt(KEY_TEMP_COUNT, 0);
        if (sum == null || count <= 0) {
            throw new Exception("Pehle kam se kam 1 voice sample record karo.");
        }
        for (int i = 0; i < DIM; i++) sum[i] /= count;
        normalize(sum);
        p.edit()
                .putString(KEY_EMBED, toJson(sum))
                .putInt(KEY_SAMPLES, count)
                .putBoolean(KEY_ENABLED, true)
                .remove(KEY_TEMP_SUM)
                .remove(KEY_TEMP_COUNT)
                .apply();
        return count;
    }

    /** Return similarity score 0..100 against enrolled Boss voiceprint (-1 if not enrolled). */
    public static int matchScore(Context ctx, short[] pcm) {
        double[] ref = loadEmbedding(ctx);
        if (ref == null) return -1;
        double[] cand = extractEmbedding(pcm);
        if (cand == null) return 0;
        double dot = 0.0;
        for (int i = 0; i < DIM; i++) dot += ref[i] * cand[i];
        // Map cosine similarity [-0.1..1.0] smoothly into [0..100]%.
        double pct = Math.max(0.0, Math.min(100.0, ((dot + 0.1) / 1.1) * 100.0));
        return (int) Math.round(pct);
    }

    /** Verify a PCM chunk if Voice Lock is active. Returns true when allowed to proceed. */
    public static boolean allowCommand(Context ctx, short[] pcm) {
        if (!isEnabled(ctx) || isBypassActive() || !isEnrolled(ctx)) return true;
        if (pcm == null || pcm.length < 400) return false;
        int score = matchScore(ctx, pcm);
        return score >= getThreshold(ctx);
    }
}

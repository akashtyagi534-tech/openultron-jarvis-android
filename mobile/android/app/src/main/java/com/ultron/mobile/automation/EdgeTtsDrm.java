package com.ultron.mobile.automation;

import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Random;
import java.util.TimeZone;

/**
 * Pure-Java implementation of Microsoft Edge Read Aloud v2 Sec-MS-GEC token generation
 * (zero external dependencies). Ported from rany2/edge-tts v7.3.0 protocol specification
 * with automatic clock-skew correction from server HTTP Date headers.
 */
public final class EdgeTtsDrm {

    public static final String BASE_HOST = "speech.platform.bing.com";
    public static final String BASE_PATH = "/consumer/speech/synthesize/readaloud/edge/v1";
    public static final String TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
    public static final String CHROMIUM_FULL_VERSION = "143.0.3650.75";
    public static final String CHROMIUM_MAJOR_VERSION = "143";
    public static final String SEC_MS_GEC_VERSION = "2-" + CHROMIUM_FULL_VERSION;
    public static final String ORIGIN = "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold";
    public static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/" + CHROMIUM_MAJOR_VERSION + ".0.0.0 Safari/537.36 "
                    + "Edg/" + CHROMIUM_MAJOR_VERSION + ".0.0.0";

    private static final long WIN_EPOCH_SEC = 11644473600L;
    private static volatile double clockSkewSec = 0.0;
    private static final Random RNG = new Random();

    private static final int[] SHA256_INITIAL = {
            0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A,
            0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19
    };

    private static final int[] SHA256_STATE = {
            0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A,
            0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2
    };

    private static final int[] SHA256_SCHEDULE = {
            0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA,
            0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6,
            0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33,
            0xD258B060, 0x72766564
    };

    private static final int[] SHA256_K = {
            0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
            0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
            0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
            0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
            0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
            0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
            0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
            0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2
    };

    private static final int SHA256_ADJ = 0xC9DC06A7;
    private static final int[] SHA256_BLOCK_K;
    private static final int SIGMA0_ADJ = 0x059C0B80;
    private static final int SIGMA1_ADJ = 0x000B92C0;

    static {
        SHA256_BLOCK_K = SHA256_K.clone();
        SHA256_BLOCK_K[14] = SHA256_ADJ;
    }

    private static final int[][] CS64_COEFF = {
            {0xE82E91B1, 0xB32700D0}, {0x44DE24C6, 0x88DFF51D},
            {0x3BEB65BC, 0x29514038}, {0xC89C5933, 0xB328CBDF},
            {0x8D1EC211, 0xD405B4D5}, {0x314EF5D5, 0x26E55F3C},
            {0xE92491B1, 0x607801C6}, {0xF0A5B9D5, 0x82B2C1FB},
            {0x06064CF3, 0xFA51A3DA}, {0xDA79FA60, 0x207CC464},
            {0xBED20560, 0x3C3C74F3}, {0x89F9C9F8, 0xD2D14B61},
            {0x35FA38C6, 0xBB04A2C1}, {0xCB49E3C6, 0xC5626167}
    };
    private static final int CS64_FACTOR = 0x82893933;
    private static final int CS64_ADJ0 = 0xF2F90B1A;
    private static final int CS64_ADJ1 = 0x0B1A0000;

    private static final char[] HEX = "0123456789ABCDEF".toCharArray();

    private EdgeTtsDrm() {
    }

    public static void adjustSkewFromDateHeader(String dateHeader) {
        if (dateHeader == null || dateHeader.trim().isEmpty()) return;
        String[] patterns = {
                "EEE, dd MMM yyyy HH:mm:ss zzz",
                "EEEE, dd-MMM-yy HH:mm:ss zzz",
                "EEE MMM d HH:mm:ss yyyy"
        };
        for (String p : patterns) {
            try {
                SimpleDateFormat sdf = new SimpleDateFormat(p, Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("GMT"));
                Date d = sdf.parse(dateHeader.trim());
                if (d != null) {
                    double serverSec = d.getTime() / 1000.0;
                    double clientSec = (System.currentTimeMillis() / 1000.0) + clockSkewSec;
                    clockSkewSec += (serverSec - clientSec);
                    return;
                }
            } catch (ParseException ignored) {
                // try next RFC 2616 date format
            }
        }
    }

    public static String generateMuid() {
        byte[] b = new byte[16];
        RNG.nextBytes(b);
        return toHexUpper(b);
    }

    public static String generateSecMsGec() {
        return generateSecMsGec((System.currentTimeMillis() / 1000.0) + clockSkewSec);
    }

    public static String generateSecMsGec(double unixSeconds) {
        long secs = (long) Math.floor(unixSeconds + WIN_EPOCH_SEC);
        secs -= Math.floorMod(secs, 300L);
        long ticks100ns = secs * 10_000_000L;
        byte[] data = (ticks100ns + TRUSTED_CLIENT_TOKEN).getBytes(StandardCharsets.US_ASCII);
        byte[] digest = sha256Digest(data);
        int[] cs = cs64Digest(data, digest);
        byte[] csBytes = new byte[8];
        writeLe32(csBytes, 0, cs[0]);
        writeLe32(csBytes, 4, cs[1]);
        return toHexUpper(csBytes) + "-" + toHexUpper(digest);
    }

    private static int rol16(int v) {
        return (v << 16) | (v >>> 16);
    }

    private static int sigma0(int v) {
        return (v >>> 7) ^ (v << 25) ^ (v >>> 18) ^ (v << 14) ^ (v >>> 3);
    }

    private static int sigma1(int v) {
        return (v >>> 17) ^ (v << 15) ^ (v >>> 19) ^ (v << 13) ^ (v >>> 10);
    }

    private static int bigSigma0(int v) {
        return (v >>> 2) ^ (v << 30) ^ (v >>> 13) ^ (v << 19) ^ (v >>> 22) ^ (v << 10);
    }

    private static int bigSigma1(int v) {
        return (v >>> 6) ^ (v << 26) ^ (v >>> 11) ^ (v << 21) ^ (v >>> 25) ^ (v << 7);
    }

    private static void expandSchedule(int[] words, int firstWord) {
        for (int i = firstWord; i < 64; i++) {
            words[i] = sigma1(words[i - 2]) + words[i - 7] + sigma0(words[i - 15]) + words[i - 16];
        }
    }

    private static int[] sha256Rounds(int[] state, int[] words, int firstRound) {
        int a = state[0], b = state[1], c = state[2], d = state[3];
        int e = state[4], f = state[5], g = state[6], h = state[7];
        int[] k = (firstRound == 14) ? SHA256_BLOCK_K : SHA256_K;
        for (int i = firstRound; i < 64; i++) {
            int t1 = h + bigSigma1(e) + (g ^ (e & (f ^ g))) + k[i] + words[i];
            int t2 = bigSigma0(a) + ((a & b) | (c & (a | b)));
            h = g;
            g = f;
            f = e;
            e = d + t1;
            d = c;
            c = b;
            b = a;
            a = t1 + t2;
        }
        return new int[]{a, b, c, d, e, f, g, h};
    }

    private static int[] sha256Init(byte[] first7) {
        int[] words = new int[64];
        words[14] = ((first7[0] & 0xFF) << 16) | ((first7[1] & 0xFF) << 8) | (first7[2] & 0xFF);
        words[15] = ((first7[3] & 0xFF) << 24) | ((first7[4] & 0xFF) << 16)
                | ((first7[5] & 0xFF) << 8) | (first7[6] & 0xFF);
        for (int i = 16; i < 30; i++) {
            int val = SHA256_SCHEDULE[i - 16];
            if (i - 2 >= 14) {
                int s1 = sigma1(words[i - 2]);
                val += (i == 16) ? (s1 ^ SIGMA1_ADJ) : s1;
            }
            if (i - 7 >= 14) {
                val += words[i - 7];
            }
            if (i - 15 >= 14) {
                int s0 = sigma0(words[i - 15]);
                val += (i == 29) ? (s0 ^ SIGMA0_ADJ) : s0;
            }
            words[i] = val;
        }
        words[30] = sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + SHA256_ADJ - SHA256_K[14];
        expandSchedule(words, 31);
        int[] working = sha256Rounds(SHA256_STATE, words, 14);
        int[] out = new int[8];
        for (int i = 0; i < 8; i++) out[i] = SHA256_INITIAL[i] + working[i];
        return out;
    }

    private static byte[] sha256Digest(byte[] data) {
        int length = 57 + data.length;
        int tailLen = data.length - 7;
        int zeroPad = Math.floorMod(55 - length, 64);
        byte[] padded = new byte[tailLen + 1 + zeroPad + 8];
        System.arraycopy(data, 7, padded, 0, tailLen);
        padded[tailLen] = (byte) 0x80;
        long bitLen = (long) length * 8L;
        int lenPos = padded.length - 8;
        for (int i = 0; i < 8; i++) {
            padded[lenPos + i] = (byte) (bitLen >>> (56 - 8 * i));
        }

        int[] state = sha256Init(data);
        int[] words = new int[64];
        for (int off = 0; off < padded.length; off += 64) {
            for (int i = 0; i < 16; i++) {
                int p = off + i * 4;
                words[i] = ((padded[p] & 0xFF) << 24) | ((padded[p + 1] & 0xFF) << 16)
                        | ((padded[p + 2] & 0xFF) << 8) | (padded[p + 3] & 0xFF);
            }
            expandSchedule(words, 16);
            int[] working = sha256Rounds(state, words, 0);
            for (int i = 0; i < 8; i++) state[i] += working[i];
        }
        byte[] out = new byte[32];
        for (int i = 0; i < 8; i++) {
            out[i * 4] = (byte) (state[i] >>> 24);
            out[i * 4 + 1] = (byte) (state[i] >>> 16);
            out[i * 4 + 2] = (byte) (state[i] >>> 8);
            out[i * 4 + 3] = (byte) state[i];
        }
        return out;
    }

    private static int readLe32(byte[] b, int off) {
        return (b[off] & 0xFF)
                | ((b[off + 1] & 0xFF) << 8)
                | ((b[off + 2] & 0xFF) << 16)
                | ((b[off + 3] & 0xFF) << 24);
    }

    private static void writeLe32(byte[] b, int off, int v) {
        b[off] = (byte) v;
        b[off + 1] = (byte) (v >>> 8);
        b[off + 2] = (byte) (v >>> 16);
        b[off + 3] = (byte) (v >>> 24);
    }

    private static int[] cs64Digest(byte[] data, byte[] digest) {
        int keyA = readLe32(digest, 0) | 1;
        int keyB = readLe32(digest, 4) | 1;
        int facA = keyA * CS64_FACTOR;
        int facB = keyB * CS64_FACTOR;

        byte[] pref = new byte[1 + data.length];
        System.arraycopy(data, 0, pref, 1, data.length);
        int pad = Math.floorMod(-pref.length, 4);
        int wordCount = (pref.length + pad) / 4;
        if ((wordCount & 1) == 1) wordCount++;

        int total = CS64_COEFF.length + wordCount;
        int[] terms = new int[total];
        int[] offsets = new int[total];
        for (int i = 0; i < CS64_COEFF.length; i++) {
            terms[i] = CS64_COEFF[i][0] * ((i & 1) == 0 ? facA : facB);
            offsets[i] = CS64_COEFF[i][1];
        }
        for (int i = 0; i < wordCount; i++) {
            int p = i * 4;
            int w = 0;
            if (p < pref.length) w |= (pref[p] & 0xFF);
            if (p + 1 < pref.length) w |= (pref[p + 1] & 0xFF) << 8;
            if (p + 2 < pref.length) w |= (pref[p + 2] & 0xFF) << 16;
            if (p + 3 < pref.length) w |= (pref[p + 3] & 0xFF) << 24;
            int term = w * ((i & 1) == 0 ? keyA : keyB);
            int offset = rol16(w) * ((i & 1) == 0 ? 0xEF0569FB : 0xC31713DB);
            if (i == 0) {
                term += CS64_ADJ0 * facA;
                offset += CS64_ADJ1;
            }
            terms[CS64_COEFF.length + i] = term;
            offsets[CS64_COEFF.length + i] = offset;
        }

        int swapAcc = 0, swapLast = 0, state = 0, acc = 0;
        for (int i = 0; i < total; i += 2) {
            int x = terms[i];
            int y = terms[i + 1];
            int t = rol16(offsets[i] + x);
            int q = t * 0x76F50F34;
            swapAcc += rol16(q) * 0xC3EFEA97 + q;
            t = rol16(offsets[i + 1] + y);
            q = t * 0x1881CE3C;
            swapLast = rol16(q) * 0x35BD1EC9 + q;
            swapAcc += swapLast;

            state = state * keyA + x;
            state = rol16(state) * 0xCF98B111;
            state = rol16(state) * 0x87085B9F;
            state = rol16(state) * 0x12CEB96D;
            state = rol16(state) * 0x257E1D83;
            acc += state;
            t = state * keyB + y;
            t = rol16(t) * 0xA27416F5;
            t = rol16(t) * 0xD38396FF;
            state = rol16(rol16(t) * 0x7C932B89) * 0xBFA49F69;
            acc += state;
        }
        return new int[]{swapLast ^ state, swapAcc ^ acc};
    }

    private static String toHexUpper(byte[] bytes) {
        char[] out = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int v = bytes[i] & 0xFF;
            out[i * 2] = HEX[v >>> 4];
            out[i * 2 + 1] = HEX[v & 0x0F];
        }
        return new String(out);
    }
}

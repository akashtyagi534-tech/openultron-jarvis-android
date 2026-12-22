package com.ultron.mobile.automation;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Bounded pure-Java reader for Android binary XML (AXML) inside installed APKs.
 * Adapted from mobilerun-portal's BinaryAndroidManifestReader with strict bounds
 * on size, node count, and nesting depth.
 */
final class BinaryManifestReader {

    static final int MAX_BYTES = 4 * 1024 * 1024;
    private static final int MAX_NODES = 10_000;
    private static final int MAX_DEPTH = 128;
    private static final int NO_INDEX = -1;

    static final class ManifestAttribute {
        final String namespaceUri;
        final String name;
        final String value;
        final Integer resourceId;

        ManifestAttribute(String namespaceUri, String name, String value, Integer resourceId) {
            this.namespaceUri = namespaceUri;
            this.name = name;
            this.value = value;
            this.resourceId = resourceId;
        }
    }

    static final class ManifestElement {
        final String name;
        final List<ManifestAttribute> attributes;
        final List<ManifestElement> children;

        ManifestElement(String name, List<ManifestAttribute> attributes, List<ManifestElement> children) {
            this.name = name;
            this.attributes = attributes;
            this.children = children;
        }
    }

    private static final class Chunk {
        final int type;
        final int start;
        final int headerEnd;
        final int end;

        Chunk(int type, int start, int headerEnd, int end) {
            this.type = type;
            this.start = start;
            this.headerEnd = headerEnd;
            this.end = end;
        }
    }

    private static final class OpenElement {
        final String namespace;
        final String name;
        final List<ManifestAttribute> attributes;
        final List<ManifestElement> children = new ArrayList<>();

        OpenElement(String namespace, String name, List<ManifestAttribute> attributes) {
            this.namespace = namespace;
            this.name = name;
            this.attributes = attributes;
        }
    }

    private final byte[] bytes;
    private StringPool pool;
    private int nodeCount = 0;

    private BinaryManifestReader(byte[] bytes) {
        this.bytes = bytes;
    }

    static ManifestElement read(byte[] bytes) {
        if (bytes == null || bytes.length < 8 || bytes.length > MAX_BYTES) {
            throw new IllegalArgumentException("Invalid binary manifest size");
        }
        return new BinaryManifestReader(bytes).parse();
    }

    private ManifestElement parse() {
        Chunk doc = chunk(0, bytes.length);
        if (doc.type != 0x0003 || doc.end != bytes.length) {
            throw new IllegalArgumentException("Expected complete binary XML document");
        }
        ArrayDeque<OpenElement> stack = new ArrayDeque<>();
        ManifestElement root = null;
        int pos = doc.headerEnd;
        while (pos < doc.end) {
            Chunk c = chunk(pos, doc.end);
            switch (c.type) {
                case 0x0001:
                    if (pool != null || nodeCount != 0) {
                        throw new IllegalArgumentException("Unexpected string pool");
                    }
                    pool = new StringPool(c);
                    break;
                case 0x0180:
                    if (pool == null || nodeCount != 0 || (c.end - c.headerEnd) % 4 != 0) {
                        throw new IllegalArgumentException("Invalid resource map");
                    }
                    break;
                case 0x0100:
                case 0x0101:
                    requirePool();
                    requireHeader(c, 8);
                    pool.optional(i32(c.headerEnd));
                    pool.required(i32(c.headerEnd + 4));
                    break;
                case 0x0102: {
                    requirePool();
                    if (root != null) throw new IllegalArgumentException("Multiple XML roots");
                    if (++nodeCount > MAX_NODES || stack.size() >= MAX_DEPTH) {
                        throw new IllegalArgumentException("Binary XML limit exceeded");
                    }
                    requireHeader(c, 20);
                    int ext = c.headerEnd;
                    String ns = pool.optional(i32(ext));
                    String name = pool.required(i32(ext + 4));
                    int attrStart = u16(ext + 8);
                    int attrSize = u16(ext + 10);
                    int count = u16(ext + 12);
                    if (attrStart < 20 || attrSize < 20) {
                        throw new IllegalArgumentException("Invalid attribute layout");
                    }
                    long start = (long) ext + attrStart;
                    long end = start + (long) count * attrSize;
                    if (start > c.end || end > c.end) {
                        throw new IllegalArgumentException("Truncated XML attributes");
                    }
                    List<ManifestAttribute> attrs = new ArrayList<>(count);
                    for (int i = 0; i < count; i++) {
                        int off = (int) (start + (long) i * attrSize);
                        String aNs = pool.optional(i32(off));
                        String aName = pool.required(i32(off + 4));
                        String raw = pool.optional(i32(off + 8));
                        int valueSize = u16(off + 12);
                        if (valueSize < 8 || valueSize > attrSize - 12) {
                            throw new IllegalArgumentException("Invalid typed value");
                        }
                        int type = u8(off + 15);
                        int data = i32(off + 16);
                        Integer resId = (type == 0x01 || type == 0x07) ? data : null;
                        String val = resId != null ? "@0x" + hex(data) : (raw != null ? raw : typedValue(type, data));
                        attrs.add(new ManifestAttribute(aNs, aName, val, resId));
                    }
                    stack.addLast(new OpenElement(ns, name, attrs));
                    break;
                }
                case 0x0103: {
                    requirePool();
                    requireHeader(c, 8);
                    if (stack.isEmpty()) throw new IllegalArgumentException("Unexpected closing tag");
                    String ns = pool.optional(i32(c.headerEnd));
                    String name = pool.required(i32(c.headerEnd + 4));
                    OpenElement open = stack.removeLast();
                    if (!open.name.equals(name) || !eq(open.namespace, ns)) {
                        throw new IllegalArgumentException("Mismatched closing tag");
                    }
                    ManifestElement el = new ManifestElement(open.name, open.attributes, open.children);
                    if (stack.isEmpty()) root = el;
                    else stack.peekLast().children.add(el);
                    break;
                }
                case 0x0104:
                    requirePool();
                    requireHeader(c, 12);
                    if (stack.isEmpty()) throw new IllegalArgumentException("Text outside root");
                    pool.required(i32(c.headerEnd));
                    break;
                default:
                    throw new IllegalArgumentException("Unsupported chunk: 0x" + Integer.toHexString(c.type));
            }
            pos = c.end;
        }
        if (!stack.isEmpty() || root == null) {
            throw new IllegalArgumentException("Incomplete binary XML document");
        }
        return root;
    }

    private String typedValue(int type, int data) {
        switch (type) {
            case 0x00: return data == 1 ? "@empty" : "@null";
            case 0x02:
            case 0x08: return "?0x" + hex(data);
            case 0x03: return pool.required(data);
            case 0x04: return Float.toString(Float.intBitsToFloat(data));
            case 0x05: return complexValue(data, new String[]{"px", "dip", "sp", "pt", "in", "mm"}, 1f);
            case 0x06: return complexValue(data, new String[]{"%", "%p"}, 100f);
            case 0x10: return Integer.toString(data);
            case 0x11: return "0x" + hex(data);
            case 0x12: return Boolean.toString(data != 0);
            default:
                if (type >= 0x1c && type <= 0x1f) return "#" + hex(data);
                return "0x" + hex(data);
        }
    }

    private static String complexValue(int data, String[] units, float mult) {
        int unit = data & 0xf;
        if (unit >= units.length) return "0";
        float[] radices = {1f / 256f, 1f / 32768f, 1f / 8388608f, 1f / 2147483648f};
        float radix = radices[(data >> 4) & 3];
        return ((data & -256) * radix * mult) + units[unit];
    }

    private void requirePool() {
        if (pool == null) throw new IllegalArgumentException("Missing string pool");
    }

    private static void requireHeader(Chunk c, int extBytes) {
        if (c.headerEnd - c.start < 16 || c.end - c.headerEnd < extBytes) {
            throw new IllegalArgumentException("Truncated XML node header");
        }
    }

    private Chunk chunk(int start, int limit) {
        if ((long) start + 8 > limit) throw new IllegalArgumentException("Truncated chunk header");
        int type = u16(start);
        int headerSize = u16(start + 2);
        int size = i32(start + 4);
        if (headerSize < 8 || size < headerSize || (long) start + size > limit) {
            throw new IllegalArgumentException("Invalid chunk bounds");
        }
        return new Chunk(type, start, start + headerSize, start + size);
    }

    private static boolean eq(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }

    private int u8(int off) {
        return bytes[off] & 0xff;
    }

    private int u16(int off) {
        return u8(off) | (u8(off + 1) << 8);
    }

    private int i32(int off) {
        return u16(off) | (u16(off + 2) << 16);
    }

    private static String hex(int v) {
        return String.format(Locale.ROOT, "%08x", v);
    }

    private final class StringPool {
        private final int offsetsStart;
        private final int count;
        private final int dataStart;
        private final int dataEnd;
        private final boolean utf8;
        private final Map<Integer, String> cache = new HashMap<>();
        private long decodedChars = 0L;

        StringPool(Chunk c) {
            if (c.headerEnd - c.start < 28) throw new IllegalArgumentException("Truncated string pool");
            count = i32(c.start + 8);
            int styleCount = i32(c.start + 12);
            utf8 = (i32(c.start + 16) & 0x100) != 0;
            int stringsStart = i32(c.start + 20);
            int stylesStart = i32(c.start + 24);
            offsetsStart = c.headerEnd;
            long offsetsEnd = offsetsStart + ((long) count + styleCount) * 4;
            long stringsAbs = (long) c.start + stringsStart;
            long stylesAbs = stylesStart == 0 ? c.end : (long) c.start + stylesStart;
            if (count < 0 || styleCount < 0 || offsetsEnd > stringsAbs || stringsAbs > stylesAbs || stylesAbs > c.end) {
                throw new IllegalArgumentException("Invalid string pool bounds");
            }
            dataStart = (int) stringsAbs;
            dataEnd = (int) stylesAbs;
        }

        String optional(int idx) {
            return idx == NO_INDEX ? null : required(idx);
        }

        String required(int idx) {
            if (idx < 0 || idx >= count) throw new IllegalArgumentException("Invalid string index");
            int rel = i32(offsetsStart + idx * 4);
            long abs = (long) dataStart + rel;
            if (rel < 0 || abs >= dataEnd) throw new IllegalArgumentException("Invalid string offset");
            int pos = (int) abs;
            String hit = cache.get(pos);
            if (hit != null) return hit;

            int[] cursor = {pos};
            int length = utf8 ? len8(cursor) : len16(cursor);
            long encLen = utf8 ? len8(cursor) : (long) length * 2;
            int term = utf8 ? 1 : 2;
            if (cursor[0] + encLen + term > dataEnd) throw new IllegalArgumentException("Truncated string");
            int end = (int) (cursor[0] + encLen);
            decodedChars += length;
            if (decodedChars > MAX_BYTES) throw new IllegalArgumentException("Decoded string limit exceeded");

            String decoded;
            try {
                if (utf8) {
                    decoded = new String(bytes, cursor[0], end - cursor[0], StandardCharsets.UTF_8);
                } else {
                    decoded = StandardCharsets.UTF_16LE.newDecoder()
                            .onMalformedInput(CodingErrorAction.REPORT)
                            .onUnmappableCharacter(CodingErrorAction.REPORT)
                            .decode(ByteBuffer.wrap(bytes, cursor[0], end - cursor[0]))
                            .toString();
                }
            } catch (CharacterCodingException e) {
                throw new IllegalArgumentException("Invalid string encoding", e);
            }
            cache.put(pos, decoded);
            return decoded;
        }

        private int len8(int[] c) {
            int first = u8(c[0]++);
            return (first & 0x80) != 0 ? ((first & 0x7f) << 8) | u8(c[0]++) : first;
        }

        private int len16(int[] c) {
            int first = u16(c[0]);
            c[0] += 2;
            return (first & 0x8000) != 0 ? ((first & 0x7fff) << 16) | u16(c[0]) : first;
        }
    }
}

package com.ultron.mobile.automation;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Clean Devanagari-to-Hinglish (Roman / Latin script) transliterator so typed
 * WhatsApp messages never appear in Devanagari when SpeechRecognizer emits Hindi.
 *
 * Already-Latin text, digits, URLs, emojis, and punctuation are preserved verbatim.
 */
public final class DevanagariTransliterator {

    private static final Map<String, String> WORD_MAP = new HashMap<>();
    private static final Map<Character, String> VOWELS = new HashMap<>();
    private static final Map<Character, String> MATRAS = new HashMap<>();
    private static final Map<Character, String> CONSONANTS = new HashMap<>();
    private static final Map<String, String> NUKTA_MAP = new HashMap<>();

    static {
        // Common conversational Hindi -> natural Hinglish spelling overrides
        WORD_MAP.put("हाय", "hi");
        WORD_MAP.put("हाई", "hi");
        WORD_MAP.put("हे", "hey");
        WORD_MAP.put("हेलो", "hello");
        WORD_MAP.put("हैलो", "hello");
        WORD_MAP.put("नमस्ते", "namaste");
        WORD_MAP.put("कैसे", "kaise");
        WORD_MAP.put("कैसी", "kaisi");
        WORD_MAP.put("कैसा", "kaisa");
        WORD_MAP.put("हो", "ho");
        WORD_MAP.put("है", "hai");
        WORD_MAP.put("हैं", "hain");
        WORD_MAP.put("हूँ", "hoon");
        WORD_MAP.put("हूं", "hoon");
        WORD_MAP.put("मैं", "main");
        WORD_MAP.put("मेरा", "mera");
        WORD_MAP.put("मेरी", "meri");
        WORD_MAP.put("मेरे", "mere");
        WORD_MAP.put("मुझे", "mujhe");
        WORD_MAP.put("तुम", "tum");
        WORD_MAP.put("तू", "tu");
        WORD_MAP.put("आप", "aap");
        WORD_MAP.put("आपका", "aapka");
        WORD_MAP.put("आपकी", "aapki");
        WORD_MAP.put("तुम्हारा", "tumhara");
        WORD_MAP.put("हम", "hum");
        WORD_MAP.put("क्या", "kya");
        WORD_MAP.put("क्यों", "kyon");
        WORD_MAP.put("कब", "kab");
        WORD_MAP.put("कहाँ", "kahan");
        WORD_MAP.put("कहां", "kahan");
        WORD_MAP.put("कौन", "kaun");
        WORD_MAP.put("कर", "kar");
        WORD_MAP.put("करो", "karo");
        WORD_MAP.put("करना", "karna");
        WORD_MAP.put("करता", "karta");
        WORD_MAP.put("करती", "karti");
        WORD_MAP.put("रहा", "raha");
        WORD_MAP.put("रही", "rahi");
        WORD_MAP.put("रहे", "rahe");
        WORD_MAP.put("नहीं", "nahi");
        WORD_MAP.put("नही", "nahi");
        WORD_MAP.put("ना", "na");
        WORD_MAP.put("हाँ", "haan");
        WORD_MAP.put("हां", "haan");
        WORD_MAP.put("जी", "ji");
        WORD_MAP.put("ठीक", "theek");
        WORD_MAP.put("अच्छा", "accha");
        WORD_MAP.put("अच्छी", "acchi");
        WORD_MAP.put("अच्छे", "acche");
        WORD_MAP.put("बढ़िया", "badhiya");
        WORD_MAP.put("भाई", "bhai");
        WORD_MAP.put("दोस्त", "dost");
        WORD_MAP.put("यार", "yaar");
        WORD_MAP.put("सर", "sir");
        WORD_MAP.put("बॉस", "boss");
        WORD_MAP.put("कल", "kal");
        WORD_MAP.put("आज", "aaj");
        WORD_MAP.put("परसों", "parso");
        WORD_MAP.put("अभी", "abhi");
        WORD_MAP.put("बात", "baat");
        WORD_MAP.put("बहुत", "bahut");
        WORD_MAP.put("थोड़ा", "thoda");
        WORD_MAP.put("आ", "aa");
        WORD_MAP.put("जा", "ja");
        WORD_MAP.put("आऊंगा", "aaunga");
        WORD_MAP.put("आऊँगा", "aaunga");
        WORD_MAP.put("जाऊंगा", "jaunga");
        WORD_MAP.put("जाऊँगा", "jaunga");
        WORD_MAP.put("मिलते", "milte");
        WORD_MAP.put("मिलता", "milta");
        WORD_MAP.put("पहुंच", "pahunch");
        WORD_MAP.put("पहुँच", "pahunch");
        WORD_MAP.put("जल्दी", "jaldi");
        WORD_MAP.put("भेज", "bhej");
        WORD_MAP.put("भेजो", "bhejo");
        WORD_MAP.put("बताओ", "batao");
        WORD_MAP.put("सुनो", "suno");
        WORD_MAP.put("देखो", "dekho");
        WORD_MAP.put("लो", "lo");
        WORD_MAP.put("दो", "do");
        WORD_MAP.put("दे", "de");
        WORD_MAP.put("ले", "le");
        WORD_MAP.put("ओके", "ok");
        WORD_MAP.put("बाय", "bye");
        WORD_MAP.put("थैंक्स", "thanks");
        WORD_MAP.put("शुक्रिया", "shukriya");
        WORD_MAP.put("धन्यवाद", "dhanyavaad");
        WORD_MAP.put("सॉरी", "sorry");
        WORD_MAP.put("प्लीज", "please");
        WORD_MAP.put("गुड", "good");
        WORD_MAP.put("मॉर्निंग", "morning");
        WORD_MAP.put("इवनिंग", "evening");
        WORD_MAP.put("नाइट", "night");
        WORD_MAP.put("मीटिंग", "meeting");
        WORD_MAP.put("कॉल", "call");
        WORD_MAP.put("मैसेज", "message");
        WORD_MAP.put("घर", "ghar");
        WORD_MAP.put("ऑफिस", "office");
        WORD_MAP.put("खाना", "khana");
        WORD_MAP.put("पानी", "paani");
        WORD_MAP.put("काम", "kaam");
        WORD_MAP.put("समय", "samay");
        WORD_MAP.put("टाइम", "time");
        WORD_MAP.put("फोन", "phone");
        WORD_MAP.put("पैसा", "paisa");
        WORD_MAP.put("पैसे", "paise");
        WORD_MAP.put("में", "mein");
        WORD_MAP.put("पर", "par");
        WORD_MAP.put("से", "se");
        WORD_MAP.put("को", "ko");
        WORD_MAP.put("का", "ka");
        WORD_MAP.put("की", "ki");
        WORD_MAP.put("के", "ke");
        WORD_MAP.put("और", "aur");
        WORD_MAP.put("या", "ya");
        WORD_MAP.put("लेकिन", "lekin");
        WORD_MAP.put("तो", "to");
        WORD_MAP.put("भी", "bhi");
        WORD_MAP.put("यह", "yah");
        WORD_MAP.put("ये", "ye");
        WORD_MAP.put("वह", "wah");
        WORD_MAP.put("वो", "wo");
        WORD_MAP.put("सब", "sab");
        WORD_MAP.put("कुछ", "kuch");
        WORD_MAP.put("कोई", "koi");
        WORD_MAP.put("था", "tha");
        WORD_MAP.put("थी", "thi");
        WORD_MAP.put("थे", "the");
        WORD_MAP.put("गया", "gaya");
        WORD_MAP.put("गई", "gayi");
        WORD_MAP.put("गए", "gaye");
        WORD_MAP.put("हुआ", "hua");
        WORD_MAP.put("हुई", "hui");
        WORD_MAP.put("हुए", "hue");
        WORD_MAP.put("होगा", "hoga");
        WORD_MAP.put("होगी", "hogi");
        WORD_MAP.put("होंगे", "honge");
        WORD_MAP.put("सकता", "sakta");
        WORD_MAP.put("सकती", "sakti");
        WORD_MAP.put("चाहिए", "chahiye");
        WORD_MAP.put("बजे", "baje");
        WORD_MAP.put("मिनट", "minute");

        // Independent vowels
        VOWELS.put('अ', "a");
        VOWELS.put('आ', "aa");
        VOWELS.put('इ', "i");
        VOWELS.put('ई', "ee");
        VOWELS.put('उ', "u");
        VOWELS.put('ऊ', "oo");
        VOWELS.put('ऋ', "ri");
        VOWELS.put('ए', "e");
        VOWELS.put('ऐ', "ai");
        VOWELS.put('ओ', "o");
        VOWELS.put('औ', "au");
        VOWELS.put('ऑ', "o");
        VOWELS.put('ऍ', "e");

        // Dependent vowel signs (matras)
        MATRAS.put('ा', "a");
        MATRAS.put('ि', "i");
        MATRAS.put('ी', "i");
        MATRAS.put('ु', "u");
        MATRAS.put('ू', "u");
        MATRAS.put('ृ', "ri");
        MATRAS.put('े', "e");
        MATRAS.put('ै', "ai");
        MATRAS.put('ो', "o");
        MATRAS.put('ौ', "au");
        MATRAS.put('ॉ', "o");
        MATRAS.put('ॅ', "e");

        // Consonants (base without inherent 'a')
        CONSONANTS.put('क', "k");
        CONSONANTS.put('ख', "kh");
        CONSONANTS.put('ग', "g");
        CONSONANTS.put('घ', "gh");
        CONSONANTS.put('ङ', "ng");
        CONSONANTS.put('च', "ch");
        CONSONANTS.put('छ', "chh");
        CONSONANTS.put('ज', "j");
        CONSONANTS.put('झ', "jh");
        CONSONANTS.put('ञ', "ny");
        CONSONANTS.put('ट', "t");
        CONSONANTS.put('ठ', "th");
        CONSONANTS.put('ड', "d");
        CONSONANTS.put('ढ', "dh");
        CONSONANTS.put('ण', "n");
        CONSONANTS.put('त', "t");
        CONSONANTS.put('थ', "th");
        CONSONANTS.put('द', "d");
        CONSONANTS.put('ध', "dh");
        CONSONANTS.put('न', "n");
        CONSONANTS.put('प', "p");
        CONSONANTS.put('फ', "ph");
        CONSONANTS.put('ब', "b");
        CONSONANTS.put('भ', "bh");
        CONSONANTS.put('म', "m");
        CONSONANTS.put('य', "y");
        CONSONANTS.put('र', "r");
        CONSONANTS.put('ल', "l");
        CONSONANTS.put('ळ', "l");
        CONSONANTS.put('व', "v");
        CONSONANTS.put('श', "sh");
        CONSONANTS.put('ष', "sh");
        CONSONANTS.put('स', "s");
        CONSONANTS.put('ह', "h");
        // Precomposed nukta consonants use Unicode code points in case input is NFC.
        CONSONANTS.put('\u0958', "q");
        CONSONANTS.put('\u0959', "kh");
        CONSONANTS.put('\u095A', "gh");
        CONSONANTS.put('\u095B', "z");
        CONSONANTS.put('\u095C', "d");
        CONSONANTS.put('\u095D', "dh");
        CONSONANTS.put('\u095E', "f");

        NUKTA_MAP.put("क", "q");
        NUKTA_MAP.put("ख", "kh");
        NUKTA_MAP.put("ग", "gh");
        NUKTA_MAP.put("ज", "z");
        NUKTA_MAP.put("ड", "d");
        NUKTA_MAP.put("ढ", "dh");
        NUKTA_MAP.put("फ", "f");
    }

    private DevanagariTransliterator() {}

    public static boolean containsDevanagari(String input) {
        if (input == null || input.isEmpty()) return false;
        for (int i = 0; i < input.length(); i++) {
            char c = input.charAt(i);
            if (c >= '\u0900' && c <= '\u097F') return true;
        }
        return false;
    }

    /** Convert any Devanagari words/digits in `input` to Roman/Latin Hinglish script. */
    public static String toHinglish(String input) {
        if (input == null || input.isEmpty()) return input == null ? "" : input;
        if (!containsDevanagari(input)) return input;

        StringBuilder out = new StringBuilder(input.length());
        int n = input.length();
        int i = 0;
        while (i < n) {
            char c = input.charAt(i);
            if (c == '।') {
                out.append('.');
                i++;
                continue;
            }
            if (c >= '०' && c <= '९') {
                out.append((char) ('0' + (c - '०')));
                i++;
                continue;
            }
            if (isDevanagariLetter(c)) {
                int start = i;
                while (i < n && isDevanagariLetter(input.charAt(i))) i++;
                String word = input.substring(start, i);
                String override = WORD_MAP.get(word);
                out.append(override != null ? override : transliterateWord(word));
                continue;
            }
            if (c >= '\u0900' && c <= '\u097F') {
                // Skip stray combining marks outside words.
                i++;
                continue;
            }
            out.append(c);
            i++;
        }
        return out.toString().replaceAll("  +", " ").trim();
    }

    private static boolean isDevanagariLetter(char c) {
        return (c >= '\u0900' && c <= '\u0963') || (c >= '\u0970' && c <= '\u097F');
    }

    private static boolean isLabial(char c) {
        return c == 'प' || c == 'फ' || c == 'ब' || c == 'भ' || c == 'म';
    }

    private static String transliterateWord(String word) {
        StringBuilder sb = new StringBuilder(word.length() * 2);
        int len = word.length();
        for (int i = 0; i < len; i++) {
            char c = word.charAt(i);
            if (VOWELS.containsKey(c)) {
                sb.append(VOWELS.get(c));
                continue;
            }
            if (c == 'ं') {
                char next = (i + 1 < len) ? word.charAt(i + 1) : '\0';
                sb.append(isLabial(next) ? 'm' : 'n');
                continue;
            }
            if (c == 'ँ') {
                sb.append('n');
                continue;
            }
            if (c == 'ः') {
                sb.append('h');
                continue;
            }
            if (c == '्' || c == '़') {
                continue;
            }
            if (MATRAS.containsKey(c)) {
                sb.append(MATRAS.get(c));
                continue;
            }
            String cons = CONSONANTS.get(c);
            if (cons != null) {
                int nextIdx = i + 1;
                if (nextIdx < len && word.charAt(nextIdx) == '़') {
                    String mapped = NUKTA_MAP.get(String.valueOf(c));
                    if (mapped != null) cons = mapped;
                    nextIdx++;
                    i++;
                }
                sb.append(cons);
                char next = nextIdx < len ? word.charAt(nextIdx) : '\0';
                boolean hasHalant = next == '्';
                boolean hasMatra = nextIdx < len && MATRAS.containsKey(next);
                boolean isLast = nextIdx >= len;
                boolean nextIsAnusvara = next == 'ं' || next == 'ँ';
                // Schwa deletion: omit trailing inherent 'a' at word end, before halant, or before matra.
                if (!hasHalant && !hasMatra && !isLast) {
                    // Add inherent 'a' unless it's a medial vowel-less cluster ending in common Hinglish pattern.
                    sb.append(nextIsAnusvara ? 'a' : 'a');
                }
                continue;
            }
            sb.append(String.valueOf(c).toLowerCase(Locale.ROOT));
        }
        return sb.toString();
    }
}

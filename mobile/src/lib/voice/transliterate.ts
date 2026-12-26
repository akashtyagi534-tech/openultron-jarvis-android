/**
 * Clean Devanagari-to-Hinglish (Roman / Latin script) transliterator so
 * WhatsApp messages dictated in Hindi are typed in readable English letters
 * (e.g. "हाय, कैसे हो" -> "hi, kaise ho") while leaving English/URLs/emojis untouched.
 */

const WORD_MAP: Record<string, string> = {
  'हाय': 'hi',
  'हाई': 'hi',
  'हे': 'hey',
  'हेलो': 'hello',
  'हैलो': 'hello',
  'नमस्ते': 'namaste',
  'कैसे': 'kaise',
  'कैसी': 'kaisi',
  'कैसा': 'kaisa',
  'हो': 'ho',
  'है': 'hai',
  'हैं': 'hain',
  'हूँ': 'hoon',
  'हूं': 'hoon',
  'मैं': 'main',
  'मेरा': 'mera',
  'मेरी': 'meri',
  'मेरे': 'mere',
  'मुझे': 'mujhe',
  'तुम': 'tum',
  'तू': 'tu',
  'आप': 'aap',
  'आपका': 'aapka',
  'आपकी': 'aapki',
  'तुम्हारा': 'tumhara',
  'हम': 'hum',
  'क्या': 'kya',
  'क्यों': 'kyon',
  'कब': 'kab',
  'कहाँ': 'kahan',
  'कहां': 'kahan',
  'कौन': 'kaun',
  'कर': 'kar',
  'करो': 'karo',
  'करना': 'karna',
  'करता': 'karta',
  'करती': 'karti',
  'रहा': 'raha',
  'रही': 'rahi',
  'रहे': 'rahe',
  'नहीं': 'nahi',
  'नही': 'nahi',
  'ना': 'na',
  'हाँ': 'haan',
  'हां': 'haan',
  'जी': 'ji',
  'ठीक': 'theek',
  'अच्छा': 'accha',
  'अच्छी': 'acchi',
  'अच्छे': 'acche',
  'बढ़िया': 'badhiya',
  'भाई': 'bhai',
  'दोस्त': 'dost',
  'यार': 'yaar',
  'सर': 'sir',
  'बॉस': 'boss',
  'कल': 'kal',
  'आज': 'aaj',
  'परसों': 'parso',
  'अभी': 'abhi',
  'बात': 'baat',
  'बहुत': 'bahut',
  'थोड़ा': 'thoda',
  'आ': 'aa',
  'जा': 'ja',
  'आऊंगा': 'aaunga',
  'आऊँगा': 'aaunga',
  'जाऊंगा': 'jaunga',
  'जाऊँगा': 'jaunga',
  'मिलते': 'milte',
  'मिलता': 'milta',
  'पहुंच': 'pahunch',
  'पहुँच': 'pahunch',
  'जल्दी': 'jaldi',
  'भेज': 'bhej',
  'भेजो': 'bhejo',
  'बताओ': 'batao',
  'सुनो': 'suno',
  'देखो': 'dekho',
  'लो': 'lo',
  'दो': 'do',
  'दे': 'de',
  'ले': 'le',
  'ओके': 'ok',
  'बाय': 'bye',
  'थैंक्स': 'thanks',
  'शुक्रिया': 'shukriya',
  'धन्यवाद': 'dhanyavaad',
  'सॉरी': 'sorry',
  'प्लीज': 'please',
  'गुड': 'good',
  'मॉर्निंग': 'morning',
  'इवनिंग': 'evening',
  'नाइट': 'night',
  'मीटिंग': 'meeting',
  'कॉल': 'call',
  'मैसेज': 'message',
  'घर': 'ghar',
  'ऑफिस': 'office',
  'खाना': 'khana',
  'पानी': 'paani',
  'काम': 'kaam',
  'समय': 'samay',
  'टाइम': 'time',
  'फोन': 'phone',
  'पैसा': 'paisa',
  'पैसे': 'paise',
  'में': 'mein',
  'पर': 'par',
  'से': 'se',
  'को': 'ko',
  'का': 'ka',
  'की': 'ki',
  'के': 'ke',
  'और': 'aur',
  'या': 'ya',
  'लेकिन': 'lekin',
  'तो': 'to',
  'भी': 'bhi',
  'यह': 'yah',
  'ये': 'ye',
  'वह': 'wah',
  'वो': 'wo',
  'सब': 'sab',
  'कुछ': 'kuch',
  'कोई': 'koi',
  'था': 'tha',
  'थी': 'thi',
  'थे': 'the',
  'गया': 'gaya',
  'गई': 'gayi',
  'गए': 'gaye',
  'हुआ': 'hua',
  'हुई': 'hui',
  'हुए': 'hue',
  'होगा': 'hoga',
  'होगी': 'hogi',
  'होंगे': 'honge',
  'सकता': 'sakta',
  'सकती': 'sakti',
  'चाहिए': 'chahiye',
  'बजे': 'baje',
  'मिनट': 'minute',
};

const VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo',
  'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e',
};

const MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
};

const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'ny',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'ळ': 'l', 'व': 'v',
  'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
};

const NUKTA_MAP: Record<string, string> = {
  'क': 'q', 'ख': 'kh', 'ग': 'gh', 'ज': 'z', 'ड': 'd', 'ढ': 'dh', 'फ': 'f',
};

const LABIALS = new Set(['प', 'फ', 'ब', 'भ', 'म']);
const DEV_WORD_RE = /[\u0900-\u0963\u0970-\u097F]+/g;
const DEV_DIGIT_RE = /[\u0966-\u096F]/g;

export function containsDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text || '');
}

function transliterateWord(word: string): string {
  let out = '';
  for (let i = 0; i < word.length; i++) {
    const c = word[i];
    if (VOWELS[c]) {
      out += VOWELS[c];
      continue;
    }
    if (c === 'ं') {
      const next = word[i + 1] ?? '';
      out += LABIALS.has(next) ? 'm' : 'n';
      continue;
    }
    if (c === 'ँ') {
      out += 'n';
      continue;
    }
    if (c === 'ः') {
      out += 'h';
      continue;
    }
    if (c === '्' || c === '़') {
      continue;
    }
    if (MATRAS[c]) {
      out += MATRAS[c];
      continue;
    }
    let cons = CONSONANTS[c];
    if (cons) {
      let nextIdx = i + 1;
      if (word[nextIdx] === '़') {
        cons = NUKTA_MAP[c] ?? cons;
        nextIdx++;
        i++;
      }
      out += cons;
      const next = word[nextIdx] ?? '';
      const hasHalant = next === '्';
      const hasMatra = Boolean(MATRAS[next]);
      const isLast = nextIdx >= word.length;
      if (!hasHalant && !hasMatra && !isLast) out += 'a';
      continue;
    }
    out += c;
  }
  return out;
}

/** Convert any Devanagari text into clean Roman/Latin Hinglish script. */
export function transliterateDevanagariToHinglish(input: string): string {
  if (!input || !containsDevanagari(input)) return input ?? '';
  return input
    .replace(/।/g, '.')
    .replace(DEV_DIGIT_RE, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(DEV_WORD_RE, (word) => WORD_MAP[word] ?? transliterateWord(word))
    .replace(/[\u0900-\u097F]/g, '')
    .replace(/  +/g, ' ')
    .trim();
}

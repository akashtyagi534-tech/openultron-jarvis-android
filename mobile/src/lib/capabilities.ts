/**
 * What this app can and cannot do, in one honest list.
 *
 * The same list is shown in Settings > Capabilities. "Unsupported" entries are
 * not hidden: they say what would be needed, so nothing looks like it works
 * when it does not.
 */

export type Availability = 'available' | 'needs-key' | 'needs-link' | 'companion' | 'unsupported';

export type Capability = {
  id: string;
  group: 'phone' | 'pc' | 'unsupported';
  name: string;
  nameHi: string;
  availability: Availability;
  detail: string;
  detailHi: string;
};

export const AVAILABILITY_LABEL: Record<Availability, { en: string; hi: string; tone: 'ok' | 'warn' | 'off' }> = {
  available: { en: 'Available on phone', hi: 'Phone pe available', tone: 'ok' },
  'needs-key': { en: 'Needs an AI key', hi: 'AI key chahiye', tone: 'warn' },
  'needs-link': { en: 'Needs PC link', hi: 'PC link chahiye', tone: 'warn' },
  companion: { en: 'Requires companion PC/server', hi: 'Companion PC/server chahiye', tone: 'warn' },
  unsupported: { en: 'Not supported on this device', hi: 'Is build me support nahi', tone: 'off' },
};

export const CAPABILITIES: Capability[] = [
  {
    id: 'chat',
    group: 'phone',
    name: 'Text chat',
    nameHi: 'Text chat',
    availability: 'available',
    detail: 'Answers with a free AI key on the phone, or through your PC when linked.',
    detailHi: 'Phone pe free AI key se, ya PC se linked hone par PC ke brain se.',
  },
  {
    id: 'voice-in',
    group: 'phone',
    name: 'Voice input',
    nameHi: 'Bolke sawaal',
    availability: 'available',
    detail: "Uses Android's own speech recognizer (microphone permission).",
    detailHi: 'Android ka speech recognizer (mic permission).',
  },
  {
    id: 'voice-out',
    group: 'phone',
    name: 'Spoken replies',
    nameHi: 'Bolke jawab',
    availability: 'available',
    detail: "Uses Android's text-to-speech voice.",
    detailHi: 'Android text-to-speech aawaz.',
  },
  {
    id: 'vision',
    group: 'phone',
    name: 'Camera questions',
    nameHi: 'Camera se sawaal',
    availability: 'available',
    detail: 'Sends a camera frame to a model that can see pictures.',
    detailHi: 'Camera ka frame us model ko bhejta hai jo photo samajh sakta hai.',
  },
  {
    id: 'keys',
    group: 'phone',
    name: 'Secure key storage',
    nameHi: 'Keys ki secure storage',
    availability: 'available',
    detail: 'AI keys and the pairing key are encrypted with the Android Keystore.',
    detailHi: 'AI keys aur pairing key Android Keystore se encrypt hoke rakhi jaati hain.',
  },
  {
    id: 'updates',
    group: 'phone',
    name: 'Approval-based updates',
    nameHi: 'Aapki approval se updates',
    availability: 'available',
    detail: 'Signed manifest, checksum, Approve/Reject, then Android’s installer. Never silent.',
    detailHi: 'Signed manifest, checksum, Approve/Reject, phir Android ka installer. Kabhi silent nahi.',
  },
  {
    id: 'language',
    group: 'phone',
    name: 'Hinglish / English / Hindi',
    nameHi: 'Hinglish / English / Hindi',
    availability: 'available',
    detail: 'Bilingual dashboard and settings (Hinglish / English / Hindi); the original HUD screens stay English.',
    detailHi: 'Bilingual dashboard aur settings (Hinglish / English / Hindi); original HUD screens abhi English hain.',
  },
  {
    id: 'notifications',
    group: 'phone',
    name: 'Notification reader',
    nameHi: 'Notifications padhna',
    availability: 'available',
    detail: 'Reads WhatsApp, Gmail, Instagram and system notifications after you grant notification access. Nothing is uploaded by itself.',
    detailHi: 'Notification access dene ke baad WhatsApp, Gmail, Instagram aur system notifications padhta hai. Apne aap kuch upload nahi hota.',
  },
  {
    id: 'screen-control',
    group: 'phone',
    name: 'Screen reading and control',
    nameHi: 'Screen padhna aur control',
    availability: 'available',
    detail: 'Reads on-screen text and can tap, scroll and type after you enable accessibility. Every action is user-triggered.',
    detailHi: 'Accessibility on karne ke baad screen ka text padhta hai aur tap, scroll, type kar sakta hai. Har action aapke command se.',
  },
  {
    id: 'screen-vision',
    group: 'phone',
    name: 'Screenshot + OCR + vision',
    nameHi: 'Screenshot + OCR + vision',
    availability: 'available',
    detail: 'Android’s consent dialog, on-device ML Kit OCR, and a vision model only when you ask about the picture.',
    detailHi: 'Android ka consent dialog, on-device ML Kit OCR, aur photo sirf aapke poochhne par vision model ko.',
  },
  {
    id: 'app-bridge',
    group: 'phone',
    name: 'AI app bridge',
    nameHi: 'AI app bridge',
    availability: 'available',
    detail: 'Opens AntiGem / Gemini / ChatGPT, types your prompt, sends it and reads the answer (needs accessibility; best effort).',
    detailHi: 'AntiGem / Gemini / ChatGPT kholta hai, prompt type karke bhejta hai aur jawab padhta hai (accessibility chahiye; best effort).',
  },
  {
    id: 'social',
    group: 'phone',
    name: 'Social studio (YouTube / Instagram)',
    nameHi: 'Social studio (YouTube / Instagram)',
    availability: 'available',
    detail: 'Daily script, pipeline hook, and posting only after your explicit approval. Uses your own API tokens.',
    detailHi: 'Daily script, pipeline hook, aur posting sirf aapki explicit approval ke baad. Aapke apne API tokens.',
  },
  {
    id: 'hands-free',
    group: 'phone',
    name: 'Hands-free Jarvis loop',
    nameHi: 'Hands-free Jarvis loop',
    availability: 'available',
    detail:
      'Wake-word listening with Android’s recognizer, Hinglish spoken replies, and a read-back plus yes/tap gate before any WhatsApp send. Optional speaker check uses a linked PC and stays fail-open.',
    detailHi:
      'Wake-word listening Android recognizer se, Hinglish spoken reply, aur WhatsApp send se pehle read-back + haan/tap gate. Optional speaker check linked PC se chalta hai aur fail-open rehta hai.',
  },
  {
    id: 'whatsapp',
    group: 'phone',
    name: 'WhatsApp automation',
    nameHi: 'WhatsApp automation',
    availability: 'available',
    detail:
      'Reads WhatsApp notifications aloud, drafts a message by contact or number, and taps send only after you confirm (needs accessibility for sending).',
    detailHi:
      'WhatsApp notifications bolke padhta hai, contact ya number par draft banata hai, aur send sirf aapke confirm ke baad dabata hai (send ke liye accessibility chahiye).',
  },
  {
    id: 'floating-orb',
    group: 'phone',
    name: 'Floating orb',
    nameHi: 'Floating orb',
    availability: 'available',
    detail:
      'A draggable orb floats over other apps (Display over other apps permission + foreground service). Tap to talk, long-press to remove.',
    detailHi:
      'Ek draggable orb doosre apps ke upar tairta hai (Display over other apps permission + foreground service). Tap karke bolo, long-press se hatao.',
  },
  {
    id: 'ai-pool',
    group: 'phone',
    name: 'Multi-AI failover pool',
    nameHi: 'Multi-AI failover pool',
    availability: 'available',
    detail:
      'Gemini, Groq, DeepSeek and OpenRouter keys rotate and fail over instantly. Keys stay encrypted in the Android Keystore.',
    detailHi:
      'Gemini, Groq, DeepSeek aur OpenRouter keys rotate hoti hain aur turant failover karti hain. Keys Android Keystore me encrypted rehti hain.',
  },
  {
    id: 'app-macros',
    group: 'phone',
    name: 'App macros (Gemini / ChatGPT / YouTube)',
    nameHi: 'App macros (Gemini / ChatGPT / YouTube)',
    availability: 'available',
    detail:
      'Voice macros ask Gemini or ChatGPT, type the prompt, send it and read the answer back (best effort, needs accessibility). YouTube opens a search directly.',
    detailHi:
      'Voice macro Gemini ya ChatGPT se poochhte hain, prompt type karke bhejte hain aur jawab padhte hain (best effort, accessibility chahiye). YouTube seedha search kholta hai.',
  },
  {
    id: 'self-upgrade',
    group: 'phone',
    name: 'Self-upgrade research',
    nameHi: 'Self-upgrade research',
    availability: 'needs-key',
    detail:
      'Researches GitHub and the web and writes a Hindi Upgrade Report. A draft PR or draft release is created only after your confirm press and needs a GitHub token; nothing merges or installs by itself.',
    detailHi:
      'GitHub aur web par research karke Hindi Upgrade Report likhta hai. Draft PR ya draft release sirf aapke confirm ke baad banta hai aur GitHub token chahiye; kuch bhi apne aap merge/install nahi hota.',
  },
  {
    id: 'workflows',
    group: 'phone',
    name: 'Business workflow modules',
    nameHi: 'Business workflow modules',
    availability: 'available',
    detail:
      'E-Commerce Auto-Lister Hub, Shree Balaji Security Services Ops, CinePop AI, Truth Lens Pro, JhatpatCompare and Clone X Pro. They work on the phone; deployed backends are optional.',
    detailHi:
      'E-Commerce Auto-Lister Hub, Shree Balaji Security Services Ops, CinePop AI, Truth Lens Pro, JhatpatCompare aur Clone X Pro. Phone par chalte hain; deployed backend optional hai.',
  },
  {
    id: 'pc-link',
    group: 'pc',
    name: 'PC link',
    nameHi: 'PC link',
    availability: 'needs-link',
    detail: 'Pair with the Ultron server on your PC over Tailscale (address + pairing key).',
    detailHi: 'Tailscale par PC ke Ultron server se pair karo (address + pairing key).',
  },
  {
    id: 'tools',
    group: 'pc',
    name: 'Tools and skills',
    nameHi: 'Tools aur skills',
    availability: 'needs-link',
    detail: 'Executed by the PC/server; the app shows status and results.',
    detailHi: 'PC/server pe chalte hain; app status aur result dikhata hai.',
  },
  {
    id: 'agents',
    group: 'pc',
    name: 'Agents and tasks',
    nameHi: 'Agents aur tasks',
    availability: 'needs-link',
    detail: 'Agent runs, approvals and events come from the PC/server.',
    detailHi: 'Agent runs, approvals aur events PC/server se aate hain.',
  },
  {
    id: 'memory',
    group: 'phone',
    name: 'Memory brain',
    nameHi: 'Memory brain',
    availability: 'available',
    detail:
      'Notes, tasks, reminders, ideas, configs and learned rules live in on-phone SQLite and are injected into prompts. Passwords and OTPs are refused. PC-side memory still needs a PC link.',
    detailHi:
      'Notes, tasks, reminders, ideas, config, aur learned rules phone ke SQLite me rehte hain aur prompts me inject hote hain. Password aur OTP refuse hote hain. PC memory ke liye PC link chahiye.',
  },
  {
    id: 'local-models',
    group: 'pc',
    name: 'Local models (Ollama, MLX)',
    nameHi: 'Local models (Ollama, MLX)',
    availability: 'companion',
    detail: 'They run on your PC; the phone can pick them when linked.',
    detailHi: 'PC pe chalte hain; phone linked hone par unhe chun sakta hai.',
  },
  {
    id: 'channels',
    group: 'pc',
    name: 'Telegram / WhatsApp / mail channels',
    nameHi: 'Telegram / WhatsApp / mail channels',
    availability: 'companion',
    detail: 'Telegram, Gmail sending and other always-on channels live on the PC server and need its credentials. On-phone WhatsApp automation is listed above.',
    detailHi: 'Telegram, Gmail sending aur doosre always-on channels PC server par hain aur uski credentials chahiye. On-phone WhatsApp automation upar listed hai.',
  },
  {
    id: 'pilot',
    group: 'pc',
    name: 'PC control / Pilot mode',
    nameHi: 'PC control / Pilot mode',
    availability: 'companion',
    detail: 'Controls the mouse and windows on the PC only. Phone-side actions use the accessibility modules above.',
    detailHi: 'Sirf PC ka mouse aur windows control karta hai. Phone ke actions upar wale accessibility modules se hote hain.',
  },
  {
    id: 'gemma',
    group: 'unsupported',
    name: 'Gemma on this phone',
    nameHi: 'Is phone pe Gemma',
    availability: 'unsupported',
    detail: 'The on-device model needs the Tauri Rust shell and a 2.5 GB download; not part of the Capacitor build.',
    detailHi: 'On-device model ko Tauri Rust shell aur 2.5 GB download chahiye; Capacitor build me nahi hai.',
  },
  {
    id: 'python-in-apk',
    group: 'unsupported',
    name: 'Full Python backend inside the APK',
    nameHi: 'APK ke andar pura Python backend',
    availability: 'unsupported',
    detail: 'The Ultron/Jarvis engine runs on a PC/server; this app is its phone client.',
    detailHi: 'Ultron/Jarvis engine PC/server pe chalta hai; ye app uska phone client hai.',
  },
  {
    id: 'silent-update',
    group: 'unsupported',
    name: 'Silent self-update',
    nameHi: 'Chup-chaap self-update',
    availability: 'unsupported',
    detail: 'Refused by design: every update needs your explicit approval.',
    detailHi: 'Design se mana hai: har update ke liye aapki approval zaroori hai.',
  },
];

export const GROUP_TITLE: Record<Capability['group'], { en: string; hi: string }> = {
  phone: { en: 'On this phone', hi: 'Is phone pe' },
  pc: { en: 'With your PC', hi: 'PC ke saath' },
  unsupported: { en: 'Not in this build', hi: 'Is build me nahi' },
};

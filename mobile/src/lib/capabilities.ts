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
    detail: 'Language setting for the mobile screens; the upstream HUD stays English for now.',
    detailHi: 'Mobile screens ke liye language setting; upstream HUD abhi English hai.',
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
    group: 'pc',
    name: 'Memory',
    nameHi: 'Memory',
    availability: 'needs-link',
    detail: 'Long-term memory lives in the PC/server database.',
    detailHi: 'Long-term memory PC/server ke database me rehti hai.',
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
    detail: 'They need the always-on PC server and its credentials.',
    detailHi: 'Always-on PC server aur uski credentials chahiye.',
  },
  {
    id: 'pilot',
    group: 'pc',
    name: 'PC control / Pilot mode',
    nameHi: 'PC control / Pilot mode',
    availability: 'companion',
    detail: 'Controls the mouse and windows on the PC only. The phone cannot act on itself.',
    detailHi: 'Sirf PC ka mouse aur windows control karta hai. Phone apne aap pe act nahi karta.',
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

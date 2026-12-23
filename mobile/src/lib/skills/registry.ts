/**
 * Toggleable Skills Registry — enables/disables Jarvis capabilities cleanly
 * from the Skills & Routines screen without editing code.
 */
export type SkillId =
  | 'torch'
  | 'shake_to_wake'
  | 'reminder'
  | 'open_app'
  | 'quick_note'
  | 'morning_briefing'
  | 'daily_reel_post'
  | 'instagram_growth_pack'
  | 'gemini_fallback'
  | 'self_upgrade'
  | 'hinglish_chat';

export type SkillDef = {
  id: SkillId;
  name: string;
  category: 'hardware' | 'voice' | 'automation' | 'ai';
  descriptionHi: string;
  examples: string[];
  enabled: boolean;
};

const STORE_KEY = 'jarvis.skills.state';
export const SKILLS_CHANGED_EVENT = 'jarvis:skills-changed';

export const DEFAULT_SKILLS: SkillDef[] = [
  {
    id: 'torch',
    name: 'Torch & Hardware Controls',
    category: 'hardware',
    descriptionHi: 'Flashlight toggle, volume, brightness, Wi-Fi/Bluetooth shortcuts aur media play/pause.',
    examples: ['torch on kar do', 'volume up', 'bluetooth settings kholo'],
    enabled: true,
  },
  {
    id: 'shake_to_wake',
    name: 'Shake-to-Wake',
    category: 'hardware',
    descriptionHi: 'Phone do baar hilate hi Jarvis hands-free sunna shuru kar dega.',
    examples: ['Double-shake phone'],
    enabled: true,
  },
  {
    id: 'reminder',
    name: 'Reminders & Alarms',
    category: 'automation',
    descriptionHi: 'Voice se alarm set karna aur daily SQLite/AlarmManager routines schedule karna.',
    examples: ['subah 7 baje alarm lagao', 'roz 8:00 baje Gemini video routine'],
    enabled: true,
  },
  {
    id: 'open_app',
    name: 'Open Any App',
    category: 'automation',
    descriptionHi: 'Koi bhi installed Android app naam bolkar launch kare (Instagram, WhatsApp, Chrome, Calculator...).',
    examples: ['Instagram open karo', 'Calculator kholo'],
    enabled: true,
  },
  {
    id: 'quick_note',
    name: 'Quick Notes & Brain',
    category: 'voice',
    descriptionHi: 'SQLite Brain me notes, tasks aur rules save aur recall kare.',
    examples: ['note likho: kal meeting', 'mere notes check karo'],
    enabled: true,
  },
  {
    id: 'morning_briefing',
    name: 'Morning Briefing',
    category: 'voice',
    descriptionHi: 'Subah pehli unlock ya scheduled time par overnight messages & tasks bolke bataye.',
    examples: ['Good morning briefing', 'subah ka update'],
    enabled: true,
  },
  {
    id: 'daily_reel_post',
    name: 'Daily Reel / Short Auto-Poster',
    category: 'automation',
    descriptionHi: '4-step pipeline: Scene split → Notebook/Drive → Veo/Kling/Runway API ya Gemini app fallback → Sentinel gate.',
    examples: ['roz 8:00 baje Instagram mein Reel bana kar daal dena AI tech pe'],
    enabled: true,
  },
  {
    id: 'instagram_growth_pack',
    name: '13 Instagram Agent Skills (26 Hooks)',
    category: 'ai',
    descriptionHi: '/ig-reel, /ig-viral, /ig-caption, /ig-carousel, /ig-story, /ig-comment, /ig-reply, /ig-dm, /ig-repurpose, /ig-audit, /ig-profile, /ig-plan, /ig-human (MIT).',
    examples: ['reel script likho', 'viral hook banao', 'weekly instagram plan banao', 'profile audit karo', 'comment ka reply do'],
    enabled: true,
  },
  {
    id: 'gemini_fallback',
    name: 'Autonomous Gemini & Web Fallback',
    category: 'ai',
    descriptionHi: 'Samajh na aaye to live Web Search ya Google Gemini app se pooch kar solve kare.',
    examples: ['Auto-triggers on unknown/failed tasks'],
    enabled: true,
  },
  {
    id: 'self_upgrade',
    name: 'Self-Upgrade Engine',
    category: 'ai',
    descriptionHi: 'Web/Gemini research se Hindi Upgrade Report + approval-gated GitHub PR/Release draft.',
    examples: ['khud ko upgrade karo: torch automation'],
    enabled: true,
  },
  {
    id: 'hinglish_chat',
    name: 'Hinglish Dual-Brain Chat',
    category: 'ai',
    descriptionHi: 'Privacy local LLM (Ollama/Termux) ya Cloud multi-key failover (Gemini/OpenRouter/NVIDIA/Groq).',
    examples: ['Bolo Boss, aaj ka plan kya hai?'],
    enabled: true,
  },
];

function readMap(): Partial<Record<SkillId, boolean>> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') as Partial<Record<SkillId, boolean>>;
  } catch {
    return {};
  }
}

export function loadSkills(): SkillDef[] {
  const saved = readMap();
  return DEFAULT_SKILLS.map((s) => ({
    ...s,
    enabled: typeof saved[s.id] === 'boolean' ? saved[s.id]! : s.enabled,
  }));
}

export function isSkillEnabled(id: SkillId): boolean {
  const saved = readMap();
  return typeof saved[id] === 'boolean' ? saved[id]! : true;
}

export function setSkillEnabled(id: SkillId, enabled: boolean): SkillDef[] {
  const map = readMap();
  map[id] = !!enabled;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(map));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SKILLS_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
  return loadSkills();
}

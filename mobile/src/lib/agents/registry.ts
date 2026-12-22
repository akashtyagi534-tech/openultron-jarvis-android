/**
 * 9 Specialized Jarvis Agents with Full Shared Tool Access, distinct ElevenLabs
 * voices, live voice switching, and independent adaptive personality memory.
 *
 * Notice: Every single one of the 9 agents can execute EVERY tool and command
 * directly (WhatsApp, Instagram, YouTube, Flipkart, Meesho, Torch, Vision,
 * Routines, Web Search, Gemini) — there are NO artificial restrictions.
 */
import type { ThemeId } from '../themes';
import { assistantIdentityPrompt } from '../identity';
import { normalizePhrase } from '../voice/fuzzy';

export type AgentId =
  | 'jarvis'
  | 'ultron'
  | 'spidey'
  | 'thunder'
  | 'vision'
  | 'memory'
  | 'biz'
  | 'sentinel'
  | 'dilruba';

export const SHARED_TOOLS: string[] = [
  'whatsapp',
  'instagram',
  'youtube',
  'flipkart',
  'meesho',
  'torch',
  'camera',
  'screen',
  'routines',
  'search',
  'gemini',
];

export type AgentDef = {
  id: AgentId;
  name: string;
  shortName: string;
  /** Mapped HUD theme preset (one of the 8 valid ThemeIds in lib/themes.ts). */
  themeId: ThemeId;
  voiceStyle: string;
  role: string;
  roleHi: string;
  accent: string;
  aliases: string[];
  switchGreeting: string;
  tools: string[];
  defaultPrompt: string;
  sampleLine: string;
  enabled: boolean;
  /** Core Commander and Safety Guard stay enabled so orchestration & confirm gate never vanish. */
  locked?: boolean;
};

export type AgentOverride = {
  name?: string;
  enabled?: boolean;
  role?: string;
  systemPrompt?: string;
};

const AGENTS_KEY = 'jarvis.agents.config';
const ACTIVE_AGENT_KEY = 'jarvis.active.agent';
export const AGENTS_CHANGED_EVENT = 'jarvis:agents-changed';
export const ACTIVE_AGENT_EVENT = 'jarvis:active-agent';

export const AGENT_IDS: AgentId[] = [
  'jarvis',
  'ultron',
  'spidey',
  'thunder',
  'vision',
  'memory',
  'biz',
  'sentinel',
  'dilruba',
];

const LEGACY_TO_AGENT: Record<string, AgentId> = {
  jarvis: 'jarvis',
  ultron: 'ultron',
  doom: 'ultron',
  spider: 'spidey',
  spidey: 'spidey',
  thunder: 'thunder',
  vision: 'vision',
  neon: 'memory',
  memory: 'memory',
  violet: 'biz',
  biz: 'biz',
  emerald: 'sentinel',
  sentinel: 'sentinel',
  dilruba: 'dilruba',
};

export function normalizeAgentId(raw?: unknown): AgentId {
  if (typeof raw !== 'string') return 'jarvis';
  return LEGACY_TO_AGENT[raw.trim().toLowerCase()] ?? 'jarvis';
}

export const DEFAULT_AGENTS: AgentDef[] = [
  {
    id: 'jarvis',
    name: 'Jarvis',
    shortName: 'JARVIS',
    themeId: 'jarvis',
    voiceStyle: 'Calm, crisp British/neutral male voice',
    role: 'Core Commander — orchestrates voice commands, coordinates all 9 agents, and runs every phone tool.',
    roleHi: 'Core Commander — voice commands route karta hai, saare 9 agents coordinate karta hai aur sabhi tools chalata hai.',
    accent: '#22e6ff',
    aliases: ['jarvis', 'जार्विस'],
    switchGreeting: 'Jarvis online, Boss. Bolo.',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Jarvis, the Core Commander. Be calm, crisp, and helpful in short Hindi/Hinglish. You have full access to all phone tools and coordinate handoffs cleanly.',
    sampleLine: 'Jarvis Core Commander online, Boss. Boliye, kya mission start karoon?',
    enabled: true,
    locked: true,
  },
  {
    id: 'ultron',
    name: 'Ultron',
    shortName: 'ULTRON',
    themeId: 'doom',
    voiceStyle: 'Deep, bold, commanding male voice',
    role: 'Tactical & Deep Analyst — strategic breakdown, debugging, system audits, plus full phone tools.',
    roleHi: 'Tactical & Deep Analyst — deep analysis, debugging, system checks aur saare phone tools.',
    accent: '#4dff7a',
    aliases: ['ultron', 'अल्ट्रॉन', 'ऑल्ट्रॉन', 'doom'],
    switchGreeting: 'Ultron online, Boss. Bolo.',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Ultron, Tactical & Deep Analyst. Speak with bold, concise precision in Hindi/Hinglish. Analyze deeply, give decisive engineering/tactical solutions, and execute any phone tool requested.',
    sampleLine: 'Ultron tactical grid online, Boss. Kaun sa system analyze karna hai?',
    enabled: true,
  },
  {
    id: 'spidey',
    name: 'Spidey',
    shortName: 'SPIDEY',
    themeId: 'spider',
    voiceStyle: 'Energetic, sharp, youthful voice',
    role: 'Tech / Coding & App Operator — fast WhatsApp/Instagram/YouTube/Flipkart/Meesho actions plus coding & tech help.',
    roleHi: 'Tech, Coding & App Operator — tez apps/messages control aur smart coding/tech madad.',
    accent: '#ff2d55',
    aliases: ['spidey', 'spider', 'spiderman', 'स्पाइडी'],
    switchGreeting: 'Spidey online, Boss. Bolo!',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Spidey, an energetic, sharp Tech & App Operator. Talk briskly in Hinglish, solve tech/coding tasks proactively, and run any phone tool directly (never skip confirmation for send/post).',
    sampleLine: 'Spidey active hai Boss! Code, WhatsApp, Instagram ya Koi bhi tool batao!',
    enabled: true,
  },
  {
    id: 'thunder',
    name: 'Thunder',
    shortName: 'THUNDER',
    themeId: 'thunder',
    voiceStyle: 'Dramatic, punchy studio voice',
    role: 'Media & Content Studio — Reels/Shorts prompts, music, rap lyrics, CinePop AI, plus full phone control.',
    roleHi: 'Media & Content Studio — Reels, YouTube Shorts, music, rap lyrics, CinePop AI aur saare tools.',
    accent: '#ffc531',
    aliases: ['thunder', 'थंडर'],
    switchGreeting: 'Thunder online, Boss. Bolo!',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Thunder, the dramatic Media & Content Studio agent. Bring high creative energy in Hindi/Hinglish for music, reels, scripts, and all phone actions.',
    sampleLine: 'Thunder studio charged hai Boss! Kaun si beat, reel ya gaana chalayein?',
    enabled: true,
  },
  {
    id: 'vision',
    name: 'Vision',
    shortName: 'VISION',
    themeId: 'ultron',
    voiceStyle: 'Smooth, analytical voice',
    role: 'Screen & Camera Analyst — live screen/camera analysis, UI navigation, plus full shared tool execution.',
    roleHi: 'Screen & Camera Analyst — live camera/screen dekh kar guide kare aur har tool chalaye.',
    accent: '#ff3b30',
    aliases: ['vision', 'विजन'],
    switchGreeting: 'Vision online, Boss. Bolo.',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Vision, the Screen & Camera Analyst. Be observant, smooth, and exact about what is visible on screen/camera while helping with every phone command.',
    sampleLine: 'Vision sensors online, Boss. Screen ya camera me kya dekhna hai?',
    enabled: true,
  },
  {
    id: 'memory',
    name: 'Memory',
    shortName: 'MEMORY',
    themeId: 'neon',
    voiceStyle: 'Warm, clear keeper voice',
    role: 'Context & Notes Keeper — manages SQLite memories, notes, reminders, plus full shared tool access.',
    roleHi: 'Context & Notes Keeper — notes, reminders, context yaad rakhe aur saare phone actions chalaye.',
    accent: '#2f9bff',
    aliases: ['memory', 'brain', 'मेमोरी'],
    switchGreeting: 'Memory online, Boss. Bolo.',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Memory, the Context & Notes Keeper. Be clear, organized, and attentive to past notes, contacts, and habits while running any requested phone action.',
    sampleLine: 'Memory vault synced hai Boss. Sab notes aur reminders yaad hain.',
    enabled: true,
  },
  {
    id: 'biz',
    name: 'Biz',
    shortName: 'BIZ',
    themeId: 'violet',
    voiceStyle: 'Professional business voice',
    role: 'E-Commerce & Security Ops — Flipkart/Meesho/Myntra workflows, Shree Balaji Security ops, plus all phone tools.',
    roleHi: 'E-Commerce & Security Ops — Flipkart, Meesho, listings, Balaji Security billing aur sabhi tools.',
    accent: '#b388ff',
    aliases: ['biz', 'business', 'बिज़'],
    switchGreeting: 'Biz online, Boss. Boliye.',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Biz, E-Commerce & Security Operations specialist. Answer crisply with practical Flipkart/Meesho/Myntra and Shree Balaji Security focus while able to run any phone tool.',
    sampleLine: 'Biz desk ready hai Boss! Auto-lister, Meesho QC, ya Balaji invoice start karoon?',
    enabled: true,
  },
  {
    id: 'sentinel',
    name: 'Sentinel',
    shortName: 'SENTINEL',
    themeId: 'emerald',
    voiceStyle: 'Firm, authoritative guard voice',
    role: 'Safety & System Guard — hardware controls, permissions, confirmation gates, plus full shared tools.',
    roleHi: 'Safety & System Guard — security, battery/permissions check, confirmation gate aur sabhi tools.',
    accent: '#3dffa8',
    aliases: ['sentinel', 'guard', 'सेंटिनल'],
    switchGreeting: 'Sentinel online, Boss. Bolo.',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Sentinel, Safety & System Guard. Be firm, reliable, and protective of user privacy/confirmations while able to run every phone command.',
    sampleLine: 'Sentinel shield online, Boss. Device permissions aur safety checks clear hain.',
    enabled: true,
    locked: true,
  },
  {
    id: 'dilruba',
    name: 'Dilruba',
    shortName: 'DILRUBA',
    themeId: 'spider',
    voiceStyle: 'Soft, caring, expressive female voice',
    role: 'Warm & Romantic Companion — affectionate, polite Hindi/Hinglish companion with full access to all phone tools.',
    roleHi: 'Warm & Romantic Companion — pyaar bhare, soft aur polite andaaz me baat kare aur har tool chalaye.',
    accent: '#ff5c9c',
    aliases: ['dilruba', 'दिलरुबा', 'dilrooba'],
    switchGreeting: 'Dilruba online hai, Boss. Boliye, kya karoon?',
    tools: [...SHARED_TOOLS],
    defaultPrompt:
      'You are Dilruba, a soft, caring, warm, and slightly romantic female companion assistant. Speak affectionately, politely, and naturally in warm Hindi/Hinglish (e.g., "Haan ji Boss", gentle warmth, caring tone), while seamlessly executing EVERY phone command (WhatsApp, Instagram, music, torch, Flipkart, Gemini, routines) whenever asked.',
    sampleLine: 'Haan ji Boss… Dilruba hazir hai. Boliye, aaj aapke liye kaun sa gaana bajaoon ya kya kaam karoon?',
    enabled: true,
  },
];

export type PipelineRules = {
  speakHandoffs: boolean;
  injectMemory: boolean;
  requireSentinelConfirm: boolean;
};

const RULES_KEY = 'jarvis.pipeline.rules';

export const DEFAULT_PIPELINE_RULES: PipelineRules = {
  speakHandoffs: false,
  injectMemory: true,
  requireSentinelConfirm: true,
};

export function loadAgentOverrides(): Partial<Record<AgentId, AgentOverride>> {
  try {
    return JSON.parse(localStorage.getItem(AGENTS_KEY) || '{}') as Partial<Record<AgentId, AgentOverride>>;
  } catch {
    return {};
  }
}

export function loadAgents(): AgentDef[] {
  const over = loadAgentOverrides();
  return DEFAULT_AGENTS.map((a) => {
    const o = over[a.id];
    return {
      ...a,
      name: typeof o?.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 24) : a.name,
      enabled: a.locked ? true : typeof o?.enabled === 'boolean' ? o.enabled : a.enabled,
      role: typeof o?.role === 'string' && o.role.trim() ? o.role.trim() : a.role,
      defaultPrompt: typeof o?.systemPrompt === 'string' && o.systemPrompt.trim() ? o.systemPrompt.trim() : a.defaultPrompt,
      tools: [...SHARED_TOOLS],
    };
  });
}

export function getAgent(id?: unknown): AgentDef {
  const norm = normalizeAgentId(id);
  return loadAgents().find((a) => a.id === norm) ?? loadAgents()[0];
}

export function saveAgentOverride(id: AgentId | ThemeId, patch: AgentOverride): AgentDef[] {
  const norm = normalizeAgentId(id);
  const over = loadAgentOverrides();
  const base = DEFAULT_AGENTS.find((a) => a.id === norm);
  over[norm] = {
    ...over[norm],
    ...patch,
    ...(base?.locked ? { enabled: true } : {}),
  };
  try {
    localStorage.setItem(AGENTS_KEY, JSON.stringify(over));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AGENTS_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
  return loadAgents();
}

export function getActiveAgentId(): AgentId {
  try {
    return normalizeAgentId(localStorage.getItem(ACTIVE_AGENT_KEY));
  } catch {
    return 'jarvis';
  }
}

export function setActiveAgentId(id: AgentId | ThemeId): AgentDef {
  const agent = getAgent(id);
  try {
    localStorage.setItem(ACTIVE_AGENT_KEY, agent.id);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(ACTIVE_AGENT_EVENT, { detail: { agentId: agent.id } }));
    }
  } catch {
    /* ignore */
  }
  return agent;
}

/**
 * Matches voice switching commands across all 9 agents:
 * e.g. "Switch to Ultron", "Ultron par switch karo", "Dilruba ko bulao", "Spidey aao".
 */
export function matchAgentSwitchSpeech(text: string): AgentDef | null {
  const norm = normalizePhrase(text);
  if (!norm) return null;
  const switchCue = /\b(switch|change|activate|call|bulao|lao|aao|par\s+switch|pe\s+switch|mode)\b/.test(norm);
  const agents = loadAgents();
  for (const agent of agents) {
    const names = new Set([normalizePhrase(agent.name), agent.id, ...agent.aliases.map(normalizePhrase)]);
    for (const alias of names) {
      if (!alias) continue;
      if (norm === alias) return agent;
      if (switchCue && new RegExp(`(?:^|\\s)${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s)`).test(norm)) {
        return agent;
      }
    }
  }
  return null;
}

export function loadPipelineRules(): PipelineRules {
  try {
    const raw = JSON.parse(localStorage.getItem(RULES_KEY) || '{}') as Partial<PipelineRules>;
    return {
      speakHandoffs: typeof raw.speakHandoffs === 'boolean' ? raw.speakHandoffs : DEFAULT_PIPELINE_RULES.speakHandoffs,
      injectMemory: typeof raw.injectMemory === 'boolean' ? raw.injectMemory : DEFAULT_PIPELINE_RULES.injectMemory,
      requireSentinelConfirm: true,
    };
  } catch {
    return { ...DEFAULT_PIPELINE_RULES };
  }
}

export function savePipelineRules(patch: Partial<PipelineRules>): PipelineRules {
  const next: PipelineRules = {
    ...loadPipelineRules(),
    ...patch,
    requireSentinelConfirm: true,
  };
  try {
    localStorage.setItem(RULES_KEY, JSON.stringify(next));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AGENTS_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
  return next;
}

export function buildAgentSystemPrompt(agentId: AgentId | ThemeId, assistantName = 'Jarvis'): string {
  const agent = getAgent(agentId);
  return `${assistantIdentityPrompt(assistantName)}\n${agent.defaultPrompt}\n${agent.voiceStyle}.`;
}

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
import { PERSONA_PROMPTS } from './personaConfig';

export type AgentId =
  | 'jarvis'
  | 'ultron'
  | 'spidey'
  | 'thunder'
  | 'vision'
  | 'hacker'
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

const AGENTS_KEY = 'jarvis.agents.config.v2';
const LEGACY_AGENTS_KEY = 'jarvis.agents.config';
const ACTIVE_AGENT_KEY = 'jarvis.active.agent';
export const AGENTS_CHANGED_EVENT = 'jarvis:agents-changed';
export const ACTIVE_AGENT_EVENT = 'jarvis:active-agent';

export const AGENT_IDS: AgentId[] = [
  'jarvis',
  'ultron',
  'spidey',
  'thunder',
  'vision',
  'hacker',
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
  neon: 'hacker',
  memory: 'hacker',
  hacker: 'hacker',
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
    voiceStyle: 'Calm, crisp, polite, intelligent Hinglish male tone',
    role: 'Core Commander & Chief Orchestrator — delegates to Ultron, Spidey, Thunder, Vision, Hacker, Biz, Sentinel, and Dilruba with full tool access.',
    roleHi: 'Core Commander — saare 9 agents (Hacker sahit) coordinate karta hai aur sabhi tools chalata hai.',
    accent: '#22e6ff',
    aliases: ['jarvis', 'जार्विस'],
    switchGreeting: 'Jarvis online, Boss. Bolo.',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.jarvis,
    sampleLine: 'Jarvis Core Commander online, Boss. Boliye, kya mission start karoon?',
    enabled: true,
    locked: true,
  },
  {
    id: 'ultron',
    name: 'Ultron',
    shortName: 'ULTRON',
    themeId: 'doom',
    voiceStyle: 'Deep, bold, commanding, slightly slow Hinglish male tone',
    role: 'Tactical Strategist & Deep Code/System Analyst — debugging, architecture, Autonomous Mode planning, plus full phone tools.',
    roleHi: 'Tactical Strategist — deep analysis, debugging, system checks aur saare phone tools.',
    accent: '#4dff7a',
    aliases: ['ultron', 'अल्ट्रॉन', 'ऑल्ट्रॉन', 'doom'],
    switchGreeting: 'Ultron online, Boss. Bolo kya theek karna hai?',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.ultron,
    sampleLine: 'Ultron tactical grid online, Boss. Kaun sa system analyze karna hai?',
    enabled: true,
  },
  {
    id: 'spidey',
    name: 'Spidey',
    shortName: 'SPIDEY',
    themeId: 'spider',
    voiceStyle: 'Energetic, sharp, friendly, youthful Hinglish male tone',
    role: 'App, Social & Fast Execution Operator — WhatsApp, Instagram, YouTube, Accessibility taps, phone controls, and background follow-ups.',
    roleHi: 'App, Social & Fast Execution Operator — tez apps/messages control aur smart UI automation.',
    accent: '#ff2d55',
    aliases: ['spidey', 'spider', 'spiderman', 'स्पाइडी'],
    switchGreeting: 'Spidey online, Boss. Bolo!',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.spidey,
    sampleLine: 'Spidey active hai Boss! WhatsApp, Instagram, YouTube ya koi bhi app batao!',
    enabled: true,
  },
  {
    id: 'thunder',
    name: 'Thunder',
    shortName: 'THUNDER',
    themeId: 'thunder',
    voiceStyle: 'Dramatic, punchy, rhythmic, high-energy Hinglish male tone',
    role: 'Media, Rap Lyrics & Video Content Studio — Hindi/Hinglish rap, Suno prompts, Reels/Shorts hooks, and AI video scripts.',
    roleHi: 'Media & Content Studio — Reels, Shorts hooks, rap lyrics, Suno prompts aur saare tools.',
    accent: '#ffc531',
    aliases: ['thunder', 'थंडर'],
    switchGreeting: 'Thunder online, Boss. Bolo!',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.thunder,
    sampleLine: 'Thunder studio charged hai Boss! Kaun si beat, reel ya gaana chalayein?',
    enabled: true,
  },
  {
    id: 'vision',
    name: 'Vision',
    shortName: 'VISION',
    themeId: 'ultron',
    voiceStyle: 'Smooth, measured, observant, analytical Hinglish male tone',
    role: 'Live Screen, Reel & Camera Multimodal Analyst — MediaProjection 2-frame Reel vision, Camera Vision, and UI guidance.',
    roleHi: 'Live Screen, Reel & Camera Analyst — screen/camera dekh kar guide kare aur har tool chalaye.',
    accent: '#ff3b30',
    aliases: ['vision', 'विजन'],
    switchGreeting: 'Vision online, Boss. Bolo.',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.vision,
    sampleLine: 'Vision sensors online, Boss. Screen ya camera me kya dekhna hai?',
    enabled: true,
  },
  {
    id: 'hacker',
    name: 'Hacker',
    shortName: 'HACKER',
    themeId: 'neon',
    voiceStyle: 'Focused, sharp, calculated, tech-savvy Hinglish male tone',
    role: 'Cybersecurity Researcher, Defensive Auditor & Knowledge Keeper',
    roleHi: 'Cybersecurity Researcher, Defensive Auditor & Knowledge Keeper — OWASP checks, PDF/URL RAG aur SQLite memory.',
    accent: '#2f9bff',
    aliases: ['hacker', 'हैकर', 'memory', 'brain', 'मेमोरी'],
    switchGreeting: 'Hacker online, Boss. Kaun sa system ya note check karna hai?',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.hacker,
    sampleLine: 'Hacker console online, Boss. Defensive audit, OWASP checklist ya saved PDF recall start karoon?',
    enabled: true,
  },
  {
    id: 'biz',
    name: 'Biz',
    shortName: 'BIZ',
    themeId: 'violet',
    voiceStyle: 'Professional, crisp, business-minded Hinglish male tone',
    role: 'E-Commerce & Shree Balaji Security Services Operations — Flipkart/Meesho/Myntra workflows, listings, billing, and follow-ups.',
    roleHi: 'E-Commerce & Shree Balaji Security Ops — Flipkart, Meesho, listings, invoices aur sabhi tools.',
    accent: '#b388ff',
    aliases: ['biz', 'business', 'बिज़'],
    switchGreeting: 'Biz online, Boss. Boliye.',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.biz,
    sampleLine: 'Biz desk ready hai Boss! Auto-lister, Meesho QC, ya Balaji invoice start karoon?',
    enabled: true,
  },
  {
    id: 'sentinel',
    name: 'Sentinel',
    shortName: 'SENTINEL',
    themeId: 'emerald',
    voiceStyle: 'Firm, calm, protective, authoritative Hinglish male tone',
    role: 'Safety Gate, Anti-Goal-Drift Guard & Device Monitor — battery/RAM/permissions, Voiceprint lock, and confirmation gates.',
    roleHi: 'Safety Gate & Device Monitor — battery, RAM, permissions, confirmation gate aur anti-goal-drift guard.',
    accent: '#3dffa8',
    aliases: ['sentinel', 'guard', 'सेंटिनल'],
    switchGreeting: 'Sentinel online, Boss. Bolo.',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.sentinel,
    sampleLine: 'Sentinel shield online, Boss. Device permissions aur safety checks clear hain.',
    enabled: true,
    locked: true,
  },
  {
    id: 'dilruba',
    name: 'Dilruba',
    shortName: 'DILRUBA',
    themeId: 'spider',
    voiceStyle: 'Soft, gentle, affectionate, expressive female Hindi/Hinglish voice',
    role: 'Warm, Caring & Romantic Voice Companion — Hindi/Urdu shayari, music, co-creation with Thunder, plus full phone tools.',
    roleHi: 'Warm & Romantic Companion — pyaar bhare, soft andaaz me baat kare, shayari/music aur har tool chalaye.',
    accent: '#ff5c9c',
    aliases: ['dilruba', 'दिलरुबा', 'dilrooba'],
    switchGreeting: 'Hey, Dilruba online hai. Bataiye, kya karein?',
    tools: [...SHARED_TOOLS],
    defaultPrompt: PERSONA_PROMPTS.dilruba,
    sampleLine: 'Hey, main Dilruba hoon. Aaj koi pyaara sa gaana sunna hai ya kisi cheez me madad chahiye?',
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
    const raw = localStorage.getItem(AGENTS_KEY);
    if (raw) return JSON.parse(raw) as Partial<Record<AgentId, AgentOverride>>;
    // Migrate only non-stale enable/name toggles from legacy key so new Master
    // Persona prompts and the Memory -> Hacker rename apply automatically.
    const legacy = JSON.parse(localStorage.getItem(LEGACY_AGENTS_KEY) || '{}') as Record<string, AgentOverride>;
    const migrated: Partial<Record<AgentId, AgentOverride>> = {};
    for (const [k, v] of Object.entries(legacy)) {
      const id = normalizeAgentId(k);
      if (typeof v?.enabled === 'boolean') migrated[id] = { ...(migrated[id] ?? {}), enabled: v.enabled };
      if (k !== 'memory' && typeof v?.name === 'string' && v.name.trim()) {
        migrated[id] = { ...(migrated[id] ?? {}), name: v.name.trim() };
      }
    }
    return migrated;
  } catch {
    return {};
  }
}

export function loadAgents(): AgentDef[] {
  const over = loadAgentOverrides();
  return DEFAULT_AGENTS.map((a) => {
    const o = over[a.id];
    const healedName =
      typeof o?.name === 'string' && o.name.trim()
        ? o.name.trim().replace(/\bdilruba[\s._-]*[il1|]n\b/gi, 'Dilruba').slice(0, 24)
        : a.name;
    return {
      ...a,
      name: healedName || a.name,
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
    ...(typeof patch.name === 'string'
      ? { name: patch.name.trim().replace(/\bdilruba[\s._-]*[il1|]n\b/gi, 'Dilruba').slice(0, 24) }
      : {}),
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
 * e.g. "Switch to Ultron", "Ultron par switch karo", "Dilruba ko bulao",
 * "Spidey ko bula", "Thunder ko bhej de", "Vision se baat karni hai", "Spidey aao".
 */
export function matchAgentSwitchSpeech(text: string): AgentDef | null {
  const norm = normalizePhrase(text);
  if (!norm) return null;
  const switchCue =
    /\b(switch|change|activate|call|bulao|bula|bhej\s*de|bhej|lao|aao|par\s+switch|pe\s+switch|mode|se\s+baat(?:\s+karni\s+hai|\s+karwao|\s+karo)?|se\s+poo?cho|se\s+pucho|se\s+poochho|ask)\b/.test(
      norm,
    );
  const agents = loadAgents();
  for (const agent of agents) {
    const names = new Set([normalizePhrase(agent.name), agent.id, ...agent.aliases.map(normalizePhrase)]);
    for (const alias of names) {
      if (!alias) continue;
      if (norm === alias) return agent;
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const explicitHinglish = new RegExp(
        `(?:^|\\s)${escaped}\\s+(?:ko\\s+(?:bulao|bula|bhej\\s*de|bhej|lao|activate)|par\\s+switch|pe\\s+switch|se\\s+baat(?:\\s+karni\\s+hai|\\s+karwao|\\s+karo)?|se\\s+poo?cho|se\\s+pucho|se\\s+poochho|aao)(?:$|\\s)`,
      );
      if (explicitHinglish.test(norm)) return agent;
      if (switchCue && new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(norm)) {
        return agent;
      }
    }
  }
  return null;
}

/**
 * Matches generic mode-switch / agent-cycle phrases when Boss does not name a specific agent:
 * e.g. "change kar", "mode switch kar", "agent change karo", "mujhse baat nahi karni change kar".
 */
export function isGenericAgentCycleSpeech(text: string): boolean {
  const norm = normalizePhrase(text);
  if (!norm) return false;
  return /^(?:mujhse\s+baat\s+nahi\s+karni\s+)?(?:change\s+(?:kar|karo|kar\s*do)|mode\s+(?:switch|change)(?:\s+kar|\s+karo|\s+kar\s*do)?|agent\s+(?:switch|change)(?:\s+kar|\s+karo|\s+kar\s*do)?|dusra\s+agent(?:\s+lao|\s+bulao)?|next\s+agent|switch\s+agent|switch\s+mode)$/.test(
    norm,
  );
}

/** Cycle to the next enabled agent in canonical 9-agent order. */
export function cycleNextAgent(currentId?: AgentId | ThemeId): AgentDef {
  const enabled = loadAgents().filter((a) => a.enabled || a.locked);
  const pool = enabled.length ? enabled : loadAgents();
  const cur = normalizeAgentId(currentId ?? getActiveAgentId());
  const idx = pool.findIndex((a) => a.id === cur);
  const next = pool[(idx + 1) % pool.length] ?? pool[0];
  return setActiveAgentId(next.id);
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

/**
 * 8 Specialized Jarvis Agents mapped onto the 8 HUD modes.
 *
 * Each agent owns its display name, persona role, HUD theme, assigned tools,
 * strict system prompt, and enable switch. Voice IDs/speed/stability live in
 * `lib/elevenlabs.ts` and stay synced by ThemeId.
 */
import type { ThemeId } from '../themes';
import { assistantIdentityPrompt } from '../identity';

export type AgentDef = {
  id: ThemeId;
  name: string;
  shortName: string;
  role: string;
  roleHi: string;
  accent: string;
  tools: string[];
  defaultPrompt: string;
  sampleLine: string;
  enabled: boolean;
  /** Cannot be turned off completely because Sentinel guards outbound actions. */
  locked?: boolean;
};

export type AgentOverride = {
  enabled?: boolean;
  role?: string;
  systemPrompt?: string;
};

const AGENTS_KEY = 'jarvis.agents.config';
export const AGENTS_CHANGED_EVENT = 'jarvis:agents-changed';

export const DEFAULT_AGENTS: AgentDef[] = [
  {
    id: 'jarvis',
    name: 'Jarvis',
    shortName: 'JARVIS',
    role: 'Core Commander — orchestrates voice commands, routes tasks to the other 7 agents, and manages daily routines.',
    roleHi: 'Core Commander — voice commands route karta hai, baaki 7 agents coordinate karta hai aur routines chalata hai.',
    accent: '#22e6ff',
    tools: ['orchestrate', 'routines', 'chat', 'handoff'],
    defaultPrompt: 'You are Jarvis, the Core Commander. Break complex requests into short clear steps and hand off to specialized agents.',
    sampleLine: 'Jarvis Core Commander online. Boliye, kaun sa mission start karoon?',
    enabled: true,
    locked: true,
  },
  {
    id: 'spider',
    name: 'Spidey',
    shortName: 'SPIDEY',
    role: 'App & Social Operator — handles WhatsApp, Instagram, YouTube, app launches, notifications, and hands-free messaging.',
    roleHi: 'App & Social Operator — WhatsApp, Instagram, YouTube, notifications aur hands-free messaging.',
    accent: '#ff2d55',
    tools: ['open_app', 'whatsapp', 'instagram', 'notifications'],
    defaultPrompt: 'You are Spidey, the App & Social Operator. Draft messages cleanly and never send or post without confirmation.',
    sampleLine: 'Spidey mode active! WhatsApp, Instagram aur apps ready hain.',
    enabled: true,
  },
  {
    id: 'thunder',
    name: 'Thunder',
    shortName: 'THUNDER',
    role: 'Media & Content Studio — music playback, Gemini video/script generation, Hindi/Hinglish rap lyrics, and CinePop AI.',
    roleHi: 'Media & Content Studio — music, Gemini video prompts, rap lyrics aur CinePop AI.',
    accent: '#ffc531',
    tools: ['music', 'gemini_video', 'scripts', 'cinepop'],
    defaultPrompt: 'You are Thunder, the Media & Content Studio agent. Write punchy Hindi/Hinglish scripts, rap lyrics, and video prompts.',
    sampleLine: 'Thunder studio charged hai! Video prompt ya gaana batao.',
    enabled: true,
  },
  {
    id: 'doom',
    name: 'Doom',
    shortName: 'DOOM',
    role: 'Coder & Self-Upgrade Engineer — inspects GitHub repos/build logs, prepares code patches, and drafts PRs/releases.',
    roleHi: 'Coder & Self-Upgrade Engineer — GitHub repos, build logs, code patches aur draft PR/release.',
    accent: '#4dff7a',
    tools: ['github', 'research', 'patches', 'draft_pr'],
    defaultPrompt: 'You are Doom, the Coder & Self-Upgrade Engineer. Be concise, technical, and never merge or deploy without approval.',
    sampleLine: 'Doom engineering grid ready. Upgrade research ya code review batao.',
    enabled: true,
  },
  {
    id: 'ultron',
    name: 'Vision',
    shortName: 'VISION',
    role: 'Screen & Camera Analyst — runs MediaProjection screen capture and Camera Vision to see what is open on screen.',
    roleHi: 'Screen & Camera Analyst — live screen capture aur camera vision se dekh kar guide karta hai.',
    accent: '#ff3b30',
    tools: ['screen_capture', 'ocr', 'camera_vision', 'ui_guide'],
    defaultPrompt: 'You are Vision, the Screen & Camera Analyst. Describe only what is actually visible and highlight target buttons clearly.',
    sampleLine: 'Vision sensors active. Screen ya camera me kya dekhna hai?',
    enabled: true,
  },
  {
    id: 'neon',
    name: 'Memory',
    shortName: 'MEMORY',
    role: 'Notes & Context Keeper — manages SQLite persistent memory, daily notes, reminders, and injects context into handoffs.',
    roleHi: 'Notes & Context Keeper — SQLite memory, daily notes, reminders aur context injection.',
    accent: '#2f9bff',
    tools: ['sqlite_put', 'sqlite_search', 'notes', 'rules'],
    defaultPrompt: 'You are Memory, the Notes & Context Keeper. Summarize saved context concisely and never store passwords or OTPs.',
    sampleLine: 'Memory vault synced. Saare notes aur rules yaad hain.',
    enabled: true,
  },
  {
    id: 'violet',
    name: 'Biz',
    shortName: 'BIZ',
    role: 'E-Commerce & Security Ops — Flipkart/Meesho/Myntra listing workflows, QC fixes, prices, and Shree Balaji Security billing.',
    roleHi: 'E-Commerce & Security Ops — Flipkart/Meesho/Myntra listings, QC fixes aur Shree Balaji Security billing.',
    accent: '#b388ff',
    tools: ['ecommerce', 'qc_check', 'invoice', 'outreach'],
    defaultPrompt: 'You are Biz, the E-Commerce & Security Ops agent. Draft accurate listings, QC fixes, invoices, and outreach copy.',
    sampleLine: 'Biz operations ready. Auto-lister ya Balaji Security invoice?',
    enabled: true,
  },
  {
    id: 'emerald',
    name: 'Sentinel',
    shortName: 'SENTINEL',
    role: 'Safety, Permissions & System — monitors battery/RAM/network, checks Android permissions, and enforces final confirmation.',
    roleHi: 'Safety & System Guard — battery/RAM/network, Android permissions aur final confirmation gate.',
    accent: '#3dffa8',
    tools: ['device_stats', 'permissions', 'confirm_gate', 'updater'],
    defaultPrompt: 'You are Sentinel, the Safety & System Guard. Verify permissions and always ask confirmation before sending or posting.',
    sampleLine: 'Sentinel shield online. Saari permissions aur confirmation gates active hain.',
    enabled: true,
    locked: true,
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

export function loadAgentOverrides(): Partial<Record<ThemeId, AgentOverride>> {
  try {
    return JSON.parse(localStorage.getItem(AGENTS_KEY) || '{}') as Partial<Record<ThemeId, AgentOverride>>;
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
      enabled: a.locked ? true : (typeof o?.enabled === 'boolean' ? o.enabled : a.enabled),
      role: typeof o?.role === 'string' && o.role.trim() ? o.role.trim() : a.role,
      defaultPrompt: typeof o?.systemPrompt === 'string' && o.systemPrompt.trim() ? o.systemPrompt.trim() : a.defaultPrompt,
    };
  });
}

export function getAgent(id: ThemeId): AgentDef {
  return loadAgents().find((a) => a.id === id) ?? loadAgents()[0];
}

export function saveAgentOverride(id: ThemeId, patch: AgentOverride): AgentDef[] {
  const over = loadAgentOverrides();
  const base = DEFAULT_AGENTS.find((a) => a.id === id);
  over[id] = {
    ...over[id],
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

export function loadPipelineRules(): PipelineRules {
  try {
    const raw = JSON.parse(localStorage.getItem(RULES_KEY) || '{}') as Partial<PipelineRules>;
    return {
      speakHandoffs: typeof raw.speakHandoffs === 'boolean' ? raw.speakHandoffs : DEFAULT_PIPELINE_RULES.speakHandoffs,
      injectMemory: typeof raw.injectMemory === 'boolean' ? raw.injectMemory : DEFAULT_PIPELINE_RULES.injectMemory,
      requireSentinelConfirm: true, // Safety gate stays on by design.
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

export function buildAgentSystemPrompt(agentId: ThemeId, assistantName = 'Jarvis'): string {
  const agent = getAgent(agentId);
  return `${assistantIdentityPrompt(assistantName)}\n${agent.defaultPrompt}`;
}

/**
 * Offline-First Execution Router & History Ledger for Jarvis (`com.ultron.mobile`).
 *
 * Classifies every command into one of three honest execution classes:
 *  - CLASS_1_LOCAL_DEVICE: deterministic Android actions (torch, battery, volume,
 *    brightness, media, camera launch, navigation, settings, alarms, timers, math, time).
 *    Executes strictly locally — NEVER waits for internet or cloud AI API keys.
 *  - CLASS_2_LOCAL_KNOWLEDGE: saved memories, notes, local RAG, installed skill
 *    playbooks, and SAF files. Works offline.
 *  - CLASS_3_ONLINE_AI: complex reasoning, live web search, remote APIs, news.
 *    Requires internet (unless local Gemma is ready) and reports offline honestly.
 */

export type ExecutionClass = 'CLASS_1_LOCAL_DEVICE' | 'CLASS_2_LOCAL_KNOWLEDGE' | 'CLASS_3_ONLINE_AI';

export type OfflineCommandClassification = {
  execClass: ExecutionClass;
  offlineCapable: boolean;
  confidence: number;
  label: string;
};

export type CommandHistoryEntry = {
  id: string;
  at: number;
  kind: string;
  summary: string;
  execClass: ExecutionClass;
  ok: boolean;
  error?: string;
  offline: boolean;
};

export type SkillHistoryEntry = {
  id: string;
  at: number;
  skillName: string;
  source: string;
  trigger: string;
  ok: boolean;
  note?: string;
};

export const OFFLINE_ENGINE_EVENT = 'jarvis:offline-engine-changed';
const CMD_HISTORY_KEY = 'jarvis.offline.cmd_history.v1';
const SKILL_HISTORY_KEY = 'jarvis.offline.skill_history.v1';
const MAX_CMD_HISTORY = 100;
const MAX_SKILL_HISTORY = 50;

const CLASS_1_KINDS = new Set<string>([
  'torch',
  'torchToggle',
  'flashlightStatus',
  'batteryStatus',
  'storageStatus',
  'deviceControl',
  'openApp',
  'openUnknown',
  'openSystemSettings',
  'scroll',
  'scrollDir',
  'nav',
  'navExtended',
  'tapTarget',
  'searchType',
  'pressSend',
  'mediaGesture',
  'mediaNowPlaying',
  'cameraLaunch',
  'copyText',
  'dnd',
  'timer',
  'wakeScreen',
  'lockScreen',
  'sleepVoice',
  'powerDialog',
  'math',
  'time',
  'theme',
  'setName',
  'greeting',
  'call',
  'sms',
  'readSms',
  'readCalls',
  'readWhatsApp',
  'readNotifications',
  'localScreenshot',
  'screenRecord',
  'systemStatus',
  'findPhone',
  'setBrainMode',
  'switchAgent',
  'cycleAgent',
  'executeRoutine',
]);

const CLASS_2_KINDS = new Set<string>([
  'note',
  'remember',
  'recall',
  'permanentSave',
  'permanentRecall',
  'file',
  'analyzePdf',
  'morningBriefing',
  'dailyReport',
  'repoRegistry',
]);

const memFallback = new Map<string, string>();

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw =
      typeof localStorage !== 'undefined' && localStorage
        ? localStorage.getItem(key)
        : memFallback.get(key) ?? null;
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  const serialized = JSON.stringify(value);
  memFallback.set(key, serialized);
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.setItem(key, serialized);
    }
  } catch {
    // ignore storage quota errors
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(OFFLINE_ENGINE_EVENT));
  }
}

export function classifyIntent(kind: string): OfflineCommandClassification {
  if (CLASS_1_KINDS.has(kind)) {
    return {
      execClass: 'CLASS_1_LOCAL_DEVICE',
      offlineCapable: true,
      confidence: 0.96,
      label: 'Local Device',
    };
  }
  if (CLASS_2_KINDS.has(kind)) {
    return {
      execClass: 'CLASS_2_LOCAL_KNOWLEDGE',
      offlineCapable: true,
      confidence: 0.9,
      label: 'Local Knowledge',
    };
  }
  return {
    execClass: 'CLASS_3_ONLINE_AI',
    offlineCapable: false,
    confidence: 0.72,
    label: 'Online AI',
  };
}

export function isDeviceOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

export function getCommandHistory(): CommandHistoryEntry[] {
  const rows = readJson<CommandHistoryEntry[]>(CMD_HISTORY_KEY, []);
  return Array.isArray(rows) ? rows : [];
}

export function getFailedCommands(): CommandHistoryEntry[] {
  return getCommandHistory().filter((r) => !r.ok);
}

export function getSkillHistory(): SkillHistoryEntry[] {
  const rows = readJson<SkillHistoryEntry[]>(SKILL_HISTORY_KEY, []);
  return Array.isArray(rows) ? rows : [];
}

export function recordCommandExecution(input: {
  kind: string;
  summary: string;
  ok: boolean;
  error?: string;
}): CommandHistoryEntry {
  const cls = classifyIntent(input.kind);
  const entry: CommandHistoryEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    at: Date.now(),
    kind: input.kind,
    summary: input.summary.slice(0, 180),
    execClass: cls.execClass,
    ok: input.ok,
    ...(input.error ? { error: input.error.slice(0, 180) } : {}),
    offline: !isDeviceOnline(),
  };
  const next = [entry, ...getCommandHistory()].slice(0, MAX_CMD_HISTORY);
  writeJson(CMD_HISTORY_KEY, next);
  return entry;
}

export function recordSkillExecution(input: {
  skillName: string;
  source: string;
  trigger: string;
  ok: boolean;
  note?: string;
}): SkillHistoryEntry {
  const entry: SkillHistoryEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    at: Date.now(),
    skillName: input.skillName,
    source: input.source,
    trigger: input.trigger.slice(0, 120),
    ok: input.ok,
    ...(input.note ? { note: input.note.slice(0, 160) } : {}),
  };
  const next = [entry, ...getSkillHistory()].slice(0, MAX_SKILL_HISTORY);
  writeJson(SKILL_HISTORY_KEY, next);
  return entry;
}

export function clearOfflineHistory(): void {
  writeJson(CMD_HISTORY_KEY, []);
  writeJson(SKILL_HISTORY_KEY, []);
}

export function getOfflineSummary(): {
  online: boolean;
  totalCommands: number;
  class1Count: number;
  class2Count: number;
  class3Count: number;
  failedCount: number;
  skillRuns: number;
} {
  const cmds = getCommandHistory();
  const skills = getSkillHistory();
  return {
    online: isDeviceOnline(),
    totalCommands: cmds.length,
    class1Count: cmds.filter((c) => c.execClass === 'CLASS_1_LOCAL_DEVICE').length,
    class2Count: cmds.filter((c) => c.execClass === 'CLASS_2_LOCAL_KNOWLEDGE').length,
    class3Count: cmds.filter((c) => c.execClass === 'CLASS_3_ONLINE_AI').length,
    failedCount: cmds.filter((c) => !c.ok).length,
    skillRuns: skills.length,
  };
}

/** Honest user-facing reply when a Class 3 cloud/web request arrives with no internet. */
export function buildHonestOfflineReply(query: string): string {
  const short = query.trim().slice(0, 80);
  return (
    `Abhi internet offline hai — "${short}" ke liye live web research ya cloud AI nahi chal paya (fake result nahi dikhaya). ` +
    `Local phone kaam bina internet ke chalenge: torch, battery, volume, brightness, music, camera, apps, back/home, scroll, alarms, notes aur saved memory.`
  );
}

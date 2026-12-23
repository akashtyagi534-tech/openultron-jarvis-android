/**
 * JARVIS ULTRA Phase 4 — Smart Automation Engine (IF / ELSE Event Rules).
 *
 * Supports event triggers (battery %, charging, network type, notification keyword,
 * time window), optional AND/OR second condition, cooldowns, pause/resume toggle,
 * templates, and execution history logs. Battery-safe: evaluates on demand or hook
 * (no busy-polling timer loops!). Never sends outbound messages or deletes files.
 */
import { UltronAutomation } from '../../plugins/automation';
import { DeviceControl } from '../../plugins/device-control';
import { speakAsAgent } from '../elevenlabs';
import { enqueueTask } from '../agents/taskQueue';

export type TriggerKind =
  | 'battery_below'
  | 'battery_charging'
  | 'network_type'
  | 'notif_keyword'
  | 'hour_window';

export type RuleCondition = {
  kind: TriggerKind;
  value: string;
};

export type RuleActionKind =
  | 'notify_log'
  | 'speak_tts'
  | 'torch_on'
  | 'torch_off'
  | 'dnd_on'
  | 'dnd_off'
  | 'enqueue_task';

export type AutomationRule = {
  id: string;
  name: string;
  enabled: boolean;
  trigger: RuleCondition;
  extraOp?: 'AND' | 'OR';
  extraCondition?: RuleCondition;
  action: RuleActionKind;
  actionText: string;
  elseAction?: RuleActionKind;
  elseText?: string;
  cooldownMin: number;
  lastRunAt: number;
};

export type RuleContext = {
  batteryPct: number | null;
  charging: boolean;
  networkType: string;
  notificationText: string;
  hour: number;
};

export type RuleLogEntry = {
  ts: number;
  ruleId: string;
  ruleName: string;
  branch: 'IF' | 'ELSE';
  action: RuleActionKind;
  detail: string;
};

export const RULES_EVENT = 'jarvis:smart-rules';
const RULES_KEY = 'jarvis.ultra.smartRules.v1';
const LOGS_KEY = 'jarvis.ultra.smartRuleLogs.v1';

export const RULE_TEMPLATES: Array<Omit<AutomationRule, 'id' | 'lastRunAt'>> = [
  {
    name: 'Low Battery Saver Alert',
    enabled: false,
    trigger: { kind: 'battery_below', value: '20' },
    action: 'speak_tts',
    actionText: 'Boss, battery 20 percent se kam hai — charger laga lo.',
    cooldownMin: 30,
  },
  {
    name: 'Night DND Mode (11 PM–6 AM)',
    enabled: false,
    trigger: { kind: 'hour_window', value: '23-6' },
    action: 'dnd_on',
    actionText: 'Night DND ON',
    elseAction: 'dnd_off',
    elseText: 'Day DND OFF',
    cooldownMin: 60,
  },
  {
    name: 'Urgent Notification Voice Read',
    enabled: false,
    trigger: { kind: 'notif_keyword', value: 'urgent' },
    action: 'speak_tts',
    actionText: 'Boss, ek urgent notification aaya hai!',
    cooldownMin: 5,
  },
  {
    name: 'Wi-Fi Connected Task Check',
    enabled: false,
    trigger: { kind: 'network_type', value: 'wifi' },
    action: 'notify_log',
    actionText: 'Wi-Fi online — backup & sync ready.',
    cooldownMin: 30,
  },
];

function emit(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(RULES_EVENT));
}

export function loadSmartRules(): AutomationRule[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(RULES_KEY) : null;
    return raw ? (JSON.parse(raw) as AutomationRule[]) : [];
  } catch {
    return [];
  }
}

export function saveSmartRules(rules: AutomationRule[]): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(RULES_KEY, JSON.stringify(rules.slice(0, 60)));
  } catch {
    /* ignore */
  }
  emit();
}

export function loadRuleLogs(): RuleLogEntry[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LOGS_KEY) : null;
    return raw ? (JSON.parse(raw) as RuleLogEntry[]) : [];
  } catch {
    return [];
  }
}

function appendLog(entry: RuleLogEntry): void {
  try {
    const next = [entry, ...loadRuleLogs()].slice(0, 100);
    if (typeof localStorage !== 'undefined') localStorage.setItem(LOGS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  emit();
}

export function matchesCondition(cond: RuleCondition, ctx: RuleContext): boolean {
  const val = cond.value.trim().toLowerCase();
  switch (cond.kind) {
    case 'battery_below': {
      const thresh = parseFloat(val);
      return ctx.batteryPct !== null && Number.isFinite(thresh) && ctx.batteryPct < thresh;
    }
    case 'battery_charging':
      return ctx.charging === (val !== 'false' && val !== '0' && val !== 'off');
    case 'network_type':
      return ctx.networkType.toLowerCase() === val;
    case 'notif_keyword':
      return !!val && ctx.notificationText.toLowerCase().includes(val);
    case 'hour_window': {
      const m = val.match(/^(\d{1,2})\s*[-:]\s*(\d{1,2})$/);
      if (!m) return false;
      const start = Math.max(0, Math.min(23, parseInt(m[1], 10)));
      const end = Math.max(0, Math.min(23, parseInt(m[2], 10)));
      if (start <= end) return ctx.hour >= start && ctx.hour <= end;
      return ctx.hour >= start || ctx.hour <= end;
    }
  }
}

export function matchesRule(rule: AutomationRule, ctx: RuleContext): boolean {
  const primary = matchesCondition(rule.trigger, ctx);
  if (!rule.extraCondition || !rule.extraOp) return primary;
  const secondary = matchesCondition(rule.extraCondition, ctx);
  return rule.extraOp === 'AND' ? primary && secondary : primary || secondary;
}

async function execAction(action: RuleActionKind, text: string): Promise<string> {
  switch (action) {
    case 'notify_log':
      return text || 'Triggered.';
    case 'speak_tts':
      await speakAsAgent(text || 'Rule triggered Boss.', 'jarvis').catch(() => undefined);
      return `Spoke: ${text}`;
    case 'torch_on':
      await UltronAutomation.setTorch({ on: true });
      return 'Torch ON';
    case 'torch_off':
      await UltronAutomation.setTorch({ on: false });
      return 'Torch OFF';
    case 'dnd_on':
      await DeviceControl.setDnd({ on: true });
      return 'DND ON';
    case 'dnd_off':
      await DeviceControl.setDnd({ on: false });
      return 'DND OFF';
    case 'enqueue_task':
      enqueueTask({ title: text || 'Automation follow-up task', priority: 'P1' });
      return `Queued task: ${text}`;
  }
}

export async function evaluateRulesNow(ctx: RuleContext, now = Date.now()): Promise<RuleLogEntry[]> {
  const rules = loadSmartRules();
  const ran: RuleLogEntry[] = [];
  let changed = false;

  for (const r of rules) {
    if (!r.enabled) continue;
    const cooldownMs = Math.max(1, r.cooldownMin) * 60_000;
    if (now - (r.lastRunAt || 0) < cooldownMs) continue;

    const hit = matchesRule(r, ctx);
    if (!hit && !r.elseAction) continue;

    const branch: 'IF' | 'ELSE' = hit ? 'IF' : 'ELSE';
    const act = hit ? r.action : r.elseAction!;
    const txt = hit ? r.actionText : r.elseText || r.actionText;
    try {
      const detail = await execAction(act, txt);
      const entry: RuleLogEntry = { ts: now, ruleId: r.id, ruleName: r.name, branch, action: act, detail };
      appendLog(entry);
      ran.push(entry);
    } catch (e) {
      const entry: RuleLogEntry = {
        ts: now,
        ruleId: r.id,
        ruleName: r.name,
        branch,
        action: act,
        detail: `Error: ${e instanceof Error ? e.message : String(e)}`,
      };
      appendLog(entry);
      ran.push(entry);
    }
    r.lastRunAt = now;
    changed = true;
  }

  if (changed) saveSmartRules(rules);
  return ran;
}

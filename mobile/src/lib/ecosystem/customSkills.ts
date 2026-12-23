/**
 * JARVIS ULTRA Phase 7 — Declarative Custom Skill / Plugin Builder.
 *
 * Security: STRICTLY declarative JSON schema actions (`open_url`, `webhook_get`,
 * `webhook_post`, `speak_prompt`, `enqueue_task`). ZERO `eval()`, ZERO `new Function()`,
 * ZERO dynamic DEX/JS execution. Secret-like strings are rejected from templates.
 */
import { enqueueTask } from '../agents/taskQueue';
import { askWithMemory } from '../orchestrator';
import { recordAuditEvent } from '../security/center';
import { looksLikeSecret } from '../memory/brain';

export type CustomSkillActionKind = 'open_url' | 'webhook_get' | 'webhook_post' | 'speak_prompt' | 'enqueue_task';

export type CustomSkill = {
  id: string;
  name: string;
  triggerPhrase: string;
  enabled: boolean;
  actionKind: CustomSkillActionKind;
  target: string;
  payloadTemplate: string;
  requiresConfirm: boolean;
  created: number;
};

const STORAGE_KEY = 'jarvis.ultra.customSkills.v1';

export function validateCustomSkill(skill: Pick<CustomSkill, 'name' | 'actionKind' | 'target' | 'payloadTemplate'>): {
  ok: boolean;
  error?: string;
} {
  if (!skill.name.trim()) return { ok: false, error: 'Skill name required.' };
  const blob = `${skill.target}\n${skill.payloadTemplate}`;
  if (/(?:eval\s*\(|new\s+Function|javascript:|data:text\/html)/i.test(blob)) {
    return { ok: false, error: 'Unsafe script/eval pattern blocked by Sentinel.' };
  }
  if (looksLikeSecret(blob)) {
    return { ok: false, error: 'Never hardcode secrets/tokens inside skill templates — use Keystore connectors.' };
  }
  if (skill.actionKind === 'open_url' || skill.actionKind === 'webhook_get' || skill.actionKind === 'webhook_post') {
    try {
      const u = new URL(skill.target.trim());
      if (u.protocol !== 'https:' && u.protocol !== 'http:') {
        return { ok: false, error: 'Only http(s) URLs allowed.' };
      }
    } catch {
      return { ok: false, error: 'Valid http(s) URL required.' };
    }
  }
  return { ok: true };
}

export function loadCustomSkills(): CustomSkill[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    return raw ? (JSON.parse(raw) as CustomSkill[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomSkills(skills: CustomSkill[]): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(skills.slice(0, 60)));
  } catch {
    /* ignore */
  }
}

export function renderTemplate(tpl: string, userInput: string): string {
  return tpl.replace(/\{\{\s*input\s*\}\}/gi, userInput);
}

export async function runCustomSkill(skill: CustomSkill, userInput = ''): Promise<string> {
  const check = validateCustomSkill(skill);
  if (!check.ok) throw new Error(check.error || 'Invalid skill.');
  const renderedTarget = renderTemplate(skill.target, userInput);
  const renderedPayload = renderTemplate(skill.payloadTemplate, userInput);
  recordAuditEvent('boss', 'custom_skill_run', `${skill.name} (${skill.actionKind})`);

  switch (skill.actionKind) {
    case 'open_url':
      if (typeof window !== 'undefined') window.open(renderedTarget, '_blank', 'noopener,noreferrer');
      return `Opened URL: ${renderedTarget}`;
    case 'webhook_get': {
      const res = await fetch(renderedTarget, { signal: AbortSignal.timeout(10_000) });
      const text = (await res.text()).slice(0, 600);
      return `HTTP ${res.status}: ${text}`;
    }
    case 'webhook_post': {
      const res = await fetch(renderedTarget, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: renderedPayload || JSON.stringify({ input: userInput }),
        signal: AbortSignal.timeout(10_000),
      });
      const text = (await res.text()).slice(0, 600);
      return `HTTP ${res.status}: ${text}`;
    }
    case 'speak_prompt': {
      const prompt = renderedPayload || renderedTarget || userInput || skill.name;
      return askWithMemory(prompt);
    }
    case 'enqueue_task': {
      const t = enqueueTask({ title: renderedPayload || renderedTarget || userInput || skill.name, priority: 'P1' });
      return `Queued task ${t.priority}: ${t.title}`;
    }
  }
}

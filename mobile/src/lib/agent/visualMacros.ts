/**
 * Lightweight Visual Macro / Learned Skill Recorder stored inside SQLite Brain
 * (`memories` table with `kind: 'macro'` — zero extra DB schema migrations).
 *
 * When the Vision-Action Loop succeeds on a repetitive flow (e.g. a game menu
 * like Play -> Start -> Next), the compact sequence is saved so future runs can
 * replay instantly without burning Vision API calls.
 */
import { recall, remember } from '../memory/brain';

export type MacroActionType = 'tap' | 'swipe' | 'type';

export type VisualMacroStep = {
  action: MacroActionType;
  label?: string;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  durationMs?: number;
  text?: string;
};

export type VisualMacro = {
  id: string;
  app: string;
  goal: string;
  steps: VisualMacroStep[];
  successCount: number;
  updated: number;
};

function normKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export async function saveVisualMacro(
  app: string,
  goal: string,
  steps: VisualMacroStep[],
): Promise<VisualMacro | null> {
  const cleanSteps = steps.slice(0, 12);
  if (!cleanSteps.length) return null;
  const key = normKey(`${app} ${goal}`).slice(0, 60);
  if (!key) return null;
  const id = `macro-${key.replace(/\s+/g, '-')}`;
  const macro: VisualMacro = {
    id,
    app: app.trim() || 'current',
    goal: goal.trim(),
    steps: cleanSteps,
    successCount: 1,
    updated: Date.now(),
  };
  await remember({
    id,
    kind: 'checklist',
    title: `Macro: ${macro.app} · ${macro.goal.slice(0, 48)}`,
    body: JSON.stringify(macro),
    tags: ['visual_macro', normKey(app).replace(/\s+/g, '_')].filter(Boolean),
  });
  return macro;
}

export async function findVisualMacro(app: string, goal: string): Promise<VisualMacro | null> {
  const q = normKey(`${app} ${goal}`);
  if (!q) return null;
  const rows = await recall(`Macro ${app} ${goal}`, 10).catch(() => []);
  for (const r of rows) {
    if (r.kind !== 'checklist' || !(r.tags || '').includes('visual_macro')) continue;
    try {
      const m = JSON.parse(r.body) as VisualMacro;
      if (!Array.isArray(m.steps) || !m.steps.length) continue;
      const mk = normKey(`${m.app} ${m.goal}`);
      if (mk === q || (normKey(app) && normKey(m.app) === normKey(app) && mk.includes(normKey(goal).slice(0, 12)))) {
        return m;
      }
    } catch {
      /* ignore malformed entry */
    }
  }
  return null;
}

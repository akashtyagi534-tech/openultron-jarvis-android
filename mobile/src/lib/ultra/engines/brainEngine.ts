/**
 * ENGINE 2 — AI BRAIN
 * Unified autonomous multi-step planner & execution engine (`Plan -> Execute ->
 * Verify -> Final Report`), online/offline model switching, long-term memory,
 * and specialized agent registry.
 */
import { loadExtendedPrefs, saveExtendedPrefs, type BrainMode } from '../../jarvis-prefs';
import { remember, recall } from '../../memory/brain';
import { SPECIALIZED_AGENTS, type SpecializedAgentDef } from '../modules';
import { runGoalAction, type GoalActionContext, type GoalActionStepInput } from './actionEngine';

export type BrainEngineSnapshot = {
  mode: BrainMode;
  online: boolean;
  localModel: string;
  preferOpenRouter: boolean;
  openRouterModel: string;
  specializedAgentCount: number;
};

export type GoalStepKind = GoalActionStepInput['kind'];

export type GoalPlanStep = {
  id: string;
  index: number;
  title: string;
  kind: GoalStepKind;
  input: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped';
  output?: string;
  startedAt?: number;
  finishedAt?: number;
};

export type TaskEnginePhase = 'idle' | 'planning' | 'executing' | 'verifying' | 'done' | 'failed' | 'stopped';

export type TaskEngineState = {
  running: boolean;
  goal: string;
  phase: TaskEnginePhase;
  currentStepIndex: number;
  totalSteps: number;
  steps: GoalPlanStep[];
  report: string;
  startedAt: number;
  finishedAt: number;
  summaryCounts: { done: number; failed: number; skipped: number };
};

export type ExecuteGoalPlanDeps = {
  passcode?: string;
  relayUrl?: string;
  runStep?: (
    step: GoalPlanStep,
    ctx: GoalActionContext,
  ) => Promise<{ ok: boolean; text: string; halt?: boolean }>;
  onUpdate?: (state: TaskEngineState) => void;
};

const MAX_PLAN_STEPS = 8;

const EMPTY_TASK_STATE: TaskEngineState = {
  running: false,
  goal: '',
  phase: 'idle',
  currentStepIndex: 0,
  totalSteps: 0,
  steps: [],
  report: '',
  startedAt: 0,
  finishedAt: 0,
  summaryCounts: { done: 0, failed: 0, skipped: 0 },
};

let taskState: TaskEngineState = { ...EMPTY_TASK_STATE, steps: [] };
let abortRequested = false;
const taskListeners = new Set<(state: TaskEngineState) => void>();

function cloneTaskState(s: TaskEngineState): TaskEngineState {
  return {
    ...s,
    steps: s.steps.map((st) => ({ ...st })),
    summaryCounts: { ...s.summaryCounts },
  };
}

function emitTaskState(onUpdate?: (state: TaskEngineState) => void): void {
  const snap = cloneTaskState(taskState);
  for (const fn of taskListeners) fn(snap);
  onUpdate?.(snap);
}

export function getTaskEngineState(): TaskEngineState {
  return cloneTaskState(taskState);
}

export function subscribeTaskEngine(fn: (state: TaskEngineState) => void): () => void {
  taskListeners.add(fn);
  fn(getTaskEngineState());
  return () => {
    taskListeners.delete(fn);
  };
}

export function stopTaskEngine(): void {
  if (!taskState.running) return;
  abortRequested = true;
}

export function clearTaskEngineReport(): void {
  if (taskState.running) return;
  taskState = { ...EMPTY_TASK_STATE, steps: [], summaryCounts: { done: 0, failed: 0, skipped: 0 } };
  emitTaskState();
}

const FLEET_BATCH_RE =
  /\b(?:(?:sabhi|saare|sare|all|fleet|every)\s+(?:paired\s+)?(?:device|devices|phone|phones|mobile|mobiles)|fleet\s+batch)\b/i;

const DAILY_PLAN_SCHEDULE_RE =
  /\b(?:(?:daily|aaj|subah|morning|roz|mera)\s+(?:task\s+)?plan\b.*\bschedule\b|\bplan\s+(?:karke|and|&|then|aur)\s+schedule\b|\bschedule\b.*\b(?:daily|aaj|task\s+plan)\b)/i;

const CLAUSE_SPLIT_RE = /\s*(?:;\s*|\n+|\s+\b(?:aur|phir|then|and|uske\s+baad|after\s+that|plus)\b\s+)/i;

const ACTION_VERB_RE =
  /\b(?:lo|lelo|banao|bana|kholo|open|schedule|save|yaad|remember|recall|find|report|draft|check|search|navigate|route|run|start|bhejo|send|analyze|padho|read|poster|resume)\b/i;

export function isMultiStepGoal(raw: string): boolean {
  const text = raw.trim();
  if (!text) return false;
  if (FLEET_BATCH_RE.test(text)) return true;
  if (DAILY_PLAN_SCHEDULE_RE.test(text)) return true;
  const clauses = text
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter((c) => c.length >= 4);
  if (clauses.length >= 2) {
    const actionableCount = clauses.filter((c) => ACTION_VERB_RE.test(c)).length;
    if (actionableCount >= 2) return true;
  }
  return false;
}

function classifyClause(clause: string): { kind: GoalStepKind; title: string } {
  const low = clause.toLowerCase();
  if (FLEET_BATCH_RE.test(clause)) {
    return { kind: 'fleet_batch', title: `Fleet batch: ${clause.slice(0, 48)}` };
  }
  if (/\b(?:batch\s+report|fleet\s+report|consolidated\s+report)\b/i.test(low)) {
    return { kind: 'fleet_report', title: 'Collect fleet batch report' };
  }
  if (/\b(?:schedule|alarm|roz|daily\s+routine)\b/i.test(low) && /\b(?:plan|task|report|daily|aaj|baje|am|pm)\b/i.test(low)) {
    return { kind: 'schedule_plan', title: 'Save plan & schedule daily routine' };
  }
  if (/\b(?:daily\s+report|report\s+banao|summary\s+banao|report)\b/i.test(low)) {
    return { kind: 'daily_report', title: 'Generate daily status report' };
  }
  if (/\b(?:find\s+my\s+phone|phone\s+dhundo|ring\s+phone)\b/i.test(low)) {
    return { kind: 'find_phone', title: 'Trigger phone locator alert' };
  }
  if (/\b(?:navigate|directions?|maps?\s+route|rasta|office\s+le\s+chalo|ghar\s+le\s+chalo)\b/i.test(low)) {
    return { kind: 'navigate', title: `Open Maps navigation (${clause.slice(0, 36)})` };
  }
  if (/\b(?:open|kholo)\b/i.test(low) && /\b(?:whatsapp|youtube|gmail|instagram|gemini|chatgpt|antigem)\b/i.test(low)) {
    return { kind: 'open_app', title: `Open app: ${clause.slice(0, 38)}` };
  }
  if (/\b(?:remember|yaad\s+rakh|save\s+(?:to\s+)?memory|memory\s+me\s+save|note\s+save)\b/i.test(low)) {
    return { kind: 'memory_save', title: 'Store result in memory' };
  }
  if (/\b(?:recall|yaad\s+dila|memory\s+check|find\s+in\s+memory)\b/i.test(low)) {
    return { kind: 'memory_recall', title: 'Recall relevant memory' };
  }
  if (/\b(?:routine|automation)\b/i.test(low)) {
    return { kind: 'routine', title: 'Run saved routine' };
  }
  if (/\b(?:pdf|document|file\s+read)\b/i.test(low)) {
    return { kind: 'pdf_analyze', title: 'Analyze latest document/PDF' };
  }
  if (/\b(?:poster|hiring)\b/i.test(low)) {
    return { kind: 'hiring_poster', title: 'Generate hiring poster draft' };
  }
  if (/\bresume|cv\b/i.test(low)) {
    return { kind: 'resume', title: 'Generate resume draft' };
  }
  if (/\b(?:draft|message\s+likho|reply\s+draft)\b/i.test(low)) {
    return { kind: 'draft_message', title: 'Create draft (awaits confirmation)' };
  }
  if (/\b(?:search|lookup|check|info|pata\s+karo)\b/i.test(low)) {
    return { kind: 'info_lookup', title: `Lookup: ${clause.slice(0, 40)}` };
  }
  return { kind: 'generic_step', title: clause.slice(0, 48) };
}

export function planGoalSteps(goal: string): GoalPlanStep[] {
  const clean = goal.trim();
  if (!clean) return [];
  const rawSteps: Array<{ kind: GoalStepKind; title: string; input: string }> = [];

  if (FLEET_BATCH_RE.test(clean)) {
    const wantsLocation = /\b(?:location|gps|kaha|kahan)\b/i.test(clean);
    const label = wantsLocation ? 'GPS location' : 'screenshot';
    rawSteps.push(
      { kind: 'fleet_batch', title: `Dispatch fleet ${label} batch`, input: clean },
      { kind: 'fleet_report', title: 'Verify & consolidate batch report', input: clean },
      { kind: 'memory_save', title: 'Save fleet report summary to memory', input: clean },
    );
  } else if (DAILY_PLAN_SCHEDULE_RE.test(clean)) {
    rawSteps.push(
      { kind: 'daily_report', title: 'Collect pending tasks & daily status', input: clean },
      { kind: 'schedule_plan', title: 'Build daily plan & schedule routine', input: clean },
      { kind: 'memory_save', title: 'Save plan summary to memory', input: clean },
    );
  } else {
    const clauses = clean
      .split(CLAUSE_SPLIT_RE)
      .map((c) => c.trim())
      .filter((c) => c.length >= 3);
    for (const clause of (clauses.length ? clauses : [clean]).slice(0, MAX_PLAN_STEPS)) {
      const { kind, title } = classifyClause(clause);
      rawSteps.push({ kind, title, input: clause });
    }
  }

  return rawSteps.slice(0, MAX_PLAN_STEPS).map((s, idx) => ({
    id: `step-${idx + 1}`,
    index: idx + 1,
    title: s.title,
    kind: s.kind,
    input: s.input,
    status: 'pending',
  }));
}

function buildTaskReport(goal: string, steps: GoalPlanStep[], stopped: boolean): string {
  const done = steps.filter((s) => s.status === 'done').length;
  const failed = steps.filter((s) => s.status === 'failed').length;
  const skipped = steps.filter((s) => s.status === 'skipped').length;
  const heading = stopped
    ? `Task Report (Stopped) — ${done}/${steps.length} done`
    : `Task Report — ${done}/${steps.length} done${failed ? `, ${failed} failed` : ''}${skipped ? `, ${skipped} skipped` : ''}`;
  const lines = [heading, `Goal: ${goal}`];
  for (const s of steps) {
    const badge = s.status.toUpperCase();
    lines.push(`${s.index}. [${badge}] ${s.title}${s.output ? ` — ${s.output}` : ''}`);
  }
  return lines.join('\n');
}

export async function executeGoalPlan(
  goal: string,
  deps: ExecuteGoalPlanDeps = {},
): Promise<{ ok: boolean; report: string; state: TaskEngineState }> {
  const cleanGoal = goal.trim();
  abortRequested = false;
  const startedAt = Date.now();

  taskState = {
    running: true,
    goal: cleanGoal,
    phase: 'planning',
    currentStepIndex: 0,
    totalSteps: 0,
    steps: [],
    report: '',
    startedAt,
    finishedAt: 0,
    summaryCounts: { done: 0, failed: 0, skipped: 0 },
  };
  emitTaskState(deps.onUpdate);

  const steps = planGoalSteps(cleanGoal);
  taskState = {
    ...taskState,
    phase: 'executing',
    totalSteps: steps.length,
    steps,
  };
  emitTaskState(deps.onUpdate);

  const prevOutputs: string[] = [];
  let lastBatchJobId = '';
  let stopped = false;

  for (let i = 0; i < steps.length; i++) {
    if (abortRequested) {
      stopped = true;
      for (let j = i; j < steps.length; j++) {
        steps[j].status = 'skipped';
        steps[j].output = 'Stopped by user.';
      }
      break;
    }

    const step = steps[i];
    step.status = 'running';
    step.startedAt = Date.now();
    taskState = {
      ...taskState,
      currentStepIndex: i + 1,
      steps,
    };
    emitTaskState(deps.onUpdate);

    const ctx: GoalActionContext = {
      goal: cleanGoal,
      prevOutputs,
      passcode: deps.passcode,
      relayUrl: deps.relayUrl,
      lastBatchJobId,
      setLastBatchJobId: (jid) => {
        lastBatchJobId = jid;
      },
    };

    try {
      const res = deps.runStep ? await deps.runStep(step, ctx) : await runGoalAction(step, ctx);
      step.status = res.ok ? 'done' : 'failed';
      step.output = res.text;
      step.finishedAt = Date.now();
      if (res.text) prevOutputs.push(res.text);
      if ('halt' in res && res.halt) {
        for (let j = i + 1; j < steps.length; j++) {
          steps[j].status = 'skipped';
          steps[j].output = 'Halted after previous step.';
        }
        break;
      }
    } catch (e) {
      step.status = 'failed';
      step.output = e instanceof Error ? e.message : String(e);
      step.finishedAt = Date.now();
    }

    taskState = {
      ...taskState,
      steps,
      summaryCounts: {
        done: steps.filter((s) => s.status === 'done').length,
        failed: steps.filter((s) => s.status === 'failed').length,
        skipped: steps.filter((s) => s.status === 'skipped').length,
      },
    };
    emitTaskState(deps.onUpdate);
  }

  taskState = { ...taskState, phase: 'verifying' };
  emitTaskState(deps.onUpdate);

  const report = buildTaskReport(cleanGoal, steps, stopped);
  const done = steps.filter((s) => s.status === 'done').length;
  const failed = steps.filter((s) => s.status === 'failed').length;
  const skipped = steps.filter((s) => s.status === 'skipped').length;

  try {
    brainEngine.rememberFact(report.slice(0, 480));
  } catch {
    /* ignore storage errors in tests */
  }

  const finalPhase: TaskEnginePhase = stopped ? 'stopped' : done === 0 && failed > 0 ? 'failed' : 'done';
  taskState = {
    ...taskState,
    running: false,
    phase: finalPhase,
    currentStepIndex: 0,
    steps,
    report,
    finishedAt: Date.now(),
    summaryCounts: { done, failed, skipped },
  };
  emitTaskState(deps.onUpdate);

  return {
    ok: !stopped && done > 0 && failed === 0,
    report,
    state: getTaskEngineState(),
  };
}

export const brainEngine = {
  id: 'brain' as const,
  name: 'AI Brain Engine',
  getStatus(): BrainEngineSnapshot {
    const p = loadExtendedPrefs();
    return {
      mode: p.brainMode,
      online: p.brainMode === 'cloud',
      localModel: p.localModel,
      preferOpenRouter: p.preferOpenRouter,
      openRouterModel: p.openRouterModel || 'openrouter/free',
      specializedAgentCount: SPECIALIZED_AGENTS.length,
    };
  },
  setMode(mode: BrainMode): BrainMode {
    const saved = saveExtendedPrefs({ brainMode: mode });
    return saved.brainMode;
  },
  toggleMode(): BrainMode {
    const cur = loadExtendedPrefs().brainMode;
    return this.setMode(cur === 'privacy' ? 'cloud' : 'privacy');
  },
  getSpecializedAgents(): SpecializedAgentDef[] {
    return SPECIALIZED_AGENTS;
  },
  rememberFact(body: string): ReturnType<typeof remember> {
    return remember({ kind: 'rule', title: body.trim().slice(0, 90), body: body.trim() });
  },
  recallFacts(query: string): ReturnType<typeof recall> {
    return recall(query);
  },
  isMultiStepGoal,
  planGoalSteps,
  executeGoalPlan,
  getTaskEngineState,
  subscribeTaskEngine,
  stopTaskEngine,
  clearTaskEngineReport,
};

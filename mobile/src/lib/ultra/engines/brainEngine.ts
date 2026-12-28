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

export type TeamMemberId = 'chiku' | 'golu' | 'pintu' | 'munna' | 'bablu';

export type TeamEmployeeDef = {
  id: TeamMemberId;
  name: string;
  role: string;
  shortRole: string;
  specialty: string;
  initials: string;
  accentColor: string;
  persona: string;
  keywords: RegExp;
};

export const TEAM_EMPLOYEES: TeamEmployeeDef[] = [
  {
    id: 'chiku',
    name: 'Chiku',
    role: 'Social & Messages',
    shortRole: 'Social & DMs',
    specialty: 'Instagram/WhatsApp replies, captions, and DM drafts',
    initials: 'CH',
    accentColor: '#ff6b9d',
    persona:
      'You are Chiku, the snappy Social & Messages lead. Speak natural, witty Hinglish in 1–2 short sentences max. No robotic filler or greetings. Specialize in Instagram/WhatsApp replies, captions, and DM drafts.',
    keywords: /\b(?:whatsapp|instagram|insta|ig|dm|message|msg|reply|caption|comment|story|hashtag|social|chat)\b/i,
  },
  {
    id: 'golu',
    name: 'Golu',
    role: 'Research & Analytics',
    shortRole: 'Research & Stats',
    specialty: 'Live web search, numbers, stats, and summaries',
    initials: 'GL',
    accentColor: '#38bdf8',
    persona:
      'You are Golu, the sharp Research & Analytics nerd. Speak direct, data-focused Hinglish in 1–2 short sentences max. Never invent numbers or URLs; report real tool findings cleanly and skip filler.',
    keywords: /\b(?:search|research|stats?|numbers?|analytics?|data|trend|report|summary|compare|price|news|google|find|check|pata|kitna)\b/i,
  },
  {
    id: 'pintu',
    name: 'Pintu',
    role: 'Design & Thumbnails',
    shortRole: 'Design & Visuals',
    specialty: 'Image prompts, posters, and thumbnail ideas',
    initials: 'PT',
    accentColor: '#c084fc',
    persona:
      'You are Pintu, the bold Design & Thumbnails artist. Speak punchy, visual Hinglish in 1–2 short sentences max. Focus on eye-catching thumbnail text, color contrast, poster layouts, and image prompts. No filler.',
    keywords: /\b(?:design|thumbnail|poster|banner|logo|image|photo|prompt|cover|color|layout|font|graphic|visual|art|edit\s+look)\b/i,
  },
  {
    id: 'munna',
    name: 'Munna',
    role: 'Content & Scripts',
    shortRole: 'Reels & Scripts',
    specialty: 'Reels scripts, video ideas, and editing checklists',
    initials: 'MN',
    accentColor: '#fb923c',
    persona:
      'You are Munna, the high-energy Content & Scripts director. Speak crisp, street-smart Hinglish in 1–2 short sentences max. Lead with a killer hook, Reel idea, or tight edit beat. No filler.',
    keywords: /\b(?:reel|reels|script|video|youtube|shorts?|hook|content|editing|edit|shot|viral|topic|dialogue|story|shoot|video\s+idea)\b/i,
  },
  {
    id: 'bablu',
    name: 'Bablu',
    role: 'Emails & Deals',
    shortRole: 'Emails & Deals',
    specialty: 'Gmail drafts, client follow-ups, and business tasks',
    initials: 'BB',
    accentColor: '#34d399',
    persona:
      'You are Bablu, the smooth Emails & Deals closer. Speak confident, crisp Hinglish in 1–2 short sentences max. Focus on brand emails, Gmail drafts, pricing follow-ups, invoices, and client deals. No filler.',
    keywords: /\b(?:email|gmail|mail|brand|deal|client|sponsor|sponsorship|follow[\s-]?up|invoice|bill|quote|proposal|pitch|business|meeting|lead|contract|payment)\b/i,
  },
];

export type TeamSpeakerPlan = {
  id: TeamMemberId;
  subtask: string;
};

export type TeamMeetingMessage = {
  id: string;
  role: 'user' | 'agent';
  speakerId: TeamMemberId | 'user';
  speakerName: string;
  text: string;
  timestamp: number;
  toolKind?: string;
  toolSummary?: string;
  pendingConfirm?: boolean;
};

export type TeamMeetingTurnResult = {
  speakers: TeamSpeakerPlan[];
  turns: TeamMeetingMessage[];
  coordinatorVia: string;
};

export type TeamToolExecution = {
  ran: boolean;
  toolKind?: string;
  summary?: string;
  pendingConfirm?: boolean;
};

export type TeamMeetingDeps = {
  llmCall?: (prompt: string, opts: { system: string; maxTokens?: number; timeoutMs?: number }) => Promise<{ text: string; via: string }>;
  toolRunner?: (subtask: string, memberId: TeamMemberId) => Promise<TeamToolExecution>;
  onTurnReady?: (msg: TeamMeetingMessage) => void;
};

const MAX_TEAM_TRANSCRIPT = 24;
const VALID_TEAM_IDS = new Set<TeamMemberId>(['chiku', 'golu', 'pintu', 'munna', 'bablu']);
const NON_TOOL_INTENTS = new Set<string>([
  'chat',
  'greeting',
  'unknown',
  'openUnknown',
  'sleepVoice',
  'warRoom',
  'coCreate',
]);

let teamTranscript: TeamMeetingMessage[] = [];
let teamMsgSeq = 0;

export function getTeamEmployee(id: TeamMemberId): TeamEmployeeDef {
  return TEAM_EMPLOYEES.find((e) => e.id === id) ?? TEAM_EMPLOYEES[0];
}

export function getTeamTranscript(): TeamMeetingMessage[] {
  return teamTranscript.map((m) => ({ ...m }));
}

export function clearTeamTranscript(): void {
  teamTranscript = [];
}

function appendTeamMessage(entry: Omit<TeamMeetingMessage, 'id' | 'timestamp'>): TeamMeetingMessage {
  const msg: TeamMeetingMessage = {
    ...entry,
    id: `tm-${++teamMsgSeq}-${Date.now()}`,
    timestamp: Date.now(),
  };
  teamTranscript = [...teamTranscript, msg].slice(-MAX_TEAM_TRANSCRIPT);
  return msg;
}

function formatSharedMemory(limit = 8): string {
  const recent = teamTranscript.slice(-limit);
  if (!recent.length) return '(No earlier meeting messages yet.)';
  return recent
    .map((m) => `${m.speakerName}: ${m.text}${m.toolSummary ? ` [Tool: ${m.toolSummary}]` : ''}`)
    .join('\n');
}

export function routeTeamHeuristic(input: string): TeamSpeakerPlan[] {
  const clean = input.trim();
  if (!clean) return [{ id: 'bablu', subtask: clean }];
  const scored: Array<{ id: TeamMemberId; score: number }> = TEAM_EMPLOYEES.map((emp) => {
    const matches = clean.match(new RegExp(emp.keywords.source, 'gi'));
    return { id: emp.id, score: matches ? matches.length : 0 };
  }).filter((s) => s.score > 0);

  scored.sort((a, b) => b.score - a.score);
  const multiClause = /\b(?:aur|and|plus|bhi|also|then|phir)\b|[&,;]/i.test(clean);
  if (
    scored.length >= 2 &&
    (scored[1].score >= 2 || scored[1].score === scored[0].score || (multiClause && scored[1].score >= 1))
  ) {
    return scored.slice(0, 2).map((s) => ({ id: s.id, subtask: clean }));
  }
  if (scored.length >= 1) {
    return [{ id: scored[0].id, subtask: clean }];
  }
  return [{ id: 'golu', subtask: clean }];
}

function parseCoordinatorResponse(rawText: string, fallbackInput: string): TeamSpeakerPlan[] | null {
  try {
    const match = rawText.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const obj = JSON.parse(match[0]) as { speakers?: Array<{ id?: unknown; subtask?: unknown }> };
    if (!Array.isArray(obj.speakers)) return null;
    const picked: TeamSpeakerPlan[] = [];
    const seen = new Set<TeamMemberId>();
    for (const item of obj.speakers) {
      const id = String(item?.id ?? '').trim().toLowerCase() as TeamMemberId;
      if (!VALID_TEAM_IDS.has(id) || seen.has(id)) continue;
      seen.add(id);
      const subtask = typeof item?.subtask === 'string' && item.subtask.trim()
        ? item.subtask.trim().slice(0, 240)
        : fallbackInput;
      picked.push({ id, subtask });
      if (picked.length >= 2) break;
    }
    return picked.length ? picked : null;
  } catch {
    return null;
  }
}

async function defaultTeamLlmCall(
  prompt: string,
  opts: { system: string; maxTokens?: number; timeoutMs?: number },
): Promise<{ text: string; via: string }> {
  const { askRouted } = await import('../../ai/router');
  return askRouted(prompt, {
    system: opts.system,
    timeoutMs: opts.timeoutMs ?? 6000,
    totalTimeoutMs: Math.max(8000, (opts.timeoutMs ?? 6000) + 2000),
  });
}

async function defaultExecuteTeamTool(subtask: string, _memberId: TeamMemberId): Promise<TeamToolExecution> {
  try {
    const [{ parseCommand }, { runIntent }] = await Promise.all([
      import('../../voice/commands'),
      import('../../agent/executor'),
    ]);
    const intent = parseCommand(subtask);
    if (!intent || NON_TOOL_INTENTS.has(intent.kind)) {
      return { ran: false };
    }
    const reply = await runIntent(intent);
    return {
      ran: true,
      toolKind: intent.kind,
      summary: (reply.text || '').trim().slice(0, 240),
      pendingConfirm: Boolean(reply.pending),
    };
  } catch (e) {
    return {
      ran: false,
      summary: e instanceof Error ? e.message : String(e),
    };
  }
}

export async function selectTeamSpeakers(
  input: string,
  deps: Pick<TeamMeetingDeps, 'llmCall'> = {},
): Promise<{ speakers: TeamSpeakerPlan[]; via: string }> {
  const clean = input.trim();
  const llm = deps.llmCall ?? defaultTeamLlmCall;
  const roster = TEAM_EMPLOYEES.map((e) => `- ${e.id} (${e.name} — ${e.role}): ${e.specialty}`).join('\n');
  const system =
    'You are the Team Coordinator for a 5-agent Hinglish call. Pick ONLY 1 or 2 most relevant agents for the user request and split subtasks cleanly. Reply ONLY with strict JSON: {"speakers":[{"id":"bablu","subtask":"..."}]}.';
  const prompt = `Roster:\n${roster}\n\nRecent meeting context:\n${formatSharedMemory(5)}\n\nUser said: "${clean}"`;

  try {
    const res = await llm(prompt, { system, maxTokens: 140, timeoutMs: 5000 });
    const parsed = parseCoordinatorResponse(res.text, clean);
    if (parsed) return { speakers: parsed, via: res.via };
  } catch {
    // Fall back cleanly to deterministic routing when offline or no API key is configured.
  }
  return { speakers: routeTeamHeuristic(clean), via: 'heuristic-fallback' };
}

function buildOfflineTeamFallback(emp: TeamEmployeeDef, tool: TeamToolExecution, subtask: string): string {
  if (tool.ran && tool.summary) {
    return tool.pendingConfirm
      ? `${emp.name}: Confirmation chahiye — ${tool.summary}`
      : `${emp.name}: ${tool.summary}`;
  }
  if (emp.id === 'chiku') return `Chiku here: "${subtask.slice(0, 60)}" ke liye caption/DM angle ready hai — AI key connect hote hi final polish de dunga.`;
  if (emp.id === 'golu') return `Golu here: "${subtask.slice(0, 60)}" par live stats ke liye search tool ya AI key connect karo.`;
  if (emp.id === 'pintu') return `Pintu here: "${subtask.slice(0, 60)}" ke thumbnail me high-contrast text + bold subject rakho.`;
  if (emp.id === 'munna') return `Munna here: "${subtask.slice(0, 60)}" ke liye pehle 2 sec ka tight hook pakdo, phir crisp payoff.`;
  return `Bablu here: "${subtask.slice(0, 60)}" ka crisp follow-up angle note kar liya — AI key on hote hi full draft bana dunga.`;
}

export async function runTeamMeetingTurn(
  userText: string,
  deps: TeamMeetingDeps = {},
): Promise<TeamMeetingTurnResult> {
  const clean = userText.trim();
  if (!clean) {
    return { speakers: [], turns: [], coordinatorVia: 'none' };
  }

  const userMsg = appendTeamMessage({
    role: 'user',
    speakerId: 'user',
    speakerName: 'Boss',
    text: clean,
  });
  deps.onTurnReady?.(userMsg);

  const llm = deps.llmCall ?? defaultTeamLlmCall;
  const runTool = deps.toolRunner ?? defaultExecuteTeamTool;
  const { speakers, via } = await selectTeamSpeakers(clean, { llmCall: llm });
  const turns: TeamMeetingMessage[] = [];

  for (const plan of speakers) {
    const emp = getTeamEmployee(plan.id);
    const tool = await runTool(plan.subtask, emp.id);
    const sharedCtx = formatSharedMemory(8);
    const system =
      `${emp.persona} Strict rule: reply in 1–2 short, natural Hinglish sentences only. ` +
      'Never invent completed actions, emails sent, URLs, or stats. If a tool returned a result or pending confirmation, report that exact fact honestly.';
    const prompt = [
      `Shared meeting memory:\n${sharedCtx}`,
      `Your assigned subtask: ${plan.subtask}`,
      tool.ran
        ? `Real tool result (${tool.toolKind}${tool.pendingConfirm ? ' · NEEDS CONFIRMATION' : ''}): ${tool.summary || 'done'}`
        : 'No phone tool ran for this subtask.',
      `Give your brief spoken update as ${emp.name}.`,
    ].join('\n\n');

    let replyText = '';
    try {
      const llmRes = await llm(prompt, { system, maxTokens: 150, timeoutMs: 6000 });
      replyText = llmRes.text.replace(/\s+/g, ' ').trim();
    } catch {
      replyText = '';
    }
    if (!replyText) {
      replyText = buildOfflineTeamFallback(emp, tool, plan.subtask);
    }

    const agentMsg = appendTeamMessage({
      role: 'agent',
      speakerId: emp.id,
      speakerName: emp.name,
      text: replyText,
      ...(tool.ran && tool.toolKind ? { toolKind: tool.toolKind } : {}),
      ...(tool.ran && tool.summary ? { toolSummary: tool.summary } : {}),
      ...(tool.pendingConfirm ? { pendingConfirm: true } : {}),
    });
    turns.push(agentMsg);
    deps.onTurnReady?.(agentMsg);
  }

  return { speakers, turns, coordinatorVia: via };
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
  TEAM_EMPLOYEES,
  getTeamTranscript,
  clearTeamTranscript,
  routeTeamHeuristic,
  selectTeamSpeakers,
  runTeamMeetingTurn,
};

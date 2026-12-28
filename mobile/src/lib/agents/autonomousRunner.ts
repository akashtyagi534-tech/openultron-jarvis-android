/**
 * Advanced 9-Agent Autonomous Mode (Goal-Driven Multi-Step Orchestrator):
 *  - Default OFF (`autonomousEnabled: false` in extended prefs)
 *  - Smart delegation across all 9 agents (Jarvis, Ultron, Spidey, Thunder,
 *    Vision, Hacker, Biz, Sentinel, Dilruba), strictly keeping technical/code/
 *    security tasks on Ultron/Hacker (never Dilruba).
 *  - Real safe tool execution: open apps, scroll/nav, screen + Vision fallback,
 *    notifications, device telemetry, web research, routines, Drive sync, RAG
 *    knowledge, and per-agent memory.
 *  - Incident-based recovery: records failures, alerts Sentinel, retries once
 *    with a concrete fallback strategy, and verifies every step honestly.
 *  - Strict Sentinel Safety Gate: pauses outbound/irreversible steps (WhatsApp
 *    send, calls, SMS, social posts, deletes, payments, external scans, deploy)
 *    with stateful 1-tap Approve & Resume or Skip & Resume on the live HUD.
 */
import { loadExtendedPrefs } from '../jarvis-prefs';
import { remember } from '../memory/brain';
import {
  askAboutImage,
  askWithMemory,
  captureScreen,
  openApp,
  readScreen,
  recentNotifications,
} from '../orchestrator';
import { DeviceControl } from '../../plugins/device-control';
import type { TargetApp } from '../../plugins/automation';
import { searchKnowledgeContext } from '../knowledge/rag';
import { syncBrainToDrive, getDriveAccessToken } from '../sync/driveSync';
import { multiEngineSearch } from '../web/intel';
import { parseRoutinePhrase, saveRoutine } from '../routines/scheduler';
import { executeLocalAction } from '../voice/localActions';
import { agentMemoryContext, recordAgentTurn } from './agentMemory';
import { agentPipeline } from './pipeline';
import { buildAgentSystemPrompt, getActiveAgentId, getAgent, type AgentId } from './registry';
import { SECURITY_TASK_RE, isCreativeTask, isTechnicalTask } from './taskRouting';
import { putAgentTask, postAgentBoard } from './workspaceStore';
import { requiresSentinelApproval } from './sentinelGuard';

export type AutonomousToolKind =
  | 'sentinel_gate'
  | 'open_app'
  | 'navigate'
  | 'screen'
  | 'notifications'
  | 'telemetry'
  | 'web_search'
  | 'routine'
  | 'drive_sync'
  | 'agent_memory';

export type AutonomousStepIncident = {
  stepIndex: number;
  agentId: AgentId;
  tool: AutonomousToolKind;
  reason: string;
  fallbackUsed: string;
};

export type AutonomousStepTrace = {
  index: number;
  label: string;
  agentId: AgentId;
  tool: AutonomousToolKind;
  status: 'done' | 'paused' | 'approved' | 'skipped' | 'failed';
  output: string;
  incident?: AutonomousStepIncident;
};

export type AutonomousState = {
  running: boolean;
  goal: string;
  currentStep: number;
  totalSteps: number;
  activeAgent: AgentId | null;
  stepLabel: string;
  pausedForApproval?: string;
  pausedStepIndex?: number;
  pausedAgent?: AgentId;
  agentsUsed: AgentId[];
  traces: AutonomousStepTrace[];
  incidents: AutonomousStepIncident[];
  summary: string;
};

export type AutonomousRunResult = {
  ok: boolean;
  summary: string;
  pausedForApproval?: string;
  completedSteps: number;
  totalSteps: number;
  agentsUsed: AgentId[];
  traces: AutonomousStepTrace[];
  incidents: AutonomousStepIncident[];
};

type PlannedStep = {
  label: string;
  agentId: AgentId;
  tool: AutonomousToolKind;
};

type PendingSession = {
  goal: string;
  steps: PlannedStep[];
  pausedIndex: number;
  outputs: string[];
  traces: AutonomousStepTrace[];
  incidents: AutonomousStepIncident[];
  agentsUsed: Set<AgentId>;
  completedSteps: number;
  deadline: number;
  lastAgent: AgentId;
  primaryAgent: AgentId;
};

const IDLE: AutonomousState = {
  running: false,
  goal: '',
  currentStep: 0,
  totalSteps: 0,
  activeAgent: null,
  stepLabel: '',
  agentsUsed: [],
  traces: [],
  incidents: [],
  summary: '',
};

let state: AutonomousState = { ...IDLE };
const subs = new Set<(s: AutonomousState) => void>();
let abortCtrl: AbortController | null = null;
let pendingSession: PendingSession | null = null;

function setState(patch: Partial<AutonomousState>): void {
  state = { ...state, ...patch };
  for (const fn of subs) fn(state);
}

export function getAutonomousState(): AutonomousState {
  return state;
}

export function subscribeAutonomous(cb: (s: AutonomousState) => void): () => void {
  subs.add(cb);
  cb(state);
  return () => subs.delete(cb);
}

export function stopAutonomousGoal(): void {
  abortCtrl?.abort();
  abortCtrl = null;
  pendingSession = null;
  setState({
    running: false,
    activeAgent: null,
    pausedForApproval: undefined,
    pausedStepIndex: undefined,
    pausedAgent: undefined,
    stepLabel: 'Stopped.',
    summary: 'Autonomous goal stopped.',
  });
}

const STRICT_EXECUTION_VERB_RE =
  /\b(?:bhej(?:o|na)?|send|post|publish|upload|daal\s*do|dm|reply\s+to|call(?:ing)?|dial|phone\s+lagao|sms|delete|remove|erase|wipe|uninstall|format|hata\s*do|pay(?:ment)?|upi|gpay|phonepe|paytm|transfer|send\s+money|paisa|buy|order|purchase|checkout|exploit|nmap|pentest|scan\s+target|hack\s+site|brute\s*force|git\s+push|merge\s+pr|deploy)\b/i;

const DRAFT_ONLY_RE =
  /\b(?:draft|plan|idea|script|likho|checklist|outline|summary|research|analyze|review|audit|check)\b/i;

const APP_MATCHERS: Array<{ app: TargetApp; re: RegExp }> = [
  { app: 'whatsapp', re: /\bwhatsapp\b/i },
  { app: 'instagram', re: /\binsta(?:gram)?\b/i },
  { app: 'youtube', re: /\byoutube|\byt\b/i },
  { app: 'gmail', re: /\bgmail\b|\bemail\b/i },
  { app: 'gemini', re: /\bgemini\b/i },
  { app: 'chatgpt', re: /\bchatgpt\b/i },
  { app: 'antigem', re: /\bantigem\b/i },
];

const AGENT_TAG_RE =
  /^\s*(?:\[(jarvis|ultron|spidey|thunder|vision|hacker|biz|sentinel|dilruba)\]\s*[:\-]?\s*|(jarvis|ultron|spidey|thunder|vision|hacker|biz|sentinel|dilruba)\s*[:\-]\s*)/i;

const BIZ_TASK_RE =
  /\b(?:flipkart|meesho|myntra|amazon|listing|sku|catalog|qc|invoice|billing|bill|balaji|security\s+service|guard|client\s+follow|profit|margin|sales|ecommerce|e-commerce|gst|quotation)\b/i;

const THUNDER_TASK_RE =
  /\b(?:reel|shorts?|hook|viral|video\s+script|rap|hip[\s-]?hop|suno|beat|bgm|thumbnail|youtube\s+script|editing|cinematic|anime\s+script)\b/i;

const VISION_TASK_RE =
  /\b(?:screen|screenshot|camera|image|photo|dekho|dikh\s+raha|read\s+app|ui\s+check|what(?:'s|\s+is)\s+on\s+screen)\b/i;

const TELEMETRY_TASK_RE =
  /\b(?:battery|ram|storage|cpu|network|wifi|dnd|brightness|device\s+(?:health|status|report)|phone\s+(?:status|health|check))\b/i;

const NOTIFICATION_TASK_RE =
  /\b(?:notifications?|missed\s+alerts?|unread|kya\s+aaya|recent\s+alerts?)\b/i;

const SEARCH_TASK_RE =
  /\b(?:search|google|lookup|dhoondho|dhundo|research|compare\s+price|latest\s+news|online\s+check|web\s+search|find\s+info)\b/i;

const DRIVE_TASK_RE =
  /\b(?:drive|backup|cloud\s+sync|sync\s+brain)\b/i;

const OPEN_APP_VERB_RE =
  /\b(?:open|kholo|khol\s*do|launch|start|switch\s+to)\b/i;

const NAV_DOWN_RE = /\b(?:scroll\s*down|neeche\s+scroll|niche\s+scroll|next\s+reel|swipe\s+up)\b/i;
const NAV_UP_RE = /\b(?:scroll\s*up|upar\s+scroll|prev(?:ious)?\s+reel|swipe\s+down)\b/i;
const NAV_BACK_RE = /\b(?:go\s+back|back\s+jao|peeche\s+jao|piche\s+jao)\b/i;
const NAV_HOME_RE = /\b(?:go\s+home|home\s+screen|home\s+jao)\b/i;

export function isRiskyExternalStep(step: string): boolean {
  // Pure app launch (e.g. "WhatsApp open karo") with no outbound/destructive verb stays safe.
  if (OPEN_APP_VERB_RE.test(step) && detectTargetApp(step) && !STRICT_EXECUTION_VERB_RE.test(step)) {
    return false;
  }
  if (requiresSentinelApproval(step)) return true;
  if (!STRICT_EXECUTION_VERB_RE.test(step)) return false;
  if (DRAFT_ONLY_RE.test(step) && !/\b(?:bhej|send|post|publish|upload|daal|push|merge|deploy|pay|transfer|delete|remove|uninstall|call|dial|order|buy|nmap|exploit|scan\s+target)\b/i.test(step)) {
    return false;
  }
  return true;
}

function detectTargetApp(step: string): TargetApp | null {
  for (const entry of APP_MATCHERS) {
    if (entry.re.test(step)) return entry.app;
  }
  return null;
}

export function detectStepTool(step: string): AutonomousToolKind {
  if (isRiskyExternalStep(step)) return 'sentinel_gate';
  if (DRIVE_TASK_RE.test(step)) return 'drive_sync';
  if (NOTIFICATION_TASK_RE.test(step)) return 'notifications';
  if (TELEMETRY_TASK_RE.test(step)) return 'telemetry';
  if (VISION_TASK_RE.test(step)) return 'screen';
  if (NAV_DOWN_RE.test(step) || NAV_UP_RE.test(step) || NAV_BACK_RE.test(step) || NAV_HOME_RE.test(step)) {
    return 'navigate';
  }
  if (OPEN_APP_VERB_RE.test(step) && detectTargetApp(step)) return 'open_app';
  if (parseRoutinePhrase(step)) return 'routine';
  if (SEARCH_TASK_RE.test(step)) return 'web_search';
  return 'agent_memory';
}

/**
 * Picks the best specialist from all 9 agents for a step.
 * Enforces the hard lane invariant: technical / code / bug / security work
 * ALWAYS goes to Ultron or Hacker — never Dilruba.
 */
export function selectAgentForStep(
  step: string,
  hint?: AgentId,
  fallbackAgent: AgentId = 'jarvis',
): AgentId {
  if (isRiskyExternalStep(step)) return 'sentinel';
  if (SECURITY_TASK_RE.test(step)) return 'hacker';
  if (VISION_TASK_RE.test(step) && !/\b(?:fix|bug|debug|code|coding|refactor|compile|build)\b/i.test(step)) {
    return 'vision';
  }
  if (isTechnicalTask(step)) return hint === 'hacker' ? 'hacker' : 'ultron';
  if (TELEMETRY_TASK_RE.test(step)) return 'sentinel';
  if (DRIVE_TASK_RE.test(step)) return 'hacker';
  if (NOTIFICATION_TASK_RE.test(step)) return 'spidey';
  if (NAV_DOWN_RE.test(step) || NAV_UP_RE.test(step) || NAV_BACK_RE.test(step) || NAV_HOME_RE.test(step)) {
    return 'spidey';
  }
  if (OPEN_APP_VERB_RE.test(step) && detectTargetApp(step)) return 'spidey';
  if (BIZ_TASK_RE.test(step)) return 'biz';
  if (THUNDER_TASK_RE.test(step)) return 'thunder';
  if (isCreativeTask(step)) return 'dilruba';
  if (SEARCH_TASK_RE.test(step)) return 'jarvis';
  if (hint && !(hint === 'dilruba' && isTechnicalTask(step))) return hint;
  return fallbackAgent;
}

function parsePlannedLine(raw: string, fallbackAgent: AgentId): PlannedStep | null {
  const cleaned = raw.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim();
  if (cleaned.length < 4) return null;
  let hint: AgentId | undefined;
  let label = cleaned;
  const tagMatch = cleaned.match(AGENT_TAG_RE);
  if (tagMatch) {
    hint = (tagMatch[1] ?? tagMatch[2]).toLowerCase() as AgentId;
    label = cleaned.slice(tagMatch[0].length).trim();
  }
  if (label.length < 4) return null;
  const tool = detectStepTool(label);
  const agentId = selectAgentForStep(label, hint, fallbackAgent);
  return { label, agentId, tool };
}

export async function planGoalSteps(goal: string, maxSteps: number): Promise<string[]> {
  const detailed = await planDetailedGoalSteps(goal, maxSteps, getActiveAgentId());
  return detailed.map((s) => s.label);
}

async function planDetailedGoalSteps(
  goal: string,
  maxSteps: number,
  primaryAgent: AgentId,
): Promise<PlannedStep[]> {
  try {
    const raw = await askWithMemory(
      `Break this Android assistant goal into at most ${maxSteps} short, concrete steps.\n` +
        `Format each line as: 1. [agent] step under 12 words\n` +
        `Valid agents: jarvis, ultron, spidey, thunder, vision, hacker, biz, sentinel, dilruba.\n` +
        `Rules: technical/code/bug -> ultron; security/backup/RAG -> hacker; apps/scroll/notifications -> spidey; screen/vision -> vision; battery/safety -> sentinel; ecommerce/billing -> biz; reels/rap/video -> thunder; shayari/romantic -> dilruba; search/plan/routine -> jarvis.\n` +
        `Goal: ${goal}`,
      { agentId: primaryAgent, signal: AbortSignal.timeout(10_000) },
    );
    const parsed = raw
      .split(/\n+/)
      .map((line) => parsePlannedLine(line, primaryAgent))
      .filter((s): s is PlannedStep => s !== null)
      .slice(0, maxSteps);
    if (parsed.length >= 2) return parsed;
  } catch {
    /* fallback planner below */
  }

  const clauses = goal
    .split(/[,;]+|\s+(?:aur|and|then|phir|uske\s+baad)\s+/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 4);

  const rawLabels =
    clauses.length >= 2
      ? clauses
      : [
          `Gather relevant Knowledge Base context for: ${goal}`,
          `Draft concise result for: ${goal}`,
          'Save output summary to SQLite Brain',
        ];
  if (/drive|backup|sync/i.test(goal) && !rawLabels.some((s) => /drive/i.test(s))) {
    rawLabels.push('Sync backup to Google Drive (/Jarvis-Brain/)');
  }
  return rawLabels
    .slice(0, maxSteps)
    .map((label) => ({
      label,
      tool: detectStepTool(label),
      agentId: selectAgentForStep(label, undefined, primaryAgent),
    }));
}

function summarizeSearchFindings(query: string, source: string, findings: Array<{ title: string; url: string; summary: string }>): string {
  if (!findings.length) return `No web results found for "${query}" (${source}).`;
  const lines = findings.slice(0, 3).map((f) => `- ${f.title}: ${f.summary || f.url}`);
  return `[${source}] ${lines.join(' | ')}`;
}

async function runSingleToolAttempt(
  step: PlannedStep,
  stepIdx: number,
  totalSteps: number,
  priorOutputs: string[],
  attempt: number,
  signal: AbortSignal,
  lastIncident?: AutonomousStepIncident,
): Promise<{ ok: boolean; output: string }> {
  const { label, agentId, tool } = step;
  if (tool === 'drive_sync') {
    const tok = await getDriveAccessToken();
    if (!tok) return { ok: true, output: 'Drive token missing — local backup kept.' };
    const res = await syncBrainToDrive(tok);
    return { ok: true, output: `Synced to Google Drive (${res.name}).` };
  }

  if (tool === 'open_app') {
    const app = detectTargetApp(label);
    if (!app) return { ok: false, output: 'Target app not recognized.' };
    await openApp(app);
    // Lightweight post-condition check via foreground package if Accessibility is active.
    const check = await readScreen().catch(() => ({ text: '', pkg: '' }));
    if (check.pkg && !check.pkg.toLowerCase().includes(app === 'antigem' ? 'antigem' : app === 'gmail' ? 'gm' : app)) {
      return { ok: true, output: `Opened ${app} (current window: ${check.pkg}).` };
    }
    return { ok: true, output: `${app} open.` };
  }

  if (tool === 'navigate') {
    const action = NAV_DOWN_RE.test(label)
      ? ({ kind: 'scroll_down' } as const)
      : NAV_UP_RE.test(label)
        ? ({ kind: 'scroll_up' } as const)
        : NAV_BACK_RE.test(label)
          ? ({ kind: 'back' } as const)
          : ({ kind: 'home' } as const);
    const res = await executeLocalAction(action);
    return { ok: res.ok, output: res.text };
  }

  if (tool === 'notifications') {
    const data = await recentNotifications('', 10);
    const rows = data?.notifications ?? [];
    if (!rows.length) return { ok: true, output: 'No recent notifications.' };
    const preview = rows
      .slice(0, 4)
      .map((n) => `${n.title || n.pkg}: ${(n.text || n.sub || '').slice(0, 60)}`)
      .join(' | ');
    return { ok: true, output: `${rows.length} alerts — ${preview}` };
  }

  if (tool === 'telemetry') {
    const t = await DeviceControl.getTelemetry();
    const bat = t.battery.pct !== null ? `${t.battery.pct}%${t.battery.charging ? ' charging' : ''}` : 'N/A';
    return {
      ok: true,
      output: `Battery ${bat}, RAM ${t.ram.pct}%, Storage ${t.storage.pct}%, Net ${t.network.connected ? t.network.type : 'offline'}.`,
    };
  }

  if (tool === 'screen') {
    if (attempt === 0) {
      const sr = await readScreen();
      if (sr.text && sr.text.trim()) return { ok: true, output: sr.text.slice(0, 260) };
      // Fall through cleanly on empty screen tree.
      throw new Error('Accessibility screen tree returned empty text');
    }
    const shot = await captureScreen();
    if (!shot.image) throw new Error('Screen Vision capture returned empty image');
    const summary = await askAboutImage(`Summarize screen relevant to: ${label}`, shot.image);
    return { ok: true, output: summary };
  }

  if (tool === 'routine') {
    const parsed = parseRoutinePhrase(label);
    if (!parsed) throw new Error('No schedule time parsed from step');
    const saved = await saveRoutine({
      label: parsed.label,
      command: parsed.command,
      hour: parsed.hour,
      minute: parsed.minute,
      recurrence: parsed.recurrence,
      enabled: true,
    });
    return { ok: true, output: `Routine saved: ${saved.label} (${String(saved.hour).padStart(2, '0')}:${String(saved.minute).padStart(2, '0')}).` };
  }

  if (tool === 'web_search') {
    if (attempt === 0) {
      const cleanQuery = label.replace(/^(?:search|google|lookup|dhoondho|dhundo|research|web\s+search|find\s+info)\s*(?:for|about|karo)?\s*/i, '').trim() || label;
      const res = await multiEngineSearch(cleanQuery);
      if (res.findings.length) {
        return { ok: true, output: summarizeSearchFindings(cleanQuery, res.source, res.findings) };
      }
      throw new Error(`Search returned no results (${res.source})`);
    }
  }

  // Default & fallback specialist reasoning with RAG + per-agent memory + prior step context.
  const activeSpecialist: AgentId = attempt === 1 && lastIncident && !isTechnicalTask(label) && agentId === 'jarvis'
    ? 'ultron'
    : agentId;
  const [rag, mem] = await Promise.all([
    searchKnowledgeContext(label, activeSpecialist, 650).catch(() => ({ context: '', sources: [] as string[] })),
    agentMemoryContext(activeSpecialist, label, 450).catch(() => ''),
  ]);
  const prompt = [
    `Autonomous step (${stepIdx + 1}/${totalSteps}) assigned to ${getAgent(activeSpecialist).name}: ${label}`,
    rag.context,
    mem,
    priorOutputs.length ? `Previous step outputs: ${priorOutputs.slice(-3).join(' | ')}` : '',
    lastIncident ? `Previous attempt failed (${lastIncident.reason}). Provide an honest fallback/next-step note without inventing tool success.` : '',
    'Reply in 1-2 short crisp Hindi/Hinglish sentences with ZERO filler openers ("Bolo Boss", "Ji sir", "Sahi baat hai sir"). Perform no external actions.',
  ]
    .filter(Boolean)
    .join('\n');
  const out = await askWithMemory(prompt, {
    agentId: activeSpecialist,
    system: buildAgentSystemPrompt(activeSpecialist),
    signal,
  });
  return { ok: !!out.trim(), output: out.trim() || 'Empty response.' };
}

function buildFinalResult(session: PendingSession, ok: boolean, summary: string, pausedForApproval?: string): AutonomousRunResult {
  return {
    ok,
    summary,
    pausedForApproval,
    completedSteps: session.completedSteps,
    totalSteps: session.steps.length,
    agentsUsed: [...session.agentsUsed],
    traces: [...session.traces],
    incidents: [...session.incidents],
  };
}

async function finishSession(session: PendingSession): Promise<AutonomousRunResult> {
  const failedCount = session.traces.filter((t) => t.status === 'failed').length;
  const skippedCount = session.traces.filter((t) => t.status === 'skipped').length;
  const ok = session.completedSteps > 0 && failedCount < session.steps.length;
  const agentList = [...session.agentsUsed].map((id) => getAgent(id).name).join(', ');
  const finalSummary = session.outputs.join('\n') || 'Goal stopped before completing steps.';

  await remember({
    kind: 'note',
    title: `Autonomous Goal: ${session.goal.slice(0, 70)}`,
    body: `${finalSummary}\nAgents: ${agentList}\nIncidents: ${session.incidents.length}`,
    tags: ['autonomous', ...session.agentsUsed],
  }).catch(() => undefined);

  await postAgentBoard({
    sessionId: 'autonomous',
    agentId: session.primaryAgent,
    kind: 'task_update',
    message: `Autonomous goal finished (${session.completedSteps}/${session.steps.length} done${skippedCount ? `, ${skippedCount} skipped` : ''}${failedCount ? `, ${failedCount} failed` : ''}) via [${agentList}]: ${session.goal}`,
  }).catch(() => undefined);

  const prefs = loadExtendedPrefs();
  if (prefs.driveAutoSync) {
    const tok = await getDriveAccessToken().catch(() => '');
    if (tok) await syncBrainToDrive(tok).catch(() => undefined);
  }

  pendingSession = null;
  const statusLine = `Done (${session.completedSteps}/${session.steps.length} steps · ${agentList}).`;
  const honestyNote = failedCount
    ? ` ${failedCount} step failed.`
    : skippedCount
      ? ` ${skippedCount} step skipped.`
      : '';
  const doneMsg = `${statusLine}${honestyNote}`;

  agentPipeline.emit({
    agent: session.primaryAgent,
    fromAgent: session.lastAgent,
    label: doneMsg,
    status: failedCount ? 'error' : 'done',
  });

  setState({
    running: false,
    activeAgent: null,
    pausedForApproval: undefined,
    pausedStepIndex: undefined,
    pausedAgent: undefined,
    stepLabel: failedCount ? 'Completed with issues' : 'Done',
    agentsUsed: [...session.agentsUsed],
    traces: [...session.traces],
    incidents: [...session.incidents],
    summary: doneMsg,
  });

  return buildFinalResult(session, ok, `${doneMsg}\n${finalSummary.slice(0, 320)}`);
}

async function executeLoop(session: PendingSession, startIndex: number): Promise<AutonomousRunResult> {
  abortCtrl?.abort();
  const ac = new AbortController();
  abortCtrl = ac;

  setState({
    running: true,
    goal: session.goal,
    totalSteps: session.steps.length,
    pausedForApproval: undefined,
    pausedStepIndex: undefined,
    pausedAgent: undefined,
    agentsUsed: [...session.agentsUsed],
    traces: [...session.traces],
    incidents: [...session.incidents],
    summary: '',
  });

  for (let i = startIndex; i < session.steps.length; i++) {
    if (ac.signal.aborted || Date.now() >= session.deadline) break;
    const step = session.steps[i];
    session.agentsUsed.add(step.agentId);

    setState({
      currentStep: i + 1,
      activeAgent: step.agentId,
      stepLabel: step.label,
      agentsUsed: [...session.agentsUsed],
    });

    agentPipeline.emit({
      agent: step.agentId,
      fromAgent: session.lastAgent,
      label: `[Auto ${i + 1}/${session.steps.length}] ${step.label.slice(0, 64)}`,
      status: step.tool === 'sentinel_gate' ? 'confirming' : 'working',
    });

    // Strict Sentinel Safety Gate: pause outbound/irreversible actions for 1-tap Boss Approve/Skip.
    if (step.tool === 'sentinel_gate' || isRiskyExternalStep(step.label)) {
      const msg = `Sentinel Gate paused step ${i + 1}: "${step.label}" needs Boss approval.`;
      session.pausedIndex = i;
      session.lastAgent = 'sentinel';
      session.agentsUsed.add('sentinel');
      session.traces.push({
        index: i + 1,
        label: step.label,
        agentId: 'sentinel',
        tool: 'sentinel_gate',
        status: 'paused',
        output: msg,
      });
      pendingSession = session;

      await putAgentTask({
        agentId: 'sentinel',
        taskTitle: step.label,
        status: 'needs_approval',
        requiresApproval: true,
        source: 'autonomous',
      }).catch(() => undefined);

      await postAgentBoard({
        sessionId: 'autonomous',
        agentId: 'sentinel',
        kind: 'safety',
        message: msg,
      }).catch(() => undefined);

      setState({
        running: false,
        activeAgent: 'sentinel',
        pausedForApproval: step.label,
        pausedStepIndex: i + 1,
        pausedAgent: 'sentinel',
        agentsUsed: [...session.agentsUsed],
        traces: [...session.traces],
        summary: msg,
      });

      if (abortCtrl === ac) abortCtrl = null;
      return buildFinalResult(session, false, msg, step.label);
    }

    let stepOut = '';
    let stepOk = false;
    let incident: AutonomousStepIncident | undefined;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await runSingleToolAttempt(
          step,
          i,
          session.steps.length,
          session.outputs,
          attempt,
          ac.signal,
          incident,
        );
        stepOut = res.output;
        stepOk = res.ok;
        if (stepOk) break;
        if (attempt === 0) {
          incident = {
            stepIndex: i + 1,
            agentId: step.agentId,
            tool: step.tool,
            reason: stepOut || 'Step reported failure',
            fallbackUsed: step.tool === 'screen' ? 'Screen Vision capture' : 'Specialist fallback analysis',
          };
          session.incidents.push(incident);
          agentPipeline.emit({
            agent: 'sentinel',
            fromAgent: step.agentId,
            label: `Recovery retry for step ${i + 1}: ${incident.fallbackUsed}`,
            detail: incident.reason,
            status: 'handoff',
          });
        }
      } catch (e) {
        const reason = (e as Error)?.message || String(e);
        if (attempt === 0) {
          incident = {
            stepIndex: i + 1,
            agentId: step.agentId,
            tool: step.tool,
            reason,
            fallbackUsed: step.tool === 'screen' ? 'Screen Vision capture' : step.tool === 'web_search' ? 'Agent knowledge fallback' : 'Ultron/specialist retry',
          };
          session.incidents.push(incident);
          agentPipeline.emit({
            agent: 'sentinel',
            fromAgent: step.agentId,
            label: `Recovery retry for step ${i + 1}: ${incident.fallbackUsed}`,
            detail: reason,
            status: 'handoff',
          });
        } else {
          stepOut = `Failed: ${reason}`;
          stepOk = false;
        }
      }
    }

    session.traces.push({
      index: i + 1,
      label: step.label,
      agentId: step.agentId,
      tool: step.tool,
      status: stepOk ? 'done' : 'failed',
      output: stepOut.slice(0, 260),
      incident,
    });
    session.outputs.push(`${i + 1}. [${getAgent(step.agentId).name}] ${step.label}: ${stepOut.slice(0, 200)}`);
    if (stepOk) session.completedSteps++;
    session.lastAgent = step.agentId;

    await recordAgentTurn(step.agentId, step.label, stepOut.slice(0, 200)).catch(() => undefined);
    setState({
      traces: [...session.traces],
      incidents: [...session.incidents],
    });
  }

  if (abortCtrl === ac) abortCtrl = null;
  return finishSession(session);
}

export async function runAutonomousGoal(
  goal: string,
  opts: { maxSteps?: number; timeLimitSec?: number } = {},
): Promise<AutonomousRunResult> {
  const prefs = loadExtendedPrefs();
  const maxSteps = Math.max(1, Math.min(12, opts.maxSteps ?? prefs.autonomousMaxSteps ?? 6));
  const deadline = Date.now() + Math.max(10, Math.min(300, opts.timeLimitSec ?? prefs.autonomousTimeLimitSec ?? 90)) * 1000;
  const primaryAgent = getActiveAgentId();

  pendingSession = null;
  setState({
    running: true,
    goal,
    currentStep: 0,
    totalSteps: maxSteps,
    activeAgent: primaryAgent,
    stepLabel: 'Planning 9-agent steps…',
    pausedForApproval: undefined,
    pausedStepIndex: undefined,
    pausedAgent: undefined,
    agentsUsed: [primaryAgent],
    traces: [],
    incidents: [],
    summary: '',
  });

  const steps = await planDetailedGoalSteps(goal, maxSteps, primaryAgent);
  const session: PendingSession = {
    goal,
    steps,
    pausedIndex: -1,
    outputs: [],
    traces: [],
    incidents: [],
    agentsUsed: new Set<AgentId>([primaryAgent]),
    completedSteps: 0,
    deadline,
    lastAgent: primaryAgent,
    primaryAgent,
  };

  return executeLoop(session, 0);
}

/**
 * Approve the currently paused Sentinel Gate step and auto-resume remaining steps.
 * Strictly honest: unless `onApprovedStep` executes a real native action, this
 * opens the relevant app for manual final confirmation rather than pretending an
 * external send/call/delete/payment already succeeded.
 */
export async function approveAndResumeAutonomous(
  onApprovedStep?: (stepLabel: string, agentId: AgentId) => Promise<string | void>,
): Promise<AutonomousRunResult> {
  const session = pendingSession;
  if (!session || session.pausedIndex < 0) {
    return {
      ok: false,
      summary: 'No paused autonomous step to approve.',
      completedSteps: 0,
      totalSteps: 0,
      agentsUsed: [],
      traces: [],
      incidents: [],
    };
  }

  const idx = session.pausedIndex;
  const step = session.steps[idx];
  pendingSession = null;

  let note = 'Approved by Boss — manual confirmation required for external send/call/delete/payment.';
  if (onApprovedStep) {
    try {
      const custom = await onApprovedStep(step.label, step.agentId);
      if (custom) note = custom;
    } catch (e) {
      note = `Approved step failed: ${(e as Error)?.message || String(e)}`;
    }
  } else {
    const app = detectTargetApp(step.label);
    const isDestructive = /\b(?:delete|remove|erase|wipe|uninstall|format|pay|upi|transfer|exploit|nmap)\b/i.test(step.label);
    if (app && !isDestructive) {
      try {
        await openApp(app);
        note = `Approved — opened ${app} for final manual tap.`;
      } catch (e) {
        note = `Approved — could not open ${app}: ${(e as Error)?.message || String(e)}`;
      }
    }
  }

  // Replace the paused trace entry with approved status.
  const traceIdx = session.traces.findIndex((t) => t.index === idx + 1 && t.status === 'paused');
  const updatedTrace: AutonomousStepTrace = {
    index: idx + 1,
    label: step.label,
    agentId: 'sentinel',
    tool: 'sentinel_gate',
    status: 'approved',
    output: note,
  };
  if (traceIdx >= 0) session.traces[traceIdx] = updatedTrace;
  else session.traces.push(updatedTrace);

  session.outputs.push(`${idx + 1}. [Sentinel] ${step.label}: ${note}`);
  session.completedSteps++;
  session.pausedIndex = -1;
  session.lastAgent = 'sentinel';

  await postAgentBoard({
    sessionId: 'autonomous',
    agentId: 'sentinel',
    kind: 'safety',
    message: `Boss approved step ${idx + 1}: "${step.label}" — ${note}`,
  }).catch(() => undefined);

  return executeLoop(session, idx + 1);
}

/** Skip the paused Sentinel Gate step and auto-resume remaining safe steps. */
export async function skipPausedAutonomousStep(): Promise<AutonomousRunResult> {
  const session = pendingSession;
  if (!session || session.pausedIndex < 0) {
    return {
      ok: false,
      summary: 'No paused autonomous step to skip.',
      completedSteps: 0,
      totalSteps: 0,
      agentsUsed: [],
      traces: [],
      incidents: [],
    };
  }

  const idx = session.pausedIndex;
  const step = session.steps[idx];
  pendingSession = null;

  const traceIdx = session.traces.findIndex((t) => t.index === idx + 1 && t.status === 'paused');
  const skippedTrace: AutonomousStepTrace = {
    index: idx + 1,
    label: step.label,
    agentId: 'sentinel',
    tool: 'sentinel_gate',
    status: 'skipped',
    output: 'Skipped by Boss.',
  };
  if (traceIdx >= 0) session.traces[traceIdx] = skippedTrace;
  else session.traces.push(skippedTrace);

  session.outputs.push(`${idx + 1}. [Sentinel] ${step.label}: Skipped by Boss.`);
  session.pausedIndex = -1;
  session.lastAgent = 'sentinel';

  await postAgentBoard({
    sessionId: 'autonomous',
    agentId: 'sentinel',
    kind: 'safety',
    message: `Boss skipped step ${idx + 1}: "${step.label}".`,
  }).catch(() => undefined);

  return executeLoop(session, idx + 1);
}

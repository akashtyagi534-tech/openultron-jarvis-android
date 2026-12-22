/**
 * Safe Autonomous Mode (Goal-Driven Multi-Step Task Runner):
 *  - Default OFF (`autonomousEnabled: false` in extended prefs)
 *  - Configurable Max Steps (default: 6) and Time Limit (default: 90s)
 *  - Retries once with smart fallback (e.g., Accessibility -> Screen Vision)
 *  - Sentinel Safety Gate strictly pauses any external side-effect step
 *    (WhatsApp send, Instagram/YouTube post, delete file, payment, network scan)
 *  - Broadcasts live step progress strip state for HUD & War Room with 1-tap STOP
 */
import { loadExtendedPrefs } from '../jarvis-prefs';
import { remember } from '../memory/brain';
import { askAboutImage, askWithMemory, captureScreen, readScreen } from '../orchestrator';
import { searchKnowledgeContext } from '../knowledge/rag';
import { syncBrainToDrive, getDriveAccessToken } from '../sync/driveSync';
import { putAgentTask, postAgentBoard } from './workspaceStore';
import { getActiveAgentId } from './registry';
import { requiresSentinelApproval } from './warRoom';

export type AutonomousState = {
  running: boolean;
  goal: string;
  currentStep: number;
  totalSteps: number;
  stepLabel: string;
  pausedForApproval?: string;
  summary: string;
};

const IDLE: AutonomousState = {
  running: false,
  goal: '',
  currentStep: 0,
  totalSteps: 0,
  stepLabel: '',
  summary: '',
};

let state: AutonomousState = { ...IDLE };
const subs = new Set<(s: AutonomousState) => void>();
let abortCtrl: AbortController | null = null;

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
  setState({ running: false, stepLabel: 'Stopped by Boss.', summary: 'Autonomous goal stopped.' });
}

const RISKY_GOAL_RE = /\b(whatsapp|insta(?:gram)?\s+post|publish|delete\s+file|pay(?:ment)?|transfer|exploit|scan\s+target|nmap|hack\s+site)\b/i;

export async function planGoalSteps(goal: string, maxSteps: number): Promise<string[]> {
  try {
    const raw = await askWithMemory(
      `Break this Android assistant goal into at most ${maxSteps} short, safe, concrete steps (numbered list 1., 2., ...). Keep each step under 12 words.\nGoal: ${goal}`,
      { agentId: getActiveAgentId(), signal: AbortSignal.timeout(10_000) },
    );
    const parsed = raw
      .split(/\n+/)
      .map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim())
      .filter((l) => l.length >= 4)
      .slice(0, maxSteps);
    if (parsed.length >= 2) return parsed;
  } catch {
    /* fallback planner */
  }
  const clauses = goal
    .split(/[,;]+|\s+(?:aur|and|then|phir)\s+/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 4);
  const steps = clauses.length >= 2 ? clauses : [
    `Gather relevant Knowledge Base / screen context for: ${goal}`,
    `Draft structured checklist / result for: ${goal}`,
    'Save output to SQLite Brain & Agent Tasks',
  ];
  if (/drive|backup|sync/i.test(goal) && !steps.some((s) => /drive/i.test(s))) {
    steps.push('Sync output backup to Google Drive (/Jarvis-Brain/)');
  }
  return steps.slice(0, maxSteps);
}

export async function runAutonomousGoal(
  goal: string,
  opts: { maxSteps?: number; timeLimitSec?: number } = {},
): Promise<{ ok: boolean; summary: string; pausedForApproval?: string; completedSteps: number }> {
  const prefs = loadExtendedPrefs();
  const maxSteps = Math.max(1, Math.min(12, opts.maxSteps ?? prefs.autonomousMaxSteps ?? 6));
  const deadline = Date.now() + Math.max(10, Math.min(300, opts.timeLimitSec ?? prefs.autonomousTimeLimitSec ?? 90)) * 1000;
  const activeAgent = getActiveAgentId();

  abortCtrl?.abort();
  const ac = new AbortController();
  abortCtrl = ac;

  setState({
    running: true,
    goal,
    currentStep: 0,
    totalSteps: maxSteps,
    stepLabel: 'Planning goal steps…',
    pausedForApproval: undefined,
    summary: '',
  });

  const steps = await planGoalSteps(goal, maxSteps);
  setState({ totalSteps: steps.length });

  const outputs: string[] = [];
  let completedSteps = 0;

  for (let i = 0; i < steps.length; i++) {
    if (ac.signal.aborted || Date.now() >= deadline) break;
    const step = steps[i];
    setState({ currentStep: i + 1, stepLabel: step });

    // Strict Sentinel Guard: ALWAYS pause before outbound sends, public posts, deletes, payments, or external scans.
    if (requiresSentinelApproval(step) || RISKY_GOAL_RE.test(step)) {
      const msg = `Sentinel Gate paused step ${i + 1}: "${step}" requires Boss 1-tap approval.`;
      await putAgentTask({
        agentId: 'sentinel',
        taskTitle: step,
        status: 'needs_approval',
        requiresApproval: true,
        source: 'autonomous',
      });
      await postAgentBoard({ sessionId: 'autonomous', agentId: 'sentinel', kind: 'safety', message: msg });
      setState({ running: false, pausedForApproval: step, summary: msg });
      if (abortCtrl === ac) abortCtrl = null;
      return { ok: false, summary: msg, pausedForApproval: step, completedSteps };
    }

    let stepOut = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (/drive|backup|sync/i.test(step)) {
          const tok = await getDriveAccessToken();
          if (!tok) {
            stepOut = 'Drive token missing — local backup kept safely.';
          } else {
            const res = await syncBrainToDrive(tok);
            stepOut = `Synced to Google Drive (${res.name}).`;
          }
        } else if (/screen|dekho|read\s+app/i.test(step)) {
          if (attempt === 0) {
            const sr = await readScreen();
            stepOut = sr.text ? sr.text.slice(0, 260) : 'Screen empty.';
          } else {
            const shot = await captureScreen();
            stepOut = await askAboutImage(`Summarize screen relevant to: ${step}`, shot.image);
          }
        } else {
          const rag = await searchKnowledgeContext(step, activeAgent, 700).catch(() => ({ context: '', sources: [] as string[] }));
          const prompt = [
            `Autonomous safe step (${i + 1}/${steps.length}): ${step}`,
            rag.context,
            outputs.length ? `Previous findings: ${outputs.slice(-2).join(' | ')}` : '',
            'Produce a concise, actionable Hindi/Hinglish note/checklist (no external actions).',
          ]
            .filter(Boolean)
            .join('\n');
          stepOut = await askWithMemory(prompt, { agentId: activeAgent, signal: ac.signal });
        }
        break;
      } catch (e) {
        if (attempt === 1) stepOut = `Fallback note for "${step}": ${(e as Error)?.message || String(e)}`;
      }
    }

    outputs.push(`${i + 1}. ${step}: ${stepOut.slice(0, 200)}`);
    completedSteps++;
  }

  const finalSummary = outputs.join('\n') || 'Goal stopped before completing steps.';
  await remember({
    kind: 'note',
    title: `Autonomous Goal: ${goal.slice(0, 70)}`,
    body: finalSummary,
    tags: ['autonomous', activeAgent],
  }).catch(() => undefined);
  await postAgentBoard({
    sessionId: 'autonomous',
    agentId: activeAgent,
    kind: 'task_update',
    message: `Autonomous goal finished (${completedSteps}/${steps.length} steps): ${goal}`,
  });

  if (prefs.driveAutoSync) {
    const tok = await getDriveAccessToken().catch(() => '');
    if (tok) await syncBrainToDrive(tok).catch(() => undefined);
  }

  if (abortCtrl === ac) abortCtrl = null;
  const doneMsg = `Goal complete (${completedSteps}/${steps.length} steps). Summary SQLite Brain me save ho gaya.`;
  setState({ running: false, stepLabel: 'Done', summary: doneMsg });
  return { ok: true, summary: `${doneMsg}\n${finalSummary.slice(0, 320)}`, completedSteps };
}

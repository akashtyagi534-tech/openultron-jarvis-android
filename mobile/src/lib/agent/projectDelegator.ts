/**
 * Cross-App Project Manager & Coding Delegation (AntiGravity / AI Studio):
 *  - Voice commands:
 *      "AntiGravity ko [project] mein ye kaam bolo"
 *      "AI Studio ko ye prompt bhejo"
 *      "check karo kaam kitna hua"
 *  - Launches target app (`ai.antigem` for AntiGravity, `https://aistudio.google.com/`
 *    for AI Studio), keeps `JarvisVoiceService` + `FloatingOrbService` + 20s follow-up
 *    window alive, pastes/types instruction cleanly (Accessibility + Custom IME fallback),
 *    and taps Send — WITH Sentinel confirmation gate for destructive/code-push actions.
 *  - Progress inspection reads `AccessibilityNodeInfo` + cached `MediaProjection`
 *    screen vision fallback, summarizes done vs. pending aloud in Hindi/Hinglish,
 *    saves snapshots to SQLite `project_status_logs`, and optionally posts a brief
 *    update inside the `J.A.R.V.I.S` Gemini notebook.
 */
import { Capacitor } from '@capacitor/core';
import { BrainMemory, type NativeProjectStatusLog } from '../../plugins/brain-memory';
import { UltronAutomation } from '../../plugins/automation';
import { askAboutImage, askWithMemory, captureScreen, readScreen } from '../orchestrator';
import { loadJarvisSettings } from '../jarvis-settings';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { logWorkspaceUpdateToGeminiNotebook } from '../social/contentPipeline';

export type ProjectTargetApp = 'antigem' | 'aistudio';
export type ProjectStatusLogRow = NativeProjectStatusLog;

const LOGS_KEY = 'jarvis.project_status_logs';
export const PROJECT_LOGS_EVENT = 'jarvis:project-status-logs';

const DESTRUCTIVE_RE =
  /\b(delete\s+all|rm\s+-rf|drop\s+table|force\s+push|git\s+push\s+--force|push\s+--force|reset\s+--hard|wipe|format|uninstall|install\s+apk|merge\s+pr|auto[\s-]?merge|deploy\s+prod(?:uction)?|publish\s+public)\b/i;

export function hasDestructiveCodeIntent(instruction: string): boolean {
  return DESTRUCTIVE_RE.test(instruction);
}

function emitChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PROJECT_LOGS_EVENT));
}

function readLocalLogs(): ProjectStatusLogRow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LOGS_KEY) || '[]') as ProjectStatusLogRow[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeLocalLogs(rows: ProjectStatusLogRow[]): void {
  try {
    localStorage.setItem(LOGS_KEY, JSON.stringify(rows.slice(0, 60)));
  } catch {
    /* ignore */
  }
}

export async function saveProjectStatusLog(input: {
  id?: string;
  project: string;
  targetApp: ProjectTargetApp | string;
  instruction?: string;
  statusSummary: string;
  doneItems?: string;
  pendingItems?: string;
  notebookSynced?: boolean;
}): Promise<ProjectStatusLogRow> {
  if (Capacitor.isNativePlatform()) {
    const { log } = await BrainMemory.putProjectStatusLog({
      id: input.id,
      project: input.project,
      targetApp: input.targetApp,
      instruction: input.instruction ?? '',
      statusSummary: input.statusSummary,
      doneItems: input.doneItems ?? '',
      pendingItems: input.pendingItems ?? '',
      notebookSynced: !!input.notebookSynced,
    });
    emitChange();
    return log;
  }
  const now = Date.now();
  const rows = readLocalLogs();
  const id = input.id || `proj-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const row: ProjectStatusLogRow = {
    id,
    project: input.project.trim() || 'default',
    targetApp: input.targetApp,
    instruction: input.instruction ?? '',
    statusSummary: input.statusSummary,
    doneItems: input.doneItems ?? '',
    pendingItems: input.pendingItems ?? '',
    notebookSynced: !!input.notebookSynced,
    created: now,
    updated: now,
  };
  rows.unshift(row);
  writeLocalLogs(rows);
  emitChange();
  return row;
}

export async function listProjectStatusLogs(project = '', limit = 20): Promise<ProjectStatusLogRow[]> {
  if (Capacitor.isNativePlatform()) {
    const { logs } = await BrainMemory.listProjectStatusLogs({ project, limit });
    return logs ?? [];
  }
  const clean = project.trim().toLowerCase();
  return readLocalLogs()
    .filter((r) => !clean || r.project.toLowerCase().includes(clean))
    .slice(0, limit);
}

async function keepAliveAcrossSwitch(): Promise<void> {
  const jp = loadJarvisSettings();
  await UltronAutomation.startJarvis?.({ wakeWord: jp.wakeWord, assistantName: jp.assistantName })?.catch(() => undefined);
  await UltronAutomation.showOrb?.()?.catch(() => undefined);
  await UltronAutomation.extendFollowUp?.({ durationSec: 20 })?.catch(() => undefined);
}

export async function delegateToProjectApp(opts: {
  targetApp: ProjectTargetApp;
  project?: string;
  instruction: string;
  onStatus?: (s: string) => void;
}): Promise<{
  text: string;
  pending?: 'sendDelegation';
  log: ProjectStatusLogRow;
}> {
  const owner = loadExtendedPrefs().ownerTitle || 'Boss';
  const label = opts.targetApp === 'antigem' ? 'AntiGravity' : 'AI Studio';
  const project = (opts.project ?? '').trim() || label;
  const fullPrompt =
    opts.project && opts.project.trim()
      ? `[Project: ${opts.project.trim()}] ${opts.instruction.trim()}`
      : opts.instruction.trim();

  opts.onStatus?.(`${label} open karke prompt ready kar raha hoon…`);
  if (opts.targetApp === 'antigem') {
    await UltronAutomation.openApp({ app: 'antigem' });
  } else {
    await UltronAutomation.openUrl({ url: 'https://aistudio.google.com/' });
  }
  await keepAliveAcrossSwitch();
  await new Promise((r) => setTimeout(r, 1200));

  // Best-effort focus & type into prompt/input box (uses Accessibility + Custom IME fallback).
  let typed = false;
  try {
    await UltronAutomation.typeText({ text: fullPrompt });
    typed = true;
  } catch {
    typed = false;
  }

  // Sentinel safety gate: destructive / code-push / deploy instructions NEVER auto-send.
  if (hasDestructiveCodeIntent(fullPrompt)) {
    const log = await saveProjectStatusLog({
      project,
      targetApp: opts.targetApp,
      instruction: fullPrompt,
      statusSummary: 'Paused by Sentinel — waiting for Boss confirmation before Send.',
    });
    return {
      text: `${owner}, Sentinel guard alert: is instruction me destructive/push action hai. ${label} me prompt ${typed ? 'type kar diya hai' : 'ready rakho'}. Send kar doon? "Haan" bolo.`,
      pending: 'sendDelegation',
      log,
    };
  }

  let sent = false;
  if (typed) {
    try {
      await UltronAutomation.pressSend();
      sent = true;
    } catch {
      sent = false;
    }
  }

  const summary = sent
    ? `${label} (${project}) ko instruction bhej di gayi.`
    : typed
      ? `${label} (${project}) me instruction type kar di — Send button manual tap ya "Haan" bolo.`
      : `${label} (${project}) khol diya, par input box nahi mila (Accessibility check karo).`;

  const log = await saveProjectStatusLog({
    project,
    targetApp: opts.targetApp,
    instruction: fullPrompt,
    statusSummary: summary,
  });

  return {
    text: `${owner}, ${summary} Agle 20 second tak follow-up bol sakte ho.`,
    ...(typed && !sent ? { pending: 'sendDelegation' as const } : {}),
    log,
  };
}

export async function checkProjectProgress(opts: {
  project?: string;
  targetApp?: ProjectTargetApp;
  syncNotebook?: boolean;
  onStatus?: (s: string) => void;
} = {}): Promise<{ text: string; log: ProjectStatusLogRow }> {
  const owner = loadExtendedPrefs().ownerTitle || 'Boss';
  const project = (opts.project ?? '').trim() || 'Active Project';
  opts.onStatus?.('Screen padh kar kaam ka status check kar raha hoon…');

  let screenInfo = '';
  let targetPkg = opts.targetApp ?? 'antigem';
  try {
    const sc = await readScreen();
    screenInfo = (sc?.text ?? '').trim();
    if (sc?.pkg?.includes('antigem')) targetPkg = 'antigem';
  } catch {
    screenInfo = '';
  }

  // Fallback to cached MediaProjection Screen Vision when accessibility text is sparse.
  if (screenInfo.length < 80) {
    try {
      const shot = await captureScreen();
      if (shot?.image) {
        const visionSummary = await askAboutImage(
          `Look at this coding/project screen for "${project}". List what appears completed vs still pending or running.`,
          shot.image,
        );
        if (visionSummary) screenInfo = `${screenInfo}\n${visionSummary}`.trim();
      }
    } catch {
      /* optional MediaProjection */
    }
  }

  let statusSummary = '';
  let doneItems = '';
  let pendingItems = '';

  if (screenInfo) {
    try {
      const raw = await askWithMemory(
        `Screen output for project "${project}":\n${screenInfo.slice(0, 2000)}\n\n` +
          'Summarize strictly from what is visible. Return JSON only: {"summary":"1-2 short Hinglish sentences","done":"...","pending":"..."}',
        { agentId: 'ultron' },
      );
      const m = raw.match(/\{[\s\S]*\}/);
      if (m) {
        const parsed = JSON.parse(m[0]) as Record<string, string>;
        statusSummary = (parsed.summary ?? '').trim();
        doneItems = (parsed.done ?? '').trim();
        pendingItems = (parsed.pending ?? '').trim();
      } else {
        statusSummary = raw.slice(0, 280).trim();
      }
    } catch {
      statusSummary = screenInfo.slice(0, 240);
    }
  } else {
    const latest = await listProjectStatusLogs(opts.project ?? '', 1);
    if (latest[0]) {
      return {
        text: `${owner}, live screen text nahi mila. Last saved log (${latest[0].project}): ${latest[0].statusSummary}`,
        log: latest[0],
      };
    }
    statusSummary = 'Live screen par koi project progress nahi mila. Pehle AntiGravity ya AI Studio khol kar check karo.';
  }

  let notebookSynced = false;
  if (opts.syncNotebook) {
    const nb = await logWorkspaceUpdateToGeminiNotebook(
      `Project "${project}" status: ${statusSummary}${doneItems ? ` | Done: ${doneItems}` : ''}${pendingItems ? ` | Pending: ${pendingItems}` : ''}`,
    );
    notebookSynced = nb.notebookFound;
  }

  const log = await saveProjectStatusLog({
    project,
    targetApp: targetPkg,
    statusSummary,
    doneItems,
    pendingItems,
    notebookSynced,
  });

  const parts = [`${owner}, ${statusSummary}`];
  if (doneItems) parts.push(`Done: ${doneItems}`);
  if (pendingItems) parts.push(`Pending: ${pendingItems}`);
  if (notebookSynced) parts.push('(J.A.R.V.I.S notebook updated)');
  return { text: parts.join(' '), log };
}

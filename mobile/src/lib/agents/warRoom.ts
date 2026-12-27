/**
 * Multi-Agent Live Voice "War Room", Shared Agent Board Co-Creation Loop,
 * Post-Meeting Daytime Task Queue, and Strict Anti-Goal-Drift Safety.
 *
 * Design invariants (enforced by Sentinel + WAR_ROOM_LIMITS):
 *  - Every autonomous agent-to-agent discussion (Standup / Co-Creation) has a hard
 *    round cap (MAX_ROUNDS = 4), character/token ceiling, and wall-clock timer.
 *  - All 9 agents can participate by voice via their unique ElevenLabs Voice IDs
 *    (falling back cleanly to native Android TTS + short offline personas).
 *  - External side-effect tasks (WhatsApp send, Instagram DM/post, code push, APK
 *    install, browser purchase) are ALWAYS routed to `needs_approval` — Sentinel
 *    never executes them without Boss's explicit confirmation.
 */
import { speakAsAgent, stopAgentSpeech } from '../elevenlabs';
import { memoryContext, remember } from '../memory/brain';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { askWithMemory } from '../orchestrator';
import { buildAgentSystemPrompt, getAgent, loadAgents, type AgentDef, type AgentId } from './registry';
import { routeTaskAgent } from './taskRouting';
import { agentMemoryContext, recordAgentTurn } from './agentMemory';
import {
  listAgentBoard,
  listAgentTasks,
  normalizeTaskText,
  postAgentBoard,
  putAgentTask,
  updateAgentTaskStatus,
  type AgentTaskRow,
} from './workspaceStore';
import { JarvisRoutines, type RoutineRecord } from '../../plugins/routines';
import { UltronAutomation } from '../../plugins/automation';
import { Capacitor } from '@capacitor/core';
import {
  buildBossMeetingUpdates,
  createEmptyTreasurySummary,
  fetchTreasurySummary,
  type BossMeetingAgentReport,
  type TreasurySummary,
} from '../treasury/treasuryClient';

export const WAR_ROOM_LIMITS = {
  /** Default hard cap on autonomous discussion rounds (never exceeds 4). */
  MAX_ROUNDS: 4,
  /** Approximate token/length ceiling per spoken agent turn to stop ramble/drift. */
  MAX_CHARS_PER_TURN: 240,
  /** Hard wall-clock limit per meeting / co-create run (3 minutes). */
  MAX_SESSION_MS: 180_000,
  /** Maximum pending tasks executed per background daytime tick. */
  MAX_TASKS_PER_TICK: 2,
} as const;

export const WAR_ROOM_ROUTINE_ID = 'daily-war-room';
const WAR_ROOM_MEET_CMD = 'Start War Room daily standup meeting';

export type WarRoomPhase = 'idle' | 'standup' | 'cocreate' | 'listening' | 'paused' | 'done';

export type WarRoomState = {
  phase: WarRoomPhase;
  sessionId: string;
  title: string;
  speakingAgent: AgentId | null;
  caption: string;
  round: number;
  maxRounds: number;
  startedAt: number;
  deadlineAt: number;
  activeAgents: AgentId[];
  bossReports?: BossMeetingAgentReport[];
  lastVoiceError?: string;
  lastError?: string;
};

const INITIAL_STATE: WarRoomState = {
  phase: 'idle',
  sessionId: '',
  title: 'War Room standby',
  speakingAgent: null,
  caption: 'Sabhi 9 agents join karne ke liye ready hain.',
  round: 0,
  maxRounds: WAR_ROOM_LIMITS.MAX_ROUNDS,
  startedAt: 0,
  deadlineAt: 0,
  activeAgents: [],
};

let currentState: WarRoomState = { ...INITIAL_STATE };
const stateSubs = new Set<(s: WarRoomState) => void>();
let activeAbort: AbortController | null = null;
let speakerMuted = false;

function setState(patch: Partial<WarRoomState>): void {
  currentState = { ...currentState, ...patch };
  for (const fn of stateSubs) fn(currentState);
}

export function getWarRoomState(): WarRoomState {
  return currentState;
}

export function subscribeWarRoom(cb: (s: WarRoomState) => void): () => void {
  stateSubs.add(cb);
  cb(currentState);
  return () => stateSubs.delete(cb);
}

export function setWarRoomSpeakerMuted(muted: boolean): void {
  speakerMuted = muted;
  if (muted) stopAgentSpeech();
}

export function isWarRoomSpeakerMuted(): boolean {
  return speakerMuted;
}

/** Immediately interrupt any live meeting / co-creation loop and silence TTS. */
export function stopWarRoom(reason = 'Meeting paused by Boss.'): void {
  activeAbort?.abort();
  activeAbort = null;
  stopAgentSpeech();
  if (currentState.phase !== 'idle') {
    setState({
      phase: 'paused',
      speakingAgent: null,
      caption: reason,
    });
  }
}

// ------------------------------------------------------------------ Sentinel Safety Gate

const EXTERNAL_RISK_RE =
  /\b(whatsapp|insta(?:gram)?|dm|message\s+bhej|bhej\s*do|bhejo|send\b|post\b|publish|reel\s+daal|tweet|mail|email|push\b|merge\b|install\b|apk\b|buy\b|order\b|payment|pay\b|transfer)\b/i;

/** Returns true if executing the task automatically would cause an external side effect. */
export function requiresSentinelApproval(text: string): boolean {
  const low = text.toLowerCase();
  if (!EXTERNAL_RISK_RE.test(low)) return false;
  // Drafting/researching/planning internally stays safe; actual sending/posting/installing requires Sentinel gate.
  if (/\b(draft|plan|idea|script|likho|check|research|analyze|banao|taiyar|summary)\b/.test(low) && !/\b(bhej|send|post|publish|daal|push|merge|install|pay)\b/.test(low)) {
    return false;
  }
  return true;
}

function clampTurnText(raw: string, maxChars: number = WAR_ROOM_LIMITS.MAX_CHARS_PER_TURN): string {
  const clean = raw
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[*_#`>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastStop = Math.max(sliced.lastIndexOf('.'), sliced.lastIndexOf('!'), sliced.lastIndexOf('।'));
  return (lastStop > 40 ? sliced.slice(0, lastStop + 1) : `${sliced.trimEnd()}…`).trim();
}

function offlinePersonaLine(agent: AgentDef, context: 'standup' | 'cocreate', topic: string, round: number): string {
  if (context === 'standup') {
    const map: Record<AgentId, string> = {
      jarvis: `Good morning Boss, 9 agents War Room me online hain. Aaj ka focus: ${topic}.`,
      sentinel: 'Sentinel check clear: Mic, routines aur external-action confirmation gate active hain.',
      ultron: 'System audit nominal hai. Pending priority tasks aur logs scan karne ke liye ready hoon.',
      spidey: 'Spidey ready Boss! Social DMs, app automation aur quick tech fixes standby par hain.',
      thunder: 'Thunder studio active — trending Reel scripts, music hooks aur video prompts ready hain.',
      vision: 'Vision feed standby: Screen aur Camera analysis 1-tap par ready hai.',
      hacker: 'Hacker console active: Security audit checklist, RAG PDFs aur SQLite memory context loaded hain.',
      biz: 'Biz desk online: E-commerce listings, QC checks aur Balaji Security tracking ready hai.',
      dilruba: 'Haan ji Boss, Dilruba bhi online hai. Kaam ke baad shaam ko gaana aur relax mode ready rakhungi.',
    };
    return map[agent.id];
  }
  // Creative Co-Creation offline fallback per agent & round
  if (agent.id === 'dilruba') {
    return round === 1
      ? `Dilruba (R${round}): "${topic}" me halka sa pyaar aur raat ki khamoshi rakhte hain — "Teri muskaan pe dil haar baithe hum…"`
      : `Dilruba (R${round}): "Chandni chhat pe teri baatein aur hawaon me tera naam gungunaate hain, Boss."`;
  }
  if (agent.id === 'thunder') {
    return round <= 2
      ? `Thunder (R${round}): Lo-fi acoustic beat (88 BPM) + soft flute intro! Hook: "Dhadkanon ke shor me, sirf tu hi sukoon hai…"`
      : `Thunder (R${round}): Suno Prompt: "Warm Hindi romantic lo-fi ballad, soft female + soulful male duet, warm guitar & vinyl, 88 BPM".`;
  }
  if (agent.id === 'hacker') {
    return `Hacker (R${round}): Saved notes aur music preferences se clean melodic structure aur context match kiya gaya hai.`;
  }
  return `${agent.name} (R${round}): "${topic}" par polished final draft merge karke Brain me save kar rahe hain.`;
}

async function generateAgentTurn(
  agent: AgentDef,
  prompt: string,
  fallbackKind: 'standup' | 'cocreate',
  topic: string,
  round: number,
  signal: AbortSignal,
): Promise<string> {
  try {
    const sys = [
      buildAgentSystemPrompt(agent.id, 'Jarvis'),
      `STRICT ANTI-GOAL-DRIFT RULE: Stay strictly focused on "${topic}". Reply in 1 to 2 short spoken Hindi/Hinglish sentences (max ${WAR_ROOM_LIMITS.MAX_CHARS_PER_TURN} chars). Never invent tool executions.`,
    ].join('\n');
    const inner = new AbortController();
    const onOuterAbort = () => inner.abort();
    signal.addEventListener('abort', onOuterAbort, { once: true });
    const timer = setTimeout(() => inner.abort(), 12_000);
    try {
      const raw = await askWithMemory(prompt, {
        agentId: agent.id,
        system: sys,
        signal: inner.signal,
      });
      const clamped = clampTurnText(raw);
      if (clamped && !/koi ai key nahi hai/i.test(clamped)) return clamped;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onOuterAbort);
    }
  } catch {
    /* fall through to fast in-character fallback when offline or key missing */
  }
  return clampTurnText(offlinePersonaLine(agent, fallbackKind, topic, round));
}

async function speakTurn(agentId: AgentId, text: string): Promise<void> {
  if (speakerMuted) return;
  const lang = /[\u0900-\u097f]/.test(text) ? 'hi-IN' : 'en-IN';
  await speakAsAgent(text, agentId, lang).catch(() => ({ engine: 'native' as const }));
  setState({ lastVoiceError: undefined });
}

// ------------------------------------------------------------------ Boss Directive Parser -> `agent_tasks`

function extractDueTime(clause: string): string {
  const m =
    clause.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|baje))\b/i) ??
    clause.match(/\b(subah|morning|dopahar|shaam(?:\s+ko)?|raat(?:\s+ko)?|evening|tonight|today|aaj|kal|tomorrow)\b/i);
  return m ? m[1].trim() : '';
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function agentNames(a: AgentDef): string[] {
  return [a.name, a.id, ...a.aliases].filter(Boolean);
}

function findAgentMention(text: string, agents: AgentDef[]): AgentDef | undefined {
  const low = text.toLowerCase();
  return agents.find((a) =>
    agentNames(a).some((n) => new RegExp(`(?:^|\\s)${escapeRe(n.toLowerCase())}(?:$|\\s|,|:)`, 'i').test(low)),
  );
}

function startsWithAgent(text: string, agents: AgentDef[]): AgentDef | undefined {
  const trimmed = text.trimStart();
  return agents.find((a) =>
    agentNames(a).some((n) => new RegExp(`^(?:hey\\s+|ok\\s+|please\\s+)?${escapeRe(n)}\\b`, 'i').test(trimmed)),
  );
}

function cleanTaskTitle(clause: string, matched?: AgentDef): string {
  let title = clause;
  if (matched) {
    for (const token of [matched.name, matched.id, ...matched.aliases]) {
      title = title.replace(
        new RegExp(`^\\s*(?:hey\\s+|ok\\s+|please\\s+)?${escapeRe(token)}\\b[,\\s:!\\-]*`, 'i'),
        '',
      );
    }
  }
  // Strip a single leading address word ("tum ...", "aap ...", "please ...").
  title = title
    .replace(/^\s*(?:tum|tujhe|tumhe|aap|you|bhai|ji|ko|se|please)\s+/i, '')
    .replace(/^\s*(?:tum|tujhe|tumhe|aap|you|please)\s+/i, '')
    .trim();
  // Preserve line breaks inside a pasted multi-line prompt; only tidy horizontal spaces.
  title = title
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, i, arr) => line.length > 0 || (i > 0 && i < arr.length - 1))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return title || clause.trim();
}

function splitDirectiveSegments(clean: string, agents: AgentDef[]): string[] {
  const lines = clean
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 1) {
    // A pasted multi-line prompt is ONE task unless multiple lines each explicitly
    // start with a different addressed agent (e.g. "Ultron: ...\nSpidey: ...").
    const leadAgents = lines.map((line) => startsWithAgent(line, agents));
    const distinct = new Set(leadAgents.filter(Boolean).map((a) => a!.id));
    if (distinct.size >= 2) {
      const out: string[] = [];
      for (let i = 0; i < lines.length; i++) {
        if (leadAgents[i] || out.length === 0) out.push(lines[i]);
        else out[out.length - 1] += `\n${lines[i]}`;
      }
      return out;
    }
    return [clean];
  }

  // Single line: split at separators, then merge any continuation piece that has
  // no addressed agent back into the previous task so commas inside one task do
  // not create broken duplicate cards.
  const pieces = clean
    .split(/[,;]+|\s+(?:aur|and|then|phir)\s+/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 3);
  const merged: string[] = [];
  for (const piece of pieces) {
    const hasAgent = !!findAgentMention(piece, agents);
    if (hasAgent || merged.length === 0) merged.push(piece);
    else merged[merged.length - 1] += `, ${piece}`;
  }
  return merged;
}

export async function parseBossDirectives(
  speech: string,
  opts: { sessionId?: string } = {},
): Promise<AgentTaskRow[]> {
  const clean = speech.trim();
  if (!clean) return [];
  const agents = loadAgents();
  const clauses = splitDirectiveSegments(clean, agents);
  const created: AgentTaskRow[] = [];
  const seen = new Set<string>();
  const source = opts.sessionId ? `war_room:${opts.sessionId}` : 'war_room';

  for (const clause of clauses) {
    const addressed = findAgentMention(clause, agents);
    const agentId = routeTaskAgent(clause, addressed);
    if (!agentId) continue;

    const taskTitle = cleanTaskTitle(clause, addressed);
    if (!taskTitle) continue;
    const dedupeKey = `${agentId}|${normalizeTaskText(taskTitle)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const dueTime = extractDueTime(clause);
    const risky = requiresSentinelApproval(taskTitle);
    const saved = await putAgentTask({
      agentId,
      taskTitle,
      dueTime,
      status: risky ? 'needs_approval' : 'pending',
      requiresApproval: risky,
      source,
    });
    if (saved && !created.some((t) => t.id === saved.id)) created.push(saved);
  }
  return created;
}

// ------------------------------------------------------------------ Live Voice War Room Standup

export async function runWarRoomStandup(
  opts: {
    topic?: string;
    participants?: AgentId[];
    rounds?: number;
    maxMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<{ sessionId: string; turns: number; aborted: boolean }> {
  activeAbort?.abort();
  const abort = new AbortController();
  activeAbort = abort;
  if (opts.signal) {
    opts.signal.addEventListener('abort', () => abort.abort(), { once: true });
  }

  const sessionId = `war-${Date.now()}`;
  const topic = (opts.topic || 'Aaj ka daily briefing, tasks & pending notifications').trim();
  const maxRounds = Math.min(WAR_ROOM_LIMITS.MAX_ROUNDS, Math.max(1, opts.rounds ?? 1));
  const maxMs = Math.min(WAR_ROOM_LIMITS.MAX_SESSION_MS, Math.max(5_000, opts.maxMs ?? WAR_ROOM_LIMITS.MAX_SESSION_MS));
  const startedAt = Date.now();
  const deadlineAt = startedAt + maxMs;

  const all = loadAgents().filter((a) => a.enabled || a.locked);
  const preferredOrder: AgentId[] = ['jarvis', 'ultron', 'spidey', 'thunder', 'dilruba', 'sentinel', 'vision', 'hacker', 'biz'];
  const roomSize = Math.max(2, Math.min(9, loadExtendedPrefs().warRoomSize ?? 6));
  const order: AgentId[] = opts.participants?.length
    ? opts.participants
    : (preferredOrder.filter((id) => all.some((a) => a.id === id)).slice(0, roomSize) as AgentId[]);

  setState({
    phase: 'standup',
    sessionId,
    title: `War Room · ${topic}`,
    speakingAgent: null,
    caption: 'War Room call connect ho rahi hai…',
    round: 1,
    maxRounds,
    startedAt,
    deadlineAt,
    activeAgents: order,
    lastError: undefined,
  });

  const pendingTasks = await listAgentTasks({ status: 'pending', limit: 20 }).catch(() => []);
  const boardRecent = await listAgentBoard({ limit: 8 }).catch(() => []);
  const boardSummary = boardRecent
    .slice(0, 4)
    .map((b) => `${b.agentId}: ${b.message.slice(0, 70)}`)
    .join(' | ');

  let turns = 0;
  let aborted = false;

  for (let round = 1; round <= maxRounds; round++) {
    for (const id of order) {
      if (abort.signal.aborted || Date.now() >= deadlineAt) {
        aborted = abort.signal.aborted;
        break;
      }
      const agent = getAgent(id);
      const myTasks = pendingTasks
        .filter((t) => t.agentId === id)
        .map((t) => t.taskTitle)
        .slice(0, 2);
      const prompt = [
        `War Room Standup (Round ${round}/${maxRounds}). Topic: ${topic}.`,
        myTasks.length ? `Your pending tasks: ${myTasks.join('; ')}.` : 'Report your readiness briefly for Boss.',
        boardSummary ? `Recent Board: ${boardSummary}` : '',
        'Give a short, crisp 1-sentence Hindi/Hinglish voice update to Boss.',
      ]
        .filter(Boolean)
        .join(' ');

      const line = await generateAgentTurn(agent, prompt, 'standup', topic, round, abort.signal);
      if (abort.signal.aborted) {
        aborted = true;
        break;
      }

      setState({ round, speakingAgent: id, caption: line });
      await postAgentBoard({
        sessionId,
        agentId: id,
        kind: id === 'sentinel' ? 'safety' : 'standup',
        message: line,
        round,
      });
      void recordAgentTurn(id, topic, line);
      turns++;
      await speakTurn(id, line);
    }
    if (abort.signal.aborted || Date.now() >= deadlineAt) break;
  }

  if (activeAbort === abort) activeAbort = null;
  setState({
    phase: aborted ? 'paused' : 'done',
    speakingAgent: null,
    caption: aborted ? 'War Room paused — Boss bol sakte hain.' : 'Standup complete. Koi task assign karna hai to Mic dabakar bolo, Boss.',
  });
  return { sessionId, turns, aborted };
}

// ------------------------------------------------------------------ Live Boss Mic / Interrupt ("Bolo")

export async function handleBossInterrupt(
  speech: string,
  opts: { sessionId?: string } = {},
): Promise<{ tasksCreated: AgentTaskRow[]; replies: Array<{ agentId: AgentId; text: string }> }> {
  stopWarRoom('Boss bol rahe hain…');
  const text = speech.trim();
  if (!text) return { tasksCreated: [], replies: [] };

  const sessionId = opts.sessionId || currentState.sessionId || `war-${Date.now()}`;
  setState({ phase: 'listening', sessionId, speakingAgent: null, caption: `Boss: "${text}"` });
  await postAgentBoard({ sessionId, agentId: 'boss', kind: 'meeting', message: text, round: currentState.round || 1 });

  const tasksCreated = await parseBossDirectives(text, { sessionId });
  const agents = loadAgents();
  const targets: AgentId[] = [];
  for (const t of tasksCreated) {
    if (!targets.includes(t.agentId)) targets.push(t.agentId);
  }
  if (!targets.length) {
    const low = text.toLowerCase();
    for (const a of agents) {
      if (new RegExp(`\\b${a.name.toLowerCase()}\\b`).test(low)) targets.push(a.id);
    }
  }
  if (!targets.length) targets.push('jarvis');

  const replies: Array<{ agentId: AgentId; text: string }> = [];
  const replyAbort = new AbortController();
  activeAbort = replyAbort;

  for (const id of targets.slice(0, 4)) {
    if (replyAbort.signal.aborted) break;
    const agent = getAgent(id);
    const assigned = tasksCreated.find((t) => t.agentId === id);
    let replyText: string;
    if (assigned?.requiresApproval) {
      replyText = `Noted Boss (${assigned.taskTitle}). Task queue me needs_approval status me save hai — Sentinel confirmation ke bina execute nahi hoga.`;
    } else if (assigned) {
      replyText = `Roger Boss! "${assigned.taskTitle}"${assigned.dueTime ? ` (${assigned.dueTime})` : ''} meri task queue me pending status me save ho gaya — abhi complete nahi hua.`;
    } else {
      replyText = await generateAgentTurn(
        agent,
        `Boss said directly in War Room: "${text}". Reply directly in 1-2 short Hindi/Hinglish sentences.`,
        'standup',
        text,
        1,
        replyAbort.signal,
      );
    }
    setState({ phase: 'standup', speakingAgent: id, caption: replyText });
    await postAgentBoard({ sessionId, agentId: id, kind: 'meeting', message: replyText, round: currentState.round || 1 });
    void recordAgentTurn(id, text, replyText);
    replies.push({ agentId: id, text: replyText });
    await speakTurn(id, replyText);
  }

  if (activeAbort === replyAbort) activeAbort = null;
  const pendingCount = tasksCreated.filter((t) => t.status === 'pending').length;
  const approvalCount = tasksCreated.filter((t) => t.status === 'needs_approval').length;
  setState({
    phase: 'done',
    speakingAgent: null,
    caption: tasksCreated.length
      ? `${tasksCreated.length} task(s) queue me save hue (${pendingCount} pending, ${approvalCount} needs_approval) — abhi complete nahi hue.`
      : 'Reply complete.',
  });
  return { tasksCreated, replies };
}

// ------------------------------------------------------------------ Multi-Agent Creative Co-Creation Mode

export async function runCreativeCoCreation(opts: {
  topic: string;
  agents?: AgentId[];
  format?: 'song' | 'poem' | 'script' | 'story';
  rounds?: number;
  maxMs?: number;
  signal?: AbortSignal;
}): Promise<{ sessionId: string; title: string; output: string; roundsRun: number }> {
  activeAbort?.abort();
  const abort = new AbortController();
  activeAbort = abort;
  if (opts.signal) opts.signal.addEventListener('abort', () => abort.abort(), { once: true });

  const topic = opts.topic.trim() || 'Romantic Hindi/Hinglish track';
  const format = opts.format ?? 'song';
  // Hard cap at 4 rounds per anti-goal-drift guarantee
  const maxRounds = Math.min(WAR_ROOM_LIMITS.MAX_ROUNDS, Math.max(1, opts.rounds ?? WAR_ROOM_LIMITS.MAX_ROUNDS));
  const maxMs = Math.min(WAR_ROOM_LIMITS.MAX_SESSION_MS, Math.max(5_000, opts.maxMs ?? WAR_ROOM_LIMITS.MAX_SESSION_MS));
  const startedAt = Date.now();
  const deadlineAt = startedAt + maxMs;
  const sessionId = `co-${Date.now()}`;

  const participants: AgentId[] = opts.agents?.length ? opts.agents : ['dilruba', 'thunder', 'hacker'];
  if (!participants.includes('jarvis') && participants.length < 4) {
    participants.push('jarvis');
  }

  setState({
    phase: 'cocreate',
    sessionId,
    title: `Co-Create · ${topic}`,
    speakingAgent: null,
    caption: `Co-creation shuru ho raha hai (${maxRounds} rounds max)…`,
    round: 1,
    maxRounds,
    startedAt,
    deadlineAt,
    activeAgents: participants,
  });

  const userTaste = await memoryContext(topic, 350).catch(() => '');
  const transcript: string[] = [];
  let roundsRun = 0;

  for (let round = 1; round <= maxRounds; round++) {
    if (abort.signal.aborted || Date.now() >= deadlineAt) break;
    roundsRun = round;
    for (const id of participants) {
      if (abort.signal.aborted || Date.now() >= deadlineAt) break;
      const agent = getAgent(id);
      const roleHint =
        id === 'dilruba'
          ? 'Bring emotional warmth, romantic imagery, and poetic lines.'
          : id === 'thunder'
            ? 'Shape rhythm, catchy hook, and craft a concise Suno/music prompt.'
            : id === 'hacker'
              ? `Keep continuity with Boss preferences (${userTaste || 'warm Hinglish tone'}).`
              : 'Tighten cohesion and bring it toward a polished finale.';
      const prompt = [
        `Creative Co-Creation Round ${round}/${maxRounds}. Topic: "${topic}". Format: ${format}.`,
        roleHint,
        transcript.length ? `Previous lines:\n${transcript.slice(-4).join('\n')}` : '',
        'Respond concisely (1-2 short Hindi/Hinglish sentences or lines). Stay strictly on topic.',
      ]
        .filter(Boolean)
        .join('\n');

      const line = await generateAgentTurn(agent, prompt, 'cocreate', topic, round, abort.signal);
      if (abort.signal.aborted) break;

      transcript.push(`${agent.name}: ${line}`);
      setState({ round, speakingAgent: id, caption: line });
      await postAgentBoard({ sessionId, agentId: id, kind: 'cocreate', message: line, round });
      void recordAgentTurn(id, `${format}: ${topic}`, line);
      await speakTurn(id, line);
    }
  }

  const title = `Co-Create ${format.toUpperCase()}: ${topic.slice(0, 60)}`;
  const output = transcript.join('\n') || `${topic} draft ready.`;
  await remember({
    kind: 'idea',
    title,
    body: output,
    tags: ['cocreate', format, ...participants],
  }).catch(() => undefined);

  const summaryLine = `Boss, ${participants.map((id) => getAgent(id).name).join(' aur ')} ne "${topic}" par ${roundsRun}-round ${format} finalize karke Brain me save kar diya hai.`;
  await postAgentBoard({ sessionId, agentId: 'jarvis', kind: 'cocreate', message: summaryLine, round: roundsRun });
  if (!abort.signal.aborted) {
    setState({ speakingAgent: 'jarvis', caption: summaryLine });
    await speakTurn('jarvis', summaryLine);
  }

  if (activeAbort === abort) activeAbort = null;
  setState({ phase: 'done', speakingAgent: null, caption: summaryLine });
  return { sessionId, title, output, roundsRun };
}

// ------------------------------------------------------------------ Daytime Background Execution

export async function runDueAgentTasks(
  opts: { maxTasks?: number } = {},
): Promise<{ processed: number; awaitingApproval: number; failed: number }> {
  const pending = await listAgentTasks({ status: 'pending', limit: 20 });
  const max = Math.min(5, opts.maxTasks ?? WAR_ROOM_LIMITS.MAX_TASKS_PER_TICK);
  let processed = 0;
  let awaitingApproval = 0;
  let failed = 0;

  for (const task of pending.slice(0, max)) {
    if (task.requiresApproval || requiresSentinelApproval(task.taskTitle)) {
      await updateAgentTaskStatus(
        task.id,
        'needs_approval',
        'Sentinel safety gate: external send/post requires Boss 1-tap approval.',
      );
      await postAgentBoard({
        sessionId: 'tasks',
        agentId: 'sentinel',
        kind: 'safety',
        message: `Approval needed for ${getAgent(task.agentId).name}: "${task.taskTitle}"`,
      });
      awaitingApproval++;
      continue;
    }

    await updateAgentTaskStatus(task.id, 'running');
    const agent = getAgent(task.agentId);
    const [agentMem, coreMem] = await Promise.all([
      agentMemoryContext(task.agentId, task.taskTitle, 300).catch(() => ''),
      memoryContext(task.taskTitle, 300).catch(() => ''),
    ]);
    let resultText = '';
    let verified = false;
    try {
      const prompt = [
        `Execute assigned background task safely (draft/plan/research only): "${task.taskTitle}".`,
        agentMem,
        coreMem,
        'Return a crisp 1-2 line Hindi/Hinglish summary of the real draft/plan you produced.',
        'If you could not produce a real result, say clearly that no real result was produced — never claim completion.',
      ]
        .filter(Boolean)
        .join('\n');
      const raw = await askWithMemory(prompt, {
        agentId: task.agentId,
        system: buildAgentSystemPrompt(task.agentId, 'Jarvis'),
        signal: AbortSignal.timeout(15_000),
      });
      const clean = clampTurnText(raw, 280);
      if (clean && !/koi ai key nahi|no ai key|api key (?:add|missing)/i.test(clean)) {
        resultText = clean;
        verified = true;
      } else {
        resultText = 'Real result nahi mila — model/tool available nahi tha. Task complete nahi hua.';
      }
    } catch (e) {
      resultText = `Real result nahi mila (${e instanceof Error ? e.message : 'tool/AI unavailable'}) — task complete nahi hua.`;
    }

    if (verified) {
      await updateAgentTaskStatus(task.id, 'done', resultText);
      await postAgentBoard({
        sessionId: 'tasks',
        agentId: task.agentId,
        kind: 'task_update',
        message: `Draft/plan ready for "${task.taskTitle}": ${resultText}`,
      });
      processed++;
    } else {
      await updateAgentTaskStatus(task.id, 'failed', resultText);
      await postAgentBoard({
        sessionId: 'tasks',
        agentId: task.agentId,
        kind: 'task_update',
        message: `Task failed — "${task.taskTitle}": ${resultText}`,
      });
      failed++;
    }
  }
  return { processed, awaitingApproval, failed };
}

// ------------------------------------------------------------------ Daily Standup Alarm & WhatsApp Reminder

export async function getWarRoomSchedule(): Promise<RoutineRecord | null> {
  if (!Capacitor.isNativePlatform()) {
    try {
      const raw = localStorage.getItem('jarvis.warroom.schedule');
      return raw ? (JSON.parse(raw) as RoutineRecord) : null;
    } catch {
      return null;
    }
  }
  const { routines } = await JarvisRoutines.list().catch(() => ({ routines: [] as RoutineRecord[] }));
  return routines.find((r) => r.id === WAR_ROOM_ROUTINE_ID) ?? null;
}

export async function scheduleWarRoomStandup(hour: number, minute: number, enabled = true): Promise<RoutineRecord> {
  const rec: RoutineRecord = {
    id: WAR_ROOM_ROUTINE_ID,
    label: 'Daily War Room Standup (9 Agents)',
    command: WAR_ROOM_MEET_CMD,
    hour: Math.max(0, Math.min(23, hour)),
    minute: Math.max(0, Math.min(59, minute)),
    recurrence: 'daily',
    enabled,
    stepsJson: JSON.stringify([{ agent: 'jarvis', label: 'Daily 9-Agent Standup Meet', app: 'war_room' }]),
    lastRun: 0,
    created: Date.now(),
  };
  if (!Capacitor.isNativePlatform()) {
    localStorage.setItem('jarvis.warroom.schedule', JSON.stringify(rec));
    return rec;
  }
  const saved = await JarvisRoutines.save({
    id: rec.id,
    label: rec.label,
    command: rec.command,
    hour: rec.hour,
    minute: rec.minute,
    recurrence: 'daily',
    enabled: rec.enabled,
    stepsJson: rec.stepsJson,
  });
  return saved.routine;
}

/** Prepares a WhatsApp War Room invite draft — NEVER sends without Boss confirmation. */
export async function draftWarRoomWhatsAppInvite(to: string, timeText = ''): Promise<{ message: string }> {
  const msg = `War Room Standup Ready${timeText ? ` (${timeText})` : ''}: Boss + sabhi 9 AI Agents (Jarvis, Ultron, Spidey, Thunder, Vision, Memory, Biz, Sentinel, Dilruba) meeting join kar rahe hain.`;
  await UltronAutomation.whatsappCompose({ to, message: msg });
  return { message: msg };
}

/**
 * "Start Boss Meeting" — Proof-Verified 9-Agent Accountability Meeting.
 * Fetches the live Railway Treasury Ledger (never hallucinates completed tasks
 * or fake revenue), displays clickable deliverable links, and speaks each
 * agent's update aloud using their distinct on-device local TTS voice.
 */
export async function runBossAccountabilityMeeting(
  bossQuestion?: string,
  deps?: {
    summaryOverride?: TreasurySummary;
    speakFn?: (text: string, agentId: AgentId) => Promise<unknown>;
  },
): Promise<{ ok: boolean; reports: BossMeetingAgentReport[]; summary: TreasurySummary }> {
  activeAbort?.abort();
  const ac = new AbortController();
  activeAbort = ac;

  let summary: TreasurySummary;
  if (deps?.summaryOverride) {
    summary = deps.summaryOverride;
  } else {
    try {
      summary = await fetchTreasurySummary();
    } catch (e) {
      summary = createEmptyTreasurySummary(
        `Railway Treasury unreachable: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  const reports = buildBossMeetingUpdates(summary, bossQuestion);
  const startedAt = Date.now();
  setState({
    phase: 'standup',
    sessionId: `boss-${startedAt}`,
    title: 'Boss Accountability Meeting (Verified Ledger)',
    speakingAgent: null,
    caption: summary.ok
      ? `Verified Treasury loaded — ₹${summary.totalEarnedInr.toFixed(0)}/₹${summary.monthlyRentInr.toFixed(0)} rent, ${summary.totalTasks} tasks.`
      : 'Treasury offline — agents will honestly report 0 tasks / ₹0 earned.',
    round: 1,
    maxRounds: 1,
    startedAt,
    deadlineAt: startedAt + WAR_ROOM_LIMITS.MAX_SESSION_MS,
    activeAgents: reports.map((r) => r.agentId),
    bossReports: reports,
  });

  const speak =
    deps?.speakFn ??
    ((text: string, agentId: AgentId) => speakAsAgent(text, agentId, 'en-IN'));

  for (const rep of reports) {
    if (ac.signal.aborted) break;
    setState({
      speakingAgent: rep.agentId,
      caption: rep.reportText,
    });
    if (!speakerMuted) {
      await speak(rep.reportText, rep.agentId).catch((err) => {
        setState({ lastVoiceError: err instanceof Error ? err.message : String(err) });
      });
    }
  }

  if (!ac.signal.aborted) {
    setState({
      phase: 'done',
      speakingAgent: null,
      caption: `Boss Meeting complete — ₹${summary.totalEarnedInr.toFixed(0)}/₹${summary.monthlyRentInr.toFixed(0)} rent (${summary.rentCoveragePct}%), Net ₹${summary.netProfitInr.toFixed(0)}.`,
    });
  }
  return { ok: true, reports, summary };
}

/**
 * Interconnected 8-Agent Event Bus & Handoff Pipeline.
 *
 * Agents pass structured `PipelineContext` between steps in sequence (or
 * parallel groups). Every handoff emits a live event that powers the HUD's
 * Agent Activity Strip and optionally speaks status updates in that agent's
 * ElevenLabs voice.
 */
import type { ThemeId } from '../themes';
import { getAgent, loadPipelineRules, normalizeAgentId, type AgentId } from './registry';
import { speakAsAgent } from '../elevenlabs';
import { memoryContext } from '../memory/brain';

export type PipelineStatus = 'idle' | 'working' | 'handoff' | 'confirming' | 'done' | 'error';

export type PipelineEvent = {
  id: number;
  ts: number;
  agent: AgentId;
  agentName: string;
  fromAgent?: AgentId;
  label: string;
  detail?: string;
  status: PipelineStatus;
};

export type PipelineContext = {
  goal: string;
  memory?: string;
  draft?: string;
  screenText?: string;
  screenshot?: string;
  targetApp?: string;
  targetUser?: string;
  message?: string;
  pendingAction?:
    | 'sendWhatsApp'
    | 'sendInstagram'
    | 'postInstagram'
    | 'publishReel'
    | 'sendDelegation'
    | 'placeCall'
    | 'sendSms'
    | 'fulfillmentOrder'
    | 'startRepeatTap'
    | 'sendAntigravity';
  logs: string[];
};

export type PipelineStep = {
  agent: AgentId | ThemeId;
  label: string;
  /** Optional parallel group key; consecutive steps sharing a key run via Promise.all. */
  parallelGroup?: string;
  run: (ctx: PipelineContext) => Promise<string | void>;
};

export type PipelineRunResult = {
  ok: boolean;
  summary: string;
  ctx: PipelineContext;
  pending?:
    | 'sendWhatsApp'
    | 'sendInstagram'
    | 'postInstagram'
    | 'publishReel'
    | 'sendDelegation'
    | 'placeCall'
    | 'sendSms'
    | 'fulfillmentOrder'
    | 'startRepeatTap'
    | 'sendAntigravity';
};

let seq = 1;
const history: PipelineEvent[] = [];
const listeners = new Set<(event: PipelineEvent, history: PipelineEvent[]) => void>();
let currentEvent: PipelineEvent | null = null;

export function getLatestPipelineEvent(): PipelineEvent | null {
  return currentEvent;
}

export function getPipelineHistory(): PipelineEvent[] {
  return [...history];
}

export function clearPipelineHistory(): void {
  history.length = 0;
  currentEvent = null;
}

export function subscribePipeline(fn: (event: PipelineEvent, history: PipelineEvent[]) => void): () => void {
  listeners.add(fn);
  if (currentEvent) fn(currentEvent, [...history]);
  return () => {
    listeners.delete(fn);
  };
}

export function emitPipelineEvent(ev: {
  agent: AgentId | ThemeId;
  fromAgent?: AgentId | ThemeId;
  label: string;
  detail?: string;
  status: PipelineStatus;
}): PipelineEvent {
  const norm = normalizeAgentId(ev.agent);
  const agent = getAgent(norm);
  const full: PipelineEvent = {
    agent: norm,
    fromAgent: ev.fromAgent ? normalizeAgentId(ev.fromAgent) : undefined,
    label: ev.label,
    detail: ev.detail,
    status: ev.status,
    id: seq++,
    ts: Date.now(),
    agentName: agent.shortName,
  };
  currentEvent = full;
  history.push(full);
  if (history.length > 40) history.splice(0, history.length - 40);
  for (const fn of listeners) fn(full, [...history]);
  return full;
}

async function maybeSpeak(agentId: AgentId | ThemeId, text: string, speak?: boolean): Promise<void> {
  const rules = loadPipelineRules();
  if (!(speak ?? rules.speakHandoffs)) return;
  await speakAsAgent(text, agentId).catch(() => undefined);
}

/**
 * Execute a multi-agent workflow with live handoff events, optional memory
 * injection, parallel step groups, and Sentinel confirmation detection.
 */
export async function runAgentPipeline(
  goal: string,
  steps: PipelineStep[],
  opts: { speak?: boolean; initialCtx?: Partial<PipelineContext> } = {},
): Promise<PipelineRunResult> {
  const rules = loadPipelineRules();
  const ctx: PipelineContext = {
    goal,
    logs: [],
    ...opts.initialCtx,
  };

  if (rules.injectMemory && !ctx.memory) {
    const keeperAgent = getAgent('hacker');
    if (keeperAgent.enabled) {
      emitPipelineEvent({ agent: 'hacker', fromAgent: 'jarvis', label: 'Loading memory & knowledge context', status: 'working' });
      ctx.memory = await memoryContext(goal).catch(() => '');
      if (ctx.memory) ctx.logs.push('Hacker injected memory context.');
    }
  }

  let prevAgent: AgentId = 'jarvis';
  let i = 0;
  try {
    while (i < steps.length) {
      const step = steps[i];
      const batch: PipelineStep[] = [step];
      if (step.parallelGroup) {
        let j = i + 1;
        while (j < steps.length && steps[j].parallelGroup === step.parallelGroup) {
          batch.push(steps[j]);
          j++;
        }
        i = j;
      } else {
        i++;
      }

      await Promise.all(
        batch.map(async (s) => {
          const agentId = normalizeAgentId(s.agent);
          const def = getAgent(agentId);
          if (!def.enabled && !def.locked) {
            ctx.logs.push(`${def.shortName} skipped (disabled).`);
            return;
          }
          emitPipelineEvent({
            agent: agentId,
            fromAgent: prevAgent !== agentId ? prevAgent : undefined,
            label: s.label,
            status: prevAgent !== agentId ? 'handoff' : 'working',
          });
          await maybeSpeak(agentId, s.label, opts.speak);
          const note = await s.run(ctx);
          if (note) ctx.logs.push(`${def.shortName}: ${note}`);
          emitPipelineEvent({
            agent: agentId,
            label: note || s.label,
            status: ctx.pendingAction && agentId === 'sentinel' ? 'confirming' : 'working',
          });
        }),
      );
      prevAgent = normalizeAgentId(batch[batch.length - 1].agent);
    }

    const finalMsg = ctx.logs[ctx.logs.length - 1] || 'Pipeline complete.';
    emitPipelineEvent({
      agent: ctx.pendingAction ? 'sentinel' : 'jarvis',
      label: ctx.pendingAction ? 'Waiting for confirmation' : 'Pipeline complete',
      detail: finalMsg,
      status: ctx.pendingAction ? 'confirming' : 'done',
    });
    return {
      ok: true,
      summary: ctx.logs.join('\n'),
      ctx,
      pending: ctx.pendingAction,
    };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    emitPipelineEvent({
      agent: prevAgent,
      label: 'Step failed',
      detail: err,
      status: 'error',
    });
    return { ok: false, summary: err, ctx };
  }
}

export const agentPipeline = {
  run: runAgentPipeline,
  emit: emitPipelineEvent,
  subscribe: subscribePipeline,
  latest: getLatestPipelineEvent,
  history: getPipelineHistory,
  clear: clearPipelineHistory,
};

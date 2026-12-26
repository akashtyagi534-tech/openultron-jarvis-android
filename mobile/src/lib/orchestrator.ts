/**
 * Module 4, web side: one place that decides where a question goes.
 *
 *  - Cloud reasoning goes straight to Gemini/OpenRouter (or any configured
 *    provider key) through the same route list the HUD uses.
 *  - App bridging opens AntiGem, Gemini or ChatGPT and drives it through the
 *    accessibility service (native side, best effort).
 *  - Vision questions attach a screenshot or camera frame.
 *
 * Keys never leave the phone except to the provider the user chose.
 */
import { answer, pcKeys, routes, type Route } from './brain';
import { askLiveBrain, loadPool, verifyAnswerClaims } from './ai/router';
import { getSpecialistSubRole, type SpecialistRoleId } from './agents/specialistRoles';
import { assistantIdentityPrompt, extractStructuredAction, stripVendorSelfIntro, userAskedBackendApi, type StructuredToolAction } from './identity';
import { loadJarvisSettings } from './jarvis-settings';
import { loadExtendedPrefs } from './jarvis-prefs';
import { loadLink } from './phone';
import { memoryContext, rememberTurn } from './memory/brain';
import { permanentMemoryContext } from './memory/permanentMemory';
import { buildAgentSystemPrompt, getActiveAgentId, normalizeAgentId, type AgentId } from './agents/registry';
import { agentMemoryContext, recordAgentTurn } from './agents/agentMemory';
import { formatContextWindow, pushContextTurn } from './agents/contextBuffer';
import { searchKnowledgeContext } from './knowledge/rag';
import type { ThemeId } from './themes';
import { UltronAutomation, type AutomationStatus, type LocatorStrategy, type NativeExecutionIncident, type ProLiveStep, type TargetApp } from '../plugins/automation';
import { UltronScreen, type ScreenShot } from '../plugins/screen';

export type { LocatorStrategy };

/** ARTEMIS-inspired execution profiles: Flash (fast reactive default) vs Pro (checklist + verification). */
export type ExecutionProfile = 'flash' | 'pro';

/** Recorded execution incident carried in the active turn's context until a later action succeeds. */
export type ExecutionIncident = {
  step: string;
  target: string;
  reason: string;
  kind?: 'safety_net' | 'exec_error' | 'verify_failed';
  strategy?: LocatorStrategy;
  consecutiveFailures: number;
  at: number;
};

export type StepChecklistItem = {
  index: number;
  step: string;
  action: ProLiveStep['action'];
  target: string;
  postCondition: string;
  status: 'pending' | 'running' | 'verified' | 'failed' | 'skipped';
  evidence?: string;
  strategy?: LocatorStrategy;
};

export type ProChecklistState = {
  goal: string;
  profile: 'pro';
  items: StepChecklistItem[];
  verifiedCount: number;
  finalGoalPassed: boolean;
  finalNote: string;
};

const MULTI_STEP_CUE_RE =
  /(?:,|;|।\s*\S|\b(?:aur|and|then|phir|fir|uske\s+baad|iske\s+baad|baad\s+me(?:in)?)\b.*\b(?:open|kholo|click|tap|dabao|type|likho|send|bhejo|scroll|search)\b)/i;

/**
 * Select Flash (default reactive observe-and-act, zero planning overhead) or
 * Pro (multi-step checklist + post-condition verification + final goal check).
 */
export function selectExecutionProfile(input: {
  command?: string;
  stepsCount?: number;
  hasMultiStep?: boolean;
  explicit?: ExecutionProfile;
}): ExecutionProfile {
  if (input.explicit) return input.explicit;
  if (input.hasMultiStep || (input.stepsCount ?? 0) >= 2) return 'pro';
  const cmd = (input.command ?? '').trim();
  if (cmd && MULTI_STEP_CUE_RE.test(cmd)) return 'pro';
  return 'flash';
}

/** Deterministic fallback progression so a failed locator never repeats blindly. */
export function nextFallbackStrategy(incident: Pick<ExecutionIncident, 'strategy'> | null | undefined): LocatorStrategy {
  switch (incident?.strategy) {
    case 'resource_id':
      return 'text_desc';
    case 'text_desc':
      return 'coordinate';
    case 'coordinate':
      return 'coordinate';
    default:
      return 'resource_id';
  }
}

/** Open or escalate an execution incident, incrementing consecutiveFailures if one is already active. */
export function recordIncident(
  previous: ExecutionIncident | null | undefined,
  input: {
    step: string;
    target: string;
    reason: string;
    kind?: ExecutionIncident['kind'];
    strategy?: LocatorStrategy;
    at?: number;
  },
): ExecutionIncident {
  const consecutiveFailures = previous ? previous.consecutiveFailures + 1 : 1;
  return {
    step: input.step.trim() || 'action',
    target: input.target.trim() || 'screen',
    reason: input.reason.trim() || 'Action failed without details.',
    kind: input.kind ?? 'exec_error',
    strategy: input.strategy ?? 'resource_id',
    consecutiveFailures,
    at: input.at ?? Date.now(),
  };
}

/** Convert a native Android incident payload into the orchestrator's ExecutionIncident shape. */
export function fromNativeIncident(
  previous: ExecutionIncident | null | undefined,
  native: NativeExecutionIncident | null | undefined,
): ExecutionIncident | null {
  if (!native || !native.reason) return null;
  return recordIncident(previous, {
    step: native.step || 'native_action',
    target: native.target || 'screen',
    reason: native.reason,
    kind: native.kind || 'exec_error',
    strategy: native.strategy || 'resource_id',
    at: native.at || Date.now(),
  });
}

/** Clear an open incident when a subsequent action succeeds; returns a short closed summary if one was open. */
export function clearIncidentOnSuccess(previous: ExecutionIncident | null | undefined): {
  incident: null;
  closedNote: string | null;
} {
  if (!previous) return { incident: null, closedNote: null };
  return {
    incident: null,
    closedNote: `Recovered from prior incident on "${previous.target}" (${previous.step}).`,
  };
}

/** Ephemeral prompt block injected ONLY while an incident is active (never saved to long-term memory). */
export function formatIncidentContext(incident: ExecutionIncident | null | undefined): string {
  if (!incident) return '';
  const fallback = nextFallbackStrategy(incident);
  return [
    'ACTIVE EXECUTION INCIDENT (do NOT claim "Ho gaya" until resolved):',
    `- Step: ${incident.step}`,
    `- Target: ${incident.target}`,
    `- Reason: ${incident.reason}`,
    `- Kind: ${incident.kind ?? 'exec_error'}`,
    `- Last strategy: ${incident.strategy ?? 'resource_id'}`,
    `- Consecutive failures: ${incident.consecutiveFailures}`,
    `- Next recommended fallback strategy: ${fallback}`,
  ].join('\n');
}

function defaultPostCondition(step: ProLiveStep): string {
  switch (step.action) {
    case 'OPEN_WHATSAPP':
      return 'Target app (WhatsApp) is active in foreground';
    case 'FIND_AND_CLICK':
      return `Target "${step.text}" selected / chat header matched`;
    case 'TYPE_IN_BOX':
      return step.box === 'search' ? 'Search box populated with query' : 'Message composer populated';
    case 'CLICK_SEND':
      return 'Composer cleared after send button click';
    case 'BACK':
      return 'Screen navigated back (signature changed)';
    case 'HOME':
      return 'Returned to home screen';
    case 'SCROLL_DOWN':
    case 'SCROLL_UP':
      return 'Scrollable view moved (signature changed)';
  }
}

function stepTargetLabel(step: ProLiveStep, fallbackContact = ''): string {
  switch (step.action) {
    case 'OPEN_WHATSAPP':
      return 'WhatsApp';
    case 'FIND_AND_CLICK':
      return step.text;
    case 'TYPE_IN_BOX':
      return step.box === 'search' ? `search:${step.text}` : `composer:${step.text}`;
    case 'CLICK_SEND':
      return fallbackContact ? `send:${fallbackContact}` : 'send';
    default:
      return step.action.toLowerCase();
  }
}

/** Build the lightweight in-memory Pro Mode checklist for a multi-step workflow. */
export function createProChecklist(goal: string, steps: ProLiveStep[], contact = ''): ProChecklistState {
  const items: StepChecklistItem[] = steps.map((step, i) => ({
    index: i,
    step: `Step ${i + 1}/${steps.length}: ${step.action}`,
    action: step.action,
    target: stepTargetLabel(step, contact),
    postCondition: defaultPostCondition(step),
    status: 'pending',
  }));
  return {
    goal: goal.trim(),
    profile: 'pro',
    items,
    verifiedCount: 0,
    finalGoalPassed: false,
    finalNote: '',
  };
}

/** Record verified or failed post-condition evidence for a checklist step. */
export function updateProChecklistStep(
  checklist: ProChecklistState,
  index: number,
  ok: boolean,
  opts: { evidence?: string; strategy?: LocatorStrategy } = {},
): ProChecklistState {
  const items = checklist.items.map((item, i) => {
    if (i !== index) return item;
    return {
      ...item,
      status: (ok ? 'verified' : 'failed') as StepChecklistItem['status'],
      ...(opts.evidence ? { evidence: opts.evidence } : {}),
      ...(opts.strategy ? { strategy: opts.strategy } : {}),
    };
  });
  const verifiedCount = items.filter((it) => it.status === 'verified').length;
  return { ...checklist, items, verifiedCount };
}

/**
 * Exit final goal check before allowing "Ho gaya." / "Bhej diya.".
 * Never returns passed=true when any step failed, remained pending, or lacked
 * verified post-condition (especially composer cleared after CLICK_SEND).
 */
export function verifyProFinalGoal(
  checklist: ProChecklistState,
  extra: { sent?: boolean; failReason?: string } = {},
): { passed: boolean; message: string; checklist: ProChecklistState } {
  const failed = checklist.items.find((it) => it.status === 'failed');
  if (failed) {
    const msg = extra.failReason?.trim()
      || `${failed.target} verify nahi hua (${failed.postCondition}) — kripya manually check karein.`;
    return {
      passed: false,
      message: msg,
      checklist: { ...checklist, finalGoalPassed: false, finalNote: msg },
    };
  }
  const hasSend = checklist.items.some((it) => it.action === 'CLICK_SEND');
  if (hasSend && extra.sent === false) {
    const msg = 'Message type ho gaya, par send verify nahi hua — WhatsApp me check karein.';
    return {
      passed: false,
      message: msg,
      checklist: { ...checklist, finalGoalPassed: false, finalNote: msg },
    };
  }
  const unverified = checklist.items.find((it) => it.status !== 'verified');
  if (unverified) {
    const msg = extra.failReason?.trim()
      || `${unverified.step} verify nahi hua (${unverified.postCondition}) — kripya manually check karein.`;
    return {
      passed: false,
      message: msg,
      checklist: { ...checklist, finalGoalPassed: false, finalNote: msg },
    };
  }
  const okMsg = hasSend && extra.sent ? 'Bhej diya.' : 'Ho gaya.';
  return {
    passed: true,
    message: okMsg,
    checklist: { ...checklist, finalGoalPassed: true, finalNote: okMsg },
  };
}

type Msg = { role: string; content: string };

const NO_KEY =
  'Koi AI key nahi hai. Settings me free OpenRouter, NVIDIA ya Google Gemini key add karo.';

function withIdentity(system?: string): string {
  const id = assistantIdentityPrompt(loadJarvisSettings().assistantName);
  const extra = (system ?? '').trim();
  if (!extra) return id;
  if (extra.includes(id)) return extra;
  return `${id}\n\n${extra}`;
}

async function collect(route: Route, messages: Msg[], image: string | null, signal: AbortSignal): Promise<string> {
  let out = '';
  for await (const chunk of answer(route, messages, image, signal)) out += chunk;
  return out.trim();
}

/** Ask the phone's configured cloud models, trying each in order. */
export async function askCloud(prompt: string, opts: { system?: string; image?: string | null; signal?: AbortSignal } = {}): Promise<string> {
  const assistantName = loadJarvisSettings().assistantName;
  const messages: Msg[] = [
    { role: 'system', content: withIdentity(opts.system) },
    { role: 'user', content: prompt },
  ];
  const list = routes(loadLink(), pcKeys(), messages, opts.image ?? null, false);
  if (!list.length) throw new Error(NO_KEY);
  const signal = opts.signal ?? AbortSignal.timeout(90_000);
  let last: unknown = null;
  for (const route of list) {
    try {
      const raw = await collect(route, messages, opts.image ?? null, signal);
      return stripVendorSelfIntro(raw, assistantName, userAskedBackendApi(prompt));
    } catch (e) {
      last = e;
      if (signal.aborted) break;
    }
  }
  throw last instanceof Error ? last : new Error(String(last ?? 'The AI did not answer.'));
}

/** Screenshot -> OCR text + JPEG. Never stored. */
export const captureScreen = (): Promise<ScreenShot> => UltronScreen.capture();

/** Ask the vision model about a screenshot or camera frame. */
export const askAboutImage = (prompt: string, image: string): Promise<string> =>
  askCloud(prompt, {
    image,
    system:
      'You are looking at a screenshot or camera frame. ' +
      'Answer only from what is visible, say when something is unclear, and keep it short unless asked.',
  });

export const automationStatus = (): Promise<AutomationStatus> => UltronAutomation.status();

/** Open AntiGem / Gemini / ChatGPT and drive it through accessibility. */
export const askApp = (app: TargetApp, prompt: string): Promise<{ text: string; screen: string }> =>
  UltronAutomation.askApp({ app, prompt });

export const openApp = (app: TargetApp): Promise<void> => UltronAutomation.openApp({ app });

/** Read the current screen through accessibility (no screenshot needed). */
export const readScreen = (): Promise<{ text: string; pkg: string }> => UltronAutomation.screenText();

/** Latest notifications, newest first. */
export const recentNotifications = (pkg = '', limit = 50) =>
  UltronAutomation.notifications({ pkg, limit });

/**
 * Privacy Mode local/offline LLM call (Termux Ollama / llama.cpp / OpenAI-compatible).
 * Never sends data to any cloud endpoint.
 */
export async function askLocalLlm(
  prompt: string,
  opts: { system?: string; signal?: AbortSignal; endpoint?: string; model?: string } = {},
): Promise<string> {
  const prefs = loadExtendedPrefs();
  const base = (opts.endpoint ?? prefs.localEndpoint).replace(/\/+$/, '');
  const model = opts.model ?? prefs.localModel;
  const messages = [
    ...(opts.system ? [{ role: 'system', content: opts.system }] : []),
    { role: 'user', content: prompt },
  ];
  const signal = opts.signal ?? AbortSignal.timeout(45_000);

  // Try OpenAI-compatible /v1/chat/completions first (llama.cpp server & Ollama v0.1.24+).
  try {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, temperature: 0.6 }),
      signal,
    });
    if (res.ok) {
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (text) return text;
    }
  } catch {
    // Fall through to native Ollama /api/chat.
  }

  try {
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, stream: false }),
      signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { message?: { content?: string } };
    const text = data.message?.content?.trim();
    if (!text) throw new Error('Empty local LLM reply');
    return text;
  } catch (e) {
    throw new Error(
      `Privacy Mode local LLM (${base}) reachable nahi hai. Termux/Ollama start karo ya Settings me Cloud Mode chuno. (${e instanceof Error ? e.message : String(e)})`,
    );
  }
}

/**
 * Runs the Dual-Brain / Cloud-First router AND extracts any structured tool
 * action JSON BEFORE stripping raw JSON so chat/TTS never leaks raw JSON.
 */
export async function askWithMemoryWithAction(
  prompt: string,
  opts: {
    system?: string;
    image?: string | null;
    signal?: AbortSignal;
    agentId?: AgentId | ThemeId;
    specialistRole?: SpecialistRoleId;
    incident?: ExecutionIncident | null;
    profile?: ExecutionProfile;
  } = {},
): Promise<{ text: string; action: StructuredToolAction | null; sources: string[]; verificationNote?: string }> {
  const activeId = normalizeAgentId(opts.agentId ?? getActiveAgentId());
  const specialist = opts.specialistRole ? getSpecialistSubRole(opts.specialistRole) : null;
  const [sharedCtx, permCtx, agentCtx, shortCtx, rag] = await Promise.all([
    memoryContext(prompt, 500).catch(() => ''),
    permanentMemoryContext(prompt, 750).catch(() => ''),
    agentMemoryContext(activeId, prompt, 600).catch(() => ''),
    formatContextWindow(1400).catch(() => ''),
    searchKnowledgeContext(prompt, activeId, 900).catch(() => ({ context: '', sources: [] as string[] })),
  ]);
  const agentPersona = buildAgentSystemPrompt(activeId, loadJarvisSettings().assistantName);
  const incidentCtx = formatIncidentContext(opts.incident);
  const system = withIdentity(
    [agentPersona, specialist?.systemPrompt, opts.system, incidentCtx, permCtx, shortCtx, rag.context, agentCtx, sharedCtx]
      .filter(Boolean)
      .join('\n\n'),
  );
  const ext = loadExtendedPrefs();
  const routingMode = specialist?.preferredRouting ?? ext.aiRoutingMode;
  let raw: string;
  let groundedSources: string[] = [];
  if (ext.brainMode === 'privacy') {
    raw = await askLocalLlm(prompt, { system, signal: opts.signal });
  } else {
    const pool = await loadPool().catch(() => []);
    if (pool.length) {
      try {
        // Live Brain: Gemini + Google Search grounding for live queries (news,
        // weather, prices, tenders); falls back to the normal cloud-first router.
        const live = await askLiveBrain(prompt, { system, image: opts.image ?? null, routingMode });
        raw = live.text;
        groundedSources = live.sources;
      } catch (poolError) {
        try {
          raw = await askCloud(prompt, { ...opts, system });
        } catch {
          throw poolError;
        }
      }
    } else {
      raw = await askCloud(prompt, { ...opts, system });
    }
  }
  const action = extractStructuredAction(raw);
  let text = stripVendorSelfIntro(raw, loadJarvisSettings().assistantName, userAskedBackendApi(prompt));
  let verificationNote = '';
  if (ext.verifyClaims && text && !action && ext.brainMode !== 'privacy') {
    const check = await verifyAnswerClaims(prompt, text);
    if (!check.verified && check.note) {
      verificationNote = check.note;
      text = `${text}\n\n[${check.note}]`;
    }
  }
  pushContextTurn('user', prompt);
  if (text) {
    pushContextTurn('assistant', text, activeId);
    void rememberTurn(prompt, text);
    void recordAgentTurn(activeId, prompt, text);
  }
  // Merge RAG sources with live Google Search grounding sources (deduped).
  const sources = [...new Set([...rag.sources, ...groundedSources])];
  return { text, action, sources, ...(verificationNote ? { verificationNote } : {}) };
}

/**
 * The main agent entry point: honours Dual Brain Mode (Privacy local LLM vs
 * Cloud multi-key failover), injects relevant memories, and strips vendor
 * self-introductions plus any raw tool-action JSON.
 */
export async function askWithMemory(
  prompt: string,
  opts: {
    system?: string;
    image?: string | null;
    signal?: AbortSignal;
    agentId?: AgentId | ThemeId;
    specialistRole?: SpecialistRoleId;
    incident?: ExecutionIncident | null;
    profile?: ExecutionProfile;
  } = {},
): Promise<string> {
  const { text } = await askWithMemoryWithAction(prompt, opts);
  return text;
}

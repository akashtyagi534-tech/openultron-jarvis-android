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
import { UltronAutomation, type AutomationStatus, type TargetApp } from '../plugins/automation';
import { UltronScreen, type ScreenShot } from '../plugins/screen';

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
  opts: { system?: string; image?: string | null; signal?: AbortSignal; agentId?: AgentId | ThemeId; specialistRole?: SpecialistRoleId } = {},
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
  const system = withIdentity(
    [agentPersona, specialist?.systemPrompt, opts.system, permCtx, shortCtx, rag.context, agentCtx, sharedCtx]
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
  opts: { system?: string; image?: string | null; signal?: AbortSignal; agentId?: AgentId | ThemeId; specialistRole?: SpecialistRoleId } = {},
): Promise<string> {
  const { text } = await askWithMemoryWithAction(prompt, opts);
  return text;
}

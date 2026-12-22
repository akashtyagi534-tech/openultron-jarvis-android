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
import { askRouted, loadPool } from './ai/router';
import { assistantIdentityPrompt, stripVendorSelfIntro, userAskedBackendApi } from './identity';
import { loadJarvisSettings } from './jarvis-settings';
import { loadLink } from './phone';
import { memoryContext, rememberTurn } from './memory/brain';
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
 * The main agent entry point: asks the AI with relevant memories injected,
 * then quietly remembers the exchange for next time.
 */
export async function askWithMemory(
  prompt: string,
  opts: { system?: string; image?: string | null; signal?: AbortSignal } = {},
): Promise<string> {
  const context = await memoryContext(prompt).catch(() => '');
  const system = withIdentity([opts.system, context].filter(Boolean).join('\n\n'));
  let text: string;
  const pool = await loadPool().catch(() => []);
  if (pool.length) {
    // The multi-key pool rotates across providers and fails over on errors.
    // If every pooled key fails and the older routes exist, those are tried too.
    try {
      text = (await askRouted(prompt, { system, image: opts.image ?? null })).text;
    } catch (poolError) {
      try {
        text = await askCloud(prompt, { ...opts, system });
      } catch {
        throw poolError;
      }
    }
  } else {
    text = await askCloud(prompt, { ...opts, system });
  }
  text = stripVendorSelfIntro(text, loadJarvisSettings().assistantName, userAskedBackendApi(prompt));
  void rememberTurn(prompt, text);
  return text;
}

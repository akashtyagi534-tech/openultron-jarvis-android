/**
 * Autonomous Gemini & Internet Fallback:
 *  - When Jarvis does not understand a command, lacks a skill, or hits an error,
 *    it searches the live web and/or asks Google Gemini (`com.google.android.apps.bard`)
 *    via AccessibilityService + Screen Vision, speaks the answer back, and saves
 *    an upgrade research report draft (user approves before any PR/merge).
 */
import { UltronAutomation } from '../../plugins/automation';
import { readScreen } from '../orchestrator';
import { remember } from '../memory/brain';
import { webSearch, researchUpgrades, type ResearchReport } from './research';
import { extractStructuredAction, stripVendorSelfIntro, type StructuredToolAction } from '../identity';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { loadJarvisSettings } from '../jarvis-settings';
import { agentPipeline } from '../agents/pipeline';

export type FallbackResult = {
  text: string;
  source: 'gemini' | 'web' | 'none';
  action?: StructuredToolAction | null;
  upgradeReport?: ResearchReport;
};

const short = (s: string, n = 450): string => (s.length > n ? `${s.slice(0, n)}…` : s);

export async function runGeminiWebFallback(
  query: string,
  opts: { allowUpgradeDraft?: boolean; onStatus?: (s: string) => void } = {},
): Promise<FallbackResult> {
  const owner = loadExtendedPrefs().ownerTitle || 'Boss';
  const aname = loadJarvisSettings().assistantName || 'Jarvis';
  const q = query.trim();

  agentPipeline.emit({ agent: 'jarvis', label: 'Unknown task — Gemini/Web fallback', status: 'handoff' });
  opts.onStatus?.(`${owner}, web & Gemini se check kar raha hoon…`);

  // Step 1: live Web Search (keyless DuckDuckGo or configured search endpoint)
  const webHits = await webSearch(q).catch(() => []);

  // Step 2: Try Google Gemini app bridge if Accessibility is active
  let geminiText = '';
  const st = await UltronAutomation.status().catch(() => null);
  if (st?.accessibility) {
    agentPipeline.emit({ agent: 'thunder', fromAgent: 'jarvis', label: 'Asking Google Gemini app', status: 'working' });
    try {
      const res = await UltronAutomation.askApp({
        app: 'gemini',
        prompt: `Short Hindi/Hinglish answer do (max 3 lines) for: ${q}`,
      });
      geminiText = (res.text || '').trim();
      if (!geminiText) {
        const scr = await readScreen().catch(() => null);
        geminiText = scr?.text?.slice(0, 400) ?? '';
      }
    } catch {
      geminiText = '';
    }
  }

  let answer = '';
  let source: FallbackResult['source'] = 'none';
  if (geminiText) {
    source = 'gemini';
    answer = stripVendorSelfIntro(short(geminiText, 500), aname);
  } else if (webHits.length) {
    source = 'web';
    const top = webHits
      .slice(0, 3)
      .map((h) => `• ${h.title}: ${short(h.summary, 140)}`)
      .join('\n');
    answer = `${owner}, web search se yeh mila:\n${top}`;
  } else {
    answer = `${owner}, mujhe live web ya Gemini se jawab nahi mila. Accessibility on karke dobara try karo, ya Settings me Search/AI key check karo.`;
  }

  const action = extractStructuredAction(answer);
  await remember({
    kind: 'note',
    title: `Fallback (${source}): ${q.slice(0, 60)}`,
    body: answer,
  }).catch(() => undefined);

  // Step 3: Optionally prepare a Hindi Upgrade Report draft for approval (never auto-merged)
  let upgradeReport: ResearchReport | undefined;
  if (opts.allowUpgradeDraft) {
    try {
      upgradeReport = await researchUpgrades(q);
      agentPipeline.emit({ agent: 'doom', fromAgent: 'jarvis', label: 'Upgrade report drafted (approval needed)', status: 'done' });
    } catch {
      upgradeReport = undefined;
    }
  }

  return { text: answer, source, action, upgradeReport };
}

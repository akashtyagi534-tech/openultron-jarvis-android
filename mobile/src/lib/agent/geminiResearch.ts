/**
 * Autonomous Gemini Self-Upgrade Research Agent:
 *  Voice command: "Gemini mein jaake apne aap ko upgrade karne ke features dhoondho"
 *  1. Launches Google Gemini app (`com.google.android.apps.bard`)
 *  2. Types upgrade research question & taps Send via Accessibility
 *  3. Waits/polls & scrolls to collect Gemini's answer (AccessibilityNodeInfo +
 *     MediaProjection Screen Vision fallback)
 *  4. Summarizes top 3-5 ideas via active AI router, saves as a draft note in
 *     SQLite Brain (NEVER auto-merges or pushes code without Boss approval).
 */
import { UltronAutomation } from '../../plugins/automation';
import { remember } from '../memory/brain';
import { askAboutImage, askWithMemory, captureScreen, readScreen } from '../orchestrator';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { getActiveAgentId } from './../agents/registry';

const DEFAULT_PROMPT =
  'Give 5 practical, high-impact upgrade features for an Android hands-free voice AI assistant (like Jarvis) using Capacitor, AccessibilityService, MediaProjection, ElevenLabs TTS, and SQLite RAG. Keep each idea concise.';

export async function runGeminiUpgradeResearch(
  topic = '',
  onStatus?: (s: string) => void,
): Promise<{ summary: string; savedTitle: string }> {
  const owner = loadExtendedPrefs().ownerTitle || 'Boss';
  const prompt = topic.trim()
    ? `Give 5 practical Android Jarvis AI assistant upgrade ideas focused on: ${topic.trim()}`
    : DEFAULT_PROMPT;

  let rawCollected = '';
  onStatus?.('Google Gemini app open kar raha hoon…');
  try {
    const res = await UltronAutomation.askApp({ app: 'gemini', prompt });
    rawCollected = (res?.text || res?.screen || '').trim();
    // Poll and scroll up to 2 times if Gemini's response is still streaming or cut off.
    for (let pass = 0; pass < 2 && rawCollected.length < 360; pass++) {
      await UltronAutomation.scrollDown().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 1100));
      const more = await readScreen().catch(() => null);
      if (more?.text && !rawCollected.includes(more.text.slice(0, 40))) {
        rawCollected = `${rawCollected}\n${more.text}`.trim();
      }
    }
  } catch {
    onStatus?.('Accessibility se text nahi mila — MediaProjection Screen Vision try kar raha hoon…');
    try {
      const shot = await captureScreen();
      if (shot?.image) {
        rawCollected = await askAboutImage(
          'Read the visible Gemini answer about Android AI assistant upgrades and list key bullet points.',
          shot.image,
        );
      }
    } catch {
      /* fall back to live AI router synthesis below */
    }
  }

  // Secondary MediaProjection fallback even if askApp returned almost empty text.
  if (rawCollected.length < 60) {
    try {
      const shot = await captureScreen();
      if (shot?.image) {
        const visionText = await askAboutImage(
          'Read the Gemini reply visible on screen about Jarvis Android upgrades.',
          shot.image,
        );
        if (visionText) rawCollected = `${rawCollected}\n${visionText}`.trim();
      }
    } catch {
      /* ignore */
    }
  }

  let body = '';
  try {
    body = await askWithMemory(
      rawCollected.length >= 40
        ? `Summarize the top 3-5 Android Jarvis upgrade ideas below in short Hindi/Hinglish bullets:\n\n${rawCollected.slice(0, 2400)}`
        : `${prompt}\nReply with top 3-5 concise Hindi/Hinglish bullet ideas.`,
      { agentId: getActiveAgentId() },
    );
  } catch {
    body = rawCollected.slice(0, 480) || 'Gemini se fresh response nahi mila — dubara try karein ya Accessibility/Screen Vision on karein.';
  }

  const summary = `${owner}, yeh naye upgrades kar sakte hain:\n${body}\n(Sentinel ON: Draft SQLite Brain me save hua — approval ke bina code change nahi hoga.)`;
  const savedTitle = `Gemini Upgrade Ideas${topic.trim() ? `: ${topic.trim().slice(0, 40)}` : ''}`;
  await remember({
    kind: 'idea',
    title: savedTitle,
    body: summary,
    tags: ['self-upgrade', 'gemini', 'draft'],
  }).catch(() => undefined);

  return { summary, savedTitle };
}

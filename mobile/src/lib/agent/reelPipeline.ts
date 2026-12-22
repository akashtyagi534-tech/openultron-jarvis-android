/**
 * 4-Step Autonomous Reel / YouTube Shorts Posting Pipeline:
 *  1. Research & Prompt Writer (Thunder + Memory): web trends -> viral prompt,
 *     caption & hashtags saved to SQLite Brain.
 *  2. Video Generation (Thunder + Vision): tries CinePop AI backend if
 *     configured, otherwise opens Google Gemini (`com.google.android.apps.bard`)
 *     via AccessibilityService + Screen Vision.
 *  3. Upload Preparation (Spidey): opens Instagram or YouTube, copies caption
 *     + hashtags, and navigates toward Create/Reel/Shorts.
 *  4. Safety Confirmation Gate (Sentinel): NEVER taps public Post/Share/Publish
 *     until the user approves by voice ("Haan / Post kar do") or 1-tap button.
 */
import { UltronAutomation } from '../../plugins/automation';
import { askWithMemory, readScreen } from '../orchestrator';
import { remember } from '../memory/brain';
import { webSearch } from './research';
import { agentPipeline } from '../agents/pipeline';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { runIntegration, loadIntegrationConfig } from '../workflows/integrations';

export type ReelPlatform = 'instagram' | 'youtube';

export type ReelPipelineResult = {
  text: string;
  caption: string;
  prompt: string;
  pending: 'postInstagram' | 'publishReel';
};

const short = (s: string, n = 240): string => (s.length > n ? `${s.slice(0, n)}…` : s);

export async function runReelPipeline(
  topic: string,
  platform: ReelPlatform = 'instagram',
  onStatus?: (s: string) => void,
): Promise<ReelPipelineResult> {
  const owner = loadExtendedPrefs().ownerTitle || 'Boss';
  const cleanTopic = topic.trim() || 'trending tech tips';
  const appLabel = platform === 'youtube' ? 'YouTube Shorts' : 'Instagram Reel';

  let generatedPrompt = '';
  let generatedCaption = '';

  const res = await agentPipeline.run(`Create & stage ${appLabel}: ${cleanTopic}`, [
    {
      agent: 'thunder',
      label: `Trending ideas & prompt likh raha hoon (${cleanTopic})`,
      run: async (ctx) => {
        onStatus?.(`${cleanTopic} par trends research ho rahi hai…`);
        const hits = await webSearch(`${cleanTopic} trending reel short ideas`).catch(() => []);
        const context = hits
          .slice(0, 4)
          .map((h) => `- ${h.title}: ${short(h.summary, 110)}`)
          .join('\n');

        let packageText = '';
        try {
          packageText = await askWithMemory(
            `Topic: ${cleanTopic}\nPlatform: ${appLabel}\nTrends:\n${context || '(no live hits)'}\n\n` +
              'Return JSON only: {"video_prompt":"...","caption":"...","hashtags":"#tag1 #tag2 #tag3"} in punchy Hindi/Hinglish.',
            { system: 'You are Thunder, a viral short-video producer. Output compact JSON only.' },
          );
        } catch {
          packageText = '';
        }
        try {
          const m = packageText.match(/\{[\s\S]*\}/);
          const obj = m ? (JSON.parse(m[0]) as Record<string, string>) : {};
          generatedPrompt = obj.video_prompt || `Create an energetic 15-second vertical 9:16 video about ${cleanTopic} with bold Hindi subtitles.`;
          generatedCaption = [obj.caption || `${cleanTopic} — zaroor dekho!`, obj.hashtags || '#trending #reels #jarvis #ai'].join('\n');
        } catch {
          generatedPrompt = `Create an energetic 15-second vertical 9:16 video about ${cleanTopic} with bold Hindi subtitles.`;
          generatedCaption = `${cleanTopic} — dekhiye yeh kamaal ka update!\n#trending #reels #${cleanTopic.replace(/[^a-zA-Z0-9]/g, '').slice(0, 14) || 'ai'}`;
        }
        ctx.draft = generatedPrompt;
        ctx.message = generatedCaption;
        await remember({
          kind: 'idea',
          title: `${appLabel}: ${cleanTopic}`,
          body: `PROMPT:\n${generatedPrompt}\n\nCAPTION:\n${generatedCaption}`,
          tags: ['reel', platform],
        }).catch(() => undefined);
        return 'Prompt + caption Brain me save ho gaye';
      },
    },
    {
      agent: 'vision',
      label: 'Video generation (CinePop / Gemini) check kar raha hoon',
      run: async (ctx) => {
        const cineCfg = loadIntegrationConfig().cinepop;
        if (cineCfg?.baseUrl) {
          try {
            await runIntegration('cinepop', 'video', { prompt: generatedPrompt, topic: cleanTopic });
            return 'CinePop AI backend ko video job bhej diya';
          } catch {
            // Fall through to Gemini app bridge
          }
        }
        await UltronAutomation.askApp({ app: 'gemini', prompt: generatedPrompt }).catch(async () => {
          await UltronAutomation.openApp({ app: 'gemini' }).catch(() => undefined);
        });
        const scr = await readScreen().catch(() => null);
        ctx.screenText = scr?.text?.slice(0, 300) ?? '';
        return 'Google Gemini me video prompt bhej diya';
      },
    },
    {
      agent: 'spidey',
      label: `${appLabel} upload screen & caption ready kar raha hoon`,
      run: async () => {
        const staged = await UltronAutomation.prepareReelUpload({ app: platform, caption: generatedCaption }).catch(() => ({
          staged: false,
          note: `${appLabel} open karke caption clipboard se paste karo.`,
        }));
        return staged.note || `${appLabel} staged (caption clipboard me hai)`;
      },
    },
    {
      agent: 'sentinel',
      label: 'Public post safety confirmation gate',
      run: async (ctx) => {
        ctx.pendingAction = 'postInstagram';
        return 'Post se pehle Boss ka approval compulsory';
      },
    },
  ]);

  const ask = `${owner}, ${cleanTopic} ki ${appLabel} ready hai (caption clipboard me copy hai) — post kar doon? "Haan" ya "Post kar do" bolo.`;
  return {
    text: res.ok ? ask : `${owner}, pipeline me dikkat aayi: ${short(res.summary, 180)}`,
    caption: generatedCaption,
    prompt: generatedPrompt,
    pending: platform === 'instagram' ? 'postInstagram' : 'publishReel',
  };
}

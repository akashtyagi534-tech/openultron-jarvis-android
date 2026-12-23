/**
 * Step C — Real Video Generation Pipeline (Two Real Paths):
 *   - Path 1 (API — Fully Automatic): Connects Phase 6 Keystore key (`MEDIA_GEN_VIDEO_KEY`)
 *     to Google Veo / Kling / Runway / Custom REST video endpoint, returning MP4 URL or base64.
 *   - Path 2 (No-API / Phone Automation Fallback): Copies 9:16 scene prompts to clipboard,
 *     opens user's chosen video app (e.g. Gemini app `com.google.android.apps.bard`), and
 *     helps stage pickup from Downloads / Gallery / `/Jarvis-Brain/Content/`.
 *
 * Security: API keys live ONLY in Android Keystore (`SecureKeys`). Never hardcoded.
 */
import { SecureKeys } from '../secure-keys';
import { MEDIA_GEN_VIDEO_KEY } from '../learning/studio';
import { UltronAutomation } from '../../plugins/automation';
import type { ReelScenePrompt } from './igSkills';

export const VIDEO_GEN_PROVIDER_KEY = 'ultron.mediaGen.videoProvider';
export const VIDEO_GEN_ENDPOINT_KEY = 'ultron.mediaGen.videoEndpoint';

export type VideoGenProvider = 'veo' | 'kling' | 'runway' | 'custom';

export type VideoGenConfig = {
  provider: VideoGenProvider;
  endpoint: string;
  hasKey: boolean;
};

export async function getVideoGenConfig(): Promise<VideoGenConfig> {
  const [{ value: key }, { value: prov }, { value: ep }] = await Promise.all([
    SecureKeys.get({ key: MEDIA_GEN_VIDEO_KEY }).catch(() => ({ value: '' })),
    SecureKeys.get({ key: VIDEO_GEN_PROVIDER_KEY }).catch(() => ({ value: 'veo' })),
    SecureKeys.get({ key: VIDEO_GEN_ENDPOINT_KEY }).catch(() => ({ value: '' })),
  ]);
  const provider: VideoGenProvider =
    prov === 'kling' || prov === 'runway' || prov === 'custom' ? prov : 'veo';
  return {
    provider,
    endpoint: (ep || '').trim(),
    hasKey: !!(key || '').trim(),
  };
}

export async function saveVideoGenConfig(cfg: {
  provider?: VideoGenProvider;
  endpoint?: string;
  apiKey?: string;
}): Promise<void> {
  if (cfg.provider) await SecureKeys.set({ key: VIDEO_GEN_PROVIDER_KEY, value: cfg.provider });
  if (cfg.endpoint !== undefined) {
    if (cfg.endpoint.trim()) await SecureKeys.set({ key: VIDEO_GEN_ENDPOINT_KEY, value: cfg.endpoint.trim() });
    else await SecureKeys.remove({ key: VIDEO_GEN_ENDPOINT_KEY }).catch(() => undefined);
  }
  if (cfg.apiKey !== undefined && cfg.apiKey.trim()) {
    await SecureKeys.set({ key: MEDIA_GEN_VIDEO_KEY, value: cfg.apiKey.trim() });
  }
}

export type VideoGenResult = {
  mode: 'api' | 'phone_fallback';
  provider: VideoGenProvider | 'gemini-app';
  clips: Array<{ sceneIndex: number; videoUrl?: string; status: string }>;
  combinedPromptText: string;
  note: string;
};

export function formatScenesForApp(scenes: ReelScenePrompt[], topic: string, audioCue: string): string {
  return [
    `Create a vertical 9:16 Instagram Reel on "${topic}" (${scenes.length} × 8s = ${scenes.length * 8}s).`,
    `Audio cue: ${audioCue}`,
    '',
    ...scenes.map((s) => `Scene ${s.index} (${s.timeRange}): ${s.visualPrompt}\nOn-screen: "${s.onScreenText}"`),
  ].join('\n');
}

/** Path 1: Fully automatic REST video generation using Phase 6 Keystore key. */
export async function generateVideoViaApi(
  scenes: ReelScenePrompt[],
  opts: { topic: string; audioCue: string; onStatus?: (s: string) => void },
): Promise<VideoGenResult> {
  const { value: rawKey } = await SecureKeys.get({ key: MEDIA_GEN_VIDEO_KEY }).catch(() => ({ value: '' }));
  const key = (rawKey || '').trim();
  const cfg = await getVideoGenConfig();
  if (!key) throw new Error('Video Gen API key configured nahi hai (Keystore).');

  const clips: Array<{ sceneIndex: number; videoUrl?: string; status: string }> = [];
  for (const scene of scenes) {
    opts.onStatus?.(`Rendering Scene ${scene.index}/${scenes.length} via ${cfg.provider.toUpperCase()}…`);
    if (cfg.provider === 'veo') {
      const ep = cfg.endpoint || 'https://generativelanguage.googleapis.com/v1beta/models/veo-2.0-generate-001:predictLongRunning';
      const res = await fetch(`${ep}${ep.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt: scene.visualPrompt }],
          parameters: { aspectRatio: '9:16', durationSeconds: scene.durationSec },
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`Veo API HTTP ${res.status} (check billing/quota/key).`);
      const data = (await res.json().catch(() => ({}))) as {
        name?: string;
        response?: { generatedSamples?: Array<{ video?: { uri?: string } }> };
      };
      const uri = data.response?.generatedSamples?.[0]?.video?.uri;
      clips.push({
        sceneIndex: scene.index,
        videoUrl: uri,
        status: uri ? 'ready' : data.name ? `queued:${data.name}` : 'submitted',
      });
    } else {
      if (!cfg.endpoint) {
        throw new Error(`${cfg.provider.toUpperCase()} custom REST endpoint URL enter karo (e.g., Kling/Runway proxy).`);
      }
      const res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          provider: cfg.provider,
          prompt: scene.visualPrompt,
          aspectRatio: '9:16',
          durationSec: scene.durationSec,
          sceneIndex: scene.index,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`${cfg.provider.toUpperCase()} API HTTP ${res.status}.`);
      const data = (await res.json().catch(() => ({}))) as { videoUrl?: string; url?: string; id?: string };
      const url = data.videoUrl || data.url;
      clips.push({
        sceneIndex: scene.index,
        videoUrl: url,
        status: url ? 'ready' : data.id ? `queued:${data.id}` : 'submitted',
      });
    }
  }

  return {
    mode: 'api',
    provider: cfg.provider,
    clips,
    combinedPromptText: formatScenesForApp(scenes, opts.topic, opts.audioCue),
    note: `Submitted ${clips.length} scene(s) to ${cfg.provider.toUpperCase()} (${clips.filter((c) => c.videoUrl).length} instant URL ready).`,
  };
}

/** Path 2: No-API fallback — copies 9:16 scene prompts & opens Gemini app / Notebook. */
export async function runPhoneVideoFallback(
  scenes: ReelScenePrompt[],
  opts: { topic: string; audioCue: string; notebookTitle?: string; onStatus?: (s: string) => void },
): Promise<VideoGenResult> {
  const combined = formatScenesForApp(scenes, opts.topic, opts.audioCue);
  opts.onStatus?.('No Video Gen API key — opening Gemini app with 9:16 scene prompts…');
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(combined).catch(() => undefined);
    }
  } catch {
    /* ignore */
  }
  try {
    await UltronAutomation.openGeminiNotebook({
      notebookTitle: opts.notebookTitle || 'J.A.R.V.I.S',
      prompt: combined,
    });
  } catch {
    await UltronAutomation.openApp({ app: 'gemini' }).catch(() => undefined);
  }
  return {
    mode: 'phone_fallback',
    provider: 'gemini-app',
    clips: scenes.map((s) => ({ sceneIndex: s.index, status: 'prompt_sent_to_app' })),
    combinedPromptText: combined,
    note: 'Scene prompts copied & sent to Gemini app (Notebooks → J.A.R.V.I.S). Generate clip(s) there and pick MP4 from Downloads/Gallery/Drive.',
  };
}

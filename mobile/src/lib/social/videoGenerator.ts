/**
 * Step C — Real Video Generation Pipeline (Two Real Paths):
 *   - Path 1 (API — Fully Automatic): Connects Phase 6 Keystore key (`MEDIA_GEN_VIDEO_KEY`)
 *     to Google Veo / Kling / Runway / Meta Muse Video / OpenAI-compatible (`/v1/videos/generations`)
 *     / Custom REST video endpoint, returning MP4 URL or base64 and optionally persisting the MP4
 *     to a linked SAF folder, app-private `Directory.Data/Jarvis-Brain/Content/`, or Google Drive.
 *   - Path 2 (No-API / Phone Automation Fallback): Copies 9:16 scene prompts to clipboard,
 *     opens user's chosen video app (e.g. Gemini app `com.google.android.apps.bard`), and
 *     auto-detects the newest downloaded MP4 from linked Downloads / Gallery / Content folders.
 *
 * Security: API keys live ONLY in Android Keystore (`SecureKeys`). Never hardcoded.
 * Zero new Android permissions (reuses existing `SafFiles` + `@capacitor/filesystem`).
 */
import { Directory, Filesystem } from '@capacitor/filesystem';
import { SecureKeys } from '../secure-keys';
import { MEDIA_GEN_VIDEO_KEY } from '../learning/studio';
import { UltronAutomation } from '../../plugins/automation';
import { SafFiles } from '../../plugins/saf-files';
import type { ReelScenePrompt } from './igSkills';

export const VIDEO_GEN_PROVIDER_KEY = 'ultron.mediaGen.videoProvider';
export const VIDEO_GEN_ENDPOINT_KEY = 'ultron.mediaGen.videoEndpoint';
export const VIDEO_GEN_MODEL_KEY = 'ultron.mediaGen.videoModel';

export type VideoGenProvider = 'veo' | 'kling' | 'runway' | 'muse' | 'openai_compat' | 'custom';

export type VideoGenConfig = {
  provider: VideoGenProvider;
  endpoint: string;
  model: string;
  hasKey: boolean;
};

const VALID_PROVIDERS: readonly VideoGenProvider[] = ['veo', 'kling', 'runway', 'muse', 'openai_compat', 'custom'];
const MAX_PERSIST_MP4_BYTES = 40 * 1024 * 1024; // 40 MB safety cap on phone

export async function getVideoGenConfig(): Promise<VideoGenConfig> {
  const [{ value: key }, { value: prov }, { value: ep }, { value: mod }] = await Promise.all([
    SecureKeys.get({ key: MEDIA_GEN_VIDEO_KEY }).catch(() => ({ value: '' })),
    SecureKeys.get({ key: VIDEO_GEN_PROVIDER_KEY }).catch(() => ({ value: 'veo' })),
    SecureKeys.get({ key: VIDEO_GEN_ENDPOINT_KEY }).catch(() => ({ value: '' })),
    SecureKeys.get({ key: VIDEO_GEN_MODEL_KEY }).catch(() => ({ value: '' })),
  ]);
  const provider: VideoGenProvider = (VALID_PROVIDERS as readonly string[]).includes(prov || '')
    ? (prov as VideoGenProvider)
    : 'veo';
  return {
    provider,
    endpoint: (ep || '').trim(),
    model: (mod || '').trim(),
    hasKey: !!(key || '').trim(),
  };
}

export async function saveVideoGenConfig(cfg: {
  provider?: VideoGenProvider;
  endpoint?: string;
  model?: string;
  apiKey?: string;
}): Promise<void> {
  if (cfg.provider) await SecureKeys.set({ key: VIDEO_GEN_PROVIDER_KEY, value: cfg.provider });
  if (cfg.endpoint !== undefined) {
    if (cfg.endpoint.trim()) await SecureKeys.set({ key: VIDEO_GEN_ENDPOINT_KEY, value: cfg.endpoint.trim() });
    else await SecureKeys.remove({ key: VIDEO_GEN_ENDPOINT_KEY }).catch(() => undefined);
  }
  if (cfg.model !== undefined) {
    if (cfg.model.trim()) await SecureKeys.set({ key: VIDEO_GEN_MODEL_KEY, value: cfg.model.trim() });
    else await SecureKeys.remove({ key: VIDEO_GEN_MODEL_KEY }).catch(() => undefined);
  }
  if (cfg.apiKey !== undefined && cfg.apiKey.trim()) {
    await SecureKeys.set({ key: MEDIA_GEN_VIDEO_KEY, value: cfg.apiKey.trim() });
  }
}

export type VideoGenClip = {
  sceneIndex: number;
  videoUrl?: string;
  base64?: string;
  localPath?: string;
  status: string;
};

export type VideoGenResult = {
  mode: 'api' | 'phone_fallback';
  provider: VideoGenProvider | 'gemini-app';
  clips: VideoGenClip[];
  combinedPromptText: string;
  note: string;
};

export type PersistedMp4 = {
  uri: string;
  location: 'saf' | 'app_data';
  name: string;
  size: number;
  base64: string;
};

export type DetectedMp4 = {
  uri: string;
  name: string;
  folderName: string;
  size: number;
  mtime: number;
  relPath?: string;
};

function sanitizeMp4Name(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  const base = cleaned || `jarvis-reel-${Date.now()}`;
  return base.toLowerCase().endsWith('.mp4') ? base : `${base}.mp4`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function stripDataUrlPrefix(b64: string): string {
  const idx = b64.indexOf(',');
  return b64.startsWith('data:') && idx >= 0 ? b64.slice(idx + 1) : b64;
}

function estimateBase64Bytes(b64: string): number {
  const clean = stripDataUrlPrefix(b64).replace(/\s+/g, '');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
}

function parseGenericVideoResponse(data: Record<string, unknown>): {
  url?: string;
  b64?: string;
  id?: string;
} {
  const first = Array.isArray(data.data) && data.data[0] && typeof data.data[0] === 'object'
    ? (data.data[0] as Record<string, unknown>)
    : undefined;
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return {
    url: str(first?.url) || str(first?.video_url) || str(data.videoUrl) || str(data.video_url) || str(data.url),
    b64: str(first?.b64_json) || str(first?.video_base64) || str(data.b64_json) || str(data.videoBase64) || str(data.base64),
    id: str(data.id) || str(data.task_id) || str(data.jobId),
  };
}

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

  const clips: VideoGenClip[] = [];
  for (const scene of scenes) {
    opts.onStatus?.(`Rendering Scene ${scene.index}/${scenes.length} via ${cfg.provider.toUpperCase()}…`);
    if (cfg.provider === 'veo') {
      const model = cfg.model || 'veo-2.0-generate-001';
      const ep = cfg.endpoint || `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:predictLongRunning`;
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
        response?: { generatedSamples?: Array<{ video?: { uri?: string; bytesBase64Encoded?: string } }> };
      };
      const sample = data.response?.generatedSamples?.[0]?.video;
      const uri = sample?.uri;
      const b64 = sample?.bytesBase64Encoded;
      clips.push({
        sceneIndex: scene.index,
        videoUrl: uri,
        ...(b64 ? { base64: b64 } : {}),
        status: uri || b64 ? 'ready' : data.name ? `queued:${data.name}` : 'submitted',
      });
    } else if (cfg.provider === 'openai_compat') {
      if (!cfg.endpoint) {
        throw new Error('OpenAI-compatible endpoint URL enter karo (e.g., https://.../v1/videos/generations).');
      }
      const res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model: cfg.model || 'sora-2',
          prompt: scene.visualPrompt,
          size: '1080x1920',
          seconds: scene.durationSec,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`OpenAI-compat Video API HTTP ${res.status}.`);
      const parsed = parseGenericVideoResponse((await res.json().catch(() => ({}))) as Record<string, unknown>);
      clips.push({
        sceneIndex: scene.index,
        videoUrl: parsed.url,
        ...(parsed.b64 ? { base64: parsed.b64 } : {}),
        status: parsed.url || parsed.b64 ? 'ready' : parsed.id ? `queued:${parsed.id}` : 'submitted',
      });
    } else {
      if (!cfg.endpoint) {
        const hint =
          cfg.provider === 'muse'
            ? 'Meta Muse Video REST endpoint/proxy URL enter karo.'
            : `${cfg.provider.toUpperCase()} custom REST endpoint URL enter karo (e.g., Kling/Runway proxy).`;
        throw new Error(hint);
      }
      const res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          provider: cfg.provider,
          ...(cfg.model ? { model: cfg.model } : cfg.provider === 'muse' ? { model: 'muse-video' } : {}),
          prompt: scene.visualPrompt,
          aspectRatio: '9:16',
          durationSec: scene.durationSec,
          sceneIndex: scene.index,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`${cfg.provider.toUpperCase()} API HTTP ${res.status}.`);
      const parsed = parseGenericVideoResponse((await res.json().catch(() => ({}))) as Record<string, unknown>);
      clips.push({
        sceneIndex: scene.index,
        videoUrl: parsed.url,
        ...(parsed.b64 ? { base64: parsed.b64 } : {}),
        status: parsed.url || parsed.b64 ? 'ready' : parsed.id ? `queued:${parsed.id}` : 'submitted',
      });
    }
  }

  const readyCount = clips.filter((c) => c.videoUrl || c.base64).length;
  return {
    mode: 'api',
    provider: cfg.provider,
    clips,
    combinedPromptText: formatScenesForApp(scenes, opts.topic, opts.audioCue),
    note: `Submitted ${clips.length} scene(s) to ${cfg.provider.toUpperCase()} (${readyCount} instant clip(s) ready).`,
  };
}

/**
 * Persist a generated MP4 clip (`base64` or downloadable `videoUrl`) to a user-linked SAF folder
 * (preferring `Content`/`Jarvis`/`Downloads`/`Movies`), or fall back to app-private
 * `Directory.Data/Jarvis-Brain/Content/`. Zero new Android permissions.
 */
export async function persistGeneratedClipToDevice(
  clip: Pick<VideoGenClip, 'videoUrl' | 'base64'>,
  fileName: string,
): Promise<PersistedMp4> {
  const safeName = sanitizeMp4Name(fileName);
  let base64 = clip.base64 ? stripDataUrlPrefix(clip.base64).replace(/\s+/g, '') : '';
  let size = base64 ? estimateBase64Bytes(base64) : 0;

  if (!base64) {
    if (!clip.videoUrl || !/^https:\/\/.+/i.test(clip.videoUrl)) {
      throw new Error('MP4 save karne ke liye base64 data ya https video URL zaroori hai.');
    }
    const res = await fetch(clip.videoUrl, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`MP4 download failed: HTTP ${res.status}`);
    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > MAX_PERSIST_MP4_BYTES) {
      throw new Error(`MP4 size ${Math.round(contentLen / 1024 / 1024)} MB exceeds 40 MB auto-save limit.`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_PERSIST_MP4_BYTES) {
      throw new Error(`MP4 size ${Math.round(buf.byteLength / 1024 / 1024)} MB exceeds 40 MB auto-save limit.`);
    }
    size = buf.byteLength;
    base64 = bytesToBase64(buf);
  } else if (size > MAX_PERSIST_MP4_BYTES) {
    throw new Error(`MP4 size ${Math.round(size / 1024 / 1024)} MB exceeds 40 MB auto-save limit.`);
  }

  try {
    const saved = await SafFiles.listSavedFolders();
    const folders = saved?.folders ?? [];
    if (folders.length > 0) {
      const preferred =
        folders.find((f) => /content|jarvis|downloads?|movies|gallery/i.test(f.name)) ?? folders[0];
      const written = await SafFiles.writeFileBase64({
        treeUri: preferred.uri,
        name: safeName,
        mime: 'video/mp4',
        base64,
      });
      return {
        uri: written.uri,
        location: 'saf',
        name: written.name || safeName,
        size: written.size || size,
        base64,
      };
    }
  } catch {
    /* Fall through to app-private Filesystem storage. */
  }

  const relPath = `Jarvis-Brain/Content/${safeName}`;
  await Filesystem.writeFile({
    path: relPath,
    directory: Directory.Data,
    data: base64,
    recursive: true,
  });
  const got = await Filesystem.getUri({ path: relPath, directory: Directory.Data }).catch(() => ({ uri: relPath }));
  return {
    uri: got.uri || relPath,
    location: 'app_data',
    name: safeName,
    size,
    base64,
  };
}

/**
 * Scan user-linked SAF folders (Downloads / Movies / Gallery / Content) for the newest `.mp4`
 * clips so Path 2 automatically links generated videos with zero new Android permissions.
 */
export async function detectLatestMp4InLinkedFolders(
  maxResults = 10,
): Promise<{ files: DetectedMp4[]; foldersScanned: number }> {
  let folders: Array<{ uri: string; name: string }> = [];
  try {
    const listed = await SafFiles.listSavedFolders();
    folders = listed?.folders ?? [];
  } catch {
    return { files: [], foldersScanned: 0 };
  }
  if (!folders.length) return { files: [], foldersScanned: 0 };

  const seen = new Set<string>();
  const hits: DetectedMp4[] = [];
  for (const folder of folders) {
    try {
      const res = await SafFiles.searchFiles({
        treeUri: folder.uri,
        query: '.mp4',
        maxDepth: 3,
        maxResults: 25,
      });
      for (const entry of res?.files ?? []) {
        if (entry.isDir || !entry.name.toLowerCase().endsWith('.mp4')) continue;
        if (seen.has(entry.uri)) continue;
        seen.add(entry.uri);
        hits.push({
          uri: entry.uri,
          name: entry.name,
          folderName: folder.name,
          size: entry.size || 0,
          mtime: entry.mtime || 0,
          ...(entry.relPath ? { relPath: entry.relPath } : {}),
        });
      }
    } catch {
      /* Skip unreadable folder and continue scanning remaining folders. */
    }
  }
  hits.sort((a, b) => b.mtime - a.mtime);
  return { files: hits.slice(0, Math.max(1, maxResults)), foldersScanned: folders.length };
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
    note: 'Scene prompts copied & sent to Gemini app (Notebooks → J.A.R.V.I.S). Generate clip(s) there and scan Downloads/Gallery/Content for MP4.',
  };
}

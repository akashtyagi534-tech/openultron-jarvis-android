/**
 * Daily Autonomous Content-to-Instagram Pipeline:
 *   `J.A.R.V.I.S` Gemini Notebook -> Video Concept/Prompt -> Ready-to-Post Asset
 *   Package (SQLite + Google Drive `/Jarvis-Brain/Content/`) -> Instagram Graph API
 *   (official auto-post when configured) OR Instagram app Create/Reel fallback
 *   pausing before the final Share / Post button for 1-tap or voice approval.
 */
import { UltronAutomation } from '../../plugins/automation';
import { askAboutImage, askWithMemory, captureScreen } from '../orchestrator';
import { remember } from '../memory/brain';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { getDriveAccessToken, uploadContentAssetToDrive, uploadMp4ToDriveContent } from '../sync/driveSync';
import { listAgentTasks } from '../agents/workspaceStore';
import { hasInstagramGraphConfig, publishInstagramReelViaGraph } from './instagramGraph';
import { humanizeCaption, splitReelIntoScenes, type ReelScenePrompt } from './igSkills';
import {
  detectLatestMp4InLinkedFolders,
  generateVideoViaApi,
  getVideoGenConfig,
  persistGeneratedClipToDevice,
  runPhoneVideoFallback,
} from './videoGenerator';

export type ContentTopicSource = 'jarvis_build' | 'game_build' | 'ai_story' | 'custom';

export const TOPIC_SOURCE_LABELS: Record<ContentTopicSource, string> = {
  jarvis_build: 'Jarvis kaise banaye',
  game_build: 'Game kaise banaye',
  ai_story: 'AI story / kahani',
  custom: 'Custom topic',
};

export type ContentPipelineConfig = {
  enabled: boolean;
  hour: number;
  minute: number;
  topicSource: ContentTopicSource;
  customTopic: string;
  notebookTitle: string;
  videoPath: string;
  publicVideoUrl: string;
  /** Default false: Sentinel confirmation required before Graph API publish. */
  autoPublishGraph: boolean;
};

export type ContentDraftPackage = {
  id: string;
  title: string;
  topic: string;
  caption: string;
  hashtags: string;
  videoPrompt: string;
  scenes?: ReelScenePrompt[];
  audioCue?: string;
  hookFormula?: string;
  videoGenMode?: 'api' | 'phone_fallback' | 'manual';
  videoPath: string;
  publicVideoUrl: string;
  notebookTitle: string;
  notebookFound: boolean;
  driveUploaded: boolean;
  status: 'draft' | 'staged' | 'published';
  publishedMediaId?: string;
  createdAt: string;
};

const CONFIG_KEY = 'jarvis.content_pipeline.config';
const DRAFTS_KEY = 'jarvis.content_pipeline.drafts';
export const CONTENT_PIPELINE_EVENT = 'jarvis:content-pipeline';

export const DEFAULT_CONTENT_CONFIG: ContentPipelineConfig = {
  enabled: false,
  hour: 20,
  minute: 0,
  topicSource: 'jarvis_build',
  customTopic: '',
  notebookTitle: 'J.A.R.V.I.S',
  videoPath: '',
  publicVideoUrl: '',
  autoPublishGraph: false,
};

function emitChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CONTENT_PIPELINE_EVENT));
}

export function loadContentPipelineConfig(): ContentPipelineConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}') as Partial<ContentPipelineConfig>;
    const src = raw.topicSource;
    const topicSource: ContentTopicSource =
      src === 'jarvis_build' || src === 'game_build' || src === 'ai_story' || src === 'custom'
        ? src
        : 'jarvis_build';
    return {
      enabled: raw.enabled === true,
      hour: Number.isFinite(Number(raw.hour)) ? Math.max(0, Math.min(23, Math.floor(Number(raw.hour)))) : 20,
      minute: Number.isFinite(Number(raw.minute)) ? Math.max(0, Math.min(59, Math.floor(Number(raw.minute)))) : 0,
      topicSource,
      customTopic: typeof raw.customTopic === 'string' ? raw.customTopic.trim() : '',
      notebookTitle:
        typeof raw.notebookTitle === 'string' && raw.notebookTitle.trim()
          ? raw.notebookTitle.trim()
          : 'J.A.R.V.I.S',
      videoPath: typeof raw.videoPath === 'string' ? raw.videoPath.trim() : '',
      publicVideoUrl: typeof raw.publicVideoUrl === 'string' ? raw.publicVideoUrl.trim() : '',
      autoPublishGraph: raw.autoPublishGraph === true,
    };
  } catch {
    return { ...DEFAULT_CONTENT_CONFIG };
  }
}

export function saveContentPipelineConfig(patch: Partial<ContentPipelineConfig>): ContentPipelineConfig {
  const next: ContentPipelineConfig = {
    ...loadContentPipelineConfig(),
    ...patch,
  };
  next.hour = Math.max(0, Math.min(23, Math.floor(next.hour)));
  next.minute = Math.max(0, Math.min(59, Math.floor(next.minute)));
  next.notebookTitle = next.notebookTitle.trim() || 'J.A.R.V.I.S';
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
    emitChange();
  } catch {
    /* ignore */
  }
  return next;
}

export function listContentDrafts(limit = 20): ContentDraftPackage[] {
  try {
    const rows = JSON.parse(localStorage.getItem(DRAFTS_KEY) || '[]') as ContentDraftPackage[];
    return Array.isArray(rows) ? rows.slice(0, limit) : [];
  } catch {
    return [];
  }
}

function saveDraft(draft: ContentDraftPackage): void {
  const rows = listContentDrafts(25).filter((r) => r.id !== draft.id);
  rows.unshift(draft);
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(rows.slice(0, 25)));
    emitChange();
  } catch {
    /* ignore */
  }
}

export function resolvePipelineTopic(cfg: ContentPipelineConfig, spokenTopic?: string): string {
  const spoken = (spokenTopic ?? '').trim();
  if (spoken) return spoken;
  if (cfg.topicSource === 'custom' && cfg.customTopic.trim()) return cfg.customTopic.trim();
  return TOPIC_SOURCE_LABELS[cfg.topicSource] || TOPIC_SOURCE_LABELS.jarvis_build;
}

async function buildAgentActivityBrief(): Promise<string> {
  const tasks = await listAgentTasks({ limit: 5 }).catch(() => []);
  if (!tasks.length) return 'All 9 agents standing by (Jarvis, Ultron, Spidey, Thunder, Vision, Hacker, Biz, Sentinel, Dilruba).';
  return tasks.map((t) => `[${t.agentId.toUpperCase()}:${t.status}] ${t.taskTitle}`).join('; ');
}

/**
 * Post a concise status log inside the exact `J.A.R.V.I.S` Gemini Notebook so
 * Boss always has one central workspace showing what agents did / are doing.
 */
export async function logWorkspaceUpdateToGeminiNotebook(
  updateText: string,
  notebookTitle?: string,
): Promise<{ notebookFound: boolean; text: string }> {
  const title = (notebookTitle || loadContentPipelineConfig().notebookTitle || 'J.A.R.V.I.S').trim();
  try {
    const res = await UltronAutomation.openGeminiNotebook({
      notebookTitle: title,
      prompt: `[J.A.R.V.I.S Workspace Log — ${new Date().toLocaleString()}] ${updateText}`,
    });
    return { notebookFound: !!res?.notebookFound, text: (res?.text ?? '').trim() };
  } catch {
    return { notebookFound: false, text: '' };
  }
}

export type ContentPipelineRunResult = {
  text: string;
  draft: ContentDraftPackage;
  pending?: 'postInstagram' | 'publishReel';
};

export async function runDailyContentPipeline(opts: {
  topic?: string;
  onStatus?: (s: string) => void;
  skipAppLaunch?: boolean;
} = {}): Promise<ContentPipelineRunResult> {
  const cfg = loadContentPipelineConfig();
  const owner = loadExtendedPrefs().ownerTitle || 'Boss';
  const topic = resolvePipelineTopic(cfg, opts.topic);
  const activity = await buildAgentActivityBrief();

  const notebookPrompt =
    `Workspace Update: ${activity}\n` +
    `Create a punchy 20-second vertical Instagram Reel concept on "${topic}". ` +
    `Provide: (1) Title, (2) Short Hindi/Hinglish caption + hashtags, (3) AI video generation prompt.`;

  let notebookFound = false;
  let notebookNotes = '';

  if (!opts.skipAppLaunch) {
    opts.onStatus?.(`Gemini app me Notebooks → ${cfg.notebookTitle} khol raha hoon…`);
    try {
      const nb = await UltronAutomation.openGeminiNotebook({
        notebookTitle: cfg.notebookTitle,
        prompt: notebookPrompt,
      });
      notebookFound = !!nb?.notebookFound;
      notebookNotes = (nb?.text || nb?.screen || '').trim();
      if (!notebookFound || notebookNotes.length < 40) {
        opts.onStatus?.('Cached MediaProjection screen vision fallback try kar raha hoon…');
        const shot = await captureScreen().catch(() => null);
        if (shot?.image) {
          const seen = await askAboutImage(
            `Read the Gemini app screen (looking for Notebooks -> ${cfg.notebookTitle}) and extract any visible Reel ideas or task notes.`,
            shot.image,
          ).catch(() => '');
          if (seen) notebookNotes = `${notebookNotes}\n${seen}`.trim();
        }
      }
    } catch {
      /* Accessibility optional; continue via Cloud-First AI router so package always builds. */
    }
  }

  // Synthesize crisp structured package via Cloud-First AI router.
  opts.onStatus?.('Title, caption, Hinglish hashtags aur video prompt package bana raha hoon…');
  let title = `${topic} — AI Reel`;
  let caption = `${topic}! Aise hi smart AI & Jarvis builds ke liye follow karo.`;
  let hashtags = '#jarvis #ai #hinditech #reels #coding #automation #techindia';
  let videoPrompt = `Vertical 9:16 cinematic 20s tech reel about "${topic}" with glowing cyan Iron Man HUD overlays, fast cuts, and crisp Hindi subtitles.`;

  try {
    const raw = await askWithMemory(
      `Topic: ${topic}\nNotebook notes:\n${notebookNotes.slice(0, 1200) || '(none)'}\n\n` +
        'Return compact JSON ONLY: {"title":"...","caption":"...","hashtags":"#tag1 #tag2 ...","videoPrompt":"..."} in engaging Hindi/Hinglish.',
      { agentId: 'thunder' },
    );
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]) as Record<string, string>;
      if (parsed.title?.trim()) title = parsed.title.trim();
      if (parsed.caption?.trim()) caption = parsed.caption.trim();
      if (parsed.hashtags?.trim()) hashtags = parsed.hashtags.trim();
      if (parsed.videoPrompt?.trim()) videoPrompt = parsed.videoPrompt.trim();
    }
  } catch {
    /* keep strong default package */
  }

  // Step A: Humanize caption & split script into 3-4 short 9:16 video scenes (~8s each, 24-32s total).
  caption = humanizeCaption(caption);
  const split = splitReelIntoScenes(videoPrompt || caption, topic);
  const fullCaption = `${caption}\n\n${hashtags}`.trim();
  const createdAt = new Date().toISOString();
  const draftId = `reel-${Date.now()}`;
  const sceneBlock = split.scenes
    .map((s) => `Scene ${s.index} (${s.timeRange}): ${s.visualPrompt}\nOn-screen: "${s.onScreenText}"`)
    .join('\n\n');
  const enrichedVideoPrompt = `${videoPrompt}\n\n[HOOK FORMULA: ${split.hookFormulaName}]\n[AUDIO CUE: ${split.audioCue}]\n[SCENES ${split.totalDurationSec}s]\n${sceneBlock}`;

  // Step C: Real Video Creation (Path 1 API if Keystore video key set, else Path 2 Gemini app fallback + MP4 auto-pickup).
  const driveToken = await getDriveAccessToken().catch(() => '');
  let videoGenMode: 'api' | 'phone_fallback' | 'manual' = 'manual';
  let resolvedPublicVideoUrl = cfg.publicVideoUrl;
  let resolvedVideoPath = cfg.videoPath;
  let videoGenNote = '';
  let driveMp4Uploaded = false;
  if (!opts.skipAppLaunch) {
    const vcfg = await getVideoGenConfig().catch(() => ({ provider: 'veo' as const, endpoint: '', model: '', hasKey: false }));
    if (vcfg.hasKey) {
      opts.onStatus?.(`Path 1: ${vcfg.provider.toUpperCase()} API se ${split.scenes.length} clips render kar raha hoon…`);
      try {
        const vr = await generateVideoViaApi(split.scenes, { topic, audioCue: split.audioCue, onStatus: opts.onStatus });
        videoGenMode = 'api';
        videoGenNote = vr.note;
        const firstReady = vr.clips.find((c) => c.videoUrl || c.base64);
        if (firstReady?.videoUrl && /^https:\/\/.+/i.test(firstReady.videoUrl)) {
          resolvedPublicVideoUrl = firstReady.videoUrl;
        }
        if (firstReady) {
          const persisted = await persistGeneratedClipToDevice(firstReady, `${draftId}.mp4`).catch(() => null);
          if (persisted) {
            resolvedVideoPath = persisted.uri;
            videoGenNote = `${videoGenNote} Saved MP4 (${persisted.location === 'saf' ? 'Content/SAF' : 'App Data'}).`;
            if (driveToken && persisted.base64) {
              await uploadMp4ToDriveContent(persisted.base64, persisted.name, driveToken)
                .then(() => { driveMp4Uploaded = true; })
                .catch(() => undefined);
            }
          }
        }
      } catch (e) {
        videoGenNote = `API video render fail (${e instanceof Error ? e.message : String(e)}) — phone fallback ready.`;
      }
    } else {
      const fb = await runPhoneVideoFallback(split.scenes, {
        topic,
        audioCue: split.audioCue,
        notebookTitle: cfg.notebookTitle,
        onStatus: opts.onStatus,
      }).catch(() => null);
      if (fb) {
        videoGenMode = 'phone_fallback';
        videoGenNote = fb.note;
      }
      if (!resolvedVideoPath) {
        const detected = await detectLatestMp4InLinkedFolders(1).catch(() => ({ files: [], foldersScanned: 0 }));
        const latest = detected.files[0];
        if (latest) {
          resolvedVideoPath = latest.uri;
          videoGenNote = `${videoGenNote ? `${videoGenNote} ` : ''}Auto-linked latest MP4: ${latest.name} (${latest.folderName}).`;
        }
      }
    }
  }

  // Step B: Save package + scene prompts to SQLite Brain & Google Drive `/Jarvis-Brain/Content/`.
  await remember({
    kind: 'idea',
    title: `Content Draft: ${title}`,
    body: `TOPIC: ${topic}\nNOTEBOOK: ${cfg.notebookTitle}\nVIDEO PROMPT:\n${enrichedVideoPrompt}\n\nCAPTION:\n${fullCaption}${resolvedVideoPath ? `\n\nVIDEO FILE: ${resolvedVideoPath}` : ''}`,
    tags: ['content-pipeline', 'instagram', 'reel'],
  }).catch(() => undefined);

  // Save package to Google Drive `/Jarvis-Brain/Content/` when Drive token is configured.
  let driveUploaded = driveMp4Uploaded;
  if (driveToken) {
    try {
      await uploadContentAssetToDrive(
        {
          id: draftId,
          title,
          topic,
          caption,
          hashtags,
          videoPrompt: enrichedVideoPrompt,
          videoPath: resolvedVideoPath || undefined,
          publicVideoUrl: resolvedPublicVideoUrl || undefined,
          createdAt,
        },
        driveToken,
      );
      driveUploaded = true;
    } catch {
      driveUploaded = driveMp4Uploaded;
    }
  }

  const draft: ContentDraftPackage = {
    id: draftId,
    title,
    topic,
    caption,
    hashtags,
    videoPrompt: enrichedVideoPrompt,
    scenes: split.scenes,
    audioCue: split.audioCue,
    hookFormula: split.hookFormulaName,
    videoGenMode,
    videoPath: resolvedVideoPath,
    publicVideoUrl: resolvedPublicVideoUrl,
    notebookTitle: cfg.notebookTitle,
    notebookFound,
    driveUploaded,
    status: 'draft',
    createdAt,
  };

  // Step D: Publish via official Instagram Graph API v21.0 — ALWAYS behind Sentinel confirmation unless Boss explicitly toggled opt-in.
  const graphReady = (await hasInstagramGraphConfig()) && /^https:\/\/.+/i.test(resolvedPublicVideoUrl);
  if (graphReady) {
    if (cfg.autoPublishGraph) {
      opts.onStatus?.('Instagram Graph API se Reel publish kar raha hoon…');
      try {
        const pub = await publishInstagramReelViaGraph({
          videoUrl: resolvedPublicVideoUrl,
          caption: fullCaption,
          onStatus: opts.onStatus,
        });
        draft.status = 'published';
        draft.publishedMediaId = pub.mediaId;
        saveDraft(draft);
        return {
          text: `${owner}, "${title}" Instagram Graph API se publish ho gayi (Media ID: ${pub.mediaId})${driveUploaded ? ' aur Drive /Jarvis-Brain/Content/ me save ho gayi.' : '.'}`,
          draft,
        };
      } catch (e) {
        saveDraft(draft);
        return {
          text: `${owner}, Graph API publish fail hua (${e instanceof Error ? e.message : String(e)}). Draft SQLite${driveUploaded ? ' + Drive' : ''} me saved hai.`,
          draft,
        };
      }
    }
    draft.status = 'staged';
    saveDraft(draft);
    return {
      text: `${owner}, "${title}" Reel ready hai (${split.scenes.length} scenes · ${split.totalDurationSec}s · Graph API configured).${videoGenNote ? ` ${videoGenNote}` : ''} Publish kar doon? "Haan post kar do" bolo ya button tap karo.`,
      draft,
      pending: 'publishReel',
    };
  }

  // Fallback: open Instagram Create/Reel picker (with local .mp4 via FileProvider if present) & paste caption,
  // pausing BEFORE final Share / Post button for 1-tap or voice approval.
  if (!opts.skipAppLaunch) {
    await UltronAutomation.prepareReelUpload({
      app: 'instagram',
      caption: fullCaption,
      ...(resolvedVideoPath ? { videoPath: resolvedVideoPath } : {}),
    }).catch(() => undefined);
  }
  draft.status = 'staged';
  saveDraft(draft);
  const driveNote = driveUploaded ? ` Drive /Jarvis-Brain/Content/ synced${driveMp4Uploaded ? ' (incl. MP4)' : ''}.` : '';
  return {
    text: `${owner}, "${title}" Reel ready hai (${split.scenes.length} scenes · ${split.totalDurationSec}s, caption clipboard me hai${resolvedVideoPath ? ', video linked' : ''}).${driveNote}${videoGenNote ? ` ${videoGenNote}` : ''} Final Share/Post se pehle "Haan post kar do" bolo.`,
    draft,
    pending: 'postInstagram',
  };
}

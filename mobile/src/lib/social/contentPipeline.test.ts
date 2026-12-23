import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secureStore = new Map<string, string>();
vi.mock('../secure-keys', () => ({
  SecureKeys: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: secureStore.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      secureStore.set(key, value);
    }),
    remove: vi.fn(async ({ key }: { key: string }) => {
      secureStore.delete(key);
    }),
  },
}));

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    openGeminiNotebook: vi.fn(async () => ({
      opened: true,
      notebookFound: true,
      text: 'Idea: Build Jarvis Android HUD in 20 seconds',
      screen: 'Notebooks J.A.R.V.I.S',
    })),
    prepareReelUpload: vi.fn(async () => ({ staged: true, note: 'Staged' })),
  },
}));

vi.mock('../orchestrator', () => ({
  askWithMemory: vi.fn(async () =>
    JSON.stringify({
      title: 'Jarvis Kaise Banaye',
      caption: 'Apna personal AI Jarvis Android pe banao!',
      hashtags: '#jarvis #ai #hinditech',
      videoPrompt: 'Vertical cyan Iron Man HUD reel',
    }),
  ),
  askAboutImage: vi.fn(async () => ''),
  captureScreen: vi.fn(async () => ({ image: '' })),
}));

vi.mock('../memory/brain', () => ({
  remember: vi.fn(async () => ({ id: '1', kind: 'idea', title: '', body: '', tags: '', created: 1, updated: 1 })),
}));

vi.mock('../sync/driveSync', () => ({
  getDriveAccessToken: vi.fn(async () => 'drv-tok'),
  uploadContentAssetToDrive: vi.fn(async () => ({ fileId: 'f1', name: 'reel.json' })),
  uploadMp4ToDriveContent: vi.fn(async () => ({ fileId: 'mp4-1', name: 'reel.mp4' })),
}));

vi.mock('../agents/workspaceStore', () => ({
  listAgentTasks: vi.fn(async () => []),
}));

import { UltronAutomation } from '../../plugins/automation';
import { uploadContentAssetToDrive } from '../sync/driveSync';
import { runDailyContentPipeline, saveContentPipelineConfig } from './contentPipeline';
import { publishInstagramReelViaGraph, setInstagramGraphConfig } from './instagramGraph';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  secureStore.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Daily Content-to-Instagram Pipeline & Graph API', () => {
  it('opens J.A.R.V.I.S Gemini notebook, packages draft to SQLite + Drive, and pauses before Share when Graph API is unset', async () => {
    saveContentPipelineConfig({ topicSource: 'jarvis_build', videoPath: '/data/cache/reel.mp4' });
    const res = await runDailyContentPipeline();
    expect(UltronAutomation.openGeminiNotebook).toHaveBeenCalledWith(
      expect.objectContaining({ notebookTitle: 'J.A.R.V.I.S' }),
    );
    expect(uploadContentAssetToDrive).toHaveBeenCalled();
    expect(UltronAutomation.prepareReelUpload).toHaveBeenCalledWith(
      expect.objectContaining({ app: 'instagram', videoPath: '/data/cache/reel.mp4' }),
    );
    expect(res.pending).toBe('postInstagram');
    expect(res.draft.title).toBe('Jarvis Kaise Banaye');
    expect(res.draft.driveUploaded).toBe(true);
  });

  it('pauses behind Sentinel confirmation when Graph API is configured and autoPublishGraph is false', async () => {
    await setInstagramGraphConfig({ businessAccountId: '17841400', accessToken: 'meta-token' });
    saveContentPipelineConfig({
      publicVideoUrl: 'https://example.com/jarvis-reel.mp4',
      autoPublishGraph: false,
    });
    const res = await runDailyContentPipeline({ skipAppLaunch: true });
    expect(res.pending).toBe('publishReel');
    expect(res.text).toContain('Haan post kar do');
  });

  it('publishes Reel via official Instagram Graph API media -> poll -> media_publish', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'creation-1' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ status_code: 'FINISHED' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'media-99' }) });
    vi.stubGlobal('fetch', fetchMock);
    await setInstagramGraphConfig({ businessAccountId: '17841400', accessToken: 'meta-token' });

    const out = await publishInstagramReelViaGraph({
      videoUrl: 'https://example.com/reel.mp4',
      caption: 'Jarvis Reel #ai',
      pollIntervalMs: 1,
    });
    expect(out).toEqual({ creationId: 'creation-1', mediaId: 'media-99', status: 'published' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

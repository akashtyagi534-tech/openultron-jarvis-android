import { beforeEach, describe, expect, it, vi } from 'vitest';

const secureStore = new Map<string, string>();
const safMocks = {
  listSavedFolders: vi.fn(async () => ({ folders: [] as Array<{ uri: string; rootDocUri: string; name: string }> })),
  searchFiles: vi.fn(async (_opts: unknown) => ({ files: [] as Array<{ uri: string; docId: string; name: string; mime: string; isDir: boolean; size: number; mtime: number }>, capped: false })),
  writeFileBase64: vi.fn(async (_opts: unknown) => ({ uri: 'content://saf/jarvis-reel.mp4', name: 'jarvis-reel.mp4', size: 4 })),
};
const fsMocks = {
  writeFile: vi.fn(async (_opts: unknown) => ({ uri: 'file:///data/Jarvis-Brain/Content/jarvis-reel.mp4' })),
  getUri: vi.fn(async (_opts: unknown) => ({ uri: 'file:///data/Jarvis-Brain/Content/jarvis-reel.mp4' })),
};

vi.mock('../secure-keys', () => ({
  SecureKeys: {
    get: vi.fn(async ({ key }: { key: string }) => ({ value: secureStore.get(key) ?? '' })),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      secureStore.set(key, value);
    }),
    remove: vi.fn(async ({ key }: { key: string }) => {
      secureStore.delete(key);
    }),
  },
}));

vi.mock('../../plugins/saf-files', () => ({
  SafFiles: {
    listSavedFolders: () => safMocks.listSavedFolders(),
    searchFiles: (opts: unknown) => safMocks.searchFiles(opts as never),
    writeFileBase64: (opts: unknown) => safMocks.writeFileBase64(opts as never),
  },
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Filesystem: {
    writeFile: (opts: unknown) => fsMocks.writeFile(opts as never),
    getUri: (opts: unknown) => fsMocks.getUri(opts as never),
  },
}));

import {
  detectLatestMp4InLinkedFolders,
  formatScenesForApp,
  generateVideoViaApi,
  persistGeneratedClipToDevice,
  saveVideoGenConfig,
} from './videoGenerator';
import { splitReelIntoScenes } from './igSkills';

beforeEach(() => {
  secureStore.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  safMocks.listSavedFolders.mockResolvedValue({ folders: [] });
  safMocks.searchFiles.mockResolvedValue({ files: [], capped: false });
});

describe('videoGenerator', () => {
  it('formats scenes cleanly for phone fallback and calls custom API path cleanly', async () => {
    await saveVideoGenConfig({
      provider: 'custom',
      endpoint: 'https://video.example/render',
      apiKey: 'test-key',
    });
    const split = splitReelIntoScenes('First hook. Second beat. Third payoff.', 'AI Demo');
    expect(formatScenesForApp(split.scenes, 'AI Demo', split.audioCue)).toContain('Scene 1 (0s–8s)');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ videoUrl: 'https://cdn.example/clip.mp4' }),
      })),
    );
    const res = await generateVideoViaApi(split.scenes, { topic: 'AI Demo', audioCue: split.audioCue });
    expect(res.mode).toBe('api');
    expect(res.clips).toHaveLength(3);
    expect(res.clips[0].videoUrl).toBe('https://cdn.example/clip.mp4');
  });

  it('supports Meta Muse Video and OpenAI-compatible /v1/videos/generations endpoints', async () => {
    const split = splitReelIntoScenes('Hook. Body. CTA.', 'Muse Demo');
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      if (body.provider === 'muse') {
        return { ok: true, json: async () => ({ video_url: 'https://cdn.example/muse.mp4' }) };
      }
      return { ok: true, json: async () => ({ data: [{ b64_json: 'AAAA' }] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    await saveVideoGenConfig({
      provider: 'muse',
      endpoint: 'https://proxy.example/muse',
      apiKey: 'muse-key',
      model: 'muse-video-v1',
    });
    const museRes = await generateVideoViaApi(split.scenes.slice(0, 1), { topic: 'Muse Demo', audioCue: split.audioCue });
    expect(museRes.provider).toBe('muse');
    expect(museRes.clips[0].videoUrl).toBe('https://cdn.example/muse.mp4');

    await saveVideoGenConfig({
      provider: 'openai_compat',
      endpoint: 'https://proxy.example/v1/videos/generations',
      apiKey: 'oa-key',
      model: 'sora-2',
    });
    const oaRes = await generateVideoViaApi(split.scenes.slice(0, 1), { topic: 'OA Demo', audioCue: split.audioCue });
    expect(oaRes.provider).toBe('openai_compat');
    expect(oaRes.clips[0].base64).toBe('AAAA');
    const sent = JSON.parse(String(fetchMock.mock.calls[1][1]?.body || '{}')) as Record<string, unknown>;
    expect(sent).toMatchObject({ model: 'sora-2', size: '1080x1920', seconds: 8 });
  });

  it('persists generated MP4 to SAF folder when linked or Directory.Data fallback otherwise', async () => {
    const appDataRes = await persistGeneratedClipToDevice({ base64: 'AAAA' }, 'jarvis reel');
    expect(appDataRes.location).toBe('app_data');
    expect(appDataRes.name).toBe('jarvis-reel.mp4');
    expect(fsMocks.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'Jarvis-Brain/Content/jarvis-reel.mp4', directory: 'DATA', data: 'AAAA' }),
    );

    safMocks.listSavedFolders.mockResolvedValueOnce({
      folders: [{ uri: 'content://tree/content', rootDocUri: 'content://tree/content', name: 'Content' }],
    });
    const safRes = await persistGeneratedClipToDevice({ base64: 'AAAA' }, 'jarvis-reel.mp4');
    expect(safRes.location).toBe('saf');
    expect(safMocks.writeFileBase64).toHaveBeenCalledWith(
      expect.objectContaining({ treeUri: 'content://tree/content', name: 'jarvis-reel.mp4', mime: 'video/mp4' }),
    );
  });

  it('detects newest .mp4 files across linked SAF folders, skips dirs, and deduplicates', async () => {
    safMocks.listSavedFolders.mockResolvedValueOnce({
      folders: [
        { uri: 'content://tree/dl', rootDocUri: 'content://tree/dl', name: 'Downloads' },
        { uri: 'content://tree/movies', rootDocUri: 'content://tree/movies', name: 'Movies' },
      ],
    });
    safMocks.searchFiles
      .mockResolvedValueOnce({
        capped: false,
        files: [
          { uri: 'content://f/dir', docId: 'd', name: 'fake.mp4', mime: 'inode/directory', isDir: true, size: 0, mtime: 999 },
          { uri: 'content://f/old', docId: '1', name: 'old.mp4', mime: 'video/mp4', isDir: false, size: 100, mtime: 1000 },
          { uri: 'content://f/dup', docId: '2', name: 'newest.mp4', mime: 'video/mp4', isDir: false, size: 200, mtime: 3000 },
        ],
      })
      .mockResolvedValueOnce({
        capped: false,
        files: [
          { uri: 'content://f/dup', docId: '2', name: 'newest.mp4', mime: 'video/mp4', isDir: false, size: 200, mtime: 3000 },
          { uri: 'content://f/mid', docId: '3', name: 'mid.mp4', mime: 'video/mp4', isDir: false, size: 150, mtime: 2000 },
          { uri: 'content://f/note', docId: '4', name: 'note.txt', mime: 'text/plain', isDir: false, size: 10, mtime: 4000 },
        ],
      });
    const out = await detectLatestMp4InLinkedFolders(5);
    expect(out.foldersScanned).toBe(2);
    expect(out.files.map((f) => f.name)).toEqual(['newest.mp4', 'mid.mp4', 'old.mp4']);
  });
});

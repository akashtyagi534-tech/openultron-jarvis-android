import { describe, expect, it, vi } from 'vitest';
import { formatScenesForApp, generateVideoViaApi } from './videoGenerator';
import { splitReelIntoScenes } from './igSkills';

vi.mock('../secure-keys', () => ({
  SecureKeys: {
    get: vi.fn(async ({ key }: { key: string }) => ({
      value:
        key === 'ultron.mediaGen.videoKey'
          ? 'test-key'
          : key === 'ultron.mediaGen.videoProvider'
            ? 'custom'
            : key === 'ultron.mediaGen.videoEndpoint'
              ? 'https://video.example/render'
              : '',
    })),
    set: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
  },
}));

describe('videoGenerator', () => {
  it('formats scenes cleanly for phone fallback and calls API path cleanly', async () => {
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
    vi.unstubAllGlobals();
  });
});

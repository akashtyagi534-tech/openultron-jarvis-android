/**
 * The video pipeline hook.
 *
 * Rendering a video is not done on the phone. A user can plug in their own
 * renderer (a webhook that returns a video URL) or handle it manually and
 * paste the URL. The studio only stores the result and asks for approval
 * before anything is posted.
 */
export type RenderInput = {
  title: string;
  script: string;
  tags: string[];
  description: string;
};

export type RenderResult = {
  videoUrl?: string;
  note?: string;
};

export interface VideoPipeline {
  name: string;
  render(input: RenderInput): Promise<RenderResult>;
}

export const manualPipeline: VideoPipeline = {
  name: 'manual',
  async render() {
    return { note: 'Manual: render the video yourself, then paste its public URL.' };
  },
};

export function webhookPipeline(url: string): VideoPipeline {
  return {
    name: 'webhook',
    async render(input) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) throw new Error(`Pipeline webhook answered ${res.status}.`);
      const data = (await res.json().catch(() => ({}))) as { videoUrl?: unknown; note?: unknown };
      return {
        videoUrl: typeof data.videoUrl === 'string' ? data.videoUrl : undefined,
        note: typeof data.note === 'string' ? data.note : undefined,
      };
    },
  };
}

export const PIPELINE_URL_KEY = 'ultron.social.pipeline';

export function getPipeline(): VideoPipeline {
  const url = localStorage.getItem(PIPELINE_URL_KEY) ?? '';
  return url ? webhookPipeline(url) : manualPipeline;
}

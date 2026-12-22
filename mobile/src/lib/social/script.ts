/**
 * Daily script generation for YouTube/Instagram, using whichever AI the phone
 * already has (key or linked PC). Returns structured fields ready for review.
 */
import { askCloud } from '../orchestrator';
import type { Platform } from './types';

export type GeneratedScript = {
  title: string;
  script: string;
  description: string;
  tags: string[];
  caption: string;
  thumbnailIdea: string;
};

const FALLBACK: GeneratedScript = {
  title: '',
  script: '',
  description: '',
  tags: [],
  caption: '',
  thumbnailIdea: '',
};

/** Pull the first JSON object out of a model answer (it may add prose or fences). */
export function parseGenerated(raw: string): GeneratedScript {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return { ...FALLBACK, script: raw.trim() };
  try {
    const j = JSON.parse(raw.slice(start, end + 1)) as Partial<GeneratedScript>;
    return {
      title: String(j.title ?? ''),
      script: String(j.script ?? ''),
      description: String(j.description ?? ''),
      tags: Array.isArray(j.tags) ? j.tags.map(String).slice(0, 20) : [],
      caption: String(j.caption ?? ''),
      thumbnailIdea: String(j.thumbnailIdea ?? ''),
    };
  } catch {
    return { ...FALLBACK, script: raw.trim() };
  }
}

export async function generateDailyScript(topic: string, platforms: Platform[]): Promise<GeneratedScript> {
  const prompt = `Make today's short video about: ${topic || 'a useful AI tip'}.
Platforms: ${platforms.join(', ')}.
Return ONLY a JSON object with these keys:
"title" (under 70 chars), "script" (30-60 second spoken script, Hinglish unless the topic is English-only),
"description" (2-3 lines), "tags" (array of 8-12 short tags), "caption" (Instagram caption with a few hashtags),
"thumbnailIdea" (one visual idea).
Be concrete, no filler, no markdown fences.`;
  const raw = await askCloud(prompt, {
    system:
      'You write short, honest social videos for a developer audience. You never promise things you cannot show.',
  });
  return parseGenerated(raw);
}

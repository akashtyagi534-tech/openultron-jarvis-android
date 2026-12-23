import { describe, expect, it } from 'vitest';
import { buildCreativeBrief, parseQuizJson, quizAveragePct } from './studio';

describe('learning & creative studio', () => {
  it('parses fenced/raw quiz JSON safely and calculates average score', () => {
    const raw = 'Here you go:\n```json\n[{"q":"2+2?","options":["3","4","5"],"answerIndex":1}]\n```';
    const q = parseQuizJson(raw);
    expect(q).toHaveLength(1);
    expect(q[0].answerIndex).toBe(1);
    expect(quizAveragePct([{ id: '1', topic: 'Math', score: 4, total: 5, at: 1 }, { id: '2', topic: 'JS', score: 3, total: 3, at: 2 }])).toBe(90);
  });

  it('builds structured creative briefs for thumbnail/logo/poster/video/music', () => {
    expect(buildCreativeBrief({ kind: 'thumbnail', topic: 'JARVIS v2', style: 'neon' })).toContain('[THUMBNAIL 16:9]');
    expect(buildCreativeBrief({ kind: 'logo', topic: 'Jarvis', style: 'minimal' })).toContain('[LOGO 1:1]');
    expect(buildCreativeBrief({ kind: 'music', topic: 'Monsoon Lo-Fi', style: 'warm' })).toContain('[MUSIC PROMPT]');
  });
});

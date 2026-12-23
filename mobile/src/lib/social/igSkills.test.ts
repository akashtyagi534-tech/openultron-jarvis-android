import { describe, expect, it } from 'vitest';
import { HOOK_FORMULAS, classifyHookFormula, scoreHook } from './igHooks';
import {
  IG_SKILLS,
  PROFILE_RUBRIC,
  detectAiSlop,
  humanizeCaption,
  lintCaption,
  splitReelIntoScenes,
} from './igSkills';

describe('Instagram Agent Skills (13 skills + 26 hooks)', () => {
  it('ships all 13 skills and all 26 hook formulas', () => {
    expect(IG_SKILLS).toHaveLength(13);
    expect(HOOK_FORMULAS).toHaveLength(26);
    const totalPts = PROFILE_RUBRIC.reduce((sum, item) => sum + item.points, 0);
    expect(totalPts).toBe(100);
  });

  it('classifies and scores hooks accurately', () => {
    expect(classifyHookFormula('Stop posting 3 times a day. Post once instead.')?.name).toBe('Negative Command');
    expect(classifyHookFormula('Reel scripts used to take 3 hours. Now they take 5 min.')?.name).toBe('Time Collapse');
    expect(scoreHook('Hey guys welcome back to my video').score).toBeLessThan(50);
    expect(scoreHook('I posted 1 reel daily for 30 days. Here are the real numbers.').score).toBeGreaterThanOrEqual(80);
  });

  it('humanizes AI/IG slop and detects invisible characters & hashtag walls', () => {
    const dirty = 'Stop scrolling! In this video I\'m going to show you how to leverage\u200B AI — game-changer #a #b #c #d #e #f';
    const report = detectAiSlop(dirty);
    expect(report.score).toBeLessThan(60);
    expect(report.issues.length).toBeGreaterThanOrEqual(3);
    const clean = humanizeCaption(dirty);
    expect(clean).not.toContain('\u200B');
    expect(clean).not.toContain('—');
    expect(clean.toLowerCase()).not.toContain('stop scrolling');
  });

  it('lints 125-char caption feed cut and splits reel scripts into 3-4 x 8s 9:16 scenes', () => {
    const lint = lintCaption('Hey guys! ' + 'x'.repeat(140) + ' #a #b #c #d #e #f');
    expect(lint.visible125.length).toBe(125);
    expect(lint.warnings.length).toBeGreaterThanOrEqual(2);

    const split = splitReelIntoScenes(
      'Stop wasting 3 hours writing reels. Open Jarvis on Android. Speak one idea aloud. Get 4 scene prompts ready to shoot.',
      'Jarvis AI Reels',
    );
    expect(split.scenes.length).toBe(4);
    expect(split.totalDurationSec).toBe(32);
    expect(split.scenes[0].visualPrompt).toContain('9:16');
  });
});

/**
 * All 13 Instagram Growth Agent Skills + Deterministic Linters & Scene Splitter.
 * Adapted from https://github.com/Jakeschincariol/instagram-agent-skill (MIT License).
 *
 * Wired cleanly to JARVIS's existing AI Router (`askWithMemory`) with zero new
 * Android permissions and strict Sentinel safety (never posts or DMs silently).
 */
import { askWithMemory } from '../orchestrator';
import { HOOK_FORMULAS, HOOK_RULES, classifyHookFormula } from './igHooks';

export type IgSkillId =
  | 'ig-reel'
  | 'ig-viral'
  | 'ig-caption'
  | 'ig-carousel'
  | 'ig-story'
  | 'ig-comment'
  | 'ig-reply'
  | 'ig-dm'
  | 'ig-repurpose'
  | 'ig-audit'
  | 'ig-profile'
  | 'ig-plan'
  | 'ig-human';

export type IgSkillDef = {
  id: IgSkillId;
  command: `/${IgSkillId}`;
  name: string;
  description: string;
  hinglishHint: string;
  systemPrompt: string;
  requiresSentinelConfirm?: boolean;
};

export const IG_SKILLS: IgSkillDef[] = [
  {
    id: 'ig-reel',
    command: '/ig-reel',
    name: 'Reel Script + 26 Hooks',
    description: 'Turns a raw idea into 3 hook options (from 26 formulas), spoken script, on-screen text (≤6 words), and 3–4 timed 8s scene beats.',
    hinglishHint: 'reel script likho / viral hook banao',
    systemPrompt: `You are an expert Instagram Reel strategist (MIT ig-reel skill). Rules:\n- ${HOOK_RULES.join('\n- ')}\nPick hooks from the 26 proven formulas (${HOOK_FORMULAS.slice(0, 10).map((h) => h.name).join(', ')}...). Output in crisp Hinglish/English with:\n1) 3 Hook options (spoken + on-screen ≤6 words + formula name)\n2) Full 24–32s spoken script\n3) 3–4 timed 8s vertical 9:16 visual scenes\n4) Audio cue & single clear CTA.`,
  },
  {
    id: 'ig-viral',
    command: '/ig-viral',
    name: 'Viral Niche Breakdown',
    description: 'Analyzes niche reels using Outlier Multiple (views / median views) rather than raw views and builds a shootable swipe file.',
    hinglishHint: 'viral reel analysis / swipe file',
    systemPrompt: 'You are a viral Instagram analyst (ig-viral). Rank ideas by outlier multiple (views/median), non-follower reach, and sends/reach. Name the hook formula used, structural rhythm, why it travelled, and write 3 remixable concepts for the user niche.',
  },
  {
    id: 'ig-caption',
    command: '/ig-caption',
    name: 'Caption + 125-Char Lint',
    description: 'Writes Feed-cut safe captions (first 125 chars survive "... more"), plain ask, search keywords, and 3 focused hashtags.',
    hinglishHint: 'caption likho / hashtag banao',
    systemPrompt: 'You are an Instagram caption writer (ig-caption). Decide Job A (video already hooked) vs Job B (caption is hook). Put the punch inside the first 125 characters with ZERO greeting, ZERO opener emoji, and ZERO hashtag wall (strictly 3 focused hashtags). Keep tone human and direct.',
  },
  {
    id: 'ig-carousel',
    command: '/ig-carousel',
    name: 'Carousel Swipe Deck',
    description: 'Builds high-dwell 1080×1350 carousel copy: swipe-earning cover, standalone slide 2, tight step slides, and screenshot-worthy closer.',
    hinglishHint: 'carousel banao / swipe post',
    systemPrompt: 'You are an Instagram carousel architect (ig-carousel). Carousels reward sequence & re-reads. Output Cover + Slide 2 (must stand alone!) + Slides 3–7 (one crisp idea per slide, short bold headline + 1 line proof) + Final summary/CTA slide.',
  },
  {
    id: 'ig-story',
    command: '/ig-story',
    name: 'Daily Story Sequence',
    description: '5-frame story arc (Open → Middle → Ask at frame 4 with poll/question/quiz sticker → Close) built to move followers into DMs.',
    hinglishHint: 'story banao / story ideas',
    systemPrompt: 'You are an Instagram Stories strategist (ig-story). Output 5 daily frames: 1 Open (real moment), 2–3 Middle (process/proof/mistake), 4 Ask (poll/question box/quiz sticker — placed at frame 4 before dropoff), 5 Close (outcome/setup).',
  },
  {
    id: 'ig-comment',
    command: '/ig-comment',
    name: 'High-Leverage Comments',
    description: 'Drafts authentic comments on other creators\' posts using 9 value types (datum, missing case, respectful fork, receipt, real question).',
    hinglishHint: 'comment likho / engage post',
    systemPrompt: 'You are an Instagram engagement editor (ig-comment). Never write generic praise ("great post", emojis only). Offer 3 distinct comments picking from: Add a datum, Missing case, Respectful disagree, Extend one line, Ask real question, Receipt, Correction, or Reframe. Keep each 1–2 sentences.',
    requiresSentinelConfirm: true,
  },
  {
    id: 'ig-reply',
    command: '/ig-reply',
    name: 'Comment Thread Replies',
    description: 'Sorts incoming comments (leads, real questions, critics, trolls) and drafts sharp replies + flags which deserve a Reply-as-Reel.',
    hinglishHint: 'comment ka reply do',
    systemPrompt: 'You are an Instagram community lead (ig-reply). Prioritize comments by reach/conversion impact (leads & specific questions first, trolls ignored). Draft crisp human replies (1 sentence max where possible) and mark 1 comment worth answering as a Reel.',
    requiresSentinelConfirm: true,
  },
  {
    id: 'ig-dm',
    command: '/ig-dm',
    name: 'Warm DM Scripts',
    description: 'Writes non-spammy, context-first DM openers and follow-ups tied to real comments/story replies. Strictly draft-only (Sentinel gate).',
    hinglishHint: 'dm likho / dm draft karo',
    systemPrompt: 'You are an Instagram DM copywriter (ig-dm). Never write salesy cold blasts or fake compliments. Tie message directly to the trigger comment/story, keep under 35 words, end with an easy low-friction question.',
    requiresSentinelConfirm: true,
  },
  {
    id: 'ig-repurpose',
    command: '/ig-repurpose',
    name: 'Content Repurposer',
    description: 'Extracts standalone claims, numbers, stories, mistakes & mechanisms from long videos/notes into Reels, Carousels & Stories.',
    hinglishHint: 'repurpose karo / recycle content',
    systemPrompt: 'You are a content repurposing strategist (ig-repurpose). Do NOT summarize. Extract: Claims, Numbers, Stories, Mechanisms, Mistakes, and Quotable Lines (with counts), then map each extract to the single best format (Reel / Carousel / Story).',
  },
  {
    id: 'ig-audit',
    command: '/ig-audit',
    name: 'Insights Post-Mortem Audit',
    description: 'Audits past posts via Outlier Multiple, Non-Follower Reach, Hold at 3s, Avg Watch Time, Sends/Reach, and Follows/Reach.',
    hinglishHint: 'content audit karo / analytics dekho',
    systemPrompt: 'You are an Instagram analytics auditor (ig-audit). Judge performance on Outlier Multiple (views/median), Non-Follower Reach %, 3s Hold, Avg Watch Time, Sends/Reach, and Follows/Reach — never raw views. Output: 3 keep doing, 3 stop doing, 2 concrete experiments.',
  },
  {
    id: 'ig-profile',
    command: '/ig-profile',
    name: 'Profile 100-Point Rubric',
    description: 'Scores your Instagram profile honestly out of 100 across 12 weighted items (Name SEO, Bio line 1, Pinned 3, Link, Highlights, Grid) + rewrites.',
    hinglishHint: 'profile audit karo / bio fix karo',
    systemPrompt: 'You are an Instagram profile optimization specialist (ig-profile). Score honestly out of 100 using the 12-item rubric (Name field 12, Bio line 1 12, Bio body 8, Pinned 3 10, Link 8, Highlights 8, Grid 8, Photo 6, Handle 6, Category/Contact 6, Recent Activity 10, Story Presence 6). Then rewrite Name field (≤30 chars), Bio (≤150 chars), Pinned 3 strategy, and Highlights.',
  },
  {
    id: 'ig-plan',
    command: '/ig-plan',
    name: 'Weekly Content Calendar',
    description: 'Builds a balanced 7-day Instagram plan (4–5 feed posts, ≥3 Reels + Carousels + daily Stories + 10 engagement targets).',
    hinglishHint: 'weekly instagram plan banao',
    systemPrompt: 'You are an Instagram growth planner (ig-plan). Create a 7-day calendar with 4–5 posts (at least 3 Reels, 1–2 Carousels), daily Story angle, hook formula per Reel, posting goal (Reach/Trust/Convert), and never two identical content types back-to-back.',
  },
  {
    id: 'ig-human',
    command: '/ig-human',
    name: 'De-Slop & Humanize',
    description: 'Strips invisible watermark chars, em-dashes, AI slop clichés & IG spam ("stop scrolling", "in this video", hashtag walls), then scores humanness.',
    hinglishHint: 'humanize karo / de-slop karo',
    systemPrompt: 'You are an authentic human editor (ig-human). Rewrite to sound like a real creator speaking out loud in natural Hinglish/English. Remove em-dashes, buzzwords (delve, leverage, unlock, seamless, game-changing), video preambles, emoji bullet lists, and generic CTA bait. Keep concrete facts intact.',
  },
];

export const getIgSkill = (id: IgSkillId): IgSkillDef =>
  IG_SKILLS.find((s) => s.id === id) ?? IG_SKILLS[0];

// ------------------------------------------------ Profile 12-item Rubric (100 pts)
export const PROFILE_RUBRIC: Array<{ id: string; label: string; points: number; tip: string }> = [
  { id: 'name_field', label: 'Name Field (SEO ≤30 chars)', points: 12, tip: 'Name + searchable role, e.g. "Akash | AI & Jarvis Builds"' },
  { id: 'bio_first_line', label: 'Bio Line 1 (Who + Outcome)', points: 12, tip: 'Name who this helps and what changes — not job nouns' },
  { id: 'bio_body', label: 'Bio Body (Proof / Offer)', points: 8, tip: '1 proof point or specific offer inside 150 chars' },
  { id: 'pinned_three', label: 'Pinned 3 Grid Posts', points: 10, tip: 'Best proof + clearest offer + best intro' },
  { id: 'link', label: 'Bio Link (1 Clear Door)', points: 8, tip: '1 matching destination beats an 11-link tree' },
  { id: 'highlights', label: 'Highlights (4–6 Buyer Qs)', points: 8, tip: 'Results, How it works, Builds, About' },
  { id: 'grid_legibility', label: 'Top 9 Covers Legible', points: 8, tip: 'Deliberate Reel covers readable at thumbnail size' },
  { id: 'photo', label: 'Profile Photo Clarity', points: 6, tip: 'Face ~60% of 40px circle, bright background' },
  { id: 'handle', label: 'Sayable Clean Handle', points: 6, tip: 'Consistent across platforms, no stacked underscores' },
  { id: 'category_contact', label: 'Professional Account + Contact', points: 6, tip: 'Creator/Business enabled with working contact button' },
  { id: 'recent_activity', label: 'Recent Activity (≤7 days)', points: 10, tip: 'Posted within 7 days and answered comments' },
  { id: 'story_presence', label: 'Active Story Ring', points: 6, tip: 'Most days active to show real person behind page' },
];

// ------------------------------------------------ Offline De-Slop & Humanizer (`ig-human`)
const SLOP_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bdelve into\b/gi, 'look at'],
  [/\bdeep dive\b/gi, 'breakdown'],
  [/\bleverag(?:e|ing)\b/gi, 'use'],
  [/\butiliz(?:e|ing)\b/gi, 'use'],
  [/\bharness\b/gi, 'use'],
  [/\bunlock\b/gi, 'get'],
  [/\belevate\b/gi, 'improve'],
  [/\bseamless(?:ly)?\b/gi, 'clean'],
  [/\bgame[- ]chang(?:er|ing)\b/gi, 'big deal'],
  [/\bgroundbreaking\b/gi, 'new'],
  [/\bin today'?s fast-paced world\b/gi, 'right now'],
  [/\bin today'?s digital age\b/gi, 'right now'],
  [/\bin this video i'?m going to show you\b/gi, ''],
  [/\bin today'?s video\b/gi, ''],
  [/\bstop scrolling[,.!]?\s*/gi, ''],
  [/\bdon'?t scroll past this[,.!]?\s*/gi, ''],
  [/\blet that sink in[,.!]?\s*/gi, ''],
  [/\bwithout further ado[,.!]?\s*/gi, ''],
  [/\bfollow for more[,.!]?\s*/gi, ''],
  [/\bdouble tap if\b/gi, ''],
  [/\bmoreover\b/gi, 'also'],
  [/\bfurthermore\b/gi, 'also'],
  [/\badditionally\b/gi, 'also'],
  [/\bin conclusion\b/gi, 'so'],
];

export type SlopReport = {
  score: number; // 0..100 human score (higher = more human)
  issues: string[];
  cleaned: string;
};

export function humanizeCaption(raw: string): string {
  let out = raw
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD\u180E\u061C\u200E\u200F\u2063]/g, '')
    .replace(/[\u00A0\u202F\u2009\u2007\u2003\u2002]/g, ' ')
    .replace(/—/g, ', ')
    .replace(/–/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...');

  for (const [re, rep] of SLOP_REPLACEMENTS) {
    out = out.replace(re, rep);
  }
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export function detectAiSlop(text: string): SlopReport {
  const issues: string[] = [];
  let penalty = 0;

  if (/[\u200B-\u200D\u2060\uFEFF\u00AD]/.test(text)) {
    penalty += 15;
    issues.push('Contains invisible watermark characters.');
  }
  if (/—/.test(text)) {
    penalty += 10;
    issues.push('Contains em-dash (—); swap for comma or period.');
  }
  for (const [re] of SLOP_REPLACEMENTS) {
    if (re.test(text)) {
      penalty += 8;
      issues.push(`AI/IG slop phrase matched: ${re.source.slice(0, 32)}`);
    }
    re.lastIndex = 0;
  }
  const tagCount = (text.match(/#[\w]+/g) ?? []).length;
  if (tagCount >= 5) {
    penalty += 12;
    issues.push(`Hashtag wall (${tagCount} tags) — trim to 3 focused hashtags.`);
  }
  if (/\bas an ai\b|\bas a language model\b/i.test(text)) {
    penalty += 30;
    issues.push('AI self-reference detected.');
  }

  return {
    score: Math.max(0, 100 - penalty),
    issues: issues.slice(0, 10),
    cleaned: humanizeCaption(text),
  };
}

// ------------------------------------------------ Offline Caption 125-char Feed Cut Linter
export type CaptionLint = {
  visible125: string;
  hiddenTail: string;
  hashtagCount: number;
  warnings: string[];
};

export function lintCaption(caption: string): CaptionLint {
  const clean = caption.trim();
  const visible125 = clean.slice(0, 125);
  const hiddenTail = clean.slice(125);
  const hashtagCount = (clean.match(/#[\w]+/g) ?? []).length;
  const warnings: string[] = [];
  if (/^(hey|hi|hello|namaste|good morning)/i.test(visible125)) {
    warnings.push('Line 1 starts with a greeting — wastes the "... more" preview.');
  }
  if (/^#/.test(visible125)) {
    warnings.push('Do not start caption with a hashtag.');
  }
  if (hashtagCount > 5) {
    warnings.push(`${hashtagCount} hashtags detected — keep strictly 3–5 relevant tags.`);
  }
  if (clean.length > 2200) {
    warnings.push(`Over Instagram 2,200 char limit (${clean.length}).`);
  }
  return { visible125, hiddenTail, hashtagCount, warnings };
}

// ------------------------------------------------ Step A: Scene Splitter (3–4 × ~8s 9:16 prompts)
export type ReelScenePrompt = {
  index: number;
  durationSec: number;
  timeRange: string;
  spokenLine: string;
  onScreenText: string;
  visualPrompt: string;
};

export type SplitReelPackage = {
  scenes: ReelScenePrompt[];
  totalDurationSec: number;
  audioCue: string;
  hookFormulaName: string;
};

export function splitReelIntoScenes(scriptOrIdea: string, topic: string): SplitReelPackage {
  const cleanTopic = topic.trim() || 'AI Automation';
  const rawLines = scriptOrIdea
    .split(/[\n.!?]+/)
    .map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)]|scene\s*\d+[:\-]?)\s*/i, '').trim())
    .filter((s) => s.length >= 6);

  const count = rawLines.length >= 4 ? 4 : 3;
  const beats: string[] = [];
  for (let i = 0; i < count; i++) {
    beats.push(
      rawLines[i] ||
        (i === 0
          ? `Watch how ${cleanTopic} works in seconds.`
          : i === count - 1
            ? `Save this workflow and try ${cleanTopic} today.`
            : `Step ${i}: practical demo of ${cleanTopic} on mobile.`),
    );
  }

  const hookMatch = classifyHookFormula(beats[0]);
  const visualStyles = [
    'Dynamic push-in close-up, glowing cyan holographic HUD overlay, crisp high-contrast lighting',
    'Over-the-shoulder smartphone screen demo, sharp kinetic motion cuts, dark studio backdrop',
    'Fast split-screen before/after visual comparison with subtle neon amber accents',
    'Clean hero pull-back shot with bold readable subtitle bar and smooth loop ending',
  ];

  const scenes: ReelScenePrompt[] = beats.map((line, i) => {
    const start = i * 8;
    const end = start + 8;
    const onScreen = line.split(/\s+/).slice(0, 6).join(' ').replace(/[,:;]+$/, '').toUpperCase();
    return {
      index: i + 1,
      durationSec: 8,
      timeRange: `${start}s–${end}s`,
      spokenLine: line,
      onScreenText: onScreen,
      visualPrompt: `9:16 vertical cinematic 8s clip — Scene ${i + 1}/${count} for "${cleanTopic}". Action: ${line}. Visual: ${visualStyles[i % visualStyles.length]}. No watermarks, ultra-crisp 1080x1920 framing.`,
    };
  });

  return {
    scenes,
    totalDurationSec: count * 8,
    audioCue: 'Upbeat minimalist electronic pulse (110–120 BPM) at -18 dB under crisp Hindi/Hinglish voiceover.',
    hookFormulaName: hookMatch ? `#${hookMatch.id} ${hookMatch.name}` : 'Custom Hook',
  };
}

// ------------------------------------------------ Live AI Skill Runner
export async function runIgSkill(
  skillId: IgSkillId,
  userInput: string,
  opts: { signal?: AbortSignal } = {},
): Promise<{ skill: IgSkillDef; output: string; slopScore?: number }> {
  const skill = getIgSkill(skillId);
  const input = userInput.trim() || 'AI Android assistant Jarvis Reels';
  if (skillId === 'ig-human') {
    const local = detectAiSlop(input);
    try {
      const refined = await askWithMemory(`${skill.systemPrompt}\n\nDraft:\n${local.cleaned}`, {
        agentId: 'thunder',
        signal: opts.signal,
      });
      return { skill, output: humanizeCaption(refined), slopScore: detectAiSlop(refined).score };
    } catch {
      return {
        skill,
        output: local.cleaned,
        slopScore: local.score,
      };
    }
  }
  const raw = await askWithMemory(
    `Skill: ${skill.command} (${skill.name})\nUser request:\n${input}\n\nKeep output crisp, practical, human-sounding, and ready to shoot/post.`,
    { agentId: 'thunder', signal: opts.signal },
  );
  const cleaned = humanizeCaption(raw);
  return { skill, output: cleaned, slopScore: detectAiSlop(cleaned).score };
}

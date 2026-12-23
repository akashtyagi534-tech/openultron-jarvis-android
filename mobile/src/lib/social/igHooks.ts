/**
 * 26 Instagram Reel Hook Formulas + Hook Scorer & Classifier.
 * Adapted from https://github.com/Jakeschincariol/instagram-agent-skill (MIT License).
 */
export type HookFormula = {
  id: number;
  name: string;
  template: string;
  example: string;
  onScreen: string;
  bestFor: string;
  trap: string;
  match: string;
};

export const HOOK_RULES: string[] = [
  'Write the spoken line and on-screen line separately (on-screen ≤ 6 blunt words).',
  'No setup: start at the sentence you would normally reach at second 6.',
  'Say the concrete number ("20 min", "47 reels", "₹15,000").',
  'First frame is a hook too: motion + crisp text at 0:00.',
  'Put something specific only you can say.',
  'Deliver the promise before the halfway mark.',
];

export const HOOK_FORMULAS: HookFormula[] = [
  { id: 1, name: 'Cost Confession', template: '{Specific amount} is what {one mistake} cost me.', example: '₹18,000 is what one missing setting cost me.', onScreen: '₹18,000 MISTAKE', bestFor: 'Trust fast', trap: 'Fake non-numeric cost', match: '(?:\\$|₹|rs\\.?)\\s?\\d[\\d,]*\\s+(?:is|was) what|\\bcost (?:me|us|him|her|them)\\b|\\blost\\b[^.!?]{0,20}(?:\\$|₹)\\s?\\d' },
  { id: 2, name: 'Negative Command', template: 'Stop {common action}. Do {alternative} instead.', example: 'Stop posting 3 times a day. Post once and reply to every comment.', onScreen: 'STOP POSTING 3X', bestFor: 'Saves and debate', trap: 'Habit nobody actually has', match: '^\\s*(?:stop|quit|never|don\'?t|dont)\\b|\\b(?:do not|don\'?t|never) (?:do|be|make|buy|use|start|say|post|take)\\b' },
  { id: 3, name: 'Nobody Tells You', template: 'Nobody tells you that {uncomfortable truth}.', example: 'Nobody tells you that your first 30 reels are supposed to flop.', onScreen: 'FIRST 30 WILL FLOP', bestFor: 'New audiences', trap: 'Truth everyone already repeats', match: '\\b(?:nobody|no one)\\s+(?:ever\\s+)?(?:tells|told|talks|says|mentions|teaches)\\b' },
  { id: 4, name: 'The Replacement', template: '{This thing} replaced {expensive thing} for {price}.', example: 'This free AI workflow replaced the editor I paid ₹25,000/month.', onScreen: '₹25K -> FREE', bestFor: 'Tool demos', trap: 'Overstating replacement %', match: '\\breplaced?\\b|\\binstead of (?:paying|hiring)\\b' },
  { id: 5, name: 'Time Collapse', template: 'This used to take me {long time}. It now takes {short time}.', example: 'Reel scripts used to take 3 hours. Now they take 4 minutes.', onScreen: '3 HOURS -> 4 MIN', bestFor: 'Speed workflows', trap: 'Unbelievable ratio', match: '\\bused to take\\b|\\bnow (?:it )?(?:only )?takes?\\b|\\btakes? (?:me )?\\d+\\s*(?:sec|min|hour|hr)' },
  { id: 6, name: 'The Receipt', template: 'I {did thing} for {N days}. Here are the actual numbers.', example: 'I posted 1 AI reel daily for 30 days. Real DM numbers inside.', onScreen: '30 DAYS. REAL DATA.', bestFor: 'Experiments + screen recording', trap: 'No real screen/proof shown', match: '\\bfor\\s+\\d+\\s+(?:days?|weeks?|months?|years?)\\b|\\bactual numbers\\b|\\breal numbers\\b' },
  { id: 7, name: 'Wrong Way, Right Way', template: 'You are doing {thing} wrong, and it is not your fault. {The fix}.', example: 'You write captions wrong, and it is not your fault. Only 125 chars show.', onScreen: 'CAPTIONS GET CUT', bestFor: 'Teaching', trap: 'Skipping "not your fault"', match: '\\b(?:big(?:gest)?|common) mistake\\b|\\bdoing (?:it|this) wrong\\b' },
  { id: 8, name: 'Insider Leak', template: 'I spent {N years} inside {thing}. Here is what we never said.', example: 'I spent 3 years building Android AI tools. Here is what tutorials hide.', onScreen: '3 YEARS INSIDE', bestFor: 'Credible authority', trap: 'Brochure secret', match: '\\bi (?:spent|worked|ran|built)\\b[^.!?]*\\b\\d+\\s*\\+?\\s*years?\\b|\\bnever (?:told|said|showed)\\b' },
  { id: 9, name: 'The Steal', template: 'Steal this {artifact}. It took me {time} to get right.', example: 'Steal this 4-scene AI reel prompt template.', onScreen: 'STEAL THIS PROMPT', bestFor: 'Saves & sends', trap: 'Artifact not screenshot-ready on screen', match: '^\\s*steal\\b|\\bsteal (?:this|these|my)\\b' },
  { id: 10, name: 'If This, Then Watch', template: 'If you {specific situation}, the next {N seconds} fix it.', example: 'If your reels get 300 views and 0 follows, the next 28 seconds fix it.', onScreen: 'VIEWS, NO FOLLOWS?', bestFor: 'Qualifying buyers', trap: 'Too broad ("if you want to grow")', match: '^\\s*if (?:you|your|my|they)\\b' },
  { id: 11, name: 'Numbered With A Favourite', template: '{N} {things} that {outcome}. Number {k} is the one nobody uses.', example: '5 AI prompts that double reel saves. #4 is the one nobody uses.', onScreen: '5 PROMPTS. #4 WINS.', bestFor: 'Mid-video retention', trap: 'N > 7 feels padded', match: '^\\s*(?:here are\\s+)?\\d+\\s+\\w+|\\bnumber \\d+\\b|#\\d+\\b' },
  { id: 12, name: 'The Objection', template: '"{Verbatim objection}." Fine. Here is the version that works anyway.', example: '"I do not want to show my face." Fine. Here is the faceless AI reel stack.', onScreen: '"NO FACE ON CAMERA"', bestFor: 'Converting skeptics', trap: 'Fake invented objection', match: '^\\s*["“\'][^"”\']{5,120}["”\'][,.]?\\s*(?:fine|ok|here)' },
  { id: 13, name: 'Before And After', template: '{Old thing}. {New thing}. {One lever that changed}.', example: 'Old profile: 220 views. New profile: 14K. I only changed the name field.', onScreen: 'OLD / NEW', bestFor: 'Visual transformations', trap: 'Naming 3 levers instead of 1', match: '\\bbefore\\b[^.!?]*\\bafter\\b|\\bthis was\\b[^.!?]*\\bthis is\\b' },
  { id: 14, name: 'The Callout', template: '{Specific group}, this is the one you have been ignoring.', example: 'Android devs building AI apps: stop ignoring local Keystore.', onScreen: 'ANDROID AI DEVS', bestFor: 'High send/tag rate', trap: 'Group too huge', match: '^\\s*(?:every|all|any)\\s+\\w+|^\\s*(?:attention|listen up)\\b' },
  { id: 15, name: 'The Flop Record', template: 'My first {N} {attempts} did nothing. Here is what changed on {N+1}.', example: 'My first 24 reels died at 200 views. #25 hit 90K from one hook tweak.', onScreen: '24 FLOPS, THEN 90K', bestFor: 'Relatable growth stories', trap: 'Blaming luck', match: '\\bmy first\\s+\\d+\\b|\\bfirst\\s+\\d+\\s+(?:reels?|videos?|posts?)\\b' },
  { id: 16, name: 'The Verbatim Question', template: '"{Exact question}" - I get this every week.', example: '"How do I make an AI reel from my phone without a PC?"', onScreen: 'ASKED EVERY WEEK', bestFor: 'Instagram search SEO', trap: 'Over-polishing their phrasing', match: '^\\s*["“\']?(?:how|what|why|when|where|who|can|should|do|is|kaise|kya)\\b[^?]{3,110}\\?' },
  { id: 17, name: 'Head To Head', template: '{A} vs {B}. I ran both for {time} and one was not close.', example: 'Carousels vs Reels. I ran both for 60 days — one won 4x.', onScreen: 'CAROUSELS vs REELS', bestFor: 'Comments & debate', trap: 'Diplomatic non-answer', match: '\\b(?:vs\\.?|versus)\\b|\\bdifference between\\b' },
  { id: 18, name: 'Cold Open Demo', template: '{Start mid-action.} Watch what this does.', example: 'Watch what happens when Jarvis turns one voice note into a full reel.', onScreen: 'WATCH THIS', bestFor: 'Screen demos & AI apps', trap: 'Slow payoff (> 4s)', match: '^\\s*watch (?:what|this|me)\\b|^\\s*(?:let me|lemme) show you\\b|^\\s*dekho\\b' },
  { id: 19, name: 'The Deadline', template: '{Thing} changes on {date}. Do {action} before then.', example: 'Check your top 9 reel covers before posting another video today.', onScreen: 'BEFORE YOU POST', bestFor: 'Real urgency', trap: 'Fake countdowns', match: '\\bbefore (?:you|it|they)\\b|\\bchanges on\\b|\\bby 20\\d\\d\\b' },
  { id: 20, name: 'Permission', template: 'You do not need {thing everyone says}. You need {simpler lever}.', example: 'You do not need a studio camera. You need a sharp 2-second hook.', onScreen: 'NO STUDIO NEEDED', bestFor: 'High saves (relief)', trap: 'Leaving no replacement lever', match: '\\byou (?:do not|don\'?t|dont) need\\b|\\bzaroorat nahi\\b' },
  { id: 21, name: 'Mid-Sentence Start', template: '...and that is when {the turn}.', example: '...and that is when the app sent the wrong prompt to Instagram.', onScreen: 'IT POSTED WRONG', bestFor: 'Stories', trap: 'Never explaining setup by 8s', match: '^\\s*(?:\\.\\.\\.|…)|^\\s*and (?:that\'?s|that is|then) when\\b' },
  { id: 22, name: 'Contrarian Flip', template: '{Well-known saying, inverted.}', example: 'Consistency beats luck only after your hook stops sucking.', onScreen: 'HOOK > CONSISTENCY', bestFor: 'Comment spike', trap: 'Inverting a phrase nobody uses', match: '\\b(?:beats?|is dead|is wrong|is overrated|is underrated)\\b' },
  { id: 23, name: 'The Statistic', template: '{N}% of {group} {surprising fact}.', example: '82% of viewers decide whether to swipe in under 2 seconds.', onScreen: '82% SWIPE IN 2 SEC', bestFor: 'Sends', trap: 'Unsourced invented stat', match: '^\\s*\\d[\\d,.]*\\s?%|\\b\\d[\\d,.]*\\s?%\\s+of\\b' },
  { id: 24, name: 'The Reveal', template: 'This is the new {thing} — and it fixes {one pain}.', example: 'This is my mobile Jarvis v1.2 — it plans and posts reels by voice.', onScreen: 'THE NEW JARVIS', bestFor: 'Product/build launches', trap: 'No stake or pain named', match: '^\\s*(?:so,?\\s+)?(?:this|here) (?:is|are)\\s+(?:the\\s+)?(?:new|my new)\\b' },
  { id: 25, name: 'Someone Else\'s Result', template: 'One {person} {outcome} in {time}.', example: 'One solo dev hit 100K followers in 45 days using 25-second demos.', onScreen: '100K IN 45 DAYS', bestFor: 'Borrowed proof', trap: 'Anonymous rumor with no context', match: '\\bthere (?:was|is) (?:one|a)\\b|\\bone (?:creator|dev|founder|guy)\\b' },
  { id: 26, name: 'The Superlative', template: 'The {fastest / biggest / only} {thing} is {answer}.', example: 'The fastest way to build an AI assistant is automating 1 real habit.', onScreen: 'THE FASTEST WAY', bestFor: 'Sharp single-claim reels', trap: 'Soft answer like "consistency"', match: '^\\s*(?:the\\s+)?(?:fastest|quickest|best|worst|biggest|only|#1)\\s+\\w+' },
];

export const CLASSIFY_ORDER = [1, 23, 5, 4, 3, 15, 20, 7, 9, 26, 25, 24, 18, 17, 8, 6, 16, 12, 10, 2, 13, 19, 21, 22, 11, 14];

export function classifyHookFormula(line: string): HookFormula | null {
  const byId = new Map(HOOK_FORMULAS.map((h) => [h.id, h]));
  for (const id of CLASSIFY_ORDER) {
    const f = byId.get(id);
    if (!f) continue;
    try {
      if (new RegExp(f.match, 'i').test(line)) return f;
    } catch {
      /* skip invalid pattern */
    }
  }
  return null;
}

export type HookScore = {
  score: number; // 0..100
  formula: HookFormula | null;
  checks: string[];
};

export function scoreHook(line: string): HookScore {
  const clean = line.trim();
  if (!clean) return { score: 0, formula: null, checks: ['Empty hook.'] };
  const checks: string[] = [];
  let score = 25;

  const words = clean.split(/\s+/).length;
  if (words >= 4 && words <= 18) {
    score += 20;
    checks.push(`✓ Tight length (${words} words)`);
  } else {
    checks.push(`⚠ Ideal spoken hook is 4–18 words (got ${words})`);
  }

  if (/\d/.test(clean)) {
    score += 20;
    checks.push('✓ Concrete number present');
  } else {
    checks.push('⚠ Add a specific number (time, ₹/$, %, count)');
  }

  if (/^(hey guys|hi everyone|hello friends|namaste dosto|in this video|in today's video|stop scrolling)/i.test(clean)) {
    score -= 20;
    checks.push('✗ Greeting/preamble kills the first 2 seconds');
  } else {
    score += 15;
    checks.push('✓ Zero weak greeting preamble');
  }

  const formula = classifyHookFormula(clean);
  if (formula) {
    score += 20;
    checks.push(`✓ Matches Hook #${formula.id}: ${formula.name}`);
  } else {
    checks.push('⚠ Does not match one of the 26 proven formulas yet');
  }

  return { score: Math.max(0, Math.min(100, score)), formula, checks };
}

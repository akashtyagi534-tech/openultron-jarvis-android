/**
 * JARVIS ULTRA Phase 6 — Learning, Quiz & Creative Prompt Studio Helpers.
 * Note: External Image/Video/Music generation APIs are optional paid/freemium
 * keys stored exclusively in Android Keystore (`SecureKeys`).
 */
export const MEDIA_GEN_IMAGE_KEY = 'ultron.mediaGen.imageKey';
export const MEDIA_GEN_VIDEO_KEY = 'ultron.mediaGen.videoKey';
export const MEDIA_GEN_MUSIC_KEY = 'ultron.mediaGen.musicKey';

export type QuizQuestion = {
  q: string;
  options: string[];
  answerIndex: number;
};

export type QuizAttempt = {
  id: string;
  topic: string;
  score: number;
  total: number;
  at: number;
};

export type LearningPlan = {
  id: string;
  topic: string;
  milestones: Array<{ label: string; done: boolean }>;
};

const QUIZ_KEY = 'jarvis.ultra.quizHistory.v1';
const PLAN_KEY = 'jarvis.ultra.learningPlans.v1';

export function parseQuizJson(raw: string): QuizQuestion[] {
  const match = raw.match(/\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const arr = JSON.parse(match[0]) as Array<{ q?: string; options?: string[]; answerIndex?: number }>;
    return arr
      .filter((x) => x.q && Array.isArray(x.options) && x.options.length >= 2)
      .map((x) => ({
        q: String(x.q).trim(),
        options: x.options!.slice(0, 4).map((o) => String(o).trim()),
        answerIndex: Math.max(0, Math.min(x.options!.length - 1, Number(x.answerIndex) || 0)),
      }))
      .slice(0, 10);
  } catch {
    return [];
  }
}

export function loadQuizHistory(): QuizAttempt[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(QUIZ_KEY) : null;
    return raw ? (JSON.parse(raw) as QuizAttempt[]) : [];
  } catch {
    return [];
  }
}

export function recordQuizAttempt(topic: string, score: number, total: number): QuizAttempt {
  const a: QuizAttempt = { id: `qz-${Date.now()}`, topic: topic.trim() || 'Quiz', score, total: Math.max(1, total), at: Date.now() };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUIZ_KEY, JSON.stringify([a, ...loadQuizHistory()].slice(0, 50)));
    }
  } catch {
    /* ignore */
  }
  return a;
}

export function quizAveragePct(rows: QuizAttempt[]): number {
  if (!rows.length) return 0;
  const totalPct = rows.reduce((acc, r) => acc + (r.score / Math.max(1, r.total)) * 100, 0);
  return Math.round(totalPct / rows.length);
}

export function loadLearningPlans(): LearningPlan[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PLAN_KEY) : null;
    return raw ? (JSON.parse(raw) as LearningPlan[]) : [];
  } catch {
    return [];
  }
}

export function saveLearningPlans(plans: LearningPlan[]): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(PLAN_KEY, JSON.stringify(plans.slice(0, 30)));
  } catch {
    /* ignore */
  }
}

export function buildCreativeBrief(opts: {
  kind: 'thumbnail' | 'logo' | 'poster' | 'video' | 'music';
  topic: string;
  style: string;
  ratio?: string;
}): string {
  const topic = opts.topic.trim() || 'Futuristic AI Assistant';
  const style = opts.style.trim() || 'cinematic cyber-blue neon';
  const ratio = opts.ratio || (opts.kind === 'thumbnail' ? '16:9' : opts.kind === 'logo' ? '1:1' : '9:16');
  switch (opts.kind) {
    case 'thumbnail':
      return `[THUMBNAIL ${ratio}] High-CTR focal subject: ${topic}. Style: ${style}, bold contrast rim lighting, clean negative space for 3-word Hindi/English hook text, ultra-sharp depth of field.`;
    case 'logo':
      return `[LOGO ${ratio}] Minimal vector emblem for "${topic}". Style: ${style}, geometric balance, transparent dark/light background friendly, crisp silhouette at 48px app icon scale.`;
    case 'poster':
      return `[POSTER ${ratio}] Dramatic key art for "${topic}". Style: ${style}, layered foreground/background depth, title-safe top/bottom bands, editorial typography mood.`;
    case 'video':
      return `[AI VIDEO ${ratio}] 8s dynamic shot of "${topic}". Style: ${style}, smooth dolly-in camera motion, crisp lighting shifts, hook frame in first 1.2s, loop-friendly ending.`;
    case 'music':
      return `[MUSIC PROMPT] Original track inspired by "${topic}". Mood/genre: ${style}, catchy 8-bar intro hook, clean dynamic build, Hindi/Hinglish vocal space, studio mix clarity.`;
  }
}

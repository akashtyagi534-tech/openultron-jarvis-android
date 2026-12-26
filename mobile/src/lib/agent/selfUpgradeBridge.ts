/**
 * Self-Upgrade Bridge ("Research -> Prompt -> Antigravity").
 *
 * 1. `scanIdeasAndBuildPrompt()` (Hacker / Ultron agents): reads a target GitHub
 *    repo via GitHub API, YouTube search/video notes, or web search results, then
 *    generates a concise, ready-to-paste implementation prompt tailored to
 *    `openultron-jarvis-android`.
 * 2. `sendPromptToAntigravity(promptText, opts)`:
 *    - Default (`approved: false`): copies prompt to clipboard, opens Antigravity,
 *      fills the chat input box via Accessibility (`ACTION_SET_TEXT` / paste), and
 *      PAUSES at the Sentinel Safety Gate for 1-tap confirmation before tapping Send.
 *    - Approved (`approved: true`): taps Send (or re-runs handoff with autoSend).
 */
import { askWithMemory } from '../orchestrator';
import { githubSearch, webSearch, type Finding } from './research';
import { resolveRepoSlug } from './repoCopilot';
import { UltronAutomation } from '../../plugins/automation';
import type { AgentId } from '../agents/registry';

export type SelfUpgradeScanInput = {
  topic?: string;
  repoUrl?: string;
  youtubeNotes?: string;
  agent?: Extract<AgentId, 'hacker' | 'ultron'>;
};

export type SelfUpgradePlan = {
  agent: Extract<AgentId, 'hacker' | 'ultron'>;
  topic: string;
  repoSlug?: string;
  findings: Finding[];
  summary: string;
  prompt: string;
};

export type SendAntigravityResult = {
  ok: boolean;
  copied: boolean;
  pasted: boolean;
  sent: boolean;
  pendingApproval: boolean;
  text: string;
};

export type SelfUpgradeDeps = {
  fetchGithubRepo?: (slug: string) => Promise<{ name: string; description: string; readme: string; tree: string[] }>;
  searchGithub?: (query: string, limit?: number) => Promise<Finding[]>;
  searchWeb?: (query: string) => Promise<Finding[]>;
  askLlm?: (prompt: string, agent: Extract<AgentId, 'hacker' | 'ultron'>) => Promise<string>;
};

let pendingAntigravityPrompt: string | null = null;

export function setPendingAntigravityPrompt(prompt: string | null): void {
  pendingAntigravityPrompt = prompt && prompt.trim() ? prompt.trim() : null;
}

export function getPendingAntigravityPrompt(): string | null {
  return pendingAntigravityPrompt;
}

export function consumePendingAntigravityPrompt(): string | null {
  const cur = pendingAntigravityPrompt;
  pendingAntigravityPrompt = null;
  return cur;
}

async function defaultFetchGithubRepo(slug: string): Promise<{ name: string; description: string; readme: string; tree: string[] }> {
  const base = `https://api.github.com/repos/${slug}`;
  const headers = { Accept: 'application/vnd.github+json' };
  const [metaRes, readmeRes] = await Promise.all([
    fetch(base, { headers }),
    fetch(`${base}/readme`, { headers }).catch(() => null),
  ]);
  if (!metaRes.ok) throw new Error(`GitHub repo ${slug} HTTP ${metaRes.status}`);
  const meta = (await metaRes.json()) as { full_name?: string; description?: string; default_branch?: string };
  let readme = '';
  if (readmeRes && readmeRes.ok) {
    const rj = (await readmeRes.json()) as { content?: string };
    if (rj.content && typeof atob === 'function') {
      try {
        readme = atob(rj.content.replace(/\s+/g, '')).slice(0, 2400);
      } catch {
        readme = '';
      }
    }
  }
  let tree: string[] = [];
  const branch = meta.default_branch || 'main';
  try {
    const tRes = await fetch(`${base}/git/trees/${encodeURIComponent(branch)}?recursive=0`, { headers });
    if (tRes.ok) {
      const tj = (await tRes.json()) as { tree?: Array<{ path?: string }> };
      tree = (tj.tree ?? []).map((e) => e.path || '').filter(Boolean).slice(0, 25);
    }
  } catch {
    /* optional tree summary */
  }
  return {
    name: meta.full_name || slug,
    description: meta.description || '',
    readme,
    tree,
  };
}

/** Deterministic fallback prompt template when LLM returns empty or lacks verification steps. */
export function buildAntigravityPromptTemplate(topic: string, findings: Finding[], repoSlug?: string): string {
  const refs = findings
    .slice(0, 4)
    .map((f) => `- ${f.title}${f.url ? ` (${f.url})` : ''}${f.summary ? `: ${f.summary.slice(0, 120)}` : ''}`)
    .join('\n');
  return [
    `Upgrade \`openultron-jarvis-android\` with improvements for: ${topic}${repoSlug ? ` (reference: ${repoSlug})` : ''}.`,
    '',
    refs ? `Reference findings:\n${refs}` : 'Keep implementation minimal, clean, and compatible with existing features.',
    '',
    'Requirements:',
    '- Inspect existing Java/TypeScript modules first and reuse helpers cleanly.',
    '- Do NOT touch unrelated untracked files (`backend/`, `PaywallModal`, QR images, local APKs).',
    '- Verify with `npx tsc --noEmit`, relevant Vitest tests, and `:app:compileDebugJavaWithJavac` if Android files changed.',
    '- Report exact files changed and test results before pushing.',
  ].join('\n');
}

/**
 * Scan a GitHub repo, YouTube/web search notes, or topic using Hacker/Ultron and
 * generate a clean, ready-to-paste Antigravity implementation prompt.
 */
export async function scanIdeasAndBuildPrompt(
  input: SelfUpgradeScanInput,
  deps: SelfUpgradeDeps = {},
): Promise<SelfUpgradePlan> {
  const topic = (input.topic || '').trim() || 'Android voice assistant speed and accessibility reliability';
  const agent: Extract<AgentId, 'hacker' | 'ultron'> =
    input.agent ?? (/(security|audit|owasp|hack|vuln)/i.test(topic) ? 'hacker' : 'ultron');
  const slug = resolveRepoSlug(input.repoUrl || input.topic || '') || undefined;
  const fetchRepo = deps.fetchGithubRepo ?? defaultFetchGithubRepo;
  const ghSearch = deps.searchGithub ?? githubSearch;
  const wSearch = deps.searchWeb ?? webSearch;
  const askLlm =
    deps.askLlm ??
    ((prompt: string, targetAgent: Extract<AgentId, 'hacker' | 'ultron'>) =>
      askWithMemory(prompt, {
        agentId: targetAgent,
        system:
          'You are a pragmatic Android + TypeScript engineer generating a concise, actionable Antigravity coding prompt for openultron-jarvis-android. Output plain ready-to-paste prompt text with clear requirements and verification commands. Never invent fake files or metrics.',
      }));

  const findings: Finding[] = [];
  let repoContext = '';
  if (slug) {
    try {
      const repo = await fetchRepo(slug);
      findings.push({
        title: repo.name,
        url: `https://github.com/${slug}`,
        summary: repo.description || 'GitHub repo inspected',
      });
      repoContext = [
        `REPO: ${repo.name}`,
        `DESC: ${repo.description}`,
        repo.tree.length ? `TOP_FILES: ${repo.tree.join(', ')}` : '',
        repo.readme ? `README_EXCERPT:\n${repo.readme.slice(0, 1600)}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    } catch {
      /* continue with web/GitHub search fallback */
    }
  }

  const [ghHits, webHits] = await Promise.all([
    slug ? Promise.resolve([] as Finding[]) : ghSearch(topic, 4).catch(() => [] as Finding[]),
    wSearch(input.youtubeNotes ? `${topic} youtube` : topic).catch(() => [] as Finding[]),
  ]);
  findings.push(...ghHits, ...webHits);

  if (input.youtubeNotes?.trim()) {
    findings.push({
      title: 'YouTube video notes',
      url: '',
      summary: input.youtubeNotes.trim().slice(0, 300),
    });
  }

  const fallbackPrompt = buildAntigravityPromptTemplate(topic, findings, slug);
  const llmInput = [
    `Topic: ${topic}`,
    repoContext,
    findings.length
      ? `Sources:\n${findings.slice(0, 6).map((f) => `- ${f.title}: ${f.summary} (${f.url})`).join('\n')}`
      : 'No external sources returned — propose pragmatic improvements.',
    input.youtubeNotes?.trim() ? `YouTube Notes:\n${input.youtubeNotes.trim().slice(0, 1000)}` : '',
    'Write ONE clean ready-to-paste implementation prompt for Antigravity targeting openultron-jarvis-android (include verification steps: tsc --noEmit, Vitest, :app:compileDebugJavaWithJavac).',
  ]
    .filter(Boolean)
    .join('\n\n');

  let prompt = '';
  try {
    prompt = (await askLlm(llmInput, agent)).trim();
  } catch {
    prompt = '';
  }
  if (!prompt || prompt.length < 40) prompt = fallbackPrompt;

  const summary = slug
    ? `${slug} scan done — prompt ready.`
    : `${findings.length || 0} sources scanned — prompt ready.`;
  return { agent, topic, ...(slug ? { repoSlug: slug } : {}), findings: findings.slice(0, 8), summary, prompt };
}

/**
 * Copy prompt to clipboard, open Antigravity, fill its chat input box via
 * Accessibility, and pause at the Sentinel Safety Gate until `approved: true`.
 */
export async function sendPromptToAntigravity(
  promptText: string,
  opts: { approved?: boolean; copyText?: (text: string) => Promise<boolean> } = {},
): Promise<SendAntigravityResult> {
  const prompt = (promptText || '').trim();
  if (!prompt) {
    return {
      ok: false,
      copied: false,
      pasted: false,
      sent: false,
      pendingApproval: false,
      text: 'Prompt khali hai.',
    };
  }

  if (opts.approved === true) {
    consumePendingAntigravityPrompt();
    try {
      await UltronAutomation.pressSend();
      return {
        ok: true,
        copied: true,
        pasted: true,
        sent: true,
        pendingApproval: false,
        text: 'Prompt Antigravity mein bhej diya.',
      };
    } catch {
      const fb = await UltronAutomation.handoffToAntiGravity({ prompt, autoSend: true }).catch(() => null);
      if (fb) {
        return {
          ok: fb.launched,
          copied: fb.copied,
          pasted: fb.armed,
          sent: false,
          pendingApproval: false,
          text: fb.message,
        };
      }
      return {
        ok: false,
        copied: true,
        pasted: true,
        sent: false,
        pendingApproval: false,
        text: 'Send tap fail hua — manually dabao.',
      };
    }
  }

  // Stage 1: copy -> open Antigravity -> fill input box -> PAUSE at Sentinel gate.
  setPendingAntigravityPrompt(prompt);
  let copied = false;
  if (opts.copyText) {
    copied = await opts.copyText(prompt).catch(() => false);
  } else if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    copied = await navigator.clipboard
      .writeText(prompt)
      .then(() => true)
      .catch(() => false);
  }

  try {
    const res = await UltronAutomation.handoffToAntiGravity({
      prompt,
      autoSend: false,
      pasteOnly: true,
    });
    return {
      ok: res.copied || copied || res.launched,
      copied: res.copied || copied,
      pasted: res.armed,
      sent: false,
      pendingApproval: true,
      text: res.armed
        ? 'Antigravity mein prompt fill ho raha hai — Send karne ke liye confirm karo.'
        : 'Prompt copied — Antigravity khul gaya. Send confirm karo.',
    };
  } catch {
    return {
      ok: copied,
      copied,
      pasted: false,
      sent: false,
      pendingApproval: true,
      text: copied
        ? 'Prompt copied — Antigravity kholkar confirm karo.'
        : 'Antigravity open nahi hua — prompt ready hai.',
    };
  }
}

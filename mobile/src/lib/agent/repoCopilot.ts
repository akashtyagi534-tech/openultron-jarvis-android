/**
 * Domain 3 — Dev Co-pilot: repository structure & code review with concrete
 * structural and prompt-engineering enhancement suggestions.
 *
 * Works in two honest modes:
 *  1. Public GitHub repo slug / URL -> live inspection via inspectGithubRepo()
 *     (metadata, recursive tree, open PRs/issues).
 *  2. Jhatpat Compare alias (or no slug) -> architecture review of the wired
 *     in-app JhatpatCompare module (SuperAgentApps + integrations contract).
 * Never invents files, line numbers, or prices.
 */
import { inspectGithubRepo, type RepoInspection } from '../dev/workbench';

export type RepoFinding = {
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
};

export type RepoReview = {
  repo: string;
  inspected: boolean;
  overview: string;
  structure: string[];
  findings: RepoFinding[];
  suggestions: string[];
  nextPrompts: string[];
};

export type RepoReviewInput = {
  slug?: string;
  alias?: string;
  focus?: string;
  raw?: string;
};

export type RepoReviewDeps = {
  inspectRepo?: (slug: string) => Promise<RepoInspection>;
};

/** Extract owner/repo from a GitHub URL or bare slug. Returns null if absent. */
export function resolveRepoSlug(raw: string): string | null {
  const text = (raw || '').trim();
  if (!text) return null;
  const url = text.match(/github\.com\/([\w.-]+)\/([\w.-]+)/i);
  if (url) return `${url[1]}/${url[2].replace(/\.git$/i, '')}`;
  const withRepoWord = text.match(/\brepo(?:sitory)?\s*(?:review\s*)?[:=]?\s*([\w.-]+)\/([\w.-]+)/i);
  if (withRepoWord) return `${withRepoWord[1]}/${withRepoWord[2].replace(/\.git$/i, '')}`;
  const bare = text.match(/\b([a-z0-9][\w.-]*)\/([\w.-]+)\b/i);
  if (bare && !/^(?:and|or|the)\//i.test(bare[0])) return `${bare[1]}/${bare[2].replace(/\.git$/i, '')}`;
  return null;
}

export function detectRepoAlias(raw: string): string | undefined {
  return /jhatpat\s*compare|jhatpat/i.test(raw || '') ? 'jhatpat' : undefined;
}

/** Honest architecture review of the JhatpatCompare module wired inside this app. */
export function reviewJhatpatModule(focus?: string): RepoReview {
  return {
    repo: 'JhatpatCompare (in-app module)',
    inspected: false,
    overview:
      'JhatpatCompare is currently wired inside SuperAgentApps.tsx as JhatpatModule: webSearch() + askWithMemory() summary, plus an optional backend integration (`jhatpat`: POST /compare {query}, POST /barcode {codes}). No remote GitHub slug was provided, so this review covers the known in-app structure honestly.',
    structure: [
      'components/SuperAgentApps.tsx → JhatpatModule (search input, findings list, barcode/SKU list, backend result)',
      'lib/workflows/integrations.ts → jhatpat contract: /compare {query}, /barcode {codes}',
      'lib/orchestrator (askWithMemory) + lib/webSearch → live search fallback without backend',
      'lib/i18n + components/ui → bilingual Hinglish labels and copy/share controls',
    ],
    findings: [
      {
        severity: 'high',
        title: 'Price freshness & provenance risk',
        detail:
          'The summary depends on live search snippets; prices can be stale or missing and are not tied to a source URL/timestamp per claim.',
      },
      {
        severity: 'high',
        title: 'No deterministic price / unit normalization',
        detail:
          'Free-text AI summary mixes pack sizes (500g vs 1kg), currency formats and delivery fees; comparison logic should live in pure, unit-tested functions.',
      },
      {
        severity: 'medium',
        title: 'Monolithic UI module',
        detail:
          'JhatpatModule lives inside the large SuperAgentApps.tsx; extracting pure logic will improve testability, reuse and reviewability.',
      },
      {
        severity: 'medium',
        title: 'Missing focused unit tests',
        detail:
          'Query normalization, price/unit parsing, barcode checksum validation and backend error handling have no dedicated tests.',
      },
      {
        severity: 'low',
        title: 'Optional backend means two data-quality modes',
        detail:
          'Without a backend base URL the app falls back to web search; with a backend it trusts arbitrary JSON without a typed schema validation step.',
      },
    ],
    suggestions: [
      'Extract `lib/apps/jhatpat/{normalizeQuery,parsePrice,normalizeUnit,compareRows,validateBarcode}.ts` as pure modules with Vitest coverage.',
      'Define typed contract: `CompareResponse { query, fetchedAt, items: [{ title, price, currency, unit, store, url, source }] }` and validate responses at the boundary.',
      'Harden the prompt: "Use ONLY provided search snippets; never invent or estimate prices; if price is absent say unknown; return max 3 options; cite source URL per claim."',
      'Add a 5–10 minute in-memory cache + visible "last checked" timestamp + explicit "checkout se pehle price verify karo" note.',
      'Barcode path: validate EAN-8/12/13 and UPC-A checksums client-side before network, and cap batch size (e.g. 20 codes).',
      ...(focus ? [`Focus "${focus}" ke liye pehle ek failing unit test likho, phir refactor karke green karo.`] : []),
    ],
    nextPrompts: [
      'Refactor JhatpatCompare into pure lib/apps/jhatpat modules with Vitest coverage for price/unit normalization and barcode checksum validation.',
      'Add a typed CompareResponse contract, response validation, 10-min cache and source/timestamp provenance to JhatpatCompare — never invent prices.',
      'Rewrite JhatpatCompare system prompt for strict no-invented-price, max 3 options and per-claim source URL; add 5 unit tests.',
    ],
  };
}

const CATEGORY_RULES: Array<[string, RegExp]> = [
  ['UI components', /(?:^|\/)(?:components?|screens?|pages?)\//i],
  ['Library / domain logic', /(?:^|\/)(?:lib|src\/lib|services?|core|domain)\//i],
  ['Android native', /(?:^|\/)(?:android|java|kotlin)\//i],
  ['iOS native', /(?:^|\/)(?:ios|swift)\//i],
  ['Tests', /(?:__tests__|\/tests?\/|\.(?:test|spec)\.[jt]sx?$)/i],
  ['CI / workflows', /(?:^|\/)\.github\/workflows\//i],
  ['Docs', /(?:^|\/)(?:docs?|README|CHANGELOG)/i],
  ['Build / config', /(?:package\.json|build\.gradle|settings\.gradle|pubspec\.yaml|requirements\.txt|Cargo\.toml|go\.mod|vite\.config)/i],
];

function categorizeTree(paths: string[]): string[] {
  const counts = new Map<string, number>();
  for (const p of paths) {
    for (const [label, re] of CATEGORY_RULES) {
      if (re.test(p)) {
        counts.set(label, (counts.get(label) ?? 0) + 1);
        break;
      }
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, n]) => `${label}: ${n} path${n === 1 ? '' : 's'} in sampled tree`);
}

function buildRemoteReview(info: RepoInspection, focus?: string): RepoReview {
  const paths = info.topPaths ?? [];
  const hasTests = paths.some((p) => CATEGORY_RULES.find(([l]) => l === 'Tests')![1].test(p));
  const hasCi = paths.some((p) => CATEGORY_RULES.find(([l]) => l === 'CI / workflows')![1].test(p));
  const hasReadme = paths.some((p) => /(?:^|\/)readme(?:\.md)?$/i.test(p));
  const hasManifest = paths.some((p) => /(?:package\.json|build\.gradle|pubspec\.yaml|requirements\.txt|pyproject\.toml|Cargo\.toml|go\.mod)$/i.test(p));
  const testCount = paths.filter((p) => /\.(?:test|spec)\.[jt]sx?$/i.test(p)).length;
  const structure = categorizeTree(paths);
  const findings: RepoFinding[] = [];

  if (info.treeCount === 0) {
    findings.push({
      severity: 'high',
      title: 'File tree empty/unavailable',
      detail: 'Repo metadata mila lekin tree paths nahi aaye — private repo ho sakta hai (GitHub token needed) ya default branch empty ho.',
    });
  }
  if (!hasTests && info.treeCount > 0) {
    findings.push({
      severity: 'high',
      title: 'No tests found in sampled tree',
      detail: 'Automated tests dikhe nahi; regressions aur refactors risky ho jaate hain.',
    });
  } else if (testCount > 0) {
    findings.push({
      severity: 'low',
      title: `${testCount} test file(s) sampled`,
      detail: 'Tests hain, par critical paths (auth/payments/parsing) ke liye coverage check karo.',
    });
  }
  if (!hasCi && info.treeCount > 0) {
    findings.push({
      severity: 'medium',
      title: 'No CI workflow detected in sampled tree',
      detail: '.github/workflows/ nahi mila — typecheck/tests/build automatic nahi honge.',
    });
  }
  if (!hasReadme && info.treeCount > 0) {
    findings.push({
      severity: 'low',
      title: 'README not in sampled paths',
      detail: 'Setup/run/release steps documented nahi dikhe.',
    });
  }
  if (!hasManifest && info.treeCount > 0) {
    findings.push({
      severity: 'low',
      title: 'Build manifest not in sampled paths',
      detail: 'Tree sample (first 40 paths) me package.json/build.gradle nahi mila; recursive tree truncated ho sakti hai.',
    });
  }
  if (info.openIssuesCount > 20) {
    findings.push({
      severity: 'medium',
      title: `Open issues backlog (${info.openIssuesCount})`,
      detail: 'High open issue count indicates triage debt; prioritize bugs vs feature requests.',
    });
  }
  if (info.prs.length > 5) {
    findings.push({
      severity: 'medium',
      title: `Open PR backlog (${info.prs.length} sampled)`,
      detail: 'Many open PRs increase merge conflicts; cap WIP and require small PRs.',
    });
  }
  if (!findings.length) {
    findings.push({
      severity: 'low',
      title: 'No obvious structural blocker in metadata',
      detail: 'Metadata-level review clean hai; deeper review ke liye specific files/paths bolo.',
    });
  }

  return {
    repo: info.repo,
    inspected: true,
    overview:
      `${info.repo} (${info.language}, branch ${info.defaultBranch}, ${info.stars} stars, ${info.treeCount} tree paths sampled). ` +
      `${info.description || 'No description set.'} Open issues: ${info.openIssuesCount}; open PRs: ${info.prs.length}.`,
    structure,
    findings,
    suggestions: [
      'Keep module boundaries explicit: UI → domain logic → platform/native adapters; pure logic in separate files for testing.',
      'Add/keep a small unit test suite around parsing, pricing/units, auth guards and API response validation; run typecheck + tests in CI on every PR.',
      'Centralize typed contracts for external APIs and validate untrusted responses at the boundary (discriminated unions + schema guards).',
      'For AI/prompt-driven features: put role, hard constraints, output schema, refusal rules and 3–5 few-shot/regression tests in one versioned prompt module.',
      'Add docs: README quickstart, architecture map, release/deploy checklist; keep secrets out of the repo.',
      ...(focus ? [`Focus "${focus}": trace the call path from UI to boundary, add a characterization test, then refactor in small diffs.`] : []),
    ],
    nextPrompts: [
      `Review ${info.repo} structure and propose a 5-step refactor into pure domain modules with tests; do not change behavior first.`,
      `Create a code-review checklist + PR template for ${info.repo} covering types, error handling, secrets, tests and performance.`,
      `Harden prompts/contracts in ${info.repo}: strict output schema, no invented data, source provenance and regression tests.`,
    ],
  };
}

export async function reviewRepository(
  input: RepoReviewInput,
  deps: RepoReviewDeps = {},
): Promise<RepoReview> {
  const slug = input.slug || resolveRepoSlug(input.raw || '');
  if (slug) {
    try {
      const inspect = deps.inspectRepo ?? inspectGithubRepo;
      const info = await inspect(slug);
      return buildRemoteReview(info, input.focus);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const fallback = reviewJhatpatModule(input.focus);
      return {
        repo: slug,
        inspected: false,
        overview: `Repo "${slug}" inspect nahi ho paya: ${msg}. Isliye live claims nahi de raha — niche in-app JhatpatCompare architecture aur generic checklist hai. Private repo ke liye Settings me GitHub token add karo.`,
        structure: fallback.structure,
        findings: [
          {
            severity: 'high',
            title: 'Remote inspection failed',
            detail: `GitHub inspect error: ${msg}. Reason: private repo/token missing, galat slug, ya network block.`,
          },
          ...fallback.findings.slice(0, 2),
        ],
        suggestions: [`Pehle slug "${slug}" aur GitHub token/network verify karo, phir review dobara chalao.`, ...fallback.suggestions.slice(0, 3)],
        nextPrompts: fallback.nextPrompts,
      };
    }
  }
  if (input.alias === 'jhatpat' || /jhatpat/i.test(input.raw || '') || /jhatpat/i.test(input.focus || '')) {
    return reviewJhatpatModule(input.focus);
  }
  return {
    repo: '(not specified)',
    inspected: false,
    overview: 'Repo slug nahi mila. "owner/repo" ya GitHub URL do, ya "Jhatpat Compare review karo" bolo.',
    structure: [],
    findings: [
      {
        severity: 'high',
        title: 'Repository target missing',
        detail: 'Kaunsa repo review karna hai woh nahi bataya gaya; bina target ke fake review nahi dunga.',
      },
    ],
    suggestions: ['Bolo: "repo review akashtyagi534-tech/openultron-jarvis-android" ya "Jhatpat Compare review karo".'],
    nextPrompts: [],
  };
}

export function formatRepoReview(review: RepoReview): string {
  const lines: string[] = [];
  lines.push(`Repo review — ${review.repo}${review.inspected ? ' (live GitHub metadata)' : ' (local architecture review)'}`);
  lines.push(review.overview);
  if (review.structure.length) {
    lines.push('Structure:');
    for (const s of review.structure.slice(0, 5)) lines.push(`• ${s}`);
  }
  lines.push('Findings:');
  for (const f of review.findings.slice(0, 5)) {
    lines.push(`[${f.severity.toUpperCase()}] ${f.title} — ${f.detail}`);
  }
  lines.push('Suggested improvements:');
  review.suggestions.slice(0, 5).forEach((s, i) => lines.push(`${i + 1}. ${s}`));
  if (review.nextPrompts.length) {
    lines.push('Ready-to-use prompts for AntiGravity/AI Studio:');
    review.nextPrompts.slice(0, 3).forEach((p, i) => lines.push(`${i + 1}) ${p}`));
  }
  return lines.join('\n');
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NATIVE_CODE_NOTICE,
  buildAntiGravityPrompt,
  detectCodeFiles,
  findImportedSkillByRepo,
  importGitHubSkill,
  listImportedSkills,
  listSkillReferenceNotes,
  parseFrontmatter,
  parseGitHubRepoUrl,
  parseSkillMarkdown,
  pickMarkdownPaths,
  removeImportedSkill,
  setImportedSkillEnabled,
  summarizeReadme,
  type ImportedSkill,
} from './githubImporter';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

const store = new MemoryStorage();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', store);
});

type FakeFile = Record<string, string>;

function makeFetch(opts: {
  meta?: Record<string, unknown> | number;
  tree?: { branch: string; paths: string[] } | number;
  files?: FakeFile;
}) {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (input: string) => {
    const url = String(input);
    calls.push(url);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const text = (status: number, body: string) => new Response(body, { status });

    if (/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+$/.test(url)) {
      const meta = opts.meta ?? { default_branch: 'main' };
      if (typeof meta === 'number') return json(meta, { message: 'error' });
      return json(200, meta);
    }
    const treeMatch = url.match(/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/git\/trees\/([^?]+)\?recursive=1$/);
    if (treeMatch) {
      const tree = opts.tree ?? { branch: 'main', paths: [] };
      if (typeof tree === 'number') return json(tree, { message: 'error' });
      const branch = decodeURIComponent(treeMatch[1]);
      if (branch !== tree.branch) return json(404, { message: 'Not Found' });
      return json(200, {
        tree: tree.paths.map((p) => ({ path: p, type: 'blob' })),
      });
    }
    const rawMatch = url.match(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/(.+)$/);
    if (rawMatch) {
      const rel = rawMatch[1]
        .split('/')
        .map((s) => decodeURIComponent(s))
        .join('/');
      const bare = rel.split('/').slice(1).join('/');
      const files = opts.files ?? {};
      if (rel in files) return text(200, files[rel]);
      if (bare in files) return text(200, files[bare]);
      return text(404, '404: Not Found');
    }
    return json(404, { message: 'unexpected url ' + url });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

const SAMPLE_SKILL_MD = `---
name: Research Buddy
description: Helps plan and write deep research briefs.
triggers:
  - research brief
  - deep dive topic
  - "talks about a topic deeply"
---

# Research Buddy

Use this skill when the user asks for a structured research brief.

## Instructions

1. Ask for the topic and audience.
2. Gather sources and cite them.
3. Output a short brief with sections.
`;

const SAMPLE_README = `# Research Buddy

[![Build](https://img.shields.io/badge/build-passing-green)](https://example.com)

A prompt-only workflow skill for structured research briefs.

## Usage

Paste the SKILL.md content into your agent.
`;

const PROMPT_REPO_PATHS = [
  'README.md',
  'LICENSE',
  'skills/research-buddy/SKILL.md',
  'skills/research-buddy/examples/example.md',
  'docs/guide.md',
];

const CODE_REPO_PATHS = [
  'README.md',
  '.gitignore',
  'src/index.ts',
  'src/utils/helper.js',
  'scripts/train.py',
  'android/Plugin.kt',
  'android/Plugin.java',
  'node_modules/ignored/index.js',
];

describe('GitHub URL conversion', () => {
  it('converts all common GitHub URL forms into API/raw bases', () => {
    const cases = [
      'https://github.com/acme/research-buddy',
      'https://github.com/acme/research-buddy/',
      'https://github.com/acme/research-buddy.git',
      'http://www.github.com/acme/research-buddy',
      'git@github.com:acme/research-buddy.git',
      'https://api.github.com/repos/acme/research-buddy',
      'https://raw.githubusercontent.com/acme/research-buddy/main/README.md',
      'github.com/acme/research-buddy',
      'acme/research-buddy',
    ];
    for (const raw of cases) {
      const ref = parseGitHubRepoUrl(raw);
      expect(ref, raw).not.toBeNull();
      expect(ref!.owner).toBe('acme');
      expect(ref!.repo).toBe('research-buddy');
      expect(ref!.canonicalUrl).toBe('https://github.com/acme/research-buddy');
      expect(ref!.apiBase).toBe('https://api.github.com/repos/acme/research-buddy');
      expect(ref!.rawBase).toBe('https://raw.githubusercontent.com/acme/research-buddy');
    }
  });

  it('keeps tree/blob branch + subpath from GitHub URLs', () => {
    const tree = parseGitHubRepoUrl('https://github.com/acme/mono/tree/dev/skills/research');
    expect(tree).toMatchObject({ owner: 'acme', repo: 'mono', branch: 'dev', subpath: 'skills/research' });
    const blob = parseGitHubRepoUrl('https://github.com/acme/mono/blob/main/skills/research/SKILL.md');
    expect(blob).toMatchObject({ owner: 'acme', repo: 'mono', branch: 'main', subpath: 'skills/research/SKILL.md' });
  });

  it('rejects non-GitHub hosts and malformed input', () => {
    expect(parseGitHubRepoUrl('')).toBeNull();
    expect(parseGitHubRepoUrl('not a url')).toBeNull();
    expect(parseGitHubRepoUrl('https://gitlab.com/acme/repo')).toBeNull();
    expect(parseGitHubRepoUrl('https://example.com/acme/repo')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/acme')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/acme/repo/issues/12')).toBeNull();
  });
});

describe('markdown + code parsing', () => {
  it('parses SKILL.md frontmatter into name, description, triggers and instructions', () => {
    const fm = parseFrontmatter(SAMPLE_SKILL_MD);
    expect(fm.meta.name).toBe('Research Buddy');
    expect(fm.meta.triggers).toEqual(['research brief', 'deep dive topic', 'talks about a topic deeply']);

    const doc = parseSkillMarkdown(SAMPLE_SKILL_MD, 'fallback', 'skills/research-buddy/SKILL.md');
    expect(doc.path).toBe('skills/research-buddy/SKILL.md');
    expect(doc.name).toBe('Research Buddy');
    expect(doc.description).toContain('deep research briefs');
    expect(doc.triggers).toEqual(
      expect.arrayContaining(['research brief', 'deep dive topic', 'talks about a topic deeply']),
    );
    expect(doc.instructions).toContain('## Instructions');
    expect(doc.instructions).not.toContain('---\nname:');
  });

  it('extracts triggers from a "## Triggers" section when frontmatter is absent', () => {
    const md = `# Song Writer

Writes short Hinglish songs.

## Triggers
- write a song
- \`make lyrics\`
- Use when: user wants a romantic track
`;
    const doc = parseSkillMarkdown(md, 'fallback');
    expect(doc.name).toBe('Song Writer');
    expect(doc.description).toBe('Writes short Hinglish songs.');
    expect(doc.triggers).toEqual(['write a song', 'make lyrics', 'user wants a romantic track']);
  });

  it('summarizes README without badges/html', () => {
    const s = summarizeReadme(SAMPLE_README);
    expect(s).toContain('A prompt-only workflow skill');
    expect(s).not.toContain('img.shields.io');
    expect(s).not.toContain('[![Build]');
  });

  it('detects code files by extension and ignores vendored folders', () => {
    expect(detectCodeFiles(CODE_REPO_PATHS)).toEqual([
      'android/Plugin.java',
      'android/Plugin.kt',
      'scripts/train.py',
      'src/index.ts',
      'src/utils/helper.js',
    ]);
    expect(detectCodeFiles(PROMPT_REPO_PATHS)).toEqual([]);
  });

  it('picks README.md and every SKILL.md including skills/ folders', () => {
    const picked = pickMarkdownPaths([
      'README.md',
      'SKILL.md',
      'skills/research-buddy/SKILL.md',
      'skills/research-buddy/README.md',
      'packages/a/skills/deep/SKILL.md',
      'docs/guide.md',
    ]);
    expect(picked.readme).toEqual(['README.md']);
    expect(picked.skillFiles).toEqual(['SKILL.md', 'skills/research-buddy/SKILL.md', 'packages/a/skills/deep/SKILL.md']);
  });
});

describe('importGitHubSkill flow', () => {
  it('imports a prompt-only repo: Fetching -> Parsing -> Saved, persisted skill + reference note', async () => {
    const stages: string[] = [];
    const { fetchImpl, calls } = makeFetch({
      meta: { default_branch: 'main', name: 'research-buddy', description: 'Research workflow repo' },
      tree: { branch: 'main', paths: PROMPT_REPO_PATHS },
      files: {
        'README.md': SAMPLE_README,
        'skills/research-buddy/SKILL.md': SAMPLE_SKILL_MD,
      },
    });
    const res = await importGitHubSkill('https://github.com/acme/research-buddy', {
      fetchImpl,
      onStage: (s) => stages.push(s),
    });

    expect(stages).toEqual(['fetching', 'parsing', 'saved']);
    expect(res.deduped).toBe(false);
    expect(res.skill.kind).toBe('prompt');
    expect(res.skill.needsAntiGravity).toBe(false);
    expect(res.skill.statusLabel).toBe('Prompt Skill');
    expect(res.skill.name).toBe('Research Buddy');
    expect(res.skill.triggers).toContain('deep dive topic');
    expect(res.skill.instructions).toContain('Gather sources and cite them');
    expect(res.skill.repoUrl).toBe('https://github.com/acme/research-buddy');
    expect(res.skill.skillDocs.map((d) => d.path)).toEqual(['skills/research-buddy/SKILL.md']);

    // Real network calls: meta, recursive tree, README + SKILL.md raw.
    expect(calls.some((u) => u.startsWith('https://api.github.com/repos/acme/research-buddy/git/trees/main'))).toBe(true);
    expect(calls).toContain('https://raw.githubusercontent.com/acme/research-buddy/main/README.md');
    expect(calls).toContain('https://raw.githubusercontent.com/acme/research-buddy/main/skills/research-buddy/SKILL.md');

    // Persisted in local Skills storage + reference note.
    expect(listImportedSkills()).toHaveLength(1);
    expect(findImportedSkillByRepo('https://github.com/ACME/research-buddy/')?.id).toBe(res.skill.id);
    const notes = listSkillReferenceNotes();
    expect(notes).toHaveLength(1);
    expect(notes[0].repoUrl).toBe('https://github.com/acme/research-buddy');
    expect(notes[0].summary).toContain('A prompt-only workflow skill');
  });

  it('marks code repos as Needs Anti Gravity Integration, shows notice and saves summary note', async () => {
    const { fetchImpl } = makeFetch({
      meta: { default_branch: 'main', name: 'native-tool', description: 'Native utility' },
      tree: { branch: 'main', paths: CODE_REPO_PATHS },
      files: {
        'README.md': '# Native Tool\n\nA native TS + Python tool that does audio cleanup.',
      },
    });
    const res = await importGitHubSkill('https://github.com/acme/native-tool', { fetchImpl });
    expect(res.skill.kind).toBe('code');
    expect(res.skill.needsAntiGravity).toBe(true);
    expect(res.skill.statusLabel).toBe('Needs Anti Gravity Integration');
    expect(res.message).toContain(NATIVE_CODE_NOTICE);
    expect(res.skill.codeFiles).toEqual([
      'android/Plugin.java',
      'android/Plugin.kt',
      'scripts/train.py',
      'src/index.ts',
      'src/utils/helper.js',
    ]);
    expect(res.referenceSaved).toBe(true);
    const notes = listSkillReferenceNotes();
    expect(notes[0].summary).toContain(NATIVE_CODE_NOTICE);
    expect(notes[0].summary).toContain('src/index.ts');
  });

  it('dedupes the same repo URL (different forms/casing) without re-fetching', async () => {
    const files = {
      'README.md': '# Research Buddy\n\nPrompt skill readme.',
      'SKILL.md': SAMPLE_SKILL_MD,
    };
    const first = makeFetch({
      tree: { branch: 'main', paths: ['README.md', 'SKILL.md'] },
      files,
    });
    const r1 = await importGitHubSkill('https://github.com/acme/research-buddy', { fetchImpl: first.fetchImpl });
    expect(r1.deduped).toBe(false);
    const callsAfterFirst = first.calls.length;

    const second = makeFetch({ tree: { branch: 'main', paths: ['README.md', 'SKILL.md'] }, files });
    const stages: string[] = [];
    const r2 = await importGitHubSkill('https://github.com/acme/research-buddy.git', {
      fetchImpl: second.fetchImpl,
      onStage: (s) => stages.push(s),
    });
    expect(r2.deduped).toBe(true);
    expect(r2.skill.id).toBe(r1.skill.id);
    expect(r2.message).toMatch(/duplicate skip/i);
    expect(second.calls).toHaveLength(0);
    expect(first.calls).toHaveLength(callsAfterFirst);
    expect(listImportedSkills()).toHaveLength(1);
  });

  it('tries master when main tree is missing and still imports', async () => {
    const { fetchImpl, calls } = makeFetch({
      meta: { default_branch: 'main' },
      tree: { branch: 'master', paths: ['README.md'] },
      files: { 'master/README.md': '# Master Repo\n\nA prompt skill living on master branch.' },
    });
    const res = await importGitHubSkill('https://github.com/acme/master-repo', { fetchImpl });
    expect(res.skill.branch).toBe('master');
    expect(calls.some((u) => u.includes('/git/trees/master?recursive=1'))).toBe(true);
    expect(calls).toContain('https://raw.githubusercontent.com/acme/master-repo/master/README.md');
  });

  it('throws a clear error for an invalid URL without claiming success', async () => {
    await expect(importGitHubSkill('https://example.com/not-github')).rejects.toThrow(/Invalid GitHub repo URL/i);
    expect(listImportedSkills()).toHaveLength(0);
  });

  it('surfaces 404/403 from GitHub as honest fetch errors and saves nothing', async () => {
    const missing = makeFetch({ meta: 404 });
    await expect(
      importGitHubSkill('https://github.com/acme/missing-repo', { fetchImpl: missing.fetchImpl }),
    ).rejects.toThrow(/404/);
    expect(listImportedSkills()).toHaveLength(0);

    const limited = makeFetch({
      meta: { default_branch: 'main' },
      tree: 403,
      files: {},
    });
    await expect(
      importGitHubSkill('https://github.com/acme/limited-repo', { fetchImpl: limited.fetchImpl }),
    ).rejects.toThrow(/403|rate limit|access block/i);
    expect(listImportedSkills()).toHaveLength(0);
  });

  it('errors when markdown listed in the tree fails to download', async () => {
    const { fetchImpl } = makeFetch({
      meta: { default_branch: 'main' },
      tree: { branch: 'main', paths: ['README.md', 'SKILL.md'] },
      files: {}, // both raw downloads 404
    });
    await expect(
      importGitHubSkill('https://github.com/acme/broken-md', { fetchImpl }),
    ).rejects.toThrow(/Markdown files fetch nahi hui/i);
    expect(listImportedSkills()).toHaveLength(0);
  });

  it('errors when the repo has no markdown and no code', async () => {
    const { fetchImpl } = makeFetch({
      meta: { default_branch: 'main' },
      tree: { branch: 'main', paths: ['LICENSE', 'assets/logo.png'] },
      files: {},
    });
    await expect(
      importGitHubSkill('https://github.com/acme/empty-repo', { fetchImpl }),
    ).rejects.toThrow(/README\.md, SKILL\.md ya koi code file nahi mili/i);
    expect(listImportedSkills()).toHaveLength(0);
  });

  it('fetches nested skills/*/SKILL.md files from the tree', async () => {
    const second = `---\nname: Second Skill\ndescription: Second workflow.\n---\n\nDo the second thing.\n`;
    const { fetchImpl, calls } = makeFetch({
      meta: { default_branch: 'main' },
      tree: { branch: 'main', paths: ['README.md', 'skills/a/SKILL.md', 'skills/b/SKILL.md'] },
      files: {
        'README.md': '# Pack\n\nSkill pack readme.',
        'skills/a/SKILL.md': SAMPLE_SKILL_MD,
        'skills/b/SKILL.md': second,
      },
    });
    const res = await importGitHubSkill('https://github.com/acme/skill-pack', { fetchImpl });
    expect(res.skill.skillDocs.map((d) => d.path)).toEqual(['skills/a/SKILL.md', 'skills/b/SKILL.md']);
    expect(res.skill.skillDocs[1].name).toBe('Second Skill');
    expect(calls).toContain('https://raw.githubusercontent.com/acme/skill-pack/main/skills/b/SKILL.md');
  });
});

describe('Anti Gravity prompt', () => {
  it('contains exact repo URL, relevant paths, README/SKILL summary and no-break instructions', async () => {
    const { fetchImpl } = makeFetch({
      meta: { default_branch: 'main' },
      tree: { branch: 'main', paths: CODE_REPO_PATHS },
      files: {
        'README.md': '# Native Tool\n\nA native TS + Python tool that does audio cleanup.',
      },
    });
    const res = await importGitHubSkill('https://github.com/acme/native-tool', { fetchImpl });
    const p = res.skill.antiGravityPrompt;
    expect(p).toContain('https://github.com/acme/native-tool');
    expect(p).toContain('README.md');
    expect(p).toContain('src/index.ts');
    expect(p).toContain('scripts/train.py');
    expect(p).toContain('A native TS + Python tool that does audio cleanup.');
    expect(p).toContain('Needs Anti Gravity Integration');
    expect(p).toMatch(/Do NOT break any current features/i);
    expect(p).toContain('Exact GitHub repo URL: https://github.com/acme/native-tool');
  });

  it('includes parsed SKILL.md name/triggers/instructions in the generated prompt', () => {
    const prompt = buildAntiGravityPrompt({
      repoUrl: 'https://github.com/acme/skill',
      owner: 'acme',
      repo: 'skill',
      branch: 'main',
      sourcePaths: ['README.md', 'SKILL.md'],
      codeFiles: [],
      readmeSummary: 'Skill readme summary.',
      skillDocs: [parseSkillMarkdown(SAMPLE_SKILL_MD, 'fallback', 'SKILL.md')],
      needsAntiGravity: false,
      kind: 'prompt',
    });
    expect(prompt).toContain('https://github.com/acme/skill');
    expect(prompt).toContain('### SKILL.md — Research Buddy');
    expect(prompt).toContain('Triggers: research brief; deep dive topic');
    expect(prompt).toContain('Gather sources and cite them');
    expect(prompt).toContain('Skill readme summary.');
  });
});

describe('saved skill management', () => {
  it('toggles enabled state and removes skill + reference note', async () => {
    const { fetchImpl } = makeFetch({
      meta: { default_branch: 'main' },
      tree: { branch: 'main', paths: ['README.md'] },
      files: { 'README.md': '# Toggle Me\n\nA prompt skill readme text.' },
    });
    const res = await importGitHubSkill('https://github.com/acme/toggle-me', { fetchImpl });
    const rows = setImportedSkillEnabled(res.skill.id, false);
    expect(rows[0].enabled).toBe(false);
    expect(listImportedSkills()[0].enabled).toBe(false);
    expect(listSkillReferenceNotes()).toHaveLength(1);
    removeImportedSkill(res.skill.id);
    expect(listImportedSkills()).toHaveLength(0);
    expect(listSkillReferenceNotes()).toHaveLength(0);
    const skill: ImportedSkill = res.skill;
    expect(skill.statusLabel).toBe('Prompt Skill');
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { extractStructuredAction } from '../identity';
import { SkillStoreCard } from '../../components/SkillStoreCard';
import {
  DEFAULT_SKILL_STORE_REPO,
  MAX_SKILL_BODY_CHARS,
  MAX_SKILL_DESCRIPTION_CHARS,
  SkillIntegrityError,
  buildInstalledSkillsPromptIndex,
  clearSkillStoreMemory,
  computeDirSha256,
  fetchSkillStoreIndex,
  installOrUpdateStoreSkill,
  listInstalledStoreSkills,
  normalizeRepoSlug,
  parseSkillFrontmatter,
  removeInstalledStoreSkill,
  setInstalledStoreSkillEnabled,
  syncAutoUpdateStoreSkills,
  useSkill,
  type SkillStoreConfig,
  type SkillStoreEntry,
} from './skillStore';

const CFG: SkillStoreConfig = {
  repo: DEFAULT_SKILL_STORE_REPO,
  branch: 'main',
  autoUpdate: true,
  lastSyncedAt: 0,
};

const SAMPLE_MD = `---
name: sample-flow
description: Jab user sample test bole to short crisp Hinglish playbook follow karna
---
# Sample Flow

1. Step one.
2. Step two.
`;

const SAMPLE_MANIFEST = JSON.stringify({
  name: 'sample-flow',
  description: 'Jab user sample test bole to short crisp Hinglish playbook follow karna',
  version: '1.0.0',
  author: 'Akash Tyagi',
  type: 'playbook',
  requirements: [],
});

beforeEach(() => {
  clearSkillStoreMemory();
});

describe('Dilruba & Jarvis Companion Skill Store Engine (Phase 1)', () => {
  it('validates SKILL.md frontmatter rules (kebab-case, <=140 description, <=6000 body)', () => {
    const fm = parseSkillFrontmatter(SAMPLE_MD);
    expect(fm.name).toBe('sample-flow');
    expect(fm.description.length).toBeLessThanOrEqual(MAX_SKILL_DESCRIPTION_CHARS);
    expect(fm.body).toContain('Step one.');

    expect(() => parseSkillFrontmatter('No frontmatter here')).toThrow();
    expect(() => parseSkillFrontmatter('---\nname: Bad_Name\ndescription: ok\n---\nbody')).toThrow(/kebab-case/i);
    expect(() =>
      parseSkillFrontmatter(`---\nname: too-long-desc\ndescription: ${'a'.repeat(141)}\n---\nbody`),
    ).toThrow(/140/);
    expect(() =>
      parseSkillFrontmatter(`---\nname: too-long-body\ndescription: ok\n---\n${'b'.repeat(MAX_SKILL_BODY_CHARS + 1)}`),
    ).toThrow(/6000/);

    expect(normalizeRepoSlug('https://github.com/akashtyagi534-tech/dilruba-jarvis-skills.git')).toBe(
      'akashtyagi534-tech/dilruba-jarvis-skills',
    );
  });

  it('produces identical LF-normalized SHA-256 hashes across CRLF and LF inputs', () => {
    const lfHash = computeDirSha256({ 'SKILL.md': SAMPLE_MD, 'skill.json': SAMPLE_MANIFEST });
    const crlfHash = computeDirSha256({
      'skill.json': SAMPLE_MANIFEST.replace(/\n/g, '\r\n'),
      'SKILL.md': SAMPLE_MD.replace(/\n/g, '\r\n'),
    });
    expect(lfHash).toBe(crlfHash);
    expect(lfHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('verifies SHA-256 before installing and blocks mismatched or executable Python skills', async () => {
    const validHash = computeDirSha256({ 'SKILL.md': SAMPLE_MD, 'skill.json': SAMPLE_MANIFEST });
    const tamperedFetch = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      text: async () => (url.endsWith('SKILL.md') ? SAMPLE_MD + '\nTAMPERED' : SAMPLE_MANIFEST),
    }));
    const entry: SkillStoreEntry = {
      name: 'sample-flow',
      description: 'Jab user sample test bole to short crisp Hinglish playbook follow karna',
      version: '1.0.0',
      author: 'Akash Tyagi',
      type: 'playbook',
      requirements: [],
      path: 'skills/sample-flow',
      file: 'skills/sample-flow/SKILL.md',
      files: ['SKILL.md', 'skill.json'],
      sha256: validHash,
      updated: '2026-12-28',
    };

    await expect(
      installOrUpdateStoreSkill(entry, CFG, tamperedFetch as unknown as typeof fetch),
    ).rejects.toThrow(SkillIntegrityError);
    expect(listInstalledStoreSkills()).toHaveLength(0);

    // Reject unsafe executable Python skills on Android.
    await expect(
      installOrUpdateStoreSkill(
        { ...entry, type: 'python', files: ['skill.py', 'skill.json'] },
        CFG,
        tamperedFetch as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/declarative playbook\/prompt/i);
  });

  it('installs verified skills, serves compact prompt index + on-demand useSkill, and auto-updates on stamp change', async () => {
    const hashV1 = computeDirSha256({ 'SKILL.md': SAMPLE_MD, 'skill.json': SAMPLE_MANIFEST });
    const mdV2 = SAMPLE_MD.replace('Step two.', 'Step two (updated).');
    const hashV2 = computeDirSha256({ 'SKILL.md': mdV2, 'skill.json': SAMPLE_MANIFEST });

    const entryV1: SkillStoreEntry = {
      name: 'sample-flow',
      description: 'Jab user sample test bole to short crisp Hinglish playbook follow karna',
      version: '1.0.0',
      author: 'Akash Tyagi',
      type: 'playbook',
      requirements: [],
      path: 'skills/sample-flow',
      file: 'skills/sample-flow/SKILL.md',
      files: ['SKILL.md', 'skill.json'],
      sha256: hashV1,
      updated: '2026-12-28',
    };

    const fetchV1 = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      text: async () => (url.endsWith('SKILL.md') ? SAMPLE_MD : SAMPLE_MANIFEST),
    }));
    await installOrUpdateStoreSkill(entryV1, CFG, fetchV1 as unknown as typeof fetch);

    // Prompt index stays compact (never leaks body text!).
    const promptIndex = buildInstalledSkillsPromptIndex();
    expect(promptIndex).toContain('sample-flow: Jab user sample test bole');
    expect(promptIndex).not.toContain('Step one.');

    // On-demand useSkill returns full verified body.
    const loaded = useSkill('sample-flow');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.body).toContain('Step one.');

    // Disable toggle hides skill from prompt index & useSkill.
    setInstalledStoreSkillEnabled('sample-flow', false);
    expect(buildInstalledSkillsPromptIndex()).toBe('');
    expect(useSkill('sample-flow').ok).toBe(false);
    setInstalledStoreSkillEnabled('sample-flow', true);

    // Auto-update when updated date / sha256 changes.
    const fetchV2 = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('index.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            marketplace: 'Dilruba & Jarvis Skills',
            version: 1,
            updated: '2026-12-29',
            skills: [{ ...entryV1, version: '1.1.0', sha256: hashV2, updated: '2026-12-29' }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () => (url.endsWith('SKILL.md') ? mdV2 : SAMPLE_MANIFEST),
      };
    });

    const idx = await fetchSkillStoreIndex(CFG, fetchV2 as unknown as typeof fetch);
    expect(idx.skills).toHaveLength(1);
    const syncRes = await syncAutoUpdateStoreSkills(CFG, fetchV2 as unknown as typeof fetch);
    expect(syncRes.updated).toEqual(['sample-flow']);
    const after = useSkill('sample-flow');
    expect(after.ok).toBe(true);
    if (after.ok) expect(after.body).toContain('Step two (updated).');

    removeInstalledStoreSkill('sample-flow');
    expect(listInstalledStoreSkills()).toHaveLength(0);
  });

  it('parses use_skill structured actions and renders Settings -> Skills Store card', () => {
    expect(extractStructuredAction('```json\n{"action":"use_skill","name":"morning-digest"}\n```')).toEqual({
      action: 'use_skill',
      name: 'morning-digest',
    });
    expect(extractStructuredAction('{"action":"load_skill","skill":"Music-Mood"}')).toEqual({
      action: 'use_skill',
      name: 'music-mood',
    });

    const html = renderToStaticMarkup(
      createElement(SkillStoreCard, {
        initialCatalog: [
          {
            name: 'morning-digest',
            description: 'Subah ka voice digest',
            version: '1.0.0',
            author: 'Akash Tyagi',
            type: 'playbook',
            requirements: [],
            path: 'skills/morning-digest',
            file: 'skills/morning-digest/SKILL.md',
            sha256: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
            updated: '2026-12-28',
          },
        ],
        initialInstalled: [],
      }),
    );
    expect(html).toContain('Skills Store');
    expect(html).toContain('morning-digest');
    expect(html).toContain('Install');
    expect(html).toContain('SHA abcdef12');
  });
});

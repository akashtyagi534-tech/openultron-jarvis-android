import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GitHubSkillImporter } from './GitHubSkillImporter';
import {
  NATIVE_CODE_NOTICE,
  buildAntiGravityPrompt,
  saveImportedSkill,
  type ImportedSkill,
} from '../lib/skills/githubImporter';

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
}

const store = new MemoryStorage();
beforeEach(() => {
  store.removeItem('jarvis.imported.skills.v1');
  store.removeItem('jarvis.imported.skill.refs.v1');
  store.removeItem('jarvis.antigravity.autosend.v1');
  vi.stubGlobal('localStorage', store);
});

const codeSkill: ImportedSkill = {
  id: 'gh_test',
  kind: 'code',
  repoUrl: 'https://github.com/acme/native-tool',
  owner: 'acme',
  repo: 'native-tool',
  branch: 'main',
  name: 'Native Tool',
  description: 'A native tool',
  triggers: [],
  instructions: '',
  readmeSummary: 'A native tool readme',
  skillDocs: [],
  sourcePaths: ['README.md', 'src/index.ts'],
  codeFiles: ['src/index.ts'],
  needsAntiGravity: true,
  statusLabel: 'Needs Anti Gravity Integration',
  antiGravityPrompt: buildAntiGravityPrompt({
    repoUrl: 'https://github.com/acme/native-tool',
    owner: 'acme',
    repo: 'native-tool',
    branch: 'main',
    sourcePaths: ['README.md'],
    codeFiles: ['src/index.ts'],
    readmeSummary: 'A native tool readme',
    skillDocs: [],
    needsAntiGravity: true,
    kind: 'code',
  }),
  importedAt: 1_700_000_000_000,
  enabled: true,
};

describe('GitHubSkillImporter UI', () => {
  it('renders the repo URL input, Import Skill button and Accessibility Auto-Send toggle', () => {
    const html = renderToStaticMarkup(<GitHubSkillImporter />);
    expect(html).toContain('GitHub Skill Importer');
    expect(html).toContain('placeholder="Paste GitHub Repo URL..."');
    expect(html).toContain('Import Skill');
    expect(html).toContain('Enable Accessibility Auto-Send');
    expect(html).toContain('Imported GitHub Skills (0)');
    expect(html).not.toContain('Fetching');
  });

  it('shows code repos as Needs Anti Gravity Integration with the native-code notice and Send button', () => {
    saveImportedSkill(codeSkill);
    const html = renderToStaticMarkup(<GitHubSkillImporter />);
    expect(html).toContain('Imported GitHub Skills (1)');
    expect(html).toContain('Native Tool');
    expect(html).toContain('Needs Anti Gravity Integration');
    expect(html).toContain(NATIVE_CODE_NOTICE);
    expect(html).toContain('Send to Anti Gravity');
    expect(html).toContain('Copy Prompt');
    expect(html).toContain('https://github.com/acme/native-tool');
    expect(html).toContain('Code files (1): src/index.ts');
  });
});

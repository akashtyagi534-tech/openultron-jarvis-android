import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GitHubRepoRegistryDialog } from './GitHubRepoRegistryDialog';

describe('GitHubRepoRegistryDialog', () => {
  it('renders the repo URL + secure GITHUB_TOKEN inputs and actions directly (no hidden toggle)', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const html = renderToStaticMarkup(<GitHubRepoRegistryDialog onClose={() => {}} />);

    expect(html).toContain('GitHub Repo Registry');
    expect(html).toContain('id="ghr-url"');
    expect(html).toContain('id="ghr-token"');
    expect(html).toContain('type="password"');
    expect(html).toContain('Add to repo_registry');
    expect(html).toContain('Save token only');
    expect(html).toContain('Export repo_registry.json');
    expect(html).toContain('repo_registry.json');
    vi.unstubAllGlobals();
  });
});

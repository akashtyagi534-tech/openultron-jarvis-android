import { describe, expect, it, vi } from 'vitest';
import {
  detectRepoAlias,
  formatRepoReview,
  resolveRepoSlug,
  reviewJhatpatModule,
  reviewRepository,
} from './repoCopilot';
import type { RepoInspection } from '../dev/workbench';

const sampleInspection: RepoInspection = {
  repo: 'akashtyagi534-tech/jhatpat-compare',
  description: 'Price comparison app',
  defaultBranch: 'main',
  stars: 12,
  openIssuesCount: 3,
  language: 'TypeScript',
  treeCount: 4,
  topPaths: ['src/App.tsx', 'src/lib/compare.ts', 'package.json', 'README.md'],
  prs: [],
  issues: [],
};

describe('repoCopilot — Domain 3 repository review', () => {
  it('resolves GitHub URLs, slugs and Jhatpat alias', () => {
    expect(resolveRepoSlug('review https://github.com/akashtyagi534-tech/openultron-jarvis-android')).toBe(
      'akashtyagi534-tech/openultron-jarvis-android',
    );
    expect(resolveRepoSlug('repo review owner/repo.git')).toBe('owner/repo');
    expect(detectRepoAlias('Jhatpat Compare review karo')).toBe('jhatpat');
    expect(detectRepoAlias('random text')).toBeUndefined();
  });

  it('reviews live repo metadata honestly and finds missing tests/CI', async () => {
    const inspectRepo = vi.fn(async () => sampleInspection);
    const review = await reviewRepository({ slug: 'akashtyagi534-tech/jhatpat-compare' }, { inspectRepo });
    expect(inspectRepo).toHaveBeenCalledWith('akashtyagi534-tech/jhatpat-compare');
    expect(review.inspected).toBe(true);
    expect(review.structure.join(' ')).toContain('Library / domain logic');
    expect(review.findings.some((f) => f.title.includes('No tests found'))).toBe(true);
    expect(review.findings.some((f) => f.title.includes('No CI workflow'))).toBe(true);
    expect(review.suggestions.some((s) => /prompt|contract/i.test(s))).toBe(true);
    expect(review.nextPrompts.length).toBeGreaterThan(0);
    const text = formatRepoReview(review);
    expect(text).toContain('live GitHub metadata');
    expect(text).toContain('akashtyagi534-tech/jhatpat-compare');
  });

  it('reports inspection failures instead of inventing a review', async () => {
    const review = await reviewRepository(
      { slug: 'private/repo' },
      {
        inspectRepo: async () => {
          throw new Error('GitHub repo HTTP 404');
        },
      },
    );
    expect(review.inspected).toBe(false);
    expect(review.findings[0].title).toContain('Remote inspection failed');
    expect(review.findings[0].detail).toContain('404');
  });

  it('reviews in-app JhatpatCompare architecture with structural + prompt suggestions', () => {
    const review = reviewJhatpatModule('price parsing');
    expect(review.repo).toContain('JhatpatCompare');
    expect(review.findings.some((f) => /Price freshness/.test(f.title))).toBe(true);
    expect(review.suggestions.some((s) => s.includes('lib/apps/jhatpat'))).toBe(true);
    expect(review.suggestions.some((s) => /price parsing/i.test(s))).toBe(true);
    expect(review.nextPrompts.some((p) => /never invent prices/i.test(p))).toBe(true);
  });

  it('asks for a target instead of fabricating a repo review', async () => {
    const review = await reviewRepository({ raw: 'review karo' });
    expect(review.inspected).toBe(false);
    expect(review.findings[0].title).toContain('Repository target missing');
  });
});

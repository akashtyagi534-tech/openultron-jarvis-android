import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_JARVIS_SETTINGS,
  GITHUB_TOKEN_KEY,
  SEARCH_SECRET_KEY,
  getGithubBase,
  getGithubRepo,
  getSearchEndpoint,
  isRepoSlug,
  loadJarvisSettings,
  saveJarvisSettings,
  setGithubBase,
  setGithubRepo,
  setSearchEndpoint,
} from './jarvis-settings';
import { GITHUB_REPO } from './updater';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(k: string): string | null {
    return this.store.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.store.set(k, v);
  }
  removeItem(k: string): void {
    this.store.delete(k);
  }
  clear(): void {
    this.store.clear();
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Jarvis settings', () => {
  it('uses safe defaults when nothing is saved', () => {
    expect(loadJarvisSettings()).toEqual({
      wakeWord: true,
      ttsLang: 'hi-IN',
      speakerVerify: false,
      assistantName: 'Jarvis',
      listenMode: 'ON',
      theme: 'jarvis',
    });
    expect(DEFAULT_JARVIS_SETTINGS.wakeWord).toBe(true);
  });

  it('merges patches and persists them', () => {
    const next = saveJarvisSettings({ wakeWord: false, ttsLang: 'en-IN' });
    expect(next).toEqual({
      wakeWord: false,
      ttsLang: 'en-IN',
      speakerVerify: false,
      assistantName: 'Jarvis',
      listenMode: 'ON',
      theme: 'jarvis',
    });
    expect(loadJarvisSettings()).toEqual(next);

    saveJarvisSettings({ speakerVerify: true });
    expect(loadJarvisSettings()).toMatchObject({ wakeWord: false, ttsLang: 'en-IN', speakerVerify: true });
  });

  it('stores a custom assistant name, listen mode and theme with validation', () => {
    saveJarvisSettings({ assistantName: '  Friday  ', listenMode: 'SHAKE', theme: 'spider' });
    expect(loadJarvisSettings()).toMatchObject({ assistantName: 'Friday', listenMode: 'SHAKE', theme: 'spider' });

    saveJarvisSettings({ assistantName: '   ', listenMode: 'NOPE' as never, theme: 'nope' as never });
    expect(loadJarvisSettings()).toMatchObject({ assistantName: 'Jarvis', listenMode: 'ON', theme: 'jarvis' });
  });

  it('falls back to defaults when storage is corrupt or has wrong types', () => {
    localStorage.setItem('ultron.jarvis.settings', '{oops');
    expect(loadJarvisSettings()).toEqual(DEFAULT_JARVIS_SETTINGS);

    localStorage.setItem('ultron.jarvis.settings', JSON.stringify({ wakeWord: 'yes', ttsLang: 'fr-FR', speakerVerify: 1 }));
    expect(loadJarvisSettings()).toEqual(DEFAULT_JARVIS_SETTINGS);
  });
});

describe('search endpoint', () => {
  it('trims, stores and clears the configured endpoint', () => {
    expect(getSearchEndpoint()).toBe('');
    setSearchEndpoint('  https://search.example/api  ');
    expect(getSearchEndpoint()).toBe('https://search.example/api');
    setSearchEndpoint('   ');
    expect(getSearchEndpoint()).toBe('');
    localStorage.setItem('ultron.search', 'not json');
    expect(getSearchEndpoint()).toBe('');
  });
});

describe('GitHub settings', () => {
  it('defaults the repo to the app repo and validates saved slugs', () => {
    expect(getGithubRepo()).toBe(GITHUB_REPO);
    setGithubRepo('someone/my-fork');
    expect(getGithubRepo()).toBe('someone/my-fork');
    setGithubRepo('not a repo');
    expect(getGithubRepo()).toBe(GITHUB_REPO);
  });

  it('recognises owner/name slugs', () => {
    expect(isRepoSlug('akashtyagi534-tech/openultron-jarvis-android')).toBe(true);
    expect(isRepoSlug('a_b/c.d')).toBe(true);
    expect(isRepoSlug('just-a-name')).toBe(false);
    expect(isRepoSlug('two/slashes/here')).toBe(false);
    expect(isRepoSlug('')).toBe(false);
    expect(isRepoSlug('bad repo/name')).toBe(false);
  });

  it('defaults the base branch to main and stores overrides', () => {
    expect(getGithubBase()).toBe('main');
    setGithubBase('develop');
    expect(getGithubBase()).toBe('develop');
    setGithubBase('  ');
    expect(getGithubBase()).toBe('main');
  });

  it('uses distinct SecureKeys names for secrets', () => {
    expect(SEARCH_SECRET_KEY).not.toBe(GITHUB_TOKEN_KEY);
    expect(GITHUB_TOKEN_KEY).toBe('github.token');
  });
});

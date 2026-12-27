import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkCloudLink, checkInternetReachable, hasConfiguredAiKey } from './linkStatus';
import type { PhoneLink } from './phone';
import { assistantIdentityPrompt, userAskedBackendApi } from './jarvis-settings';

const baseLink: PhoneLink = {
  address: '',
  key: '',
  cloudBase: 'https://openrouter.ai/api/v1',
  cloudKey: '',
  cloudModel: 'google/gemini-2.5-flash',
  standalone: false,
  groq: '',
  nvidia: '',
  openrouter: '',
  google: '',
  claude: '',
  openai: '',
  paid: '',
  off: [],
  gemmaFirst: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hasConfiguredAiKey', () => {
  it('returns false when no AI key is configured', () => {
    expect(hasConfiguredAiKey(baseLink, {}, [])).toBe(false);
  });

  it('returns true for NVIDIA, OpenRouter, Gemini, or key-pool keys', () => {
    expect(hasConfiguredAiKey({ ...baseLink, nvidia: 'nvapi-1234567890abcdef' }, {}, [])).toBe(true);
    expect(hasConfiguredAiKey({ ...baseLink, openrouter: 'sk-or-1234567890abcdef' }, {}, [])).toBe(true);
    expect(hasConfiguredAiKey({ ...baseLink, google: 'AIza1234567890abcdef' }, {}, [])).toBe(true);
    expect(hasConfiguredAiKey(baseLink, {}, [{ key: 'gem-key-1234567890' }])).toBe(true);
  });
});

describe('checkCloudLink', () => {
  it('reports offline without a key without hitting the network', async () => {
    const fetchFn = vi.fn();
    expect(await checkCloudLink({ link: baseLink, pc: {}, poolKeys: [], fetchFn })).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('reports online when a valid key is set and internet probe succeeds', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    expect(
      await checkCloudLink({
        link: { ...baseLink, nvidia: 'nvapi-1234567890abcdef' },
        pc: {},
        poolKeys: [],
        fetchFn,
      }),
    ).toBe(true);
  });

  it('reports offline when all internet probes fail', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('network error');
    });
    expect(await checkInternetReachable(fetchFn)).toBe(false);
  });
});

describe('assistantIdentityPrompt', () => {
  it('injects the configured assistant name and anti-Nemotron/NVIDIA rule', () => {
    const p = assistantIdentityPrompt('Spider Jarvis');
    expect(p).toContain('You are Spider Jarvis, a personal hands-free Android phone assistant.');
    expect(p).toContain('Never say you are Nemotron, NVIDIA, OpenAI, or a language model');
    expect(p).toContain('Hindi/Hinglish');
  });

  it('detects when the user explicitly asks which backend API is running', () => {
    expect(userAskedBackendApi('Which backend API is running?')).toBe(true);
    expect(userAskedBackendApi('kaun sa model chal raha hai')).toBe(true);
    expect(userAskedBackendApi('Tum kaun ho?')).toBe(false);
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SetupGateModal } from '../components/SetupGateModal';
import { loadJarvisSettings } from './jarvis-settings';
import { defaultRemoteBridgeConfig, loadRemoteBridgeConfig } from './remote/remoteBridge';
import type { PhoneLink } from './phone';
import {
  QUICK_SETUP_PRESET_KEY,
  applyQuickConfigPreset,
  buildNonSecretPresetRecord,
  buildPresetFromProfile,
  parseQuickConfigPreset,
} from './quickSetup';

const store = new Map<string, string>();
const mockLocalStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store.set(k, v);
  },
  removeItem: (k: string) => {
    store.delete(k);
  },
  clear: () => {
    store.clear();
  },
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() {
    return store.size;
  },
};

beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocalStorage,
    configurable: true,
    writable: true,
  });
});

const emptyLink = (): PhoneLink => ({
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
});

const FAKE_GROQ_KEY = 'gsk_0123456789abcdefghij1234';
const FAKE_GOOGLE_KEY = 'AIzaSyFakeKey0123456789abcd';

describe('quickSetup presets and SetupGateModal', () => {
  it('parses valid presets while stripping bridge secrets/enabled flags', () => {
    const parsed = parseQuickConfigPreset(
      JSON.stringify({
        mindset: { profile: 'analyst', assistantName: 'Ultron', ttsLang: 'en-IN', listenMode: 'QUIET' },
        apiKeys: { groq: FAKE_GROQ_KEY },
        bridge: { deviceName: 'Desk Phone', relayUrl: 'https://example.com', restartOnBoot: false, enabled: true, passcode: '9999' },
      }),
    );

    expect(parsed.mindset).toEqual({
      profile: 'analyst',
      assistantName: 'Ultron',
      ttsLang: 'en-IN',
      listenMode: 'QUIET',
    });
    expect(parsed.apiKeys).toEqual({ groq: FAKE_GROQ_KEY });
    expect(parsed.bridge).toEqual({
      deviceName: 'Desk Phone',
      relayUrl: 'https://example.com',
      restartOnBoot: false,
    });
  });

  it('rejects mismatched or unrecognized API key prefixes', () => {
    expect(() => parseQuickConfigPreset(JSON.stringify({ apiKeys: { groq: FAKE_GOOGLE_KEY } }))).toThrow(/google/i);
    expect(() => parseQuickConfigPreset(JSON.stringify({ apiKeys: { groq: 'not-a-valid-key' } }))).toThrow(/prefix/i);
  });

  it('strips API keys from non-secret preset records and applies keys only via onSaveLink', async () => {
    const preset = parseQuickConfigPreset(
      JSON.stringify({
        mindset: { profile: 'creative' },
        apiKeys: { groq: FAKE_GROQ_KEY },
        bridge: { deviceName: 'Studio Phone' },
      }),
    );
    const nonSecret = buildNonSecretPresetRecord(preset);
    expect(nonSecret).not.toHaveProperty('apiKeys');
    expect(JSON.stringify(nonSecret)).not.toContain(FAKE_GROQ_KEY);

    const savedLinks: PhoneLink[] = [];
    const saveLinkMock = vi.fn((next: PhoneLink) => {
      savedLinks.push(next);
    });
    const baseBridge = defaultRemoteBridgeConfig();
    expect(baseBridge.enabled).toBe(false);

    const res = await applyQuickConfigPreset(preset, emptyLink(), saveLinkMock);
    expect(res.appliedMindset).toBe(true);
    expect(res.appliedKeys).toEqual(['groq']);
    expect(res.appliedBridge).toBe(true);

    expect(saveLinkMock).toHaveBeenCalledTimes(1);
    expect(savedLinks[0].groq).toBe(FAKE_GROQ_KEY);

    const savedJarvis = loadJarvisSettings();
    expect(savedJarvis.assistantName).toBe('Thunder');
    expect(savedJarvis.listenMode).toBe('SHAKE');

    const savedBridge = loadRemoteBridgeConfig();
    expect(savedBridge.deviceName).toBe('Studio Phone');
    expect(savedBridge.enabled).toBe(false);

    const storedPreset = store.get(QUICK_SETUP_PRESET_KEY) ?? '';
    expect(storedPreset).not.toContain(FAKE_GROQ_KEY);
  });

  it('renders Quick Setup (1-Tap) and Quick Apply Config inside SetupGateModal', () => {
    const preset = buildPresetFromProfile('balanced');
    expect(preset.mindset?.listenMode).toBe('QUIET');

    const html = renderToStaticMarkup(
      createElement(SetupGateModal, {
        forceOpen: true,
        initialStatus: {
          checked: true,
          accessibility: false,
          overlay: false,
          batteryUnrestricted: false,
          sdkInt: 34,
        },
      }),
    );
    expect(html).toContain('Quick Setup (1-Tap)');
    expect(html).toContain('Quick Apply Config');
    expect(html).toContain('Optional Permission Setup');
    expect(html).toContain('Skip / Later');
    expect(html).toContain('Keystore');
  });
});

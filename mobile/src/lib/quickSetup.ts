/**
 * Unified Quick Setup presets for Mindset settings, non-secret Remote Bridge
 * metadata, and optional user-supplied API key JSON imports.
 *
 * Security rules:
 *  - No hardcoded API keys or default Remote Bridge passcodes.
 *  - API keys imported from user JSON go strictly through `onSaveLink` / `saveLink`
 *    (Android Keystore-backed `SecureKeys`), never into plain `SharedPreferences`.
 *  - Non-secret Mindset and bridge metadata are persisted to both `localStorage`
 *    and `PermissionManager.savePreset()` (`SharedPreferences`).
 */
import { Capacitor } from '@capacitor/core';
import { PermissionManager } from '../plugins/permissionManager';
import { saveJarvisSettings, type JarvisSettings, type ListenMode, type TtsLang } from './jarvis-settings';
import { isThemeId, type ThemeId } from './themes';
import { keyOwner, type Provider } from './brain';
import type { PhoneLink } from './phone';
import { loadRemoteBridgeConfig, saveRemoteBridgeConfig, syncNativeRemoteBridge } from './remote/remoteBridge';

export type MindsetProfileId = 'action' | 'balanced' | 'analyst' | 'creative';

export type MindsetPreset = {
  profile: MindsetProfileId;
  label: string;
  description: string;
  settings: Partial<Pick<JarvisSettings, 'assistantName' | 'ttsLang' | 'listenMode' | 'theme' | 'wakeWord'>>;
};

export type QuickConfigPreset = {
  mindset?: {
    profile?: MindsetProfileId;
    assistantName?: string;
    ttsLang?: TtsLang;
    listenMode?: ListenMode;
    theme?: ThemeId;
    wakeWord?: boolean;
  };
  apiKeys?: Partial<Record<Provider, string>>;
  bridge?: {
    deviceName?: string;
    relayUrl?: string;
    restartOnBoot?: boolean;
  };
};

export const QUICK_SETUP_PRESET_KEY = 'ultron.quick_setup.preset.v1';

export const DEFAULT_MINDSET_PRESETS: Record<MindsetProfileId, MindsetPreset> = {
  action: {
    profile: 'action',
    label: 'Action-First (Jarvis)',
    description: 'Continuous Hinglish wake-word listening with direct short command replies.',
    settings: {
      assistantName: 'Jarvis',
      ttsLang: 'hi-IN',
      listenMode: 'ON',
      theme: 'jarvis',
      wakeWord: true,
    },
  },
  balanced: {
    profile: 'balanced',
    label: 'Balanced (Quiet Battery)',
    description: 'Speech-energy gated listening to save battery while staying responsive.',
    settings: {
      assistantName: 'Jarvis',
      ttsLang: 'hi-IN',
      listenMode: 'QUIET',
      theme: 'jarvis',
      wakeWord: true,
    },
  },
  analyst: {
    profile: 'analyst',
    label: 'Tactical Analyst (Ultron)',
    description: 'English speech preference with crisp analytical mode.',
    settings: {
      assistantName: 'Ultron',
      ttsLang: 'en-IN',
      listenMode: 'QUIET',
      theme: 'ultron',
      wakeWord: true,
    },
  },
  creative: {
    profile: 'creative',
    label: 'Creative Studio (Thunder)',
    description: 'Shake-to-wake mode tuned for creative writing and quiet workspaces.',
    settings: {
      assistantName: 'Thunder',
      ttsLang: 'hi-IN',
      listenMode: 'SHAKE',
      theme: 'thunder',
      wakeWord: false,
    },
  },
};

const VALID_PROVIDERS: Provider[] = ['groq', 'google', 'openrouter', 'nvidia', 'claude', 'openai'];

export function isMindsetProfileId(value: unknown): value is MindsetProfileId {
  return value === 'action' || value === 'balanced' || value === 'analyst' || value === 'creative';
}

export function buildPresetFromProfile(profile: MindsetProfileId): QuickConfigPreset {
  const chosen = DEFAULT_MINDSET_PRESETS[profile] ?? DEFAULT_MINDSET_PRESETS.action;
  return {
    mindset: {
      profile: chosen.profile,
      ...chosen.settings,
    },
  };
}

export function parseQuickConfigPreset(rawJson: string): QuickConfigPreset {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Preset JSON must be an object.');
  }

  const out: QuickConfigPreset = {};

  if (parsed.mindset && typeof parsed.mindset === 'object' && !Array.isArray(parsed.mindset)) {
    const m = parsed.mindset as Record<string, unknown>;
    const mindset: NonNullable<QuickConfigPreset['mindset']> = {};
    if (isMindsetProfileId(m.profile)) mindset.profile = m.profile;
    if (typeof m.assistantName === 'string' && m.assistantName.trim()) {
      mindset.assistantName = m.assistantName.trim().slice(0, 32);
    }
    if (m.ttsLang === 'hi-IN' || m.ttsLang === 'en-IN') mindset.ttsLang = m.ttsLang;
    if (m.listenMode === 'ON' || m.listenMode === 'QUIET' || m.listenMode === 'SHAKE') {
      mindset.listenMode = m.listenMode;
    }
    if (typeof m.theme === 'string' && isThemeId(m.theme)) mindset.theme = m.theme;
    if (typeof m.wakeWord === 'boolean') mindset.wakeWord = m.wakeWord;
    out.mindset = mindset;
  }

  if (parsed.apiKeys && typeof parsed.apiKeys === 'object' && !Array.isArray(parsed.apiKeys)) {
    const rawKeys = parsed.apiKeys as Record<string, unknown>;
    const keys: Partial<Record<Provider, string>> = {};
    for (const provider of VALID_PROVIDERS) {
      const val = rawKeys[provider];
      if (typeof val !== 'string' || !val.trim()) continue;
      const trimmed = val.trim();
      const detected = keyOwner(trimmed);
      if (detected && detected !== provider) {
        throw new Error(`API key for "${provider}" looks like a "${detected}" key.`);
      }
      if (!detected) {
        throw new Error(`API key for "${provider}" does not match a recognized provider prefix.`);
      }
      keys[provider] = trimmed;
    }
    if (Object.keys(keys).length > 0) out.apiKeys = keys;
  }

  if (parsed.bridge && typeof parsed.bridge === 'object' && !Array.isArray(parsed.bridge)) {
    const b = parsed.bridge as Record<string, unknown>;
    const bridge: NonNullable<QuickConfigPreset['bridge']> = {};
    if (typeof b.deviceName === 'string' && b.deviceName.trim()) {
      bridge.deviceName = b.deviceName.trim().slice(0, 48);
    }
    if (typeof b.relayUrl === 'string' && /^https?:\/\//i.test(b.relayUrl.trim())) {
      bridge.relayUrl = b.relayUrl.trim();
    }
    if (typeof b.restartOnBoot === 'boolean') {
      bridge.restartOnBoot = b.restartOnBoot;
    }
    if (Object.keys(bridge).length > 0) out.bridge = bridge;
  }

  return out;
}

export function loadSavedQuickPreset(): QuickConfigPreset | null {
  try {
    const raw = localStorage.getItem(QUICK_SETUP_PRESET_KEY);
    if (!raw) return null;
    return parseQuickConfigPreset(raw);
  } catch {
    return null;
  }
}

export function buildNonSecretPresetRecord(preset: QuickConfigPreset): Record<string, unknown> {
  return {
    ...(preset.mindset ? { mindset: { ...preset.mindset } } : {}),
    ...(preset.bridge ? { bridge: { ...preset.bridge } } : {}),
    updatedAt: Date.now(),
  };
}

export async function applyQuickConfigPreset(
  preset: QuickConfigPreset,
  currentLink?: PhoneLink,
  onSaveLink?: (next: PhoneLink) => void,
): Promise<{
  appliedMindset: boolean;
  appliedKeys: Provider[];
  appliedBridge: boolean;
}> {
  let appliedMindset = false;
  if (preset.mindset) {
    const base = isMindsetProfileId(preset.mindset.profile)
      ? DEFAULT_MINDSET_PRESETS[preset.mindset.profile].settings
      : {};
    saveJarvisSettings({
      ...base,
      ...(preset.mindset.assistantName ? { assistantName: preset.mindset.assistantName } : {}),
      ...(preset.mindset.ttsLang ? { ttsLang: preset.mindset.ttsLang } : {}),
      ...(preset.mindset.listenMode ? { listenMode: preset.mindset.listenMode } : {}),
      ...(preset.mindset.theme ? { theme: preset.mindset.theme } : {}),
      ...(typeof preset.mindset.wakeWord === 'boolean' ? { wakeWord: preset.mindset.wakeWord } : {}),
    });
    appliedMindset = true;
  }

  const appliedKeys: Provider[] = [];
  if (preset.apiKeys && currentLink && onSaveLink) {
    const nextLink: PhoneLink = { ...currentLink };
    for (const provider of VALID_PROVIDERS) {
      const value = preset.apiKeys[provider];
      if (!value) continue;
      nextLink[provider] = value;
      appliedKeys.push(provider);
    }
    if (appliedKeys.length > 0) {
      onSaveLink(nextLink);
    }
  }

  let appliedBridge = false;
  if (preset.bridge) {
    const existing = loadRemoteBridgeConfig();
    const nextBridge = saveRemoteBridgeConfig({
      ...existing,
      ...(preset.bridge.deviceName ? { deviceName: preset.bridge.deviceName } : {}),
      ...(preset.bridge.relayUrl ? { relayUrl: preset.bridge.relayUrl } : {}),
      ...(typeof preset.bridge.restartOnBoot === 'boolean'
        ? { restartOnBoot: preset.bridge.restartOnBoot }
        : {}),
    });
    appliedBridge = true;
    if (Capacitor.isNativePlatform()) {
      await syncNativeRemoteBridge(nextBridge).catch(() => undefined);
    }
  }

  const nonSecret = buildNonSecretPresetRecord(preset);
  try {
    localStorage.setItem(QUICK_SETUP_PRESET_KEY, JSON.stringify(nonSecret));
  } catch {
    // ignore storage quota / private mode
  }
  if (Capacitor.isNativePlatform()) {
    await PermissionManager.savePreset({ preset: nonSecret }).catch(() => undefined);
  }

  return { appliedMindset, appliedKeys, appliedBridge };
}

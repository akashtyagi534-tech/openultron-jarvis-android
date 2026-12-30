import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildHonestOfflineReply,
  classifyIntent,
  clearOfflineHistory,
  getCommandHistory,
  getFailedCommands,
  getOfflineSummary,
  getSkillHistory,
  recordCommandExecution,
  recordSkillExecution,
} from './offlineEngine';
import { parseCommand } from '../voice/commands';
import {
  SKILL_STORE_PRESETS,
  VANI_SKILL_CATALOG_REPO,
  clearSkillStoreMemory,
  fetchSkillStoreIndex,
  matchLocalSkillTrigger,
  useSkill,
  computeDirSha256,
} from '../skills/skillStore';

describe('Offline-first engine & 3-class router', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
    clearOfflineHistory();
    clearSkillStoreMemory();
  });

  it('classifies Class 1 device, Class 2 knowledge, and Class 3 online intents honestly', () => {
    expect(classifyIntent('torch').execClass).toBe('CLASS_1_LOCAL_DEVICE');
    expect(classifyIntent('batteryStatus').offlineCapable).toBe(true);
    expect(classifyIntent('mediaNowPlaying').execClass).toBe('CLASS_1_LOCAL_DEVICE');
    expect(classifyIntent('note').execClass).toBe('CLASS_2_LOCAL_KNOWLEDGE');
    expect(classifyIntent('recall').offlineCapable).toBe(true);
    expect(classifyIntent('search').execClass).toBe('CLASS_3_ONLINE_AI');
    expect(classifyIntent('search').offlineCapable).toBe(false);
    expect(buildHonestOfflineReply('live gold rate')).toMatch(/offline hai/i);
  });

  it('tracks command history, failed commands, and skill execution logs', () => {
    recordCommandExecution({ kind: 'torch', summary: 'Torch on.', ok: true });
    recordCommandExecution({ kind: 'navExtended', summary: 'Accessibility off', ok: false, error: 'Accessibility off' });
    recordCommandExecution({ kind: 'remember', summary: 'Saved note', ok: true });
    recordSkillExecution({ skillName: 'morning-digest', source: 'dilruba-jarvis-skills', trigger: 'subah update', ok: true });

    expect(getCommandHistory()).toHaveLength(3);
    expect(getFailedCommands()).toHaveLength(1);
    expect(getSkillHistory()).toHaveLength(1);
    expect(getOfflineSummary()).toMatchObject({
      totalCommands: 3,
      class1Count: 2,
      class2Count: 1,
      class3Count: 0,
      failedCount: 1,
      skillRuns: 1,
    });
  });

  it('parses Hindi/Hinglish/English offline device aliases deterministically', () => {
    expect(parseCommand('Vani light jala do')).toEqual({ kind: 'torch', on: true });
    expect(parseCommand('flashlight band karo')).toEqual({ kind: 'torch', on: false });
    expect(parseCommand('torch toggle')).toEqual({ kind: 'torchToggle' });
    expect(parseCommand('flash available hai kya')).toEqual({ kind: 'flashlightStatus' });
    expect(parseCommand('battery kitni hai')).toEqual({ kind: 'systemStatus' });
    expect(parseCommand('phone charging par laga hai')).toEqual({ kind: 'batteryStatus' });
    expect(parseCommand('battery health check')).toEqual({ kind: 'batteryStatus' });
    expect(parseCommand('battery temperature')).toEqual({ kind: 'batteryStatus' });
    expect(parseCommand('storage kitna free hai')).toEqual({ kind: 'storageStatus' });
    expect(parseCommand('volume 65%')).toEqual({ kind: 'deviceControl', action: 'volume_set', value: 65 });
    expect(parseCommand('alarm volume 80%')).toEqual({ kind: 'deviceControl', action: 'alarm_volume_set', value: 80 });
    expect(parseCommand('phone silent mode')).toEqual({ kind: 'deviceControl', action: 'set_ringer_mode', mode: 'silent' });
    expect(parseCommand('brightness kam karo')).toEqual({ kind: 'deviceControl', action: 'brightness_down' });
    expect(parseCommand('brightness 40%')).toEqual({ kind: 'deviceControl', action: 'set_brightness', value: 40 });
    expect(parseCommand('gaana badlo')).toEqual({ kind: 'deviceControl', action: 'media_next' });
    expect(parseCommand('agla gana')).toEqual({ kind: 'deviceControl', action: 'media_next' });
    expect(parseCommand('music pause karo')).toEqual({ kind: 'deviceControl', action: 'media_pause' });
    expect(parseCommand('music resume karo')).toEqual({ kind: 'deviceControl', action: 'media_resume' });
    expect(parseCommand('gaana roko')).toEqual({ kind: 'deviceControl', action: 'media_stop' });
    expect(parseCommand('10 second aage')).toEqual({ kind: 'deviceControl', action: 'media_seek_forward' });
    expect(parseCommand('kaunsa gaana chal raha hai')).toEqual({ kind: 'mediaNowPlaying' });
    expect(parseCommand('phone peeche karo')).toEqual({ kind: 'nav', action: 'back' });
    expect(parseCommand('recent apps kholo')).toEqual({ kind: 'navExtended', action: 'recents' });
    expect(parseCommand('notification panel kholo')).toEqual({ kind: 'navExtended', action: 'notifications' });
    expect(parseCommand('quick settings kholo')).toEqual({ kind: 'navExtended', action: 'quickSettings' });
    expect(parseCommand('scroll left')).toEqual({ kind: 'scrollDir', direction: 'left' });
    expect(parseCommand('front camera kholo')).toEqual({ kind: 'cameraLaunch', mode: 'front' });
    expect(parseCommand('back camera kholo')).toEqual({ kind: 'cameraLaunch', mode: 'rear' });
    expect(parseCommand('nfc settings kholo')).toEqual({ kind: 'openSystemSettings', what: 'nfc' });
    expect(parseCommand('privacy dashboard')).toEqual({ kind: 'openSystemSettings', what: 'privacy' });
    expect(parseCommand('downloads kholo')).toEqual({ kind: 'openSystemSettings', what: 'downloads' });
    expect(parseCommand('copy text Hello Akash')).toEqual({ kind: 'copyText', text: 'Hello Akash' });
  });

  it('integrates vani-skills-catalog preset format and logs useSkill executions', async () => {
    expect(SKILL_STORE_PRESETS.some((p) => p.repo === VANI_SKILL_CATALOG_REPO)).toBe(true);

    const sampleIndex = {
      catalog: 'Vani Skills Catalog',
      version: 1,
      updated: '2026-12-29',
      license: 'MIT',
      skills: [
        {
          name: 'daily-briefing',
          title: 'Daily Briefing',
          description: 'Morning update sunao with battery, reminders and weather.',
          version: '1.0.0',
          author: 'Vani Project',
          category: 'daily',
          type: 'playbook',
          permissions: ['device_status', 'reminders'],
          updated: '2026-12-29',
          path: 'skills/daily-briefing',
          sha256: computeDirSha256({ 'SKILL.md': '# test', 'skill.json': '{}' }),
        },
      ],
    };
    const mockFetch = vi.fn(async () => new Response(JSON.stringify(sampleIndex), { status: 200 }));
    const parsed = await fetchSkillStoreIndex(
      { repo: VANI_SKILL_CATALOG_REPO, branch: 'main', autoUpdate: true, lastSyncedAt: 0 },
      mockFetch as unknown as typeof fetch,
    );
    expect(parsed.marketplace).toBe('Vani Skills Catalog');
    expect(parsed.skills[0].file).toBe('skills/daily-briefing/SKILL.md');
    expect(parsed.skills[0].requirements).toEqual(['device_status', 'reminders']);
    expect(parsed.skills[0].license).toBe('MIT');

    const miss = useSkill('non-existent', 'voice-test');
    expect(miss.ok).toBe(false);
    expect(getSkillHistory()[0]).toMatchObject({ skillName: 'non-existent', ok: false });
    expect(matchLocalSkillTrigger('morning update')).toBeNull();
  });
});

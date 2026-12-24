import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCommand } from '../voice/commands';
import { sanitizeAssistantName } from '../voice/fuzzy';
import { lookupContactsFuzzy, scoreContactMatch } from '../comms/contactMatch';
import { clearContextTurns, formatContextWindow, getLastToolEvent, recordLastToolEvent } from '../agents/contextBuffer';

const mockOpenSystemSettings = vi.fn().mockResolvedValue({ ok: true });
const mockOpenApp = vi.fn().mockResolvedValue(undefined);
const mockPermStatus = vi.fn().mockResolvedValue({ contacts: true, callPhone: true, callLog: true, readSms: true, sendSms: true });
const mockSearchContacts = vi.fn();

vi.mock('../../plugins/device-control', () => ({
  DeviceControl: {
    openSystemSettings: (opts: unknown) => mockOpenSystemSettings(opts),
  },
}));

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    openApp: (opts: unknown) => mockOpenApp(opts),
    openAppByName: vi.fn(),
    setAssistantName: vi.fn().mockResolvedValue(undefined),
    updateOverlay: vi.fn().mockResolvedValue(undefined),
    startJarvis: vi.fn().mockResolvedValue({ running: true }),
    showOrb: vi.fn().mockResolvedValue(undefined),
    extendFollowUp: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../../plugins/calls-sms', () => ({
  CallsSms: {
    permissionStatus: () => mockPermStatus(),
    searchContacts: (opts: unknown) => mockSearchContacts(opts),
  },
}));

describe('Live phone bugfixes (v1.2.44)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearContextTurns();
  });

  it('routes system settings phrases directly to openSystemSettings', async () => {
    expect(parseCommand('settings kholo')).toEqual({ kind: 'openSystemSettings', what: 'settings' });
    expect(parseCommand('open phone settings')).toEqual({ kind: 'openSystemSettings', what: 'settings' });
    expect(parseCommand('android settings open karo')).toEqual({ kind: 'openSystemSettings', what: 'settings' });
    expect(parseCommand('wifi settings kholo')).toEqual({ kind: 'deviceControl', action: 'wifi_settings' });
    expect(parseCommand('bluetooth settings open')).toEqual({ kind: 'deviceControl', action: 'bluetooth_settings' });
    expect(parseCommand('accessibility settings kholo')).toEqual({ kind: 'openSystemSettings', what: 'accessibility' });
    expect(parseCommand('app settings kholo')).toEqual({ kind: 'openSystemSettings', what: 'apps' });

    const { resolveSettingsAlias, runIntent } = await import('./executor');
    expect(resolveSettingsAlias('settings')).toBe('settings');
    expect(resolveSettingsAlias('phone settings')).toBe('settings');
    expect(resolveSettingsAlias('wifi settings')).toBe('wifi');

    // Even if passed through openApp('settings'), it routes to DeviceControl.openSystemSettings.
    const r = await runIntent({ kind: 'openApp', app: 'settings' as never });
    expect(mockOpenSystemSettings).toHaveBeenCalledWith({ what: 'settings' });
    expect(mockOpenApp).not.toHaveBeenCalled();
    expect(r.text).toMatch(/Phone Settings khol diya/i);
  });

  it('parses call lagao and matches multi-token/fuzzy contacts like Amit basket -> Amit Big Basket', async () => {
    expect(parseCommand('call lagao Amit basket')).toEqual({ kind: 'call', target: 'Amit basket' });

    expect(scoreContactMatch('Amit basket', 'Amit Big Basket', '+919876543210').matchedBy).toBe('tokens');
    expect(scoreContactMatch('Amit basket', 'Amit BigBasket', '+919876543210').score).toBeGreaterThanOrEqual(72);

    const contacts = [
      { name: 'Amit Big Basket', number: '+919876543210', type: 'mobile' as const },
      { name: 'Amit Sharma', number: '+919111122222', type: 'mobile' as const },
    ];
    const rows = await lookupContactsFuzzy('Amit basket', async (q) => {
      const ql = q.toLowerCase();
      return contacts.filter((c) => c.name.toLowerCase().includes(ql));
    });
    expect(rows[0]?.name).toBe('Amit Big Basket');
  });

  it('grounds contact provenance and failed-search follow-ups without hallucinating', async () => {
    mockSearchContacts.mockImplementation(async ({ query }: { query: string }) => {
      const ql = query.toLowerCase();
      const db = [{ name: 'Amit Big Basket', number: '+919876543210', type: 'mobile' as const, score: 80, matchedBy: 'tokens' as const }];
      return { contacts: db.filter((c) => c.name.toLowerCase().includes(ql)) };
    });

    const { answerGroundedToolFollowUp, runIntent } = await import('./executor');
    const reply = await runIntent({ kind: 'call', target: 'Amit basket' });
    expect(reply.pending).toBe('placeCall');
    expect(reply.text).toContain('Amit Big Basket');
    expect(reply.text).toContain('+919876543210');

    expect(getLastToolEvent()?.source).toBe('phone Contacts');
    expect(answerGroundedToolFollowUp('yeh number kaise mila')).toBe(
      'Ye number aapke phone Contacts se mila hai: Amit Big Basket (+919876543210).',
    );
    expect(answerGroundedToolFollowUp('tumne search nahi kiya')).toContain('Amit Big Basket');

    const ctx = await formatContextWindow();
    expect(ctx).toContain('LATEST TOOL RESULT');
    expect(ctx).toContain('Amit Big Basket');

    // Also test failed lookup stays anchored to contact search, not an older settings error.
    recordLastToolEvent({ action: 'openSystemSettings', ok: false, summary: 'Unknown app: settings' });
    mockSearchContacts.mockResolvedValue({ contacts: [] });
    const miss = await runIntent({ kind: 'call', target: 'Xyzzy Nobody' });
    expect(miss.text).toMatch(/milta-julta koi contact nahi mila/i);
    expect(answerGroundedToolFollowUp('tumne search nahi kiya')).toContain('Xyzzy Nobody');
    expect(answerGroundedToolFollowUp('tumne search nahi kiya')).not.toContain('settings');
  });

  it('heals Dilrubaln and capital-I DilrubaIn variants everywhere', () => {
    expect(sanitizeAssistantName('Dilrubaln')).toBe('Dilruba');
    expect(sanitizeAssistantName('DilrubaIn')).toBe('Dilruba');
    expect(sanitizeAssistantName('Dilruba1n')).toBe('Dilruba');
    expect(sanitizeAssistantName('Dilruba')).toBe('Dilruba');
  });
});

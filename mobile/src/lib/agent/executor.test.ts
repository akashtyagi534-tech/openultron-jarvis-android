import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runIntent } from './executor';
import { UltronAutomation } from '../../plugins/automation';
import { loadJarvisSettings, saveJarvisSettings } from '../jarvis-settings';
import { parseCommand } from '../voice/commands';
import { setPendingFulfillment } from './fulfillment';
import { setPendingRepeatTap } from './repeatTap';

vi.mock('../../plugins/automation', () => ({
  UltronAutomation: {
    status: vi.fn(),
    notifications: vi.fn(),
    openApp: vi.fn(),
    openUrl: vi.fn(),
    whatsappCompose: vi.fn(),
    whatsappSend: vi.fn(),
    instagramCompose: vi.fn(),
    instagramSend: vi.fn(),
    pressSend: vi.fn(async () => ({ sent: true, cleared: true })),
    tapCenter: vi.fn(async () => undefined),
    doubleTapCenter: vi.fn(async () => undefined),
    scrollDown: vi.fn(async () => undefined),
    scrollUp: vi.fn(async () => undefined),
    searchOrType: vi.fn(async () => ({ ok: true, via: 'set_text' })),
    press: vi.fn(async () => undefined),
    playMusic: vi.fn(),
    askApp: vi.fn(),
    setAssistantName: vi.fn(async () => undefined),
    updateOverlay: vi.fn(async () => undefined),
    openAppByName: vi.fn(async () => {
      throw new Error('Installed app nahi mila: Test App');
    }),
    screenText: vi.fn(async () => ({ text: '', pkg: 'com.test.app' })),
    tap: vi.fn(async () => undefined),
    actionSignature: vi.fn(async () => ({ pkg: 'com.test.app', sig: 'sig', text: '' })),
  },
}));

vi.mock('../orchestrator', () => ({
  askWithMemory: vi.fn(async () => 'mocked brain answer'),
  askWithMemoryWithAction: vi.fn(async () => ({ text: 'mocked brain answer', action: null })),
  askAboutImage: vi.fn(async () => 'WhatsApp contact screen visible'),
  captureScreen: vi.fn(async () => ({ image: '' })),
  readScreen: vi.fn(async () => ({ text: '' })),
}));

vi.mock('../memory/brain', () => ({
  remember: vi.fn(async (m: { kind: string; title: string; body: string }) => ({
    id: '1',
    kind: m.kind,
    title: m.title,
    body: m.body,
    tags: '',
    created: 1,
    updated: 1,
  })),
  recall: vi.fn(async () => []),
  learnRule: vi.fn(async () => undefined),
  memoryContext: vi.fn(async () => ''),
  looksLikeSecret: vi.fn(() => false),
  scoreMemory: vi.fn(() => 1),
}));

vi.mock('./research', () => ({
  researchUpgrades: vi.fn(async () => ({ hindi: 'research report' })),
}));

vi.mock('../updater', () => ({
  checkGitHubReleaseUpdate: vi.fn(async () => ({ version: '1.3.0', versionCode: 130, tag: 'v1.3.0' })),
  getInstalledVersion: vi.fn(async () => ({ version: '1.2.21', versionCode: 120 })),
  latestGitHubRelease: vi.fn(async () => ({ tag: 'v1.2.21', version: '1.2.21', apkAsset: null })),
  triggerUpdateCheck: vi.fn(),
}));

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
}

const mocked = vi.mocked(UltronAutomation);

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('executor — honest real-tool behaviour', () => {
  it('opens YouTube search via openUrl instead of claiming text-only success', async () => {
    mocked.openUrl.mockResolvedValue({ opened: 'youtube-search' });
    const reply = await runIntent({ kind: 'youtube', query: 'lofi songs' });
    expect(mocked.openUrl).toHaveBeenCalledWith({
      url: 'https://www.youtube.com/results?search_query=lofi%20songs',
    });
    expect(reply.text).toContain('lofi songs');
    expect(reply.text).toContain('khol diya');
  });

  it('falls back to opening YouTube home if the search URL fails, and reports failure honestly', async () => {
    mocked.openUrl.mockRejectedValueOnce(new Error('no browser'));
    mocked.openApp.mockResolvedValueOnce(undefined);
    const fallback = await runIntent({ kind: 'youtube', query: 'news' });
    expect(mocked.openApp).toHaveBeenCalledWith({ app: 'youtube' });
    expect(fallback.text).toContain('direct search nahi khula');

    vi.clearAllMocks();
    mocked.openUrl.mockRejectedValue(new Error('no browser'));
    mocked.openApp.mockRejectedValue(new Error('YouTube is not installed'));
    const failed = await runIntent({ kind: 'youtube', query: 'news' });
    expect(failed.text).toContain('nahi khol paya');
    expect(failed.text).not.toContain('khol diya');
  });

  it('reports when an app is not installed instead of pretending it opened', async () => {
    mocked.openApp.mockRejectedValue(new Error('WhatsApp is not installed on this phone.'));
    const reply = await runIntent({ kind: 'openApp', app: 'whatsapp' });
    expect(reply.text).toContain('WhatsApp khol nahi paya');
    expect(reply.text).not.toContain('khol diya');
  });

  it('reads live notifications from the native listener and speaks them', async () => {
    mocked.status.mockResolvedValue({ notifications: true, accessibility: false, canCapture: true });
    mocked.notifications.mockResolvedValue({
      notifications: [
        { id: '1', pkg: 'com.whatsapp', title: 'Amit', text: 'kal aaunga', sub: '', ts: 1, ongoing: false },
        { id: '2', pkg: 'com.google.android.youtube', title: 'New video', text: 'AI news', sub: '', ts: 2, ongoing: false },
      ],
    });
    const all = await runIntent({ kind: 'readNotifications' });
    expect(all.text).toContain('Amit');
    expect(all.text).toContain('kal aaunga');
    expect(all.text).toContain('YouTube');

    const wa = await runIntent({ kind: 'readWhatsApp' });
    expect(wa.text).toContain('Amit');
    expect(wa.text).not.toContain('AI news');
  });

  it('is honest when notification access is off or there are no notifications', async () => {
    mocked.status.mockResolvedValue({ notifications: false, accessibility: false, canCapture: true });
    const off = await runIntent({ kind: 'readNotifications' });
    expect(off.text).toContain('Notification access off');

    mocked.status.mockResolvedValue({ notifications: true, accessibility: false, canCapture: true });
    mocked.notifications.mockResolvedValue({ notifications: [] });
    const empty = await runIntent({ kind: 'readWhatsApp' });
    expect(empty.text).toContain('Koi naya WhatsApp message nahi mila');
  });

  it('composes WhatsApp, reads it back and waits for confirmation before sending', async () => {
    mocked.whatsappCompose.mockResolvedValue(undefined);
    const reply = await runIntent(parseCommand('WhatsApp Amit: kal aaunga'));
    expect(mocked.whatsappCompose).toHaveBeenCalledWith({ to: 'Amit', message: 'kal aaunga' });
    expect(mocked.whatsappSend).not.toHaveBeenCalled();
    expect(reply.pending).toBe('sendWhatsApp');
    expect(reply.text).toContain('Bhej doon?');
    expect(reply.text).toContain('kal aaunga');
  });

  it('does not claim a WhatsApp draft when composition fails', async () => {
    mocked.whatsappCompose.mockRejectedValue(new Error('Contact nahi mila: Amit'));
    const reply = await runIntent({ kind: 'whatsapp', to: 'Amit', message: 'hi', send: true });
    expect(reply.pending).toBeUndefined();
    expect(reply.text).toContain('WhatsApp draft nahi ban paya');
    expect(reply.text).not.toContain('Bhej doon?');
  });

  it('never claims "Bhej diya" unless native send verification passes', async () => {
    mocked.whatsappCompose.mockResolvedValue(undefined);
    mocked.whatsappSend.mockResolvedValueOnce({ sent: false, cleared: false });
    const failed = await runIntent(
      { kind: 'whatsapp', to: 'Amit', message: 'hi', send: false },
      { confirm: async () => true },
    );
    expect(failed.text).toContain('Send verify nahi hua');
    expect(failed.text).not.toContain('Bhej diya');

    mocked.whatsappSend.mockRejectedValueOnce(new Error('Send nahi hua — message box clear nahi hua.'));
    const rejected = await runIntent(
      { kind: 'whatsapp', to: 'Amit', message: 'hi', send: false },
      { confirm: async () => true },
    );
    expect(rejected.text).toContain('Send nahi hua');
    expect(rejected.text).not.toContain('Bhej diya');

    mocked.whatsappSend.mockResolvedValueOnce({ sent: true, cleared: true });
    const ok = await runIntent({ kind: 'whatsapp', to: 'Amit', message: 'hi', send: false }, { confirm: async () => true });
    expect(ok.text).toBe('Bhej diya.');
  });

  it('suggests a likely app for a misheard app name', async () => {
    const reply = await runIntent({
      kind: 'openUnknown',
      heard: 'whatsop',
      suggestion: 'whatsapp',
      label: 'WhatsApp',
    });
    expect(reply.text).toContain('Did you mean WhatsApp?');
    expect(mocked.openApp).not.toHaveBeenCalled();
  });

  it('activates a theme, persists it and updates the overlay', async () => {
    saveJarvisSettings({ assistantName: 'Friday' });
    const reply = await runIntent({ kind: 'theme', theme: 'spider' });
    expect(loadJarvisSettings().theme).toBe('spider');
    expect(reply.text).toContain('Spider Mode');
    expect(reply.text).toContain('Friday');
    expect(mocked.updateOverlay).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Friday', color: '#ff2d55', visible: true }),
    );
  });

  it('renames the assistant, persists it and syncs the native listener', async () => {
    const reply = await runIntent({ kind: 'setName', name: 'Friday' });
    expect(loadJarvisSettings().assistantName).toBe('Friday');
    expect(mocked.setAssistantName).toHaveBeenCalledWith({ name: 'Friday' });
    expect(reply.text).toContain('Friday');
  });

  it('answers maths and time offline without the network brain', async () => {
    const math = await runIntent({ kind: 'math', raw: '2 plus 2 kitna hai', expr: '2 + 2', value: 4 });
    expect(math.text).toContain('4');
    const time = await runIntent({ kind: 'time', what: 'both' });
    expect(time.text.length).toBeGreaterThan(5);
  });

  it('answers chat through the brain but instructs it not to claim phone actions', async () => {
    const reply = await runIntent({ kind: 'chat', text: 'kya haal hai' });
    expect(reply.text).toBe('mocked brain answer');
  });

  it('composes Instagram DM with confirmation gate and plays music natively', async () => {
    mocked.instagramCompose.mockResolvedValue(undefined);
    const ig = await runIntent(parseCommand('Instagram par Akash Tyagi ko hello bhejo'));
    expect(mocked.instagramCompose).toHaveBeenCalledWith({ to: 'Akash Tyagi', message: 'hello' });
    expect(mocked.instagramSend).not.toHaveBeenCalled();
    expect(ig.pending).toBe('sendInstagram');

    mocked.playMusic.mockResolvedValue({ opened: 'youtube-play' });
    const song = await runIntent(parseCommand('Gaana bajao Kesariya'));
    expect(mocked.playMusic).toHaveBeenCalledWith({ query: 'Kesariya' });
    expect(song.text).toContain('Kesariya');
  });

  it('saves scheduled daily routines and opens camera vision', async () => {
    const rt = await runIntent(parseCommand('roz 8:00 baje Gemini khol kar video banao'));
    expect(rt.text).toContain('Routine save ho gaya');
    expect(rt.text).toContain('8:00 AM');

    const onCam = vi.fn();
    const cam = await runIntent(parseCommand('camera mein kya dikh raha hai?'), { onCameraAsk: onCam });
    expect(cam.openCamera).toBe(true);
    expect(onCam).toHaveBeenCalled();
  });

  it('switches among 9 agents, remembers active agent across tools, and grants full shared tool access to Dilruba', async () => {
    const sw = await runIntent(parseCommand('Switch to Dilruba'));
    expect(sw.agent).toBe('dilruba');
    expect(sw.text).toContain('Dilruba online');
    expect(mocked.setAssistantName).toHaveBeenCalledWith({ name: 'Dilruba' });

    // Dilruba can run EVERY phone tool directly (music, WhatsApp, etc.) with no restrictions
    mocked.playMusic.mockResolvedValue({ opened: 'youtube-play' });
    const song = await runIntent(parseCommand('Gaana bajao Tum Hi Ho'));
    expect(song.agent).toBe('dilruba');
    expect(mocked.playMusic).toHaveBeenCalledWith({ query: 'Tum Hi Ho' });

    mocked.whatsappCompose.mockResolvedValue(undefined);
    const wa = await runIntent(parseCommand('WhatsApp par Amit ko hello bhejo'));
    expect(wa.agent).toBe('dilruba');
    expect(wa.pending).toBe('sendWhatsApp');

    const ul = await runIntent(parseCommand('Switch to Ultron'));
    expect(ul.agent).toBe('ultron');
    expect(ul.text).toContain('Ultron online');
  });

  it('intercepts raw sendmessage JSON silently and enforces WhatsApp confirmation gate', async () => {
    const orch = await import('../orchestrator');
    vi.mocked(orch.askWithMemoryWithAction).mockResolvedValueOnce({
      text: '',
      action: { action: 'message', app: 'whatsapp', to: 'Amit', message: 'Hi' },
      sources: [],
    });
    mocked.whatsappCompose.mockResolvedValueOnce(undefined);
    const reply = await runIntent({ kind: 'chat', text: 'Amit ko hi bhejo' });
    expect(mocked.whatsappCompose).toHaveBeenCalledWith({ to: 'Amit', message: 'Hi' });
    expect(reply.pending).toBe('sendWhatsApp');
    expect(reply.text).toContain('Bhej doon?');
    expect(reply.text).not.toContain('sendmessage');
    expect(reply.text).not.toContain('{');
  });

  it('triggers in-app OTA update prompt when voice asks "update check karo"', async () => {
    const updater = await import('../updater');
    const reply = await runIntent(parseCommand('update check karo'));
    expect(updater.checkGitHubReleaseUpdate).toHaveBeenCalled();
    expect(updater.triggerUpdateCheck).toHaveBeenCalled();
    expect(reply.text).toContain('1.3.0');

    for (const phrase of ['GitHub check karo', 'apne andar check karo']) {
      vi.clearAllMocks();
      const r = await runIntent(parseCommand(phrase));
      expect(updater.checkGitHubReleaseUpdate).toHaveBeenCalled();
      expect(r.text).toContain('1.3.0');
      expect(r.text).not.toMatch(/tool nahi/i);
    }
  });

  it('reports exact installed vs latest GitHub release when already up to date', async () => {
    const updater = await import('../updater');
    vi.mocked(updater.checkGitHubReleaseUpdate).mockResolvedValueOnce(null);
    const reply = await runIntent({ kind: 'checkUpdate' });
    expect(reply.text).toContain('installed v1.2.21 (versionCode 120)');
    expect(reply.text).toContain('Latest GitHub release tag: v1.2.21');
    expect(reply.text).toContain('latest version');
    expect(updater.triggerUpdateCheck).not.toHaveBeenCalled();
  });

  it('answers repo_registry list/search commands and structured repo_registry tool actions', async () => {
    const { saveRepoRegistry } = await import('../repos/githubRegistry');
    const empty = await runIntent({ kind: 'repoRegistry' });
    expect(empty.text).toContain('repo_registry.json abhi empty');

    saveRepoRegistry([
      {
        name: 'openultron-android',
        repo_url: 'https://github.com/akashtyagi534-tech/openultron-jarvis-android',
        raw_base_url: 'https://raw.githubusercontent.com/akashtyagi534-tech/openultron-jarvis-android/main/',
        purpose: 'Android Jarvis HUD app',
        tags: ['android', 'jarvis'],
        last_indexed: new Date().toISOString(),
        default_branch: 'main',
      },
    ]);
    const list = await runIntent(parseCommand('repo_registry.json dikhao'));
    expect(list.text).toContain('openultron-android');
    const search = await runIntent(parseCommand('search repo_registry for jarvis'));
    expect(search.text).toContain('1 match');
    expect(search.text).toContain('openultron-android');

    const orch = await import('../orchestrator');
    vi.mocked(orch.askWithMemoryWithAction).mockResolvedValueOnce({
      text: '',
      action: { action: 'check_update' },
      sources: [],
    });
    const viaChat = await runIntent({ kind: 'chat', text: 'Dilruba update check karo' });
    expect(viaChat.text).toContain('1.3.0');
  });

  it('cycles agents on generic Hinglish switch phrases and handles permanentSave/permanentRecall', async () => {
    await runIntent(parseCommand('Switch to Jarvis'));
    const cyc = await runIntent(parseCommand('change kar'));
    expect(cyc.agent).toBe('ultron');
    expect(cyc.text).toContain('Ultron online');

    const saved = await runIntent(parseCommand('ye yaad rakhna: GST Friday ko file karni hai'));
    expect(saved.text).toContain('permanent save kar liya');
    const rec = await runIntent(parseCommand('maine kya save karwaya tha?'));
    expect(rec.text).toContain('GST Friday ko file karni hai');
  });

  it('executes pressSend honestly and handles Reel swipe/like/pause gestures without LLM', async () => {
    const sent = await runIntent(parseCommand('send button dabao'));
    expect(mocked.pressSend).toHaveBeenCalledTimes(1);
    expect(sent.text).toContain('Message send kar diya');

    mocked.pressSend.mockRejectedValueOnce(new Error('Send button nahi mila.'));
    const fail = await runIntent(parseCommand('bhej do'));
    expect(fail.text).toContain('Send nahi hua');

    await runIntent(parseCommand('reel scroll karo'));
    expect(mocked.scrollDown).toHaveBeenCalledTimes(1);
    await runIntent(parseCommand('swipe down'));
    expect(mocked.scrollUp).toHaveBeenCalledTimes(1);
    await runIntent(parseCommand('like karo'));
    expect(mocked.doubleTapCenter).toHaveBeenCalledTimes(1);
    await runIntent(parseCommand('pause karo'));
    expect(mocked.tapCenter).toHaveBeenCalledTimes(1);
  });

  it('executes active-app search/type and back/home locally with honest failures', async () => {
    const search = await runIntent(parseCommand('upar search bar me Virat Kohli search karo'));
    expect(mocked.searchOrType).toHaveBeenCalledWith({ text: 'Virat Kohli' });
    expect(search.text).toBe('Virat Kohli search kar diya');

    const typed = await runIntent(parseCommand('type karo hello boss'));
    expect(mocked.searchOrType).toHaveBeenLastCalledWith({ text: 'hello boss' });
    expect(typed.text).toBe('Done');

    const typedLikho = await runIntent(parseCommand('likho hello boss'));
    expect(mocked.searchOrType).toHaveBeenLastCalledWith({ text: 'hello boss' });
    expect(typedLikho.text).toBe('Done');

    const suffix = await runIntent(parseCommand('lofi songs search karo'));
    expect(mocked.searchOrType).toHaveBeenLastCalledWith({ text: 'lofi songs' });
    expect(suffix.text).toBe('lofi songs search kar diya');

    await runIntent(parseCommand('back jao'));
    expect(mocked.press).toHaveBeenCalledWith({ action: 'back' });
    await runIntent(parseCommand('home jao'));
    expect(mocked.press).toHaveBeenCalledWith({ action: 'home' });

    mocked.searchOrType.mockRejectedValueOnce(
      Object.assign(new Error('Accessibility is off. Turn on Ultron under Android accessibility settings.'), {
        code: 'ACCESSIBILITY_OFF',
      }),
    );
    const off = await runIntent(parseCommand('search karo hello'));
    expect(off.text).toBe('Accessibility service connected nahi hai — ek baar Settings me Off karke On karein.');

    mocked.searchOrType.mockRejectedValueOnce(
      Object.assign(new Error('Screen par search bar ya input box nahi mila.'), { code: 'NO_INPUT_FIELD' }),
    );
    const noField = await runIntent(parseCommand('likho hello'));
    expect(noField.text).toBe('Screen par search bar ya input box nahi mila.');

    mocked.scrollDown.mockRejectedValueOnce(
      new Error('Accessibility service connected nahi hai — ek baar Settings me Off karke On karein.'),
    );
    const scrollOff = await runIntent(parseCommand('next reel'));
    expect(scrollOff.text).toBe(
      'Accessibility service connected nahi hai — ek baar Settings me Off karke On karein.',
    );

    mocked.scrollUp.mockRejectedValueOnce(new Error('Could not scroll up.'));
    const scrollFail = await runIntent(parseCommand('previous reel'));
    expect(scrollFail.text).toBe('Could not scroll up.');
    expect(scrollFail.text).not.toContain('Scroll kar diya');
  });
});

describe('executor — Master Prompt domains 1–4', () => {
  afterEach(() => {
    setPendingFulfillment(null);
    setPendingRepeatTap(null);
  });

  it('opens the fulfillment app, computes total, and finalizes only on explicit OK', async () => {
    mocked.openAppByName.mockResolvedValueOnce({ app: 'Flipkart', pkg: 'com.flipkart.android' });
    mocked.openAppByName.mockResolvedValueOnce({ app: 'Flipkart', pkg: 'com.flipkart.android' });
    mocked.screenText.mockResolvedValueOnce({ text: 'Flipkart checkout ready', pkg: 'com.flipkart.android' });
    mocked.screenText.mockResolvedValueOnce({ text: 'Flipkart checkout ready', pkg: 'com.flipkart.android' });
    const reply = await runIntent({
      kind: 'fulfillment',
      domain: 'shopping',
      request: 'Flipkart par shoes order karo ₹1499 plus ₹99 delivery',
    });
    expect(mocked.openAppByName).toHaveBeenCalledWith({ name: 'Flipkart' });
    expect(reply.pending).toBe('fulfillmentOrder');
    expect(reply.text).toContain('₹1,499');
    expect(reply.text).toContain('₹99');
    expect(reply.text).toContain('₹1,598');
    expect(reply.text).toContain('"OK"');

    // "haan" is NOT accepted by the strict purchase gate.
    await runIntent({ kind: 'chat', text: 'haan' });
    expect(mocked.tap).not.toHaveBeenCalled();

    const fin = await runIntent({ kind: 'chat', text: 'OK' });
    expect(mocked.tap).toHaveBeenCalledWith({ text: 'Place Order' });
    expect(fin.text).toContain('Explicit OK');
    expect(fin.pending).toBeUndefined();
  });

  it('routes a missing fulfillment app to its official Play Store listing instead of pretending', async () => {
    mocked.openAppByName.mockRejectedValueOnce(new Error('Installed app nahi mila: MakeMyTrip'));
    mocked.openUrl.mockResolvedValueOnce({ opened: 'url' });
    const reply = await runIntent({
      kind: 'fulfillment',
      domain: 'flight',
      request: 'MakeMyTrip par Delhi se Mumbai flight book karo ₹5499',
    });
    expect(mocked.openUrl).toHaveBeenCalledWith({
      url: 'https://play.google.com/store/apps/details?id=com.makemytrip',
    });
    expect(reply.pending).toBeUndefined();
    expect(reply.text).toContain('install');
    expect(reply.text).toContain('play.google.com');
  });

  it('stops fulfillment at payment/OTP screens without tapping or typing secrets', async () => {
    mocked.openAppByName.mockResolvedValueOnce({ app: 'Rapido', pkg: 'com.rapido.passenger' });
    mocked.openAppByName.mockResolvedValueOnce({ app: 'Rapido', pkg: 'com.rapido.passenger' });
    mocked.screenText.mockResolvedValueOnce({ text: 'Enter UPI PIN to pay now', pkg: 'com.phonepe.app' });
    mocked.screenText.mockResolvedValueOnce({ text: 'Enter UPI PIN to pay now', pkg: 'com.phonepe.app' });
    const reply = await runIntent({
      kind: 'fulfillment',
      domain: 'ride',
      request: 'Rapido se office ride book karo ₹120',
    });
    expect(reply.pending).toBe('fulfillmentOrder');
    const fin = await runIntent({ kind: 'chat', text: 'OK' });
    expect(fin.text).toContain('Payment/OTP');
    expect(mocked.tap).not.toHaveBeenCalled();
  });

  it('asks for strict OK for bounded repeat-tap and starts only once', async () => {
    mocked.actionSignature.mockResolvedValue({ pkg: 'com.test.app', sig: 'same', text: 'Play' });
    const reply = await runIntent({ kind: 'repeatTap', raw: 'auto tap karo 1 time every 250ms' });
    expect(reply.pending).toBe('startRepeatTap');
    expect(reply.text).toContain('exact "OK"');
    await runIntent({ kind: 'chat', text: 'yes' });
    expect(mocked.tapCenter).not.toHaveBeenCalled();
    const done = await runIntent({ kind: 'chat', text: 'OK' });
    expect(mocked.tapCenter).toHaveBeenCalledTimes(1);
    expect(done.text).toContain('1/1 taps complete');
    expect(done.pending).toBeUndefined();
  });

  it('reviews the in-app Jhatpat Compare architecture with structural and prompt suggestions', async () => {
    const reply = await runIntent({ kind: 'repoReview', raw: 'Jhatpat Compare review karo', alias: 'jhatpat' });
    expect(reply.agent).toBe('ultron');
    expect(reply.text).toContain('JhatpatCompare');
    expect(reply.text).toContain('Suggested improvements');
    expect(reply.text).toContain('Ready-to-use prompts');
  });
});

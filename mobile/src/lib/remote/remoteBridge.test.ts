import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REMOTE_BRIDGE_STORAGE_KEY,
  applyNewPasscode,
  buildGoogleMapsUrl,
  checkIrreversibleRemoteTask,
  clearRemotePasscode,
  clearRemoteStreamBuffer,
  clearRemoteStreamFlags,
  defaultRemoteBridgeConfig,
  deriveStreamKey,
  fetchBatchReport,
  fetchLatestStreamAudio,
  fetchLatestStreamFrame,
  getActiveRemoteStream,
  handleIncomingRemoteTask,
  hashPasscode,
  listBatchJobs,
  loadRemoteBridgeConfig,
  normalizeAudioDataUrl,
  normalizeImageDataUrl,
  parseRemoteCommandText,
  pollRemoteResults,
  registerDeviceOnRelay,
  sendRemoteCommand,
  sha256Hex,
  signCommandPayload,
  startFleetBatchJob,
  startRemoteCameraSession,
  startRemoteMicSession,
  stopActiveRemoteStreams,
  verifyCommandSignature,
  type RemoteDevice,
} from './remoteBridge';
import { RemoteStreamViewer } from '../../components/RemoteStreamViewer';
import { RemoteBridgeCard } from '../../components/RemoteBridgeCard';
import { PairedTargetController } from '../../components/PairedTargetController';
import { SetupGateModal } from '../../components/SetupGateModal';
import { parseCommand } from '../voice/commands';
import { ChatLineContent } from '../../components/PhoneHud';
import { saveExtendedPrefs } from '../jarvis-prefs';

const memoryStore = new Map<string, string>();
const fakeLocalStorage = {
  getItem: (k: string) => memoryStore.get(k) ?? null,
  setItem: (k: string, v: string) => void memoryStore.set(k, v),
  removeItem: (k: string) => void memoryStore.delete(k),
  clear: () => memoryStore.clear(),
  key: (i: number) => Array.from(memoryStore.keys())[i] ?? null,
  get length() {
    return memoryStore.size;
  },
};

beforeEach(() => {
  memoryStore.clear();
  vi.stubGlobal('localStorage', fakeLocalStorage);
});

describe('remoteBridge crypto & auth', () => {
  it('matches known SHA-256 vectors on ASCII and UTF-8 strings', () => {
    const vectors: Array<[string, string]> = [
      ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
      ['salt123:4321', '39767d13dbf5702af5fd7b151aa18ad5da03d3b2a2905cdf45ac85ed184a24f7'],
      ['नमस्ते:jarvis', '8c9f9c522de4a437647a1a9d0263b9d714860a5e7918d4f08fb5588746f83d15'],
    ];
    for (const [sample, expected] of vectors) {
      expect(sha256Hex(sample)).toBe(expected);
    }
  });

  it('defaults to OFF with empty passcode and no hardcoded code', () => {
    const cfg = loadRemoteBridgeConfig();
    expect(cfg.enabled).toBe(false);
    expect(cfg.allowScreenshot).toBe(false);
    expect(cfg.allowLocation).toBe(false);
    expect(cfg.allowTasks).toBe(false);
    expect(cfg.allowCamera).toBe(false);
    expect(cfg.allowMic).toBe(false);
    expect(cfg.passcodeHash).toBe('');
    expect(cfg.passcodeSalt).toBe('');
  });

  it('hashes passcodes locally without storing plaintext and clears cleanly', () => {
    let cfg = defaultRemoteBridgeConfig();
    cfg = applyNewPasscode(cfg, '9821');
    expect(cfg.passcodeHash).toBe(hashPasscode(cfg.passcodeSalt, '9821'));
    expect(memoryStore.get(REMOTE_BRIDGE_STORAGE_KEY)).not.toContain('9821');

    const cleared = clearRemotePasscode({ ...cfg, enabled: true });
    expect(cleared.enabled).toBe(false);
    expect(cleared.passcodeHash).toBe('');
  });

  it('verifies valid signatures and rejects wrong passcode, expired timestamp, or replay nonce', () => {
    const salt = 'abcd1234abcd1234';
    const localHash = hashPasscode(salt, '7788');
    const target: RemoteDevice = {
      deviceId: 'jarvis-target',
      name: 'Home Phone',
      passcodeSalt: salt,
      capabilities: { screenshot: true, location: true, tasks: true },
    };
    const now = 1_700_000_000_000;
    const valid = signCommandPayload({
      targetDevice: target,
      controllerDeviceId: 'jarvis-ctrl',
      controllerName: 'Main Phone',
      passcode: '7788',
      screenshot: true,
      location: false,
      remoteTask: '',
      timestamp: now,
      nonce: 'nonce-11111111',
      commandId: 'rcmd-1',
    });

    const seen = new Set<string>();
    expect(verifyCommandSignature(valid, localHash, seen, now + 1000).ok).toBe(true);
    expect(verifyCommandSignature(valid, localHash, seen, now + 1000)).toMatchObject({
      ok: false,
      reason: 'Duplicate nonce rejected.',
    });

    const stale = signCommandPayload({
      targetDevice: target,
      controllerDeviceId: 'jarvis-ctrl',
      controllerName: 'Main Phone',
      passcode: '7788',
      screenshot: true,
      location: false,
      remoteTask: '',
      timestamp: now - 6 * 60_000,
      nonce: 'nonce-22222222',
      commandId: 'rcmd-2',
    });
    expect(verifyCommandSignature(stale, localHash, new Set(), now)).toMatchObject({
      ok: false,
      reason: 'Command timestamp expired.',
    });

    const wrong = signCommandPayload({
      targetDevice: target,
      controllerDeviceId: 'jarvis-ctrl',
      controllerName: 'Main Phone',
      passcode: '0000',
      screenshot: true,
      location: false,
      remoteTask: '',
      timestamp: now,
      nonce: 'nonce-33333333',
      commandId: 'rcmd-3',
    });
    expect(verifyCommandSignature(wrong, localHash, new Set(), now)).toMatchObject({
      ok: false,
      reason: 'Passcode signature mismatch.',
    });
  });
});

describe('remote command parsing', () => {
  it('parses location + screenshot command without leaving spurious task text', () => {
    const intent = parseCommand('password 1432 tum kaha ho screenshot send karo');
    expect(intent).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      location: true,
      screenshot: true,
      remoteTask: '',
    });
  });

  it('parses WhatsApp remote task command via parseCommand', () => {
    const intent = parseCommand('password 1432 whatsapp chat message rahul hello');
    expect(intent).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      remoteTask: 'whatsapp chat message rahul hello',
    });
  });

  it('parses targeted device prefix and Hindi passcode commands', () => {
    expect(parseRemoteCommandText('pin 9876 device kitchen: open youtube')).toMatchObject({
      passcode: '9876',
      targetDevice: 'kitchen',
      remoteTask: 'open youtube',
      screenshot: false,
      location: false,
    });
    expect(parseRemoteCommandText('पासवर्ड 4321 तुम कहाँ हो स्क्रीनशॉट भेजो')).toMatchObject({
      passcode: '4321',
      location: true,
      screenshot: true,
      remoteTask: '',
    });
  });

  it('parses embedded mid-sentence passcode commands without matching ordinary wifi password text', () => {
    expect(parseCommand('bhai hacker password 1432 tum kaha ho screenshot send karo')).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      location: true,
      screenshot: true,
      remoteTask: '',
    });
    expect(parseCommand('jarvis ko bolo password 1432 whatsapp chat message amit hi')).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      remoteTask: 'whatsapp chat message amit hi',
    });
    expect(parseRemoteCommandText('mera wifi password 12345678 bhool gaya')).toBeNull();
  });

  it('does not collide with UPI/SIM PIN phrases', () => {
    expect(parseRemoteCommandText('upi pin 1234 reset karo')).toBeNull();
    expect(parseRemoteCommandText('sim pin 4321 change')).toBeNull();
  });
});

describe('relay HTTP payloads', () => {
  it('never sends passcodeHash or plaintext passcode during registration', async () => {
    const cfg = applyNewPasscode(
      { ...defaultRemoteBridgeConfig(), deviceId: 'jarvis-a', deviceName: 'Phone A', allowScreenshot: true },
      '8426',
    );
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        device: {
          deviceId: cfg.deviceId,
          name: cfg.deviceName,
          passcodeSalt: cfg.passcodeSalt,
          capabilities: { screenshot: true, location: false, tasks: false },
        },
      }),
    });
    await registerDeviceOnRelay(cfg, mockFetch as unknown as typeof fetch);
    const [, init] = mockFetch.mock.calls[0];
    const body = String(init.body);
    expect(body).not.toContain('8426');
    expect(body).not.toContain(cfg.passcodeHash);
    expect(JSON.parse(body).passcodeSalt).toBe(cfg.passcodeSalt);
  });

  it('sends signed command and polls completed results', async () => {
    const target: RemoteDevice = {
      deviceId: 'jarvis-b',
      name: 'Desk Phone',
      passcodeSalt: 'salt9999salt9999',
      capabilities: { screenshot: true, location: true, tasks: false },
    };
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ devices: [target] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, commandId: 'rcmd-x' }) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          results: [
            {
              commandId: 'rcmd-x',
              targetDeviceId: 'jarvis-b',
              result: {
                ok: true,
                statusText: 'Screenshot captured.',
                imageBase64: 'YWJj',
                completedAt: 12345,
              },
            },
          ],
        }),
      });

    const cfg = { ...defaultRemoteBridgeConfig(), deviceId: 'jarvis-a', deviceName: 'My Phone' };
    const sent = await sendRemoteCommand(
      { passcode: '5544', screenshot: true, location: false, remoteTask: '', raw: 'password 5544 screenshot' },
      cfg,
      mockFetch as unknown as typeof fetch,
    );
    expect(sent.targetDevice.deviceId).toBe('jarvis-b');
    expect(sent.payload.authSignature).toHaveLength(64);
    expect(JSON.stringify(sent.payload)).not.toContain('5544');

    const results = await pollRemoteResults(cfg, 0, mockFetch as unknown as typeof fetch);
    expect(results).toHaveLength(1);
    expect(normalizeImageDataUrl(results[0].result.imageBase64)).toBe('data:image/jpeg;base64,YWJj');
  });

  it('auto-selects the most recently active paired device other than self when no default target is set', async () => {
    const self: RemoteDevice = {
      deviceId: 'jarvis-self',
      name: 'This Phone',
      passcodeSalt: 'saltself',
      capabilities: { screenshot: true, location: true, tasks: true },
      lastSeen: 999999,
    };
    const older: RemoteDevice = {
      deviceId: 'jarvis-old',
      name: 'Older Phone',
      passcodeSalt: 'saltold',
      capabilities: { screenshot: true, location: true, tasks: true },
      lastSeen: 1000,
    };
    const newest: RemoteDevice = {
      deviceId: 'jarvis-new',
      name: 'Newest Phone',
      passcodeSalt: 'saltnew',
      capabilities: { screenshot: true, location: true, tasks: true },
      lastSeen: 5000,
    };
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ devices: [self, older, newest] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, commandId: 'rcmd-auto' }) });

    const cfg = { ...defaultRemoteBridgeConfig(), deviceId: 'jarvis-self', defaultTargetDeviceId: '' };
    const sent = await sendRemoteCommand(
      { passcode: '7744', screenshot: true, location: false, remoteTask: '', raw: 'password 7744 screenshot' },
      cfg,
      mockFetch as unknown as typeof fetch,
    );
    expect(sent.targetDevice.deviceId).toBe('jarvis-new');
  });
});

describe('target safety guard & chat rendering', () => {
  it('blocks irreversible outbound actions on target devices and respects allowTasks', async () => {
    expect(checkIrreversibleRemoteTask('whatsapp chat message rahul hello')).toMatch(/confirmation/i);
    expect(checkIrreversibleRemoteTask('pay 500 upi')).toMatch(/confirmation/i);
    expect(checkIrreversibleRemoteTask('delete all notes')).toMatch(/confirmation/i);
    expect(checkIrreversibleRemoteTask('open youtube')).toBeNull();

    const submit = vi.fn().mockResolvedValue({ ok: true });
    const runTask = vi.fn().mockResolvedValue({ ok: true, statusText: 'YouTube opened.' });

    const offOut = await handleIncomingRemoteTask(
      { commandId: 'c1', remoteTask: 'open youtube', controllerName: 'Main' },
      {
        config: { ...defaultRemoteBridgeConfig(), allowTasks: false },
        runTask,
        submitResult: submit,
      },
    );
    expect(offOut.ok).toBe(false);
    expect(runTask).not.toHaveBeenCalled();

    const blockedOut = await handleIncomingRemoteTask(
      { commandId: 'c2', remoteTask: 'whatsapp chat message rahul hi', controllerName: 'Main' },
      {
        config: { ...defaultRemoteBridgeConfig(), allowTasks: true },
        runTask,
        submitResult: submit,
      },
    );
    expect(blockedOut.ok).toBe(false);
    expect(blockedOut.statusText).toContain('Sentinel Gate');
    expect(runTask).not.toHaveBeenCalled();

    // Even when local unrestrictedMode is ON, incoming remote commands stay gated.
    saveExtendedPrefs({ unrestrictedMode: true });
    const stillBlocked = await handleIncomingRemoteTask(
      { commandId: 'c2b', remoteTask: 'pay 500 upi', controllerName: 'Main' },
      {
        config: { ...defaultRemoteBridgeConfig(), allowTasks: true },
        runTask,
        submitResult: submit,
      },
    );
    expect(stillBlocked.ok).toBe(false);
    expect(stillBlocked.statusText).toContain('Sentinel Gate');
    expect(runTask).not.toHaveBeenCalled();
    saveExtendedPrefs({ unrestrictedMode: false });

    const okOut = await handleIncomingRemoteTask(
      { commandId: 'c3', remoteTask: 'open youtube', controllerName: 'Main' },
      {
        config: { ...defaultRemoteBridgeConfig(), allowTasks: true, allowScreenshot: true },
        runTask,
        captureScreenshot: async () => 'data:image/jpeg;base64,SHOT',
        submitResult: submit,
      },
    );
    expect(okOut.ok).toBe(true);
    expect(okOut.imageBase64).toBe('data:image/jpeg;base64,SHOT');
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ commandId: 'c3', ok: true }));
  });

  it('renders inline screenshot preview and clickable Google Maps link in ChatLineContent', () => {
    const html = renderToStaticMarkup(
      createElement(ChatLineContent, {
        line: {
          role: 'ultron',
          text: 'Location and screenshot captured.',
          remoteFrom: 'Home Phone',
          location: { latitude: 28.6139, longitude: 77.209, accuracy: 18 },
          imageUrl: 'data:image/jpeg;base64,FAKEIMG',
        },
      }),
    );
    expect(html).toContain('From: Home Phone');
    expect(html).toContain(buildGoogleMapsUrl(28.6139, 77.209));
    expect(html).toContain('Open in Google Maps');
    expect(html).toContain('data:image/jpeg;base64,FAKEIMG');
    expect(html).toContain('Tap to zoom');
  });
});

describe('live camera & audio intercom', () => {
  beforeEach(() => {
    clearRemoteStreamFlags({ camera: true, mic: true });
  });

  it('parses cam_on, front cam_on, cam_off, mic_on, mic_off commands cleanly', () => {
    expect(parseCommand('password 1432 camera on')).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      cameraAction: 'back',
      screenshot: false,
      location: false,
      remoteTask: '',
    });
    expect(parseCommand('password 1432 front camera on')).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      cameraAction: 'front',
      screenshot: false,
      location: false,
      remoteTask: '',
    });
    expect(parseCommand('password 1432 camera off')).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      cameraAction: 'off',
      screenshot: false,
      location: false,
      remoteTask: '',
    });
    expect(parseCommand('password 1432 mic on')).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      micAction: 'on',
      screenshot: false,
      location: false,
      remoteTask: '',
    });
    expect(parseCommand('password 1432 mic off')).toMatchObject({
      kind: 'remoteCommand',
      passcode: '1432',
      micAction: 'off',
      screenshot: false,
      location: false,
      remoteTask: '',
    });
    expect(parseRemoteCommandText('password 1432 front camera on mic on')).toMatchObject({
      passcode: '1432',
      cameraAction: 'front',
      micAction: 'on',
      remoteTask: '',
    });
    expect(parseRemoteCommandText('पासवर्ड 4321 फ्रंट कैमरा चालू')).toMatchObject({
      passcode: '4321',
      cameraAction: 'front',
      remoteTask: '',
    });
    expect(parseRemoteCommandText('पासवर्ड 4321 कैमरा बंद')).toMatchObject({
      passcode: '4321',
      cameraAction: 'off',
      remoteTask: '',
    });
    expect(parseRemoteCommandText('पासवर्ड 4321 माइक चालू')).toMatchObject({
      passcode: '4321',
      micAction: 'on',
      remoteTask: '',
    });
    expect(parseRemoteCommandText('पासवर्ड 4321 माइक बंद')).toMatchObject({
      passcode: '4321',
      micAction: 'off',
      remoteTask: '',
    });
  });

  it('derives streamKeyHash on active stream commands and omits it on stop commands', () => {
    const target: RemoteDevice = {
      deviceId: 'jarvis-cam',
      name: 'Hallway Phone',
      passcodeSalt: 'camsalt12345678',
      capabilities: { screenshot: false, location: false, tasks: false, camera: true, mic: true },
    };
    const camOn = signCommandPayload({
      targetDevice: target,
      controllerDeviceId: 'jarvis-ctrl',
      controllerName: 'Main Phone',
      passcode: '2580',
      screenshot: false,
      location: false,
      cameraAction: 'front',
      remoteTask: '',
      commandId: 'rcmd-cam-1',
      timestamp: 1_700_000_000_000,
      nonce: 'nonce-cam-1111',
    });
    const expectedKey = deriveStreamKey(hashPasscode(target.passcodeSalt, '2580'), 'rcmd-cam-1');
    expect(camOn.streamKeyHash).toBe(sha256Hex(expectedKey));
    expect(JSON.stringify(camOn)).not.toContain('2580');
    expect(JSON.stringify(camOn)).not.toContain(expectedKey);

    const camOff = signCommandPayload({
      targetDevice: target,
      controllerDeviceId: 'jarvis-ctrl',
      controllerName: 'Main Phone',
      passcode: '2580',
      screenshot: false,
      location: false,
      cameraAction: 'off',
      remoteTask: '',
      commandId: 'rcmd-cam-2',
      timestamp: 1_700_000_000_000,
      nonce: 'nonce-cam-2222',
    });
    expect(camOff.streamKeyHash).toBeUndefined();
  });

  it('registers camera/mic capabilities and authenticates frame/audio/delete relay helpers', async () => {
    const cfg = applyNewPasscode(
      {
        ...defaultRemoteBridgeConfig(),
        deviceId: 'jarvis-owner',
        deviceName: 'Owner Phone',
        relayUrl: 'https://relay.example.test',
        allowCamera: true,
        allowMic: true,
      },
      '3690',
    );
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          device: {
            deviceId: cfg.deviceId,
            name: cfg.deviceName,
            passcodeSalt: cfg.passcodeSalt,
            capabilities: { screenshot: false, location: false, tasks: false, camera: true, mic: true },
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          deviceId: 'jarvis-target',
          active: true,
          frame: { deviceId: 'jarvis-target', commandId: 'rcmd-1', lens: 'front', jpegBase64: 'SlBFRw==', timestamp: 5000, seq: 3 },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          deviceId: 'jarvis-target',
          active: true,
          segment: { deviceId: 'jarvis-target', commandId: 'rcmd-2', audioBase64: 'V0FW', mimeType: 'audio/wav', durationMs: 3000, timestamp: 6000, seq: 4 },
          segments: [{ deviceId: 'jarvis-target', commandId: 'rcmd-2', audioBase64: 'V0FW', mimeType: 'audio/wav', durationMs: 3000, timestamp: 6000, seq: 4 }],
          latestSeq: 4,
        }),
      })
      .mockResolvedValueOnce({ ok: true });

    await registerDeviceOnRelay(cfg, mockFetch as unknown as typeof fetch);
    expect(JSON.parse(String(mockFetch.mock.calls[0][1].body)).capabilities).toMatchObject({
      camera: true,
      mic: true,
    });

    const frameRes = await fetchLatestStreamFrame(
      cfg.relayUrl,
      'jarvis-target',
      { commandId: 'rcmd-1', streamKey: 'key-cam' },
      mockFetch as unknown as typeof fetch,
    );
    expect(mockFetch.mock.calls[1][0]).toBe('https://relay.example.test/relay/stream/frame/jarvis-target');
    expect(mockFetch.mock.calls[1][1].headers).toEqual({ 'X-Command-Id': 'rcmd-1', 'X-Stream-Key': 'key-cam' });
    expect(frameRes.active).toBe(true);
    expect(frameRes.frame?.lens).toBe('front');

    const audioRes = await fetchLatestStreamAudio(
      cfg.relayUrl,
      'jarvis-target',
      { commandId: 'rcmd-2', streamKey: 'key-mic', sinceSeq: 2 },
      mockFetch as unknown as typeof fetch,
    );
    expect(mockFetch.mock.calls[2][0]).toBe('https://relay.example.test/relay/stream/audio/jarvis-target?sinceSeq=2');
    expect(mockFetch.mock.calls[2][1].headers).toEqual({ 'X-Command-Id': 'rcmd-2', 'X-Stream-Key': 'key-mic' });
    expect(audioRes.segments).toHaveLength(1);
    expect(normalizeAudioDataUrl(audioRes.segment?.audioBase64, audioRes.segment?.mimeType)).toBe('data:audio/wav;base64,V0FW');

    const cleared = await clearRemoteStreamBuffer(
      cfg.relayUrl,
      'frame',
      'jarvis-target',
      { commandId: 'rcmd-1', streamKey: 'key-cam' },
      mockFetch as unknown as typeof fetch,
    );
    expect(cleared).toBe(true);
    expect(mockFetch.mock.calls[3][1].method).toBe('DELETE');
  });

  it('sends signed stop command and clears relay buffers when stopping active stream session', async () => {
    const target: RemoteDevice = {
      deviceId: 'jarvis-room',
      name: 'Room Phone',
      passcodeSalt: 'roomsalt99999999',
      capabilities: { screenshot: false, location: false, tasks: false, camera: true, mic: true },
    };
    const sendFetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ devices: [target] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, commandId: 'rcmd-live-1' }) });

    const cfg = { ...defaultRemoteBridgeConfig(), deviceId: 'jarvis-ctrl', relayUrl: 'https://relay.example.test' };
    const sent = await sendRemoteCommand(
      { passcode: '4455', screenshot: false, location: false, cameraAction: 'front', remoteTask: '', raw: 'password 4455 front camera on' },
      cfg,
      sendFetch as unknown as typeof fetch,
    );
    expect(sent.streamKey).toHaveLength(64);
    expect(sent.payload.cameraAction).toBe('front');
    expect(sent.payload.streamKeyHash).toBe(sha256Hex(sent.streamKey!));

    startRemoteCameraSession({
      relayUrl: cfg.relayUrl,
      targetDevice: target,
      passcode: '4455',
      commandId: sent.commandId,
      streamKey: sent.streamKey!,
      lens: 'front',
    });
    startRemoteMicSession({
      relayUrl: cfg.relayUrl,
      targetDevice: target,
      passcode: '4455',
      commandId: 'rcmd-mic-1',
      streamKey: 'mic-stream-key',
    });
    expect(getActiveRemoteStream()?.cameraActive).toBe(true);
    expect(getActiveRemoteStream()?.micActive).toBe(true);

    const stopFetch = vi.fn().mockResolvedValue({ ok: true });
    await stopActiveRemoteStreams({ camera: true, mic: true }, cfg, stopFetch as unknown as typeof fetch);
    expect(getActiveRemoteStream()).toBeNull();
    expect(stopFetch).toHaveBeenCalledTimes(3);
    expect(stopFetch.mock.calls[0][1].method).toBe('DELETE');
    expect(stopFetch.mock.calls[1][1].method).toBe('DELETE');
    const cmdBody = JSON.parse(String(stopFetch.mock.calls[2][1].body));
    expect(cmdBody.cameraAction).toBe('off');
    expect(cmdBody.micAction).toBe('off');
    expect(String(stopFetch.mock.calls[2][1].body)).not.toContain('4455');
  });

  it('renders nothing in RemoteStreamViewer when no stream is active', () => {
    clearRemoteStreamFlags({ camera: true, mic: true });
    expect(renderToStaticMarkup(createElement(RemoteStreamViewer))).toBe('');
  });

  it('renders transparent single-tap master control in RemoteBridgeCard with granular checkboxes inside details', () => {
    const offHtml = renderToStaticMarkup(createElement(RemoteBridgeCard));
    expect(offHtml).toContain('Remote Paired Devices');
    expect(offHtml).toContain('Enable All &amp; Register');
    expect(offHtml).toContain('Enables Remote Bridge, Screenshot, GPS, Tasks, Live Camera &amp; Audio Intercom');
    const detailsStart = offHtml.indexOf('<details');
    expect(detailsStart).toBeGreaterThan(-1);
    const detailsHtml = offHtml.slice(detailsStart);
    expect(detailsHtml).toContain('Enable Remote Bridge');
    expect(detailsHtml).toContain('Allow Live Camera');
    expect(detailsHtml).toContain('Allow Audio Intercom');
    expect(detailsHtml).toContain('Save Custom Settings');

    const activeCfg = applyNewPasscode(
      {
        ...defaultRemoteBridgeConfig(),
        enabled: true,
        allowScreenshot: true,
        allowLocation: true,
        allowTasks: true,
        allowCamera: true,
        allowMic: true,
      },
      '5566',
    );
    memoryStore.set(REMOTE_BRIDGE_STORAGE_KEY, JSON.stringify(activeCfg));
    const onHtml = renderToStaticMarkup(createElement(RemoteBridgeCard));
    expect(onHtml).toContain('Disable Remote Bridge');
    expect(onHtml).toContain('Active: Screenshot · GPS · Tasks · Live Camera · Audio Intercom');
    expect(onHtml).toContain('Open Controller');
    expect(onHtml).toContain('Recent Activity (0)');
    expect(onHtml).toContain('grouped alert notification');
  });

  it('renders PairedTargetController with active target selector, in-memory PIN input, and quick actions', () => {
    memoryStore.set(
      REMOTE_BRIDGE_STORAGE_KEY,
      JSON.stringify({
        ...defaultRemoteBridgeConfig(),
        deviceId: 'jarvis-self',
        defaultTargetDeviceId: 'jarvis-redmi',
      }),
    );
    const html = renderToStaticMarkup(
      createElement(PairedTargetController, {
        initialDevices: [
          {
            deviceId: 'jarvis-self',
            name: 'This Phone',
            passcodeSalt: 'salt0',
            capabilities: { screenshot: true, location: true, tasks: true, camera: true, mic: true },
            lastSeen: Date.now(),
          },
          {
            deviceId: 'jarvis-redmi',
            name: 'Redmi Note 13',
            passcodeSalt: 'salt1',
            capabilities: { screenshot: true, location: true, tasks: true, camera: true, mic: true },
            lastSeen: Date.now(),
          },
          {
            deviceId: 'jarvis-vivo',
            name: 'Vivo V29',
            passcodeSalt: 'salt2',
            capabilities: { screenshot: true, location: true, tasks: true, camera: true, mic: true },
            lastSeen: Date.now() - 5 * 60_000,
          },
        ],
      }),
    );
    expect(html).toContain('Fleet Bot &amp; Controller Panel');
    expect(html).toContain('Redmi Note 13');
    expect(html).toContain('Active Target');
    expect(html).toContain('Vivo V29');
    expect(html).toContain('Select Target');
    expect(html).toContain('Screenshot');
    expect(html).toContain('Live Camera');
    expect(html).toContain('Audio Intercom');
    expect(html).toContain('GPS');
    expect(html).toContain('Run Batch on All');
    expect(html).toContain('Schedule 03:00 IST');
    expect(html).toContain('in-memory only');
    expect(html).not.toContain('1432');
  });
});

describe('fleet batch jobs & controller report', () => {
  it('signs per-device commands with batchJobId and never sends plaintext passcodes', async () => {
    const devA: RemoteDevice = {
      deviceId: 'jarvis-a',
      name: 'Redmi A',
      passcodeSalt: 'salta',
      capabilities: { screenshot: true, location: true, tasks: true },
    };
    const devB: RemoteDevice = {
      deviceId: 'jarvis-b',
      name: 'Vivo B',
      passcodeSalt: 'saltb',
      capabilities: { screenshot: true, location: true, tasks: true },
    };
    const cfg = { ...defaultRemoteBridgeConfig(), deviceId: 'jarvis-ctrl', deviceName: 'Controller' };
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          jobId: 'batch-123',
          action: 'screenshot',
          status: 'running',
          commandIds: ['c1', 'c2'],
          total: 2,
          completed: 0,
          pending: 2,
          failed: 0,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          jobId: 'batch-123',
          action: 'screenshot',
          status: 'completed',
          total: 2,
          completed: 2,
          pending: 0,
          failed: 0,
          devices: [
            { deviceId: 'jarvis-a', deviceName: 'Redmi A', status: 'completed', ok: true, statusText: 'Captured', imageBase64: 'AAA', completedAt: 10 },
            { deviceId: 'jarvis-b', deviceName: 'Vivo B', status: 'completed', ok: true, statusText: 'Captured', imageBase64: 'BBB', completedAt: 11 },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          jobs: [{ jobId: 'batch-123', action: 'screenshot', status: 'completed', total: 2, completed: 2, pending: 0, failed: 0 }],
        }),
      });

    const started = await startFleetBatchJob(
      { action: 'screenshot', passcode: '9988', targetIds: 'all', devices: [devA, devB], jobId: 'batch-123' },
      cfg,
      mockFetch as unknown as typeof fetch,
    );
    expect(started.total).toBe(2);
    const bodyRaw = String(mockFetch.mock.calls[0][1].body);
    expect(bodyRaw).not.toContain('9988');
    const parsed = JSON.parse(bodyRaw) as { signedCommands: Array<{ batchJobId: string; targetDeviceId: string; screenshot: boolean }> };
    expect(parsed.signedCommands).toHaveLength(2);
    expect(parsed.signedCommands.every((c) => c.batchJobId === 'batch-123' && c.screenshot)).toBe(true);

    const report = await fetchBatchReport(cfg.relayUrl, 'batch-123', mockFetch as unknown as typeof fetch);
    expect(report.completed).toBe(2);
    expect(report.devices).toHaveLength(2);

    const jobs = await listBatchJobs(cfg.relayUrl, mockFetch as unknown as typeof fetch);
    expect(jobs[0].jobId).toBe('batch-123');
  });

  it('schedules daily 03:00 IST batch jobs with empty signedCommands and renders Batch Report grid', async () => {
    const devA: RemoteDevice = {
      deviceId: 'jarvis-a',
      name: 'Redmi A',
      passcodeSalt: 'salta',
      capabilities: { screenshot: true, location: true, tasks: true },
      lastSeen: Date.now(),
    };
    const cfg = { ...defaultRemoteBridgeConfig(), deviceId: 'jarvis-ctrl', deviceName: 'Controller' };
    const mockFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        jobId: 'batch-0300',
        action: 'screenshot',
        status: 'scheduled',
        scheduledAt: 'daily:03:00',
        commandIds: [],
        total: 1,
        completed: 0,
        pending: 1,
        failed: 0,
      }),
    });

    const scheduled = await startFleetBatchJob(
      { action: 'screenshot', targetIds: 'all', scheduledAt: 'daily:03:00', devices: [devA], jobId: 'batch-0300' },
      cfg,
      mockFetch as unknown as typeof fetch,
    );
    expect(scheduled.status).toBe('scheduled');
    const bodyParsed = JSON.parse(String(mockFetch.mock.calls[0][1].body)) as {
      scheduledAt: string;
      signedCommands: unknown[];
    };
    expect(bodyParsed.scheduledAt).toBe('daily:03:00');
    expect(bodyParsed.signedCommands).toEqual([]);

    const html = renderToStaticMarkup(
      createElement(PairedTargetController, {
        initialDevices: [devA],
        initialBatchReport: {
          ok: true,
          jobId: 'batch-0300',
          action: 'screenshot',
          status: 'completed',
          total: 1,
          completed: 1,
          pending: 0,
          failed: 0,
          devices: [
            {
              deviceId: 'jarvis-a',
              deviceName: 'Redmi A',
              status: 'completed',
              ok: true,
              statusText: 'Screenshot captured.',
              location: { latitude: 28.6, longitude: 77.2 },
              imageBase64: 'FAKE',
              completedAt: Date.now(),
            },
          ],
        },
      }),
    );
    expect(html).toContain('Batch Report · batch-0300');
    expect(html).toContain('Total 1 · Done 1 · Pending 0 · Failed 0');
    expect(html).toContain('Screenshot captured.');
    expect(html).toContain('Maps Link');
  });

  it('defaults restartOnBoot to false, renders telemetry badges, and renders skippable SetupGateModal', () => {
    const def = defaultRemoteBridgeConfig();
    expect(def.restartOnBoot).toBe(false);
    expect(def.enabled).toBe(false);
    expect(def.allowCamera).toBe(false);
    expect(def.allowMic).toBe(false);

    const cardHtml = renderToStaticMarkup(createElement(RemoteBridgeCard));
    expect(cardHtml).toContain('Remote Paired Devices');
    expect(cardHtml).toContain('Restart after reboot');

    const ctrlHtml = renderToStaticMarkup(
      createElement(PairedTargetController, {
        initialDevices: [
          {
            deviceId: 'jarvis-t1',
            name: 'Redmi Note 13',
            passcodeSalt: 'salt1',
            capabilities: { screenshot: true, location: true, tasks: true, camera: true, mic: true },
            lastSeen: Date.now(),
            batteryPct: 84,
            charging: true,
            networkType: 'wifi',
          },
          {
            deviceId: 'jarvis-t2',
            name: 'Vivo V29',
            passcodeSalt: 'salt2',
            capabilities: { screenshot: true, location: true, tasks: true, camera: true, mic: true },
            lastSeen: Date.now() - 10_000,
            batteryPct: 42,
            charging: false,
            networkType: 'mobile',
          },
        ],
      }),
    );
    expect(ctrlHtml).toContain('84%⚡');
    expect(ctrlHtml).toContain('Wi-Fi');
    expect(ctrlHtml).toContain('42%');
    expect(ctrlHtml).toContain('Mobile');

    const gateHtml = renderToStaticMarkup(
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
    expect(gateHtml).toContain('Optional Permission Setup');
    expect(gateHtml).toContain('Skip / Later');
    expect(gateHtml).toContain('Android 13+ Restricted Settings');
    expect(gateHtml).toContain('Open App Info');
    expect(gateHtml).toContain('Allow AutoStart (optional)');
    expect(gateHtml).toContain('Remote Paired Devices');

    const doneGateHtml = renderToStaticMarkup(
      createElement(SetupGateModal, {
        forceOpen: true,
        initialStatus: {
          checked: true,
          accessibility: true,
          overlay: true,
          batteryUnrestricted: true,
          sdkInt: 34,
        },
      }),
    );
    expect(doneGateHtml).toBe('');
  });
});

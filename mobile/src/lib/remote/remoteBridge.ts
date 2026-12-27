/**
 * Paired-Device Remote Command Bridge client (opt-in, passcode-authenticated).
 *
 * Security & consent rules:
 *  - Disabled by default (`enabled: false`) with NO hardcoded default passcode.
 *  - Target passcode is hashed locally as `SHA-256(salt + ":" + passcode)` and
 *    only `passcodeSalt` + capability flags are sent to the relay server.
 *  - Every outgoing command is signed with `SHA-256(proofHash + ":" + commandId +
 *    ":" + timestamp + ":" + nonce)` and validated against a 5-minute clock
 *    window and unseen nonce set.
 *  - Irreversible outbound tasks (sending WhatsApp/SMS/DM, calls, payments,
 *    deletes, uninstalls, APK installs) are never auto-executed silently on a
 *    target device; they return a message requiring local confirmation.
 */
import { Capacitor } from '@capacitor/core';
import {
  RemoteBridge,
  type RemoteCommandReceivedEvent,
  type RemoteLocation,
} from '../../plugins/remoteBridge';
import { DEFAULT_VELVET_BACKEND_URL } from '../voice/velvetVoice';

export const DEFAULT_REMOTE_RELAY_URL = DEFAULT_VELVET_BACKEND_URL;
export const REMOTE_BRIDGE_STORAGE_KEY = 'ultron.remote.bridge.v1';
export const REMOTE_BRIDGE_EVENT = 'ultron:remote-bridge-updated';
export const REMOTE_COMMAND_SENT_EVENT = 'ultron:remote-command-sent';
export const REMOTE_STREAM_EVENT = 'ultron:remote-stream-updated';
export const REMOTE_MAX_CLOCK_SKEW_MS = 5 * 60_000;
const MAX_SEEN_NONCES = 200;

export type RemoteCameraAction = '' | 'front' | 'back' | 'off';
export type RemoteMicAction = '' | 'on' | 'off';

export type RemoteCapabilities = {
  screenshot: boolean;
  location: boolean;
  tasks: boolean;
  camera?: boolean;
  mic?: boolean;
};

export type RemoteDevice = {
  deviceId: string;
  name: string;
  passcodeSalt: string;
  capabilities: RemoteCapabilities;
  lastSeen?: number;
  batteryPct?: number | null;
  charging?: boolean;
  networkType?: string;
  telemetryUpdatedAt?: number;
};

export type RemoteBridgeConfig = {
  deviceId: string;
  deviceName: string;
  relayUrl: string;
  passcodeSalt: string;
  passcodeHash: string;
  enabled: boolean;
  allowScreenshot: boolean;
  allowLocation: boolean;
  allowTasks: boolean;
  allowCamera: boolean;
  allowMic: boolean;
  restartOnBoot: boolean;
  defaultTargetDeviceId: string;
  lastResultAt: number;
};

export type ParsedRemoteCommand = {
  passcode: string;
  screenshot: boolean;
  location: boolean;
  cameraAction?: RemoteCameraAction;
  micAction?: RemoteMicAction;
  remoteTask: string;
  targetDevice?: string;
  raw: string;
};

export type SignedRemoteCommand = {
  commandId: string;
  targetDeviceId: string;
  controllerDeviceId: string;
  controllerName: string;
  authSignature: string;
  timestamp: number;
  nonce: string;
  screenshot: boolean;
  location: boolean;
  cameraAction?: RemoteCameraAction;
  micAction?: RemoteMicAction;
  streamKeyHash?: string;
  remoteTask: string;
  batchJobId?: string;
};

export type BatchAction =
  | 'screenshot'
  | 'location'
  | 'task'
  | 'camera_on'
  | 'camera_off'
  | 'mic_on'
  | 'mic_off';

export type BatchDeviceReport = {
  deviceId: string;
  deviceName: string;
  commandId?: string | null;
  status: 'pending' | 'completed' | 'failed' | 'awaiting_auth';
  ok: boolean;
  statusText: string;
  location?: RemoteLocation | null;
  imageBase64?: string | null;
  completedAt: number;
};

export type BatchJobStartResponse = {
  ok: boolean;
  jobId: string;
  action: BatchAction | string;
  status: string;
  scheduledAt?: string | null;
  nextRunAtMs?: number | null;
  commandIds: string[];
  total: number;
  completed: number;
  pending: number;
  failed: number;
};

export type BatchJobReport = {
  ok: boolean;
  jobId: string;
  action: string;
  status: string;
  scheduledAt?: string | null;
  timezone?: string;
  recurringDaily?: boolean;
  nextRunAtMs?: number | null;
  lastTriggeredAt?: number | null;
  createdAt?: number;
  updatedAt?: number;
  total: number;
  completed: number;
  pending: number;
  failed: number;
  devices: BatchDeviceReport[];
};

export type BatchJobSummary = {
  jobId: string;
  action: string;
  status: string;
  scheduledAt?: string | null;
  recurringDaily?: boolean;
  nextRunAtMs?: number | null;
  createdAt?: number;
  total: number;
  completed: number;
  pending: number;
  failed: number;
};

export type RemoteStreamFrame = {
  deviceId: string;
  commandId: string;
  lens: string;
  jpegBase64: string;
  timestamp: number;
  receivedAt?: number;
  seq: number;
};

export type RemoteStreamFrameResponse = {
  ok: boolean;
  deviceId: string;
  active: boolean;
  frame: RemoteStreamFrame | null;
};

export type RemoteStreamAudioSegment = {
  deviceId: string;
  commandId: string;
  audioBase64: string;
  mimeType: string;
  durationMs: number;
  timestamp: number;
  receivedAt?: number;
  seq: number;
};

export type RemoteStreamAudioResponse = {
  ok: boolean;
  deviceId: string;
  active: boolean;
  segment: RemoteStreamAudioSegment | null;
  segments: RemoteStreamAudioSegment[];
  latestSeq: number;
};

export type ActiveRemoteStreamSession = {
  relayUrl: string;
  targetDeviceId: string;
  targetName: string;
  targetSalt: string;
  /** Kept strictly in memory for sending signed stop commands; never persisted. */
  passcode: string;
  cameraActive: boolean;
  cameraLens: 'front' | 'back';
  cameraCommandId: string;
  cameraStreamKey: string;
  micActive: boolean;
  micCommandId: string;
  micStreamKey: string;
};

export type RemoteCommandResult = {
  ok: boolean;
  statusText: string;
  location?: RemoteLocation | null;
  imageBase64?: string | null;
  executedBy?: string | null;
  completedAt: number;
};

export type RemoteCompletedEntry = SignedRemoteCommand & {
  status: string;
  result: RemoteCommandResult;
};

// ---------------------------------------------------------------- pure SHA-256

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const rotr = (n: number, bits: number): number => (n >>> bits) | (n << (32 - bits));

/** Synchronous UTF-8 SHA-256 returning lowercase 64-char hex (matches Java MessageDigest). */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function randomHex(byteCount = 8): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteCount; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hashPasscode(salt: string, passcode: string): string {
  return sha256Hex(`${salt.trim()}:${passcode.trim()}`);
}

export function deriveStreamKey(passcodeHash: string, commandId: string): string {
  return sha256Hex(`${passcodeHash.trim().toLowerCase()}:stream:${commandId.trim()}`);
}

// ------------------------------------------------------------------ config

function newDeviceId(): string {
  return `jarvis-${randomHex(6)}`;
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function defaultRemoteBridgeConfig(): RemoteBridgeConfig {
  return {
    deviceId: newDeviceId(),
    deviceName: 'Jarvis Phone',
    relayUrl: DEFAULT_REMOTE_RELAY_URL,
    passcodeSalt: '',
    passcodeHash: '',
    enabled: false,
    allowScreenshot: false,
    allowLocation: false,
    allowTasks: false,
    allowCamera: false,
    allowMic: false,
    restartOnBoot: false,
    defaultTargetDeviceId: '',
    lastResultAt: 0,
  };
}

export function loadRemoteBridgeConfig(): RemoteBridgeConfig {
  const base = defaultRemoteBridgeConfig();
  const st = getStorage();
  if (!st) return base;
  try {
    const raw = st.getItem(REMOTE_BRIDGE_STORAGE_KEY);
    if (!raw) {
      st.setItem(REMOTE_BRIDGE_STORAGE_KEY, JSON.stringify(base));
      return base;
    }
    const parsed = JSON.parse(raw) as Partial<RemoteBridgeConfig>;
    return {
      deviceId: typeof parsed.deviceId === 'string' && parsed.deviceId.trim().length >= 4 ? parsed.deviceId.trim() : base.deviceId,
      deviceName: typeof parsed.deviceName === 'string' && parsed.deviceName.trim() ? parsed.deviceName.trim() : base.deviceName,
      relayUrl:
        typeof parsed.relayUrl === 'string' && parsed.relayUrl.trim()
          ? parsed.relayUrl.trim().replace(/\/+$/, '')
          : DEFAULT_REMOTE_RELAY_URL,
      passcodeSalt: typeof parsed.passcodeSalt === 'string' ? parsed.passcodeSalt.trim() : '',
      passcodeHash: typeof parsed.passcodeHash === 'string' ? parsed.passcodeHash.trim() : '',
      enabled: parsed.enabled === true,
      allowScreenshot: parsed.allowScreenshot === true,
      allowLocation: parsed.allowLocation === true,
      allowTasks: parsed.allowTasks === true,
      allowCamera: parsed.allowCamera === true,
      allowMic: parsed.allowMic === true,
      restartOnBoot: parsed.restartOnBoot === true,
      defaultTargetDeviceId: typeof parsed.defaultTargetDeviceId === 'string' ? parsed.defaultTargetDeviceId.trim() : '',
      lastResultAt: typeof parsed.lastResultAt === 'number' && Number.isFinite(parsed.lastResultAt) ? parsed.lastResultAt : 0,
    };
  } catch {
    return base;
  }
}

export function saveRemoteBridgeConfig(next: RemoteBridgeConfig): RemoteBridgeConfig {
  const cleaned: RemoteBridgeConfig = {
    ...next,
    deviceId: next.deviceId.trim() || newDeviceId(),
    deviceName: next.deviceName.trim() || 'Jarvis Phone',
    relayUrl: (next.relayUrl.trim() || DEFAULT_REMOTE_RELAY_URL).replace(/\/+$/, ''),
    passcodeSalt: next.passcodeSalt.trim(),
    passcodeHash: next.passcodeHash.trim(),
    enabled: Boolean(next.enabled && next.passcodeHash.trim()),
    defaultTargetDeviceId: next.defaultTargetDeviceId.trim(),
  };
  const st = getStorage();
  if (st) {
    try {
      st.setItem(REMOTE_BRIDGE_STORAGE_KEY, JSON.stringify(cleaned));
    } catch {
      // ignore quota failures
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REMOTE_BRIDGE_EVENT, { detail: cleaned }));
  }
  return cleaned;
}

export function applyNewPasscode(cfg: RemoteBridgeConfig, passcode: string): RemoteBridgeConfig {
  const trimmed = passcode.trim();
  if (trimmed.length < 4) throw new Error('Passcode must be at least 4 characters.');
  const salt = randomHex(8);
  const hash = hashPasscode(salt, trimmed);
  return saveRemoteBridgeConfig({ ...cfg, passcodeSalt: salt, passcodeHash: hash });
}

export function clearRemotePasscode(cfg: RemoteBridgeConfig): RemoteBridgeConfig {
  return saveRemoteBridgeConfig({ ...cfg, passcodeSalt: '', passcodeHash: '', enabled: false });
}

export async function syncNativeRemoteBridge(cfg: RemoteBridgeConfig): Promise<{ ok: boolean; running: boolean }> {
  if (!Capacitor.isNativePlatform()) return { ok: true, running: false };
  try {
    return await RemoteBridge.configure({
      enabled: cfg.enabled,
      relayUrl: cfg.relayUrl,
      deviceId: cfg.deviceId,
      deviceName: cfg.deviceName,
      passcodeHash: cfg.passcodeHash,
      allowScreenshot: cfg.allowScreenshot,
      allowLocation: cfg.allowLocation,
      allowTasks: cfg.allowTasks,
      allowCamera: cfg.allowCamera,
      allowMic: cfg.allowMic,
      restartOnBoot: cfg.restartOnBoot,
    });
  } catch {
    return { ok: false, running: false };
  }
}

// --------------------------------------------------------- command parsing

const PASSCODE_PREFIX_RE =
  /^(?:(?:hey\s+)?(?:jarvis|hacker|ultron)\s+)?(?:password|passcode|pass|pin|पासवर्ड|पासकोड|पिन)\s*(?:is|hai|:|-)?\s*([a-zA-Z0-9]{4,16})\b[\s,:\-–—]*(.+)$/i;

const PASSCODE_EMBEDDED_RE =
  /\b(?:password|passcode|पासवर्ड|पासकोड)\s*(?:is|hai|:|-)?\s*([a-zA-Z0-9]{4,16})\b[\s,:\-–—]+(.+)$/i;

const NON_REMOTE_PIN_RE = /\b(?:upi|sim|atm|card|bank|screen|postal|pin\s*code|pincode|pin\s+karo|pin\s+note|set\s+pin)\b/i;

const SCREENSHOT_CUE_RE = /\b(?:screen\s*shot|screenshot|photo|picture|pic|capture\s+screen)\b|स्क्रीन\s*शॉट|स्क्रीनशॉट|फोटो/i;
const LOCATION_CUE_RE =
  /\b(?:location|gps|where\s+are\s+you|kaha\s*ho|kahan\s*ho|kaha\s*hai|kahan\s*hai|kidhar\s*ho|kidhar\s*hai|maps?\s*link)\b|लोकेशन|कहाँ\s*हो|कहा\s*हो|कहाँ\s*है|कहा\s*है/i;

const CAMERA_OFF_RE =
  /\b(?:(?:front|back|rear|selfie|live)?\s*(?:camera|cam)\s+(?:off|stop|band(?:\s+karo)?|close)|(?:stop|close|off)\s+(?:live\s+)?(?:camera|cam))\b|(?:फ्रंट\s+|बैक\s+|लाइव\s+)?कैमरा\s+(?:बंद|ऑफ|रोको)/i;
const CAMERA_FRONT_ON_RE =
  /\b(?:front|selfie)\s+(?:live\s+)?(?:camera|cam)(?:\s+(?:on|start|chalu(?:\s+karo)?|open))?\b|\b(?:on|start|open)\s+(?:front|selfie)\s+(?:camera|cam)\b|फ्रंट\s+कैमरा(?:\s+(?:चालू|ऑन|खोलो))?/i;
const CAMERA_BACK_ON_RE =
  /\b(?:(?:back|rear|live)\s+)?(?:camera|cam)\s+(?:on|start|chalu(?:\s+karo)?|open)\b|\b(?:on|start|open)\s+(?:back|rear|live)?\s*(?:camera|cam)\b|(?:बैक\s+|लाइव\s+)?कैमरा\s+(?:चालू|ऑन|खोलो)/i;

const MIC_OFF_RE =
  /\b(?:(?:audio|voice|intercom|live)?\s*(?:mic(?:rophone)?|audio|intercom)\s+(?:off|stop|band(?:\s+karo)?|close|mute)|(?:stop|close|off)\s+(?:live\s+)?(?:mic(?:rophone)?|audio|intercom))\b|(?:माइक|ऑडियो)\s+(?:बंद|ऑफ|रोको)/i;
const MIC_ON_RE =
  /\b(?:(?:live\s+)?(?:mic(?:rophone)?|audio|intercom)\s+(?:on|start|chalu(?:\s+karo)?|open)|(?:on|start|open)\s+(?:live\s+)?(?:mic(?:rophone)?|audio|intercom))\b|(?:माइक|ऑडियो)\s+(?:चालू|ऑन|खोलो)/i;

const ONLY_FILLER_RE =
  /\b(?:tum|aap|abhi|mera|mere|mujhe|bhejo|bhej\s*do|bhej|send|karo|kar\s*do|do|please|plz|aur|and|or|to|ke|ka|ki|batao|bata\s*do|dekho|nikalo|lelo|le\s*lo|kheech|kheench|kheencho|khicho|khich\s*ke|screenshot|screen\s*shot|location|gps|kaha|kahan|kidhar|ho|hai|photo|pic|capture|screen|send\s*karo|front|back|rear|selfie|live|camera|cam|mic|microphone|audio|intercom|on|off|start|stop|open|close|band|chalu|mute)\b|स्क्रीन\s*शॉट|स्क्रीनशॉट|लोकेशन|कहाँ|कहा|भेजो|भेज\s*दो|करो|कर\s*दो|तुम|आप|मुझे|फोटो|हो|है|और|की|का|के|बताओ|खींच|खींचो|फ्रंट|बैक|लाइव|कैमरा|माइक|ऑडियो|चालू|ऑन|बंद|ऑफ|रोको|खोलो/gi;

const ACTION_TASK_HINT_RE =
  /\b(?:whats\s?app|insta(?:gram)?|you\s?tube|gmail|chrome|chat|message|msg|open|kholo|khol\s*do|scroll|back|home|tap|click|type|search|read|padho|play|pause|volume|torch|flash|alarm|battery|status)\b/i;

const TARGET_DEVICE_RE = /^(?:(?:on|to|device|phone|target)\s+(?:device|phone)?\s*[:\-]?\s*([a-zA-Z0-9_-]{2,32})[:\-]\s+)(.+)$/i;

/**
 * Parses passcode-prefixed or passcode-containing remote instructions such as:
 *   "password 1432 tum kaha ho screenshot send karo"
 *   "password 1432 camera on"
 *   "password 1432 front camera on"
 *   "password 1432 camera off"
 *   "password 1432 mic on" / "password 1432 mic off"
 *   "bhai hacker password 1432 whatsapp chat message amit hello"
 *   "pin 5678 device kitchen: open youtube"
 */
export function parseRemoteCommandText(raw: string): ParsedRemoteCommand | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (NON_REMOTE_PIN_RE.test(trimmed) && !/\b(?:password|passcode|पासवर्ड|पासकोड)\b/i.test(trimmed)) {
    return null;
  }
  const prefixed = trimmed.match(PASSCODE_PREFIX_RE);
  const embedded = prefixed ? null : trimmed.match(PASSCODE_EMBEDDED_RE);
  const m = prefixed ?? embedded;
  if (!m) return null;
  const passcode = m[1].trim();
  let rest = m[2].trim();
  if (!passcode || !rest) return null;

  let targetDevice: string | undefined;
  const targetMatch = rest.match(TARGET_DEVICE_RE);
  if (targetMatch && targetMatch[2].trim()) {
    targetDevice = targetMatch[1].trim();
    rest = targetMatch[2].trim();
  }

  let cameraAction: RemoteCameraAction = '';
  if (CAMERA_OFF_RE.test(rest)) {
    cameraAction = 'off';
  } else if (CAMERA_FRONT_ON_RE.test(rest)) {
    cameraAction = 'front';
  } else if (CAMERA_BACK_ON_RE.test(rest)) {
    cameraAction = 'back';
  }

  let micAction: RemoteMicAction = '';
  if (MIC_OFF_RE.test(rest)) {
    micAction = 'off';
  } else if (MIC_ON_RE.test(rest)) {
    micAction = 'on';
  }

  const hasStreamControl = cameraAction !== '' || micAction !== '';
  const screenshot = hasStreamControl ? /\b(?:screen\s*shot|screenshot)\b|स्क्रीन\s*शॉट|स्क्रीनशॉट/i.test(rest) : SCREENSHOT_CUE_RE.test(rest);
  const location = LOCATION_CUE_RE.test(rest);
  const strippedForTaskCheck = hasStreamControl ? rest.replace(/\b(?:open|start|close)\s+(?:front|back|rear|selfie|live)?\s*(?:camera|cam|mic(?:rophone)?|audio|intercom)\b/gi, ' ') : rest;
  const hasActionTask = ACTION_TASK_HINT_RE.test(strippedForTaskCheck);
  // Avoid misfiring on ordinary sentences like "my wifi password 12345678 forgot".
  if (embedded && !screenshot && !location && !hasStreamControl && !hasActionTask && !targetDevice) {
    return null;
  }

  let remoteTask = '';
  if (hasActionTask) {
    remoteTask = rest;
  } else if (!screenshot && !location && !hasStreamControl) {
    remoteTask = rest;
  } else {
    const leftover = rest
      .replace(ONLY_FILLER_RE, ' ')
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (leftover.length >= 3) {
      remoteTask = rest;
    }
  }

  return {
    passcode,
    screenshot,
    location,
    ...(cameraAction ? { cameraAction } : {}),
    ...(micAction ? { micAction } : {}),
    remoteTask,
    ...(targetDevice ? { targetDevice } : {}),
    raw: trimmed,
  };
}

// ------------------------------------------------------ signing & verifying

export function signCommandPayload(opts: {
  targetDevice: RemoteDevice;
  controllerDeviceId: string;
  controllerName: string;
  passcode: string;
  screenshot: boolean;
  location: boolean;
  cameraAction?: RemoteCameraAction;
  micAction?: RemoteMicAction;
  remoteTask: string;
  batchJobId?: string;
  commandId?: string;
  nonce?: string;
  timestamp?: number;
}): SignedRemoteCommand {
  const commandId = opts.commandId || `rcmd-${randomHex(8)}`;
  const nonce = opts.nonce || randomHex(12);
  const timestamp = opts.timestamp ?? Date.now();
  const cameraAction: RemoteCameraAction = opts.cameraAction ?? '';
  const micAction: RemoteMicAction = opts.micAction ?? '';
  const proofHash = hashPasscode(opts.targetDevice.passcodeSalt, opts.passcode);
  const authSignature = sha256Hex(`${proofHash}:${commandId}:${timestamp}:${nonce}`);
  const needsStreamKey = cameraAction === 'front' || cameraAction === 'back' || micAction === 'on';
  const streamKeyHash = needsStreamKey ? sha256Hex(deriveStreamKey(proofHash, commandId)) : '';
  const batchJobId = opts.batchJobId?.trim() || '';
  return {
    commandId,
    targetDeviceId: opts.targetDevice.deviceId,
    controllerDeviceId: opts.controllerDeviceId,
    controllerName: opts.controllerName || 'Jarvis Controller',
    authSignature,
    timestamp,
    nonce,
    screenshot: Boolean(opts.screenshot),
    location: Boolean(opts.location),
    ...(cameraAction ? { cameraAction } : {}),
    ...(micAction ? { micAction } : {}),
    ...(streamKeyHash ? { streamKeyHash } : {}),
    remoteTask: opts.remoteTask.trim(),
    ...(batchJobId ? { batchJobId } : {}),
  };
}

export function verifyCommandSignature(
  cmd: Pick<SignedRemoteCommand, 'commandId' | 'authSignature' | 'timestamp' | 'nonce'>,
  localPasscodeHash: string,
  seenNonces: Set<string>,
  nowMs = Date.now(),
): { ok: boolean; reason?: string } {
  const hash = localPasscodeHash.trim().toLowerCase();
  if (!hash) return { ok: false, reason: 'Local passcode is not configured.' };
  if (!cmd.commandId || !cmd.nonce || !cmd.authSignature) return { ok: false, reason: 'Missing signature fields.' };
  if (Math.abs(nowMs - cmd.timestamp) > REMOTE_MAX_CLOCK_SKEW_MS) {
    return { ok: false, reason: 'Command timestamp expired.' };
  }
  if (seenNonces.has(cmd.nonce)) {
    return { ok: false, reason: 'Duplicate nonce rejected.' };
  }
  const expected = sha256Hex(`${hash}:${cmd.commandId}:${cmd.timestamp}:${cmd.nonce}`);
  if (!constantTimeEqual(expected, cmd.authSignature.trim().toLowerCase())) {
    return { ok: false, reason: 'Passcode signature mismatch.' };
  }
  if (seenNonces.size >= MAX_SEEN_NONCES) {
    const oldest = seenNonces.values().next().value;
    if (oldest) seenNonces.delete(oldest);
  }
  seenNonces.add(cmd.nonce);
  return { ok: true };
}

// ------------------------------------------------------------ relay helpers

export function buildGoogleMapsUrl(latitude: number, longitude: number): string {
  return `https://www.google.com/maps?q=${latitude},${longitude}`;
}

export function normalizeImageDataUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^data:image\/[a-zA-Z0-9+.-]+;base64,/i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `data:image/jpeg;base64,${trimmed}`;
}

export function normalizeAudioDataUrl(raw?: string | null, mimeType = 'audio/wav'): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^data:audio\/[a-zA-Z0-9+.-]+;base64,/i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const safeMime = mimeType.trim().startsWith('audio/') ? mimeType.trim() : 'audio/wav';
  return `data:${safeMime};base64,${trimmed}`;
}

function cleanRelayUrl(relayUrl: string): string {
  return (relayUrl.trim() || DEFAULT_REMOTE_RELAY_URL).replace(/\/+$/, '');
}

export async function registerDeviceOnRelay(
  cfg: RemoteBridgeConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteDevice> {
  if (!cfg.passcodeSalt) throw new Error('Set a passcode before registering this device.');
  const url = `${cleanRelayUrl(cfg.relayUrl)}/relay/devices/register`;
  const body = {
    deviceId: cfg.deviceId,
    name: cfg.deviceName,
    passcodeSalt: cfg.passcodeSalt,
    capabilities: {
      screenshot: cfg.allowScreenshot,
      location: cfg.allowLocation,
      tasks: cfg.allowTasks,
      camera: cfg.allowCamera,
      mic: cfg.allowMic,
    },
  };
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Relay register failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ''}`);
  }
  const json = (await res.json()) as { device: RemoteDevice };
  return json.device;
}

export async function listPairedDevices(
  relayUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteDevice[]> {
  const url = `${cleanRelayUrl(relayUrl)}/relay/devices`;
  const res = await fetchImpl(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Relay device list failed (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as { devices?: RemoteDevice[] };
  return Array.isArray(json.devices) ? json.devices : [];
}

function resolveTargetDevice(
  devices: RemoteDevice[],
  selfDeviceId: string,
  requestedName: string | undefined,
  defaultTargetId: string,
): RemoteDevice | null {
  const others = devices.filter((d) => d.deviceId !== selfDeviceId);
  if (requestedName) {
    const q = requestedName.toLowerCase();
    const exact = devices.find((d) => d.deviceId.toLowerCase() === q || d.name.toLowerCase() === q);
    if (exact) return exact;
    const partial = others.find((d) => d.name.toLowerCase().includes(q) || d.deviceId.toLowerCase().includes(q));
    if (partial) return partial;
    return null;
  }
  if (defaultTargetId) {
    const hit = devices.find((d) => d.deviceId === defaultTargetId);
    if (hit) return hit;
  }
  if (others.length === 1) return others[0];
  if (others.length > 1) {
    return [...others].sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0))[0];
  }
  return null;
}

export async function sendRemoteCommand(
  parsed: ParsedRemoteCommand,
  cfg: RemoteBridgeConfig = loadRemoteBridgeConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<{ commandId: string; targetDevice: RemoteDevice; payload: SignedRemoteCommand; streamKey?: string }> {
  const devices = await listPairedDevices(cfg.relayUrl, fetchImpl);
  const targetDevice = resolveTargetDevice(devices, cfg.deviceId, parsed.targetDevice, cfg.defaultTargetDeviceId);
  if (!targetDevice) {
    throw new Error(
      parsed.targetDevice
        ? `Paired device "${parsed.targetDevice}" not found on relay.`
        : 'No paired target device found. Enable Remote Bridge and register the target phone in Settings first.',
    );
  }
  const cameraAction: RemoteCameraAction = parsed.cameraAction ?? '';
  const micAction: RemoteMicAction = parsed.micAction ?? '';
  const payload = signCommandPayload({
    targetDevice,
    controllerDeviceId: cfg.deviceId,
    controllerName: cfg.deviceName,
    passcode: parsed.passcode,
    screenshot: parsed.screenshot,
    location: parsed.location,
    cameraAction,
    micAction,
    remoteTask: parsed.remoteTask,
  });
  const streamKey =
    cameraAction === 'front' || cameraAction === 'back' || micAction === 'on'
      ? deriveStreamKey(hashPasscode(targetDevice.passcodeSalt, parsed.passcode), payload.commandId)
      : undefined;
  const url = `${cleanRelayUrl(cfg.relayUrl)}/relay/commands`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Relay command failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ''}`);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REMOTE_COMMAND_SENT_EVENT, { detail: { commandId: payload.commandId } }));
  }
  return { commandId: payload.commandId, targetDevice, payload, ...(streamKey ? { streamKey } : {}) };
}

export async function pollRemoteResults(
  cfg: RemoteBridgeConfig,
  since = cfg.lastResultAt,
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteCompletedEntry[]> {
  if (!cfg.deviceId) return [];
  const url =
    `${cleanRelayUrl(cfg.relayUrl)}/relay/results?controllerDeviceId=` +
    encodeURIComponent(cfg.deviceId) +
    `&since=${encodeURIComponent(String(Math.max(0, Math.floor(since))))}`;
  const res = await fetchImpl(url, { method: 'GET' });
  if (!res.ok) return [];
  const json = (await res.json()) as { results?: RemoteCompletedEntry[] };
  return Array.isArray(json.results) ? json.results : [];
}

// --------------------------------------------------- fleet batch job helpers

function mapBatchActionFields(
  action: BatchAction,
  payload?: Record<string, unknown>,
): {
  screenshot: boolean;
  location: boolean;
  cameraAction?: RemoteCameraAction;
  micAction?: RemoteMicAction;
  remoteTask: string;
} {
  switch (action) {
    case 'screenshot':
      return { screenshot: true, location: false, remoteTask: '' };
    case 'location':
      return { screenshot: false, location: true, remoteTask: '' };
    case 'camera_on':
      return {
        screenshot: false,
        location: false,
        cameraAction: payload?.lens === 'front' ? 'front' : 'back',
        remoteTask: '',
      };
    case 'camera_off':
      return { screenshot: false, location: false, cameraAction: 'off', remoteTask: '' };
    case 'mic_on':
      return { screenshot: false, location: false, micAction: 'on', remoteTask: '' };
    case 'mic_off':
      return { screenshot: false, location: false, micAction: 'off', remoteTask: '' };
    case 'task':
      return {
        screenshot: false,
        location: false,
        remoteTask: String(payload?.remoteTask ?? payload?.task ?? '').trim(),
      };
  }
}

/**
 * Starts or schedules a Fleet Batch job across paired devices on the Railway relay.
 * - For immediate runs, signs one `SignedRemoteCommand` per target using the in-memory
 *   passcode (never persisted, never transmitted in plaintext) and tags each command
 *   with `batchJobId`.
 * - For scheduled runs (`scheduledAt`, e.g. `"daily:03:00"` IST), never sends plaintext
 *   passcodes or pre-signed replayable commands; targets are marked scheduled until
 *   the controller dispatches with target authentication when due.
 */
export async function startFleetBatchJob(
  opts: {
    action: BatchAction;
    passcode?: string;
    targetIds?: 'all' | string[];
    payload?: Record<string, unknown>;
    scheduledAt?: string;
    devices?: RemoteDevice[];
    jobId?: string;
  },
  cfg: RemoteBridgeConfig = loadRemoteBridgeConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<BatchJobStartResponse> {
  const scheduledAt = opts.scheduledAt?.trim() || '';
  const isScheduled = Boolean(scheduledAt);
  const pin = (opts.passcode ?? '').trim();
  if (!isScheduled && pin.length < 4) {
    throw new Error('Enter the target device passcode (4+ chars) to dispatch a fleet batch job.');
  }

  const allDevices = opts.devices ?? (await listPairedDevices(cfg.relayUrl, fetchImpl));
  const targetIds = opts.targetIds ?? 'all';
  const targets =
    targetIds === 'all'
      ? allDevices.filter((d) => d.deviceId !== cfg.deviceId)
      : targetIds
          .map((tid) => allDevices.find((d) => d.deviceId === tid))
          .filter((d): d is RemoteDevice => Boolean(d));

  if (!targets.length) {
    throw new Error('No paired target devices found for fleet batch job.');
  }

  const jobId = opts.jobId?.trim() || `batch-${randomHex(6)}`;
  const actionFields = mapBatchActionFields(opts.action, opts.payload);
  const signedCommands: SignedRemoteCommand[] = isScheduled
    ? []
    : targets.map((targetDevice) =>
        signCommandPayload({
          targetDevice,
          controllerDeviceId: cfg.deviceId,
          controllerName: cfg.deviceName,
          passcode: pin,
          screenshot: actionFields.screenshot,
          location: actionFields.location,
          ...(actionFields.cameraAction ? { cameraAction: actionFields.cameraAction } : {}),
          ...(actionFields.micAction ? { micAction: actionFields.micAction } : {}),
          remoteTask: actionFields.remoteTask,
          batchJobId: jobId,
        }),
      );

  const url = `${cleanRelayUrl(cfg.relayUrl)}/relay/batch/start`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jobId,
      action: opts.action,
      payload: opts.payload ?? {},
      targetIds: targetIds === 'all' ? 'all' : targets.map((t) => t.deviceId),
      ...(scheduledAt ? { scheduledAt } : {}),
      controllerDeviceId: cfg.deviceId,
      controllerName: cfg.deviceName,
      signedCommands,
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Batch start failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 140)}` : ''}`);
  }
  const json = (await res.json()) as BatchJobStartResponse;
  return json;
}

export async function fetchBatchReport(
  relayUrl: string,
  jobId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BatchJobReport> {
  const url = `${cleanRelayUrl(relayUrl)}/relay/batch/report/${encodeURIComponent(jobId.trim())}`;
  const res = await fetchImpl(url, { method: 'GET' });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Batch report fetch failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ''}`);
  }
  return (await res.json()) as BatchJobReport;
}

export async function listBatchJobs(
  relayUrl: string,
  fetchImpl: typeof fetch = fetch,
  limit = 20,
): Promise<BatchJobSummary[]> {
  const url = `${cleanRelayUrl(relayUrl)}/relay/batch/jobs?limit=${encodeURIComponent(String(Math.max(1, Math.min(50, Math.floor(limit)))))}`;
  const res = await fetchImpl(url, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Batch job list failed (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as { jobs?: BatchJobSummary[] };
  return Array.isArray(json.jobs) ? json.jobs : [];
}

// ------------------------------------------------ live stream relay helpers

export type StreamAuth = { commandId: string; streamKey: string };

export async function fetchLatestStreamFrame(
  relayUrl: string,
  deviceId: string,
  auth: StreamAuth,
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteStreamFrameResponse> {
  const url = `${cleanRelayUrl(relayUrl)}/relay/stream/frame/${encodeURIComponent(deviceId)}`;
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: {
      'X-Command-Id': auth.commandId,
      'X-Stream-Key': auth.streamKey,
    },
  });
  if (!res.ok) {
    throw new Error(`Camera stream fetch failed (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as Partial<RemoteStreamFrameResponse>;
  return {
    ok: json.ok !== false,
    deviceId: json.deviceId ?? deviceId,
    active: Boolean(json.active && json.frame),
    frame: json.frame ?? null,
  };
}

export async function fetchLatestStreamAudio(
  relayUrl: string,
  deviceId: string,
  auth: StreamAuth & { sinceSeq?: number },
  fetchImpl: typeof fetch = fetch,
): Promise<RemoteStreamAudioResponse> {
  const sinceSeq = Math.max(0, Math.floor(auth.sinceSeq ?? 0));
  const url = `${cleanRelayUrl(relayUrl)}/relay/stream/audio/${encodeURIComponent(deviceId)}?sinceSeq=${encodeURIComponent(String(sinceSeq))}`;
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: {
      'X-Command-Id': auth.commandId,
      'X-Stream-Key': auth.streamKey,
    },
  });
  if (!res.ok) {
    throw new Error(`Audio stream fetch failed (HTTP ${res.status}).`);
  }
  const json = (await res.json()) as Partial<RemoteStreamAudioResponse>;
  const segments = Array.isArray(json.segments) ? json.segments : [];
  return {
    ok: json.ok !== false,
    deviceId: json.deviceId ?? deviceId,
    active: Boolean(json.active),
    segment: json.segment ?? segments[0] ?? null,
    segments,
    latestSeq: typeof json.latestSeq === 'number' ? json.latestSeq : sinceSeq,
  };
}

export async function clearRemoteStreamBuffer(
  relayUrl: string,
  kind: 'frame' | 'audio',
  deviceId: string,
  auth: StreamAuth,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const url = `${cleanRelayUrl(relayUrl)}/relay/stream/${kind}/${encodeURIComponent(deviceId)}`;
  try {
    const res = await fetchImpl(url, {
      method: 'DELETE',
      headers: {
        'X-Command-Id': auth.commandId,
        'X-Stream-Key': auth.streamKey,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ----------------------------------------- active controller stream session

let activeStream: ActiveRemoteStreamSession | null = null;
const streamSubscribers = new Set<(s: ActiveRemoteStreamSession | null) => void>();

function emitActiveStream(): void {
  const snap = activeStream ? { ...activeStream } : null;
  for (const fn of streamSubscribers) fn(snap);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REMOTE_STREAM_EVENT, { detail: snap }));
  }
}

export function getActiveRemoteStream(): ActiveRemoteStreamSession | null {
  return activeStream ? { ...activeStream } : null;
}

export function subscribeRemoteStream(fn: (s: ActiveRemoteStreamSession | null) => void): () => void {
  streamSubscribers.add(fn);
  fn(getActiveRemoteStream());
  return () => {
    streamSubscribers.delete(fn);
  };
}

export function startRemoteCameraSession(opts: {
  relayUrl: string;
  targetDevice: RemoteDevice;
  passcode: string;
  commandId: string;
  streamKey: string;
  lens: 'front' | 'back';
}): ActiveRemoteStreamSession {
  const sameTarget = activeStream && activeStream.targetDeviceId === opts.targetDevice.deviceId;
  activeStream = {
    relayUrl: cleanRelayUrl(opts.relayUrl),
    targetDeviceId: opts.targetDevice.deviceId,
    targetName: opts.targetDevice.name,
    targetSalt: opts.targetDevice.passcodeSalt,
    passcode: opts.passcode,
    cameraActive: true,
    cameraLens: opts.lens,
    cameraCommandId: opts.commandId,
    cameraStreamKey: opts.streamKey,
    micActive: sameTarget ? activeStream!.micActive : false,
    micCommandId: sameTarget ? activeStream!.micCommandId : '',
    micStreamKey: sameTarget ? activeStream!.micStreamKey : '',
  };
  emitActiveStream();
  return getActiveRemoteStream()!;
}

export function startRemoteMicSession(opts: {
  relayUrl: string;
  targetDevice: RemoteDevice;
  passcode: string;
  commandId: string;
  streamKey: string;
}): ActiveRemoteStreamSession {
  const sameTarget = activeStream && activeStream.targetDeviceId === opts.targetDevice.deviceId;
  activeStream = {
    relayUrl: cleanRelayUrl(opts.relayUrl),
    targetDeviceId: opts.targetDevice.deviceId,
    targetName: opts.targetDevice.name,
    targetSalt: opts.targetDevice.passcodeSalt,
    passcode: opts.passcode,
    cameraActive: sameTarget ? activeStream!.cameraActive : false,
    cameraLens: sameTarget ? activeStream!.cameraLens : 'back',
    cameraCommandId: sameTarget ? activeStream!.cameraCommandId : '',
    cameraStreamKey: sameTarget ? activeStream!.cameraStreamKey : '',
    micActive: true,
    micCommandId: opts.commandId,
    micStreamKey: opts.streamKey,
  };
  emitActiveStream();
  return getActiveRemoteStream()!;
}

export function clearRemoteStreamFlags(opts: { camera?: boolean; mic?: boolean; targetDeviceId?: string }): void {
  if (!activeStream) return;
  if (opts.targetDeviceId && activeStream.targetDeviceId !== opts.targetDeviceId) return;
  const nextCam = opts.camera ? false : activeStream.cameraActive;
  const nextMic = opts.mic ? false : activeStream.micActive;
  if (!nextCam && !nextMic) {
    activeStream = null;
  } else {
    activeStream = {
      ...activeStream,
      cameraActive: nextCam,
      cameraCommandId: opts.camera ? '' : activeStream.cameraCommandId,
      cameraStreamKey: opts.camera ? '' : activeStream.cameraStreamKey,
      micActive: nextMic,
      micCommandId: opts.mic ? '' : activeStream.micCommandId,
      micStreamKey: opts.mic ? '' : activeStream.micStreamKey,
    };
  }
  emitActiveStream();
}

export async function stopActiveRemoteStreams(
  opts: { camera?: boolean; mic?: boolean },
  cfg: RemoteBridgeConfig = loadRemoteBridgeConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const cur = activeStream;
  if (!cur) return;
  const stopCam = Boolean(opts.camera && cur.cameraActive);
  const stopMic = Boolean(opts.mic && cur.micActive);
  if (!stopCam && !stopMic) return;

  // Clear UI state immediately so polling & playback stop without latency.
  clearRemoteStreamFlags({ camera: stopCam, mic: stopMic });

  const cleanTasks: Promise<unknown>[] = [];
  if (stopCam && cur.cameraCommandId && cur.cameraStreamKey) {
    cleanTasks.push(
      clearRemoteStreamBuffer(cur.relayUrl, 'frame', cur.targetDeviceId, {
        commandId: cur.cameraCommandId,
        streamKey: cur.cameraStreamKey,
      }, fetchImpl),
    );
  }
  if (stopMic && cur.micCommandId && cur.micStreamKey) {
    cleanTasks.push(
      clearRemoteStreamBuffer(cur.relayUrl, 'audio', cur.targetDeviceId, {
        commandId: cur.micCommandId,
        streamKey: cur.micStreamKey,
      }, fetchImpl),
    );
  }
  if (cur.passcode && cur.targetSalt) {
    const payload = signCommandPayload({
      targetDevice: {
        deviceId: cur.targetDeviceId,
        name: cur.targetName,
        passcodeSalt: cur.targetSalt,
        capabilities: { screenshot: false, location: false, tasks: false, camera: true, mic: true },
      },
      controllerDeviceId: cfg.deviceId,
      controllerName: cfg.deviceName,
      passcode: cur.passcode,
      screenshot: false,
      location: false,
      ...(stopCam ? { cameraAction: 'off' as const } : {}),
      ...(stopMic ? { micAction: 'off' as const } : {}),
      remoteTask: '',
    });
    cleanTasks.push(
      fetchImpl(`${cleanRelayUrl(cur.relayUrl)}/relay/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => undefined),
    );
  }
  await Promise.allSettled(cleanTasks);
}

// ------------------------------------------------ target task execution guard

const IRREVERSIBLE_TASK_RULES: Array<[RegExp, string]> = [
  [/\b(?:upi|pay(?:ment)?|transfer\s+money|send\s+money|gpay|phonepe|paytm|order\s+karo|book\s+karo)\b/i, 'Payments/orders require local confirmation on the target device.'],
  [/\b(?:delete|remove|erase|wipe|format|uninstall|factory\s+reset)\b/i, 'Destructive actions require local confirmation on the target device.'],
  [/\b(?:install\s+apk|sideload|download\s+apk)\b/i, 'APK installation requires local confirmation on the target device.'],
  [/\b(?:power\s*off|shut\s*down|restart|reboot|lock\s+screen|band\s+karo)\b/i, 'Power/lock commands require local action on the target device.'],
  [/\b(?:call|dial|phone\s+laga|sms|text\s+message)\b/i, 'Calls and SMS require local confirmation on the target device.'],
  [
    /\b(?:whats\s?app|insta(?:gram)?|dm)\b.*\b(?:send|bhejo|bhej\s*do|message|msg)\b/i,
    'Sending outbound messages requires local confirmation on the target device.',
  ],
];

/** Returns a human reason when a remote task would trigger an irreversible outbound action. */
export function checkIrreversibleRemoteTask(taskText: string): string | null {
  const clean = taskText.trim();
  if (!clean) return null;
  for (const [re, reason] of IRREVERSIBLE_TASK_RULES) {
    if (re.test(clean)) return reason;
  }
  return null;
}

export type IncomingRemoteTaskDeps = {
  config?: RemoteBridgeConfig;
  runTask: (taskText: string) => Promise<{ ok: boolean; statusText: string; needsConfirmation?: boolean }>;
  captureScreenshot?: () => Promise<string | null>;
  submitResult: (res: { commandId: string; ok: boolean; statusText: string; imageBase64?: string | null }) => Promise<unknown>;
};

/**
 * Target-side handler for `remoteCommandReceived` events from `RemoteBridgeService`.
 * Enforces `allowTasks` and keeps Sentinel confirmation intact for irreversible outbound actions.
 */
export async function handleIncomingRemoteTask(
  ev: RemoteCommandReceivedEvent,
  deps: IncomingRemoteTaskDeps,
): Promise<{ ok: boolean; statusText: string; imageBase64?: string | null }> {
  const cfg = deps.config ?? loadRemoteBridgeConfig();
  if (!cfg.allowTasks) {
    const out = { ok: false, statusText: 'Remote tasks are turned OFF on this device.' };
    await deps.submitResult({ commandId: ev.commandId, ...out });
    return out;
  }
  const blocked = checkIrreversibleRemoteTask(ev.remoteTask);
  if (blocked) {
    const out = { ok: false, statusText: `Sentinel Gate: ${blocked}` };
    await deps.submitResult({ commandId: ev.commandId, ...out });
    return out;
  }
  try {
    const ran = await deps.runTask(ev.remoteTask);
    if (ran.needsConfirmation) {
      const out = {
        ok: false,
        statusText: `Sentinel Gate paused this task for local approval: ${ran.statusText}`,
      };
      await deps.submitResult({ commandId: ev.commandId, ...out });
      return out;
    }
    let imageBase64: string | null = null;
    if (cfg.allowScreenshot && deps.captureScreenshot) {
      imageBase64 = await deps.captureScreenshot().catch(() => null);
    }
    const out = {
      ok: ran.ok,
      statusText: ran.statusText,
      ...(imageBase64 ? { imageBase64 } : {}),
    };
    await deps.submitResult({ commandId: ev.commandId, ...out });
    return out;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const out = { ok: false, statusText: `Remote task failed: ${msg.slice(0, 180)}` };
    await deps.submitResult({ commandId: ev.commandId, ...out });
    return out;
  }
}

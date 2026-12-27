/**
 * The Android app's link to the desktop Ultron.
 *
 * Synced: the PC answered at the saved Tailscale address with the pairing key,
 * so the phone uses the PC's brain, tools, voice and shared history.
 * Standalone: no PC in reach, so the phone talks to a cloud model with the
 * user's own key, speaks with Android's voice, and queues chat lines to upload
 * to the PC's history on the next sync.
 *
 * On the PC (browser HUD or desktop app) none of this applies: hub() is '' and
 * every call stays same-origin, exactly as before.
 */
import { invoke } from '@tauri-apps/api/core';
import { authHeaders } from './api';
import { isPhone } from './platform';
import { SecureKeys } from './secure-keys';
import { copyPcKeys, type Paid, type Provider } from './brain';

export type PhoneLink = {
  address: string; // https://my-pc.tail1234.ts.net (from Settings on the PC)
  key: string; // pairing key shown on the PC
  cloudBase: string; // OpenAI-compatible endpoint for standalone mode
  cloudKey: string;
  cloudModel: string;
  standalone: boolean; // chosen in Settings: never use the PC
  groq: string; // ultra-fast free Groq key (gsk_…)
  nvidia: string; // free keys, added in the setup screen (lib/brain.ts)
  openrouter: string;
  google: string;
  claude: string;
  openai: string;
  paid: Paid | ''; // the one paid AI you switched on, if any
  off: Provider[]; // free ones you switched off
  gemmaFirst: boolean;
};

const LINK = 'ultron.phone';
const QUEUE = 'ultron.phone.queue';
const DEFAULTS: PhoneLink = {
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

// Capacitor Android is the phone shell now (there is no Tauri bridge here).
export const onPhone = (): boolean => isPhone();

// ---------------------------------------------------------- secure key storage
// AI keys and the pairing key are secrets: they live in the Android Keystore-
// backed store (lib/secure-keys.ts), never in plain localStorage. The map below
// is hydrated once at startup, so loadLink()/saveLink() can stay synchronous.
const SECRET_FIELDS = ['key', 'cloudKey', 'groq', 'nvidia', 'openrouter', 'google', 'claude', 'openai'] as const;
type SecretField = (typeof SECRET_FIELDS)[number];
const secretName = (f: SecretField): string => `phone.${f}`;
const secrets = new Map<string, string>();

/** Read secrets from secure storage, and move any legacy plaintext ones there. */
export async function hydratePhoneSecrets(): Promise<void> {
  await Promise.all(
    SECRET_FIELDS.map(async (f) => {
      try {
        const { value } = await SecureKeys.get({ key: secretName(f) });
        if (value) secrets.set(f, value);
      } catch {
        // A locked/broken Keystore must not stop the app from starting.
      }
    }),
  );
  try {
    const raw = localStorage.getItem(LINK);
    if (!raw) return;
    const legacy = JSON.parse(raw) as Record<string, unknown>;
    let changed = false;
    for (const f of SECRET_FIELDS) {
      const v = legacy[f];
      if (typeof v === 'string' && v) {
        if (!secrets.get(f)) {
          secrets.set(f, v);
          await SecureKeys.set({ key: secretName(f), value: v });
        }
        delete legacy[f];
        changed = true;
      }
    }
    if (changed) localStorage.setItem(LINK, JSON.stringify(legacy));
  } catch {
    // Leave it for the next start rather than losing the link.
  }
}

function mergeSecrets(l: PhoneLink): PhoneLink {
  const merged = { ...l } as PhoneLink & Record<string, string>;
  for (const f of SECRET_FIELDS) {
    const v = secrets.get(f);
    if (v) merged[f] = v;
  }
  return merged;
}

export function loadLink(): PhoneLink {
  try {
    return mergeSecrets({ ...DEFAULTS, ...JSON.parse(localStorage.getItem(LINK) || '{}') });
  } catch {
    return mergeSecrets(DEFAULTS);
  }
}

export function saveLink(l: PhoneLink): void {
  const changedProviders: Array<{ field: 'groq' | 'google' | 'openrouter' | 'nvidia' | 'openai' | 'claude'; value: string }> = [];
  for (const f of SECRET_FIELDS) {
    const v = l[f] ?? '';
    if ((secrets.get(f) ?? '') !== v) {
      secrets.set(f, v);
      void SecureKeys.set({ key: secretName(f), value: v }).catch(() => undefined);
      if (f === 'groq' || f === 'google' || f === 'openrouter' || f === 'nvidia' || f === 'openai' || f === 'claude') {
        changedProviders.push({ field: f, value: v });
      }
    }
  }
  const plain: Record<string, unknown> = { ...l, address: l.address.trim().replace(/\/+$/, '') };
  for (const f of SECRET_FIELDS) delete plain[f];
  localStorage.setItem(LINK, JSON.stringify(plain));

  if (changedProviders.length) {
    // Sync updated/removed keys into ai.keypool and clear stale cooldowns + Gemini model caches.
    void import('./ai/router')
      .then(async (routerMod) => {
        for (const ch of changedProviders) {
          const mapped = ch.field === 'google' ? 'gemini' : ch.field === 'claude' ? 'anthropic' : ch.field;
          await routerMod.syncSingleProviderKeyToPool(mapped, ch.value);
        }
      })
      .catch(() => undefined);
    void import('./brain')
      .then((brainMod) => {
        brainMod.clearBrainCooldowns();
        brainMod.clearGeminiModelCache();
        brainMod.clearLastBrainFailure();
      })
      .catch(() => undefined);
  }
}

let synced = false;
export const isSynced = (): boolean => !onPhone() || synced;

/** Prefix for Ultron API calls: '' on the PC, the PC's address on a synced phone. */
export const hub = (): string => (onPhone() && synced ? loadLink().address : '');

/** Is the PC reachable right now? Updates hub(). On sync, uploads queued chat. */
export async function checkLink(): Promise<boolean> {
  if (!onPhone()) return true;
  const { address, key, standalone } = loadLink();
  let ok = false;
  if (address && key && !standalone) {
    try {
      const r = await fetch(`${address}/v1/ultron/phone`, {
        headers: { 'X-Ultron-Phone': key },
        signal: AbortSignal.timeout(3000),
      });
      ok = r.ok;
    } catch {
      ok = false;
    }
  }
  const was = synced;
  synced = ok;
  if (ok && !was) await Promise.all([flushQueue(), copyPcKeys(address, key)]);
  return ok;
}

// ------------------------------------------------------------- shared history
export type HistoryEntry = { id: string; ts: number; role: 'user' | 'ultron'; text: string; from?: string };

function readQueue(): HistoryEntry[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE) || '[]');
  } catch {
    return [];
  }
}

async function postHistory(entries: HistoryEntry[], headers: Record<string, string>): Promise<boolean> {
  try {
    const r = await fetch(`${hub()}/v1/ultron/history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ entries }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function flushQueue(): Promise<void> {
  const q = readQueue();
  if (q.length && (await postHistory(q, authHeaders()))) localStorage.removeItem(QUEUE);
}

/** Store one exchange in the shared history (or queue it until the PC is back). */
export async function logTurn(user: string, reply: string): Promise<void> {
  const ts = Date.now() / 1000;
  const from = onPhone() ? 'phone' : 'pc';
  const id = () => `${from}-${crypto.randomUUID()}`;
  const entries: HistoryEntry[] = [
    { id: id(), ts, role: 'user', text: user, from },
    { id: id(), ts: ts + 0.001, role: 'ultron', text: reply, from },
  ];
  if (isSynced() && (await postHistory(entries, authHeaders()))) return;
  if (onPhone()) localStorage.setItem(QUEUE, JSON.stringify([...readQueue(), ...entries].slice(-400)));
}

export async function fetchHistory(limit = 30): Promise<HistoryEntry[]> {
  if (!isSynced()) return readQueue().slice(-limit);
  try {
    const r = await fetch(`${hub()}/v1/ultron/history?limit=${limit}`, { headers: authHeaders() });
    return r.ok ? ((await r.json()).entries as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

// ------------------------------------------------- Android speech in and out
// Android's WebView has no Web Speech API, so the app's VoicePlugin (Kotlin)
// uses the phone's own recognizer and text-to-speech.

/** Listen for one sentence. Resolves '' on silence or no match. */
export async function listenOnce(lang: string): Promise<string> {
  const r = await invoke<{ text?: string }>('plugin:ultronvoice|listen', { lang });
  return r?.text ?? '';
}

export async function speakNative(
  text: string,
  lang: string,
  opts?: { pitch?: number; rate?: number; preferFemale?: boolean; agentId?: string },
): Promise<void> {
  await invoke('plugin:ultronvoice|speak', {
    text,
    lang,
    ...(opts?.pitch ? { pitch: opts.pitch } : {}),
    ...(opts?.rate ? { rate: opts.rate } : {}),
    ...(opts?.preferFemale !== undefined ? { preferFemale: opts.preferFemale } : {}),
    ...(opts?.agentId ? { agentId: opts.agentId } : {}),
  });
}

export function stopNative(): void {
  void invoke('plugin:ultronvoice|stop').catch(() => undefined);
}

/** The text of a QR code in the camera's picture, or ''. Only the middle square is read. */
export async function readQr(v: HTMLVideoElement): Promise<string> {
  const side = Math.min(v.videoWidth, v.videoHeight);
  if (!side) return '';
  const n = Math.min(side, 720);
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, n, n);
  const px = g.getImageData(0, 0, n, n).data;
  let gray = '';
  for (let i = 0; i < px.length; i += 4) gray += String.fromCharCode((px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8);
  const r = await invoke<{ text?: string }>('plugin:ultronvoice|qr', { gray: btoa(gray), width: n });
  return r?.text ?? '';
}

// ------------------------------------------------------------------- cameras
export type Cam = 'back' | 'front' | 'both';

/** "open the front camera", "use both cameras", "flip the camera", "exit vision": which one, or null. */
export function cameraCommand(said: string, now: Cam): Cam | 'on' | 'off' | null {
  const s = said
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(ultron|please|the|my|to|mode|now)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(exit|close|stop|end|turn off) (vision|cameras?)$/.test(s)) return 'off';
  if (/^(flip|switch|change) cameras?$/.test(s)) return now === 'back' ? 'front' : 'back';
  const m = s.match(/^(?:(?:open|start|turn on|switch|use|show) )?(back|rear|front|selfie|both|dual) cameras?$/);
  if (m) return /front|selfie/.test(m[1]) ? 'front' : /both|dual/.test(m[1]) ? 'both' : 'back';
  return /^((open|start|turn on) (vision|camera)|vision)$/.test(s) ? 'on' : null;
}

type Msg = { role: string; content: string };
/** Standalone phone: put the camera picture into the last question (OpenAI image format). */
export function withImage(messages: Msg[], image: string | null): object[] {
  if (!image || !messages.length) return messages;
  const last = messages[messages.length - 1];
  const text =
    `${last.content}\n\n(This picture is what my phone camera sees right now. Answer from it. Name things exactly, ` +
    'read any text, and say so if you cannot tell. If two pictures are side by side, they are my back and front cameras.)';
  return [...messages.slice(0, -1), { role: last.role, content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }] }];
}

/** A camera that has just opened sends black pictures first. */
export function isBlack(px: Uint8ClampedArray): boolean {
  for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 36) return false;
  return true;
}

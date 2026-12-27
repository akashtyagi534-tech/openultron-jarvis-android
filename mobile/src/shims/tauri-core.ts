/**
 * Capacitor shim for the slice of `@tauri-apps/api/core` the HUD uses.
 *
 * The desktop/phone HUD was written for Tauri. On the Capacitor Android build
 * there is no Tauri IPC bridge, so this module implements the same `invoke`
 * and `Channel` surface on top of Capacitor plugins and the WebView:
 *
 *  - ultronvoice|listen / speak / stop  -> speech-recognition + text-to-speech
 *  - ultronvoice|qr                    -> jsQR on the camera frame
 *  - ultronbrain|cloud                 -> streaming fetch (CapacitorHttp fallback)
 *  - ultronbrain|gemma*                -> honestly unavailable on this build
 *  - everything else                  -> the PC/server commands, which need a link
 *
 * Anything that cannot work on the phone must throw a clear error; the app's
 * capability screen (lib/capabilities.ts) lists what is available where.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { Clipboard } from '@capacitor/clipboard';
import { Browser } from '@capacitor/browser';
import jsQR from 'jsqr';
import { SecureKeys } from '../plugins/secure-keys-plugin';
import { UltronAutomation } from '../plugins/automation';

type Args = Record<string, unknown>;

/** Same shape as Tauri's Channel: the native side calls onmessage. */
let channelSeq = 0;
export class Channel<T = unknown> {
  readonly id = ++channelSeq;
  onmessage?: (message: T) => void;
  send(message: T): void {
    this.onmessage?.(message);
  }
}

const isAndroid = () => Capacitor.getPlatform() === 'android';

// ---------------------------------------------------------------- voice
type SpeechResult = { text?: string };

function webListen(lang: string): Promise<string> {
  const Ctor = (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
    .SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  if (!Ctor) return Promise.reject(new Error('Speech recognition is not available here.'));
  const rec = new (Ctor as new () => {
    lang: string;
    interimResults: boolean;
    maxAlternatives: number;
    onresult: ((e: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
    onerror: ((e: { error?: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
  })();
  rec.lang = lang;
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  return new Promise<string>((resolve, reject) => {
    let done = false;
    rec.onresult = (e) => {
      done = true;
      resolve(e.results?.[0]?.[0]?.transcript ?? '');
    };
    rec.onerror = (e) => {
      done = true;
      reject(new Error(e.error || 'speech error'));
    };
    rec.onend = () => {
      if (!done) resolve('');
    };
    rec.start();
  });
}

async function listen(args: Args): Promise<SpeechResult> {
  const lang = typeof args.lang === 'string' ? args.lang : 'en-IN';
  if (!isAndroid()) return { text: await webListen(lang) };
  const perm = await SpeechRecognition.requestPermissions().catch(() => null);
  if (perm && perm.speechRecognition !== 'granted') {
    throw new Error('Microphone permission is needed to talk to Ultron.');
  }
  const avail = await SpeechRecognition.available().catch(() => ({ available: true }));
  // Our own bridge always creates the recognizer on the Android main looper and
  // resolves '' for silence / ERROR_NO_MATCH instead of throwing the repeated
  // "Didn't understand, please try again" error the community plugin surfaced.
  try {
    if (typeof UltronAutomation.listenOnce === 'function') {
      const r = await UltronAutomation.listenOnce({ lang });
      return { text: r?.text ?? '' };
    }
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    // Permission / availability errors are real; anything else falls through to
    // the community recognizer as a second chance.
    if (/permission|not available/i.test(m)) throw e;
  }
  if (!avail.available) throw new Error('Speech recognition is not available on this device.');
  try {
    const res = await SpeechRecognition.start({
      language: lang,
      maxResults: 1,
      partialResults: false,
      popup: false,
    });
    return { text: res?.matches?.[0] ?? '' };
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    // Silence and no-match are normal in a continuous loop, not user-facing errors.
    if (/didn't understand|no match|no speech|speech timeout|try again/i.test(m)) return { text: '' };
    throw e;
  }
}

let cachedTtsVoices: Array<{ name: string; lang: string }> | null = null;

async function pickAndroidVoiceIndex(lang: string, preferFemale?: boolean): Promise<number | undefined> {
  try {
    if (!cachedTtsVoices) {
      const res = await TextToSpeech.getSupportedVoices();
      cachedTtsVoices = Array.isArray(res?.voices)
        ? res.voices.map((v) => ({ name: `${v.name || ''} ${v.voiceURI || ''}`.toLowerCase(), lang: (v.lang || '').toLowerCase() }))
        : [];
    }
    if (!cachedTtsVoices.length) return undefined;
    const baseLang = lang.toLowerCase().split('-')[0];
    const femaleRe = /\b(female|woman|girl|sara|aditi|kalpana|heera|lekha|priya|kavya)\b|hi-in-x-hia|hi-in-x-hie|hin-ind-f|en-in-x-ena|en-in-x-enc/;
    const maleRe = /\b(male|man|boy|rishi|amit|deepak|rohan)\b|hi-in-x-hid|hi-in-x-hif|hin-ind-m|en-in-x-end|en-in-x-ene/;
    const wantRe = preferFemale ? femaleRe : maleRe;
    const sameLangMatch = cachedTtsVoices.findIndex((v) => v.lang.startsWith(baseLang) && wantRe.test(v.name));
    if (sameLangMatch >= 0) return sameLangMatch;
    if (preferFemale) {
      const anyFemale = cachedTtsVoices.findIndex((v) => femaleRe.test(v.name));
      if (anyFemale >= 0) return anyFemale;
    }
    const langOnly = cachedTtsVoices.findIndex((v) => v.lang.startsWith(baseLang));
    return langOnly >= 0 ? langOnly : undefined;
  } catch {
    return undefined;
  }
}

async function speak(args: Args): Promise<void> {
  const text = String(args.text ?? '');
  if (!text) return;
  const lang = typeof args.lang === 'string' ? args.lang : 'en-IN';
  const rate = typeof args.rate === 'number' && Number.isFinite(args.rate) ? Math.min(1.3, Math.max(0.7, args.rate)) : 0.98;
  const pitch = typeof args.pitch === 'number' && Number.isFinite(args.pitch) ? Math.min(1.35, Math.max(0.65, args.pitch)) : 1.0;
  const preferFemale = args.preferFemale === true;
  if (!isAndroid()) {
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      u.rate = rate;
      u.pitch = pitch;
      window.speechSynthesis.speak(u);
    }
    return;
  }
  const voiceIdx = await pickAndroidVoiceIndex(lang, preferFemale);
  await TextToSpeech.speak({
    text,
    lang,
    rate,
    pitch,
    volume: 1.0,
    ...(voiceIdx !== undefined ? { voice: voiceIdx } : {}),
  });
}

async function stopVoice(): Promise<void> {
  await Promise.allSettled([
    isAndroid() ? TextToSpeech.stop() : Promise.resolve(),
    isAndroid() ? SpeechRecognition.stop() : Promise.resolve(),
    !isAndroid() && 'speechSynthesis' in window ? Promise.resolve(window.speechSynthesis.cancel()) : Promise.resolve(),
  ]);
}

async function readQr(args: Args): Promise<SpeechResult> {
  const gray = atob(String(args.gray ?? ''));
  const width = Number(args.width ?? 0);
  if (!width || gray.length < width * width) return { text: '' };
  const rgba = new Uint8ClampedArray(width * width * 4);
  for (let i = 0; i < width * width; i++) {
    const v = gray.charCodeAt(i);
    rgba[i * 4] = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  return { text: jsQR(rgba, width, width)?.data ?? '' };
}

// ---------------------------------------------------------------- brain
const aborters = new Set<AbortController>();

function extractHttpError(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : raw ? JSON.stringify(raw) : '';
  if (!s) return '';
  try {
    const j = JSON.parse(s) as { error?: { message?: string } | string; message?: string; detail?: string };
    const m = (typeof j.error === 'string' ? j.error : j.error?.message) || j.message || j.detail || '';
    if (m) return String(m).replace(/\s+/g, ' ').trim().slice(0, 160);
  } catch {
    /* plain text error */
  }
  return s.replace(/\s+/g, ' ').slice(0, 160);
}

async function nativePost(url: string, key: string, body: string): Promise<string> {
  // Force non-streaming JSON for CapacitorHttp so responses come back intact
  // without SSE chunk fragmentation (e.g. NVIDIA NIM CORS bypass on Android).
  let payload = body;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') payload = JSON.stringify({ ...parsed, stream: false });
  } catch {
    /* leave body as-is */
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${key}`,
    ...(url.includes('openrouter.ai')
      ? {
          'HTTP-Referer': 'https://github.com/akashtyagi534-tech/openultron-jarvis-android',
          'X-Title': 'Ultron Mobile',
        }
      : {}),
  };
  const res = await CapacitorHttp.post({
    url,
    headers,
    data: payload,
    responseType: 'text',
    connectTimeout: 30_000,
    readTimeout: 120_000,
  });
  if (res.status < 200 || res.status >= 300) {
    const detail = extractHttpError(res.data);
    throw new Error(detail ? `${res.status}: ${detail}` : String(res.status));
  }
  return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
}

/** Stream one cloud answer back through the Channel, like BrainPlugin.kt did. */
async function streamCloud(args: Args): Promise<void> {
  const url = String(args.url ?? '');
  const key = String(args.key ?? '');
  const body = String(args.body ?? '');
  const ch = args.onData as Channel<{ text?: string; end?: boolean }> | undefined;
  const ac = new AbortController();
  aborters.add(ac);
  let httpAuthFailed = false;
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
      ...(url.includes('openrouter.ai')
        ? {
            'HTTP-Referer': 'https://github.com/akashtyagi534-tech/openultron-jarvis-android',
            'X-Title': 'Ultron Mobile',
          }
        : {}),
    };
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: ac.signal,
    });
    if (!res.ok) {
      const detail = extractHttpError(await res.text().catch(() => ''));
      if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410 || res.status === 429) {
        httpAuthFailed = true;
      }
      throw new Error(detail ? `${res.status}: ${detail}` : String(res.status));
    }
    if (!res.body) throw new Error('The AI sent an empty answer.');
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      ch?.send({ text: value });
    }
    ch?.send({ end: true });
  } catch (e) {
    if (ac.signal.aborted || (e as Error).name === 'AbortError') {
      ch?.send({ end: true });
      return;
    }
    if (httpAuthFailed) throw e;
    // The WebView refused the request (CORS) or the network hiccuped: retry
    // once through Android's native HTTP stack (non-streaming JSON).
    const text = await nativePost(url, key, body);
    ch?.send({ text });
    ch?.send({ end: true });
  } finally {
    aborters.delete(ac);
  }
}

function abortAi(): void {
  for (const a of aborters) a.abort();
  aborters.clear();
}

const KEY_PAGES: Record<string, string> = {
  groq: 'https://console.groq.com/keys',
  nvidia: 'https://build.nvidia.com/models',
  openrouter: 'https://openrouter.ai/keys',
  google: 'https://aistudio.google.com/apikey',
  claude: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
};

async function openPage(args: Args): Promise<void> {
  const url = KEY_PAGES[String(args.page ?? '')] ?? 'https://openrouter.ai/keys';
  if (isAndroid()) await Browser.open({ url });
  else window.open(url, '_blank', 'noopener');
}

async function pasteText(): Promise<SpeechResult> {
  const { value } = await Clipboard.read();
  return { text: value ?? '' };
}

// ---------------------------------------------------------------- PC commands
async function pcFetch(args: Args, path: string, init?: RequestInit): Promise<unknown> {
  const base = String(args.apiUrl ?? '').replace(/\/+$/, '');
  if (!base) throw new Error('Connect to your PC first: this needs the Ultron server running there.');
  const res = await fetch(`${base}${path}`, init);
  if (!res.ok) throw new Error(`Your PC answered ${res.status}.`);
  return res.json();
}

/** Native-only commands from the desktop shell, mapped to an honest answer. */
async function desktopCommand(cmd: string, args: Args): Promise<unknown> {
  switch (cmd) {
    case 'get_api_base':
      return '';
    case 'get_setup_status':
      return null;
    case 'get_inference_source':
      return { kind: 'ollama' };
    case 'set_inference_source':
    case 'reset_inference_source':
      throw new Error('The AI source is set up on the PC/server, not on the phone.');
    case 'start_backend':
      throw new Error('The Ultron backend runs on your PC. Link this phone to it in Settings.');
    case 'pull_ollama_model':
    case 'delete_ollama_model':
      throw new Error('Ollama models live on your PC. Manage them from the Ultron app there.');
    case 'check_health':
      return true;
    case 'fetch_models':
      throw new Error('Local models are on your PC.');
    case 'speech_health':
      return { available: true, backend: isAndroid() ? 'android' : 'web' };
    case 'transcribe_audio':
      throw new Error('Audio transcription runs on your PC. Link to it, or use voice input directly.');
    case 'fetch_energy':
      return pcFetch(args, '/v1/telemetry/energy');
    case 'fetch_telemetry':
      return pcFetch(args, '/v1/telemetry/stats');
    case 'fetch_traces':
      return pcFetch(args, `/v1/traces?limit=${Number(args.limit ?? 50)}`);
    case 'fetch_trace':
      return pcFetch(args, `/v1/traces/${encodeURIComponent(String(args.traceId ?? args.id ?? ''))}`);
    case 'get_overlay_conversation':
      return null;
    case 'get_cloud_key_status': {
      const { keys } = await SecureKeys.keys();
      const rows = await Promise.all(
        keys.map(async (key) => ({ key, set: !!(await SecureKeys.get({ key })).value })),
      );
      return rows;
    }
    case 'save_cloud_key': {
      const keyName = String(args.keyName ?? '');
      const keyValue = String(args.keyValue ?? '');
      if (!keyName) throw new Error('Which key?');
      if (keyValue) await SecureKeys.set({ key: keyName, value: keyValue });
      else await SecureKeys.remove({ key: keyName });
      return undefined;
    }
    default:
      throw new Error(`"${cmd}" is not available on Android in this build.`);
  }
}

// ---------------------------------------------------------------- invoke
export async function invoke<T>(cmd: string, args: Args = {}): Promise<T> {
  switch (cmd) {
    case 'plugin:ultronvoice|listen':
      return (await listen(args)) as T;
    case 'plugin:ultronvoice|speak':
      await speak(args);
      return undefined as T;
    case 'plugin:ultronvoice|stop':
      await stopVoice();
      return undefined as T;
    case 'plugin:ultronvoice|qr':
      return (await readQr(args)) as T;
    case 'plugin:ultronbrain|cloud':
      await streamCloud(args);
      return undefined as T;
    case 'plugin:ultronbrain|aistop':
      abortAi();
      return undefined as T;
    case 'plugin:ultronbrain|gemmastatus':
      // No on-device model in the Capacitor build. The UI hides Gemma when
      // the state is 'none' (see PhoneSetup / capability notes).
      return { state: 'none', done: 0, lowMemory: false } as T;
    case 'plugin:ultronbrain|gemmawarm':
      return undefined as T;
    case 'plugin:ultronbrain|gemma':
    case 'plugin:ultronbrain|gemmaget':
    case 'plugin:ultronbrain|gemmadelete':
      throw new Error('The on-phone Gemma model is not part of this build. Use a free AI key or link your PC.');
    case 'plugin:ultronbrain|open':
      await openPage(args);
      return undefined as T;
    case 'plugin:ultronbrain|paste':
      return (await pasteText()) as T;
    default:
      return (await desktopCommand(cmd, args)) as T;
  }
}

/** True when the code is running inside a Capacitor native shell. */
export const isNativeShell = (): boolean => Capacitor.isNativePlatform();

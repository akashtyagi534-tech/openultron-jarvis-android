/**
 * The hands-free loop: the native "Jarvis" listener sends a phrase here, the
 * command parser turns it into an intent, the agent executor acts, and the
 * reply is spoken before going back to listening.
 *
 * Destructive/external actions (sending a WhatsApp message) stop at a spoken
 * confirmation: "Bhej doon?" -> "haan" / "nahi", or the matching buttons in the
 * Voice Orb tab (tap confirmation).
 *
 * A single instance lives for the whole WebView session so closing the sheet
 * does not stop a running listener.
 */
import type { PluginListenerHandle } from '@capacitor/core';
import { UltronAutomation } from '../../plugins/automation';
import { runIntent } from '../agent/executor';
import { loadJarvisSettings } from '../jarvis-settings';
import { parseCommand, yesNo } from './commands';

export type LoopStateName = 'off' | 'listening' | 'thinking' | 'confirming';

export type Turn = { id: number; who: 'you' | 'jarvis' | 'system'; text: string; at: number };

export type LoopState = {
  state: LoopStateName;
  heard?: string;
  reply?: string;
  pending?: 'sendWhatsApp';
  turns: Turn[];
};

export type JarvisStatus = { running: boolean; wakeWord: boolean; lastHeard: string };

const short = (s: string, n = 220): string => (s.length > n ? `${s.slice(0, n)}…` : s);

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class VoiceLoop {
  private running = false;
  private wake = true;
  private handle?: PluginListenerHandle;
  private pending?: 'sendWhatsApp';
  private listeners = new Set<(s: LoopState) => void>();
  private current: LoopState = { state: 'off', turns: [] };
  private nextTurnId = 1;

  get isRunning(): boolean {
    return this.running;
  }

  getState(): LoopState {
    return this.current;
  }

  subscribe(fn: (s: LoopState) => void): () => void {
    this.listeners.add(fn);
    fn(this.current);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private set(patch: Partial<LoopState>): void {
    this.current = { ...this.current, ...patch };
    for (const fn of this.listeners) fn(this.current);
  }

  private turn(who: Turn['who'], text: string): void {
    const t = text.trim();
    if (!t) return;
    const turns = [...this.current.turns, { id: this.nextTurnId++, who, text: t, at: Date.now() }].slice(-40);
    this.set({ turns });
  }

  private clearTurns(): void {
    this.set({ turns: [] });
  }

  private async attach(): Promise<void> {
    if (this.handle) return;
    this.handle = await UltronAutomation.addListener('voiceCommand', (e) => {
      void this.handleUtterance(e.text);
    });
  }

  private async detach(): Promise<void> {
    const h = this.handle;
    this.handle = undefined;
    await h?.remove().catch(() => undefined);
  }

  async start(wakeWord = true): Promise<void> {
    if (this.running) return;
    this.wake = wakeWord;
    await UltronAutomation.startJarvis({ wakeWord });
    this.running = true;
    await this.attach();
    this.set({ state: 'listening' });
    this.turn('system', wakeWord ? 'Hands-free on. Bolo "Jarvis …".' : 'Hands-free on. Bas bolo.');
  }

  async stop(): Promise<void> {
    this.running = false;
    this.pending = undefined;
    await this.detach();
    await UltronAutomation.stopJarvis().catch(() => undefined);
    this.set({ state: 'off', pending: undefined });
    this.turn('system', 'Hands-free off.');
  }

  async setWakeWord(on: boolean): Promise<void> {
    this.wake = on;
    await UltronAutomation.setWakeWord({ on }).catch(() => undefined);
  }

  /**
   * Sync with the native service (it may still be running after a WebView
   * reload). Returns null when the bridge is unavailable (browser / tests).
   */
  async refresh(): Promise<JarvisStatus | null> {
    try {
      const st = await UltronAutomation.jarvisStatus();
      this.wake = st.wakeWord;
      if (st.running && !this.running) {
        this.running = true;
        await this.attach();
        this.set({ state: this.pending ? 'confirming' : 'listening' });
      } else if (!st.running && this.running) {
        this.running = false;
        this.pending = undefined;
        await this.detach();
        this.set({ state: 'off', pending: undefined });
      }
      return st;
    } catch {
      return null;
    }
  }

  private async say(text: string): Promise<void> {
    if (!text) return;
    const { speakNative } = await import('../phone');
    // With the wake word on, our own speech has no "Jarvis", so the native
    // recognizer ignores it. Without a wake word it could loop on our TTS:
    // pause listening while speaking, then resume.
    const pause = this.running && !this.wake;
    if (pause) await UltronAutomation.stopJarvis().catch(() => undefined);
    try {
      await speakNative(short(text, 600), loadJarvisSettings().ttsLang).catch(() => undefined);
    } finally {
      if (pause && this.running) await UltronAutomation.startJarvis({ wakeWord: false }).catch(() => undefined);
    }
  }

  /** Voice or typed input while the loop is running (native event path). */
  async handleUtterance(raw: string): Promise<void> {
    if (!this.running) return;
    await this.process(raw);
  }

  /** Typed test commands from the dashboard: work whether the loop is on or off. */
  async runText(raw: string): Promise<void> {
    await this.process(raw);
  }

  private async process(raw: string): Promise<void> {
    const text = raw.trim();
    if (!text) return;
    this.turn('you', text);
    this.set({ state: 'thinking', heard: text, reply: '' });
    try {
      if (this.pending) {
        const yn = yesNo(text);
        if (yn === 'unknown') {
          const ask = 'Haan ya nahi? Bhejna hai?';
          await this.say(ask);
          this.set({ state: 'confirming', heard: text, reply: ask });
          return;
        }
        await this.confirmPending(yn === 'yes', true);
        return;
      }

      // Optional speaker verification: only meaningful when a PC is linked
      // and a voice was learned there. Native hands-free audio has no PCM, so
      // the server's fail-open path applies (it never blocks on missing audio).
      const prefs = loadJarvisSettings();
      if (prefs.speakerVerify) {
        const { isSynced } = await import('../phone');
        if (isSynced()) {
          const { checkNoAudio } = await import('../voiceCheck');
          const verdict = await checkNoAudio().catch(() => ({ owner: true, short: false }));
          if (!verdict.owner) {
            const msg = 'Aawaz aapki nahi lag rahi, isliye command ignore kiya.';
            this.turn('system', msg);
            await this.say(msg);
            this.set({ state: this.running ? 'listening' : 'off', heard: text, reply: msg });
            return;
          }
        }
      }

      const reply = await runIntent(parseCommand(text), {
        onStatus: (s) => this.set({ state: 'thinking', heard: text, reply: s }),
      });
      if (reply.pending) this.pending = reply.pending;
      this.turn('jarvis', reply.text);
      await this.say(reply.text);
      this.set({
        state: reply.pending ? 'confirming' : this.running ? 'listening' : 'off',
        heard: text,
        reply: reply.text,
        pending: this.pending,
      });
    } catch (e) {
      const m = errMsg(e);
      this.turn('system', `Nahi ho paya: ${short(m, 240)}`);
      await this.say(`Sorry, ye nahi ho paya: ${short(m, 200)}`);
      this.set({ state: this.running ? 'listening' : 'off', reply: m });
    }
  }

  /**
   * Tap or voice confirmation for the pending WhatsApp send. This is the only
   * place that calls whatsappSend for the agent flow.
   */
  async confirmPending(ok: boolean, spoken = false): Promise<void> {
    if (!this.pending) return;
    this.pending = undefined;
    const doneState: LoopStateName = this.running ? 'listening' : 'off';
    if (!ok) {
      const msg = 'Theek hai, nahi bheja. Message WhatsApp me draft me khula hai.';
      this.turn('jarvis', msg);
      await this.say(msg);
      this.set({ state: doneState, pending: undefined, reply: msg });
      return;
    }
    try {
      await UltronAutomation.whatsappSend();
      const msg = 'Bhej diya.';
      this.turn('jarvis', msg);
      await this.say(msg);
      this.set({ state: doneState, pending: undefined, reply: msg });
    } catch (e) {
      const m = errMsg(e);
      this.turn('system', `Send nahi hua: ${short(m, 240)}`);
      await this.say(`Send nahi hua: ${short(m, 180)}`);
      this.set({ state: doneState, pending: undefined, reply: m });
    }
  }

  /** Orb-tap / dashboard fallback: one shot with Android's own recognizer. */
  async pushToTalk(): Promise<void> {
    const { listenOnce } = await import('../phone');
    this.set({ state: 'listening' });
    try {
      const text = await listenOnce(loadJarvisSettings().ttsLang);
      if (text) await this.process(text);
      else this.set({ state: this.running ? 'listening' : 'off' });
    } catch (e) {
      const m = errMsg(e);
      this.turn('system', `Mic nahi chala: ${short(m, 200)}`);
      this.set({ state: this.running ? 'listening' : 'off', reply: m });
    }
  }

  clearTranscript(): void {
    this.clearTurns();
  }
}

/** The one loop for this WebView session. */
export const voiceLoop = new VoiceLoop();

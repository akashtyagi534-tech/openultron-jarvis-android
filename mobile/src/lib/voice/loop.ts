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
import { runIntent, type PendingAction } from '../agent/executor';
import { loadJarvisSettings, type ListenMode } from '../jarvis-settings';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { stripVendorSelfIntro } from '../identity';
import { speakAsAgent } from '../elevenlabs';
import { getActiveAgentId, getAgent, type AgentId } from '../agents/registry';
import { parseCommand, yesNo } from './commands';

export type LoopStateName = 'off' | 'listening' | 'thinking' | 'confirming';

export type Turn = { id: number; who: 'you' | 'jarvis' | 'system'; text: string; at: number };

export type LoopState = {
  state: LoopStateName;
  heard?: string;
  reply?: string;
  pending?: PendingAction;
  turns: Turn[];
};

export type JarvisStatus = {
  running: boolean;
  wakeWord: boolean;
  lastHeard: string;
  listenMode?: ListenMode;
  assistantName?: string;
};

const short = (s: string, n = 220): string => (s.length > n ? `${s.slice(0, n)}…` : s);

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class VoiceLoop {
  private running = false;
  private wake = true;
  private handle?: PluginListenerHandle;
  private pending?: PendingAction;
  private activeAgent: AgentId = getActiveAgentId();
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

  /** Mirror the current line onto the pass-through floating HUD overlay. */
  private overlay(line: string): void {
    try {
      const prefs = loadJarvisSettings();
      const agent = getAgent(getActiveAgentId());
      void UltronAutomation.updateOverlay({
        title: agent.name || prefs.assistantName,
        line: short(line, 160),
        color: agent.accent,
        visible: !!line.trim(),
      }).catch(() => undefined);
    } catch {
      /* browser/tests: overlay bridge is not there */
    }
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

  private nativeOpts() {
    const prefs = loadJarvisSettings();
    return { wakeWord: this.wake, listenMode: prefs.listenMode, assistantName: prefs.assistantName };
  }

  async start(wakeWord = true): Promise<void> {
    if (this.running) return;
    this.wake = wakeWord;
    const prefs = loadJarvisSettings();
    await UltronAutomation.startJarvis(this.nativeOpts());
    this.running = true;
    await this.attach();
    this.set({ state: 'listening' });
    const name = prefs.assistantName;
    const msg =
      prefs.listenMode === 'SHAKE'
        ? `Shake mode on. Phone ko do baar hilao, phir bolo (8 second window).`
        : prefs.listenMode === 'QUIET'
          ? wakeWord
            ? `Quiet mode on. Bolo "${name} …", bolne par sununga.`
            : 'Quiet mode on. Bas bolo.'
          : wakeWord
            ? `Hands-free on. Bolo "${name} …".`
            : 'Hands-free on. Bas bolo.';
    this.turn('system', msg);
    this.overlay(msg);
  }

  async stop(): Promise<void> {
    this.running = false;
    this.pending = undefined;
    await this.detach();
    await UltronAutomation.stopJarvis().catch(() => undefined);
    this.set({ state: 'off', pending: undefined });
    this.turn('system', 'Hands-free off.');
    this.overlay('');
  }

  async setWakeWord(on: boolean): Promise<void> {
    this.wake = on;
    await UltronAutomation.setWakeWord({ on }).catch(() => undefined);
  }

  async setListenMode(mode: ListenMode): Promise<void> {
    await UltronAutomation.setListenMode({ mode }).catch(() => undefined);
  }

  async setAssistantName(name: string): Promise<void> {
    await UltronAutomation.setAssistantName({ name }).catch(() => undefined);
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

  private async say(text: string, agentId?: AgentId): Promise<void> {
    if (!text) return;
    const prefs = loadJarvisSettings();
    const safe = stripVendorSelfIntro(short(text, 600), prefs.assistantName);
    const speaker = agentId ?? getActiveAgentId();
    await speakAsAgent(safe, speaker, prefs.ttsLang).catch(() => undefined);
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
    // Bare wake word from native JarvisVoiceService: instant ack + 8s active window.
    if (text === '__WAKE__') {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      const ack = `Haan bolo, ${owner}`;
      const active = getActiveAgentId();
      this.overlay(ack);
      this.set({ state: 'listening', reply: ack });
      await this.say(ack, active);
      return;
    }
    this.turn('you', text);
    this.overlay(`You: ${text}`);
    this.set({ state: 'thinking', heard: text, reply: '' });
    void UltronAutomation.setVoiceState?.({ state: 'THINKING' })?.catch(() => undefined);
    try {
      const prefs = loadJarvisSettings();
      if (this.pending) {
        const yn = yesNo(text, prefs.assistantName);
        if (yn === 'unknown') {
          const ask = 'Haan ya nahi? Bhejna hai?';
          await this.say(ask);
          this.set({ state: 'confirming', heard: text, reply: ask });
          return;
        }
        await this.confirmPending(yn === 'yes', true);
        return;
      }

      const reply = await runIntent(parseCommand(text, { assistantName: prefs.assistantName }), {
        onStatus: (s) => this.set({ state: 'thinking', heard: text, reply: s }),
        onCameraAsk: (ask) => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('ultron:camera-ask', { detail: { ask } }));
          }
        },
      });
      if (reply.agent) this.activeAgent = reply.agent;
      if (reply.pending) this.pending = reply.pending;
      const safeText = stripVendorSelfIntro(reply.text, prefs.assistantName);
      this.turn('jarvis', safeText);
      this.overlay(safeText);
      await this.say(safeText, reply.agent ?? getActiveAgentId());
      const nextState: LoopStateName = reply.pending ? 'confirming' : this.running ? 'listening' : 'off';
      this.set({
        state: nextState,
        heard: text,
        reply: safeText,
        pending: this.pending,
      });
      void UltronAutomation.setVoiceState?.({ state: this.running ? 'LISTENING' : 'IDLE' })?.catch(() => undefined);
    } catch (e) {
      const m = errMsg(e);
      this.turn('system', `Nahi ho paya: ${short(m, 240)}`);
      this.overlay(`Error: ${short(m, 120)}`);
      await this.say(`Sorry, ye nahi ho paya: ${short(m, 200)}`);
      this.set({ state: this.running ? 'listening' : 'off', reply: m });
    }
  }

  /**
   * Tap or voice confirmation for pending WhatsApp/Instagram sends or posts.
   * This is the only place outbound sends run inside the voice loop.
   */
  async confirmPending(ok: boolean, _spoken = false): Promise<void> {
    if (!this.pending) return;
    const action = this.pending;
    this.pending = undefined;
    const doneState: LoopStateName = this.running ? 'listening' : 'off';
    if (!ok) {
      if (action === 'placeCall' || action === 'sendSms') {
        const { consumePendingComms } = await import('../comms/pendingComms');
        consumePendingComms();
        const msg = action === 'placeCall' ? 'Theek hai, call nahi lagaya.' : 'Theek hai, SMS nahi bheja.';
        this.turn('jarvis', msg);
        this.overlay(msg);
        await this.say(msg, getActiveAgentId());
        this.set({ state: doneState, pending: undefined, reply: msg });
        return;
      }
      const where = action === 'sendWhatsApp' ? 'WhatsApp' : 'Instagram';
      const msg = `Theek hai, nahi bheja. Draft ${where} me khula rakha hai.`;
      this.turn('jarvis', msg);
      this.overlay(msg);
      await this.say(msg, getActiveAgentId());
      this.set({ state: doneState, pending: undefined, reply: msg });
      return;
    }
    try {
      let msg = 'Bhej diya.';
      if (action === 'sendWhatsApp') {
        await UltronAutomation.whatsappSend();
      } else if (action === 'sendInstagram') {
        await UltronAutomation.instagramSend();
        msg = 'Instagram par bhej diya.';
      } else if (action === 'sendDelegation') {
        await UltronAutomation.pressSend();
        msg = 'Instruction bhej di Boss.';
      } else if (action === 'publishReel') {
        await UltronAutomation.tap({ text: 'Publish' })
          .catch(() => UltronAutomation.tap({ text: 'Share' }))
          .catch(() => UltronAutomation.tap({ text: 'Post' }));
        msg = 'Publish / Share tap kar diya.';
      } else if (action === 'placeCall') {
        const { consumePendingComms } = await import('../comms/pendingComms');
        const { CallsSms } = await import('../../plugins/calls-sms');
        const draft = consumePendingComms();
        if (!draft || draft.kind !== 'placeCall') {
          msg = 'Pending call details nahi mile.';
        } else {
          const res = await CallsSms.dialOrCall({ number: draft.number, direct: true });
          msg = res.mode === 'call' ? `${draft.name} ko call laga raha hoon.` : `${draft.name} ka number dialer me khol diya.`;
        }
      } else if (action === 'sendSms') {
        const { consumePendingComms } = await import('../comms/pendingComms');
        const { CallsSms } = await import('../../plugins/calls-sms');
        const draft = consumePendingComms();
        if (!draft || draft.kind !== 'sendSms') {
          msg = 'Pending SMS details nahi mile.';
        } else {
          const res = await CallsSms.sendSms({ number: draft.number, body: draft.body, direct: true });
          msg = res.mode === 'sent' ? `${draft.name} ko SMS bhej diya.` : `${draft.name} ka SMS draft khol diya.`;
        }
      } else {
        await UltronAutomation.tap({ text: 'Share' }).catch(() => UltronAutomation.tap({ text: 'Post' }));
        msg = 'Instagram share tap kar diya.';
      }
      this.turn('jarvis', msg);
      this.overlay(msg);
      await this.say(msg, getActiveAgentId());
      this.set({ state: doneState, pending: undefined, reply: msg });
    } catch (e) {
      const m = errMsg(e);
      this.turn('system', `Send nahi hua: ${short(m, 240)}`);
      this.overlay(`Send nahi hua: ${short(m, 120)}`);
      await this.say(`Send nahi hua: ${short(m, 180)}`, getActiveAgentId());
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
      this.overlay(`Mic nahi chala: ${short(m, 120)}`);
      this.set({ state: this.running ? 'listening' : 'off', reply: m });
    }
  }

  clearTranscript(): void {
    this.clearTurns();
  }
}

/** The one loop for this WebView session. */
export const voiceLoop = new VoiceLoop();

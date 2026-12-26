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
import { UltronAutomation, type TargetApp } from '../../plugins/automation';
import { runIntent, type PendingAction } from '../agent/executor';
import { stopVisualAgent } from '../agent/visualAgent';
import { finalizePendingFulfillment, setPendingFulfillment, strictConfirmation } from '../agent/fulfillment';
import { setPendingRepeatTap, startPendingRepeatTap, stopRepeatTapAutomation } from '../agent/repeatTap';
import {
  cancelRiskyCountdown,
  matchEarlyStartSafeOpen,
  runRiskyCountdown,
} from '../agent/stardiveControls';
import { matchLocalCommand } from './localRouter';
import { executeLocalAction } from './localActions';
import { releaseJsWakeLock } from './screenPower';
import { loadJarvisSettings, type ListenMode } from '../jarvis-settings';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { stripVendorSelfIntro } from '../identity';
import { speakAsAgent, stopAgentSpeech } from '../elevenlabs';
import { getActiveAgentId, getAgent, type AgentId } from '../agents/registry';
import { parseCommand, yesNo } from './commands';
import { autocorrectTranscriptText } from './autocorrect';
import { transliterateDevanagariToHinglish } from './transliterate';
import {
  clearIncidentOnSuccess,
  createProChecklist,
  fromNativeIncident,
  nextFallbackStrategy,
  recordIncident,
  selectExecutionProfile,
  updateProChecklistStep,
  verifyProFinalGoal,
  type ExecutionIncident,
  type ExecutionProfile,
  type ProChecklistState,
} from '../orchestrator';

/** `standby` = passive offline AudioRecord wake-word/VAD gate (mic indicator quiet). */
export type LoopStateName = 'off' | 'standby' | 'listening' | 'thinking' | 'confirming';

export type Turn = { id: number; who: 'you' | 'jarvis' | 'system'; text: string; at: number };

export type LoopState = {
  state: LoopStateName;
  heard?: string;
  reply?: string;
  pending?: PendingAction;
  turns: Turn[];
  profile?: ExecutionProfile;
  incident?: ExecutionIncident | null;
  checklist?: ProChecklistState | null;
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

const ACCESSIBILITY_JUNK_RE =
  /\b(?:radio\s*group|unselected|not\s*selected|checkbox|switch|toggle|tab\s*\d?|button|all\s*filter|filter|unread|99\+|notifications?|content\s*description|view\s*id|clickable|scrollable|editable|enabled|disabled|selected)\b/i;

/** True when text looks like a raw accessibility label dump instead of a human reply. */
export function isAccessibilityLabelJunk(text: string): boolean {
  const raw = (text || '').trim();
  if (!raw) return false;
  const hits = raw.match(new RegExp(ACCESSIBILITY_JUNK_RE.source, 'gi')) || [];
  const tokens = raw.split(/\s+/).filter(Boolean);
  if (/^(?:radio\s*group|all\s*filter|99\+)/i.test(raw)) return true;
  return hits.length >= 2 || (hits.length >= 1 && tokens.length > 24);
}

/**
 * Never read raw accessibility label dumps aloud. Keeps short clean status
 * lines and final results intact; strips junk label lines from screen dumps.
 */
export function cleanSpokenReply(text: string, maxLen = 320): string {
  const raw = (text || '').replace(/\r/g, '').trim();
  if (!raw) return '';
  if (!isAccessibilityLabelJunk(raw)) return short(raw.replace(/\s+/g, ' '), maxLen);
  const lines = raw
    .split(/\n+/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(
      (l) =>
        l.length >= 2 &&
        l.length <= 140 &&
        !isAccessibilityLabelJunk(l) &&
        !/^[•\-–—\d\s+.,:;()/]+$/.test(l) &&
        !/^(?:all|chat|chats|status|updates|calls|communities)$/i.test(l),
    );
  return lines.length ? short(lines.slice(0, 2).join('. '), maxLen) : '';
}

export class VoiceLoop {
  private running = false;
  private wake = true;
  private handle?: PluginListenerHandle;
  private partialHandle?: PluginListenerHandle;
  private bargeInHandle?: PluginListenerHandle;
  private liveHandle?: PluginListenerHandle;
  private lastEarlyOpen = { app: '', at: 0 };
  private lastProcessed = { text: '', at: 0 };
  private lastWakeAt = 0;
  private pending?: PendingAction;
  private activeAgent: AgentId = getActiveAgentId();
  private activeIncident: ExecutionIncident | null = null;
  private activeChecklist: ProChecklistState | null = null;
  private activeProfile: ExecutionProfile = 'flash';
  private listeners = new Set<(s: LoopState) => void>();
  private current: LoopState = { state: 'off', turns: [], profile: 'flash', incident: null, checklist: null };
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
    try {
      this.partialHandle = await UltronAutomation.addListener('voicePartial', (e) => {
        void this.handlePartialTranscript(e.text);
      });
    } catch {
      this.partialHandle = undefined;
    }
    try {
      // Continuous full-duplex barge-in: user started talking while TTS was playing.
      this.bargeInHandle = await UltronAutomation.addListener('bargeIn', () => {
        stopAgentSpeech();
        this.overlay('Sun raha hoon…');
        if (this.running) this.set({ state: 'listening' });
      });
    } catch {
      this.bargeInHandle = undefined;
    }
    try {
      // Pro Mode live queue status: short "Step 2/5: ..." line on overlay/HUD.
      this.liveHandle = await UltronAutomation.addListener('liveStatus', (e) => {
        const line = (e?.status || '').trim();
        if (!line) return;
        this.overlay(line);
        if (!e.done) this.set({ state: this.running ? 'thinking' : 'off', reply: line });
      });
    } catch {
      this.liveHandle = undefined;
    }
  }

  private async detach(): Promise<void> {
    const h = this.handle;
    const ph = this.partialHandle;
    const bh = this.bargeInHandle;
    const lh = this.liveHandle;
    this.handle = undefined;
    this.partialHandle = undefined;
    this.bargeInHandle = undefined;
    this.liveHandle = undefined;
    await h?.remove().catch(() => undefined);
    await ph?.remove().catch(() => undefined);
    await bh?.remove().catch(() => undefined);
    await lh?.remove().catch(() => undefined);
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
    // Passive standby: the native AudioRecord VAD gate waits silently; the
    // SpeechRecognizer starts only after wake word / speech trigger.
    this.set({ state: 'standby' });
    void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
    const name = prefs.assistantName;
    const msg =
      prefs.listenMode === 'SHAKE'
        ? `Shake mode on. Phone ko do baar hilao, phir bolo (8 second window).`
        : prefs.listenMode === 'QUIET'
          ? wakeWord
            ? `Quiet standby on. Bolo "${name} …".`
            : 'Quiet standby on. Bas bolo.'
          : wakeWord
            ? `Standby on. Bolo "${name} …".`
            : 'Standby on. Bas bolo.';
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
        this.set({ state: this.pending ? 'confirming' : 'standby' });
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
    // Only speak short clean status/final results — never raw accessibility label dumps.
    const safe = cleanSpokenReply(stripVendorSelfIntro(short(text, 600), prefs.assistantName), 600);
    if (!safe) return;
    const speaker = agentId ?? getActiveAgentId();
    await speakAsAgent(safe, speaker, prefs.ttsLang).catch(() => undefined);
  }

  /**
   * Early-start ONLY safe standalone app opens from a partial transcript
   * (e.g. `open "Maps"`, `open "Instagram"`). Typing and risky intents wait
   * until the final utterance completes.
   */
  async handlePartialTranscript(partial: string): Promise<boolean> {
    if (!this.running) return false;
    const hit = matchEarlyStartSafeOpen(partial);
    if (!hit) return false;
    const now = Date.now();
    if (this.lastEarlyOpen.app === hit.app && now - this.lastEarlyOpen.at < 6000) return false;
    this.lastEarlyOpen = { app: hit.app, at: now };
    try {
      if (hit.app === 'maps') {
        await UltronAutomation.openUrl({ url: 'https://maps.google.com' });
      } else {
        await UltronAutomation.openApp({ app: hit.app as TargetApp });
      }
      this.turn('system', `Early-start: ${hit.app} khol raha hoon…`);
      this.overlay(`Opening ${hit.app}…`);
      return true;
    } catch {
      return false;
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
    const rawText = raw.trim();
    if (!rawText) return;
    const nowMs = Date.now();
    // Native quiet sleep signal ("Jarvis off ho jao" / "So jao Jarvis" / "Stop listening").
    if (rawText === '__SLEEP__') {
      void releaseJsWakeLock();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ultron:voice-sleep'));
      void this.stop();
      return;
    }
    // Bare wake word from native JarvisVoiceService: instant ack + one-command follow-up window.
    if (rawText === '__WAKE__') {
      if (nowMs - this.lastWakeAt < 1200) return;
      this.lastWakeAt = nowMs;
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      const ack = `Haan bolo, ${owner}`;
      const active = getActiveAgentId();
      this.overlay(ack);
      this.set({ state: 'listening', reply: ack });
      await this.say(ack, active);
      if (this.running) {
        this.set({ state: 'standby' });
        void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
      }
      return;
    }
    // Levenshtein transcript middleware: correct STT typos / known entities before
    // instant-command and intent parsing.
    const text = autocorrectTranscriptText(rawText).trim();
    if (!text) return;
    // Ignore duplicate transcript/button events for the same request within 1.5s.
    const norm = text.toLowerCase().replace(/\s+/g, ' ');
    if (this.lastProcessed.text === norm && nowMs - this.lastProcessed.at < 1500) return;
    this.lastProcessed = { text: norm, at: nowMs };
    // Fast local router — runs BEFORE pending/LLM/web search. Scroll, nav,
    // active-app search/type and stop execute through AccessibilityService only;
    // replies are immediate short text with no TTS delay.
    const localAction = matchLocalCommand(text);
    if (localAction) {
      this.turn('you', text);
      if (localAction.kind === 'stop') {
        cancelRiskyCountdown();
        stopVisualAgent();
        stopRepeatTapAutomation();
        setPendingFulfillment(null);
        setPendingRepeatTap(null);
        stopAgentSpeech();
        if (this.pending === 'placeCall' || this.pending === 'sendSms') {
          const { consumePendingComms } = await import('../comms/pendingComms');
          consumePendingComms();
        }
        this.pending = undefined;
        this.activeIncident = null;
        this.activeChecklist = null;
        this.turn('system', 'Stopped.');
        this.overlay('Stopped.');
        this.set({
          state: this.running ? 'standby' : 'off',
          heard: text,
          reply: 'Stopped.',
          pending: undefined,
          incident: null,
          checklist: null,
        });
        void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
        return;
      }
      const profile: ExecutionProfile = selectExecutionProfile({
        command: text,
        stepsCount: localAction.kind === 'step_queue' ? localAction.steps.length : 1,
        hasMultiStep: localAction.kind === 'step_queue',
      });
      this.activeProfile = profile;
      if (localAction.kind === 'step_queue') {
        let checklist = createProChecklist(text, localAction.steps, localAction.contact ?? '');
        const result = await executeLocalAction(localAction);
        if (result.verification?.length) {
          for (const v of result.verification) {
            checklist = updateProChecklistStep(checklist, v.index, v.verified, {
              ...(v.evidence ? { evidence: v.evidence } : {}),
              strategy: v.strategy,
            });
          }
        } else {
          // If native bridge returned only ok/text (no per-step verification array),
          // mark steps strictly from result.ok so a failure never passes the final gate.
          for (let i = 0; i < checklist.items.length; i++) {
            checklist = updateProChecklistStep(checklist, i, result.ok, {
              evidence: result.ok ? result.text : (result.incident?.reason || result.text),
            });
          }
        }
        const finalCheck = verifyProFinalGoal(checklist, {
          ...(result.ok ? {} : { failReason: result.text }),
          ...(localAction.steps.some((s) => s.action === 'CLICK_SEND') && !result.ok ? { sent: false } : {}),
        });
        this.activeChecklist = finalCheck.checklist;
        let line = result.text;
        if (!finalCheck.passed || !result.ok) {
          const fromNative = fromNativeIncident(this.activeIncident, result.incident);
          this.activeIncident = fromNative ?? recordIncident(this.activeIncident, {
            step: localAction.kind,
            target: localAction.contact || localAction.app || 'step_queue',
            reason: finalCheck.message || result.text,
            kind: 'verify_failed',
            strategy: nextFallbackStrategy(this.activeIncident),
          });
          line = result.text || finalCheck.message;
        } else {
          this.activeIncident = clearIncidentOnSuccess(this.activeIncident).incident;
        }
        this.turn(finalCheck.passed && result.ok ? 'jarvis' : 'system', line);
        this.overlay(line);
        // Compound live queue speaks ONLY the short clean final result (statuses stay on overlay).
        await this.say(line);
        this.set({
          state: this.running ? 'standby' : 'off',
          heard: text,
          reply: line,
          profile: 'pro',
          incident: this.activeIncident,
          checklist: this.activeChecklist,
        });
        void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
        return;
      }
      // Flash Mode (default for simple/routine commands): zero extra planning overhead.
      const result = await executeLocalAction(localAction);
      const line = result.text;
      if (result.ok) {
        this.activeIncident = clearIncidentOnSuccess(this.activeIncident).incident;
      } else {
        this.activeIncident = recordIncident(this.activeIncident, {
          step: localAction.kind,
          target: localAction.kind === 'search_type' ? localAction.text : localAction.kind,
          reason: line,
          kind: 'exec_error',
          strategy: nextFallbackStrategy(this.activeIncident),
        });
      }
      this.activeChecklist = null;
      this.turn(result.ok ? 'jarvis' : 'system', line);
      this.overlay(line);
      this.set({
        state: this.running ? 'standby' : 'off',
        heard: text,
        reply: line,
        profile: 'flash',
        incident: this.activeIncident,
        checklist: null,
      });
      void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
      return;
    }
    this.turn('you', text);
    this.overlay(`You: ${text}`);
    this.set({ state: 'thinking', heard: text, reply: '' });
    void UltronAutomation.setVoiceState?.({ state: 'THINKING' })?.catch(() => undefined);
    try {
      const prefs = loadJarvisSettings();
      if (this.pending) {
        if (this.pending === 'fulfillmentOrder' || this.pending === 'startRepeatTap') {
          const gate = strictConfirmation(text);
          if (gate === 'ask') {
            const ask = 'Finalize karne ke liye sirf exact "OK" bolo, ya cancel ke liye "nahi" bolo.';
            await this.say(ask);
            void UltronAutomation.extendFollowUp?.({ durationSec: 20 })?.catch(() => undefined);
            this.set({ state: 'confirming', heard: text, reply: ask });
            return;
          }
          await this.confirmPending(gate === 'ok', true);
          return;
        }
        const yn = yesNo(text, prefs.assistantName);
        if (yn === 'unknown') {
          const ask = 'Haan ya nahi? Bhejna hai?';
          await this.say(ask);
          void UltronAutomation.extendFollowUp?.({ durationSec: 20 })?.catch(() => undefined);
          this.set({ state: 'confirming', heard: text, reply: ask });
          return;
        }
        await this.confirmPending(yn === 'yes', true);
        return;
      }

      // Offline Instant Command Router (native AccessibilityService): back/home/
      // reel/upar/send execute with zero LLM delay. handled=false -> Live Brain
      // (Gemini + Google Search grounding) via the normal intent/chat path.
      const offline = await UltronAutomation.offlineCommand?.({ text })?.catch(() => ({ handled: false as const }));
      if (offline?.handled) {
        if ('ok' in offline && offline.ok === false) {
          const nativeInc = 'incident' in offline ? offline.incident : null;
          this.activeIncident = fromNativeIncident(this.activeIncident, nativeInc) ?? recordIncident(this.activeIncident, {
            step: ('action' in offline && offline.action) || 'offline_command',
            target: text,
            reason: ('reason' in offline && offline.reason) || 'Action nahi ho paya.',
            kind: 'exec_error',
            strategy: nextFallbackStrategy(this.activeIncident),
          });
          const failMsg = ('reason' in offline && offline.reason) || 'Action nahi ho paya — kripya screen check karein.';
          this.turn('system', failMsg);
          this.overlay(failMsg);
          this.set({
            state: this.running ? 'standby' : 'off',
            heard: text,
            reply: failMsg,
            profile: 'flash',
            incident: this.activeIncident,
          });
          void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
          return;
        }
        this.activeIncident = clearIncidentOnSuccess(this.activeIncident).incident;
        const doneMsg = 'Ho gaya.';
        this.turn('jarvis', doneMsg);
        this.overlay(doneMsg);
        this.set({
          state: this.running ? 'standby' : 'off',
          heard: text,
          reply: doneMsg,
          profile: 'flash',
          incident: null,
        });
        void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
        return;
      }

      const parsed = parseCommand(text, { assistantName: prefs.assistantName });
      if (this.lastEarlyOpen.app && Date.now() - this.lastEarlyOpen.at < 6000) {
        const early = this.lastEarlyOpen.app;
        const alreadyOpened =
          (parsed.kind === 'openApp' && parsed.app === early) ||
          (parsed.kind === 'openUnknown' && early === 'maps' && /map/i.test(parsed.heard));
        if (alreadyOpened) {
          this.lastEarlyOpen = { app: '', at: 0 };
          this.activeIncident = clearIncidentOnSuccess(this.activeIncident).incident;
          const doneMsg = `${early} khol diya.`;
          this.turn('jarvis', doneMsg);
          this.overlay(doneMsg);
          this.set({
            state: this.running ? 'standby' : 'off',
            heard: text,
            reply: doneMsg,
            profile: 'flash',
            incident: null,
          });
          void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
          return;
        }
      }

      // Explicit WhatsApp send commands: type in the verified chat entry box
      // (:id/entry first, visible EditText fallback) and auto-send 500ms later.
      if (parsed.kind === 'whatsapp' && parsed.to && parsed.message && parsed.send) {
        const latinMessage = transliterateDevanagariToHinglish(parsed.message);
        this.activeProfile = selectExecutionProfile({ command: text, hasMultiStep: true });
        let waChecklist = createProChecklist(text, [
          { action: 'OPEN_WHATSAPP' },
          { action: 'FIND_AND_CLICK', text: parsed.to },
          { action: 'TYPE_IN_BOX', text: latinMessage, box: 'message' },
          { action: 'CLICK_SEND' },
        ], parsed.to);
        const res = await UltronAutomation.whatsappCompose({
          to: parsed.to,
          message: latinMessage,
          autoSend: true,
        });
        const typedOk = !res || res.typed !== false;
        const sentOk = !(res && res.sent === false);
        waChecklist = updateProChecklistStep(waChecklist, 0, true, { evidence: 'WhatsApp launch requested' });
        waChecklist = updateProChecklistStep(waChecklist, 1, typedOk, { evidence: typedOk ? 'Chat matched' : 'Chat not verified' });
        waChecklist = updateProChecklistStep(waChecklist, 2, typedOk, { evidence: typedOk ? 'Composer populated' : 'Composer empty' });
        waChecklist = updateProChecklistStep(waChecklist, 3, sentOk, {
          evidence: sentOk ? 'Composer cleared after send' : 'Composer did not clear after send',
        });
        const finalCheck = verifyProFinalGoal(waChecklist, { sent: sentOk });
        this.activeChecklist = finalCheck.checklist;
        if (!finalCheck.passed) {
          this.activeIncident = recordIncident(this.activeIncident, {
            step: 'whatsapp_send',
            target: parsed.to,
            reason: finalCheck.message,
            kind: 'verify_failed',
            strategy: nextFallbackStrategy(this.activeIncident),
          });
        } else {
          this.activeIncident = clearIncidentOnSuccess(this.activeIncident).incident;
        }
        const safeText = finalCheck.passed
          ? 'Bhej diya.'
          : 'Message type ho gaya, par send verify nahi hua — WhatsApp me check karein.';
        const safe = stripVendorSelfIntro(safeText, prefs.assistantName);
        this.turn(finalCheck.passed ? 'jarvis' : 'system', safe);
        this.overlay(safe);
        await this.say(safe);
        this.set({
          state: this.running ? 'standby' : 'off',
          heard: text,
          reply: safe,
          profile: this.activeProfile,
          incident: this.activeIncident,
          checklist: this.activeChecklist,
        });
        void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
        return;
      }

      this.activeProfile = selectExecutionProfile({ command: text });
      const reply = await runIntent(parsed, {
        onStatus: (s) => this.set({ state: 'thinking', heard: text, reply: s }),
        onCameraAsk: (ask) => {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('ultron:camera-ask', { detail: { ask } }));
          }
        },
      });
      if (reply.agent) this.activeAgent = reply.agent;
      if (reply.pending) {
        this.pending = reply.pending;
        // Confirmation needs one more utterance ("yes"/"no"); reopen the short
        // native follow-up window without a wake word just for that answer.
        void UltronAutomation.extendFollowUp?.({ durationSec: 20 })?.catch(() => undefined);
      }
      this.activeIncident = clearIncidentOnSuccess(this.activeIncident).incident;
      const safeText = stripVendorSelfIntro(reply.text, prefs.assistantName);
      this.turn('jarvis', safeText);
      this.overlay(safeText);
      await this.say(safeText, reply.agent ?? getActiveAgentId());
      // After one command + answer, return cleanly to passive standby.
      const nextState: LoopStateName = reply.pending ? 'confirming' : this.running ? 'standby' : 'off';
      this.set({
        state: nextState,
        heard: text,
        reply: safeText,
        pending: this.pending,
        profile: this.activeProfile,
        incident: this.activeIncident,
      });
      void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
    } catch (e) {
      const m = errMsg(e);
      this.activeIncident = recordIncident(this.activeIncident, {
        step: 'voice_turn',
        target: text,
        reason: m,
        kind: 'exec_error',
        strategy: nextFallbackStrategy(this.activeIncident),
      });
      this.turn('system', `Nahi ho paya: ${short(m, 240)}`);
      this.overlay(`Error: ${short(m, 120)}`);
      await this.say(`Sorry, ye nahi ho paya: ${short(m, 200)}`);
      this.set({
        state: this.running ? 'standby' : 'off',
        reply: m,
        incident: this.activeIncident,
      });
      void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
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
    const doneState: LoopStateName = this.running ? 'standby' : 'off';
    if (!ok) {
      if (action === 'fulfillmentOrder') {
        setPendingFulfillment(null);
        const msg = 'Theek hai, order/booking finalize nahi kiya.';
        this.turn('jarvis', msg);
        this.overlay(msg);
        await this.say(msg, getActiveAgentId());
        this.set({ state: doneState, pending: undefined, reply: msg });
        return;
      }
      if (action === 'startRepeatTap') {
        setPendingRepeatTap(null);
        const msg = 'Theek hai, auto-tap start nahi kiya.';
        this.turn('jarvis', msg);
        this.overlay(msg);
        await this.say(msg, getActiveAgentId());
        this.set({ state: doneState, pending: undefined, reply: msg });
        return;
      }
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
    // 3-second cancellable safety countdown on top of Sentinel confirmation for risky actions.
    const actionLabel =
      action === 'sendWhatsApp'
        ? 'WhatsApp send'
        : action === 'sendInstagram'
          ? 'Instagram DM'
          : action === 'publishReel'
            ? 'Publish Reel'
            : action === 'postInstagram'
              ? 'Instagram post'
              : action === 'fulfillmentOrder'
                ? 'Order/booking finalize'
                : action === 'startRepeatTap'
                  ? 'Auto-tap start'
                  : action === 'placeCall'
                    ? 'Place call'
                    : action === 'sendSms'
                      ? 'Send SMS'
                      : 'Send instruction';
    const proceed = await runRiskyCountdown(actionLabel, {
      onOverlay: (active, label) => {
        void UltronAutomation.setVisualLoopActive?.({ active, label })?.catch(() => undefined);
      },
    });
    if (!proceed) {
      if (action === 'fulfillmentOrder') setPendingFulfillment(null);
      if (action === 'startRepeatTap') setPendingRepeatTap(null);
      if (action === 'sendAntigravity') {
        const { consumePendingAntigravityPrompt } = await import('../agent/selfUpgradeBridge');
        consumePendingAntigravityPrompt();
      }
      if (action === 'placeCall' || action === 'sendSms') {
        const { consumePendingComms } = await import('../comms/pendingComms');
        consumePendingComms();
      }
      const msg = 'Action cancelled during 3s countdown.';
      this.turn('system', msg);
      this.overlay(msg);
      await this.say('Cancel kar diya.', getActiveAgentId());
      this.set({ state: doneState, pending: undefined, reply: msg });
      return;
    }

    try {
      let msg = 'Bhej diya.';
      if (action === 'sendWhatsApp') {
        const sent = await UltronAutomation.whatsappSend();
        if (sent && (sent.sent === false || sent.cleared === false)) {
          throw new Error('Send verify nahi hua — message box clear nahi hua.');
        }
      } else if (action === 'sendInstagram') {
        await UltronAutomation.instagramSend();
        msg = 'Instagram par bhej diya.';
      } else if (action === 'sendDelegation') {
        await UltronAutomation.pressSend();
        msg = 'Instruction bhej di Boss.';
      } else if (action === 'sendAntigravity') {
        const { getPendingAntigravityPrompt, sendPromptToAntigravity } = await import('../agent/selfUpgradeBridge');
        const res = await sendPromptToAntigravity(getPendingAntigravityPrompt() || '', { approved: true });
        msg = res.text;
      } else if (action === 'publishReel') {
        await UltronAutomation.tap({ text: 'Publish' })
          .catch(() => UltronAutomation.tap({ text: 'Share' }))
          .catch(() => UltronAutomation.tap({ text: 'Post' }));
        msg = 'Publish / Share tap kar diya.';
      } else if (action === 'fulfillmentOrder') {
        const res = await finalizePendingFulfillment();
        msg = res.text;
      } else if (action === 'startRepeatTap') {
        const res = await startPendingRepeatTap();
        msg = res.summary;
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
      else this.set({ state: this.running ? 'standby' : 'off' });
      void UltronAutomation.setVoiceState?.({ state: 'IDLE' })?.catch(() => undefined);
    } catch (e) {
      const m = errMsg(e);
      this.turn('system', `Mic nahi chala: ${short(m, 200)}`);
      this.overlay(`Mic nahi chala: ${short(m, 120)}`);
      this.set({ state: this.running ? 'standby' : 'off', reply: m });
    }
  }

  clearTranscript(): void {
    this.clearTurns();
  }
}

/** The one loop for this WebView session. */
export const voiceLoop = new VoiceLoop();

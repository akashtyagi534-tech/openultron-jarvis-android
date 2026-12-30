import { registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

/** Apps the bridge can open or drive. */
export type TargetApp = 'antigem' | 'gemini' | 'chatgpt' | 'whatsapp' | 'instagram' | 'youtube' | 'gmail';

export type NotificationRow = {
  id: string;
  pkg: string;
  title: string;
  text: string;
  sub: string;
  ts: number;
  ongoing: boolean;
};

export type ScreenNode = {
  text: string;
  desc: string;
  hint: string;
  cls: string;
  id: string;
  clickable: boolean;
  editable: boolean;
  scrollable: boolean;
  enabled: boolean;
  x: number;
  y: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type AutomationStatus = {
  notifications: boolean;
  accessibility: boolean;
  canCapture: boolean;
  /** Floating arrow cursor overlay window is attached and visible on automation. */
  cursor?: boolean;
  /** Last overlay attach error (empty when healthy) for diagnostics. */
  cursorError?: string;
  cursorWindowType?: number;
};

export type NativeListenMode = 'ON' | 'QUIET' | 'SHAKE';

export type DeviceStats = {
  power: number | null;
  charging: boolean;
  memoryPct: number | null;
};

export type AntiGravityHandoffResult = {
  copied: boolean;
  accessibility: boolean;
  appFound: boolean;
  packageName: string;
  launched: boolean;
  /** One-time AccessibilityService paste+send was armed for the Anti Gravity window. */
  armed: boolean;
  autoSendRequested: boolean;
  message: string;
};

export type AntiGravityHandoffEvent = {
  ok: boolean;
  stage: 'pasted' | 'sent' | 'failed' | 'expired';
  message: string;
};

export type StructuredScreenNode = {
  idx: number;
  text: string;
  desc: string;
  cls: string;
  resourceId?: string;
  clickable?: boolean;
  editable?: boolean;
  scrollable?: boolean;
  enabled?: boolean;
  bounds: [number, number, number, number];
  cx: number;
  cy: number;
};

export type IndexedSnapshotResult = {
  nodes: StructuredScreenNode[];
  pkg: string;
  image: string;
  width: number;
  height: number;
  screenWidth: number;
  screenHeight: number;
  screenshotError?: string;
  timestamp: number;
};

export type StructuredScreenResult = {
  nodes: StructuredScreenNode[];
  pkg: string;
  screenWidth: number;
  screenHeight: number;
};

export type ClickNodeResult = {
  ok: boolean;
  via: 'position' | 'text_desc' | 'blocked' | 'none';
  idx?: number;
  label?: string;
  cx?: number;
  cy?: number;
  reason?: string;
};

export type CapturedScreenBase64 = {
  image: string;
  width: number;
  height: number;
  screenWidth: number;
  screenHeight: number;
};

export type ProLiveStep =
  | { action: 'BACK' }
  | { action: 'HOME' }
  | { action: 'SCROLL_DOWN' }
  | { action: 'SCROLL_UP' }
  | { action: 'OPEN_WHATSAPP' }
  | { action: 'FIND_AND_CLICK'; text: string }
  | { action: 'TYPE_IN_BOX'; text: string; box: 'search' | 'message' }
  | { action: 'CLICK_SEND' };

export type ProQueueResult = {
  ok: boolean;
  cancelled?: boolean;
  message: string;
  stepsRun?: number;
  total?: number;
  sent?: boolean;
  lastAction?: string;
  incident?: NativeExecutionIncident | null;
  verification?: ProStepVerification[];
};

export type LiveStatusEvent = {
  status: string;
  step: number;
  total: number;
  done: boolean;
  ok: boolean;
  message: string;
};

export type LocatorStrategy = 'resource_id' | 'text_desc' | 'coordinate' | 'action';

export type NativeExecutionIncident = {
  step: string;
  target: string;
  reason: string;
  kind: 'safety_net' | 'exec_error' | 'verify_failed';
  strategy: LocatorStrategy;
  consecutiveFailures: number;
  at: number;
};

export type TapFallbackResult = {
  ok: boolean;
  via: 'resource_id' | 'text_desc' | 'coordinate' | 'blocked' | 'none';
  healedX?: number;
  healedY?: number;
  reason?: string;
  incident?: NativeExecutionIncident | null;
};

export type ClickSequencePoint = {
  idx?: number;
  x?: number;
  y?: number;
  text?: string;
  viewId?: string;
  delayMs?: number;
};

export type BurstAction =
  | { type: 'tap'; idx?: number; x?: number; y?: number; text?: string; viewId?: string; delayMs?: number }
  | { type: 'swipe'; x1: number; y1: number; x2: number; y2: number; durationMs?: number; delayMs?: number }
  | { type: 'wait'; delayMs: number };

export type ActionBurstResult = {
  ok: boolean;
  executed: number;
  total: number;
  abortedAt?: number;
  skipped: number;
  incident?: NativeExecutionIncident | null;
};

export type ProStepVerification = {
  index: number;
  action: string;
  target: string;
  postCondition: string;
  verified: boolean;
  strategy: LocatorStrategy;
  evidence?: string;
};

export type OfflineCommandResult = {
  handled: boolean;
  ok?: boolean;
  action?: string;
  reason?: string;
  incident?: NativeExecutionIncident | null;
};

/** Native modules 1, 2 and 4 (see android/.../automation/UltronAutomationPlugin.java). */
export interface UltronAutomationPlugin {
  status(): Promise<AutomationStatus>;
  openSettings(options: { what: 'accessibility' | 'notifications' | 'app' | 'overlay' | 'install' | 'battery' | 'assist' }): Promise<void>;
  batteryOptStatus(): Promise<{ ignoring: boolean }>;
  notifications(options?: { limit?: number; pkg?: string }): Promise<{ notifications: NotificationRow[] }>;
  clearNotifications(): Promise<void>;
  /** Real battery percentage and RAM usage for the HUD status bar. */
  deviceStats(): Promise<DeviceStats>;
  screenText(): Promise<{ text: string; pkg: string }>;
  screenNodes(): Promise<{ nodes: ScreenNode[]; pkg: string }>;
  /** Compact top-to-bottom visible nodes `{ idx, text, desc, cls, bounds, cx, cy }`. */
  getStructuredScreenNodes?(): Promise<StructuredScreenResult>;
  /** Match by partial text/contact name and optional 0-based rowIndex from top. */
  clickNodeByTextOrPosition?(options: { text?: string; rowIndex?: number }): Promise<ClickNodeResult>;
  /** Fast Android 11+ AccessibilityService.takeScreenshot() resized (~720px JPEG q=70). */
  captureScreenBase64?(options?: { maxWidth?: number; quality?: number }): Promise<CapturedScreenBase64>;
  /** Crisp 60ms single-finger touch tap at screen pixel coordinates. */
  tapAt?(options: { x: number; y: number }): Promise<{ ok: boolean; x: number; y: number; reason?: string }>;
  /** Real GestureDescription drag (default 320ms) for lists, browsers, and games like Chess. */
  dragBetween?(options: { fromX: number; fromY: number; toX: number; toY: number; durationMs?: number }): Promise<{ ok: boolean; fromX: number; fromY: number; toX: number; toY: number; durationMs: number; reason?: string }>;
  tap(options: { text?: string; x?: number; y?: number }): Promise<void>;
  /** XML-first tap with PortalSafetyGuard pre-check, optional spatial position, and coordinate fallback. */
  tapWithFallback?(options: { text?: string; viewId?: string; position?: 'left' | 'right' | 'top' | 'bottom' | 'second'; x?: number; y?: number }): Promise<TapFallbackResult>;
  /** Execute 2–3+ back-to-back taps/swipes (120–250ms spacing) for transient UI controls without an LLM round-trip. */
  clickNodeByIndex?(options: { idx: number; x?: number; y?: number }): Promise<ClickNodeResult>;
  captureIndexedSnapshot?(options?: { maxWidth?: number; quality?: number }): Promise<IndexedSnapshotResult>;
  clickSequence?(options: { points: ClickSequencePoint[]; delayMs?: number }): Promise<ActionBurstResult>;
  runActionBurst?(options: { actions: BurstAction[]; delayMs?: number }): Promise<ActionBurstResult>;
  /** Latest native execution incident (cleared automatically when a subsequent action succeeds). */
  lastIncident?(): Promise<{ incident: NativeExecutionIncident | null }>;
  scroll(options?: { direction?: 'forward' | 'back' }): Promise<void>;
  typeText(options: { text: string }): Promise<void>;
  /** Focus the active app's input field (or tap Search icon first) and set text via AccessibilityService. */
  searchOrType(options: { text: string }): Promise<{ ok?: boolean; via?: 'set_text' | 'paste' } | void>;
  press(options: { action: 'back' | 'home' | 'recents' | 'notifications' | 'quickSettings' | 'screenshot' | 'power' | 'lock' }): Promise<void>;
  /** Toggle Android FLAG_KEEP_SCREEN_ON on MainActivity (persisted in SharedPreferences). */
  setKeepScreenOn?(options: { on: boolean }): Promise<{ ok: boolean; on: boolean }>;
  getKeepScreenOn?(): Promise<{ on: boolean }>;
  /** Bounded WakeLock (4s) to turn the screen on and bring MainActivity forward. */
  wakeScreen?(): Promise<{ ok: boolean }>;
  /** Lock screen via AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN (Android 9+). */
  lockScreen?(): Promise<{ ok: boolean }>;
  /** Put JarvisVoiceService into quiet sleep mode (cancels watchdog restart, releases WakeLocks). */
  sleepVoice?(): Promise<{ ok: boolean }>;
  /** Offline Instant Command Router (zero-LLM): back/home/reel/upar/send. handled=false -> route to Live Brain. */
  offlineCommand(options: { text: string }): Promise<OfflineCommandResult>;
  openApp(options: { app: TargetApp }): Promise<void>;
  /** Opens an http(s) URL in the default handler (e.g. YouTube search). Resolves with how it opened. */
  openUrl(options: { url: string }): Promise<{ opened?: 'url' | 'youtube-search' | 'youtube-home' }>;
  shareText(options: { app: TargetApp; text: string }): Promise<void>;
  askApp(options: { app: TargetApp; prompt: string }): Promise<{ text: string; screen: string }>;
  openGeminiNotebook(options?: { notebookTitle?: string; prompt?: string }): Promise<{
    opened: boolean;
    notebookFound: boolean;
    text: string;
    screen: string;
  }>;

  // hands-free listener
  startJarvis(options?: { wakeWord?: boolean; listenMode?: NativeListenMode; assistantName?: string }): Promise<{ running: boolean }>;
  stopJarvis(): Promise<void>;
  setWakeWord(options: { on: boolean }): Promise<void>;
  setListenMode(options: { mode: NativeListenMode }): Promise<void>;
  setAssistantName(options: { name: string }): Promise<void>;
  /** Mute the native listener while TTS speaks (avoids the loop hearing its own voice). */
  setJarvisSpeaking(options: { speaking: boolean }): Promise<void>;
  setVoiceState?(options: { state: 'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING' }): Promise<void>;
  jarvisStatus(): Promise<{ running: boolean; wakeWord: boolean; lastHeard: string; listenMode?: NativeListenMode; assistantName?: string; voiceState?: 'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING'; micAlive?: boolean; lastMicError?: string }>;
  /** Extend the active hands-free follow-up window (e.g. 15s after opening WhatsApp/apps). */
  extendFollowUp(options?: { durationSec?: number }): Promise<void>;
  scrollDown(): Promise<void>;
  scrollUp(): Promise<void>;
  scrollLeft?(): Promise<void>;
  scrollRight?(): Promise<void>;
  confirmOk?(): Promise<void>;
  tapCenter?(): Promise<void>;
  doubleTapCenter?(): Promise<void>;
  pressSend(): Promise<{ sent?: boolean; cleared?: boolean } | void>;
  swipeCoordinates(options: { x1: number; y1: number; x2: number; y2: number; durationMs?: number }): Promise<void>;
  setVisualLoopActive(options: { active: boolean; label?: string }): Promise<void>;
  actionSignature(): Promise<{ pkg: string; sig: string; text: string }>;

  // Pro Mode screen-aware live step queue (one step at a time, verified, cancelable)
  runProQueue(options: { steps: ProLiveStep[]; app?: 'whatsapp'; contact?: string }): Promise<ProQueueResult>;
  cancelProQueue(): Promise<void>;
  proStatus(): Promise<{ running: boolean; status: string; accessibility: boolean }>;

  // On-device Boss Voiceprint Lock (`SpeakerVerifier.java`)
  getVoiceLockStatus(): Promise<{ enabled: boolean; enrolled: boolean; samples: number; threshold: number; bypassActive: boolean }>;
  setVoiceLockConfig(options: { enabled?: boolean; threshold?: number }): Promise<{ enabled: boolean; threshold: number }>;
  enrollVoiceSample(options?: { durationMs?: number }): Promise<{ samples: number }>;
  finishVoiceEnrollment(): Promise<{ enrolled: boolean; samples: number }>;
  clearVoiceprint(): Promise<void>;
  testVoiceMatch(options?: { durationMs?: number }): Promise<{ score: number; threshold: number; matched: boolean }>;
  bypassVoiceLock(options?: { durationSec?: number }): Promise<{ bypassActive: boolean }>;
  /** One-shot Android SpeechRecognizer on the main looper. Resolves '' on silence/no-match. */
  listenOnce(options?: { lang?: string }): Promise<{ text: string }>;

  // GitHub Skill Importer -> Anti Gravity handoff (user-triggered only)
  /** Live AccessibilityService connection state from the native side. */
  accessibilityEnabled(): Promise<{ enabled: boolean }>;
  /**
   * Copies the prompt to the clipboard, launches the Anti Gravity app (or the
   * share chooser when no app is found), and when `autoSend` is true AND the
   * AccessibilityService is connected, arms a one-time paste + Send click for
   * the Anti Gravity window. Never claims sent; outcome arrives through the
   * `antiGravityHandoff` listener or as an honest fallback message.
   */
  handoffToAntiGravity(options: { prompt: string; autoSend?: boolean; pasteOnly?: boolean }): Promise<AntiGravityHandoffResult>;

  // floating orb + pass-through HUD overlay
  showOrb(): Promise<void>;
  hideOrb(): Promise<void>;
  orbStatus(): Promise<{ permission: boolean; running: boolean; accessibility?: boolean; proRunning?: boolean }>;
  /** Update the non-touchable overlay transcript (passes touches through to other apps). */
  updateOverlay(options: { title?: string; line?: string; color?: string; visible?: boolean }): Promise<void>;
  /** One-shot check for a tap on the floating orb (cold start and warm resume). */
  consumeOrbVoice(): Promise<{ orbVoice: boolean }>;

  // WhatsApp (compose never sends by default; autoSend types + auto-sends after 500ms and returns sent status)
  whatsappCompose(options: { to?: string; message: string; autoSend?: boolean }): Promise<{ ok?: boolean; typed?: boolean; sent?: boolean } | void>;
  whatsappSend(): Promise<{ sent?: boolean; cleared?: boolean } | void>;

  // Instagram DM (compose never sends; send only after confirmation)
  instagramCompose(options: { to?: string; message: string }): Promise<void>;
  instagramSend(): Promise<void>;

  // Music playback intent (keeps background voice service alive)
  playMusic(options: { query: string }): Promise<{ opened?: 'youtube-play' | 'youtube-search' | 'media' }>;

  // Hardware & phone controls
  setTorch(options: { on?: boolean }): Promise<{ on: boolean }>;
  setShakeConfig(options: { enabled: boolean; sensitivity: 'low' | 'medium' | 'high' }): Promise<{ enabled: boolean; sensitivity: string }>;
  deviceControl(options: {
    action:
      | 'volume_up'
      | 'volume_down'
      | 'volume_set'
      | 'alarm_volume_set'
      | 'ring_volume_set'
      | 'set_ringer_mode'
      | 'mute'
      | 'unmute'
      | 'media_play_pause'
      | 'media_play'
      | 'media_pause'
      | 'media_resume'
      | 'media_stop'
      | 'media_next'
      | 'media_prev'
      | 'media_seek_forward'
      | 'media_seek_backward'
      | 'media_now_playing'
      | 'has_flashlight'
      | 'torch_toggle'
      | 'brightness_up'
      | 'brightness_down'
      | 'set_brightness'
      | 'open_camera_front'
      | 'open_camera_rear'
      | 'open_camera_video'
      | 'copy_text'
      | 'wifi_settings'
      | 'bluetooth_settings'
      | 'display_settings'
      | 'sound_settings'
      | 'set_alarm';
    value?: number;
    mode?: 'normal' | 'vibrate' | 'silent';
    hour?: number;
    minute?: number;
    label?: string;
    on?: boolean;
  }): Promise<{
    ok?: boolean;
    action?: string;
    openedSettings?: boolean;
    hasFlashlight?: boolean;
    on?: boolean;
    brightnessPct?: number;
    playing?: boolean;
    title?: string;
    artist?: string;
    app?: string;
    needsNotificationAccess?: boolean;
    reason?: string;
  }>;
  openAppByName(options: { name: string }): Promise<{ app: string; pkg: string }>;
  prepareReelUpload(options: { app: 'instagram' | 'youtube'; caption: string; videoPath?: string }): Promise<{ staged: boolean; note?: string }>;

  addListener(event: 'notification', cb: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'voiceCommand', cb: (data: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'voicePartial', cb: (data: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'bargeIn', cb: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'visualAgentStop', cb: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'liveStatus', cb: (data: LiveStatusEvent) => void): Promise<PluginListenerHandle>;
  addListener(event: 'antiGravityHandoff', cb: (data: AntiGravityHandoffEvent) => void): Promise<PluginListenerHandle>;
}

export const UltronAutomation = registerPlugin<UltronAutomationPlugin>('UltronAutomation');

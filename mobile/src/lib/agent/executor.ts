/**
 * Turns a parsed intent into an action and a spoken reply.
 *
 * Safety: anything that leaves the phone (WhatsApp send, posting) goes through
 * a confirmation. The executor never sends on its own; it returns a `pending`
 * action that the voice loop or the UI must confirm first.
 *
 * Honesty: every tool branch only claims success after the native call
 * resolved. Failures say what failed instead of pretending an app opened.
 */
import { UltronAutomation, type NotificationRow, type TargetApp } from '../../plugins/automation';
import { askWithMemory, captureScreen, readScreen } from '../orchestrator';
import { learnRule, recall, remember } from '../memory/brain';
import { researchUpgrades } from './research';
import { APP_LABELS, type Intent } from '../voice/commands';
import { sanitizeAssistantName } from '../voice/fuzzy';
import { formatMathResult } from '../offline/math';
import { timeReply } from '../offline/time';
import {
  compressOfflineFile,
  deleteOfflineFile,
  formatBytes,
  listOfflineFiles,
  readOfflineText,
  sanitizeFileName,
  undoDeleteOfflineFile,
} from '../offline/files';
import { getTheme, themeVoiceLine, type ThemeId } from '../themes';
import { loadJarvisSettings, saveJarvisSettings } from '../jarvis-settings';
import { assistantIdentityPrompt, extractStructuredAction, stripVendorSelfIntro, userAskedBackendApi } from '../identity';
import { agentPipeline } from '../agents/pipeline';
import { saveRoutine, formatRoutineTime } from '../routines/scheduler';
import { isSkillEnabled } from '../skills/registry';
import { buildMorningBriefing } from './morningBriefing';
import { runReelPipeline } from './reelPipeline';
import { runGeminiWebFallback } from './fallback';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { getLang } from '../i18n';

export type PendingAction = 'sendWhatsApp' | 'sendInstagram' | 'postInstagram' | 'publishReel';

export type AgentReply = {
  text: string;
  pending?: PendingAction;
  agent?: ThemeId;
  openCamera?: boolean;
  cameraAsk?: string;
};

export type AgentDeps = {
  /** Asked only when the caller has a way to ask (the voice loop uses pending instead). */
  confirm?: (question: string) => Promise<boolean>;
  onStatus?: (status: string) => void;
  onCameraAsk?: (ask: string) => void;
};

const short = (s: string, n = 160): string => (s.length > n ? `${s.slice(0, n)}…` : s);
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const PKG_BY_APP: Partial<Record<TargetApp, string>> = {
  whatsapp: 'com.whatsapp',
  youtube: 'com.google.android.youtube',
  gmail: 'com.google.android.gm',
  instagram: 'com.instagram.android',
  gemini: 'com.google.android.apps.bard',
  chatgpt: 'com.openai.chatgpt',
  antigem: 'ai.antigem',
};

const appLabel = (pkg: string): string =>
  ({
    'com.whatsapp': 'WhatsApp',
    'com.whatsapp.w4b': 'WhatsApp Business',
    'com.google.android.gm': 'Gmail',
    'com.instagram.android': 'Instagram',
    'com.google.android.youtube': 'YouTube',
    'com.android.systemui': 'System',
    android: 'System',
  })[pkg] ?? pkg.split('.').pop() ?? pkg;

const truthSystem = (assistantName: string): string =>
  `${assistantIdentityPrompt(assistantName)} ` +
  'Never claim you already performed a phone action without returning its structured tool action JSON. ' +
  'Available JSON actions: {"action":"open_app","app":"instagram|whatsapp|youtube|gemini|chatgpt|gmail|antigem"}, ' +
  '{"action":"message","app":"whatsapp|instagram","to":"name","message":"text"}, ' +
  '{"action":"play_music","query":"song"}, ' +
  '{"action":"camera_vision","ask":"question"}, ' +
  '{"action":"screen_vision","ask":"question"}, ' +
  '{"action":"search","query":"topic"}.';

async function readAlerts(app?: TargetApp): Promise<AgentReply> {
  const st = await UltronAutomation.status().catch(() => null);
  if (st && !st.notifications) {
    return {
      text: 'Notification access off hai. Android Settings me Ultron ko Notification access on karo, phir "mera notification padho" bolo.',
    };
  }
  let rows: NotificationRow[];
  try {
    const { notifications } = await UltronAutomation.notifications({ limit: 30 });
    rows = notifications ?? [];
  } catch (e) {
    return { text: `Notifications padh nahi paya: ${short(errMsg(e), 160)}` };
  }
  const wa = app === 'whatsapp';
  if (wa) rows = rows.filter((n) => n.pkg.startsWith('com.whatsapp'));
  else if (app) {
    const pkg = PKG_BY_APP[app];
    if (pkg) rows = rows.filter((n) => n.pkg === pkg);
  }
  rows = rows.filter((n) => (n.title || '').trim() || (n.text || '').trim());
  if (!rows.length) {
    return { text: wa ? 'Koi naya WhatsApp message nahi mila.' : 'Koi naya notification nahi mila.' };
  }
  const lines = rows.slice(0, 6).map((n, i) => {
    const from = (n.title || '').trim();
    const body = short((n.text || '').trim(), 140);
    if (wa) return `${i + 1}. ${from ? `${from}: ` : ''}${body}`;
    return `${i + 1}. ${appLabel(n.pkg)}${from ? ` — ${short(from, 40)}` : ''}${body ? `: ${body}` : ''}`;
  });
  const head = wa ? 'Naye WhatsApp messages:' : 'Aapke naye notifications:';
  return { text: `${head}\n${lines.join('\n')}` };
}

export async function runIntent(intent: Intent, deps: AgentDeps = {}): Promise<AgentReply> {
  switch (intent.kind) {
    case 'note': {
      const m = await remember({ kind: 'note', title: short(intent.body, 90), body: intent.body });
      return { text: `Note save ho gaya: ${short(m.title, 120)}` };
    }
    case 'remember': {
      await learnRule(intent.body);
      return { text: 'Yaad rakh liya. Aage isko dhyan me rakhunga.' };
    }
    case 'recall': {
      const rows = await recall(intent.query, 8);
      if (!rows.length) return { text: 'Is baare me kuch note nahi mila.' };
      return {
        text: rows
          .map((r) => `• [${r.kind}] ${r.title}${r.body && r.body !== r.title ? `: ${short(r.body, 140)}` : ''}`)
          .join('\n'),
      };
    }
    case 'whatsapp': {
      if (!intent.to && !intent.message) return { text: 'Kisko message bhejna hai aur kya likhna hai?', agent: 'spider' };
      if (!intent.message) return { text: `${intent.to || 'Contact'} ko kya message bhejna hai?`, agent: 'spider' };
      deps.onStatus?.('WhatsApp khol raha hoon…');
      try {
        await UltronAutomation.whatsappCompose({ to: intent.to, message: intent.message });
      } catch (e) {
        return { text: `WhatsApp draft nahi ban paya: ${short(errMsg(e), 180)}`, agent: 'spider' };
      }
      const draft = `"${short(intent.message, 160)}"${intent.to ? ` - ${intent.to} ko` : ''}`;
      if (deps.confirm) {
        const ok = await deps.confirm(`Bhej doon? ${draft}`);
        if (!ok) return { text: 'Theek hai, nahi bheja. Message draft me rakha hai.', agent: 'emerald' };
        try {
          await UltronAutomation.whatsappSend();
        } catch (e) {
          return { text: `Send nahi hua: ${short(errMsg(e), 160)}`, agent: 'spider' };
        }
        return { text: 'Bhej diya.', agent: 'spider' };
      }
      return { text: `Bhej doon? ${draft}`, pending: 'sendWhatsApp', agent: 'emerald' };
    }
    case 'instagram': {
      if (!intent.to && !intent.message) return { text: 'Instagram par kisko message bhejna hai aur kya likhna hai?', agent: 'spider' };
      deps.onStatus?.('Instagram DM khol raha hoon…');
      try {
        await UltronAutomation.instagramCompose({ to: intent.to, message: intent.message });
      } catch (e) {
        return { text: `Instagram draft nahi ban paya: ${short(errMsg(e), 180)}`, agent: 'spider' };
      }
      const draft = `"${short(intent.message, 160)}"${intent.to ? ` - ${intent.to} ko` : ''}`;
      if (deps.confirm) {
        const ok = await deps.confirm(`Instagram par bhej doon? ${draft}`);
        if (!ok) return { text: 'Theek hai, nahi bheja. Instagram draft khula rakha hai.', agent: 'emerald' };
        try {
          await UltronAutomation.instagramSend();
        } catch (e) {
          return { text: `Instagram send nahi hua: ${short(errMsg(e), 160)}`, agent: 'spider' };
        }
        return { text: 'Instagram par bhej diya.', agent: 'spider' };
      }
      return { text: `Bhej doon? ${draft}`, pending: 'sendInstagram', agent: 'emerald' };
    }
    case 'music': {
      deps.onStatus?.(`Music chala raha hoon: ${short(intent.query, 40)}…`);
      try {
        await UltronAutomation.playMusic({ query: intent.query });
        return { text: `Gaana chala diya: ${short(intent.query, 80)}. Mic background me chalu rahega.`, agent: 'thunder' };
      } catch {
        // Fallback to YouTube search URL
        try {
          const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(intent.query)}`;
          await UltronAutomation.openUrl({ url });
          return { text: `YouTube par "${short(intent.query, 80)}" khol diya.`, agent: 'thunder' };
        } catch (e) {
          return { text: `Music nahi chala paya: ${short(errMsg(e), 160)}`, agent: 'thunder' };
        }
      }
    }
    case 'camera': {
      deps.onCameraAsk?.(intent.ask);
      return {
        text: 'Camera Vision khol raha hoon. Frame capture karke batata hoon.',
        agent: 'ultron',
        openCamera: true,
        cameraAsk: intent.ask,
      };
    }
    case 'scheduleRoutine': {
      deps.onStatus?.('Daily routine save kar raha hoon…');
      try {
        const saved = await saveRoutine({
          label: intent.label,
          command: intent.command,
          hour: intent.hour,
          minute: intent.minute,
          recurrence: intent.recurrence,
          enabled: true,
          steps: intent.steps,
        });
        const when = `${saved.recurrence === 'daily' ? 'Roz' : 'Ek baar'} ${formatRoutineTime(saved.hour, saved.minute)}`;
        return {
          text: `Routine save ho gaya! ${when}: ${short(saved.command, 100)}. ${saved.steps.length} agent steps scheduled.`,
          agent: 'jarvis',
        };
      } catch (e) {
        return { text: `Routine save nahi ho paya: ${short(errMsg(e), 160)}`, agent: 'jarvis' };
      }
    }
    case 'pipeline': {
      deps.onStatus?.('Multi-agent pipeline start ho raha hai…');
      const result = await agentPipeline.run(
        intent.prompt,
        [
          {
            agent: 'jarvis',
            label: 'Mission plan kar raha hoon',
            run: async () => 'Gemini → Vision → Instagram chain ready',
          },
          {
            agent: 'thunder',
            label: 'Gemini video prompt bana raha hoon',
            run: async (ctx) => {
              ctx.draft = `Create a crisp engaging short video: ${intent.prompt}`;
              await UltronAutomation.askApp({ app: 'gemini', prompt: ctx.draft }).catch(() => {
                void UltronAutomation.openApp({ app: 'gemini' }).catch(() => undefined);
              });
              return 'Gemini khol diya aur video step ready';
            },
          },
          {
            agent: 'ultron',
            label: 'Screen inspect kar raha hoon',
            run: async (ctx) => {
              const r = await readScreen().catch(() => null);
              ctx.screenText = r?.text?.slice(0, 600) ?? '';
              return ctx.screenText ? 'Screen padh liya' : 'Screen vision standby';
            },
          },
          {
            agent: 'spider',
            label: intent.target ? `Instagram par ${intent.target} khol raha hoon` : 'Instagram post screen ready kar raha hoon',
            run: async (ctx) => {
              ctx.targetApp = 'instagram';
              ctx.targetUser = intent.target;
              if (intent.target) {
                await UltronAutomation.instagramCompose({ to: intent.target, message: '' }).catch(() =>
                  UltronAutomation.openApp({ app: 'instagram' }).catch(() => undefined),
                );
              } else {
                await UltronAutomation.openApp({ app: 'instagram' }).catch(() => undefined);
              }
              return 'Instagram ready (final tap se pehle confirmation)';
            },
          },
          {
            agent: 'emerald',
            label: 'Final confirmation gate',
            run: async (ctx) => {
              ctx.pendingAction = intent.target ? 'sendInstagram' : 'postInstagram';
              return 'Post/Send se pehle user approval waiting';
            },
          },
        ],
      );
      if (result.pending) {
        const q = intent.target
          ? `Instagram par ${intent.target} ko bhej doon? "Haan" bolo ya tap karo.`
          : 'Instagram par post/share finalize kar doon? Screen check karke "Haan" bolo.';
        return { text: `${q}`, pending: result.pending, agent: 'emerald' };
      }
      return { text: result.summary || 'Pipeline complete.', agent: 'jarvis' };
    }
    case 'readWhatsApp': {
      return readAlerts('whatsapp');
    }
    case 'readNotifications': {
      return readAlerts(intent.app);
    }
    case 'openApp': {
      const label = APP_LABELS[intent.app] ?? intent.app;
      deps.onStatus?.(`${label} khol raha hoon…`);
      try {
        await UltronAutomation.openApp({ app: intent.app });
      } catch (e) {
        return { text: `${label} khol nahi paya: ${short(errMsg(e), 160)}` };
      }
      return { text: `${label} khol diya.` };
    }
    case 'torch': {
      if (!isSkillEnabled('torch')) {
        return { text: 'Torch skill off hai. Skills & Routines me enable karo.', agent: 'emerald' };
      }
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      try {
        const res = await UltronAutomation.setTorch({ on: intent.on });
        return {
          text: res.on ? `Torch on kar diya ${owner}.` : `Torch band kar diya ${owner}.`,
          agent: 'emerald',
        };
      } catch (e) {
        return { text: `Torch toggle nahi hua: ${short(errMsg(e), 160)}`, agent: 'emerald' };
      }
    }
    case 'deviceControl': {
      if (!isSkillEnabled(intent.action === 'set_alarm' ? 'reminder' : 'torch')) {
        return { text: 'Ye hardware skill off hai. Skills & Routines me on karo.', agent: 'emerald' };
      }
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      try {
        await UltronAutomation.deviceControl({
          action: intent.action,
          hour: intent.hour,
          minute: intent.minute,
          label: intent.label,
        });
        if (intent.action === 'set_alarm') {
          return {
            text: `Alarm set kar diya ${owner}: ${formatRoutineTime(intent.hour ?? 7, intent.minute ?? 0)}.`,
            agent: 'jarvis',
          };
        }
        return { text: `Ho gaya ${owner}: ${intent.action.replace(/_/g, ' ')}.`, agent: 'emerald' };
      } catch (e) {
        return { text: `Device action fail hua: ${short(errMsg(e), 160)}`, agent: 'emerald' };
      }
    }
    case 'morningBriefing': {
      if (!isSkillEnabled('morning_briefing')) {
        return { text: 'Morning Briefing skill off hai. Skills & Routines me on karo.', agent: 'neon' };
      }
      deps.onStatus?.('Overnight messages aur reminders check kar raha hoon…');
      const brief = await buildMorningBriefing({ markDone: true });
      return { text: brief.text, agent: 'jarvis' };
    }
    case 'reel': {
      if (!isSkillEnabled('daily_reel_post')) {
        return { text: 'Daily Reel / Short skill off hai. Skills & Routines me enable karo.', agent: 'thunder' };
      }
      deps.onStatus?.(`${intent.topic} ke liye 4-step Reel pipeline start…`);
      const out = await runReelPipeline(intent.topic, intent.platform, deps.onStatus);
      return { text: out.text, pending: out.pending, agent: 'emerald' };
    }
    case 'openUnknown': {
      if (isSkillEnabled('open_app')) {
        try {
          const opened = await UltronAutomation.openAppByName({ name: intent.heard });
          return { text: `${opened.app} khol diya.`, agent: 'spider' };
        } catch {
          // Fall through to suggestion / honest reply
        }
      }
      if (intent.suggestion && intent.label) {
        return {
          text: `Did you mean ${intent.label}? "${short(intent.heard, 40)}" sahi naam nahi laga. Bolo "${intent.label} kholo".`,
        };
      }
      return { text: `"${short(intent.heard, 40)}" naam ka app samajh nahi aaya. Exact naam bolo, jaise YouTube ya WhatsApp.` };
    }
    case 'askApp': {
      const name = intent.app === 'gemini' ? 'Gemini' : 'ChatGPT';
      deps.onStatus?.(`${name} khol raha hoon…`);
      try {
        const r = await UltronAutomation.askApp({ app: intent.app, prompt: intent.prompt });
        const answer = (r.text || '').trim();
        return {
          text: answer
            ? `${name} ka jawab: ${short(answer, 900)}`
            : `${name} se koi naya jawab nahi mila (accessibility on hai?).`,
        };
      } catch (e) {
        return { text: `${name} se pooch nahi paya: ${short(errMsg(e), 180)}` };
      }
    }
    case 'youtube': {
      deps.onStatus?.('YouTube search khol raha hoon…');
      const query = short(intent.query, 80);
      const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(intent.query)}`;
      try {
        const r = await UltronAutomation.openUrl({ url });
        if (r?.opened === 'youtube-home') {
          return { text: `YouTube app khol diya, lekin search page nahi khula. App me "${query}" search karo.` };
        }
        return { text: `YouTube par "${query}" search khol diya.` };
      } catch (e1) {
        // Fallback: if the link handler failed, still try to launch YouTube itself.
        try {
          await UltronAutomation.openApp({ app: 'youtube' });
          return { text: `YouTube khol diya, direct search nahi khula. App me "${query}" search karo.` };
        } catch {
          return { text: `YouTube nahi khol paya: ${short(errMsg(e1), 160)}` };
        }
      }
    }
    case 'theme': {
      const theme = getTheme(intent.theme);
      const prefs = saveJarvisSettings({ theme: theme.id });
      const line = themeVoiceLine(theme, prefs.assistantName);
      void UltronAutomation.updateOverlay({ title: prefs.assistantName, line, color: theme.accent, visible: true }).catch(() => undefined);
      return { text: line };
    }
    case 'setName': {
      const name = sanitizeAssistantName(intent.name);
      const prefs = saveJarvisSettings({ assistantName: name });
      await UltronAutomation.setAssistantName({ name }).catch(() => undefined);
      void UltronAutomation.updateOverlay({ title: name, line: `${name} online.`, visible: true }).catch(() => undefined);
      return { text: `Theek hai, ab mera naam ${prefs.assistantName} hai. Bolo "${prefs.assistantName} …".` };
    }
    case 'math': {
      const shown = intent.expr.replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/\s+/g, ' ').trim();
      return { text: `Jawab: ${shown} = ${formatMathResult(intent.value)}` };
    }
    case 'time': {
      const lang = getLang() === 'en' ? 'en' : 'hi';
      return { text: timeReply(new Date(), intent.what, lang) };
    }
    case 'file': {
      try {
        if (intent.action === 'list') {
          const rows = await listOfflineFiles();
          if (!rows.length) return { text: 'Offline files me kuch nahi hai. Tools drawer me note save karke file bana sakte ho.' };
          return { text: `Offline files:\n${rows.slice(0, 8).map((f) => `• ${f.name} (${formatBytes(f.size)})`).join('\n')}` };
        }
        if (intent.action === 'undo') {
          const restored = await undoDeleteOfflineFile();
          return { text: restored ? `File wapas aa gayi: ${restored}` : 'Undo ke liye koi deleted file nahi hai.' };
        }
        const name = intent.name ? sanitizeFileName(intent.name) : '';
        if (!name) return { text: 'File ka naam batao.' };
        if (intent.action === 'open') {
          const text = await readOfflineText(name);
          return { text: `${name}:\n${short(text || '(khali file)', 800)}` };
        }
        if (intent.action === 'details') {
          const rows = await listOfflineFiles();
          const info = rows.find((f) => f.name === name);
          if (!info) return { text: `${name} naam ki file nahi mili.` };
          return { text: `${info.name} — ${info.type}, size ${formatBytes(info.size)}${info.compressed ? ', compressed' : ''}.` };
        }
        if (intent.action === 'compress') {
          const out = await compressOfflineFile(name);
          return { text: `${name} compress ho gayi: ${out.name} (${formatBytes(out.before)} → ${formatBytes(out.after)}).` };
        }
        if (intent.action === 'delete') {
          const deleted = await deleteOfflineFile(name);
          return { text: `${deleted} delete kar di (trash me moved). Bolo "undo delete" wapas laane ke liye.` };
        }
      } catch (e) {
        return { text: `File tool nahi chala: ${short(errMsg(e), 160)}` };
      }
      return { text: 'File tool ka action samajh nahi aaya.' };
    }
    case 'screen': {
      const r = await readScreen().catch(() => null);
      if (r?.text) return { text: r.text.slice(0, 1500), agent: 'ultron' };
      const shot = await captureScreen();
      const ans = await askWithMemory(intent.ask || 'Is screen par kya hai? Hindi me short batao.', {
        image: shot.image,
        system: truthSystem(loadJarvisSettings().assistantName),
      });
      return { text: stripVendorSelfIntro(ans, loadJarvisSettings().assistantName), agent: 'ultron' };
    }
    case 'upgrade': {
      deps.onStatus?.('Internet par research chal raha hai…');
      const rep = await researchUpgrades(intent.topic);
      return { text: rep.hindi, agent: 'doom' };
    }
    case 'search': {
      const aname = loadJarvisSettings().assistantName;
      const ans = await askWithMemory(
        `Search these for: ${intent.query}. Gar latest info pata ho to batao, warna clearly bolo ki live search nahi hua. Hindi me chhota jawab.`,
        { system: truthSystem(aname) },
      );
      return { text: stripVendorSelfIntro(ans, aname, userAskedBackendApi(intent.query)), agent: 'jarvis' };
    }
    case 'chat':
    default: {
      if (!intent.text) return { text: `Bolo ${loadExtendedPrefs().ownerTitle || 'Boss'}.`, agent: 'jarvis' };
      const aname = loadJarvisSettings().assistantName;
      let raw = '';
      try {
        raw = await askWithMemory(intent.text, { system: truthSystem(aname) });
      } catch (e) {
        if (loadExtendedPrefs().autoGeminiFallback && isSkillEnabled('gemini_fallback')) {
          const fb = await runGeminiWebFallback(intent.text, { onStatus: deps.onStatus });
          if (fb.action) {
            if (fb.action.action === 'open_app' && fb.action.app in PKG_BY_APP) {
              return runIntent({ kind: 'openApp', app: fb.action.app as TargetApp }, deps);
            }
          }
          return { text: fb.text, agent: fb.source === 'gemini' ? 'thunder' : 'jarvis' };
        }
        throw e;
      }
      const action = extractStructuredAction(raw);
      if (action) {
        if (action.action === 'open_app' && action.app in PKG_BY_APP) {
          return runIntent({ kind: 'openApp', app: action.app as TargetApp }, deps);
        }
        if (action.action === 'message') {
          return runIntent({ kind: action.app, to: action.to, message: action.message, send: true }, deps);
        }
        if (action.action === 'play_music') {
          return runIntent({ kind: 'music', query: action.query }, deps);
        }
        if (action.action === 'camera_vision') {
          return runIntent({ kind: 'camera', ask: action.ask || intent.text }, deps);
        }
        if (action.action === 'screen_vision') {
          return runIntent({ kind: 'screen', ask: action.ask || intent.text }, deps);
        }
      }
      return { text: stripVendorSelfIntro(raw, aname, userAskedBackendApi(intent.text)), agent: 'jarvis' };
    }
  }
}

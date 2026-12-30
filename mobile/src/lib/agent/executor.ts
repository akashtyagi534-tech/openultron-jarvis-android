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
import { DeviceControl, type SystemSettingsTarget } from '../../plugins/device-control';
import { CallsSms } from '../../plugins/calls-sms';
import { lookupContactsFuzzy } from '../comms/contactMatch';
import { setPendingComms } from '../comms/pendingComms';
import { getLastToolEvent, getLastToolSeq, pushContextTurn, recordLastToolEvent } from '../agents/contextBuffer';
import { summarizeMissedCalls, summarizeSmsInbox } from '../comms/spamCheck';
import { askAboutImage, askWithMemory, askWithMemoryWithAction, captureScreen, readScreen } from '../orchestrator';
import { learnRule, recall, remember } from '../memory/brain';
import {
  listPermanentMemories,
  resolveLastReferencedContent,
  savePermanentMemory,
} from '../memory/permanentMemory';
import { getDriveAccessToken, syncPermanentMemoryFile } from '../sync/driveSync';
import { stopAgentSpeech } from '../elevenlabs';
import { researchUpgrades } from './research';
import { runDailyContentPipeline, loadContentPipelineConfig } from '../social/contentPipeline';
import { runIgSkill } from '../social/igSkills';
import { checkProjectProgress, delegateToProjectApp } from './projectDelegator';
import { APP_LABELS, instantGreetingReply, type Intent } from '../voice/commands';
import { executeLocalAction } from '../voice/localActions';
import { releaseJsWakeLock } from '../voice/screenPower';
import { sanitizeAssistantName } from '../voice/fuzzy';
import { formatMathResult } from '../offline/math';
import { timeReply } from '../offline/time';
import { buildHonestOfflineReply, isDeviceOnline, recordCommandExecution } from '../offline/offlineEngine';
import {
  compressOfflineFile,
  deleteOfflineFile,
  formatBytes,
  listOfflineFiles,
  readOfflineText,
  sanitizeFileName,
  undoDeleteOfflineFile,
} from '../offline/files';
import { getTheme, themeVoiceLine } from '../themes';
import { loadJarvisSettings, saveJarvisSettings } from '../jarvis-settings';
import { assistantIdentityPrompt, extractStructuredAction, stripVendorSelfIntro, userAskedBackendApi } from '../identity';
import { agentPipeline } from '../agents/pipeline';
import { cycleNextAgent, getActiveAgentId, getAgent, setActiveAgentId, type AgentId } from '../agents/registry';
import { runAutonomousGoal } from '../agents/autonomousRunner';
import { runGeminiUpgradeResearch } from './geminiResearch';
import { checkGitHubReleaseUpdate, getInstalledVersion, latestGitHubRelease, triggerUpdateCheck } from '../updater';
import { loadRepoRegistry, searchRepoRegistry } from '../repos/githubRegistry';
import { runVisualAgentLoop } from './visualAgent';
import { executeFastScreenCommand } from './visionGrounding';
import {
  clearRemoteStreamFlags,
  loadRemoteBridgeConfig,
  sendRemoteCommand,
  startRemoteCameraSession,
  startRemoteMicSession,
} from '../remote/remoteBridge';
import { actionEngine, brainEngine } from '../ultra';
import {
  consumePendingAntigravityPrompt,
  scanIdeasAndBuildPrompt,
  sendPromptToAntigravity,
} from './selfUpgradeBridge';
import {
  finalizePendingFulfillment,
  getPendingFulfillment,
  isExplicitOk,
  runFulfillmentRequest,
  setPendingFulfillment,
  strictConfirmation,
} from './fulfillment';
import {
  buildRepeatTapPlan,
  formatRepeatTapPlan,
  getPendingRepeatTap,
  isRepeatTapRunning,
  parseRepeatTapPhrase,
  setPendingRepeatTap,
  startPendingRepeatTap,
  stopRepeatTapAutomation,
} from './repeatTap';
import { formatRepoReview, reviewRepository } from './repoCopilot';
import { PLAYSTORE_DEFAULT_REPO, runPlayStoreReview } from './playStoreAdvisor';
import { openWarRoom } from '../jarvis-nav';
import { saveRoutine, formatRoutineTime } from '../routines/scheduler';
import { isSkillEnabled } from '../skills/registry';
import { buildInstalledSkillsPromptIndex, useSkill } from '../skills/skillStore';
import { buildLiveSystemStatus, buildMorningBriefing } from './morningBriefing';
import { runReelPipeline } from './reelPipeline';
import { runGeminiWebFallback } from './fallback';
import { loadExtendedPrefs } from '../jarvis-prefs';
import { getLang } from '../i18n';
import { routeTaskAgent } from '../agents/taskRouting';

export type PendingAction =
  | 'sendWhatsApp'
  | 'sendInstagram'
  | 'postInstagram'
  | 'publishReel'
  | 'sendDelegation'
  | 'placeCall'
  | 'sendSms'
  | 'fulfillmentOrder'
  | 'startRepeatTap'
  | 'sendAntigravity';

export type AgentReply = {
  text: string;
  pending?: PendingAction;
  agent?: AgentId;
  openCamera?: boolean;
  cameraAsk?: string;
  sources?: string[];
  imageUrl?: string;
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

const truthSystem = (assistantName: string): string => {
  const skillsIdx = buildInstalledSkillsPromptIndex();
  return (
    `${assistantIdentityPrompt(assistantName)} ` +
    'Never claim you already performed a phone action without returning its structured tool action JSON. ' +
    'Never claim a task, fix, bug, report or device number is completed/verified without a real tool result in this same turn. ' +
    'A pending task is ONLY pending. If a tool or real reading is unavailable, say: "Abhi real data nahi mila / yeh tool connected nahi hai." ' +
    'You DO have built-in GitHub release/update check and repo_registry tools — never claim "mere paas tool nahi hai". ' +
    'Available JSON actions: {"action":"open_app","app":"instagram|whatsapp|youtube|gemini|chatgpt|gmail|antigem"}, ' +
    '{"action":"message","app":"whatsapp|instagram","to":"name","message":"text"}, ' +
    '{"action":"play_music","query":"song"}, ' +
    '{"action":"camera_vision","ask":"question"}, ' +
    '{"action":"screen_vision","ask":"question"}, ' +
    '{"action":"search","query":"topic"}, ' +
    '{"action":"check_update"}, ' +
    '{"action":"repo_registry","query":"optional search"}, ' +
    '{"action":"use_skill","name":"skill-name"}. ' +
    (skillsIdx ? `${skillsIdx} ` : '') +
    'Never be sarcastic, rude, or dismissive.'
  );
};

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

const SETTINGS_LABELS: Record<SystemSettingsTarget, string> = {
  settings: 'Phone Settings',
  wifi: 'Wi-Fi Settings',
  bluetooth: 'Bluetooth Settings',
  display: 'Display Settings',
  sound: 'Sound Settings',
  hotspot: 'Hotspot Settings',
  dnd: 'Do Not Disturb Settings',
  storage: 'Storage Settings',
  battery: 'Battery Settings',
  apps: 'App Settings',
  accessibility: 'Accessibility Settings',
  accessibilityShortcut: 'Accessibility Shortcut Settings',
  location: 'Location Settings',
  nfc: 'NFC Settings',
  privacy: 'Privacy Dashboard',
  downloads: 'Downloads',
  appPermissions: 'App Permissions',
  mediaControls: 'Media & Sound Settings',
  developer: 'Developer Options',
  appInfo: 'App Info Settings',
  autoStart: 'AutoStart Settings',
};

/**
 * Maps Android system settings phrases directly to `DeviceControl.openSystemSettings`
 * targets so phrases like "settings" / "wifi settings" never reject as "Unknown app".
 */
export function resolveSettingsAlias(raw: string): SystemSettingsTarget | null {
  const key = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  switch (key) {
    case 'settings':
    case 'setting':
    case 'phone settings':
    case 'phone setting':
    case 'android settings':
    case 'android setting':
    case 'system settings':
    case 'mobile settings':
    case 'device settings':
      return 'settings';
    case 'wifi':
    case 'wi fi':
    case 'wifi settings':
    case 'wi fi settings':
      return 'wifi';
    case 'bluetooth':
    case 'bluetooth settings':
      return 'bluetooth';
    case 'accessibility':
    case 'accessibility settings':
      return 'accessibility';
    case 'app settings':
    case 'apps settings':
    case 'application settings':
    case 'applications settings':
      return 'apps';
    case 'display settings':
      return 'display';
    case 'sound settings':
      return 'sound';
    case 'location settings':
      return 'location';
    case 'storage settings':
      return 'storage';
    case 'battery settings':
      return 'battery';
    case 'hotspot':
    case 'hotspot settings':
      return 'hotspot';
    case 'developer options':
    case 'developer settings':
      return 'developer';
    default:
      return null;
  }
}

/**
 * Deterministic grounded answers for follow-ups about the latest real tool
 * action (especially phone Contacts lookup provenance and "search nahi kiya").
 * Prevents LLMs from inventing names like "Javed" or drifting back to older errors.
 */
export function answerGroundedToolFollowUp(text: string): string | null {
  const lastEv = getLastToolEvent();
  if (!lastEv) return null;
  const asksNumberSource =
    /\b(?:ye|yeh|wo|woh|is)\s+number\s+(?:kaise|kahan\s*se|kaha\s*se|kidhar\s*se|kis\s*se)\s*(?:mila|aaya|nikala|liya)/i.test(text) ||
    /\bnumber\s+(?:kaise|kahan\s*se|kaha\s*se)\s*(?:mila|aaya)/i.test(text) ||
    /\bwhere\s+did\s+(?:you|u)\s+get\s+(?:that|this)\s+number\b/i.test(text);
  if (asksNumberSource && lastEv.action === 'contact_lookup') {
    if (lastEv.ok && lastEv.contactName && lastEv.contactNumber) {
      return lastEv.source === 'direct phone number'
        ? `Ye number aapne seedha command me diya tha: ${lastEv.contactNumber}.`
        : `Ye number aapke phone Contacts se mila hai: ${lastEv.contactName} (${lastEv.contactNumber}).`;
    }
    return `Phone Contacts me "${lastEv.query ?? 'contact'}" search kiya tha, par koi matching number nahi mila.`;
  }
  const saysDidntSearch =
    /\b(?:tumne|aapne|tune)\s+(?:contact\s+)?search\s+nahi\s+kiya\b/i.test(text) ||
    /\bsearch\s+nahi\s+kiya\b/i.test(text) ||
    /\bdid(?:n't| not)\s+search\b/i.test(text);
  if (saysDidntSearch && lastEv.action === 'contact_lookup') {
    if (lastEv.ok && lastEv.contactName) {
      return `Maine phone Contacts me "${lastEv.query}" search kiya tha — match mila: ${lastEv.contactName} (${lastEv.contactNumber}).`;
    }
    return `Maine phone Contacts me "${lastEv.query}" search kiya tha, lekin matching contact nahi mila. Exact naam ya phone number bolo to dobara search karoon.`;
  }
  return null;
}

export async function runIntent(intent: Intent, deps: AgentDeps = {}): Promise<AgentReply> {
  const beforeSeq = getLastToolSeq();
  const reply = await runIntentInner(intent, deps);
  // Record grounded tool outcome for every non-chat command so follow-ups stay
  // anchored to the latest real action instead of older errors (like "settings").
  if (intent.kind !== 'chat') {
    // Use the monotonic sequence (not timestamps) so a handler recording within
    // the same millisecond is still recognized as already recorded.
    const handlerAlreadyRecorded = getLastToolSeq() > beforeSeq;
    const ok = !/(fail|nahi hua|nahi mila|nahi khul|nahi khula|nahi khuli|nahi paya|error|unknown app|offline hai|refused)/i.test(reply.text);
    if (!handlerAlreadyRecorded) {
      recordLastToolEvent({
        action: intent.kind,
        ok,
        summary: reply.text,
      });
    }
    recordCommandExecution({
      kind: intent.kind,
      summary: reply.text,
      ok,
      ...(ok ? {} : { error: reply.text }),
    });
    // Force re-read active agent from localStorage after the command,
    // so the voice loop and UI immediately reflect the switch.
    const currentActive = getActiveAgentId();
    pushContextTurn('assistant', reply.text, reply.agent ?? currentActive);
  }
  return reply;
}

async function runIntentInner(intent: Intent, deps: AgentDeps = {}): Promise<AgentReply> {
  const activeAgent = getActiveAgentId();

  // Strict "OK" follow-up for the two new confirmation-gated flows (also works in
  // plain text chat when no UI/voice-loop pending ref is active).
  if (intent.kind === 'chat') {
    if (getPendingFulfillment()) {
      const gate = strictConfirmation(intent.text);
      if (gate === 'ok') {
        const res = await finalizePendingFulfillment();
        return { text: res.text, agent: res.ok ? 'sentinel' : activeAgent };
      }
      if (gate === 'no') {
        setPendingFulfillment(null);
        return { text: 'Theek hai, order/booking finalize nahi kiya.', agent: 'sentinel' };
      }
    }
    const pendingRepeat = getPendingRepeatTap();
    if (pendingRepeat) {
      if (isExplicitOk(intent.text)) {
        const res = await startPendingRepeatTap();
        return { text: res.summary, agent: 'sentinel' };
      }
      if (/^(?:nahi|na|no|nope|cancel|mat|ruko|band\s*karo|abort|stop)\b/i.test(intent.text.trim())) {
        setPendingRepeatTap(null);
        return { text: 'Theek hai, auto-tap start nahi kiya.', agent: 'sentinel' };
      }
    }
  }

  switch (intent.kind) {
    case 'switchAgent': {
      stopAgentSpeech();
      const switched = setActiveAgentId(intent.agent);
      // Explicitly update the activeAgent state so the voice loop/UI immediately reflect the switch
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      saveJarvisSettings({ theme: switched.themeId, assistantName: switched.name });
      await UltronAutomation.setAssistantName({ name: switched.name }).catch(() => undefined);
      // Force update the active agent in the voice loop
      getActiveAgentId(); // re-read from localStorage in case it was updated
      const greeting = switched.switchGreeting.replace(/Boss/g, owner);
      void UltronAutomation.updateOverlay({
        title: switched.name,
        line: greeting,
        color: switched.accent,
        visible: true,
      }).catch(() => undefined);
      return { text: greeting, agent: switched.id };
    }
    case 'cycleAgent': {
      stopAgentSpeech();
      const next = cycleNextAgent(activeAgent);
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      saveJarvisSettings({ theme: next.themeId, assistantName: next.name });
      await UltronAutomation.setAssistantName({ name: next.name }).catch(() => undefined);
      const greeting = next.switchGreeting.replace(/Boss/g, owner);
      void UltronAutomation.updateOverlay({
        title: next.name,
        line: greeting,
        color: next.accent,
        visible: true,
      }).catch(() => undefined);
      return { text: greeting, agent: next.id };
    }
    case 'permanentSave': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      const resolved = resolveLastReferencedContent(intent.body);
      if (!resolved.content) {
        return { text: `${owner}, kaun si baat permanent save karni hai? Bol kar batao.`, agent: activeAgent };
      }
      try {
        const saved = await savePermanentMemory({
          content: resolved.content,
          sourceTurn: resolved.sourceTurn,
          agentId: activeAgent,
        });
        await learnRule(saved.content).catch(() => undefined);
        let driveNote = '';
        const driveTok = await getDriveAccessToken().catch(() => '');
        if (driveTok) {
          const synced = await syncPermanentMemoryFile(driveTok).then(() => true).catch(() => false);
          if (synced) driveNote = ' (Google Drive synced)';
        }
        return {
          text: `${owner}, permanent save kar liya (pinned): "${short(saved.content, 120)}"${driveNote}.`,
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Permanent save nahi hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
      }
    }
    case 'permanentRecall': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      const rows = await listPermanentMemories(10);
      if (!rows.length) {
        return { text: `${owner}, abhi koi permanent pinned memory saved nahi hai.`, agent: activeAgent };
      }
      return {
        text: `Permanent saved memories (${rows.length}):\n${rows.map((r, i) => `${i + 1}. ${short(r.content, 140)}`).join('\n')}`,
        agent: activeAgent,
      };
    }
    case 'contentPipeline': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      if (intent.notebookOnly) {
        const title = loadContentPipelineConfig().notebookTitle || 'J.A.R.V.I.S';
        deps.onStatus?.(`Gemini → Notebooks → ${title} khol raha hoon…`);
        try {
          const res = await UltronAutomation.openGeminiNotebook({ notebookTitle: title });
          return {
            text: res.notebookFound
              ? `${owner}, Gemini ka ${title} notebook khol diya.`
              : `${owner}, Gemini khol diya — left menu me Notebooks → ${title} check karo (Accessibility fallback ready).`,
            agent: activeAgent,
          };
        } catch (e) {
          return { text: `Gemini notebook nahi khul paya: ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
      }
      deps.onStatus?.('Daily Content-to-Instagram pipeline start ho raha hai…');
      const out = await runDailyContentPipeline({ topic: intent.topic, onStatus: deps.onStatus });
      return { text: out.text, pending: out.pending, agent: out.pending ? 'sentinel' : 'thunder' };
    }
    case 'delegateProject': {
      deps.onStatus?.(`${intent.targetApp === 'antigem' ? 'AntiGravity' : 'AI Studio'} ko kaam bhej raha hoon…`);
      try {
        const res = await delegateToProjectApp({
          targetApp: intent.targetApp,
          project: intent.project,
          instruction: intent.instruction,
          onStatus: deps.onStatus,
        });
        return { text: res.text, pending: res.pending, agent: res.pending ? 'sentinel' : 'ultron' };
      } catch (e) {
        return { text: `Delegation fail hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
      }
    }
    case 'checkProjectStatus': {
      const res = await checkProjectProgress({
        project: intent.project,
        syncNotebook: intent.syncNotebook,
        onStatus: deps.onStatus,
      });
      return { text: res.text, agent: 'ultron' };
    }
    case 'agentHandoff': {
      deps.onStatus?.('Multi-agent handoff start ho raha hai…');
      let lastPending: PendingAction | undefined;
      const res = await agentPipeline.run(
        intent.tasks.map((t) => t.task).join(' → '),
        intent.tasks.map((t) => ({
          agent: t.agent,
          label: t.task,
          run: async (ctx) => {
            // Defense in depth: technical/coding/bug-fix work is strictly routed
            // to Ultron or Hacker, never Dilruba, even if a caller mis-assigned it.
            const routedAgent = routeTaskAgent(t.task, getAgent(t.agent)) ?? t.agent;
            const cleanedTask = t.task
              .replace(new RegExp(`\\b${getAgent(routedAgent).name}\\b(?:\\s+(?:se|ko|par))?`, 'gi'), ' ')
              .trim();
            const parsed = (await import('../voice/commands')).parseCommand(cleanedTask || t.task, {
              assistantName: loadJarvisSettings().assistantName,
            });
            // Switch speaking context momentarily to sub-agent for this task
            const prev = getActiveAgentId();
            setActiveAgentId(routedAgent);
            try {
              if (parsed.kind !== 'agentHandoff' && parsed.kind !== 'switchAgent') {
                const sub = await runIntent(parsed, deps);
                if (sub.pending) {
                  lastPending = sub.pending;
                  ctx.pendingAction = sub.pending;
                }
                return sub.text;
              }
            } finally {
              setActiveAgentId(prev);
            }
            return `No verified result from ${getAgent(routedAgent).name} — task pending/not completed.`;
          },
        })),
      );
      return {
        text:
          res.summary?.trim() ||
          'Multi-agent handoff me koi verified result nahi mila — tasks pending hain, complete nahi hue.',
        pending: lastPending,
        agent: lastPending ? 'sentinel' : activeAgent,
      };
    }
    case 'warRoom': {
      openWarRoom({ subTab: 'team' });
      return {
        text: 'AI Team Meeting hub open kar diya hai — Chiku, Golu, Pintu, Munna, aur Bablu ready hain.',
        agent: activeAgent,
      };
    }
    case 'coCreate': {
      openWarRoom({ subTab: 'team' });
      return {
        text: `AI Team Meeting open kar diya hai — "${intent.topic}" par Munna aur Pintu ke saath direct kaam karo.`,
        agent: 'jarvis',
      };
    }
    case 'note': {
      const m = await remember({ kind: 'note', title: short(intent.body, 90), body: intent.body });
      return { text: `Note save ho gaya: ${short(m.title, 120)}`, agent: activeAgent };
    }
    case 'remember': {
      await learnRule(intent.body);
      await savePermanentMemory({ content: intent.body, category: 'rule', agentId: activeAgent }).catch(() => undefined);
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
      if (!intent.to && !intent.message) return { text: 'Kisko message bhejna hai aur kya likhna hai?', agent: activeAgent };
      // Follow-up direct chat open: "Amit big basket ki chat open karo"
      if (intent.to && !intent.message) {
        deps.onStatus?.(`WhatsApp par ${intent.to} ki chat khol raha hoon…`);
        try {
          await UltronAutomation.whatsappCompose({ to: intent.to, message: '' });
          void UltronAutomation.startJarvis?.({ wakeWord: loadJarvisSettings().wakeWord, assistantName: loadJarvisSettings().assistantName })?.catch(() => undefined);
          void UltronAutomation.showOrb?.()?.catch(() => undefined);
          void UltronAutomation.extendFollowUp?.({ durationSec: 20 })?.catch(() => undefined);
          return {
            text: `WhatsApp par ${intent.to} ki chat khol di. Agle 20 second tak message bol sakte ho.`,
            agent: activeAgent,
          };
        } catch (e) {
          return { text: `Chat open nahi ho payi (${intent.to}): ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
      }
      deps.onStatus?.('WhatsApp khol raha hoon…');
      try {
        await UltronAutomation.whatsappCompose({ to: intent.to, message: intent.message });
      } catch (e) {
        // Never trigger a MediaProjection screen-capture popup just because a
        // WhatsApp draft failed: report the real native error honestly.
        return { text: `WhatsApp draft nahi ban paya: ${short(errMsg(e), 180)}`, agent: activeAgent };
      }
      const draft = `"${short(intent.message, 160)}"${intent.to ? ` - ${intent.to} ko` : ''}`;
      if (loadExtendedPrefs().unrestrictedMode) {
        try {
          const sent = await UltronAutomation.whatsappSend();
          if (sent && (sent.sent === false || sent.cleared === false)) {
            return {
              text: 'Send verify nahi hua — message box clear nahi hua, kripya manually check karein.',
              agent: activeAgent,
            };
          }
          return { text: 'Bhej diya.', agent: activeAgent };
        } catch (e) {
          return { text: `Send nahi hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
      }
      if (deps.confirm) {
        const ok = await deps.confirm(`Bhej doon? ${draft}`);
        if (!ok) return { text: 'Theek hai, nahi bheja. Message draft me rakha hai.', agent: activeAgent };
        try {
          const sent = await UltronAutomation.whatsappSend();
          // Never claim success unless native CLICK_SEND + composer-cleared verification passed.
          if (sent && (sent.sent === false || sent.cleared === false)) {
            return {
              text: 'Send verify nahi hua — message box clear nahi hua, kripya manually check karein.',
              agent: activeAgent,
            };
          }
        } catch (e) {
          return { text: `Send nahi hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
        return { text: 'Bhej diya.', agent: activeAgent };
      }
      return { text: `Bhej doon? ${draft}`, pending: 'sendWhatsApp', agent: activeAgent };
    }
    case 'instagram': {
      if (!intent.to && !intent.message) return { text: 'Instagram par kisko message bhejna hai aur kya likhna hai?', agent: activeAgent };
      deps.onStatus?.('Instagram DM khol raha hoon…');
      try {
        await UltronAutomation.instagramCompose({ to: intent.to, message: intent.message });
      } catch (e) {
        return { text: `Instagram draft nahi ban paya: ${short(errMsg(e), 180)}`, agent: activeAgent };
      }
      const draft = `"${short(intent.message, 160)}"${intent.to ? ` - ${intent.to} ko` : ''}`;
      if (loadExtendedPrefs().unrestrictedMode) {
        try {
          await UltronAutomation.instagramSend();
          return { text: 'Instagram par bhej diya.', agent: activeAgent };
        } catch (e) {
          return { text: `Instagram send nahi hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
      }
      if (deps.confirm) {
        const ok = await deps.confirm(`Instagram par bhej doon? ${draft}`);
        if (!ok) return { text: 'Theek hai, nahi bheja. Instagram draft khula rakha hai.', agent: activeAgent };
        try {
          await UltronAutomation.instagramSend();
        } catch (e) {
          return { text: `Instagram send nahi hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
        return { text: 'Instagram par bhej diya.', agent: activeAgent };
      }
      return { text: `Bhej doon? ${draft}`, pending: 'sendInstagram', agent: activeAgent };
    }
    case 'music': {
      deps.onStatus?.(`Music chala raha hoon: ${short(intent.query, 40)}…`);
      try {
        await UltronAutomation.playMusic({ query: intent.query });
        return { text: `Gaana chala diya: ${short(intent.query, 80)}. Mic background me chalu rahega.`, agent: activeAgent };
      } catch {
        try {
          const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(intent.query)}`;
          await UltronAutomation.openUrl({ url });
          return { text: `YouTube par "${short(intent.query, 80)}" khol diya.`, agent: activeAgent };
        } catch (e) {
          return { text: `Music nahi chala paya: ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
      }
    }
    case 'camera': {
      deps.onCameraAsk?.(intent.ask);
      return {
        text: 'Camera Vision khol raha hoon. Frame capture karke batata hoon.',
        agent: activeAgent,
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
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Routine save nahi ho paya: ${short(errMsg(e), 160)}`, agent: activeAgent };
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
            run: async () => 'Gemini → Vision → Spidey chain ready',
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
            agent: 'vision',
            label: 'Screen inspect kar raha hoon',
            run: async (ctx) => {
              const r = await readScreen().catch(() => null);
              ctx.screenText = r?.text?.slice(0, 600) ?? '';
              return ctx.screenText ? 'Screen padh liya' : 'Screen vision standby';
            },
          },
          {
            agent: 'spidey',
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
            agent: 'sentinel',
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
        return { text: `${q}`, pending: result.pending, agent: activeAgent };
      }
      return { text: result.summary || 'Pipeline complete.', agent: activeAgent };
    }
    case 'readWhatsApp': {
      return readAlerts('whatsapp');
    }
    case 'readNotifications': {
      return readAlerts(intent.app);
    }
    case 'checkUpdate': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      deps.onStatus?.('GitHub Releases par real build/update status check kar raha hoon…');
      try {
        const current = await getInstalledVersion();
        const found = await checkGitHubReleaseUpdate();
        if (!found) {
          const rel = await latestGitHubRelease().catch(() => null);
          const tagInfo = rel?.tag
            ? ` Latest GitHub release tag: ${rel.tag}.`
            : ' Latest GitHub release tag abhi fetch nahi hua.';
          return {
            text: `${owner}, GitHub Releases check ho gaya — installed v${current.version} (versionCode ${current.versionCode}) vs latest GitHub release${tagInfo} Aap latest version par ho.`,
            agent: activeAgent,
          };
        }
        triggerUpdateCheck();
        const latestCode = found.versionCode ? `, versionCode ${found.versionCode}` : '';
        return {
          text: `${owner}, GitHub Releases check ho gaya — naya update available hai: latest ${found.tag} (v${found.version}${latestCode}) vs installed v${current.version} (versionCode ${current.versionCode}). Update prompt screen par ready hai — "Check & Install Update" tap karo.`,
          agent: activeAgent,
        };
      } catch (e) {
        const current = await getInstalledVersion().catch(() => ({ version: '?', versionCode: 0 }));
        return {
          text: `Installed v${current.version} (versionCode ${current.versionCode}). GitHub release check fail hua: ${short(errMsg(e), 120)}`,
          agent: activeAgent,
        };
      }
    }
    case 'repoRegistry': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      deps.onStatus?.('GitHub repo_registry.json check kar raha hoon…');
      const all = loadRepoRegistry();
      if (!all.length) {
        return {
          text: `${owner}, repo_registry.json abhi empty hai — abhi koi GitHub repo indexed nahi hai. Settings → GitHub Repo Registry me repo URL add karo, phir main yahin se list/search kar sakti hoon.`,
          agent: activeAgent,
        };
      }
      if (intent.query) {
        const hits = searchRepoRegistry(intent.query, all).slice(0, 5);
        if (!hits.length) {
          return {
            text: `${owner}, repo_registry.json me "${short(intent.query, 60)}" ke liye koi match nahi mila (total ${all.length} repos indexed hain).`,
            agent: activeAgent,
          };
        }
        const lines = hits.map((h) => `${h.entry.name}${h.entry.purpose ? ` — ${short(h.entry.purpose, 80)}` : ''}`);
        return {
          text: `${owner}, repo_registry.json me ${hits.length} match mile: ${lines.join('; ')}.`,
          agent: activeAgent,
        };
      }
      const lines = all.slice(0, 8).map((r) => `${r.name}${r.purpose ? ` (${short(r.purpose, 60)})` : ''}`);
      const more = all.length > 8 ? ` aur ${all.length - 8} more` : '';
      return {
        text: `${owner}, repo_registry.json me ${all.length} repo indexed hain: ${lines.join('; ')}${more}.`,
        agent: activeAgent,
      };
    }
    case 'voiceClone': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      return {
        text: `${owner}, external voice cloning band hai — ab sabhi agents fast local on-device voices me bolte hain.`,
        agent: intent.agent ?? activeAgent,
      };
    }
    case 'visualPlay': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      if (intent.app) {
        deps.onStatus?.(`${intent.app} open karke Visual Agent start kar raha hoon…`);
        await UltronAutomation.openAppByName({ name: intent.app }).catch(() => undefined);
      }
      void UltronAutomation.startJarvis?.({ wakeWord: loadJarvisSettings().wakeWord, assistantName: loadJarvisSettings().assistantName })?.catch(() => undefined);
      void UltronAutomation.showOrb?.()?.catch(() => undefined);
      void UltronAutomation.extendFollowUp?.({ durationSec: 20 })?.catch(() => undefined);
      const res = await runVisualAgentLoop({
        app: intent.app,
        goal: intent.goal,
        maxSteps: 10,
        maxDurationMs: 90_000,
        throttleMs: 1100,
        onStatus: deps.onStatus,
      });
      return {
        text: `${owner}, ${res.summary}`,
        agent: res.pausedForSafety ? 'sentinel' : 'vision',
      };
    }
    case 'fulfillment': {
      const res = await runFulfillmentRequest(
        { domain: intent.domain, request: intent.request },
        {
          openAppByName: (name) => UltronAutomation.openAppByName({ name }),
          openUrl: (url) => UltronAutomation.openUrl({ url }),
          readScreenText: () => UltronAutomation.screenText(),
          tapText: (label) => UltronAutomation.tap({ text: label }),
          onStatus: deps.onStatus,
        },
      );
      if (res.stage === 'awaiting_ok') {
        return { text: res.text, pending: 'fulfillmentOrder', agent: 'sentinel' };
      }
      return { text: res.text, agent: res.stage === 'error' ? activeAgent : 'sentinel' };
    }
    case 'repeatTap': {
      const parsed = parseRepeatTapPhrase(intent.raw);
      if (!parsed || parsed.action === 'stop') {
        stopRepeatTapAutomation();
        setPendingRepeatTap(null);
        return {
          text: isRepeatTapRunning() ? 'Auto-tap ko stop signal bhej diya.' : 'Auto-tap band kar diya.',
          agent: 'sentinel',
        };
      }
      const plan = buildRepeatTapPlan(parsed);
      setPendingRepeatTap(plan);
      return {
        text: `${formatRepeatTapPlan(plan)} ${plan.tosNotice} Start karne ke liye sirf exact "OK" bolo (haan/yes nahi chalega).`,
        pending: 'startRepeatTap',
        agent: 'sentinel',
      };
    }
    case 'repoReview': {
      deps.onStatus?.('Repository structure aur code review kar raha hoon…');
      const review = await reviewRepository({
        ...(intent.slug ? { slug: intent.slug } : {}),
        ...(intent.alias ? { alias: intent.alias } : {}),
        ...(intent.focus ? { focus: intent.focus } : {}),
        raw: intent.raw,
      });
      return { text: formatRepoReview(review), agent: 'ultron' };
    }
    case 'playstoreReview': {
      deps.onStatus?.('Google Play deployment blockers analyze kar raha hoon…');
      const out = await runPlayStoreReview({
        repoSlug: intent.repoSlug ?? PLAYSTORE_DEFAULT_REPO,
        ...(intent.notes ? { notes: intent.notes } : {}),
      });
      return { text: out.text, agent: 'ultron' };
    }
    case 'geminiUpgrade': {
      const res = await runGeminiUpgradeResearch(intent.topic, deps.onStatus);
      return { text: res.summary, agent: activeAgent };
    }
    case 'autonomousGoal': {
      if (!loadExtendedPrefs().autonomousEnabled) {
        return {
          text: 'Autonomous Mode abhi OFF hai. Safety ke liye pehle Top HUD ya Settings → Autonomous Mode ON karo.',
          agent: 'sentinel',
        };
      }
      const res = await runAutonomousGoal(intent.goal);
      return { text: res.summary, agent: res.pausedForApproval ? 'sentinel' : activeAgent };
    }
    case 'scroll': {
      const res = await executeLocalAction({ kind: intent.direction === 'down' ? 'scroll_down' : 'scroll_up' });
      return {
        text: res.ok ? (intent.direction === 'down' ? 'Scroll kar diya Boss.' : 'Upar scroll kar diya Boss.') : res.text,
        agent: activeAgent,
      };
    }
    case 'nav': {
      const res = await executeLocalAction({ kind: intent.action });
      return { text: res.text, agent: activeAgent };
    }
    case 'screenGroundTap': {
      // Single fast-path hybrid execution via Spidey (nodes) or Vision (0..1000 screenshot grounding).
      const res = await executeFastScreenCommand({
        goal: intent.goal,
        ...(intent.query ? { query: intent.query } : {}),
        ...(typeof intent.rowIndex === 'number' ? { rowIndex: intent.rowIndex } : {}),
        ...(intent.drag ? { forceVision: true } : {}),
      });
      return { text: res.text, agent: res.agent };
    }
    case 'selfUpgradeBridge': {
      deps.onStatus?.('Repo/ideas scan karke Antigravity prompt bana raha hoon…');
      const plan = await scanIdeasAndBuildPrompt({
        topic: intent.topic,
        ...(intent.repoUrl ? { repoUrl: intent.repoUrl } : {}),
      });
      const handoff = await sendPromptToAntigravity(plan.prompt, {
        approved: loadExtendedPrefs().unrestrictedMode,
      });
      return {
        text: `${plan.summary} ${handoff.text}`,
        agent: plan.agent,
        ...(handoff.pendingApproval ? { pending: 'sendAntigravity' as const } : {}),
      };
    }
    case 'tapTarget': {
      const res = await executeLocalAction({ kind: 'tap_target', text: intent.text });
      return { text: res.text, agent: activeAgent };
    }
    case 'searchType': {
      const res = await executeLocalAction({ kind: 'search_type', text: intent.text, mode: intent.mode });
      return { text: res.text, agent: activeAgent };
    }
    case 'liveQueue': {
      const res = await executeLocalAction({
        kind: 'step_queue',
        steps: intent.steps,
        ...(intent.app ? { app: intent.app } : {}),
        ...(intent.contact ? { contact: intent.contact } : {}),
      });
      return { text: res.text, agent: activeAgent };
    }
    case 'pressSend': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      try {
        await UltronAutomation.pressSend();
        return { text: `Message send kar diya ${owner}.`, agent: activeAgent };
      } catch (e) {
        return { text: `Send nahi hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
      }
    }
    case 'mediaGesture': {
      try {
        if (intent.action === 'like') {
          await UltronAutomation.doubleTapCenter?.();
          return { text: 'Like kar diya Boss.', agent: activeAgent };
        }
        await UltronAutomation.tapCenter?.();
        return { text: 'Tap kar diya Boss.', agent: activeAgent };
      } catch (e) {
        return { text: `Gesture fail hua: ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'remoteCommand': {
      deps.onStatus?.('Sending remote command to paired device…');
      try {
        const cfg = loadRemoteBridgeConfig();
        const sent = await sendRemoteCommand(
          {
            passcode: intent.passcode,
            screenshot: intent.screenshot,
            location: intent.location,
            ...(intent.cameraAction ? { cameraAction: intent.cameraAction } : {}),
            ...(intent.micAction ? { micAction: intent.micAction } : {}),
            remoteTask: intent.remoteTask,
            targetDevice: intent.targetDevice,
            raw: intent.raw,
          },
          cfg,
        );
        if ((intent.cameraAction === 'front' || intent.cameraAction === 'back') && sent.streamKey) {
          startRemoteCameraSession({
            relayUrl: cfg.relayUrl,
            targetDevice: sent.targetDevice,
            passcode: intent.passcode,
            commandId: sent.commandId,
            streamKey: sent.streamKey,
            lens: intent.cameraAction,
          });
        } else if (intent.cameraAction === 'off') {
          clearRemoteStreamFlags({ camera: true, targetDeviceId: sent.targetDevice.deviceId });
        }
        if (intent.micAction === 'on' && sent.streamKey) {
          startRemoteMicSession({
            relayUrl: cfg.relayUrl,
            targetDevice: sent.targetDevice,
            passcode: intent.passcode,
            commandId: sent.commandId,
            streamKey: sent.streamKey,
          });
        } else if (intent.micAction === 'off') {
          clearRemoteStreamFlags({ mic: true, targetDeviceId: sent.targetDevice.deviceId });
        }
        const parts: string[] = [];
        if (intent.screenshot) parts.push('screenshot');
        if (intent.location) parts.push('location');
        if (intent.cameraAction === 'front') parts.push('front live camera');
        else if (intent.cameraAction === 'back') parts.push('live camera');
        else if (intent.cameraAction === 'off') parts.push('camera off');
        if (intent.micAction === 'on') parts.push('audio intercom on');
        else if (intent.micAction === 'off') parts.push('mic off');
        if (intent.remoteTask) parts.push('task');
        return {
          text: `Remote request sent to ${sent.targetDevice.name} (${parts.join(', ') || 'command'}). Waiting for response.`,
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Remote request failed: ${short(errMsg(e), 180)}`, agent: activeAgent };
      }
    }
    case 'screenVisionReel': {
      deps.onStatus?.(intent.multiFrame ? 'Live Reel/video ke 2 frames dekh raha hoon…' : 'Screen dekh raha hoon…');
      try {
        const fg = await readScreen().catch(() => null);
        const frame1 = await captureScreen();
        let frameNote = '';
        if (intent.multiFrame) {
          await new Promise((r) => setTimeout(r, 800));
          const frame2 = await captureScreen().catch(() => null);
          if (frame2?.image) {
            frameNote = ' (2 moving frames analyzed ~800ms apart)';
          }
        }
        const appInfo = fg?.pkg ? `Active app: ${fg.pkg}. ` : '';
        const ans = await askAboutImage(
          `${appInfo}User asked: "${intent.ask}". Explain concisely in Hindi/Hinglish what is happening on this screen/reel${frameNote} and suggest 1 practical next step.`,
          frame1.image,
        );
        return { text: stripVendorSelfIntro(ans, loadJarvisSettings().assistantName), agent: 'vision' };
      } catch {
        const fallback = await readScreen().catch(() => null);
        if (fallback?.text) {
          return { text: `Screen (${fallback.pkg || 'active'}): ${short(fallback.text, 280)}`, agent: 'vision' };
        }
        return { text: 'Screen Vision capture fail hua — MediaProjection ya Accessibility permission check karo.', agent: 'vision' };
      }
    }
    case 'openApp': {
      const sysTarget = resolveSettingsAlias(String(intent.app));
      if (sysTarget) {
        return runIntentInner({ kind: 'openSystemSettings', what: sysTarget as Exclude<SystemSettingsTarget, 'appInfo'> }, deps);
      }
      const label = APP_LABELS[intent.app] ?? intent.app;
      deps.onStatus?.(`${label} khol raha hoon…`);
      try {
        await UltronAutomation.openApp({ app: intent.app });
        void UltronAutomation.startJarvis?.({ wakeWord: loadJarvisSettings().wakeWord, assistantName: loadJarvisSettings().assistantName })?.catch(() => undefined);
        void UltronAutomation.showOrb?.()?.catch(() => undefined);
        void UltronAutomation.extendFollowUp?.({ durationSec: 20 })?.catch(() => undefined);
      } catch (e) {
        return { text: `${label} khol nahi paya: ${short(errMsg(e), 160)}`, agent: activeAgent };
      }
      return { text: `${label} khol diya. Mic + Orb ON hai — agle 20 second tak seedha bol sakte ho.`, agent: activeAgent };
    }
    case 'torch': {
      if (!isSkillEnabled('torch')) {
        return { text: 'Torch skill off hai. Skills & Routines me enable karo.', agent: activeAgent };
      }
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      try {
        const res = await UltronAutomation.setTorch({ on: intent.on });
        return {
          text: res.on ? `Torch on kar diya ${owner}.` : `Torch band kar diya ${owner}.`,
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Torch toggle nahi hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
      }
    }
    case 'torchToggle': {
      if (!isSkillEnabled('torch')) {
        return { text: 'Torch skill off hai. Skills & Routines me enable karo.', agent: activeAgent };
      }
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      try {
        const res = await UltronAutomation.setTorch({});
        return {
          text: res.on ? `Torch on kar diya ${owner}.` : `Torch band kar diya ${owner}.`,
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Torch toggle nahi hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
      }
    }
    case 'flashlightStatus': {
      try {
        const res = await UltronAutomation.deviceControl({ action: 'has_flashlight' });
        return {
          text: res.hasFlashlight
            ? `Flashlight available hai (abhi ${res.on ? 'ON' : 'OFF'} hai).`
            : 'Is phone me back flashlight available nahi hai.',
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Flashlight check fail: ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'batteryStatus': {
      try {
        const tel = await DeviceControl.getTelemetry();
        const b = tel.battery;
        const pct = b.pct == null ? 'unknown' : `${b.pct}%`;
        const src = b.plugged && b.plugged !== 'none' ? ` (${b.plugged.toUpperCase()})` : '';
        const state = b.charging ? `charging par hai${src}` : 'charging par nahi hai';
        const extra = [
          b.tempC ? `${b.tempC}°C` : '',
          b.health && b.health !== 'Unknown' ? `health ${b.health}` : '',
        ].filter(Boolean).join(', ');
        return {
          text: `Battery ${pct} hai aur phone ${state}${extra ? ` · ${extra}` : ''}.`,
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Battery status read nahi hua: ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'storageStatus': {
      try {
        const tel = await DeviceControl.getTelemetry();
        const s = tel.storage;
        const freeGb = (s.freeBytes / (1024 * 1024 * 1024)).toFixed(1);
        const totalGb = (s.totalBytes / (1024 * 1024 * 1024)).toFixed(1);
        return {
          text: `Storage ${s.pct}% used hai — ${freeGb} GB free (${totalGb} GB total).`,
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Storage check fail: ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'cameraLaunch': {
      try {
        const action =
          intent.mode === 'front'
            ? 'open_camera_front'
            : intent.mode === 'video'
              ? 'open_camera_video'
              : 'open_camera_rear';
        await UltronAutomation.deviceControl({ action });
        const label = intent.mode === 'front' ? 'Front camera' : intent.mode === 'video' ? 'Video camera' : 'Rear camera';
        return { text: `${label} khol diya. Capture/record ke liye khud tap karo.`, agent: activeAgent };
      } catch (e) {
        return { text: `Camera open nahi hua: ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'mediaNowPlaying': {
      try {
        const np = await UltronAutomation.deviceControl({ action: 'media_now_playing' });
        if (np.needsNotificationAccess) {
          return { text: 'Active media metadata ke liye Notification Access ON karo.', agent: activeAgent };
        }
        if (!np.ok) {
          return { text: `Media info fail: ${short(np.reason || 'unavailable', 140)}`, agent: activeAgent };
        }
        if (!np.title && !np.artist) {
          return { text: 'Abhi koi active media track nahi mil raha.', agent: activeAgent };
        }
        return {
          text: `${np.playing ? 'Chal raha hai' : 'Paused hai'}: ${np.title || 'Unknown track'}${np.artist ? ` — ${np.artist}` : ''}.`,
          agent: activeAgent,
        };
      } catch (e) {
        return { text: `Media info fail: ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'scrollDir': {
      try {
        if (intent.direction === 'left') await UltronAutomation.scrollLeft?.();
        else await UltronAutomation.scrollRight?.();
        return { text: `${intent.direction === 'left' ? 'Left' : 'Right'} scroll kar diya.`, agent: activeAgent };
      } catch (e) {
        return { text: `Scroll fail: ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'navExtended': {
      try {
        await UltronAutomation.press({ action: intent.action });
        const label =
          intent.action === 'recents'
            ? 'Recent apps'
            : intent.action === 'notifications'
              ? 'Notification panel'
              : intent.action === 'quickSettings'
                ? 'Quick settings'
                : 'Screenshot';
        return { text: `${label} action execute ho gaya.`, agent: activeAgent };
      } catch (e) {
        return { text: `Navigation fail (Accessibility ON hai?): ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'copyText': {
      try {
        await UltronAutomation.deviceControl({ action: 'copy_text', label: intent.text });
        return { text: `Clipboard me copy kar diya: "${short(intent.text, 60)}".`, agent: activeAgent };
      } catch (e) {
        return { text: `Copy fail: ${short(errMsg(e), 140)}`, agent: activeAgent };
      }
    }
    case 'deviceControl': {
      if (!isSkillEnabled(intent.action === 'set_alarm' ? 'reminder' : 'torch')) {
        return { text: 'Ye hardware skill off hai. Skills & Routines me on karo.', agent: activeAgent };
      }
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      try {
        const res = await UltronAutomation.deviceControl({
          action: intent.action,
          value: intent.value,
          mode: intent.mode,
          hour: intent.hour,
          minute: intent.minute,
          label: intent.label,
        });
        if (res?.openedSettings) {
          return {
            text: res.reason
              ? `${res.reason} Settings khol diya hai.`
              : `Direct change restricted tha — Settings khol diya ${owner}.`,
            agent: activeAgent,
          };
        }
        if (intent.action === 'set_alarm') {
          return {
            text: `Alarm set kar diya ${owner}: ${formatRoutineTime(intent.hour ?? 7, intent.minute ?? 0)}.`,
            agent: activeAgent,
          };
        }
        if (typeof res?.brightnessPct === 'number') {
          return { text: `Brightness ${res.brightnessPct}% kar diya ${owner}.`, agent: activeAgent };
        }
        if (intent.action === 'set_ringer_mode' && intent.mode) {
          return { text: `Ringer mode ${intent.mode.toUpperCase()} kar diya ${owner}.`, agent: activeAgent };
        }
        if (typeof intent.value === 'number' && /(volume|brightness)/.test(intent.action)) {
          return { text: `${intent.action.replace(/_/g, ' ')} → ${intent.value}% (${owner}).`, agent: activeAgent };
        }
        return { text: `Ho gaya ${owner}: ${intent.action.replace(/_/g, ' ')}.`, agent: activeAgent };
      } catch (e) {
        return { text: `Device action fail hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
      }
    }
    case 'morningBriefing': {
      if (!isSkillEnabled('morning_briefing')) {
        return { text: 'Morning Briefing skill off hai. Skills & Routines me on karo.', agent: activeAgent };
      }
      deps.onStatus?.('Overnight messages aur reminders check kar raha hoon…');
      const brief = await buildMorningBriefing({ markDone: true });
      return { text: brief.text, agent: activeAgent };
    }
    case 'systemStatus': {
      deps.onStatus?.('Live battery, RAM aur task queue check kar raha hoon…');
      const status = await buildLiveSystemStatus();
      return { text: status.text, agent: activeAgent };
    }
    case 'reel': {
      if (!isSkillEnabled('daily_reel_post')) {
        return { text: 'Daily Reel / Short skill off hai. Skills & Routines me enable karo.', agent: activeAgent };
      }
      deps.onStatus?.(`${intent.topic} ke liye 4-step Reel pipeline start…`);
      const out = await runReelPipeline(intent.topic, intent.platform, deps.onStatus);
      return { text: out.text, pending: out.pending, agent: activeAgent };
    }
    case 'openUnknown': {
      const sysTarget = resolveSettingsAlias(intent.heard);
      if (sysTarget) {
        return runIntentInner({ kind: 'openSystemSettings', what: sysTarget as Exclude<SystemSettingsTarget, 'appInfo'> }, deps);
      }
      if (isSkillEnabled('open_app')) {
        try {
          const opened = await UltronAutomation.openAppByName({ name: intent.heard });
          return { text: `${opened.app} khol diya.`, agent: activeAgent };
        } catch {
          // Fall through to suggestion / honest reply
        }
      }
      if (intent.suggestion && intent.label) {
        return {
          text: `Did you mean ${intent.label}? "${short(intent.heard, 40)}" sahi naam nahi laga. Bolo "${intent.label} kholo".`,
          agent: activeAgent,
        };
      }
      return { text: `"${short(intent.heard, 40)}" naam ka app samajh nahi aaya. Exact naam bolo, jaise YouTube ya WhatsApp.`, agent: activeAgent };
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
    case 'dnd': {
      try {
        const res = await DeviceControl.setDnd({ on: intent.on });
        if (!res.granted) {
          return { text: 'DND access off hai — Settings khol diya hai. Allow karke phir bolo.' };
        }
        return { text: intent.on ? 'Do Not Disturb ON kar diya Boss.' : 'Do Not Disturb OFF kar diya Boss.' };
      } catch (e) {
        return { text: `DND toggle fail: ${short(errMsg(e), 140)}` };
      }
    }
    case 'timer': {
      try {
        await DeviceControl.setTimer({ seconds: intent.seconds, label: intent.label });
        const mins = intent.seconds >= 60 ? `${Math.round(intent.seconds / 60)} min` : `${intent.seconds} sec`;
        return { text: `${mins} ka timer set kar diya Boss.` };
      } catch (e) {
        return { text: `Timer set nahi hua: ${short(errMsg(e), 140)}` };
      }
    }
    case 'wakeScreen': {
      try {
        await UltronAutomation.wakeScreen?.();
        return { text: 'Screen on.' };
      } catch (e) {
        return { text: `Screen wake fail: ${short(errMsg(e), 120)}` };
      }
    }
    case 'lockScreen': {
      try {
        await releaseJsWakeLock();
        if (UltronAutomation.lockScreen) {
          await UltronAutomation.lockScreen();
        } else {
          await UltronAutomation.press({ action: 'lock' });
        }
        return { text: 'Screen locked.' };
      } catch (e) {
        return { text: short(errMsg(e), 160) || 'Accessibility OFF hai — screen lock ke liye ON karo.' };
      }
    }
    case 'sleepVoice': {
      try {
        await releaseJsWakeLock();
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ultron:voice-sleep'));
        if (UltronAutomation.sleepVoice) await UltronAutomation.sleepVoice();
        else await UltronAutomation.stopJarvis();
      } catch {
        /* best effort cleanup */
      }
      return { text: 'Sleeping.' };
    }
    case 'powerDialog': {
      try {
        try {
          await DeviceControl.powerDialog();
        } catch {
          await UltronAutomation.press({ action: 'power' });
        }
        return { text: 'Power menu khol diya. Shut down ya restart tap karo.' };
      } catch (e) {
        return { text: short(errMsg(e), 160) };
      }
    }
    case 'openSystemSettings': {
      const label = SETTINGS_LABELS[intent.what] ?? `${intent.what} settings`;
      try {
        await DeviceControl.openSystemSettings({ what: intent.what });
        recordLastToolEvent({ action: 'openSystemSettings', ok: true, summary: `${label} khol diya.`, source: 'Android Settings' });
        return { text: `${label} khol diya.`, agent: activeAgent };
      } catch (e) {
        // Fallback to native UltronAutomation Settings intent map when DeviceControl bridge isn't available.
        try {
          await UltronAutomation.openApp({ app: intent.what as TargetApp });
          recordLastToolEvent({ action: 'openSystemSettings', ok: true, summary: `${label} khol diya.`, source: 'Android Settings' });
          return { text: `${label} khol diya.`, agent: activeAgent };
        } catch {
          const msg = `Settings nahi khuli: ${short(errMsg(e), 140)}`;
          recordLastToolEvent({ action: 'openSystemSettings', ok: false, summary: msg, source: 'Android Settings' });
          return { text: msg, agent: activeAgent };
        }
      }
    }
    case 'igSkill': {
      if (!isSkillEnabled('instagram_growth_pack')) {
        return { text: 'Instagram Growth Pack off hai — Routines → Skills me ON karo.', agent: 'thunder' };
      }
      deps.onStatus?.(`/${intent.skill} chala raha hoon…`);
      try {
        const res = await runIgSkill(intent.skill, intent.input);
        const safetyNote = res.skill.requiresSentinelConfirm
          ? '\n(Draft only — Sentinel gate active; post/comment/DM khud review karke send karo.)'
          : '';
        return {
          text: `[${res.skill.command} · Human score ${res.slopScore ?? '?'}/100]\n${short(res.output, 1400)}${safetyNote}`,
          agent: 'thunder',
        };
      } catch (e) {
        return { text: `/${intent.skill} fail: ${short(errMsg(e), 160)}`, agent: 'thunder' };
      }
    }
    case 'readCalls': {
      try {
        const perms = await CallsSms.permissionStatus();
        if (!perms.callLog) {
          return { text: 'Call Log permission off hai. Device → Calls & SMS me allow karo.' };
        }
        const { calls } = await CallsSms.recentCallLog({ limit: 25 });
        return { text: summarizeMissedCalls(calls, 24), agent: activeAgent };
      } catch (e) {
        return { text: `Call log nahi padh paya: ${short(errMsg(e), 160)}` };
      }
    }
    case 'readSms': {
      try {
        const perms = await CallsSms.permissionStatus();
        if (!perms.readSms) {
          return { text: 'SMS Read permission off hai. Device → Calls & SMS me allow karo.' };
        }
        const { messages } = await CallsSms.readSms({ limit: 20, query: intent.query });
        return { text: summarizeSmsInbox(messages, 5), agent: activeAgent };
      } catch (e) {
        return { text: `SMS nahi padh paya: ${short(errMsg(e), 160)}` };
      }
    }
    case 'call': {
      const target = intent.target.trim();
      const digitsOnly = target.replace(/[^0-9+*#]/g, '');
      let name = target;
      let number = digitsOnly.replace(/[^0-9]/g, '').length >= 5 ? digitsOnly : '';
      let matchedBy: 'exact' | 'tokens' | 'fuzzy' = 'exact';
      let alts: string[] = [];
      let source = 'direct phone number';
      if (!number) {
        source = 'phone Contacts';
        try {
          const perms = await CallsSms.permissionStatus();
          if (!perms.contacts) {
            const msg = `${target} ko call karne ke liye Contacts permission allow karo (Device → Calls & SMS), ya seedha number bolo.`;
            recordLastToolEvent({ action: 'contact_lookup', ok: false, query: target, source, summary: msg });
            return { text: msg };
          }
          const matches = await lookupContactsFuzzy(
            target,
            async (q, limit) => (await CallsSms.searchContacts({ query: q, limit })).contacts ?? [],
            4,
          );
          if (!matches.length) {
            const msg = `Phone Contacts me "${target}" ya milta-julta koi contact nahi mila. Exact naam ya number bolo.`;
            recordLastToolEvent({ action: 'contact_lookup', ok: false, query: target, source, summary: msg });
            return { text: msg };
          }
          name = matches[0].name;
          number = matches[0].number;
          matchedBy = matches[0].matchedBy;
          alts = matches.slice(1, 3).map((m) => `${m.name} (${m.number})`);
        } catch (e) {
          const msg = `Contact lookup fail: ${short(errMsg(e), 140)}`;
          recordLastToolEvent({ action: 'contact_lookup', ok: false, query: target, source, summary: msg });
          return { text: msg };
        }
      }
      if (loadExtendedPrefs().unrestrictedMode) {
        try {
          await CallsSms.dialOrCall({ number, direct: true });
          return { text: `${name} (${number}) ko call laga raha hoon.`, agent: activeAgent };
        } catch (e) {
          return { text: `Call fail hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
      }
      setPendingComms({ kind: 'placeCall', name, number });
      const altNote = alts.length ? ` Dusre matches: ${alts.join(', ')}.` : '';
      const ask =
        matchedBy === 'fuzzy'
          ? `Exact "${target}" nahi mila. Sabse kareebi contact "${name}" (${number}) mila.${altNote} Isse call laga doon? "Haan" ya "Nahi" bolo.`
          : `${name} (${number}) ko call laga doon? "Haan" ya "Nahi" bolo.${altNote}`;
      recordLastToolEvent({
        action: 'contact_lookup',
        ok: true,
        query: target,
        source,
        contactName: name,
        contactNumber: number,
        alternatives: alts,
        summary: `Contacts search "${target}" -> matched ${name} (${number}) [${matchedBy}].`,
      });
      return {
        text: ask,
        pending: 'placeCall',
        agent: 'sentinel',
      };
    }
    case 'sms': {
      const target = intent.to.trim();
      const body = intent.body.trim();
      const digitsOnly = target.replace(/[^0-9+*#]/g, '');
      let name = target;
      let number = digitsOnly.replace(/[^0-9]/g, '').length >= 5 ? digitsOnly : '';
      let matchedBy: 'exact' | 'tokens' | 'fuzzy' = 'exact';
      let alts: string[] = [];
      let source = 'direct phone number';
      if (!number) {
        source = 'phone Contacts';
        try {
          const perms = await CallsSms.permissionStatus();
          if (!perms.contacts) {
            const msg = `${target} ko SMS karne ke liye Contacts permission allow karo (Device → Calls & SMS), ya seedha number bolo.`;
            recordLastToolEvent({ action: 'contact_lookup', ok: false, query: target, source, summary: msg });
            return { text: msg };
          }
          const matches = await lookupContactsFuzzy(
            target,
            async (q, limit) => (await CallsSms.searchContacts({ query: q, limit })).contacts ?? [],
            4,
          );
          if (!matches.length) {
            const msg = `Phone Contacts me "${target}" ya milta-julta koi contact nahi mila. Exact naam ya number bolo.`;
            recordLastToolEvent({ action: 'contact_lookup', ok: false, query: target, source, summary: msg });
            return { text: msg };
          }
          name = matches[0].name;
          number = matches[0].number;
          matchedBy = matches[0].matchedBy;
          alts = matches.slice(1, 3).map((m) => `${m.name} (${m.number})`);
        } catch (e) {
          const msg = `Contact lookup fail: ${short(errMsg(e), 140)}`;
          recordLastToolEvent({ action: 'contact_lookup', ok: false, query: target, source, summary: msg });
          return { text: msg };
        }
      }
      if (loadExtendedPrefs().unrestrictedMode) {
        try {
          await CallsSms.sendSms({ number, body, direct: true });
          return { text: `${name} ko SMS bhej diya.`, agent: activeAgent };
        } catch (e) {
          return { text: `SMS fail hua: ${short(errMsg(e), 160)}`, agent: activeAgent };
        }
      }
      setPendingComms({ kind: 'sendSms', name, number, body });
      const altNote = alts.length ? ` Dusre matches: ${alts.join(', ')}.` : '';
      const ask =
        matchedBy === 'fuzzy'
          ? `Exact "${target}" nahi mila. Sabse kareebi contact "${name}" (${number}) mila.${altNote} SMS "${short(body, 80)}" bhej doon? "Haan" ya "Nahi" bolo.`
          : `${name} (${number}) ko SMS "${short(body, 80)}" bhej doon? "Haan" ya "Nahi" bolo.${altNote}`;
      recordLastToolEvent({
        action: 'contact_lookup',
        ok: true,
        query: target,
        source,
        contactName: name,
        contactNumber: number,
        alternatives: alts,
        summary: `Contacts search "${target}" -> matched ${name} (${number}) [${matchedBy}].`,
      });
      return {
        text: ask,
        pending: 'sendSms',
        agent: 'sentinel',
      };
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
    case 'localScreenshot': {
      deps.onStatus?.('Screenshot le raha hoon…');
      try {
        const fast = await UltronAutomation.captureScreenBase64?.({ maxWidth: 720, quality: 70 }).catch(() => null);
        const img = fast?.image || (await captureScreen().then((s) => s.image).catch(() => ''));
        if (!img) {
          return {
            text: 'Screenshot capture nahi hua — Accessibility Service ya Screen Vision permission check karo.',
            agent: 'vision',
          };
        }
        return {
          text: 'Screenshot captured. Dusre phone ke liye "password <code> screenshot send karo" bolo.',
          imageUrl: img,
          agent: 'vision',
        };
      } catch (e) {
        return { text: `Screenshot fail hua: ${short(errMsg(e), 160)}`, agent: 'vision' };
      }
    }
    case 'greeting': {
      const owner = loadExtendedPrefs().ownerTitle || 'Boss';
      return { text: instantGreetingReply(intent.text, owner), agent: activeAgent };
    }
    case 'findPhone': {
      const res = await actionEngine.findMyPhone();
      return { text: res.text, agent: 'sentinel' };
    }
    case 'navigate': {
      const res = await actionEngine.navigateToPlace(intent.destination);
      return { text: res.text, agent: 'spidey' };
    }
    case 'dailyReport': {
      const res = await actionEngine.generateDailyReport();
      return { text: res.text, agent: 'biz' };
    }
    case 'createResume': {
      const res = await actionEngine.generateResumeDraft();
      return { text: res.text, agent: 'biz' };
    }
    case 'analyzePdf': {
      const res = await actionEngine.analyzeLatestPdf(intent.query);
      return { text: res.text, agent: 'hacker' };
    }
    case 'screenRecord': {
      const res = await actionEngine.startScreenRecordingAssist();
      return { text: res.text, agent: 'vision' };
    }
    case 'hiringPoster': {
      const res = await actionEngine.generateHiringPosterDraft(intent.role);
      return { text: res.text, agent: 'biz' };
    }
    case 'setBrainMode': {
      const next = brainEngine.setMode(intent.mode);
      return {
        text: next === 'privacy'
          ? 'Offline mode ON. Local commands & offline brain active.'
          : 'Online mode ON. Cloud AI & live search active.',
        agent: activeAgent,
      };
    }
    case 'executeRoutine': {
      const res = await actionEngine.executeSavedRoutine(intent.query);
      return { text: res.text, agent: activeAgent };
    }
    case 'screen': {
      const r = await readScreen().catch(() => null);
      if (r?.text) return { text: r.text.slice(0, 1500), agent: activeAgent };
      const shot = await captureScreen();
      const ans = await askWithMemory(intent.ask || 'Is screen par kya hai? Hindi me short batao.', {
        image: shot.image,
        agentId: activeAgent,
        system: truthSystem(loadJarvisSettings().assistantName),
      });
      return { text: stripVendorSelfIntro(ans, loadJarvisSettings().assistantName), agent: activeAgent };
    }
    case 'upgrade': {
      deps.onStatus?.('Internet par research chal raha hai…');
      const rep = await researchUpgrades(intent.topic);
      return { text: rep.hindi, agent: activeAgent };
    }
    case 'search': {
      if (!isDeviceOnline()) {
        return { text: buildHonestOfflineReply(intent.query), agent: activeAgent };
      }
      const aname = loadJarvisSettings().assistantName;
      const ans = await askWithMemory(
        `Search these for: ${intent.query}. Gar latest info pata ho to batao, warna clearly bolo ki live search nahi hua. Hindi me chhota jawab.`,
        { agentId: activeAgent, system: truthSystem(aname) },
      );
      return { text: stripVendorSelfIntro(ans, aname, userAskedBackendApi(intent.query)), agent: activeAgent };
    }
    case 'chat':
    default: {
      if (!intent.text) return { text: `Bolo ${loadExtendedPrefs().ownerTitle || 'Boss'}.`, agent: activeAgent };
      const grounded = answerGroundedToolFollowUp(intent.text);
      if (grounded) return { text: grounded, agent: activeAgent };
      if (brainEngine.isMultiStepGoal(intent.text)) {
        deps.onStatus?.('Planning & executing multi-step goal…');
        const goalRun = await brainEngine.executeGoalPlan(intent.text);
        return { text: goalRun.report, agent: activeAgent };
      }
      const aname = loadJarvisSettings().assistantName;
      let cleanText = '';
      let action = null;
      let sources: string[] = [];
      try {
        if (typeof askWithMemoryWithAction === 'function') {
          const res = await askWithMemoryWithAction(intent.text, { agentId: activeAgent, system: truthSystem(aname) });
          cleanText = res.text;
          action = res.action;
          sources = Array.isArray((res as { sources?: string[] }).sources) ? (res as { sources?: string[] }).sources! : [];
        } else {
          const raw = await askWithMemory(intent.text, { agentId: activeAgent, system: truthSystem(aname) });
          action = extractStructuredAction(raw);
          cleanText = stripVendorSelfIntro(raw, aname, userAskedBackendApi(intent.text));
        }
      } catch (e) {
        if (loadExtendedPrefs().autoGeminiFallback && isSkillEnabled('gemini_fallback')) {
          const fb = await runGeminiWebFallback(intent.text, { onStatus: deps.onStatus });
          if (fb.action) {
            if (fb.action.action === 'open_app') {
              const fbSys = resolveSettingsAlias(fb.action.app);
              if (fbSys) return runIntent({ kind: 'openSystemSettings', what: fbSys as Exclude<SystemSettingsTarget, 'appInfo'> }, deps);
              if (fb.action.app in PKG_BY_APP) return runIntent({ kind: 'openApp', app: fb.action.app as TargetApp }, deps);
            }
          }
          return { text: fb.text, agent: activeAgent };
        }
        throw e;
      }
      if (action) {
        if (action.action === 'open_app') {
          const actSys = resolveSettingsAlias(action.app);
          if (actSys) return runIntent({ kind: 'openSystemSettings', what: actSys as Exclude<SystemSettingsTarget, 'appInfo'> }, deps);
          if (action.app in PKG_BY_APP) return runIntent({ kind: 'openApp', app: action.app as TargetApp }, deps);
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
        if (action.action === 'check_update') {
          return runIntent({ kind: 'checkUpdate' }, deps);
        }
        if (action.action === 'repo_registry') {
          return runIntent({ kind: 'repoRegistry', ...(action.query ? { query: action.query } : {}) }, deps);
        }
        if (action.action === 'use_skill') {
          const loaded = useSkill(action.name);
          if (!loaded.ok) return { text: loaded.error, agent: activeAgent };
          const follow = await askWithMemory(
            `Follow this verified skill playbook (${loaded.name} v${loaded.version}) to answer the user concisely without echoing raw markdown or JSON:\n\n${loaded.body}\n\nUser request: ${intent.text}`,
            { agentId: activeAgent, system: truthSystem(aname) },
          );
          return {
            text: stripVendorSelfIntro(follow, aname, userAskedBackendApi(intent.text)),
            agent: activeAgent,
          };
        }
      }
      const withSource = sources.length
        ? `${cleanText}\nSource: ${sources.join(', ')}`
        : cleanText;
      return { text: withSource || `Bolo ${loadExtendedPrefs().ownerTitle || 'Boss'}.`, agent: activeAgent, ...(sources.length ? { sources } : {}) };
    }
  }
}

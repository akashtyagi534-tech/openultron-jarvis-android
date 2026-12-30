/**
 * Hindi/Hinglish voice commands -> structured intents.
 *
 * Pure text in, intent out: no microphone, no network, so it is fully
 * unit-tested. The agent executor then decides what to do (and what needs a
 * spoken confirmation).
 */
import type { TargetApp } from '../../plugins/automation';
import { matchThemeSpeech, type ThemeId } from '../themes';
import { parseMathRequest } from '../offline/math';
import { parseRoutinePhrase, type RoutineStepSpec } from '../routines/scheduler';
import type { IgSkillId } from '../social/igSkills';
import {
  isGenericAgentCycleSpeech,
  loadAgents,
  matchAgentSwitchSpeech,
  type AgentId,
} from '../agents/registry';
import { routeTaskAgent } from '../agents/taskRouting';
import { autocorrectTranscriptText } from './autocorrect';
import { matchLocalCommand, type ProLiveStep } from './localRouter';
import { parseRemoteCommandText, type RemoteCameraAction, type RemoteMicAction } from '../remote/remoteBridge';
import {
  APP_AUTO_OPEN_SCORE,
  APP_META,
  APP_SUGGEST_SCORE,
  fuzzyAppMatch,
  splitWake,
  DEFAULT_ASSISTANT_NAME,
} from './fuzzy';

export type Intent =
  | { kind: 'note'; body: string }
  | { kind: 'remember'; body: string }
  | { kind: 'recall'; query: string }
  | { kind: 'whatsapp'; to: string; message: string; send: boolean }
  | { kind: 'instagram'; to: string; message: string; send: boolean }
  | { kind: 'music'; query: string }
  | { kind: 'camera'; ask: string }
  | { kind: 'pipeline'; flow: 'gemini-to-instagram'; prompt: string; target?: string }
  | {
      kind: 'scheduleRoutine';
      hour: number;
      minute: number;
      recurrence: 'daily' | 'once';
      command: string;
      label: string;
      steps: RoutineStepSpec[];
    }
  | { kind: 'readWhatsApp' }
  | { kind: 'readNotifications'; app?: TargetApp }
  | { kind: 'openApp'; app: TargetApp }
  | { kind: 'openUnknown'; heard: string; suggestion?: TargetApp; label?: string }
  | { kind: 'torch'; on: boolean }
  | { kind: 'torchToggle' }
  | { kind: 'flashlightStatus' }
  | { kind: 'batteryStatus' }
  | { kind: 'storageStatus' }
  | { kind: 'cameraLaunch'; mode: 'front' | 'rear' | 'video' }
  | { kind: 'mediaNowPlaying' }
  | { kind: 'scrollDir'; direction: 'left' | 'right' }
  | { kind: 'navExtended'; action: 'recents' | 'notifications' | 'quickSettings' | 'screenshot' }
  | { kind: 'copyText'; text: string }
  | {
      kind: 'deviceControl';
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
        | 'brightness_up'
        | 'brightness_down'
        | 'set_brightness'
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
    }
  | { kind: 'morningBriefing' }
  | { kind: 'systemStatus' }
  | { kind: 'reel'; platform: 'instagram' | 'youtube'; topic: string }
  | { kind: 'askApp'; app: 'gemini' | 'chatgpt'; prompt: string }
  | { kind: 'youtube'; query: string }
  | { kind: 'screen'; ask: string }
  | { kind: 'localScreenshot' }
  | { kind: 'screenRecord' }
  | { kind: 'findPhone' }
  | { kind: 'navigate'; destination: string }
  | { kind: 'dailyReport' }
  | { kind: 'createResume' }
  | { kind: 'analyzePdf'; query?: string }
  | { kind: 'hiringPoster'; role?: string }
  | { kind: 'setBrainMode'; mode: 'cloud' | 'privacy' }
  | { kind: 'executeRoutine'; query?: string }
  | { kind: 'greeting'; text: string }
  | { kind: 'upgrade'; topic: string }
  | { kind: 'search'; query: string }
  | { kind: 'switchAgent'; agent: AgentId }
  | { kind: 'cycleAgent' }
  | { kind: 'permanentSave'; body: string }
  | { kind: 'permanentRecall'; query: string }
  | { kind: 'contentPipeline'; topic?: string; notebookOnly?: boolean }
  | { kind: 'delegateProject'; targetApp: 'antigem' | 'aistudio'; project: string; instruction: string }
  | { kind: 'checkProjectStatus'; project?: string; syncNotebook?: boolean }
  | { kind: 'agentHandoff'; tasks: Array<{ agent: AgentId; task: string }> }
  | { kind: 'warRoom'; action: 'start' | 'schedule'; hour?: number; minute?: number }
  | { kind: 'coCreate'; agents: AgentId[]; topic: string; format: 'song' | 'poem' | 'script' | 'story' }
  | { kind: 'geminiUpgrade'; topic: string }
  | { kind: 'checkUpdate' }
  | { kind: 'repoRegistry'; query?: string }
  | { kind: 'voiceClone'; name?: string; agent?: AgentId }
  | { kind: 'visualPlay'; app?: string; goal: string }
  | { kind: 'fulfillment'; domain: 'flight' | 'ride' | 'shopping'; request: string }
  | { kind: 'repeatTap'; raw: string }
  | { kind: 'repoReview'; raw: string; slug?: string; alias?: string; focus?: string }
  | { kind: 'playstoreReview'; raw: string; repoSlug?: string; notes?: string }
  | { kind: 'screenGroundTap'; goal: string; query?: string; rowIndex?: number; drag?: boolean }
  | { kind: 'selfUpgradeBridge'; topic: string; repoUrl?: string }
  | {
      kind: 'remoteCommand';
      passcode: string;
      screenshot: boolean;
      location: boolean;
      cameraAction?: RemoteCameraAction;
      micAction?: RemoteMicAction;
      remoteTask: string;
      targetDevice?: string;
      raw: string;
    }
  | { kind: 'screenVisionReel'; ask: string; multiFrame: boolean }
  | { kind: 'scroll'; direction: 'down' | 'up' }
  | { kind: 'nav'; action: 'back' | 'home' }
  | { kind: 'tapTarget'; text: string }
  | { kind: 'searchType'; text: string; mode: 'search' | 'type' }
  | { kind: 'liveQueue'; steps: ProLiveStep[]; app?: 'whatsapp'; contact?: string }
  | { kind: 'pressSend' }
  | { kind: 'mediaGesture'; action: 'like' | 'togglePlay' }
  | { kind: 'autonomousGoal'; goal: string }
  | { kind: 'theme'; theme: ThemeId }
  | { kind: 'setName'; name: string }
  | { kind: 'math'; raw: string; expr: string; value: number }
  | { kind: 'time'; what: 'time' | 'date' | 'both' }
  | { kind: 'call'; target: string }
  | { kind: 'sms'; to: string; body: string }
  | { kind: 'readSms'; query?: string }
  | { kind: 'readCalls' }
  | { kind: 'dnd'; on: boolean }
  | { kind: 'timer'; seconds: number; label?: string }
  | { kind: 'wakeScreen' }
  | { kind: 'lockScreen' }
  | { kind: 'sleepVoice' }
  | { kind: 'powerDialog' }
  | {
      kind: 'openSystemSettings';
      what:
        | 'settings'
        | 'wifi'
        | 'bluetooth'
        | 'display'
        | 'sound'
        | 'hotspot'
        | 'dnd'
        | 'storage'
        | 'battery'
        | 'apps'
        | 'accessibility'
        | 'accessibilityShortcut'
        | 'location'
        | 'nfc'
        | 'privacy'
        | 'downloads'
        | 'appPermissions'
        | 'mediaControls'
        | 'developer'
        | 'autoStart';
    }
  | { kind: 'igSkill'; skill: IgSkillId; input: string }
  | { kind: 'file'; action: 'list' | 'open' | 'details' | 'compress' | 'delete' | 'undo'; name?: string }
  | { kind: 'chat'; text: string };

export type ParseOptions = { assistantName?: string };

export const stripWake = (raw: string, assistantName = DEFAULT_ASSISTANT_NAME): string => {
  const split = splitWake(raw, assistantName);
  return split.matched ? split.command : raw.trim();
};

export const hasWakeWord = (raw: string, assistantName = DEFAULT_ASSISTANT_NAME): boolean =>
  splitWake(raw.trim(), assistantName).matched;

const APPS: Array<[RegExp, TargetApp]> = [
  [/whats\s?app|व्हाट्स/, 'whatsapp'],
  [/you\s?tube|यूट्यूब/, 'youtube'],
  [/gemini|जेमिनी/, 'gemini'],
  [/chat\s?gpt|चैटजीपीटी|\bgpt\b/, 'chatgpt'],
  [/anti\s?gem|एंटीजेम/, 'antigem'],
  [/insta(gram)?|इंस्टा/, 'instagram'],
  [/gmail|\bmail\b|मेल/, 'gmail'],
];

const APP_LABELS: Record<TargetApp, string> = {
  whatsapp: 'WhatsApp',
  youtube: 'YouTube',
  gemini: 'Gemini',
  chatgpt: 'ChatGPT',
  antigem: 'AntiGem',
  instagram: 'Instagram',
  gmail: 'Gmail',
};

const appFromText = (low: string): TargetApp | null => {
  for (const [re, app] of APPS) if (re.test(low)) return app;
  return null;
};

const cleanText = (s: string): string => s.replace(/\s+/g, ' ').replace(/^[\s:,\-–—]+|[\s:,\-–—]+$/g, '').trim();

/**
 * Extract the target agent from a voice-clone command, e.g.
 * "Yeh voice Dilruba ko set karo" -> 'dilruba', "Hacker par set karo" -> 'hacker'.
 * Matches every one of the 9 agents by name/id/alias as whole words.
 */
function matchVoiceCloneAgentTarget(low: string): AgentId | null {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const tokens = normalize(low).split(' ').filter(Boolean);
  if (!tokens.length) return null;
  const candidates: Array<{ agent: AgentId; alias: string[] }> = [];
  for (const agent of loadAgents()) {
    const names = new Set([agent.name, agent.id, ...agent.aliases].map(normalize).filter(Boolean));
    for (const alias of names) candidates.push({ agent: agent.id, alias: alias.split(' ') });
  }
  // Longest alias first so "spiderman" wins over "spider".
  candidates.sort((a, b) => b.alias.length - a.alias.length);
  for (const { agent, alias } of candidates) {
    if (!alias.length) continue;
    for (let i = 0; i + alias.length <= tokens.length; i++) {
      let ok = true;
      for (let j = 0; j < alias.length; j++) {
        if (tokens[i + j] !== alias[j]) {
          ok = false;
          break;
        }
      }
      if (ok) return agent;
    }
  }
  return null;
}

/** Lowercase only for matching; the intent keeps the original text. */
export function parseCommand(raw: string, opts: ParseOptions = {}): Intent {
  const assistantName = opts.assistantName || DEFAULT_ASSISTANT_NAME;
  // Levenshtein auto-correction middleware runs on the transcript BEFORE intent
  // matching so STT typos / phonetic mishearings (watsapp, yotube, gemni…) route
  // to the right command while ordinary words and contact names stay intact.
  const clean = autocorrectTranscriptText(stripWake(raw, assistantName));
  const low = clean.toLowerCase();
  if (!clean) {
    // Handle wake-only greeting like "Hello Jarvis" / "Hey Jarvis" / "Namaste Jarvis".
    if (/^(?:hi+|hello+|helo+|hlo+|hey+|namaste|namaskar|salam|salaam|good\s+(?:morning|afternoon|evening))\b/i.test(raw.trim())) {
      return { kind: 'greeting', text: raw.trim() };
    }
    return { kind: 'chat', text: '' };
  }

  // -1. Passcode-prefixed Paired-Device Remote Command Bridge ("password 1432 ...").
  // Runs before local/app routers so remote tasks are forwarded instead of executed locally.
  const remoteParsed = parseRemoteCommandText(clean);
  if (remoteParsed) {
    return {
      kind: 'remoteCommand',
      passcode: remoteParsed.passcode,
      screenshot: remoteParsed.screenshot,
      location: remoteParsed.location,
      ...(remoteParsed.cameraAction ? { cameraAction: remoteParsed.cameraAction } : {}),
      ...(remoteParsed.micAction ? { micAction: remoteParsed.micAction } : {}),
      remoteTask: remoteParsed.remoteTask,
      ...(remoteParsed.targetDevice ? { targetDevice: remoteParsed.targetDevice } : {}),
      raw: remoteParsed.raw,
    };
  }

  // 0. Zero-LLM local Android controls: scroll / back / home and active-app
  // search/type. App-targeted searches ("youtube me ... search karo") and
  // WhatsApp/notes/etc. commands are excluded by the router and keep their
  // dedicated intents below.
  const localCommand = matchLocalCommand(clean);
  if (localCommand) {
    if (localCommand.kind === 'scroll_down') return { kind: 'scroll', direction: 'down' };
    if (localCommand.kind === 'scroll_up') return { kind: 'scroll', direction: 'up' };
    if (localCommand.kind === 'back' || localCommand.kind === 'home') {
      return { kind: 'nav', action: localCommand.kind };
    }
    if (localCommand.kind === 'search_type') {
      return { kind: 'searchType', text: localCommand.text, mode: localCommand.mode };
    }
    if (localCommand.kind === 'tap_target') {
      const rowParsed = parseOrdinalRowIndex(clean);
      if (rowParsed !== undefined) {
        const cleanedQuery = cleanText(
          localCommand.text
            .replace(/\b(upar\s+se|from\s+top|pehli|pahli|first|1st|doosri|dusri|second|2nd|teesri|tisri|third|3rd|chauthi|fourth|4th|paanchvi|panchvi|fifth|5th|row|line|number|no\.?|\d+)\b/gi, ' ')
            .replace(/\b(mein|me|pe|par|ko|wala|wali|wale)\b/gi, ' '),
        );
        return {
          kind: 'screenGroundTap',
          goal: clean,
          ...(cleanedQuery ? { query: cleanedQuery } : {}),
          rowIndex: rowParsed,
        };
      }
      if (/\b(chess|rook|hathi|haathi|knight|ghoda|pawn|pyada|queen|wazir|king|raja|bishop|icon|piece|got[iy]|ludo|carrom)\b/i.test(clean)) {
        return { kind: 'screenGroundTap', goal: clean, query: localCommand.text };
      }
      return { kind: 'tapTarget', text: localCommand.text };
    }
    if (localCommand.kind === 'step_queue') {
      return {
        kind: 'liveQueue',
        steps: localCommand.steps,
        ...(localCommand.app ? { app: localCommand.app } : {}),
        ...(localCommand.contact ? { contact: localCommand.contact } : {}),
      };
    }
  }

  // 0a0. Live Voice "War Room" (Google Meet standup) — route ANY meeting / chat room /
  // war room / sabko bulao / meeting arrange phrase BEFORE WhatsApp or app-open matchers!
  if (/(war\s*room|chat\s*room|meeting\s*room|sabki\s+meeting|sabko\s+bulao|sab\s+ko\s+bulao|meeting\s+arrange|agents?\s+meeting|agent\s+meet|standup\s+meeting|\bmeeting\b)/i.test(low) && !/note\s*likh|reminder\s*set|client\s+meeting\s+note/i.test(low)) {
    const timeMatch = clean.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje)?\b/i);
    if (/(roz|daily|every\s*day|schedule|lagao|rakh|set\b)/i.test(low) && timeMatch) {
      let hour = Math.min(23, parseInt(timeMatch[1], 10));
      const minute = timeMatch[2] ? Math.min(59, parseInt(timeMatch[2], 10)) : 0;
      const mer = (timeMatch[3] || '').toLowerCase();
      if (mer === 'pm' && hour < 12) hour += 12;
      if (mer === 'am' && hour === 12) hour = 0;
      return { kind: 'warRoom', action: 'schedule', hour, minute };
    }
    return { kind: 'warRoom', action: 'start' };
  }

  // 0a0a0. GitHub Repo Registry (repo_registry.json) callable tool for every agent.
  // Matches explicit registry/repo-list asks, never generic "GitHub check karo"
  // (which is the app release/update check right below).
  const repoRegistryCue =
    /\b(?:repo[_\s-]*registry|repo_registry\.json|registered\s+repos?|repos?\s+(?:list|dikhao|dikha\s*do|show)|mere\s+repos?|github\s+repos?\s+(?:list|dikhao|show)|kitne\s+repos?|list\s+repos?)\b/i.test(
      low,
    ) ||
    /\b(?:search|find|dhoondo|dhoondho)\b[^.?!]{0,24}\b(?:repo[_\s-]*registry|registered\s+repos?)\b/i.test(low);
  if (repoRegistryCue) {
    const qMatch =
      clean.match(/\b(?:for|about)\s*[:\-]?\s*(.+)$/i) ??
      clean.match(/\b(?:search|find|dhoondo|dhoondho)\s+[:\-]?\s*(.+)$/i);
    let rawQuery = (qMatch?.[1] ?? '').trim();
    if (rawQuery) {
      rawQuery = rawQuery
        .replace(/^(?:repo[_\s-]*registry|repo_registry\.json|registered\s+repos?|repos?|github\s+repos?)\s*/i, '')
        .trim();
      if (/^(?:for|about|mein|me|query)\b/i.test(rawQuery)) rawQuery = rawQuery.replace(/^(?:for|about|mein|me|query)\s*/i, '');
    }
    const query =
      rawQuery && !/^(?:repo[_\s-]*registry|repo_registry\.json|registered\s+repos?|repos?|list|dikhao|show)$/i.test(rawQuery)
        ? cleanText(rawQuery)
        : undefined;
    return { kind: 'repoRegistry', ...(query ? { query } : {}) };
  }

  // 0a0a. Real Build & OTA Update Status check (never give fake "backend update" chat replies).
  // Covers "update check karo", "GitHub check karo", "apne andar check karo" for all 9 agents.
  const explicitRepoReview = /\b(?:repo(?:sitory)?\s+(?:review|audit|structure)|code\s+review)\b/i.test(low);
  const githubUpdateCue =
    /\bgithub\b[^.?!]{0,32}\b(?:check|dekh(?:o|lo)|verify|update|release|version|latest|naya|new)\b/i.test(low) ||
    /\b(?:check|dekh(?:o|lo)|verify)\b[^.?!]{0,24}\bgithub\b/i.test(low);
  const selfUpdateCue =
    /\b(?:apne|apna|apni|khud(?:\s*ko)?|self|app)\s+(?:andar|mein|me|ko)\b[^.?!]{0,18}\b(?:check|dekh(?:o|lo)|verify|update|version)\b/i.test(low) ||
    /\b(?:khud|self|app)\s+(?:ko\s+)?(?:check|dekh(?:o|lo)|verify|update)\b/i.test(low) ||
    /\b(?:version|version\s*code|build)\s+(?:check|kya\s+hai|batao|dekho)\b/i.test(low);
  const notNoteUpdate = !/\b(?:note|notes|yaad\s+(?:rakh|kar)|remember|reminder)\b/i.test(low);
  if (
    !explicitRepoReview &&
    notNoteUpdate &&
    (githubUpdateCue ||
      selfUpdateCue ||
      /(?:check\s+(?:for\s+)?updates?|update\s+check(?:\s+karo|\s+kar\s*do)?|app\s+(?:ko\s+)?update(?:\s+karo|\s+kar\s*do)?|naya\s+update\s+(?:check|dekho|hai\s+kya|aaya\s+kya)|(?:naya|new)\s+(?:update|release|version)|update\s+(?:aaya|available|aa\s*gaya)|latest\s+(?:update|release)|implement\s+ho\s+gaya\s+kya|update\s+hua\s+kya|build\s+status|version\s+(?:kya\s+hai|batao|check))/i.test(low))
  ) {
    return { kind: 'checkUpdate' };
  }

  // 0a0a1. VelvetVoice voice clone auto-implement:
  // "ye lo voice isko apne mein implement kar lo", "is awaaz mein baat karo", "copy this voice".
  const voiceWord = '(?:voice(?:\\s*clip)?|awaaz|aawaz|आवाज़?|वॉइस)';
  const voiceCloneCue =
    new RegExp(`\\b(?:copy|clone|implement|apnai?|apna\\s*lo|apne\\s*(?:mein|me)|daal\\s*lo|use\\s*karo)\\b[^.?!]{0,48}\\b${voiceWord}\\b`, 'i').test(low) ||
    new RegExp(`\\b${voiceWord}\\b[^.?!]{0,48}\\b(?:copy|clone|implement|apnai?|apna\\s*lo|apne\\s*(?:mein|me)|use\\s*karo|daal\\s*lo|lagao|activate\\s*karo|set\\s*karo|apni\\s*awaaz|apni\\s*voice)\\b`, 'i').test(low) ||
    new RegExp(`(?:is|iss|ye|yeh|this|meri|apni|isi|issi)\\s+${voiceWord}\\s*(?:mein|me|se)\\s*(?:hi\\s+)?(?:baat|bol|speak)`, 'i').test(low) ||
    /(?:voice|awaaz|aawaz)\s+(?:isko|ise|ko)\s+[^.?!]{0,36}(?:implement|apne\s*mein|apne\s*me|copy|clone)/i.test(low);
  if (voiceCloneCue) {
    const nameMatch = clean.match(/\b(?:voice\s+name|naam|name)\s*[:\-]?\s*["']?([a-zA-Z0-9][a-zA-Z0-9 _-]{1,38}?)(?:["']|$|\s+(?:rakho|rakh|hai|karo|kar\s*do)\b)/i);
    const name = nameMatch ? cleanText(nameMatch[1]) : undefined;
    const targetAgent = matchVoiceCloneAgentTarget(low);
    return {
      kind: 'voiceClone',
      ...(name ? { name } : {}),
      ...(targetAgent ? { agent: targetAgent } : {}),
    };
  }

  // 0a0a2. Autonomous Visual App & Game Agent ("ye game open karo aur play karo", "ludo open karo aur play karo").
  const visualGameMatch = clean.match(
    /^(?:(.*?)\s+)?(?:open\s+karo|kholo|khol\s*kar|kholkar|launch\s+karo)?\s*(?:aur|and|or|fir|phir)?\s*(?:play\s+karo|khelo|khelna\s+hai|game\s+play\s+karo)\s*$/i,
  );
  if (
    visualGameMatch &&
    /\b(game|play|khelo|khelna)\b/i.test(low) &&
    !/\b(music|gaana|song|youtube|video)\b/i.test(low) &&
    !/^(?:(?:reel|video|short)\s+)?(?:play|pause)(?:\s+karo|\s+kar\s*do)?$/i.test(clean)
  ) {
    const rawTarget = cleanText(
      (visualGameMatch[1] ?? '')
        .replace(/^(?:ye|yeh|is|this|mere|phone|mein|me|or|aur|and|fir|phir)\s+/gi, '')
        .replace(/\b(open|karo|kholo|khol|kar|kholkar|launch|game|aur|and|or|fir|phir)\b/gi, ' '),
    );
    const app = rawTarget && rawTarget.length >= 2 ? rawTarget : undefined;
    return {
      kind: 'visualPlay',
      ...(app ? { app } : {}),
      goal: clean,
    };
  }

  // 0a0a3. Natural Hinglish Agent Switching & Generic Mode Cycle — routed BEFORE
  // WhatsApp / app-open / general chat matchers!
  if (isGenericAgentCycleSpeech(clean)) {
    return { kind: 'cycleAgent' };
  }
  const hasAppMsgCtx = /(?:whats\s?app|insta(?:gram)?|you\s?tube|gmail)\b/i.test(low);
  const explicitHudThemeEarly = /\b(mode|theme|arc reactor|makkad|jaala|neon blue)\b/i.test(raw);
  const looksMultiAgentHandoff = (() => {
    if (!/\b(?:aur|then|phir|and|milkar|mil\s*kar|together)\b/i.test(low)) return false;
    const hitCount = loadAgents().filter((a) => new RegExp(`\\b${a.name.toLowerCase()}\\b`, 'i').test(low)).length;
    return hitCount >= 2;
  })();
  const looksAskAgentWithTask =
    /^(?:please\s+)?[a-z\u0900-\u097f]+\s+se\s+(?:poo?cho|pucho|poochho|batao)\s*[:\-]?\s*\S+/i.test(clean);
  if (!hasAppMsgCtx && !explicitHudThemeEarly && !looksMultiAgentHandoff && !looksAskAgentWithTask) {
    const earlyHinglishSwitch = clean.match(
      /^(?:please\s+)?([a-z\u0900-\u097f]+)\s+(?:ko\s+(?:bulao|bula|bhej\s*de|bhej|lao|activate(?:\s+karo)?)|par\s+switch(?:\s+karo|\s+kar)?|pe\s+switch(?:\s+karo|\s+kar)?|se\s+baat\s+karni\s+hai|se\s+baat\s+karwao|se\s+baat\s+karo|aao)\s*$/i,
    );
    if (earlyHinglishSwitch) {
      const hit = matchAgentSwitchSpeech(clean);
      if (hit) return { kind: 'switchAgent', agent: hit.id };
    }
    if (/\bswitch\s+to\s+[a-z\u0900-\u097f]+/i.test(low)) {
      const hit = matchAgentSwitchSpeech(clean);
      if (hit) return { kind: 'switchAgent', agent: hit.id };
    }
  }

  // 0a0a4. Cross-App Project Manager & Coding Delegation (AntiGravity / AI Studio / Progress Check).
  const antiGravityMatch = clean.match(
    /^(?:anti\s*gravity|anti\s*gem)\s+(?:ko|mein|me|par|pe)\s+(?:(.+?)\s+(?:mein|me)\s+)?(?:ye\s+kaam\s+|ye\s+prompt\s+)?(?:bolo|bol\s*do|bhejo|bhej\s*do|karwao|karne\s+bolo)\s*[:\-]?\s*(.+)$/i,
  );
  if (antiGravityMatch && antiGravityMatch[2]?.trim()) {
    return {
      kind: 'delegateProject',
      targetApp: 'antigem',
      project: cleanText(antiGravityMatch[1] ?? ''),
      instruction: cleanText(antiGravityMatch[2]),
    };
  }
  const aiStudioMatch = clean.match(
    /^(?:google\s+)?ai\s*studio\s+(?:ko|mein|me|par|pe)\s+(?:ye\s+prompt\s+|ye\s+kaam\s+)?(?:bhejo|bhej\s*do|bolo|bol\s*do|likho)\s*[:\-]?\s*(.+)$/i,
  );
  if (aiStudioMatch && aiStudioMatch[1]?.trim()) {
    return {
      kind: 'delegateProject',
      targetApp: 'aistudio',
      project: '',
      instruction: cleanText(aiStudioMatch[1]),
    };
  }
  if (/(?:check\s+karo\s+kaam\s+kitna\s+hua|kaam\s+kitna\s+hua|project\s+status(?:\s+check(?:\s+karo)?)?|kitna\s+kaam\s+ho\s+gaya)/i.test(low)) {
    const projMatch = clean.match(/^(.+?)\s+ka\s+status/i);
    const syncNotebook = /notebook|gemini/i.test(low);
    return {
      kind: 'checkProjectStatus',
      ...(projMatch?.[1] ? { project: cleanText(projMatch[1]) } : {}),
      syncNotebook,
    };
  }

  // 2g0. Master Prompt domains 1–4: fulfillment, bounded repeat-tap, repo review, Play deployment.
  // Guarded so note/remember/search commands are never hijacked.
  const notBookkeeping = !/\b(note|notes|yaad\s+(?:rakh|kar)|remember)\b/i.test(low);

  // Domain 4 — Google Play deployment diagnostics (checked before repo review).
  const playStoreCue = /\b(play\s*store|google\s*play|play\s*console|app\s*bundle|bundle\s*release|\.aab\b|aab\s*(?:build|upload|ban)|publish(?:ing)?\s*(?:karo|kaise|blocker|issue|problem|error|fail|ready|check)?|deploy(?:ment)?\s*(?:check|issue|blocker|problem|error|ready|kaise)?)\b/i.test(
    low,
  );
  const deployContext = /\b(play\s*store|google\s*play|play\s*console|deploy(?:ment)?|publish(?:ing)?|release|aab|app\s*bundle|blocker|readiness|reject|upload|signing|keystore|target\s*sdk|version\s*code|manifest|permission)\b/i.test(
    low,
  );
  if (notBookkeeping && deployContext && (playStoreCue || /\b(blocker|readiness|reject|upload\s+fail|build\s+fail|publish\s+karo|publish\s+kaise|deploy\s+kaise)\b/i.test(low))) {
    const urlSlug = clean.match(/github\.com\/([\w.-]+)\/([\w.-]+)/i);
    const bareSlug = clean.match(/\b(?:repo|repository|project)\s*[:=]?\s*([a-z0-9][\w.-]*\/[\w.-]+)/i);
    const repoSlug = urlSlug
      ? `${urlSlug[1]}/${urlSlug[2].replace(/\.git$/i, '')}`
      : bareSlug
        ? bareSlug[1].replace(/\.git$/i, '')
        : undefined;
    return {
      kind: 'playstoreReview',
      raw: clean,
      ...(repoSlug ? { repoSlug } : {}),
    };
  }

  // Domain 3 — Repository / code-structure review & prompt suggestions (Jhatpat Compare et al).
  const repoSubject = /\b(repo(?:sitory)?|code\s*base|project\s+structure|code\s+structure|jhatpat(?:\s*compare)?|github)\b/i.test(
    low,
  );
  const reviewCue = /\b(review|audit|analy[sz]e|inspect|structure|refactor|improve|suggest(?:ion)?s?|code\s*review|check\s+kar(?:o|ke\s+dekho))\b/i.test(
    low,
  );
  if (notBookkeeping && repoSubject && reviewCue && !/\b(kholo|open\s+karo|download|clone)\b/i.test(low)) {
    const urlSlug = clean.match(/github\.com\/([\w.-]+)\/([\w.-]+)/i);
    const bareSlug = clean.match(/\b([a-z0-9][\w.-]*\/[\w.-]+)\b/i);
    const slug = urlSlug
      ? `${urlSlug[1]}/${urlSlug[2].replace(/\.git$/i, '')}`
      : bareSlug && !/^(?:and|or|the)\//i.test(bareSlug[1])
        ? bareSlug[1].replace(/\.git$/i, '')
        : undefined;
    const alias = /jhatpat/i.test(low) ? 'jhatpat' : undefined;
    const focus = clean.match(/\b(?:focus|for|ke\s+liye)\s*[:\-]?\s*(.+)$/i)?.[1];
    return {
      kind: 'repoReview',
      raw: clean,
      ...(slug ? { slug } : {}),
      ...(alias ? { alias } : {}),
      ...(focus ? { focus: cleanText(focus) } : {}),
    };
  }

  // Domain 2 — Bounded repeat-tap / auto-spin automation (trigger parameters).
  const repeatLoopCue = /\b(?:auto\s*(?:tap|click|spins?)|repeat\s*(?:tap|click)|continuous\s*(?:tap|click)|tap\s*loop|click\s*loop|spin\s*loop|auto[-\s]?spin)\b/i.test(
    low,
  );
  const coinSpins = /\bcoin\s*master\b/i.test(low) && /\bspins?\b/i.test(low);
  const countedTaps =
    /\b(?:tap|click|spins?)\b/i.test(low) && /\b\d{1,4}\s*(?:times?|baar|baaar|taps?|clicks?|spins?)\b/i.test(low);
  const repeatedTaps =
    /\b(?:baar\s*baar|baaar\s*baaar|continuously|non[-\s]?stop|lagataar)\b/i.test(low) && /\b(?:tap|click|spin)\b/i.test(low);
  const stopRepeatCue = /\b(?:stop|band|ruko|rok\s*do|band\s*karo|abort|cancel)\b/i.test(low);
  const repeatSubject = repeatLoopCue || coinSpins || countedTaps || repeatedTaps || (/\bspins?\b/i.test(low) && /\bcoin\s*master\b/i.test(low));
  if (notBookkeeping && repeatSubject) {
    if (stopRepeatCue || !/\b(?:band|stop)\b/i.test(low)) return { kind: 'repeatTap', raw: clean };
  }

  // Domain 1 — Fulfillment orchestration: flights, Rapido/ride bookings, e-commerce orders.
  const bookingAction = /\b(?:book|booking|order|buy|reserve|khareed\w*|kharid\w*|mangao|manga\s*do)\b/i.test(
    low,
  );
  const bookingNoise = /\b(?:status|track(?:ing)?|cancel|return|refund|kahan\s+pahunch|kab\s+aayega|delivery\s+check|order\s+history|book\s+list|my\s+orders?|orders?\s+history)\b/i.test(
    low,
  );
  const flightCue = /\b(?:flight|flights|air\s*ticket|flight\s*ticket|plane\s*ticket|hawai\s*jahaz|udaan|makemytrip|make\s*my\s*trip|ixigo|goibibo|skyscanner|easemytrip)\b/i.test(
    low,
  );
  const rideCue = /\b(?:rapido|ride|cab|taxi|ola|uber|auto\s+book|bike\s*taxi|ola\s+cab|uber\s+cab)\b/i.test(low);
  const shoppingCue = /\b(?:amazon|flipkart|myntra|meesho|ajio|jio\s*mart|shopping|cart|checkout|sneakers|shoes|headphones|earphones|phone|mobile|laptop|tshirt|shirt|kurta|kurti|watch|perfume|grocer(?:y|ies)|order)\b/i.test(
    low,
  );
  if (notBookkeeping && bookingAction && !bookingNoise) {
    const hasVerbPattern =
      /\b(?:book|order|buy|reserve|khareed\w*|kharid\w*|mangao|manga\s*do)\b(?:\s+\w+){0,4}\s*(?:karo|kar\s*do|kar\s*dena|dena|do|please|jaldi)?\s*$/i.test(
        clean,
      ) ||
      /^(?:please\s+|mujhe\s+|mere\s+liye\s+)?(?:book|order|buy|reserve|khareed\w*|kharid\w*|mangao)\b/i.test(clean) ||
      /\b(?:book|order|buy|reserve|khareed\w*|kharid\w*|mangao)\s+karo\b/i.test(clean) ||
      /\b(?:book|order|buy|reserve|khareed\w*|kharid\w*|mangao)\b.*\b(?:karna\s+hai|karni\s+hai|kar\s*do|kar\s*dena)\b/i.test(clean);
    if (hasVerbPattern) {
      if (flightCue) return { kind: 'fulfillment', domain: 'flight', request: clean };
      if (rideCue) return { kind: 'fulfillment', domain: 'ride', request: clean };
      if (shoppingCue) return { kind: 'fulfillment', domain: 'shopping', request: clean };
    }
  }

  // 0a0a5. Daily Content Pipeline & Exact `J.A.R.V.I.S` Gemini Notebook launcher.
  if (/(?:j\.?a\.?r\.?v\.?i\.?s\.?\s+notebook|gemini\s+notebook)\s*(?:kholo|open(?:\s+karo)?|dikhao)?/i.test(low)) {
    return { kind: 'contentPipeline', notebookOnly: true };
  }
  if (/(?:daily\s+content\s+pipeline|content\s+pipeline)\s*(?:chalao|run(?:\s+karo)?|start(?:\s+karo)?|chalu\s+karo)?/i.test(low)) {
    const topic = cleanText(
      clean.replace(/\b(daily|content|pipeline|chalao|run|start|chalu|karo|kar|do|par|pe)\b/gi, ' '),
    );
    return { kind: 'contentPipeline', ...(topic ? { topic } : {}) };
  }

  // 0a0a5b. 13 Instagram Agent Skills voice triggers (slash commands + Hindi/Hinglish/English).
  const slashIg = clean.match(/^\/(ig-(?:reel|viral|caption|carousel|story|comment|reply|dm|repurpose|audit|profile|plan|human))\b\s*(.*)$/i);
  if (slashIg) {
    return { kind: 'igSkill', skill: slashIg[1].toLowerCase() as IgSkillId, input: cleanText(slashIg[2] ?? '') };
  }
  const igTriggers: Array<[RegExp, IgSkillId]> = [
    [/(?:weekly\s+(?:instagram|insta|ig)\s+plan(?:\s+banao|\s+bana\s*do)?|instagram\s+plan(?:\s+banao|\s+bana\s*do)|content\s+calendar(?:\s+banao|\s+bana\s*do))/i, 'ig-plan'],
    [/(?:profile\s+audit\s+karo|instagram\s+profile\s+(?:score|fix|audit)|bio\s+fix\s+karo)/i, 'ig-profile'],
    [/(?:content\s+audit\s+karo|reel\s+insights?\s+audit|analytics\s+audit\s+karo)/i, 'ig-audit'],
    [/(?:comment\s+ka\s+reply(?:\s+do)?|comments?\s+reply(?:\s+do)?|reply\s+draft\s+karo)/i, 'ig-reply'],
    [/(?:comment\s+likho|comment\s+banao)\b/i, 'ig-comment'],
    [/(?:dm\s+(?:likho|draft\s+karo|banao)|insta(?:gram)?\s+dm\s+draft)/i, 'ig-dm'],
    [/(?:reel\s+script\s+likho|viral\s+hook\s+banao|hook\s+banao|reel\s+hook\s+likho)/i, 'ig-reel'],
    [/(?:viral\s+reel\s+analysis|viral\s+videos?\s+dhoondho|swipe\s+file\s+banao)/i, 'ig-viral'],
    [/(?:carousel\s+banao|swipe\s+post\s+banao)/i, 'ig-carousel'],
    [/(?:story\s+(?:ideas?|sequence|banao|likho))/i, 'ig-story'],
    [/(?:(?:instagram|insta|ig|reel)\s+caption\s+likho|caption\s+likho)/i, 'ig-caption'],
    [/(?:repurpose\s+karo|content\s+repurpose)/i, 'ig-repurpose'],
    [/(?:humanize\s+karo|de[\s-]?slop\s+karo)/i, 'ig-human'],
  ];
  for (const [re, skill] of igTriggers) {
    if (re.test(low)) {
      const stripped = cleanText(clean.replace(re, ' ').replace(/^(?:on|par|pe|for|about|ke\s+liye)\s+/i, ''));
      return { kind: 'igSkill', skill, input: stripped };
    }
  }

  // 0a0a6. Explicit "Permanent Save" & Recall Memory.
  if (
    /(?:maine\s+kya\s+(?:permanent\s+)?save\s+karwaya\s+tha|wo\s+baat\s+yaad\s+hai|permanent\s+memory\s+(?:dikhao|batao|check\s+karo)|kya\s+permanent\s+save\s+hai)/i.test(
      low,
    )
  ) {
    return { kind: 'permanentRecall', query: '' };
  }
  const permSaveMatch = clean.match(
    /^(?:(?:isko|ise|is\s+baat\s+ko)\s+)?(?:permanent(?:ly)?\s+save\s+(?:karo|kar\s*lo|kar\s*do)|hamesha\s+ke\s+liye\s+(?:save\s+kar\s*lo|save\s+karo|yaad\s+rakhna|yaad\s+rakho)|ye\s+yaad\s+rakhna|baad\s+mein\s+batana)\s*[:\-]?\s*(.*)$/i,
  );
  if (permSaveMatch) {
    return { kind: 'permanentSave', body: cleanText(permSaveMatch[1] ?? '') };
  }

  // 0a0b. Self-Upgrade Bridge ("Research -> Prompt -> Antigravity").
  if (
    /\banti\s*gravity\b/i.test(low) &&
    /\b(upgrade|update|prompt|scan|repo|github|research|idea|ideas|feature|features|bhejo|send|paste|karo|kar\s*do)\b/i.test(low)
  ) {
    const urlMatch = clean.match(/https?:\/\/github\.com\/[\w.-]+\/[\w.-]+/i) ?? clean.match(/\b[\w.-]+\/[\w.-]+\b/);
    const repoUrl = urlMatch?.[0];
    const topic = cleanText(
      clean
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/\b(anti\s*gravity|ko|mein|me|prompt|bhejo|bhej|do|send|paste|scan|karke|kar\s*ke|karo|kar|github|repo|self|upgrade|update|research|ke|liye)\b/gi, ' '),
    );
    return {
      kind: 'selfUpgradeBridge',
      topic: topic || 'android automation and speed upgrades',
      ...(repoUrl ? { repoUrl } : {}),
    };
  }

  // 0a0b2. Autonomous Gemini Self-Upgrade Research Agent.
  if (
    (/gemini/i.test(low) && /(upgrade|update|features?|ideas?|dhoondho|dhundo|research|seekh|poocho|pucho|puchho)/i.test(low)) ||
    /^(?:apne\s+aap\s+ko|khud\s+ko)\s+upgrade\s+(?:karo|kar\s*do)\s*$/i.test(clean)
  ) {
    const topic = cleanText(
      clean.replace(/\b(gemini|mein|me|se|jaake|jake|ja\s*kar|apne|aap|khud|ko|naye|new|upgrade|upgrades|update|karne|ke|liye|karo|kar|do|features?|ideas?|dhoondho|dhundo|research|poocho|pucho|puchho|lao|batao)\b/gi, ' '),
    );
    return { kind: 'geminiUpgrade', topic };
  }

  // 0a0-sleep. Screen / Sleep / Power commands (checked early so "Jarvis off ho jao" / "So jao Jarvis" never hit agentHandoff or LLM).
  const lowRaw = raw.toLowerCase().replace(/[.!?।,]+$/g, '').trim();
  if (
    /\b(?:so\s*jao|so\s*ja|sleep\s+mode|stop\s+listen(?:ing)?|pause\s+listen(?:ing)?|sunna\s+band|chup\s+ho\s+jao|off\s+ho\s+jao|of\s+ho\s+jao|band\s+ho\s+jao)\b/i.test(lowRaw) ||
    /^(?:sleep|quiet\s+sleep)$/i.test(low) ||
    /सो\s*जाओ|सुनना\s*बंद|ऑफ\s*हो\s*जाओ|बंद\s*हो\s*जाओ/.test(lowRaw)
  ) {
    return { kind: 'sleepVoice' };
  }
  if (
    /^(?:s[ck]?reen|sereen|display)\s+(?:on|jala(?:\s*do|o)?|jla(?:\s*do)?|chalu(?:\s*karo)?|light\s+on)$/i.test(low) ||
    /^(?:wake\s+up|wake\s+screen|turn\s+on\s+(?:the\s+)?screen|light\s+up\s+screen|jaago|jago)$/i.test(low) ||
    /स्क्रीन\s*ऑन|स्क्रीन\s*जला|स्क्रीन\s*चालू|^जागो$/.test(lowRaw)
  ) {
    return { kind: 'wakeScreen' };
  }
  if (
    /^(?:s[ck]?reen|sereen|display)\s+(?:off|of|band(?:\s*karo|\s*kar\s*do)?|lock(?:\s*karo|\s*kar\s*do)?|lok)$/i.test(low) ||
    /^(?:phone|device)\s+(?:lock(?:\s*karo|\s*kar\s*do)?|lok)$/i.test(low) ||
    /^(?:lock|lok)\s+(?:the\s+)?(?:s[ck]?reen|sereen|phone|display|device)$/i.test(low) ||
    /^turn\s+off\s+(?:the\s+)?(?:s[ck]?reen|display)$/i.test(low) ||
    /स्क्रीन\s*ऑफ|स्क्रीन\s*बंद|लॉक\s*स्क्रीन|फोन\s*लॉक/.test(lowRaw)
  ) {
    return { kind: 'lockScreen' };
  }

  // 0a0c. Explicit & natural Autonomous Goal runner ("goal: ...", "autonomous: ...", "mission: ...", "9 agents: ...").
  const goalMatch = clean.match(
    /^(?:autonomous(?:\s+goal)?|goal|mission|team\s+goal|auto\s+mode(?:\s+mein)?)\s*[:\-]\s*(.+)$/i,
  );
  if (goalMatch && goalMatch[1].trim().length >= 5) {
    return { kind: 'autonomousGoal', goal: goalMatch[1].trim() };
  }
  const teamMatch = clean.match(
    /^(?:9\s+agents?|sabhi\s+agents?|all\s+agents?)\s*(?:milkar|se|ko\s+bolo)?\s*[:\-]?\s+(.+)$/i,
  );
  if (teamMatch && teamMatch[1].trim().length >= 8) {
    return { kind: 'autonomousGoal', goal: teamMatch[1].trim() };
  }

  // 0a0d0. Fast Screen Grounding (row-indexed tap + Chess/game drag-and-drop).
  const rowIndexHint = parseOrdinalRowIndex(clean);
  if (
    (rowIndexHint !== undefined && /\b(click|tap|open|kholo|dabao|select)\b/i.test(low)) ||
    (/\b(chess|rook|hathi|haathi|knight|ghoda|bishop|queen|wazir|king|raja|pawn|pyada|got[iy]|ludo|carrom)\b/i.test(low) &&
      /\b(move|chalo|chal|drag|drop|aage|upar|niche|neeche|left|right|square|tap|click)\b/i.test(low)) ||
    (/\bdrag(?:\s+and\s+drop)?\b/i.test(low) && /\b(to|se|tak|par|pe|move|karo)\b/i.test(low))
  ) {
    const isDrag = /\b(drag|drop|move|chalo|chal|square)\b/i.test(low);
    const extracted = cleanText(
      clean
        .replace(/\b(upar\s+se|from\s+top|pehli|pahli|first|1st|doosri|dusri|second|2nd|teesri|tisri|third|3rd|chauthi|fourth|4th|paanchvi|panchvi|fifth|5th|line|row|mein|me|par|pe|ko|click|tap|open|kholo|dabao|select|karo|kar\s*do|please)\b/gi, ' '),
    );
    return {
      kind: 'screenGroundTap',
      goal: clean,
      ...(extracted && !isDrag ? { query: extracted } : {}),
      ...(rowIndexHint !== undefined ? { rowIndex: rowIndexHint } : {}),
      ...(isDrag ? { drag: true } : {}),
    };
  }

  // 0a0d. Live Screen & Reel Vision — ONLY for explicit screen/visual prompts
  // ("yeh dekho", "is reel mein kya hai", "screen dekho", "kya dikh raha hai").
  // Generic text questions like "iska matlab kya hai" must never trigger a
  // MediaProjection screen-capture popup on normal chat.
  const screenVisionCue =
    /(yeh\s+dekho|ye\s+dekho|is\s+reel|is\s+video|screen\s+dekho|kya\s+dikh\s+raha|isme\s+kya\s+hai)/i.test(low) ||
    /(?:reel|video|screenshot|photo|image|clip)\b.{0,32}\b(?:matlab|kya\s+hai|dikhao|dekho)/i.test(low) ||
    /what(?:'s|\s+is)\s+(?:on\s+)?(?:the\s+)?screen/i.test(low);
  if (screenVisionCue && !/camera/i.test(low)) {
    const multiFrame = /(reel|video|short|chal\s+raha|story)/i.test(low);
    return { kind: 'screenVisionReel', ask: clean, multiFrame };
  }

  // 0a0e. Direct cross-app scroll, Instagram Reel swipe, like/pause/play, and Send-button shortcuts
  // — routed BEFORE general AI chat so zero LLM latency or "kaun sa button?" confusion!
  if (
    /^(?:send\s+(?:button\s+)?(?:dabao|daba\s*do|press\s+karo|tap\s+karo|karo|kar\s*do|it)|message\s+(?:bhej\s*do|bhejo|send\s+karo)|bhej\s*do|bhejo|tap\s+send)$/i.test(
      clean,
    )
  ) {
    return { kind: 'pressSend' };
  }
  if (
    /^(?:reel\s+scroll(?:\s+karo|\s+kar\s*do)?|scroll(?:\s+karo|\s+kar\s*do|\s+down)?|next\s+(?:reel|short|video)|agla\s+(?:reel|short|video)|agli\s+reel|niche(?:\s+scroll)?(?:\s+karo|\s+kar\s*do)?|neeche(?:\s+scroll)?(?:\s+karo|\s+kar\s*do)?|swipe\s+up)$/i.test(
      clean,
    )
  ) {
    return { kind: 'scroll', direction: 'down' };
  }
  if (
    /^(?:scroll\s+up|previous\s+(?:reel|short|video)|prev\s+(?:reel|short)|pichla\s+(?:reel|short|video)|pichli\s+reel|upar(?:\s+scroll)?(?:\s+karo|\s+kar\s*do)?|swipe\s+down)$/i.test(
      clean,
    )
  ) {
    return { kind: 'scroll', direction: 'up' };
  }
  if (/^(?:(?:reel|video|short|post)\s+)?like(?:\s+karo|\s+kar\s*do)?$|^double\s+tap(?:\s+karo)?$/i.test(clean)) {
    return { kind: 'mediaGesture', action: 'like' };
  }
  if (/^(?:(?:reel|video|short)\s+)?(?:pause|play)(?:\s+karo|\s+kar\s*do)?$/i.test(clean)) {
    return { kind: 'mediaGesture', action: 'togglePlay' };
  }

  // Creative co-creation: "Dilruba aur Thunder milkar ek romantic gaana/kavita banao"
  const creativeFormat: 'song' | 'poem' | 'script' | 'story' | null =
    /\b(gaana|gana|song|track|rap|lyrics|music)\b/i.test(low)
      ? 'song'
      : /\b(kavita|poem|poetry|shayari|gazal|ghazal)\b/i.test(low)
        ? 'poem'
        : /\b(script|video\s+script|reel\s+script)\b/i.test(low)
          ? 'script'
          : /\b(story|kahani)\b/i.test(low)
            ? 'story'
            : null;
  if (creativeFormat && /\b(milkar|mil\s*kar|together|saath|co[\s-]?create)\b/i.test(low)) {
    const agents = loadAgents()
      .filter((a) => new RegExp(`\\b${a.name.toLowerCase()}\\b`, 'i').test(low))
      .map((a) => a.id);
    if (agents.length >= 2 || /\bmilkar\b|\btogether\b|\bco[\s-]?create\b/i.test(low)) {
      let topic = clean;
      for (const a of loadAgents()) {
        topic = topic.replace(new RegExp(`\\b${a.name}\\b`, 'gi'), ' ');
      }
      topic = cleanText(
        topic.replace(
          /\b(aur|and|milkar|mil\s*kar|together|saath|co[\s-]?create|ek|aik|plz|please|banao|bana\s*do|likho|likh\s*do|create|compose|par|pe)\b/gi,
          ' ',
        ),
      );
      return {
        kind: 'coCreate',
        agents: agents.length >= 2 ? agents : ['dilruba', 'thunder', 'hacker'],
        topic: topic || `${creativeFormat} creation`,
        format: creativeFormat,
      };
    }
  }

  // 0. Daily / scheduled voice routines ("Jarvis suno, roz 8:00 baje ...").
  // Skip note-taking commands like "note likho: kal 10 baje meeting" and plain clock alarms.
  const isNoteWrite = /\bnote\s*(?:likho|likh\s*do|likh|karo|save|[:\-])/i.test(low);
  const isPlainAlarm = /\balarm\b/.test(low) && !/\b(roz|roj|daily|every\s*day|routine|gemini|instagram|insta|whatsapp|reel|short)\b/.test(low);
  const routine = isNoteWrite || isPlainAlarm ? null : parseRoutinePhrase(raw);
  if (routine) {
    return {
      kind: 'scheduleRoutine',
      hour: routine.hour,
      minute: routine.minute,
      recurrence: routine.recurrence,
      command: routine.command,
      label: routine.label,
      steps: routine.steps,
    };
  }

  // 0a1. Interconnected multi-agent handoff ("Ultron se debug karwao aur Spidey se WhatsApp bhej do")
  // Jarvis is the default assistant, never a handoff target. The raw text is
  // checked first because "Ultron"/"Jarvis" may have been stripped as wake words.
  if (/\b(?:aur|then|phir|and)\b/i.test(low) || /[\r\n,]/.test(clean)) {
    const agents = loadAgents().filter((a) => a.id !== 'jarvis');
    const rawOnly = autocorrectTranscriptText(raw.trim());
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const namesOf = (a: (typeof agents)[number]) => [a.name, a.id, ...a.aliases].filter(Boolean);
    const startsWith = (line: string) =>
      agents.find((a) =>
        namesOf(a).some((n) => new RegExp(`^(?:hey\\s+|ok\\s+|please\\s+)?${escape(n)}\\b`, 'i').test(line.trimStart())),
      );
    const mentions = (text: string) =>
      agents.find((a) =>
        namesOf(a).some((n) => new RegExp(`(?:^|\\s)${escape(n)}(?:$|\\s|,|:)`, 'i').test(text.toLowerCase())),
      );
    // Prefer raw text when it starts with an addressed agent (e.g. "Ultron: ...\nDilruba: ...").
    const addr = startsWith(rawOnly) ? rawOnly : clean;
    const lines = addr
      .split(/\r?\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    let clauses: string[] = [];
    if (lines.length > 1) {
      // A pasted multi-line prompt is ONE task unless multiple lines each start
      // with distinct addressed agents (e.g. "Ultron: ...\nSpidey: ...").
      const leads = lines.map((line) => startsWith(line));
      const distinct = new Set(leads.filter(Boolean).map((a) => a!.id));
      if (distinct.size >= 2) {
        for (let i = 0; i < lines.length; i++) {
          if (leads[i] || clauses.length === 0) clauses.push(lines[i]);
          else clauses[clauses.length - 1] += `\n${lines[i]}`;
        }
      } else {
        clauses = [addr];
      }
    } else {
      const pieces = addr
        .split(/\s+(?:aur|and|then|phir)\s+|,\s*/i)
        .map((s) => s.trim())
        .filter(Boolean);
      // Merge continuation clauses with no addressed agent back into the previous task.
      for (const piece of pieces) {
        if (mentions(piece) || clauses.length === 0) clauses.push(piece);
        else clauses[clauses.length - 1] += `, ${piece}`;
      }
    }
    if (clauses.length >= 1) {
      const tasks: Array<{ agent: AgentId; task: string }> = [];
      const seen = new Set<string>();
      for (const c of clauses) {
        const hit = startsWith(c) ?? mentions(c);
        if (!hit) continue;
        // Technical tasks are strictly routed to Ultron/Hacker, never Dilruba.
        const agent = routeTaskAgent(c, hit) ?? hit.id;
        const key = `${agent}|${c.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\s+/g, ' ').trim()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tasks.push({ agent, task: c });
      }
      if (tasks.length >= 2) {
        return { kind: 'agentHandoff', tasks };
      }
    }
  }

  // 0a1s. Single directly-addressed agent task ("Ultron yeh bug fix karo",
  // "Dilruba ek shayari sunao"). Technical/coding tasks are routed through
  // routeTaskAgent so they never land on Dilruba. Pure switch/mode commands
  // fall through to the dedicated handlers below.
  {
    const agents = loadAgents().filter((a) => a.id !== 'jarvis');
    const rawOnly = autocorrectTranscriptText(raw.trim());
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const leadOn = (text: string) =>
      agents.find((a) =>
        [a.name, a.id, ...a.aliases].filter(Boolean).some((n) =>
          new RegExp(`^(?:hey\\s+|ok\\s+|please\\s+)?${escape(n)}\\b[,\\s:!\\-]*`, 'i').test(text),
        ),
      );
    const lead = leadOn(clean) ?? leadOn(rawOnly);
    if (lead) {
      const src = leadOn(clean) ? clean : rawOnly;
      const stripped = src
        .replace(
          new RegExp(
            `^(?:hey\\s+|ok\\s+|please\\s+)?(?:${[lead.name, lead.id, ...lead.aliases].filter(Boolean).map(escape).join('|')})\\b[,\\s:!\\-]*`,
            'i',
          ),
          '',
        )
        .trim();
      const lowRest = stripped.toLowerCase();
      const isSwitch = /^(?:ko\s+)?(?:bulao|bul|lao|aao|activate|switch|par\s+switch|pe\s+switch|se\s+baat\s+karo|se\s+baat\s+karni\s+hai)\b/i.test(
        lowRest,
      );
      const askPrefix = /^se\s+(?:poo?cho|pucho|poochho|batao)\b[,\s:!\-]*/i;
      const askRest = stripped.replace(askPrefix, '').trim();
      const isQuestionOnly = askPrefix.test(stripped) && askRest.length < 3;
      const isModeOrTheme = /^(?:ka\s+|ki\s+)?(?:mode|theme)\b/i.test(lowRest);
      const taskText = askPrefix.test(stripped) && askRest.length >= 3 ? askRest : src.trim();
      if (!isSwitch && !isQuestionOnly && !isModeOrTheme && askRest.length >= 4) {
        const agent = routeTaskAgent(src, lead) ?? lead.id;
        return { kind: 'agentHandoff', tasks: [{ agent, task: taskText }] };
      }
    }
  }

  // 0a. Torch / flashlight ("torch on kar do", "light jala do", "flashlight band karo", "torch toggle", "flash available?").
  if (/\b(torch|flashlight|flash\s*light|flash|roshni|light)\b|टॉर्च|फ्लैश/.test(low)) {
    if (/\b(available|check|status|hai\s+kya|kya\s+.*\s+hai)\b/.test(low) && /\b(torch|flashlight|flash)\b/.test(low)) {
      return { kind: 'flashlightStatus' };
    }
    if (/\b(toggle|palat|switch)\b/.test(low)) return { kind: 'torchToggle' };
    if (/\b(off|band|close|bujha|bujhao|disable)\b|बंद/.test(low)) return { kind: 'torch', on: false };
    if (/\b(on|chalu|jala|jalao|open|enable|start)\b|चालू|जला/.test(low)) return { kind: 'torch', on: true };
  }

  // 0a-offline. Battery / charging intelligence & storage checks (Class 1 local telemetry).
  if (
    /\b(battery|batry|charging|charger|charge)\b|बैटरी|चार्जिंग/.test(low) &&
    !/\b(usage|settings?|saver|optimization)\b/i.test(low) &&
    (/\b(kitni|kitna|percent|pct|level|status|health|temp|temperature|source|connected|laga|lagi|plugged|kya|batao|check|full|low)\b|कितनी|प्रतिशत/.test(low) ||
      /^(?:battery|charging|battery\s+status)$/i.test(low))
  ) {
    return { kind: 'batteryStatus' };
  }
  if (
    /\b(storage|space|free\s+space|disk|memory\s+kitni)\b|स्टोरेज/.test(low) &&
    !/\bsettings?\b/i.test(low) &&
    /\b(kitna|kitni|check|status|free|usage|batao|dikhao|available|used)\b/.test(low)
  ) {
    return { kind: 'storageStatus' };
  }

  // 0a-nav. Extended Accessibility navigation & copy text (Class 1 local).
  if (/\b(recent\s+apps?|recents|background\s+apps|multitasking)\b/.test(low)) {
    return { kind: 'navExtended', action: 'recents' };
  }
  if (/\b(notification\s+panel|notification\s+shade|notifications?\s+kholo|notification\s+drawer)\b/.test(low)) {
    return { kind: 'navExtended', action: 'notifications' };
  }
  if (/\b(quick\s+settings?|control\s+panel)\b/.test(low)) {
    return { kind: 'navExtended', action: 'quickSettings' };
  }
  if (/\b(scroll\s+left|baayen?\s+scroll|left\s+scroll)\b/.test(low)) {
    return { kind: 'scrollDir', direction: 'left' };
  }
  if (/\b(scroll\s+right|daayen?\s+scroll|right\s+scroll)\b/.test(low)) {
    return { kind: 'scrollDir', direction: 'right' };
  }
  if (/\b(phone\s+peeche|peeche\s+jao|piche\s+jao|back\s+jao)\b/.test(low)) {
    return { kind: 'nav', action: 'back' };
  }
  if (/\b(front\s+camera|selfie\s+camera)\b/.test(low)) {
    return { kind: 'cameraLaunch', mode: 'front' };
  }
  if (/\b(back\s+camera|rear\s+camera)\b/.test(low)) {
    return { kind: 'cameraLaunch', mode: 'rear' };
  }
  if (/\b(video\s+camera|record\s+video\s+camera|camera\s+video)\b/.test(low)) {
    return { kind: 'cameraLaunch', mode: 'video' };
  }
  const copyMatch = clean.match(/^(?:copy\s+(?:text|this)?|clipboard\s+(?:me|mein)\s+copy(?:\s+karo)?)\s*[:\-]?\s+(.+)$/i);
  if (copyMatch && copyMatch[1].trim()) {
    return { kind: 'copyText', text: cleanText(copyMatch[1]) };
  }

  // 0a-p2. JARVIS ULTRA Phase 2: DND, Timers, Power Menu, Extended System Settings, Calls & SMS.
  if (/\b(dnd|do\s+not\s+disturb)\b/i.test(low)) {
    if (/\b(off|band|disable|hatao|hata\s*do)\b/i.test(low)) return { kind: 'dnd', on: false };
    if (/\b(on|chalu|lagao|enable|start|karo|kar\s*do)\b/i.test(low)) return { kind: 'dnd', on: true };
  }
  if (
    /\b(power\s+menu|powar\s+menu|power\s+dialog|restart\s+menu|shutdown\s+menu|switch\s+off\s+menu)\b/i.test(low) ||
    /^(?:sh[ua]t\s*down|power\s+off|power\s+of|switch\s+off|svitch\s+off|reboot|restart)(?:\s+(?:phone|device|karo|kar\s*do|kholo))?$/i.test(low) ||
    /^(?:phone|mobile|device)\s+(?:band|off|of|shutdown|shut\s+down|switch\s+off)(?:\s+(?:karo|kar\s*do))?$/i.test(low) ||
    /शट\s*डाउन|शटडाउन|फोन\s*बंद|स्विच\s*ऑफ|पावर\s*मेनू|रीस्टार्ट/.test(low)
  ) {
    return { kind: 'powerDialog' };
  }
  if (/\btimer\b/i.test(low)) {
    const tm = clean.match(/(\d+)\s*(sec(?:onds?)?|min(?:utes?)?|mints?|hours?|hrs?|ghante|ghanta)/i);
    if (tm) {
      const n = Math.max(1, parseInt(tm[1], 10));
      const unit = tm[2].toLowerCase();
      const mult = unit.startsWith('h') || unit.startsWith('g') ? 3600 : unit.startsWith('m') ? 60 : 1;
      return { kind: 'timer', seconds: Math.min(86400, n * mult), label: `${n} ${unit} timer` };
    }
  }
  const sysMap: Array<
    [
      RegExp,
      | 'settings'
      | 'wifi'
      | 'bluetooth'
      | 'display'
      | 'sound'
      | 'hotspot'
      | 'dnd'
      | 'storage'
      | 'battery'
      | 'apps'
      | 'accessibility'
      | 'accessibilityShortcut'
      | 'location'
      | 'nfc'
      | 'privacy'
      | 'downloads'
      | 'appPermissions'
      | 'mediaControls'
      | 'developer',
    ]
  > = [
    [/\bhotspot\b/i, 'hotspot'],
    [/\bstorage\s+(?:settings?|kholo|open|dikhao)\b/i, 'storage'],
    [/\bbattery\s+(?:usage|settings?|stats)\b/i, 'battery'],
    [/\bnfc\s*(?:settings?|kholo|open|panel)?\b/i, 'nfc'],
    [/\bprivacy\s+(?:dashboard|settings?|kholo|open)\b/i, 'privacy'],
    [/\b(?:downloads?\s+(?:kholo|open|folder|dikhao)|open\s+downloads?)\b/i, 'downloads'],
    [/\bapp\s+permissions?\b|\bpermission\s+settings?\b/i, 'appPermissions'],
    [/\baccessibility\s+shortcut\b/i, 'accessibilityShortcut'],
    [/\bmedia\s+controls?\s+settings?\b/i, 'mediaControls'],
    [/\bdeveloper\s+(?:options?|settings?)\b/i, 'developer'],
    [/\blocation\s+settings?\b/i, 'location'],
    [/\baccessibility\s+settings?\b/i, 'accessibility'],
    [/\bapps?\s+settings?\b|\bapplication\s+settings?\b/i, 'apps'],
    [/^(?:(?:open|launch|show|kholo|khol\s*do|dikhao)\s+)?(?:phone\s+|android\s+|mobile\s+|system\s+)?settings?$/i, 'settings'],
    [/^(?:phone\s+|android\s+|mobile\s+|system\s+)?settings?\s+(?:open(?:\s+karo|\s+kar\s*do)?|kholo|khol\s*do|launch(?:\s+karo)?|dikhao)$/i, 'settings'],
  ];
  for (const [re, what] of sysMap) {
    if (re.test(low)) return { kind: 'openSystemSettings', what };
  }
  if (/\b(missed\s+calls?|call\s+log|call\s+history|kiska\s+call|calls?\s+aaye?)\b/i.test(low)) {
    return { kind: 'readCalls' };
  }
  if (/\bsms\b/i.test(low) && /\b(padho|check|dikhao|batao|read|inbox|spam)\b/i.test(low) && !/\b(bhejo|send|bhej\s*do)\b/i.test(low)) {
    return { kind: 'readSms' };
  }
  if (/\b(?:sms|text\s+message)\b/i.test(low) && /\b(bhejo|bhej\s*do|send|likho)\b/i.test(low)) {
    const sm1 = clean.match(/^(.+?)\s+ko\s+(?:sms|text\s+message)\s+(?:bhejo|bhej\s*do|send\s+karo|send)\s*(?:ki|:|-)?\s*(.+)$/i);
    const sm2 = clean.match(/^(?:send\s+)?(?:sms|text\s+message)\s+(?:to\s+)?(.+?)\s*(?:saying|:|-)\s*(.+)$/i);
    const hit = sm1 ?? sm2;
    if (hit && hit[1]?.trim() && hit[2]?.trim()) {
      const to = cleanText(hit[1].replace(/^(?:or|aur|and|fir|phir|ek|mere\s+phone\s+mein)\s+/gi, ''));
      const body = cleanText(hit[2]);
      if (to && body) return { kind: 'sms', to, body };
    }
  }
  if (/\b(call|phone\s+lagao)\b/i.test(low) && !/\b(call\s+yourself|recall|missed|log|history|whatsapp\s+call|video\s+call)\b/i.test(low)) {
    const c1 = clean.match(/^(.+?)\s+(?:ko|pe|par)\s+(?:call|phone)\s*(?:karo|kar\s*do|lagao|laga\s*do|milao|mila\s*do)?\s*$/i);
    const c2 = clean.match(/^(?:please\s+)?(?:call|dial)(?:\s+(?:lagao|laga\s*do|karo|kar\s*do|milao|mila\s*do))?\s+(.+)$/i);
    const hit = c1 ?? c2;
    const target = hit?.[1]
      ? cleanText(hit[1].replace(/^(?:or|aur|and|fir|phir)\s+/gi, '').replace(/\b(ko|karo|kar\s*do|lagao|laga\s*do|milao|mila\s*do|number|please)\b/gi, ' '))
      : '';
    if (target && target.length >= 2 && target.length <= 40) return { kind: 'call', target };
  }

  // 0a1b. Live device/system status (real battery %, RAM, task queue counts).
  const systemStatusCue =
    /\b(?:system|phone|device|phone\s+ka|system\s+ka)\s+(?:status|health|check|stats?|report)\b/i.test(low) ||
    /\b(?:status|health)\s+(?:check\s+karo|batao|bata\s*do|dikhao|report)\b/i.test(low) ||
    /\b(?:battery|ram|memory)\s+(?:kitni|kitna|kitne|percentage|percent|status|level|usage|use|check|batao|bata\s*do|kya\s+hai)\b/i.test(low) ||
    /\b(?:kitni|kitna|kitne)\s+(?:battery|ram|memory|pending\s+tasks?|tasks?\s+pending)\b/i.test(low) ||
    /\b(?:pending\s+)?tasks?\s+(?:kitne|kitni|count|status|pending\s+kitne)\b/i.test(low) ||
    /\b(?:kitne|kitni)\s+(?:tasks?|kaam)\s+(?:pending|baaki|bache)\b/i.test(low) ||
    /\b(?:saare\s+system\s+normal|sab\s+system\s+(?:normal|theek)|system\s+normal\s+hai\s+kya)\b/i.test(low);
  if (systemStatusCue && !/\b(?:project\s+status|kaam\s+kitna\s+hua)\b/i.test(low)) {
    return { kind: 'systemStatus' };
  }

  // 0a2. Proactive Morning/Daily Briefing ("Good morning", "morning briefing", "give me daily briefing").
  if (/(morning\s+briefing|daily\s+briefing|good\s+morning|subah\s+ka\s+update|subah\s+ke\s+message|aaj\s+ka\s+briefing|सुबह\s+का\s+अपडेट)/.test(low)) {
    return { kind: 'morningBriefing' };
  }

  // 0a2b. Module 21 JARVIS ULTRA built-in OS commands (placed BEFORE media `pause/resume`
  // so "create my resume" never collides with media resume!).
  if (/\b(?:find\s+(?:my\s+)?phone|mera\s+phone\s+(?:dhoond|dhoondo|dhundo|kahan|kaha)|ring\s+my\s+phone|phone\s+kahan\s+hai)\b/i.test(low)) {
    return { kind: 'findPhone' };
  }
  const navMatch = clean.match(/\b(?:navigate\s+to|directions?\s+to|route\s+to|take\s+me\s+to|chalo|rasta\s+dikhao)\s+(.+)$/i);
  if (navMatch && navMatch[1].trim()) {
    return { kind: 'navigate', destination: cleanText(navMatch[1]) };
  }
  if (/\b(?:make|create|generate|banao|bana\s*do|show|dikhao)\s+(?:my\s+|a\s+|today'?s\s+)?daily\s+report\b|\bdaily\s+report\s+(?:banao|bana\s*do|generate|create|dikhao)\b/i.test(low)) {
    return { kind: 'dailyReport' };
  }
  if (/\b(?:create|make|generate|build|draft|write|banao|bana\s*do)\s+(?:my\s+|a\s+|new\s+)?(?:resume|cv|biodata)\b|\b(?:resume|cv|biodata)\s+(?:banao|bana\s*do|create|make)\b/i.test(low)) {
    return { kind: 'createResume' };
  }
  const pdfMatch = low.match(/\b(?:analy[sz]e|read|summari[sz]e|padho|samjho)\s+(?:this\s+|the\s+|my\s+)?(?:pdf|document|doc)(?:\s+(.+))?$/i);
  if (pdfMatch) {
    const q = pdfMatch[1] ? cleanText(pdfMatch[1]) : undefined;
    return { kind: 'analyzePdf', ...(q ? { query: q } : {}) };
  }
  if (/\b(?:start|begin|enable|open|chalu\s+karo|shuru\s+karo)\s+(?:a\s+)?screen\s+record(?:ing|er)?\b|\brecord\s+(?:my\s+)?screen\b|\bscreen\s+record\s*(?:karo|kar\s*do|start)\b/i.test(low)) {
    return { kind: 'screenRecord' };
  }
  const posterMatch = clean.match(/\b(?:make|create|generate|design|banao|bana\s*do)\s+(?:a\s+|an\s+|my\s+)?(?:hiring|recruitment|job)\s+poster(?:\s+(?:for|of)\s+(.+))?$/i);
  if (posterMatch) {
    const role = posterMatch[1] ? cleanText(posterMatch[1]) : undefined;
    return { kind: 'hiringPoster', ...(role ? { role } : {}) };
  }
  if (/\b(?:start|enable|switch\s+to|turn\s+on|go)\s+offline(?:\s+mode)?\b|\boffline\s+mode\s+(?:on|start|chalu|karo)\b/i.test(low)) {
    return { kind: 'setBrainMode', mode: 'privacy' };
  }
  if (/\b(?:start|enable|switch\s+to|turn\s+on|go)\s+online(?:\s+mode)?\b|\bonline\s+mode\s+(?:on|start|chalu|karo)\b/i.test(low)) {
    return { kind: 'setBrainMode', mode: 'cloud' };
  }
  const routineRunMatch = clean.match(/\b(?:execute|run|start|chalao)\s+(?:my\s+|the\s+|saved\s+)?routine(?:\s+(.+))?$/i);
  if (routineRunMatch) {
    const query = routineRunMatch[1] ? cleanText(routineRunMatch[1]) : undefined;
    return { kind: 'executeRoutine', ...(query ? { query } : {}) };
  }
  const sendMsgMatch = clean.match(/^send\s+(?:a\s+)?(?:message|msg|whatsapp)\s+to\s+([a-zA-Z\u0900-\u097f0-9._-]+(?:\s+[a-zA-Z\u0900-\u097f0-9._-]+){0,2}?)(?:\s*[:,-]\s*|\s+)(\S.+)$/i);
  if (sendMsgMatch) {
    return {
      kind: 'whatsapp',
      to: cleanText(sendMsgMatch[1]),
      message: cleanText(sendMsgMatch[2]),
      send: true,
    };
  }
  const sendMsgDraftMatch = clean.match(/^send\s+(?:a\s+)?(?:message|msg)\s+to\s+(.+)$/i);
  if (sendMsgDraftMatch && sendMsgDraftMatch[1].trim()) {
    return { kind: 'whatsapp', to: cleanText(sendMsgDraftMatch[1]), message: '', send: false };
  }

  // 0a3. Native hardware controls: volume, ringer, media, wifi/bluetooth/brightness, alarm.
  if (/\b(ringer|ring\s*mode|silent\s+mode|vibrate\s+mode|normal\s+mode|phone\s+silent|phone\s+vibrate)\b/.test(low)) {
    if (/\bsilent\b/.test(low)) return { kind: 'deviceControl', action: 'set_ringer_mode', mode: 'silent' };
    if (/\bvibrate\b/.test(low)) return { kind: 'deviceControl', action: 'set_ringer_mode', mode: 'vibrate' };
    if (/\bnormal|ring\b/.test(low)) return { kind: 'deviceControl', action: 'set_ringer_mode', mode: 'normal' };
  }
  if (/\b(volume|awaaz|awaz|sound)\b/.test(low)) {
    const pctMatch = low.match(/(\d{1,3})\s*%?/);
    if (pctMatch) {
      const value = Math.max(0, Math.min(100, parseInt(pctMatch[1], 10)));
      if (/\balarm\b/.test(low)) return { kind: 'deviceControl', action: 'alarm_volume_set', value };
      if (/\bring(?:tone|er)?\b/.test(low)) return { kind: 'deviceControl', action: 'ring_volume_set', value };
      return { kind: 'deviceControl', action: 'volume_set', value };
    }
    if (/\b(mute|band|chup|silent)\b/.test(low)) return { kind: 'deviceControl', action: 'mute' };
    if (/\b(unmute|chalu)\b/.test(low)) return { kind: 'deviceControl', action: 'unmute' };
    if (/\b(kam|down|lower|slow|ghata|ghatao|decrease)\b/.test(low)) return { kind: 'deviceControl', action: 'volume_down' };
    if (/\b(badha|badhao|up|high|zyada|jyada|tez|louder|increase)\b/.test(low)) return { kind: 'deviceControl', action: 'volume_up' };
  }
  if (/\b(kaunsa|konsa|which|current|currently\s+playing)\b/.test(low) && /\b(gaana|gana|song|music|track)\b/.test(low)) {
    return { kind: 'mediaNowPlaying' };
  }
  if (/\b(music|song|gaana|gana)\s+(stop|band|roko)\b|\b(stop\s+music|gaana\s+roko)\b/.test(low)) {
    return { kind: 'deviceControl', action: 'media_stop' };
  }
  if (/\b(music|song|gaana|gana)\s+pause\b|\bpause\s+(music|song|gaana)\b/.test(low)) {
    return { kind: 'deviceControl', action: 'media_pause' };
  }
  if (/\b(music|song|gaana|gana)\s+resume\b|\bresume\s+(music|song|gaana)\b/.test(low)) {
    return { kind: 'deviceControl', action: 'media_resume' };
  }
  if (/\b(seek\s+forward|aage\s+badhao|10\s*sec(?:onds?)?\s+aage|fast\s+forward)\b/.test(low)) {
    return { kind: 'deviceControl', action: 'media_seek_forward' };
  }
  if (/\b(seek\s+back(?:ward)?|peeche\s+karo\s+song|10\s*sec(?:onds?)?\s+peeche|rewind)\b/.test(low)) {
    return { kind: 'deviceControl', action: 'media_seek_backward' };
  }
  if (/\b(pause|resume|play\/pause)\b/.test(low) && !/(gaana|song|music|youtube)/.test(low)) {
    return { kind: 'deviceControl', action: 'media_play_pause' };
  }
  if (/\b(next\s+(song|track|gaana|gana)|agla\s+(?:gaana|gana)|gaana\s+badlo|gana\s+badlo)\b/.test(low)) {
    return { kind: 'deviceControl', action: 'media_next' };
  }
  if (/\b(prev(?:ious)?\s+(song|track|gaana|gana)|pichhla\s+(?:gaana|gana)|pichla\s+(?:gaana|gana))\b/.test(low)) {
    return { kind: 'deviceControl', action: 'media_prev' };
  }
  if (/\b(wi-?fi|hotspot)\b/.test(low) && /(settings?|on|off|kholo|open|band|chalu|panel)/.test(low)) {
    return { kind: 'deviceControl', action: 'wifi_settings' };
  }
  if (/\bbluetooth\b/.test(low) && /(settings?|on|off|kholo|open|band|chalu|panel)/.test(low)) {
    return { kind: 'deviceControl', action: 'bluetooth_settings' };
  }
  if (/\bbrightness\b/.test(low)) {
    const bPct = low.match(/(\d{1,3})\s*%?/);
    if (bPct) {
      return { kind: 'deviceControl', action: 'set_brightness', value: Math.max(5, Math.min(100, parseInt(bPct[1], 10))) };
    }
    if (/\b(badha|badhao|up|high|zyada|jyada|increase|full)\b/.test(low)) {
      return { kind: 'deviceControl', action: 'brightness_up' };
    }
    if (/\b(kam|down|low|lower|decrease|ghata|ghatao)\b/.test(low)) {
      return { kind: 'deviceControl', action: 'brightness_down' };
    }
    return { kind: 'deviceControl', action: 'display_settings' };
  }
  const alarmMatch = low.match(/\b(\d{1,2})(?:\s*[:.]\s*(\d{2}))?\s*(am|pm|baje)?\s*(?:ka\s+|par\s+)?alarm\b/)
    ?? low.match(/\balarm\b.*?\b(\d{1,2})(?:\s*[:.]\s*(\d{2}))?\s*(am|pm|baje)?\b/);
  if (alarmMatch && !/\b(roz|roj|daily|routine)\b/.test(low)) {
    let hour = parseInt(alarmMatch[1], 10);
    const minute = alarmMatch[2] ? parseInt(alarmMatch[2], 10) : 0;
    const mer = alarmMatch[3] || '';
    if (mer === 'pm' && hour < 12) hour += 12;
    else if (mer === 'am' && hour === 12) hour = 0;
    else if (/\b(shaam|sham|raat|evening|night)\b/.test(low) && hour < 12) hour += 12;
    if (hour <= 23 && minute <= 59) {
      return { kind: 'deviceControl', action: 'set_alarm', hour, minute, label: 'Jarvis Alarm' };
    }
  }

  // 0a4. Autonomous Reel / YouTube Short creation (immediate, non-scheduled).
  const isScheduled = /\b(roz|roj|daily|every\s*day|har\s*din|har\s*roz|schedule|routine)\b/.test(low);
  if (!isScheduled && /\b(reels?|shorts?)\b/.test(low) && /(banao|bana|daal|post|upload|share|create)/.test(low)) {
    const platform: 'instagram' | 'youtube' = /\b(youtube|yt|shorts?)\b/.test(low) && !/insta/.test(low) ? 'youtube' : 'instagram';
    const topic = cleanText(
      clean
        .replace(/\b(instagram|insta|youtube|yt|mein|me|par|pe|ek|reel|reels|short|shorts|bana|banao|banakar|bana\s*kar|daal|daalo|post|upload|share|create|kar|karo|do|dena)\b/gi, ' '),
    ) || 'trending tech tips';
    return { kind: 'reel', platform, topic };
  }

  // 0b. Multi-agent pipeline ("Gemini se video banwa kar Instagram par post kar do").
  if (/(gemini|जेमिनी)/.test(low) && /(insta(?:gram)?|इंस्टा)/.test(low)) {
    const targetMatch = clean.match(
      /insta(?:gram)?\s+(?:par\s+|pe\s+|account\s+)?([A-Za-z][A-Za-z\s]{1,28}?)\s+(?:par|pe|ko|post|send)/i,
    );
    const target = targetMatch ? cleanText(targetMatch[1].replace(/\b(mere|mera|meri|my)\b/gi, '')) : undefined;
    return {
      kind: 'pipeline',
      flow: 'gemini-to-instagram',
      prompt: clean,
      ...(target ? { target } : {}),
    };
  }

  const waWord = /whats\s?app|व्हाट्स/.test(low);
  const waSendWord = /\b(bhej\w*|send\w*|likh\w*|type\w*)\b/i.test(low);

  // 1. Read WhatsApp notifications aloud.
  if (
    waWord &&
    !waSendWord &&
    /(naye?|new|incoming|aaye|aaya)\s*(message|msg|sandesh)|(message|msg|sandesh)s?\s*(padho|sunao|read)/.test(low)
  ) {
    return { kind: 'readWhatsApp' };
  }

  // 1b. Read any notifications aloud ("mera notification padho", "notifications sunao").
  if (
    !waSendWord &&
    (/\bnotifications?\b|नोटिफिकेशन|सूचनाएं|सूचना/.test(low)) &&
    /(padho|padh do|sunao|batao|dikhao|check|read|aaya|aaye|aai|kya|kaun|hain|hai)/.test(low) &&
    !/\b(band|off|clear|delete|hatao|hata do)\b/.test(low)
  ) {
    const app = appFromText(low) ?? undefined;
    return { kind: 'readNotifications', ...(app ? { app } : {}) };
  }

  // 2. WhatsApp compose / send / direct chat open ("Amit big basket ki chat open karo").
  const waChatOpenOnly = !waWord
    ? clean.match(/^(?:(?:or|aur|and|fir|phir|then|open\s+karo|kholo|whatsapp)\s+)*(.+?)\s+(?:ki|ka|ke)?\s*chat\s+(?:open\s*(?:karo|kar\s*do)?|kholo|khol\s*do)\s*$/i)
    : null;
  if (waChatOpenOnly) {
    const target = cleanText(
      waChatOpenOnly[1].replace(/^(?:(?:or|aur|and|fir|phir|then|mere\s+phone\s+(?:me|mein)|open\s+karo|kholo)\s+)+/i, ''),
    );
    if (target) {
      return { kind: 'whatsapp', to: target, message: '', send: false };
    }
  }
  if (waWord) {
    // Drop leading filler phrases, open/launch verbs, and Hinglish conjunctions like:
    // "mere phone mein WhatsApp kholo aur Neelam ko hay bhejo" -> "Neelam ko hay bhejo".
    // "Whatsapp open karo or Amit big basket ko hi send karo" -> "Amit big basket ko hi send karo".
    const leadingWaNoise =
      /^(?:[\s,]+|(?:mere|mera|meri|my)\s+(?:phone|mobile)\s+(?:me|mein|par|pe)\b\s*|(?:(?:ko|app)\s+)?(?:kholo|khol\s*do|khol\s*kar|kholkar|open(?:\s*karo|\s*kar\s*do|\s*karke)?|launch(?:\s*karo)?|chalu\s*karo)\b\s*|(?:or|aur|and|then|phir|fir)\b\s*)+/i;
    const stripWaLead = (s: string) => s.replace(leadingWaNoise, '').trim();

    let wa = clean.replace(/^.*?whats\s?app(?:\s+(?:par|pe|se|pr|me|mein|on))?\s*/i, '').trim();
    wa = stripWaLead(wa);

    let to = '';
    let message = '';

    // Pattern A: "WhatsApp Amit: kal aaunga" / "WhatsApp par Amit ko: kal aaunga"
    const colon = wa.match(/^(.+?)\s*[:：]\s*(.+)$/);
    // Pattern C: "WhatsApp pe Ayush search karke hi bhejo"
    const searchThenSend = wa.match(/^(.+?)\s+(?:ko\s+)?search\s+(?:karke|kar\s*ke)\s+(.+?)\s*(?:bhej\s*do|bhejo|send(?:\s+karo|\s+kar\s*do)?)?$/i);
    if (colon) {
      to = cleanText(stripWaLead(colon[1].replace(/\s+ko$/i, '')));
      message = cleanText(colon[2].replace(/\s*(?:bhej\s*do|bhejo|send(?:\s+karo|\s+kar\s*do)?)$/i, ''));
    } else if (searchThenSend) {
      to = cleanText(stripWaLead(searchThenSend[1].replace(/\b(search|karo|karke)\b/gi, ' ')));
      message = cleanText(searchThenSend[2].replace(/\s*(?:bhej\s*do|bhejo|send(?:\s+karo|\s+kar\s*do)?)$/i, ''));
    } else {
      // Pattern B: "WhatsApp par Amit ko message bhejo ki kal aaunga"
      const toMatch = wa.match(/(.+?)\s+ko\b/i);
      to = cleanText(
        stripWaLead(toMatch?.[1] ?? '')
          .replace(/\b(message|msg|sandesh|text|karo|bhejo|likho|kaho|search|karke|kholo|kholkar|open|aur)\b/gi, ' ')
          .replace(/[:\-]+/g, ' '),
      );
      to = cleanText(stripWaLead(to));
      const msgMatch =
        wa.match(/(?:message|msg|sandesh|text)?\s*(?:bhejo|bhej do|send karo|likho|kaho)\s*(?:ki|:|-)?\s*(.+)$/i) ??
        wa.match(/(?:ki|:)\s*(.+)$/i);
      message = cleanText(msgMatch?.[1] ?? '');
      if (!message) {
        message = cleanText(
          wa
            .replace(toMatch?.[0] ?? '', '')
            .replace(/\b(message|msg|sandesh|bhejo|bhej|do|dena|send|karo|likho|ki|search|karke|kholo|open|aur)\b/gi, ' '),
        );
      }
    }
    // Normalize common Hinglish speech-to-text greeting mishearings ("hay"/"haye" -> "Hi").
    if (/^(?:hay|haye)$/i.test(message)) message = 'Hi';
    // Strip stray action-only fragments so "bhejo"/"open" never enter WhatsApp's search box.
    const stray = /^(?:bhejo|bhej|send|open|kholo|search|karo|message|msg)$/i;
    if (stray.test(to)) to = '';
    if (stray.test(message)) message = '';
    const send = /\b(bhej\w*|send\w*)\b/i.test(low) && !/mat bhej|na bhej|bhejna nahi/i.test(low);
    if (!to && !message) {
      if (/(kholo|open|launch)/i.test(low)) return { kind: 'openApp', app: 'whatsapp' };
      return { kind: 'chat', text: clean };
    }
    return { kind: 'whatsapp', to, message, send };
  }

  // 2b. Instagram DM compose / send ("Instagram par Amit ko hi bhejo").
  // Plain "Instagram open karo" / "Instagram kholo" falls through to openApp.
  const igWord = /\binsta(?:gram)?\b|इंस्टा/.test(low);
  const igMsgCue = /\b(bhej\w*|send\w*|likh\w*|type\w*|dm|message|msg|sandesh)\b/i.test(low) || /\bko\b/i.test(low);
  const igNotRead = !/(notifications?|नोटिफिकेशन|padho|sunao)/i.test(low);
  if (igWord && igMsgCue && igNotRead && !/(kholo|khol do|open karo|launch karo)\s*$/i.test(low)) {
    const ig = clean.replace(/^.*?insta(?:gram)?(?:\s+(?:par|pe|se|pr|me|mein|on|dm))?\s*/i, '').trim();
    let to = '';
    let message = '';
    const colon = ig.match(/^(.+?)\s*[:：]\s*(.+)$/);
    if (colon) {
      to = cleanText(colon[1].replace(/\s+ko$/i, ''));
      message = cleanText(colon[2].replace(/\s*(?:bhej\s*do|bhejo|send(?:\s+karo|\s+kar\s*do)?)$/i, ''));
    } else {
      const toMatch = ig.match(/(.+?)\s+ko\b/i);
      to = cleanText(
        (toMatch?.[1] ?? '')
          .replace(/\b(dm|message|msg|sandesh|text|karo|bhejo|likho|kaho)\b/gi, ' ')
          .replace(/[:\-]+/g, ' '),
      );
      if (toMatch) {
        const afterTo = ig.slice((toMatch.index ?? 0) + toMatch[0].length).trim();
        const cleanedMsg = afterTo
          .replace(/^(?:dm|message|msg|sandesh|text)?\s*(?:bhejo|bhej\s*do|send\s*karo|likho|kaho)?\s*(?:ki|:|-)?\s*/i, '')
          .replace(/\s*(?:message|msg|sandesh)?\s*(?:bhej\s*do|bhejo|bhej\s*dena|send(?:\s+karo|\s+kar\s*do)?|likho|likh\s*do)$/i, '')
          .trim();
        message = cleanText(cleanedMsg);
      }
      if (!message) {
        const msgMatch = ig.match(/(?:dm|message|msg|sandesh|text)?\s*(?:bhejo|bhej do|send karo|likho|kaho)\s*(?:ki|:|-)?\s*(.+)$/i);
        message = cleanText(msgMatch?.[1] ?? '');
      }
    }
    const send = /\b(bhej\w*|send\w*)\b/i.test(low) && !/mat bhej|na bhej|bhejna nahi/i.test(low);
    if (to || message) {
      return { kind: 'instagram', to, message, send };
    }
  }

  // 2c. App macros: ask Gemini / ChatGPT, or search YouTube (explicit app name wins).
  const aiMacro = clean.match(
    /^(?:hey\s+|ok\s+|okay\s+)?(gemini|जेमिनी|chat\s?gpt|चैटजीपीटी)\s*(?:se|ko|me|par|से|को|में)?\s*(?:poochho|puchho|poocho|pucho|ask\s*(?:karo|kar\s*do)?|batao|bolo|bole|bol|likho|likh\s*do|type\s*karo|bhejo|bhej\s*do|bhejna)\s*[:\-]?\s*(.+)$/i,
  );
  if (aiMacro && aiMacro[2].trim()) {
    const app = /^g|^जे/i.test(aiMacro[1]) ? 'gemini' : 'chatgpt';
    return { kind: 'askApp', app, prompt: aiMacro[2].trim() };
  }
  if (
    /(you\s?tube|यूट्यूब|yotube)/.test(low) &&
    /(search|dhundo|dhoondo|khojo|chalao|chala\s*do|play|sunao|bajao)/.test(low)
  ) {
    const query = cleanText(
      clean
        .replace(/(you\s?tube|यूट्यूब|yotube)/i, ' ')
        .replace(/\b(par|pe|me|mein|on|search|karo|kar|do|dhundo|dhoondo|khojo|chalao|chala|play|sunao|bajao)\b/gi, ' '),
    );
    if (query) return { kind: 'youtube', query };
  }

  // 2c2. Music playback ("Gaana bajao Kesariya", "Play song Tum Hi Ho").
  const musicMatch =
    clean.match(/^(?:ek\s+)?(?:gaana|gana|song|music|track)\s+(?:bajao|baja\s*do|chalao|chala\s*do|play(?:\s+karo)?|sunao)\s*[:\-]?\s*(.+)$/i) ??
    clean.match(/^(?:play(?:\s+(?:a\s+)?song|\s+music)?|bajao|gaana\s+bajao)\s*[:\-]?\s*(.+)$/i) ??
    clean.match(/^(.+?)\s+(?:gaana|gana|song)\s+(?:bajao|baja\s*do|chalao|chala\s*do|play\s*karo|sunao)$/i);
  if (musicMatch && /(gaana|gana|song|music|bajao|play|track)/i.test(low)) {
    const query = cleanText(
      musicMatch[1].replace(/\b(gaana|gana|song|music|bajao|baja\s*do|chalao|chala\s*do|play|karo|sunao)\b/gi, ' '),
    );
    if (query) return { kind: 'music', query };
  }

  // 2c3. Live Camera Vision ("camera mein kya dikh raha hai?", "ye dekh ke batao").
  if (
    (/\b(camera|कैमरा|cam)\b/i.test(low) && /(kya|dekho|dikh|batao|padho|check|open|chalao|what|see|look)/i.test(low)) ||
    /(?:ye|yeh|ise|isko)\s+dekh\s*(?:ke|kar)\s+batao|what(?:'s| is)\s+in\s+front\s+of/i.test(low)
  ) {
    return { kind: 'camera', ask: clean };
  }

  // 2c4. Direct agent question routing ("Hacker se poocho OWASP kya hai", "Ultron se poocho ...").
  const askAgentMatch = clean.match(
    /^(?:please\s+)?([a-z\u0900-\u097f]+)\s+se\s+(?:poo?cho|pucho|poochho|batao)\s*[:\-]?\s*(.+)$/i,
  );
  if (askAgentMatch && askAgentMatch[2].trim()) {
    const target = matchAgentSwitchSpeech(`${askAgentMatch[1]} se poocho`);
    if (target) {
      const question = askAgentMatch[2].trim();
      // Technical/coding questions never go to Dilruba.
      const agent = routeTaskAgent(question, target) ?? target.id;
      return {
        kind: 'agentHandoff',
        tasks: [{ agent, task: question }],
      };
    }
  }

  // 2d. Live 9-Agent voice switching ("Switch to Ultron", "Switch to Hacker", "Dilruba ko bulao")
  // runs before theme matching unless the user explicitly asked for a HUD "mode"/"theme".
  const explicitHudTheme = /\b(mode|theme|arc reactor|makkad|jaala|neon blue)\b/i.test(raw);
  if (!explicitHudTheme) {
    const switched =
      matchAgentSwitchSpeech(clean) ??
      (/\b(switch|change|activate|call|bulao|lao|aao)\b/i.test(raw) ? matchAgentSwitchSpeech(raw) : null);
    if (switched) return { kind: 'switchAgent', agent: switched.id };
  }

  // 2d2. HUD / voice mode by name ("Spider Mode", "activate Doom Mode"…).
  // Also check the raw phrase so "Jarvis Mode" works even though "Jarvis" is
  // normally stripped as the wake word.
  const theme =
    matchThemeSpeech(clean) ?? (clean !== raw.trim() ? matchThemeSpeech(raw.trim()) : null);
  if (theme) return { kind: 'theme', theme: theme.id };

  // 2e. Rename the assistant: "assistant name Friday", "tumhara naam Friday rakho".
  const rename =
    clean.match(
      /^(?:please\s+)?(?:assistant|your|apna|tumhara|tumhra)\s+(?:naam|name)\s+(?:badal\s*(?:kar|ke)?\s*|badlo\s*|set\s*karo\s*|rakho\s*|rako\s*|is\s+|hai\s+|:\s*|-{1,2}\s*)?(.+)$/i,
    ) ??
    clean.match(/^(?:call yourself|you are called)\s+(.+)$/i);
  if (rename) {
    const name = cleanText(rename[1].replace(/\b(rakho|set karo|karo|badlo|please|hai|is|the)\b/gi, ' '));
    if (name && !/\b(kya|kaun|what|who|kaise)\b/i.test(name) && name.length <= 24) {
      return { kind: 'setName', name };
    }
  }

  // 2f. Offline maths and clock/date answers (no network, no AI key needed).
  const math = parseMathRequest(clean);
  if (math) return { kind: 'math', raw: clean, expr: math.expr, value: math.value };
  const timeAsk = /(?:what(?:'s| is) (?:the )?time|time\s+kya|kitne\s+baje|samay\s+kya|waqt\s+kya|टाइम\s+क्या|कितने\s+बजे|समय\s+क्या|time\s+batao|samay\s+batao|waqt\s+batao|\bclock\b.*\b(?:batao|kya|time)\b)/;
  const dateAsk = /(?:aaj\s+(?:ki\s+|ka\s+)?(?:date|tareekh|tarikh|din)|what(?:'s| is) (?:the |today'?s )?date|today'?s date|date\s+(?:batao|kya)|tareekh\s+(?:batao|kya)|aaj\s+kya\s+din|आज\s+(?:की\s+)?(?:तारीख|दिन)|तारीख\s+(?:बताओ|क्या))/;
  const wantTime = timeAsk.test(low);
  const wantDate = dateAsk.test(low);
  if (wantTime || wantDate) {
    return { kind: 'time', what: wantTime && wantDate ? 'both' : wantTime ? 'time' : 'date' };
  }

  // 5b. Offline file toolbox (list / open / details / compress / delete / undo).
  if (/(?:meri\s+)?files?\s+(?:list|dikhao|dikha\s*do|batao)|(?:list|show)\s+(?:my\s+)?files|files?\s+ki\s+list|kitni\s+files?\s+hain/.test(low)) {
    return { kind: 'file', action: 'list' };
  }
  if (/(?:undo\s*(?:delete|deletion)?|delete\s*undo|undelete|file\s+(?:wapas|restore)|(?:wapas|restore)\s+(?:lao|karo|kar\s*do)|trash\s+se\s+(?:wapas|nikalo))/.test(low) && /(undo|delete|undelete|wapas|restore|trash)/.test(low)) {
    return { kind: 'file', action: 'undo' };
  }
  const fileCompress =
    clean.match(/^(?:file\s+)?(.+?)\s+(?:file\s+)?(?:ko\s+)?(?:compress|zip|gzip)\s*(?:karo|kar\s*do|kar)?\s*$/i) ??
    clean.match(/^(?:compress|zip|gzip)\s+(?:file\s+)?(.+?)\s*(?:ko)?\s*(?:karo|kar\s*do)?$/i);
  if (fileCompress && /\b(compress|zip|gzip)\b/i.test(low) && /file|compress|zip|gzip/i.test(low) && !/(screen|photo|image|video)/i.test(low)) {
    const name = cleanText(fileCompress[1].replace(/^file\s+/i, ''));
    if (name) return { kind: 'file', action: 'compress', name };
  }
  const fileDelete =
    clean.match(/^(?:file\s+)?(.+?)\s+(?:file\s+)?(?:ko\s+)?(?:delete|hatao|hata\s*do|mita\s*do|remove)\s*(?:karo|kar\s*do|kar)?\s*$/i) ??
    clean.match(/^(?:delete|remove|hatao)\s+(?:file\s+)?(.+?)\s*(?:ko)?\s*(?:karo|kar\s*do)?$/i);
  if (
    fileDelete &&
    /\b(delete|hatao|hata|mita|remove)\b/i.test(low) &&
    (/\bfile\b/i.test(low) || /\S+\.(?:txt|md|json|csv|log|gz)\b/i.test(low))
  ) {
    const name = cleanText(fileDelete[1].replace(/^file\s+/i, ''));
    if (name) return { kind: 'file', action: 'delete', name };
  }
  const fileDetails =
    clean.match(/(?:file\s+)?(.+?)\s+(?:file\s+)?(?:ki\s+|ka\s+)?(?:details|info|size|jaankari)\b/i) ??
    clean.match(/(?:details|info|size)\s+(?:of\s+|for\s+)?(?:file\s+)?(.+)$/i);
  if (fileDetails && /\bfile\b|\bdetails\b|\binfo\b|\bsize\b|\bjaankari\b/i.test(low) && /details|info|size|jaankari/i.test(low)) {
    const name = cleanText(fileDetails[1].replace(/^file\s+/i, '').replace(/\b(?:kya|hai|ka|ki)\b/gi, ' '));
    if (name) return { kind: 'file', action: 'details', name };
  }
  const fileOpen =
    clean.match(/^(?:file\s+)(.+?)\s+(?:ko\s+)?(?:kholo|khol\s*do|open\s*karo|open\s*kar\s*do|padho|read\s*karo)\s*$/i) ??
    clean.match(/^open\s+file\s+(.+)$/i) ??
    clean.match(/^(.+?\.(?:txt|md|json|csv|log|gz))\s+(?:ko\s+)?(?:kholo|khol\s*do|open\s*karo|open\s*kar\s*do|padho|read\s*karo)\s*$/i);
  if (fileOpen) {
    const name = cleanText(fileOpen[1]);
    if (name) return { kind: 'file', action: 'open', name };
  }

  // 3. Recall before note: "mera note check karo" is not "write a note".
  if (/(?:mera|meri|mere|my)?\s*notes?\b/.test(low) && /(check|batao|dikhao|padho|kya|yaad)/.test(low)) {
    const query = clean
      .replace(/\b(mera|meri|mere|my|note|notes|check|karo|batao|dikhao|padho|kya|yaad|hai)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { kind: 'recall', query };
  }
  if (/maine kya note kiya|yaad hai kya|mujhe kya yaad/.test(low)) {
    return { kind: 'recall', query: '' };
  }

  // 4. Write a note.
  const note = clean.match(/(?:ek\s+)?note\b(?!s?\.)(?:\s*(?:likho|likh do|likh|karo|save karo|save))?\s*[:\-]?\s*(.+)$/i);
  if (note && note[1].trim() && !/check|batao|dikhao|padho/.test(note[1].toLowerCase())) {
    return { kind: 'note', body: note[1].trim() };
  }

  // 5. Remember a rule.
  const mem = clean.match(/(?:hamesha\s+)?(?:ye\s+)?yaad\s+(?:rakhna|rakho|rakh|rkhna)\s*[:\-]?\s*(.+)$/i);
  if (mem && mem[1].trim()) return { kind: 'remember', body: mem[1].trim() };
  const rem = clean.match(/remember(?:\s+(?:this|that))?\s*[:\-]?\s*(.+)$/i);
  if (rem && rem[1].trim()) return { kind: 'remember', body: cleanText(rem[1]) };

  // 6. Screen / local screenshot capture.
  if (
    /(?:screenshot|screen\s*shot|स्क्रीन\s*शॉट|स्क्रीनशॉट)/i.test(low) &&
    /(?:send|bhejo|bhej\s*do|bhej|lo|le\s*lo|kheech|kheench|khicho|take|capture|dikhao|भेजो|लो|खींच)/i.test(low) &&
    !/(?:dekho|padho|kya|batao|kaun|hai)/i.test(low)
  ) {
    return { kind: 'localScreenshot' };
  }
  if (
    /(?:screen|स्क्रीन|screenshot)/.test(low) &&
    (/(dekho|padho|kya|batao|kaun|hai)/.test(low) || /\bwhat(?:'s|\s+is)\s+(?:on\s+)?(?:my\s+)?screen\b/i.test(low))
  ) {
    const ask = clean
      .replace(/\b(screen|screenshot|dekho|padho|batao|kaun|kya|hai|par|pe|me|what(?:'s|\s+is)|on|my)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { kind: 'screen', ask };
  }

  // 7. Self upgrade / research.
  if (/(khud ko|apne aap ko|self)\s*(upgrade|update)|(upgrade|update)\s*(karo|kar do)|naya feature|new feature|research karo/.test(low)) {
    const topic = clean
      .replace(/\b(khud|apne|aap|ko|upgrade|update|karo|kar|do|naya|new|feature|features|research|search|dhundo)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s:,-]+|[\s:,-]+$/g, '')
      .trim();
    return { kind: 'upgrade', topic };
  }

  // 8. Open an app (exact names first, then fuzzy matching for misheard speech).
  if (/(kholo|khol do|open|launch|chalao|chalu karo|chala do)/.test(low)) {
    for (const [re, app] of APPS) {
      if (re.test(low)) return { kind: 'openApp', app };
    }
    // Try the app name after the verb ("open watsapp") or before it ("watsapp kholo").
    const named =
      clean.match(/^(?:please\s+|mujhe\s+)?(?:open|launch|start)\s+(.+)$/i)?.[1] ??
      clean.match(/^(?:please\s+|mujhe\s+)?(.+?)\s+(?:kholo|khol do|open karo|open kar do|launch karo|launch kar do|chalu karo|chalu kar do|chala do|chalao)\s*$/i)?.[1] ??
      '';
    const heard = cleanText(named.replace(/\b(app|application|karo|please)\b/gi, ' '));
    const match = heard ? fuzzyAppMatch(heard) : null;
    if (heard) {
      if (match && match.score >= APP_AUTO_OPEN_SCORE) return { kind: 'openApp', app: match.app };
      if (match && match.score >= APP_SUGGEST_SCORE) {
        return { kind: 'openUnknown', heard, suggestion: match.app, label: match.label };
      }
      return { kind: 'openUnknown', heard };
    }
  }

  // 9. Web search.
  const search = clean.match(/(?:search\s+(?:on\s+)?google(?:\s+for)?|(?:search|google|dhundo|khojo|dhoondo)\s*(?:karo|kar do|karke)?)\s*[:\-]?\s*(.+)$/i);
  if (search && search[1].trim()) return { kind: 'search', query: search[1].trim() };

  // 9.5. Instant zero-LLM greeting replies ("hello", "hi", "namaste", "kaise ho", "kya haal hai").
  if (isInstantGreetingText(clean)) {
    return { kind: 'greeting', text: clean };
  }

  // 10. Everything else is a normal question.
  return { kind: 'chat', text: clean };
}

const INSTANT_GREETING_RE =
  /^(?:(?:hi+|hello+|helo+|hlo+|helli+|hey+|yo+|namaste|namaskar|salam|salaam|good\s+(?:morning|afternoon|evening)|नमस्ते|हैलो|हेलो|हाय)(?:[\s,]+(?:kaise\s+ho|kese\s+ho|kaise\s+hain|kya\s+haal(?:\s+hai)?|kya\s+hal(?:\s+hai)?|how\s+are\s+you|how\s+r\s+u|sab\s+theek(?:\s+hai)?|कैसे\s+हो|क्या\s+हाल(?:\s+है)?))?|kaise\s+ho|kese\s+ho|kaise\s+hain|kya\s+haal(?:\s+hai)?|kya\s+hal(?:\s+hai)?|how\s+are\s+you|how\s+r\s+u|sab\s+theek(?:\s+hai)?|कैसे\s+हो|क्या\s+हाल(?:\s+है)?)[\s!.?,]*$/i;

/** True when the cleaned phrase is a simple greeting that should answer locally in 0ms. */
export function isInstantGreetingText(text: string): boolean {
  return INSTANT_GREETING_RE.test(text.trim());
}

/** 0ms local reply text for simple greetings (English, Hinglish, and Hindi). */
export function instantGreetingReply(raw: string, ownerTitle = 'Boss'): string {
  const owner = ownerTitle.trim() || 'Boss';
  if (/kaise\s+ho|kese\s+ho|kaise\s+hain|kya\s+haa?l|how\s+are\s+you|how\s+r\s+u|sab\s+theek|कैसे\s+हो|क्या\s+हाल/i.test(raw)) {
    return `Badhiya hoon, ${owner}. Bolo.`;
  }
  if (/namaste|namaskar|नमस्ते/i.test(raw)) return `Namaste, ${owner}. Bolo.`;
  if (/morning/i.test(raw)) return `Good morning, ${owner}. Bolo.`;
  if (/afternoon/i.test(raw)) return `Good afternoon, ${owner}. Bolo.`;
  if (/evening/i.test(raw)) return `Good evening, ${owner}. Bolo.`;
  return `Hello, ${owner}. Bolo.`;
}

/** Parse Hindi/Hinglish/English ordinal row indices into 0-based rowIndex (`teesri`/`3rd` -> `2`). */
export function parseOrdinalRowIndex(raw: string): number | undefined {
  const s = (raw || '').toLowerCase();
  if (/\b(?:pehli|pahli)\b/i.test(s) || /\b(?:first|1st)\s+(?:line|row|chat|item|result|option)\b/i.test(s) || /(?:line|row)\s*1\b/i.test(s) || /पहली/.test(s)) return 0;
  if (/\b(?:doosri|dusri)\b/i.test(s) || /\b(?:second|2nd)\s+(?:line|row|chat|item|result|option)\b/i.test(s) || /(?:line|row)\s*2\b/i.test(s) || /दूसरी/.test(s)) return 1;
  if (/\b(?:teesri|tisri)\b/i.test(s) || /\b(?:third|3rd)\s+(?:line|row|chat|item|result|option)\b/i.test(s) || /(?:line|row)\s*3\b/i.test(s) || /तीसरी/.test(s)) return 2;
  if (/\bchauthi\b/i.test(s) || /\b(?:fourth|4th)\s+(?:line|row|chat|item|result|option)\b/i.test(s) || /(?:line|row)\s*4\b/i.test(s) || /चौथी/.test(s)) return 3;
  if (/\b(?:paanchvi|panchvi)\b/i.test(s) || /\b(?:fifth|5th)\s+(?:line|row|chat|item|result|option)\b/i.test(s) || /(?:line|row)\s*5\b/i.test(s) || /पांचवी|पाँचवी/.test(s)) return 4;
  const numLine = s.match(/\b(?:row|line)\s*(?:number\s*)?(\d+)\b/i);
  if (numLine) {
    const n = Number(numLine[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 30) return n - 1;
  }
  return undefined;
}

/** Spoken yes/no for the confirmation gate. */
export function yesNo(raw: string, assistantName = DEFAULT_ASSISTANT_NAME): 'yes' | 'no' | 'unknown' {
  const t = stripWake(raw, assistantName).toLowerCase().trim();
  if (/^(haan|han|ha|haa|yes|yeah|bhej do|bhejo|bhej dena|karo|kar do|ok|okay|sure|confirm)\b/.test(t)) return 'yes';
  if (/^(nahi|na|no|nope|cancel|mat|ruko|rehne do|band karo)\b/.test(t)) return 'no';
  return 'unknown';
}

export { APP_LABELS, APP_META };

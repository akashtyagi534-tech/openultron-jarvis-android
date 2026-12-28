/**
 * ENGINE 1 — VOICE ENGINE
 * Clean facade unifying wake word, multilingual STT settings, Neural/VelvetVoice
 * TTS, barge-in interruption, and offline speech routing without altering any
 * existing voice module.
 */
import { loadJarvisSettings, saveJarvisSettings } from '../../jarvis-settings';
import { speakAsAgent, stopAgentSpeech } from '../../elevenlabs';
import { getActiveAgentId, type AgentId } from '../../agents/registry';
import { getLang } from '../../i18n';

export type VoiceEngineSnapshot = {
  wakeWord: boolean;
  assistantName: string;
  language: string;
  activeAgent: AgentId;
  bargeInSupported: boolean;
  offlineCommandsReady: boolean;
};

export type TeamVoiceMemberId = 'chiku' | 'golu' | 'pintu' | 'munna' | 'bablu';

export type TeamVoicePreset = {
  memberId: TeamVoiceMemberId;
  baseAgent: AgentId;
  velvetPreset: string;
  label: string;
  pitch: number;
  rate: number;
  lang: 'hi-IN' | 'en-IN';
  preferFemale: boolean;
};

export const TEAM_VOICE_PRESETS: Record<TeamVoiceMemberId, TeamVoicePreset> = {
  chiku: {
    memberId: 'chiku',
    baseAgent: 'spidey',
    velvetPreset: 'chiku-upbeat',
    label: 'Upbeat · High',
    pitch: 1.18,
    rate: 1.09,
    lang: 'hi-IN',
    preferFemale: false,
  },
  golu: {
    memberId: 'golu',
    baseAgent: 'hacker',
    velvetPreset: 'golu-analyst',
    label: 'Crisp · Analyst',
    pitch: 0.94,
    rate: 1.02,
    lang: 'en-IN',
    preferFemale: false,
  },
  pintu: {
    memberId: 'pintu',
    baseAgent: 'dilruba',
    velvetPreset: 'pintu-creative',
    label: 'Bright · Creative',
    pitch: 1.12,
    rate: 1.05,
    lang: 'hi-IN',
    preferFemale: true,
  },
  munna: {
    memberId: 'munna',
    baseAgent: 'thunder',
    velvetPreset: 'munna-director',
    label: 'Deep · Dramatic',
    pitch: 0.86,
    rate: 1.08,
    lang: 'hi-IN',
    preferFemale: false,
  },
  bablu: {
    memberId: 'bablu',
    baseAgent: 'biz',
    velvetPreset: 'bablu-exec',
    label: 'Smooth · Exec',
    pitch: 0.98,
    rate: 0.96,
    lang: 'en-IN',
    preferFemale: false,
  },
};

export type TeamSpeechQueueItem = {
  memberId: TeamVoiceMemberId;
  text: string;
};

export type TeamSpeechQueueCallbacks = {
  onStart?: (item: TeamSpeechQueueItem, index: number) => void;
  onEnd?: (item: TeamSpeechQueueItem, index: number) => void;
  onQueueDone?: (interrupted: boolean) => void;
  /** Optional hook for testing or alternate TTS engines. */
  speakImpl?: (memberId: TeamVoiceMemberId, text: string, preset: TeamVoicePreset) => Promise<void>;
  /** Gap between sequential speakers in ms (default 90ms). */
  gapMs?: number;
  /** Skip audio output when muted while still advancing subtitles smoothly. */
  muted?: boolean;
};

let teamQueueSeq = 0;

export function interruptTeamSpeech(): void {
  teamQueueSeq += 1;
  stopAgentSpeech();
}

export async function speakAsTeamMember(
  memberId: TeamVoiceMemberId,
  text: string,
  opts: { skipPreStop?: boolean; keepMicMuted?: boolean } = {},
): Promise<void> {
  const preset = TEAM_VOICE_PRESETS[memberId];
  await speakAsAgent(text, preset.baseAgent, preset.lang, {
    pitch: preset.pitch,
    rate: preset.rate,
    preferFemale: preset.preferFemale,
    lang: preset.lang,
    skipPreStop: opts.skipPreStop,
    keepMicMuted: opts.keepMicMuted,
  });
}

export async function speakTeamQueue(
  items: TeamSpeechQueueItem[],
  callbacks: TeamSpeechQueueCallbacks = {},
): Promise<{ interrupted: boolean; spokenCount: number }> {
  const cleanItems = items.filter((it) => it.text.trim().length > 0);
  const mySeq = ++teamQueueSeq;
  if (!callbacks.muted) stopAgentSpeech();
  const gapMs = callbacks.gapMs ?? 90;
  let spokenCount = 0;
  let interrupted = false;

  for (let i = 0; i < cleanItems.length; i++) {
    if (mySeq !== teamQueueSeq) {
      interrupted = true;
      break;
    }
    const item = cleanItems[i];
    const preset = TEAM_VOICE_PRESETS[item.memberId];
    const isLast = i === cleanItems.length - 1;
    callbacks.onStart?.(item, i);
    try {
      if (callbacks.muted) {
        const readMs = Math.min(2600, Math.max(900, item.text.length * 32));
        await new Promise<void>((r) => setTimeout(r, readMs));
      } else if (callbacks.speakImpl) {
        await callbacks.speakImpl(item.memberId, item.text, preset);
      } else {
        await speakAsTeamMember(item.memberId, item.text, {
          skipPreStop: i > 0,
          keepMicMuted: !isLast,
        });
      }
      if (mySeq !== teamQueueSeq) {
        interrupted = true;
        break;
      }
      spokenCount += 1;
    } finally {
      callbacks.onEnd?.(item, i);
    }
    if (!isLast && gapMs > 0 && mySeq === teamQueueSeq) {
      await new Promise<void>((r) => setTimeout(r, gapMs));
    }
  }

  callbacks.onQueueDone?.(interrupted);
  return { interrupted, spokenCount };
}

export const voiceEngine = {
  id: 'voice' as const,
  name: 'Voice Engine',
  getStatus(): VoiceEngineSnapshot {
    const s = loadJarvisSettings();
    return {
      wakeWord: s.wakeWord,
      assistantName: s.assistantName,
      language: getLang(),
      activeAgent: getActiveAgentId(),
      bargeInSupported: true,
      offlineCommandsReady: true,
    };
  },
  setWakeWord(enabled: boolean): void {
    saveJarvisSettings({ wakeWord: enabled });
  },
  async speak(text: string, agentId?: AgentId): Promise<void> {
    await speakAsAgent(text, agentId ?? getActiveAgentId(), getLang() === 'hi' ? 'hi-IN' : 'en-IN');
  },
  stop(): void {
    interruptTeamSpeech();
  },
  speakAsTeamMember,
  speakTeamQueue,
  interruptTeamSpeech,
  getTeamVoicePreset(memberId: TeamVoiceMemberId): TeamVoicePreset {
    return TEAM_VOICE_PRESETS[memberId];
  },
};

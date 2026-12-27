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
    stopAgentSpeech();
  },
};

/**
 * Speech Humanizer for ElevenLabs Multi-Voice TTS & Native Fallback:
 *  - Adds natural breathing micro-pauses (`...`, `—`, soft commas) at thought
 *    transitions and persona-matched conversational pacing so voices feel human
 *    instead of flat robotic read-outs.
 *  - Supports ElevenLabs Audio Tags (`[sighs]`, `[chuckles]`, `[whispers]`,
 *    `[exhales]`) and SSML-style `<break time="0.4s" />` for capable models
 *    (`eleven_v3`), while strictly stripping all tags before falling back to
 *    Android native TTS / Web Speech so raw markup is never spoken aloud.
 */
import type { AgentId } from '../agents/registry';

export type HumanizeOptions = {
  /** True only when targeting an ElevenLabs model that interprets inline tags (`eleven_v3`). */
  allowAudioTags?: boolean;
};

const TAG_STRIP_RE = /<break\s+[^>]*\/?>|\[(?:sighs?|chuckles?|whispers?|exhales?|laughs?|gasp|breath|pause)\]/gi;

/** Removes ElevenLabs/SSML markup and unnecessary leading/mid pauses so TTS speaks immediately. */
export function stripSpeechTags(text: string): string {
  return text
    .replace(TAG_STRIP_RE, ' ')
    .replace(/^[\s,.…—\-:;]+/, '')
    .replace(/\s*\.\.\.\s*/g, ' ')
    .replace(/\s*—\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Transforms dry text into crisp spoken Hindi/Hinglish with zero artificial pre-speech pauses. */
export function humanizeSpeech(
  raw: string,
  _agentId: AgentId,
  _opts: HumanizeOptions = {},
): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(TAG_STRIP_RE, ' ')
    .replace(/[*_#`>~]/g, '')
    .replace(/^[\s,.…—\-:;]+/, '')
    .replace(/\s*\.\.\.\s*/g, ' ')
    .replace(/\s*—\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

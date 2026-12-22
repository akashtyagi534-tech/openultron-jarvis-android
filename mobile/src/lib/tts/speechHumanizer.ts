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

/** Removes ElevenLabs/SSML markup cleanly so Android native TTS never reads tags aloud. */
export function stripSpeechTags(text: string): string {
  return text
    .replace(TAG_STRIP_RE, ' ')
    .replace(/\s*\.\.\.\s*/g, ', ')
    .replace(/\s*—\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Transforms dry text into naturally paced spoken Hindi/Hinglish for ElevenLabs. */
export function humanizeSpeech(
  raw: string,
  agentId: AgentId,
  opts: HumanizeOptions = {},
): string {
  let out = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_#`>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!out) return '';

  // Gentle natural pauses before Hinglish discourse pivots so speech breathes naturally.
  out = out
    .replace(/\s+(lekin|magar|par|aur haan|waise|sunno|suno|dekho|matlab|actually|toh)\s+/gi, ' ... $1 ')
    .replace(/:\s+/g, ' — ');

  if (agentId === 'dilruba') {
    if (opts.allowAudioTags) {
      if (/thak|tired|miss|pyaar|pyar|dil|shaam/i.test(out)) {
        out = `[sighs] ${out}`;
      } else if (/haha|cute|sweet|gaana|muskaan/i.test(out)) {
        out = `[chuckles] ${out}`;
      }
      out = out.replace(/\. (?=[A-Za-z\u0900-\u097f])/g, '. <break time="0.35s" /> ');
    } else {
      out = out.replace(/\. (?=[A-Za-z\u0900-\u097f])/g, '... ');
    }
  } else if (agentId === 'ultron') {
    if (opts.allowAudioTags) {
      out = out.replace(/\. (?=[A-Za-z\u0900-\u097f])/g, '. <break time="0.45s" /> ');
    } else {
      out = out.replace(/\. (?=[A-Za-z\u0900-\u097f])/g, ' — ');
    }
  } else if (agentId === 'jarvis' && opts.allowAudioTags) {
    out = out.replace(/\. (?=[A-Za-z\u0900-\u097f])/g, '. <break time="0.3s" /> ');
  }

  return out.replace(/\s+/g, ' ').trim();
}

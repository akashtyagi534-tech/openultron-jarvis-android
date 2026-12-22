import { describe, expect, it } from 'vitest';
import { humanizeSpeech, stripSpeechTags } from './speechHumanizer';

describe('speechHumanizer — natural breathing, pauses & safe native stripping', () => {
  it('adds gentle pauses and audio tags for ElevenLabs v3 models', () => {
    const line = humanizeSpeech('Aaj bahut tired lag rahe ho. Ek romantic gaana sunao.', 'dilruba', {
      allowAudioTags: true,
    });
    expect(line).toContain('[sighs]');
    expect(line).toContain('<break time="0.35s" />');
  });

  it('adds Hinglish transition pauses without markdown noise', () => {
    const out = humanizeSpeech('**Check** complete lekin send nahi kiya.', 'jarvis', {
      allowAudioTags: false,
    });
    expect(out).not.toContain('**');
    expect(out).toContain('... lekin');
  });

  it('strictly strips all SSML/audio tags before Android native TTS fallback', () => {
    const tagged = '[sighs] Haan ji Boss... <break time="0.35s" /> [chuckles] Main ready hoon.';
    const safe = stripSpeechTags(tagged);
    expect(safe).not.toContain('[sighs]');
    expect(safe).not.toContain('[chuckles]');
    expect(safe).not.toContain('<break');
    expect(safe).toContain('Haan ji Boss');
  });
});

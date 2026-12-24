import { describe, expect, it } from 'vitest';
import { humanizeSpeech, stripSpeechTags } from './speechHumanizer';

describe('speechHumanizer — smooth flow & safe native stripping', () => {
  it('keeps replies smooth without artificial <break> tags or choppy ellipses', () => {
    const line = humanizeSpeech('Aaj bahut tired lag rahe ho. Ek romantic gaana sunao.', 'dilruba', {
      allowAudioTags: true,
    });
    expect(line).not.toContain('<break');
    expect(line).not.toContain('[sighs]');
    expect(line).not.toContain('...');
    expect(line).toBe('Aaj bahut tired lag rahe ho. Ek romantic gaana sunao.');
  });

  it('strips markdown formatting cleanly without inserting pause markers', () => {
    const out = humanizeSpeech('**Check** complete lekin send nahi kiya.', 'jarvis', {
      allowAudioTags: false,
    });
    expect(out).not.toContain('**');
    expect(out).toBe('Check complete lekin send nahi kiya.');
  });

  it('strictly strips all SSML/audio tags before Android native TTS fallback', () => {
    const tagged = '[sighs] Haan ji... <break time="0.35s" /> [chuckles] Main ready hoon.';
    const safe = stripSpeechTags(tagged);
    expect(safe).not.toContain('[sighs]');
    expect(safe).not.toContain('[chuckles]');
    expect(safe).not.toContain('<break');
    expect(safe).toContain('Main ready hoon.');
  });
});

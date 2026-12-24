import { describe, expect, it } from 'vitest';
import { assistantIdentityPrompt, extractStructuredAction, stripLeadingForcedOpener, stripVendorSelfIntro, userAskedBackendApi } from './identity';
import { sanitizeAssistantName } from './voice/fuzzy';

describe('identity — strict prompt & safe vendor filter', () => {
  it('injects the configured assistant name without forcing "Bolo Boss" openers', () => {
    const p = assistantIdentityPrompt('Jarvis');
    expect(p).toContain('You are Jarvis');
    expect(p).toContain('Do NOT start every reply with "Bolo Boss"');
    expect(p).toContain('NOT Nemotron');
    expect(p).toContain('structured tool action JSON');
    expect(p).toContain('{"action":"check_update"}');
    expect(p).toContain('repo_registry.json');
    expect(p).toContain('Never claim you lack a GitHub/update tool');
    expect(p).toContain('never sarcastic, rude, or dismissive');
    expect(stripLeadingForcedOpener('Bolo Boss, aaj ka plan ready hai.')).toBe('Aaj ka plan ready hai.');
    expect(stripLeadingForcedOpener('Haan ji Boss, main sun rahi hoon.')).toBe('Main sun rahi hoon.');
    expect(sanitizeAssistantName('Dilrubaln')).toBe('Dilruba');
  });

  it('never alters ordinary contact names like Neelam', () => {
    expect(stripVendorSelfIntro('Neelam ko WhatsApp message bhej diya.', 'Jarvis')).toBe(
      'Neelam ko WhatsApp message bhej diya.',
    );
    expect(stripVendorSelfIntro('Neelam ne kal milne ko kaha hai.', 'Jarvis')).toBe(
      'Neelam ne kal milne ko kaha hai.',
    );
  });

  it('strips Devanagari & English Nemotron / NVIDIA self-intro sentences cleanly', () => {
    const dirtyHi = 'मेरा नाम नेमोट्रॉन है, मैं एनवीआईडीआईए के शोधकर्ताओं द्वारा प्रशिक्षित एक बड़ा भाषा मॉडल हूँ। Aaj mausam badhiya hai.';
    expect(stripVendorSelfIntro(dirtyHi, 'Jarvis')).toBe('Aaj mausam badhiya hai.');

    const allVendor = 'I am Nemotron, trained by NVIDIA researchers.';
    expect(stripVendorSelfIntro(allVendor, 'Jarvis')).toContain('Main Jarvis hoon');
  });

  it('preserves backend details only when explicitly asked', () => {
    expect(userAskedBackendApi('kaun sa model chal raha hai?')).toBe(true);
    expect(userAskedBackendApi('Instagram kholo')).toBe(false);
    expect(stripVendorSelfIntro('Running nvidia/nemotron backend.', 'Jarvis', true)).toBe('Running nvidia/nemotron backend.');
  });

  it('extracts structured tool actions from raw or fenced JSON', () => {
    expect(extractStructuredAction('```json\n{"action":"open_app","app":"instagram"}\n```')).toEqual({
      action: 'open_app',
      app: 'instagram',
    });
    expect(
      extractStructuredAction('{"action":"message","app":"instagram","to":"Akash Tyagi","message":"Hello"}'),
    ).toEqual({
      action: 'message',
      app: 'instagram',
      to: 'Akash Tyagi',
      message: 'Hello',
    });
    expect(
      extractStructuredAction('{"action":"sendmessage","contact":"Amit","message":"Hi"}'),
    ).toEqual({
      action: 'message',
      app: 'whatsapp',
      to: 'Amit',
      message: 'Hi',
    });
    expect(
      stripVendorSelfIntro('{"action":"sendmessage","contact":"Amit","message":"Hi"}', 'Jarvis'),
    ).toBe('');
    expect(
      stripVendorSelfIntro('Theek hai Boss! {"action":"sendmessage","contact":"Amit","message":"Hi"}', 'Jarvis'),
    ).toBe('Theek hai Boss!');
    expect(extractStructuredAction('{"action":"check_update"}')).toEqual({ action: 'check_update' });
    expect(extractStructuredAction('{"action":"github_release"}')).toEqual({ action: 'check_update' });
    expect(extractStructuredAction('{"action":"repo_registry","query":"voice"}')).toEqual({
      action: 'repo_registry',
      query: 'voice',
    });
    expect(extractStructuredAction('Normal Hindi reply')).toBeNull();
  });
});

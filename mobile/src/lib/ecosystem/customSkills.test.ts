import { describe, expect, it } from 'vitest';
import { renderTemplate, validateCustomSkill } from './customSkills';

describe('customSkills', () => {
  it('blocks eval, javascript URLs, and hardcoded secrets', () => {
    expect(validateCustomSkill({ name: 'Bad', actionKind: 'speak_prompt', target: '', payloadTemplate: 'eval(x)' }).ok).toBe(false);
    expect(validateCustomSkill({ name: 'Bad2', actionKind: 'open_url', target: 'javascript:alert(1)', payloadTemplate: '' }).ok).toBe(false);
    expect(validateCustomSkill({ name: 'Bad3', actionKind: 'webhook_post', target: 'https://a.com', payloadTemplate: 'api_key=abcdef123456' }).ok).toBe(false);
    expect(validateCustomSkill({ name: 'Good', actionKind: 'webhook_post', target: 'https://example.com/hook', payloadTemplate: '{"q":"{{input}}"}' }).ok).toBe(true);
  });

  it('substitutes {{input}} safely in templates', () => {
    expect(renderTemplate('Search {{input}} now', 'rain')).toBe('Search rain now');
  });
});

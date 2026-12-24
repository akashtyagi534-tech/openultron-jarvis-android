import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSONA_PROMPTS, getPersonaPrompt } from './personaConfig';
import { AGENT_IDS, buildAgentSystemPrompt, getAgent, loadAgents, normalizeAgentId } from './registry';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Memory -> Hacker migration & Master Persona prompts', () => {
  it('defines 9 distinct agents with Hacker replacing Memory and aliasing legacy IDs', () => {
    expect(AGENT_IDS).toEqual(['jarvis', 'ultron', 'spidey', 'thunder', 'vision', 'hacker', 'biz', 'sentinel', 'dilruba']);
    expect(normalizeAgentId('memory')).toBe('hacker');
    expect(normalizeAgentId('hacker')).toBe('hacker');
    expect(normalizeAgentId('neon')).toBe('hacker');

    const hacker = getAgent('memory');
    expect(hacker.id).toBe('hacker');
    expect(hacker.name).toBe('Hacker');
    expect(hacker.shortName).toBe('HACKER');
    expect(hacker.role).toBe('Cybersecurity Researcher, Defensive Auditor & Knowledge Keeper');
    expect(hacker.aliases).toContain('hacker');
  });

  it('migrates legacy jarvis.agents.config toggles without keeping stale Memory name', () => {
    localStorage.setItem(
      'jarvis.agents.config',
      JSON.stringify({
        memory: { name: 'Memory', enabled: false, systemPrompt: 'old prompt' },
        biz: { name: 'BizPro', enabled: true },
      }),
    );
    const list = loadAgents();
    const hacker = list.find((a) => a.id === 'hacker')!;
    const biz = list.find((a) => a.id === 'biz')!;
    expect(hacker.name).toBe('Hacker');
    expect(hacker.enabled).toBe(false);
    expect(hacker.defaultPrompt).toBe(PERSONA_PROMPTS.hacker);
    expect(biz.name).toBe('BizPro');
  });

  it('wires exact Master Persona System Prompts for all 9 agents', () => {
    for (const id of AGENT_IDS) {
      const prompt = getPersonaPrompt(id);
      expect(prompt).toContain(`NAME: ${getAgent(id).name}`);
      expect(prompt).toContain('ROLE:');
      expect(prompt).toContain('VOICE_STYLE:');
      expect(prompt).toContain('CORE_POWERS:');
      expect(prompt).toContain('BEHAVIOR_RULES:');
      expect(buildAgentSystemPrompt(id)).toContain(prompt);
    }
    expect(PERSONA_PROMPTS.jarvis).toContain('Hacker, Biz, Sentinel, and Dilruba');
    expect(PERSONA_PROMPTS.hacker).toContain('formerly Memory');
    expect(PERSONA_PROMPTS.dilruba).toContain('NEVER sarcastic, rude, dismissive');
    expect(PERSONA_PROMPTS.dilruba).toContain('Always try the available app tool/intent first');
    expect(buildAgentSystemPrompt('dilruba')).toContain('{"action":"check_update"}');
  });
});

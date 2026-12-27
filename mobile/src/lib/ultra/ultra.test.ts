import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CORE_VOICE_COMMANDS,
  SPECIALIZED_AGENTS,
  ULTRA_MODULES,
  actionEngine,
  brainEngine,
  executeGoalPlan,
  isMultiStepGoal,
  isUltraModuleEnabled,
  planGoalSteps,
  setUltraModuleEnabled,
  voiceEngine,
} from './index';
import { getPersonaPrompt } from '../agents/personaConfig';
import { AutonomousTaskCard } from '../../components/AutonomousTaskCard';
import { parseCommand } from '../voice/commands';
import { UltraFeatureHub } from '../../components/UltraFeatureHub';

const store = new Map<string, string>();
const fakeStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
};

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', fakeStorage);
});

describe('JARVIS ULTRA — 3 Engines, 6 Specialized Agents, 21 Modules & 20 Core Commands', () => {
  it('registers all 21 unique modules, 6 specialized agents, and all 3 core engines', () => {
    expect(ULTRA_MODULES).toHaveLength(21);
    expect(ULTRA_MODULES.map((m) => m.id)).toEqual(Array.from({ length: 21 }, (_, i) => i + 1));
    expect(SPECIALIZED_AGENTS).toHaveLength(6);
    expect(voiceEngine.id).toBe('voice');
    expect(brainEngine.id).toBe('brain');
    expect(actionEngine.id).toBe('action');

    expect(isUltraModuleEnabled('smart-home')).toBe(true);
    setUltraModuleEnabled('smart-home', false);
    expect(isUltraModuleEnabled('smart-home')).toBe(false);
  });

  it('routes every single one of the 20 Module 21 core voice commands out-of-the-box', () => {
    expect(CORE_VOICE_COMMANDS).toHaveLength(20);
    for (const spec of CORE_VOICE_COMMANDS) {
      const parsed = parseCommand(spec.phrase);
      expect(parsed.kind, `"${spec.phrase}"`).toBe(spec.expectedKind);
    }

    // Spot-check clean argument extraction.
    expect(parseCommand('Search on Google weather Delhi')).toEqual({ kind: 'search', query: 'weather Delhi' });
    expect(parseCommand('Remember this: office gate code 1234')).toEqual({
      kind: 'remember',
      body: 'office gate code 1234',
    });
    expect(parseCommand('Remember: buy milk')).toEqual({
      kind: 'remember',
      body: 'buy milk',
    });
    expect(parseCommand('Create my resume').kind).toBe('createResume');
    expect(parseCommand('Start online mode')).toEqual({ kind: 'setBrainMode', mode: 'cloud' });
  });

  it('switches online/offline brain mode and generates real reports/posters/resumes', async () => {
    expect(brainEngine.setMode('privacy')).toBe('privacy');
    expect(brainEngine.getStatus().online).toBe(false);
    expect(brainEngine.setMode('cloud')).toBe('cloud');
    expect(brainEngine.getStatus().online).toBe(true);

    const poster = await actionEngine.generateHiringPosterDraft('Guard Supervisor');
    expect(poster.svg).toContain('WE ARE HIRING');
    expect(poster.svg).toContain('Guard Supervisor');
    expect(poster.text).toContain('Guard Supervisor');

    const resume = await actionEngine.generateResumeDraft('Akash', 'Android Architect');
    expect(resume.fileName).toMatch(/^resume-draft-\d{4}-\d{2}-\d{2}\.txt$/);

    const report = await actionEngine.generateDailyReport();
    expect(report.summary).toContain('JARVIS ULTRA Daily Report');
  });

  it('renders the unified JARVIS ULTRA Feature & Permission Hub with all 21 modules', () => {
    const html = renderToStaticMarkup(createElement(UltraFeatureHub));
    expect(html).toContain('JARVIS ULTRA — OS Hub');
    expect(html).toContain('6 Specialized Agents');
    expect(html).toContain('Permissions (11)');
    expect(html).toContain('Voice Engine');
    expect(html).toContain('Action Engine');
    expect(html).toContain('21. Built-in Core Voice Command Registry (20 Commands)');
    expect(html).not.toMatch(/virtual\s+world/i);
  });

  it('plans & executes multi-step Hindi/Hinglish/English goals and upgrades pro operator prompts', async () => {
    expect(isMultiStepGoal('Sabhi devices ka screenshot lo aur report banao')).toBe(true);
    expect(isMultiStepGoal('Mera daily task plan karke schedule karo')).toBe(true);
    expect(isMultiStepGoal('Open WhatsApp and check memory')).toBe(true);
    expect(isMultiStepGoal('hello')).toBe(false);

    const fleetSteps = planGoalSteps('Sabhi devices ka screenshot lo aur report banao');
    expect(fleetSteps.map((s) => s.kind)).toEqual(['fleet_batch', 'fleet_report', 'memory_save']);

    const dailySteps = planGoalSteps('Mera daily task plan karke schedule karo');
    expect(dailySteps.map((s) => s.kind)).toEqual(['daily_report', 'schedule_plan', 'memory_save']);

    // Run end-to-end with deterministic step executor (including a resilient step failure).
    const res = await executeGoalPlan('Open WhatsApp and check memory', {
      runStep: async (step) => {
        if (step.index === 1) return { ok: true, text: 'Opened WhatsApp.' };
        return { ok: false, text: 'No matching memory.' };
      },
    });
    expect(res.ok).toBe(false);
    expect(res.state.phase).toBe('done');
    expect(res.state.summaryCounts).toEqual({ done: 1, failed: 1, skipped: 0 });
    expect(res.report).toContain('Task Report — 1/2 done, 1 failed');
    expect(res.report).toContain('[DONE]');
    expect(res.report).toContain('[FAILED]');

    // Verify daily plan & schedule action writes routine + offline note cleanly.
    const fullDaily = await executeGoalPlan('Mera daily task plan karke schedule karo');
    expect(fullDaily.ok).toBe(true);
    expect(fullDaily.state.steps.every((s) => s.status === 'done')).toBe(true);
    expect(fullDaily.report).toContain('Task Report — 3/3 done');

    // AutonomousTaskCard SSR rendering.
    const cardHtml = renderToStaticMarkup(createElement(AutonomousTaskCard, { initialState: fullDaily.state }));
    expect(cardHtml).toContain('Task Report');
    expect(cardHtml).toContain('3 done');

    // Action-first operator prompts for Jarvis, Hacker, Biz.
    expect(getPersonaPrompt('jarvis')).toMatch(/Action-First/i);
    expect(getPersonaPrompt('hacker')).toMatch(/Action-First/i);
    expect(getPersonaPrompt('biz')).toMatch(/Action-First/i);
  });
});

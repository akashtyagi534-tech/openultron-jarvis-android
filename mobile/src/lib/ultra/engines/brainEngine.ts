/**
 * ENGINE 2 — AI BRAIN
 * Clean facade unifying online/offline model switching, long-term memory,
 * multi-agent orchestration, the 6 specialized agents, and self-checking.
 */
import { loadExtendedPrefs, saveExtendedPrefs, type BrainMode } from '../../jarvis-prefs';
import { remember, recall } from '../../memory/brain';
import { SPECIALIZED_AGENTS, type SpecializedAgentDef } from '../modules';

export type BrainEngineSnapshot = {
  mode: BrainMode;
  online: boolean;
  localModel: string;
  preferOpenRouter: boolean;
  openRouterModel: string;
  specializedAgentCount: number;
};

export const brainEngine = {
  id: 'brain' as const,
  name: 'AI Brain Engine',
  getStatus(): BrainEngineSnapshot {
    const p = loadExtendedPrefs();
    return {
      mode: p.brainMode,
      online: p.brainMode === 'cloud',
      localModel: p.localModel,
      preferOpenRouter: p.preferOpenRouter,
      openRouterModel: p.openRouterModel || 'openrouter/free',
      specializedAgentCount: SPECIALIZED_AGENTS.length,
    };
  },
  setMode(mode: BrainMode): BrainMode {
    const saved = saveExtendedPrefs({ brainMode: mode });
    return saved.brainMode;
  },
  toggleMode(): BrainMode {
    const cur = loadExtendedPrefs().brainMode;
    return this.setMode(cur === 'privacy' ? 'cloud' : 'privacy');
  },
  getSpecializedAgents(): SpecializedAgentDef[] {
    return SPECIALIZED_AGENTS;
  },
  rememberFact(body: string): ReturnType<typeof remember> {
    return remember({ kind: 'rule', title: body.trim().slice(0, 90), body: body.trim() });
  },
  recallFacts(query: string): ReturnType<typeof recall> {
    return recall(query);
  },
};

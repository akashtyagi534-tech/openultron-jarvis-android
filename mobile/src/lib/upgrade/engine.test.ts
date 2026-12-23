import { beforeEach, describe, expect, it } from 'vitest';
import {
  createConfigSnapshot,
  isVersionBehind,
  proposalToMarkdown,
  restoreConfigSnapshot,
  validateProposalSafety,
  type UpgradeProposal,
} from './engine';

const memStorage = (() => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
})();
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true });

describe('self-upgrade engine', () => {
  beforeEach(() => memStorage.clear());

  it('compares semver correctly for outdated detection', () => {
    expect(isVersionBehind('^1.2.3', '1.2.4')).toBe(true);
    expect(isVersionBehind('~2.1.0', '3.0.0')).toBe(true);
    expect(isVersionBehind('2.0.0', '1.9.9')).toBe(false);
    expect(isVersionBehind('1.2.3', '1.2.3')).toBe(false);
  });

  it('blocks unsafe proposals that weaken Sentinel or escalate permissions', () => {
    expect(validateProposalSafety({ what: 'disable sentinel gate', permissionsNeeded: '', newSnippet: '' }).safe).toBe(false);
    expect(validateProposalSafety({ what: 'add helper', permissionsNeeded: 'MANAGE_EXTERNAL_STORAGE', newSnippet: '' }).safe).toBe(false);
    expect(validateProposalSafety({ what: 'add unit test', permissionsNeeded: 'None', newSnippet: 'expect(1).toBe(1)' }).safe).toBe(true);
  });

  it('snapshots only safe non-secret configs and restores cleanly', () => {
    localStorage.setItem('ultron.jarvis.settings', '{"assistantName":"Jarvis"}');
    localStorage.setItem('secret.apiKey', 'SHOULD_NOT_BE_INCLUDED');
    const snap = createConfigSnapshot('Pre-test');
    expect(snap.entries['secret.apiKey']).toBeUndefined();
    expect(snap.entries['ultron.jarvis.settings']).toBe('{"assistantName":"Jarvis"}');

    localStorage.setItem('ultron.jarvis.settings', '{"assistantName":"Changed"}');
    expect(restoreConfigSnapshot(snap.id)).toBe(1);
    expect(localStorage.getItem('ultron.jarvis.settings')).toBe('{"assistantName":"Jarvis"}');
  });

  it('formats structured upgrade proposal markdown with diff block', () => {
    const p: UpgradeProposal = {
      id: 'prop-1',
      title: 'Faster OCR cache',
      what: 'Cache OCR text',
      why: 'Avoid repeated passes',
      benefits: 'Lower latency',
      risks: 'Low memory',
      dependencies: 'None',
      permissionsNeeded: 'None',
      effort: 'low',
      backupNote: 'Tag v1.2.34',
      testPlan: 'vitest run',
      oldSnippet: 'runOcr()',
      newSnippet: 'cachedOcr()',
      status: 'draft',
      created: Date.now(),
    };
    const md = proposalToMarkdown(p);
    expect(md).toContain('# Upgrade Proposal: Faster OCR cache');
    expect(md).toContain('- runOcr()');
    expect(md).toContain('+ cachedOcr()');
  });
});

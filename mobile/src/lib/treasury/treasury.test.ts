import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AGENT_IDS } from '../agents/registry';
import { getPersonaPrompt } from '../agents/personaConfig';
import { runBossAccountabilityMeeting } from '../agents/warRoom';
import {
  buildBossMeetingUpdates,
  calculateRentStatus,
  computeTreasuryTotals,
  createEmptyTreasurySummary,
  liveAgentFetchUrl,
  liveAgentWebSearch,
  recordVerifiedTreasuryEntry,
  verifyClaimHasProof,
  type TreasurySummary,
} from './treasuryClient';
import { TreasuryDashboardTab } from '../../components/TreasuryDashboardTab';
import { WarRoomMeetView } from '../../components/WarRoomMeetView';

describe('Autonomous 9-Agent Rent, Live Internet & Proof-Verified Treasury', () => {
  it('upgrades all 9 agent system prompts with the Rent-First & Zero-Lying directive', () => {
    for (const id of AGENT_IDS) {
      const prompt = getPersonaPrompt(id);
      expect(prompt, id).toContain('RENT-FIRST & ZERO-LYING RULE');
      expect(prompt, id).toContain('0 tasks / ₹0 earned');
      expect(prompt, id).toContain('proofId');
    }
  });

  it('calculates rent status (Paid / Warning / Overdue) and net monthly profit accurately', () => {
    expect(calculateRentStatus(250, 222.22, 25)).toBe('Paid');
    expect(calculateRentStatus(50, 222.22, 10)).toBe('Warning');
    expect(calculateRentStatus(0, 222.22, 20)).toBe('Warning');
    expect(calculateRentStatus(100, 222.22, 21)).toBe('Overdue');

    const totals = computeTreasuryTotals(
      [
        { earnedInr: 1200, tasksCompleted: 3, liveInternetTasks: 2, leadsFound: 2, deliverables: [{ id: '1', proofId: 'prf-1', kind: 'lead', title: 'L1', content: '', sourceUrl: 'https://example.com', earnedInr: 1200, createdAt: 1 }] },
        { earnedInr: 1100, tasksCompleted: 2, liveInternetTasks: 1, leadsFound: 0, deliverables: [] },
      ],
      2000,
    );
    expect(totals.totalEarnedInr).toBe(2300);
    expect(totals.netProfitInr).toBe(300);
    expect(totals.rentCoveragePct).toBe(100);
    expect(totals.totalTasks).toBe(5);
    expect(totals.totalLeads).toBe(2);
    expect(totals.totalDeliverables).toBe(1);
  });

  it('enforces Zero-Lying / Proof-Only validation and rejects unbacked tasks or revenue', async () => {
    expect(verifyClaimHasProof({ kind: 'task' }).ok).toBe(false);
    expect(verifyClaimHasProof({ kind: 'lead', sourceUrl: 'http://127.0.0.1/secret' }).ok).toBe(false);
    expect(verifyClaimHasProof({ kind: 'revenue', sourceUrl: 'https://example.com/inv', earnedInr: 500 }).ok).toBe(false);
    expect(verifyClaimHasProof({ kind: 'revenue', proofId: 'INV-101', earnedInr: 500 }).ok).toBe(true);
    expect(verifyClaimHasProof({ kind: 'lead', sourceUrl: 'https://example.com/lead' }).ok).toBe(true);

    const mockFetch = vi.fn();
    await expect(
      recordVerifiedTreasuryEntry(
        { agentId: 'biz', kind: 'revenue', title: 'Fake Revenue', earnedInr: 999 },
        'https://relay.test',
        mockFetch as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/Anti-lying/i);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('routes live web search/fetch via Railway and falls back cleanly to phone fetch while blocking SSRF', async () => {
    const railwayFetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        results: [{ title: 'Result 1', url: 'https://example.com/1', snippet: 'Snippet' }],
        proofId: 'prf-search-1',
      }),
    });
    const res = await liveAgentWebSearch('India AI', 'biz', 'https://relay.test', railwayFetch as unknown as typeof fetch);
    expect(res.source).toBe('railway');
    expect(res.proofId).toBe('prf-search-1');
    expect(res.results).toHaveLength(1);

    // Offline Railway falls back to Wikipedia public API.
    const fallbackFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ['India', ['India Tech'], ['Desc'], ['https://en.wikipedia.org/wiki/India_Tech']],
      });
    const fb = await liveAgentWebSearch('India Tech', 'spidey', 'https://relay.test', fallbackFetch as unknown as typeof fetch);
    expect(fb.source).toBe('phone_fallback');
    expect(fb.results[0].url).toBe('https://en.wikipedia.org/wiki/India_Tech');

    // SSRF guard rejects private URLs before any fetch runs.
    const ssrfFetch = vi.fn();
    await expect(
      liveAgentFetchUrl('http://192.168.0.1/admin', 'hacker', 'https://relay.test', ssrfFetch as unknown as typeof fetch),
    ).rejects.toThrow();
    expect(ssrfFetch).not.toHaveBeenCalled();
  });

  it('runs proof-verified Boss Accountability Meeting with local TTS speaker hooks and honest 0-task reporting', async () => {
    const empty = createEmptyTreasurySummary('Backend offline');
    const zeroUpdates = buildBossMeetingUpdates(empty, 'Aaj kya kaam kiya?');
    expect(zeroUpdates).toHaveLength(9);
    expect(zeroUpdates.every((u) => u.reportText.includes('0 tasks / ₹0 earned'))).toBe(true);
    expect(zeroUpdates[0].reportText).toContain('Backend offline');

    const populated: TreasurySummary = {
      ...empty,
      ok: true,
      monthlyRentInr: 2000,
      totalEarnedInr: 500,
      netProfitInr: -1500,
      rentCoveragePct: 25,
      totalTasks: 1,
      totalLeads: 1,
      totalDeliverables: 1,
      proofLogsCount: 2,
      agents: empty.agents.map((a) =>
        a.agentId === 'biz'
          ? {
              ...a,
              tasksCompleted: 1,
              liveInternetTasks: 1,
              leadsFound: 1,
              earnedInr: 500,
              rentStatus: 'Paid',
              deliverables: [
                {
                  id: 'dlv-1',
                  proofId: 'prf-biz-99',
                  kind: 'lead',
                  title: 'Delhi Guard Lead Pack',
                  content: 'Verified lead',
                  sourceUrl: 'https://example.com/guards',
                  earnedInr: 500,
                  createdAt: Date.now(),
                },
              ],
            }
          : a,
      ),
    };

    const spokenCalls: Array<{ id: string; text: string }> = [];
    const met = await runBossAccountabilityMeeting('Status?', {
      summaryOverride: populated,
      speakFn: async (text, agentId) => {
        spokenCalls.push({ id: agentId, text });
      },
    });
    expect(met.reports).toHaveLength(9);
    expect(spokenCalls).toHaveLength(9);
    const biz = met.reports.find((r) => r.agentId === 'biz')!;
    expect(biz.proofId).toBe('prf-biz-99');
    expect(biz.reportText).toContain('Delhi Guard Lead Pack');
    const ul = met.reports.find((r) => r.agentId === 'ultron')!;
    expect(ul.reportText).toContain('0 tasks / ₹0 earned');

    const dashHtml = renderToStaticMarkup(
      createElement(TreasuryDashboardTab, {
        initialSummary: populated,
        initialConnectors: [
          {
            id: 'conn-1',
            name: 'Webhook Hub',
            baseUrl: 'https://example.com/hook',
            kind: 'webhook',
            description: '',
            requestedBy: 'biz',
            authHeaderName: '',
            hasSecret: false,
            status: 'configured',
            createdAt: Date.now(),
          },
        ],
      }),
    );
    expect(dashHtml).toContain('Treasury &amp; Rent Dashboard');
    expect(dashHtml).toContain('₹2000');
    expect(dashHtml).toContain('Delhi Guard Lead Pack');
    expect(dashHtml).toContain('Webhook Hub');
    expect(dashHtml).toContain('External Server &amp; API Connector');

    const meetHtml = renderToStaticMarkup(createElement(WarRoomMeetView));
    expect(meetHtml).toContain('Start Boss Meeting');
    expect(meetHtml).toContain('Verified Boss Meeting Log');
  });
});

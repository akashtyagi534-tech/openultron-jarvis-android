/**
 * Client for the Railway Autonomous 9-Agent Rent, Revenue, Live Internet &
 * Proof-Verified Treasury backend (`/treasury/*` and `/net/*`).
 *
 * Security & honesty invariants:
 *  - Every claimed task, lead, deliverable, or INR revenue MUST carry a real
 *    timestamped `proofId` or verified public `sourceUrl`.
 *  - Client-side fallback web fetch blocks localhost/private/credentialed URLs
 *    via `validatePublicUrl`.
 *  - Agents never fabricate revenue or clients: if unverified, reports clearly
 *    state `0 tasks / ₹0 earned` plus the exact blocker.
 */
import { AGENT_IDS, type AgentId } from '../agents/registry';
import { DEFAULT_VELVET_BACKEND_URL } from '../voice/velvetVoice';
import { validatePublicUrl } from '../world/skillLearner';

export type RentStatus = 'Paid' | 'Warning' | 'Overdue';

export type TreasuryDeliverable = {
  id: string;
  proofId: string;
  kind: string;
  title: string;
  content: string;
  sourceUrl: string;
  earnedInr: number;
  createdAt: number;
};

export type AgentTreasuryRow = {
  agentId: AgentId;
  role: string;
  rentShareInr: number;
  tasksCompleted: number;
  liveInternetTasks: number;
  leadsFound: number;
  earnedInr: number;
  rentStatus: RentStatus;
  lastRunAt: number;
  lastBlocker: string;
  deliverables: TreasuryDeliverable[];
};

export type TreasurySummary = {
  ok: boolean;
  month: string;
  dayOfMonthIst: number;
  monthlyRentInr: number;
  totalEarnedInr: number;
  netProfitInr: number;
  rentCoveragePct: number;
  totalTasks: number;
  totalLiveInternetTasks: number;
  totalLeads: number;
  totalDeliverables: number;
  proofLogsCount: number;
  lastAutoRunDate: string;
  agents: AgentTreasuryRow[];
};

export type ExternalConnector = {
  id: string;
  name: string;
  baseUrl: string;
  kind: 'api' | 'webhook' | 'server';
  description: string;
  requestedBy: string;
  authHeaderName: string;
  hasSecret: boolean;
  status: string;
  createdAt: number;
};

export type LiveSearchResult = { title: string; url: string; snippet: string };

export type BossMeetingAgentReport = {
  agentId: AgentId;
  role: string;
  tasksCompleted: number;
  liveInternetTasks: number;
  leadsFound: number;
  earnedInr: number;
  rentShareInr: number;
  rentStatus: RentStatus;
  proofId: string | null;
  sourceUrl: string;
  deliverableTitle: string;
  reportText: string;
};

const base = (url = DEFAULT_VELVET_BACKEND_URL) => url.trim().replace(/\/+$/, '');

export function calculateRentStatus(
  earnedInr: number,
  rentShareInr: number,
  dayOfMonthIst: number,
): RentStatus {
  if (rentShareInr <= 0 || earnedInr >= rentShareInr) return 'Paid';
  if (dayOfMonthIst <= 20) return 'Warning';
  return 'Overdue';
}

export function computeTreasuryTotals(rows: Pick<AgentTreasuryRow, 'earnedInr' | 'tasksCompleted' | 'liveInternetTasks' | 'leadsFound' | 'deliverables'>[], monthlyRentInr: number) {
  const totalEarnedInr = Number(rows.reduce((sum, r) => sum + (Number(r.earnedInr) || 0), 0).toFixed(2));
  const netProfitInr = Number((totalEarnedInr - monthlyRentInr).toFixed(2));
  const rentCoveragePct =
    monthlyRentInr > 0 ? Number(Math.min(100, (totalEarnedInr / monthlyRentInr) * 100).toFixed(1)) : 100;
  return {
    totalEarnedInr,
    netProfitInr,
    rentCoveragePct,
    totalTasks: rows.reduce((s, r) => s + (r.tasksCompleted || 0), 0),
    totalLiveInternetTasks: rows.reduce((s, r) => s + (r.liveInternetTasks || 0), 0),
    totalLeads: rows.reduce((s, r) => s + (r.leadsFound || 0), 0),
    totalDeliverables: rows.reduce((s, r) => s + (r.deliverables?.length || 0), 0),
  };
}

/**
 * Strict client-side Zero-Lying / Proof-Only validator mirroring the backend.
 * Rejects any claimed task, lead, deliverable, or revenue lacking a real proofId
 * or valid public http(s) URL.
 */
export function verifyClaimHasProof(claim: {
  kind: 'task' | 'lead' | 'deliverable' | 'revenue';
  proofId?: string;
  sourceUrl?: string;
  earnedInr?: number;
}): { ok: boolean; reason?: string } {
  const proofId = (claim.proofId || '').trim();
  const sourceUrl = (claim.sourceUrl || '').trim();
  const earned = Number(claim.earnedInr || 0);
  if (sourceUrl) {
    const check = validatePublicUrl(sourceUrl);
    if (!check.ok) return { ok: false, reason: check.reason };
  }
  if (!proofId && !sourceUrl) {
    return {
      ok: false,
      reason: 'Anti-lying policy: proofId or verified public sourceUrl is required.',
    };
  }
  if ((claim.kind === 'revenue' || earned > 0) && !proofId) {
    return {
      ok: false,
      reason: 'Anti-lying policy: revenue claims (₹ > 0) require a real receipt/proofId.',
    };
  }
  return { ok: true };
}

export function createEmptyTreasurySummary(
  blocker = 'Railway Treasury backend not reached yet.',
  monthlyRentInr = 2000,
): TreasurySummary {
  const day = new Date().getDate();
  const share = Number((monthlyRentInr / AGENT_IDS.length).toFixed(2));
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  return {
    ok: false,
    month,
    dayOfMonthIst: day,
    monthlyRentInr,
    totalEarnedInr: 0,
    netProfitInr: -monthlyRentInr,
    rentCoveragePct: 0,
    totalTasks: 0,
    totalLiveInternetTasks: 0,
    totalLeads: 0,
    totalDeliverables: 0,
    proofLogsCount: 0,
    lastAutoRunDate: '',
    agents: AGENT_IDS.map((id) => ({
      agentId: id,
      role: id.toUpperCase(),
      rentShareInr: share,
      tasksCompleted: 0,
      liveInternetTasks: 0,
      leadsFound: 0,
      earnedInr: 0,
      rentStatus: calculateRentStatus(0, share, day),
      lastRunAt: 0,
      lastBlocker: blocker,
      deliverables: [],
    })),
  };
}

export function buildBossMeetingUpdates(
  summary: TreasurySummary,
  bossQuestion?: string,
): BossMeetingAgentReport[] {
  const qNote = bossQuestion?.trim() ? ` Q: "${bossQuestion.trim().slice(0, 60)}".` : '';
  return summary.agents.map((row) => {
    const latest = row.deliverables.length ? row.deliverables[row.deliverables.length - 1] : null;
    const isZero = row.tasksCompleted === 0 && row.earnedInr === 0;
    const reportText = isZero
      ? `${row.agentId.toUpperCase()}: 0 tasks / ₹0 earned.${qNote} Blocker: ${row.lastBlocker || 'No verified Railway job executed yet.'}`
      : row.agentId === 'jarvis'
        ? `JARVIS Summary: ${summary.totalTasks} verified tasks, ${summary.totalLeads} leads, ₹${summary.totalEarnedInr.toFixed(0)}/₹${summary.monthlyRentInr.toFixed(0)} rent (${summary.rentCoveragePct}%), Net ₹${summary.netProfitInr.toFixed(0)}.${latest ? ` Proof ${latest.proofId}.` : ''}`
        : `${row.agentId.toUpperCase()}: ${row.tasksCompleted} task(s), ${row.leadsFound} lead(s), ₹${row.earnedInr.toFixed(0)}/₹${row.rentShareInr.toFixed(0)} [${row.rentStatus}].${latest ? ` Latest: ${latest.title} (${latest.proofId}).` : ''}`;
    return {
      agentId: row.agentId,
      role: row.role,
      tasksCompleted: row.tasksCompleted,
      liveInternetTasks: row.liveInternetTasks,
      leadsFound: row.leadsFound,
      earnedInr: row.earnedInr,
      rentShareInr: row.rentShareInr,
      rentStatus: row.rentStatus,
      proofId: latest?.proofId ?? null,
      sourceUrl: latest?.sourceUrl ?? '',
      deliverableTitle: latest?.title ?? '',
      reportText,
    };
  });
}

// ------------------------------------------------------------- REST helpers

export async function fetchTreasurySummary(
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<TreasurySummary> {
  const res = await fetchImpl(`${base(backendUrl)}/treasury/summary`, { method: 'GET' });
  if (!res.ok) throw new Error(`Treasury fetch failed (HTTP ${res.status}).`);
  return (await res.json()) as TreasurySummary;
}

export async function updateTreasuryConfig(
  payload: { monthlyRentInr?: number; agentShares?: Partial<Record<AgentId, number>> },
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<TreasurySummary> {
  const res = await fetchImpl(`${base(backendUrl)}/treasury/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Treasury config update failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ''}`);
  }
  return (await res.json()) as TreasurySummary;
}

export async function recordVerifiedTreasuryEntry(
  entry: {
    agentId: AgentId;
    kind: 'task' | 'lead' | 'deliverable' | 'revenue';
    title: string;
    content?: string;
    sourceUrl?: string;
    earnedInr?: number;
    proofId?: string;
    liveInternet?: boolean;
  },
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; proofId: string; summary: TreasurySummary }> {
  const check = verifyClaimHasProof(entry);
  if (!check.ok) throw new Error(check.reason);
  const res = await fetchImpl(`${base(backendUrl)}/treasury/record`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Verified log rejected (HTTP ${res.status})${txt ? `: ${txt.slice(0, 140)}` : ''}`);
  }
  return (await res.json()) as { ok: boolean; proofId: string; summary: TreasurySummary };
}

export async function runDailyTreasuryWorkLoop(
  agentIds?: AgentId[],
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; results: Array<{ agentId: string; ok: boolean; proofId: string | null; title: string }>; summary: TreasurySummary }> {
  const res = await fetchImpl(`${base(backendUrl)}/treasury/daily-run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(agentIds ? { agentIds } : {}),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Daily work loop failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 140)}` : ''}`);
  }
  return (await res.json()) as {
    ok: boolean;
    results: Array<{ agentId: string; ok: boolean; proofId: string | null; title: string }>;
    summary: TreasurySummary;
  };
}

/**
 * Live internet search routed through Railway `/net/search`, with phone-side
 * public fetch fallback to Wikipedia OpenSearch when offline from Railway.
 */
export async function liveAgentWebSearch(
  query: string,
  agentId: AgentId = 'jarvis',
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<{ source: 'railway' | 'phone_fallback'; results: LiveSearchResult[]; proofId?: string }> {
  try {
    const res = await fetchImpl(`${base(backendUrl)}/net/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, maxResults: 5, agentId }),
    });
    if (res.ok) {
      const json = (await res.json()) as { results?: LiveSearchResult[]; proofId?: string };
      return {
        source: 'railway',
        results: Array.isArray(json.results) ? json.results : [],
        proofId: json.proofId,
      };
    }
  } catch {
    // Fall back to direct public API fetch from phone.
  }
  const wikiUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&format=json&origin=*&limit=5&search=${encodeURIComponent(query.trim())}`;
  const valid = validatePublicUrl(wikiUrl);
  if (!valid.ok) throw new Error(valid.reason);
  const fb = await fetchImpl(wikiUrl, { method: 'GET' });
  if (!fb.ok) throw new Error(`Fallback live search failed (HTTP ${fb.status}).`);
  const arr = (await fb.json()) as unknown[];
  const titles = Array.isArray(arr[1]) ? (arr[1] as string[]) : [];
  const descs = Array.isArray(arr[2]) ? (arr[2] as string[]) : [];
  const urls = Array.isArray(arr[3]) ? (arr[3] as string[]) : [];
  return {
    source: 'phone_fallback',
    results: titles.map((t, i) => ({ title: String(t), url: String(urls[i] || ''), snippet: String(descs[i] || '') })).filter((r) => r.url),
  };
}

/**
 * Live URL fetch routed through Railway `/net/fetch`, with SSRF-validated
 * phone-side fetch fallback when Railway is unavailable.
 */
export async function liveAgentFetchUrl(
  rawUrl: string,
  agentId: AgentId = 'jarvis',
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<{ source: 'railway' | 'phone_fallback'; url: string; text: string; proofId?: string }> {
  const check = validatePublicUrl(rawUrl);
  if (!check.ok) throw new Error(check.reason);
  try {
    const res = await fetchImpl(`${base(backendUrl)}/net/fetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: rawUrl.trim(), agentId }),
    });
    if (res.ok) {
      const json = (await res.json()) as { url: string; text: string; proofId?: string };
      return { source: 'railway', url: json.url, text: json.text, proofId: json.proofId };
    }
  } catch {
    // Direct SSRF-checked fallback from phone.
  }
  const fb = await fetchImpl(rawUrl.trim(), { method: 'GET' });
  if (!fb.ok) throw new Error(`Fallback fetch failed (HTTP ${fb.status}).`);
  const text = (await fb.text()).slice(0, 3500);
  return { source: 'phone_fallback', url: rawUrl.trim(), text };
}

export async function listExternalConnectors(
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<ExternalConnector[]> {
  const res = await fetchImpl(`${base(backendUrl)}/net/connectors`, { method: 'GET' });
  if (!res.ok) throw new Error(`Connector list failed (HTTP ${res.status}).`);
  const json = (await res.json()) as { connectors?: ExternalConnector[] };
  return Array.isArray(json.connectors) ? json.connectors : [];
}

export async function addExternalConnector(
  input: { name: string; baseUrl: string; kind: 'api' | 'webhook' | 'server'; description?: string; requestedBy?: AgentId },
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<ExternalConnector> {
  const check = validatePublicUrl(input.baseUrl);
  if (!check.ok) throw new Error(check.reason);
  const res = await fetchImpl(`${base(backendUrl)}/net/connectors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Add connector failed (HTTP ${res.status})${txt ? `: ${txt.slice(0, 120)}` : ''}`);
  }
  const json = (await res.json()) as { connector: ExternalConnector };
  return json.connector;
}

export async function deleteExternalConnector(
  connectorId: string,
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const res = await fetchImpl(`${base(backendUrl)}/net/connectors/${encodeURIComponent(connectorId)}`, {
    method: 'DELETE',
  });
  return res.ok;
}

export async function pingExternalConnector(
  url: string,
  agentId: AgentId = 'sentinel',
  backendUrl = DEFAULT_VELVET_BACKEND_URL,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: number; proofId?: string }> {
  const check = validatePublicUrl(url);
  if (!check.ok) throw new Error(check.reason);
  const res = await fetchImpl(`${base(backendUrl)}/net/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, method: 'GET', agentId }),
  });
  if (!res.ok) throw new Error(`Connector ping failed (HTTP ${res.status}).`);
  const json = (await res.json()) as { status: number; proofId?: string };
  return { status: json.status, proofId: json.proofId };
}

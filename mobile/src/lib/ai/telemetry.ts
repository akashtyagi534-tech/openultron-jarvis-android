/**
 * AI Model Telemetry Store: records real per-call latency (ms), provider,
 * model, success/error status, estimated input/output tokens, and estimated
 * USD cost inside a compact local ring buffer (never stores API keys or prompts).
 */

export type ModelTelemetryRow = {
  id: string;
  ts: number;
  provider: string;
  model: string;
  complexity: 'simple' | 'complex' | 'vision' | 'verify' | 'compare';
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  estCostUsd: number;
  ok: boolean;
  error?: string;
};

export type ProviderSummary = {
  provider: string;
  calls: number;
  errors: number;
  avgLatencyMs: number;
  totalTokens: number;
  totalCostUsd: number;
  lastError?: string;
};

const STORE_KEY = 'jarvis.ai.telemetry.v1';
const MAX_ROWS = 200;
export const AI_TELEMETRY_EVENT = 'jarvis:ai-telemetry';

/** Lightweight ~4 chars/token heuristic when providers omit usage counts. */
export function estimateTokens(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

function readRows(): ModelTelemetryRow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '[]') as ModelTelemetryRow[];
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeRows(rows: ModelTelemetryRow[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(rows.slice(0, MAX_ROWS)));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AI_TELEMETRY_EVENT));
  } catch {
    /* ignore */
  }
}

export function recordModelCall(row: Omit<ModelTelemetryRow, 'id' | 'ts'>): ModelTelemetryRow {
  const entry: ModelTelemetryRow = {
    ...row,
    id: `tm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ts: Date.now(),
  };
  const next = [entry, ...readRows()].slice(0, MAX_ROWS);
  writeRows(next);
  return entry;
}

export function listModelTelemetry(limit = 50): ModelTelemetryRow[] {
  return readRows().slice(0, Math.max(1, limit));
}

export function clearModelTelemetry(): void {
  try {
    localStorage.removeItem(STORE_KEY);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(AI_TELEMETRY_EVENT));
  } catch {
    /* ignore */
  }
}

export function summarizeModelTelemetry(): {
  totalCalls: number;
  totalErrors: number;
  totalTokens: number;
  totalCostUsd: number;
  avgLatencyMs: number;
  byProvider: ProviderSummary[];
} {
  const rows = readRows();
  const map = new Map<string, { calls: number; errors: number; latSum: number; tokens: number; cost: number; lastError?: string }>();
  let totalErrors = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let latSum = 0;

  for (const r of rows) {
    if (!r.ok) totalErrors++;
    const toks = r.inputTokens + r.outputTokens;
    totalTokens += toks;
    totalCostUsd += r.estCostUsd;
    latSum += r.latencyMs;

    const cur = map.get(r.provider) ?? { calls: 0, errors: 0, latSum: 0, tokens: 0, cost: 0 };
    cur.calls++;
    cur.latSum += r.latencyMs;
    cur.tokens += toks;
    cur.cost += r.estCostUsd;
    if (!r.ok) {
      cur.errors++;
      if (!cur.lastError && r.error) cur.lastError = r.error;
    }
    map.set(r.provider, cur);
  }

  const byProvider: ProviderSummary[] = [...map.entries()]
    .map(([provider, v]) => ({
      provider,
      calls: v.calls,
      errors: v.errors,
      avgLatencyMs: v.calls ? Math.round(v.latSum / v.calls) : 0,
      totalTokens: v.tokens,
      totalCostUsd: Number(v.cost.toFixed(6)),
      lastError: v.lastError,
    }))
    .sort((a, b) => b.calls - a.calls);

  return {
    totalCalls: rows.length,
    totalErrors,
    totalTokens,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    avgLatencyMs: rows.length ? Math.round(latSum / rows.length) : 0,
    byProvider,
  };
}

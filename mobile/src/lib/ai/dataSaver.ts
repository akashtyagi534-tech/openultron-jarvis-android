/**
 * JARVIS ULTRA — Smart Data Saver & API Cost Control.
 *
 * Pure, synchronous helpers on top of the existing telemetry ring buffer:
 *  - user-configurable saver settings (text-only mode, context compression,
 *    history window, image resolution cap, response length, daily budget USD)
 *  - usage report (today / week / month / per-provider / per-model)
 *  - request guard (blocks when daily budget or per-request token cap is hit)
 *  - conversation compression (keeps system + last N turns)
 *  - small TTL answer cache to avoid duplicate provider calls
 *
 * Costs are ESTIMATES built from telemetry rows — providers do not always
 * expose exact usage, so the UI labels them as estimates.
 */
import { listModelTelemetry, type ModelTelemetryRow } from './telemetry';

export type ResponseLength = 'short' | 'medium' | 'long';

export type DataSaverSettings = {
  enabled: boolean;
  /** Prefer text-only requests (no image attachments) to save tokens/bandwidth. */
  textOnlyMode: boolean;
  /** Restrict large media downloads to Wi-Fi when network info is available. */
  wifiOnlyLargeDownloads: boolean;
  /** Compress conversation history to the last `historyTurns` turns. */
  compressContext: boolean;
  historyTurns: number;
  /** Max image edge in px when images are sent. */
  maxImageDimension: number;
  responseLength: ResponseLength;
  /** Hard cap on estimated output tokens per request (0 = no cap). */
  maxOutputTokens: number;
  /** Daily estimated spend cap in USD (0 = no cap). */
  dailyBudgetUsd: number;
  /** Cache identical prompts for repeat requests. */
  cacheResults: boolean;
};

export const DATA_SAVER_KEY = 'jarvis.dataSaver.v1';
export const DATA_SAVER_CACHE_KEY = 'jarvis.dataSaver.cache.v1';
export const DATA_SAVER_EVENT = 'jarvis:data-saver';

export const DEFAULT_DATA_SAVER: DataSaverSettings = {
  enabled: true,
  textOnlyMode: false,
  wifiOnlyLargeDownloads: true,
  compressContext: true,
  historyTurns: 6,
  maxImageDimension: 1024,
  responseLength: 'short',
  maxOutputTokens: 400,
  dailyBudgetUsd: 0,
  cacheResults: true,
};

const RESPONSE_LENGTH_CAP: Record<ResponseLength, number> = {
  short: 400,
  medium: 800,
  long: 1600,
};

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function emit(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(DATA_SAVER_EVENT));
    }
  } catch {
    /* non-browser environment */
  }
}

function sanitize(input: Partial<DataSaverSettings> | null | undefined): DataSaverSettings {
  const s = { ...DEFAULT_DATA_SAVER, ...(input ?? {}) };
  return {
    enabled: !!s.enabled,
    textOnlyMode: !!s.textOnlyMode,
    wifiOnlyLargeDownloads: !!s.wifiOnlyLargeDownloads,
    compressContext: !!s.compressContext,
    historyTurns: Math.max(0, Math.min(24, Math.floor(Number(s.historyTurns) || 0))),
    maxImageDimension: Math.max(256, Math.min(4096, Math.floor(Number(s.maxImageDimension) || 1024))),
    responseLength: s.responseLength === 'medium' || s.responseLength === 'long' ? s.responseLength : 'short',
    maxOutputTokens: Math.max(0, Math.min(8000, Math.floor(Number(s.maxOutputTokens) || 0))),
    dailyBudgetUsd: Math.max(0, Number(s.dailyBudgetUsd) || 0),
    cacheResults: !!s.cacheResults,
  };
}

export function loadDataSaver(): DataSaverSettings {
  const st = storage();
  if (!st) return { ...DEFAULT_DATA_SAVER };
  try {
    return sanitize(JSON.parse(st.getItem(DATA_SAVER_KEY) || 'null'));
  } catch {
    return { ...DEFAULT_DATA_SAVER };
  }
}

export function saveDataSaver(patch: Partial<DataSaverSettings>): DataSaverSettings {
  const next = sanitize({ ...loadDataSaver(), ...patch });
  const st = storage();
  if (st) {
    try {
      st.setItem(DATA_SAVER_KEY, JSON.stringify(next));
    } catch {
      /* storage full/unavailable: keep in-memory value */
    }
  }
  emit();
  return next;
}

export function resetDataSaver(): DataSaverSettings {
  const st = storage();
  if (st) {
    try {
      st.removeItem(DATA_SAVER_KEY);
    } catch {
      /* ignore */
    }
  }
  emit();
  return { ...DEFAULT_DATA_SAVER };
}

/** Effective output-token ceiling given response length + explicit cap. */
export function effectiveOutputTokens(s: DataSaverSettings): number {
  const byStyle = RESPONSE_LENGTH_CAP[s.responseLength];
  return s.maxOutputTokens > 0 ? Math.min(byStyle, s.maxOutputTokens) : byStyle;
}

export type UsageBucket = {
  calls: number;
  errors: number;
  tokens: number;
  costUsd: number;
};

export type UsageBreakdown = {
  today: UsageBucket;
  week: UsageBucket;
  month: UsageBucket;
  byProvider: Array<{ key: string } & UsageBucket>;
  byModel: Array<{ key: string } & UsageBucket>;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function emptyBucket(): UsageBucket {
  return { calls: 0, errors: 0, tokens: 0, costUsd: 0 };
}

function addToBucket(bucket: UsageBucket, row: ModelTelemetryRow): void {
  bucket.calls += 1;
  if (!row.ok) bucket.errors += 1;
  bucket.tokens += row.inputTokens + row.outputTokens;
  bucket.costUsd += row.estCostUsd || 0;
}

function roundBucket(b: UsageBucket): UsageBucket {
  return { ...b, costUsd: Number(b.costUsd.toFixed(6)) };
}

function startOfDay(now: Date): number {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return d.getTime();
}

/** Build a usage report from telemetry rows (defaults to the stored ring buffer). */
export function usageReport(rows?: ModelTelemetryRow[], now: Date = new Date()): UsageBreakdown {
  const list = rows ?? listModelTelemetry(200);
  const todayStart = startOfDay(now);
  const weekStart = todayStart - 6 * DAY_MS;
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  const today = emptyBucket();
  const week = emptyBucket();
  const month = emptyBucket();
  const providers = new Map<string, UsageBucket>();
  const models = new Map<string, UsageBucket>();

  for (const row of list) {
    if (row.ts >= todayStart) addToBucket(today, row);
    if (row.ts >= weekStart) addToBucket(week, row);
    if (row.ts >= monthStart) addToBucket(month, row);

    const p = providers.get(row.provider) ?? emptyBucket();
    addToBucket(p, row);
    providers.set(row.provider, p);

    const m = models.get(row.model) ?? emptyBucket();
    addToBucket(m, row);
    models.set(row.model, m);
  }

  const sort = (a: UsageBucket, b: UsageBucket) => b.costUsd - a.costUsd || b.tokens - a.tokens;
  return {
    today: roundBucket(today),
    week: roundBucket(week),
    month: roundBucket(month),
    byProvider: [...providers.entries()]
      .map(([key, b]) => ({ key, ...roundBucket(b) }))
      .sort(sort),
    byModel: [...models.entries()]
      .map(([key, b]) => ({ key, ...roundBucket(b) }))
      .sort(sort),
  };
}

export type RequestGuardResult = {
  allowed: boolean;
  reason?: string;
  /** Remaining budget for today in USD (Infinity when no budget is set). */
  remainingBudgetUsd: number;
};

/**
 * Check whether a request fits within the user's caps.
 * `estimatedTokens` is the estimated input+output token count for this request;
 * `estimatedCostUsd` is an optional provider cost estimate for the request.
 */
export function requestGuard(
  settings: DataSaverSettings,
  rows: ModelTelemetryRow[],
  estimatedTokens: number,
  estimatedCostUsd = 0,
  now: Date = new Date(),
): RequestGuardResult {
  if (!settings.enabled) {
    return { allowed: true, remainingBudgetUsd: Infinity };
  }
  if (settings.maxOutputTokens > 0 && estimatedTokens > settings.maxOutputTokens * 8) {
    return {
      allowed: false,
      reason: `Estimated request (${Math.ceil(estimatedTokens)} tokens) exceeds the configured per-request cap.`,
      remainingBudgetUsd: remainingBudgetUsd(settings, rows, now),
    };
  }
  const remaining = remainingBudgetUsd(settings, rows, now);
  if (Number.isFinite(remaining) && estimatedCostUsd > 0 && estimatedCostUsd > remaining) {
    return {
      allowed: false,
      reason: `Daily AI budget reached (estimate). Remaining today: $${Math.max(0, remaining).toFixed(4)}.`,
      remainingBudgetUsd: Math.max(0, remaining),
    };
  }
  if (Number.isFinite(remaining) && remaining <= 0) {
    return {
      allowed: false,
      reason: 'Daily AI budget reached. Increase the budget or wait until tomorrow.',
      remainingBudgetUsd: 0,
    };
  }
  return { allowed: true, remainingBudgetUsd: remaining };
}

export function remainingBudgetUsd(
  settings: DataSaverSettings,
  rows: ModelTelemetryRow[],
  now: Date = new Date(),
): number {
  if (!settings.enabled || settings.dailyBudgetUsd <= 0) return Infinity;
  const todayStart = startOfDay(now);
  let spent = 0;
  for (const row of rows) {
    if (row.ts >= todayStart) spent += row.estCostUsd || 0;
  }
  return Number(Math.max(0, settings.dailyBudgetUsd - spent).toFixed(6));
}

export type ChatMessage = { role: string; content: string };

/**
 * Keep all system messages plus only the last `maxTurns` conversation turns.
 * When compression is disabled the input is returned unchanged.
 */
export function compressConversation(
  messages: ChatMessage[],
  maxTurns: number,
  enabled = true,
): ChatMessage[] {
  if (!enabled) return messages;
  const turns = Math.max(0, Math.floor(maxTurns));
  const system = messages.filter((m) => m.role === 'system');
  const convo = messages.filter((m) => m.role !== 'system');
  if (convo.length <= turns) return messages;
  return [...system, ...convo.slice(convo.length - turns)];
}

/** Stable cache key from prompt + provider + model (not a secret). */
export function cacheKey(prompt: string, provider: string, model: string): string {
  const norm = `${provider}|${model}|${prompt.trim().toLowerCase().replace(/\s+/g, ' ')}`;
  let hash = 5381;
  for (let i = 0; i < norm.length; i++) hash = ((hash << 5) + hash + norm.charCodeAt(i)) >>> 0;
  return `ds-${hash.toString(36)}`;
}

type CacheEntry = { v: string; at: number };

function readCache(): Record<string, CacheEntry> {
  const st = storage();
  if (!st) return {};
  try {
    const raw = JSON.parse(st.getItem(DATA_SAVER_CACHE_KEY) || '{}') as Record<string, CacheEntry>;
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, CacheEntry>): void {
  const st = storage();
  if (!st) return;
  try {
    // Keep the cache bounded to the 100 most recent entries.
    const entries = Object.entries(cache).sort((a, b) => b[1].at - a[1].at).slice(0, 100);
    st.setItem(DATA_SAVER_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* ignore */
  }
}

export function getCachedAnswer(key: string, now: number = Date.now(), ttlMs = 30 * 60 * 1000): string | null {
  const entry = readCache()[key];
  if (!entry) return null;
  if (now - entry.at > ttlMs) return null;
  return entry.v;
}

export function setCachedAnswer(key: string, value: string, now: number = Date.now()): void {
  const cache = readCache();
  cache[key] = { v: value, at: now };
  writeCache(cache);
}

export function clearAnswerCache(): void {
  const st = storage();
  if (!st) return;
  try {
    st.removeItem(DATA_SAVER_CACHE_KEY);
  } catch {
    /* ignore */
  }
  emit();
}

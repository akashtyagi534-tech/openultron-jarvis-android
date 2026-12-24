/**
 * JARVIS ULTRA panel mounted in Settings.
 *
 * Surfaces the modules added in this pass:
 *  - Smart Data Saver (budgets, context compression, cache, usage report)
 *  - Trend Scanner (live search -> scored report + video ideas)
 *  - Swarm Node Manager (local enrollment/pairing/permissions/task board)
 *  - Local AI compatibility assessment + explicit download consent
 *  - Optional sentiment/stress signal (opt-in, with disclaimer)
 *
 * Every control is wired to real local logic. Capabilities that need an
 * unavailable runtime or network transport are shown as disabled with the
 * exact reason instead of faking success.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Brain,
  CheckCircle2,
  Database,
  Gauge,
  GitBranch,
  HeartPulse,
  Layers,
  Network,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import {
  clearAnswerCache,
  effectiveOutputTokens,
  loadDataSaver,
  remainingBudgetUsd,
  resetDataSaver,
  saveDataSaver,
  usageReport,
  type DataSaverSettings,
  type ResponseLength,
} from '../lib/ai/dataSaver';
import { AI_TELEMETRY_EVENT, listModelTelemetry, type ModelTelemetryRow } from '../lib/ai/telemetry';
import { multiEngineSearch } from '../lib/web/intel';
import {
  clearTrendReports,
  loadTrendConfig,
  loadTrendReports,
  saveTrendConfig,
  saveTrendReport,
  scanTrends,
  type TrendReport,
} from '../lib/web/trends';
import {
  SWARM_CAPABILITIES,
  assignTask,
  cancelEnrollment,
  clearSwarmState,
  completeEnrollment,
  completeTask,
  createEnrollment,
  createTask,
  dispatchSwarmCommand,
  failTask,
  heartbeat,
  loadPendingEnrollment,
  loadSwarmAudit,
  loadSwarmNodes,
  loadSwarmTasks,
  nodeStatus,
  removeNode,
  revokeNode,
  sweepHeartbeats,
  type SwarmCapability,
  type SwarmNode,
  type SwarmTask,
} from '../lib/ecosystem/swarm';
import {
  LOCAL_MODEL_CATALOG,
  assessLocalFit,
  canStartDownload,
  createDownloadConsent,
  type LocalModelSpec,
} from '../lib/local/engine';
import {
  analyzeSentiment,
  isSentimentEnabled,
  setSentimentEnabled,
  type SentimentResult,
} from '../lib/personal/sentiment';
import {
  clearRepoRegistry,
  ingestGitHubRepo,
  loadRepoRegistry,
  removeRepoFromRegistry,
  type RepoRegistryEntry,
} from '../lib/repos/githubRegistry';
import { indexCatalogFromRepo, type CatalogKind } from '../lib/repos/catalogStore';
import { resolveWithThreeTiers, tier1Inventory, type ResolutionResult } from '../lib/ai/threeTier';

type TabId = 'saver' | 'trends' | 'swarm' | 'local' | 'sentiment' | 'repos' | 'resolver';

const TABS: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
  { id: 'saver', label: 'Data Saver', icon: <Gauge size={13} /> },
  { id: 'trends', label: 'Trends', icon: <TrendingUp size={13} /> },
  { id: 'swarm', label: 'Swarm', icon: <Network size={13} /> },
  { id: 'local', label: 'Local AI', icon: <Brain size={13} /> },
  { id: 'sentiment', label: 'Sentiment', icon: <HeartPulse size={13} /> },
  { id: 'repos', label: 'Repos', icon: <GitBranch size={13} /> },
  { id: 'resolver', label: '3-Tier', icon: <Layers size={13} /> },
];

const inputStyle: React.CSSProperties = {
  background: 'var(--color-bg-secondary)',
  border: '1px solid var(--color-border)',
  color: 'var(--color-text)',
  borderRadius: 8,
  padding: '6px 10px',
  fontSize: 12,
  width: '100%',
};

const cardStyle: React.CSSProperties = {
  background: 'var(--color-bg-secondary)',
  border: '1px solid var(--color-border)',
  borderRadius: 10,
  padding: 12,
};

function btnStyle(primary = false, disabled = false): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 12px',
    borderRadius: 8,
    fontSize: 12,
    fontWeight: 500,
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    background: primary ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
    color: primary ? '#fff' : 'var(--color-text)',
    border: primary ? '1px solid transparent' : '1px solid var(--color-border)',
  };
}

const labelStyle: React.CSSProperties = {
  fontSize: 11,
  color: 'var(--color-text-secondary)',
  display: 'block',
  marginBottom: 4,
};

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function usd(n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (n === 0) return '$0.00';
  if (n < 0.01) return `$${n.toFixed(5)}`;
  return `$${n.toFixed(4)}`;
}

function fmtTime(ts: number): string {
  if (!ts) return 'never';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}

/* ------------------------------------------------------------------ */
/* Data Saver                                                          */
/* ------------------------------------------------------------------ */

function DataSaverTab() {
  const [settings, setSettings] = useState<DataSaverSettings>(() => loadDataSaver());
  const [rows, setRows] = useState<ModelTelemetryRow[]>(() => listModelTelemetry(200));
  const [note, setNote] = useState('');

  const refreshRows = useCallback(() => setRows(listModelTelemetry(200)), []);

  useEffect(() => {
    const on = () => refreshRows();
    window.addEventListener(AI_TELEMETRY_EVENT, on);
    return () => window.removeEventListener(AI_TELEMETRY_EVENT, on);
  }, [refreshRows]);

  const report = useMemo(() => usageReport(rows), [rows]);
  const remaining = useMemo(() => remainingBudgetUsd(settings, rows), [settings, rows]);

  const patch = (p: Partial<DataSaverSettings>) => setSettings((prev) => ({ ...prev, ...p }));

  const persist = () => {
    const saved = saveDataSaver(settings);
    setSettings(saved);
    setNote('Data Saver settings saved.');
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>Smart Data Saver</div>
          <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
            Budgets, context compression, answer cache and per-provider usage. Costs are estimates from local telemetry.
          </div>
        </div>
        <button style={btnStyle(true)} onClick={() => patch({ enabled: !settings.enabled })}>
          {settings.enabled ? 'Enabled' : 'Disabled'}
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          <input type="checkbox" checked={settings.textOnlyMode} onChange={(e) => patch({ textOnlyMode: e.target.checked })} />
          Text-only mode (skip image attachments)
        </label>
        <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          <input
            type="checkbox"
            checked={settings.wifiOnlyLargeDownloads}
            onChange={(e) => patch({ wifiOnlyLargeDownloads: e.target.checked })}
          />
          Wi-Fi only for large downloads
        </label>
        <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          <input type="checkbox" checked={settings.compressContext} onChange={(e) => patch({ compressContext: e.target.checked })} />
          Compress long conversation context
        </label>
        <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
          <input type="checkbox" checked={settings.cacheResults} onChange={(e) => patch({ cacheResults: e.target.checked })} />
          Cache identical answers (30 min TTL)
        </label>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <label style={labelStyle}>History turns</label>
          <input
            type="number"
            min={0}
            max={24}
            style={inputStyle}
            value={settings.historyTurns}
            onChange={(e) => patch({ historyTurns: Number(e.target.value) })}
          />
        </div>
        <div>
          <label style={labelStyle}>Max image px</label>
          <input
            type="number"
            min={256}
            max={4096}
            step={64}
            style={inputStyle}
            value={settings.maxImageDimension}
            onChange={(e) => patch({ maxImageDimension: Number(e.target.value) })}
          />
        </div>
        <div>
          <label style={labelStyle}>Response length</label>
          <select
            style={inputStyle}
            value={settings.responseLength}
            onChange={(e) => patch({ responseLength: e.target.value as ResponseLength })}
          >
            <option value="short">Short</option>
            <option value="medium">Medium</option>
            <option value="long">Long</option>
          </select>
        </div>
        <div>
          <label style={labelStyle}>Output token cap (0 = style)</label>
          <input
            type="number"
            min={0}
            max={8000}
            style={inputStyle}
            value={settings.maxOutputTokens}
            onChange={(e) => patch({ maxOutputTokens: Number(e.target.value) })}
          />
        </div>
        <div>
          <label style={labelStyle}>Daily budget USD (0 = no cap)</label>
          <input
            type="number"
            min={0}
            step={0.01}
            style={inputStyle}
            value={settings.dailyBudgetUsd}
            onChange={(e) => patch({ dailyBudgetUsd: Number(e.target.value) })}
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button style={btnStyle(true)} onClick={persist}>Save</button>
        <button
          style={btnStyle()}
          onClick={() => {
            setSettings(resetDataSaver());
            setNote('Reset to defaults.');
          }}
        >
          Reset
        </button>
        <button style={btnStyle()} onClick={refreshRows}>
          <RefreshCw size={12} /> Refresh usage
        </button>
        <button
          style={btnStyle()}
          onClick={() => {
            clearAnswerCache();
            setNote('Answer cache cleared.');
          }}
        >
          <Trash2 size={12} /> Clear cache
        </button>
      </div>
      {note && <div className="text-xs" style={{ color: 'var(--color-accent)' }}>{note}</div>}

      <div style={cardStyle}>
        <div className="text-xs font-medium mb-2" style={{ color: 'var(--color-text)' }}>Usage report (estimated)</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div>
            <div style={{ color: 'var(--color-text-tertiary)' }}>Today</div>
            <div style={{ color: 'var(--color-text)' }}>
              {report.today.calls} calls · {report.today.tokens} tok · {usd(report.today.costUsd)}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--color-text-tertiary)' }}>Last 7 days</div>
            <div style={{ color: 'var(--color-text)' }}>
              {report.week.calls} calls · {report.week.tokens} tok · {usd(report.week.costUsd)}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--color-text-tertiary)' }}>This month</div>
            <div style={{ color: 'var(--color-text)' }}>
              {report.month.calls} calls · {report.month.tokens} tok · {usd(report.month.costUsd)}
            </div>
          </div>
          <div>
            <div style={{ color: 'var(--color-text-tertiary)' }}>Budget left today</div>
            <div style={{ color: 'var(--color-text)' }}>{Number.isFinite(remaining) ? usd(remaining) : 'No cap set'}</div>
          </div>
        </div>
        <div className="text-[11px] mt-2" style={{ color: 'var(--color-text-tertiary)' }}>
          Effective per-request output ceiling: {effectiveOutputTokens(settings)} tokens.
        </div>
        {report.byProvider.length > 0 && (
          <div className="mt-3 space-y-1">
            {report.byProvider.map((p) => (
              <div key={p.key} className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--color-text-secondary)' }}>{p.key}</span>
                <span style={{ color: 'var(--color-text-tertiary)' }}>
                  {p.calls} calls · {p.errors} errors · {p.tokens} tok · {usd(p.costUsd)}
                </span>
              </div>
            ))}
          </div>
        )}
        {report.byProvider.length === 0 && (
          <div className="text-xs mt-2" style={{ color: 'var(--color-text-tertiary)' }}>
            No model calls recorded yet. Usage fills in as providers are used.
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Trend Scanner                                                       */
/* ------------------------------------------------------------------ */

function TrendsTab() {
  const [config, setConfig] = useState(() => loadTrendConfig());
  const [interestsText, setInterestsText] = useState(() => loadTrendConfig().interests.join(', '));
  const [reports, setReports] = useState<TrendReport[]>(() => loadTrendReports());
  const [query, setQuery] = useState('latest AI technology trends');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [source, setSource] = useState('');

  const runScan = async () => {
    if (!query.trim() || busy) return;
    setBusy(true);
    setError('');
    setSource('');
    try {
      const saved = saveTrendConfig({
        ...config,
        interests: interestsText.split(',').map((s) => s.trim()).filter(Boolean),
      });
      setConfig(saved);
      const res = await multiEngineSearch(query.trim());
      setSource(res.source);
      if (!res.findings.length) {
        setError(`No results returned (${res.source}). Configure a search connector or check connectivity.`);
        setBusy(false);
        return;
      }
      const report = scanTrends(
        query.trim(),
        res.findings.map((f) => ({ title: f.title, url: f.url, snippet: f.summary, source: res.source })),
        { maxItems: saved.maxItems, interests: saved.interests },
      );
      setReports(saveTrendReport(report));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
        Uses your configured search connectors (Google CSE → Bing → DuckDuckGo fallback) and respects their terms.
        Scheduled background scanning is not enabled yet.
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2">
          <label style={labelStyle}>Scan query</label>
          <input style={inputStyle} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. AI tools this week" />
        </div>
        <div>
          <label style={labelStyle}>Max items</label>
          <input
            type="number"
            min={1}
            max={50}
            style={inputStyle}
            value={config.maxItems}
            onChange={(e) => setConfig({ ...config, maxItems: Number(e.target.value) })}
          />
        </div>
        <div className="sm:col-span-3">
          <label style={labelStyle}>Your interests (comma separated — boosts matching trends)</label>
          <input
            style={inputStyle}
            value={interestsText}
            onChange={(e) => setInterestsText(e.target.value)}
            placeholder="AI agents, Android, ecommerce"
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button style={btnStyle(true, busy)} disabled={busy} onClick={runScan}>
          <Search size={12} /> {busy ? 'Scanning…' : 'Scan trends'}
        </button>
        <button
          style={btnStyle()}
          onClick={() => {
            clearTrendReports();
            setReports([]);
          }}
        >
          <Trash2 size={12} /> Clear reports
        </button>
      </div>
      {source && <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>Source: {source}</div>}
      {error && (
        <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--color-error)' }}>
          <XCircle size={13} /> {error}
        </div>
      )}

      {reports.map((r) => (
        <div key={r.id} style={cardStyle} className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
              {r.query}
            </div>
            <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
              {fmtTime(r.ts)} · {r.items.length} items · {r.droppedDuplicates} duplicates dropped
            </div>
          </div>
          {r.items.map((item) => (
            <div key={item.id} className="rounded-lg p-2" style={{ background: 'var(--color-bg-tertiary)' }}>
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
                  {item.url ? (
                    <a href={item.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-accent)' }}>
                      {item.title}
                    </a>
                  ) : (
                    item.title
                  )}
                </div>
                <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text-secondary)' }}>
                  {item.category} · {item.relevance}
                </span>
              </div>
              {item.snippet && (
                <div className="text-[11px] mt-1" style={{ color: 'var(--color-text-secondary)' }}>{item.snippet}</div>
              )}
              <ul className="mt-1.5 text-[11px] list-disc pl-4" style={{ color: 'var(--color-text-tertiary)' }}>
                {item.videoIdeas.map((idea, i) => (
                  <li key={i}>{idea}</li>
                ))}
              </ul>
            </div>
          ))}
          {!r.items.length && (
            <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>No items survived deduplication/filters.</div>
          )}
        </div>
      ))}
      {reports.length === 0 && (
        <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>No saved trend reports yet.</div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Swarm Node Manager                                                  */
/* ------------------------------------------------------------------ */

function SwarmTab() {
  const [nodes, setNodes] = useState<SwarmNode[]>(() => loadSwarmNodes());
  const [tasks, setTasks] = useState<SwarmTask[]>(() => loadSwarmTasks());
  const [audit, setAudit] = useState(() => loadSwarmAudit());
  const [pending, setPending] = useState(() => loadPendingEnrollment());
  const [nodeId, setNodeId] = useState('');
  const [nodeName, setNodeName] = useState('');
  const [platform, setPlatform] = useState('android');
  const [caps, setCaps] = useState<SwarmCapability[]>(['chat']);
  const [code, setCode] = useState('');
  const [tokenReveal, setTokenReveal] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskCap, setTaskCap] = useState<SwarmCapability>('chat');
  const [cmdText, setCmdText] = useState('');
  const [cmdTitle, setCmdTitle] = useState('');
  const [cmdResult, setCmdResult] = useState<{ mode: string; targets: string[]; reason: string; tasks: SwarmTask[] } | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback((t = Date.now()) => {
    setNodes(loadSwarmNodes());
    setTasks(loadSwarmTasks());
    setAudit(loadSwarmAudit());
    setPending(loadPendingEnrollment());
    setNow(t);
  }, []);

  const run = (fn: () => void) => {
    setError('');
    setNote('');
    try {
      fn();
    } catch (e) {
      setError(errText(e));
    }
  };

  const startEnrollment = () =>
    run(() => {
      if (!nodeId.trim() || !nodeName.trim()) throw new Error('Enter node id and name.');
      const e = createEnrollment({ id: nodeId, name: nodeName, platform, capabilities: caps }, Date.now());
      setPending(e);
      setTokenReveal('');
      setNote(`Pairing code issued (valid until ${fmtTime(e.expiresAt)}). Enter it on the node.`);
      refresh();
    });

  const finishEnrollment = () =>
    run(() => {
      if (!pending) throw new Error('No pending enrollment.');
      const node = completeEnrollment(pending.node.id, code, Date.now());
      setTokenReveal(node.token);
      setCode('');
      setPending(null);
      setNodeId('');
      setNodeName('');
      setNote(`Node ${node.name} enrolled. Copy its token now — it is only shown here once. Store it on the node.`);
      refresh();
    });

  const toggleCap = (c: SwarmCapability) =>
    setCaps((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  const addTask = () =>
    run(() => {
      if (!taskTitle.trim()) throw new Error('Enter a task title.');
      const task = createTask({ title: taskTitle, requiredCapability: taskCap }, Date.now());
      setTaskTitle('');
      setNote(`Task ${task.id} queued. Assign it below.`);
      refresh();
    });

  const simulateHeartbeat = () => {
    // Heartbeats are accepted only with the node's own token. There is no
    // network listener in this build, so the panel lets the operator submit
    // a token on behalf of a node to verify authentication locally.
    const token = window.prompt('Node token (shown when the node was paired):');
    if (!token) return;
    const id = window.prompt('Node id:');
    if (!id) return;
    run(() => {
      const node = heartbeat(id.trim(), { token: token.trim() }, Date.now());
      if (!node) throw new Error('Heartbeat rejected: unknown node, revoked token or wrong token.');
      setNote(`Heartbeat accepted for ${node.id}.`);
      refresh();
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 text-xs rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}>
        <ShieldAlert size={14} className="shrink-0 mt-0.5" />
        <div>
          Local registry and protocol only — pairing codes, revocable tokens, heartbeats, permissions, task assignment and audit
          run on this device. Live TLS network transport between nodes is not configured in this build, so no network traffic is sent.
        </div>
      </div>

      {pending && (
        <div style={cardStyle} className="space-y-2">
          <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
            Pending pairing: {pending.node.name} ({pending.node.id})
          </div>
          <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            Pairing code: <span style={{ color: 'var(--color-accent)', fontWeight: 600 }}>{pending.pairingCode}</span> · expires {fmtTime(pending.expiresAt)}
          </div>
          <div className="flex flex-wrap gap-2 items-end">
            <div style={{ minWidth: 160 }}>
              <label style={labelStyle}>Enter pairing code from node</label>
              <input style={inputStyle} value={code} onChange={(e) => setCode(e.target.value)} placeholder="5-digit code" />
            </div>
            <button style={btnStyle(true)} onClick={finishEnrollment}>Complete pairing</button>
            <button
              style={btnStyle()}
              onClick={() => {
                cancelEnrollment();
                setPending(null);
                refresh();
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {tokenReveal && (
        <div className="text-xs rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}>
          Node token (shown once — store it on the node):{' '}
          <code style={{ color: 'var(--color-accent)', wordBreak: 'break-all' }}>{tokenReveal}</code>
        </div>
      )}

      <div style={cardStyle} className="space-y-2">
        <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>Enroll a node</div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label style={labelStyle}>Node id</label>
            <input style={inputStyle} value={nodeId} onChange={(e) => setNodeId(e.target.value)} placeholder="phone-1" />
          </div>
          <div>
            <label style={labelStyle}>Display name</label>
            <input style={inputStyle} value={nodeName} onChange={(e) => setNodeName(e.target.value)} placeholder="My Pixel" />
          </div>
          <div>
            <label style={labelStyle}>Platform</label>
            <select style={inputStyle} value={platform} onChange={(e) => setPlatform(e.target.value)}>
              <option value="android">Android</option>
              <option value="windows">Windows</option>
              <option value="linux">Linux</option>
              <option value="macos">macOS</option>
              <option value="server">Server</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {SWARM_CAPABILITIES.map((c) => (
            <label key={c} className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              <input type="checkbox" checked={caps.includes(c)} onChange={() => toggleCap(c)} />
              {c}
            </label>
          ))}
        </div>
        <button style={btnStyle(true)} onClick={startEnrollment}>Create pairing code</button>
      </div>

      {error && (
        <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--color-error)' }}>
          <XCircle size={13} /> {error}
        </div>
      )}
      {note && (
        <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--color-accent)' }}>
          <CheckCircle2 size={13} /> {note}
        </div>
      )}

      <div style={cardStyle} className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-medium flex items-center gap-1.5" style={{ color: 'var(--color-text)' }}>
            <Users size={13} /> Enrolled nodes ({nodes.length})
          </div>
          <div className="flex gap-2">
            <button style={btnStyle()} onClick={simulateHeartbeat}>Submit heartbeat token</button>
            <button
              style={btnStyle()}
              onClick={() => {
                sweepHeartbeats(Date.now());
                refresh();
              }}
            >
              <RefreshCw size={12} /> Sweep status
            </button>
          </div>
        </div>
        {nodes.map((n) => {
          const status = nodeStatus(n, now);
          return (
            <div key={n.id} className="rounded-lg p-2 flex flex-wrap items-center justify-between gap-2" style={{ background: 'var(--color-bg-tertiary)' }}>
              <div className="text-xs">
                <div style={{ color: 'var(--color-text)' }}>
                  {n.name} <span style={{ color: 'var(--color-text-tertiary)' }}>({n.id} · {n.platform})</span>
                </div>
                <div style={{ color: 'var(--color-text-tertiary)' }}>
                  status: {status} · capabilities: {n.capabilities.join(', ') || 'none'} · last heartbeat: {fmtTime(n.lastHeartbeatAt)}
                  {n.resources ? ` · resources: ${Object.entries(n.resources).map(([k, v]) => `${k}=${v}`).join(', ')}` : ''}
                </div>
              </div>
              <div className="flex gap-2">
                {status !== 'revoked' && (
                  <button
                    style={btnStyle()}
                    onClick={() => {
                      run(() => {
                        revokeNode(n.id, Date.now());
                        refresh();
                      });
                    }}
                  >
                    Revoke
                  </button>
                )}
                <button
                  style={btnStyle()}
                  onClick={() => {
                    run(() => {
                      removeNode(n.id);
                      refresh();
                    });
                  }}
                >
                  <Trash2 size={12} /> Remove
                </button>
              </div>
            </div>
          );
        })}
        {nodes.length === 0 && (
          <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>No nodes enrolled. Only nodes you pair here are allowed.</div>
        )}
      </div>

      <div style={cardStyle} className="space-y-2">
        <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>Task board</div>
        <div className="flex flex-wrap gap-2 items-end">
          <div style={{ minWidth: 180, flex: 1 }}>
            <label style={labelStyle}>Task title</label>
            <input style={inputStyle} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="Summarize saved notes" />
          </div>
          <div>
            <label style={labelStyle}>Capability</label>
            <select style={inputStyle} value={taskCap} onChange={(e) => setTaskCap(e.target.value as SwarmCapability)}>
              {SWARM_CAPABILITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <button style={btnStyle(true)} onClick={addTask}>Queue task</button>
        </div>
        {tasks.map((t) => (
          <div key={t.id} className="rounded-lg p-2 flex flex-wrap items-center justify-between gap-2" style={{ background: 'var(--color-bg-tertiary)' }}>
            <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
              <span style={{ color: 'var(--color-text)' }}>{t.title}</span> · {t.status} · cap: {t.requiredCapability ?? 'any'} · attempts {t.attempts}/{t.maxAttempts}
              {t.assignedTo ? ` · node: ${t.assignedTo}` : ''}
              {t.error ? ` · error: ${t.error}` : ''}
              {t.result ? ` · result: ${t.result}` : ''}
            </div>
            <div className="flex gap-2">
              {t.status === 'queued' && (
                <button
                  style={btnStyle()}
                  onClick={() => {
                    run(() => {
                      const out = assignTask(t.id, Date.now());
                      if (out?.status === 'unassigned') throw new Error('No online node with the required capability.');
                      refresh();
                    });
                  }}
                >
                  Assign
                </button>
              )}
              {t.status === 'running' && (
                <>
                  <button
                    style={btnStyle()}
                    onClick={() => {
                      run(() => {
                        completeTask(t.id, 'Completed via task board', Date.now());
                        refresh();
                      });
                    }}
                  >
                    Mark done
                  </button>
                  <button
                    style={btnStyle()}
                    onClick={() => {
                      run(() => {
                        failTask(t.id, 'Reported failure', Date.now());
                        refresh();
                      });
                    }}
                  >
                    Fail
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      <div style={cardStyle} className="space-y-2">
        <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>Command router — targeted by default</div>
        <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
          A command runs only on an explicitly named node. The full online swarm is engaged only when the command explicitly says
          e.g. “all devices work together on this task”.
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label style={labelStyle}>Command (name a node, or explicit swarm phrase)</label>
            <input
              style={inputStyle}
              value={cmdText}
              onChange={(e) => setCmdText(e.target.value)}
              placeholder="phone-1 summarize this  ·  all devices work together"
            />
          </div>
          <div>
            <label style={labelStyle}>Task title</label>
            <input style={inputStyle} value={cmdTitle} onChange={(e) => setCmdTitle(e.target.value)} placeholder="Summarize notes" />
          </div>
        </div>
        <button
          style={btnStyle(true)}
          onClick={() => {
            setError('');
            setNote('');
            try {
              if (!cmdText.trim() || !cmdTitle.trim()) throw new Error('Enter both command and task title.');
              const res = dispatchSwarmCommand(cmdText, { title: cmdTitle, requiredCapability: taskCap }, Date.now());
              setCmdResult({ mode: res.plan.mode, targets: res.plan.targets, reason: res.plan.reason, tasks: res.tasks });
              setNote(res.tasks.length ? `${res.tasks.length} task(s) dispatched.` : 'No task dispatched.');
              refresh();
            } catch (e) {
              setError(errText(e));
            }
          }}
        >
          Dispatch command
        </button>
        {cmdResult && (
          <div className="text-xs rounded-lg p-2" style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}>
            <div>
              mode: <strong style={{ color: 'var(--color-text)' }}>{cmdResult.mode}</strong> · targets: {cmdResult.targets.join(', ') || 'none'}
            </div>
            <div className="text-[11px] mt-1" style={{ color: 'var(--color-text-tertiary)' }}>{cmdResult.reason}</div>
            {cmdResult.tasks.map((t) => (
              <div key={t.id} className="text-[11px] mt-1" style={{ color: 'var(--color-text-tertiary)' }}>
                {t.id} → {t.assignedTo} ({t.status})
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={cardStyle} className="space-y-1">
        <div className="flex items-center justify-between">
          <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>Audit log (latest {Math.min(10, audit.length)})</div>
          <button
            style={btnStyle()}
            onClick={() => {
              if (!window.confirm('Clear all swarm nodes, tasks and audit log?')) return;
              clearSwarmState();
              setTokenReveal('');
              refresh();
            }}
          >
            Clear all
          </button>
        </div>
        {audit.slice(0, 10).map((a, i) => (
          <div key={i} className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
            {fmtTime(a.ts)} · {a.actor} · {a.action} · {a.detail}
          </div>
        ))}
        {audit.length === 0 && <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>No swarm events yet.</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Local AI compatibility                                              */
/* ------------------------------------------------------------------ */

function LocalAiTab() {
  const [ram, setRam] = useState('8');
  const [storage, setStorage] = useState('16');
  const [battery, setBattery] = useState('80');
  const [charging, setCharging] = useState(false);
  const [selected, setSelected] = useState<LocalModelSpec>(LOCAL_MODEL_CATALOG[0]);
  const [network, setNetwork] = useState<'wifi' | 'any'>('wifi');
  const [consent, setConsent] = useState(false);
  const [note, setNote] = useState('');

  const fit = useMemo(
    () =>
      assessLocalFit({
        totalRamGb: Number(ram) || 0,
        freeStorageGb: Number(storage) || 0,
        batteryPct: Number(battery) || 0,
        charging,
      }),
    [ram, storage, battery, charging],
  );

  const downloadCheck = useMemo(() => {
    const consentRecord = consent ? createDownloadConsent(selected, network, Date.now()) : null;
    return canStartDownload(selected, fit, consentRecord, { onWifi: undefined, runtimeAvailable: false });
  }, [selected, fit, consent, network]);

  return (
    <div className="space-y-3">
      <div className="text-xs rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}>
        On-device model execution is not available in this build (no local inference runtime is bundled). This tab assesses which
        catalog models would fit your device and enforces explicit download consent — it does not claim to run a model.
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <label style={labelStyle}>Total RAM (GB)</label>
          <input type="number" min={0} style={inputStyle} value={ram} onChange={(e) => setRam(e.target.value)} />
        </div>
        <div>
          <label style={labelStyle}>Free storage (GB)</label>
          <input type="number" min={0} style={inputStyle} value={storage} onChange={(e) => setStorage(e.target.value)} />
        </div>
        <div>
          <label style={labelStyle}>Battery (%)</label>
          <input type="number" min={0} max={100} style={inputStyle} value={battery} onChange={(e) => setBattery(e.target.value)} />
        </div>
        <label className="flex items-end gap-2 text-xs pb-1.5" style={{ color: 'var(--color-text-secondary)' }}>
          <input type="checkbox" checked={charging} onChange={(e) => setCharging(e.target.checked)} />
          Charging
        </label>
      </div>

      <div style={cardStyle} className="space-y-1">
        <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
          Device assessment: {fit.tier} · {fit.canRunAny ? `${fit.compatible.length} compatible model(s)` : 'no compatible model'}
          {fit.lightweightMode ? ' · lightweight mode' : ''}
        </div>
        {fit.recommended.length > 0 && (
          <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            Recommended: {fit.recommended.map((m) => m.name).join(', ')}
          </div>
        )}
        {fit.reasons.map((r, i) => (
          <div key={i} className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>• {r}</div>
        ))}
        <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
          Inference runtime available: no
        </div>
      </div>

      <div style={cardStyle} className="space-y-2">
        <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>Model catalog</div>
        {LOCAL_MODEL_CATALOG.map((m) => {
          const fits = fit.compatible.some((c) => c.id === m.id);
          return (
            <label key={m.id} className="flex items-center justify-between gap-2 rounded-lg p-2 text-xs" style={{ background: 'var(--color-bg-tertiary)', opacity: fits ? 1 : 0.6 }}>
              <span className="flex items-center gap-2">
                <input type="radio" name="local-model" checked={selected.id === m.id} onChange={() => setSelected(m)} />
                <span>
                  <span style={{ color: 'var(--color-text)' }}>{m.name}</span>
                  <span style={{ color: 'var(--color-text-tertiary)' }}>
                    {' '}· {m.sizeGb} GB · needs {m.minRamGb} GB RAM / {m.minFreeStorageGb} GB free · {m.runtime}
                  </span>
                </span>
              </span>
              <span style={{ color: fits ? 'var(--color-accent)' : 'var(--color-text-tertiary)' }}>{fits ? 'fits' : 'too big'}</span>
            </label>
          );
        })}
      </div>

      <div style={cardStyle} className="space-y-2">
        <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>Explicit download consent</div>
        <div className="flex flex-wrap gap-3 items-center">
          <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            I explicitly consent to downloading {selected.name} ({selected.sizeGb} GB)
          </label>
          <select style={{ ...inputStyle, width: 140 }} value={network} onChange={(e) => setNetwork(e.target.value as 'wifi' | 'any')}>
            <option value="wifi">Wi-Fi only</option>
            <option value="any">Any network</option>
          </select>
          <button
            style={btnStyle(true, !downloadCheck.allowed)}
            disabled={!downloadCheck.allowed}
            onClick={() => setNote('Download is blocked: on-device inference runtime is not available in this build.')}
          >
            Download model
          </button>
        </div>
        {!downloadCheck.allowed && (
          <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>{downloadCheck.reason}</div>
        )}
        {note && <div className="text-xs" style={{ color: 'var(--color-accent)' }}>{note}</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sentiment & stress signal                                           */
/* ------------------------------------------------------------------ */

function SentimentTab() {
  const [enabled, setEnabled] = useState(() => isSentimentEnabled());
  const [text, setText] = useState('I am really excited about this new project, thanks!');
  const [result, setResult] = useState<SentimentResult | null>(null);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>Sentiment &amp; voice stress signal (optional)</div>
          <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>
            Heuristic, on-device, uncertain signal. Not a medical or psychological diagnosis. Nothing is uploaded.
          </div>
        </div>
        <button
          style={btnStyle(true)}
          onClick={() => {
            const next = !enabled;
            setSentimentEnabled(next);
            setEnabled(next);
            if (!next) setResult(null);
          }}
        >
          {enabled ? 'Enabled' : 'Disabled'}
        </button>
      </div>

      <div style={{ opacity: enabled ? 1 : 0.55 }}>
        <label style={labelStyle}>Try a message</label>
        <textarea
          style={{ ...inputStyle, minHeight: 70 }}
          value={text}
          disabled={!enabled}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="mt-2">
          <button
            style={btnStyle(true, !enabled)}
            disabled={!enabled}
            onClick={() => setResult(analyzeSentiment(text))}
          >
            <Activity size={12} /> Analyze sentiment
          </button>
        </div>
        {!enabled && (
          <div className="text-xs mt-2" style={{ color: 'var(--color-text-tertiary)' }}>
            Opt in above to enable sentiment analysis.
          </div>
        )}
        {result && (
          <div style={{ ...cardStyle, marginTop: 10 }} className="space-y-1">
            <div className="text-xs" style={{ color: 'var(--color-text)' }}>
              Label: <strong>{result.label}</strong> · score {result.score} · confidence {(result.confidence * 100).toFixed(0)}%
            </div>
            {result.signals.length > 0 && (
              <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
                Signals: {result.signals.join(', ')}
              </div>
            )}
            <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>{result.disclaimer}</div>
          </div>
        )}
        <div className="text-[11px] mt-2" style={{ color: 'var(--color-text-tertiary)' }}>
          Voice stress estimate is available to callers via <code>analyzeVoiceStress(energySamples)</code> and always carries the
          same non-medical disclaimer.
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* GitHub Repo Registry + catalog indexing (zero-bloat, read-only)     */
/* ------------------------------------------------------------------ */

const CATALOG_KINDS: Array<{ kind: CatalogKind; label: string; hint: string }> = [
  { kind: 'public-apis', label: 'public-apis', hint: 'Indexes api-list.json or README.md tables' },
  { kind: 'awesome-prompts', label: 'awesome-chatgpt-prompts', hint: 'Indexes README.md prompt sections' },
  { kind: 'free-for-dev', label: 'free-for-dev', hint: 'Indexes README.md free service bullets' },
];

function ReposTab() {
  const [entries, setEntries] = useState<RepoRegistryEntry[]>(() => loadRepoRegistry());
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [inventory, setInventory] = useState(() => tier1Inventory());

  const refresh = () => {
    setEntries(loadRepoRegistry());
    setInventory(tier1Inventory());
  };

  const ingest = async () => {
    if (!url.trim() || busy) return;
    setBusy('ingest');
    setError('');
    setNote('');
    try {
      const entry = await ingestGitHubRepo(url.trim());
      setNote(`Indexed ${entry.name} (README ${entry.readme_chars ?? 0} chars, ${entry.top_level?.length ?? 0} top-level items). Read-only.`);
      setUrl('');
      refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy('');
    }
  };

  const indexCatalog = async (kind: CatalogKind) => {
    if (busy) return;
    setBusy(kind);
    setError('');
    setNote('');
    try {
      const res = await indexCatalogFromRepo(kind);
      setNote(`Indexed ${res.count} entries from ${res.repo}/${res.file}.`);
      refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-3">
      <div className="text-xs rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}>
        Zero-bloat ingestion: only README + top-level tree are fetched through the GitHub API/raw URLs (Bearer token from
        GITHUB_TOKEN env where available, or your saved Settings GitHub token). Nothing is cloned and no repo files are modified —
        writes require explicit confirmation and are not exposed here.
      </div>

      <div>
        <label style={labelStyle}>GitHub repository URL</label>
        <div className="flex flex-wrap gap-2">
          <input
            style={{ ...inputStyle, flex: 1, minWidth: 200 }}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/akashtyagi534-tech/public-apis"
          />
          <button style={btnStyle(true, busy === 'ingest')} disabled={!!busy} onClick={ingest}>
            <GitBranch size={12} /> {busy === 'ingest' ? 'Indexing…' : 'Ingest (read-only)'}
          </button>
        </div>
      </div>

      <div style={cardStyle} className="space-y-2">
        <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>Tier 1 catalog index</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div><span style={{ color: 'var(--color-text-tertiary)' }}>Repos: </span>{inventory.repos}</div>
          <div><span style={{ color: 'var(--color-text-tertiary)' }}>APIs: </span>{inventory.apis}</div>
          <div><span style={{ color: 'var(--color-text-tertiary)' }}>Prompts: </span>{inventory.prompts}</div>
          <div><span style={{ color: 'var(--color-text-tertiary)' }}>Free services: </span>{inventory.services}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {CATALOG_KINDS.map((c) => (
            <button key={c.kind} style={btnStyle(false, !!busy)} disabled={!!busy} onClick={() => indexCatalog(c.kind)} title={c.hint}>
              <Database size={12} /> {busy === c.kind ? 'Indexing…' : `Index ${c.label}`}
            </button>
          ))}
        </div>
        <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
          Indexing pulls a catalog file from the matching repo already in the registry (e.g. ingest your fork of public-apis first).
        </div>
      </div>

      {error && (
        <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--color-error)' }}>
          <XCircle size={13} /> {error}
        </div>
      )}
      {note && (
        <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--color-accent)' }}>
          <CheckCircle2 size={13} /> {note}
        </div>
      )}

      <div style={cardStyle} className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>repo_registry ({entries.length})</div>
          <button
            style={btnStyle()}
            onClick={() => {
              if (!window.confirm('Clear the local repository registry? Indexed catalogs are kept.')) return;
              clearRepoRegistry();
              refresh();
            }}
          >
            <Trash2 size={12} /> Clear
          </button>
        </div>
        {entries.map((e) => (
          <div key={e.name} className="rounded-lg p-2" style={{ background: 'var(--color-bg-tertiary)' }}>
            <div className="flex items-start justify-between gap-2">
              <div className="text-xs">
                <a href={e.repo_url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-accent)' }}>
                  {e.name}
                </a>
                <span style={{ color: 'var(--color-text-tertiary)' }}> · {e.default_branch} · indexed {fmtTime(Date.parse(e.last_indexed))}</span>
                <div style={{ color: 'var(--color-text-secondary)' }}>{e.purpose}</div>
                <div style={{ color: 'var(--color-text-tertiary)' }}>tags: {e.tags.join(', ') || 'none'}</div>
                <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)', wordBreak: 'break-all' }}>raw: {e.raw_base_url}</div>
              </div>
              <button
                style={btnStyle()}
                onClick={() => {
                  removeRepoFromRegistry(e.name);
                  refresh();
                }}
              >
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
        {entries.length === 0 && (
          <div className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>No repositories indexed yet. Paste a GitHub URL above.</div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 3-Tier Resolver                                                     */
/* ------------------------------------------------------------------ */

function ResolverTab() {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ResolutionResult | null>(null);
  const [error, setError] = useState('');
  const inventory = useMemo(() => tier1Inventory(), [result]);

  const run = async () => {
    if (!query.trim() || busy) return;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const res = await resolveWithThreeTiers(query.trim());
      setResult(res);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="text-xs rounded-lg p-2.5" style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)' }}>
        Strict order: Tier 1 local registry + catalogs → Tier 2 live search connectors → Tier 3 AI synthesis. Complex/coding/content
        requests go to synthesis using earlier tiers as context. Tier 2 and Tier 3 use your configured search connectors and AI
        provider, so they may consume API quota.
      </div>
      <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
        Tier 1 inventory — repos {inventory.repos} · APIs {inventory.apis} · prompts {inventory.prompts} · services {inventory.services}
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          style={{ ...inputStyle, flex: 1, minWidth: 200 }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g. currency exchange rate api · who won yesterday's match · write a reel script on AI agents"
          onKeyDown={(e) => {
            if (e.key === 'Enter') void run();
          }}
        />
        <button style={btnStyle(true, busy)} disabled={busy} onClick={() => void run()}>
          <Layers size={12} /> {busy ? 'Resolving…' : 'Resolve'}
        </button>
      </div>
      {error && (
        <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--color-error)' }}>
          <XCircle size={13} /> {error}
        </div>
      )}
      {result && (
        <div style={cardStyle} className="space-y-2">
          <div className="flex items-center gap-2 text-xs">
            <span
              className="px-1.5 py-0.5 rounded"
              style={{
                background: result.ok ? 'var(--color-accent)' : 'var(--color-error)',
                color: '#fff',
              }}
            >
              {result.ok ? 'Resolved' : 'Failed'} · Tier {result.tier}
            </span>
            <span style={{ color: 'var(--color-text-tertiary)' }}>{result.query}</span>
          </div>
          <div className="text-xs whitespace-pre-wrap" style={{ color: 'var(--color-text)' }}>{result.answer}</div>
          {result.sources.length > 0 && (
            <div className="text-[11px]" style={{ color: 'var(--color-text-secondary)' }}>
              <div className="font-medium mb-1" style={{ color: 'var(--color-text)' }}>Sources</div>
              {result.sources.map((s, i) => (
                <div key={i}>
                  [{s.kind}] {s.url ? (
                    <a href={s.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--color-accent)' }}>{s.title}</a>
                  ) : (
                    s.title
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
            <div className="font-medium mb-1" style={{ color: 'var(--color-text)' }}>Tier trace</div>
            {result.trace.map((t, i) => (
              <div key={i}>
                Tier {t.tier}: {t.ok ? 'ok' : 'failed'} · {t.detail} ({t.ms} ms)
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function JarvisUltraPanel() {
  const [tab, setTab] = useState<TabId>('saver');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              padding: '5px 10px',
              borderRadius: 8,
              fontSize: 12,
              cursor: 'pointer',
              background: tab === t.id ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
              color: tab === t.id ? '#fff' : 'var(--color-text-secondary)',
              border: '1px solid var(--color-border)',
            }}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'saver' && <DataSaverTab />}
      {tab === 'trends' && <TrendsTab />}
      {tab === 'swarm' && <SwarmTab />}
      {tab === 'local' && <LocalAiTab />}
      {tab === 'sentiment' && <SentimentTab />}
      {tab === 'repos' && <ReposTab />}
      {tab === 'resolver' && <ResolverTab />}
      <div className="text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
        JARVIS ULTRA modules · defaults kept in <Database size={10} className="inline" /> local storage · no API keys are stored here.
      </div>
    </div>
  );
}

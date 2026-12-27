import { useEffect, useState } from 'react';
import { ExternalLink, IndianRupee, Play, Plus, RefreshCw, Server, Trash2 } from 'lucide-react';
import type { AgentId } from '../lib/agents/registry';
import {
  addExternalConnector,
  createEmptyTreasurySummary,
  deleteExternalConnector,
  fetchTreasurySummary,
  listExternalConnectors,
  pingExternalConnector,
  recordVerifiedTreasuryEntry,
  runDailyTreasuryWorkLoop,
  updateTreasuryConfig,
  type ExternalConnector,
  type RentStatus,
  type TreasurySummary,
} from '../lib/treasury/treasuryClient';

export type TreasuryDashboardTabProps = {
  initialSummary?: TreasurySummary;
  initialConnectors?: ExternalConnector[];
};

const STATUS_STYLE: Record<RentStatus, { bg: string; border: string; text: string }> = {
  Paid: { bg: 'rgba(61,255,168,0.14)', border: 'rgba(61,255,168,0.45)', text: '#3dffa8' },
  Warning: { bg: 'rgba(255,197,49,0.14)', border: 'rgba(255,197,49,0.45)', text: '#ffc531' },
  Overdue: { bg: 'rgba(255,77,109,0.16)', border: 'rgba(255,77,109,0.5)', text: '#ff5c7c' },
};

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function TreasuryDashboardTab({ initialSummary, initialConnectors }: TreasuryDashboardTabProps) {
  const [summary, setSummary] = useState<TreasurySummary>(
    initialSummary ?? createEmptyTreasurySummary('Loading Railway Treasury ledger…'),
  );
  const [connectors, setConnectors] = useState<ExternalConnector[]>(initialConnectors ?? []);
  const [rentDraft, setRentDraft] = useState<string>(String(initialSummary?.monthlyRentInr ?? 2000));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Proof-verified revenue/task logger
  const [logAgent, setLogAgent] = useState<AgentId>('biz');
  const [logTitle, setLogTitle] = useState('');
  const [logProofId, setLogProofId] = useState('');
  const [logSourceUrl, setLogSourceUrl] = useState('');
  const [logEarned, setLogEarned] = useState('0');

  // External Server & API Connector
  const [connName, setConnName] = useState('');
  const [connUrl, setConnUrl] = useState('');
  const [connKind, setConnKind] = useState<'api' | 'webhook' | 'server'>('api');

  const refresh = async () => {
    setBusy(true);
    try {
      const [sum, conns] = await Promise.all([
        fetchTreasurySummary(),
        listExternalConnectors().catch(() => [] as ExternalConnector[]),
      ]);
      setSummary(sum);
      setRentDraft(String(sum.monthlyRentInr));
      setConnectors(conns);
      setError('');
    } catch (e) {
      setSummary((prev) => (prev.ok ? prev : createEmptyTreasurySummary(errMsg(e))));
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!initialSummary) {
      void refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSaveRent = async () => {
    const val = Number(rentDraft);
    if (!Number.isFinite(val) || val < 0) {
      setError('Enter a valid non-negative INR rent target.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const next = await updateTreasuryConfig({ monthlyRentInr: val });
      setSummary(next);
      setNotice(`Monthly rent target updated to ₹${next.monthlyRentInr.toFixed(0)}.`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunDailyLoop = async () => {
    setBusy(true);
    setError('');
    setNotice('Running live internet daily work loops for all 9 agents…');
    try {
      const res = await runDailyTreasuryWorkLoop();
      setSummary(res.summary);
      const okCount = res.results.filter((r) => r.ok).length;
      setNotice(`Daily loop finished: ${okCount}/${res.results.length} proof-verified deliverables saved.`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleLogVerified = async () => {
    setError('');
    setNotice('');
    if (!logTitle.trim()) {
      setError('Enter a description/title.');
      return;
    }
    setBusy(true);
    try {
      const earned = Math.max(0, Number(logEarned) || 0);
      const res = await recordVerifiedTreasuryEntry({
        agentId: logAgent,
        kind: earned > 0 ? 'revenue' : 'deliverable',
        title: logTitle.trim(),
        proofId: logProofId.trim() || undefined,
        sourceUrl: logSourceUrl.trim() || undefined,
        earnedInr: earned,
      });
      setSummary(res.summary);
      setLogTitle('');
      setLogProofId('');
      setLogSourceUrl('');
      setLogEarned('0');
      setNotice(`Verified & logged (Proof: ${res.proofId}).`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleAddConnector = async () => {
    setError('');
    setNotice('');
    if (!connName.trim() || !connUrl.trim()) {
      setError('Enter connector name and public http(s) URL.');
      return;
    }
    setBusy(true);
    try {
      const created = await addExternalConnector({
        name: connName.trim(),
        baseUrl: connUrl.trim(),
        kind: connKind,
      });
      setConnectors((prev) => [created, ...prev]);
      setConnName('');
      setConnUrl('');
      setNotice(`Connector "${created.name}" saved.`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePingConnector = async (c: ExternalConnector) => {
    setBusy(true);
    setError('');
    try {
      const res = await pingExternalConnector(c.baseUrl, 'sentinel');
      setNotice(`${c.name} responded HTTP ${res.status}${res.proofId ? ` (Proof ${res.proofId})` : ''}.`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteConnector = async (id: string) => {
    setBusy(true);
    try {
      const ok = await deleteExternalConnector(id);
      if (ok) setConnectors((prev) => prev.filter((c) => c.id !== id));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Overview */}
      <div className="sa-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="sa-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <b style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <IndianRupee size={14} aria-hidden /> Treasury &amp; Rent Dashboard ({summary.month})
          </b>
          <div className="sa-row" style={{ gap: 6 }}>
            <button type="button" className="sa-btn sm" disabled={busy} onClick={() => void refresh()}>
              <RefreshCw size={11} aria-hidden /> Refresh
            </button>
            <button type="button" className="sa-btn sm primary" disabled={busy} onClick={() => void handleRunDailyLoop()}>
              <Play size={11} aria-hidden /> Run Daily Work Loop
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, fontSize: 11.5 }}>
          <div style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.04)' }}>
            <div style={{ opacity: 0.7, fontSize: 10 }}>Monthly Rent Target</div>
            <b>₹{summary.monthlyRentInr.toFixed(0)}</b>
          </div>
          <div style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.04)' }}>
            <div style={{ opacity: 0.7, fontSize: 10 }}>Verified Earned</div>
            <b>₹{summary.totalEarnedInr.toFixed(0)} ({summary.rentCoveragePct}%)</b>
          </div>
          <div style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.04)' }}>
            <div style={{ opacity: 0.7, fontSize: 10 }}>Net Monthly Profit</div>
            <b style={{ color: summary.netProfitInr >= 0 ? '#3dffa8' : '#ffc531' }}>
              ₹{summary.netProfitInr.toFixed(0)}
            </b>
          </div>
          <div style={{ padding: 8, borderRadius: 8, background: 'rgba(255,255,255,0.04)' }}>
            <div style={{ opacity: 0.7, fontSize: 10 }}>Proof Logs / Leads</div>
            <b>{summary.proofLogsCount} proofs · {summary.totalLeads} leads</b>
          </div>
        </div>

        <div className="sa-row" style={{ gap: 6 }}>
          <input
            className="sa-in"
            type="number"
            min="0"
            value={rentDraft}
            onChange={(e) => setRentDraft(e.target.value)}
            placeholder="Monthly Rent (INR)"
            style={{ width: 140 }}
          />
          <button type="button" className="sa-btn sm" disabled={busy} onClick={() => void handleSaveRent()}>
            Update Rent Target
          </button>
        </div>

        {notice && <small style={{ color: '#3dffa8' }}>{notice}</small>}
        {error && <small className="sa-err">{error}</small>}
      </div>

      {/* 9-Agent Accountability Ledger */}
      <div className="sa-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <b style={{ fontSize: 12 }}>9-Agent Rent &amp; Verified Output Ledger</b>
        {summary.agents.map((ag) => {
          const st = STATUS_STYLE[ag.rentStatus];
          return (
            <div
              key={ag.agentId}
              style={{
                padding: 8,
                borderRadius: 9,
                background: 'rgba(255,255,255,0.035)',
                border: '1px solid rgba(255,255,255,0.09)',
                fontSize: 11,
              }}
            >
              <div className="sa-row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                <b style={{ fontSize: 12 }}>{ag.agentId.toUpperCase()}</b>
                <span
                  className="sa-badge"
                  style={{ background: st.bg, borderColor: st.border, color: st.text, fontSize: 9.5 }}
                >
                  {ag.rentStatus}
                </span>
              </div>
              <div style={{ opacity: 0.72, fontSize: 10, marginTop: 2 }}>{ag.role}</div>
              <div style={{ marginTop: 4 }}>
                Tasks: <b>{ag.tasksCompleted}</b> · Live Net: <b>{ag.liveInternetTasks}</b> · Leads:{' '}
                <b>{ag.leadsFound}</b> · Earned: <b>₹{ag.earnedInr.toFixed(0)}/₹{ag.rentShareInr.toFixed(0)}</b>
              </div>
              {ag.tasksCompleted === 0 && ag.earnedInr === 0 && (
                <div style={{ color: '#ffc531', fontSize: 10, marginTop: 2 }}>
                  0 tasks / ₹0 earned — Blocker: {ag.lastBlocker || 'No verified execution yet.'}
                </div>
              )}
              {ag.deliverables.length > 0 && (
                <details style={{ marginTop: 4, fontSize: 10.5 }}>
                  <summary style={{ cursor: 'pointer', opacity: 0.85 }}>
                    Verified Deliverables ({ag.deliverables.length})
                  </summary>
                  {ag.deliverables.slice().reverse().map((d) => (
                    <div key={d.id} style={{ padding: '4px 0', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                      <b>{d.title}</b> <span style={{ opacity: 0.65 }}>({d.proofId})</span>
                      {d.sourceUrl && (
                        <a
                          href={d.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: '#22e6ff', marginLeft: 6, display: 'inline-flex', alignItems: 'center', gap: 2 }}
                        >
                          Source <ExternalLink size={9} aria-hidden />
                        </a>
                      )}
                    </div>
                  ))}
                </details>
              )}
            </div>
          );
        })}
      </div>

      {/* Log Verified Revenue / Receipt (Zero-Lying) */}
      <div className="sa-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <b style={{ fontSize: 12 }}>Log Proof-Verified Revenue / Deliverable</b>
        <small style={{ opacity: 0.72, fontSize: 10 }}>
          Anti-lying check enforced: ₹ revenue requires a real receipt/proofId. Unbacked claims are rejected.
        </small>
        <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <select className="sa-in" value={logAgent} onChange={(e) => setLogAgent(e.target.value as AgentId)}>
            {summary.agents.map((a) => (
              <option key={a.agentId} value={a.agentId}>{a.agentId.toUpperCase()}</option>
            ))}
          </select>
          <input
            className="sa-in"
            type="number"
            min="0"
            value={logEarned}
            onChange={(e) => setLogEarned(e.target.value)}
            placeholder="₹ Earned"
            style={{ width: 92 }}
          />
          <input
            className="sa-in"
            value={logProofId}
            onChange={(e) => setLogProofId(e.target.value)}
            placeholder="Receipt / Proof ID"
            style={{ flex: 1, minWidth: 120 }}
          />
        </div>
        <input
          className="sa-in"
          value={logTitle}
          onChange={(e) => setLogTitle(e.target.value)}
          placeholder="Deliverable or client invoice title"
        />
        <input
          className="sa-in"
          value={logSourceUrl}
          onChange={(e) => setLogSourceUrl(e.target.value)}
          placeholder="Verified public URL (optional for receipts)"
        />
        <button type="button" className="sa-btn sm" disabled={busy} onClick={() => void handleLogVerified()}>
          Record Verified Entry
        </button>
      </div>

      {/* External Server & API Connector */}
      <div className="sa-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <b style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Server size={13} aria-hidden /> External Server &amp; API Connector
        </b>
        <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input
            className="sa-in"
            value={connName}
            onChange={(e) => setConnName(e.target.value)}
            placeholder="Connector name"
            style={{ flex: 1, minWidth: 110 }}
          />
          <select className="sa-in" value={connKind} onChange={(e) => setConnKind(e.target.value as 'api' | 'webhook' | 'server')}>
            <option value="api">API</option>
            <option value="webhook">Webhook</option>
            <option value="server">Server</option>
          </select>
        </div>
        <div className="sa-row" style={{ gap: 6 }}>
          <input
            className="sa-in"
            value={connUrl}
            onChange={(e) => setConnUrl(e.target.value)}
            placeholder="https://api.example.com/..."
            style={{ flex: 1 }}
          />
          <button type="button" className="sa-btn sm" disabled={busy} onClick={() => void handleAddConnector()}>
            <Plus size={12} aria-hidden /> Add
          </button>
        </div>
        {connectors.length === 0 ? (
          <small style={{ opacity: 0.65, fontSize: 10.5 }}>No external connectors added yet.</small>
        ) : (
          connectors.map((c) => (
            <div key={c.id} className="sa-row" style={{ justifyContent: 'space-between', fontSize: 11, gap: 6 }}>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <b>{c.name}</b> ({c.kind}) · {c.baseUrl}
              </span>
              <div className="sa-row" style={{ gap: 4 }}>
                <button type="button" className="sa-btn sm" disabled={busy} onClick={() => void handlePingConnector(c)}>
                  Ping
                </button>
                <button type="button" className="sa-btn sm danger" disabled={busy} onClick={() => void handleDeleteConnector(c.id)}>
                  <Trash2 size={11} aria-hidden />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

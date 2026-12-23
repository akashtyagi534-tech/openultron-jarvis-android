import { useCallback, useEffect, useState } from 'react';
import { BarChart3, Cpu, HeartPulse, Moon, Scale, ShieldCheck, Sun, Trash2 } from 'lucide-react';
import {
  PROVIDERS,
  checkAllProvidersHealth,
  compareModels,
  type ModelCompareResult,
  type Provider,
  type ProviderHealthResult,
  type RoutingMode,
} from '../lib/ai/router';
import {
  AI_TELEMETRY_EVENT,
  clearModelTelemetry,
  summarizeModelTelemetry,
} from '../lib/ai/telemetry';
import {
  EXTENDED_PREFS_EVENT,
  loadExtendedPrefs,
  saveExtendedPrefs,
  type ExtendedJarvisPrefs,
} from '../lib/jarvis-prefs';
import { SPECIALIST_ROLE_LIST } from '../lib/agents/specialistRoles';
import { Section, Toggle, msg } from './superagent/ui';

/**
 * JARVIS ULTRA Phase 1 — Central AI Model Manager:
 *  - Auto Complexity Routing (`auto` / `fast` / `powerful`)
 *  - Claim Verification / Fact-Check toggle
 *  - Light / Dark Appearance toggle (default Dark Blueprint HUD preserved)
 *  - Multi-Model Side-by-Side Comparison & Evaluation runner
 *  - Real-time Usage / Latency / Tokens / Error / Cost telemetry table
 *  - 6 Callable Specialist Sub-Roles overview (all 9 core agents stay unrestricted)
 */
export function AiModelManagerCard() {
  const [ext, setExt] = useState<ExtendedJarvisPrefs>(loadExtendedPrefs);
  const [stats, setStats] = useState(() => summarizeModelTelemetry());
  const [cmpPrompt, setCmpPrompt] = useState('');
  const [cmpRows, setCmpRows] = useState<ModelCompareResult[]>([]);
  const [cmpBusy, setCmpBusy] = useState(false);
  const [healthRows, setHealthRows] = useState<ProviderHealthResult[]>([]);
  const [healthBusy, setHealthBusy] = useState(false);
  const [err, setErr] = useState('');

  const sync = useCallback(() => {
    setExt(loadExtendedPrefs());
    setStats(summarizeModelTelemetry());
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener(EXTENDED_PREFS_EVENT, sync);
    window.addEventListener(AI_TELEMETRY_EVENT, sync);
    return () => {
      window.removeEventListener(EXTENDED_PREFS_EVENT, sync);
      window.removeEventListener(AI_TELEMETRY_EVENT, sync);
    };
  }, [sync]);

  const setRouting = (aiRoutingMode: RoutingMode) => {
    setExt(saveExtendedPrefs({ aiRoutingMode }));
  };

  const toggleAppearance = () => {
    const next = ext.appearance === 'dark' ? 'light' : 'dark';
    setExt(saveExtendedPrefs({ appearance: next }));
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.appearance = next;
    }
  };

  const runHealthCheck = async () => {
    setErr('');
    setHealthBusy(true);
    try {
      const rows = await checkAllProvidersHealth();
      setHealthRows(rows);
      if (!rows.length) setErr('Health check ke liye pehle kam se kam 1 API key add karo.');
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setHealthBusy(false);
    }
  };

  const runCompare = async () => {
    const q = cmpPrompt.trim();
    if (!q) return;
    setErr('');
    setCmpBusy(true);
    try {
      const rows = await compareModels(q, { routingMode: ext.aiRoutingMode, maxProviders: 3 });
      setCmpRows(rows);
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setCmpBusy(false);
    }
  };

  return (
    <Section
      title="AI Model Manager & Telemetry (JARVIS ULTRA)"
      hint="8 providers supported (Free tiers marked). Auto routing picks Fast models for simple queries and Powerful models for coding/audit/research."
    >
      <div className="sa-card hot" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {/* Routing Mode */}
        <div>
          <b style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <Cpu size={14} aria-hidden /> Automatic Model Selection
          </b>
          <div className="sa-chips" style={{ marginTop: 6 }}>
            {(['auto', 'fast', 'powerful'] as RoutingMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={ext.aiRoutingMode === mode ? 'sa-chip on' : 'sa-chip'}
                onClick={() => setRouting(mode)}
              >
                {mode === 'auto' ? 'Auto (Complexity)' : mode === 'fast' ? 'Fast Only' : 'Powerful Only'}
              </button>
            ))}
          </div>
        </div>

        {/* Claim Verification & Appearance */}
        <Toggle
          checked={ext.verifyClaims}
          onChange={(verifyClaims) => setExt(saveExtendedPrefs({ verifyClaims }))}
          label="Verify risky factual claims"
          hint="Numbers, dates, versions, pricing ya legal claims par secondary fast fact-check warning jodega."
        />

        <div className="sa-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <span style={{ fontSize: 12, opacity: 0.85 }}>
            Interface Theme: <b>{ext.appearance === 'light' ? 'Light' : 'Dark (Blueprint HUD)'}</b>
          </span>
          <button type="button" className="sa-btn sm" onClick={toggleAppearance}>
            {ext.appearance === 'light' ? <Moon size={13} aria-hidden /> : <Sun size={13} aria-hidden />}
            Switch to {ext.appearance === 'light' ? 'Dark' : 'Light'}
          </button>
        </div>

        {/* Supported Providers Matrix (Free vs Paid clearly labeled) */}
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
          <div className="sa-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <b style={{ fontSize: 12 }}>Supported Providers ({Object.keys(PROVIDERS).length})</b>
            <button type="button" className="sa-btn sm" disabled={healthBusy} onClick={() => void runHealthCheck()}>
              <HeartPulse size={12} aria-hidden /> {healthBusy ? 'Checking…' : 'Check Key Health'}
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
            {(Object.keys(PROVIDERS) as Provider[]).map((p) => {
              const info = PROVIDERS[p];
              return (
                <span key={p} className={`sa-badge ${info.hasFreeTier ? 'on' : ''}`} style={{ fontSize: 10 }}>
                  {info.name} · {info.hasFreeTier ? 'FREE' : 'PAID'}
                </span>
              );
            })}
          </div>
          {healthRows.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 6 }}>
              {healthRows.map((h) => (
                <small key={h.id} className={h.ok ? 'sa-ok' : 'sa-err'} style={{ fontSize: 11 }}>
                  {h.ok ? '●' : '✕'} <b>{h.name}</b>: {h.ok ? `OK (${h.latencyMs}ms)` : `${h.error || 'Failed'} (${h.latencyMs}ms)`}
                </small>
              ))}
            </div>
          )}
        </div>

        {/* Multi-Model Side-by-Side Comparison */}
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <Scale size={13} aria-hidden /> Compare Models Side-by-Side
          </b>
          <div className="sa-row" style={{ gap: 6 }}>
            <input
              className="sa-in"
              style={{ flex: 1, minWidth: 130 }}
              value={cmpPrompt}
              onChange={(e) => setCmpPrompt(e.target.value)}
              placeholder="e.g. Compare SQLite vs IndexedDB for Android"
            />
            <button type="button" className="sa-btn sm primary" disabled={cmpBusy || !cmpPrompt.trim()} onClick={() => void runCompare()}>
              {cmpBusy ? 'Comparing…' : 'Compare'}
            </button>
          </div>
          {err && <p className="sa-err" style={{ margin: 0 }}>{err}</p>}
          {cmpRows.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {cmpRows.map((r) => (
                <div key={r.provider} style={{ padding: '7px 9px', borderRadius: 8, background: 'rgba(255,255,255,0.05)', fontSize: 11.5 }}>
                  <div className="sa-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <b>{r.name} ({r.model})</b>
                    <span className="sa-badge on" style={{ fontSize: 9.5 }}>
                      {r.ok ? `Score ${r.score} · ${r.latencyMs}ms · ~${r.tokens} tok` : 'FAILED'}
                    </span>
                  </div>
                  <p style={{ margin: '4px 0 0', opacity: 0.88, whiteSpace: 'pre-wrap' }}>
                    {r.ok ? r.text.slice(0, 320) : r.error}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Live Telemetry Summary */}
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
          <div className="sa-row" style={{ justifyContent: 'space-between' }}>
            <b style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
              <BarChart3 size={13} aria-hidden /> Usage, Latency & Cost
            </b>
            {stats.totalCalls > 0 && (
              <button type="button" className="sa-btn sm danger" onClick={clearModelTelemetry}>
                <Trash2 size={11} aria-hidden /> Reset
              </button>
            )}
          </div>
          <small style={{ display: 'block', opacity: 0.8, marginTop: 4 }}>
            Calls: <b>{stats.totalCalls}</b> · Errors: <b>{stats.totalErrors}</b> · Avg: <b>{stats.avgLatencyMs}ms</b> · Tokens: <b>{stats.totalTokens}</b> · Est Cost: <b>${stats.totalCostUsd.toFixed(4)}</b>
          </small>
          {stats.byProvider.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 5 }}>
              {stats.byProvider.map((p) => (
                <small key={p.provider} style={{ fontSize: 11, opacity: 0.82 }}>
                  • <b>{p.provider.toUpperCase()}</b>: {p.calls} calls ({p.errors} err) · {p.avgLatencyMs}ms · ~{p.totalTokens} tok · ${p.totalCostUsd.toFixed(4)}
                </small>
              ))}
            </div>
          )}
        </div>

        {/* 6 Callable Specialist Sub-Roles */}
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
          <b style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <ShieldCheck size={13} aria-hidden /> 6 Specialist Sub-Roles (+ 9 Unrestricted Core Agents)
          </b>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 5 }}>
            {SPECIALIST_ROLE_LIST.map((r) => (
              <span key={r.id} className="sa-badge" style={{ fontSize: 10 }} title={r.responsibility}>
                {r.name.replace(' Specialist', '')} → {r.hostAgent.toUpperCase()} ({r.preferredRouting})
              </span>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

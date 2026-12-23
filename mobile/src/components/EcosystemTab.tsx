/**
 * JARVIS ULTRA Phase 7 — Ecosystem Tab (`Plugins & Graph` | `Smart Home` | `Benchmarks`).
 */
import { useState } from 'react';
import { Gauge, Home, Network, Play, Puzzle } from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import {
  loadCustomSkills,
  runCustomSkill,
  saveCustomSkills,
  validateCustomSkill,
  type CustomSkill,
  type CustomSkillActionKind,
} from '../lib/ecosystem/customSkills';
import { buildLocalKnowledgeGraph, type GraphNodeKind } from '../lib/ecosystem/knowledgeGraph';
import { HA_TOKEN_KEY, HA_URL_KEY, callHomeService, fetchHomeEntities, type HaEntity } from '../lib/ecosystem/smartHome';
import { runBenchmarkSuite, type BenchmarkRunRow } from '../lib/ecosystem/benchmark';
import { SecureKeys } from '../lib/secure-keys';
import { ConfirmButton, Section, msg } from './superagent/ui';

type SubTab = 'plugins' | 'home' | 'bench';

const NODE_COLORS: Record<GraphNodeKind, string> = {
  hub: '#22d3ee',
  task: '#f59e0b',
  rule: '#a855f7',
  habit: '#4ade80',
  plan: '#38bdf8',
  post: '#f472b6',
  skill: '#fb923c',
};

export function EcosystemTab() {
  useLang();
  const [sub, setSub] = useState<SubTab>(() => {
    const s = localStorage.getItem('ultron.eco.sub');
    return s === 'home' || s === 'bench' ? s : 'plugins';
  });
  const pick = (s: SubTab) => {
    setSub(s);
    try {
      localStorage.setItem('ultron.eco.sub', s);
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="sa">
      <div className="sa-chips" role="tablist" aria-label={bi('Ecosystem', 'Ecosystem')}>
        <button type="button" className={sub === 'plugins' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('plugins')}>
          <Puzzle size={13} aria-hidden /> Plugins & Graph
        </button>
        <button type="button" className={sub === 'home' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('home')}>
          <Home size={13} aria-hidden /> Smart Home
        </button>
        <button type="button" className={sub === 'bench' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('bench')}>
          <Gauge size={13} aria-hidden /> Benchmarks
        </button>
      </div>
      {sub === 'plugins' && <PluginsGraphView />}
      {sub === 'home' && <SmartHomeView />}
      {sub === 'bench' && <BenchmarksView />}
    </div>
  );
}

function PluginsGraphView() {
  const [skills, setSkills] = useState<CustomSkill[]>(loadCustomSkills);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState('');
  const [kind, setKind] = useState<CustomSkillActionKind>('enqueue_task');
  const [target, setTarget] = useState('');
  const [payload, setPayload] = useState('{{input}}');
  const [testInput, setTestInput] = useState('demo');
  const [graphVer, setGraphVer] = useState(0);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const graph = buildLocalKnowledgeGraph();
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  void graphVer;

  const addSkill = () => {
    setErr('');
    const check = validateCustomSkill({ name, actionKind: kind, target, payloadTemplate: payload });
    if (!check.ok) {
      setErr(check.error || 'Invalid skill.');
      return;
    }
    const s: CustomSkill = {
      id: `sk-${Date.now()}`,
      name: name.trim(),
      triggerPhrase: trigger.trim(),
      enabled: true,
      actionKind: kind,
      target: target.trim(),
      payloadTemplate: payload.trim(),
      requiresConfirm: kind === 'webhook_post',
      created: Date.now(),
    };
    const next = [s, ...skills];
    saveCustomSkills(next);
    setSkills(next);
    setName('');
    setTrigger('');
    setTarget('');
    setGraphVer((v) => v + 1);
    setNote(`Saved declarative skill "${s.name}".`);
  };

  return (
    <Section
      title={bi('Declarative Skill Builder & Knowledge Graph', 'Custom Plugins & Knowledge Graph')}
      hint={bi('Safe declarative action schemas only (zero eval / dynamic code execution). Graph links tasks, rules, habits, learning plans, posts & skills.', 'Safe custom skills (bina eval/risky code ke) + live SVG Knowledge Graph.')}
    >
      <div className="sa-card">
        <input className="sa-in" placeholder="Skill name…" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="sa-grid2">
          <select className="sa-select" value={kind} onChange={(e) => setKind(e.target.value as CustomSkillActionKind)}>
            <option value="enqueue_task">Queue Task</option>
            <option value="speak_prompt">AI Prompt</option>
            <option value="open_url">Open URL</option>
            <option value="webhook_get">Webhook GET</option>
            <option value="webhook_post">Webhook POST (confirm)</option>
          </select>
          <input className="sa-in" placeholder="Trigger phrase (opt)" value={trigger} onChange={(e) => setTrigger(e.target.value)} />
        </div>
        <input className="sa-in" placeholder="Target URL (for URL/webhook)…" value={target} onChange={(e) => setTarget(e.target.value)} />
        <input className="sa-in" placeholder="Payload / prompt template (supports {{input}})" value={payload} onChange={(e) => setPayload(e.target.value)} />
        <div className="sa-row">
          <button type="button" className="sa-btn sm primary" onClick={addSkill}>Save Skill</button>
          <input className="sa-in" style={{ maxWidth: 120 }} placeholder="Test input" value={testInput} onChange={(e) => setTestInput(e.target.value)} />
        </div>

        {skills.map((s) => (
          <div key={s.id} className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <div className="sa-item-head">
              <b>{s.name} ({s.actionKind})</b>
              <div className="sa-row">
                {s.requiresConfirm ? (
                  <ConfirmButton
                    className="sa-btn sm primary"
                    label="Run"
                    confirm="Confirm POST"
                    onConfirm={() => void runCustomSkill(s, testInput).then(setNote).catch((e) => setErr(msg(e)))}
                  />
                ) : (
                  <button type="button" className="sa-btn sm primary" onClick={() => void runCustomSkill(s, testInput).then(setNote).catch((e) => setErr(msg(e)))}>
                    <Play size={11} aria-hidden /> Run
                  </button>
                )}
                <button type="button" className="sa-btn sm danger" onClick={() => { const n = skills.filter((x) => x.id !== s.id); saveCustomSkills(n); setSkills(n); setGraphVer((v) => v + 1); }}>Del</button>
              </div>
            </div>
          </div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <div className="sa-item-head">
          <small><b><Network size={12} aria-hidden /> Local Knowledge Graph ({graph.nodes.length} nodes · {graph.edges.length} edges)</b></small>
          <button type="button" className="sa-btn sm" onClick={() => setGraphVer((v) => v + 1)}>Refresh</button>
        </div>
        <svg viewBox="0 0 320 240" style={{ width: '100%', maxHeight: 240, background: 'rgba(0,0,0,0.28)', borderRadius: 10 }}>
          {graph.edges.map((e, i) => {
            const a = byId.get(e.from);
            const b = byId.get(e.to);
            if (!a || !b) return null;
            return (
              <line
                key={i}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={e.reason === 'keyword' ? '#f59e0b' : 'rgba(34,211,238,0.35)'}
                strokeWidth={e.reason === 'keyword' ? 1.5 : 1}
              />
            );
          })}
          {graph.nodes.map((n) => (
            <g key={n.id}>
              <circle cx={n.x} cy={n.y} r={n.kind === 'hub' ? 16 : 7} fill={NODE_COLORS[n.kind]} />
              <text x={n.x} y={n.y + (n.kind === 'hub' ? 3 : 16)} textAnchor="middle" fill="#e2e8f0" fontSize={n.kind === 'hub' ? 7 : 6}>
                {n.label}
              </text>
            </g>
          ))}
        </svg>

        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

function SmartHomeView() {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [entities, setEntities] = useState<HaEntity[]>([]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const saveCreds = async () => {
    setErr('');
    try {
      if (url.trim()) await SecureKeys.set({ key: HA_URL_KEY, value: url.trim() });
      if (token.trim()) await SecureKeys.set({ key: HA_TOKEN_KEY, value: token.trim() });
      setUrl('');
      setToken('');
      setNote('Home Assistant credentials saved in Keystore.');
    } catch (e) {
      setErr(msg(e));
    }
  };

  const load = async () => {
    setErr('');
    try {
      const list = await fetchHomeEntities();
      setEntities(list);
      setNote(`Loaded ${list.length} entities.`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section title={bi('Smart Home / IoT (Home Assistant)', 'Smart Home (Home Assistant)')} hint={bi('Opt-in LAN/HTTPS REST connector. Token stays in Keystore; every device toggle requires Sentinel 2-step Confirm.', 'Opt-in Home Assistant REST API; token Keystore me aur har toggle Sentinel confirmed.')}>
      <div className="sa-card">
        <input className="sa-in" placeholder="http://homeassistant.local:8123" value={url} onChange={(e) => setUrl(e.target.value)} />
        <input className="sa-in" type="password" placeholder="Long-Lived Access Token" value={token} onChange={(e) => setToken(e.target.value)} />
        <div className="sa-row">
          <button type="button" className="sa-btn sm" onClick={() => void saveCreds()}>Save Credentials</button>
          <button type="button" className="sa-btn sm primary" onClick={() => void load()}>Load Devices</button>
        </div>
        {entities.map((e) => (
          <div key={e.entityId} className="sa-item-head" style={{ fontSize: 12 }}>
            <span><b>{e.friendlyName}</b> ({e.state})</span>
            <ConfirmButton
              className="sa-btn sm danger"
              label={e.domain === 'lock' ? 'Toggle Lock' : 'Toggle'}
              confirm="Confirm Action"
              onConfirm={() =>
                void callHomeService(
                  e.domain,
                  e.domain === 'lock' ? (e.state === 'locked' ? 'unlock' : 'lock') : 'toggle',
                  e.entityId,
                )
                  .then(() => { setNote(`Toggled ${e.friendlyName}`); void load(); })
                  .catch((er) => setErr(msg(er)))
              }
            />
          </div>
        ))}
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

function BenchmarksView() {
  const [rows, setRows] = useState<BenchmarkRunRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      setRows(await runBenchmarkSuite());
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={bi('AI Model Benchmark Suite', 'AI Benchmark Suite')} hint={bi('Runs Math, Strict JSON & Hinglish prompts across up to 3 configured providers using real latency & deterministic pass checks.', 'Math, JSON aur Hinglish benchmark — real latency aur accuracy comparison.')}>
      <div className="sa-card">
        <button type="button" className="sa-btn primary" disabled={busy} onClick={() => void run()}>
          {busy ? 'Benchmarking…' : 'Run 3-Prompt Benchmark'}
        </button>
        {err && <p className="sa-err">{err}</p>}
        {rows.map((r, i) => (
          <div key={i} className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <div className="sa-item-head">
              <b>{r.promptLabel} · {r.provider} ({r.model})</b>
              <span className={`sa-badge ${r.passed ? 'on' : ''}`}>{r.passed ? 'PASS' : 'FAIL'} · {r.latencyMs}ms</span>
            </div>
            <small className="sa-hint">{r.preview}</small>
          </div>
        ))}
      </div>
    </Section>
  );
}

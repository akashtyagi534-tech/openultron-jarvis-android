import { useCallback, useEffect, useState } from 'react';
import { Database, Pin, Search, Trash2 } from 'lucide-react';
import { AGENT_IDS, type AgentId } from '../lib/agents/registry';
import {
  clearAgentMemories,
  listAgentMemories,
  type AgentMemoryRow,
} from '../lib/agents/agentMemory';
import {
  PERMANENT_MEMORY_EVENT,
  deletePermanentMemory,
  listPermanentMemories,
  savePermanentMemory,
  type PermanentMemoryRow,
} from '../lib/memory/permanentMemory';
import {
  PROJECT_LOGS_EVENT,
  listProjectStatusLogs,
  type ProjectStatusLogRow,
} from '../lib/agent/projectDelegator';
import { Section, msg } from './superagent/ui';

type MemScope = 'permanent' | 'agent' | 'projects';

/**
 * Unified Memory Manager across:
 *  - Permanent Pinned Memory (`permanent_memory`, never evicted)
 *  - Per-Agent Adaptive Memory (`agent_memory`, all 9 agents incl. Hacker & Dilruba)
 *  - Project Status Logs (`project_status_logs`, AntiGravity / AI Studio)
 *
 * Complements BrainTab's existing Shared Core Memory (`memories`) editor without removing it.
 */
export function MemoryManagerCard() {
  const [scope, setScope] = useState<MemScope>('permanent');
  const [agentFilter, setAgentFilter] = useState<AgentId>('jarvis');
  const [query, setQuery] = useState('');
  const [permRows, setPermRows] = useState<PermanentMemoryRow[]>([]);
  const [agentRows, setAgentRows] = useState<AgentMemoryRow[]>([]);
  const [projRows, setProjRows] = useState<ProjectStatusLogRow[]>([]);
  const [newPin, setNewPin] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const [pm, am, pl] = await Promise.all([
        listPermanentMemories(100),
        listAgentMemories(agentFilter, 40),
        listProjectStatusLogs('', 40),
      ]);
      setPermRows(pm);
      setAgentRows(am);
      setProjRows(pl);
    } catch (ex) {
      setErr(msg(ex));
    }
  }, [agentFilter]);

  useEffect(() => {
    void load();
    const onEv = () => void load();
    window.addEventListener(PERMANENT_MEMORY_EVENT, onEv);
    window.addEventListener(PROJECT_LOGS_EVENT, onEv);
    return () => {
      window.removeEventListener(PERMANENT_MEMORY_EVENT, onEv);
      window.removeEventListener(PROJECT_LOGS_EVENT, onEv);
    };
  }, [load]);

  const addPin = async () => {
    const clean = newPin.trim();
    if (!clean) return;
    setErr('');
    setNote('');
    try {
      await savePermanentMemory({ content: clean, agentId: 'all' });
      setNewPin('');
      setNote('Pinned permanent memory saved (never evicted).');
      await load();
    } catch (ex) {
      setErr(msg(ex));
    }
  };

  const q = query.trim().toLowerCase();
  const filteredPerm = permRows.filter((r) => !q || r.content.toLowerCase().includes(q));
  const filteredAgent = agentRows.filter(
    (r) => !q || r.title.toLowerCase().includes(q) || r.body.toLowerCase().includes(q),
  );
  const filteredProj = projRows.filter(
    (r) => !q || r.project.toLowerCase().includes(q) || r.statusSummary.toLowerCase().includes(q),
  );

  return (
    <Section
      title="Unified Memory Manager"
      hint="Permanent pinned facts, per-agent adaptive memory (9 agents), aur AntiGravity / AI Studio project logs ek jagah manage karo."
    >
      <div className="sa-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="sa-chips">
          <button type="button" className={scope === 'permanent' ? 'sa-chip on' : 'sa-chip'} onClick={() => setScope('permanent')}>
            <Pin size={12} aria-hidden /> Permanent ({permRows.length})
          </button>
          <button type="button" className={scope === 'agent' ? 'sa-chip on' : 'sa-chip'} onClick={() => setScope('agent')}>
            <Database size={12} aria-hidden /> Agent ({agentRows.length})
          </button>
          <button type="button" className={scope === 'projects' ? 'sa-chip on' : 'sa-chip'} onClick={() => setScope('projects')}>
            Projects ({projRows.length})
          </button>
        </div>

        <div className="sa-row" style={{ gap: 6 }}>
          <Search size={13} aria-hidden style={{ opacity: 0.7 }} />
          <input
            className="sa-in"
            style={{ flex: 1 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter memories…"
          />
        </div>

        {err && <p className="sa-err" style={{ margin: 0 }}>{err}</p>}
        {note && <p className="sa-ok" style={{ margin: 0 }}>{note}</p>}

        {scope === 'permanent' && (
          <>
            <div className="sa-row" style={{ gap: 6 }}>
              <input
                className="sa-in"
                style={{ flex: 1 }}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder="Add pinned permanent fact…"
              />
              <button type="button" className="sa-btn sm primary" disabled={!newPin.trim()} onClick={() => void addPin()}>
                Pin
              </button>
            </div>
            {filteredPerm.length === 0 ? (
              <small style={{ opacity: 0.7 }}>Abhi koi permanent pinned memory nahi hai.</small>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredPerm.slice(0, 20).map((r) => (
                  <div key={r.id} className="sa-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <small style={{ flex: 1, fontSize: 12 }}>
                      <Pin size={10} aria-hidden style={{ verticalAlign: -1, marginRight: 4 }} />
                      {r.content}
                    </small>
                    <button
                      type="button"
                      className="sa-btn sm danger"
                      aria-label="Delete pinned memory"
                      onClick={() => void deletePermanentMemory(r.id).then(load)}
                    >
                      <Trash2 size={11} aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {scope === 'agent' && (
          <>
            <div className="sa-row" style={{ justifyContent: 'space-between', gap: 6 }}>
              <select
                className="sa-select"
                value={agentFilter}
                onChange={(e) => setAgentFilter(e.target.value as AgentId)}
              >
                {AGENT_IDS.map((id) => (
                  <option key={id} value={id}>
                    {id.toUpperCase()}
                  </option>
                ))}
              </select>
              {agentRows.length > 0 && (
                <button
                  type="button"
                  className="sa-btn sm danger"
                  onClick={() => void clearAgentMemories(agentFilter).then(load)}
                >
                  Clear {agentFilter.toUpperCase()}
                </button>
              )}
            </div>
            {filteredAgent.length === 0 ? (
              <small style={{ opacity: 0.7 }}>Is agent ki adaptive memory abhi khali hai.</small>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {filteredAgent.slice(0, 15).map((r) => (
                  <small key={r.id} style={{ fontSize: 11.5, opacity: 0.88 }}>
                    • <b>[{r.kind}]</b> {r.title}
                  </small>
                ))}
              </div>
            )}
          </>
        )}

        {scope === 'projects' && (
          <>
            {filteredProj.length === 0 ? (
              <small style={{ opacity: 0.7 }}>Abhi koi project status log saved nahi hai.</small>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredProj.slice(0, 15).map((r) => (
                  <div key={r.id} style={{ fontSize: 11.5, opacity: 0.9 }}>
                    <b>{r.project}</b> ({r.targetApp}) — {r.statusSummary}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Section>
  );
}

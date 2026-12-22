import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { getAgent, loadAgents } from '../lib/agents/registry';
import {
  AGENT_WORKSPACE_EVENT,
  clearAgentBoard,
  listAgentBoard,
  postAgentBoard,
  type AgentBoardEntry,
  type AgentBoardKind,
} from '../lib/agents/workspaceStore';
import { handleBossInterrupt } from '../lib/agents/warRoom';
import { Section } from './superagent/ui';

const KIND_FILTERS: Array<{ id: 'all' | AgentBoardKind; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'standup', label: 'Standup' },
  { id: 'cocreate', label: 'Co-Create' },
  { id: 'meeting', label: 'Boss & Meet' },
  { id: 'task_update', label: 'Tasks' },
  { id: 'safety', label: 'Sentinel' },
];

export function AgentBoardView() {
  const agents = loadAgents();
  const [entries, setEntries] = useState<AgentBoardEntry[]>([]);
  const [filter, setFilter] = useState<'all' | AgentBoardKind>('all');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const rows = await listAgentBoard({ limit: 80 }).catch(() => [] as AgentBoardEntry[]);
    setEntries(rows);
  }, []);

  useEffect(() => {
    void load();
    const onWs = () => void load();
    window.addEventListener(AGENT_WORKSPACE_EVENT, onWs);
    return () => window.removeEventListener(AGENT_WORKSPACE_EVENT, onWs);
  }, [load]);

  const postAndDiscuss = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    setBusy(true);
    try {
      await handleBossInterrupt(text, { sessionId: 'board' });
      await load();
    } catch {
      await postAgentBoard({ sessionId: 'board', agentId: 'boss', kind: 'note', message: text });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const visible = filter === 'all' ? entries : entries.filter((r) => r.kind === filter);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Section title="Shared Agent Board (Hangout & Transcripts)">
        <div className="sa-row" style={{ flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
          {KIND_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className="sa-btn sm"
              style={{
                background: filter === f.id ? '#22e6ff' : undefined,
                color: filter === f.id ? '#021018' : undefined,
              }}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
          {entries.length > 0 && (
            <button
              type="button"
              className="sa-btn sm danger"
              style={{ marginLeft: 'auto' }}
              onClick={() => void clearAgentBoard('').then(load)}
            >
              <Trash2 size={11} aria-hidden /> Clear Board
            </button>
          )}
        </div>

        <form onSubmit={(e) => void postAndDiscuss(e)} className="sa-row" style={{ marginBottom: 10 }}>
          <input
            className="sa-in"
            style={{ flex: 1 }}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Board par note daalo ya kisi agent ko address karo…"
          />
          <button type="submit" className="sa-btn sm" disabled={busy}>
            <Send size={13} aria-hidden /> Post
          </button>
        </form>

        {!visible.length ? (
          <small style={{ opacity: 0.65 }}>
            War Room standups, creative co-creation rounds aur agent task updates yahan SQLite me save hote hain.
          </small>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 420, overflowY: 'auto' }}>
            {visible.map((row) => {
              const isBoss = row.agentId === 'boss';
              const def = isBoss ? null : agents.find((a) => a.id === row.agentId) ?? getAgent(row.agentId);
              const color = isBoss ? '#ff9a2e' : def?.accent || '#22e6ff';
              const time = new Date(row.created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              return (
                <div
                  key={row.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 9,
                    background: 'rgba(255,255,255,0.04)',
                    borderLeft: `3px solid ${color}`,
                  }}
                >
                  <div className="sa-row" style={{ justifyContent: 'space-between', marginBottom: 2 }}>
                    <small>
                      <b style={{ color }}>{isBoss ? 'BOSS' : (def?.name || row.agentId).toUpperCase()}</b>{' '}
                      <span style={{ opacity: 0.65 }}>
                        · {row.kind}
                        {row.round ? ` · R${row.round}` : ''}
                      </span>
                    </small>
                    <small style={{ opacity: 0.6, fontSize: 10.5 }}>{time}</small>
                  </div>
                  <div style={{ fontSize: 12.5, lineHeight: 1.38 }}>{row.message}</div>
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}

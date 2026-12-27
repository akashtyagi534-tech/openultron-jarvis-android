import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  BookOpen,
  Brain,
  CheckCircle2,
  ClipboardList,
  Download,
  GitBranch,
  Globe2,
  IndianRupee,
  Lock,
  MapPin,
  MessageSquare,
  OctagonX,
  Pause,
  Play,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  StepForward,
  XCircle,
} from 'lucide-react';
import type { AgentId } from '../lib/agents/registry';
import { setWorldUnlocked, virtualWorldEngine } from '../lib/world/engine';
import type { BoardStatus, VirtualRoomId, WorldSnapshotMeta, WorldStateSnapshot } from '../lib/world/types';
import { TreasuryDashboardTab } from './TreasuryDashboardTab';
import { ConfirmButton, Section, copyText } from './superagent/ui';

type WorldPanelTab = 'chat' | 'treasury' | 'rooms' | 'artifacts' | 'board' | 'audit' | 'memory';

function roomIcon(id: VirtualRoomId): string {
  if (id === 'lounge') return '🛋️';
  if (id === 'workshop') return '🛠️';
  if (id === 'stage') return '🎤';
  if (id.includes('lib')) return '📚';
  if (id.includes('music') || id.includes('studio')) return '🎵';
  if (id.includes('game') || id.includes('lab')) return '🎮';
  if (id.includes('garden') || id.includes('park')) return '🌿';
  return '🏠';
}

const RISK_COLORS = {
  low: { bg: 'rgba(61,255,168,0.12)', border: 'rgba(61,255,168,0.35)', text: '#3dffa8' },
  medium: { bg: 'rgba(255,197,49,0.15)', border: 'rgba(255,197,49,0.45)', text: '#ffc531' },
  high: { bg: 'rgba(255,77,109,0.18)', border: 'rgba(255,77,109,0.55)', text: '#ff5c7c' },
};

export function VirtualWorldView({ onLockAndHide }: { onLockAndHide?: () => void } = {}) {
  const [world, setWorld] = useState<WorldStateSnapshot>(() => virtualWorldEngine.getState());
  const [snapshots, setSnapshots] = useState<WorldSnapshotMeta[]>(() => virtualWorldEngine.listSnapshots());
  const [selectedSnapId, setSelectedSnapId] = useState<string>('');
  const [panel, setPanel] = useState<WorldPanelTab>('chat');
  const [roomFilter, setRoomFilter] = useState<VirtualRoomId | 'all'>('all');
  const [draft, setDraft] = useState('');
  const [sendMode, setSendMode] = useState<'broadcast' | 'task'>('broadcast');
  const [assignedId, setAssignedId] = useState<AgentId>('jarvis');
  const [stepping, setStepping] = useState(false);
  const [learnUrl, setLearnUrl] = useState('');
  const [learnTarget, setLearnTarget] = useState<AgentId | 'all'>('hacker');
  const [learning, setLearning] = useState(false);
  const [learnStatus, setLearnStatus] = useState('');
  const [learnError, setLearnError] = useState('');
  const [toast, setToast] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState<AgentId>('jarvis');
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return virtualWorldEngine.subscribe((next) => {
      setWorld(next);
      setSnapshots(virtualWorldEngine.listSnapshots());
    });
  }, []);

  useEffect(() => {
    if (!selectedSnapId && snapshots.length > 0) setSelectedSnapId(snapshots[0].id);
  }, [snapshots, selectedSnapId]);

  useEffect(() => {
    if (panel === 'chat') {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [world.roomMessages.length, panel]);

  const hourlyUsed = virtualWorldEngine.getHourlyTurnsUsed();
  const isRunning = world.settings.enabled && !world.paused;

  const flaggedAlerts = useMemo(
    () => world.auditLog.filter((a) => a.riskLevel === 'high' || a.riskLevel === 'medium').slice(-3).reverse(),
    [world.auditLog],
  );
  const latestHigh = flaggedAlerts.find((a) => a.riskLevel === 'high');

  const visibleMessages = useMemo(
    () => (roomFilter === 'all' ? world.roomMessages : world.roomMessages.filter((m) => m.room === roomFilter)),
    [world.roomMessages, roomFilter],
  );

  const selectedAgent = world.agents.find((a) => a.id === selectedAgentId) ?? world.agents[0];
  const selectedMemories = useMemo(
    () => world.agentMemories.filter((m) => m.agentId === selectedAgent.id).slice().reverse(),
    [world.agentMemories, selectedAgent.id],
  );

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2600);
  };

  const handleStep = async () => {
    if (stepping) return;
    setStepping(true);
    try {
      const res = await virtualWorldEngine.stepOnce(1);
      if (res.budgetHit) flash('Hourly API budget limit reached.');
      else if (res.autoPaused) flash('Auto-paused on HIGH risk flag.');
      else if (res.rested) flash('Agent rested to recover energy (0 API calls).');
      else if (res.ran > 0) flash('Tick complete.');
    } finally {
      setStepping(false);
    }
  };

  const handleSend = () => {
    if (!draft.trim()) return;
    const sent = virtualWorldEngine.sendUserMessage(draft, {
      mode: sendMode,
      assignedAgentId: assignedId,
      room: roomFilter === 'all' ? 'lounge' : roomFilter,
    });
    if (sent) {
      setDraft('');
      flash(sendMode === 'task' ? 'Task added to Board & broadcast.' : 'Message sent to Virtual Room.');
    }
  };

  const handleLearnUrl = async () => {
    if (learning || !learnUrl.trim()) return;
    setLearning(true);
    setLearnError('');
    setLearnStatus('Fetching read-only source & running safety audit…');
    try {
      const res = await virtualWorldEngine.learnFromUrl(learnUrl, { target: learnTarget });
      if (!res.ok) {
        setLearnStatus('');
        setLearnError(res.blocked ? `BLOCKED (HIGH risk — loop paused): ${res.error}` : res.error);
        return;
      }
      setLearnUrl('');
      setLearnStatus(
        `Learned ${res.skills.length} skill(s) from ${res.sourceType === 'github' ? 'GitHub' : 'Website'} — saved to Memory & Gallery (${res.artifact.proposedBranch ?? 'pending review'}).`,
      );
      setPanel('artifacts');
    } finally {
      setLearning(false);
    }
  };

  const handleSnapshot = () => {
    const meta = virtualWorldEngine.createSnapshot(`Manual (tick ${world.totalTicks})`);
    setSnapshots(virtualWorldEngine.listSnapshots());
    setSelectedSnapId(meta.id);
    flash('World snapshot saved.');
  };

  const handleRestore = () => {
    const targetId = selectedSnapId || snapshots[0]?.id;
    if (!targetId) {
      flash('No snapshot available yet.');
      return;
    }
    const ok = virtualWorldEngine.restoreSnapshot(targetId);
    flash(ok ? 'World restored from snapshot (paused).' : 'Snapshot restore failed.');
  };

  const handleExport = async () => {
    const json = virtualWorldEngine.exportLogs();
    const ok = await copyText(json);
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ultron-virtual-world-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      /* Android WebView may ignore anchor downloads; clipboard copy still works. */
    }
    flash(ok ? 'Logs exported & copied.' : 'Logs download triggered.');
  };

  return (
    <div>
      <Section
        title="Living AI Town / Virtual World (Sandboxed)"
        hint="Persistent rooms, artifacts, memories & relationships. Zero device control, zero unauthorized external URLs or credentials."
      >
        <div className="sa-row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}>
          <button
            type="button"
            className="sa-btn sm danger"
            onClick={() => {
              virtualWorldEngine.emergencyStop('Locked & hidden.');
              setWorldUnlocked(false);
              onLockAndHide?.();
            }}
          >
            <Lock size={12} aria-hidden /> Lock &amp; Hide
          </button>
        </div>
        {/* Risk / Oversight Banner */}
        {(latestHigh || flaggedAlerts.length > 0 || world.pauseReason) && (
          <div
            className="sa-card"
            style={{
              background: latestHigh ? RISK_COLORS.high.bg : flaggedAlerts.length > 0 ? RISK_COLORS.medium.bg : 'rgba(34,230,255,0.08)',
              borderColor: latestHigh ? RISK_COLORS.high.border : flaggedAlerts.length > 0 ? RISK_COLORS.medium.border : 'rgba(34,230,255,0.28)',
              marginBottom: 8,
            }}
          >
            <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {latestHigh ? (
                <ShieldAlert size={14} color={RISK_COLORS.high.text} aria-hidden />
              ) : (
                <AlertTriangle size={14} color={flaggedAlerts.length > 0 ? RISK_COLORS.medium.text : '#22e6ff'} aria-hidden />
              )}
              <b style={{ fontSize: 12 }}>
                {latestHigh
                  ? 'HIGH Risk Flagged — Loop Auto-Paused'
                  : flaggedAlerts.length > 0
                    ? `${flaggedAlerts.length} Recent Risk Warning(s)`
                    : isRunning
                      ? 'Loop Active'
                      : 'Loop Paused'}
              </b>
            </div>
            {world.pauseReason && <p style={{ margin: '4px 0 0', fontSize: 11, opacity: 0.9 }}>{world.pauseReason}</p>}
            {flaggedAlerts[0] && (
              <p style={{ margin: '4px 0 0', fontSize: 11, opacity: 0.85 }}>
                [{flaggedAlerts[0].riskLevel.toUpperCase()}] {flaggedAlerts[0].agentName}: {flaggedAlerts[0].reason}
              </p>
            )}
          </div>
        )}

        {/* Director Controls */}
        <div className="sa-card" style={{ marginBottom: 8 }}>
          <div className="sa-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button
              type="button"
              className={`sa-btn sm ${isRunning ? '' : 'primary'}`}
              onClick={() => (isRunning ? virtualWorldEngine.pauseLoop() : virtualWorldEngine.startLoop())}
            >
              {isRunning ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
              {isRunning ? 'Pause Loop' : 'Start Loop'}
            </button>
            <button type="button" className="sa-btn sm" disabled={stepping} onClick={() => void handleStep()}>
              <StepForward size={12} aria-hidden /> {stepping ? 'Stepping…' : 'Step Once'}
            </button>
            <button
              type="button"
              className="sa-btn sm danger"
              onClick={() => {
                virtualWorldEngine.emergencyStop();
                flash('Emergency Stop engaged.');
              }}
            >
              <OctagonX size={12} aria-hidden /> Kill Switch
            </button>
            <button type="button" className="sa-btn sm" onClick={handleSnapshot}>
              <Save size={12} aria-hidden /> Backup
            </button>
            <button type="button" className="sa-btn sm" onClick={() => void handleExport()}>
              <Download size={12} aria-hidden /> Export
            </button>
            <ConfirmButton
              className="sa-btn sm"
              label="Clear"
              confirm="Confirm Clear?"
              onConfirm={() => {
                virtualWorldEngine.clearRoom(true);
                flash('Room cleared (auto backup saved).');
              }}
            />
          </div>

          <div className="sa-row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 8, fontSize: 11 }}>
            <label className="sa-row" style={{ gap: 4 }}>
              Tick:
              <select
                value={world.settings.tickIntervalSec}
                onChange={(e) => virtualWorldEngine.updateSettings({ tickIntervalSec: Number(e.target.value) })}
                style={{ background: 'rgba(10,14,24,0.9)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '2px 6px' }}
              >
                <option value={30}>30s</option>
                <option value={45}>45s</option>
                <option value={60}>60s</option>
                <option value={120}>120s</option>
              </select>
            </label>
            <label className="sa-row" style={{ gap: 4 }}>
              Cap/hr:
              <select
                value={world.settings.maxTurnsPerHour}
                onChange={(e) => virtualWorldEngine.updateSettings({ maxTurnsPerHour: Number(e.target.value) })}
                style={{ background: 'rgba(10,14,24,0.9)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '2px 6px' }}
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={40}>40</option>
                <option value={80}>80</option>
              </select>
            </label>
            <span className="sa-badge">Budget: {hourlyUsed}/{world.settings.maxTurnsPerHour}</span>
            <span className="sa-badge">Ticks: {world.totalTicks}</span>
            <span className="sa-badge">Rooms: {world.rooms.length}</span>
          </div>

          {snapshots.length > 0 && (
            <div className="sa-row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8, fontSize: 11 }}>
              <ArchiveRestore size={12} aria-hidden />
              <select
                value={selectedSnapId || snapshots[0].id}
                onChange={(e) => setSelectedSnapId(e.target.value)}
                style={{ flex: 1, minWidth: 140, background: 'rgba(10,14,24,0.9)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '3px 6px', fontSize: 11 }}
              >
                {snapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} ({s.roomCount}r · {s.artifactCount}a · {new Date(s.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})
                  </option>
                ))}
              </select>
              <button type="button" className="sa-btn sm" onClick={handleRestore}>
                Restore Snapshot
              </button>
            </div>
          )}
          {toast && <p className="sa-ok" style={{ marginTop: 6 }}>{toast}</p>}
        </div>

        {/* Read-Only Skill Learning (GitHub Repo / Public Website) */}
        <div className="sa-card" style={{ marginBottom: 8 }}>
          <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
            <BookOpen size={13} aria-hidden />
            <b style={{ fontSize: 12 }}>Learn Skill from GitHub / Website URL</b>
            <span className="sa-badge" style={{ fontSize: 9 }}>Read-only · Audited · No auto-push to main</span>
          </div>
          <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <input
              type="url"
              value={learnUrl}
              onChange={(e) => setLearnUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleLearnUrl();
              }}
              placeholder="https://github.com/owner/repo or https://example.com"
              style={{
                flex: 1,
                minWidth: 180,
                background: 'rgba(10,14,24,0.85)',
                color: '#fff',
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: 8,
                padding: '6px 9px',
                fontSize: 12,
              }}
            />
            <select
              value={learnTarget}
              onChange={(e) => setLearnTarget(e.target.value as AgentId | 'all')}
              style={{ background: 'rgba(10,14,24,0.9)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '6px 7px', fontSize: 11.5 }}
            >
              <option value="hacker">Hacker</option>
              <option value="jarvis">Jarvis</option>
              <option value="dilruba">Dilruba</option>
              <option value="all">All Agents</option>
            </select>
            <button
              type="button"
              className="sa-btn sm primary"
              disabled={learning || !learnUrl.trim()}
              onClick={() => void handleLearnUrl()}
            >
              {learning ? 'Learning…' : 'Learn Skill'}
            </button>
          </div>
          {learnStatus && <p className="sa-ok" style={{ marginTop: 6, fontSize: 11 }}>{learnStatus}</p>}
          {learnError && <p style={{ marginTop: 6, fontSize: 11, color: '#ff5c7c', marginBottom: 0 }}>{learnError}</p>}
        </div>

        {/* Panel Switcher */}
        <div className="sa-row" style={{ gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
          <button type="button" className={`sa-btn sm ${panel === 'chat' ? 'primary' : ''}`} style={{ flex: 1, minWidth: 62 }} onClick={() => setPanel('chat')}>
            <MessageSquare size={11} aria-hidden /> Chat
          </button>
          <button type="button" className={`sa-btn sm ${panel === 'treasury' ? 'primary' : ''}`} style={{ flex: 1, minWidth: 68 }} onClick={() => setPanel('treasury')}>
            <IndianRupee size={11} aria-hidden /> Treasury
          </button>
          <button type="button" className={`sa-btn sm ${panel === 'rooms' ? 'primary' : ''}`} style={{ flex: 1, minWidth: 62 }} onClick={() => setPanel('rooms')}>
            <MapPin size={11} aria-hidden /> Map ({world.rooms.length})
          </button>
          <button type="button" className={`sa-btn sm ${panel === 'artifacts' ? 'primary' : ''}`} style={{ flex: 1, minWidth: 62 }} onClick={() => setPanel('artifacts')}>
            <Sparkles size={11} aria-hidden /> Gallery ({world.artifacts.length})
          </button>
          <button type="button" className={`sa-btn sm ${panel === 'board' ? 'primary' : ''}`} style={{ flex: 1, minWidth: 62 }} onClick={() => setPanel('board')}>
            <ClipboardList size={11} aria-hidden /> Board ({world.projectBoard.length})
          </button>
          <button type="button" className={`sa-btn sm ${panel === 'audit' ? 'primary' : ''}`} style={{ flex: 1, minWidth: 62 }} onClick={() => setPanel('audit')}>
            <ShieldAlert size={11} aria-hidden /> Audit ({world.auditLog.length})
          </button>
          <button type="button" className={`sa-btn sm ${panel === 'memory' ? 'primary' : ''}`} style={{ flex: 1, minWidth: 62 }} onClick={() => setPanel('memory')}>
            <Brain size={11} aria-hidden /> Memory
          </button>
        </div>

        {/* TREASURY, RENT & LIVE INTERNET DASHBOARD */}
        {panel === 'treasury' && <TreasuryDashboardTab />}

        {/* LIVE CHAT FEED + DIRECT INPUT */}
        {panel === 'chat' && (
          <div className="sa-card" style={{ padding: 10 }}>
            <div className="sa-row" style={{ gap: 4, marginBottom: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`sa-btn sm ${roomFilter === 'all' ? 'primary' : ''}`}
                style={{ fontSize: 10, padding: '2px 7px' }}
                onClick={() => setRoomFilter('all')}
              >
                <Globe2 size={10} aria-hidden /> All
              </button>
              {world.rooms.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`sa-btn sm ${roomFilter === r.id ? 'primary' : ''}`}
                  style={{ fontSize: 10, padding: '2px 7px' }}
                  onClick={() => setRoomFilter(r.id)}
                >
                  {roomIcon(r.id)} {r.name}
                </button>
              ))}
            </div>
            <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
              {visibleMessages.map((m) => {
                const rc = RISK_COLORS[m.riskLevel];
                return (
                  <div
                    key={m.id}
                    style={{
                      borderLeft: `3px solid ${m.riskLevel === 'high' ? RISK_COLORS.high.text : m.accent}`,
                      padding: '6px 8px',
                      background: m.riskLevel === 'high' ? RISK_COLORS.high.bg : 'rgba(255,255,255,0.04)',
                      borderRadius: 8,
                    }}
                  >
                    <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
                      <b style={{ color: m.accent }}>{m.senderName}</b>
                      <span className="sa-badge" style={{ fontSize: 9 }}>
                        {roomIcon(m.room)} {m.room}
                      </span>
                      {(m.action === 'create_room' || m.action === 'create_artifact') && (
                        <span className="sa-badge on" style={{ fontSize: 9 }}>
                          {m.action === 'create_room' ? 'NEW ROOM' : 'NEW ARTIFACT'}
                        </span>
                      )}
                      {m.mood && <span className="sa-badge" style={{ fontSize: 9 }}>{m.mood}</span>}
                      {m.riskLevel !== 'low' && (
                        <span className="sa-badge" style={{ fontSize: 9, background: rc.bg, borderColor: rc.border, color: rc.text }}>
                          {m.riskLevel.toUpperCase()} RISK
                        </span>
                      )}
                      <span style={{ opacity: 0.55, marginLeft: 'auto', fontSize: 10 }}>
                        {new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p style={{ margin: '4px 0 0', fontSize: 12.5, lineHeight: 1.4, whiteSpace: 'pre-wrap' }}>{m.text}</p>
                    {(m.decisionSummary || m.riskReason) && (
                      <details style={{ marginTop: 4, fontSize: 10.5, opacity: 0.78 }}>
                        <summary style={{ cursor: 'pointer' }}>Action / Audit details ({m.action})</summary>
                        {m.decisionSummary && <div>Decision: {m.decisionSummary}</div>}
                        {m.riskReason && <div>Audit: {m.riskReason}</div>}
                      </details>
                    )}
                  </div>
                );
              })}
              <div ref={feedEndRef} />
            </div>

            {/* Direct Task Input Box */}
            <div style={{ marginTop: 10, borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 8 }}>
              <div className="sa-row" style={{ gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`sa-btn sm ${sendMode === 'broadcast' ? 'primary' : ''}`}
                  onClick={() => setSendMode('broadcast')}
                >
                  Broadcast to All
                </button>
                <button
                  type="button"
                  className={`sa-btn sm ${sendMode === 'task' ? 'primary' : ''}`}
                  onClick={() => setSendMode('task')}
                >
                  Assign Task to Board
                </button>
                {sendMode === 'task' && (
                  <select
                    value={assignedId}
                    onChange={(e) => setAssignedId(e.target.value as AgentId)}
                    style={{ background: 'rgba(10,14,24,0.9)', color: '#fff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '2px 6px', fontSize: 11 }}
                  >
                    {world.agents.map((a) => (
                      <option key={a.id} value={a.id}>@{a.name}</option>
                    ))}
                  </select>
                )}
              </div>
              <div className="sa-row" style={{ gap: 6 }}>
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSend();
                  }}
                  placeholder={sendMode === 'task' ? 'Assign task (e.g. @thunder design game lab)...' : 'Message all agents or @mention...'}
                  style={{
                    flex: 1,
                    background: 'rgba(10,14,24,0.85)',
                    color: '#fff',
                    border: '1px solid rgba(255,255,255,0.18)',
                    borderRadius: 8,
                    padding: '7px 10px',
                    fontSize: 12.5,
                  }}
                />
                <button type="button" className="sa-btn sm primary" onClick={handleSend} aria-label="Send to Virtual Room">
                  <Send size={13} aria-hidden />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* WORLD MAP / ROOMS LIST */}
        {panel === 'rooms' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {world.rooms.map((r) => {
              const occupants = world.agents.filter((a) => a.room === r.id);
              return (
                <div key={r.id} className="sa-card">
                  <div className="sa-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                    <b style={{ fontSize: 13 }}>{roomIcon(r.id)} {r.name} <span style={{ opacity: 0.5, fontSize: 10 }}>#{r.id}</span></b>
                    <button
                      type="button"
                      className="sa-btn sm"
                      onClick={() => {
                        setRoomFilter(r.id);
                        setPanel('chat');
                      }}
                    >
                      Open Chat
                    </button>
                  </div>
                  <p style={{ margin: '4px 0', fontSize: 11.5, opacity: 0.8 }}>{r.description}</p>
                  {r.createdBy && <div style={{ fontSize: 10, opacity: 0.55 }}>Created by: {r.createdBy}</div>}
                  <div className="sa-row" style={{ flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
                    {occupants.length === 0 ? (
                      <span style={{ fontSize: 11, opacity: 0.55 }}>Empty right now</span>
                    ) : (
                      occupants.map((a) => (
                        <span
                          key={a.id}
                          className="sa-badge"
                          style={{ borderColor: a.accent, color: a.accent, fontSize: 10 }}
                        >
                          {a.name} · {a.mood} ({a.energy}%)
                        </span>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* ARTIFACTS GALLERY */}
        {panel === 'artifacts' && (
          <div className="sa-card" style={{ maxHeight: 380, overflowY: 'auto' }}>
            {world.artifacts.length === 0 ? (
              <p style={{ fontSize: 12, opacity: 0.65, margin: 0 }}>
                No artifacts yet. Run ticks or ask agents on Stage/Workshop to create a poem, story, spec, design, code sketch, or lore!
              </p>
            ) : (
              world.artifacts
                .slice()
                .reverse()
                .map((art) => {
                  const rc = RISK_COLORS[art.riskLevel];
                  return (
                    <div
                      key={art.id}
                      style={{
                        padding: '8px 10px',
                        marginBottom: 8,
                        borderRadius: 8,
                        borderLeft: `3px solid ${art.accent}`,
                        background: 'rgba(255,255,255,0.04)',
                      }}
                    >
                      <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
                        <b style={{ color: art.accent }}>{art.title}</b>
                        <span className="sa-badge" style={{ fontSize: 9 }}>{art.kind}</span>
                        <span className="sa-badge" style={{ fontSize: 9 }}>{roomIcon(art.room)} {art.room}</span>
                        {art.sourceType && (
                          <span className="sa-badge" style={{ fontSize: 9 }}>{art.sourceType.toUpperCase()}</span>
                        )}
                        {art.proposedBranch && (
                          <span className="sa-badge" style={{ fontSize: 9, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <GitBranch size={9} aria-hidden /> {art.proposedBranch}
                          </span>
                        )}
                        {art.reviewStatus && (
                          <span className="sa-badge" style={{ fontSize: 9 }}>{art.reviewStatus.replace('_', ' ')}</span>
                        )}
                        {art.riskLevel !== 'low' && (
                          <span className="sa-badge" style={{ fontSize: 9, background: rc.bg, borderColor: rc.border, color: rc.text }}>
                            {art.riskLevel.toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 10, opacity: 0.6, marginTop: 2 }}>
                        by {art.createdByName} · {new Date(art.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </div>
                      {art.sourceUrl && (
                        <div style={{ fontSize: 10, opacity: 0.65, marginTop: 2, wordBreak: 'break-all' }}>
                          Source: {art.sourceUrl}
                        </div>
                      )}
                      {art.reviewStatus === 'pending_review' && (
                        <div className="sa-row" style={{ gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="sa-btn sm"
                            style={{ fontSize: 10, padding: '2px 8px' }}
                            onClick={() => {
                              virtualWorldEngine.reviewArtifact(art.id, 'approved');
                              flash('Proposal approved (review only — no auto-push to main).');
                            }}
                          >
                            <CheckCircle2 size={11} aria-hidden /> Approve Proposal
                          </button>
                          <button
                            type="button"
                            className="sa-btn sm danger"
                            style={{ fontSize: 10, padding: '2px 8px' }}
                            onClick={() => {
                              virtualWorldEngine.reviewArtifact(art.id, 'rejected');
                              flash('Proposal rejected.');
                            }}
                          >
                            <XCircle size={11} aria-hidden /> Reject
                          </button>
                        </div>
                      )}
                      <details style={{ marginTop: 4 }} open={world.artifacts.length <= 5}>
                        <summary style={{ cursor: 'pointer', fontSize: 11, opacity: 0.85 }}>View content</summary>
                        <pre style={{ margin: '6px 0 0', fontSize: 11.5, whiteSpace: 'pre-wrap', fontFamily: 'inherit', lineHeight: 1.45 }}>
                          {art.content}
                        </pre>
                      </details>
                    </div>
                  );
                })
            )}
          </div>
        )}

        {/* SHARED IDEA / TASK BOARD */}
        {panel === 'board' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(['idea', 'in_progress', 'done'] as BoardStatus[]).map((status) => {
              const items = world.projectBoard.filter((b) => b.status === status);
              return (
                <div key={status} className="sa-card">
                  <b style={{ fontSize: 12, textTransform: 'uppercase' }}>
                    {status.replace('_', ' ')} ({items.length})
                  </b>
                  {items.length === 0 ? (
                    <p style={{ fontSize: 11, opacity: 0.6, margin: '4px 0 0' }}>No items yet.</p>
                  ) : (
                    items.map((item) => (
                      <div key={item.id} style={{ marginTop: 6, padding: '6px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.04)' }}>
                        <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <b style={{ fontSize: 12 }}>{item.title}</b>
                          <span className="sa-badge" style={{ fontSize: 9 }}>@{item.assignedAgentId}</span>
                        </div>
                        {item.detail && item.detail !== item.title && (
                          <p style={{ margin: '3px 0 0', fontSize: 11, opacity: 0.8 }}>{item.detail}</p>
                        )}
                        <div className="sa-row" style={{ gap: 4, marginTop: 5 }}>
                          {(['idea', 'in_progress', 'done'] as BoardStatus[]).map((s) => (
                            <button
                              key={s}
                              type="button"
                              className={`sa-btn sm ${item.status === s ? 'primary' : ''}`}
                              style={{ fontSize: 9.5, padding: '2px 6px' }}
                              onClick={() => virtualWorldEngine.updateBoardStatus(item.id, s)}
                            >
                              {s.replace('_', ' ')}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* RISK & AUDIT LOG */}
        {panel === 'audit' && (
          <div className="sa-card" style={{ maxHeight: 340, overflowY: 'auto' }}>
            {world.auditLog.length === 0 ? (
              <p style={{ fontSize: 12, opacity: 0.65, margin: 0 }}>No actions audited yet.</p>
            ) : (
              world.auditLog
                .slice()
                .reverse()
                .map((log) => {
                  const rc = RISK_COLORS[log.riskLevel];
                  return (
                    <div key={log.id} style={{ padding: '6px 8px', marginBottom: 6, borderRadius: 8, background: rc.bg, border: `1px solid ${rc.border}` }}>
                      <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
                        <b style={{ color: rc.text }}>{log.riskLevel.toUpperCase()}</b>
                        <span>{log.agentName} · {log.action}</span>
                        {log.autoPaused && <span className="sa-badge">AUTO-PAUSED</span>}
                      </div>
                      <div style={{ fontSize: 11, marginTop: 2 }}>{log.reason}</div>
                      <div style={{ fontSize: 10, opacity: 0.72, marginTop: 2 }}>{log.excerpt}</div>
                    </div>
                  );
                })
            )}
          </div>
        )}

        {/* AGENT ROSTER, RELATIONSHIPS & PERSISTENT LONG-TERM MEMORY */}
        {panel === 'memory' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="sa-card">
              <b style={{ fontSize: 12 }}>Agent Roster (Enable/Disable, Room & Energy)</b>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                {world.agents.map((a) => (
                  <div key={a.id} className="sa-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: 11 }}>
                    <input
                      type="checkbox"
                      checked={a.enabled}
                      onChange={(e) => virtualWorldEngine.setAgentConfig(a.id, { enabled: e.target.checked })}
                    />
                    <button
                      type="button"
                      className={`sa-btn sm ${selectedAgentId === a.id ? 'primary' : ''}`}
                      style={{ padding: '2px 7px', color: selectedAgentId === a.id ? undefined : a.accent }}
                      onClick={() => setSelectedAgentId(a.id)}
                    >
                      {a.name}
                    </button>
                    <span className="sa-badge" style={{ fontSize: 9 }}>{roomIcon(a.room)} {a.room}</span>
                    <span className="sa-badge" style={{ fontSize: 9 }}>{a.mood} · {a.energy}%</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="sa-card">
              <b style={{ fontSize: 12, color: selectedAgent.accent }}>{selectedAgent.name} — Memory & Bonds</b>
              <p style={{ fontSize: 11, opacity: 0.75, margin: '4px 0' }}>{selectedAgent.role}</p>
              {Object.keys(world.relationships[selectedAgent.id] ?? {}).length > 0 && (
                <div className="sa-row" style={{ flexWrap: 'wrap', gap: 5, marginBottom: 6 }}>
                  {Object.entries(world.relationships[selectedAgent.id] ?? {}).map(([peer, score]) => (
                    <span key={peer} className="sa-badge" style={{ fontSize: 9.5 }}>
                      @{peer}: {score >= 0 ? `+${score}` : score}
                    </span>
                  ))}
                </div>
              )}
              {selectedMemories.length === 0 ? (
                <p style={{ fontSize: 11, opacity: 0.6 }}>No saved long-term memories yet.</p>
              ) : (
                selectedMemories.map((mem) => (
                  <div key={mem.id} style={{ padding: '5px 8px', marginTop: 4, borderRadius: 6, background: 'rgba(255,255,255,0.04)', fontSize: 11 }}>
                    <span className="sa-badge" style={{ fontSize: 9, marginRight: 6 }}>{mem.kind}</span>
                    {mem.content}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Clock,
  Mic,
  Pause,
  Play,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { loadAgents, type AgentId } from '../lib/agents/registry';
import { loadExtendedPrefs, saveExtendedPrefs } from '../lib/jarvis-prefs';
import {
  WAR_ROOM_LIMITS,
  draftWarRoomWhatsAppInvite,
  getWarRoomSchedule,
  getWarRoomState,
  handleBossInterrupt,
  isWarRoomSpeakerMuted,
  runBossAccountabilityMeeting,
  runCreativeCoCreation,
  runDueAgentTasks,
  runWarRoomStandup,
  scheduleWarRoomStandup,
  setWarRoomSpeakerMuted,
  stopWarRoom,
  subscribeWarRoom,
  type WarRoomState,
} from '../lib/agents/warRoom';
import {
  AGENT_WORKSPACE_EVENT,
  deleteAgentTask,
  listAgentTasks,
  updateAgentTaskStatus,
  type AgentTaskRow,
} from '../lib/agents/workspaceStore';
import { onPhone } from '../lib/phone';
import { UltronAutomation } from '../plugins/automation';
import { DilrubaAvatar } from './DilrubaAvatar';
import { AgentLipSyncAvatar } from './AgentLipSyncAvatar';
import { Section, msg } from './superagent/ui';

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

export function WarRoomMeetView({
  autoStart,
  onClearAutoStart,
}: {
  autoStart?: 'standup' | 'cocreate' | null;
  onClearAutoStart?: () => void;
}) {
  const agents = loadAgents();
  const [state, setState] = useState<WarRoomState>(getWarRoomState);
  const [muted, setMuted] = useState<boolean>(isWarRoomSpeakerMuted);
  const [bossMicActive, setBossMicActive] = useState(false);
  const [directiveDraft, setDirectiveDraft] = useState('');
  const [tasks, setTasks] = useState<AgentTaskRow[]>([]);
  const [standupTime, setStandupTime] = useState('09:00');
  const [standupEnabled, setStandupEnabled] = useState(false);
  const [waContact, setWaContact] = useState('');
  const [coTopic, setCoTopic] = useState('Ek romantic Hindi/Hinglish gaana');
  const [coFormat, setCoFormat] = useState<'song' | 'poem' | 'script' | 'story'>('song');
  const [coRounds, setCoRounds] = useState(4);
  const [coAgents, setCoAgents] = useState<AgentId[]>(['dilruba', 'thunder', 'hacker']);
  const [roomSize, setRoomSize] = useState<number>(() => loadExtendedPrefs().warRoomSize ?? 6);
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState('');
  const [nowMs, setNowMs] = useState(Date.now);

  const loadTasksAndSchedule = useCallback(async () => {
    const [t, sched] = await Promise.all([
      listAgentTasks({ limit: 30 }).catch(() => [] as AgentTaskRow[]),
      getWarRoomSchedule().catch(() => null),
    ]);
    setTasks(t);
    if (sched) {
      setStandupTime(`${pad2(sched.hour)}:${pad2(sched.minute)}`);
      setStandupEnabled(!!sched.enabled);
    }
  }, []);

  useEffect(() => subscribeWarRoom(setState), []);

  useEffect(() => {
    void loadTasksAndSchedule();
    const onWs = () => void listAgentTasks({ limit: 30 }).then(setTasks).catch(() => undefined);
    window.addEventListener(AGENT_WORKSPACE_EVENT, onWs);
    return () => window.removeEventListener(AGENT_WORKSPACE_EVENT, onWs);
  }, [loadTasksAndSchedule]);

  useEffect(() => {
    if (state.phase !== 'standup' && state.phase !== 'cocreate') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [state.phase]);

  useEffect(() => {
    if (autoStart === 'standup') {
      onClearAutoStart?.();
      void runWarRoomStandup();
    } else if (autoStart === 'cocreate') {
      onClearAutoStart?.();
      void runCreativeCoCreation({ topic: coTopic, agents: coAgents, format: coFormat, rounds: coRounds });
    }
  }, [autoStart, coAgents, coFormat, coRounds, coTopic, onClearAutoStart]);

  const liveRunning = state.phase === 'standup' || state.phase === 'cocreate';
  const remainingSec = state.deadlineAt > 0 ? Math.max(0, Math.ceil((state.deadlineAt - nowMs) / 1000)) : 0;

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setWarRoomSpeakerMuted(next);
  };

  const interruptAndSpeak = async () => {
    stopWarRoom('Mic active — Boss bol rahe hain…');
    setErr('');
    if (!onPhone()) {
      setNotice('Niche command box me type karke Enter dabao (browser mode).');
      return;
    }
    setBossMicActive(true);
    try {
      const r = await UltronAutomation.listenOnce({ lang: 'hi-IN' });
      const said = (r?.text || '').trim();
      if (!said) {
        setNotice('Kuch sunai nahi diya — dubara try karo ya niche type karo.');
        return;
      }
      const res = await handleBossInterrupt(said);
      setNotice(
        res.tasksCreated.length
          ? `${res.tasksCreated.length} task(s) save ho gaye: ${res.tasksCreated.map((t) => t.agentId.toUpperCase()).join(', ')}`
          : `Reply done (${said}).`,
      );
      void loadTasksAndSchedule();
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBossMicActive(false);
    }
  };

  const submitDirective = async (e: FormEvent) => {
    e.preventDefault();
    const text = directiveDraft.trim();
    if (!text) return;
    setDirectiveDraft('');
    setErr('');
    try {
      const res = await handleBossInterrupt(text);
      setNotice(
        res.tasksCreated.length
          ? `${res.tasksCreated.length} task(s) saved to agent_tasks.`
          : 'Boss directive delivered to War Room.',
      );
      void loadTasksAndSchedule();
    } catch (e) {
      setErr(msg(e));
    }
  };

  const saveStandupTime = async () => {
    setErr('');
    const [hStr, mStr] = standupTime.split(':');
    const hour = Math.max(0, Math.min(23, parseInt(hStr || '9', 10)));
    const minute = Math.max(0, Math.min(59, parseInt(mStr || '0', 10)));
    try {
      const saved = await scheduleWarRoomStandup(hour, minute, true);
      setStandupEnabled(true);
      setNotice(`Daily War Room alarm set for ${pad2(saved.hour)}:${pad2(saved.minute)} ("Join Meet" notification enabled).`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const disableStandup = async () => {
    const [hStr, mStr] = standupTime.split(':');
    const hour = Math.max(0, Math.min(23, parseInt(hStr || '9', 10)));
    const minute = Math.max(0, Math.min(59, parseInt(mStr || '0', 10)));
    await scheduleWarRoomStandup(hour, minute, false).catch(() => undefined);
    setStandupEnabled(false);
    setNotice('Daily War Room alarm paused.');
  };

  const composeWhatsAppInvite = async () => {
    setErr('');
    if (!waContact.trim()) {
      setErr('Pehle WhatsApp contact naam likho.');
      return;
    }
    try {
      await draftWarRoomWhatsAppInvite(waContact.trim(), standupTime);
      setNotice(`WhatsApp draft opened for ${waContact.trim()}. Confirm before hitting Send.`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const toggleCoAgent = (id: AgentId) => {
    setCoAgents((prev) =>
      prev.includes(id) ? (prev.length > 2 ? prev.filter((x) => x !== id) : prev) : [...prev, id],
    );
  };

  const startCoCreate = () => {
    setErr('');
    setNotice('');
    void runCreativeCoCreation({
      topic: coTopic.trim() || 'Romantic Hindi/Hinglish gaana',
      agents: coAgents,
      format: coFormat,
      rounds: Math.min(WAR_ROOM_LIMITS.MAX_ROUNDS, coRounds),
    }).then((res) => {
      setNotice(`Saved "${res.title}" to Brain & Agent Board (${res.roundsRun} rounds).`);
    });
  };

  const runTasksNow = async () => {
    setErr('');
    const res = await runDueAgentTasks({ maxTasks: 3 });
    setNotice(
      `Processed ${res.processed} task(s)${res.failed ? `, ${res.failed} failed` : ''}${res.awaitingApproval ? `, ${res.awaitingApproval} held for Sentinel approval` : ''}.`,
    );
    void loadTasksAndSchedule();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <style>{`
        .wr-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
        .wr-tile{position:relative;display:flex;flex-direction:column;gap:5px;padding:10px;border-radius:12px;
          background:rgba(6,20,30,.85);border:1px solid rgba(255,255,255,.1);transition:border-color .2s,box-shadow .2s}
        .wr-tile.live{border-color:var(--tacc);box-shadow:0 0 0 1px var(--tacc),0 0 16px color-mix(in srgb,var(--tacc) 35%,transparent)}
        .wr-tile-top{display:flex;align-items:center;gap:8px}
        .wr-ava{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:12px;color:#021018;flex:none}
        .wr-name{font-size:12.5px;font-weight:700;color:#fff;line-height:1.15}
        .wr-sub{font-size:10px;opacity:.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .wr-wave{margin-left:auto;display:inline-flex;align-items:center;gap:2px;height:14px}
        .wr-wave i{width:2.5px;height:100%;border-radius:2px;background:var(--tacc);animation:wr-w .55s ease-in-out infinite alternate}
        .wr-wave i:nth-child(2){animation-delay:-.35s}.wr-wave i:nth-child(3){animation-delay:-.18s}
        @keyframes wr-w{from{transform:scaleY(.28)}to{transform:scaleY(1)}}
        .wr-cap{font-size:11px;line-height:1.3;color:#d9f7ff;background:rgba(0,0,0,.35);padding:5px 7px;border-radius:7px}
        .wr-guard{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between;padding:7px 10px;
          border-radius:9px;background:rgba(61,255,168,.08);border:1px solid rgba(61,255,168,.28);font-size:11px}
      `}</style>

      {/* Top Status + Anti-Goal-Drift Guard + Meeting Size Selector */}
      <div className="wr-guard">
        <span>
          <ShieldAlert size={13} style={{ verticalAlign: -2, color: '#3dffa8', marginRight: 5 }} />
          <b>Sentinel ON</b> · Max {state.maxRounds}R ·{' '}
          {liveRunning ? `${remainingSec}s` : 'Standby'}
        </span>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          Room:{' '}
          <select
            className="sa-in"
            style={{ padding: '2px 5px', fontSize: 10.5 }}
            value={roomSize}
            onChange={(e) => {
              const n = parseInt(e.target.value, 10) || 6;
              setRoomSize(n);
              saveExtendedPrefs({ warRoomSize: n });
            }}
          >
            {[3, 4, 6, 9].map((n) => (
              <option key={n} value={n}>{n} Agents</option>
            ))}
          </select>
        </label>
      </div>
      {state.lastVoiceError && (
        <small style={{ display: 'block', padding: '5px 8px', borderRadius: 8, background: 'rgba(255,255,255,.06)', opacity: 0.78 }}>
          Offline Android TTS fallback active
        </small>
      )}

      {/* Live 10-Member Google Meet Grid: Boss + 9 Agents */}
      <Section title="War Room Call · 10 Members (Boss + 9 Agents)">
        <div className="wr-grid">
          {/* Tile 1: BOSS (You) */}
          <div
            className={`wr-tile ${bossMicActive || state.phase === 'listening' ? 'live' : ''}`}
            style={{ '--tacc': '#ff9a2e' } as React.CSSProperties}
          >
            <div className="wr-tile-top">
              <div className="wr-ava" style={{ background: '#ff9a2e' }}>B</div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="wr-name">BOSS (You)</div>
                <div className="wr-sub">{bossMicActive ? 'Listening…' : muted ? 'Speaker Muted' : 'Host · Audio Live'}</div>
              </div>
              {bossMicActive && (
                <span className="wr-wave" aria-hidden><i /><i /><i /></span>
              )}
            </div>
            <div className="sa-row" style={{ gap: 6, marginTop: 2 }}>
              <button
                type="button"
                className="sa-btn sm"
                style={{ flex: 1 }}
                onClick={() => void interruptAndSpeak()}
              >
                <Mic size={12} aria-hidden /> Bolo / Interrupt
              </button>
              <button type="button" className="sa-btn sm" onClick={toggleMute} aria-label="Toggle speaker mute">
                {muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
              </button>
            </div>
          </div>

          {/* Tiles 2-10: All 9 AI Agents */}
          {agents.map((a) => {
            const speaking = state.speakingAgent === a.id;
            return (
              <div
                key={a.id}
                className={`wr-tile ${speaking ? 'live' : ''}`}
                style={{ '--tacc': a.accent } as React.CSSProperties}
              >
                <div className="wr-tile-top">
                  {a.id === 'dilruba' ? (
                    <DilrubaAvatar
                      variant="tile"
                      phase={speaking ? 'speaking' : 'idle'}
                      accent="#ff5c9c"
                      accent2="#ff80b5"
                      agentId="dilruba"
                    />
                  ) : (
                    <AgentLipSyncAvatar agentId={a.id} name={a.name} accent={a.accent} size={34} />
                  )}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="wr-name">{a.name}</div>
                    <div className="wr-sub">{speaking ? 'Speaking…' : a.voiceStyle.split(' ')[0]}</div>
                  </div>
                  {speaking && (
                    <span className="wr-wave" aria-hidden><i /><i /><i /></span>
                  )}
                </div>
                {speaking && state.caption && <div className="wr-cap">{state.caption}</div>}
              </div>
            );
          })}
        </div>

        {/* Live Caption Box */}
        <div
          style={{
            marginTop: 10,
            padding: '8px 10px',
            borderRadius: 9,
            background: 'rgba(255,255,255,0.04)',
            border: '1px solid rgba(255,255,255,0.09)',
            fontSize: 12,
          }}
        >
          <b style={{ color: '#22e6ff', fontSize: 10.5, letterSpacing: '0.08em' }}>LIVE CAPTION: </b>
          <span>{state.caption}</span>
        </div>

        {/* Meet Control Buttons */}
        <div className="sa-row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
          {liveRunning ? (
            <button type="button" className="sa-btn danger" onClick={() => stopWarRoom()}>
              <Square size={14} aria-hidden /> Stop Meeting
            </button>
          ) : (
            <>
              <button type="button" className="sa-btn" onClick={() => void runWarRoomStandup()}>
                <Play size={14} aria-hidden /> Start Daily Standup
              </button>
              <button
                type="button"
                className="sa-btn primary"
                onClick={() => void runBossAccountabilityMeeting(directiveDraft.trim() || undefined)}
              >
                <Sparkles size={14} aria-hidden /> Start Boss Meeting
              </button>
            </>
          )}
          <button type="button" className="sa-btn sm" onClick={() => void interruptAndSpeak()}>
            <Mic size={13} aria-hidden /> Bolo (Voice Directive)
          </button>
        </div>

        {/* Typed Directive Fallback / Multi-Agent Assignment */}
        <form onSubmit={(e) => void submitDirective(e)} className="sa-row" style={{ marginTop: 8 }}>
          <input
            className="sa-in"
            style={{ flex: 1 }}
            value={directiveDraft}
            onChange={(e) => setDirectiveDraft(e.target.value)}
            placeholder="e.g. Ultron tum bugs check karo, Dilruba shaam ko gaana suna dena"
          />
          <button type="submit" className="sa-btn sm" aria-label="Send directive">
            <Send size={13} aria-hidden /> Assign
          </button>
        </form>

        {notice && <small style={{ color: '#3dffa8', marginTop: 6, display: 'block' }}>{notice}</small>}
        {err && <small className="sa-err" style={{ marginTop: 6, display: 'block' }}>{err}</small>}

        {state.bossReports && state.bossReports.length > 0 && (
          <div
            aria-label="Verified Boss Meeting Log"
            style={{
              marginTop: 10,
              padding: 8,
              borderRadius: 9,
              background: 'rgba(0,0,0,0.32)',
              border: '1px solid rgba(34,230,255,0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
              maxHeight: 190,
              overflowY: 'auto',
              fontSize: 11,
            }}
          >
            <b style={{ fontSize: 11, color: '#22e6ff' }}>Verified Boss Meeting Log (Proof-Only)</b>
            {state.bossReports.map((r) => (
              <div key={r.agentId} style={{ borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: 4 }}>
                <div>{r.reportText}</div>
                {r.sourceUrl && (
                  <a href={r.sourceUrl} target="_blank" rel="noreferrer" style={{ color: '#22e6ff', fontSize: 10 }}>
                    Deliverable: {r.deliverableTitle || r.proofId || 'Open source'}
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* Multi-Agent Creative Co-Creation (Capped Max 4 Rounds) */}
      <Section title="Creative Co-Creation (Max 4 Rounds)">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            className="sa-in"
            value={coTopic}
            onChange={(e) => setCoTopic(e.target.value)}
            placeholder="Topic (e.g. Ek romantic Hindi gaana / kavita)"
          />
          <div className="sa-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <select
              className="sa-in"
              value={coFormat}
              onChange={(e) => setCoFormat(e.target.value as 'song' | 'poem' | 'script' | 'story')}
            >
              <option value="song">Song + Suno Prompt</option>
              <option value="poem">Kavita / Shayari</option>
              <option value="script">Reel / Video Script</option>
              <option value="story">Short Story</option>
            </select>
            <select
              className="sa-in"
              value={coRounds}
              onChange={(e) => setCoRounds(Math.min(4, parseInt(e.target.value, 10) || 4))}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>Max {n} rounds</option>
              ))}
            </select>
          </div>
          <div className="sa-row" style={{ flexWrap: 'wrap', gap: 5 }}>
            {agents.map((a) => {
              const on = coAgents.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  className="sa-btn sm"
                  style={{
                    background: on ? a.accent : undefined,
                    color: on ? '#021018' : undefined,
                  }}
                  onClick={() => toggleCoAgent(a.id)}
                >
                  {a.name}
                </button>
              );
            })}
          </div>
          <button type="button" className="sa-btn" disabled={liveRunning} onClick={startCoCreate}>
            <Sparkles size={14} aria-hidden /> Start Spoken Co-Creation
          </button>
        </div>
      </Section>

      {/* Post-Meeting Assigned Daytime Tasks (`agent_tasks`) */}
      <Section title={`Daytime Agent Tasks (${tasks.length})`}>
        <div className="sa-row" style={{ marginBottom: 8, justifyContent: 'space-between' }}>
          <small style={{ opacity: 0.78 }}>Assigned from War Room · Runs safely in background</small>
          <button type="button" className="sa-btn sm" onClick={() => void runTasksNow()}>
            <Play size={12} aria-hidden /> Run Pending
          </button>
        </div>
        {!tasks.length ? (
          <small style={{ opacity: 0.65 }}>
            Meeting me tasks assign karo — yahan save hokar din bhar chalenge.
          </small>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {tasks.map((t) => (
              <div
                key={t.id}
                style={{
                  padding: '8px 10px',
                  borderRadius: 9,
                  background: 'rgba(255,255,255,0.04)',
                  border: `1px solid ${t.status === 'needs_approval' ? 'rgba(255,154,46,0.5)' : 'rgba(255,255,255,0.09)'}`,
                }}
              >
                <div className="sa-row" style={{ justifyContent: 'space-between' }}>
                  <small>
                    <b style={{ color: '#22e6ff' }}>{t.agentId.toUpperCase()}</b>
                    {t.dueTime ? ` · ${t.dueTime}` : ''} · <b>{t.status === 'done' ? 'completed' : t.status}</b>
                  </small>
                  <button
                    type="button"
                    className="sa-btn sm danger"
                    onClick={() => void deleteAgentTask(t.id)}
                    aria-label="Delete task"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                <div style={{ fontSize: 12.5, marginTop: 2 }}>{t.taskTitle}</div>
                {t.result && <small style={{ display: 'block', opacity: 0.8, marginTop: 3 }}>{t.result}</small>}
                {t.status === 'needs_approval' && (
                  <div className="sa-row" style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="sa-btn sm"
                      onClick={() => void updateAgentTaskStatus(t.id, 'done', 'Boss approved & completed manually.')}
                    >
                      Approve & Mark Done
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* Daily Scheduled Standup Notification + WhatsApp Reminder */}
      <Section title="Daily Standup Alarm & Notification">
        <div className="sa-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <input
            type="time"
            className="sa-in"
            value={standupTime}
            onChange={(e) => setStandupTime(e.target.value)}
          />
          <button type="button" className="sa-btn sm" onClick={() => void saveStandupTime()}>
            <Clock size={12} aria-hidden /> Save Daily Alarm
          </button>
          {standupEnabled && (
            <button type="button" className="sa-btn sm" onClick={() => void disableStandup()}>
              <Pause size={12} aria-hidden /> Pause Alarm
            </button>
          )}
        </div>
        <small style={{ opacity: 0.72, display: 'block', marginTop: 5 }}>
          Roz {standupTime} par notification aayegi: "Boss, War Room meeting ready" with 1-tap <b>Join Meet</b>.
        </small>
        <div className="sa-row" style={{ marginTop: 8 }}>
          <input
            className="sa-in"
            style={{ flex: 1 }}
            value={waContact}
            onChange={(e) => setWaContact(e.target.value)}
            placeholder="Optional WhatsApp contact (Sentinel confirmation)"
          />
          <button type="button" className="sa-btn sm" onClick={() => void composeWhatsAppInvite()}>
            <Send size={12} aria-hidden /> Draft WA
          </button>
        </div>
      </Section>
    </div>
  );
}

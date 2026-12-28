import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Check, Globe2, MessageSquare, Play, RotateCcw, ShieldCheck, Square, Users, Volume2, Workflow } from 'lucide-react';
import {
  ACTIVE_AGENT_EVENT,
  AGENTS_CHANGED_EVENT,
  getActiveAgentId,
  loadAgents,
  loadPipelineRules,
  saveAgentOverride,
  savePipelineRules,
  setActiveAgentId,
  type AgentDef,
  type AgentId,
  type PipelineRules,
} from '../lib/agents/registry';
import {
  clearAgentMemories,
  listAgentMemories,
  type AgentMemoryRow,
} from '../lib/agents/agentMemory';
import {
  EDGE_VOICE_OPTIONS,
  ELEVENLABS_CHANGED_EVENT,
  formatPitchPct,
  loadVoiceConfigs,
  resetAllAgentVoices,
  saveAgentVoice,
  speakAsAgent,
  stopAgentSpeech,
  type AgentVoiceConfig,
} from '../lib/elevenlabs';
import {
  agentPipeline,
  getPipelineHistory,
  subscribePipeline,
  type PipelineEvent,
} from '../lib/agents/pipeline';
import { loadJarvisSettings, saveJarvisSettings } from '../lib/jarvis-settings';
import { WAR_ROOM_OPEN_EVENT, type WarRoomLaunchDetail } from '../lib/jarvis-nav';
import { UltronAutomation } from '../plugins/automation';
import { WarRoomMeetView } from './WarRoomMeetView';
import { TeamMeetingHub } from './TeamMeetingHub';
import { AgentBoardView } from './AgentBoardView';
import { KnowledgeTrainerView } from './KnowledgeTrainerView';
import { VirtualWorldView } from './VirtualWorldView';
import { PairedTargetController } from './PairedTargetController';
import { VIRTUAL_WORLD_LOCK_EVENT, isWorldUnlocked, setWorldUnlocked } from '../lib/world/engine';
import { SA_CSS, Section, Toggle, msg } from './superagent/ui';

export type AgentsSubTab = 'agents' | 'meet' | 'team' | 'board' | 'world' | 'knowledge';

/**
 * Agents & Pipeline screen:
 *  - 9 Agents & Free Keyless Microsoft Edge Neural Voices (+ Adaptive Memory)
 *  - Live Voice "War Room" (Google Meet-style 10-member call: Boss + 9 Agents)
 *  - Shared Agent Board / Hangout transcript (`agent_board` SQLite table)
 */
export type AgentsPipelineTabProps = {
  initialSubTab?: AgentsSubTab;
  autoStartMeet?: 'standup' | 'cocreate' | null;
  onClearAutoStartMeet?: () => void;
  worldUnlocked?: boolean;
  onLockWorld?: () => void;
};

export function AgentsPipelineTab({
  initialSubTab = 'agents',
  autoStartMeet = null,
  onClearAutoStartMeet,
  worldUnlocked: worldUnlockedProp,
  onLockWorld,
}: AgentsPipelineTabProps = {}) {
  const [unlockedLocal, setUnlockedLocal] = useState<boolean>(isWorldUnlocked);
  const worldUnlocked = worldUnlockedProp ?? unlockedLocal;
  const [subTab, setSubTab] = useState<AgentsSubTab>(
    initialSubTab === 'world' && !worldUnlocked ? 'agents' : initialSubTab,
  );
  const [pendingStart, setPendingStart] = useState<'standup' | 'cocreate' | null>(autoStartMeet);
  const [agents, setAgents] = useState<AgentDef[]>(loadAgents);
  const [activeAgent, setActiveAgent] = useState<AgentId>(getActiveAgentId);
  const [voices, setVoices] = useState<Record<AgentId, AgentVoiceConfig>>(loadVoiceConfigs);
  const [rules, setRules] = useState<PipelineRules>(loadPipelineRules);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [speakingId, setSpeakingId] = useState<AgentId | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const cancelTestRef = useRef(false);
  const [demoRunning, setDemoRunning] = useState(false);
  const [events, setEvents] = useState<PipelineEvent[]>(() => getPipelineHistory().slice(-8));
  const [expanded, setExpanded] = useState<AgentId | null>('jarvis');
  const [agentMems, setAgentMems] = useState<AgentMemoryRow[]>([]);

  const refresh = useCallback(async () => {
    setAgents(loadAgents());
    setActiveAgent(getActiveAgentId());
    setVoices(loadVoiceConfigs());
    setRules(loadPipelineRules());
    if (expanded) {
      setAgentMems(await listAgentMemories(expanded, 10).catch(() => []));
    }
  }, [expanded]);

  useEffect(() => {
    const syncLock = () => setUnlockedLocal(isWorldUnlocked());
    window.addEventListener(VIRTUAL_WORLD_LOCK_EVENT, syncLock);
    return () => window.removeEventListener(VIRTUAL_WORLD_LOCK_EVENT, syncLock);
  }, []);

  useEffect(() => {
    setSubTab(initialSubTab === 'world' && !worldUnlocked ? 'agents' : initialSubTab);
  }, [initialSubTab, worldUnlocked]);

  useEffect(() => {
    if (!worldUnlocked && subTab === 'world') setSubTab('agents');
  }, [worldUnlocked, subTab]);

  useEffect(() => {
    if (autoStartMeet) {
      setSubTab('meet');
      setPendingStart(autoStartMeet);
    }
  }, [autoStartMeet]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<WarRoomLaunchDetail>).detail;
      if (detail?.subTab === 'meet' || detail?.subTab === 'team' || detail?.subTab === 'board') {
        setSubTab(detail.subTab);
      } else if (detail?.subTab === 'world' && isWorldUnlocked()) {
        setSubTab('world');
      } else if (detail?.subTab === 'pipeline') {
        setSubTab('agents');
      }
      if (detail?.autoStart) {
        setSubTab('meet');
        setPendingStart(detail.autoStart);
      }
    };
    window.addEventListener(WAR_ROOM_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(WAR_ROOM_OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    void refresh();
    const onSync = () => void refresh();
    window.addEventListener(AGENTS_CHANGED_EVENT, onSync);
    window.addEventListener(ACTIVE_AGENT_EVENT, onSync);
    window.addEventListener(ELEVENLABS_CHANGED_EVENT, onSync);
    const unsub = subscribePipeline((_ev, hist) => setEvents(hist.slice(-8)));
    return () => {
      window.removeEventListener(AGENTS_CHANGED_EVENT, onSync);
      window.removeEventListener(ACTIVE_AGENT_EVENT, onSync);
      window.removeEventListener(ELEVENLABS_CHANGED_EVENT, onSync);
      unsub();
    };
  }, [refresh]);

  const resetVoices = () => {
    setVoices(resetAllAgentVoices());
    setErr('');
    setNote('All 9 Microsoft Edge Neural voices reset to default human presets.');
  };

  const activateAgent = async (a: AgentDef) => {
    setActiveAgentId(a.id);
    setActiveAgent(a.id);
    saveJarvisSettings({ theme: a.themeId, assistantName: a.name });
    await UltronAutomation.setAssistantName({ name: a.name }).catch(() => undefined);
    setNote(`${a.name} active! Every command aur tool ab ${a.name} chalayega.`);
    await speakAsAgent(a.switchGreeting, a.id, loadJarvisSettings().ttsLang).catch(() => undefined);
  };

  const testVoice = async (agent: AgentDef) => {
    setErr('');
    setNote('');
    setSpeakingId(agent.id);
    try {
      const lang = loadJarvisSettings().ttsLang;
      const res = await speakAsAgent(agent.sampleLine, agent.id, lang);
      if (res.engine === 'edge') {
        setNote(`${agent.name} played via Edge Neural TTS (${voices[agent.id].voiceId}).`);
      } else {
        setNote(`${agent.name} played via offline ${res.engine === 'native' ? 'Android' : 'Browser'} TTS.`);
      }
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setSpeakingId(null);
    }
  };

  const testAllNineVoices = async () => {
    if (testingAll) {
      cancelTestRef.current = true;
      stopAgentSpeech();
      setTestingAll(false);
      setSpeakingId(null);
      return;
    }
    setTestingAll(true);
    cancelTestRef.current = false;
    setErr('');
    const lang = loadJarvisSettings().ttsLang;
    for (const a of agents) {
      if (cancelTestRef.current) break;
      setSpeakingId(a.id);
      setNote(`Testing ${a.name} (${voices[a.id].voiceName || voices[a.id].voiceId})…`);
      await speakAsAgent(a.switchGreeting, a.id, lang).catch(() => undefined);
    }
    setSpeakingId(null);
    setTestingAll(false);
    if (!cancelTestRef.current) setNote('Tested all 9 agent voices!');
  };

  const runDemoPipeline = async () => {
    setDemoRunning(true);
    setErr('');
    setNote('');
    try {
      const res = await agentPipeline.run('Ultron audit → Spidey action → Dilruba report', [
        { agent: 'jarvis', label: 'Orchestrating 9-agent handoff', run: async () => 'Plan ready: Ultron → Spidey → Vision → Dilruba' },
        { agent: 'ultron', label: 'Running deep system/code analysis', run: async (ctx) => { ctx.draft = 'Audit clear'; return 'System analysis complete'; } },
        { agent: 'spidey', label: 'Preparing shared app/tech action', run: async () => 'App bridge ready (shared tools)' },
        { agent: 'dilruba', label: 'Warm Hindi status wrap-up ready', run: async () => 'Boss ke liye warm summary ready hai' },
        { agent: 'sentinel', label: 'Final safety gate check', run: async (ctx) => { ctx.pendingAction = 'postInstagram'; return 'Approval gate enforced'; } },
      ]);
      setNote(res.ok ? 'Demo pipeline complete — saare 9 shared-tool agents connected hain.' : res.summary);
    } finally {
      setDemoRunning(false);
    }
  };

  return (
    <div className="sa">
      <style>{SA_CSS}</style>

      {/* Sub-navigation: 9 Agents & Voices | War Room Meet | Agent Board | Knowledge */}
      <div className="sa-row" style={{ gap: 5, marginBottom: 10 }}>
        <button
          type="button"
          className={`sa-btn sm ${subTab === 'agents' ? 'primary' : ''}`}
          style={{ flex: 1, paddingInline: 6 }}
          onClick={() => setSubTab('agents')}
        >
          <Workflow size={12} aria-hidden /> Agents
        </button>
        <button
          type="button"
          className={`sa-btn sm ${subTab === 'meet' ? 'primary' : ''}`}
          style={{ flex: 1, paddingInline: 6 }}
          onClick={() => setSubTab('meet')}
        >
          <Users size={12} aria-hidden /> Meet
        </button>
        <button
          type="button"
          className={`sa-btn sm ${subTab === 'team' ? 'primary' : ''}`}
          style={{ flex: 1, paddingInline: 6 }}
          onClick={() => setSubTab('team')}
        >
          <Users size={12} aria-hidden /> Team
        </button>
        <button
          type="button"
          className={`sa-btn sm ${subTab === 'board' ? 'primary' : ''}`}
          style={{ flex: 1, paddingInline: 6 }}
          onClick={() => setSubTab('board')}
        >
          <MessageSquare size={12} aria-hidden /> Board
        </button>
        {worldUnlocked && (
          <button
            type="button"
            className={`sa-btn sm ${subTab === 'world' ? 'primary' : ''}`}
            style={{ flex: 1, paddingInline: 6 }}
            onClick={() => setSubTab('world')}
          >
            <Globe2 size={12} aria-hidden /> World
          </button>
        )}
        <button
          type="button"
          className={`sa-btn sm ${subTab === 'knowledge' ? 'primary' : ''}`}
          style={{ flex: 1, paddingInline: 6 }}
          onClick={() => setSubTab('knowledge')}
        >
          <BookOpen size={12} aria-hidden /> Docs
        </button>
      </div>

      {subTab === 'meet' && (
        <WarRoomMeetView
          autoStart={pendingStart}
          onClearAutoStart={() => {
            setPendingStart(null);
            onClearAutoStartMeet?.();
          }}
        />
      )}

      {subTab === 'team' && <TeamMeetingHub />}

      {subTab === 'board' && <AgentBoardView />}

      {worldUnlocked && subTab === 'world' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <PairedTargetController />
          <VirtualWorldView
            onLockAndHide={() => {
              setWorldUnlocked(false);
              setSubTab('agents');
              onLockWorld?.();
            }}
          />
        </div>
      )}

      {subTab === 'knowledge' && <KnowledgeTrainerView />}

      {subTab === 'agents' && (
      <>
      <Section
        title="Edge Neural TTS (Free · Unlimited · Keyless)"
        hint="Direct on-device Microsoft Edge Neural voices (9 unique voices, zero API key, zero 401 errors). Offline ya >3s timeout par Android Built-in TTS silently activate hota hai."
      >
        <div className="sa-card">
          <div className="sa-row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <Volume2 size={15} aria-hidden />
            <b>9 Distinct Neural Voices</b>
            <span className="sa-badge on">FREE · KEYLESS</span>
            <span className="sa-badge">OFFLINE: ANDROID TTS</span>
          </div>
          <div className="sa-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="sa-btn sm primary" onClick={() => void testAllNineVoices()}>
              {testingAll ? <Square size={12} aria-hidden /> : <Volume2 size={13} aria-hidden />}
              {testingAll ? 'Stop Test' : 'Test All 9 Voices'}
            </button>
            <button type="button" className="sa-btn sm" onClick={resetVoices}>
              <RotateCcw size={12} aria-hidden /> Reset Defaults
            </button>
          </div>
        </div>
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </Section>

      <Section
        title="9-Agent Interconnected Pipeline"
        hint="Har ek agent ke paas SAARE phone tools hain (no restrictions) aur apni independent adaptive SQLite memory hai. Bolkar switch karo: 'Switch to Ultron', 'Dilruba ko bulao'."
      >
        <div className="sa-card">
          <Toggle
            checked={rules.speakHandoffs}
            onChange={(speakHandoffs) => setRules(savePipelineRules({ speakHandoffs }))}
            label="Speak agent handoffs"
            hint="Jab ek agent doosre ko task dega to apni Neural voice me bolega."
          />
          <Toggle
            checked={rules.injectMemory}
            onChange={(injectMemory) => setRules(savePipelineRules({ injectMemory }))}
            label="Auto-inject Shared + Per-Agent Memory"
            hint="Har turn me agent ki apni adaptive habits aur Shared Core notes inject honge."
          />
          <div className="sa-row" style={{ opacity: 0.9 }}>
            <ShieldCheck size={15} aria-hidden />
            <small>Sentinel Safety Gate: <b>LOCKED ON</b> (Send / Post se pehle Boss ka approval compulsory).</small>
          </div>
          <div className="sa-row">
            <button type="button" className="sa-btn primary sm" disabled={demoRunning} onClick={() => void runDemoPipeline()}>
              <Workflow size={13} aria-hidden /> {demoRunning ? 'Running…' : 'Test 9-Agent Pipeline'}
            </button>
          </div>
          {events.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
              {events.map((ev) => (
                <small key={ev.id} style={{ opacity: 0.85, fontSize: 11.5 }}>
                  <b>{ev.agentName}</b>{ev.fromAgent ? ` ← ${ev.fromAgent.toUpperCase()}` : ''}: {ev.label}
                </small>
              ))}
            </div>
          )}
        </div>
      </Section>

      <Section
        title="All 9 Agents (Shared Tools + Unique Voices + Adaptive Memory)"
        hint="Kisi bhi agent ko Activate karo ya uska naam, role, prompt, Voice ID aur adaptive memory dekho/edit karo."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {agents.map((a) => {
            const v = voices[a.id];
            const open = expanded === a.id;
            const isActive = activeAgent === a.id;
            return (
              <div
                key={a.id}
                className="sa-card"
                style={{
                  borderColor: isActive || open ? a.accent : undefined,
                  boxShadow: isActive ? `inset 0 0 0 1.5px ${a.accent}` : undefined,
                }}
              >
                <div className="sa-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : a.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      background: 'none',
                      border: 0,
                      color: 'inherit',
                      padding: 0,
                      textAlign: 'left',
                      flex: 1,
                      minWidth: 120,
                    }}
                  >
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        background: a.accent,
                        boxShadow: `0 0 8px ${a.accent}`,
                        flex: 'none',
                      }}
                    />
                    <span>
                      <b style={{ display: 'block', fontSize: 14 }}>
                        {a.name} {isActive ? '★' : ''}
                      </b>
                      <small style={{ opacity: 0.72, fontSize: 11 }}>{a.voiceStyle}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`sa-btn sm ${isActive ? 'primary' : ''}`}
                    onClick={() => void activateAgent(a)}
                  >
                    {isActive && <Check size={12} aria-hidden />} {isActive ? 'Active' : 'Use'}
                  </button>
                  <button
                    type="button"
                    className="sa-btn sm"
                    disabled={speakingId === a.id}
                    onClick={() => void testVoice(a)}
                  >
                    <Volume2 size={13} aria-hidden /> {speakingId === a.id ? '…' : 'Suno'}
                  </button>
                  {!a.locked && (
                    <input
                      type="checkbox"
                      checked={a.enabled}
                      aria-label={`Enable ${a.name}`}
                      onChange={(e) => setAgents(saveAgentOverride(a.id, { enabled: e.target.checked }))}
                    />
                  )}
                </div>
                <small style={{ opacity: 0.82, fontSize: 12, lineHeight: 1.35 }}>{a.roleHi}</small>
                <small style={{ opacity: 0.65, fontSize: 10.5 }}>
                  Voice: <b>{v.voiceName || v.voiceId}</b> · Rate {v.speed.toFixed(2)}× · Pitch {formatPitchPct(v.pitchPct)}
                </small>

                {open && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                    <small style={{ opacity: 0.7, fontSize: 10.5 }}>
                      Shared Tools: ALL ({a.tools.join(', ')})
                    </small>
                    <label style={{ fontSize: 11.5, opacity: 0.85 }}>
                      Agent Name
                      <input
                        className="sa-in"
                        style={{ width: '100%', marginTop: 4 }}
                        value={a.name}
                        maxLength={24}
                        onChange={(e) => setAgents(saveAgentOverride(a.id, { name: e.target.value }))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, opacity: 0.85 }}>
                      Microsoft Edge Neural Voice
                      <select
                        className="sa-in"
                        style={{ width: '100%', marginTop: 4 }}
                        value={v.voiceId}
                        onChange={(e) => setVoices(saveAgentVoice(a.id, { voiceId: e.target.value }))}
                      >
                        {EDGE_VOICE_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label} — {opt.id}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="sa-row" style={{ gap: 12 }}>
                      <label style={{ flex: 1, fontSize: 11.5 }}>
                        Rate ({v.speed.toFixed(2)}×)
                        <input
                          type="range"
                          min="0.7"
                          max="1.3"
                          step="0.01"
                          style={{ width: '100%' }}
                          value={v.speed}
                          onChange={(e) => setVoices(saveAgentVoice(a.id, { speed: parseFloat(e.target.value) }))}
                        />
                      </label>
                      <label style={{ flex: 1, fontSize: 11.5 }}>
                        Pitch ({formatPitchPct(v.pitchPct)})
                        <input
                          type="range"
                          min="-20"
                          max="20"
                          step="1"
                          style={{ width: '100%' }}
                          value={v.pitchPct ?? 0}
                          onChange={(e) => setVoices(saveAgentVoice(a.id, { pitchPct: parseInt(e.target.value, 10) }))}
                        />
                      </label>
                    </div>
                    <label style={{ fontSize: 11.5, opacity: 0.85 }}>
                      System Prompt
                      <textarea
                        className="sa-in"
                        rows={3}
                        style={{ width: '100%', marginTop: 4, resize: 'vertical' }}
                        value={a.defaultPrompt}
                        onChange={(e) => setAgents(saveAgentOverride(a.id, { systemPrompt: e.target.value }))}
                      />
                    </label>
                    <div style={{ padding: '6px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.04)' }}>
                      <div className="sa-row" style={{ justifyContent: 'space-between' }}>
                        <small><b>Adaptive Memory ({agentMems.length})</b></small>
                        {agentMems.length > 0 && (
                          <button
                            type="button"
                            className="sa-btn sm danger"
                            onClick={() => void clearAgentMemories(a.id).then(() => setAgentMems([]))}
                          >
                            Clear {a.name} memory
                          </button>
                        )}
                      </div>
                      {agentMems.slice(0, 4).map((m) => (
                        <small key={m.id} style={{ display: 'block', opacity: 0.78, fontSize: 11, marginTop: 3 }}>
                          • [{m.kind}] {m.title}
                        </small>
                      ))}
                      {!agentMems.length && (
                        <small style={{ opacity: 0.6, fontSize: 11 }}>
                          Is agent se baat karne par yeh aapki habits & tone automatically seekhega.
                        </small>
                      )}
                    </div>
                    <div className="sa-row">
                      <button type="button" className="sa-btn sm primary" onClick={() => void testVoice(a)}>
                        <Play size={12} aria-hidden /> Preview Voice
                      </button>
                      <Toggle
                        checked={v.enabled}
                        onChange={(enabled) => setVoices(saveAgentVoice(a.id, { enabled }))}
                        label="Edge Neural voice ON"
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Section>
      </>
      )}
    </div>
  );
}

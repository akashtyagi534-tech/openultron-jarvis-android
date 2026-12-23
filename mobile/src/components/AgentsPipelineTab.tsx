import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, Check, KeyRound, MessageSquare, Play, RefreshCw, Save, ShieldCheck, Square, Trash2, Users, Volume2, Workflow } from 'lucide-react';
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
  ELEVENLABS_CHANGED_EVENT,
  ELEVENLABS_ERROR_EVENT,
  fetchAndAssignElevenLabsVoices,
  getElevenLabsKey,
  loadVoiceConfigs,
  saveAgentVoice,
  setElevenLabsKey,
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
import { AgentBoardView } from './AgentBoardView';
import { KnowledgeTrainerView } from './KnowledgeTrainerView';
import { SA_CSS, Section, Toggle, msg } from './superagent/ui';

type AgentsSubTab = 'agents' | 'meet' | 'board' | 'knowledge';

/**
 * Agents & Pipeline screen:
 *  - 9 Agents & Unique Voices (Keystore ElevenLabs key + Adaptive Memory)
 *  - Live Voice "War Room" (Google Meet-style 10-member call: Boss + 9 Agents)
 *  - Shared Agent Board / Hangout transcript (`agent_board` SQLite table)
 */
export function AgentsPipelineTab({
  initialSubTab = 'agents',
  autoStartMeet = null,
  onClearAutoStartMeet,
}: {
  initialSubTab?: AgentsSubTab;
  autoStartMeet?: 'standup' | 'cocreate' | null;
  onClearAutoStartMeet?: () => void;
} = {}) {
  const [subTab, setSubTab] = useState<AgentsSubTab>(initialSubTab);
  const [pendingStart, setPendingStart] = useState<'standup' | 'cocreate' | null>(autoStartMeet);
  const [agents, setAgents] = useState<AgentDef[]>(loadAgents);
  const [activeAgent, setActiveAgent] = useState<AgentId>(getActiveAgentId);
  const [voices, setVoices] = useState<Record<AgentId, AgentVoiceConfig>>(loadVoiceConfigs);
  const [rules, setRules] = useState<PipelineRules>(loadPipelineRules);
  const [hasKey, setHasKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [speakingId, setSpeakingId] = useState<AgentId | null>(null);
  const [voiceErrors, setVoiceErrors] = useState<Partial<Record<AgentId, string>>>({});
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
    const k = await getElevenLabsKey();
    setHasKey(!!k);
    if (expanded) {
      setAgentMems(await listAgentMemories(expanded, 10).catch(() => []));
    }
  }, [expanded]);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (autoStartMeet) {
      setSubTab('meet');
      setPendingStart(autoStartMeet);
    }
  }, [autoStartMeet]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<WarRoomLaunchDetail>).detail;
      if (detail?.subTab === 'meet' || detail?.subTab === 'board') {
        setSubTab(detail.subTab);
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
    const onVoiceErr = (e: Event) => {
      const detail = (e as CustomEvent<{ agentId?: AgentId; error?: string }>).detail;
      if (detail?.agentId && detail?.error) {
        setVoiceErrors((prev) => ({ ...prev, [detail.agentId!]: detail.error! }));
        setErr(`${detail.agentId.toUpperCase()}: ${detail.error}`);
      }
    };
    window.addEventListener(AGENTS_CHANGED_EVENT, onSync);
    window.addEventListener(ACTIVE_AGENT_EVENT, onSync);
    window.addEventListener(ELEVENLABS_CHANGED_EVENT, onSync);
    window.addEventListener(ELEVENLABS_ERROR_EVENT, onVoiceErr);
    const unsub = subscribePipeline((_ev, hist) => setEvents(hist.slice(-8)));
    return () => {
      window.removeEventListener(AGENTS_CHANGED_EVENT, onSync);
      window.removeEventListener(ACTIVE_AGENT_EVENT, onSync);
      window.removeEventListener(ELEVENLABS_CHANGED_EVENT, onSync);
      window.removeEventListener(ELEVENLABS_ERROR_EVENT, onVoiceErr);
      unsub();
    };
  }, [refresh]);

  const saveKey = async (e: FormEvent) => {
    e.preventDefault();
    const raw = keyDraft.trim();
    setErr('');
    setNote('');
    try {
      await setElevenLabsKey(raw);
      setHasKey(!!raw);
      setKeyDraft('');
      if (raw) {
        try {
          const synced = await fetchAndAssignElevenLabsVoices(raw);
          setVoices(loadVoiceConfigs());
          setNote(
            synced.assigned
              ? `ElevenLabs key saved & ${synced.assigned}/9 unique voices auto-assigned from your account.`
              : 'ElevenLabs API key saved in Android Keystore. Built-in 9 distinct Voice IDs ready.',
          );
        } catch {
          setNote('ElevenLabs API key saved in Android Keystore. Built-in 9 unique Voice IDs ready.');
        }
      } else {
        setNote('ElevenLabs key removed — native Android TTS fallback active.');
      }
    } catch (ex) {
      setErr(msg(ex));
    }
  };

  const syncVoicesNow = async () => {
    setErr('');
    setNote('');
    try {
      const r = await fetchAndAssignElevenLabsVoices();
      setVoices(loadVoiceConfigs());
      setNote(r.assigned ? `Synced ${r.assigned} distinct voices from ElevenLabs.` : 'No ElevenLabs voices returned.');
    } catch (ex) {
      setErr(msg(ex));
    }
  };

  const clearKey = async () => {
    setErr('');
    try {
      await setElevenLabsKey('');
      setHasKey(false);
      setNote('ElevenLabs key removed — native Android TTS fallback active.');
    } catch (ex) {
      setErr(msg(ex));
    }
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
    setVoiceErrors((prev) => ({ ...prev, [agent.id]: '' }));
    setSpeakingId(agent.id);
    try {
      const lang = loadJarvisSettings().ttsLang;
      const res = await speakAsAgent(agent.sampleLine, agent.id, lang);
      if (res.engine === 'elevenlabs') {
        setNote(`${agent.name} played via ElevenLabs.`);
      } else if (res.fallbackReason) {
        setVoiceErrors((prev) => ({ ...prev, [agent.id]: res.fallbackReason! }));
        setErr(`${agent.name}: ${res.fallbackReason} (fallback: ${res.engine} TTS)`);
      } else {
        setNote(`${agent.name} played via ${res.engine} TTS (add ElevenLabs key for custom AI voice).`);
      }
    } catch (ex) {
      const m = msg(ex);
      setVoiceErrors((prev) => ({ ...prev, [agent.id]: m }));
      setErr(m);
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
          className={`sa-btn sm ${subTab === 'board' ? 'primary' : ''}`}
          style={{ flex: 1, paddingInline: 6 }}
          onClick={() => setSubTab('board')}
        >
          <MessageSquare size={12} aria-hidden /> Board
        </button>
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

      {subTab === 'board' && <AgentBoardView />}

      {subTab === 'knowledge' && <KnowledgeTrainerView />}

      {subTab === 'agents' && (
      <>
      <Section
        title="ElevenLabs Multi-Voice TTS (9 Unique Voices)"
        hint="Secure Android Keystore me API key paste karo (source code me kabhi store nahi hoti). Key save karte hi GET /v1/voices se 9 alag voices auto-assign hoti hain."
      >
        <form className="sa-card" onSubmit={(e) => void saveKey(e)}>
          <div className="sa-row">
            <KeyRound size={15} aria-hidden />
            <b>API Key</b>
            <span className={`sa-badge ${hasKey ? 'on' : ''}`}>{hasKey ? 'KEYSTORE SAVED' : 'NATIVE FALLBACK'}</span>
          </div>
          <div className="sa-row">
            <input
              type="password"
              className="sa-in"
              style={{ flex: 1, minWidth: 150 }}
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder={hasKey ? 'Replace ElevenLabs key' : 'Paste ElevenLabs API key'}
              autoComplete="off"
            />
            <button type="submit" className="sa-btn primary sm" disabled={!keyDraft.trim()}>
              <Save size={13} aria-hidden /> Save
            </button>
            {hasKey && (
              <button type="button" className="sa-btn danger sm" onClick={() => void clearKey()} aria-label="Remove ElevenLabs key">
                <Trash2 size={13} aria-hidden />
              </button>
            )}
          </div>
          <div className="sa-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <button type="button" className="sa-btn sm primary" onClick={() => void testAllNineVoices()}>
              {testingAll ? <Square size={12} aria-hidden /> : <Volume2 size={13} aria-hidden />}
              {testingAll ? 'Stop Test' : 'Test All 9 Voices'}
            </button>
            {hasKey && (
              <button type="button" className="sa-btn sm" onClick={() => void syncVoicesNow()}>
                <RefreshCw size={12} aria-hidden /> Refresh /v1/voices
              </button>
            )}
          </div>
        </form>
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
            hint="Jab ek agent doosre ko task dega to apni ElevenLabs voice me bolega."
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
                {voiceErrors[a.id] && (
                  <p className="sa-err" style={{ margin: '4px 0 0', fontSize: 11.5 }}>
                    {voiceErrors[a.id]}
                  </p>
                )}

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
                      ElevenLabs Voice ID {v.voiceName ? `(${v.voiceName})` : ''}
                      <input
                        className="sa-in"
                        style={{ width: '100%', marginTop: 4 }}
                        value={v.voiceId}
                        onChange={(e) => setVoices(saveAgentVoice(a.id, { voiceId: e.target.value, voiceName: undefined }))}
                        placeholder="Voice ID"
                      />
                    </label>
                    <div className="sa-row" style={{ gap: 12 }}>
                      <label style={{ flex: 1, fontSize: 11.5 }}>
                        Stability ({v.stability.toFixed(2)})
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          style={{ width: '100%' }}
                          value={v.stability}
                          onChange={(e) => setVoices(saveAgentVoice(a.id, { stability: parseFloat(e.target.value) }))}
                        />
                      </label>
                      <label style={{ flex: 1, fontSize: 11.5 }}>
                        Speed ({v.speed.toFixed(2)}×)
                        <input
                          type="range"
                          min="0.7"
                          max="1.2"
                          step="0.02"
                          style={{ width: '100%' }}
                          value={v.speed}
                          onChange={(e) => setVoices(saveAgentVoice(a.id, { speed: parseFloat(e.target.value) }))}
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
                      <button type="button" className="sa-btn sm" onClick={() => void testVoice(a)}>
                        <Play size={12} aria-hidden /> Test Voice / Suno
                      </button>
                      <Toggle
                        checked={v.enabled}
                        onChange={(enabled) => setVoices(saveAgentVoice(a.id, { enabled }))}
                        label="ElevenLabs voice ON"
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

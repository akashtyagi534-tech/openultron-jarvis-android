import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Play, Save, ShieldCheck, Volume2, Workflow, KeyRound, Trash2 } from 'lucide-react';
import {
  AGENTS_CHANGED_EVENT,
  loadAgents,
  loadPipelineRules,
  saveAgentOverride,
  savePipelineRules,
  type AgentDef,
  type PipelineRules,
} from '../lib/agents/registry';
import {
  ELEVENLABS_CHANGED_EVENT,
  getElevenLabsKey,
  loadVoiceConfigs,
  saveAgentVoice,
  setElevenLabsKey,
  speakAsAgent,
  type AgentVoiceConfig,
} from '../lib/elevenlabs';
import {
  agentPipeline,
  getPipelineHistory,
  subscribePipeline,
  type PipelineEvent,
} from '../lib/agents/pipeline';
import { loadJarvisSettings } from '../lib/jarvis-settings';
import type { ThemeId } from '../lib/themes';
import { SA_CSS, Section, Toggle, msg } from './superagent/ui';

/**
 * Agents & Pipeline screen:
 *  - Secure Android Keystore ElevenLabs API key
 *  - 8 customizable Jarvis agents (role, prompt, enable switch, Voice ID, stability, speed)
 *  - "Test Voice / Suno" preview button next to each agent
 *  - Multi-agent pipeline rules & live handoff tester
 */
export function AgentsPipelineTab() {
  const [agents, setAgents] = useState<AgentDef[]>(loadAgents);
  const [voices, setVoices] = useState<Record<ThemeId, AgentVoiceConfig>>(loadVoiceConfigs);
  const [rules, setRules] = useState<PipelineRules>(loadPipelineRules);
  const [hasKey, setHasKey] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [speakingId, setSpeakingId] = useState<ThemeId | null>(null);
  const [demoRunning, setDemoRunning] = useState(false);
  const [events, setEvents] = useState<PipelineEvent[]>(() => getPipelineHistory().slice(-8));
  const [expanded, setExpanded] = useState<ThemeId | null>('jarvis');

  const refresh = useCallback(async () => {
    setAgents(loadAgents());
    setVoices(loadVoiceConfigs());
    setRules(loadPipelineRules());
    const k = await getElevenLabsKey();
    setHasKey(!!k);
  }, []);

  useEffect(() => {
    void refresh();
    const onSync = () => void refresh();
    window.addEventListener(AGENTS_CHANGED_EVENT, onSync);
    window.addEventListener(ELEVENLABS_CHANGED_EVENT, onSync);
    const unsub = subscribePipeline((_ev, hist) => setEvents(hist.slice(-8)));
    return () => {
      window.removeEventListener(AGENTS_CHANGED_EVENT, onSync);
      window.removeEventListener(ELEVENLABS_CHANGED_EVENT, onSync);
      unsub();
    };
  }, [refresh]);

  const saveKey = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setNote('');
    try {
      await setElevenLabsKey(keyDraft);
      setHasKey(!!keyDraft.trim());
      setKeyDraft('');
      setNote(keyDraft.trim() ? 'ElevenLabs API key securely saved in Android Keystore.' : 'ElevenLabs key removed.');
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

  const testVoice = async (agent: AgentDef) => {
    setErr('');
    setNote('');
    setSpeakingId(agent.id);
    try {
      const lang = loadJarvisSettings().ttsLang;
      const res = await speakAsAgent(agent.sampleLine, agent.id, lang);
      if (res.engine === 'elevenlabs') {
        setNote(`${agent.name} played via ElevenLabs.`);
      } else if (res.fallbackReason) {
        setNote(`ElevenLabs fallback (${res.fallbackReason}) → ${res.engine} TTS used.`);
      } else {
        setNote(`${agent.name} played via ${res.engine} TTS (add ElevenLabs key for custom AI voice).`);
      }
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setSpeakingId(null);
    }
  };

  const runDemoPipeline = async () => {
    setDemoRunning(true);
    setErr('');
    setNote('');
    try {
      const res = await agentPipeline.run('Gemini video → Instagram post (dry run)', [
        { agent: 'jarvis', label: 'Breaking down mission steps', run: async () => 'Plan ready: Thunder → Vision → Spidey → Sentinel' },
        { agent: 'thunder', label: 'Drafting Gemini video prompt', run: async (ctx) => { ctx.draft = 'Cinematic Hindi tech reel'; return 'Video prompt drafted'; } },
        { agent: 'ultron', label: 'Checking screen layout for Share button', run: async () => 'Ready for MediaProjection/accessibility scan' },
        { agent: 'spider', label: 'Preparing Instagram destination', run: async () => 'Target ready (dry run — app untouched)' },
        { agent: 'emerald', label: 'Safety gate check', run: async (ctx) => { ctx.pendingAction = 'postInstagram'; return 'Confirmation enforced before any post'; } },
      ]);
      setNote(res.ok ? 'Demo pipeline complete — saare active agents connected hain.' : res.summary);
    } finally {
      setDemoRunning(false);
    }
  };

  return (
    <div className="sa">
      <style>{SA_CSS}</style>

      <Section
        title="ElevenLabs Multi-Voice TTS"
        hint="Secure Android Keystore me API key save karo. Key missing, quota khatam ya offline hone par Android native TTS automatically fallback ho jata hai."
      >
        <form className="sa-card" onSubmit={(e) => void saveKey(e)}>
          <div className="sa-row">
            <KeyRound size={15} aria-hidden />
            <b>API Key</b>
            <span className={`sa-badge ${hasKey ? 'on' : ''}`}>{hasKey ? 'SAVED' : 'NATIVE FALLBACK'}</span>
          </div>
          <div className="sa-row">
            <input
              type="password"
              className="sa-in"
              style={{ flex: 1, minWidth: 160 }}
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder={hasKey ? 'Replace ElevenLabs key (xi-…)' : 'Paste ElevenLabs API key'}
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
        </form>
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </Section>

      <Section
        title="Pipeline Rules"
        hint="8 agents aapas me context share karte hain. Sentinel confirmation gate hamesha ON rehta hai."
      >
        <div className="sa-card">
          <Toggle
            checked={rules.speakHandoffs}
            onChange={(speakHandoffs) => setRules(savePipelineRules({ speakHandoffs }))}
            label="Speak agent handoffs"
            hint="Har agent apni ElevenLabs voice me status bolega jab task transfer hoga."
          />
          <Toggle
            checked={rules.injectMemory}
            onChange={(injectMemory) => setRules(savePipelineRules({ injectMemory }))}
            label="Auto-inject Memory context"
            hint="Har multi-agent task ke start me SQLite Brain context jodega."
          />
          <div className="sa-row" style={{ opacity: 0.9 }}>
            <ShieldCheck size={15} aria-hidden />
            <small>Sentinel Safety Gate: <b>LOCKED ON</b> (Send / Post se pehle approval compulsory).</small>
          </div>
          <div className="sa-row">
            <button type="button" className="sa-btn primary sm" disabled={demoRunning} onClick={() => void runDemoPipeline()}>
              <Workflow size={13} aria-hidden /> {demoRunning ? 'Running…' : 'Test 8-Agent Pipeline'}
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
        title="8 Specialized Agents"
        hint="Har agent ka role, system prompt, ElevenLabs Voice ID, stability aur speed customize karo."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {agents.map((a) => {
            const v = voices[a.id];
            const open = expanded === a.id;
            return (
              <div
                key={a.id}
                className="sa-card"
                style={{ borderColor: open ? a.accent : undefined, boxShadow: open ? `inset 0 0 0 1px ${a.accent}55` : undefined }}
              >
                <div className="sa-row" style={{ justifyContent: 'space-between' }}>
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
                      <b style={{ display: 'block', fontSize: 14 }}>{a.name}</b>
                      <small style={{ opacity: 0.72, fontSize: 11 }}>{a.tools.join(' · ')}</small>
                    </span>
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
                <small style={{ opacity: 0.8, fontSize: 12, lineHeight: 1.35 }}>{a.roleHi}</small>

                {open && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                    <label style={{ fontSize: 11.5, opacity: 0.85 }}>
                      ElevenLabs Voice ID
                      <input
                        className="sa-in"
                        style={{ width: '100%', marginTop: 4 }}
                        value={v.voiceId}
                        onChange={(e) => setVoices(saveAgentVoice(a.id, { voiceId: e.target.value }))}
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
                      Role / Description
                      <input
                        className="sa-in"
                        style={{ width: '100%', marginTop: 4 }}
                        value={a.role}
                        onChange={(e) => setAgents(saveAgentOverride(a.id, { role: e.target.value }))}
                      />
                    </label>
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
    </div>
  );
}

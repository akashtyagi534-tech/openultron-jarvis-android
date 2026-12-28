import { useEffect, useState } from 'react';
import { Play, RotateCcw, Volume2 } from 'lucide-react';
import { AGENT_IDS, type AgentId } from '../lib/agents/registry';
import {
  formatPitchPct,
  getElevenLabsKey,
  getGeminiTtsKey,
  getTtsProvider,
  loadVoiceConfigs,
  resetAllAgentVoices,
  saveAgentVoice,
  setElevenLabsKey,
  setGeminiTtsKey,
  setTtsProvider,
  speakAsAgent,
  type AgentVoiceConfig,
  type TtsProvider,
} from '../lib/elevenlabs';

export type VoiceSettingsCardProps = {
  initialAgent?: AgentId;
  initialProvider?: TtsProvider;
};

/**
 * Compact Dilruba & 9-Agent Voice Profile settings card:
 *  - Default: Local Android TTS (zero latency, no 503 lag).
 *  - Optional opt-in BYOK providers: ElevenLabs and Gemini Audio, both with
 *    automatic silent fallback to Local TTS on error/timeout/missing key.
 *  - Sliders: Speed, Pitch, Stability, Expressiveness + Live Preview button.
 */
export function VoiceSettingsCard({ initialAgent = 'dilruba', initialProvider }: VoiceSettingsCardProps) {
  const [provider, setProviderState] = useState<TtsProvider>(initialProvider ?? getTtsProvider);
  const [agentId, setAgentId] = useState<AgentId>(initialAgent);
  const [voices, setVoices] = useState<Record<AgentId, AgentVoiceConfig>>(loadVoiceConfigs);
  const [elKey, setElKey] = useState('');
  const [gemKey, setGemKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    void Promise.all([getElevenLabsKey(), getGeminiTtsKey()]).then(([el, gm]) => {
      if (el) setElKey(el);
      if (gm) setGemKey(gm);
    });
  }, []);

  const cur = voices[agentId];

  const updateProvider = (next: TtsProvider) => {
    setProviderState(setTtsProvider(next));
    setStatus(
      next === 'local'
        ? 'Local Android TTS active (instant, zero latency).'
        : `Opt-in ${next === 'elevenlabs' ? 'ElevenLabs' : 'Gemini Audio'} selected (auto-falls back to Local TTS).`,
    );
  };

  const patchCur = (patch: Partial<AgentVoiceConfig>) => {
    setVoices(saveAgentVoice(agentId, patch));
  };

  const saveKey = async () => {
    if (provider === 'elevenlabs') {
      await setElevenLabsKey(elKey);
      setStatus(elKey.trim() ? 'ElevenLabs key saved securely on device.' : 'ElevenLabs key cleared.');
    } else if (provider === 'gemini') {
      await setGeminiTtsKey(gemKey);
      setStatus(gemKey.trim() ? 'Gemini TTS key saved securely on device.' : 'Gemini TTS key cleared.');
    }
  };

  const handlePreview = async () => {
    setBusy(true);
    setStatus('Testing voice preview…');
    try {
      const sample =
        agentId === 'dilruba'
          ? 'Namaste! Main Dilruba hoon — bataiye, aawaz bilkul natural aur clear lag rahi hai?'
          : `${agentId.toUpperCase()} online. Voice preview ready.`;
      const res = await speakAsAgent(sample, agentId, cur.lang || 'hi-IN', {
        providerOverride: provider,
      });
      setStatus(
        res.fallbackReason
          ? `Fallback -> ${res.engine.toUpperCase()} (${res.fallbackReason})`
          : `Played via ${res.engine.toUpperCase()}${res.voiceId ? ` · ${res.voiceId}` : ''}`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mx-sec" aria-label="Dilruba Voice Profile & TTS">
      <header className="mx-head">
        <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Volume2 size={14} aria-hidden /> Voice Profile &amp; TTS
        </h3>
        <span className="mx-badge mx-ok">{provider === 'local' ? 'Local (Fast)' : provider.toUpperCase()}</span>
      </header>
      <p className="mx-hint">
        Local Android TTS is default for instant replies. ElevenLabs &amp; Gemini Audio are optional BYOK upgrades with automatic Local TTS fallback.
      </p>

      <div className="mx-card" style={{ gap: 9, padding: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5 }}>
            <span>TTS Provider</span>
            <select
              value={provider}
              onChange={(e) => updateProvider(e.target.value as TtsProvider)}
              style={{ height: 36, padding: '0 8px', borderRadius: 9, background: 'rgba(0,0,0,.3)', color: 'inherit', border: '1px solid var(--edge, rgba(255,255,255,.15))' }}
            >
              <option value="local">Local Android TTS (Default)</option>
              <option value="elevenlabs">ElevenLabs (BYOK)</option>
              <option value="gemini">Gemini Audio (BYOK)</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5 }}>
            <span>Voice Profile</span>
            <select
              value={agentId}
              onChange={(e) => setAgentId(e.target.value as AgentId)}
              style={{ height: 36, padding: '0 8px', borderRadius: 9, background: 'rgba(0,0,0,.3)', color: 'inherit', border: '1px solid var(--edge, rgba(255,255,255,.15))' }}
            >
              {AGENT_IDS.map((id) => (
                <option key={id} value={id}>{id === 'dilruba' ? 'Dilruba (Female)' : id.toUpperCase()}</option>
              ))}
            </select>
          </label>
        </div>

        {provider === 'elevenlabs' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="password"
                value={elKey}
                onChange={(e) => setElKey(e.target.value)}
                placeholder="ElevenLabs API Key (stored locally)"
                autoComplete="off"
                style={{ flex: 1, height: 36, padding: '0 9px', borderRadius: 9, background: 'rgba(0,0,0,.25)', color: 'inherit', border: '1px solid var(--edge, rgba(255,255,255,.15))', fontSize: 12 }}
              />
              <button type="button" className="mx-secondary" style={{ minHeight: 36, padding: '0 10px', fontSize: 11.5 }} onClick={() => void saveKey()}>
                Save
              </button>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5 }}>
              <span>ElevenLabs Voice ID</span>
              <input
                value={cur.elevenLabsVoiceId || ''}
                onChange={(e) => patchCur({ elevenLabsVoiceId: e.target.value })}
                placeholder="e.g. EXAVITQu4vr4xnSDxMaL"
                style={{ height: 34, padding: '0 9px', borderRadius: 9, background: 'rgba(0,0,0,.25)', color: 'inherit', border: '1px solid var(--edge, rgba(255,255,255,.15))', fontSize: 12 }}
              />
            </label>
          </div>
        )}

        {provider === 'gemini' && (
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="password"
              value={gemKey}
              onChange={(e) => setGemKey(e.target.value)}
              placeholder="Google Gemini API Key (stored locally)"
              autoComplete="off"
              style={{ flex: 1, height: 36, padding: '0 9px', borderRadius: 9, background: 'rgba(0,0,0,.25)', color: 'inherit', border: '1px solid var(--edge, rgba(255,255,255,.15))', fontSize: 12 }}
            />
            <button type="button" className="mx-secondary" style={{ minHeight: 36, padding: '0 10px', fontSize: 11.5 }} onClick={() => void saveKey()}>
              Save
            </button>
          </div>
        )}

        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11.5 }}>
          <span>Speaking Speed <output style={{ float: 'right' }}>{cur.speed.toFixed(2)}x</output></span>
          <input type="range" min="0.7" max="1.3" step="0.02" value={cur.speed} onChange={(e) => patchCur({ speed: Number(e.target.value) })} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11.5 }}>
          <span>Pitch <output style={{ float: 'right' }}>{formatPitchPct(cur.pitchPct ?? 0)}</output></span>
          <input type="range" min="-20" max="20" step="1" value={cur.pitchPct ?? 0} onChange={(e) => patchCur({ pitchPct: Number(e.target.value) })} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11.5 }}>
          <span>Stability <output style={{ float: 'right' }}>{Math.round(cur.stability * 100)}%</output></span>
          <input type="range" min="0" max="1" step="0.05" value={cur.stability} onChange={(e) => patchCur({ stability: Number(e.target.value) })} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11.5 }}>
          <span>Expressiveness <output style={{ float: 'right' }}>{Math.round((cur.style ?? 0.5) * 100)}%</output></span>
          <input type="range" min="0" max="1" step="0.05" value={cur.style ?? 0.5} onChange={(e) => patchCur({ style: Number(e.target.value) })} />
        </label>

        <div className="mx-actions">
          <button
            type="button"
            className="mx-primary"
            style={{ minHeight: 36, fontSize: 12.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
            disabled={busy}
            onClick={() => void handlePreview()}
          >
            <Play size={12} aria-hidden /> {busy ? 'Speaking…' : 'Live Preview'}
          </button>
          <button
            type="button"
            className="mx-secondary"
            style={{ minHeight: 36, fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
            onClick={() => {
              setVoices(resetAllAgentVoices());
              setStatus('Reset all 9 voice profiles to defaults.');
            }}
          >
            <RotateCcw size={12} aria-hidden /> Reset
          </button>
        </div>

        {status && <p className="mx-note" style={{ fontSize: 11.5, margin: 0 }}>{status}</p>}
      </div>
    </section>
  );
}

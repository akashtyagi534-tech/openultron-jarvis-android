/**
 * Always-visible "Upload / Clone Voice" dialog for Android (and any HUD).
 *
 * - Uploads any WAV / MP3 / M4A / WebM / OGG / FLAC sample (3s–3m) to the live
 *   Render `velvetvoice-api` service (`POST /tts/clone` on
 *   https://velvetvoice-api.onrender.com by default).
 * - Assigns the cloned voice to all 9 Jarvis agents or any single agent —
 *   including Hacker and Dilruba.
 * - Saved profiles can be re-assigned per agent (`setVelvetActiveForAgent`)
 *   without re-uploading or re-cloning.
 */
import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mic,
  RefreshCw,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { AGENT_IDS, getActiveAgentId, loadAgents, type AgentId } from '../lib/agents/registry';
import {
  DEFAULT_VELVET_BACKEND_URL,
  VELVET_CONSENT_TEXT,
  VELVET_DEFAULT_TEST_TEXT,
  VELVET_VOICE_CHANGED_EVENT,
  checkVelvetHealth,
  formatClipDuration,
  getVelvetBackendUrl,
  hasVelvetConsent,
  implementVoiceClip,
  isAllowedReferenceUpload,
  loadVelvetActiveState,
  loadVelvetProfiles,
  measureAudioDuration,
  playVelvetAudio,
  removeVelvetProfile,
  setVelvetActiveForAgent,
  setVelvetActiveForAll,
  setVelvetBackendUrl,
  setVelvetConsent,
  setVelvetEnabled,
  validateClipDuration,
  type VelvetActiveState,
  type VelvetVoiceProfile,
} from '../lib/voice/velvetVoice';

export const OPEN_VOICE_CLONE_DIALOG_EVENT = 'ultron:open-voice-clone-dialog';

/** Open the Voice Clone dialog from the PhoneHud / Settings / HUD buttons. */
export function openVoiceCloneDialog(): void {
  try {
    window.dispatchEvent(new CustomEvent(OPEN_VOICE_CLONE_DIALOG_EVENT));
  } catch {
    /* ignore */
  }
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const EXTRA_AUDIO_EXTS = ['.webm', '.ogg', '.oga', '.opus', '.flac', '.aac', '.mp4'];

function isAudioSampleFile(file: File): boolean {
  if (isAllowedReferenceUpload(file)) return true;
  const m = /\.([a-zA-Z0-9]+)$/.exec(file.name.trim());
  const ext = m ? `.${m[1].toLowerCase()}` : '';
  if (EXTRA_AUDIO_EXTS.includes(ext)) return true;
  return (file.type || '').toLowerCase().startsWith('audio/');
}

type ClipDraft = { blob: Blob; name: string; durationSeconds: number };
type HealthState = { kind: 'idle' | 'checking' | 'ok' | 'error'; message: string };

export function VoiceCloneDialog({ onClose }: { onClose: () => void }) {
  const [backendUrl, setBackendUrl] = useState(() => getVelvetBackendUrl());
  const [health, setHealth] = useState<HealthState>({ kind: 'idle', message: '' });
  const [profiles, setProfiles] = useState<VelvetVoiceProfile[]>(() => loadVelvetProfiles());
  const [activeState, setActiveState] = useState<VelvetActiveState>(() => loadVelvetActiveState());
  const [clip, setClip] = useState<ClipDraft | null>(null);
  const [voiceName, setVoiceName] = useState('');
  const [targetAgent, setTargetAgent] = useState<'all' | AgentId>('all');
  const [consent, setConsent] = useState(() => hasVelvetConsent());
  const [busy, setBusy] = useState<'' | 'clone' | 'delete' | 'health'>('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [assignChoice, setAssignChoice] = useState<Record<string, '' | AgentId>>({});

  // All 9 agents in canonical order (Jarvis, Ultron, Spidey, Thunder, Vision,
  // Hacker, Biz, Sentinel, Dilruba) even if a user renamed/hid one.
  const agents = useMemo(() => {
    try {
      const loaded = loadAgents();
      const byId = new Map(loaded.map((a) => [a.id, a.name]));
      return AGENT_IDS.map((id) => ({ id, name: byId.get(id) || id }));
    } catch {
      return AGENT_IDS.map((id) => ({ id, name: id }));
    }
  }, []);

  const refresh = useCallback(() => {
    setProfiles(loadVelvetProfiles());
    setActiveState(loadVelvetActiveState());
  }, []);

  useEffect(() => {
    refresh();
    const onChange = () => refresh();
    window.addEventListener(VELVET_VOICE_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(VELVET_VOICE_CHANGED_EVENT, onChange);
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    setHealth({ kind: 'checking', message: 'Checking Render VelvetVoice…' });
    void checkVelvetHealth(getVelvetBackendUrl()).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setHealth({
          kind: 'ok',
          message: `Online · ${res.url}${res.modelLoaded === true ? ' · model loaded' : res.modelLoaded === false ? ' · model warming up' : ''}`,
        });
      } else {
        setHealth({
          kind: 'error',
          message: `Not ready yet (${res.status}) — Render free instance can take 30–50s to wake. Upload still retries automatically.`,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const previewUrl = useMemo(() => {
    if (!clip || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return '';
    return URL.createObjectURL(clip.blob);
  }, [clip]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        try {
          URL.revokeObjectURL(previewUrl);
        } catch {
          /* ignore */
        }
      }
    };
  }, [previewUrl]);

  const checkBackend = async () => {
    if (busy) return;
    setError('');
    setNote('');
    const saved = setVelvetBackendUrl(backendUrl);
    setBackendUrl(saved);
    setBusy('health');
    setHealth({ kind: 'checking', message: 'Checking Render VelvetVoice…' });
    const res = await checkVelvetHealth(saved);
    setBusy('');
    if (res.ok) {
      setHealth({
        kind: 'ok',
        message: `Online · ${res.url}${res.modelLoaded === true ? ' · model loaded' : res.modelLoaded === false ? ' · model warming up' : ''}`,
      });
      setNote(`VelvetVoice backend is live: ${res.url}`);
    } else {
      setHealth({
        kind: 'error',
        message: `Not ready yet (${res.status}) — Render free instance can take 30–50s to wake.`,
      });
      setError(`Health check failed: ${res.status}`);
    }
  };

  const onPickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setNote('');
    if (!isAudioSampleFile(file)) {
      setError('Choose an audio file: WAV, MP3, M4A, WebM, OGG or FLAC.');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setError('File is larger than 30 MB — use a clip up to 3 minutes.');
      return;
    }
    const measured = await measureAudioDuration(file).catch(() => 0);
    const verdict = validateClipDuration(measured, 0);
    if (!verdict.ok) {
      setError(verdict.error);
      return;
    }
    const base = file.name.replace(/\.[^.]+$/, '').trim();
    if (!voiceName.trim() && base) setVoiceName(base);
    setClip({ blob: file, name: file.name, durationSeconds: measured });
    setNote(
      measured > 0
        ? `${file.name} ready (${formatClipDuration(measured)}). Tap “Upload & Clone Voice” to clone it on Render.`
        : `${file.name} ready. Tap “Upload & Clone Voice” — Render will check the 3s–3m duration.`,
    );
  };

  const cloneVoice = async () => {
    if (busy) return;
    setError('');
    setNote('');
    if (!clip) {
      setError('Choose an audio sample file first (3 seconds to 3 minutes).');
      return;
    }
    if (!consent) {
      setError(`Tick “${VELVET_CONSENT_TEXT}” first.`);
      return;
    }
    setBusy('clone');
    setVelvetConsent(true);
    const fallbackName = clip.name.replace(/\.[^.]+$/, '').trim();
    const name = (voiceName.trim() || fallbackName || 'My Voice').slice(0, 80);
    const res = await implementVoiceClip(clip.blob, {
      name,
      consent: true,
      previewText: VELVET_DEFAULT_TEST_TEXT,
      ...(targetAgent === 'all' ? { assignToAll: true } : { agentId: targetAgent }),
    });
    setBusy('');
    if (!res.ok) {
      setError(`Voice clone failed on Render: ${res.error}`);
      return;
    }
    const label =
      targetAgent === 'all'
        ? 'all 9 agents (Jarvis + Hacker + Dilruba + …)'
        : agents.find((a) => a.id === targetAgent)?.name || targetAgent;
    setNote(`Cloned “${res.profile.name}” via ${getVelvetBackendUrl()} — assigned to ${label}.`);
    setClip(null);
    setVoiceName('');
    refresh();
    void playVelvetAudio(
      res.audioBlob,
      targetAgent === 'all' ? getActiveAgentId() : targetAgent,
      res.previewText,
    ).catch(() => undefined);
  };

  const assignProfile = (profile: VelvetVoiceProfile, agentId: AgentId) => {
    setVelvetActiveForAgent(agentId, profile.id);
    refresh();
    const agentName = agents.find((a) => a.id === agentId)?.name || agentId;
    setError('');
    setNote(`“${profile.name}” assigned to ${agentName}.`);
  };

  const useForAll = (profile: VelvetVoiceProfile) => {
    setVelvetActiveForAll(profile.id);
    refresh();
    setError('');
    setNote(`“${profile.name}” active for all 9 agents.`);
  };

  const toggleEnabled = () => {
    const next = !activeState.enabled;
    setVelvetEnabled(next);
    refresh();
    setError('');
    setNote(next ? 'VelvetVoice enabled.' : 'VelvetVoice disabled — Edge Neural TTS / Android TTS default voices active.');
  };

  const deleteProfile = async (profile: VelvetVoiceProfile) => {
    setBusy('delete');
    await removeVelvetProfile(profile.id);
    setBusy('');
    refresh();
    setNote(`“${profile.name}” profile deleted.`);
  };

  const activeSummary = (() => {
    if (!activeState.enabled) return 'VelvetVoice is OFF — Edge Neural TTS / Android TTS default voices are active.';
    const bits: string[] = [];
    if (activeState.global) {
      const p = profiles.find((x) => x.id === activeState.global);
      bits.push(`All agents → ${p?.name || activeState.global}`);
    }
    for (const [rawId, id] of Object.entries(activeState.agents)) {
      if (!id) continue;
      const norm = rawId as AgentId;
      const agentName = agents.find((a) => a.id === norm)?.name || rawId;
      const p = profiles.find((x) => x.id === id);
      bits.push(`${agentName} → ${p?.name || id}`);
    }
    return bits.length ? `Active: ${bits.join(' · ')}` : 'No active VelvetVoice profile yet — clone a voice or pick a saved one below.';
  })();

  return (
    <div className="vcd-scrim" onClick={onClose}>
      <style>{CSS}</style>
      <section
        className="vcd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Upload / Clone Voice"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="vcd-head">
          <div>
            <h2>
              <Mic size={16} aria-hidden /> Upload / Clone Voice
            </h2>
            <p>
              Upload an audio sample, clone it on the live Render <b>velvetvoice-api</b> service, and assign it to Jarvis or
              any of the 9 agents (including Hacker and Dilruba).
            </p>
          </div>
          <button type="button" className="vcd-x" onClick={onClose} aria-label="Close Upload / Clone Voice">
            <X size={18} />
          </button>
        </header>

        <div className="vcd-field">
          <label htmlFor="vcd-url">VelvetVoice Render backend URL</label>
          <div className="vcd-url-row">
            <input
              id="vcd-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={backendUrl}
              onChange={(e) => setBackendUrl(e.target.value)}
              placeholder={DEFAULT_VELVET_BACKEND_URL}
            />
            <button type="button" className="vcd-btn" onClick={() => void checkBackend()} disabled={busy !== ''}>
              {busy === 'health' ? <Loader2 size={14} className="vcd-spin" /> : <RefreshCw size={14} />}
              Check
            </button>
          </div>
          <div className={`vcd-health vcd-health-${health.kind}`} role="status">
            {health.kind === 'checking'
              ? health.message || 'Checking Render VelvetVoice…'
              : health.message || `Default live URL: ${DEFAULT_VELVET_BACKEND_URL}`}
          </div>
        </div>

        <div className="vcd-field">
          <label htmlFor="vcd-file">
            <Upload size={13} aria-hidden /> Audio sample file (WAV / MP3 / M4A / WebM / OGG / FLAC · 3s–3m)
          </label>
          <input
            id="vcd-file"
            type="file"
            accept=".wav,.mp3,.m4a,.mp4,.webm,.ogg,.oga,.opus,.flac,.aac,audio/*"
            onChange={(e) => void onPickFile(e)}
          />
          <small>
            Sent directly to Render <code>{getVelvetBackendUrl()}/tts/clone</code> as a base64 data URL. Nothing is uploaded
            anywhere else and the sample is not stored on the phone.
          </small>
        </div>

        {clip && (
          <div className="vcd-clip">
            <div className="vcd-clip-meta">
              <b>{clip.name}</b>
              <span>
                {clip.durationSeconds > 0 ? formatClipDuration(clip.durationSeconds) : 'duration validated on Render'} ·{' '}
                {(clip.blob.size / 1024).toFixed(1)} KB
              </span>
            </div>
            {previewUrl && <audio controls src={previewUrl} preload="metadata" />}
            <button type="button" className="vcd-btn" onClick={() => setClip(null)}>
              <Trash2 size={13} /> Remove
            </button>
          </div>
        )}

        <div className="vcd-grid">
          <div className="vcd-field">
            <label htmlFor="vcd-name">Cloned voice name</label>
            <input
              id="vcd-name"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              placeholder="e.g. Akash Voice / Mom Voice / Dilruba Clone"
              maxLength={80}
              autoComplete="off"
            />
          </div>
          <div className="vcd-field">
            <label htmlFor="vcd-agent">Assign cloned voice to</label>
            <select
              id="vcd-agent"
              value={targetAgent}
              onChange={(e) => setTargetAgent(e.target.value as 'all' | AgentId)}
            >
              <option value="all">All 9 agents (Jarvis + Hacker + Dilruba + …)</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} only
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="vcd-consent">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => {
              setConsent(e.target.checked);
              setVelvetConsent(e.target.checked);
            }}
          />
          <span>{VELVET_CONSENT_TEXT}</span>
        </label>

        <button
          type="button"
          className="vcd-btn vcd-primary"
          onClick={() => void cloneVoice()}
          disabled={busy !== ''}
          aria-label="Upload and clone voice on Render VelvetVoice"
        >
          {busy === 'clone' ? <Loader2 size={15} className="vcd-spin" /> : <Wand2 size={15} />}
          {busy === 'clone' ? 'Uploading & cloning on Render VelvetVoice…' : 'Upload & Clone Voice'}
        </button>

        {error && (
          <div className="vcd-error" role="alert">
            <AlertCircle size={14} aria-hidden /> {error}
          </div>
        )}
        {note && (
          <div className="vcd-note" role="status">
            <CheckCircle2 size={14} aria-hidden /> {note}
          </div>
        )}

        <div className="vcd-list-head">
          <b>Saved VelvetVoice profiles</b>
          <span>{profiles.length}</span>
        </div>
        <p className="vcd-active">{activeSummary}</p>

        {profiles.length === 0 ? (
          <p className="vcd-empty">
            No cloned voices yet. Upload a 3s–3m audio sample above and tap “Upload & Clone Voice”.
          </p>
        ) : (
          <ul className="vcd-list">
            {profiles.map((p) => {
              const activeAll = activeState.enabled && activeState.global === p.id;
              const activeAgents = activeState.enabled
                ? agents.filter((a) => activeState.agents[a.id] === p.id)
                : [];
              return (
                <li key={p.id}>
                  <div className="vcd-profile">
                    <div className="vcd-profile-head">
                      <b>{p.name}</b>
                      <span className="vcd-tag">{p.type === 'designed' ? 'designed' : 'cloned'}</span>
                      {activeAll && <span className="vcd-active-tag">● all agents</span>}
                      {activeAgents.map((a) => (
                        <span key={a.id} className="vcd-active-tag">
                          ● {a.name}
                        </span>
                      ))}
                    </div>
                    <small>
                      {p.id}
                      {p.durationSeconds ? ` · ${formatClipDuration(p.durationSeconds)} ref` : ''}
                    </small>
                    <div className="vcd-profile-actions">
                      <select
                        aria-label={`Assign ${p.name} to a Jarvis agent`}
                        value={assignChoice[p.id] || ''}
                        onChange={(e) => {
                          const v = e.target.value as '' | AgentId;
                          if (!v) return;
                          assignProfile(p, v);
                          setAssignChoice((prev) => ({ ...prev, [p.id]: '' }));
                        }}
                      >
                        <option value="">Assign to agent…</option>
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="vcd-btn"
                        onClick={() => useForAll(p)}
                        disabled={activeAll || busy !== ''}
                      >
                        Use for all 9
                      </button>
                      <button
                        type="button"
                        className="vcd-icon-btn"
                        aria-label={`Delete ${p.name}`}
                        onClick={() => void deleteProfile(p)}
                        disabled={busy !== ''}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="vcd-toggle-row">
          <button type="button" className="vcd-btn" onClick={toggleEnabled}>
            {activeState.enabled ? 'Disable VelvetVoice (use default voices)' : 'Enable VelvetVoice'}
          </button>
        </div>
      </section>
    </div>
  );
}

const CSS = `
.vcd-scrim{position:fixed;inset:0;z-index:85;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(0,0,0,.78);overflow-y:auto;-webkit-overflow-scrolling:touch}
.vcd-dialog{width:min(620px,100%);max-height:calc(100vh - 28px);overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:13px;padding:18px 18px 20px;border-radius:18px;border:1px solid var(--line,rgba(255,255,255,.16));background:#08131b;color:var(--text,#ffe8e4);box-shadow:0 24px 80px rgba(0,0,0,.75);font:14px/1.5 "Segoe UI Variable","Segoe UI",system-ui,sans-serif}
.vcd-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.vcd-head h2{margin:0;display:flex;align-items:center;gap:8px;font:700 15px/1.25 "Cascadia Mono",Consolas,monospace;letter-spacing:.12em;text-transform:uppercase;color:var(--acc,#ff2a1f)}
.vcd-head p{margin:6px 0 0;font-size:12px;line-height:1.5;color:var(--muted,#cdaea9)}
.vcd-head b{color:#fff}
.vcd-x{flex:none;display:grid;place-items:center;width:40px;height:40px;border:1px solid var(--line,rgba(255,255,255,.16));border-radius:10px;background:transparent;color:var(--text,#ffe8e4);cursor:pointer}
.vcd-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.vcd-field label{display:flex;align-items:center;gap:6px;font-size:12px;letter-spacing:.03em;color:var(--muted,#cdaea9)}
.vcd-field input,.vcd-field select,.vcd-profile-actions select{width:100%;min-height:46px;padding:0 12px;border-radius:12px;border:1px solid var(--line,rgba(255,255,255,.16));background:#0a1922;color:var(--text,#ffe8e4);font-size:15px}
.vcd-field input[type="file"]{padding:8px 10px;cursor:pointer;background:#0b1d28;border:1px dashed color-mix(in srgb,var(--acc,#ff2a1f) 60%,#ffffff 10%);color:#e9fbff}
.vcd-field input[type="file"]::file-selector-button{margin-right:10px;min-height:36px;padding:0 12px;border-radius:9px;border:0;background:var(--acc,#ff2a1f);color:#fff;font-weight:700;cursor:pointer}
.vcd-field small{font-size:11px;line-height:1.45;color:var(--muted,#cdaea9);overflow-wrap:anywhere}
.vcd-field code{font-size:11px;color:#c8f7ff}
.vcd-url-row{display:flex;gap:8px;align-items:stretch}
.vcd-url-row input{flex:1;min-width:0}
.vcd-url-row .vcd-btn{flex:none;min-width:92px}
.vcd-health{font-size:11px;line-height:1.4;padding:7px 10px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid var(--line,rgba(255,255,255,.1));color:var(--muted,#cdaea9);overflow-wrap:anywhere}
.vcd-health-ok{color:#9df0bd;border-color:rgba(75,224,138,.4);background:rgba(75,224,138,.1)}
.vcd-health-error{color:#ffcf9d;border-color:rgba(255,170,0,.4);background:rgba(255,170,0,.1)}
.vcd-clip{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.05);border:1px solid var(--line,rgba(255,255,255,.12))}
.vcd-clip-meta{display:flex;flex-direction:column;gap:2px;min-width:0}
.vcd-clip-meta b{font-size:13px;overflow-wrap:anywhere}
.vcd-clip-meta span{font-size:11px;color:var(--muted,#cdaea9)}
.vcd-clip audio{width:100%;height:36px}
.vcd-grid{display:grid;gap:10px;grid-template-columns:1fr}
@media(min-width:520px){.vcd-grid{grid-template-columns:1fr 1fr}}
.vcd-consent{display:flex;align-items:flex-start;gap:9px;font-size:12px;line-height:1.45;color:var(--muted,#cdaea9);cursor:pointer}
.vcd-consent input{width:20px;height:20px;margin-top:1px;flex:none;accent-color:var(--acc,#ff2a1f)}
.vcd-btn{min-height:46px;display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:0 14px;border-radius:12px;border:1px solid var(--line,rgba(255,255,255,.16));background:rgba(255,255,255,.06);color:var(--text,#ffe8e4);font-size:13px;font-weight:600;cursor:pointer}
.vcd-btn:disabled{opacity:.5;cursor:default}
.vcd-primary{width:100%;min-height:52px;background:var(--acc,#ff2a1f);border-color:transparent;color:#fff;font-size:14px;font-weight:800;letter-spacing:.02em;box-shadow:0 8px 26px color-mix(in srgb,var(--acc,#ff2a1f) 35%,transparent)}
.vcd-icon-btn{flex:none;display:grid;place-items:center;width:46px;height:46px;border-radius:12px;border:1px solid var(--line,rgba(255,255,255,.16));background:rgba(255,255,255,.06);color:#ffb4a8;cursor:pointer}
.vcd-icon-btn:disabled{opacity:.5;cursor:default}
.vcd-error,.vcd-note{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border-radius:12px;font-size:12px;line-height:1.45;overflow-wrap:anywhere}
.vcd-error{background:rgba(255,42,31,.14);border:1px solid rgba(255,42,31,.45);color:#ffb4a8}
.vcd-note{background:rgba(75,224,138,.12);border:1px solid rgba(75,224,138,.4);color:#9df0bd}
.vcd-list-head{display:flex;align-items:baseline;justify-content:space-between;font-size:12px}
.vcd-list-head span{color:var(--muted,#cdaea9)}
.vcd-active,.vcd-empty{margin:0;font-size:12px;line-height:1.45;color:var(--muted,#cdaea9);overflow-wrap:anywhere}
.vcd-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.vcd-list li{padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.05);border:1px solid var(--line,rgba(255,255,255,.1))}
.vcd-profile{display:flex;flex-direction:column;gap:7px;min-width:0}
.vcd-profile-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.vcd-profile-head b{font-size:13px;overflow-wrap:anywhere}
.vcd-tag{padding:1px 6px;border-radius:6px;background:rgba(255,255,255,.08);color:var(--muted,#cdaea9);font-size:10px}
.vcd-active-tag{font-size:10px;color:#9df0bd}
.vcd-profile small{font-size:11px;color:var(--muted,#cdaea9);overflow-wrap:anywhere}
.vcd-profile-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:stretch}
.vcd-profile-actions select{flex:1;min-width:140px}
.vcd-profile-actions .vcd-btn{flex:none}
.vcd-toggle-row{display:flex}
.vcd-toggle-row .vcd-btn{width:100%}
.vcd-spin{animation:vcd-rot 1s linear infinite}
@keyframes vcd-rot{to{transform:rotate(360deg)}}
`;

export default VoiceCloneDialog;

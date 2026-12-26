import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import { getActiveAgentId, loadAgents, type AgentId } from '../lib/agents/registry';
import {
  VELVET_CONSENT_TEXT,
  VELVET_DEFAULT_TEST_TEXT,
  VELVET_MAX_SECONDS,
  VELVET_MIN_SECONDS,
  VELVET_TEST_SAMPLES,
  VELVET_VOICE_CHANGED_EVENT,
  checkVelvetHealth,
  clearPendingVoiceClip,
  designVelvetVoice,
  formatClipDuration,
  getVelvetBackendUrl,
  getVelvetVoiceForAgent,
  hasVelvetConsent,
  implementVoiceClip,
  isAllowedReferenceUpload,
  loadVelvetActiveState,
  loadVelvetProfiles,
  measureAudioDuration,
  playVelvetAudio,
  removeVelvetProfile,
  setPendingVoiceClip,
  setVelvetActiveForAll,
  setVelvetBackendUrl,
  setVelvetConsent,
  setVelvetEnabled,
  stopVelvetPreview,
  validateClipDuration,
  velvetSpeak,
  type VelvetActiveState,
  type VelvetVoiceProfile,
} from '../lib/voice/velvetVoice';

type ClipDraft = {
  blob: Blob;
  name: string;
  durationSeconds: number;
  source: 'record' | 'upload';
};

type BusyKind = null | 'clone' | 'design' | 'test' | 'delete';

const inputStyle: React.CSSProperties = {
  background: 'var(--color-bg-secondary)',
  border: '1px solid var(--color-border)',
  color: 'var(--color-text)',
  borderRadius: 8,
  padding: '6px 10px',
  fontSize: 12,
  width: '100%',
};

function btnStyle(primary = false, disabled = false): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 12px',
    borderRadius: 8,
    fontSize: 12,
    fontWeight: 500,
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    background: primary ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
    color: primary ? '#fff' : 'var(--color-text)',
    border: primary ? '1px solid transparent' : '1px solid var(--color-border)',
  };
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function VoiceLabPanel() {
  const [backendUrl, setBackendUrl] = useState(getVelvetBackendUrl());
  const [health, setHealth] = useState<{ kind: 'idle' | 'checking' | 'ok' | 'error'; message: string }>({
    kind: 'idle',
    message: '',
  });
  const [profiles, setProfiles] = useState<VelvetVoiceProfile[]>(() => loadVelvetProfiles());
  const [activeState, setActiveState] = useState<VelvetActiveState>(() => loadVelvetActiveState());
  const [voiceName, setVoiceName] = useState('My Voice');
  const [consent, setConsent] = useState(() => hasVelvetConsent());
  const [targetAgent, setTargetAgent] = useState<'all' | AgentId>('all');
  const [clip, setClip] = useState<ClipDraft | null>(null);
  const [recording, setRecording] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [busy, setBusy] = useState<BusyKind>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [testText, setTestText] = useState(VELVET_DEFAULT_TEST_TEXT);
  const [designDesc, setDesignDesc] = useState('Warm, soft Hindi female voice — calm and playful');
  const [designName, setDesignName] = useState('');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const accumulatedMsRef = useRef(0);
  const finishRef = useRef<(autoStop?: boolean) => Promise<void>>(async () => undefined);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const agents = useMemo(() => {
    try {
      return loadAgents().map((a) => ({ id: a.id as AgentId, name: a.name }));
    } catch {
      return [] as Array<{ id: AgentId; name: string }>;
    }
  }, []);

  const refresh = useCallback(() => {
    setProfiles(loadVelvetProfiles());
    setActiveState(loadVelvetActiveState());
  }, []);

  useEffect(() => {
    const onChange = () => refresh();
    window.addEventListener(VELVET_VOICE_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(VELVET_VOICE_CHANGED_EVENT, onChange);
  }, [refresh]);

  const runHealthCheck = useCallback(async (url = getVelvetBackendUrl()) => {
    setHealth({ kind: 'checking', message: 'Checking VelvetVoice backend…' });
    const res = await checkVelvetHealth(url);
    if (res.ok) {
      setHealth({
        kind: 'ok',
        message: `Online${res.modelLoaded === true ? ' · model loaded' : res.modelLoaded === false ? ' · model warming up' : ''}`,
      });
    } else {
      setHealth({ kind: 'error', message: `Offline / not ready: ${res.status}` });
    }
  }, []);

  useEffect(() => {
    void runHealthCheck(getVelvetBackendUrl());
  }, [runHealthCheck]);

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

  const recorderCleanup = useCallback(() => {
    try {
      recorderRef.current?.stop();
    } catch {
      /* ignore */
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    });
    streamRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      recorderCleanup();
      stopVelvetPreview();
    };
  }, [recorderCleanup]);

  const attachClip = useCallback((next: ClipDraft) => {
    setClip(next);
    setPendingVoiceClip({ blob: next.blob, name: next.name, durationSeconds: next.durationSeconds });
    setStatus('');
    setError('');
  }, []);

  const beginRecording = async () => {
    setError('');
    setStatus('');
    if (recording !== 'idle') return;
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Microphone recording is not available in this browser/device.');
      }
      stopVelvetPreview();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size) chunksRef.current.push(e.data);
      };
      accumulatedMsRef.current = 0;
      startedAtRef.current = Date.now();
      rec.start(250);
      recorderRef.current = rec;
      streamRef.current = stream;
      setClip(null);
      setPendingVoiceClip(null);
      setElapsed(0);
      setRecording('recording');
    } catch (e) {
      recorderCleanup();
      setRecording('idle');
      setError(errText(e));
    }
  };

  const pauseRecording = () => {
    const rec = recorderRef.current;
    if (!rec || rec.state !== 'recording') return;
    accumulatedMsRef.current += Date.now() - startedAtRef.current;
    try {
      rec.pause();
      setRecording('paused');
    } catch (e) {
      setError(errText(e));
    }
  };

  const resumeRecording = () => {
    const rec = recorderRef.current;
    if (!rec || rec.state !== 'paused') return;
    startedAtRef.current = Date.now();
    try {
      rec.resume();
      setRecording('recording');
    } catch (e) {
      setError(errText(e));
    }
  };

  const finishRecording = useCallback(
    async (autoStop = false) => {
      const rec = recorderRef.current;
      if (!rec) return;
      const elapsedMs =
        accumulatedMsRef.current + (rec.state === 'recording' ? Date.now() - startedAtRef.current : 0);
      const durationHint = elapsedMs / 1000;
      const mime = rec.mimeType || 'audio/webm';
      const blobPromise = new Promise<Blob>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve(new Blob(chunksRef.current, { type: mime }));
        };
        rec.onstop = done;
        try {
          if (rec.state !== 'inactive') rec.stop();
          else done();
        } catch {
          done();
        }
      });
      streamRef.current?.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      });
      streamRef.current = null;
      recorderRef.current = null;
      setRecording('idle');
      const blob = await blobPromise;
      if (autoStop) setStatus('3 minute limit reach ho gayi — recording auto-stop ho gayi.');
      const verdict = validateClipDuration(durationHint, durationHint);
      if (!verdict.ok) {
        setError(verdict.error);
        return;
      }
      if (blob.size < 256) {
        setError('Recording empty hai — mic check karke dobara bolo.');
        return;
      }
      const name = voiceName.trim() || 'My Voice';
      attachClip({ blob, name, durationSeconds: durationHint, source: 'record' });
    },
    [attachClip, voiceName],
  );
  finishRef.current = finishRecording;

  useEffect(() => {
    if (recording === 'idle') return;
    const timer = globalThis.setInterval(() => {
      const rec = recorderRef.current;
      if (!rec) return;
      const ms =
        accumulatedMsRef.current + (rec.state === 'recording' ? Date.now() - startedAtRef.current : 0);
      const sec = ms / 1000;
      setElapsed(sec);
      if (sec >= VELVET_MAX_SECONDS) {
        void finishRef.current(true);
      }
    }, 200);
    return () => globalThis.clearInterval(timer);
  }, [recording]);

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setStatus('');
    if (!isAllowedReferenceUpload(file)) {
      setError('Only .wav, .mp3 or .m4a audio files are allowed.');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setError('File 30 MB se badi hai — 3 minute tak ki chhoti clip use karo.');
      return;
    }
    const measured = await measureAudioDuration(file).catch(() => 0);
    const verdict = validateClipDuration(measured, 0);
    if (!verdict.ok) {
      setError(verdict.error);
      return;
    }
    const base = file.name.replace(/\.[^.]+$/, '').trim();
    const name = voiceName.trim() && voiceName.trim() !== 'My Voice' ? voiceName.trim() : base || 'My Voice';
    if (!voiceName.trim() || voiceName.trim() === 'My Voice') setVoiceName(name);
    attachClip({ blob: file, name, durationSeconds: measured, source: 'upload' });
    setStatus(
      measured > 0
        ? `${file.name} attached (${formatClipDuration(measured)}). Ab "Implement this voice" dabao.`
        : `${file.name} attached. Ab "Implement this voice" dabao (duration server par validate hoga).`,
    );
  };

  const implement = async () => {
    setError('');
    setStatus('');
    if (!clip) {
      setError('Pehle 3s–3m voice clip record ya upload karo.');
      return;
    }
    if (!consent) {
      setError(`Required: tick "${VELVET_CONSENT_TEXT}" pehle.`);
      return;
    }
    setBusy('clone');
    setStatus('Waking up VelvetVoice server...');
    setVelvetConsent(true);
    const targetLabel = targetAgent === 'all' ? 'Jarvis + sab agents' : `${targetAgent} agent`;
    const res = await implementVoiceClip(clip.blob, {
      name: voiceName.trim() || clip.name || 'My Voice',
      fileName: clip.name,
      consent: true,
      waitForWarmup: true,
      onProgress: (message) => setStatus(message),
      ...(targetAgent === 'all' ? { assignToAll: true } : { agentId: targetAgent }),
    });
    setBusy(null);
    if (!res.ok) {
      setError(`Voice implement nahi huyi: ${res.error}`);
      return;
    }
    clearPendingVoiceClip();
    setClip(null);
    setStatus(`Voice implement ho gayi: "${res.profile.name}" — ${targetLabel} ab isi awaaz mein baat karenge.`);
    void playVelvetAudio(
      res.audioBlob,
      targetAgent === 'all' ? getActiveAgentId() : targetAgent,
      res.previewText,
    ).catch(() => undefined);
  };

  const runDesign = async () => {
    setError('');
    setStatus('');
    if (!designDesc.trim()) {
      setError('Voice description likho pehle.');
      return;
    }
    setBusy('design');
    setStatus('Waking up VelvetVoice server...');
    const res = await designVelvetVoice(designDesc, {
      name: designName.trim() || undefined,
      waitForWarmup: true,
      onProgress: (message) => setStatus(message),
      ...(targetAgent === 'all' ? { assignToAll: true } : { agentId: targetAgent }),
    });
    setBusy(null);
    if (!res.ok) {
      setError(`Voice design fail hui: ${res.error}`);
      return;
    }
    setStatus(`Designed voice "${res.profile.name}" implement ho gayi.`);
    void playVelvetAudio(
      res.audioBlob,
      targetAgent === 'all' ? getActiveAgentId() : targetAgent,
      res.previewText,
    ).catch(() => undefined);
  };

  const testSpeak = async () => {
    setError('');
    setStatus('');
    const text = testText.trim();
    if (!text) {
      setError('Test speech text likho.');
      return;
    }
    const agentForTest = targetAgent === 'all' ? getActiveAgentId() : targetAgent;
    const voiceId = getVelvetVoiceForAgent(agentForTest) || loadVelvetActiveState().global;
    if (!voiceId) {
      setError('Pehle koi voice implement ya select karo.');
      return;
    }
    setBusy('test');
    try {
      const out = await velvetSpeak(text, voiceId);
      const ok = await playVelvetAudio(out.audioBlob, agentForTest, text);
      setStatus(
        ok
          ? `Playing test speech with ${out.voiceName} (Hindi/Hinglish/English).`
          : 'Audio mila par play nahi hua — dobara "Test speak" tap karo.',
      );
      if (!ok) setError('Playback blocked — dobara "Test speak" tap karo.');
    } catch (e) {
      setError(`Test speak fail hua: ${errText(e)} (Render asleep ho sakta hai — 30s baad retry karo).`);
    } finally {
      setBusy(null);
    }
  };

  const saveBackend = async () => {
    const saved = setVelvetBackendUrl(backendUrl);
    setBackendUrl(saved);
    setStatus(`VelvetVoice backend URL saved: ${saved}`);
    await runHealthCheck(saved);
  };

  const activateAll = (p: VelvetVoiceProfile) => {
    setVelvetActiveForAll(p.id);
    setStatus(`"${p.name}" ab Jarvis + sab 9 agents ke liye active hai.`);
  };

  const deleteProfile = async (p: VelvetVoiceProfile) => {
    setBusy('delete');
    await removeVelvetProfile(p.id);
    setBusy(null);
    setStatus(`"${p.name}" profile delete ho gayi.`);
  };

  const activeProfile = activeState.global ? profiles.find((p) => p.id === activeState.global) || null : null;
  const agentOverrides = Object.entries(activeState.agents);
  const recordingActive = recording !== 'idle';

  return (
    <div className="flex flex-col gap-4">
      {/* Backend */}
      <div className="rounded-lg p-4" style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>VelvetVoice Backend URL</div>
          <span className="flex items-center gap-1.5 text-[11px]" style={{ color: health.kind === 'ok' ? 'var(--color-success)' : health.kind === 'error' ? 'var(--color-error)' : 'var(--color-text-tertiary)' }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'currentColor', display: 'inline-block' }} />
            {health.kind === 'checking' ? 'Checking…' : health.kind === 'ok' ? health.message : health.kind === 'error' ? health.message : 'Not checked'}
          </span>
        </div>
        <div className="flex gap-2">
          <input
            aria-label="VelvetVoice Backend URL"
            value={backendUrl}
            onChange={(e) => setBackendUrl(e.target.value)}
            placeholder="https://velvetvoice-api-production.up.railway.app"
            style={inputStyle}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" onClick={() => void saveBackend()} style={btnStyle(false)} disabled={health.kind === 'checking'}>
            {health.kind === 'checking' ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            Save & Check
          </button>
        </div>
        <p className="text-[11px] mt-2" style={{ color: 'var(--color-text-tertiary)' }}>
          Railway server with persistent volume — cloned voices restart ke baad bhi safe rehti hain. Backend offline ho to Jarvis automatically Edge Neural TTS / Android TTS par fallback karta hai.
        </p>
      </div>

      {/* Recorder + upload */}
      <div className="rounded-lg p-4" style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}>
        <div className="text-sm font-medium mb-1" style={{ color: 'var(--color-text)' }}>Voice Lab — clone your voice</div>
        <p className="text-[11px] mb-3" style={{ color: 'var(--color-text-tertiary)' }}>
          Record with the mic or upload a .wav / .mp3 / .m4a reference (3 seconds to 3 minutes). One tap implements the voice for Jarvis and all agents.
        </p>

        <div className="flex flex-wrap items-center gap-2 mb-3">
          {!recordingActive ? (
            <button type="button" onClick={() => void beginRecording()} style={btnStyle(true)}>
              <Mic size={14} /> Record voice
            </button>
          ) : (
            <>
              {recording === 'recording' ? (
                <button type="button" onClick={pauseRecording} style={btnStyle(false)}>
                  <Pause size={14} /> Pause
                </button>
              ) : (
                <button type="button" onClick={resumeRecording} style={btnStyle(false)}>
                  <Play size={14} /> Resume
                </button>
              )}
              <button type="button" onClick={() => void finishRecording(false)} style={btnStyle(true)}>
                <Square size={14} /> Stop & use clip
              </button>
              <span className="text-xs font-mono" style={{ color: recording === 'recording' ? 'var(--color-error)' : 'var(--color-text-secondary)' }}>
                {recording === 'recording' ? '● ' : '❚❚ '}
                {formatClipDuration(elapsed)} / {formatClipDuration(VELVET_MAX_SECONDS)}
              </span>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".wav,.mp3,.m4a,audio/wav,audio/x-wav,audio/mpeg,audio/mp4,audio/x-m4a"
            className="hidden"
            onChange={(e) => void onPickFile(e)}
          />
          <button type="button" onClick={() => fileInputRef.current?.click()} style={btnStyle(false)} disabled={recordingActive}>
            <Upload size={14} /> Upload .wav / .mp3 / .m4a
          </button>
        </div>
        <p className="text-[11px] mb-3" style={{ color: 'var(--color-text-tertiary)' }}>
          {VELVET_MIN_SECONDS}s minimum · 3:00 max · pause/resume supported while recording.
        </p>

        {clip && (
          <div className="rounded-md p-3 mb-3" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                {clip.source === 'record' ? 'Recorded clip' : 'Uploaded clip'} · {formatClipDuration(clip.durationSeconds)}
                {clip.durationSeconds > 0 ? ` (${clip.durationSeconds.toFixed(1)}s)` : ''}
              </span>
              <button type="button" onClick={() => { setClip(null); setPendingVoiceClip(null); }} style={btnStyle(false)}>
                <Trash2 size={12} /> Remove
              </button>
            </div>
            {previewUrl && (
              <audio controls src={previewUrl} style={{ width: '100%', height: 34 }} preload="metadata" />
            )}
          </div>
        )}

        <div className="grid gap-2 sm:grid-cols-2 mb-3">
          <label className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            Voice name
            <input
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              placeholder="e.g. Akash Voice / Mom Voice"
              style={{ ...inputStyle, marginTop: 4 }}
              maxLength={80}
            />
          </label>
          <label className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            Apply voice to
            <select
              value={targetAgent}
              onChange={(e) => setTargetAgent(e.target.value as 'all' | AgentId)}
              style={{ ...inputStyle, marginTop: 4 }}
            >
              <option value="all">All agents (Jarvis + 9 agents)</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name} only</option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex items-start gap-2 mb-3 text-xs cursor-pointer" style={{ color: 'var(--color-text-secondary)' }}>
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => { setConsent(e.target.checked); setVelvetConsent(e.target.checked); }}
            style={{ marginTop: 2 }}
          />
          <span>{VELVET_CONSENT_TEXT}</span>
        </label>

        <button type="button" onClick={() => void implement()} disabled={!clip || !consent || busy !== null} style={btnStyle(true, !clip || !consent || busy !== null)}>
          {busy === 'clone' ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
          {busy === 'clone' ? 'Cloning on Render VelvetVoice…' : 'Implement this voice'}
        </button>
        <p className="text-[11px] mt-2" style={{ color: 'var(--color-text-tertiary)' }}>
          Also works by voice: attach a clip and say “ye lo voice isko apne mein implement kar lo”, “is awaaz mein baat karo” or “copy this voice”.
        </p>

        <details className="mt-3">
          <summary className="text-xs cursor-pointer" style={{ color: 'var(--color-accent)' }}>
            Or design a brand-new voice from a description
          </summary>
          <div className="flex flex-col gap-2 mt-2">
            <input value={designName} onChange={(e) => setDesignName(e.target.value)} placeholder="Designed voice name (optional)" style={inputStyle} maxLength={80} />
            <textarea value={designDesc} onChange={(e) => setDesignDesc(e.target.value)} rows={2} style={{ ...inputStyle, resize: 'vertical' }} placeholder="e.g. deep cinematic male voice, slow and calm" />
            <button type="button" onClick={() => void runDesign()} disabled={busy !== null || !designDesc.trim()} style={btnStyle(false, busy !== null || !designDesc.trim())}>
              {busy === 'design' ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
              {busy === 'design' ? 'Designing…' : 'Design & implement voice'}
            </button>
          </div>
        </details>
      </div>

      {/* Test speech */}
      <div className="rounded-lg p-4" style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}>
        <div className="text-sm font-medium mb-2" style={{ color: 'var(--color-text)' }}>Test speech (Hindi / Hinglish / English)</div>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {VELVET_TEST_SAMPLES.map((s) => (
            <button key={s.lang} type="button" onClick={() => setTestText(s.text)} style={btnStyle(false)}>
              {s.label}
            </button>
          ))}
        </div>
        <textarea
          value={testText}
          onChange={(e) => setTestText(e.target.value)}
          rows={2}
          maxLength={2000}
          style={{ ...inputStyle, resize: 'vertical' }}
          placeholder="Hindi, Hinglish ya English test line likho…"
        />
        <div className="flex flex-wrap gap-2 mt-2">
          <button type="button" onClick={() => void testSpeak()} disabled={busy !== null} style={btnStyle(true, busy !== null)}>
            {busy === 'test' ? <Loader2 size={14} className="animate-spin" /> : <Volume2 size={14} />}
            {busy === 'test' ? 'Generating on VelvetVoice…' : 'Test speak'}
          </button>
          <button type="button" onClick={() => stopVelvetPreview()} style={btnStyle(false)}>
            <Square size={12} /> Stop
          </button>
        </div>
        <p className="text-[11px] mt-2" style={{ color: 'var(--color-text-tertiary)' }}>
          VelvetVoice audio plays through the shared lip-sync bus so Dilruba and all agents animate in sync.
        </p>
      </div>

      {(error || status) && (
        <div className="flex items-start gap-2 text-xs rounded-md px-3 py-2" style={{ background: error ? 'rgba(220,38,38,0.08)' : 'rgba(16,185,129,0.08)', color: error ? 'var(--color-error)' : 'var(--color-success)' }}>
          {error ? <AlertCircle size={14} style={{ marginTop: 1, flexShrink: 0 }} /> : <CheckCircle2 size={14} style={{ marginTop: 1, flexShrink: 0 }} />}
          <span className="break-words">{error || status}</span>
        </div>
      )}

      {/* Saved profiles */}
      <div className="rounded-lg p-4" style={{ background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border-subtle)' }}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>Saved VelvetVoice profiles</div>
          {activeState.enabled && (activeProfile || agentOverrides.length > 0) ? (
            <button type="button" onClick={() => { setVelvetEnabled(false); setStatus('VelvetVoice disabled — Edge Neural TTS / Android TTS default wapas active.'); }} style={btnStyle(false)}>
              Disable (use default voices)
            </button>
          ) : (
            <button type="button" onClick={() => { setVelvetEnabled(true); setStatus('VelvetVoice enabled.'); }} style={btnStyle(false)} disabled={!profiles.length}>
              Enable VelvetVoice
            </button>
          )}
        </div>
        <div className="text-[11px] mb-2" style={{ color: 'var(--color-text-tertiary)' }}>
          {!activeState.enabled
            ? 'VelvetVoice is off — Edge/default agent voices are active.'
            : activeProfile
              ? `Active for all agents: ${activeProfile.name}`
              : agentOverrides.length
                ? `Active overrides: ${agentOverrides.map(([a, id]) => `${a} → ${profiles.find((p) => p.id === id)?.name || id}`).join(', ')}`
                : 'No active profile — pick one below or implement a new voice.'}
        </div>
        {profiles.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--color-text-tertiary)' }}>No profiles yet. Record/upload a clip above and tap “Implement this voice”.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {profiles.map((p) => {
              const isActive = activeState.enabled && activeState.global === p.id;
              return (
                <div key={p.id} className="flex items-center justify-between gap-2 rounded-md px-3 py-2" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
                  <div className="min-w-0">
                    <div className="text-xs font-medium flex items-center gap-2" style={{ color: 'var(--color-text)' }}>
                      {p.name}
                      <span className="px-1.5 py-0.5 rounded text-[10px]" style={{ background: 'var(--color-bg-tertiary)', color: 'var(--color-text-tertiary)' }}>
                        {p.type === 'designed' ? 'designed' : 'cloned'}
                      </span>
                      {isActive && (
                        <span className="text-[10px]" style={{ color: 'var(--color-success)' }}>● active</span>
                      )}
                    </div>
                    <div className="text-[10px] mt-0.5" style={{ color: 'var(--color-text-tertiary)' }}>
                      {p.id}
                      {p.durationSeconds ? ` · ${formatClipDuration(p.durationSeconds)} ref` : ''}
                      {p.description ? ` · ${p.description.slice(0, 48)}` : ''}
                    </div>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button type="button" onClick={() => activateAll(p)} disabled={isActive} style={btnStyle(!isActive, isActive)}>
                      {isActive ? 'Active' : 'Use for all'}
                    </button>
                    <button type="button" onClick={() => void deleteProfile(p)} disabled={busy !== null} style={btnStyle(false, busy !== null)} aria-label={`Delete ${p.name}`}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <p className="text-[11px] mt-3" style={{ color: 'var(--color-text-tertiary)' }}>
          Voice ID Dilruba default (`hi-IN-SwaraNeural` / protected `06llJPvI62CjqSWOX9Gp`) aur Android TTS fallback intact rehte hain jab VelvetVoice off ya unreachable ho.
        </p>
      </div>
    </div>
  );
}

export default VoiceLabPanel;

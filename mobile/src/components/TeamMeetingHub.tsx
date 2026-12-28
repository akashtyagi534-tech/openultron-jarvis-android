import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MessageSquareText,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Trash2,
  User,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  TEAM_EMPLOYEES,
  clearTeamTranscript,
  getTeamEmployee,
  getTeamTranscript,
  runTeamMeetingTurn,
  type TeamMeetingMessage,
  type TeamMemberId,
} from '../lib/ultra/engines/brainEngine';
import {
  TEAM_VOICE_PRESETS,
  interruptTeamSpeech,
  speakTeamQueue,
} from '../lib/ultra/engines/voiceEngine';
import { onPhone } from '../lib/phone';
import { UltronAutomation } from '../plugins/automation';

type CallPhase = 'idle' | 'listening' | 'routing' | 'speaking';

type WebSpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getWebSpeechRecognition(): (new () => WebSpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => WebSpeechRecognitionLike;
    webkitSpeechRecognition?: new () => WebSpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * AI Team Meeting — live group-call UI with the user on top and 5 specialized
 * AI Employees below (Chiku, Golu, Pintu, Munna, Bablu), animated active-speaker
 * highlight, live Hinglish subtitles, distinct sequential voices, and real
 * executor tool execution.
 */
export function TeamMeetingHub() {
  const [phase, setPhase] = useState<CallPhase>('idle');
  const [muted, setMuted] = useState(false);
  const [activeSpeaker, setActiveSpeaker] = useState<TeamMemberId | null>(null);
  const [subtitle, setSubtitle] = useState<{ speaker: string; color: string; text: string } | null>(null);
  const [draft, setDraft] = useState('');
  const [transcript, setTranscript] = useState<TeamMeetingMessage[]>(getTeamTranscript);
  const [showTranscript, setShowTranscript] = useState(false);
  const [coordinatorNote, setCoordinatorNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [lastToolByMember, setLastToolByMember] = useState<Partial<Record<TeamMemberId, { kind: string; pending: boolean }>>>({});
  const recognitionRef = useRef<WebSpeechRecognitionLike | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      interruptTeamSpeech();
    };
  }, []);

  const stopAll = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    interruptTeamSpeech();
    setActiveSpeaker(null);
    setPhase('idle');
    setSubtitle(null);
  };

  const handleSubmitText = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean) return;
    interruptTeamSpeech();
    setErrorMsg('');
    setDraft('');
    setPhase('routing');
    setActiveSpeaker(null);
    setSubtitle({ speaker: 'Coordinator', color: '#22e6ff', text: 'Right team members pick ho rahe hain…' });

    try {
      const result = await runTeamMeetingTurn(clean, {
        onTurnReady: () => {
          setTranscript(getTeamTranscript());
        },
      });
      setTranscript(getTeamTranscript());

      if (result.turns.length === 0) {
        setPhase('idle');
        setSubtitle(null);
        return;
      }

      const nextTools: Partial<Record<TeamMemberId, { kind: string; pending: boolean }>> = {};
      for (const t of result.turns) {
        if (t.speakerId !== 'user' && t.toolKind) {
          nextTools[t.speakerId] = { kind: t.toolKind, pending: Boolean(t.pendingConfirm) };
        }
      }
      if (Object.keys(nextTools).length > 0) {
        setLastToolByMember((prev) => ({ ...prev, ...nextTools }));
      }

      const names = result.speakers.map((s) => getTeamEmployee(s.id).name).join(' + ');
      setCoordinatorNote(`Routed to ${names} · ${result.coordinatorVia}`);
      setPhase('speaking');

      await speakTeamQueue(
        result.turns
          .filter((t) => t.speakerId !== 'user')
          .map((t) => ({ memberId: t.speakerId as TeamMemberId, text: t.text })),
        {
          muted: mutedRef.current,
          gapMs: 110,
          onStart: (item) => {
            const emp = getTeamEmployee(item.memberId);
            setActiveSpeaker(emp.id);
            setSubtitle({ speaker: emp.name, color: emp.accentColor, text: item.text });
          },
          onEnd: () => {
            setActiveSpeaker(null);
          },
          onQueueDone: () => {
            setActiveSpeaker(null);
            setPhase('idle');
          },
        },
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
      setActiveSpeaker(null);
      setPhase('idle');
    }
  };

  const handleMicInterrupt = async () => {
    // Immediate barge-in: stop whichever agent is speaking right now.
    interruptTeamSpeech();
    setActiveSpeaker(null);
    setErrorMsg('');

    if (phase === 'listening') {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
      setPhase('idle');
      return;
    }

    setPhase('listening');
    setSubtitle({ speaker: 'Boss', color: '#3df58b', text: 'Sun raha hoon… bolo.' });

    if (onPhone()) {
      try {
        const res = await UltronAutomation.listenOnce({ lang: 'hi-IN' });
        const heard = (res?.text || '').trim();
        if (!heard) {
          setPhase('idle');
          setSubtitle({ speaker: 'System', color: '#94a3b8', text: 'Kuch sunai nahi diya — dubara try karo ya niche type karo.' });
          return;
        }
        await handleSubmitText(heard);
      } catch (e) {
        setPhase('idle');
        setErrorMsg(e instanceof Error ? e.message : 'Mic unavailable.');
      }
      return;
    }

    const Rec = getWebSpeechRecognition();
    if (!Rec) {
      setPhase('idle');
      setSubtitle({
        speaker: 'Mic',
        color: '#94a3b8',
        text: 'Browser mic recognition available nahi hai — niche message type karke Send dabao.',
      });
      return;
    }

    try {
      const rec = new Rec();
      rec.lang = 'hi-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      recognitionRef.current = rec;
      rec.onresult = (ev) => {
        const said = ev.results?.[0]?.[0]?.transcript?.trim() ?? '';
        recognitionRef.current = null;
        if (said) {
          void handleSubmitText(said);
        } else {
          setPhase('idle');
          setSubtitle(null);
        }
      };
      rec.onerror = () => {
        recognitionRef.current = null;
        setPhase('idle');
        setErrorMsg('Voice capture failed — try typing below.');
      };
      rec.onend = () => {
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
          setPhase((prev) => (prev === 'listening' ? 'idle' : prev));
        }
      };
      rec.start();
    } catch {
      recognitionRef.current = null;
      setPhase('idle');
      setErrorMsg('Could not start microphone.');
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void handleSubmitText(draft);
  };

  const handleClearMemory = () => {
    clearTeamTranscript();
    setTranscript([]);
    setLastToolByMember({});
    setCoordinatorNote('');
    setSubtitle(null);
  };

  const statusText =
    phase === 'listening'
      ? 'Listening (Boss)'
      : phase === 'routing'
        ? 'Routing Team'
        : phase === 'speaking'
          ? `Speaking: ${activeSpeaker ? getTeamEmployee(activeSpeaker).name : 'Team'}`
          : muted
            ? 'Ready (Muted)'
            : 'Live · Ready';

  return (
    <div className="tmh-root" aria-label="AI Team Meeting">
      <style>{TMH_CSS}</style>

      {/* Top Call Bar */}
      <div className="tmh-topbar">
        <div>
          <h3 className="tmh-title">AI Team Meeting</h3>
          <p className="tmh-sub">
            {statusText}
            {coordinatorNote ? ` · ${coordinatorNote}` : ''}
          </p>
        </div>
        <button
          type="button"
          className="tmh-chip-btn"
          aria-label="Clear team memory"
          onClick={handleClearMemory}
          title="Clear shared meeting memory"
        >
          <Trash2 size={14} aria-hidden />
        </button>
      </div>

      {/* Top Stage: User Tile */}
      <div className={`tmh-user-card ${phase === 'listening' ? 'is-listening' : ''}`}>
        <div className="tmh-user-avatar" aria-hidden>
          <User size={22} />
        </div>
        <div className="tmh-user-meta">
          <b>You (Boss)</b>
          <span>
            {phase === 'listening'
              ? 'Bol rahe ho — active agents interrupt ho gaye'
              : 'Tap Mic anytime to interrupt & speak'}
          </span>
        </div>
        <span className={`tmh-pill ${phase === 'listening' ? 'live' : ''}`}>
          {phase === 'listening' ? 'MIC ON' : 'HOST'}
        </span>
      </div>

      {/* 5 AI Employee Avatar Cards */}
      <div className="tmh-grid" role="list" aria-label="AI Team Employees">
        {TEAM_EMPLOYEES.map((emp) => {
          const isSpeaking = activeSpeaker === emp.id;
          const preset = TEAM_VOICE_PRESETS[emp.id];
          const toolInfo = lastToolByMember[emp.id];
          return (
            <article
              key={emp.id}
              role="listitem"
              className={`tmh-card ${isSpeaking ? 'is-speaking' : ''}`}
              style={{ ['--emp-color' as string]: emp.accentColor }}
            >
              <div className="tmh-card-head">
                <div className="tmh-avatar" aria-hidden>
                  {emp.initials}
                </div>
                {isSpeaking && (
                  <div className="tmh-eq" aria-hidden>
                    <i />
                    <i />
                    <i />
                  </div>
                )}
              </div>
              <b className="tmh-name">{emp.name}</b>
              <span className="tmh-role">{emp.shortRole}</span>
              <small className="tmh-voice">{preset.label}</small>
              {toolInfo && (
                <span className={`tmh-tool-badge ${toolInfo.pending ? 'pending' : ''}`}>
                  <Wrench size={10} aria-hidden />
                  {toolInfo.pending ? 'Needs confirm' : toolInfo.kind}
                </span>
              )}
            </article>
          );
        })}
      </div>

      {/* Live Hinglish Subtitle Bar */}
      <div className="tmh-subtitle" role="status" aria-live="polite">
        <span
          className="tmh-sub-dot"
          style={{ background: subtitle?.color ?? '#334155' }}
          aria-hidden
        />
        <div className="tmh-sub-body">
          {subtitle ? (
            <>
              <b style={{ color: subtitle.color }}>{subtitle.speaker}:</b> {subtitle.text}
            </>
          ) : (
            <span className="tmh-muted-text">
              Live Hinglish subtitles appear here when Chiku, Golu, Pintu, Munna, or Bablu speak.
            </span>
          )}
        </div>
      </div>

      {errorMsg && (
        <p className="tmh-error" role="alert">
          {errorMsg}
        </p>
      )}

      {/* Composer */}
      <form className="tmh-composer" onSubmit={handleFormSubmit}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Ask team (e.g. brand email aur Reel idea do)..."
          aria-label="Message AI Team Meeting"
        />
        <button type="submit" className="tmh-send-btn" disabled={!draft.trim() || phase === 'routing'} aria-label="Send to team">
          <Send size={16} aria-hidden />
        </button>
      </form>

      {/* Call Controls Dock */}
      <div className="tmh-dock">
        <button
          type="button"
          className={`tmh-dock-btn ${muted ? 'warn' : ''}`}
          onClick={() => setMuted((v) => !v)}
          aria-label={muted ? 'Unmute team voices' : 'Mute team voices'}
        >
          {muted ? <VolumeX size={18} aria-hidden /> : <Volume2 size={18} aria-hidden />}
          <span>{muted ? 'Muted' : 'Audio'}</span>
        </button>

        <button
          type="button"
          className={`tmh-mic-btn ${phase === 'listening' ? 'active' : ''}`}
          onClick={() => void handleMicInterrupt()}
          aria-label={phase === 'listening' ? 'Stop listening' : 'Interrupt and speak'}
        >
          {phase === 'listening' ? <MicOff size={22} aria-hidden /> : <Mic size={22} aria-hidden />}
        </button>

        <button
          type="button"
          className="tmh-dock-btn"
          onClick={() => setShowTranscript((v) => !v)}
          aria-expanded={showTranscript}
          aria-label="Toggle meeting transcript"
        >
          <MessageSquareText size={18} aria-hidden />
          <span>{transcript.length}</span>
          {showTranscript ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
        </button>

        <button
          type="button"
          className="tmh-dock-btn danger"
          onClick={stopAll}
          aria-label="Stop team speech"
        >
          <PhoneOff size={18} aria-hidden />
          <span>Stop</span>
        </button>
      </div>

      {/* Collapsible Shared Transcript */}
      {showTranscript && (
        <div className="tmh-transcript" aria-label="Shared meeting transcript">
          {transcript.length === 0 ? (
            <p className="tmh-muted-text" style={{ margin: 0, fontSize: 12 }}>
              Abhi koi meeting turn nahi hua.
            </p>
          ) : (
            transcript.map((m) => {
              const color = m.speakerId === 'user' ? '#3df58b' : getTeamEmployee(m.speakerId).accentColor;
              return (
                <div key={m.id} className="tmh-log-row">
                  <div className="tmh-log-head">
                    <b style={{ color }}>{m.speakerName}</b>
                    {m.toolKind && (
                      <span className="tmh-log-tool">
                        {m.pendingConfirm ? 'Confirm needed · ' : ''}
                        {m.toolKind}
                      </span>
                    )}
                  </div>
                  <p>{m.text}</p>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

const TMH_CSS = `
.tmh-root{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:16px;background:linear-gradient(180deg,#08131d 0%,#050b12 100%);border:1px solid rgba(255,255,255,.09);color:#e6f4ff}
.tmh-topbar{display:flex;align-items:center;justify-content:space-between;gap:8px}
.tmh-title{margin:0;font-size:15px;font-weight:700;letter-spacing:.01em}
.tmh-sub{margin:2px 0 0;font-size:11px;color:#8cb2c7}
.tmh-chip-btn{width:32px;height:32px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.05);color:#cbd5e1;display:grid;place-items:center;cursor:pointer}
.tmh-user-card{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:14px;background:rgba(61,245,139,.07);border:1px solid rgba(61,245,139,.25);transition:box-shadow .2s,border-color .2s}
.tmh-user-card.is-listening{border-color:#3df58b;box-shadow:0 0 0 2px rgba(61,245,139,.25),0 0 20px rgba(61,245,139,.2)}
.tmh-user-avatar{width:42px;height:42px;border-radius:50%;background:linear-gradient(135deg,#10b981,#047857);color:#fff;display:grid;place-items:center;flex:none}
.tmh-user-meta{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.tmh-user-meta b{font-size:13px}
.tmh-user-meta span{font-size:11px;color:#9cc2b2}
.tmh-pill{font-size:10px;font-weight:700;letter-spacing:.06em;padding:3px 8px;border-radius:999px;background:rgba(255,255,255,.08);color:#c7f9da}
.tmh-pill.live{background:#22c55e;color:#052e16}
.tmh-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(122px,1fr));gap:8px}
.tmh-card{--emp-color:#38bdf8;position:relative;display:flex;flex-direction:column;gap:4px;padding:10px;border-radius:14px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);transition:transform .18s,border-color .18s,box-shadow .18s}
.tmh-card.is-speaking{border-color:var(--emp-color);transform:translateY(-2px);box-shadow:0 0 0 2px color-mix(in srgb,var(--emp-color) 45%,transparent),0 8px 22px color-mix(in srgb,var(--emp-color) 28%,transparent);animation:tmh-pulse 1.3s ease-in-out infinite}
@keyframes tmh-pulse{0%,100%{box-shadow:0 0 0 2px color-mix(in srgb,var(--emp-color) 40%,transparent),0 6px 18px color-mix(in srgb,var(--emp-color) 22%,transparent)}50%{box-shadow:0 0 0 3px color-mix(in srgb,var(--emp-color) 75%,transparent),0 10px 26px color-mix(in srgb,var(--emp-color) 38%,transparent)}}
.tmh-card-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:2px}
.tmh-avatar{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:13px;color:#071018;background:var(--emp-color);box-shadow:0 4px 12px color-mix(in srgb,var(--emp-color) 35%,transparent)}
.tmh-eq{display:inline-flex;align-items:flex-end;gap:2px;height:16px}
.tmh-eq i{display:block;width:3px;border-radius:2px;background:var(--emp-color);animation:tmh-bar .65s ease-in-out infinite alternate}
.tmh-eq i:nth-child(2){animation-delay:.18s}
.tmh-eq i:nth-child(3){animation-delay:.35s}
@keyframes tmh-bar{from{height:4px}to{height:16px}}
.tmh-name{font-size:13px;line-height:1.2}
.tmh-role{font-size:11px;color:#a5c2d4}
.tmh-voice{font-size:10px;color:#7d9cb0}
.tmh-tool-badge{margin-top:2px;align-self:flex-start;display:inline-flex;align-items:center;gap:4px;font-size:10px;padding:2px 6px;border-radius:999px;background:rgba(56,189,248,.16);color:#bae6fd}
.tmh-tool-badge.pending{background:rgba(250,204,21,.18);color:#fef08a}
.tmh-subtitle{display:flex;align-items:flex-start;gap:8px;min-height:46px;padding:9px 11px;border-radius:12px;background:rgba(2,8,15,.88);border:1px solid rgba(255,255,255,.12);font-size:12.5px;line-height:1.4}
.tmh-sub-dot{width:8px;height:8px;border-radius:50%;margin-top:5px;flex:none}
.tmh-sub-body{flex:1;min-width:0}
.tmh-muted-text{color:#7f9db2}
.tmh-error{margin:0;padding:7px 10px;border-radius:10px;background:rgba(239,68,68,.15);border:1px solid rgba(239,68,68,.4);color:#fecaca;font-size:11.5px}
.tmh-composer{display:flex;gap:8px}
.tmh-composer input{flex:1;min-width:0;height:40px;padding:0 12px;border-radius:12px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);color:#fff;font-size:12.5px}
.tmh-send-btn{width:40px;height:40px;border-radius:12px;border:0;background:#22e6ff;color:#04121b;display:grid;place-items:center;cursor:pointer;flex:none}
.tmh-send-btn:disabled{opacity:.45;cursor:not-allowed}
.tmh-dock{display:flex;align-items:center;justify-content:space-around;gap:8px;padding:6px 4px 2px}
.tmh-dock-btn{display:inline-flex;align-items:center;gap:5px;min-height:38px;padding:0 12px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#e2e8f0;font-size:11.5px;cursor:pointer}
.tmh-dock-btn.warn{border-color:rgba(251,191,36,.45);color:#fde68a}
.tmh-dock-btn.danger{border-color:rgba(248,113,113,.45);background:rgba(239,68,68,.18);color:#fecaca}
.tmh-mic-btn{width:54px;height:54px;border-radius:50%;border:0;background:linear-gradient(135deg,#22e6ff,#0284c7);color:#03131c;display:grid;place-items:center;cursor:pointer;box-shadow:0 6px 20px rgba(34,230,255,.35)}
.tmh-mic-btn.active{background:linear-gradient(135deg,#22c55e,#15803d);color:#fff;box-shadow:0 0 0 5px rgba(34,197,94,.25)}
.tmh-transcript{display:flex;flex-direction:column;gap:8px;max-height:220px;overflow-y:auto;padding:10px;border-radius:12px;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.08)}
.tmh-log-row{display:flex;flex-direction:column;gap:2px}
.tmh-log-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px}
.tmh-log-tool{font-size:10px;color:#93c5fd}
.tmh-log-row p{margin:0;font-size:12px;color:#dbeafe;line-height:1.35}
`;

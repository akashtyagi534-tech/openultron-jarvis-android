import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Mic, Square, Video } from 'lucide-react';
import { RemoteBridge, type RemoteStreamStateEvent } from '../plugins/remoteBridge';
import {
  fetchLatestStreamAudio,
  fetchLatestStreamFrame,
  normalizeAudioDataUrl,
  normalizeImageDataUrl,
  stopActiveRemoteStreams,
  subscribeRemoteStream,
  type ActiveRemoteStreamSession,
  type RemoteStreamAudioSegment,
} from '../lib/remote/remoteBridge';

const POLL_MS = 1500;

/**
 * Visibly disclosed Live Camera & Audio Intercom overlay card.
 *
 * Shows active status indicators and a working Stop button on BOTH devices:
 *  - Target device: listens to native `RemoteBridge` streamStateChanged events
 *    and lets the owner immediately halt camera/microphone sharing.
 *  - Controller device: polls `/relay/stream/frame/{deviceId}` (live JPEG viewer)
 *    and `/relay/stream/audio/{deviceId}` (sequential WAV segment playback).
 */
export function RemoteStreamViewer() {
  const [session, setSession] = useState<ActiveRemoteStreamSession | null>(null);
  const [targetState, setTargetState] = useState<RemoteStreamStateEvent>({
    cameraStreaming: false,
    micStreaming: false,
    cameraLens: 'back',
    cameraController: '',
    micController: '',
  });
  const [frameUrl, setFrameUrl] = useState<string>('');
  const [frameLens, setFrameLens] = useState<string>('back');
  const [frameTime, setFrameTime] = useState<number>(0);
  const [frameStatus, setFrameStatus] = useState<string>('');
  const [audioStatus, setAudioStatus] = useState<string>('');
  const [audioCount, setAudioCount] = useState<number>(0);

  const audioSeqRef = useRef<number>(0);
  const audioQueueRef = useRef<RemoteStreamAudioSegment[]>([]);
  const playingAudioRef = useRef<HTMLAudioElement | null>(null);
  const isPlayingRef = useRef<boolean>(false);

  // Subscribe to controller active stream state.
  useEffect(() => subscribeRemoteStream(setSession), []);

  // Subscribe to target device native streaming state so the owner always sees an active indicator + Stop button.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let alive = true;
    void RemoteBridge.getStatus()
      .then((st) => {
        if (!alive) return;
        setTargetState({
          cameraStreaming: Boolean(st.cameraStreaming),
          micStreaming: Boolean(st.micStreaming),
          cameraLens: st.cameraLens || 'back',
          cameraController: st.cameraController || '',
          micController: st.micController || '',
        });
      })
      .catch(() => undefined);
    const lp = RemoteBridge.addListener('streamStateChanged', (ev) => {
      if (alive) setTargetState(ev);
    }).catch(() => null);
    return () => {
      alive = false;
      void lp.then((h) => h?.remove()).catch(() => undefined);
    };
  }, []);

  // Live Camera frame polling (controller).
  useEffect(() => {
    if (!session?.cameraActive || !session.cameraCommandId || !session.cameraStreamKey) {
      setFrameUrl('');
      setFrameTime(0);
      setFrameStatus('');
      return;
    }
    let alive = true;
    setFrameLens(session.cameraLens);
    setFrameStatus('Waiting for live camera frame…');
    const poll = async () => {
      try {
        const res = await fetchLatestStreamFrame(session.relayUrl, session.targetDeviceId, {
          commandId: session.cameraCommandId,
          streamKey: session.cameraStreamKey,
        });
        if (!alive) return;
        if (res.frame?.jpegBase64) {
          const url = normalizeImageDataUrl(res.frame.jpegBase64);
          if (url) {
            setFrameUrl(url);
            setFrameLens(res.frame.lens || session.cameraLens);
            setFrameTime(res.frame.timestamp || Date.now());
            setFrameStatus('Live');
          }
        } else {
          setFrameStatus((prev) => (prev === 'Live' ? 'Waiting for next frame…' : 'Waiting for live camera frame…'));
        }
      } catch (e) {
        if (!alive) return;
        setFrameStatus(e instanceof Error ? e.message : 'Camera stream unavailable.');
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [
    session?.cameraActive,
    session?.cameraCommandId,
    session?.cameraStreamKey,
    session?.cameraLens,
    session?.relayUrl,
    session?.targetDeviceId,
  ]);

  // Live Audio Intercom polling + sequential playback (controller).
  useEffect(() => {
    const stopPlayback = () => {
      audioQueueRef.current = [];
      isPlayingRef.current = false;
      const cur = playingAudioRef.current;
      if (cur) {
        try {
          cur.onended = null;
          cur.onerror = null;
          cur.pause();
          cur.src = '';
        } catch {
          // ignore
        }
        playingAudioRef.current = null;
      }
    };

    if (!session?.micActive || !session.micCommandId || !session.micStreamKey) {
      stopPlayback();
      audioSeqRef.current = 0;
      setAudioStatus('');
      setAudioCount(0);
      return;
    }

    let alive = true;
    audioSeqRef.current = 0;
    audioQueueRef.current = [];
    setAudioCount(0);
    setAudioStatus('Waiting for audio segment…');

    const playNext = () => {
      if (!alive || isPlayingRef.current) return;
      const next = audioQueueRef.current.shift();
      if (!next) {
        setAudioStatus('Listening for audio…');
        return;
      }
      const src = normalizeAudioDataUrl(next.audioBase64, next.mimeType || 'audio/wav');
      if (!src || typeof Audio === 'undefined') {
        playNext();
        return;
      }
      isPlayingRef.current = true;
      setAudioStatus(`Playing segment #${next.seq}`);
      try {
        const audio = new Audio(src);
        playingAudioRef.current = audio;
        const done = () => {
          if (playingAudioRef.current === audio) playingAudioRef.current = null;
          isPlayingRef.current = false;
          if (alive) playNext();
        };
        audio.onended = done;
        audio.onerror = done;
        void audio.play().catch(done);
      } catch {
        isPlayingRef.current = false;
        playNext();
      }
    };

    const poll = async () => {
      try {
        const res = await fetchLatestStreamAudio(session.relayUrl, session.targetDeviceId, {
          commandId: session.micCommandId,
          streamKey: session.micStreamKey,
          sinceSeq: audioSeqRef.current,
        });
        if (!alive) return;
        if (res.segments.length > 0) {
          for (const seg of res.segments) {
            if (seg.seq > audioSeqRef.current) {
              audioSeqRef.current = seg.seq;
              audioQueueRef.current.push(seg);
              setAudioCount((n) => n + 1);
            }
          }
          playNext();
        } else if (res.latestSeq > audioSeqRef.current) {
          audioSeqRef.current = res.latestSeq;
        }
      } catch (e) {
        if (!alive) return;
        setAudioStatus(e instanceof Error ? e.message : 'Audio stream unavailable.');
      }
    };

    void poll();
    const id = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
      stopPlayback();
    };
  }, [
    session?.micActive,
    session?.micCommandId,
    session?.micStreamKey,
    session?.relayUrl,
    session?.targetDeviceId,
  ]);

  const targetActive = targetState.cameraStreaming || targetState.micStreaming;
  const controllerActive = Boolean(session && (session.cameraActive || session.micActive));

  if (!targetActive && !controllerActive) return null;

  return (
    <div className="rsv-wrap" aria-live="polite">
      <style>{RSV_CSS}</style>

      {targetActive && (
        <div className="rsv-banner" role="alert">
          <div className="rsv-meta">
            <span className="rsv-dot" aria-hidden />
            <div className="rsv-text">
              <b>
                {[
                  targetState.cameraStreaming ? `Live Camera Active (${targetState.cameraLens})` : '',
                  targetState.micStreaming ? 'Audio Intercom Active' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </b>
              <small>
                Sharing with {targetState.cameraController || targetState.micController || 'paired device'}
              </small>
            </div>
          </div>
          <button
            type="button"
            className="rsv-stop"
            onClick={() => void RemoteBridge.stopStreams().catch(() => undefined)}
          >
            <Square size={11} fill="currentColor" aria-hidden /> Stop
          </button>
        </div>
      )}

      {controllerActive && session && (
        <section className="rsv-card" aria-label="Live remote camera and audio viewer">
          <header className="rsv-head">
            <div className="rsv-meta">
              <span className="rsv-dot" aria-hidden />
              <div className="rsv-text">
                <b>
                  {session.cameraActive ? `LIVE CAMERA · ${session.targetName} (${frameLens})` : `AUDIO INTERCOM · ${session.targetName}`}
                </b>
                {session.cameraActive && (
                  <small>
                    {frameStatus || 'Waiting…'}
                    {frameTime > 0 ? ` · ${new Date(frameTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}
                  </small>
                )}
              </div>
            </div>
            {session.cameraActive && session.micActive && (
              <button
                type="button"
                className="rsv-stop"
                onClick={() => void stopActiveRemoteStreams({ camera: true, mic: true })}
              >
                <Square size={11} fill="currentColor" aria-hidden /> Stop All
              </button>
            )}
          </header>

          {session.cameraActive && (
            <div className="rsv-cam-box">
              {frameUrl ? (
                <img src={frameUrl} alt={`Live camera from ${session.targetName}`} className="rsv-img" />
              ) : (
                <div className="rsv-wait">
                  <Video size={18} aria-hidden />
                  <span>{frameStatus || 'Connecting to camera…'}</span>
                </div>
              )}
              <button
                type="button"
                className="rsv-stop rsv-cam-stop"
                onClick={() => void stopActiveRemoteStreams({ camera: true })}
              >
                <Square size={10} fill="currentColor" aria-hidden /> Stop Camera
              </button>
            </div>
          )}

          {session.micActive && (
            <div className="rsv-audio-row">
              <span className="rsv-audio-lbl">
                <Mic size={13} aria-hidden />
                <span>
                  Audio Intercom · {audioStatus || 'Listening…'}
                  {audioCount > 0 ? ` (${audioCount})` : ''}
                </span>
              </span>
              <button
                type="button"
                className="rsv-stop"
                onClick={() => void stopActiveRemoteStreams({ mic: true })}
              >
                <Square size={10} fill="currentColor" aria-hidden /> Stop Mic
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

const RSV_CSS = `
.rsv-wrap{display:flex;flex-direction:column;gap:6px;margin:0 12px 6px;flex:none;z-index:2}
.rsv-banner{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:12px;
  background:rgba(255,59,48,.2);border:1px solid rgba(255,93,93,.7);color:#fff}
.rsv-card{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:14px;
  background:rgba(4,16,24,.92);border:1px solid rgba(255,93,93,.55);box-shadow:0 6px 20px rgba(0,0,0,.45)}
.rsv-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.rsv-meta{display:flex;align-items:center;gap:7px;min-width:0;flex:1}
.rsv-dot{width:8px;height:8px;border-radius:50%;background:#ff3b30;box-shadow:0 0 8px #ff3b30;flex:none;animation:rsv-pulse 1.1s ease-in-out infinite alternate}
@keyframes rsv-pulse{from{opacity:1}to{opacity:.35}}
.rsv-text{display:flex;flex-direction:column;min-width:0;line-height:1.2}
.rsv-text b{font-size:11px;letter-spacing:.04em;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rsv-text small{font-size:10px;color:#ffd0cd;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rsv-stop{flex:none;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border:0;border-radius:8px;
  background:#ff3b30;color:#fff;font:700 10.5px "Geist Variable",sans-serif;letter-spacing:.04em;cursor:pointer}
.rsv-cam-box{position:relative;border-radius:10px;overflow:hidden;background:#010609;border:1px solid rgba(255,255,255,.12);max-height:200px;display:grid;place-items:center}
.rsv-img{display:block;width:100%;max-height:200px;object-fit:contain;background:#000}
.rsv-wait{display:flex;align-items:center;justify-content:center;gap:7px;padding:24px 12px;color:#ffd0cd;font-size:11.5px}
.rsv-cam-stop{position:absolute;right:8px;bottom:8px;box-shadow:0 2px 10px rgba(0,0,0,.6)}
.rsv-audio-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:10px;
  background:rgba(255,59,48,.12);border:1px solid rgba(255,93,93,.35)}
.rsv-audio-lbl{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:11px;color:#ffe4e2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

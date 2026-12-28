import { useEffect, useRef } from 'react';
import { subscribeSpeechLevel } from '../lib/tts/audioLevel';

export type HudVoiceState = 'idle' | 'wake' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'error';

export const HUD_STATE_META: Record<
  HudVoiceState,
  { label: string; color1: string; color2: string; pulseHz: number }
> = {
  idle: { label: 'IDLE', color1: '#22e6ff', color2: '#3dffa8', pulseHz: 0.7 },
  wake: { label: 'WAKE DETECTED', color1: '#ffd166', color2: '#ff9a2e', pulseHz: 2.6 },
  listening: { label: 'LISTENING', color1: '#3dffa8', color2: '#22e6ff', pulseHz: 2.1 },
  thinking: { label: 'THINKING', color1: '#a855f7', color2: '#22e6ff', pulseHz: 2.9 },
  speaking: { label: 'SPEAKING', color1: '#ff5c9c', color2: '#22e6ff', pulseHz: 3.4 },
  muted: { label: 'MUTED', color1: '#64748b', color2: '#475569', pulseHz: 0.2 },
  error: { label: 'ERROR', color1: '#ff4d6d', color2: '#ff9a2e', pulseHz: 3.8 },
};

export type VoiceWaveformProps = {
  state: HudVoiceState;
  accent?: string;
  accent2?: string;
};

/**
 * Smooth 60 FPS dual-channel gradient waveform (Mic input + Speaker TTS output)
 * driven directly via requestAnimationFrame and `subscribeSpeechLevel` with
 * zero per-frame React re-renders.
 */
export function VoiceWaveform({ state, accent, accent2 }: VoiceWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<HudVoiceState>(state);
  const levelRef = useRef(0);
  const activeRef = useRef(false);
  stateRef.current = state;

  const meta = HUD_STATE_META[state] ?? HUD_STATE_META.idle;
  const c1 = accent && state === 'speaking' ? accent : meta.color1;
  const c2 = accent2 && state === 'speaking' ? accent2 : meta.color2;

  useEffect(() => {
    const unsub = subscribeSpeechLevel((lvl, active) => {
      levelRef.current = lvl;
      activeRef.current = active;
    });
    return unsub;
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof requestAnimationFrame === 'undefined') return;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return;

    let raf = 0;
    let t0 = performance.now();
    const render = (now: number) => {
      const st = stateRef.current;
      const m = HUD_STATE_META[st] ?? HUD_STATE_META.idle;
      const dt = (now - t0) / 1000;
      const w = canvas.width;
      const h = canvas.height;
      const mid = h / 2;

      ctx.clearRect(0, 0, w, h);

      const baseAmp =
        st === 'speaking'
          ? Math.max(0.28, levelRef.current)
          : st === 'listening'
            ? 0.56
            : st === 'wake'
              ? 0.72
              : st === 'thinking'
                ? 0.42
                : st === 'error'
                  ? 0.48
                  : st === 'muted'
                    ? 0.05
                    : 0.14;

      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, m.color1);
      grad.addColorStop(0.5, accent || m.color2);
      grad.addColorStop(1, accent2 || m.color1);

      // Wave 1: Primary (Mic / Voice)
      ctx.beginPath();
      ctx.lineWidth = 2;
      ctx.strokeStyle = grad;
      for (let x = 0; x <= w; x += 3) {
        const nx = x / w;
        const env = Math.sin(nx * Math.PI);
        const y =
          mid +
          Math.sin(nx * 14 + dt * m.pulseHz * 3.1) *
            env *
            baseAmp *
            (h * 0.36);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Wave 2: Secondary (Speaker / Harmonic)
      ctx.beginPath();
      ctx.lineWidth = 1.4;
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = m.color2;
      const spkAmp = activeRef.current ? Math.max(0.25, levelRef.current * 0.95) : baseAmp * 0.65;
      for (let x = 0; x <= w; x += 3) {
        const nx = x / w;
        const env = Math.sin(nx * Math.PI);
        const y =
          mid +
          Math.cos(nx * 19 - dt * m.pulseHz * 2.4) *
            env *
            spkAmp *
            (h * 0.28);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;

      raf = requestAnimationFrame(render);
    };

    t0 = performance.now();
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [accent, accent2]);

  return (
    <div
      className={`vw-wrap vw-${state}`}
      style={{ '--vw1': c1, '--vw2': c2 } as React.CSSProperties}
      aria-label={`Audio waveform ${meta.label}`}
    >
      <style>{VW_CSS}</style>
      <span className="vw-pill">
        <i aria-hidden /> {meta.label}
      </span>
      <canvas ref={canvasRef} width={320} height={38} className="vw-canvas" aria-hidden />
    </div>
  );
}

const VW_CSS = `
.vw-wrap{display:flex;align-items:center;gap:8px;margin:-4px 16px 4px;padding:4px 10px;border-radius:999px;
  background:rgba(2,14,22,.62);border:1px solid color-mix(in srgb,var(--vw1) 42%,transparent);
  box-shadow:0 0 14px color-mix(in srgb,var(--vw1) 20%,transparent);flex:none;transition:border-color .25s ease,box-shadow .25s ease}
.vw-pill{display:inline-flex;align-items:center;gap:5px;flex:none;font:700 9px/1 "Geist Variable",sans-serif;
  letter-spacing:.08em;color:var(--vw1);white-space:nowrap}
.vw-pill i{width:6px;height:6px;border-radius:50%;background:var(--vw1);box-shadow:0 0 7px var(--vw1)}
.vw-canvas{flex:1;min-width:0;height:28px;display:block}
`;

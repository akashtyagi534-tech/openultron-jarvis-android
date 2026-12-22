import type React from 'react';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * ERA-style reactive 3D-inspired orbital core visualizer.
 * Shifts glow, rotation speed, and pulse dynamically with voice state and
 * the active agent's accent color.
 */
export function EraCoreOrb({
  phase,
  accent,
  accent2 = '#ff9a2e',
  label = 'CORE',
}: {
  phase: Phase;
  accent: string;
  accent2?: string;
  label?: string;
}) {
  const speed = phase === 'thinking' ? '2.4s' : phase === 'speaking' ? '3.6s' : phase === 'listening' ? '5s' : '11s';
  const pulse = phase === 'speaking' ? 'era-pulse-fast' : phase === 'listening' ? 'era-pulse-listen' : phase === 'thinking' ? 'era-pulse-think' : 'era-pulse-idle';

  return (
    <div
      className={`era-core era-${phase}`}
      style={{ '--ea': accent, '--ea2': accent2, '--espd': speed } as React.CSSProperties}
      aria-hidden
    >
      <style>{`
        .era-core{position:relative;width:min(76vw,250px);aspect-ratio:1;display:grid;place-items:center}
        .era-halo{position:absolute;inset:2%;border-radius:50%;
          background:radial-gradient(circle,color-mix(in srgb,var(--ea) 32%,transparent) 0%,color-mix(in srgb,var(--ea) 10%,transparent) 48%,transparent 72%);
          filter:blur(6px)}
        .era-ring{position:absolute;border-radius:50%;border:1.5px solid color-mix(in srgb,var(--ea) 45%,transparent)}
        .era-ring-1{inset:6%;border-top-color:var(--ea);border-right-color:transparent;animation:era-spin var(--espd) linear infinite}
        .era-ring-2{inset:14%;border-bottom-color:var(--ea2);border-left-color:transparent;border-style:dashed;animation:era-spin-rev calc(var(--espd) * 1.4) linear infinite}
        .era-ring-3{inset:23%;border:1px solid color-mix(in srgb,var(--ea) 65%,transparent);transform:rotateX(58deg);animation:era-spin calc(var(--espd) * .9) linear infinite}
        .era-sphere{position:relative;width:44%;aspect-ratio:1;border-radius:50%;
          background:radial-gradient(circle at 32% 28%,#fff 0%,color-mix(in srgb,var(--ea) 85%,#fff) 16%,var(--ea) 48%,color-mix(in srgb,var(--ea) 25%,#010b14) 84%,#01060b 100%);
          box-shadow:0 0 28px color-mix(in srgb,var(--ea) 70%,transparent),inset 0 -10px 22px rgba(0,0,0,.65);
          display:grid;place-items:center}
        .era-label{font:700 10px/1 "Geist Variable",system-ui,sans-serif;letter-spacing:.28em;color:#021018;text-shadow:0 0 6px rgba(255,255,255,.55)}
        .era-pulse-idle{animation:era-breathe 3.6s ease-in-out infinite}
        .era-pulse-listen{animation:era-breathe 1.3s ease-in-out infinite}
        .era-pulse-think{animation:era-breathe .85s ease-in-out infinite}
        .era-pulse-fast{animation:era-speak .42s ease-in-out infinite alternate}
        .era-state-dot{position:absolute;bottom:14%;left:50%;transform:translateX(-50%);padding:3px 9px;border-radius:99px;
          background:rgba(2,12,20,.82);border:1px solid color-mix(in srgb,var(--ea) 42%,transparent);
          font:700 9px/1 "Geist Variable",sans-serif;letter-spacing:.18em;color:var(--ea)}
        @keyframes era-spin{to{transform:rotate(360deg)}}
        @keyframes era-spin-rev{to{transform:rotate(-360deg)}}
        @keyframes era-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}
        @keyframes era-speak{from{transform:scale(.96)}to{transform:scale(1.13)}}
      `}</style>
      <div className="era-halo" />
      <div className="era-ring era-ring-1" />
      <div className="era-ring era-ring-2" />
      <div className="era-ring era-ring-3" />
      <div className={`era-sphere ${pulse}`}>
        <span className="era-label">{label.slice(0, 8).toUpperCase()}</span>
      </div>
      <span className="era-state-dot">{phase.toUpperCase()}</span>
    </div>
  );
}

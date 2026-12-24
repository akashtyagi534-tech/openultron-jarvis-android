import { useEffect, useRef, type CSSProperties } from 'react';
import { subscribeSpeechLevel } from '../lib/tts/audioLevel';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

const PARTICLES = [
  { left: '16%', bottom: '18%', size: 3, dur: '6.2s', delay: '-0.8s' },
  { left: '28%', bottom: '12%', size: 2.5, dur: '7.4s', delay: '-3.1s' },
  { left: '42%', bottom: '8%', size: 3.5, dur: '5.8s', delay: '-1.9s' },
  { left: '58%', bottom: '14%', size: 2.2, dur: '6.8s', delay: '-4.2s' },
  { left: '72%', bottom: '20%', size: 3.2, dur: '7.1s', delay: '-2.3s' },
  { left: '83%', bottom: '26%', size: 2.4, dur: '6.5s', delay: '-5.0s' },
  { left: '24%', bottom: '36%', size: 2, dur: '8.0s', delay: '-1.2s' },
  { left: '76%', bottom: '38%', size: 2.6, dur: '7.6s', delay: '-3.7s' },
  { left: '50%', bottom: '22%', size: 2.8, dur: '6.9s', delay: '-0.4s' },
];

/**
 * Glowing pink holographic Dilruba portrait avatar with lifelike audio-reactive
 * speaking motion, breathing idle animation, listening ripple rings, and a
 * swirling magenta thinking aura.
 *
 * Uses soft radial-gradient feathering so the plum-black portrait dissolves
 * cleanly into the dark HUD with zero hard edges.
 */
export function DilrubaAvatar({
  phase,
  variant = 'core',
  accent = '#ff5c9c',
  accent2 = '#ff80b5',
  agentId = 'dilruba',
}: {
  phase: Phase;
  variant?: 'core' | 'tile';
  accent?: string;
  accent2?: string;
  /** Which agent's speech stream drives the lip/audio motion (Dilruba by default). */
  agentId?: import('../lib/agents/registry').AgentId;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;

    let rafId = 0;
    let level = 0;
    let active = false;
    let speakingNow = false;
    const t0 = performance.now();

    const apply = (now: number) => {
      const targetSpeaking = phaseRef.current === 'speaking' || (active && speakingNow);
      if (targetSpeaking) {
        const sec = (now - t0) / 1000;
        // If audioLevel is live (ElevenLabs RMS or simulated cadence), drive directly.
        const amp = active ? level : 0.36 + 0.3 * Math.abs(Math.sin(sec * 5.8)) * (0.65 + 0.35 * Math.sin(sec * 2.1));
        const scale = 1 + amp * 0.068;
        const glow = 0.45 + amp * 0.55;
        const bright = 1.03 + amp * 0.19;
        const swayX = Math.sin(sec * 1.9) * (variant === 'core' ? 2.4 + amp * 1.8 : 0.6);
        const swayY = Math.cos(sec * 1.4) * (variant === 'core' ? 1.8 + amp * 1.4 : 0.5);
        const rot = Math.sin(sec * 1.35) * (variant === 'core' ? 0.9 + amp * 0.65 : 0.3);
        const waveScale = 0.88 + amp * 0.58;
        el.style.setProperty('--dlv', amp.toFixed(3));
        el.style.setProperty('--dsc', scale.toFixed(4));
        el.style.setProperty('--dglow', glow.toFixed(3));
        el.style.setProperty('--dbright', bright.toFixed(3));
        el.style.setProperty('--dsx', `${swayX.toFixed(2)}px`);
        el.style.setProperty('--dsy', `${swayY.toFixed(2)}px`);
        el.style.setProperty('--drot', `${rot.toFixed(2)}deg`);
        el.style.setProperty('--dwave', waveScale.toFixed(3));
        rafId = requestAnimationFrame(apply);
      } else {
        el.style.setProperty('--dlv', '0');
        el.style.setProperty('--dsc', '1');
        el.style.setProperty('--dglow', '0.35');
        el.style.setProperty('--dbright', '1');
        el.style.setProperty('--dsx', '0px');
        el.style.setProperty('--dsy', '0px');
        el.style.setProperty('--drot', '0deg');
        el.style.setProperty('--dwave', '0.82');
      }
    };

    const unsub = subscribeSpeechLevel((lv, isActive, ag) => {
      level = lv;
      active = isActive && (ag === agentId || ag === null);
      speakingNow = active;
      if ((phaseRef.current === 'speaking' || speakingNow) && !rafId) {
        rafId = requestAnimationFrame(apply);
      }
    });

    if (phase === 'speaking') {
      rafId = requestAnimationFrame(apply);
    } else {
      apply(performance.now());
    }

    return () => {
      unsub();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [phase, variant, agentId]);

  const statusLabel =
    phase === 'thinking'
      ? 'Dilruba soch rahi hai...'
      : phase === 'listening'
        ? 'Sun rahi hai…'
        : phase === 'speaking'
          ? 'Bol rahi hai…'
          : 'DILRUBA';

  if (variant === 'tile') {
    return (
      <div
        ref={rootRef}
        className={`dlr-tile dlr-${phase}`}
        style={{ '--da': accent, '--da2': accent2 } as CSSProperties}
        aria-hidden
      >
        <style>{TILE_CSS}</style>
        <div className="dlr-tile-halo" />
        <img src="/dilruba-avatar.png" alt="" className="dlr-tile-img" draggable={false} />
        <span className="dlr-tile-wave" />
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className={`dlr-core dlr-${phase}`}
      style={{ '--da': accent, '--da2': accent2 } as CSSProperties}
      aria-hidden
    >
      <style>{CORE_CSS}</style>

      {/* Ambient deep rose-pink holographic halo */}
      <div className="dlr-halo" />

      {/* Swirling pink-magenta aura ring (intensifies & spins in thinking) */}
      <div className="dlr-aura" />

      {/* Concentric listening ripple rings */}
      <div className="dlr-ripple dlr-ripple-1" />
      <div className="dlr-ripple dlr-ripple-2" />

      {/* Soft-feathered circular portrait with real-time speaking motion */}
      <div className="dlr-motion">
        <div className="dlr-mask">
          <img
            src="/dilruba-avatar.png"
            alt="Dilruba"
            className="dlr-img"
            draggable={false}
          />
          {/* Subtle voice-synced lip/throat shimmer */}
          <div className="dlr-mouth-glow" />
          {/* Chest holographic light-wave pulse */}
          <div className="dlr-chest-wave" />
        </div>
      </div>

      {/* Floating ambient shimmer particles */}
      <div className="dlr-particles">
        {PARTICLES.map((pt, i) => (
          <i
            key={i}
            style={{
              left: pt.left,
              bottom: pt.bottom,
              width: pt.size,
              height: pt.size,
              animationDuration: pt.dur,
              animationDelay: pt.delay,
            }}
          />
        ))}
      </div>

      <span className={`dlr-status ${phase === 'thinking' ? 'shimmer' : ''}`}>{statusLabel}</span>
    </div>
  );
}

const CORE_CSS = `
.dlr-core{
  --dlv:0;--dsc:1;--dglow:.35;--dbright:1;--dsx:0px;--dsy:0px;--drot:0deg;--dwave:.82;
  position:relative;width:min(82vw,296px);aspect-ratio:1;display:grid;place-items:center;
  pointer-events:none;user-select:none;
}
.dlr-halo{
  position:absolute;inset:-4%;border-radius:50%;
  background:radial-gradient(circle,
    color-mix(in srgb,var(--da) 42%,transparent) 0%,
    color-mix(in srgb,var(--da2) 20%,transparent) 42%,
    rgba(255,77,148,.05) 66%,
    transparent 76%);
  filter:blur(18px);
  opacity:calc(.55 + var(--dglow) * .45);
  transition:opacity .25s ease;
}
.dlr-aura{
  position:absolute;inset:4%;border-radius:50%;
  background:conic-gradient(from 0deg,transparent 0%,color-mix(in srgb,var(--da) 55%,transparent) 18%,transparent 36%,#ff80b5 52%,transparent 68%,#d946ef 86%,transparent 100%);
  -webkit-mask:radial-gradient(circle,transparent 56%,#000 63%,#000 72%,transparent 84%);
  mask:radial-gradient(circle,transparent 56%,#000 63%,#000 72%,transparent 84%);
  opacity:.18;filter:blur(5px);
  animation:dlr-spin 14s linear infinite;
  transition:opacity .45s ease;
}
.dlr-ripple{
  position:absolute;inset:12%;border-radius:50%;
  border:1.5px solid color-mix(in srgb,var(--da2) 65%,transparent);
  opacity:0;transform:scale(.82);pointer-events:none;
}
.dlr-motion{
  position:relative;width:86%;aspect-ratio:1;display:grid;place-items:center;
  transform:translate3d(var(--dsx),var(--dsy),0) rotate(var(--drot)) scale(var(--dsc));
  will-change:transform,filter;
}
.dlr-mask{
  position:relative;width:100%;height:100%;border-radius:50%;overflow:hidden;
  background:radial-gradient(circle at 50% 45%,#22081a 0%,#12040e 58%,transparent 80%);
  -webkit-mask-image:radial-gradient(circle at 50% 46%,#000 50%,rgba(0,0,0,.92) 63%,rgba(0,0,0,.38) 79%,transparent 97%);
  mask-image:radial-gradient(circle at 50% 46%,#000 50%,rgba(0,0,0,.92) 63%,rgba(0,0,0,.38) 79%,transparent 97%);
  filter:brightness(var(--dbright)) saturate(calc(1 + var(--dlv) * .22))
    drop-shadow(0 0 calc(16px + var(--dlv) * 26px) color-mix(in srgb,var(--da) 68%,transparent));
  transition:filter .18s ease;
}
.dlr-img{
  width:100%;height:100%;object-fit:cover;object-position:50% 34%;
  display:block;
}
.dlr-mouth-glow{
  position:absolute;left:51%;top:43%;width:24%;height:12%;transform:translate(-50%,-50%) scale(var(--dwave));
  border-radius:50%;pointer-events:none;mix-blend-mode:screen;
  background:radial-gradient(circle,rgba(255,214,234,.9) 0%,rgba(255,92,156,.52) 48%,transparent 76%);
  opacity:calc(var(--dlv) * .68);
}
.dlr-chest-wave{
  position:absolute;left:50%;top:69%;width:58%;height:26%;transform:translate(-50%,-50%) scale(var(--dwave));
  border-radius:50%;pointer-events:none;mix-blend-mode:screen;
  background:radial-gradient(ellipse at center,rgba(255,128,181,.75) 0%,rgba(255,77,148,.28) 46%,transparent 78%);
  opacity:calc(.12 + var(--dlv) * .72);
}
.dlr-particles{position:absolute;inset:0;overflow:hidden;border-radius:50%;pointer-events:none}
.dlr-particles i{
  position:absolute;border-radius:50%;
  background:radial-gradient(circle,#fff 0%,var(--da2) 48%,transparent 100%);
  box-shadow:0 0 8px var(--da);
  opacity:0;animation:dlr-float linear infinite;
}
.dlr-status{
  position:absolute;bottom:2%;left:50%;transform:translateX(-50%);
  padding:4px 12px;border-radius:99px;white-space:nowrap;
  background:rgba(16,4,13,.84);
  border:1px solid color-mix(in srgb,var(--da) 46%,transparent);
  box-shadow:0 0 14px color-mix(in srgb,var(--da) 28%,transparent);
  font:700 9.5px/1 "Geist Variable",system-ui,sans-serif;
  letter-spacing:.16em;text-transform:uppercase;color:#ffd0e5;
}
.dlr-status.shimmer{
  background:linear-gradient(90deg,rgba(16,4,13,.9) 0%,rgba(255,92,156,.34) 50%,rgba(16,4,13,.9) 100%);
  background-size:220% 100%;
  animation:dlr-shimmer 2s linear infinite;
  text-transform:none;letter-spacing:.08em;font-size:10.5px;
}

/* State: IDLE — calm slow breathing ~4.2s */
.dlr-idle .dlr-motion{animation:dlr-breathe 4.2s ease-in-out infinite}
.dlr-idle .dlr-halo{animation:dlr-halo-idle 4.2s ease-in-out infinite}

/* State: LISTENING — attentive glow + expanding rose ripples */
.dlr-listening .dlr-mask{filter:brightness(1.09) saturate(1.14) drop-shadow(0 0 24px color-mix(in srgb,var(--da2) 78%,transparent))}
.dlr-listening .dlr-aura{opacity:.42;animation-duration:7.5s}
.dlr-listening .dlr-ripple-1{animation:dlr-ripple-out 2.2s ease-out infinite}
.dlr-listening .dlr-ripple-2{animation:dlr-ripple-out 2.2s ease-out infinite 1.1s}
.dlr-listening .dlr-motion{animation:dlr-breathe 2.6s ease-in-out infinite}

/* State: THINKING — swirling pink-magenta aura */
.dlr-thinking .dlr-aura{opacity:.88;animation-duration:2.6s;filter:blur(4px)}
.dlr-thinking .dlr-halo{opacity:.9;animation:dlr-halo-idle 1.8s ease-in-out infinite}
.dlr-thinking .dlr-motion{animation:dlr-breathe 2.2s ease-in-out infinite}
.dlr-thinking .dlr-mask{filter:brightness(1.06) saturate(1.18) drop-shadow(0 0 26px rgba(217,70,239,.62))}

/* State: SPEAKING — JS requestAnimationFrame drives real-time audio amplitude */
.dlr-speaking .dlr-aura{opacity:.66;animation-duration:4.8s}
.dlr-speaking .dlr-ripple-1{animation:dlr-ripple-out 1.45s ease-out infinite}

@keyframes dlr-breathe{
  0%,100%{transform:scale(1)}
  50%{transform:scale(1.03)}
}
@keyframes dlr-halo-idle{
  0%,100%{opacity:.48;transform:scale(.96)}
  50%{opacity:.82;transform:scale(1.04)}
}
@keyframes dlr-spin{to{transform:rotate(360deg)}}
@keyframes dlr-ripple-out{
  0%{transform:scale(.82);opacity:.72}
  100%{transform:scale(1.18);opacity:0}
}
@keyframes dlr-float{
  0%{transform:translate3d(0,6px,0) scale(.6);opacity:0}
  20%{opacity:.82}
  75%{opacity:.55}
  100%{transform:translate3d(8px,-92px,0) scale(1.1);opacity:0}
}
@keyframes dlr-shimmer{
  0%{background-position:200% 0}
  100%{background-position:-200% 0}
}
@media (prefers-reduced-motion:reduce){
  .dlr-core,.dlr-core *,.dlr-tile,.dlr-tile *{animation:none!important;transition:none!important}
}
`;

const TILE_CSS = `
.dlr-tile{
  --dlv:0;--dsc:1;--dglow:.35;--dbright:1;--dsx:0px;--dsy:0px;--drot:0deg;--dwave:.82;
  position:relative;width:36px;height:36px;flex:none;display:grid;place-items:center;
}
.dlr-tile-halo{
  position:absolute;inset:-4px;border-radius:50%;
  background:radial-gradient(circle,color-mix(in srgb,var(--da) 65%,transparent) 0%,transparent 72%);
  opacity:calc(.25 + var(--dlv) * .75);
}
.dlr-tile-img{
  position:relative;width:100%;height:100%;border-radius:50%;object-fit:cover;object-position:50% 34%;
  -webkit-mask-image:radial-gradient(circle,#000 58%,rgba(0,0,0,.6) 80%,transparent 100%);
  mask-image:radial-gradient(circle,#000 58%,rgba(0,0,0,.6) 80%,transparent 100%);
  transform:scale(var(--dsc));
  filter:brightness(var(--dbright)) drop-shadow(0 0 calc(4px + var(--dlv) * 10px) var(--da));
}
.dlr-tile-wave{
  position:absolute;inset:-2px;border-radius:50%;
  border:1.5px solid var(--da2);
  opacity:calc(var(--dlv) * .85);
  transform:scale(calc(.94 + var(--dlv) * .24));
}
.dlr-tile.dlr-idle .dlr-tile-img{animation:dlr-breathe 4.2s ease-in-out infinite}
@keyframes dlr-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.03)}}
`;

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
  const smoothRef = useRef(0);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;

    let rafId = 0;
    let level = 0;
    let active = false;
    let target = 0;
    let smooth = smoothRef.current;
    const t0 = performance.now();

    const write = (amp: number, now: number) => {
      const sec = (now - t0) / 1000;
      const speaking = amp > 0.015;
      const scale = 1 + amp * 0.068;
      const glow = 0.35 + amp * 0.62;
      const bright = 1 + amp * 0.2;
      const swayX = speaking ? Math.sin(sec * 1.9) * (variant === 'core' ? 2.4 + amp * 1.8 : 0.6) : 0;
      const swayY = speaking ? Math.cos(sec * 1.4) * (variant === 'core' ? 1.8 + amp * 1.4 : 0.5) : 0;
      const rot = speaking ? Math.sin(sec * 1.35) * (variant === 'core' ? 0.9 + amp * 0.65 : 0.3) : 0;
      const waveScale = 0.82 + amp * 0.66;
      // Explicit lip opening: closes to ~0.12 at idle, opens with live RMS.
      const mouthOpen = 0.12 + Math.min(1, amp * 1.25) * 0.88;
      const mouthWide = 0.86 + Math.min(1, amp) * 0.22;
      el.style.setProperty('--dlv', amp.toFixed(3));
      el.style.setProperty('--dlip', mouthOpen.toFixed(3));
      el.style.setProperty('--dwide', mouthWide.toFixed(3));
      el.style.setProperty('--dsc', scale.toFixed(4));
      el.style.setProperty('--dglow', glow.toFixed(3));
      el.style.setProperty('--dbright', bright.toFixed(3));
      el.style.setProperty('--dsx', `${swayX.toFixed(2)}px`);
      el.style.setProperty('--dsy', `${swayY.toFixed(2)}px`);
      el.style.setProperty('--drot', `${rot.toFixed(2)}deg`);
      el.style.setProperty('--dwave', waveScale.toFixed(3));
    };

    const tick = (now: number) => {
      rafId = 0;
      // Fast attack on syllables, quick release when a syllable pauses.
      const factor = target > smooth ? 0.5 : 0.35;
      smooth += (target - smooth) * factor;
      if (Math.abs(target - smooth) < 0.004) smooth = target;
      smoothRef.current = smooth;
      // Strictly the real speech bus drives the mouth: no synthetic phase-only animation.
      write(smooth, now);
      if ((active && target > 0.004) || smooth > 0.004) {
        rafId = requestAnimationFrame(tick);
      } else {
        smooth = 0;
        smoothRef.current = 0;
        write(0, now);
      }
    };
    const kick = () => {
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const unsub = subscribeSpeechLevel((lv, isActive, ag) => {
      level = lv;
      const mine = ag === agentId || ag === null;
      // Mouth + motion only when this avatar's phase is `speaking` AND the live
      // TTS audio bus reports playback for this agent.
      active = isActive && mine && phaseRef.current === 'speaking';
      target = active ? level : 0;
      if (!active) {
        // Speech ended (or another agent is talking): close immediately.
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        smooth = 0;
        smoothRef.current = 0;
        write(0, performance.now());
        return;
      }
      kick();
    });

    if (phase === 'speaking' && active && target > 0.004) kick();
    else write(0, performance.now());

    // Natural eye blink every 3–5s (quick close, slightly slower open).
    let blinkTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
    let blinkOpenTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
    let disposed = false;
    const scheduleBlink = () => {
      if (disposed) return;
      const delay = 3000 + Math.floor(Math.random() * 2000);
      blinkTimer = globalThis.setTimeout(() => {
        if (disposed) return;
        el.style.setProperty('--dblink', '1');
        blinkOpenTimer = globalThis.setTimeout(() => {
          if (disposed) return;
          el.style.setProperty('--dblink', '0');
          scheduleBlink();
        }, 105);
      }, delay);
    };
    scheduleBlink();

    return () => {
      disposed = true;
      if (blinkTimer !== undefined) globalThis.clearTimeout(blinkTimer);
      if (blinkOpenTimer !== undefined) globalThis.clearTimeout(blinkOpenTimer);
      unsub();
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      smoothRef.current = 0;
      write(0, performance.now());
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
        <div className="dlr-tile-motion">
          <div className="dlr-tile-breathe">
            <img src="/dilruba-avatar.png" alt="" className="dlr-tile-img" draggable={false} />
          </div>
        </div>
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

      {/* Soft-feathered square portrait. `.dlr-motion` carries JS-driven sway/scale,
          `.dlr-breathe` carries the CSS idle breathing so the two never overwrite
          each other's transform. The image is 1:1 with its source (640x640), so every
          overlay below uses source pixel percentages in the same coordinate system. */}
      <div className="dlr-motion">
        <div className="dlr-breathe">
          <div className="dlr-mask">
            <img
              src="/dilruba-avatar.png"
              alt="Dilruba"
              className="dlr-img"
              draggable={false}
            />
            {/* Explicit voice-synced mouth (opens only with live TTS RMS, closes the instant speech stops) */}
            <div className="dlr-mouth-glow" />
            <div className="dlr-mouth" data-lip-sync="mouth">
              <span className="dlr-mouth-inner" />
            </div>
            {/* Natural periodic eye blink (every ~3–5s), aligned to source eyes */}
            <div className="dlr-eyelids" aria-hidden>
              <span className="dlr-lid dlr-lid-l" />
              <span className="dlr-lid dlr-lid-r" />
            </div>
            {/* Subtle breathing head-glow */}
            <div className="dlr-head-glow" />
            {/* Chest holographic light-wave pulse */}
            <div className="dlr-chest-wave" />
          </div>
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
  --dlv:0;--dlip:.12;--dwide:.86;--dblink:0;--dsc:1;--dglow:.35;--dbright:1;--dsx:0px;--dsy:0px;--drot:0deg;--dwave:.82;
  position:relative;width:min(82vw,296px);height:min(82vw,296px);aspect-ratio:1/1;display:grid;place-items:center;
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
  position:relative;width:86%;height:86%;aspect-ratio:1/1;display:grid;place-items:center;
  transform:translate3d(var(--dsx),var(--dsy),0) rotate(var(--drot)) scale(var(--dsc));
  will-change:transform;
}
.dlr-breathe{width:100%;height:100%;aspect-ratio:1/1;display:grid;place-items:center;transform-origin:50% 50%;will-change:transform}
.dlr-mask{
  position:relative;width:100%;height:100%;aspect-ratio:1/1;border-radius:50%;overflow:hidden;
  background:radial-gradient(circle at 50% 45%,#22081a 0%,#12040e 58%,transparent 80%);
  -webkit-mask-image:radial-gradient(circle at 50% 46%,#000 52%,rgba(0,0,0,.94) 65%,rgba(0,0,0,.45) 81%,transparent 98%);
  mask-image:radial-gradient(circle at 50% 46%,#000 52%,rgba(0,0,0,.94) 65%,rgba(0,0,0,.45) 81%,transparent 98%);
  filter:brightness(var(--dbright)) saturate(calc(1 + var(--dlv) * .22))
    drop-shadow(0 0 calc(16px + var(--dlv) * 26px) color-mix(in srgb,var(--da) 68%,transparent));
  transition:filter .18s ease;
}
/* Source image is 640x640 (1:1). object-fit:contain keeps it pixel-mapped to
   the square overlay box on every screen size/orientation, so all percentages
   below are exact source-image percentages. */
.dlr-img{
  width:100%;height:100%;object-fit:contain;object-position:50% 50%;
  display:block;
}
.dlr-mouth-glow{
  position:absolute;left:58.75%;top:35.4%;width:17%;height:8.5%;transform:translate(-50%,-50%) scale(var(--dwave));
  border-radius:50%;pointer-events:none;mix-blend-mode:screen;
  background:radial-gradient(circle,rgba(255,214,234,.9) 0%,rgba(255,92,156,.52) 48%,transparent 76%);
  opacity:calc(var(--dlv) * .62);
}
/* Mouth: source px x≈355–397 (center 376 => 58.75%), y≈214–236 (center 225 => 35.2%). */
.dlr-mouth{
  position:absolute;left:58.75%;top:35.2%;width:7.4%;height:3.6%;
  transform:translate(-50%,-50%) scaleX(var(--dwide)) scaleY(var(--dlip));
  transform-origin:50% 50%;border-radius:50%;pointer-events:none;overflow:hidden;
  background:radial-gradient(ellipse at 50% 42%,#3a0b22 0%,#1c0512 58%,rgba(12,2,9,.9) 100%);
  box-shadow:inset 0 0 4px rgba(255,160,200,.28),0 0 calc(2px + var(--dlv) * 9px) rgba(255,92,156,.55);
  opacity:calc(.3 + var(--dlv) * .7);
  transition:opacity .12s ease;
}
.dlr-mouth-inner{
  position:absolute;left:18%;right:18%;bottom:12%;height:42%;border-radius:50%;
  background:radial-gradient(ellipse at 50% 60%,rgba(255,150,190,.85),rgba(190,45,100,.45) 60%,transparent 100%);
  opacity:calc(.25 + var(--dlv) * .75);
}
.dlr-eyelids{position:absolute;inset:0;pointer-events:none}
/* Eyelids: left eye center ≈ (352,157) => (55.0%, 24.5%); right ≈ (398,157) => (62.2%, 24.5%). */
.dlr-lid{
  position:absolute;top:23.2%;width:5.2%;height:2.6%;border-radius:50%;
  background:radial-gradient(ellipse at 50% 40%,rgba(26,6,17,.96) 0%,rgba(44,12,28,.92) 62%,rgba(70,20,42,.55) 100%);
  box-shadow:0 1px 2px rgba(0,0,0,.4);
  transform:scaleY(var(--dblink));transform-origin:50% 50%;opacity:var(--dblink);
  transition:transform 70ms ease-in,opacity 70ms ease-in;
}
.dlr-lid-l{left:52.4%}
.dlr-lid-r{left:59.6%}
.dlr-head-glow{
  position:absolute;left:54%;top:29%;width:50%;height:38%;transform:translate(-50%,-50%);
  border-radius:50%;pointer-events:none;mix-blend-mode:screen;
  background:radial-gradient(ellipse at 50% 45%,rgba(255,176,212,.42) 0%,rgba(255,92,156,.2) 46%,transparent 76%);
  opacity:calc(.18 + var(--dlv) * .42);
  animation:dlr-head-breathe 4.2s ease-in-out infinite;
}
.dlr-chest-wave{
  position:absolute;left:48%;top:61%;width:58%;height:26%;transform:translate(-50%,-50%) scale(var(--dwave));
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

/* State: IDLE — calm slow breathing ~4.2s (breathing lives on .dlr-breathe so
   the JS transform on .dlr-motion is never overridden). */
.dlr-idle .dlr-breathe{animation:dlr-breathe 4.2s ease-in-out infinite}
.dlr-idle .dlr-halo{animation:dlr-halo-idle 4.2s ease-in-out infinite}

/* State: LISTENING — attentive glow + expanding rose ripples */
.dlr-listening .dlr-mask{filter:brightness(1.09) saturate(1.14) drop-shadow(0 0 24px color-mix(in srgb,var(--da2) 78%,transparent))}
.dlr-listening .dlr-aura{opacity:.42;animation-duration:7.5s}
.dlr-listening .dlr-ripple-1{animation:dlr-ripple-out 2.2s ease-out infinite}
.dlr-listening .dlr-ripple-2{animation:dlr-ripple-out 2.2s ease-out infinite 1.1s}
.dlr-listening .dlr-breathe{animation:dlr-breathe 2.6s ease-in-out infinite}

/* State: THINKING — swirling pink-magenta aura */
.dlr-thinking .dlr-aura{opacity:.88;animation-duration:2.6s;filter:blur(4px)}
.dlr-thinking .dlr-halo{opacity:.9;animation:dlr-halo-idle 1.8s ease-in-out infinite}
.dlr-thinking .dlr-breathe{animation:dlr-breathe 2.2s ease-in-out infinite}
.dlr-thinking .dlr-mask{filter:brightness(1.06) saturate(1.18) drop-shadow(0 0 26px rgba(217,70,239,.62))}

/* State: SPEAKING — JS requestAnimationFrame drives real-time audio amplitude */
.dlr-speaking .dlr-aura{opacity:.66;animation-duration:4.8s}
.dlr-speaking .dlr-ripple-1{animation:dlr-ripple-out 1.45s ease-out infinite}

@keyframes dlr-breathe{
  0%,100%{transform:scale(1)}
  50%{transform:scale(1.03)}
}
@keyframes dlr-head-breathe{
  0%,100%{opacity:calc(.16 + var(--dlv) * .38);transform:translate(-50%,-50%) scale(.97)}
  50%{opacity:calc(.3 + var(--dlv) * .44);transform:translate(-50%,-50%) scale(1.04)}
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
  transform-origin:50% 50%;
}
.dlr-tile-halo{
  position:absolute;inset:-4px;border-radius:50%;
  background:radial-gradient(circle,color-mix(in srgb,var(--da) 65%,transparent) 0%,transparent 72%);
  opacity:calc(.25 + var(--dlv) * .75);
}
.dlr-tile-motion{
  position:relative;width:100%;height:100%;aspect-ratio:1/1;display:grid;place-items:center;
  transform:translate3d(var(--dsx),var(--dsy),0) rotate(var(--drot)) scale(var(--dsc));
}
.dlr-tile-breathe{width:100%;height:100%;aspect-ratio:1/1;display:grid;place-items:center}
.dlr-tile-img{
  position:relative;width:100%;height:100%;border-radius:50%;object-fit:contain;object-position:50% 50%;
  -webkit-mask-image:radial-gradient(circle,#000 58%,rgba(0,0,0,.6) 80%,transparent 100%);
  mask-image:radial-gradient(circle,#000 58%,rgba(0,0,0,.6) 80%,transparent 100%);
  filter:brightness(var(--dbright)) drop-shadow(0 0 calc(4px + var(--dlv) * 10px) var(--da));
  display:block;
}
.dlr-tile-wave{
  position:absolute;inset:-2px;border-radius:50%;
  border:1.5px solid var(--da2);
  opacity:calc(var(--dlv) * .85);
  transform:scale(calc(.94 + var(--dlv) * .24));
}
.dlr-tile.dlr-idle .dlr-tile-breathe{animation:dlr-breathe 4.2s ease-in-out infinite}
@keyframes dlr-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.03)}}
`;

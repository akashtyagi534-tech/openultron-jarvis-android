import type { CSSProperties } from 'react';
import type { AgentId } from '../lib/agents/registry';
import { useSpeechLipSync } from '../lib/tts/useSpeechLipSync';

/**
 * Audio-reactive avatar badge for any of the 9 core agents.
 * Used in the War Room grid (and reusable elsewhere): the initial badge gains
 * a synced mouth opening, glow ring and amplitude halo driven by the shared
 * speech level bus for that specific agent.
 */
export function AgentLipSyncAvatar({
  agentId,
  name,
  accent,
  size = 34,
}: {
  agentId: AgentId;
  name: string;
  accent: string;
  size?: number;
}) {
  const ref = useSpeechLipSync<HTMLDivElement>(agentId);
  return (
    <div
      ref={ref}
      className="alp-ava"
      data-agent={agentId}
      style={{ '--alp-c': accent, '--alp-sz': `${size}px` } as CSSProperties}
      aria-hidden
    >
      <style>{CSS}</style>
      <span className="alp-ring" />
      <span className="alp-glow" />
      <span className="alp-initial">{name.slice(0, 1).toUpperCase()}</span>
      <span className="alp-mouth">
        <i />
      </span>
    </div>
  );
}

const CSS = `
.alp-ava{
  --lip:0;--lip-open:.18;--lip-glow:.2;--lip-active:0;
  position:relative;width:var(--alp-sz);height:var(--alp-sz);border-radius:50%;flex:none;
  display:grid;place-items:center;color:#021018;font-weight:700;font-size:12px;
  background:radial-gradient(circle at 34% 28%,#fff 0%,var(--alp-c) 52%,color-mix(in srgb,var(--alp-c) 72%,#000) 100%);
  box-shadow:0 0 calc(4px + var(--lip) * 18px) color-mix(in srgb,var(--alp-c) 70%,transparent);
  transform:scale(calc(1 + var(--lip) * .1));
  will-change:transform,box-shadow;
}
.alp-ring{
  position:absolute;inset:-3px;border-radius:50%;pointer-events:none;
  border:1.5px solid color-mix(in srgb,var(--alp-c) 78%,transparent);
  opacity:calc(var(--lip) * .85);
  transform:scale(calc(.94 + var(--lip) * .22));
}
.alp-glow{
  position:absolute;inset:-8px;border-radius:50%;pointer-events:none;
  background:radial-gradient(circle,color-mix(in srgb,var(--alp-c) 55%,transparent) 0%,transparent 70%);
  opacity:calc(var(--lip) * .9);
}
.alp-initial{position:relative;z-index:2;transform:translateY(-2px)}
.alp-mouth{
  position:absolute;left:50%;bottom:18%;z-index:3;width:36%;height:16%;
  transform:translateX(-50%) scaleY(var(--lip-open));transform-origin:50% 50%;
  border-radius:50%;background:#12040e;box-shadow:inset 0 0 2px rgba(255,255,255,.35);
  opacity:calc(.28 + var(--lip) * .72);pointer-events:none;
}
.alp-mouth i{
  position:absolute;left:14%;right:14%;top:24%;height:34%;border-radius:50%;
  background:color-mix(in srgb,var(--alp-c) 60%,#fff);
  opacity:calc(var(--lip) * .85);
}
@media (prefers-reduced-motion:reduce){.alp-ava{transform:none}}
`;

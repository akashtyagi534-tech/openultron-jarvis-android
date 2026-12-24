import type { CSSProperties } from 'react';
import type { AgentId } from '../lib/agents/registry';
import { useSpeechLipSync } from '../lib/tts/useSpeechLipSync';

type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * Stark / J.A.R.V.I.S. Blueprint centerpiece modeled after the user's reference
 * HUD: cyan wireframe Iron Man helmet, glowing visor eyes, crimson chest
 * circuit accents, central arc reactor, and counter-rotating amber telemetry
 * rings reacting to voice phase.
 */
export function BlueprintHelmet({
  phase,
  accent = '#22e6ff',
  accent2 = '#ff9a2e',
  agentId,
}: {
  phase: Phase;
  accent?: string;
  accent2?: string;
  /** Whose speech stream drives the mouth/visor audio sync (any of the 9 agents). */
  agentId?: AgentId;
}) {
  const rootRef = useSpeechLipSync<HTMLDivElement>(agentId);
  return (
    <div
      ref={rootRef}
      className={`bp-wrap bp-${phase}`}
      style={{ '--bp-c': accent, '--bp-a': accent2 } as CSSProperties}
      data-lip-sync="mouth"
      aria-hidden
    >
      <svg className="bp-svg" viewBox="0 0 360 360" fill="none">
        <defs>
          <radialGradient id="bp-core-glow" cx="50%" cy="71%" r="22%">
            <stop offset="0%" stopColor={accent} stopOpacity="0.95" />
            <stop offset="38%" stopColor={accent} stopOpacity="0.32" />
            <stop offset="100%" stopColor={accent} stopOpacity="0" />
          </radialGradient>
          <radialGradient id="bp-eye-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#e8ffff" stopOpacity="1" />
            <stop offset="60%" stopColor={accent} stopOpacity="0.7" />
            <stop offset="100%" stopColor={accent} stopOpacity="0" />
          </radialGradient>
          <filter id="bp-neon" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.4" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Outer technical drafting reticles */}
        <g className="bp-reticle">
          <circle cx="180" cy="180" r="168" stroke={accent} strokeOpacity="0.16" strokeWidth="1" strokeDasharray="3 7" />
          <circle cx="180" cy="180" r="154" stroke={accent2} strokeOpacity="0.38" strokeWidth="2.5" strokeDasharray="46 34 14 28" />
          <circle cx="180" cy="180" r="144" stroke={accent} strokeOpacity="0.24" strokeWidth="1" />
        </g>

        {/* Blueprint callout ticks left / right */}
        <g stroke={accent} strokeOpacity="0.28" strokeWidth="0.9">
          <line x1="20" y1="98" x2="72" y2="98" />
          <line x1="72" y1="98" x2="104" y2="112" />
          <line x1="340" y1="98" x2="288" y2="98" />
          <line x1="288" y1="98" x2="256" y2="112" />
          <line x1="18" y1="256" x2="66" y2="256" />
          <line x1="342" y1="256" x2="294" y2="256" />
          <circle cx="72" cy="98" r="2.2" fill={accent} />
          <circle cx="288" cy="98" r="2.2" fill={accent} />
          <circle cx="66" cy="256" r="2" fill={accent2} />
          <circle cx="294" cy="256" r="2" fill={accent2} />
        </g>

        {/* Ambient arc-reactor glow */}
        <circle cx="180" cy="260" r="78" fill="url(#bp-core-glow)" className="bp-glow" />

        {/* Crimson internal collar / chest circuit lines (from reference blueprint) */}
        <g stroke="#ff2e4c" strokeWidth="1.25" strokeOpacity="0.72" strokeLinejoin="round">
          <path d="M126 196 L112 208 L112 224 L132 238" />
          <path d="M234 196 L248 208 L248 224 L228 238" />
          <path d="M138 202 L152 214 L180 218 L208 214 L222 202" />
          <path d="M98 242 L116 254 L116 292 L92 316" />
          <path d="M262 242 L244 254 L244 292 L268 316" />
          <path d="M148 218 L142 234 L126 244" />
          <path d="M212 218 L218 234 L234 244" />
          <circle cx="122" cy="216" r="2.4" fill="#ff2e4c" fillOpacity="0.65" />
          <circle cx="238" cy="216" r="2.4" fill="#ff2e4c" fillOpacity="0.65" />
        </g>

        {/* Shoulders & chest armor wireframe */}
        <g stroke={accent} strokeWidth="1.4" strokeOpacity="0.88" strokeLinejoin="round" filter="url(#bp-neon)">
          <path d="M136 178 L110 198 L68 218 L48 258 L62 322 L106 334 L138 308" fill={accent} fillOpacity="0.03" />
          <path d="M224 178 L250 198 L292 218 L312 258 L298 322 L254 334 L222 308" fill={accent} fillOpacity="0.03" />
          {/* Inner collar armor plates */}
          <path d="M132 186 L154 206 L180 210 L206 206 L228 186" />
          <path d="M84 226 L112 244 L128 294 L108 322" strokeOpacity="0.58" />
          <path d="M276 226 L248 244 L232 294 L252 322" strokeOpacity="0.58" />
          <path d="M138 308 L180 328 L222 308" strokeOpacity="0.72" />
          <path d="M62 244 L96 266" strokeOpacity="0.45" />
          <path d="M298 244 L264 266" strokeOpacity="0.45" />
          {/* Neck struts */}
          <path d="M144 170 L146 196" strokeOpacity="0.6" />
          <path d="M216 170 L214 196" strokeOpacity="0.6" />
          <path d="M158 178 L162 204" strokeOpacity="0.45" />
          <path d="M202 178 L198 204" strokeOpacity="0.45" />
        </g>

        {/* Helmet wireframe */}
        <g stroke={accent} strokeWidth="1.5" strokeLinejoin="round" filter="url(#bp-neon)">
          {/* Outer dome & jaw silhouette */}
          <path
            d="M180 34 C146 34 128 56 124 88 L120 120 L127 148 L142 172 L162 186 L180 189 L198 186 L218 172 L233 148 L240 120 L236 88 C232 56 214 34 180 34 Z"
            fill={accent}
            fillOpacity="0.05"
          />
          {/* Forehead center crest */}
          <path d="M164 36 L160 72 L180 86 L200 72 L196 36" strokeOpacity="0.82" />
          <path d="M180 34 L180 86" strokeOpacity="0.45" strokeWidth="1" />
          {/* Faceplate boundary */}
          <path d="M138 66 L154 78 L148 112 L134 122 L144 152 L162 162 L198 162 L216 152 L226 122 L212 112 L206 78 L222 66" />
          {/* Brow ridges & cheek lines */}
          <path d="M126 94 L148 100 L166 108 L180 105 L194 108 L212 100 L234 94" strokeOpacity="0.72" />
          <path d="M132 134 L156 144 L166 138 L180 138 L194 138 L204 144 L228 134" strokeOpacity="0.6" />
          <path d="M158 162 L162 176 L198 176 L202 162" strokeOpacity="0.75" />
          {/* Chin / mouth slit */}
          <path d="M164 154 L196 154" strokeWidth="1.8" strokeOpacity="0.92" />
          {/* Ear pods */}
          <path d="M120 102 L113 108 L113 130 L122 136" strokeOpacity="0.7" />
          <path d="M240 102 L247 108 L247 130 L238 136" strokeOpacity="0.7" />
        </g>

        {/* Audio-synced mouth: opens/closes with the shared real-time speech amplitude */}
        <g className="bp-mouth" filter="url(#bp-neon)">
          <ellipse cx="180" cy="154" rx="16" ry="4.2" fill="#041018" stroke={accent} strokeWidth="1.2" strokeOpacity="0.88" />
          <ellipse className="bp-mouth-inner" cx="180" cy="154" rx="11.5" ry="3.6" fill="url(#bp-eye-glow)" />
        </g>

        {/* Glowing visor eyes */}
        <g className="bp-eyes" filter="url(#bp-neon)">
          <polygon points="141,105 170,111 167,118 144,114" fill="url(#bp-eye-glow)" stroke="#e6ffff" strokeWidth="1" />
          <polygon points="219,105 190,111 193,118 216,114" fill="url(#bp-eye-glow)" stroke="#e6ffff" strokeWidth="1" />
        </g>

        {/* Chest Arc Reactor */}
        <g transform="translate(180 260)" className="bp-reactor">
          <circle r="44" stroke={accent} strokeWidth="2" strokeOpacity="0.85" />
          <circle r="39" stroke={accent2} strokeWidth="1.4" strokeOpacity="0.58" strokeDasharray="10 7" className="bp-spin-slow" />
          <circle r="32" stroke={accent} strokeWidth="5.5" strokeOpacity="0.82" strokeDasharray="8 8.75" className="bp-spin-rev" />
          <circle r="23" stroke="#d8ffff" strokeWidth="1.6" strokeOpacity="0.95" />
          <circle r="15" fill={accent} fillOpacity="0.34" stroke="#ffffff" strokeWidth="1.5" />
          <circle r="7" fill="#e8ffff" className="bp-core-dot" />
        </g>
      </svg>

      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
.bp-wrap{--lip:0;--lip-open:.18;--lip-glow:.2;--lip-active:0;position:relative;width:100%;height:100%;display:grid;place-items:center;pointer-events:none}
.bp-mouth{transform-box:view-box;transform-origin:180px 154px;transform:scaleY(calc(.22 + var(--lip-open) * .95))}
.bp-mouth-inner{opacity:calc(.25 + var(--lip) * .75)}
.bp-wrap[data-lip-active="true"] .bp-glow{filter:drop-shadow(0 0 calc(8px + var(--lip) * 20px) var(--bp-c))}
.bp-wrap[data-lip-active="true"] .bp-eyes{filter:drop-shadow(0 0 calc(6px + var(--lip) * 10px) var(--bp-c))}
.bp-wrap[data-lip-active="true"] .bp-reticle{animation-duration:calc(34s - var(--lip) * 22s)}
.bp-svg{width:100%;height:100%;max-width:340px;max-height:340px;overflow:visible}
.bp-reticle{transform-origin:180px 180px;animation:bp-rot 34s linear infinite}
.bp-spin-slow{transform-origin:0 0;animation:bp-rot 18s linear infinite}
.bp-spin-rev{transform-origin:0 0;animation:bp-rot 12s linear infinite reverse}
.bp-eyes{transition:opacity .3s;opacity:.92}
.bp-glow{transform-origin:180px 260px;animation:bp-breathe 3.6s ease-in-out infinite}
.bp-core-dot{transform-origin:0 0;animation:bp-breathe 2.8s ease-in-out infinite}
.bp-listening .bp-eyes,.bp-speaking .bp-eyes{opacity:1;filter:drop-shadow(0 0 8px var(--bp-c))}
.bp-listening .bp-spin-rev{animation-duration:3.8s}
.bp-thinking .bp-reticle{animation-duration:4s}
.bp-thinking .bp-spin-slow{animation-duration:2.6s}
.bp-thinking .bp-spin-rev{animation-duration:1.8s}
.bp-speaking .bp-core-dot{animation-duration:.7s}
.bp-speaking .bp-glow{animation-duration:1.1s}
@keyframes bp-rot{to{transform:rotate(360deg)}}
@keyframes bp-breathe{0%,100%{transform:scale(1);opacity:.85}50%{transform:scale(1.12);opacity:1}}
@media (prefers-reduced-motion:reduce){.bp-wrap *{animation:none!important}}
`;

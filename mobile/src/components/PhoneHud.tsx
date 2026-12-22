import { onBackButtonPress } from '@tauri-apps/api/app';
import '@fontsource-variable/geist';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowUp, Camera, Ear, EarOff, MessageSquareText, Mic, Orbit, PersonStanding, Settings2, Sparkles, Square, Wrench, X } from 'lucide-react';
import { UltronAutomation, type DeviceStats } from '../plugins/automation';
import type { ListenMode } from '../lib/jarvis-settings';
import type { Theme } from '../lib/themes';
import { OfflineTools } from './OfflineTools';

/**
 * The phone's face: one living core, one line of large text, one glass dock in thumb
 * reach. Everything else (chat, activity, the PC's vitals) waits in a bottom sheet.
 * Only the layout lives here: UltronPage keeps the brain, voice and state for PC and phone.
 */
type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';
type Line = { role: 'user' | 'ultron' | 'system'; text: string };
export type Sheet = 'chat' | 'jarvis' | 'studio' | 'activity' | 'pc';

const IDEAS = ['Plan my day', 'What’s in the news today?', 'Explain something new to me'];

/** Android's back button closes the top layer (settings, sheet, camera) before leaving the app. */
export function useBack(open: boolean, closeTop: () => void) {
  const close = useRef(closeTop);
  close.current = closeTop;
  useEffect(() => {
    if (!open) return; // nothing to close: Android leaves the app as usual
    const listener = onBackButtonPress(() => close.current());
    return () => void listener.then((l) => l.unregister()).catch(() => undefined);
  }, [open]);
}

function greeting(name: string) {
  const h = new Date().getHours();
  return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}${name ? `, ${name}` : ''}`;
}

export function PhoneHud(p: {
  phase: Phase;
  linked: boolean;
  linkMode?: 'pc' | 'cloud' | 'offline';
  local: boolean; // Gemma, on this phone, is answering
  log: Line[];
  heard: string;
  callMe: string;
  look: 'orb' | 'humanoid';
  vision: boolean;
  draft: string;
  orb: ReactNode;
  activity: ReactNode;
  pc: ReactNode;
  studio: ReactNode;
  jarvis: ReactNode;
  sheet: Sheet | null;
  assistantName: string;
  theme: Theme;
  listenMode: ListenMode;
  wakeWord: boolean;
  onToggleWakeWord: () => void;
  lang: string;
  pendingWhatsApp?: boolean;
  onConfirmSend?: (ok: boolean) => void;
  onSheet: (s: Sheet | null) => void;
  onLook: () => void;
  onVision: () => void;
  onSettings: () => void;
  onCore: () => void;
  onDraft: (s: string) => void;
  onAsk: (s: string) => void;
}) {
  const { phase, log, theme } = p;
  const chatRef = useRef<HTMLDivElement>(null);
  const [talked, setTalked] = useState(false); // since opening: old history isn't a headline
  const [tools, setTools] = useState(false);
  const [stats, setStats] = useState<DeviceStats>({ power: null, charging: false, memoryPct: null });
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (typeof UltronAutomation.deviceStats !== 'function') return;
      UltronAutomation.deviceStats()
        .then((s) => {
          if (alive) setStats(s);
        })
        .catch(() => undefined);
    };
    load();
    const id = window.setInterval(load, 20000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  useEffect(() => {
    if (phase === 'thinking') setTalked(true);
  }, [phase]);
  useEffect(() => {
    if (p.sheet === 'chat') chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight });
  }, [p.sheet, log]);

  const last = log[log.length - 1];
  const reply = [...log].reverse().find((l) => l.role === 'ultron' && l.text)?.text ?? '';
  const asked = [...log].reverse().find((l) => l.role === 'user')?.text ?? '';
  const waiting = phase === 'thinking' && !(last?.role === 'ultron' && last.text);
  const head = p.heard || (waiting ? asked : talked && reply ? reply : p.vision ? '' : greeting(p.callMe));
  const size = head.length < 70 ? 'l' : head.length < 190 ? 'm' : 's';
  const state = {
    idle: 'Tap the core to talk',
    listening: p.wakeWord ? `Listening for “${p.assistantName}”` : 'Listening · Free talk',
    thinking: p.local ? 'Thinking on this phone. The first answer takes the longest.' : 'Thinking',
    speaking: 'Speaking',
  }[phase];
  const busy = phase === 'thinking' || phase === 'speaking';
  const typed = !!p.draft.trim();
  const note = last?.role === 'system' ? last.text : '';
  const recent = log.slice(-6);
  const powerLabel = stats.power == null ? '--' : `${stats.power}%${stats.charging ? '⚡' : ''}`;
  const memLabel = stats.memoryPct == null ? '--' : `${stats.memoryPct}%`;
  const fx = theme.effect;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed) return;
    p.onAsk(p.draft.trim());
    p.onDraft('');
    (document.activeElement as HTMLElement | null)?.blur(); // keyboard away: the answer needs the room
  };

  return (
    <div
      className={`ph ph-theme-${theme.id} ph-fx-${fx} ${p.vision ? 'ph-seeing' : ''}`}
      style={
        {
          '--acc': theme.accent,
          '--acc2': theme.accent2,
          '--bg': theme.bg,
          '--bg2': theme.bg2,
          '--warm': theme.accent2,
        } as React.CSSProperties
      }
    >
      <style>{CSS}</style>
      <div className="ph-aura" aria-hidden />
      <div className="ph-backdrop-fx" aria-hidden />

      <header className="ph-top">
        <div className="ph-id">
          <b>{p.assistantName.toUpperCase()}</b>
          <span className={`ph-link ${p.linked ? 'on' : ''}`}>{p.linked ? 'LINK ONLINE' : 'LINK OFFLINE'}</span>
        </div>
        <button className="ph-ico" onClick={p.onLook} aria-label={p.look === 'orb' ? 'Show the humanoid' : 'Show the orb'}>
          {p.look === 'orb' ? <PersonStanding size={21} /> : <Orbit size={21} />}
        </button>
        <button className="ph-ico" onClick={() => p.onSheet('chat')} aria-label="Chat and activity">
          <MessageSquareText size={21} />
        </button>
        <button className={`ph-ico ${p.sheet === 'jarvis' ? 'on' : ''}`} onClick={() => p.onSheet('jarvis')} aria-label={`${p.assistantName} super-agent`}>
          <Sparkles size={21} />
        </button>
        <button className="ph-ico" onClick={p.onSettings} aria-label="Settings">
          <Settings2 size={21} />
        </button>
      </header>

      <div className="ph-statusbar" role="status" aria-label="Phone status">
        <span className={`ph-pill ph-link ${p.linked ? 'on' : ''}`}>
          <i aria-hidden /> {p.linked ? 'LINK ONLINE' : 'LINK OFFLINE'}
        </span>
        <button
          type="button"
          className={`ph-pill ph-wake-btn ${p.wakeWord ? 'on' : 'free'}`}
          aria-pressed={p.wakeWord}
          onClick={p.onToggleWakeWord}
          aria-label={p.wakeWord ? 'Wake word mode on. Tap for free talk.' : 'Free talk mode on. Tap for wake word.'}
        >
          {p.wakeWord ? <Ear size={12} aria-hidden /> : <EarOff size={12} aria-hidden />}
          {p.wakeWord ? 'WAKE ON' : 'FREE TALK'}
        </button>
        <button type="button" className="ph-pill ph-tools-btn" onClick={() => setTools(true)}>
          <Wrench size={12} aria-hidden /> TOOLS
        </button>
        <span className="ph-pill">POWER {powerLabel}</span>
        <span className="ph-pill">MEM {memLabel}</span>
        <span className="ph-pill">LANG {p.lang.toUpperCase()}</span>
      </div>

      <button
        className="ph-core"
        onClick={p.onCore}
        aria-label={phase === 'idle' ? 'Start talking' : phase === 'listening' ? 'Stop listening' : 'Interrupt'}
      >
        <span className={`ph-fx ph-fx-layer-${fx}`} aria-hidden>
          {fx === 'web' && (
            <svg viewBox="0 0 400 400" aria-hidden>
              <g className="ph-web">
                {Array.from({ length: 12 }).map((_, i) => (
                  <line key={`s${i}`} x1="200" y1="200" x2={200 + 195 * Math.cos((i * Math.PI) / 6)} y2={200 + 195 * Math.sin((i * Math.PI) / 6)} />
                ))}
                {[52, 96, 140, 184].map((r, i) => (
                  <polygon key={`r${i}`} points={Array.from({ length: 12 }, (_, k) => `${200 + r * Math.cos((k * Math.PI) / 6)},${200 + r * Math.sin((k * Math.PI) / 6)}`).join(' ')} />
                ))}
              </g>
            </svg>
          )}
          {fx === 'lightning' && (
            <svg viewBox="0 0 400 400" aria-hidden>
              <g className="ph-bolt">
                <polygon points="200,24 232,150 356,166 262,246 292,372 200,304 108,372 138,246 44,166 168,150" />
                <polygon points="214,86 236,168 312,184 254,232 272,312 206,266 144,318 158,236 94,186 170,168" />
              </g>
            </svg>
          )}
          {fx === 'hex' && (
            <svg viewBox="0 0 400 400" aria-hidden>
              <g className="ph-hex">
                {[64, 112, 160].map((r, i) => (
                  <polygon
                    key={i}
                    points={Array.from({ length: 6 }, (_, k) => {
                      const a = (Math.PI / 3) * k - Math.PI / 6;
                      return `${200 + r * Math.cos(a)},${200 + r * Math.sin(a)}`;
                    }).join(' ')}
                  />
                ))}
                {[0, 60, 120, 180, 240, 300].map((deg) => (
                  <line
                    key={deg}
                    x1={200 + 34 * Math.cos((deg * Math.PI) / 180)}
                    y1={200 + 34 * Math.sin((deg * Math.PI) / 180)}
                    x2={200 + 178 * Math.cos((deg * Math.PI) / 180)}
                    y2={200 + 178 * Math.sin((deg * Math.PI) / 180)}
                  />
                ))}
              </g>
            </svg>
          )}
          {fx === 'reactor' && (
            <svg viewBox="0 0 400 400" aria-hidden>
              <g className="ph-reactor">
                <circle cx="200" cy="200" r="118" />
                <circle cx="200" cy="200" r="152" strokeDasharray="18 26" />
                <rect x="188" y="118" width="24" height="30" rx="5" />
                <rect x="268" y="188" width="30" height="24" rx="5" />
                <rect x="188" y="252" width="24" height="30" rx="5" />
                <rect x="102" y="188" width="30" height="24" rx="5" />
              </g>
            </svg>
          )}
        </span>
        <svg viewBox="0 0 400 400" aria-hidden>
          <circle cx="200" cy="200" r="190" strokeWidth="6" strokeDasharray="1 8.95" />
          <circle cx="200" cy="200" r="176" strokeWidth="1.5" strokeDasharray="120 1000" className="arc" />
        </svg>
        {p.orb}
      </button>

      <section className="ph-report" aria-label="System report">
        <div className="ph-report-head">
          <span>
            <i className={`ph-dot ${p.linked ? 'on' : ''}`} aria-hidden /> SYSTEM REPORT
          </span>
          <small>{theme.name} · {p.listenMode}{p.linkMode === 'pc' ? ' · PC' : p.linkMode === 'cloud' ? ' · CLOUD' : ''}</small>
        </div>
        <div className="ph-report-grid">
          <span><small>LINK</small><b className={p.linked ? 'ok' : 'warn'}>{p.linked ? 'ONLINE' : 'OFFLINE'}</b></span>
          <span><small>POWER</small><b>{powerLabel}</b></span>
          <span><small>MEMORY</small><b>{memLabel}</b></span>
          <span><small>LANGUAGE</small><b>{p.lang}</b></span>
          <span><small>MODE</small><b>{p.listenMode}</b></span>
          <span><small>STATE</small><b>{phase.toUpperCase()}</b></span>
        </div>
        {note && <p className="ph-note" role="status">{note}</p>}
      </section>

      <section className="ph-stage" aria-live="polite">
        {recent.length > 0 ? (
          <div className="ph-chat" ref={chatRef}>
            {recent.map((l, i) => (
              <p key={i} className={`ph-bubble ph-${l.role}`}>
                {l.text || '···'}
              </p>
            ))}
          </div>
        ) : (
          head && (
            <div className="ph-say">
              <p className="ph-state">{state}</p>
              <p className={`ph-head ph-${size} ${waiting ? 'ph-wait' : ''}`}>{head}</p>
            </div>
          )
        )}
        {recent.length > 0 && <p className="ph-state ph-state-mini">{state}</p>}
      </section>

      {p.pendingWhatsApp && p.onConfirmSend && (
        <div className="ph-confirm" role="alertdialog" aria-label="Confirm WhatsApp send">
          <b>Bhej doon?</b>
          <div>
            <button type="button" className="ph-confirm-yes" onClick={() => p.onConfirmSend?.(true)}>Haan, bhejo</button>
            <button type="button" className="ph-confirm-no" onClick={() => p.onConfirmSend?.(false)}>Nahi</button>
          </div>
        </div>
      )}

      {!talked && !p.vision && recent.length === 0 && (
        <div className="ph-ideas">
          <button onClick={p.onVision}><Camera size={16} aria-hidden /> Ask about what you see</button>
          {IDEAS.map((i) => <button key={i} onClick={() => p.onAsk(i)}>{i}</button>)}
        </div>
      )}

      <form className={`ph-dock ph-dock-${phase}`} onSubmit={submit}>
        <button type="button" className={`ph-ico ${p.vision ? 'on' : ''}`} onClick={p.onVision} aria-pressed={p.vision} aria-label={p.vision ? 'Close the camera' : 'Open the camera'}>
          <Camera size={21} />
        </button>
        <label className="sr-only" htmlFor="ph-input">Message {p.assistantName}</label>
        <input id="ph-input" value={p.draft} onChange={(e) => p.onDraft(e.target.value)} placeholder={p.vision ? 'Ask about this' : `Ask ${p.assistantName}`} autoComplete="off" enterKeyHint="send" />
        {typed ? (
          <button type="submit" className="ph-go" aria-label="Send"><ArrowUp size={23} /></button>
        ) : (
          <button type="button" className={`ph-talk ${phase === 'listening' ? 'on' : ''}`} onClick={p.onCore} aria-label={busy ? 'Stop' : phase === 'listening' ? 'Stop listening' : 'Talk'}>
            {busy ? <Square size={16} fill="currentColor" /> : phase === 'listening' ? <span className="ph-bars" aria-hidden><i /><i /><i /><i /></span> : <Mic size={19} />}
            <span>{busy ? 'STOP' : phase === 'listening' ? 'LISTEN' : 'TALK'}</span>
          </button>
        )}
      </form>

      {tools && <OfflineTools onClose={() => setTools(false)} />}

      {p.sheet && (
        <div className="ph-scrim" onClick={() => p.onSheet(null)}>
          <section className={`ph-sheet ${p.sheet === 'jarvis' ? 'ph-sheet-tall' : ''}`} role="dialog" aria-label="Chat and activity" onClick={(e) => e.stopPropagation()}>
            <header>
              <div className="ph-tabs" role="tablist">
                {(['chat', 'jarvis', 'studio', 'activity', 'pc'] as const).map((t) => (
                  <button key={t} role="tab" aria-selected={p.sheet === t} onClick={() => p.onSheet(t)}>
                    {{ chat: 'Chat', jarvis: 'Jarvis', studio: 'Studio', activity: 'Activity', pc: 'My PC' }[t]}
                  </button>
                ))}
              </div>
              <button className="ph-ico" onClick={() => p.onSheet(null)} aria-label="Close"><X size={22} /></button>
            </header>
            <div className="ph-body" ref={chatRef} role="tabpanel">
              {p.sheet === 'chat' &&
                (log.length ? (
                  log.map((l, i) => <p key={i} className={`ph-msg ph-${l.role}`}>{l.text || '···'}</p>)
                ) : (
                  <p className="ph-empty">Your chats with {p.assistantName} show up here.</p>
                ))}
              {p.sheet === 'jarvis' && p.jarvis}
              {p.sheet === 'studio' && p.studio}
              {p.sheet === 'activity' && p.activity}
              {p.sheet === 'pc' && p.pc}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

const CSS = `
.jv-phone{--text:#fff3f0;--muted:#cdaea9;--glass:rgba(34,12,12,.62);--edge:rgba(255,255,255,.13);--warm:#ff9a5a;--spring:cubic-bezier(.2,.9,.25,1.15);
  background:#050102;font-family:"Geist Variable",Roboto,system-ui,sans-serif;-webkit-tap-highlight-color:transparent}
.jv-phone .jv-splash .jv-brand{font:300 30px/1 "Geist Variable",sans-serif;letter-spacing:.34em;margin-right:-.34em}
.jv-phone .jv-splash .jv-sub{font-family:"Geist Variable",sans-serif}
.jv-phone button:active{opacity:.65}
.jv-phone .jv-grid{display:none}
.ph{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;
  padding:max(env(safe-area-inset-top),36px) 0 max(env(safe-area-inset-bottom),20px)}
.ph>*{position:relative}
.ph-aura{position:absolute!important;inset:0;z-index:-1;pointer-events:none;overflow:hidden;transition:opacity .8s;opacity:.55}
.ph-aura::before,.ph-aura::after{content:"";position:absolute;width:130vw;height:62vh;left:-15vw;bottom:-34vh;border-radius:50%;will-change:transform;
  background:radial-gradient(closest-side,color-mix(in srgb,var(--acc) 62%,transparent),transparent);animation:ph-drift 13s ease-in-out infinite alternate}
.ph-aura::after{width:90vw;height:44vh;left:35vw;bottom:-26vh;background:radial-gradient(closest-side,color-mix(in srgb,var(--warm) 42%,transparent),transparent);animation:ph-drift 9s ease-in-out infinite alternate-reverse}
.jv-listening .ph-aura,.jv-speaking .ph-aura{opacity:1}
.jv-thinking .ph-aura{opacity:.85}
.jv-thinking .ph-aura::before,.jv-thinking .ph-aura::after{animation-duration:2.4s}
@keyframes ph-drift{from{transform:translate3d(-7%,4%,0) scale(1)}to{transform:translate3d(9%,-7%,0) scale(1.12)}}
.jv-look-humanoid .ph-aura{opacity:.35}
.ph-top{display:flex;align-items:center;gap:8px;padding:8px 12px 8px 22px}
.ph-id{flex:1;min-width:0}
.ph-id b{display:block;font-weight:500;font-size:15px;letter-spacing:.26em}
.ph-id span{display:flex;align-items:center;gap:7px;margin-top:3px;font-size:13px;color:var(--muted)}
.ph-id span::before{content:"";width:7px;height:7px;border-radius:50%;border:1.5px solid var(--muted)}
.ph-id span.on::before{border-color:#4be08a;background:#4be08a}
.ph-ico{flex:none;display:grid;place-items:center;width:48px;height:48px;padding:0;border:0;border-radius:50%;background:none;color:var(--text);transition:background .2s,opacity .12s}
.ph-ico.on{background:var(--text);color:#1a0505}
.ph-core{align-self:center;flex:0 1 auto;display:block;width:min(100vw,50dvh);aspect-ratio:1;min-height:0;margin:auto 0 0;padding:0;border:0;background:none;border-radius:50%}
.ph-core .jv-canvas{position:absolute;inset:0;width:100%;height:100%}
.ph-core svg{position:absolute;inset:3%;width:94%;height:94%;fill:none;stroke:var(--acc);opacity:.34;animation:jv-rot 90s linear infinite;transition:opacity .5s}
.ph-core svg .arc{opacity:0;transition:opacity .4s;transform-origin:center;stroke:var(--warm);stroke-linecap:round}
.jv-thinking .ph-core svg{opacity:.8}
.jv-thinking .ph-core svg .arc{opacity:1;animation:jv-rot 1.3s linear infinite}
.jv-look-humanoid .ph-core{opacity:0;flex:1 1 auto;height:0}
.jv-look-humanoid .ph::after{content:"";position:absolute;inset:auto 0 0;height:52%;z-index:-1;background:linear-gradient(transparent,rgba(5,1,2,.92) 62%);pointer-events:none}
.ph-say{flex:0 1 auto;min-height:0;display:flex;flex-direction:column;align-items:center;padding:4px 26px 18px;margin-bottom:auto;text-align:center}
.jv-look-humanoid .ph-say{margin-bottom:0}
.ph-state{margin:0 0 10px;font-size:14px;color:var(--muted)}
.jv-listening .ph-state,.jv-speaking .ph-state{color:color-mix(in srgb,var(--acc) 45%,#fff)}
.ph-head{margin:0;max-width:34ch;min-height:0;overflow-y:auto;overflow-wrap:anywhere;text-wrap:balance;font-weight:300;letter-spacing:-.02em;color:var(--text);scrollbar-width:none;animation:ph-up .5s var(--spring)}
.ph-l{font-size:33px;line-height:1.16}.ph-m{font-size:23px;line-height:1.32;letter-spacing:-.01em}.ph-s{max-height:30dvh;font-size:18px;line-height:1.45;font-weight:400;letter-spacing:0;text-wrap:pretty}
.ph-wait{background:linear-gradient(100deg,rgba(255,243,240,.62) 35%,#fff 50%,rgba(255,243,240,.62) 65%) 0/260% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:ph-shine 1.7s linear infinite}
@keyframes ph-shine{from{background-position:130% 0}to{background-position:-30% 0}}
@keyframes ph-up{from{opacity:0;transform:translateY(14px)}}
.ph-note{margin:14px 0 0;padding:10px 16px;border-radius:16px;background:var(--glass);font-size:14px;line-height:1.45;color:var(--text)}
.ph-ideas{flex:none;display:flex;gap:8px;overflow-x:auto;padding:0 16px 14px;scrollbar-width:none;scroll-snap-type:x proximity;scroll-padding:16px}
.ph-ideas button,.pv-asks button{flex:none;display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 18px;border:1px solid var(--edge);border-radius:24px;background:var(--glass);color:var(--text);font:400 15px "Geist Variable",sans-serif;scroll-snap-align:start}
.ph-dock{flex:none;display:flex;align-items:center;gap:4px;margin:0 14px 6px;padding:7px;border-radius:36px;background:var(--glass);backdrop-filter:blur(22px) saturate(1.5);box-shadow:inset 0 1px 0 rgba(255,255,255,.16),inset 0 0 0 1px var(--edge),0 12px 40px rgba(0,0,0,.5)}
.ph-dock::before{content:"";position:absolute;inset:-14px 6%;z-index:-1;border-radius:50px;background:linear-gradient(90deg,var(--acc),var(--warm),var(--acc)) 0/200% 100%;filter:blur(24px);opacity:.16;transition:opacity .5s;animation:ph-flow 5s linear infinite}
.ph-dock-listening::before,.ph-dock-speaking::before{opacity:.45}
.ph-dock-thinking::before{opacity:.5;animation-duration:1.4s}
@keyframes ph-flow{to{background-position:200% 0}}
.ph-dock input{flex:1;min-width:0;height:56px;padding:0 6px;border:0;background:none;color:var(--text);font:400 17px "Geist Variable",sans-serif}
.ph-dock input:focus-visible{outline:none!important}
.ph-dock:focus-within{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--acc) 70%,#fff),0 12px 40px rgba(0,0,0,.5)}
.ph-dock input::placeholder{color:var(--muted);opacity:1}
.ph-go{flex:none;display:grid;place-items:center;width:56px;height:56px;padding:0;border:0;border-radius:50%;color:#fff;background:linear-gradient(150deg,color-mix(in srgb,var(--acc) 78%,var(--warm)),color-mix(in srgb,var(--acc) 72%,#000));box-shadow:inset 0 1px 1px rgba(255,255,255,.4);transition:border-radius .35s var(--spring)}
.ph-dock-thinking .ph-go,.ph-dock-speaking .ph-go{border-radius:19px}
.ph-bars{display:flex;align-items:center;gap:4px;height:24px}
.ph-bars i{width:4px;height:100%;border-radius:2px;background:#fff;transform:scaleY(.3);animation:ph-bar .8s ease-in-out infinite alternate}
.ph-bars i:nth-child(2){animation-delay:-.5s}.ph-bars i:nth-child(3){animation-delay:-.2s}.ph-bars i:nth-child(4){animation-delay:-.7s}
@keyframes ph-bar{to{transform:scaleY(1)}}
.ph-scrim{position:absolute!important;inset:0;z-index:5;display:flex;align-items:flex-end;background:rgba(0,0,0,.6);animation:jv-fade .2s}
.ph-sheet{display:flex;flex-direction:column;width:100%;height:78dvh;border-radius:32px 32px 0 0;background:#170808;box-shadow:inset 0 1px 0 rgba(255,255,255,.14);animation:ph-rise .42s cubic-bezier(.2,.9,.25,1)}
@keyframes ph-rise{from{transform:translateY(100%)}}
.ph-sheet>*{min-height:0}
.ph-sheet-tall{height:88dvh}
.ph-sheet>header{display:flex;align-items:center;gap:4px;justify-content:space-between;padding:14px 12px 10px 16px}
.ph-tabs{display:flex;flex:1;min-width:0;overflow-x:auto;padding:4px;border-radius:28px;background:rgba(255,255,255,.07);scrollbar-width:none}
.ph-tabs::-webkit-scrollbar{display:none}
.ph-tabs button{flex:none;white-space:nowrap;min-height:46px;padding:0 14px;border:0;border-radius:24px;background:none;color:var(--muted);font:500 14px "Geist Variable",sans-serif;transition:background .25s,color .25s}
.ph-tabs button[aria-selected=true],.ph-tabs button[aria-pressed=true]{background:var(--text);color:#1a0505}
.ph-body{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:10px;padding:8px 18px max(env(safe-area-inset-bottom),24px)}
.ph-msg{flex:none;margin:0;max-width:86%;font-size:16px;line-height:1.5;overflow-wrap:anywhere}
.ph-msg.ph-user{align-self:flex-end;padding:11px 16px;border-radius:22px 22px 6px 22px;background:color-mix(in srgb,var(--acc) 34%,#1c0808)}
.ph-msg.ph-ultron{align-self:flex-start;padding:4px 0}
.ph-msg.ph-system{align-self:center;text-align:center;font-size:14px;color:var(--muted)}
.ph-empty{margin:auto;max-width:28ch;text-align:center;font-size:16px;line-height:1.5;color:var(--muted)}
.ph-body .jv-feed{max-height:none;gap:16px}
.ph-body .jv-feed b,.ph-body .jv-feed time,.ph-body .jv-meter span,.ph-body .jv-meter b,.ph-body dt{font-family:"Geist Variable",sans-serif;font-size:14px;letter-spacing:0;text-transform:none}
.ph-body .jv-feed b{color:var(--text)}.ph-body .jv-feed span{font-size:14px}
.ph-body .jv-meters{grid-template-columns:1fr;gap:18px}
.ph-body dl{display:grid;grid-template-columns:auto 1fr;gap:12px;margin:10px 0 0;font-size:15px}
.ph-body dt{color:var(--muted)}.ph-body dd{margin:0;text-align:right;overflow-wrap:anywhere}
.ph-seeing .ph-core,.ph-seeing .ph-aura,.ph-seeing .ph-top{display:none}
.ph-seeing{pointer-events:none;justify-content:flex-end}.ph-seeing>*{pointer-events:auto}
.ph-seeing .ph-say{margin:0 14px 78px;padding:16px 20px;border-radius:26px;background:rgba(14,4,4,.78);text-align:left;align-items:flex-start}
.ph-seeing .ph-head{max-width:none;font-size:18px;line-height:1.42;font-weight:400;letter-spacing:0;max-height:30dvh;text-wrap:pretty}
.ph-seeing .ph-note{margin:0;padding:0;background:none}
.jv-phone .jv-drawer{width:100%;border:0;background:#0d0404;gap:22px;padding:max(env(safe-area-inset-top),36px) 20px max(env(safe-area-inset-bottom),28px)}
.jv-phone .jv-drawer h2{font:400 28px/1 "Geist Variable",sans-serif;letter-spacing:-.02em;text-transform:none;color:var(--text)}
.jv-phone .jv-drawer label,.jv-phone .jv-drawer fieldset{font-size:15px}
.jv-phone .jv-drawer legend{font-size:18px;font-weight:500;color:var(--text);margin-bottom:12px}
.jv-phone .jv-drawer select,.jv-phone .jv-drawer label>input:not([type]),.jv-phone .jv-drawer label>input[type=password]{width:100%;min-width:0;height:52px;padding:0 14px;border:1px solid var(--edge);border-radius:16px;background:#1d0b0b;color:var(--text);font:400 16px "Geist Variable",sans-serif}
.jv-phone .jv-drawer .jv-icon{width:48px;height:48px;border-radius:50%;border:0;background:rgba(255,255,255,.08)}
.jv-phone .jv-drawer .jv-reset{height:52px;border-radius:26px;border-color:var(--edge);color:var(--text);font:500 15px "Geist Variable",sans-serif}
.jv-phone .pl-mode button{flex:1}
.jv-phone .jv-drawer .jv-go{display:flex;align-items:center;justify-content:center;gap:10px}
.jv-phone .jv-drawer details{display:flex;flex-direction:column;gap:14px;border-top:1px solid var(--edge)}
.jv-phone .jv-drawer details>*{margin-bottom:14px}.jv-phone .jv-drawer details .jv-reset{width:100%}
.jv-phone .jv-drawer summary{min-height:48px;display:flex;align-items:center;margin:0;color:var(--text)}
.jv-phone .jv-drawer summary::after{content:"+";margin-left:auto;font-size:24px;font-weight:300;color:var(--muted)}.jv-phone .jv-drawer details[open]>summary::after{content:"–"}
.jv-phone .jv-drawer .jv-hint{font-size:15px;line-height:1.45}
.jv-phone .jv-swatches{justify-content:space-between;gap:4px}
.ph-ideas::-webkit-scrollbar,.ph-head::-webkit-scrollbar,.pv-asks::-webkit-scrollbar{display:none}
@media (max-height:640px){.ph-ideas{display:none}.ph-l{font-size:24px}} /* the keyboard is open */
@media (orientation:landscape) and (max-height:520px){.ph-core{width:min(38vw,42dvh)}.ph-ideas{display:none}.ph-l{font-size:24px}}
@media (prefers-reduced-motion:reduce){.ph *,.ph *::before,.ph *::after{animation:none!important}.ph-wait{background:none;color:var(--text)}}

/* ---- reference-style HUD additions ---- */
.ph{background:radial-gradient(120% 90% at 50% 38%,color-mix(in srgb,var(--bg2) 88%,var(--acc) 12%),var(--bg) 62%,#010204 100%);color:var(--text)}
.ph-id b{color:var(--acc);text-shadow:0 0 16px color-mix(in srgb,var(--acc) 55%,transparent)}
.ph-id span.ph-link{margin-top:3px;font-size:11px;letter-spacing:.12em;color:var(--muted)}
.ph-id span.ph-link.on{color:#4be08a}
.ph-id span.ph-link::before{display:none}
.ph-top{padding:max(env(safe-area-inset-top),22px) 12px 4px 18px;gap:6px}
.ph-statusbar{display:flex;align-items:center;gap:5px;padding:0 12px 6px 18px;overflow-x:auto;scrollbar-width:none}
.ph-statusbar::-webkit-scrollbar{display:none}
.ph-pill{flex:none;display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border:1px solid color-mix(in srgb,var(--acc) 26%,transparent);
  border-radius:13px;background:color-mix(in srgb,var(--bg2) 72%,rgba(0,0,0,.3));color:color-mix(in srgb,var(--acc2) 78%,#fff);
  font:600 10px/1 "Geist Variable",sans-serif;letter-spacing:.1em;white-space:nowrap}
.ph-pill i{width:6px;height:6px;border-radius:50%;background:#ff5d5d;box-shadow:0 0 8px #ff5d5d}
.ph-pill.ph-link.on{border-color:rgba(75,224,138,.45);color:#9dffc4}
.ph-pill.ph-link.on i{background:#4be08a;box-shadow:0 0 8px #4be08a}
.ph-tools-btn{cursor:pointer;background:var(--acc);color:#031017;border-color:transparent;padding:0 11px}
.ph-wake-btn{cursor:pointer;padding:0 10px;transition:background .2s,border-color .2s,color .2s}
.ph-wake-btn.on{border-color:color-mix(in srgb,var(--acc) 55%,transparent);background:color-mix(in srgb,var(--acc) 22%,rgba(0,0,0,.35));color:#fff}
.ph-wake-btn.free{border-color:rgba(75,224,138,.55);background:rgba(75,224,138,.18);color:#b9ffd5}
.ph-backdrop-fx{position:absolute!important;inset:0;z-index:-1;pointer-events:none;opacity:.5;overflow:hidden}
.ph-fx-web .ph-backdrop-fx{background:
  repeating-conic-gradient(from 0deg at 50% 38%,color-mix(in srgb,var(--acc) 18%,transparent) 0deg 1.2deg,transparent 1.2deg 15deg),
  radial-gradient(circle at 50% 38%,color-mix(in srgb,var(--acc) 16%,transparent),transparent 55%)}
.ph-fx-lightning .ph-backdrop-fx{background:
  repeating-conic-gradient(from 0deg at 50% 38%,color-mix(in srgb,var(--acc) 14%,transparent) 0deg 2deg,transparent 2deg 30deg),
  radial-gradient(circle at 50% 38%,color-mix(in srgb,var(--acc) 22%,transparent),transparent 58%)}
.ph-fx-hex .ph-backdrop-fx{background:
  radial-gradient(circle at 50% 38%,color-mix(in srgb,var(--acc) 20%,transparent),transparent 58%),
  repeating-linear-gradient(60deg,color-mix(in srgb,var(--acc) 16%,transparent) 0 1px,transparent 1px 24px),
  repeating-linear-gradient(-60deg,color-mix(in srgb,var(--acc) 16%,transparent) 0 1px,transparent 1px 24px)}
.ph-core{width:min(88vw,38dvh);margin:6px auto 0}
.ph-core svg{stroke:var(--acc)}
.ph-fx{position:absolute!important;inset:2%;pointer-events:none;transition:opacity .4s}
.ph-fx svg{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:var(--acc);opacity:.7;animation:none}
.ph-fx-web svg{stroke:var(--acc2);opacity:.5}
.ph-fx-web .ph-fx-layer-web svg{filter:drop-shadow(0 0 5px color-mix(in srgb,var(--acc) 70%,transparent));animation:jv-rot 28s linear infinite}
.ph-fx-layer-web .ph-web line{stroke:var(--acc2);stroke-width:1.1;opacity:.75}
.ph-fx-layer-web .ph-web polygon{stroke:var(--acc);stroke-width:1.4;opacity:.72}
.ph-fx-lightning .ph-fx-layer-lightning svg{filter:drop-shadow(0 0 8px color-mix(in srgb,var(--acc) 85%,transparent));animation:ph-pulse-glow 2.2s ease-in-out infinite}
.ph-fx-layer-lightning .ph-bolt polygon{stroke:var(--acc);stroke-width:2;fill:color-mix(in srgb,var(--acc) 7%,transparent);stroke-dasharray:26 12;animation:ph-dash 7s linear infinite}
.ph-fx-layer-hex .ph-hex polygon{stroke:var(--acc);stroke-width:1.6;opacity:.8}
.ph-fx-layer-hex .ph-hex line{stroke:var(--acc2);stroke-width:1;opacity:.55}
.ph-fx-layer-hex svg{animation:jv-rot 60s linear infinite}
.ph-fx-layer-reactor .ph-reactor{fill:none;stroke:var(--acc);stroke-width:2.2}
.ph-fx-layer-reactor .ph-reactor circle{opacity:.55}
.ph-fx-layer-reactor .ph-reactor rect{fill:color-mix(in srgb,var(--acc) 30%,transparent);stroke:var(--acc2);stroke-width:1.4;opacity:.8}
.ph-fx-layer-reactor svg{animation:ph-pulse-glow 3.2s ease-in-out infinite;filter:drop-shadow(0 0 7px color-mix(in srgb,var(--acc) 70%,transparent))}
@keyframes ph-pulse-glow{50%{opacity:.55}}
@keyframes ph-dash{to{stroke-dashoffset:-160}}
.ph-report{flex:none;margin:2px 14px 6px;padding:8px 12px 9px;border-radius:16px;background:color-mix(in srgb,var(--bg2) 78%,rgba(0,0,0,.34));
  backdrop-filter:blur(18px);box-shadow:inset 0 1px 0 rgba(255,255,255,.08),inset 0 0 0 1px color-mix(in srgb,var(--acc) 24%,transparent)}
.ph-report-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font:600 10px/1 "Geist Variable",sans-serif;letter-spacing:.16em;color:var(--acc)}
.ph-report-head span{display:inline-flex;align-items:center;gap:6px}
.ph-report-head small{font:500 10px/1 "Geist Variable",sans-serif;letter-spacing:.06em;color:var(--muted)}
.ph-dot{width:6px;height:6px;border-radius:50%;background:#ff5d5d}
.ph-dot.on{background:#4be08a;box-shadow:0 0 7px #4be08a}
.ph-report-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;margin-top:7px}
.ph-report-grid span{display:flex;flex-direction:column;gap:2px;min-width:0}
.ph-report-grid small{font:500 8px/1.1 "Geist Variable",sans-serif;letter-spacing:.09em;color:var(--muted);white-space:nowrap}
.ph-report-grid b{font:600 11px/1.2 "Geist Variable",sans-serif;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ph-report-grid b.ok{color:#7dffb0}.ph-report-grid b.warn{color:#ff9a9a}
.ph-report .ph-note{margin-top:7px;padding:6px 9px;border-radius:10px;font-size:12px;line-height:1.35;background:color-mix(in srgb,var(--acc) 10%,rgba(0,0,0,.25))}
.ph-stage{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:2px 14px 8px;gap:4px}
.ph-chat{width:100%;max-height:100%;overflow-y:auto;display:flex;flex-direction:column;gap:6px;padding:4px 2px;scrollbar-width:none;animation:ph-up .4s var(--spring)}
.ph-chat::-webkit-scrollbar{display:none}
.ph-bubble{flex:none;margin:0;max-width:88%;padding:8px 12px;border-radius:16px;font-size:13.5px;line-height:1.42;overflow-wrap:anywhere;white-space:pre-line}
.ph-bubble.ph-user{align-self:flex-end;border-bottom-right-radius:5px;background:color-mix(in srgb,var(--acc) 32%,rgba(10,12,18,.72));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 40%,transparent)}
.ph-bubble.ph-ultron{align-self:flex-start;border-bottom-left-radius:5px;background:color-mix(in srgb,var(--bg2) 82%,rgba(0,0,0,.42));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 22%,transparent)}
.ph-bubble.ph-system{align-self:center;padding:4px 10px;border-radius:12px;background:rgba(255,255,255,.05);font-size:11.5px;color:var(--muted);text-align:center}
.ph-say{padding:2px 12px 6px;margin:0;flex:1 1 auto;justify-content:center}
.ph-state-mini{flex:none;margin:0;font-size:11px;letter-spacing:.08em;text-transform:uppercase}
.ph-confirm{flex:none;display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 14px 8px;padding:9px 10px 9px 14px;border-radius:18px;
  background:color-mix(in srgb,var(--acc) 16%,rgba(8,10,16,.8));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 42%,transparent)}
.ph-confirm b{font-size:14px;font-weight:500}
.ph-confirm>div{display:flex;gap:6px}
.ph-confirm button{height:36px;padding:0 12px;border:0;border-radius:18px;font:600 12px "Geist Variable",sans-serif}
.ph-confirm-yes{background:var(--acc);color:#031017}.ph-confirm-no{background:rgba(255,255,255,.12);color:#fff}
.ph-dock{margin:0 12px max(env(safe-area-inset-bottom),8px);border-radius:32px}
.ph-dock .ph-ico{width:44px;height:44px}
.ph-dock input{height:48px;font-size:15px}
.ph-talk{flex:none;display:inline-flex;align-items:center;gap:7px;height:48px;padding:0 16px;border:0;border-radius:24px;color:#031017;
  background:linear-gradient(140deg,var(--acc2),var(--acc));font:700 12px/1 "Geist Variable",sans-serif;letter-spacing:.12em;
  box-shadow:0 0 22px color-mix(in srgb,var(--acc) 45%,transparent),inset 0 1px 1px rgba(255,255,255,.55)}
.ph-talk.on{background:linear-gradient(140deg,var(--acc),color-mix(in srgb,var(--acc) 65%,#000));color:#fff}
.ph-talk .ph-bars{height:16px;gap:3px}.ph-talk .ph-bars i{width:3px}
.ph-go{width:48px;height:48px;background:linear-gradient(140deg,var(--acc2),var(--acc));color:#031017}
.ph-ideas{padding:0 14px 8px}
.ph-ideas button{height:40px;font-size:13px;padding:0 14px}
@media (max-height:700px){
  .ph-report-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 8px}
  .ph-core{width:min(70vw,28dvh)}
  .ph-ideas{display:none}
}
@media (prefers-reduced-motion:reduce){.ph-fx *{animation:none!important}}
`;

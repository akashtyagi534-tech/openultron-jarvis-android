/**
 * Shared bits for the Jarvis super-agent dashboard: styling, the confirmation
 * button (arm -> confirm), section wrappers and the optional backend box.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Clipboard as ClipboardPlugin } from '@capacitor/clipboard';
import { Copy } from 'lucide-react';
import { bi } from '../../lib/i18n';
import { openExternal } from '../../lib/platform';
import {
  INTEGRATIONS,
  loadIntegrationConfig,
  saveIntegrationBase,
  setIntegrationKey,
} from '../../lib/workflows/integrations';

export const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export const num = (s: string): number => {
  const n = Number(String(s).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

export const when = (ts: number): string =>
  new Date(ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function openLink(url: string): void {
  if (!url) return;
  void openExternal(url).catch(() => {
    if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener');
  });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await ClipboardPlugin.write({ string: text });
    return true;
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
}

/** Press once to arm, again within 6 s to confirm. Used for every destructive / external action. */
export function ConfirmButton(p: {
  label: string;
  confirm: string;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 6000);
    return () => clearTimeout(t);
  }, [armed]);
  const base = p.className ?? 'sa-btn';
  return (
    <button
      type="button"
      className={armed ? `${base} armed` : base}
      disabled={p.disabled}
      title={p.title}
      onClick={() => {
        if (armed) {
          setArmed(false);
          p.onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? p.confirm : p.label}
    </button>
  );
}

export function CopyBtn({ text, label }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="sa-btn sm"
      disabled={!text}
      onClick={() =>
        void copyText(text).then((ok) => {
          setDone(ok);
          setTimeout(() => setDone(false), 1800);
        })
      }
    >
      <Copy size={14} aria-hidden />
      {done ? bi('Copied', 'Copy ho gaya', 'कॉपी हो गया') : (label ?? bi('Copy', 'Copy karo', 'कॉपी करें'))}
    </button>
  );
}

export function Section(p: { title: string; hint?: string; children: ReactNode; id?: string }) {
  return (
    <section className="sa-sec" id={p.id}>
      <h3>{p.title}</h3>
      {p.hint && <p className="sa-hint">{p.hint}</p>}
      {p.children}
    </section>
  );
}

export function Toggle(p: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="sa-toggle">
      <input type="checkbox" checked={p.checked} disabled={p.disabled} onChange={(e) => p.onChange(e.target.checked)} />
      <span>
        <b>{p.label}</b>
        {p.hint && <small>{p.hint}</small>}
      </span>
    </label>
  );
}

/**
 * Optional backend connector for one workflow module. Everything works without
 * it; with a base URL set, the module can call your deployed API instead.
 */
export function IntegrationBox({ id }: { id: string }) {
  const def = INTEGRATIONS.find((x) => x.id === id);
  const [base, setBase] = useState(() => loadIntegrationConfig()[id]?.baseUrl ?? '');
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState('');

  if (!def) return null;

  const save = async () => {
    saveIntegrationBase(id, base);
    await setIntegrationKey(id, key.trim()).catch(() => undefined);
    setKey('');
    setSaved(bi('Saved', 'Save ho gaya', 'सहेजा गया'));
    setTimeout(() => setSaved(''), 2000);
  };

  return (
    <details className="sa-details">
      <summary>{bi('Connect backend (optional)', 'Backend connect karo (optional)')}</summary>
      <p className="sa-hint">
        {bi(
          `Your deployed API base URL for ${def.name}. Without it this module works offline on the phone.`,
          `${def.name} ka deployed API base URL. Khali chhodne par ye module phone par offline kaam karta hai.`,
        )}
      </p>
      <input
        className="sa-in"
        value={base}
        onChange={(e) => setBase(e.target.value)}
        placeholder="https://my-backend.onrender.com/api"
        autoComplete="off"
        spellCheck={false}
      />
      <input
        className="sa-in"
        type="password"
        value={key}
        onChange={(e) => setKey(e.target.value)}
        placeholder={bi('API key (optional, stored in Keystore)', 'API key (optional, Keystore me save hoti hai)')}
        autoComplete="off"
      />
      <div className="sa-row">
        <button type="button" className="sa-btn sm" onClick={() => void save()}>
          {bi('Save backend', 'Backend save karo')}
        </button>
        {saved && <span className="sa-badge on">{saved}</span>}
      </div>
    </details>
  );
}

export const SA_CSS = `
.sa{display:flex;flex-direction:column;gap:14px;color:var(--text,#fff3f0);align-self:stretch;width:100%}
.sa-tabs{display:flex;gap:6px;overflow-x:auto;padding:2px 0 8px;scrollbar-width:none;position:sticky;top:-10px;z-index:3;background:linear-gradient(#170808 78%,rgba(23,8,8,0));margin-top:-4px}
.sa-tabs::-webkit-scrollbar{display:none}
.sa-tabs button{flex:none;display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 13px;border-radius:20px;border:1px solid var(--edge,rgba(255,255,255,.13));background:rgba(255,255,255,.05);color:var(--muted,#cdaea9);font:500 13px "Geist Variable",sans-serif;white-space:nowrap}
.sa-tabs button.on{background:linear-gradient(135deg,color-mix(in srgb,var(--acc,#ff2a1f) 82%,#ff9a5a),#9c160f);color:#fff;border-color:transparent;box-shadow:0 0 18px color-mix(in srgb,var(--acc,#ff2a1f) 45%,transparent)}
.sa-sec{display:flex;flex-direction:column;gap:10px}
.sa-sec h3{margin:0;font:600 12.5px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.22em;text-transform:uppercase;color:var(--acc,#ff2a1f)}
.sa-card{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:18px;background:linear-gradient(160deg,rgba(255,255,255,.06),rgba(255,255,255,.025));border:1px solid var(--edge,rgba(255,255,255,.12))}
.sa-card.hot{border-color:color-mix(in srgb,var(--acc,#ff2a1f) 55%,transparent);box-shadow:0 0 26px color-mix(in srgb,var(--acc,#ff2a1f) 20%,transparent)}
.sa-hint{margin:0;font-size:12.5px;line-height:1.5;color:var(--muted,#cdaea9)}
.sa-err{margin:0;padding:10px 12px;border-radius:12px;background:rgba(255,42,31,.14);border:1px solid rgba(255,42,31,.45);font-size:13px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
.sa-ok{margin:0;padding:10px 12px;border-radius:12px;background:rgba(75,224,138,.12);border:1px solid rgba(75,224,138,.4);font-size:13px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
.sa-warn{margin:0;padding:10px 12px;border-radius:12px;background:rgba(255,170,0,.12);border:1px solid rgba(255,170,0,.4);font-size:13px;line-height:1.45}
.sa-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sa-col{display:flex;flex-direction:column;gap:8px;flex:1;min-width:130px}
.sa-label{display:flex;flex-direction:column;gap:6px;font-size:12.5px;color:var(--muted,#cdaea9);flex:1;min-width:130px}
.sa-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}
.sa-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:42px;padding:0 14px;border-radius:21px;border:1px solid var(--edge,rgba(255,255,255,.13));background:rgba(255,255,255,.06);color:var(--text,#fff3f0);font:500 14px "Geist Variable",sans-serif}
.sa-btn.primary{background:linear-gradient(135deg,var(--acc,#ff2a1f),color-mix(in srgb,var(--acc,#ff2a1f) 65%,#ff9a5a));border-color:transparent;color:#fff;box-shadow:0 0 16px color-mix(in srgb,var(--acc,#ff2a1f) 35%,transparent)}
.sa-btn.danger{color:#ff8b80;border-color:rgba(255,42,31,.45)}
.sa-btn.armed{background:rgba(255,42,31,.28);border-color:rgba(255,42,31,.75);color:#fff}
.sa-btn.sm{min-height:36px;padding:0 11px;font-size:12.5px;border-radius:18px}
.sa-btn:disabled{opacity:.45}
.sa-link{display:inline-flex;align-items:center;gap:4px;min-height:34px;padding:0;border:0;background:none;color:var(--acc,#ff2a1f);font:500 13px "Geist Variable",sans-serif;text-align:left;overflow-wrap:anywhere}
.sa-in,.sa-area,.sa-select{width:100%;box-sizing:border-box;padding:0 12px;border-radius:12px;border:1px solid var(--edge,rgba(255,255,255,.13));background:rgba(0,0,0,.28);color:var(--text,#fff3f0);font:400 14px "Geist Variable",sans-serif}
.sa-in,.sa-select{height:42px}
.sa-select{padding-right:8px}
.sa-area{min-height:76px;padding:10px 12px;resize:vertical;line-height:1.45}
.sa-chips{display:flex;gap:6px;flex-wrap:wrap}
.sa-chip{min-height:36px;padding:0 12px;border-radius:18px;border:1px solid var(--edge,rgba(255,255,255,.13));background:none;color:var(--muted,#cdaea9);font:500 13px "Geist Variable",sans-serif}
.sa-chip.on{background:var(--text,#fff3f0);color:#1a0505;border-color:transparent}
.sa-toggle{display:flex;align-items:flex-start;gap:10px;font-size:14px;line-height:1.35;cursor:pointer}
.sa-toggle input{flex:none;width:20px;height:20px;margin:1px 0 0;accent-color:var(--acc,#ff2a1f)}
.sa-toggle b{display:block;font-weight:500}
.sa-toggle small{display:block;margin-top:3px;font-size:12px;line-height:1.45;color:var(--muted,#cdaea9)}
.sa-pre{margin:0;max-height:260px;overflow:auto;padding:12px;border-radius:12px;background:rgba(0,0,0,.38);font:12.5px/1.5 "Cascadia Mono",Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.sa-out{margin:0;padding:12px;border-radius:12px;background:rgba(255,255,255,.06);font-size:14px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
.sa-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.sa-item{padding:12px;border-radius:14px;background:rgba(255,255,255,.045);border:1px solid var(--edge,rgba(255,255,255,.08));display:flex;flex-direction:column;gap:6px}
.sa-item-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.sa-item-head b{font-size:14px;overflow-wrap:anywhere}
.sa-item-head time{flex:none;font-size:11px;color:var(--muted,#cdaea9)}
.sa-item p{margin:0;font-size:13px;line-height:1.45;color:var(--muted,#cdaea9);white-space:pre-wrap;overflow-wrap:anywhere}
.sa-badge{flex:none;font-size:10.5px;padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.09);color:var(--muted,#cdaea9);text-transform:uppercase;letter-spacing:.05em;align-self:flex-start}
.sa-badge.on{background:rgba(75,224,138,.16);color:#4be08a}
.sa-badge.warn{background:rgba(255,170,0,.16);color:#ffc247}
.sa-badge.err{background:rgba(255,42,31,.18);color:#ff8b80}
.sa-dot{flex:none;width:9px;height:9px;border-radius:50%;background:#666;display:inline-block}
.sa-dot.on{background:#4be08a;box-shadow:0 0 8px rgba(75,224,138,.6)}
.sa-dot.pulse{background:var(--acc,#ff2a1f);box-shadow:0 0 10px var(--acc,#ff2a1f);animation:sa-pulse 1.1s ease-in-out infinite}
@keyframes sa-pulse{50%{opacity:.35;transform:scale(.8)}}
.sa-turn{display:flex;gap:8px;font-size:13.5px;line-height:1.45;overflow-wrap:anywhere}
.sa-turn b{flex:none;font:600 11px/1.7 "Cascadia Mono",monospace;letter-spacing:.06em;text-transform:uppercase;color:var(--acc,#ff2a1f);min-width:42px}
.sa-turn.jarvis b{color:#4be08a}
.sa-turn.system b,.sa-turn.system span{color:var(--muted,#cdaea9)}
.sa-log{display:flex;flex-direction:column;gap:8px;max-height:220px;overflow-y:auto;padding:10px;border-radius:14px;background:rgba(0,0,0,.24);border:1px solid var(--edge,rgba(255,255,255,.07))}
.sa-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.sa-step{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:14px;background:rgba(255,255,255,.045);border:1px solid var(--edge,rgba(255,255,255,.08))}
.sa-step.done{border-color:rgba(75,224,138,.3)}
.sa-step-text{flex:1;min-width:0}
.sa-step-text b{display:block;font-size:13.5px;font-weight:500}
.sa-step-text small{display:block;margin-top:2px;font-size:11.5px;line-height:1.4;color:var(--muted,#cdaea9)}
.sa-progress{display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--muted,#cdaea9)}
.sa-progress progress{width:100%;height:8px;border:0;border-radius:4px;overflow:hidden;background:rgba(255,255,255,.1);appearance:none}
.sa-progress progress::-webkit-progress-bar{background:rgba(255,255,255,.1)}
.sa-progress progress::-webkit-progress-value{background:linear-gradient(90deg,var(--acc,#ff2a1f),#ff9a5a)}
.sa-sources{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.sa-sources li{font-size:12.5px;line-height:1.45;color:var(--muted,#cdaea9);overflow-wrap:anywhere}
.sa-details{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--edge,rgba(255,255,255,.1));padding-top:8px}
.sa-details summary{min-height:40px;display:flex;align-items:center;cursor:pointer;font-size:13.5px;color:var(--text,#fff3f0)}
.sa-details summary::after{content:"+";margin-left:auto;font-size:18px;color:var(--muted,#cdaea9)}
.sa-details[open] summary::after{content:"–"}
.sa-kv{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:0;font-size:13px}
.sa-kv dt{color:var(--muted,#cdaea9)}
.sa-kv dd{margin:0;overflow-wrap:anywhere}
.sa-divider{height:1px;background:var(--edge,rgba(255,255,255,.1));margin:2px 0}

.sa-themes{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.sa-theme{display:flex;flex-direction:column;gap:8px;padding:11px;border-radius:16px;background:linear-gradient(160deg,color-mix(in srgb,var(--th) 13%,rgba(255,255,255,.03)),rgba(0,0,0,.18));border:1px solid color-mix(in srgb,var(--th) 30%,transparent)}
.sa-theme.on{border-color:var(--th);box-shadow:0 0 22px color-mix(in srgb,var(--th) 32%,transparent)}
.sa-theme-top{display:flex;align-items:center;gap:9px}
.sa-theme-top>div{min-width:0;flex:1;display:flex;flex-direction:column;gap:1px}
.sa-theme-top b{font-size:13.5px;font-weight:600;color:var(--th2)}
.sa-theme-top small{font-size:10.5px;line-height:1.3;color:var(--muted,#cdaea9)}
.sa-theme-swatch{flex:none;width:34px;height:34px;border-radius:50%;position:relative;background:radial-gradient(circle at 35% 35%,var(--th2),var(--th) 48%,rgba(0,0,0,.75) 78%);box-shadow:0 0 16px color-mix(in srgb,var(--th) 65%,transparent),inset 0 0 0 1.5px color-mix(in srgb,var(--th2) 60%,transparent)}
.sa-theme-swatch.fx-web::after{content:"";position:absolute;inset:-4px;border-radius:50%;background:repeating-conic-gradient(var(--th) 0 4deg,transparent 4deg 30deg);-webkit-mask:radial-gradient(circle,transparent 48%,#000 52%,#000 68%,transparent 72%);mask:radial-gradient(circle,transparent 48%,#000 52%,#000 68%,transparent 72%)}
.sa-theme-swatch.fx-lightning{box-shadow:0 0 18px var(--th),0 0 0 2px color-mix(in srgb,var(--th) 45%,transparent),inset 0 0 0 1.5px var(--th2)}
.sa-theme-swatch.fx-hex::after{content:"";position:absolute;inset:2px;border-radius:50%;background:repeating-conic-gradient(from 0deg,var(--th2) 0 8deg,transparent 8deg 60deg);-webkit-mask:radial-gradient(circle,transparent 36%,#000 40%,#000 62%,transparent 66%);mask:radial-gradient(circle,transparent 36%,#000 40%,#000 62%,transparent 66%)}
.sa-theme-line{margin:0;font-size:11px;line-height:1.4;color:var(--muted,#cdaea9);min-height:2.8em;overflow-wrap:anywhere}
.sa-theme .sa-row{gap:6px}
.sa-theme .sa-btn.sm{flex:1;justify-content:center;padding:0 8px;font-size:11px}
`;

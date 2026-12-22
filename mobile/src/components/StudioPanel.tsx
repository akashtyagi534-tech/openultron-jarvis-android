/**
 * The Automation & Integration sheet:
 *  1. permissions for notification access / accessibility / screen capture
 *  2. notification inbox from the NotificationListenerService
 *  3. see & read screen (accessibility text, or MediaProjection + ML Kit OCR
 *     + a vision model when you ask about what is visible)
 *  4. app bridge to AntiGem / Gemini / ChatGPT / WhatsApp / Instagram
 *  5. social studio: daily script -> pipeline hook -> approval -> publish
 *
 * Every action is user-pressed. Sending a message or posting needs a second
 * press ("Confirm"), and publishing re-checks the approval in lib/social.
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { PluginListenerHandle } from '@capacitor/core';
import { bi, useLang } from '../lib/i18n';
import { UltronAutomation, type AutomationStatus, type NotificationRow, type TargetApp } from '../plugins/automation';
import {
  askAboutImage,
  askApp,
  askCloud,
  automationStatus,
  captureScreen,
  openApp,
  readScreen,
  recentNotifications,
} from '../lib/orchestrator';
import { generateDailyScript, type GeneratedScript } from '../lib/social/script';
import {
  addDraft,
  approveDraft,
  listDrafts,
  queueDraft,
  readSocialAudit,
  rejectDraft,
  subscribeSocial,
} from '../lib/social/store';
import { publishDraft, uploadDraftVideo } from '../lib/social/publish';
import { forgetInstagramAuth, instagramAuth, saveInstagramAuth } from '../lib/social/instagram';
import { forgetYouTubeAuth, saveYouTubeAuth, youtubeAuth } from '../lib/social/youtube';
import { getPipeline, PIPELINE_URL_KEY } from '../lib/social/pipeline';
import type { Draft, Platform } from '../lib/social/types';

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const APP_LABEL: Record<string, string> = {
  'com.whatsapp': 'WhatsApp',
  'com.google.android.gm': 'Gmail',
  'com.instagram.android': 'Instagram',
  'com.android.systemui': 'System',
  android: 'System',
  'ai.antigem': 'AntiGem',
};

const appName = (pkg: string): string => APP_LABEL[pkg] ?? pkg.split('.').pop() ?? pkg;

const when = (ts: number): string =>
  new Date(ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const BRIDGE_APPS: TargetApp[] = ['antigem', 'gemini', 'chatgpt', 'whatsapp', 'instagram'];

const APP_TITLE: Record<TargetApp, string> = {
  antigem: 'AntiGem',
  gemini: 'Gemini',
  chatgpt: 'ChatGPT',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  youtube: 'YouTube',
  gmail: 'Gmail',
};

/** Press once to arm, again to confirm. Disarms itself after a few seconds. */
function ConfirmButton(p: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 7000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      className={p.className ?? 'st-btn'}
      disabled={p.disabled}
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

function Section(p: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="st-sec">
      <h3>{p.title}</h3>
      {p.hint && <p className="st-hint">{p.hint}</p>}
      {p.children}
    </section>
  );
}

export function StudioPanel() {
  useLang(); // language changes re-render the sheet
  return (
    <div className="st">
      <style>{CSS}</style>
      <Permissions />
      <NotificationInbox />
      <ScreenTools />
      <AppBridge />
      <SocialStudio />
    </div>
  );
}

// ------------------------------------------------------------------ permissions
function Permissions() {
  const [status, setStatus] = useState<AutomationStatus | null>(null);
  const refresh = () => void automationStatus().then(setStatus).catch(() => setStatus(null));
  useEffect(refresh, []);
  return (
    <Section
      title={bi('Android access', 'Android access', 'Android पहुँच')}
      hint={bi(
        'Each permission is optional and can be revoked in Android settings at any time.',
        'Har permission optional hai, Android settings se kabhi bhi band kar sakte ho.',
      )}
    >
      <ul className="st-perms">
        <li>
          <span className={status?.notifications ? 'st-dot on' : 'st-dot'} />
          <b>{bi('Notification access', 'Notification access')}</b>
          <button className="st-btn" onClick={() => void UltronAutomation.openSettings({ what: 'notifications' })}>
            {status?.notifications ? bi('Manage', 'Manage') : bi('Enable', 'On karo')}
          </button>
        </li>
        <li>
          <span className={status?.accessibility ? 'st-dot on' : 'st-dot'} />
          <b>{bi('Accessibility (screen control)', 'Accessibility (screen control)')}</b>
          <button className="st-btn" onClick={() => void UltronAutomation.openSettings({ what: 'accessibility' })}>
            {status?.accessibility ? bi('Manage', 'Manage') : bi('Enable', 'On karo')}
          </button>
        </li>
        <li>
          <span className="st-dot on" />
          <b>{bi('Screen capture', 'Screen capture')}</b>
          <span className="st-sub">{bi('asks Android each time', 'har baar Android poochta hai')}</span>
        </li>
      </ul>
      <button className="st-link" onClick={refresh}>
        {bi('Refresh status', 'Status refresh karo')}
      </button>
    </Section>
  );
}

// ----------------------------------------------------------------- notifications
function NotificationInbox() {
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState('');

  const load = async () => {
    try {
      setRows((await recentNotifications('', 100)).notifications);
      setError('');
    } catch (e) {
      setError(msg(e));
    }
  };

  useEffect(() => {
    void load();
    let handle: PluginListenerHandle | undefined;
    UltronAutomation.addListener('notification', () => void load())
      .then((h) => (handle = h))
      .catch(() => undefined);
    return () => {
      void handle?.remove();
    };
  }, []);

  const shown = rows.filter((r) =>
    !filter ? true : filter === 'system' ? /^(android|com\.android)/.test(r.pkg) : r.pkg === filter,
  );

  const ask = async (r: NotificationRow) => {
    setBusy(r.id);
    setAnswer('');
    try {
      setAnswer(
        await askCloud(
          `Notification from ${appName(r.pkg)}: "${r.title}: ${r.text}". What is it, and what (if anything) should I do? Reply in Hinglish, 2-3 lines.`,
          { system: 'You are Ultron, a helpful Android assistant. Be brief and practical.' },
        ),
      );
    } catch (e) {
      setAnswer(msg(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <Section
      title={bi('Notifications', 'Notifications', 'सूचनाएँ')}
      hint={bi(
        'Read from Android’s notification stream. Nothing is uploaded unless you ask about one.',
        'Android ke notification stream se padha jaata hai. Bina aapke poochhe kuch upload nahi hota.',
      )}
    >
      <div className="st-chips">
        {['', 'com.whatsapp', 'com.google.android.gm', 'com.instagram.android', 'system'].map((f) => (
          <button key={f} className={filter === f ? 'st-chip on' : 'st-chip'} onClick={() => setFilter(f)}>
            {f === '' ? bi('All', 'Sab') : f === 'system' ? bi('System', 'System') : appName(f)}
          </button>
        ))}
        <button className="st-chip" onClick={() => void UltronAutomation.clearNotifications().then(load)}>
          {bi('Clear', 'Clear')}
        </button>
      </div>
      {error && <p className="st-err">{error}</p>}
      {!shown.length && <p className="st-hint">{bi('Nothing yet. Notifications appear here once access is on.', 'Abhi kuch nahi. Access on hote hi yahan dikhengi.')}</p>}
      <ul className="st-notes">
        {shown.slice(0, 30).map((r) => (
          <li key={r.id}>
            <div className="st-note-head">
              <b>{appName(r.pkg)}</b>
              <time>{when(r.ts)}</time>
            </div>
            <p>
              <strong>{r.title}</strong> {r.text}
            </p>
            <button className="st-link" disabled={busy === r.id} onClick={() => void ask(r)}>
              {busy === r.id ? '…' : bi('Ask Ultron about this', 'Ultron se poochho')}
            </button>
          </li>
        ))}
      </ul>
      {answer && <p className="st-answer">{answer}</p>}
    </Section>
  );
}

// ------------------------------------------------------------------ screen tools
function ScreenTools() {
  const [text, setText] = useState('');
  const [image, setImage] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const read = async () => {
    setBusy('read');
    setError('');
    try {
      const r = await readScreen();
      setText(r.text);
      setImage('');
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy('');
    }
  };

  const capture = async () => {
    setBusy('capture');
    setError('');
    try {
      const r = await captureScreen();
      setText(r.text);
      setImage(r.image);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy('');
    }
  };

  const askAbout = async () => {
    if (!image) {
      setError(bi('Pehle screen capture karo.', 'Pehle screen capture karo.'));
      return;
    }
    setBusy('ask');
    setError('');
    setAnswer('');
    try {
      setAnswer(await askAboutImage(question || 'What is on this screen? Read it and explain briefly.', image));
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <Section
      title={bi('See & read screen', 'Screen dekho aur padho', 'स्क्रीन देखें और पढ़ें')}
      hint={bi(
        'Accessibility reads the text hierarchy. Screen capture uses Android’s consent dialog and on-device OCR; the picture goes to a vision model only if you ask about it.',
        'Accessibility text hierarchy padhta hai. Screen capture ke liye Android ki consent + on-device OCR; photo sirf tab vision model ko jaati hai jab aap poochho.',
      )}
    >
      <div className="st-row">
        <button className="st-btn" disabled={!!busy} onClick={() => void read()}>
          {busy === 'read' ? '…' : bi('Read screen', 'Screen padho')}
        </button>
        <button className="st-btn" disabled={!!busy} onClick={() => void capture()}>
          {busy === 'capture' ? '…' : bi('Capture + OCR', 'Capture + OCR')}
        </button>
        <button className="st-btn" disabled={!text} onClick={() => void navigator.clipboard.writeText(text)}>
          {bi('Copy', 'Copy')}
        </button>
      </div>
      {error && <p className="st-err">{error}</p>}
      {image && <img className="st-shot" src={image} alt={bi('Screenshot you just captured', 'Abhi liya screenshot')} />}
      {text && <pre className="st-pre">{text.slice(0, 6000)}</pre>}
      {image && (
        <>
          <div className="st-row">
            <input
              className="st-input"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={bi('Ask about this screen…', 'Is screen ke baare me poochho…')}
            />
            <button className="st-btn" disabled={busy === 'ask'} onClick={() => void askAbout()}>
              {busy === 'ask' ? '…' : bi('Ask', 'Poochho')}
            </button>
          </div>
          {answer && <p className="st-answer">{answer}</p>}
        </>
      )}
    </Section>
  );
}

// -------------------------------------------------------------------- app bridge
function AppBridge() {
  const [app, setApp] = useState<TargetApp>('antigem');
  const [prompt, setPrompt] = useState('');
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    setError('');
    setReply('');
    try {
      const r = await askApp(app, prompt);
      setReply(r.text || bi('(app se koi naya jawab nahi mila)', '(app se koi naya jawab nahi mila)'));
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title={bi('AI app bridge', 'AI app bridge', 'AI ऐप ब्रिज')}
      hint={bi(
        'Opens the app, types your prompt, presses send, then reads the answer from the screen (needs accessibility). Best effort: app layouts change.',
        'App kholta hai, aapka prompt type karta hai, send dabata hai, phir screen se jawab padhta hai (accessibility chahiye). Best effort: app layouts badalte rehte hain.',
      )}
    >
      <div className="st-chips">
        {BRIDGE_APPS.map((a) => (
          <button key={a} className={app === a ? 'st-chip on' : 'st-chip'} onClick={() => setApp(a)}>
            {APP_TITLE[a]}
          </button>
        ))}
      </div>
      <div className="st-row">
        <button className="st-btn" onClick={() => void openApp(app).catch((e) => setError(msg(e)))}>
          {bi('Just open', 'Sirf kholo')}
        </button>
      </div>
      <textarea
        className="st-area"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder={bi('What should I send to the app?', 'App ko kya bhejna hai?')}
        rows={3}
      />
      <ConfirmButton
        label={bi('Send & read answer', 'Bhejo aur jawab padho')}
        confirm={bi('Confirm: it will type and send', 'Confirm: type aur send hoga')}
        disabled={busy || !prompt.trim()}
        onConfirm={() => void run()}
      />
      {busy && <p className="st-hint">{bi('Working… keep the phone on that app.', 'Kaam chal raha hai… phone us app pe hi rehne do.')}</p>}
      {error && <p className="st-err">{error}</p>}
      {reply && <p className="st-answer">{reply}</p>}
    </Section>
  );
}

// ------------------------------------------------------------------ social studio
function SocialStudio() {
  const [topic, setTopic] = useState('');
  const [platforms, setPlatforms] = useState<Platform[]>(['youtube', 'instagram']);
  const [gen, setGen] = useState<GeneratedScript | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>(listDrafts());
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [pipelineUrl, setPipelineUrl] = useState(localStorage.getItem(PIPELINE_URL_KEY) ?? '');
  const [yt, setYt] = useState({ access: '', refresh: '', clientId: '', secret: '' });
  const [ytStatus, setYtStatus] = useState({ hasToken: false, hasRefresh: false, hasClient: false });
  const [ig, setIg] = useState({ token: '', user: '' });
  const [igStatus, setIgStatus] = useState({ hasToken: false, hasUser: false });

  useEffect(() => subscribeSocial(() => setDrafts(listDrafts())), []);
  useEffect(() => {
    void youtubeAuth().then(setYtStatus).catch(() => undefined);
    void instagramAuth().then(setIgStatus).catch(() => undefined);
  }, []);

  const togglePlatform = (p: Platform) =>
    setPlatforms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  const generate = async () => {
    setBusy('gen');
    setError('');
    setGen(null);
    try {
      setGen(await generateDailyScript(topic, platforms));
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy('');
    }
  };

  const saveDraft = () => {
    if (!gen) return;
    addDraft({ topic, platforms, title: gen.title, script: gen.script, description: gen.description, tags: gen.tags, caption: gen.caption, thumbnailIdea: gen.thumbnailIdea, videoUrl: '' });
    setGen(null);
    setNote(bi('Draft saved. Review it, then queue → approve.', 'Draft save ho gaya. Review karke queue → approve karo.'));
  };

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    setError('');
    setNote('');
    try {
      setNote(await fn());
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <Section
      title={bi('Social studio', 'Social studio', 'सोशल स्टूडियो')}
      hint={bi(
        'Script → pipeline → approval → post. Nothing is published without an explicit approval.',
        'Script → pipeline → approval → post. Bina explicit approval kuch publish nahi hota.',
      )}
    >
      <div className="st-chips">
        {(['youtube', 'instagram'] as Platform[]).map((p) => (
          <button key={p} className={platforms.includes(p) ? 'st-chip on' : 'st-chip'} onClick={() => togglePlatform(p)}>
            {p === 'youtube' ? 'YouTube' : 'Instagram'}
          </button>
        ))}
      </div>
      <div className="st-row">
        <input className="st-input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder={bi('Aaj ka topic…', 'Aaj ka topic…')} />
        <button className="st-btn" disabled={busy === 'gen'} onClick={() => void generate()}>
          {busy === 'gen' ? '…' : bi('Generate', 'Generate')}
        </button>
      </div>

      {gen && (
        <article className="st-draft">
          <b>{gen.title || bi('(untitled)', '(untitled)')}</b>
          <p className="st-hint">{gen.thumbnailIdea}</p>
          <pre className="st-pre">{gen.script}</pre>
          {gen.tags.length > 0 && <p className="st-hint">#{gen.tags.join(' #')}</p>}
          <div className="st-row">
            <button className="st-btn" onClick={saveDraft}>
              {bi('Save as draft', 'Draft banao')}
            </button>
            <button className="st-link" onClick={() => setGen(null)}>
              {bi('Discard', 'Hatao')}
            </button>
          </div>
        </article>
      )}

      <ul className="st-drafts">
        {drafts.map((d) => (
          <li key={d.id}>
            <div className="st-note-head">
              <b>{d.title || bi('(untitled)', '(untitled)')}</b>
              <span className={`st-badge st-${d.status}`}>{d.status}</span>
            </div>
            <p className="st-hint">{d.platforms.join(' · ')} · {when(d.createdAt)}</p>
            {d.result && <p className="st-hint">{d.result}</p>}
            {d.error && <p className="st-err">{d.error}</p>}
            <div className="st-row">
              {(d.status === 'draft' || d.status === 'rejected' || d.status === 'failed') && (
                <button className="st-btn" onClick={() => queueDraft(d.id)}>{bi('Queue', 'Queue')}</button>
              )}
              {d.status === 'queued' && (
                <>
                  <button className="st-btn primary" onClick={() => approveDraft(d.id)}>{bi('Approve', 'Approve')}</button>
                  <button className="st-btn" onClick={() => rejectDraft(d.id)}>{bi('Reject', 'Reject')}</button>
                </>
              )}
              {d.status === 'approved' && (
                <ConfirmButton
                  label={bi('Publish now', 'Ab publish karo')}
                  confirm={bi('Confirm publish', 'Confirm publish')}
                  disabled={!!busy}
                  onConfirm={() => void run(d.id, () => publishDraft(d.id, setNote))}
                />
              )}
              {d.status === 'approved' && (
                <label className="st-file">
                  {bi('Upload video (private)', 'Video upload (private)')}
                  <input
                    type="file"
                    accept="video/*"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void run(d.id, () => uploadDraftVideo(d.id, f));
                    }}
                  />
                </label>
              )}
            </div>
          </li>
        ))}
      </ul>

      {note && <p className="st-answer">{note}</p>}
      {error && <p className="st-err">{error}</p>}

      <details className="st-details">
        <summary>{bi('Connectors (YouTube / Instagram)', 'Connectors (YouTube / Instagram)')}</summary>
        <p className="st-hint">
          {bi(
            'Your own tokens. YouTube: an OAuth access token, or refresh token + client id. Instagram: a Graph API token and the IG user id.',
            'Aapke apne tokens. YouTube: OAuth access token, ya refresh token + client id. Instagram: Graph API token aur IG user id.',
          )}
        </p>
        <input className="st-input" type="password" value={yt.access} onChange={(e) => setYt({ ...yt, access: e.target.value })} placeholder="YouTube access token" />
        <input className="st-input" type="password" value={yt.refresh} onChange={(e) => setYt({ ...yt, refresh: e.target.value })} placeholder="YouTube refresh token" />
        <input className="st-input" value={yt.clientId} onChange={(e) => setYt({ ...yt, clientId: e.target.value })} placeholder="Google OAuth client id" />
        <input className="st-input" type="password" value={yt.secret} onChange={(e) => setYt({ ...yt, secret: e.target.value })} placeholder="Client secret (optional)" />
        <div className="st-row">
          <button
            className="st-btn"
            onClick={() => void saveYouTubeAuth({ accessToken: yt.access, refreshToken: yt.refresh, clientId: yt.clientId, clientSecret: yt.secret }).then(() => youtubeAuth().then(setYtStatus))}
          >
            {bi('Save YouTube', 'YouTube save karo')}
          </button>
          <button className="st-link" onClick={() => void forgetYouTubeAuth().then(() => setYtStatus({ hasToken: false, hasRefresh: false, hasClient: false }))}>
            {bi('Forget', 'Bhula do')}
          </button>
          <span className="st-sub">{ytStatus.hasToken || ytStatus.hasRefresh ? '✓ saved' : '— not set'}</span>
        </div>
        <input className="st-input" type="password" value={ig.token} onChange={(e) => setIg({ ...ig, token: e.target.value })} placeholder="Instagram access token" />
        <input className="st-input" value={ig.user} onChange={(e) => setIg({ ...ig, user: e.target.value })} placeholder="Instagram user id" />
        <div className="st-row">
          <button
            className="st-btn"
            onClick={() => void saveInstagramAuth({ accessToken: ig.token, userId: ig.user }).then(() => instagramAuth().then(setIgStatus))}
          >
            {bi('Save Instagram', 'Instagram save karo')}
          </button>
          <button className="st-link" onClick={() => void forgetInstagramAuth().then(() => setIgStatus({ hasToken: false, hasUser: false }))}>
            {bi('Forget', 'Bhula do')}
          </button>
          <span className="st-sub">{igStatus.hasToken && igStatus.hasUser ? '✓ saved' : '— not set'}</span>
        </div>
      </details>

      <details className="st-details">
        <summary>{bi('Video pipeline hook', 'Video pipeline hook')}</summary>
        <p className="st-hint">
          {bi(
            'A webhook that renders the video and returns {"videoUrl": "https://…"}. Empty = manual.',
            'Ek webhook jo video banata hai aur {"videoUrl": "https://…"} return karta hai. Khali = manual.',
          )}
        </p>
        <div className="st-row">
          <input className="st-input" value={pipelineUrl} onChange={(e) => setPipelineUrl(e.target.value)} placeholder="https://my-renderer/hook" />
          <button
            className="st-btn"
            onClick={() => {
              if (pipelineUrl.trim()) localStorage.setItem(PIPELINE_URL_KEY, pipelineUrl.trim());
              else localStorage.removeItem(PIPELINE_URL_KEY);
              setNote(bi(`Pipeline: ${getPipeline().name}`, `Pipeline: ${getPipeline().name}`));
            }}
          >
            {bi('Save', 'Save')}
          </button>
        </div>
      </details>

      <details className="st-details">
        <summary>{bi('Automation log', 'Automation log')}</summary>
        <ul className="st-log">
          {readSocialAudit().slice(0, 15).map((a, i) => (
            <li key={i}>
              <b>{a.action}</b> <time>{when(a.ts)}</time>
              <p>{a.detail}</p>
            </li>
          ))}
        </ul>
      </details>
    </Section>
  );
}

const CSS = `
.st{display:flex;flex-direction:column;gap:22px;color:var(--text,#fff3f0)}
.st-sec{display:flex;flex-direction:column;gap:10px}
.st-sec h3{margin:0;font:600 13px/1 "Cascadia Mono",Consolas,monospace;letter-spacing:.2em;text-transform:uppercase;color:var(--acc,#ff2a1f)}
.st-hint{margin:0;font-size:12.5px;line-height:1.45;color:var(--muted,#cdaea9)}
.st-sub{font-size:12px;color:var(--muted,#cdaea9)}
.st-err{margin:0;padding:10px 12px;border-radius:12px;background:rgba(255,42,31,.14);border:1px solid rgba(255,42,31,.45);font-size:13px;line-height:1.4}
.st-answer{margin:0;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.06);font-size:14px;line-height:1.45;white-space:pre-wrap}
.st-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.st-btn{min-height:42px;padding:0 14px;border-radius:21px;border:1px solid var(--edge,rgba(255,255,255,.13));background:rgba(255,255,255,.06);color:var(--text,#fff3f0);font:500 14px "Geist Variable",sans-serif}
.st-btn.primary{background:var(--acc,#ff2a1f);border-color:transparent;color:#fff}
.st-btn:disabled{opacity:.45}
.st-link{min-height:38px;padding:0;border:0;background:none;color:var(--acc,#ff2a1f);font:500 13px "Geist Variable",sans-serif;text-align:left}
.st-input{flex:1;min-width:130px;height:42px;padding:0 12px;border-radius:12px;border:1px solid var(--edge,rgba(255,255,255,.13));background:rgba(0,0,0,.25);color:var(--text,#fff3f0);font:400 14px "Geist Variable",sans-serif}
.st-area{width:100%;padding:10px 12px;border-radius:12px;border:1px solid var(--edge,rgba(255,255,255,.13));background:rgba(0,0,0,.25);color:var(--text,#fff3f0);font:400 14px "Geist Variable",sans-serif;resize:vertical}
.st-perms{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.st-perms li{display:flex;align-items:center;gap:10px;font-size:14px}
.st-perms b{flex:1;font-weight:500}
.st-dot{width:9px;height:9px;border-radius:50%;background:#666;flex:none}
.st-dot.on{background:#4be08a;box-shadow:0 0 8px rgba(75,224,138,.6)}
.st-chips{display:flex;gap:6px;flex-wrap:wrap}
.st-chip{min-height:36px;padding:0 12px;border-radius:18px;border:1px solid var(--edge,rgba(255,255,255,.13));background:none;color:var(--muted,#cdaea9);font:500 13px "Geist Variable",sans-serif}
.st-chip.on{background:var(--text,#fff3f0);color:#1a0505;border-color:transparent}
.st-notes,.st-drafts,.st-log{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.st-notes li,.st-drafts li{padding:12px;border-radius:14px;background:rgba(255,255,255,.045);border:1px solid var(--edge,rgba(255,255,255,.08))}
.st-note-head{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.st-note-head b{font-size:14px}
.st-note-head time{font-size:11px;color:var(--muted,#cdaea9)}
.st-notes p,.st-drafts p{margin:4px 0;font-size:13.5px;line-height:1.45;overflow-wrap:anywhere}
.st-pre{margin:0;max-height:220px;overflow:auto;padding:10px 12px;border-radius:12px;background:rgba(0,0,0,.35);font:12.5px/1.45 "Cascadia Mono",Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.st-shot{width:100%;max-height:260px;object-fit:contain;border-radius:12px;border:1px solid var(--edge,rgba(255,255,255,.13));background:#000}
.st-draft{display:flex;flex-direction:column;gap:6px;padding:12px;border-radius:14px;border:1px dashed var(--edge,rgba(255,255,255,.2))}
.st-badge{font-size:11px;padding:3px 8px;border-radius:999px;background:rgba(255,255,255,.08);text-transform:uppercase;letter-spacing:.04em}
.st-badge.st-approved,.st-badge.st-published{background:rgba(75,224,138,.16);color:#4be08a}
.st-badge.st-queued{background:rgba(255,170,0,.16);color:#ffc247}
.st-badge.st-rejected,.st-badge.st-failed{background:rgba(255,42,31,.16);color:#ff6a5f}
.st-file{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted,#cdaea9)}
.st-file input{font-size:12px;max-width:230px}
.st-details{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--edge,rgba(255,255,255,.1));padding-top:10px}
.st-details summary{min-height:42px;display:flex;align-items:center;cursor:pointer;font-size:14px}
.st-details summary::after{content:"+";margin-left:auto;font-size:18px;color:var(--muted,#cdaea9)}
.st-details[open] summary::after{content:"–"}
.st-log li{display:grid;grid-template-columns:1fr auto;gap:2px 8px;font-size:12.5px;padding:8px 10px;border-radius:10px;background:rgba(255,255,255,.04)}
.st-log li p{grid-column:1/-1;margin:0;color:var(--muted,#cdaea9);line-height:1.4}
.st-log li time{color:var(--muted,#cdaea9);font-size:11px}
`;

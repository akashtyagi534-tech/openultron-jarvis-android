import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  Loader2,
  Send,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { UltronAutomation } from '../plugins/automation';
import {
  GITHUB_SKILLS_CHANGED_EVENT,
  NATIVE_CODE_NOTICE,
  importGitHubSkill,
  listImportedSkills,
  loadAutoSendPref,
  removeImportedSkill,
  saveAutoSendPref,
  setImportedSkillEnabled,
  type ImportStage,
  type ImportedSkill,
} from '../lib/skills/githubImporter';
import { SA_CSS, Section, Toggle, copyText, msg, openLink } from './superagent/ui';

const STAGES: Array<{ id: 'fetching' | 'parsing' | 'saved'; label: string }> = [
  { id: 'fetching', label: 'Fetching' },
  { id: 'parsing', label: 'Parsing' },
  { id: 'saved', label: 'Saved' },
];

const stageIndex = (s: ImportStage): number => {
  if (s === 'fetching') return 0;
  if (s === 'parsing') return 1;
  if (s === 'saved') return 2;
  return -1;
};

const FALLBACK_MSG = 'Prompt ready & copied — Anti Gravity mein paste/send karein';

/**
 * GitHub Skill Importer:
 *  - Paste any public GitHub repo URL -> real Fetching / Parsing / Saved (or Error).
 *  - Markdown repos (README.md / SKILL.md, including skills/ folders) become local prompt skills.
 *  - Repos with native code (.py/.js/.ts/.kt/.java/...) are marked "Needs Anti Gravity Integration".
 *  - "Send to Anti Gravity" copies a ready integration prompt and launches the Anti Gravity app;
 *    with Accessibility Auto-Send ON (and the service enabled) the native AccessibilityService
 *    pastes the prompt and clicks Send once, reporting only what actually happened.
 */
export function GitHubSkillImporter() {
  const [url, setUrl] = useState('');
  const [stage, setStage] = useState<ImportStage>('idle');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportedSkill | null>(null);
  const [skills, setSkills] = useState<ImportedSkill[]>(() => listImportedSkills());

  const [isNative, setIsNative] = useState(false);
  const [accessibility, setAccessibility] = useState(false);
  const [autoSendPref, setAutoSendPref] = useState(() => loadAutoSendPref());
  const [autoSendMsg, setAutoSendMsg] = useState('');
  const [handoffBusyId, setHandoffBusyId] = useState<string | null>(null);
  const [handoffMsg, setHandoffMsg] = useState('');
  const handoffTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshList = useCallback(() => {
    setSkills(listImportedSkills());
  }, []);

  const refreshAccessibility = useCallback(async (): Promise<boolean> => {
    if (!Capacitor.isNativePlatform()) {
      setAccessibility(false);
      return false;
    }
    try {
      const s = await UltronAutomation.status();
      const on = !!s.accessibility;
      setAccessibility(on);
      return on;
    } catch {
      setAccessibility(false);
      return false;
    }
  }, []);

  useEffect(() => {
    setIsNative(Capacitor.isNativePlatform());
  }, []);

  useEffect(() => {
    refreshList();
    void refreshAccessibility();
    window.addEventListener(GITHUB_SKILLS_CHANGED_EVENT, refreshList);
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') void refreshAccessibility();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(GITHUB_SKILLS_CHANGED_EVENT, refreshList);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshAccessibility, refreshList]);

  // Native AccessibilityService reports the real outcome of the one-time Auto-Send.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;
    void UltronAutomation.addListener('antiGravityHandoff', (ev) => {
      if (handoffTimer.current) {
        clearTimeout(handoffTimer.current);
        handoffTimer.current = null;
      }
      setHandoffBusyId(null);
      const prefix = ev.ok ? '✓' : '⚠';
      setHandoffMsg(`${prefix} ${ev.message}`);
    })
      .then((h) => {
        if (cancelled) void h.remove();
        else handle = h;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (handle) void handle.remove();
    };
  }, []);

  useEffect(
    () => () => {
      if (handoffTimer.current) clearTimeout(handoffTimer.current);
    },
    [],
  );

  const runImport = async (e: FormEvent) => {
    e.preventDefault();
    const raw = url.trim();
    if (!raw) {
      setStage('error');
      setError('GitHub repo URL paste karein — format: https://github.com/owner/repo');
      setMessage('');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    setResult(null);
    setStage('fetching');
    try {
      const res = await importGitHubSkill(raw, {
        onStage: (s) => {
          if (s === 'fetching' || s === 'parsing' || s === 'saved') setStage(s);
        },
      });
      setResult(res.skill);
      setStage('saved');
      setMessage(res.message);
      setUrl('');
      refreshList();
    } catch (ex) {
      setStage('error');
      setError(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const toggleAutoSend = async (next: boolean) => {
    setAutoSendMsg('');
    if (!next) {
      saveAutoSendPref(false);
      setAutoSendPref(false);
      setAutoSendMsg('Accessibility Auto-Send OFF hai — prompt sirf copy + launch hoga.');
      return;
    }
    if (!Capacitor.isNativePlatform()) {
      saveAutoSendPref(false);
      setAutoSendPref(false);
      setAutoSendMsg('Accessibility Auto-Send sirf Android app me kaam karta hai.');
      return;
    }
    const on = await refreshAccessibility();
    saveAutoSendPref(true);
    setAutoSendPref(true);
    if (!on) {
      setAutoSendMsg(
        'Accessibility service OFF hai — Android Accessibility Settings khol di hain. "Ultron" ko ON karke wapas aao.',
      );
      try {
        await UltronAutomation.openSettings({ what: 'accessibility' });
      } catch (ex) {
        setAutoSendMsg(`Accessibility Settings khul nahi payi: ${msg(ex)}`);
      }
      return;
    }
    setAutoSendMsg('Accessibility Auto-Send ON hai — prompt paste + Send click ek baar try hoga.');
  };

  const sendToAntiGravity = async (skill: ImportedSkill) => {
    setHandoffMsg('');
    setHandoffBusyId(skill.id);
    const prompt = skill.antiGravityPrompt;
    const wantAuto = autoSendPref && accessibility;
    try {
      if (Capacitor.isNativePlatform()) {
        const res = await UltronAutomation.handoffToAntiGravity({ prompt, autoSend: wantAuto });
        setHandoffMsg(res.message);
        if (res.armed) {
          if (handoffTimer.current) clearTimeout(handoffTimer.current);
          handoffTimer.current = setTimeout(() => {
            setHandoffBusyId(null);
            setHandoffMsg((cur) => cur || FALLBACK_MSG);
          }, 12_000);
        } else {
          setHandoffBusyId(null);
        }
      } else {
        const copied = await copyText(prompt);
        setHandoffBusyId(null);
        setHandoffMsg(
          copied
            ? FALLBACK_MSG
            : 'Copy fail hua — prompt preview kholkar manually copy karein.',
        );
      }
    } catch (ex) {
      setHandoffBusyId(null);
      setHandoffMsg(`Handoff start nahi hua: ${msg(ex)} — ${FALLBACK_MSG}`);
    }
  };

  const copyPrompt = async (skill: ImportedSkill) => {
    const copied = await copyText(skill.antiGravityPrompt);
    setHandoffMsg(copied ? 'Prompt copied — Anti Gravity mein paste/send karein.' : 'Copy fail hua.');
  };

  const onToggleSkill = (id: string, enabled: boolean) => {
    setSkills(setImportedSkillEnabled(id, enabled));
  };

  const onDelete = (id: string) => {
    removeImportedSkill(id);
    refreshList();
    if (result?.id === id) setResult(null);
  };
  const activeAutoSend = autoSendPref && accessibility && isNative;
  const activeStage = stageIndex(stage);

  return (
    <Section
      title="GitHub Skill Importer"
      hint="Public GitHub repo ka URL paste karo — README.md / SKILL.md wale prompt skills local Skills storage me save honge; native code wale repos 'Needs Anti Gravity Integration' mark honge aur ready prompt Anti Gravity ko bheja ja sakta hai."
    >
      <style>{SA_CSS}</style>
      <div className="sa-card hot" style={{ gap: 12 }}>
        <form onSubmit={(e) => void runImport(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="sa-row" style={{ gap: 8 }}>
            <GitBranch size={16} aria-hidden />
            <b style={{ fontSize: 13.5 }}>Import skill from GitHub</b>
          </div>
          <div className="sa-row" style={{ gap: 8, flexWrap: 'nowrap' }}>
            <input
              className="sa-in"
              style={{ flex: 1, minWidth: 0 }}
              type="url"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Paste GitHub Repo URL..."
              aria-label="Paste GitHub Repo URL"
              disabled={busy}
            />
            <button type="submit" className="sa-btn primary sm" disabled={busy || !url.trim()}>
              {busy ? <Loader2 size={14} aria-hidden /> : <Download size={14} aria-hidden />}
              {busy ? 'Importing…' : 'Import Skill'}
            </button>
          </div>
          {(stage !== 'idle' || busy) && (
            <div className="sa-row" style={{ gap: 6 }} aria-live="polite">
              {STAGES.map((s, i) => {
                const state =
                  stage === 'error'
                    ? 'idle'
                    : activeStage === i
                      ? 'active'
                      : activeStage > i
                        ? 'done'
                        : 'idle';
                return (
                  <span
                    key={s.id}
                    className={
                      state === 'active'
                        ? 'sa-badge warn'
                        : state === 'done'
                          ? 'sa-badge on'
                          : 'sa-badge'
                    }
                    style={{ fontSize: 10.5 }}
                  >
                    {state === 'active' && <Loader2 size={10} aria-hidden />} {i + 1}. {s.label}
                  </span>
                );
              })}
              {stage === 'error' && (
                <span className="sa-badge err" style={{ fontSize: 10.5 }}>
                  Error
                </span>
              )}
            </div>
          )}
        </form>

        {message && (
          <p className="sa-ok" role="status">
            <CheckCircle2 size={13} aria-hidden style={{ verticalAlign: '-2px', marginRight: 4 }} />
            {message}
          </p>
        )}
        {error && (
          <p className="sa-err" role="alert">
            <AlertTriangle size={13} aria-hidden style={{ verticalAlign: '-2px', marginRight: 4 }} />
            {error}
          </p>
        )}
        {result?.needsAntiGravity && (
          <p className="sa-err" style={{ background: 'rgba(255,170,0,.12)', borderColor: 'rgba(255,170,0,.45)' }}>
            <AlertTriangle size={13} aria-hidden style={{ verticalAlign: '-2px', marginRight: 4 }} />
            {NATIVE_CODE_NOTICE}
          </p>
        )}
      </div>

      <div className="sa-card" style={{ marginTop: 10 }}>
        <Toggle
          checked={autoSendPref}
          onChange={(on) => void toggleAutoSend(on)}
          label="Enable Accessibility Auto-Send"
          hint={
            isNative
              ? `Accessibility service: ${accessibility ? 'ON' : 'OFF'} · Auto-Send effective: ${
                  activeAutoSend ? 'ON (1 paste + 1 Send click)' : 'OFF (copy + launch only)'
                }`
              : 'Android app me Accessibility service ON hone par prompt paste + Send click hoga.'
          }
        />
        {autoSendMsg && <p className="sa-hint">{autoSendMsg}</p>}
        <p className="sa-hint" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Smartphone size={12} aria-hidden /> Sirf user tap par chalta hai — koi background scraping ya auto-message nahi.
        </p>
        {handoffMsg && (
          <p className="sa-hint" role="status" style={{ color: 'var(--text, #fff3f0)' }}>
            {handoffMsg}
          </p>
        )}
      </div>

      <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="sa-row" style={{ justifyContent: 'space-between' }}>
          <b style={{ fontSize: 13 }}>Imported GitHub Skills ({skills.length})</b>
        </div>
        {!skills.length ? (
          <div className="sa-card">
            <p className="sa-hint">Abhi koi GitHub skill import nahi hua. Upar repo URL paste karke "Import Skill" dabao.</p>
          </div>
        ) : (
          skills.map((sk) => (
            <div key={sk.id} className="sa-card">
              <div className="sa-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <b style={{ fontSize: 13.5, wordBreak: 'break-word' }}>{sk.name}</b>
                  <div className="sa-hint" style={{ fontSize: 11, wordBreak: 'break-all' }}>
                    {sk.owner}/{sk.repo} · branch {sk.branch}
                  </div>
                </div>
                <span className={sk.needsAntiGravity ? 'sa-badge warn' : 'sa-badge on'}>{sk.statusLabel}</span>
              </div>

              {sk.description && <p className="sa-hint">{sk.description}</p>}
              {sk.needsAntiGravity && (
                <p className="sa-hint" style={{ color: '#ffc247' }}>
                  <AlertTriangle size={12} aria-hidden style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  {NATIVE_CODE_NOTICE}
                </p>
              )}

              {sk.triggers.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {sk.triggers.slice(0, 8).map((t, i) => (
                    <span key={i} className="sa-badge" style={{ fontSize: 10, textTransform: 'none' }}>
                      {t}
                    </span>
                  ))}
                </div>
              )}

              {sk.skillDocs.length > 0 && (
                <small style={{ opacity: 0.78, fontSize: 11, wordBreak: 'break-word' }}>
                  SKILL docs: {sk.skillDocs.map((d) => d.path).join(', ')}
                </small>
              )}
              {sk.codeFiles.length > 0 && (
                <small style={{ opacity: 0.78, fontSize: 11, wordBreak: 'break-word' }}>
                  Code files ({sk.codeFiles.length}): {sk.codeFiles.slice(0, 8).join(', ')}
                  {sk.codeFiles.length > 8 ? '…' : ''}
                </small>
              )}

              <Toggle
                checked={sk.enabled}
                onChange={(on) => onToggleSkill(sk.id, on)}
                label={sk.enabled ? 'Enabled in local Skills storage' : 'Disabled'}
                hint={sk.needsAntiGravity ? 'Reference note + integration prompt saved' : 'Prompt skill saved locally'}
              />

              <details>
                <summary style={{ cursor: 'pointer', fontSize: 12, opacity: 0.85 }}>
                  Anti Gravity prompt preview
                </summary>
                <pre
                  className="sa-out"
                  style={{ marginTop: 8, fontSize: 11.5, maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap' }}
                >
                  {sk.antiGravityPrompt}
                </pre>
              </details>

              <div className="sa-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="sa-btn primary sm"
                  disabled={handoffBusyId === sk.id}
                  onClick={() => void sendToAntiGravity(sk)}
                >
                  {handoffBusyId === sk.id ? <Loader2 size={12} aria-hidden /> : <Send size={12} aria-hidden />}
                  {handoffBusyId === sk.id ? 'Sending…' : 'Send to Anti Gravity'}
                </button>
                <button type="button" className="sa-btn sm" onClick={() => void copyPrompt(sk)}>
                  <Copy size={12} aria-hidden /> Copy Prompt
                </button>
                <button type="button" className="sa-btn sm" onClick={() => openLink(sk.repoUrl)}>
                  <ExternalLink size={12} aria-hidden /> Open Repo
                </button>
                <button type="button" className="sa-btn sm danger" onClick={() => onDelete(sk.id)}>
                  <Trash2 size={12} aria-hidden /> Delete
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </Section>
  );
}

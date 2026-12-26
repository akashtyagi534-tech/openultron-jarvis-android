import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlarmClock, Play, Plus, SlidersHorizontal, Sunrise, Trash2 } from 'lucide-react';
import {
  ROUTINES_CHANGED_EVENT,
  deleteRoutine,
  formatRoutineTime,
  inferRoutineSteps,
  listRoutines,
  parseRoutinePhrase,
  saveRoutine,
  toggleRoutine,
  type Routine,
} from '../lib/routines/scheduler';
import {
  SKILLS_CHANGED_EVENT,
  loadSkills,
  setSkillEnabled,
  type SkillDef,
} from '../lib/skills/registry';
import {
  EXTENDED_PREFS_EVENT,
  loadExtendedPrefs,
  saveExtendedPrefs,
  type ExtendedJarvisPrefs,
} from '../lib/jarvis-prefs';
import { buildMorningBriefing, hasBriefedToday } from '../lib/agent/morningBriefing';
import { speakAsAgent } from '../lib/elevenlabs';
import { loadJarvisSettings } from '../lib/jarvis-settings';
import { voiceLoop } from '../lib/voice/loop';
import { DailyContentPipelineCard } from './DailyContentPipelineCard';
import { GitHubSkillImporter } from './GitHubSkillImporter';
import { SA_CSS, Section, Toggle, msg } from './superagent/ui';

type SubTab = 'routines' | 'skills' | 'briefing';

/**
 * Unified Skills & Routines screen:
 *  - Routines: SQLite + AlarmManager daily/one-shot voice routines (incl. Daily Reel/Short poster)
 *  - Skills: Toggle all 10 Jarvis skills without editing code
 *  - Morning Briefing: Overnight alerts + saved tasks spoken aloud ("Good morning Boss...")
 */
export function RoutinesTab() {
  const [sub, setSub] = useState<SubTab>('routines');
  const [rows, setRows] = useState<Routine[]>([]);
  const [skills, setSkills] = useState<SkillDef[]>(loadSkills);
  const [ext, setExt] = useState<ExtendedJarvisPrefs>(loadExtendedPrefs);
  const [phrase, setPhrase] = useState('');
  const [hour, setHour] = useState(8);
  const [minute, setMinute] = useState(0);
  const [recurrence, setRecurrence] = useState<'daily' | 'once'>('daily');
  const [briefPreview, setBriefPreview] = useState('');
  const [briefBusy, setBriefBusy] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await listRoutines());
      setSkills(loadSkills());
      setExt(loadExtendedPrefs());
    } catch (e) {
      setErr(msg(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const onSync = () => void load();
    window.addEventListener(ROUTINES_CHANGED_EVENT, onSync);
    window.addEventListener(SKILLS_CHANGED_EVENT, onSync);
    window.addEventListener(EXTENDED_PREFS_EVENT, onSync);
    return () => {
      window.removeEventListener(ROUTINES_CHANGED_EVENT, onSync);
      window.removeEventListener(SKILLS_CHANGED_EVENT, onSync);
      window.removeEventListener(EXTENDED_PREFS_EVENT, onSync);
    };
  }, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const raw = phrase.trim();
    if (!raw) return;
    setErr('');
    setNote('');
    setBusy(true);
    try {
      const parsed = parseRoutinePhrase(raw);
      if (parsed) {
        const saved = await saveRoutine(parsed);
        setNote(`Scheduled ${saved.recurrence === 'daily' ? 'daily' : 'once'} at ${formatRoutineTime(saved.hour, saved.minute)}.`);
      } else {
        const steps = inferRoutineSteps(raw);
        const saved = await saveRoutine({
          label: `${recurrence === 'daily' ? 'Daily' : 'Once'} ${formatRoutineTime(hour, minute)} — ${raw.slice(0, 42)}`,
          command: raw,
          hour,
          minute,
          recurrence,
          enabled: true,
          steps,
        });
        setNote(`Scheduled at ${formatRoutineTime(saved.hour, saved.minute)} (${saved.steps.length} agent steps).`);
      }
      setPhrase('');
      await load();
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const runNow = async (r: Routine) => {
    setNote(`Running: ${r.label}…`);
    await voiceLoop.runText(r.command);
  };

  const runBriefingNow = async () => {
    setBriefBusy(true);
    setErr('');
    try {
      const res = await buildMorningBriefing({ markDone: false });
      setBriefPreview(res.text);
      await speakAsAgent(res.text, 'jarvis', loadJarvisSettings().ttsLang).catch(() => undefined);
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBriefBusy(false);
    }
  };

  const scheduleMorningAlarm = async (h: number, m: number, enabled: boolean) => {
    const next = saveExtendedPrefs({ morningEnabled: enabled, morningHour: h, morningMinute: m });
    setExt(next);
    try {
      await saveRoutine({
        id: 'morning-briefing-default',
        label: `Morning Briefing (${formatRoutineTime(h, m)})`,
        command: 'morning briefing',
        hour: h,
        minute: m,
        recurrence: 'daily',
        enabled,
        steps: [{ agent: 'jarvis', action: 'Read overnight notifications & daily reminders aloud' }],
      });
      setNote(enabled ? `Morning Briefing scheduled at ${formatRoutineTime(h, m)} daily.` : 'Morning Briefing paused.');
    } catch {
      /* browser mode */
    }
  };

  return (
    <div className="sa">
      <style>{SA_CSS}</style>

      <div className="sa-chips" style={{ marginBottom: 10 }}>
        <button type="button" className={sub === 'routines' ? 'sa-chip on' : 'sa-chip'} onClick={() => setSub('routines')}>
          <AlarmClock size={13} aria-hidden /> Routines ({rows.length})
        </button>
        <button type="button" className={sub === 'skills' ? 'sa-chip on' : 'sa-chip'} onClick={() => setSub('skills')}>
          <SlidersHorizontal size={13} aria-hidden /> Skills ({skills.filter((s) => s.enabled).length}/{skills.length})
        </button>
        <button type="button" className={sub === 'briefing' ? 'sa-chip on' : 'sa-chip'} onClick={() => setSub('briefing')}>
          <Sunrise size={13} aria-hidden /> Morning Briefing
        </button>
      </div>

      {note && <p className="sa-ok">{note}</p>}
      {err && <p className="sa-err">{err}</p>}

      {sub === 'skills' && <GitHubSkillImporter />}

      {sub === 'skills' && (
        <Section
          title="Jarvis Skills Registry"
          hint="Har capability ko 1-tap se ON/OFF karo — bina koi code badle."
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {skills.map((sk) => (
              <div key={sk.id} className="sa-card">
                <Toggle
                  checked={sk.enabled}
                  onChange={(on) => setSkills(setSkillEnabled(sk.id, on))}
                  label={sk.name}
                  hint={sk.descriptionHi}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  <span className="sa-badge on" style={{ fontSize: 9.5 }}>{sk.category.toUpperCase()}</span>
                  {sk.examples.map((ex, i) => (
                    <small key={i} style={{ opacity: 0.72, fontSize: 10.5 }}>“{ex}”</small>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {sub === 'briefing' && (
        <Section
          title="Proactive Morning Briefing"
          hint="Subah pehli unlock ya scheduled time par overnight messages (WhatsApp, Instagram, Gmail) aur saved reminders bolke sunata hai."
        >
          <div className="sa-card hot">
            <Toggle
              checked={ext.morningEnabled}
              onChange={(on) => void scheduleMorningAlarm(ext.morningHour, ext.morningMinute, on)}
              label="Enable Morning Briefing"
              hint={`Status today: ${hasBriefedToday() ? 'Already briefed today' : 'Pending'}`}
            />
            <Toggle
              checked={ext.morningOnUnlock}
              onChange={(on) => setExt(saveExtendedPrefs({ morningOnUnlock: on }))}
              label="Auto-run on first phone unlock (5 AM – 12 PM)"
              hint="Pehli unlock par sirf din me ek baar greeting bolta hai."
            />
            <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
              Scheduled time
              <input
                type="time"
                className="sa-in"
                value={`${String(ext.morningHour).padStart(2, '0')}:${String(ext.morningMinute).padStart(2, '0')}`}
                onChange={(e) => {
                  const [hh, mm] = e.target.value.split(':').map(Number);
                  if (Number.isFinite(hh) && Number.isFinite(mm)) {
                    void scheduleMorningAlarm(hh, mm, ext.morningEnabled);
                  }
                }}
              />
            </label>
            <div className="sa-row">
              <button type="button" className="sa-btn primary sm" disabled={briefBusy} onClick={() => void runBriefingNow()}>
                <Sunrise size={14} aria-hidden /> {briefBusy ? 'Reading alerts…' : 'Run Briefing Now'}
              </button>
            </div>
            {briefPreview && (
              <pre className="sa-out" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 12.5 }}>
                {briefPreview}
              </pre>
            )}
          </div>
        </Section>
      )}

      {sub === 'routines' && (
        <>
          <DailyContentPipelineCard />

          <Section
            title="Daily Voice Routines & Auto-Reels"
            hint='Bolkar ya likhkar set karo — e.g. "Jarvis suno, roz 8:00 baje Instagram mein ek Reel bana kar daal dena AI tech pe".'
          >
            <form className="sa-card hot" onSubmit={(e) => void add(e)}>
              <textarea
                className="sa-in"
                rows={2}
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                placeholder="Roz 8:00 baje Instagram mein ek Reel bana kar daal dena AI tech pe"
              />
              <div className="sa-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
                  Time
                  <input
                    type="time"
                    className="sa-in"
                    value={`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`}
                    onChange={(e) => {
                      const [hh, mm] = e.target.value.split(':').map(Number);
                      if (Number.isFinite(hh)) setHour(hh);
                      if (Number.isFinite(mm)) setMinute(mm);
                    }}
                  />
                </label>
                <select
                  className="sa-in"
                  value={recurrence}
                  onChange={(e) => setRecurrence(e.target.value === 'once' ? 'once' : 'daily')}
                >
                  <option value="daily">Daily (Roz)</option>
                  <option value="once">Once (Ek baar)</option>
                </select>
                <button type="submit" className="sa-btn primary sm" disabled={busy || !phrase.trim()}>
                  <Plus size={14} aria-hidden /> Save Routine
                </button>
              </div>
            </form>
          </Section>

          <Section title={`Saved Routines (${rows.length})`} hint="AlarmManager scheduled time par Jarvis ko jaga kar multi-agent workflow run karega.">
            {!rows.length ? (
              <div className="sa-card">
                <p className="sa-hint">Abhi koi routine saved nahi hai. Upar type karo ya bolo "Roz 8:00 baje…".</p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {rows.map((r) => (
                  <div key={r.id} className="sa-card">
                    <div className="sa-row" style={{ justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                        <AlarmClock size={16} aria-hidden />
                        <div style={{ minWidth: 0 }}>
                          <b style={{ display: 'block', fontSize: 13.5 }}>
                            {formatRoutineTime(r.hour, r.minute)} · {r.recurrence === 'daily' ? 'DAILY' : 'ONCE'}
                          </b>
                          <small style={{ opacity: 0.78, fontSize: 11.5, display: 'block', wordBreak: 'break-word' }}>
                            {r.command}
                          </small>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        aria-label={`Toggle routine ${r.label}`}
                        onChange={(e) => void toggleRoutine(r.id, e.target.checked).then(load).catch((ex) => setErr(msg(ex)))}
                      />
                    </div>
                    {(r.steps ?? []).length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {(r.steps ?? []).map((s, idx) => (
                          <span key={idx} className="sa-badge on" style={{ fontSize: 10 }}>
                            {(s?.agent ?? 'agent').toUpperCase()} → {(typeof s?.action === 'string' ? s.action : '').slice(0, 26)}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="sa-row">
                      <button type="button" className="sa-btn sm primary" onClick={() => void runNow(r)}>
                        <Play size={12} aria-hidden /> Run Now
                      </button>
                      <button type="button" className="sa-btn sm danger" onClick={() => void deleteRoutine(r.id).then(load).catch((ex) => setErr(msg(ex)))}>
                        <Trash2 size={12} aria-hidden /> Delete
                      </button>
                      {r.lastRun > 0 && (
                        <small style={{ opacity: 0.65, fontSize: 10.5 }}>
                          Last: {new Date(r.lastRun).toLocaleString()}
                        </small>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

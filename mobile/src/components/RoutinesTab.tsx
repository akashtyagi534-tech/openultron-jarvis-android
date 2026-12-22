import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlarmClock, Play, Plus, Trash2 } from 'lucide-react';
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
import { voiceLoop } from '../lib/voice/loop';
import { SA_CSS, Section, msg } from './superagent/ui';

/**
 * Daily Scheduled Voice Routines tab backed by Android SQLite + AlarmManager
 * (`JarvisRoutines`). Users can add via natural Hinglish phrase or manual time,
 * toggle ON/OFF, trigger immediately, or delete.
 */
export function RoutinesTab() {
  const [rows, setRows] = useState<Routine[]>([]);
  const [phrase, setPhrase] = useState('');
  const [hour, setHour] = useState(8);
  const [minute, setMinute] = useState(0);
  const [recurrence, setRecurrence] = useState<'daily' | 'once'>('daily');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await listRoutines());
    } catch (e) {
      setErr(msg(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const onSync = () => void load();
    window.addEventListener(ROUTINES_CHANGED_EVENT, onSync);
    return () => window.removeEventListener(ROUTINES_CHANGED_EVENT, onSync);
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

  const flip = async (r: Routine, enabled: boolean) => {
    try {
      await toggleRoutine(r.id, enabled);
      await load();
    } catch (ex) {
      setErr(msg(ex));
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteRoutine(id);
      await load();
    } catch (ex) {
      setErr(msg(ex));
    }
  };

  return (
    <div className="sa">
      <style>{SA_CSS}</style>

      <Section
        title="Daily Voice Routines"
        hint='Bolkar ya likhkar set karo — e.g. "Jarvis suno, roz 8:00 baje Google Gemini khol kar ek achi si video banwana aur Instagram Akash Tyagi par send kar dena".'
      >
        <form className="sa-card hot" onSubmit={(e) => void add(e)}>
          <textarea
            className="sa-in"
            rows={2}
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            placeholder="Roz 8:00 baje Gemini khol kar video banwana aur Instagram Akash Tyagi par send kar dena"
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
          {note && <p className="sa-ok">{note}</p>}
          {err && <p className="sa-err">{err}</p>}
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
                    onChange={(e) => void flip(r, e.target.checked)}
                  />
                </div>
                {r.steps.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {r.steps.map((s, idx) => (
                      <span key={idx} className="sa-badge on" style={{ fontSize: 10 }}>
                        {s.agent.toUpperCase()} → {s.action.slice(0, 26)}
                      </span>
                    ))}
                  </div>
                )}
                <div className="sa-row">
                  <button type="button" className="sa-btn sm primary" onClick={() => void runNow(r)}>
                    <Play size={12} aria-hidden /> Run Now
                  </button>
                  <button type="button" className="sa-btn sm danger" onClick={() => void remove(r.id)}>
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
    </div>
  );
}

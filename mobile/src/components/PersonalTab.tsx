/**
 * JARVIS ULTRA Phase 4 — Life, Calendar & Smart Rules Tab (`Smart Rules` | `Life Suite` | `Social Ops`).
 * All controls wired directly to native CalendarPlugin, MediaRecorder, rulesEngine,
 * assistantStore, and Keystore-backed Telegram / Facebook Page adapters.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, Mic, Play, Send, Square, Zap } from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import { Calendar, type CalendarEventRow, type CalendarPermStatus } from '../plugins/calendar';
import { DeviceControl } from '../plugins/device-control';
import { UltronAutomation } from '../plugins/automation';
import {
  RULES_EVENT,
  RULE_TEMPLATES,
  evaluateRulesNow,
  loadRuleLogs,
  loadSmartRules,
  saveSmartRules,
  type AutomationRule,
  type RuleActionKind,
  type RuleLogEntry,
  type TriggerKind,
} from '../lib/automation/rulesEngine';
import {
  addBirthday,
  addExpense,
  addHabit,
  addTodo,
  computeHabitStreak,
  deleteBirthday,
  deleteExpense,
  deleteHabit,
  deleteTodo,
  deleteVoiceNote,
  loadBirthdays,
  loadExpenses,
  loadHabits,
  loadTodos,
  loadVoiceNotes,
  monthlyExpenseTotal,
  saveVoiceNote,
  todayIsoDate,
  toggleHabitToday,
  toggleTodo,
  upcomingBirthdays,
  type BirthdayItem,
  type ExpenseItem,
  type HabitItem,
  type TodoItem,
  type VoiceNoteItem,
} from '../lib/personal/assistantStore';
import {
  FB_PAGE_ID_KEY,
  FB_PAGE_TOKEN_KEY,
  TELEGRAM_CHAT_KEY,
  TELEGRAM_TOKEN_KEY,
  addCalendarPost,
  loadContentCalendar,
  publishFacebookPagePost,
  saveContentCalendar,
  sendTelegramMessage,
  type ContentCalEntry,
  type SocialPlatform,
} from '../lib/social/adapters';
import { SecureKeys } from '../lib/secure-keys';
import { InstagramGrowthStudioCard } from './InstagramGrowthStudioCard';
import { ConfirmButton, Section, msg } from './superagent/ui';

type SubTab = 'rules' | 'life' | 'social';

export function PersonalTab() {
  useLang();
  const [sub, setSub] = useState<SubTab>(() => {
    const s = localStorage.getItem('ultron.personal.sub');
    return s === 'life' || s === 'social' ? s : 'rules';
  });
  const pick = (s: SubTab) => {
    setSub(s);
    try {
      localStorage.setItem('ultron.personal.sub', s);
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="sa">
      <div className="sa-chips" role="tablist" aria-label={bi('Life and Smart Rules', 'Life & Smart Rules')}>
        <button type="button" className={sub === 'rules' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('rules')}>
          <Zap size={13} aria-hidden /> Smart Rules
        </button>
        <button type="button" className={sub === 'life' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('life')}>
          <CalendarDays size={13} aria-hidden /> Life Suite
        </button>
        <button type="button" className={sub === 'social' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('social')}>
          <Send size={13} aria-hidden /> Social Ops
        </button>
      </div>
      {sub === 'rules' && <SmartRulesView />}
      {sub === 'life' && <LifeSuiteView />}
      {sub === 'social' && <SocialOpsView />}
    </div>
  );
}

// ================================================================ 1. Smart Rules (IF/ELSE)
function SmartRulesView() {
  const [rules, setRules] = useState<AutomationRule[]>(loadSmartRules);
  const [logs, setLogs] = useState<RuleLogEntry[]>(loadRuleLogs);
  const [name, setName] = useState('');
  const [trigKind, setTrigKind] = useState<TriggerKind>('battery_below');
  const [trigVal, setTrigVal] = useState('25');
  const [action, setAction] = useState<RuleActionKind>('notify_log');
  const [actionText, setActionText] = useState('');
  const [elseAction, setElseAction] = useState<RuleActionKind | ''>('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    const sync = () => {
      setRules(loadSmartRules());
      setLogs(loadRuleLogs());
    };
    window.addEventListener(RULES_EVENT, sync);
    return () => window.removeEventListener(RULES_EVENT, sync);
  }, []);

  const addRule = () => {
    if (!name.trim()) return;
    const rule: AutomationRule = {
      id: `rl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim(),
      enabled: true,
      trigger: { kind: trigKind, value: trigVal.trim() },
      action,
      actionText: actionText.trim() || name.trim(),
      ...(elseAction ? { elseAction, elseText: `${name.trim()} (ELSE)` } : {}),
      cooldownMin: 15,
      lastRunAt: 0,
    };
    saveSmartRules([rule, ...rules]);
    setName('');
    setActionText('');
    setNote(`Added rule: ${rule.name}`);
  };

  const addTemplate = (tpl: Omit<AutomationRule, 'id' | 'lastRunAt'>) => {
    const rule: AutomationRule = { ...tpl, enabled: true, id: `rl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, lastRunAt: 0 };
    saveSmartRules([rule, ...rules]);
    setNote(`Template enabled: ${rule.name}`);
  };

  const runEval = async () => {
    setErr('');
    try {
      const [tel, notifs] = await Promise.all([
        DeviceControl.getTelemetry().catch(() => null),
        UltronAutomation.notifications({ limit: 15 }).catch(() => ({ notifications: [] })),
      ]);
      const notifText = (notifs.notifications ?? []).map((n) => `${n.title} ${n.text}`).join(' ');
      const ran = await evaluateRulesNow({
        batteryPct: tel?.battery.pct ?? null,
        charging: tel?.battery.charging ?? false,
        networkType: tel?.network.type ?? 'none',
        notificationText: notifText,
        hour: new Date().getHours(),
      });
      setNote(ran.length ? `Evaluated: ${ran.length} rule(s) triggered.` : 'Evaluated — no rules matched (or on cooldown).');
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title={bi('IF / ELSE Smart Automation Rules', 'IF / ELSE Smart Automation Rules')}
      hint={bi('Event triggers (Battery, Charging, Wi-Fi/Cellular, Notification keyword, Hour window) with cooldowns & history. Battery-safe on-demand evaluator.', 'Event-based IF/ELSE rules (Battery, Wi-Fi, Notification, Time) + execution history log.')}
    >
      <div className="sa-card">
        <div className="sa-chips">
          {RULE_TEMPLATES.map((t) => (
            <button key={t.name} type="button" className="sa-chip" onClick={() => addTemplate(t)}>+ {t.name}</button>
          ))}
        </div>
        <input className="sa-in" placeholder="Custom rule name…" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="sa-grid2">
          <select className="sa-select" value={trigKind} onChange={(e) => setTrigKind(e.target.value as TriggerKind)}>
            <option value="battery_below">IF Battery &lt; %</option>
            <option value="battery_charging">IF Charging (true/false)</option>
            <option value="network_type">IF Network (wifi/cellular/none)</option>
            <option value="notif_keyword">IF Notif contains</option>
            <option value="hour_window">IF Hour window (e.g. 22-6)</option>
          </select>
          <input className="sa-in" placeholder="Trigger value" value={trigVal} onChange={(e) => setTrigVal(e.target.value)} />
          <select className="sa-select" value={action} onChange={(e) => setAction(e.target.value as RuleActionKind)}>
            <option value="notify_log">THEN Log alert</option>
            <option value="speak_tts">THEN Speak TTS</option>
            <option value="dnd_on">THEN DND ON</option>
            <option value="dnd_off">THEN DND OFF</option>
            <option value="torch_on">THEN Torch ON</option>
            <option value="torch_off">THEN Torch OFF</option>
            <option value="enqueue_task">THEN Queue Task</option>
          </select>
          <select className="sa-select" value={elseAction} onChange={(e) => setElseAction(e.target.value as RuleActionKind | '')}>
            <option value="">No ELSE branch</option>
            <option value="dnd_off">ELSE DND OFF</option>
            <option value="torch_off">ELSE Torch OFF</option>
            <option value="notify_log">ELSE Log only</option>
          </select>
        </div>
        <input className="sa-in" placeholder="Spoken text / Task / Log note…" value={actionText} onChange={(e) => setActionText(e.target.value)} />
        <div className="sa-row">
          <button type="button" className="sa-btn primary" disabled={!name.trim()} onClick={addRule}>Save Rule</button>
          <button type="button" className="sa-btn" onClick={() => void runEval()}><Play size={13} aria-hidden /> Evaluate Now</button>
        </div>
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
        {rules.map((r) => (
          <div key={r.id} className="sa-card" style={{ padding: 8 }}>
            <div className="sa-item-head">
              <b style={{ fontSize: 12 }}>{r.name}</b>
              <div className="sa-row">
                <button
                  type="button"
                  className={`sa-btn sm ${r.enabled ? 'primary' : ''}`}
                  onClick={() => saveSmartRules(rules.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)))}
                >
                  {r.enabled ? 'ON' : 'PAUSED'}
                </button>
                <button type="button" className="sa-btn sm danger" onClick={() => saveSmartRules(rules.filter((x) => x.id !== r.id))}>Del</button>
              </div>
            </div>
            <small className="sa-hint">IF {r.trigger.kind} = {r.trigger.value} → {r.action}{r.elseAction ? ` ELSE ${r.elseAction}` : ''}</small>
          </div>
        ))}
        {logs.length > 0 && (
          <div className="sa-card" style={{ padding: 8 }}>
            <small><b>Recent History ({logs.length})</b></small>
            {logs.slice(0, 8).map((l, i) => (
              <div key={i} style={{ fontSize: 11 }}>{new Date(l.ts).toLocaleTimeString()} · [{l.branch}] <b>{l.ruleName}</b> → {l.detail}</div>
            ))}
          </div>
        )}
      </div>
    </Section>
  );
}

// ================================================================ 2. Personal Assistant Suite
function LifeSuiteView() {
  const [calPerms, setCalPerms] = useState<CalendarPermStatus | null>(null);
  const [events, setEvents] = useState<CalendarEventRow[]>([]);
  const [evTitle, setEvTitle] = useState('');
  const [evWhen, setEvWhen] = useState('');

  const [todos, setTodos] = useState<TodoItem[]>(loadTodos);
  const [todoText, setTodoText] = useState('');
  const [todoCat, setTodoCat] = useState<'todo' | 'shopping'>('todo');

  const [bdays, setBdays] = useState<BirthdayItem[]>(loadBirthdays);
  const [bdName, setBdName] = useState('');
  const [bdMonth, setBdMonth] = useState('1');
  const [bdDay, setBdDay] = useState('1');

  const [expenses, setExpenses] = useState<ExpenseItem[]>(loadExpenses);
  const [exAmt, setExAmt] = useState('');
  const [exCat, setExCat] = useState('Food');

  const [habits, setHabits] = useState<HabitItem[]>(loadHabits);
  const [hbTitle, setHbTitle] = useState('');

  const [voiceNotes, setVoiceNotes] = useState<VoiceNoteItem[]>(loadVoiceNotes);
  const [recording, setRecording] = useState(false);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recStartRef = useRef<number>(0);

  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const refreshCal = useCallback(async () => {
    try {
      const p = await Calendar.permissionStatus();
      setCalPerms(p);
      if (p.read) {
        const r = await Calendar.listEvents({ daysAhead: 14, limit: 15 });
        setEvents(r.events);
      }
    } catch {
      /* web fallback */
    }
  }, []);

  useEffect(() => {
    void refreshCal();
  }, [refreshCal]);

  const addCalEvent = async () => {
    if (!evTitle.trim()) return;
    setErr('');
    try {
      const startMs = evWhen ? new Date(evWhen).getTime() : Date.now() + 3_600_000;
      const r = await Calendar.createEvent({ title: evTitle.trim(), startMs: Number.isFinite(startMs) ? startMs : Date.now() + 3_600_000 });
      setEvTitle('');
      setNote(r.mode === 'inserted' ? 'Event saved to Calendar.' : 'Calendar app opened with pre-filled event.');
      void refreshCal();
    } catch (e) {
      setErr(msg(e));
    }
  };

  const toggleVoiceRec = async () => {
    setErr('');
    if (recording) {
      recRef.current?.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      chunksRef.current = [];
      recStartRef.current = Date.now();
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: mr.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (dataUrl && dataUrl.length < 400_000) {
            saveVoiceNote({
              label: `Voice Note ${new Date().toLocaleTimeString()}`,
              durationSec: Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000)),
              mime: blob.type,
              dataUrl,
              transcript: '',
            });
            setVoiceNotes(loadVoiceNotes());
            setNote('Voice note saved locally.');
          } else {
            setErr('Recording too large for local note storage — keep clips short (< ~25s).');
          }
        };
        reader.readAsDataURL(blob);
      };
      mr.start();
      recRef.current = mr;
      setRecording(true);
    } catch (e) {
      setErr(`Mic record failed: ${msg(e)}`);
    }
  };

  const expSummary = monthlyExpenseTotal(expenses);
  const soonBdays = upcomingBirthdays(bdays, 30);
  const today = todayIsoDate();

  return (
    <Section title={bi('Personal Assistant Suite', 'Personal Assistant Suite')}>
      <div className="sa-card">
        <small><b>Calendar</b></small>
        <div className="sa-row">
          <button type="button" className="sa-btn sm" onClick={() => void Calendar.requestAccess().then(setCalPerms).then(refreshCal).catch((e) => setErr(msg(e)))}>
            {calPerms?.read ? 'Calendar Allowed' : 'Allow Calendar'}
          </button>
          <button type="button" className="sa-btn sm" onClick={() => void refreshCal()}>Refresh</button>
        </div>
        <div className="sa-grid2">
          <input className="sa-in" placeholder="Event title…" value={evTitle} onChange={(e) => setEvTitle(e.target.value)} />
          <input className="sa-in" type="datetime-local" value={evWhen} onChange={(e) => setEvWhen(e.target.value)} />
        </div>
        <button type="button" className="sa-btn sm primary" disabled={!evTitle.trim()} onClick={() => void addCalEvent()}>Add Event</button>
        {events.slice(0, 6).map((ev) => (
          <div key={ev.id} style={{ fontSize: 11 }}>{new Date(ev.startMs).toLocaleString()} — <b>{ev.title}</b></div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <small><b>To-Do & Shopping</b></small>
        <div className="sa-row">
          <select className="sa-select" style={{ maxWidth: 110 }} value={todoCat} onChange={(e) => setTodoCat(e.target.value as 'todo' | 'shopping')}>
            <option value="todo">To-Do</option>
            <option value="shopping">Shopping</option>
          </select>
          <input className="sa-in" placeholder="Item…" value={todoText} onChange={(e) => setTodoText(e.target.value)} />
          <button type="button" className="sa-btn sm primary" onClick={() => { if (!todoText.trim()) return; try { addTodo(todoCat, todoText); setTodoText(''); setTodos(loadTodos()); } catch (e) { setErr(msg(e)); } }}>Add</button>
        </div>
        {todos.slice(0, 12).map((t) => (
          <div key={t.id} className="sa-item-head" style={{ fontSize: 12 }}>
            <button type="button" className="sa-btn sm" onClick={() => { toggleTodo(t.id); setTodos(loadTodos()); }}>
              {t.done ? '✓' : '○'} [{t.category}] {t.text}
            </button>
            <button type="button" className="sa-btn sm danger" onClick={() => { deleteTodo(t.id); setTodos(loadTodos()); }}>×</button>
          </div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <small><b>Birthdays (Next 30d: {soonBdays.length})</b></small>
        <div className="sa-row">
          <input className="sa-in" placeholder="Name" value={bdName} onChange={(e) => setBdName(e.target.value)} />
          <input className="sa-in" style={{ maxWidth: 64 }} type="number" min={1} max={12} value={bdMonth} onChange={(e) => setBdMonth(e.target.value)} placeholder="MM" />
          <input className="sa-in" style={{ maxWidth: 64 }} type="number" min={1} max={31} value={bdDay} onChange={(e) => setBdDay(e.target.value)} placeholder="DD" />
          <button type="button" className="sa-btn sm" onClick={() => { if (!bdName.trim()) return; addBirthday(bdName, Number(bdMonth), Number(bdDay)); setBdName(''); setBdays(loadBirthdays()); }}>Add</button>
        </div>
        {bdays.slice(0, 8).map((b) => (
          <div key={b.id} className="sa-item-head" style={{ fontSize: 11 }}>
            <span>🎂 {b.name} — {b.day}/{b.month}</span>
            <button type="button" className="sa-btn sm danger" onClick={() => { deleteBirthday(b.id); setBdays(loadBirthdays()); }}>×</button>
          </div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <small><b>Expenses (This Month: ₹{expSummary.total})</b></small>
        <div className="sa-row">
          <input className="sa-in" style={{ maxWidth: 96 }} type="number" placeholder="₹ Amount" value={exAmt} onChange={(e) => setExAmt(e.target.value)} />
          <input className="sa-in" placeholder="Category (Food/Travel)" value={exCat} onChange={(e) => setExCat(e.target.value)} />
          <button type="button" className="sa-btn sm" onClick={() => { if (!Number(exAmt)) return; addExpense(Number(exAmt), exCat); setExAmt(''); setExpenses(loadExpenses()); }}>Log</button>
        </div>
        {expenses.slice(0, 6).map((x) => (
          <div key={x.id} className="sa-item-head" style={{ fontSize: 11 }}>
            <span>₹{x.amount} · {x.category}</span>
            <button type="button" className="sa-btn sm danger" onClick={() => { deleteExpense(x.id); setExpenses(loadExpenses()); }}>×</button>
          </div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <small><b>Goals & Habits</b></small>
        <div className="sa-row">
          <input className="sa-in" placeholder="Habit / goal…" value={hbTitle} onChange={(e) => setHbTitle(e.target.value)} />
          <button type="button" className="sa-btn sm" onClick={() => { if (!hbTitle.trim()) return; addHabit(hbTitle); setHbTitle(''); setHabits(loadHabits()); }}>Add</button>
        </div>
        {habits.map((h) => (
          <div key={h.id} className="sa-item-head" style={{ fontSize: 12 }}>
            <button type="button" className="sa-btn sm" onClick={() => { toggleHabitToday(h.id, today); setHabits(loadHabits()); }}>
              {h.doneDates.includes(today) ? '🔥' : '○'} {h.title} ({computeHabitStreak(h.doneDates)}d streak)
            </button>
            <button type="button" className="sa-btn sm danger" onClick={() => { deleteHabit(h.id); setHabits(loadHabits()); }}>×</button>
          </div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <div className="sa-row">
          <button type="button" className={`sa-btn sm ${recording ? 'danger' : 'primary'}`} onClick={() => void toggleVoiceRec()}>
            {recording ? <><Square size={12} aria-hidden /> Stop Voice Note</> : <><Mic size={12} aria-hidden /> Record Voice Note</>}
          </button>
        </div>
        {voiceNotes.map((vn) => (
          <div key={vn.id} className="sa-card" style={{ padding: 6 }}>
            <div className="sa-item-head" style={{ fontSize: 11 }}>
              <span>{vn.label} ({vn.durationSec}s)</span>
              <button type="button" className="sa-btn sm danger" onClick={() => { deleteVoiceNote(vn.id); setVoiceNotes(loadVoiceNotes()); }}>×</button>
            </div>
            <audio controls src={vn.dataUrl} style={{ width: '100%', height: 32 }} />
          </div>
        ))}

        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

// ================================================================ 3. Social Calendar & Adapters
function SocialOpsView() {
  const [cal, setCal] = useState<ContentCalEntry[]>(loadContentCalendar);
  const [platform, setPlatform] = useState<SocialPlatform>('instagram');
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [dateIso, setDateIso] = useState(todayIsoDate);
  const [tgToken, setTgToken] = useState('');
  const [tgChat, setTgChat] = useState('');
  const [fbId, setFbId] = useState('');
  const [fbToken, setFbToken] = useState('');
  const [quickMsg, setQuickMsg] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const saveSocialKeys = async () => {
    setErr('');
    try {
      if (tgToken.trim()) await SecureKeys.set({ key: TELEGRAM_TOKEN_KEY, value: tgToken.trim() });
      if (tgChat.trim()) await SecureKeys.set({ key: TELEGRAM_CHAT_KEY, value: tgChat.trim() });
      if (fbId.trim()) await SecureKeys.set({ key: FB_PAGE_ID_KEY, value: fbId.trim() });
      if (fbToken.trim()) await SecureKeys.set({ key: FB_PAGE_TOKEN_KEY, value: fbToken.trim() });
      setTgToken('');
      setTgChat('');
      setFbId('');
      setFbToken('');
      setNote('Social keys Keystore me save ho gaye.');
    } catch (e) {
      setErr(msg(e));
    }
  };

  const addDraft = () => {
    if (!title.trim()) return;
    addCalendarPost({ platform, title: title.trim(), caption: caption.trim(), dateIso });
    setTitle('');
    setCaption('');
    setCal(loadContentCalendar());
  };

  return (
    <>
    <Section
      title={bi('Social Calendar, Telegram & Facebook', 'Social Calendar, Telegram & Facebook')}
      hint={bi('Tokens live encrypted in Android Keystore. All external sends/posts require 2-step Confirm.', 'Tokens Keystore me encrypted rehte hain; Telegram/Facebook send/post ke liye 2-step Confirm zaroori hai.')}
    >
      <div className="sa-card">
        <div className="sa-grid2">
          <input className="sa-in" type="password" placeholder="Telegram Bot Token" value={tgToken} onChange={(e) => setTgToken(e.target.value)} />
          <input className="sa-in" placeholder="Telegram Chat ID" value={tgChat} onChange={(e) => setTgChat(e.target.value)} />
          <input className="sa-in" placeholder="Facebook Page ID" value={fbId} onChange={(e) => setFbId(e.target.value)} />
          <input className="sa-in" type="password" placeholder="FB Page Access Token" value={fbToken} onChange={(e) => setFbToken(e.target.value)} />
        </div>
        <button type="button" className="sa-btn sm" onClick={() => void saveSocialKeys()}>Save Encrypted Keys</button>

        <div className="sa-row">
          <input className="sa-in" placeholder="Quick message / post text…" value={quickMsg} onChange={(e) => setQuickMsg(e.target.value)} />
          <ConfirmButton
            className="sa-btn sm primary"
            label="Send Telegram"
            confirm="Confirm Send"
            disabled={!quickMsg.trim()}
            onConfirm={() => void sendTelegramMessage(quickMsg.trim()).then((r) => { setNote(`Telegram sent (id ${r.messageId ?? '?'}).`); setQuickMsg(''); }).catch((e) => setErr(msg(e)))}
          />
          <ConfirmButton
            className="sa-btn sm danger"
            label="Post FB Page"
            confirm="Confirm Post"
            disabled={!quickMsg.trim()}
            onConfirm={() => void publishFacebookPagePost(quickMsg.trim()).then((r) => { setNote(`Facebook posted (id ${r.id}).`); setQuickMsg(''); }).catch((e) => setErr(msg(e)))}
          />
        </div>

        <hr style={{ opacity: 0.15 }} />
        <small><b>Content Calendar</b></small>
        <div className="sa-grid2">
          <select className="sa-select" value={platform} onChange={(e) => setPlatform(e.target.value as SocialPlatform)}>
            <option value="instagram">Instagram</option>
            <option value="youtube">YouTube</option>
            <option value="facebook">Facebook</option>
            <option value="telegram">Telegram</option>
          </select>
          <input className="sa-in" type="date" value={dateIso} onChange={(e) => setDateIso(e.target.value)} />
        </div>
        <input className="sa-in" placeholder="Post / Reel title…" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="sa-in" rows={2} placeholder="Caption & hashtags…" value={caption} onChange={(e) => setCaption(e.target.value)} />
        <button type="button" className="sa-btn sm primary" disabled={!title.trim()} onClick={addDraft}>Schedule Draft</button>

        {cal.map((c) => (
          <div key={c.id} className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <div className="sa-item-head">
              <b>{c.dateIso} · [{c.platform}] {c.title}</b>
              <span className={`sa-badge ${c.status === 'posted' ? 'on' : ''}`}>{c.status}</span>
            </div>
            {c.caption && <p className="sa-hint">{c.caption}</p>}
            <div className="sa-row">
              {c.status !== 'posted' && (
                <button
                  type="button"
                  className="sa-btn sm"
                  onClick={() => {
                    const next = cal.map((x) => (x.id === c.id ? { ...x, status: x.status === 'draft' ? ('approved' as const) : ('posted' as const) } : x));
                    saveContentCalendar(next);
                    setCal(next);
                  }}
                >
                  {c.status === 'draft' ? 'Approve' : 'Mark Posted'}
                </button>
              )}
              <button
                type="button"
                className="sa-btn sm danger"
                onClick={() => {
                  const next = cal.filter((x) => x.id !== c.id);
                  saveContentCalendar(next);
                  setCal(next);
                }}
              >
                Del
              </button>
            </div>
          </div>
        ))}
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
    <InstagramGrowthStudioCard />
    </>
  );
}

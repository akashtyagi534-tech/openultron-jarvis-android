/**
 * JARVIS ULTRA Phase 6 — Vision, Learning, Creative Studio & Security Center Tab.
 * Sub-tabs: `Vision & Studio` | `Security & Audit` | `Crash Logs`.
 */
import { useCallback, useEffect, useState } from 'react';
import { Bug, Camera, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import { analyzeImageQuality, imagesToPdf, type JpegPage, type QualityReport } from '../lib/vision/docScanner';
import {
  MEDIA_GEN_IMAGE_KEY,
  MEDIA_GEN_MUSIC_KEY,
  MEDIA_GEN_VIDEO_KEY,
  buildCreativeBrief,
  loadLearningPlans,
  loadQuizHistory,
  parseQuizJson,
  quizAveragePct,
  recordQuizAttempt,
  saveLearningPlans,
  type LearningPlan,
  type QuizAttempt,
  type QuizQuestion,
} from '../lib/learning/studio';
import {
  clearAppPin,
  clearAuditLog,
  clearCrashLogs,
  encryptBackupPayload,
  exportSafeLocalDataJson,
  isPinSet,
  loadAuditLog,
  loadCrashLogs,
  recordAuditEvent,
  selectiveWipeCategory,
  setAppPin,
  verifyAppPin,
  type AuditEntry,
  type CrashLogEntry,
} from '../lib/security/center';
import { SecurityLock } from '../plugins/security-lock';
import { UltronAutomation, type AutomationStatus } from '../plugins/automation';
import { CallsSms, type CallsSmsPermStatus } from '../plugins/calls-sms';
import { Calendar, type CalendarPermStatus } from '../plugins/calendar';
import { SafFiles } from '../plugins/saf-files';
import { SecureKeys } from '../lib/secure-keys';
import { askWithMemory } from '../lib/orchestrator';
import { bytesToBase64 } from '../lib/files/docTools';
import { saveAndShare } from '../lib/files';
import { ConfirmButton, CopyBtn, Section, msg } from './superagent/ui';

type SubTab = 'studio' | 'security' | 'logs';

export function SecurityVisionTab() {
  useLang();
  const [sub, setSub] = useState<SubTab>(() => {
    const s = localStorage.getItem('ultron.secvis.sub');
    return s === 'security' || s === 'logs' ? s : 'studio';
  });
  const pick = (s: SubTab) => {
    setSub(s);
    try {
      localStorage.setItem('ultron.secvis.sub', s);
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="sa">
      <div className="sa-chips" role="tablist" aria-label={bi('Vision and Security', 'Vision & Security')}>
        <button type="button" className={sub === 'studio' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('studio')}>
          <Sparkles size={13} aria-hidden /> Vision & Studio
        </button>
        <button type="button" className={sub === 'security' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('security')}>
          <ShieldCheck size={13} aria-hidden /> Security & Audit
        </button>
        <button type="button" className={sub === 'logs' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('logs')}>
          <Bug size={13} aria-hidden /> Crash Logs
        </button>
      </div>
      {sub === 'studio' && <VisionStudioView />}
      {sub === 'security' && <SecurityAuditView />}
      {sub === 'logs' && <CrashLogsView />}
    </div>
  );
}

// ================================================================ 1. Vision, Translator, Quiz & Creative Studio
function VisionStudioView() {
  const [quality, setQuality] = useState<QualityReport | null>(null);
  const [pdfPages, setPdfPages] = useState<JpegPage[]>([]);
  const [trText, setTrText] = useState('');
  const [trLang, setTrLang] = useState('English');
  const [trOut, setTrOut] = useState('');

  const [quizTopic, setQuizTopic] = useState('Cybersecurity Basics');
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [picks, setPicks] = useState<Record<number, number>>({});
  const [quizHistory, setQuizHistory] = useState<QuizAttempt[]>(loadQuizHistory);

  const [plans, setPlans] = useState<LearningPlan[]>(loadLearningPlans);
  const [planTopic, setPlanTopic] = useState('');

  const [briefKind, setBriefKind] = useState<'thumbnail' | 'logo' | 'poster' | 'video' | 'music'>('thumbnail');
  const [briefTopic, setBriefTopic] = useState('');
  const [briefStyle, setBriefStyle] = useState('cyber neon cyan');
  const [briefOut, setBriefOut] = useState('');
  const [imgKey, setImgKey] = useState('');
  const [vidKey, setVidKey] = useState('');
  const [musKey, setMusKey] = useState('');

  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const handleImagePick = async (files: FileList | null) => {
    if (!files?.length) return;
    setErr('');
    const added: JpegPage[] = [];
    for (const file of [...files].slice(0, 8)) {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(1200, bitmap.width);
      canvas.height = Math.round((bitmap.height * canvas.width) / Math.max(1, bitmap.width));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      setQuality(analyzeImageQuality(imgData.data, canvas.width, canvas.height));
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      if (blob) {
        added.push({ bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
      }
      bitmap.close();
    }
    setPdfPages((prev) => [...prev, ...added]);
    setNote(`Added ${added.length} page(s) to PDF builder.`);
  };

  const exportPdf = async () => {
    setErr('');
    try {
      const pdfBytes = imagesToPdf(pdfPages);
      const saved = await SafFiles.listSavedFolders().catch(() => ({ folders: [] }));
      const name = `jarvis-scan-${Date.now()}.pdf`;
      if (saved.folders.length) {
        await SafFiles.writeFileBase64({
          treeUri: saved.folders[0].uri,
          name,
          mime: 'application/pdf',
          base64: bytesToBase64(pdfBytes),
        });
        setNote(`Saved ${name} to SAF folder "${saved.folders[0].name}".`);
      } else {
        await saveAndShare(name, pdfBytes, 'application/pdf');
        setNote(`Generated ${name} (${pdfPages.length} pages).`);
      }
    } catch (e) {
      setErr(msg(e));
    }
  };

  const runTranslate = async () => {
    if (!trText.trim()) return;
    setErr('');
    try {
      const ans = await askWithMemory(`Translate accurately into ${trLang} (only translation, concise):\n${trText.trim()}`);
      setTrOut(ans);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const genQuiz = async () => {
    setErr('');
    setPicks({});
    try {
      const raw = await askWithMemory(
        `Generate 4 multiple-choice questions on "${quizTopic}" as strict JSON array only: [{"q":"...","options":["A","B","C","D"],"answerIndex":0}].`,
      );
      const parsed = parseQuizJson(raw);
      if (!parsed.length) throw new Error('Quiz JSON parse nahi hua — phir try karo.');
      setQuestions(parsed);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const gradeQuiz = () => {
    const score = questions.reduce((acc, q, i) => acc + (picks[i] === q.answerIndex ? 1 : 0), 0);
    recordQuizAttempt(quizTopic, score, questions.length);
    setQuizHistory(loadQuizHistory());
    setNote(`Quiz score: ${score}/${questions.length}`);
  };

  const addPlan = () => {
    if (!planTopic.trim()) return;
    const next: LearningPlan = {
      id: `lp-${Date.now()}`,
      topic: planTopic.trim(),
      milestones: [
        { label: 'Core concepts & notes', done: false },
        { label: 'Hands-on mini build', done: false },
        { label: 'Self-quiz (≥80%)', done: false },
      ],
    };
    const all = [next, ...plans];
    saveLearningPlans(all);
    setPlans(all);
    setPlanTopic('');
  };

  const saveGenKeys = async () => {
    setErr('');
    try {
      if (imgKey.trim()) await SecureKeys.set({ key: MEDIA_GEN_IMAGE_KEY, value: imgKey.trim() });
      if (vidKey.trim()) await SecureKeys.set({ key: MEDIA_GEN_VIDEO_KEY, value: vidKey.trim() });
      if (musKey.trim()) await SecureKeys.set({ key: MEDIA_GEN_MUSIC_KEY, value: musKey.trim() });
      setImgKey('');
      setVidKey('');
      setMusKey('');
      setNote('Media Gen API keys Keystore me save ho gaye.');
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section title={bi('Document Scanner, Translator, Quiz & Creative Studio', 'Vision, Translator, Quiz & Studio')}>
      <div className="sa-card">
        <small><b><Camera size={12} aria-hidden /> Document Quality Check & Images → PDF</b></small>
        <input className="sa-in" type="file" accept="image/*" multiple onChange={(e) => void handleImagePick(e.target.files)} />
        {quality && (
          <p className={quality.verdict === 'sharp' || quality.verdict === 'ok' ? 'sa-ok' : 'sa-err'} style={{ fontSize: 11 }}>
            Quality: <b>{quality.verdict.toUpperCase()}</b> · Brightness {quality.meanBrightness} · Sharpness {quality.sharpness} — {quality.hint}
          </p>
        )}
        <div className="sa-row">
          <button type="button" className="sa-btn sm primary" disabled={!pdfPages.length} onClick={() => void exportPdf()}>
            Build PDF ({pdfPages.length} pages)
          </button>
          {pdfPages.length > 0 && <button type="button" className="sa-btn sm" onClick={() => setPdfPages([])}>Clear Pages</button>}
        </div>

        <hr style={{ opacity: 0.15 }} />
        <small><b>Translator (Hindi / Hinglish / English)</b></small>
        <div className="sa-row">
          <input className="sa-in" placeholder="Paste OCR or spoken text…" value={trText} onChange={(e) => setTrText(e.target.value)} />
          <select className="sa-select" style={{ maxWidth: 110 }} value={trLang} onChange={(e) => setTrLang(e.target.value)}>
            <option value="English">English</option>
            <option value="Hindi">Hindi</option>
            <option value="Hinglish">Hinglish</option>
          </select>
          <button type="button" className="sa-btn sm primary" onClick={() => void runTranslate()}>Translate</button>
        </div>
        {trOut && <div className="sa-card" style={{ padding: 8, fontSize: 12 }}>{trOut} <CopyBtn text={trOut} /></div>}

        <hr style={{ opacity: 0.15 }} />
        <small><b>Quiz Generator (Avg: {quizAveragePct(quizHistory)}% across {quizHistory.length} tries)</b></small>
        <div className="sa-row">
          <input className="sa-in" value={quizTopic} onChange={(e) => setQuizTopic(e.target.value)} placeholder="Quiz topic…" />
          <button type="button" className="sa-btn sm" onClick={() => void genQuiz()}>Generate Quiz</button>
        </div>
        {questions.map((q, qi) => (
          <div key={qi} className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>{qi + 1}. {q.q}</b>
            <div className="sa-chips">
              {q.options.map((o, oi) => (
                <button key={oi} type="button" className={picks[qi] === oi ? 'sa-chip on' : 'sa-chip'} onClick={() => setPicks((p) => ({ ...p, [qi]: oi }))}>
                  {o}
                </button>
              ))}
            </div>
          </div>
        ))}
        {questions.length > 0 && <button type="button" className="sa-btn sm primary" onClick={gradeQuiz}>Submit Quiz</button>}

        <hr style={{ opacity: 0.15 }} />
        <small><b>Learning Plans</b></small>
        <div className="sa-row">
          <input className="sa-in" placeholder="Skill / topic to master…" value={planTopic} onChange={(e) => setPlanTopic(e.target.value)} />
          <button type="button" className="sa-btn sm" onClick={addPlan}>Add Plan</button>
        </div>
        {plans.map((p) => (
          <div key={p.id} className="sa-card" style={{ padding: 6, fontSize: 11 }}>
            <b>{p.topic}</b>
            <div className="sa-chips">
              {p.milestones.map((m, mi) => (
                <button
                  key={mi}
                  type="button"
                  className={m.done ? 'sa-chip on' : 'sa-chip'}
                  onClick={() => {
                    const next = plans.map((x) =>
                      x.id !== p.id ? x : { ...x, milestones: x.milestones.map((mm, idx) => (idx === mi ? { ...mm, done: !mm.done } : mm)) },
                    );
                    saveLearningPlans(next);
                    setPlans(next);
                  }}
                >
                  {m.done ? '✓' : '○'} {m.label}
                </button>
              ))}
            </div>
          </div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <small><b>Creative Prompt Studio & Media Gen API Keys (Optional / Paid or Freemium)</b></small>
        <div className="sa-grid2">
          <select className="sa-select" value={briefKind} onChange={(e) => setBriefKind(e.target.value as typeof briefKind)}>
            <option value="thumbnail">Thumbnail (16:9)</option>
            <option value="logo">Logo (1:1)</option>
            <option value="poster">Poster (9:16)</option>
            <option value="video">AI Video (9:16)</option>
            <option value="music">Music Prompt</option>
          </select>
          <input className="sa-in" placeholder="Style (e.g. dark cyber gold)" value={briefStyle} onChange={(e) => setBriefStyle(e.target.value)} />
        </div>
        <div className="sa-row">
          <input className="sa-in" placeholder="Topic / subject…" value={briefTopic} onChange={(e) => setBriefTopic(e.target.value)} />
          <button type="button" className="sa-btn sm primary" onClick={() => setBriefOut(buildCreativeBrief({ kind: briefKind, topic: briefTopic, style: briefStyle }))}>Build Prompt</button>
        </div>
        {briefOut && <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>{briefOut} <CopyBtn text={briefOut} /></div>}
        <div className="sa-grid2">
          <input className="sa-in" type="password" placeholder="Image Gen Key (HF/Replicate, opt)" value={imgKey} onChange={(e) => setImgKey(e.target.value)} />
          <input className="sa-in" type="password" placeholder="Video Gen Key (Paid, opt)" value={vidKey} onChange={(e) => setVidKey(e.target.value)} />
          <input className="sa-in" type="password" placeholder="Music Gen Key (Paid, opt)" value={musKey} onChange={(e) => setMusKey(e.target.value)} />
          <button type="button" className="sa-btn sm" onClick={() => void saveGenKeys()}>Save Gen Keys</button>
        </div>

        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

// ================================================================ 2. Security, Privacy & Audit Dashboard
function SecurityAuditView() {
  const [bioAvail, setBioAvail] = useState<{ biometricReady: boolean; deviceSecure: boolean; available: boolean } | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [autoSt, setAutoSt] = useState<AutomationStatus | null>(null);
  const [csPerms, setCsPerms] = useState<CallsSmsPermStatus | null>(null);
  const [calPerms, setCalPerms] = useState<CalendarPermStatus | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>(loadAuditLog);
  const [passphrase, setPassphrase] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    const [b, p, a, c, cal] = await Promise.all([
      SecurityLock.canUseBiometric().catch(() => null),
      isPinSet().catch(() => false),
      UltronAutomation.status().catch(() => null),
      CallsSms.permissionStatus().catch(() => null),
      Calendar.permissionStatus().catch(() => null),
    ]);
    setBioAvail(b);
    setHasPin(p);
    setAutoSt(a);
    setCsPerms(c);
    setCalPerms(cal);
    setAudit(loadAuditLog());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const testBio = async () => {
    setErr('');
    try {
      const r = await SecurityLock.authenticate({ title: 'JARVIS Security Check', subtitle: 'Verify Boss identity' });
      recordAuditEvent('boss', 'biometric_check', r.authenticated ? 'Verified' : `Failed (${r.reason || 'cancelled'})`);
      setNote(r.authenticated ? 'Biometric / device credential verified!' : `Not verified: ${r.reason || 'cancelled'}`);
      setAudit(loadAuditLog());
    } catch (e) {
      setErr(msg(e));
    }
  };

  const exportEncrypted = async () => {
    setErr('');
    try {
      const plain = exportSafeLocalDataJson();
      const env = await encryptBackupPayload(plain, passphrase);
      const bytes = new TextEncoder().encode(JSON.stringify(env, null, 2));
      const fileName = `jarvis-backup-${Date.now()}.jarvisenc.json`;
      await saveAndShare(fileName, bytes, 'application/json');
      recordAuditEvent('boss', 'encrypted_export', `Exported ${fileName} (AES-256-GCM)`);
      setPassphrase('');
      setNote(`Encrypted backup exported: ${fileName}`);
      setAudit(loadAuditLog());
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title={bi('Security, Privacy & Permission Audit', 'Security, Privacy & Audit')}
      hint={bi('Biometric Lock, salted SHA-256 PIN (Keystore), unified permission matrix, PBKDF2 + AES-256-GCM backup export & selective wipe.', 'Biometric/PIN lock, permission audit, encrypted backup export aur selective wipe.')}
    >
      <div className="sa-card">
        <small><b><Lock size={12} aria-hidden /> App Lock (Biometric + Keystore Salted PIN)</b></small>
        <div className="sa-row">
          <button type="button" className="sa-btn sm primary" onClick={() => void testBio()}>Test Biometric Unlock</button>
          <span className={`sa-badge ${bioAvail?.available ? 'on' : ''}`}>Bio: {bioAvail?.biometricReady ? 'READY' : bioAvail?.deviceSecure ? 'PIN/PATTERN' : 'UNAVAILABLE'}</span>
          <span className={`sa-badge ${hasPin ? 'on' : ''}`}>App PIN: {hasPin ? 'SET' : 'OFF'}</span>
        </div>
        <div className="sa-row">
          <input className="sa-in" type="password" inputMode="numeric" placeholder="4–8 digit PIN…" value={pinInput} onChange={(e) => setPinInput(e.target.value)} />
          <button type="button" className="sa-btn sm" onClick={() => void setAppPin(pinInput).then(() => { setPinInput(''); setHasPin(true); setNote('Salted PIN hash saved in Keystore.'); setAudit(loadAuditLog()); }).catch((e) => setErr(msg(e)))}>Set PIN</button>
          {hasPin && (
            <>
              <button type="button" className="sa-btn sm" onClick={() => void verifyAppPin(pinInput).then((ok) => setNote(ok ? 'PIN match ✓' : 'Wrong PIN ✗'))}>Verify</button>
              <ConfirmButton className="sa-btn sm danger" label="Clear PIN" confirm="Confirm" onConfirm={() => void clearAppPin().then(() => { setHasPin(false); setAudit(loadAuditLog()); })} />
            </>
          )}
        </div>

        <hr style={{ opacity: 0.15 }} />
        <small><b>Unified Permission Audit</b></small>
        <div style={{ fontSize: 11 }}>
          Accessibility: <b>{autoSt?.accessibility ? 'ON' : 'OFF'}</b> · Notifications: <b>{autoSt?.notifications ? 'ON' : 'OFF'}</b> · Cursor overlay: <b>{autoSt?.cursor ? 'ON' : 'OFF'}</b>
          {autoSt?.accessibility && autoSt?.cursor === false && autoSt?.cursorError ? ` (${autoSt.cursorError})` : ''}<br />
          Contacts: <b>{csPerms?.contacts ? 'ON' : 'OFF'}</b> · CallPhone: <b>{csPerms?.callPhone ? 'ON' : 'OFF'}</b> · CallLog: <b>{csPerms?.callLog ? 'ON' : 'OFF'}</b> · ReadSMS: <b>{csPerms?.readSms ? 'ON' : 'OFF'}</b> · SendSMS: <b>{csPerms?.sendSms ? 'ON' : 'OFF'}</b><br />
          Calendar Read: <b>{calPerms?.read ? 'ON' : 'OFF'}</b> · Calendar Write: <b>{calPerms?.write ? 'ON' : 'OFF'}</b>
        </div>

        <hr style={{ opacity: 0.15 }} />
        <small><b>AES-256-GCM Encrypted Data Export (Non-Secret Local Data)</b></small>
        <div className="sa-row">
          <input className="sa-in" type="password" placeholder="Passphrase (min 6 chars)…" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          <button type="button" className="sa-btn sm primary" disabled={passphrase.length < 6} onClick={() => void exportEncrypted()}>Export Encrypted</button>
        </div>

        <small><b>Selective Wipe (2-Step Confirm — Keystore keys untouched)</b></small>
        <div className="sa-chips">
          {(['logs', 'tasks', 'personal', 'learning'] as const).map((cat) => (
            <ConfirmButton
              key={cat}
              className="sa-btn sm danger"
              label={`Wipe ${cat}`}
              confirm={`Confirm wipe ${cat}`}
              onConfirm={() => {
                const n = selectiveWipeCategory(cat);
                setNote(`Wiped ${n} ${cat} bucket(s).`);
                setAudit(loadAuditLog());
              }}
            />
          ))}
        </div>

        <hr style={{ opacity: 0.15 }} />
        <div className="sa-item-head">
          <small><b>Action Audit Log ({audit.length})</b></small>
          <button type="button" className="sa-btn sm" onClick={() => { clearAuditLog(); setAudit([]); }}>Clear</button>
        </div>
        {audit.slice(0, 12).map((a, i) => (
          <div key={i} style={{ fontSize: 11 }}>{new Date(a.ts).toLocaleTimeString()} · <b>{a.action}</b>: {a.detail}</div>
        ))}

        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

// ================================================================ 3. Crash & Error Logs
function CrashLogsView() {
  const [logs, setLogs] = useState<CrashLogEntry[]>(loadCrashLogs);
  const text = logs.map((l) => `[${new Date(l.ts).toISOString()}] [${l.kind}] ${l.message}${l.source ? ` (${l.source})` : ''}`).join('\n');
  return (
    <Section title={bi('On-Device Crash & Error Logs', 'Crash & Error Logs')} hint={bi('Captures uncaught errors & unhandled rejections with automatic secret redaction.', 'Uncaught errors aur promise rejections — secret text auto-redacted.')}>
      <div className="sa-card">
        <div className="sa-row">
          <button type="button" className="sa-btn sm" onClick={() => setLogs(loadCrashLogs())}>Refresh</button>
          {text && <CopyBtn text={text} />}
          <ConfirmButton className="sa-btn sm danger" label="Clear Logs" confirm="Confirm" onConfirm={() => { clearCrashLogs(); setLogs([]); }} />
        </div>
        {logs.length === 0 ? (
          <p className="sa-ok">Zero recorded crashes / errors.</p>
        ) : (
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 320, overflow: 'auto' }}>{text}</pre>
        )}
      </div>
    </Section>
  );
}

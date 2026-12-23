/**
 * JARVIS ULTRA Phase 3 — Tasks, Web Intel & Dev Workbench Tab.
 * All features wired cleanly with Keystore secrets, Sentinel gates, and zero fake buttons.
 */
import { useEffect, useState } from 'react';
import { Code2, Globe, ListChecks, Play, Pause, RotateCcw, Search, Trash2, Download, ShieldAlert } from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import { loadAgents, type AgentId } from '../lib/agents/registry';
import { SPECIALIST_ROLE_LIST, type SpecialistRoleId } from '../lib/agents/specialistRoles';
import {
  TASK_QUEUE_EVENT,
  approveQueueTask,
  deleteQueueTask,
  enqueueTask,
  loadTaskQueue,
  pauseQueueTask,
  resumeQueueTask,
  retryQueueTask,
  runNextReadyTask,
  type QueueTask,
  type TaskPriority,
} from '../lib/agents/taskQueue';
import {
  BING_SEARCH_KEY_STORAGE,
  GOOGLE_CSE_CX_STORAGE,
  GOOGLE_CSE_KEY_STORAGE,
  buildFormPreview,
  compareWebpages,
  fetchYoutubeTranscript,
  multiEngineSearch,
  type FormPreview,
  type PageComparisonRow,
} from '../lib/web/intel';
import type { Finding } from '../lib/agent/research';
import {
  SCAFFOLD_TEMPLATES,
  computeLineDiff,
  diagnoseBuildLog,
  inspectGithubRepo,
  scaffoldProjectZip,
  type LogDiagnosis,
  type RepoInspection,
  type ScaffoldTemplate,
} from '../lib/dev/workbench';
import { SecureKeys } from '../lib/secure-keys';
import { getGithubRepo } from '../lib/jarvis-settings';
import { SafFiles } from '../plugins/saf-files';
import { bytesToBase64 } from '../lib/files/docTools';
import { saveAndShare } from '../lib/files';
import { ConfirmButton, CopyBtn, Section, msg, openLink } from './superagent/ui';

type SubTab = 'tasks' | 'web' | 'dev';

export function WorkIntelTab() {
  useLang();
  const [sub, setSub] = useState<SubTab>(() => {
    const s = localStorage.getItem('ultron.intel.sub');
    return s === 'web' || s === 'dev' ? s : 'tasks';
  });
  const pick = (s: SubTab) => {
    setSub(s);
    try {
      localStorage.setItem('ultron.intel.sub', s);
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="sa">
      <div className="sa-chips" role="tablist" aria-label={bi('Tasks, Web & Dev', 'Tasks, Web & Dev')}>
        <button type="button" className={sub === 'tasks' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('tasks')}>
          <ListChecks size={13} aria-hidden /> Task Queue
        </button>
        <button type="button" className={sub === 'web' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('web')}>
          <Globe size={13} aria-hidden /> Web Intel
        </button>
        <button type="button" className={sub === 'dev' ? 'sa-chip on' : 'sa-chip'} onClick={() => pick('dev')}>
          <Code2 size={13} aria-hidden /> Dev Workbench
        </button>
      </div>
      {sub === 'tasks' && <TaskQueueView />}
      {sub === 'web' && <WebIntelView />}
      {sub === 'dev' && <DevWorkbenchView />}
    </div>
  );
}

// ================================================================ 1. Task Queue (DAG + P0–P2)
function TaskQueueView() {
  const [tasks, setTasks] = useState<QueueTask[]>(() => loadTaskQueue());
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('P1');
  const [agentId, setAgentId] = useState<AgentId>('jarvis');
  const [role, setRole] = useState<SpecialistRoleId | ''>('');
  const [dependsOn, setDependsOn] = useState('');
  const [maxRetries, setMaxRetries] = useState('2');
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    const sync = () => setTasks(loadTaskQueue());
    window.addEventListener(TASK_QUEUE_EVENT, sync);
    return () => window.removeEventListener(TASK_QUEUE_EVENT, sync);
  }, []);

  const add = () => {
    setErr('');
    setNote('');
    try {
      const t = enqueueTask({
        title,
        priority,
        agentId,
        ...(role ? { specialistRole: role } : {}),
        dependsOn: dependsOn ? [dependsOn] : [],
        maxRetries: parseInt(maxRetries, 10) || 2,
      });
      setTitle('');
      setDependsOn('');
      setNote(`Queued ${t.priority}: ${t.title}`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const runNext = async () => {
    setErr('');
    setNote('');
    setRunning(true);
    try {
      const res = await runNextReadyTask();
      if (!res) setNote('Koi ready task nahi hai (check dependencies/backoff/pause).');
      else if (res.status === 'needs_approval') setNote(`Sentinel paused "${res.title}" — Tap Approve.`);
      else setNote(`${res.status.toUpperCase()}: ${res.title}`);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setRunning(false);
    }
  };

  const agents = loadAgents();
  return (
    <Section
      title={bi('Autonomous Task Queue (P0–P2 DAG)', 'Autonomous Task Queue (P0–P2 DAG)')}
      hint={bi('Priority scheduling, dependency DAG (cycle-safe), pause/resume, exponential retry backoff & Sentinel approval gate.', 'Priority queue, dependency DAG, pause/resume, retry backoff aur Sentinel safety gate.')}
    >
      <div className="sa-card">
        <input className="sa-in" placeholder="New task title…" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div className="sa-grid2">
          <select className="sa-select" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
            <option value="P0">P0 (Critical)</option>
            <option value="P1">P1 (Normal)</option>
            <option value="P2">P2 (Low)</option>
          </select>
          <select className="sa-select" value={agentId} onChange={(e) => setAgentId(e.target.value as AgentId)}>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.shortName}</option>)}
          </select>
          <select className="sa-select" value={role} onChange={(e) => setRole(e.target.value as SpecialistRoleId | '')}>
            <option value="">Core agent (no sub-role)</option>
            {SPECIALIST_ROLE_LIST.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <select className="sa-select" value={dependsOn} onChange={(e) => setDependsOn(e.target.value)}>
            <option value="">No dependency</option>
            {tasks.map((t) => <option key={t.id} value={t.id}>After: {t.title.slice(0, 28)}</option>)}
          </select>
        </div>
        <div className="sa-row">
          <label style={{ fontSize: 12 }}>Max retries:
            <input className="sa-in" style={{ width: 60, marginLeft: 6 }} type="number" min={0} max={5} value={maxRetries} onChange={(e) => setMaxRetries(e.target.value)} />
          </label>
          <button type="button" className="sa-btn primary" disabled={!title.trim()} onClick={add}>Add Task</button>
          <button type="button" className="sa-btn" disabled={running} onClick={() => void runNext()}>
            <Play size={13} aria-hidden /> {running ? 'Running…' : 'Run Next Ready'}
          </button>
        </div>
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
        {tasks.length === 0 ? (
          <p className="sa-hint">Queue khali hai.</p>
        ) : (
          tasks.map((t) => (
            <div key={t.id} className="sa-card" style={{ padding: 8 }}>
              <div className="sa-item-head">
                <b style={{ fontSize: 12 }}>[{t.priority}] {t.title}</b>
                <span className={`sa-badge ${t.status === 'done' ? 'on' : ''}`}>{t.status}</span>
              </div>
              <small className="sa-hint">
                Agent: {t.agentId}{t.specialistRole ? `/${t.specialistRole}` : ''} · tries {t.attempts}/{t.maxRetries + 1}
                {t.dependsOn.length ? ` · deps: ${t.dependsOn.length}` : ''}
              </small>
              {t.output && <p style={{ fontSize: 11, whiteSpace: 'pre-wrap' }}>{t.output.slice(0, 500)}</p>}
              {t.lastError && <p className="sa-err" style={{ fontSize: 11 }}>{t.lastError}</p>}
              <div className="sa-row">
                {(t.status === 'queued' || t.status === 'running') && (
                  <button type="button" className="sa-btn sm" onClick={() => pauseQueueTask(t.id)}><Pause size={12} aria-hidden /> Pause</button>
                )}
                {t.status === 'paused' && (
                  <button type="button" className="sa-btn sm" onClick={() => resumeQueueTask(t.id)}><Play size={12} aria-hidden /> Resume</button>
                )}
                {t.status === 'needs_approval' && (
                  <ConfirmButton className="sa-btn sm primary" label="Approve" confirm="Confirm Approve" onConfirm={() => { approveQueueTask(t.id); }} />
                )}
                {t.status === 'failed' && (
                  <button type="button" className="sa-btn sm" onClick={() => retryQueueTask(t.id)}><RotateCcw size={12} aria-hidden /> Retry</button>
                )}
                <ConfirmButton className="sa-btn sm danger" label="Delete" confirm="Confirm" onConfirm={() => deleteQueueTask(t.id)} />
              </div>
            </div>
          ))
        )}
      </div>
    </Section>
  );
}

// ================================================================ 2. Web Intelligence
function WebIntelView() {
  const [gKey, setGKey] = useState('');
  const [gCx, setGCx] = useState('');
  const [bKey, setBKey] = useState('');
  const [hasKeys, setHasKeys] = useState({ g: false, b: false });
  const [searchQ, setSearchQ] = useState('');
  const [searchSrc, setSearchSrc] = useState('');
  const [findings, setFindings] = useState<Finding[]>([]);
  const [compareUrls, setCompareUrls] = useState('');
  const [compared, setCompared] = useState<PageComparisonRow[]>([]);
  const [ytUrl, setYtUrl] = useState('');
  const [transcript, setTranscript] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formRaw, setFormRaw] = useState('Full Name=Akash Tyagi\nEmail=user@example.com');
  const [formPreview, setFormPreview] = useState<FormPreview | null>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    void Promise.all([
      SecureKeys.get({ key: GOOGLE_CSE_KEY_STORAGE }).catch(() => ({ value: null })),
      SecureKeys.get({ key: BING_SEARCH_KEY_STORAGE }).catch(() => ({ value: null })),
    ]).then(([g, b]) => setHasKeys({ g: !!g.value, b: !!b.value }));
  }, []);

  const saveSearchKeys = async () => {
    setErr('');
    try {
      if (gKey.trim()) await SecureKeys.set({ key: GOOGLE_CSE_KEY_STORAGE, value: gKey.trim() });
      if (gCx.trim()) await SecureKeys.set({ key: GOOGLE_CSE_CX_STORAGE, value: gCx.trim() });
      if (bKey.trim()) await SecureKeys.set({ key: BING_SEARCH_KEY_STORAGE, value: bKey.trim() });
      setHasKeys((prev) => ({ g: prev.g || !!gKey.trim(), b: prev.b || !!bKey.trim() }));
      setGKey('');
      setGCx('');
      setBKey('');
      setNote('Search API keys Keystore me save ho gaye.');
    } catch (e) {
      setErr(msg(e));
    }
  };

  const runSearch = async () => {
    if (!searchQ.trim()) return;
    setErr('');
    setSearchSrc('Searching…');
    try {
      const r = await multiEngineSearch(searchQ.trim());
      setSearchSrc(r.source);
      setFindings(r.findings);
    } catch (e) {
      setSearchSrc('');
      setErr(msg(e));
    }
  };

  const runCompare = async () => {
    setErr('');
    const urls = compareUrls.split(/\s+/).filter(Boolean);
    if (!urls.length) return;
    try {
      setCompared(await compareWebpages(urls));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const runYt = async () => {
    setErr('');
    setTranscript('');
    try {
      const r = await fetchYoutubeTranscript(ytUrl);
      setTranscript(`[${r.videoId} · ${r.lang}]\n${r.transcript.slice(0, 6000)}`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const previewForm = () => {
    const fields = formRaw.split(/\r?\n/).map((line) => {
      const idx = line.indexOf('=');
      return idx > 0 ? { label: line.slice(0, idx), value: line.slice(idx + 1) } : { label: '', value: '' };
    });
    setFormPreview(buildFormPreview(formUrl, fields));
  };

  return (
    <Section
      title={bi('Browser & Web Intelligence', 'Browser & Web Intelligence')}
      hint={bi('Optional Google CSE & Bing keys (Keystore), multi-URL comparator, YouTube caption parser & Sentinel form-fill preview. No CAPTCHA/auth bypass.', 'Google CSE/Bing search, webpage comparator, YouTube captions aur Sentinel form preview.')}
    >
      <div className="sa-card">
        <div className="sa-grid2">
          <input className="sa-in" type="password" placeholder={hasKeys.g ? 'Google CSE Key saved' : 'Google CSE API Key (opt)'} value={gKey} onChange={(e) => setGKey(e.target.value)} />
          <input className="sa-in" placeholder="Google CSE CX ID (opt)" value={gCx} onChange={(e) => setGCx(e.target.value)} />
          <input className="sa-in" type="password" placeholder={hasKeys.b ? 'Bing Key saved' : 'Bing Search v7 Key (opt)'} value={bKey} onChange={(e) => setBKey(e.target.value)} />
          <button type="button" className="sa-btn sm" onClick={() => void saveSearchKeys()}>Save Search Keys</button>
        </div>

        <div className="sa-row">
          <input className="sa-in" placeholder="Search web (Google CSE → Bing → DDG)…" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} />
          <button type="button" className="sa-btn sm primary" onClick={() => void runSearch()}><Search size={13} aria-hidden /> Search</button>
        </div>
        {searchSrc && <small className="sa-hint">Source: {searchSrc}</small>}
        {findings.map((f, i) => (
          <div key={i} className="sa-item">
            <a href={f.url} onClick={(e) => { e.preventDefault(); void openLink(f.url); }}>{f.title}</a>
            <small className="sa-hint">{f.summary}</small>
          </div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <small><b>Webpage / Price Comparator (2–4 URLs, space/newline separated)</b></small>
        <textarea className="sa-in" rows={2} placeholder="https://site1.com https://site2.com" value={compareUrls} onChange={(e) => setCompareUrls(e.target.value)} />
        <button type="button" className="sa-btn sm" onClick={() => void runCompare()}>Compare URLs</button>
        {compared.map((c, i) => (
          <div key={i} className="sa-card" style={{ padding: 8 }}>
            <b style={{ fontSize: 12 }}>{c.title}</b>
            {c.error ? <p className="sa-err" style={{ fontSize: 11 }}>{c.error}</p> : (
              <>
                <small className="sa-hint">{c.wordCount} words · Prices: {c.prices.join(', ') || 'none detected'}</small>
                <p style={{ fontSize: 11 }}>{c.snippet}</p>
              </>
            )}
          </div>
        ))}

        <hr style={{ opacity: 0.15 }} />
        <div className="sa-row">
          <input className="sa-in" placeholder="YouTube URL or Video ID for public captions…" value={ytUrl} onChange={(e) => setYtUrl(e.target.value)} />
          <button type="button" className="sa-btn sm" onClick={() => void runYt()}>Get Transcript</button>
        </div>
        {transcript && (
          <div className="sa-card">
            <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 180, overflow: 'auto' }}>{transcript}</pre>
            <CopyBtn text={transcript} />
          </div>
        )}

        <hr style={{ opacity: 0.15 }} />
        <small><b>Form-Fill Preview Gate (Sentinel-checked)</b></small>
        <input className="sa-in" placeholder="Target form URL" value={formUrl} onChange={(e) => setFormUrl(e.target.value)} />
        <textarea className="sa-in" rows={2} value={formRaw} onChange={(e) => setFormRaw(e.target.value)} />
        <button type="button" className="sa-btn sm" onClick={previewForm}>Preview Form Fields</button>
        {formPreview && (
          <div className="sa-card" style={{ padding: 8 }}>
            {formPreview.warnings.map((w, i) => <p key={i} className="sa-err" style={{ fontSize: 11 }}><ShieldAlert size={11} aria-hidden /> {w}</p>)}
            {formPreview.fields.map((f, i) => (
              <div key={i} style={{ fontSize: 11 }}>
                <b>{f.label}:</b> {f.sensitive ? '•••• (masked)' : f.value}
              </div>
            ))}
            <button type="button" className="sa-btn sm" disabled={!formPreview.url} onClick={() => void openLink(formPreview.url)}>Open Form Page (Manual Submit)</button>
          </div>
        )}

        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

// ================================================================ 3. Dev Workbench
function DevWorkbenchView() {
  const [oldCode, setOldCode] = useState('const mode = "fast";\nconsole.log(mode);');
  const [newCode, setNewCode] = useState('const mode = "auto";\nconsole.log("Jarvis", mode);');
  const [template, setTemplate] = useState<ScaffoldTemplate>('react-ts-vite');
  const [projName, setProjName] = useState('jarvis-mini');
  const [repoSlug, setRepoSlug] = useState(getGithubRepo);
  const [inspection, setInspection] = useState<RepoInspection | null>(null);
  const [buildLog, setBuildLog] = useState('');
  const [diagnoses, setDiagnoses] = useState<LogDiagnosis[]>([]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const diff = computeLineDiff(oldCode, newCode);

  const exportScaffold = async () => {
    setErr('');
    try {
      const zip = scaffoldProjectZip(template, projName);
      const saved = await SafFiles.listSavedFolders().catch(() => ({ folders: [] }));
      if (saved.folders.length) {
        const out = await SafFiles.writeFileBase64({
          treeUri: saved.folders[0].uri,
          name: zip.fileName,
          mime: 'application/zip',
          base64: bytesToBase64(zip.bytes),
        });
        setNote(`Saved ${out.name} to SAF folder "${saved.folders[0].name}" (${zip.files.length} files).`);
      } else {
        await saveAndShare(zip.fileName, zip.bytes, 'application/zip');
        setNote(`Scaffolded ${zip.fileName} (${zip.files.length} files).`);
      }
    } catch (e) {
      setErr(msg(e));
    }
  };

  const inspectRepo = async () => {
    setErr('');
    setInspection(null);
    try {
      setInspection(await inspectGithubRepo(repoSlug));
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title={bi('Coding & Dev Workbench', 'Coding & Dev Workbench')}
      hint={bi('Line diff viewer, project ZIP scaffolder, GitHub deep repo inspector (tree + PRs + issues) & build error diagnoser.', 'Code diff, project ZIP scaffold, GitHub repo inspector aur build error diagnoser.')}
    >
      <div className="sa-card">
        <small><b>1. Code Diff Viewer (+{diff.added} / -{diff.removed})</b></small>
        <div className="sa-grid2">
          <textarea className="sa-in" rows={3} value={oldCode} onChange={(e) => setOldCode(e.target.value)} aria-label="Old code" />
          <textarea className="sa-in" rows={3} value={newCode} onChange={(e) => setNewCode(e.target.value)} aria-label="New code" />
        </div>
        <pre className="sa-card" style={{ fontSize: 11, maxHeight: 150, overflow: 'auto' }}>
          {diff.rows.map((r, i) => (
            <div key={i} style={{ color: r.kind === 'add' ? '#4ade80' : r.kind === 'del' ? '#f87171' : 'inherit' }}>
              {r.kind === 'add' ? '+' : r.kind === 'del' ? '-' : ' '} {r.text}
            </div>
          ))}
        </pre>

        <small><b>2. Project ZIP Scaffold Exporter</b></small>
        <div className="sa-grid2">
          <select className="sa-select" value={template} onChange={(e) => setTemplate(e.target.value as ScaffoldTemplate)}>
            {SCAFFOLD_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <input className="sa-in" value={projName} onChange={(e) => setProjName(e.target.value)} placeholder="project-name" />
        </div>
        <button type="button" className="sa-btn sm primary" onClick={() => void exportScaffold()}>
          <Download size={13} aria-hidden /> Export Project ZIP
        </button>

        <small><b>3. GitHub Deep Repo Inspector</b></small>
        <div className="sa-row">
          <input className="sa-in" value={repoSlug} onChange={(e) => setRepoSlug(e.target.value)} placeholder="owner/repo" />
          <button type="button" className="sa-btn sm" onClick={() => void inspectRepo()}>Inspect</button>
        </div>
        {inspection && (
          <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>{inspection.repo}</b> · ★{inspection.stars} · {inspection.language} · branch `{inspection.defaultBranch}` · {inspection.treeCount} files
            <p className="sa-hint">{inspection.description}</p>
            <p><b>Open PRs ({inspection.prs.length}):</b> {inspection.prs.map((p) => `#${p.number} ${p.title}`).join(' | ') || 'none'}</p>
            <p><b>Open Issues ({inspection.issues.length}):</b> {inspection.issues.map((i) => `#${i.number} ${i.title}`).join(' | ') || 'none'}</p>
            <pre style={{ maxHeight: 110, overflow: 'auto', opacity: 0.85 }}>{inspection.topPaths.join('\n')}</pre>
          </div>
        )}

        <small><b>4. Build / Error Log Diagnoser</b></small>
        <textarea className="sa-in" rows={3} placeholder="Paste tsc / Gradle / Vite / Vitest error log…" value={buildLog} onChange={(e) => setBuildLog(e.target.value)} />
        <button type="button" className="sa-btn sm" onClick={() => setDiagnoses(diagnoseBuildLog(buildLog))}>Diagnose Log</button>
        {diagnoses.map((d, i) => (
          <div key={i} className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>[{d.kind}] {d.location}</b>
            <p className="sa-err">{d.message}</p>
            <p className="sa-ok">Fix: {d.suggestion}</p>
          </div>
        ))}

        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

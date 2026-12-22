/**
 * Offline tools drawer: Notes, Maths, Time and a small app-private file vault
 * (save, open, details, gzip compress, soft delete + undo). Everything here
 * works without network or an AI key.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Calculator,
  Clock3,
  Eye,
  FileText,
  FolderOpen,
  Info,
  Minimize2,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { forget, recentMemories, remember, type Memory } from '../lib/memory/brain';
import { evaluateMath, formatMathResult, parseMathRequest } from '../lib/offline/math';
import { clockLabel, timeReply } from '../lib/offline/time';
import {
  compressOfflineFile,
  deleteOfflineFile,
  formatBytes,
  listOfflineFiles,
  readOfflineText,
  saveOfflineText,
  undoDeleteOfflineFile,
  type OfflineFile,
} from '../lib/offline/files';

const short = (s: string, n = 180): string => (s.length > n ? `${s.slice(0, n)}…` : s);
const err = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function OfflineTools({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<'notes' | 'math' | 'time' | 'files'>('notes');
  const [status, setStatus] = useState('');
  const [now, setNow] = useState(() => new Date());

  // Notes
  const [noteText, setNoteText] = useState('');
  const [notes, setNotes] = useState<Memory[]>([]);

  // Maths
  const [mathIn, setMathIn] = useState('');
  const [mathOut, setMathOut] = useState('');

  // Files
  const [files, setFiles] = useState<OfflineFile[]>([]);
  const [fileName, setFileName] = useState('notes.txt');
  const [fileText, setFileText] = useState('');
  const [filePreview, setFilePreview] = useState('');
  const [fileDetails, setFileDetails] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const loadNotes = useCallback(async () => {
    try {
      setNotes(await recentMemories(20, 'note'));
    } catch (e) {
      setStatus(`Notes load nahi hue: ${err(e)}`);
    }
  }, []);

  const loadFiles = useCallback(async () => {
    try {
      setFiles(await listOfflineFiles());
    } catch (e) {
      setStatus(`Files load nahi hui: ${err(e)}`);
    }
  }, []);

  useEffect(() => {
    void loadNotes();
    void loadFiles();
  }, [loadNotes, loadFiles]);

  const saveNote = async (e: FormEvent) => {
    e.preventDefault();
    const body = noteText.trim();
    if (!body) return;
    try {
      await remember({ kind: 'note', title: short(body, 90), body });
      setNoteText('');
      setStatus('Note offline save ho gaya.');
      await loadNotes();
    } catch (ex) {
      setStatus(err(ex));
    }
  };

  const removeNote = async (id: string) => {
    try {
      await forget(id);
      await loadNotes();
    } catch (ex) {
      setStatus(err(ex));
    }
  };

  const runMath = (e: FormEvent) => {
    e.preventDefault();
    const raw = mathIn.trim();
    if (!raw) return;
    const parsed = parseMathRequest(raw);
    if (parsed) {
      setMathOut(`${raw} = ${formatMathResult(parsed.value)}`);
      return;
    }
    try {
      setMathOut(`${raw} = ${formatMathResult(evaluateMath(raw))}`);
    } catch (ex) {
      setMathOut(`Galat expression: ${err(ex)}`);
    }
  };

  const saveFile = async (e: FormEvent) => {
    e.preventDefault();
    const name = fileName.trim();
    if (!name) return;
    try {
      const f = await saveOfflineText(name, fileText);
      setStatus(`${f.name} save ho gayi (${formatBytes(f.size)}).`);
      setFileText('');
      await loadFiles();
    } catch (ex) {
      setStatus(err(ex));
    }
  };

  const act = async (label: string, fn: () => Promise<string>) => {
    setStatus(`${label}…`);
    try {
      setStatus(await fn());
      await loadFiles();
    } catch (ex) {
      setStatus(`${label} nahi hua: ${err(ex)}`);
    }
  };

  const openFile = (name: string) =>
    act(`Open ${name}`, async () => {
      const text = await readOfflineText(name);
      setFilePreview(`${name}\n\n${short(text || '(khali file)', 600)}`);
      return `${name} khol di.`;
    });

  const detailsFile = (name: string) =>
    act(`Details ${name}`, async () => {
      const f = files.find((x) => x.name === name);
      if (!f) throw new Error('file list me nahi mili');
      setFileDetails(`${f.name} · ${f.type} · ${formatBytes(f.size)}${f.compressed ? ' · compressed' : ''}`);
      return `${name} ki details dikha di.`;
    });

  const compressFile = (name: string) =>
    act(`Compress ${name}`, async () => {
      const out = await compressOfflineFile(name);
      return `${out.name} ban gayi (${formatBytes(out.before)} → ${formatBytes(out.after)}).`;
    });

  const deleteFile = (name: string) =>
    act(`Delete ${name}`, async () => {
      await deleteOfflineFile(name);
      return `${name} trash me moved. Undo se wapas la sakte ho.`;
    });

  const undoDelete = () =>
    act('Undo delete', async () => {
      const restored = await undoDeleteOfflineFile();
      if (!restored) return 'Undo ke liye koi deleted file nahi hai.';
      return `${restored} wapas aa gayi.`;
    });

  return (
    <div className="ot-scrim" role="dialog" aria-label="Offline tools" onClick={onClose}>
      <style>{OT_CSS}</style>
      <section className="ot" onClick={(e) => e.stopPropagation()}>
        <header className="ot-head">
          <div>
            <b>OFFLINE TOOLS</b>
            <span>No network needed · private on this phone</span>
          </div>
          <button type="button" className="ot-ico" onClick={onClose} aria-label="Close tools">
            <X size={20} />
          </button>
        </header>

        <nav className="ot-tabs" role="tablist" aria-label="Tools">
          {([
            ['notes', 'Notes', FileText],
            ['math', 'Maths', Calculator],
            ['time', 'Time', Clock3],
            ['files', 'Files', FolderOpen],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? 'on' : ''}
              onClick={() => setTab(id)}
            >
              <Icon size={15} aria-hidden /> {label}
            </button>
          ))}
        </nav>

        <div className="ot-body">
          {tab === 'notes' && (
            <>
              <form className="ot-card" onSubmit={(e) => void saveNote(e)}>
                <label htmlFor="ot-note">Quick note</label>
                <textarea
                  id="ot-note"
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Kal 10 baje meeting…"
                  rows={3}
                />
                <button type="submit" className="ot-btn primary" disabled={!noteText.trim()}>
                  <Save size={15} aria-hidden /> Save note
                </button>
              </form>
              <div className="ot-card">
                <label>Saved notes ({notes.length})</label>
                {notes.length === 0 && <p className="ot-empty">Koi note nahi. Upar likh kar save karo.</p>}
                {notes.map((n) => (
                  <div key={n.id} className="ot-row">
                    <span>
                      <b>{short(n.title, 60)}</b>
                      <small>{short(n.body, 140)}</small>
                    </span>
                    <button type="button" className="ot-ico sm" onClick={() => void removeNote(n.id)} aria-label="Delete note">
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'math' && (
            <>
              <form className="ot-card" onSubmit={runMath}>
                <label htmlFor="ot-math">Calculate offline</label>
                <div className="ot-inline">
                  <input
                    id="ot-math"
                    value={mathIn}
                    onChange={(e) => setMathIn(e.target.value)}
                    placeholder="12 into 8, 15% of 200, (4+6)/2…"
                    autoComplete="off"
                  />
                  <button type="submit" className="ot-btn primary" disabled={!mathIn.trim()}>
                    <Calculator size={15} aria-hidden /> =
                  </button>
                </div>
                {mathOut && <p className="ot-out">{mathOut}</p>}
              </form>
              <div className="ot-card">
                <label>Try</label>
                <div className="ot-chips">
                  {['2 plus 2 kitna hai', '15% of 200', '25 ka 10 percent', '12 into 8', '100 divide by 4'].map((q) => (
                    <button key={q} type="button" className="ot-chip" onClick={() => setMathIn(q)}>
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'time' && (
            <div className="ot-card center">
              <Clock3 size={28} aria-hidden />
              <p className="ot-clock">{clockLabel(now)}</p>
              <p className="ot-out">{timeReply(now, 'date', 'hi')}</p>
              <p className="ot-empty">{timeReply(now, 'time', 'en')}</p>
            </div>
          )}

          {tab === 'files' && (
            <>
              <form className="ot-card" onSubmit={(e) => void saveFile(e)}>
                <label htmlFor="ot-fname">New text file (app-private vault)</label>
                <div className="ot-inline">
                  <input
                    id="ot-fname"
                    value={fileName}
                    onChange={(e) => setFileName(e.target.value)}
                    placeholder="notes.txt"
                    autoComplete="off"
                  />
                  <button type="submit" className="ot-btn primary">
                    <Save size={15} aria-hidden /> Save
                  </button>
                </div>
                <textarea
                  value={fileText}
                  onChange={(e) => setFileText(e.target.value)}
                  placeholder="File content…"
                  rows={2}
                  aria-label="File content"
                />
              </form>
              <div className="ot-card">
                <div className="ot-row">
                  <label>Offline files ({files.length})</label>
                  <button type="button" className="ot-btn sm" onClick={() => void undoDelete()}>
                    <RotateCcw size={13} aria-hidden /> Undo delete
                  </button>
                </div>
                {files.length === 0 && <p className="ot-empty">Vault khali hai. Upar ek text file save karo.</p>}
                {files.map((f) => (
                  <div key={f.name} className="ot-file">
                    <span>
                      <b>{f.name}</b>
                      <small>
                        {f.type} · {formatBytes(f.size)}
                        {f.compressed ? ' · gz' : ''}
                      </small>
                    </span>
                    <div className="ot-actions">
                      <button type="button" className="ot-ico sm" onClick={() => void openFile(f.name)} aria-label={`Open ${f.name}`}>
                        <Eye size={15} />
                      </button>
                      <button type="button" className="ot-ico sm" onClick={() => void detailsFile(f.name)} aria-label={`Details ${f.name}`}>
                        <Info size={15} />
                      </button>
                      {!f.compressed && (
                        <button type="button" className="ot-ico sm" onClick={() => void compressFile(f.name)} aria-label={`Compress ${f.name}`}>
                          <Minimize2 size={15} />
                        </button>
                      )}
                      <button type="button" className="ot-ico sm" onClick={() => void deleteFile(f.name)} aria-label={`Delete ${f.name}`}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
                {filePreview && <pre className="ot-preview">{filePreview}</pre>}
                {fileDetails && <p className="ot-out">{fileDetails}</p>}
              </div>
            </>
          )}
        </div>

        {status && (
          <footer className="ot-status" role="status">
            {status}
          </footer>
        )}
      </section>
    </div>
  );
}

const OT_CSS = `
.ot-scrim{position:absolute!important;inset:0;z-index:8;display:flex;align-items:flex-end;background:rgba(0,0,0,.64);animation:jv-fade .2s}
.ot{display:flex;flex-direction:column;width:100%;height:86dvh;border-radius:30px 30px 0 0;background:linear-gradient(180deg,#10141b,#070a0f);color:#f4f8ff;
  box-shadow:0 -1px 0 rgba(255,255,255,.12),0 -20px 60px rgba(0,0,0,.6);animation:ph-rise .36s cubic-bezier(.2,.9,.25,1);font-family:"Geist Variable",Roboto,system-ui,sans-serif;overflow:hidden}
.ot-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 16px 10px 20px}
.ot-head b{display:block;font-size:14px;letter-spacing:.24em;color:var(--acc,#22e6ff)}
.ot-head span{display:block;margin-top:3px;font-size:12px;color:#9fb3c8}
.ot-tabs{display:flex;gap:6px;margin:0 16px 10px;padding:4px;border-radius:24px;background:rgba(255,255,255,.06)}
.ot-tabs button{flex:1;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:42px;border:0;border-radius:20px;background:none;color:#9fb3c8;font:500 13px "Geist Variable",sans-serif}
.ot-tabs button.on{background:var(--acc,#22e6ff);color:#031017;font-weight:600}
.ot-body{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:2px 16px 16px}
.ot-card{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:18px;background:rgba(255,255,255,.045);box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}
.ot-card label{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#9fb3c8}
.ot-card.center{align-items:center;text-align:center;padding:24px 12px;color:var(--acc,#22e6ff)}
.ot-clock{margin:4px 0 0;font-size:34px;letter-spacing:.04em;color:#fff}
.ot-card textarea,.ot-card input{width:100%;box-sizing:border-box;border:1px solid rgba(255,255,255,.12);border-radius:12px;background:#0b1017;color:#fff;font:400 15px "Geist Variable",sans-serif;padding:10px 12px}
.ot-card textarea{resize:vertical;min-height:62px}
.ot-card input{height:44px}
.ot-inline{display:flex;gap:8px}.ot-inline input{flex:1;min-width:0}
.ot-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:44px;padding:0 14px;border:0;border-radius:22px;background:rgba(255,255,255,.1);color:#fff;font:500 14px "Geist Variable",sans-serif;white-space:nowrap}
.ot-btn.primary{background:var(--acc,#22e6ff);color:#031017;font-weight:600}
.ot-btn.sm{height:34px;padding:0 10px;font-size:12px}
.ot-btn:disabled{opacity:.45}
.ot-ico{display:grid;place-items:center;width:40px;height:40px;border:0;border-radius:50%;background:rgba(255,255,255,.08);color:#fff}
.ot-ico.sm{width:34px;height:34px;flex:none}
.ot-row{display:flex;align-items:center;justify-content:space-between;gap:10px}
.ot-row>span{min-width:0;display:flex;flex-direction:column;gap:2px}
.ot-row b,.ot-file b{font-size:14px;font-weight:500;overflow-wrap:anywhere}
.ot-row small,.ot-file small{font-size:12px;color:#9fb3c8;overflow-wrap:anywhere}
.ot-file{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid rgba(255,255,255,.07)}
.ot-file>span{min-width:0;display:flex;flex-direction:column;gap:2px}
.ot-actions{display:flex;gap:4px;flex:none}
.ot-out{margin:0;padding:10px 12px;border-radius:12px;background:rgba(34,230,255,.09);color:#dff8ff;font-size:14px;line-height:1.45;overflow-wrap:anywhere}
.ot-empty{margin:0;font-size:13px;color:#8ea3b8;line-height:1.45}
.ot-chips{display:flex;flex-wrap:wrap;gap:6px}
.ot-chip{border:1px solid rgba(255,255,255,.14);border-radius:16px;background:none;color:#dbe8f5;font:400 12px "Geist Variable",sans-serif;padding:7px 10px}
.ot-preview{margin:4px 0 0;padding:10px 12px;border-radius:12px;background:#060a0f;color:#dbe8f5;font:400 12px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:160px;overflow:auto}
.ot-status{flex:none;padding:10px 18px max(env(safe-area-inset-bottom),16px);border-top:1px solid rgba(255,255,255,.08);font-size:13px;color:#cfe6f5;background:rgba(5,8,12,.7)}
`;

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { BookOpen, Globe, Search, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { loadAgents, type AgentId } from '../lib/agents/registry';
import {
  KNOWLEDGE_CHANGED_EVENT,
  addKnowledgeDocument,
  clearKnowledgeSource,
  deleteKnowledgeChunk,
  extractTextFromPdfBytes,
  importWebsiteKnowledge,
  listKnowledgeChunks,
  searchKnowledgeContext,
  type KnowledgeChunk,
} from '../lib/knowledge/rag';
import { Section, msg } from './superagent/ui';

export function KnowledgeTrainerView() {
  const agents = loadAgents();
  const [chunks, setChunks] = useState<KnowledgeChunk[]>([]);
  const [assignAgent, setAssignAgent] = useState<AgentId | 'all'>('spidey');
  const [tags, setTags] = useState('');
  const [urlDraft, setUrlDraft] = useState('');
  const [urlTitle, setUrlTitle] = useState('');
  const [queryDraft, setQueryDraft] = useState('');
  const [searchResult, setSearchResult] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setChunks(await listKnowledgeChunks('', 120).catch(() => []));
  }, []);

  useEffect(() => {
    void load();
    const onCh = () => void load();
    window.addEventListener(KNOWLEDGE_CHANGED_EVENT, onCh);
    return () => window.removeEventListener(KNOWLEDGE_CHANGED_EVENT, onCh);
  }, [load]);

  const onFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setErr('');
    setNote('');
    try {
      let text = '';
      if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        text = await extractTextFromPdfBytes(bytes);
      } else {
        text = await file.text();
      }
      if (text.trim().length < 20) {
        throw new Error('Is PDF/file se text extract nahi hua (scanned image PDF OCR support nahi hai).');
      }
      const saved = await addKnowledgeDocument({
        title: file.name,
        source: file.name,
        text,
        tags: tags.trim() || 'pdf',
        agentId: assignAgent,
      });
      setNote(`Saved ${saved} searchable chunk(s) from "${file.name}" for ${assignAgent.toUpperCase()}.`);
      await load();
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const onImportUrl = async (e: FormEvent) => {
    e.preventDefault();
    const url = urlDraft.trim();
    if (!url) return;
    setBusy(true);
    setErr('');
    setNote('');
    try {
      const res = await importWebsiteKnowledge({
        url,
        title: urlTitle.trim() || undefined,
        tags: tags.trim() || 'web',
        agentId: assignAgent,
      });
      setNote(`Imported ${res.saved} chunk(s) from "${res.title}" for ${assignAgent.toUpperCase()}.`);
      setUrlDraft('');
      setUrlTitle('');
      await load();
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const testRagSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!queryDraft.trim()) return;
    const res = await searchKnowledgeContext(queryDraft.trim(), assignAgent, 900);
    setSearchResult(
      res.context
        ? `Sources: ${res.sources.join(', ')}\n\n${res.context}`
        : 'Koi matching chunk nahi mila.',
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Section
        title="Feed Knowledge Base (PDF / TXT / Website RAG)"
        hint="Apne PDFs, notes ya websites upload karo — saare relevant snippets automatically AI prompt me inject honge with Source tag."
      >
        <div className="sa-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="sa-row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <label style={{ fontSize: 11.5, flex: 1 }}>
              Assign Agent
              <select
                className="sa-in"
                style={{ width: '100%', marginTop: 3 }}
                value={assignAgent}
                onChange={(e) => setAssignAgent(e.target.value as AgentId | 'all')}
              >
                <option value="all">ALL 9 Agents</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 11.5, flex: 1 }}>
              Tags (optional)
              <input
                className="sa-in"
                style={{ width: '100%', marginTop: 3 }}
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="owasp, security, biz"
              />
            </label>
          </div>

          <label className="sa-btn primary sm" style={{ justifyContent: 'center', cursor: 'pointer' }}>
            <Upload size={13} aria-hidden /> {busy ? 'Processing…' : 'Upload PDF / TXT / MD File'}
            <input type="file" accept=".pdf,.txt,.md,application/pdf,text/plain" hidden disabled={busy} onChange={(e) => void onFilePick(e)} />
          </label>

          <form onSubmit={(e) => void onImportUrl(e)} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="sa-row" style={{ gap: 6 }}>
              <Globe size={14} aria-hidden />
              <input
                className="sa-in"
                style={{ flex: 1 }}
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder="https://example.com/guide"
              />
            </div>
            <div className="sa-row" style={{ gap: 6 }}>
              <input
                className="sa-in"
                style={{ flex: 1 }}
                value={urlTitle}
                onChange={(e) => setUrlTitle(e.target.value)}
                placeholder="Title (optional)"
              />
              <button type="submit" className="sa-btn sm" disabled={busy || !urlDraft.trim()}>
                Import URL
              </button>
            </div>
          </form>

          <div className="sa-row" style={{ opacity: 0.85, fontSize: 11 }}>
            <ShieldCheck size={13} aria-hidden />
            <span>Sentinel ON: Spidey generates checklists & defensive audits only — no unauthorized scans/exploits.</span>
          </div>
          {note && <p className="sa-ok">{note}</p>}
          {err && <p className="sa-err">{err}</p>}
        </div>
      </Section>

      <Section title="Test Instant RAG Recall">
        <form onSubmit={(e) => void testRagSearch(e)} className="sa-row" style={{ gap: 6 }}>
          <input
            className="sa-in"
            style={{ flex: 1 }}
            value={queryDraft}
            onChange={(e) => setQueryDraft(e.target.value)}
            placeholder="e.g. OWASP checklist ya tool steps"
          />
          <button type="submit" className="sa-btn sm">
            <Search size={12} aria-hidden /> Search
          </button>
        </form>
        {searchResult && (
          <pre style={{ fontSize: 11, whiteSpace: 'pre-wrap', opacity: 0.88, background: 'rgba(255,255,255,0.04)', padding: 8, borderRadius: 8 }}>
            {searchResult}
          </pre>
        )}
      </Section>

      <Section title={`Saved Knowledge Chunks (${chunks.length})`}>
        {chunks.length > 0 && (
          <button type="button" className="sa-btn sm danger" onClick={() => void clearKnowledgeSource('')}>
            <Trash2 size={11} aria-hidden /> Clear All Chunks
          </button>
        )}
        {!chunks.length ? (
          <small style={{ opacity: 0.65 }}>
            <BookOpen size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            Abhi koi document trained nahi hai. PDF upload karo ya Website URL import karo.
          </small>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 340, overflowY: 'auto' }}>
            {chunks.map((c) => (
              <div key={c.id} className="sa-card" style={{ padding: '7px 10px' }}>
                <div className="sa-row" style={{ justifyContent: 'space-between' }}>
                  <small>
                    <b style={{ color: '#22e6ff' }}>{c.agentId.toUpperCase()}</b> · {c.title}
                  </small>
                  <button type="button" className="sa-btn sm danger" onClick={() => void deleteKnowledgeChunk(c.id)}>
                    <Trash2 size={11} />
                  </button>
                </div>
                <small style={{ display: 'block', opacity: 0.78, marginTop: 2 }}>{c.content.slice(0, 180)}…</small>
              </div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}

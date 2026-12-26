import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Film, Lock, Play, Send, Sparkles } from 'lucide-react';
import {
  CONTENT_PIPELINE_EVENT,
  TOPIC_SOURCE_LABELS,
  listContentDrafts,
  loadContentPipelineConfig,
  runDailyContentPipeline,
  saveContentPipelineConfig,
  type ContentDraftPackage,
  type ContentPipelineConfig,
  type ContentTopicSource,
} from '../lib/social/contentPipeline';
import {
  getInstagramGraphConfig,
  publishInstagramReelViaGraph,
  setInstagramGraphConfig,
} from '../lib/social/instagramGraph';
import { formatRoutineTime, saveRoutine } from '../lib/routines/scheduler';
import { UltronAutomation } from '../plugins/automation';
import { Section, Toggle, msg } from './superagent/ui';

const PIPELINE_ROUTINE_ID = 'daily-content-pipeline';

/**
 * Daily Autonomous Content-to-Instagram Pipeline card:
 *  - Toggle: Auto Daily Reel Idea & Draft (AlarmManager daily schedule)
 *  - Topic sources: "Jarvis kaise banaye", "Game kaise banaye", "AI story / kahani", custom
 *  - Exact Gemini Notebook navigation (`Notebooks -> J.A.R.V.I.S`)
 *  - Encrypted Instagram Graph API Settings (Android Keystore via SecureKeys)
 *  - Latest ready-to-post asset package preview + Sentinel-gated Graph publish
 */
export function DailyContentPipelineCard() {
  const [cfg, setCfg] = useState<ContentPipelineConfig>(loadContentPipelineConfig);
  const [drafts, setDrafts] = useState<ContentDraftPackage[]>(() => listContentDrafts(5));
  const [igIdDraft, setIgIdDraft] = useState('');
  const [igTokenDraft, setIgTokenDraft] = useState('');
  const [hasIgId, setHasIgId] = useState(false);
  const [hasIgToken, setHasIgToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  const sync = useCallback(async () => {
    setCfg(loadContentPipelineConfig());
    setDrafts(listContentDrafts(5));
    const ig = await getInstagramGraphConfig().catch(() => ({ businessAccountId: '', accessToken: '' }));
    setHasIgId(!!ig.businessAccountId);
    setHasIgToken(!!ig.accessToken);
  }, []);

  useEffect(() => {
    void sync();
    const onEv = () => void sync();
    window.addEventListener(CONTENT_PIPELINE_EVENT, onEv);
    return () => window.removeEventListener(CONTENT_PIPELINE_EVENT, onEv);
  }, [sync]);

  const scheduleOrUpdate = async (patch: Partial<ContentPipelineConfig>) => {
    const next = saveContentPipelineConfig(patch);
    setCfg(next);
    const topicLabel =
      next.topicSource === 'custom' && next.customTopic
        ? next.customTopic
        : TOPIC_SOURCE_LABELS[next.topicSource];
    try {
      await saveRoutine({
        id: PIPELINE_ROUTINE_ID,
        label: `Daily Content Pipeline (${formatRoutineTime(next.hour, next.minute)})`,
        command: `daily content pipeline chalao ${topicLabel}`,
        hour: next.hour,
        minute: next.minute,
        recurrence: 'daily',
        enabled: next.enabled,
        steps: [
          { agent: 'thunder', action: `Gemini Notebooks -> ${next.notebookTitle} (${topicLabel})` },
          { agent: 'spider', action: 'Stage Reel + caption on Instagram / Graph API' },
          { agent: 'emerald', action: 'Sentinel approval gate before publish' },
        ],
      });
      if (patch.enabled !== undefined) {
        setNote(
          next.enabled
            ? `Auto Daily Reel Idea & Draft ON (${formatRoutineTime(next.hour, next.minute)} daily).`
            : 'Auto Daily Reel Idea & Draft paused.',
        );
      }
    } catch {
      /* browser preview */
    }
  };

  const saveIgCreds = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const patch: { businessAccountId?: string; accessToken?: string } = {};
      if (igIdDraft.trim()) patch.businessAccountId = igIdDraft.trim();
      if (igTokenDraft.trim()) patch.accessToken = igTokenDraft.trim();
      await setInstagramGraphConfig(patch);
      setIgIdDraft('');
      setIgTokenDraft('');
      await sync();
      setNote('Instagram Graph API credentials Android Keystore me encrypted save ho gaye.');
    } catch (ex) {
      setErr(msg(ex));
    }
  };

  const clearIgCreds = async () => {
    await setInstagramGraphConfig({ businessAccountId: '', accessToken: '' });
    await sync();
    setNote('Instagram Graph API credentials clear kar diye.');
  };

  const runNow = async () => {
    setBusy(true);
    setErr('');
    setNote('Starting Daily Content Pipeline…');
    try {
      const res = await runDailyContentPipeline({ onStatus: (s) => setNote(s) });
      setNote(res.text);
      setDrafts(listContentDrafts(5));
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const openNotebookOnly = async () => {
    setBusy(true);
    setErr('');
    setNote(`Opening Gemini → Notebooks → ${cfg.notebookTitle}…`);
    try {
      const res = await UltronAutomation.openGeminiNotebook({ notebookTitle: cfg.notebookTitle });
      setNote(
        res.notebookFound
          ? `Opened ${cfg.notebookTitle} notebook in Gemini!`
          : `Gemini khol diya — left drawer me Notebooks → ${cfg.notebookTitle} tap karo.`,
      );
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const publishDraft = async (d: ContentDraftPackage) => {
    setBusy(true);
    setErr('');
    try {
      const pub = await publishInstagramReelViaGraph({
        videoUrl: d.publicVideoUrl || cfg.publicVideoUrl,
        caption: `${d.caption}\n\n${d.hashtags}`,
        onStatus: (s) => setNote(s),
      });
      setNote(`Published via Graph API! Media ID: ${pub.mediaId}`);
    } catch (ex) {
      setErr(msg(ex));
    } finally {
      setBusy(false);
    }
  };

  const latest = drafts[0];

  return (
    <Section
      title="Daily Content Pipeline (J.A.R.V.I.S Notebook → Instagram)"
      hint="Gemini Notebooks → J.A.R.V.I.S se daily Reel idea, title, Hinglish caption, hashtags & video prompt package karke SQLite + Drive /Jarvis-Brain/Content/ me save karta hai."
    >
      <div className="sa-card hot" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        <Toggle
          checked={cfg.enabled}
          onChange={(on) => void scheduleOrUpdate({ enabled: on })}
          label="Auto Daily Reel Idea & Draft"
          hint={`Daily at ${formatRoutineTime(cfg.hour, cfg.minute)} · Notebook: ${cfg.notebookTitle}`}
        />

        <div className="sa-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
            Daily Time
            <input
              type="time"
              className="sa-in"
              value={`${String(cfg.hour).padStart(2, '0')}:${String(cfg.minute).padStart(2, '0')}`}
              onChange={(e) => {
                const [hh, mm] = e.target.value.split(':').map(Number);
                if (Number.isFinite(hh) && Number.isFinite(mm)) {
                  void scheduleOrUpdate({ hour: hh, minute: mm });
                }
              }}
            />
          </label>
          <select
            className="sa-in"
            value={cfg.topicSource}
            onChange={(e) => void scheduleOrUpdate({ topicSource: e.target.value as ContentTopicSource })}
          >
            <option value="jarvis_build">{TOPIC_SOURCE_LABELS.jarvis_build}</option>
            <option value="game_build">{TOPIC_SOURCE_LABELS.game_build}</option>
            <option value="ai_story">{TOPIC_SOURCE_LABELS.ai_story}</option>
            <option value="custom">Custom Topic…</option>
          </select>
        </div>

        {cfg.topicSource === 'custom' && (
          <input
            type="text"
            className="sa-in"
            placeholder="Custom topic (e.g. Android AI hacks)"
            value={cfg.customTopic}
            onChange={(e) => setCfg(saveContentPipelineConfig({ customTopic: e.target.value }))}
          />
        )}

        <div className="sa-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input
            type="text"
            className="sa-in"
            style={{ flex: 1, minWidth: 130 }}
            placeholder="Local .mp4 path (optional)"
            value={cfg.videoPath}
            onChange={(e) => setCfg(saveContentPipelineConfig({ videoPath: e.target.value }))}
          />
          <input
            type="url"
            className="sa-in"
            style={{ flex: 1, minWidth: 150 }}
            placeholder="Public HTTPS .mp4 URL (Graph API)"
            value={cfg.publicVideoUrl}
            onChange={(e) => setCfg(saveContentPipelineConfig({ publicVideoUrl: e.target.value }))}
          />
        </div>

        <div className="sa-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="sa-btn primary sm" disabled={busy} onClick={() => void runNow()}>
            <Play size={13} aria-hidden /> {busy ? 'Running…' : 'Run Pipeline Now'}
          </button>
          <button type="button" className="sa-btn sm" disabled={busy} onClick={() => void openNotebookOnly()}>
            <BookOpen size={13} aria-hidden /> Open {cfg.notebookTitle} Notebook
          </button>
        </div>

        {/* Encrypted Instagram Graph API Settings */}
        <form
          onSubmit={(e) => void saveIgCreds(e)}
          style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, opacity: 0.9 }}>
            <Lock size={12} aria-hidden />
            <b>Instagram Graph API (Optional Official Auto-Post)</b>
            <span className={hasIgId && hasIgToken ? 'sa-badge on' : 'sa-badge'} style={{ fontSize: 9.5 }}>
              {hasIgId && hasIgToken ? 'KEYSTORE READY' : 'APP FALLBACK'}
            </span>
          </div>
          <input
            type="password"
            className="sa-in"
            placeholder={hasIgId ? 'Replace Instagram Business Account ID' : 'Instagram Business Account ID'}
            value={igIdDraft}
            onChange={(e) => setIgIdDraft(e.target.value)}
          />
          <input
            type="password"
            className="sa-in"
            placeholder={hasIgToken ? 'Replace Meta Access Token' : 'Meta Graph Access Token'}
            value={igTokenDraft}
            onChange={(e) => setIgTokenDraft(e.target.value)}
          />
          <Toggle
            checked={cfg.autoPublishGraph}
            onChange={(on) => setCfg(saveContentPipelineConfig({ autoPublishGraph: on }))}
            label="Autonomous Graph API Publish"
            hint="Default OFF (Sentinel pauses for approval before public Reel publish)."
          />
          <div className="sa-row" style={{ gap: 6 }}>
            <button type="submit" className="sa-btn sm" disabled={!igIdDraft.trim() && !igTokenDraft.trim()}>
              Save to Keystore
            </button>
            {(hasIgId || hasIgToken) && (
              <button type="button" className="sa-btn sm danger" onClick={() => void clearIgCreds()}>
                Clear Keys
              </button>
            )}
          </div>
        </form>

        {note && <p className="sa-ok" style={{ margin: 0 }}>{note}</p>}
        {err && <p className="sa-err" style={{ margin: 0 }}>{err}</p>}

        {latest && (
          <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8, fontSize: 11.5 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <Film size={13} aria-hidden />
              <b>Latest Draft: {latest.title}</b>
              <span className="sa-badge on" style={{ fontSize: 9 }}>{(latest.status ?? 'draft').toUpperCase()}</span>
            </div>
            <div style={{ opacity: 0.85, whiteSpace: 'pre-wrap' }}>
              <b>Prompt:</b> {(typeof latest.videoPrompt === 'string' ? latest.videoPrompt : '').slice(0, 180)}
              {'\n'}
              <b>Caption:</b> {(typeof latest.caption === 'string' ? latest.caption : '').slice(0, 160)} {latest.hashtags ?? ''}
            </div>
            <div style={{ opacity: 0.68, marginTop: 3 }}>
              <Sparkles size={11} aria-hidden style={{ verticalAlign: -1 }} />{' '}
              Notebook: {latest.notebookFound ? 'Matched' : 'AI fallback'} · Drive:{' '}
              {latest.driveUploaded ? 'Synced (/Jarvis-Brain/Content/)' : 'Local SQLite only'}
              {latest.videoPath ? ` · Video: ${latest.videoPath}` : ''}
            </div>
            {hasIgId && hasIgToken && (latest.publicVideoUrl || cfg.publicVideoUrl) && latest.status !== 'published' && (
              <button
                type="button"
                className="sa-btn sm primary"
                style={{ marginTop: 6 }}
                disabled={busy}
                onClick={() => void publishDraft(latest)}
              >
                <Send size={12} aria-hidden /> Approve & Publish Reel (Graph)
              </button>
            )}
          </div>
        )}
      </div>
    </Section>
  );
}

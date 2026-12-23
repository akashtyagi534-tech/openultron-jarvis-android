/**
 * Instagram Growth Studio Card (13 MIT Skills + 26 Hooks + Real Video Pipeline).
 * Adapted from https://github.com/Jakeschincariol/instagram-agent-skill (MIT License).
 * Mounted inside `PersonalTab.tsx` -> `Social Ops`. Zero new Android permissions.
 */
import { useEffect, useState } from 'react';
import { Clapperboard, Film, Sparkles, Wand2 } from 'lucide-react';
import { bi, useLang } from '../lib/i18n';
import { HOOK_FORMULAS, scoreHook, type HookScore } from '../lib/social/igHooks';
import {
  IG_SKILLS,
  PROFILE_RUBRIC,
  detectAiSlop,
  lintCaption,
  runIgSkill,
  splitReelIntoScenes,
  type IgSkillId,
  type SplitReelPackage,
} from '../lib/social/igSkills';
import {
  generateVideoViaApi,
  getVideoGenConfig,
  runPhoneVideoFallback,
  saveVideoGenConfig,
  type VideoGenConfig,
  type VideoGenProvider,
} from '../lib/social/videoGenerator';
import { runDailyContentPipeline } from '../lib/social/contentPipeline';
import { ConfirmButton, CopyBtn, Section, msg } from './superagent/ui';

export function InstagramGrowthStudioCard() {
  useLang();
  const [skillId, setSkillId] = useState<IgSkillId>('ig-reel');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [slopScore, setSlopScore] = useState<number | null>(null);
  const [hookTest, setHookTest] = useState('');
  const [hookScore, setHookScore] = useState<HookScore | null>(null);
  const [showHooks, setShowHooks] = useState(false);
  const [showRubric, setShowRubric] = useState(false);
  const [scenesPkg, setScenesPkg] = useState<SplitReelPackage | null>(null);

  // Step C Video Gen config (Keystore)
  const [vCfg, setVCfg] = useState<VideoGenConfig>({ provider: 'veo', endpoint: '', hasKey: false });
  const [vKeyDraft, setVKeyDraft] = useState('');
  const [vEpDraft, setVEpDraft] = useState('');
  const [vProvDraft, setVProvDraft] = useState<VideoGenProvider>('veo');

  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    void getVideoGenConfig().then((c) => {
      setVCfg(c);
      setVProvDraft(c.provider);
      setVEpDraft(c.endpoint);
    });
  }, []);

  const activeSkill = IG_SKILLS.find((s) => s.id === skillId) ?? IG_SKILLS[0];
  const captionLint = input.trim() ? lintCaption(input) : null;
  const offlineSlop = output.trim() ? detectAiSlop(output) : null;

  const executeSkill = async () => {
    setBusy(true);
    setErr('');
    setNote('');
    try {
      const r = await runIgSkill(skillId, input);
      setOutput(r.output);
      setSlopScore(r.slopScore ?? null);
      if (skillId === 'ig-reel') {
        setScenesPkg(splitReelIntoScenes(r.output, input || 'AI Reel'));
      }
      setNote(`Ran ${r.skill.command} (Human score: ${r.slopScore ?? '?'}/100).`);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const saveVideoSettings = async () => {
    setErr('');
    try {
      await saveVideoGenConfig({
        provider: vProvDraft,
        endpoint: vEpDraft,
        ...(vKeyDraft.trim() ? { apiKey: vKeyDraft.trim() } : {}),
      });
      setVKeyDraft('');
      const refreshed = await getVideoGenConfig();
      setVCfg(refreshed);
      setNote(`Video Gen configured: ${refreshed.provider.toUpperCase()} (${refreshed.hasKey ? 'Key saved in Keystore' : 'No key — fallback mode'}).`);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const runVideoCreation = async () => {
    setErr('');
    const pkg = scenesPkg ?? splitReelIntoScenes(output || input || 'Jarvis builds an AI reel', input || 'AI Reel');
    setScenesPkg(pkg);
    setBusy(true);
    try {
      const res = vCfg.hasKey
        ? await generateVideoViaApi(pkg.scenes, { topic: input || 'AI Reel', audioCue: pkg.audioCue, onStatus: setNote })
        : await runPhoneVideoFallback(pkg.scenes, { topic: input || 'AI Reel', audioCue: pkg.audioCue, onStatus: setNote });
      setNote(res.note);
    } catch (e) {
      setErr(`${msg(e)} — switching tip: clear API key or tap fallback.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title={bi('Instagram Growth Studio (13 Skills + 26 Hooks + Video Pipeline)', 'Instagram Growth Studio (13 Skills + Video Pipeline)')}
      hint={bi(
        'Voice triggers: "reel script likho", "viral hook banao", "weekly instagram plan banao", "profile audit karo", "comment ka reply do". Adapted from instagram-agent-skill (MIT License).',
        '13 IG Skills + 26 Hook Formulas + Step A Scene Split → Step B Notebook/Drive → Step C API/Gemini fallback → Step D Sentinel-gated Graph API v21.0.',
      )}
    >
      <div className="sa-card">
        <div className="sa-chips">
          {IG_SKILLS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={skillId === s.id ? 'sa-chip on' : 'sa-chip'}
              onClick={() => setSkillId(s.id)}
            >
              {s.command}
            </button>
          ))}
        </div>

        <p className="sa-hint" style={{ fontSize: 11 }}>
          <b>{activeSkill.name}:</b> {activeSkill.description} <i>({activeSkill.hinglishHint})</i>
          {activeSkill.requiresSentinelConfirm ? ' · Sentinel draft-only' : ''}
        </p>

        <textarea
          className="sa-in"
          rows={3}
          placeholder={`Input for ${activeSkill.command} (topic, caption, comments, insights, or profile)…`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <div className="sa-row">
          <button type="button" className="sa-btn sm primary" disabled={busy} onClick={() => void executeSkill()}>
            <Sparkles size={13} aria-hidden /> {busy ? 'Working…' : `Run ${activeSkill.command}`}
          </button>
          <button type="button" className="sa-btn sm" onClick={() => setScenesPkg(splitReelIntoScenes(output || input, input || 'AI Reel'))}>
            <Clapperboard size={13} aria-hidden /> Split 3–4 Scenes
          </button>
          <button type="button" className="sa-btn sm" onClick={() => setShowHooks((v) => !v)}>
            {showHooks ? 'Hide 26 Hooks' : '26 Hook Formulas'}
          </button>
          <button type="button" className="sa-btn sm" onClick={() => setShowRubric((v) => !v)}>
            {showRubric ? 'Hide Rubric' : 'Profile 100pt'}
          </button>
        </div>

        {skillId === 'ig-caption' && captionLint && (
          <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>Feed Cut Preview (first 125 chars):</b> "{captionLint.visible125}"{captionLint.hiddenTail ? '… more' : ''}
            <div>Hashtags: {captionLint.hashtagCount}</div>
            {captionLint.warnings.map((w, i) => <div key={i} className="sa-err">⚠ {w}</div>)}
          </div>
        )}

        {output && (
          <div className="sa-card" style={{ padding: 8 }}>
            <div className="sa-item-head">
              <small><b>Output {slopScore !== null ? `(Human ${slopScore}/100)` : ''}</b></small>
              <div className="sa-row">
                <button type="button" className="sa-btn sm" onClick={() => { if (offlineSlop) setOutput(offlineSlop.cleaned); }}>
                  <Wand2 size={11} aria-hidden /> De-Slop
                </button>
                <CopyBtn text={output} />
              </div>
            </div>
            <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11, maxHeight: 220, overflow: 'auto' }}>{output}</pre>
          </div>
        )}

        {showHooks && (
          <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <div className="sa-row">
              <input className="sa-in" placeholder="Test any hook line…" value={hookTest} onChange={(e) => setHookTest(e.target.value)} />
              <button type="button" className="sa-btn sm" onClick={() => setHookScore(scoreHook(hookTest))}>Score</button>
            </div>
            {hookScore && (
              <p className={hookScore.score >= 70 ? 'sa-ok' : 'sa-hint'}>
                Hook Score: <b>{hookScore.score}/100</b> {hookScore.checks.join(' · ')}
              </p>
            )}
            <div style={{ maxHeight: 160, overflow: 'auto', marginTop: 6 }}>
              {HOOK_FORMULAS.map((h) => (
                <div key={h.id} style={{ padding: '2px 0' }}>
                  <b>#{h.id} {h.name}:</b> {h.template} <i style={{ opacity: 0.7 }}>[{h.onScreen}]</i>
                </div>
              ))}
            </div>
          </div>
        )}

        {showRubric && (
          <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>12-Item Profile Rubric (100 points)</b>
            {PROFILE_RUBRIC.map((r) => (
              <div key={r.id}>• <b>{r.label} ({r.points}pt):</b> {r.tip}</div>
            ))}
          </div>
        )}

        <hr style={{ opacity: 0.15 }} />
        <small><b><Film size={12} aria-hidden /> Step C — Video Generation Engine (Path 1 API / Path 2 Phone Fallback)</b></small>
        <div className="sa-grid2">
          <select className="sa-select" value={vProvDraft} onChange={(e) => setVProvDraft(e.target.value as VideoGenProvider)}>
            <option value="veo">Google Veo (Gemini API — Paid)</option>
            <option value="kling">Kling (Custom REST Proxy)</option>
            <option value="runway">Runway (Custom REST Proxy)</option>
            <option value="custom">Custom MP4 Endpoint</option>
          </select>
          <input className="sa-in" type="password" placeholder={vCfg.hasKey ? 'Video API Key saved (replace)' : 'Video Gen API Key (opt)'} value={vKeyDraft} onChange={(e) => setVKeyDraft(e.target.value)} />
        </div>
        <input className="sa-in" placeholder="Custom REST endpoint (required for Kling/Runway/Custom)" value={vEpDraft} onChange={(e) => setVEpDraft(e.target.value)} />
        <div className="sa-row">
          <button type="button" className="sa-btn sm" onClick={() => void saveVideoSettings()}>Save Video Key</button>
          <button type="button" className="sa-btn sm primary" disabled={busy} onClick={() => void runVideoCreation()}>
            {vCfg.hasKey ? `Render via ${vCfg.provider.toUpperCase()} API` : 'Fallback: Send Scenes to Gemini App'}
          </button>
          <ConfirmButton
            className="sa-btn sm primary"
            label="Full Pipeline (A→D)"
            confirm="Confirm Run (Sentinel)"
            disabled={busy}
            onConfirm={() =>
              void runDailyContentPipeline({ topic: input || undefined, onStatus: setNote })
                .then((r) => { setNote(r.text); if (r.draft.scenes?.length) setScenesPkg({ scenes: r.draft.scenes, totalDurationSec: r.draft.scenes.length * 8, audioCue: r.draft.audioCue || '', hookFormulaName: r.draft.hookFormula || '' }); })
                .catch((e) => setErr(msg(e)))
            }
          />
        </div>

        {scenesPkg && (
          <div className="sa-card" style={{ padding: 8, fontSize: 11 }}>
            <b>Split Reel: {scenesPkg.scenes.length} × 8s = {scenesPkg.totalDurationSec}s · {scenesPkg.hookFormulaName}</b>
            <p className="sa-hint">Audio: {scenesPkg.audioCue}</p>
            {scenesPkg.scenes.map((sc) => (
              <div key={sc.index} style={{ marginTop: 4 }}>
                <b>Scene {sc.index} ({sc.timeRange}) [{sc.onScreenText}]:</b> {sc.visualPrompt}
              </div>
            ))}
          </div>
        )}

        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

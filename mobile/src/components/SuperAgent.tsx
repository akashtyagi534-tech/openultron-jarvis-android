/**
 * The Jarvis super-agent dashboard: seven mobile-only tabs in one bottom sheet.
 *
 *  - Voice Orb: hands-free loop (wake word), tap to talk, pending send/post
 *    confirmation, floating orb controls, TTS settings.
 *  - Agents & Pipeline: ElevenLabs multi-voice API key, 8 customizable agents,
 *    and interconnected handoff pipeline.
 *  - Routines: Daily / one-shot voice routines backed by SQLite + AlarmManager.
 *  - Notes & Brain: persistent memory vault (native SQLite on Android).
 *  - Apps & Workflows: six business workflow modules (SuperAgentApps.tsx).
 *  - Self-Upgrade: autonomous research -> Hindi report -> approval-gated draft
 *    PR / draft release (nothing merges or installs by itself).
 *  - Settings & Permissions: onboarding checklist, multi-key AI pool, web
 *    search, GitHub token, language, safety gate.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlarmClock,
  Boxes,
  Brain,
  CalendarDays,
  KeyRound,
  ListChecks,
  Mic,
  Network,
  Play,
  RefreshCw,
  Rocket,
  Settings2,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
  Volume2,
  Workflow,
} from 'lucide-react';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { bi, LANGS, setLang, useLang } from '../lib/i18n';
import { UltronAutomation, type AutomationStatus } from '../plugins/automation';
import { automationStatus, captureScreen } from '../lib/orchestrator';
import { voiceLoop, type JarvisStatus, type LoopState } from '../lib/voice/loop';
import {
  GITHUB_TOKEN_KEY,
  JARVIS_SETTINGS_EVENT,
  LISTEN_MODES,
  SEARCH_SECRET_KEY,
  getGithubBase,
  getGithubRepo,
  getSearchEndpoint,
  isRepoSlug,
  loadJarvisSettings,
  saveJarvisSettings,
  setGithubBase,
  setGithubRepo,
  setSearchEndpoint,
  type JarvisSettings,
  type ListenMode,
  type TtsLang,
} from '../lib/jarvis-settings';
import { THEMES, getTheme, themeVoiceLine, type ThemeId } from '../lib/themes';
import { sanitizeAssistantName } from '../lib/voice/fuzzy';
import { speakAsAgent } from '../lib/elevenlabs';
import { AiModelManagerCard } from './AiModelManagerCard';
import { MemoryManagerCard } from './MemoryManagerCard';
import { SelfUpgradeCenterCard } from './SelfUpgradeCenterCard';
import {
  EXTENDED_PREFS_EVENT,
  loadExtendedPrefs,
  saveExtendedPrefs,
  type ExtendedJarvisPrefs,
  type ShakeSensitivity,
} from '../lib/jarvis-prefs';
import { openJarvis, type JarvisTab } from '../lib/jarvis-nav';
import { SecureKeys } from '../lib/secure-keys';
import {
  clearMemories,
  forget,
  memoryStats,
  recall,
  remember,
  type Memory,
  type MemoryKind,
} from '../lib/memory/brain';
import { askRouted, loadPool, normalizePool, PROVIDERS, savePool, type PoolKey, type Provider } from '../lib/ai/router';
import {
  createUpgradePr,
  createUpgradeReleaseDraft,
  reportMarkdown,
  researchUpgrades,
  type ResearchReport,
} from '../lib/agent/research';
import { latestGitHubRelease, type GitHubRelease } from '../lib/updater';
import { AppsTab } from './SuperAgentApps';
import { DeviceTab } from './DeviceTab';
import { WorkIntelTab } from './WorkIntelTab';
import { PersonalTab } from './PersonalTab';
import { SecurityVisionTab } from './SecurityVisionTab';
import { EcosystemTab } from './EcosystemTab';
import { AgentsPipelineTab } from './AgentsPipelineTab';
import { LeadCallerTab } from './LeadCallerTab';
import { RoutinesTab } from './RoutinesTab';
import { ConfirmButton, CopyBtn, SA_CSS, Section, Toggle, msg, openLink, when } from './superagent/ui';

const TABS: Array<{ id: JarvisTab; en: string; hinglish: string; hi: string; Icon: typeof Mic }> = [
  { id: 'voice', en: 'Voice Orb', hinglish: 'Voice Orb', hi: 'वॉइस ऑर्ब', Icon: Mic },
  { id: 'agents', en: 'Agents', hinglish: 'Agents', hi: 'एजेंट्स', Icon: Workflow },
  { id: 'leads', en: 'Lead Caller', hinglish: 'Lead Caller', hi: 'लीड कॉलर', Icon: ListChecks },
  { id: 'routines', en: 'Routines', hinglish: 'Routines', hi: 'रूटीन', Icon: AlarmClock },
  { id: 'brain', en: 'Notes & Brain', hinglish: 'Notes & Brain', hi: 'नोट्स और दिमाग', Icon: Brain },
  { id: 'apps', en: 'Apps & Workflows', hinglish: 'Apps & Workflows', hi: 'ऐप्स और वर्कफ़्लो', Icon: Boxes },
  { id: 'device', en: 'Device & Files', hinglish: 'Device & Files', hi: 'डिवाइस और फ़ाइलें', Icon: Smartphone },
  { id: 'intel', en: 'Tasks & Dev', hinglish: 'Tasks & Dev', hi: 'टास्क और डेव', Icon: ListChecks },
  { id: 'personal', en: 'Life & Rules', hinglish: 'Life & Rules', hi: 'लाइफ और रूल्स', Icon: CalendarDays },
  { id: 'security', en: 'Vision & Security', hinglish: 'Vision & Security', hi: 'विज़न और सुरक्षा', Icon: ShieldCheck },
  { id: 'ecosystem', en: 'Ecosystem', hinglish: 'Ecosystem', hi: 'इकोसिस्टम', Icon: Network },
  { id: 'upgrade', en: 'Self-Upgrade', hinglish: 'Self-Upgrade', hi: 'सेल्फ-अपग्रेड', Icon: Rocket },
  { id: 'settings', en: 'Settings & Permissions', hinglish: 'Settings & Permissions', hi: 'सेटिंग्स और अनुमतियाँ', Icon: Settings2 },
];

export function SuperAgent({ tab, onTab }: { tab: JarvisTab; onTab: (t: JarvisTab) => void }) {
  useLang();
  return (
    <div className="sa">
      <style>{SA_CSS}</style>
      <nav className="sa-tabs" role="tablist" aria-label="Jarvis">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'on' : ''}
            onClick={() => onTab(t.id)}
          >
            <t.Icon size={15} aria-hidden /> {bi(t.en, t.hinglish, t.hi)}
          </button>
        ))}
      </nav>
      <div role="tabpanel" aria-label={bi('Jarvis panel', 'Jarvis panel')}>
        {tab === 'voice' && <VoiceTab />}
        {tab === 'agents' && <AgentsPipelineTab />}
        {tab === 'leads' && <LeadCallerTab />}
        {tab === 'routines' && <RoutinesTab />}
        {tab === 'brain' && <BrainTab />}
        {tab === 'apps' && <AppsTab />}
        {tab === 'device' && <DeviceTab />}
        {tab === 'intel' && <WorkIntelTab />}
        {tab === 'personal' && <PersonalTab />}
        {tab === 'security' && <SecurityVisionTab />}
        {tab === 'ecosystem' && <EcosystemTab />}
        {tab === 'upgrade' && <UpgradeTab />}
        {tab === 'settings' && <SettingsTab />}
      </div>
    </div>
  );
}

// ================================================================ Onboarding
type MicState = 'granted' | 'denied' | 'prompt' | 'unknown';

/** Guided checklist: used in Settings & Permissions and in the main Settings drawer. */
export function OnboardingChecklist() {
  useLang();
  const [status, setStatus] = useState<AutomationStatus | null>(null);
  const [orb, setOrb] = useState<{ permission: boolean; running: boolean; accessibility?: boolean } | null>(null);
  const [batteryOk, setBatteryOk] = useState<boolean>(false);
  const [poolCount, setPoolCount] = useState<number | null>(null);
  const [mic, setMic] = useState<MicState>('unknown');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    setErr('');
    const [st, ob, bat, pool] = await Promise.all([
      automationStatus().catch(() => null),
      UltronAutomation.orbStatus().catch(() => null),
      UltronAutomation.batteryOptStatus().catch(() => null),
      loadPool().catch(() => [] as PoolKey[]),
    ]);
    setStatus(st);
    setOrb(ob);
    setBatteryOk(!!bat?.ignoring);
    setPoolCount(pool.length);
    try {
      const p = await SpeechRecognition.checkPermissions();
      setMic(p.speechRecognition === 'granted' ? 'granted' : p.speechRecognition === 'denied' ? 'denied' : 'prompt');
    } catch {
      setMic('unknown');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const askMic = async () => {
    setErr('');
    setNote('');
    try {
      const r = await SpeechRecognition.requestPermissions();
      setMic(r.speechRecognition === 'granted' ? 'granted' : r.speechRecognition === 'denied' ? 'denied' : 'prompt');
    } catch (e) {
      setErr(msg(e));
    }
  };

  const testScreen = async () => {
    setErr('');
    setNote('');
    try {
      const shot = await captureScreen();
      setNote(
        bi(
          `Screen capture OK: ${shot.text.length} characters read on-device.`,
          `Screen capture OK: ${shot.text.length} characters on-device padhe.`,
        ),
      );
    } catch (e) {
      setErr(msg(e));
    }
  };

  const steps: Array<{ id: string; done: boolean; title: string; hint: string; label: string; onPress: () => void }> = [
    {
      id: 'ai',
      done: !!poolCount,
      title: bi('Add an AI key', 'Ek AI key add karo'),
      hint: bi('Key pool: Gemini, Groq, DeepSeek, OpenRouter, NVIDIA', 'Key pool: Gemini, Groq, DeepSeek, OpenRouter, NVIDIA'),
      label: poolCount ? bi('Manage keys', 'Keys manage karo') : bi('Open key pool', 'Key pool kholo'),
      onPress: () => openJarvis('settings'),
    },
    {
      id: 'notif',
      done: !!status?.notifications,
      title: bi('Notification access', 'Notification access'),
      hint: bi('Read WhatsApp / Gmail notifications aloud on request', 'Poochhne par WhatsApp / Gmail notifications bolke padho'),
      label: status?.notifications ? bi('Manage', 'Manage') : bi('Enable', 'On karo'),
      onPress: () => void UltronAutomation.openSettings({ what: 'notifications' }).catch((e) => setErr(msg(e))),
    },
    {
      id: 'access',
      done: !!status?.accessibility,
      title: bi('Accessibility service', 'Accessibility service'),
      hint: status?.accessibility
        ? status.cursor === false
          ? bi(
              `Screen control on, but floating arrow overlay failed: ${status.cursorError || 'unknown error'}. Tap Manage and re-enable Ultron.`,
              `Screen control on hai, par floating arrow overlay attach nahi hua: ${status.cursorError || 'unknown error'}. Manage tap karke Ultron dobara on karo.`,
            )
          : bi(
              'Screen reading, taps, typing, WhatsApp automation + floating arrow cursor',
              'Screen padhna, tap, type, WhatsApp automation + floating arrow cursor',
            )
        : bi('Screen reading, taps, typing, WhatsApp automation', 'Screen padhna, tap, type, WhatsApp automation'),
      label: status?.accessibility ? bi('Manage', 'Manage') : bi('Enable', 'On karo'),
      onPress: () => void UltronAutomation.openSettings({ what: 'accessibility' }).catch((e) => setErr(msg(e))),
    },
    {
      id: 'overlay',
      done: !!orb?.permission,
      title: bi('Display over other apps', 'Doosre apps ke upar dikhana'),
      hint: bi('Floating orb over WhatsApp / YouTube', 'WhatsApp / YouTube ke upar floating orb'),
      label: orb?.permission ? bi('Manage', 'Manage') : bi('Allow', 'Allow karo'),
      onPress: () => void UltronAutomation.openSettings({ what: 'overlay' }).catch((e) => setErr(msg(e))),
    },
    {
      id: 'mic',
      done: mic === 'granted',
      title: bi('Microphone', 'Microphone'),
      hint: bi('Hands-free listening and voice commands', 'Hands-free sunna aur voice commands'),
      label: mic === 'granted' ? bi('Allowed', 'Allowed') : bi('Allow', 'Allow karo'),
      onPress: () => void askMic(),
    },
    {
      id: 'battery',
      done: batteryOk,
      title: bi('Unrestricted background (Battery)', 'Background me zinda rakho (Battery)'),
      hint: bi('Allow Ignore Battery Optimizations so Android keeps Wake-Word & Orb alive after Home.', 'Battery optimization off karo taaki Home dabane par bhi Jarvis & Orb band na hon.'),
      label: batteryOk ? bi('Allowed', 'Allowed') : bi('Allow', 'Allow karo'),
      onPress: () => void UltronAutomation.openSettings({ what: 'battery' }).catch((e) => setErr(msg(e))),
    },
  ];

  const done = steps.filter((s) => s.done).length;

  return (
    <div className="sa">
      <style>{SA_CSS}</style>
      <div className="sa-progress">
        <span>
          {bi(`${done}/${steps.length} steps done`, `${done}/${steps.length} steps ho gaye`, `${done}/${steps.length} चरण पूरे`)}
        </span>
        <progress value={done} max={steps.length} />
      </div>
      <ul className="sa-steps">
        {steps.map((s) => (
          <li key={s.id} className={s.done ? 'sa-step done' : 'sa-step'}>
            <span className={s.done ? 'sa-dot on' : 'sa-dot'} />
            <div className="sa-step-text">
              <b>{s.title}</b>
              <small>{s.hint}</small>
            </div>
            <button type="button" className="sa-btn sm" onClick={s.onPress}>
              {s.label}
            </button>
          </li>
        ))}
      </ul>
      <div className="sa-row">
        <button type="button" className="sa-btn sm" onClick={() => void testScreen()}>
          <Play size={13} aria-hidden /> {bi('Test screen capture', 'Screen capture test karo')}
        </button>
        <button type="button" className="sa-btn sm" onClick={() => void refresh()}>
          <RefreshCw size={13} aria-hidden /> {bi('Refresh status', 'Status refresh karo')}
        </button>
      </div>
      {note && <p className="sa-ok">{note}</p>}
      {err && <p className="sa-err">{err}</p>}
      {done === steps.length && (
        <p className="sa-ok">
          {bi(
            'All set. Say "Jarvis …" or use the Voice Orb tab.',
            'Sab taiyaar! Ab bolo "Jarvis …" ya Voice Orb tab use karo.',
          )}
        </p>
      )}
    </div>
  );
}

// ================================================================== Voice Orb
function VoiceTab() {
  useLang();
  const [ls, setLs] = useState<LoopState>(() => voiceLoop.getState());
  const [status, setStatus] = useState<JarvisStatus | null>(null);
  const [orb, setOrb] = useState<{ permission: boolean; running: boolean; accessibility?: boolean } | null>(null);
  const [prefs, setPrefs] = useState<JarvisSettings>(loadJarvisSettings);
  const [nameDraft, setNameDraft] = useState(() => loadJarvisSettings().assistantName);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [bridgeOk, setBridgeOk] = useState(true);
  const turnsRef = useRef<HTMLDivElement>(null);

  useEffect(() => voiceLoop.subscribe(setLs), []);
  useEffect(() => {
    const sync = () => {
      const next = loadJarvisSettings();
      setPrefs(next);
      setNameDraft(next.assistantName);
    };
    window.addEventListener(JARVIS_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(JARVIS_SETTINGS_EVENT, sync);
  }, []);

  useEffect(() => {
    turnsRef.current?.scrollTo({ top: turnsRef.current.scrollHeight });
  }, [ls.turns.length]);

  const refresh = useCallback(async () => {
    const [st, ob] = await Promise.all([voiceLoop.refresh(), UltronAutomation.orbStatus().catch(() => null)]);
    setStatus(st);
    setOrb(ob);
    setBridgeOk(st !== null || ob !== null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const start = async () => {
    setErr('');
    setBusy('start');
    try {
      await voiceLoop.start(prefs.wakeWord);
      await refresh();
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy('');
    }
  };

  const stop = async () => {
    setErr('');
    setBusy('stop');
    try {
      await voiceLoop.stop();
      await refresh();
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy('');
    }
  };

  const changeWake = async (on: boolean) => {
    setPrefs(saveJarvisSettings({ wakeWord: on }));
    await voiceLoop.setWakeWord(on);
  };

  const changeTts = (ttsLang: TtsLang) => setPrefs(saveJarvisSettings({ ttsLang }));

  const saveName = async () => {
    const clean = sanitizeAssistantName(nameDraft);
    const next = saveJarvisSettings({ assistantName: clean });
    setPrefs(next);
    setNameDraft(next.assistantName);
    await voiceLoop.setAssistantName(next.assistantName);
  };

  const changeMode = async (mode: ListenMode) => {
    const next = saveJarvisSettings({ listenMode: mode });
    setPrefs(next);
    await voiceLoop.setListenMode(mode).catch((e) => setErr(msg(e)));
  };

  const activateTheme = async (id: ThemeId) => {
    const next = saveJarvisSettings({ theme: id });
    setPrefs(next);
    const theme = getTheme(next.theme);
    setErr('');
    await UltronAutomation.updateOverlay({
      title: next.assistantName,
      line: `${theme.name} active.`,
      color: theme.accent,
      visible: true,
    }).catch(() => undefined);
  };

  const hearTheme = async (id: ThemeId) => {
    const theme = getTheme(id);
    const line = themeVoiceLine(theme, prefs.assistantName);
    setErr('');
    setBusy(`voice-${id}`);
    try {
      await speakAsAgent(line, id, prefs.ttsLang);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy('');
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    setErr('');
    await voiceLoop.runText(t);
  };

  const talk = async () => {
    setErr('');
    try {
      await voiceLoop.pushToTalk();
    } catch (e) {
      setErr(msg(e));
    }
  };

  const toggleOrb = async () => {
    setErr('');
    setBusy('orb');
    try {
      if (orb?.running) await UltronAutomation.hideOrb();
      else await UltronAutomation.showOrb();
      await refresh();
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy('');
    }
  };

  const stateLabel = {
    off: bi('Off', 'Band'),
    standby: bi('Standby — say the wake word', 'Standby — wake word bolo'),
    listening: bi('Listening', 'Sun raha hoon'),
    thinking: bi('Thinking', 'Soch raha hoon'),
    confirming: bi('Waiting for yes / no', 'Haan / nahi ka intezaar'),
  }[ls.state];

  return (
    <>
      <Section
        title={bi('Voice Orb', 'Voice Orb', 'वॉइस ऑर्ब')}
        hint={bi(
          `Hands-free loop: say "${prefs.assistantName} …" and the agent acts or answers aloud in Hinglish. Sending a WhatsApp message always waits for your yes or tap.`,
          `Hands-free loop: "${prefs.assistantName} …" bolo, agent Hinglish me kaam karta hai ya bolke jawab deta hai. WhatsApp message bhejne se pehle hamesha aapka haan ya tap chahiye.`,
        )}
      >
        <div className="sa-card hot">
          <div className="sa-row">
            <span className={ls.state === 'off' || ls.state === 'standby' ? 'sa-dot' : 'sa-dot pulse'} />
            <b>{stateLabel}</b>
            {status?.running && <span className="sa-badge on">{bi('service running', 'service chal rahi hai')}</span>}
            {status?.lastHeard && <span className="sa-hint">last: “{status.lastHeard}”</span>}
          </div>
          {ls.heard && (
            <p className="sa-hint">
              {bi('You', 'Aap')}: “{ls.heard}”
            </p>
          )}
          {ls.reply && <p className="sa-out">{ls.reply}</p>}
          <div className="sa-row">
            {ls.state === 'off' ? (
              <button type="button" className="sa-btn primary" disabled={busy === 'start'} onClick={() => void start()}>
                <Mic size={15} aria-hidden />{' '}
                {busy === 'start' ? bi('Starting…', 'Start ho raha hai…') : bi('Start hands-free', 'Hands-free on karo')}
              </button>
            ) : (
              <button type="button" className="sa-btn" disabled={busy === 'stop'} onClick={() => void stop()}>
                <Square size={14} fill="currentColor" aria-hidden /> {bi('Stop listening', 'Sunna band karo')}
              </button>
            )}
            <button type="button" className="sa-btn" onClick={() => void talk()}>
              <Mic size={15} aria-hidden /> {bi('Tap to talk', 'Bolne ke liye tap karo')}
            </button>
            <button type="button" className="sa-btn sm" onClick={() => void refresh()}>
              <RefreshCw size={13} aria-hidden /> {bi('Refresh', 'Refresh')}
            </button>
          </div>
          {!bridgeOk && (
            <p className="sa-warn">
              {bi(
                'Native services are only available in the Android app build (not in a desktop browser).',
                'Native services sirf Android app build me available hain (desktop browser me nahi).',
              )}
            </p>
          )}
          <Toggle
            checked={prefs.wakeWord}
            onChange={(on) => void changeWake(on)}
            label={bi(`Wake word "${prefs.assistantName}"`, `Wake word "${prefs.assistantName}"`)}
            hint={bi(
              `On: only phrases containing "${prefs.assistantName}" run. Off: everything heard runs, and the mic pauses briefly while the reply is spoken.`,
              `On: sirf "${prefs.assistantName}" wale phrases chalte hain. Off: jo bhi sunai de wo chalta hai, aur jawab bolte waqt mic briefly pause hota hai.`,
            )}
          />
          {ls.pending && (
            <div className="sa-card">
              <b>
                {ls.pending === 'sendWhatsApp'
                  ? bi('Send this WhatsApp message?', 'Ye WhatsApp message bhej doon?')
                  : ls.pending === 'sendInstagram'
                    ? bi('Send this Instagram DM?', 'Ye Instagram message bhej doon?')
                    : bi('Finalize this Instagram post?', 'Ye Instagram post share kar doon?')}
              </b>
              <p className="sa-hint">
                {bi(
                  'Say "haan" / "nahi" or tap below. Nothing is sent or posted until you confirm.',
                  'Bolo "haan" / "nahi" ya niche tap karo. Confirm ke bina kuch send/post nahi hota.',
                )}
              </p>
              <div className="sa-row">
                <button type="button" className="sa-btn primary" onClick={() => void voiceLoop.confirmPending(true)}>
                  {bi('Yes, confirm', 'Haan, bhejo')}
                </button>
                <button type="button" className="sa-btn danger" onClick={() => void voiceLoop.confirmPending(false)}>
                  {bi('No, cancel', 'Nahi, cancel')}
                </button>
              </div>
            </div>
          )}
        </div>
        {err && <p className="sa-err">{err}</p>}
      </Section>

      <Section
        title={bi('Assistant identity', 'Assistant ki pehchaan')}
        hint={bi(
          'Change the name it answers to and the look of the HUD. The header, greetings, TTS, wake-word matcher and floating overlay all update.',
          'Naam badlo jisse ye bulaya jata hai aur HUD ka look chuno. Header, greeting, TTS, wake-word matcher aur floating overlay sab update ho jate hain.',
        )}
      >
        <div className="sa-card">
          <b>{bi('Assistant name', 'Assistant ka naam')}</b>
          <div className="sa-row">
            <input
              className="sa-in"
              style={{ flex: 1, minWidth: 140 }}
              value={nameDraft}
              maxLength={24}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Jarvis"
              aria-label={bi('Assistant name', 'Assistant ka naam')}
              autoComplete="off"
            />
            <button
              type="button"
              className="sa-btn primary"
              disabled={!nameDraft.trim() || sanitizeAssistantName(nameDraft) === prefs.assistantName}
              onClick={() => void saveName()}
            >
              {bi('Save name', 'Naam save karo')}
            </button>
          </div>
          <p className="sa-hint">
            {bi(
              `Right now the wake word is "${prefs.assistantName}". Examples: Jarvis, Ultron, Friday, or any short name.`,
              `Abhi wake word "${prefs.assistantName}" hai. Examples: Jarvis, Ultron, Friday, ya koi bhi chhota naam.`,
            )}
          </p>
          <p className="sa-hint">
            {bi('Listening mode', 'Listening mode')}
          </p>
          <div className="sa-chips">
            {LISTEN_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={prefs.listenMode === m.id ? 'sa-chip on' : 'sa-chip'}
                onClick={() => void changeMode(m.id)}
                title={m.hint}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="sa-hint">{LISTEN_MODES.find((m) => m.id === prefs.listenMode)?.hint}</p>
        </div>

        <div className="sa-card">
          <b>{bi('HUD / voice modes', 'HUD / voice modes')}</b>
          <p className="sa-hint">
            {bi(
              'Eight modes. Tap HEAR VOICE to preview in the assistant voice, or ACTIVATE to switch the HUD by tap. You can also say "Spider Mode", "Doom Mode", "Thunder Mode" or "Jarvis Mode".',
              'Aath modes. HEAR VOICE se assistant ki aawaz me preview suno, ACTIVATE se HUD tap karke badlo. Bolkar bhi: "Spider Mode", "Doom Mode", "Thunder Mode" ya "Jarvis Mode".',
            )}
          </p>
          <div className="sa-themes">
            {THEMES.map((t) => {
              const active = prefs.theme === t.id;
              return (
                <div
                  key={t.id}
                  className={`sa-theme ${active ? 'on' : ''}`}
                  style={{ '--th': t.accent, '--th2': t.accent2 } as React.CSSProperties}
                >
                  <div className="sa-theme-top">
                    <span className={`sa-theme-swatch fx-${t.effect}`} aria-hidden />
                    <div>
                      <b>{t.name}</b>
                      <small>{t.tagline}</small>
                    </div>
                    {active && <span className="sa-badge on">{bi('active', 'chal raha')}</span>}
                  </div>
                  <p className="sa-theme-line" lang="hi">{themeVoiceLine(t, prefs.assistantName)}</p>
                  <div className="sa-row">
                    <button
                      type="button"
                      className="sa-btn sm"
                      disabled={busy === `voice-${t.id}`}
                      onClick={() => void hearTheme(t.id)}
                    >
                      <Volume2 size={13} aria-hidden />{' '}
                      {busy === `voice-${t.id}` ? bi('Speaking…', 'Bol raha…') : bi('HEAR VOICE', 'HEAR VOICE')}
                    </button>
                    <button
                      type="button"
                      className={active ? 'sa-btn sm' : 'sa-btn sm primary'}
                      onClick={() => void activateTheme(t.id)}
                    >
                      {active ? bi('ACTIVE', 'ACTIVE') : bi('ACTIVATE', 'ACTIVATE')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Section>

      <Section
        title={bi(`Tell ${prefs.assistantName} what to do`, `${prefs.assistantName} ko bolo kya karna hai`)}
        hint={bi(
          'Same agent as the voice loop, typed. Examples: "Note likho: kal 10 baje meeting", "Yaad rakho: mujhe Hindi me jawab dena", "WhatsApp par Amit ko message bhejo ki kal aaunga", "Screen par kya hai?", "Self upgrade karo: accessibility automation".',
          'Voice loop wala hi agent, type karke. Examples: "Note likho: kal 10 baje meeting", "Yaad rakho: mujhe Hindi me jawab dena", "WhatsApp par Amit ko message bhejo ki kal aaunga", "Screen par kya hai?", "Self upgrade karo: accessibility automation".',
        )}
      >
        <form className="sa-card" onSubmit={(e) => void submit(e)}>
          <div className="sa-row">
            <input
              className="sa-in"
              style={{ flex: 1, minWidth: 160 }}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={`${prefs.assistantName}, …`}
              autoComplete="off"
            />
            <button type="submit" className="sa-btn primary" disabled={!text.trim()}>
              {bi('Run', 'Chalao')}
            </button>
          </div>
        </form>
        {ls.turns.length > 0 && (
          <>
            <div className="sa-log" ref={turnsRef} aria-live="polite">
              {ls.turns.map((t) => (
                <div key={t.id} className={`sa-turn ${t.who}`}>
                  <b>{t.who === 'you' ? bi('You', 'Aap') : t.who === 'jarvis' ? prefs.assistantName : bi('Note', 'Note')}</b>
                  <span>{t.text}</span>
                </div>
              ))}
            </div>
            <button type="button" className="sa-link" onClick={() => voiceLoop.clearTranscript()}>
              {bi('Clear conversation', 'Baat-cheet clear karo')}
            </button>
          </>
        )}
      </Section>

      <Section
        title={bi('Floating orb', 'Floating orb')}
        hint={bi(
          'A small orb floats over other apps (needs "Display over other apps"). Tap it to come back to Ultron and talk, drag to move, long-press to remove.',
          'Ek chhota orb doosre apps ke upar tairta hai ("Display over other apps" chahiye). Tap karke Ultron par wapas aake bolo, drag se hilao, long-press se hatao.',
        )}
      >
        <div className="sa-card">
          <div className="sa-row">
            <span className={orb?.permission ? 'sa-dot on' : 'sa-dot'} />
            <span>
              {bi('Overlay permission', 'Overlay permission')}:{' '}
              <b>{orb?.permission ? bi('allowed', 'on hai') : bi('not allowed', 'off hai')}</b>
            </span>
            <span className={orb?.running ? 'sa-dot on' : 'sa-dot'} />
            <span>
              {bi('Orb', 'Orb')}: <b>{orb?.running ? bi('showing', 'dikh raha hai') : bi('hidden', 'chhupa hai')}</b>
            </span>
            <span className={orb?.accessibility ? 'sa-dot on' : 'sa-dot'} />
            <span>
              {bi('Accessibility', 'Accessibility')}:{' '}
              <b>
                {orb?.accessibility
                  ? bi('connected (live)', 'connected (live)')
                  : bi('off — live actions need it', 'off — live actions ke liye On karo')}
              </b>
            </span>
          </div>
          <div className="sa-row">
            <button
              type="button"
              className="sa-btn sm"
              onClick={() => void UltronAutomation.openSettings({ what: 'overlay' }).catch((e) => setErr(msg(e)))}
            >
              <Settings2 size={14} aria-hidden /> {bi('Overlay permission', 'Overlay permission kholo')}
            </button>
            <button type="button" className="sa-btn sm" disabled={busy === 'orb' || !bridgeOk} onClick={() => void toggleOrb()}>
              {orb?.running ? bi('Hide orb', 'Orb chhupao') : bi('Show orb', 'Orb dikhao')}
            </button>
          </div>
        </div>
      </Section>

      <Section title={bi('Voice settings', 'Voice settings', 'वॉइस सेटिंग्स')}>
        <div className="sa-card">
          <div className="sa-chips">
            {([
              ['hi-IN', 'Hinglish / हिन्दी (hi-IN)'],
              ['en-IN', 'English (en-IN)'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={prefs.ttsLang === id ? 'sa-chip on' : 'sa-chip'}
                onClick={() => changeTts(id)}
              >
                <Volume2 size={14} aria-hidden /> {label}
              </button>
            ))}
          </div>
          <button type="button" className="sa-btn sm primary" onClick={() => openJarvis('agents')}>
            <Workflow size={14} aria-hidden /> {bi('Edge Neural Voices & 9 Agents', 'Edge Neural Voices aur 9 Agents')}
          </button>
        </div>
      </Section>
    </>
  );
}

// ================================================================ Notes & Brain
const MEMORY_KINDS: MemoryKind[] = ['note', 'task', 'reminder', 'idea', 'config', 'checklist', 'rule', 'preference', 'conversation'];

function BrainTab() {
  useLang();
  const [kind, setKind] = useState<MemoryKind>('note');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [tags, setTags] = useState('');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Memory[]>([]);
  const [stats, setStats] = useState<{ count: number; backend: string } | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (query: string) => {
    try {
      const [list, st] = await Promise.all([recall(query, 60), memoryStats()]);
      setRows(list);
      setStats(st);
    } catch (e) {
      setErr(msg(e));
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setErr('');
    setNote('');
    setBusy(true);
    try {
      await remember({
        kind,
        title: title.trim(),
        body: body.trim(),
        tags: tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setTitle('');
      setBody('');
      setTags('');
      setNote(bi('Saved. It is injected into prompts when relevant.', 'Save ho gaya. Relevant hone par prompts me inject hota hai.'));
      await load(q);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const search = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    await load(q);
  };

  const remove = async (id: string) => {
    setErr('');
    try {
      await forget(id);
      await load(q);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const wipe = async () => {
    setErr('');
    setNote('');
    try {
      await clearMemories();
      setNote(bi('All memories cleared.', 'Saari memories clear ho gayi.'));
      await load('');
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <>
    <Section
      title={bi('Notes & Brain', 'Notes & Brain', 'नोट्स और दिमाग')}
      hint={bi(
        'Notes, tasks, reminders, ideas, configs and learned rules that survive app restarts. The agent injects relevant ones into prompts automatically and remembers past chats. Passwords, OTPs and API keys are refused here (use the Keystore-backed pool).',
        'Notes, tasks, reminders, ideas, config, aur learned rules jo app restart ke baad bhi rehte hain. Agent relevant memories prompts me apne aap inject karta hai aur purani baat-cheet yaad rakhta hai. Password, OTP aur API key yahan save nahi hote (Keystore-backed pool use karo).',
      )}
    >
      <div className="sa-row">
        <span className="sa-badge on">{stats ? `${stats.count} ${bi('memories', 'memories')}` : '…'}</span>
        <span className="sa-badge">{bi('backend', 'backend')}: {stats?.backend ?? '…'}</span>
      </div>

      <form className="sa-card" onSubmit={(e) => void add(e)}>
        <div className="sa-row">
          <select className="sa-select" style={{ maxWidth: 150 }} value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)}>
            {MEMORY_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <input
            className="sa-in"
            style={{ flex: 1, minWidth: 150 }}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={bi('Title, e.g. "Client meeting notes"', 'Title, jaise "Client meeting notes"')}
          />
        </div>
        <textarea
          className="sa-area"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={bi('Details… (no passwords/OTPs)', 'Details… (password/OTP nahi)')}
        />
        <div className="sa-row">
          <input
            className="sa-in"
            style={{ flex: 1, minWidth: 130 }}
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder={bi('tags, comma separated', 'tags, comma se')}
          />
          <button type="submit" className="sa-btn primary" disabled={busy || !title.trim()}>
            {bi('Save memory', 'Memory save karo')}
          </button>
        </div>
      </form>

      <form className="sa-row" onSubmit={(e) => void search(e)}>
        <input
          className="sa-in"
          style={{ flex: 1, minWidth: 150 }}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={bi('Search memories…', 'Memories me search karo…')}
        />
        <button type="submit" className="sa-btn">
          {bi('Search', 'Search')}
        </button>
        {q && (
          <button
            type="button"
            className="sa-link"
            onClick={() => {
              setQ('');
              void load('');
            }}
          >
            {bi('Show all', 'Sab dikhao')}
          </button>
        )}
      </form>

      {note && <p className="sa-ok">{note}</p>}
      {err && <p className="sa-err">{err}</p>}

      {rows.length === 0 ? (
        <p className="sa-hint">
          {q ? bi('No memory matched that search.', 'Is search se koi memory match nahi hui.') : bi('Nothing saved yet. Add a note above or say "Jarvis, note likho …".', 'Abhi kuch save nahi hai. Upar note add karo ya bolo "Jarvis, note likho …".')}
        </p>
      ) : (
        <ul className="sa-list">
          {rows.map((m) => (
            <li key={m.id} className="sa-item">
              <div className="sa-row">
                <span className="sa-badge">{m.kind}</span>
                <time className="sa-hint">{when(m.updated)}</time>
                <ConfirmButton
                  className="sa-btn sm danger"
                  label={bi('Delete', 'Hatao')}
                  confirm={bi('Confirm delete', 'Confirm hatao')}
                  onConfirm={() => void remove(m.id)}
                />
              </div>
              <b>{m.title}</b>
              {m.body && m.body !== m.title && <p>{m.body}</p>}
              {m.tags && <p>#{m.tags.split(/\s+/).filter(Boolean).join(' #')}</p>}
            </li>
          ))}
        </ul>
      )}

      {rows.length > 0 && (
        <div className="sa-row">
          <ConfirmButton
            className="sa-btn sm danger"
            label={bi('Clear all memories', 'Saari memories clear karo')}
            confirm={bi('Confirm: delete everything', 'Confirm: sab delete karo')}
            onConfirm={() => void wipe()}
          />
        </div>
      )}
    </Section>
    <MemoryManagerCard />
    </>
  );
}

// ================================================================= Self-Upgrade
const LAST_REPORT_KEY = 'ultron.upgrade.last';

function loadLastReport(): ResearchReport | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_REPORT_KEY) || 'null') as ResearchReport | null;
    return raw && typeof raw.hindi === 'string' && Array.isArray(raw.findings) && typeof raw.at === 'number' ? raw : null;
  } catch {
    return null;
  }
}

function UpgradeTab() {
  useLang();
  const [topic, setTopic] = useState('');
  const [report, setReport] = useState<ResearchReport | null>(loadLastReport);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const [prUrl, setPrUrl] = useState('');
  const [relUrl, setRelUrl] = useState('');
  const [release, setRelease] = useState<GitHubRelease | null>(null);
  const [relErr, setRelErr] = useState('');
  const [relBusy, setRelBusy] = useState(false);

  useEffect(() => {
    void SecureKeys.get({ key: GITHUB_TOKEN_KEY })
      .then((r) => setHasToken(!!r.value))
      .catch(() => setHasToken(null));
  }, []);

  const repo = getGithubRepo();

  const research = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setNote('');
    setPrUrl('');
    setRelUrl('');
    try {
      const r = await researchUpgrades(topic);
      setReport(r);
      try {
        localStorage.setItem(LAST_REPORT_KEY, JSON.stringify(r));
      } catch {
        /* ignore */
      }
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const getToken = async (): Promise<string> => {
    const { value } = await SecureKeys.get({ key: GITHUB_TOKEN_KEY }).catch(() => ({ value: null }));
    return (value || '').trim();
  };

  const makePr = async () => {
    if (!report) return;
    setErr('');
    setNote('');
    setPrUrl('');
    try {
      const token = await getToken();
      if (!token) throw new Error(bi('GitHub token Settings & Permissions tab me save karo ("repo" scope).', 'GitHub token Settings & Permissions tab me save karo ("repo" scope).'));
      const url = await createUpgradePr(report, { repo, token, base: getGithubBase() });
      setPrUrl(url);
      setNote(bi('Draft PR created. Review and merge it on GitHub yourself.', 'Draft PR ban gaya. GitHub par khud review karke merge karo.'));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const makeRelease = async () => {
    if (!report) return;
    setErr('');
    setNote('');
    setRelUrl('');
    try {
      const token = await getToken();
      if (!token) throw new Error(bi('GitHub token Settings & Permissions tab me save karo ("repo" scope).', 'GitHub token Settings & Permissions tab me save karo ("repo" scope).'));
      const url = await createUpgradeReleaseDraft(report, { repo, token, base: getGithubBase() });
      setRelUrl(url);
      setNote(bi('Draft release created (prerelease, hidden until you publish it on GitHub).', 'Draft release ban gaya (prerelease, jab tak aap GitHub par publish nahi karte hidden rehta hai).'));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const checkRelease = async () => {
    setRelBusy(true);
    setRelErr('');
    setRelease(null);
    try {
      setRelease(await latestGitHubRelease(repo));
    } catch (e) {
      setRelErr(msg(e));
    } finally {
      setRelBusy(false);
    }
  };

  return (
    <>
      <Section
        title={bi('Autonomous R&D', 'Autonomous R&D', 'ऑटोनॉमस R&D')}
        hint={bi(
          'Researches GitHub and the web for a topic, writes a short Hindi/Hinglish Upgrade Report, and stores it here. Nothing changes in the app or on GitHub until you press an approve button.',
          'Kisi topic par GitHub aur web research karke chhota Hindi/Hinglish Upgrade Report likhta hai aur yahan save karta hai. Jab tak aap approve button nahi dabate, app ya GitHub par kuch nahi badalta.',
        )}
      >
        <form className="sa-card" onSubmit={(e) => void research(e)}>
          <input
            className="sa-in"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={bi('Topic, e.g. "Android accessibility automation 2026"', 'Topic, jaise "Android accessibility automation 2026"')}
          />
          <div className="sa-row">
            <button type="submit" className="sa-btn primary" disabled={busy}>
              <Rocket size={15} aria-hidden />{' '}
              {busy ? bi('Researching…', 'Research ho raha hai…') : bi('Khud ko upgrade karo (research)', 'Khud ko upgrade karo (research)')}
            </button>
            <span className="sa-hint">{bi('Target repo', 'Target repo')}: {repo}</span>
          </div>
        </form>

        {report && (
          <div className="sa-card hot">
            <div className="sa-row">
              <span className="sa-badge">{report.topic}</span>
              <time className="sa-hint">{when(report.at)}</time>
            </div>
            <h4 className="sa-hint" style={{ color: 'var(--text,#fff3f0)', fontSize: 14, margin: 0 }}>
              <b>{bi('Hindi Upgrade Report', 'Hindi Upgrade Report')}</b>
            </h4>
            <p className="sa-out">{report.hindi}</p>
            {report.findings.length > 0 && (
              <ul className="sa-sources">
                {report.findings.map((f, i) => (
                  <li key={i}>
                    <b>{f.title}</b>
                    {f.summary ? ` — ${f.summary}` : ''}{' '}
                    {f.url && (
                      <button type="button" className="sa-link" onClick={() => openLink(f.url)}>
                        {bi('open', 'kholo')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="sa-row">
              <CopyBtn text={reportMarkdown(report)} label={bi('Copy report', 'Report copy karo')} />
              <ConfirmButton
                className="sa-btn primary"
                label={bi('Create draft PR', 'Draft PR banao')}
                confirm={bi('Confirm: create draft PR', 'Confirm: draft PR banao')}
                disabled={hasToken === false}
                onConfirm={() => void makePr()}
              />
              <ConfirmButton
                className="sa-btn"
                label={bi('Create draft release', 'Draft release banao')}
                confirm={bi('Confirm: draft release', 'Confirm: draft release')}
                disabled={hasToken === false}
                onConfirm={() => void makeRelease()}
              />
            </div>
            {hasToken === false && (
              <p className="sa-warn">
                {bi(
                  'PR and release drafts need a GitHub token with "repo" / contents + pull requests write access. ',
                  'PR aur release draft ke liye GitHub token chahiye ("repo" / contents + pull requests write). ',
                )}
                <button type="button" className="sa-link" onClick={() => openJarvis('settings')}>
                  {bi('Add token in Settings & Permissions', 'Settings & Permissions me token daalo')}
                </button>
              </p>
            )}
            {prUrl && (
              <p className="sa-ok">
                {bi('Draft PR', 'Draft PR')}:{' '}
                <button type="button" className="sa-link" onClick={() => openLink(prUrl)}>
                  {prUrl}
                </button>
              </p>
            )}
            {relUrl && (
              <p className="sa-ok">
                {bi('Draft release', 'Draft release')}:{' '}
                <button type="button" className="sa-link" onClick={() => openLink(relUrl)}>
                  {relUrl}
                </button>
              </p>
            )}
            {note && <p className="sa-ok">{note}</p>}
          </div>
        )}
        {err && <p className="sa-err">{err}</p>}
      </Section>

      <Section
        title={bi('Releases & CI', 'Releases & CI')}
        hint={bi(
          'The APK is built by GitHub Actions. Check the latest release, or open Actions to watch a build.',
          'APK GitHub Actions se banti hai. Latest release dekho, ya build dekhne ke liye Actions kholo.',
        )}
      >
        <div className="sa-card">
          <div className="sa-row">
            <button type="button" className="sa-btn" disabled={relBusy} onClick={() => void checkRelease()}>
              <RefreshCw size={14} aria-hidden /> {relBusy ? bi('Checking…', 'Check ho raha hai…') : bi('Latest release', 'Latest release dekho')}
            </button>
            <button type="button" className="sa-btn" onClick={() => openLink(`https://github.com/${repo}/actions`)}>
              {bi('Open GitHub Actions', 'GitHub Actions kholo')}
            </button>
          </div>
          {relErr && <p className="sa-err">{relErr}</p>}
          {release && (
            <>
              <div className="sa-row">
                <span className="sa-badge on">{release.tag || 'release'}</span>
                {release.hasApk && <span className="sa-badge">APK</span>}
                {release.publishedAt && <span className="sa-hint">{when(Date.parse(release.publishedAt))}</span>}
              </div>
              <b>{release.name}</b>
              {release.body && <pre className="sa-pre">{release.body.slice(0, 1500)}</pre>}
              {release.assets.length > 0 && (
                <ul className="sa-sources">
                  {release.assets.map((a) => (
                    <li key={a.name}>
                      {a.name} ({Math.round(a.size / 1024)} KB)
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="sa-link" onClick={() => openLink(release.url)}>
                {bi('Open release on GitHub', 'GitHub par release kholo')}
              </button>
            </>
          )}
          <p className="sa-hint">
            {bi(
              'Installing an APK still uses the signed-manifest updater in Settings (Approve / Reject). Nothing installs silently.',
              'APK install karna ab bhi Settings wale signed-manifest updater se hota hai (Approve / Reject). Kuch bhi chup-chaap install nahi hota.',
            )}
          </p>
        </div>
      </Section>
      <SelfUpgradeCenterCard />
    </>
  );
}

// ====================================================== Settings & Permissions
function SettingsTab() {
  useLang();
  return (
    <div className="sa">
      <Section
        title={bi('Onboarding checklist', 'Onboarding checklist', 'ऑनबोर्डिंग चेकलिस्ट')}
        hint={bi(
          'Grant each access from Android settings. Everything is optional except one AI API key.',
          'Har access Android settings se do. Ek AI API key ke alawa sab optional hai.',
        )}
      >
        <OnboardingChecklist />
      </Section>
      <DualBrainSection />
      <PersonalitySection />
      <AiModelManagerCard />
      <KeyPoolSection />
      <SearchSection />
      <GithubSection />
      <LanguageSection />
      <SafetySection />
    </div>
  );
}

function PersonalitySection() {
  useLang();
  const [ext, setExt] = useState<ExtendedJarvisPrefs>(loadExtendedPrefs);
  useEffect(() => {
    const sync = () => setExt(loadExtendedPrefs());
    window.addEventListener(EXTENDED_PREFS_EVENT, sync);
    return () => window.removeEventListener(EXTENDED_PREFS_EVENT, sync);
  }, []);
  return (
    <Section
      title={bi('Personality / AI Behavior', 'Personality / AI Behavior', 'व्यक्तित्व / AI व्यवहार')}
      hint={bi(
        'Honest Critic / No-Yes-Man mode (default ON): no empty flattery or blind agreement; pushes back with clear reasons and trade-offs across Hindi, Hinglish, and English.',
        'Honest Critic / No-Yes-Man mode (default ON): khaali tareef ya blind agreement nahi; flaw hone par reason aur trade-off ke saath seedha pushback — Hindi / Hinglish / English.',
        'ईमानदार आलोचक / No-Yes-Man मोड (डिफ़ॉल्ट ON): खोखली तारीफ़ या अंधी सहमति नहीं; गलती होने पर कारण और ट्रेड-ऑफ़ के साथ स्पष्ट प्रतिक्रिया।',
      )}
    >
      <div className="sa-card hot">
        <Toggle
          checked={ext.honestCritic !== false}
          onChange={(honestCritic) => setExt(saveExtendedPrefs({ honestCritic }))}
          label={bi('Honest Critic / No-Yes-Man (Anti-Sycophancy)', 'Honest Critic / No-Yes-Man (Anti-Sycophancy)', 'ईमानदार आलोचक / No-Yes-Man')}
          hint={bi(
            'Only agrees when the logic holds; flags flaws, risks, and better alternatives directly.',
            'Sirf tab agree karta hai jab logic sahi ho; flaw, risk aur better option seedha batata hai.',
            'सिर्फ़ तब सहमत होता है जब तर्क सही हो; कमी, जोखिम और बेहतर विकल्प सीधे बताता है।',
          )}
        />
      </div>
    </Section>
  );
}

function DualBrainSection() {
  const [ext, setExt] = useState<ExtendedJarvisPrefs>(loadExtendedPrefs);
  const [ownerDraft, setOwnerDraft] = useState(() => loadExtendedPrefs().ownerTitle);
  const [endpointDraft, setEndpointDraft] = useState(() => loadExtendedPrefs().localEndpoint);
  const [modelDraft, setModelDraft] = useState(() => loadExtendedPrefs().localModel);

  useEffect(() => {
    const sync = () => {
      const next = loadExtendedPrefs();
      setExt(next);
      setOwnerDraft(next.ownerTitle);
      setEndpointDraft(next.localEndpoint);
      setModelDraft(next.localModel);
    };
    window.addEventListener(EXTENDED_PREFS_EVENT, sync);
    return () => window.removeEventListener(EXTENDED_PREFS_EVENT, sync);
  }, []);

  const updateShake = (patch: Partial<Pick<ExtendedJarvisPrefs, 'shakeEnabled' | 'shakeSensitivity'>>) => {
    const next = saveExtendedPrefs(patch);
    setExt(next);
    void UltronAutomation.setShakeConfig({
      enabled: next.shakeEnabled,
      sensitivity: next.shakeSensitivity,
    }).catch(() => undefined);
  };

  return (
    <Section
      title="Dual Brain, Owner & Shake-to-Wake"
      hint="Privacy Mode me sensitive chats phone par local Ollama/Termux endpoint par rehti hain. Cloud Mode me Gemini, OpenRouter, NVIDIA NIM aur Groq automatically failover karte hain."
    >
      <div className="sa-card hot">
        <b>Brain Mode</b>
        <div className="sa-chips">
          <button
            type="button"
            className={ext.brainMode === 'cloud' ? 'sa-chip on' : 'sa-chip'}
            onClick={() => setExt(saveExtendedPrefs({ brainMode: 'cloud' }))}
          >
            Cloud Failover (Gemini / OR / NVIDIA / Groq)
          </button>
          <button
            type="button"
            className={ext.brainMode === 'privacy' ? 'sa-chip on' : 'sa-chip'}
            onClick={() => setExt(saveExtendedPrefs({ brainMode: 'privacy' }))}
          >
            Privacy Mode (Local / Offline)
          </button>
        </div>

        {ext.brainMode === 'privacy' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              className="sa-in"
              value={endpointDraft}
              onChange={(e) => setEndpointDraft(e.target.value)}
              placeholder="http://127.0.0.1:11434"
            />
            <input
              className="sa-in"
              value={modelDraft}
              onChange={(e) => setModelDraft(e.target.value)}
              placeholder="qwen2.5:3b"
            />
            <button
              type="button"
              className="sa-btn sm primary"
              onClick={() => setExt(saveExtendedPrefs({ localEndpoint: endpointDraft, localModel: modelDraft }))}
            >
              Save Local LLM
            </button>
          </div>
        )}

        <div className="sa-row" style={{ gap: 8 }}>
          <input
            className="sa-in"
            style={{ flex: 1 }}
            value={ownerDraft}
            maxLength={24}
            onChange={(e) => setOwnerDraft(e.target.value)}
            placeholder="Boss"
            aria-label="Owner title"
          />
          <button
            type="button"
            className="sa-btn sm primary"
            onClick={() => setExt(saveExtendedPrefs({ ownerTitle: ownerDraft }))}
          >
            Save Owner Title
          </button>
        </div>

        <Toggle
          checked={ext.shakeEnabled}
          onChange={(shakeEnabled) => updateShake({ shakeEnabled })}
          label="Shake-to-Wake (double-shake)"
          hint="Phone ko do baar hilate hi Jarvis hands-free sunna start kar dega."
        />
        <div className="sa-chips">
          {(['low', 'medium', 'high'] as ShakeSensitivity[]).map((lvl) => (
            <button
              key={lvl}
              type="button"
              className={ext.shakeSensitivity === lvl ? 'sa-chip on' : 'sa-chip'}
              onClick={() => updateShake({ shakeSensitivity: lvl })}
            >
              Sensitivity: {lvl.toUpperCase()}
            </button>
          ))}
        </div>

        <Toggle
          checked={ext.autoGeminiFallback}
          onChange={(autoGeminiFallback) => setExt(saveExtendedPrefs({ autoGeminiFallback }))}
          label="Autonomous Gemini & Web Fallback"
          hint="Samajh na aaye ya error aaye to live Web Search / Google Gemini app se pooch kar solve kare."
        />
      </div>
    </Section>
  );
}

function KeyPoolSection() {
  useLang();
  const [pool, setPool] = useState<PoolKey[]>([]);
  const [provider, setProvider] = useState<Provider>('gemini');
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [testing, setTesting] = useState(false);

  const load = useCallback(() => {
    void loadPool()
      .then(setPool)
      .catch((e) => setErr(msg(e)));
  }, []);

  useEffect(load, [load]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setNote('');
    const k = key.trim();
    if (!k) return;
    try {
      const next = normalizePool([...pool, { provider, key: k, label }]);
      await savePool(next);
      setPool(next);
      setKey('');
      setLabel('');
      setNote(bi('Key saved in the Keystore-backed pool.', 'Key Keystore-backed pool me save ho gayi.'));
    } catch (e) {
      setErr(msg(e));
    }
  };

  const remove = async (id: string) => {
    setErr('');
    setNote('');
    try {
      const next = pool.filter((p) => p.id !== id);
      await savePool(next);
      setPool(next);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const test = async () => {
    setErr('');
    setNote('');
    setTesting(true);
    try {
      const r = await askRouted('Reply with exactly: Namaste from Ultron', {
        system: 'Reply with exactly what is asked, nothing else.',
      });
      setNote(`${r.via}: ${r.text}`);
    } catch (e) {
      setErr(msg(e));
    } finally {
      setTesting(false);
    }
  };

  return (
    <Section
      title={bi('Multi-AI key pool', 'Multi-AI key pool', 'मल्टी-AI की पूल')}
      hint={bi(
        'Gemini, Groq, DeepSeek and OpenRouter keys rotate round-robin and fail over instantly when one is rate-limited or broken. Stored encrypted with the Android Keystore; the agent (with memory) uses this pool first.',
        'Gemini, Groq, DeepSeek aur OpenRouter keys round-robin rotate hoti hain aur ek fail/rate-limit hone par turant agli try hoti hai. Android Keystore se encrypted; agent (memory ke saath) pehle isi pool ko use karta hai.',
      )}
    >
      <form className="sa-card" onSubmit={(e) => void add(e)}>
        <div className="sa-grid2">
          <label className="sa-label">
            {bi('Provider', 'Provider')}
            <select className="sa-select" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
                <option key={p} value={p}>
                  {PROVIDERS[p].name}
                </option>
              ))}
            </select>
          </label>
          <label className="sa-label">
            {bi('Label (optional)', 'Label (optional)')}
            <input className="sa-in" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="personal / office" />
          </label>
        </div>
        <label className="sa-label">
          API key
          <input
            className="sa-in"
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="Paste key…"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <div className="sa-row">
          <button type="submit" className="sa-btn primary" disabled={!key.trim()}>
            <KeyRound size={15} aria-hidden /> {bi('Add key', 'Key add karo')}
          </button>
          <button type="button" className="sa-btn" disabled={!pool.length || testing} onClick={() => void test()}>
            {testing ? bi('Testing…', 'Test ho raha hai…') : bi('Test pool', 'Pool test karo')}
          </button>
        </div>
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
        {pool.length === 0 ? (
          <p className="sa-hint">{bi('No keys yet.', 'Abhi koi key nahi hai.')}</p>
        ) : (
          <ul className="sa-list">
            {pool.map((p) => (
              <li key={p.id} className="sa-item">
                <div className="sa-item-head">
                  <b>
                    {PROVIDERS[p.provider].name} · {p.label} · …{p.key.slice(-4)}
                  </b>
                  <ConfirmButton
                    className="sa-btn sm danger"
                    label={bi('Remove', 'Hatao')}
                    confirm={bi('Confirm remove', 'Confirm hatao')}
                    onConfirm={() => void remove(p.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </form>
    </Section>
  );
}

function SearchSection() {
  const [endpoint, setEndpoint] = useState(getSearchEndpoint);
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    void SecureKeys.get({ key: SEARCH_SECRET_KEY })
      .then((r) => setHasKey(!!r.value))
      .catch(() => undefined);
  }, []);

  const save = async () => {
    setErr('');
    setNote('');
    try {
      setSearchEndpoint(endpoint);
      if (key.trim()) {
        await SecureKeys.set({ key: SEARCH_SECRET_KEY, value: key.trim() });
        setHasKey(true);
      } else if (!endpoint.trim()) {
        await SecureKeys.remove({ key: SEARCH_SECRET_KEY }).catch(() => undefined);
        setHasKey(false);
      }
      setKey('');
      setNote(bi('Search settings saved.', 'Search settings save ho gaye.'));
    } catch (e) {
      setErr(msg(e));
    }
  };

  return (
    <Section
      title={bi('Web search (used by Self-Upgrade and JhatpatCompare)', 'Web search (Self-Upgrade aur JhatpatCompare ke liye)')}
      hint={bi(
        'Optional: POST {query} -> {results: [{title, url, snippet}]}. Without it, DuckDuckGo’s keyless API is used (it often returns nothing). The key is stored in the Keystore.',
        'Optional: POST {query} -> {results: [{title, url, snippet}]}. Iske bina DuckDuckGo ki keyless API use hoti hai (jo aksar khali aati hai). Key Keystore me rehti hai.',
      )}
    >
      <div className="sa-card">
        <input
          className="sa-in"
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          placeholder="https://my-search.example/api/search"
          autoComplete="off"
          spellCheck={false}
        />
        <input
          className="sa-in"
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={hasKey ? bi('Search key saved (type to replace)', 'Search key saved hai (badalne ke liye type karo)') : bi('Search API key (optional)', 'Search API key (optional)')}
          autoComplete="off"
        />
        <div className="sa-row">
          <button type="button" className="sa-btn" onClick={() => void save()}>
            {bi('Save search settings', 'Search settings save karo')}
          </button>
          {hasKey && <span className="sa-badge on">{bi('key saved', 'key saved')}</span>}
        </div>
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

function GithubSection() {
  useLang();
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const [repo, setRepoState] = useState(getGithubRepo);
  const [base, setBaseState] = useState(getGithubBase);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    void SecureKeys.get({ key: GITHUB_TOKEN_KEY })
      .then((r) => setHasToken(!!r.value))
      .catch(() => setHasToken(null));
  }, []);

  const save = async () => {
    setErr('');
    setNote('');
    if (!isRepoSlug(repo)) {
      setErr('Repo "owner/name" format me likho.');
      return;
    }
    setGithubRepo(repo);
    setGithubBase(base);
    if (token.trim()) {
      try {
        await SecureKeys.set({ key: GITHUB_TOKEN_KEY, value: token.trim() });
        setHasToken(true);
        setToken('');
      } catch (e) {
        setErr(msg(e));
        return;
      }
    }
    setNote(bi('GitHub settings saved.', 'GitHub settings save ho gaye.'));
  };

  const removeToken = async () => {
    setErr('');
    setNote('');
    await SecureKeys.remove({ key: GITHUB_TOKEN_KEY }).catch(() => undefined);
    setHasToken(false);
    setToken('');
    setNote(bi('Token removed.', 'Token hata diya.'));
  };

  return (
    <Section
      title={bi('GitHub (Self-Upgrade drafts and private repo audit)', 'GitHub (Self-Upgrade drafts aur private repo audit)')}
      hint={bi(
        'Token: a classic token with "repo" scope, or a fine-grained token with Contents + Pull requests: Read and write. Stored in the Keystore; never shown again.',
        'Token: "repo" scope wala classic token, ya fine-grained token jisme Contents + Pull requests: Read and write ho. Keystore me rehta hai; dobara kabhi nahi dikhta.',
      )}
    >
      <div className="sa-card">
        <label className="sa-label">
          {bi('Repository', 'Repository')}
          <input className="sa-in" value={repo} onChange={(e) => setRepoState(e.target.value)} placeholder="owner/name" autoComplete="off" spellCheck={false} />
        </label>
        <label className="sa-label">
          {bi('Base branch', 'Base branch')}
          <input className="sa-in" value={base} onChange={(e) => setBaseState(e.target.value)} placeholder="main" autoComplete="off" spellCheck={false} />
        </label>
        <label className="sa-label">
          {hasToken ? bi('Replace GitHub token (leave empty to keep)', 'GitHub token badlo (khali chhodo to wahi rahega)') : bi('GitHub token', 'GitHub token')}
          <input className="sa-in" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ghp_… / github_pat_…" autoComplete="off" spellCheck={false} />
        </label>
        <div className="sa-row">
          <button type="button" className="sa-btn primary" onClick={() => void save()}>
            {bi('Save GitHub settings', 'GitHub settings save karo')}
          </button>
          {hasToken && (
            <ConfirmButton
              className="sa-btn sm danger"
              label={bi('Remove token', 'Token hatao')}
              confirm={bi('Confirm remove', 'Confirm hatao')}
              onConfirm={() => void removeToken()}
            />
          )}
          <span className={hasToken ? 'sa-badge on' : 'sa-badge'}>{hasToken ? bi('token saved', 'token saved') : bi('no token', 'token nahi hai')}</span>
        </div>
        {note && <p className="sa-ok">{note}</p>}
        {err && <p className="sa-err">{err}</p>}
      </div>
    </Section>
  );
}

function LanguageSection() {
  const lang = useLang();
  return (
    <Section title={bi('Language', 'Language', 'भाषा')} hint={bi('Dashboard language. Voice replies follow the Voice Orb TTS setting.', 'Dashboard ki bhasha. Voice jawab Voice Orb ki TTS setting se aate hain.')}>
      <div className="sa-chips">
        {LANGS.map((l) => (
          <button key={l.id} type="button" className={lang === l.id ? 'sa-chip on' : 'sa-chip'} onClick={() => setLang(l.id)}>
            {l.label}
          </button>
        ))}
      </div>
    </Section>
  );
}

function SafetySection() {
  const items = [
    bi('WhatsApp messages: read-back, then "haan" or a tap confirms the send', 'WhatsApp message: read-back ke baad "haan" ya tap se send confirm'),
    bi('Social posts: only after Approve + Confirm publish', 'Social post: Approve + Confirm publish ke baad hi'),
    bi('Self-Upgrade PR / release: only draft, and only after your confirm press', 'Self-Upgrade PR / release: sirf draft, aur aapke confirm press ke baad'),
    bi('APK updates: signed manifest + your Approve, never silent', 'APK update: signed manifest + aapka Approve, kabhi silent nahi'),
    bi('Memory delete / clear: arm then confirm', 'Memory delete / clear: pehle arm phir confirm'),
    bi('Workflow backend push / build: arm then confirm', 'Workflow backend push / build: pehle arm phir confirm'),
  ];
  return (
    <Section
      title={bi('Action confirmation gate', 'Action confirmation gate', 'एक्शन कन्फर्मेशन गेट')}
      hint={bi(
        'This gate is always on and cannot be switched off. The agent drafts and prepares; you approve anything that leaves the phone or deletes data.',
        'Ye gate hamesha on rehta hai, band nahi ho sakta. Agent draft banata hai; phone se bahar jaane wala ya data delete karne wala har kaam aap approve karte ho.',
      )}
    >
      <div className="sa-card">
        <ul className="sa-sources">
          {items.map((s, i) => (
            <li key={i}>
              <span className="sa-dot on" /> {s}
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

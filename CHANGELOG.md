# Changelog — JARVIS ULTRA (`openultron-jarvis-android`)

## Floating Cursor Overlay + Fast Accessibility Action Engine (`v1.2.55`)
- **New `automation/FloatingCursorOverlay.java`:** crisp white arrow pointer rendered in a pass-through `TYPE_ACCESSIBILITY_OVERLAY` window (`FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE | FLAG_LAYOUT_IN_SCREEN`) owned by `UltronAccessibilityService` (no extra overlay permission). Smooth distance-scaled `ValueAnimator` glide with `FastOutSlowInInterpolator` (180–280 ms) from current to target `(x, y)`, quick scale-down + ripple pulse at the tap point, animated swipe-path following, and auto-hide fade after ~2.5 s idle.
- **Gesture engine upgrades in `UltronAccessibilityService.java`:** cursor glides to each target node's bounds center before clicks/typing; smart `ACTION_CLICK` with `dispatchGesture` coordinate fallback; eased 400 ms swipe path for lists and 380 ms eased path for Reels/Shorts (cursor follows the same path); animated center tap / double-tap; sequential flows keep existing behavior and timing intact.
- **Version:** bumped to `1.2.55` (versionCode `154`); no existing features changed.

## Upload / Clone Voice visible on Android main screen + live Render VelvetVoice (`v1.2.54`)
- **Render `velvetvoice-api` verified live:** `https://velvetvoice-api.onrender.com/health` → `200 {"status":"ok"}` and `/voices` → `model_loaded: true`; real `POST /tts/clone` upload returned a 4.0s reference clone + WAV audio in ~18s. Earlier Render exit-status-1 builds were fixed on `main` (missing `git` for VCS pip deps, Python 3.11 vs `miocodec` requiring >=3.12, `python-multipart` conflict with `pocket-tts`, CPU torch pinned to 2.7.1 for `torch.jit.freeze`); latest deploy at commit `af325f0` is `live`.
- **New `components/VoiceCloneDialog.tsx`:** direct file input for WAV / MP3 / M4A / WebM / OGG / FLAC (3s–3m), posts to the live Render `velvetvoice-api` `/tts/clone` URL, consent checkbox, voice name, target select for all 9 agents (Jarvis, Ultron, Spidey, Thunder, Vision, Hacker, Biz, Sentinel, Dilruba) or any single agent, saved-profile per-agent assignment (`Hacker`, `Dilruba`, etc.), “Use for all 9”, delete and enable/disable controls.
- **Always-visible buttons:** new **UPLOAD / CLONE VOICE** pill directly in the Android `PhoneHud` main status bar (next to **GITHUB REPO**), a **Upload / Clone Voice** section/button at the top of the Android Settings drawer (`MobileExtras.tsx`), and a desktop HUD pill in `UltronPage.tsx` where the dialog is mounted and Android back closes it.
- **Version:** bumped to `1.2.54` (versionCode `153`); existing features untouched. Added `VoiceCloneDialog.test.tsx`; full suite 648/648 passing.

## GitHub Repo Registry visible on Android main screen (`v1.2.53`)
- **Root cause:** On Android (`onPhone()` true), `main.tsx` renders only `UltronPage` → `PhoneHud`; the `JarvisUltraPanel` (and its Repos tab) was mounted only in desktop `SettingsPage`, which is never rendered on Android. The Settings drawer in `UltronPage` rendered `MobileExtras` without `JarvisUltraPanel` either.
- **Fix:** Added `components/GitHubRepoRegistryDialog.tsx` (repo URL + secure `GITHUB_TOKEN` password input, read-only ingest into `repo_registry.json`, export JSON, registry list/remove). Added an always-visible **GITHUB REPO** pill on the Android `PhoneHud` main screen and a **GitHub Repo Registry** button at the top of the Settings drawer (`MobileExtras`), both opening the dialog directly. Also added a main-screen pill for the non-phone HUD. No existing UI or logic changed; zero new permissions/dependencies.
- **Tests:** Added `GitHubRepoRegistryDialog.test.tsx`; full suite **647/647 passing**, `tsc -b` clean, Vite build + `cap sync android` clean.

## JARVIS ULTRA v3.0 — GitHub Repo Registry, 3-Tier Resolver, Targeted-Default Swarm, Identity Guard & Posting Advisor (`v1.2.52`)
- **Backup Baseline:** Prior release `v1.2.50` (commit `1e3ae1b`). All existing features, 9 core agents, Dilruba voice ID `06llJPvI62CjqSWOX9Gp`, Voice Lab and updater retained.
- **Permissions Note:** Zero new Android permissions and no new dependencies (`AndroidManifest.xml` untouched).
- **Dynamic GitHub Repo Registry (`lib/repos/githubRegistry.ts`):** Zero-clone ingestion of metadata + README + top-level contents via GitHub API/raw URLs with `Authorization: Bearer` from `GITHUB_TOKEN` env (where available) or Keystore `github.token`. Token never logged; errors are scrubbed. Lightweight local `repo_registry` entries `{name, repo_url, raw_base_url, purpose, tags, last_indexed, …}`. Read-only by default; `writeRepoFile` throws unless `confirmed: true` and never sends a request otherwise.
- **Catalog Parsers/Store (`lib/repos/catalogParsers.ts`, `catalogStore.ts`):** Parses public-apis (JSON or README tables), awesome-chatgpt-prompts README sections and free-for-dev README bullets; local search over APIs/prompts/services with Auth: No + HTTPS: Yes prioritisation; indexing pulls from the matching repo already in the registry.
- **3-Tier Resolution Engine (`lib/ai/threeTier.ts`):** Strict order Tier 1 local registry/catalogs → Tier 2 configured live search connectors → Tier 3 cloud synthesis; complex/coding/content queries use Tier 1/2 context for synthesis; returns answers with sources + per-tier trace and honest failure when all tiers fail.
- **Swarm Conditional Broadcasting (`lib/ecosystem/swarm.ts`):** Targeted-by-default `resolveCommandTargets`; explicit swarm activation only on phrases like "all devices/agents work together" / "sab devices milke"; `assignTaskToNode` + `dispatchSwarmCommand` create/assign one task per selected online authorized node.
- **Publishing Identity Guard + WhatsApp Drafts (`lib/social/accountGuard.ts`):** Verifies normalized active handle/page id against the designated target; blocks publish on mismatch/unverified with manual switch steps (no automated credential/account switching). Phone normalization + `wa.me` draft links.
- **Posting-Time Advisory (`lib/social/scheduling.ts`):** Peak-hour ranking from caller-supplied local engagement history (≥3 samples) with labelled generic fallback windows.
- **Settings UI (`components/JarvisUltraPanel.tsx`):** New `Repos` and `3-Tier` tabs plus a targeted-by-default swarm command router in the `Swarm` tab.
- **Not implemented / limited (honest):** auto profile switching, WhatsApp Status/Channel publishing, live swarm network transport, bundled on-device LLM runtime, automatic platform engagement analytics, and unattended live multi-platform publishing (still approval-gated and credential-dependent).
- **Tests:** Added `githubRegistry.test.ts`, `catalogs.test.ts`, `threeTier.test.ts`, `accountGuard.test.ts` and 5 swarm broadcasting tests. Full suite: **646/646 passing**; `tsc -b` clean; Vite production build + `cap sync android` verified.

## JARVIS ULTRA Planning Docs + Data Saver, Trend Scanner, Swarm Manager, Local AI Fit & Sentiment (`v1.2.50`)
- **Backup Baseline:** Prior release `v1.2.49` (commit `544bed7`). All existing Phase 1–8 features, 9 core agents, Dilruba voice ID `06llJPvI62CjqSWOX9Gp`, VelvetVoice Voice Lab and in-app updater retained.
- **Permissions Note:** Zero new Android permissions added (`AndroidManifest.xml` untouched). No new dependencies.
- **Phase 0 Docs:** Added root-level `REPOSITORY_AUDIT.md`, `ARCHITECTURE.md`, `IMPLEMENTATION_ROADMAP.md` and updated `FEATURE_STATUS.md` with honest status labels for every module.
- **Smart Data Saver (`lib/ai/dataSaver.ts`):** Data-saver settings (text-only mode, Wi-Fi-only large downloads, context compression, history window, image resolution cap, response-length caps, daily USD budget, answer cache), usage report (today / week / month / per-provider / per-model, clearly labelled estimates), `requestGuard()` budget/token guard, `compressConversation()` and a bounded 30-minute TTL answer cache.
- **Trend Scanner (`lib/web/trends.ts`):** Classifies trends into categories, de-duplicates by normalised title + token overlap, scores relevance using recency/interests/source diversity, generates video ideas, persists scan config and up to 20 reports. Scans run through existing `multiEngineSearch()` connectors; background scheduling is not enabled yet.
- **Federated Swarm Node Manager (`lib/ecosystem/swarm.ts`):** Local protocol + registry for node enrollment with one-time pairing code, per-node revocable tokens, constant-time token check, heartbeats + offline sweep, resource/capability reports, per-node permission grants, least-loaded capable task assignment, bounded failure retries/reassignment, and audit log. **Live TLS network transport is not included** — no traffic is sent; this is clearly labelled in the UI.
- **Local AI compatibility (`lib/local/engine.ts`):** Model catalog (Gemma/Phi/Qwen/SmolVLM), device fit assessment from RAM/storage/battery, tier + lightweight mode, explicit download consent, hybrid routing decision. **On-device inference runtime is not bundled** (`runtimeAvailable: false`) and the UI states this honestly.
- **Sentiment & stress signal (`lib/personal/sentiment.ts`):** Opt-in heuristic English/Hinglish text sentiment with confidence + signals, and a voice-stress estimate from energy samples; both always carry a non-medical disclaimer and can be disabled.
- **Settings UI (`components/JarvisUltraPanel.tsx`):** New **JARVIS ULTRA** section in Settings with five tabs: Data Saver, Trends, Swarm, Local AI, Sentiment.
- **Tests:** Added `dataSaver.test.ts` (6), `trends.test.ts` (5), `swarm.test.ts` (8), `engine.test.ts` (4), `sentiment.test.ts` (5). Full suite: **603/603 passing**; `tsc -b` clean; Vite production build + `cap sync android` verified.

## VelvetVoice Cloud Voice Cloning, Voice Lab & In-App Release Updater (`v1.2.47`)
- **Backup Baseline:** Prior release `v1.2.46` (commit `b7ef2df`); existing Phase 1–7 features, 9 core agents, Dilruba voice/avatar, and 13 Instagram skills retained.
- **Permissions Note:** Zero new Android permissions added (`AndroidManifest.xml` untouched).
- **VelvetVoice on Render (`VelvetVoice/server.py`, `Dockerfile`, `requirements.txt`, `render.yaml`):** CPU-friendly FastAPI service at **https://velvetvoice-api.onrender.com** with `GET /health` → 200, `POST /tts/clone` (3s–3m WAV/MP3/M4A/WebM reference, ffmpeg → 24 kHz mono WAV), `POST /tts/design`, `POST /tts/speak`, `GET /voices`, `DELETE /voices/{id}`. Uses `bundle=mini`, `codec=24k`, 2 CPU threads, serialized generation, lazy loading, baked Mini backbone + voice-generator assets, and CPU-only PyTorch 2.7.1.
- **Jarvis Voice Manager (`lib/voice/velvetVoice.ts`, `lib/elevenlabs.ts`, `lib/tts/audioLevel.ts`):** Default editable Render URL (`https://velvetvoice-api.onrender.com`) persisted in settings; saved cloned/designed profiles and per-agent/global active assignments. VelvetVoice WAV playback goes through the shared speech-level bus for Dilruba + all 9 agents lip-sync. Silent fallback order: VelvetVoice → Edge Neural TTS → Android native TTS, so sleep/offline/failure never blocks speech. Dilruba's protected voice ID `06llJPvI62CjqSWOX9Gp` and default `hi-IN-SwaraNeural` remain intact.
- **Voice Lab (`Settings → Voice Lab`, `components/VoiceLabPanel.tsx`):** Built-in mic recorder (3s–3m, pause/resume, auto-stop at 3:00, preview), `.wav/.mp3/.m4a` uploader, required **“I have permission to clone this voice”** consent checkbox, voice name + target selector (All agents or a single agent), one-tap **Implement this voice**, voice-design-from-description, saved profile list with activate/delete, test speech box with Hindi/Hinglish/English presets, and backend URL health check.
- **Natural Voice-Command Auto-Implement (`lib/voice/commands.ts`, `lib/agent/executor.ts`, `UltronPage.tsx`):** Chat composer gains a voice-clip attach button (`.wav/.mp3/.m4a`, 3s–3m, 30 MB cap). Saying “ye lo voice isko apne mein implement kar lo”, “is awaaz mein baat karo”, “copy this voice” or “implement this voice” clones the attached clip on VelvetVoice, saves a named profile, and switches Jarvis/all agents to the new voice immediately.
- **In-App APK Updater (`Settings → Updates`, `components/JarvisUpdatePanel.tsx`):** **Check for Updates** and **Update Jarvis** compare installed build against the latest `akashtyagi534-tech/openultron-jarvis-android` GitHub Release, download the release APK natively with progress/SHA-256 checks, and open Android's installer.
- **Android (`MainActivity.java`):** Relaxed WebView media gesture requirement so async-generated VelvetVoice audio plays with Web Audio lip-sync without a second tap.
- **Tests:** Added `velvetVoice.test.ts` (backend URL default/override, clip duration rules, consent gate, command parsing, auto-clone profile persistence/activation, backend error surfacing). Full suite: **575/575 passing**; `tsc --noEmit` clean; production Vite build + `cap sync android` verified.

## 5-Domain Master Prompt — Fulfillment, Bounded Auto-Tap, Repo Co-Pilot, Play Advisor & All-Agent Lip-Sync (`v1.2.46`)
- **Backup Baseline:** Prior release commit `aa9d8f7` / tag `v1.2.45`; backup tags `backup/pre-upgrades-20261224` and `backup-pre-jarvis-master-20261224-0852` retained at `d4309ef`.
- **Permissions Note:** Zero new Android permissions added (`AndroidManifest.xml` untouched). Existing Phase 1–7 features, 9 core agents, 13 Instagram skills, and Dilruba avatar/voice are preserved.
- **Domain 1 — Fulfillment Orchestrator (`lib/agent/fulfillment.ts`, `commands.ts`, `executor.ts`, `loop.ts`, `UltronPage.tsx`, `PhoneHud.tsx`):** Handles flights (MakeMyTrip, ixigo, Goibibo, Skyscanner, EaseMyTrip), rides (Rapido, Ola, Uber) and e-commerce (Flipkart, Amazon, Myntra, Meesho, AJIO, JioMart). Opens the target app, reads the live screen, extracts currency-marked rates/fees, computes and shows the total, and pauses for an **explicit standalone `"OK"`** before tapping any final booking/order CTA — `haan`/`yes`/`okay` are intentionally rejected. If the app is missing, it opens the official Play Store listing and hands install/login/OTP/UPI back to the user instead of faking or bypassing Android/Play policies; payment/OTP screens always halt automation.
- **Domain 2 — Bounded Repeat-Tap Automation (`lib/agent/repeatTap.ts`, `commands.ts`, `executor.ts`, `loop.ts`, `UltronPage.tsx`):** Trigger-parameter driven tap/click loops (e.g. Coin Master `"50 spins karo har 1 second"`, `"auto tap 12 times every 500ms"`) with hard caps (`300` taps, `250ms–10s` interval, `180s` duration), risky-screen halt (OTP/PIN/payment/delete/install), unchanged-screen and consecutive-failure guards, 1-tap STOP / instant `stop` abort, floating overlay progress, and an honest ToS/policy warning before starting. Starts only after explicit `"OK"` + 3s Sentinel countdown.
- **Domain 3 — Dev Co-Pilot / Repo Review (`lib/agent/repoCopilot.ts`):** Reviews live GitHub repos via `inspectGithubRepo` (structure categories, tests/CI/README/issue/PR findings) and provides an honest architecture review of the in-app **JhatpatCompare** module with concrete structural, contract and prompt-engineering improvement suggestions plus ready-to-use AntiGravity/AI Studio prompts. Never fabricates files or prices; reports inspection failures clearly.
- **Domain 4 — Google Play Deployment Advisor (`lib/agent/playStoreAdvisor.ts`):** Extracts real facts from Gradle/manifest/workflow text, detects blockers (AAB pipeline, release signing, targetSdk/compileSdk, dynamic versionCode, AccessibilityService, `QUERY_ALL_PACKAGES`, build-log errors via `diagnoseBuildLog`) and warnings (sensitive SMS/Call/Contacts permissions, `REQUEST_INSTALL_PACKAGES`, `specialUse` foreground service, native ABI/16 KB checks), with ordered step-by-step resolution paths and the full Play Console publishing checklist. Defaults to inspecting this app's GitHub repo files and degrades honestly when offline/private.
- **Domain 5 — All-Agent Real-Time Lip-Sync (`lib/tts/useSpeechLipSync.ts`, `components/AgentLipSyncAvatar.tsx`, `BlueprintHelmet.tsx`, `EraCoreOrb.tsx`, `DilrubaAvatar.tsx`, `WarRoomMeetView.tsx`, `PhoneHud.tsx`):** Shared audio-amplitude hook driven by the real-time speech bus (`subscribeSpeechLevel`, tagged per agent). Blueprint Helmet gains an audio-synced mouth + glow, ERA Core Orb gains a lip-synced mouth + voice ring, Dilruba avatar is agent-targeted, and every non-Dilruba War Room tile uses an audio-reactive mouth/glow avatar for its specific agent — so all 9 agents show mouth/visual motion matched to their speech envelope.
- **Tests:** Added `fulfillment.test.ts`, `repeatTap.test.ts`, `repoCopilot.test.ts`, `playStoreAdvisor.test.ts`, `masterPromptCommands.test.ts`, `lipSync.test.tsx`, and executor integration tests for strict OK gates/missing-app routing/payment halts/Jhatpat review. Full suite: **568/568 passing**; `tsc --noEmit` clean; production Vite build + `cap sync android` verified.

## Honest Critic Mode, Isolated VAD Barge-In & Levenshtein Transcript Middleware (`v1.2.45`)
- **Backup Baseline:** Git tags `backup/pre-upgrades-20261224` and `backup-pre-jarvis-master-20261224-0852` (commit `d4309ef`).
- **Permissions Note:** Zero new Android permissions added (`AndroidManifest.xml` untouched). Existing Phase 1–7 features, 9 core agents, 13 Instagram skills, and Dilruba avatar/voice are preserved.
- **Honest Critic / No-Yes-Man Mode (`jarvis-prefs.ts`, `identity.ts`, `SettingsPage.tsx`, `SuperAgent.tsx`):** Toggleable in **Settings → Personality / AI Behavior**, default **ON**. Injects a concise anti-sycophancy directive into the central system prompt via `assistantIdentityPrompt()` / `withIdentity()`: no empty flattery or blind openers (`"Sahi baat hai boss"`, `"Great idea!"`, `"You're absolutely right"`, `"Bolo Boss"`), and direct pushback with reasons + concrete trade-offs when an idea, plan, calculation, or assumption has a flaw — across Hindi, Hinglish, and English.
- **Live Phone Bug Verification & Hardening (`executor.ts`, `contextBuffer.ts`, `PhoneHud.tsx`):** Verified native Android Settings intents, fuzzy multi-token contact lookup + provenance (`"call lagao Amit basket"` → `"Amit Big Basket"`, `"yeh number kaise mila"` → phone Contacts provenance), and grounded follow-ups (`"tumne search nahi kiya"`). Replaced timestamp race in latest-tool detection with a monotonic `getLastToolSeq()` so same-millisecond tool events cannot overwrite detailed contact provenance. Unified status bar/placeholder name healing through `sanitizeAssistantName()` (`Dilrubaln` / `DilrubaIn` → `Dilruba`).
- **Isolated VAD / Barge-In State Machine (`mobile/src/lib/voice/vad.ts`):** Pure dependency-free controller with `LISTENING`, `SPEAKING`, `BARGE_IN` states, RMS energy detection, and an analyser frame pump. While `SPEAKING` the mic stays monitored; the first qualifying speech-energy frame synchronously invokes `stopSpeech` and enters `BARGE_IN`, cutting the assistant audio stream immediately. Wired into the browser voice loop in `UltronPage.tsx` with existing barge-in preference respected.
- **Levenshtein Auto-Correction Middleware (`mobile/src/lib/voice/autocorrect.ts`):** Transcript middleware runs before instant-command/intent parsing (`parseCommand`, `voice/loop.ts`, `UltronPage.tsx`), correcting STT typos/phonetic spellings of known entities (`watsapp`/`watsap` → `WhatsApp`, `yotube` → `YouTube`, `setings` → `Settings`, `gemni` → `Gemini`, `instgram` → `Instagram`) with conservative guards to preserve ordinary words, plurals, contact names, punctuation, and slash commands.
- **Tests:** Added `vad.test.ts`, `autocorrect.test.ts`, and `honestCritic.test.ts`. Full suite: **530/530 passing**; `tsc --noEmit` clean; production Vite build + `cap sync android` verified.

## Live Phone Bug Fixes — System Settings, Fuzzy Contacts, Grounded Context & Dilruba Typo (`v1.2.44`)
- **Backup Baseline:** Git tag `backup/pre-live-bugfixes-v1244` (commit `afc4758`).
- **Permissions Note:** Zero new Android permissions added (`AndroidManifest.xml` untouched).
- **Open System Settings (`UltronAutomationPlugin.java`, `device-control.ts`, `commands.ts`, `executor.ts`, `UltronPage.tsx`):** Mapped `settings`, `setting`, `phone settings`, `android settings`, `wifi settings`, `bluetooth settings`, `accessibility settings`, and `app settings` directly to native `Settings.ACTION_*` intents across parser, executor, structured AI tool handler, `openApp()`, and `openAppByName()` — eliminating `Unknown app: settings`.
- **Contact Fuzzy Search & Provenance (`CallsSmsPlugin.java`, `contactMatch.ts`, `calls-sms.ts`, `executor.ts`):** Added multi-token + Levenshtein fuzzy matching (e.g., `"call lagao Amit basket"` finds `"Amit Big Basket"` / `"Amit BigBasket"` and suggests closest alternatives instead of immediately failing), and persisted contact provenance (`phone Contacts`, name, number) in short-term context so `"yeh number kaise mila"` / `"kahan se mila"` replies factually instead of hallucinating wrong names.
- **Grounded Follow-Up Replies (`contextBuffer.ts`, `executor.ts`, `UltronPage.tsx`):** Every non-chat tool outcome updates a dedicated `[LATEST TOOL RESULT]` anchor in `contextBuffer.ts`, and follow-ups like `"tumne search nahi kiya"` or `"yeh number kaise mila"` answer deterministically from the latest action instead of drifting back to older errors (`settings`).
- **Dilruba Typo Hardening (`fuzzy.ts`, `registry.ts`, `PhoneHud.tsx`):** Widened typo healing regex to `/\bdilruba[\s._-]*[il1|]n\b/gi` (catches both `Dilrubaln` and capital-I `DilrubaIn` / `Dilruba1n`) across settings, overrides, status bar (`9 Agents · Dilruba active`), and chat placeholder (`Ask Dilruba…`).

## StarDive-Inspired Android UX, Speed & Tap Safety (`v1.2.43`)
- **Backup Baseline:** Git tag `backup/pre-stardive-ux` (commit `5e8b0da`).
- **Permissions Note:** Zero new Android permissions added (`AndroidManifest.xml` untouched). Zero iOS/Swift/`iCTRL`/Dynamic Island code copied. Preserves keyless Microsoft Edge Neural TTS (`hi-IN-SwaraNeural`, rate `1.04`, pitch `+3%`), all Phase 1–7 features, Instagram skills, and all 9 unrestricted core agents.
- **Instant Zero-LLM Voice Commands & Interrupts (`stardiveControls.ts`, `loop.ts`, `UltronPage.tsx`):** `stop`, `home`, `back`, `scroll down`, and `scroll up` (plus Hinglish aliases) execute locally without waiting on the LLM; `stop` also cancels any active 3s countdown, halts Visual Agent, stops TTS, and clears pending confirmations.
- **Early-Start Safe Actions + Streaming Action Lines (`JarvisVoiceService.java`, `UltronAutomationPlugin.java`, `automation.ts`, `loop.ts`, `visualAgent.ts`):** Native `voicePartial` listener (guarded by wake word/active window and Boss Voiceprint Lock) triggers safe standalone app opens (`open "Maps"`, `open "Instagram"`, etc.) early while holding typing and risky intents until final utterance; `StreamingActionBuffer` / `parseStreamingActionLine()` parses plain action lines (`tap <id>`, `type "..."`, `open "..."`, `scroll down/up`).
- **Smart Tap Safety, Grouping & 3-Second Countdown (`visualAgent.ts`, `loop.ts`, `PhoneHud.tsx`):** Groups consecutive taps on static keypad/calculator layouts (rapid 90ms pacing without extra screenshots), rechecks target freshness if snapshot age is `>= 2s`, auto-stops before a 3rd nearby coordinate tap leaving screen controls unchanged (outside static layouts), and displays a cancellable 3-second countdown banner + Floating Orb STOP overlay on top of Sentinel confirmation for risky actions.
- **Diagnostics — Recent Taps Log (`RecentTapsDiagnosticsCard.tsx`, `SettingsPage.tsx`, `SelfUpgradeCenterCard.tsx`):** In-memory newest-first ring buffer (max 20 attempts showing target, coordinates, screen age, and outcome badge with **Clear** button).

## Dilruba Natural Flow, Smooth Edge-TTS Speech & Typo Fix (`v1.2.42`)
- **Removed Repetitive "Bolo Boss" Opener (`identity.ts`, `personaConfig.ts`, `registry.ts`):** Updated system prompts so replies sound like a natural conversational friend instead of starting every message with `"Bolo Boss"` / `"Haan ji Boss"`, and added `stripLeadingForcedOpener()` when meaningful prose follows.
- **Smooth Continuous Speech (`elevenlabs.ts`, `UltronPage.tsx`, `speechHumanizer.ts`, `EdgeTtsPlugin.java`):** Added `chunkForSmoothSpeech(text, 250)` so short replies never split per sentence/comma/colon into separate Edge-TTS WebSocket calls; removed artificial `<break time="..."/>` pauses and choppy ellipses; tuned `hi-IN-SwaraNeural` default to `rate: 1.04`, `pitch: +3%` (auto-upgrading old `0.98` / `+4%` default).
- **Typo Auto-Heal (`fuzzy.ts`, `registry.ts`, `PhoneHud.tsx`):** Automatically heals `"Dilrubaln"` → `"Dilruba"` in both stored settings/overrides and live UI labels (`"Dilruba active"` and `"Ask Dilruba…"`).

## Keyless Microsoft Edge Neural TTS Upgrade (`v1.2.41`)
- **Direct On-Device Edge-TTS (`EdgeTtsDrm.java`, `EdgeTtsPlugin.java`, `edge-tts.ts`):** Replaced ElevenLabs HTTP calls (no more HTTP 401 quota popups) with a free, unlimited, keyless pure-Java RFC 6455 TLS WebSocket client using Edge v2 `Sec-MS-GEC` tokens, SSML prosody (`rate`/`pitch`), and native `MediaPlayer` playback. Strict `3000 ms` connect/handshake timeout with automatic clock-skew retry; zero new Gradle dependencies and zero new Android permissions.
- **9 Distinct Natural Neural Voices (`elevenlabs.ts`):** `Dilruba` (`hi-IN-SwaraNeural`, rate `0.98`, pitch `+4%`), `Hacker` (`hi-IN-MadhurNeural`, `1.02`, `-3%`), `Spidey` (`en-IN-PrabhatNeural`, `1.08`, `+2%`), `Thunder` (`en-US-GuyNeural`, `0.95`, `-8%`), `Vision` (`en-IN-NeerjaNeural`), `Biz` (`en-US-AriaNeural`), `Jarvis` (`en-GB-RyanNeural`), `Sentinel` (`en-GB-SoniaNeural`), `Ultron` (`en-US-ChristopherNeural`).
- **Silent Offline Fallback & Voice Manager UI (`AgentsPipelineTab.tsx`, `WarRoomMeetView.tsx`, `UltronPage.tsx`, `PhoneSetup.tsx`, `SuperAgent.tsx`):** Silently falls back to Android built-in `TextToSpeech` with matched locale/gender/pitch/rate when offline or timed out; removed ElevenLabs 401 error listeners/banners and added live neural voice dropdown, rate slider (`0.70×–1.30×`), pitch slider (`-20%` to `+20%`), preview button, and **Test All 9 Voices**.

## JARVIS ULTRA — Full Audit, Bug Fixes, AI Brain 2.0 & Security Hardening (`v1.2.40`)
- **Backup Baseline:** Git tag `backup/pre-jarvis-ultra-audit-fixes` (commit `5f03bdc`).
- **Permissions Note:** Zero new Android permissions added (`AndroidManifest.xml` untouched).
- **AI Brain 2.0 Hardening (`mobile/src/lib/ai/router.ts`, `AiModelManagerCard.tsx`):** Added 30 s `AbortSignal.timeout` on all provider requests, `assertSecureEndpoint()` HTTPS-only check, user-configurable provider priority (`loadProviderPriority` / `saveProviderPriority`), `checkProviderHealth()` / `checkAllProvidersHealth()` + **Check Key Health** UI button, and `streamRoutedCloudFirst()` SSE streaming with automatic fallback.
- **Real Bug Fixes:** Fixed `SNAPSHOT_KEYS` mismatch (`'ultron.jarvis.extPrefs'` → `'jarvis.extended.prefs'` + added priority/content pipeline keys) in `upgrade/engine.ts`; blocked remote plain-`http://` URLs in `smartHome.ts`; explicitly set `targetSdkVersion` in `mobile/android/app/build.gradle`; added `--testTimeout=15000` in `.github/workflows/android.yml`; replaced silent `catch` blocks with safe `Log.w` diagnostics in `MainActivity.java`, `FloatingOrbService.java`, and `JarvisVoiceService.java`.
- **Battery & Bluetooth Helpers:** Throttled `FloatingOrbService` idle orb redraw from 20 fps to 1 Hz; added permissionless `JarvisVoiceService.hasBluetoothInputDevice(Context)` helper.
- **Deliverable Docs Added:** `AUDIT_REPORT.md`, `FEATURE_STATUS.md`, `BUG_REPORT.md`, `IMPLEMENTATION_PLAN.md`, `BUG_FIX_REPORT.md`, `API_SETUP_GUIDE.md`, `BUILD_GUIDE.md`, `SECURITY_REPORT.md`.

## Instagram Growth Pack Polish — Meta Muse / OpenAI-Compat Video, MP4 Persistence & Auto-Pickup (`v1.2.39`)
- **Backup Baseline:** Git tag `backup/pre-ig-pipeline-polish` (commit `4b5d99c`).
- **Permissions Note:** Zero new Android permissions added (reuses existing `SafFiles`, `@capacitor/filesystem`, and Drive `drive.file` scope).
- **Meta Muse Video & OpenAI-Compatible Endpoints (`videoGenerator.ts`):** Added `'muse'` and `'openai_compat'` (`/v1/videos/generations` with `{ model, prompt, size: "1080x1920", seconds }`) plus optional Keystore model override (`VIDEO_GEN_MODEL_KEY`), parsing both URL (`data[0].url` / `video_url` / `videoUrl`) and base64 (`b64_json`).
- **Automatic MP4 Persistence & Drive Upload (`videoGenerator.ts`, `driveSync.ts`, `contentPipeline.ts`):** Saves generated MP4 clips locally to a linked SAF folder or `Directory.Data/Jarvis-Brain/Content/` and uploads binary MP4 bytes to Drive `/Jarvis-Brain/Content/` via `multipart/related`.
- **Path 2 MP4 Auto-Detector (`videoGenerator.ts`, `InstagramGrowthStudioCard.tsx`):** Scans linked Downloads / Movies / Gallery / Content SAF folders newest-first for `.mp4` files with 1-tap linking into Step D while keeping Sentinel confirmation ON for posting & DMs.

## Instagram Growth Pack (13 Skills + 26 Hooks) & End-to-End Video Pipeline
- **Backup Baseline:** Git tag `backup/pre-ig-skills-pipeline` & branch `backup/v1.2.37-pre-ig-pipeline` (commit `9ed3cf8`).
- **Permissions Note:** Zero new Android permissions added.
- **13 MIT Instagram Agent Skills (`igHooks.ts`, `igSkills.ts`):** Adapted from `Jakeschincariol/instagram-agent-skill` (MIT License) — `/ig-reel` (with all **26 Hook Formulas** + scorer/classifier), `/ig-viral`, `/ig-caption` (125-char Feed cut linter), `/ig-carousel`, `/ig-story`, `/ig-comment`, `/ig-reply`, `/ig-dm`, `/ig-repurpose`, `/ig-audit`, `/ig-profile` (12-item 100pt rubric), `/ig-plan`, `/ig-human` (invisible-char/AI-slop detector & humanizer). Wired to AI router, `instagram_growth_pack` skill toggle, and Hindi/Hinglish/English voice triggers.
- **Real Video-Making Pipeline (`videoGenerator.ts`, `contentPipeline.ts`):**
  - Step A: Splits Reel scripts into 3–4 short 9:16 video scenes (~8s each, 24–32s total) + humanized caption + hashtags + audio cue.
  - Step B: Saves script + scene prompts into `J.A.R.V.I.S` Gemini Notebook, SQLite Brain & Google Drive `/Jarvis-Brain/Content/`.
  - Step C: **Path 1 (API)** connects Keystore `MEDIA_GEN_VIDEO_KEY` (Google Veo / Kling / Runway / Custom REST); **Path 2 (No-API fallback)** copies scene prompts & opens Gemini app to generate/download MP4.
  - Step D: Queues ready MP4 + caption/hashtags for Instagram Graph API v21.0 with **Sentinel confirmation ON** before final posting/DMs.
- **UI (`InstagramGrowthStudioCard.tsx`):** Mounted inside **Life & Rules → Social Ops**.

## JARVIS ULTRA — Phase 7 (Advanced Ecosystem & Completion)
- **Backup Baseline:** Git tag `backup/pre-ultra-phase7` & branch `backup/v1.2.36-pre-ultra-p7` (commit `1a3aff9`).
- **Permissions Note:** Zero new Android permissions added in Phase 7.
- **Declarative Custom Skill / Plugin Builder (`mobile/src/lib/ecosystem/customSkills.ts`):** Safe JSON action schema (`open_url`, `webhook_get`, `webhook_post`, `speak_prompt`, `enqueue_task`) with zero `eval()`, secret-leak blocking, and Sentinel confirm for POST webhooks.
- **Local Knowledge Graph (`mobile/src/lib/ecosystem/knowledgeGraph.ts`):** Zero-dep SVG node/edge graph linking tasks, smart rules, habits, learning plans, content posts, and custom skills via keyword overlap.
- **Smart Home / IoT (`mobile/src/lib/ecosystem/smartHome.ts`):** Opt-in Home Assistant REST API adapter (Keystore URL + token, 2-step Confirm before toggling switches/locks).
- **AI Model Benchmark Suite (`mobile/src/lib/ecosystem/benchmark.ts`):** Deterministic 3-prompt latency & pass/fail benchmark across configured AI providers.
- **UI (`EcosystemTab.tsx`):** Added **Ecosystem** tab (`Plugins & Graph` | `Smart Home` | `Benchmarks`).

## JARVIS ULTRA — Phase 6 (Vision/Docs, Learning/Creative Studio, Security & Crash Center)
- **Backup Baseline:** Git tag `backup/pre-ultra-phase6` & branch `backup/v1.2.35-pre-ultra-p6` (commit `5ab41cd`).
- **Biometric Lock (`SecurityLockPlugin.java`, `security-lock.ts`):** Added `USE_BIOMETRIC` permission; uses platform `BiometricPrompt` (API 28+) with `KeyguardManager` fallback (API 26–27) — zero new Gradle dependencies.
- **Vision & Document Scanner (`mobile/src/lib/vision/docScanner.ts`):** Image brightness & Laplacian sharpness/blur checker + pure-JS multi-page JPEG **Images → PDF 1.4** writer.
- **Translator, Quiz, Learning & Creative Studio (`mobile/src/lib/learning/studio.ts`):** Dual-language AI translator, MCQ quiz generator + score average tracker, learning plan milestones, creative brief builder (thumbnail/logo/poster/video/music), and optional Keystore Media Gen API key slots.
- **Security, Audit & Crash Center (`mobile/src/lib/security/center.ts`):** Salted SHA-256 PIN App Lock in Keystore, global uncaught crash/rejection logger (secret-redacted, wired in `main.tsx`), unified permission & action audit log, PBKDF2 + AES-256-GCM encrypted backup export, and 2-step selective wipe.
- **UI (`SecurityVisionTab.tsx`):** Added **Vision & Security** tab (`Vision & Studio` | `Security & Audit` | `Crash Logs`).

## JARVIS ULTRA — Phase 5 (Controlled Self-Upgrade Engine)
- **Backup Baseline:** Git tag `backup/pre-ultra-phase5` & branch `backup/v1.2.34-pre-ultra-p5` (commit `092c1e8`).
- **Permissions Note:** Zero new Android permissions added in Phase 5.
- **Controlled Self-Upgrade Engine (`mobile/src/lib/upgrade/engine.ts`):**
  - GitHub module inventory scanner, `package.json` dependency freshness checker, structured `UpgradeProposal` schema with safety validator (blocks Sentinel-weakening, auto-merge, `eval()`, and risky permission escalation).
  - Non-secret config snapshot backup & 2-step rollback registry (never exports API keys or Keystore secrets).
  - Approval-gated Draft PR creator under `docs/upgrade-proposals/` (never merges or writes directly to `main`), in-app `CHANGELOG.md` viewer, and post-upgrade self-diagnostic runner.
- **UI (`SelfUpgradeCenterCard.tsx`):** Mounted inside **Self-Upgrade** tab without altering existing research/PR/release-draft flow.

## JARVIS ULTRA — Phase 4 (Smart Automation IF/ELSE Rules, Personal Assistant Suite & Social Adapters)
- **Backup Baseline:** Git tag `backup/pre-ultra-phase4` & branch `backup/v1.2.33-pre-ultra-p4` (commit `3fb0268`).
- **Android Calendar Plugin (`CalendarPlugin.java`, `calendar.ts`):**
  - Added `READ_CALENDAR` / `WRITE_CALENDAR` runtime permissions (no location permissions added).
  - Supports upcoming event listing & event creation with permissionless `ACTION_INSERT` fallback.
- **Smart Automation Engine (`mobile/src/lib/automation/rulesEngine.ts`):**
  - IF/ELSE rule evaluator across `battery_below`, `battery_charging`, `network_type`, `notif_keyword`, and wrap-around `hour_window` triggers with optional `AND`/`OR` extra condition, cooldowns, templates, pause/resume toggle, and execution history ring buffer.
- **Personal Assistant Suite (`mobile/src/lib/personal/assistantStore.ts`):**
  - To-Do & Shopping lists, Birthdays tracker (with 30-day upcoming calculator), Expense tracker (monthly totals by category), Goals & Habit tracker (streak counter), and Voice Notes recorder (`MediaRecorder` short clips).
- **Social Calendar & Adapters (`mobile/src/lib/social/adapters.ts`):**
  - Content Calendar (`instagram`, `youtube`, `facebook`, `telegram`) + optional Keystore-backed Telegram Bot API and Facebook Page Graph v21.0 adapters gated behind 2-step Confirm Sentinel approval.
- **UI (`PersonalTab.tsx`):** Added **Life & Rules** tab (`Smart Rules` | `Life Suite` | `Social Ops`).

## JARVIS ULTRA — Phase 3 (Task Queue DAG, Web Intel & Dev Workbench)
- **Backup Baseline:** Git tag `backup/pre-ultra-phase3` & branch `backup/v1.2.32-pre-ultra-p3` (commit `3286315`).
- **Permissions Note:** Zero new Android permissions added in Phase 3 (pure TypeScript + React reusing `SecureKeys`, `fflate`, `SafFiles`).
- **Autonomous Task Queue (`mobile/src/lib/agents/taskQueue.ts`):**
  - `P0`–`P2` priority queue, DFS dependency cycle detection, `pause` / `resume` checkpointing, exponential retry backoff, 6 specialist sub-role bindings, and Sentinel approval gate for sensitive tasks.
- **Browser & Web Intelligence (`mobile/src/lib/web/intel.ts`):**
  - Optional Keystore-backed Google Custom Search (CSE) & Bing Web Search v7 connectors with fallback to default/DuckDuckGo.
  - Safe `http(s)` webpage text/price/heading extractor, multi-URL comparator, YouTube public caption XML transcript parser, and Sentinel form-fill preview flagging sensitive fields (`password`, `OTP`, `PIN`, `CVV`, `Aadhaar`, `PAN`).
- **Coding & Dev Workbench (`mobile/src/lib/dev/workbench.ts`):**
  - LCS line-by-line code diff viewer (`+N / -M`), project ZIP scaffold exporter (`react-ts-vite`, `node-ts-api`, `python-fastapi`, `capacitor-plugin`), GitHub deep repo inspector (file tree + open PRs + open issues), and deterministic build/error log diagnoser (`TS`, `Java/Gradle`, `Vite`, `Vitest`).
- **UI (`WorkIntelTab.tsx`):** Added **Tasks & Dev** tab (`Task Queue` | `Web Intel` | `Dev Workbench`).

## JARVIS ULTRA — Phase 2 (Device Control Center, Calls & SMS Option B, SAF File Manager)
- **Backup Baseline:** Git tag `backup/pre-ultra-phase2` & branch `backup/v1.2.30-pre-ultra-p2` (commit `df3c572`).
- **Android Manifest Permissions (Approved):**
  - Added `ACCESS_NETWORK_STATE`, `ACCESS_NOTIFICATION_POLICY` (DND).
  - Added Option B personal sideload runtime permissions (`READ_CONTACTS`, `CALL_PHONE`, `READ_CALL_LOG`, `READ_SMS`, `SEND_SMS`) gated behind runtime requests and **Sentinel confirmation** (with permissionless `ACTION_DIAL` / `ACTION_SENDTO` fallbacks).
- **Device Control Center (`DeviceControlPlugin.java`, `device-control.ts`, `perfReport.ts`):**
  - Live Battery (`%`, charging, °C, voltage, health), RAM, `StatFs` Storage, CPU cores/arch/best-effort load, Network type & `TrafficStats` throughput, DND toggle, Countdown Timers, Hotspot/Storage/Battery/Location/Developer/Accessibility/App Info settings shortcuts, Power Menu assist (`GLOBAL_ACTION_POWER_DIALOG`), installed apps & dangerous-permission audit inspector, and Markdown Performance Report builder.
- **Calls & SMS — Option B (`CallsSmsPlugin.java`, `calls-sms.ts`, `spamCheck.ts`, `pendingComms.ts`):**
  - Contact search, call log / missed-call summary, SMS inbox reader with heuristic spam/phishing/APK scanner & OTP code redaction, dialer/direct-call and draft/direct-SMS flows.
  - Direct calls and SMS are strictly gated behind Sentinel confirmation (`placeCall` / `sendSms` pending actions in `executor.ts`, `voice/loop.ts`, and `PhoneHud.tsx`).
- **SAF External File Manager (`SafFilesPlugin.java`, `saf-files.ts`, `docTools.ts`):**
  - Official Android Storage Access Framework (`ACTION_OPEN_DOCUMENT_TREE` + `DocumentsContract`, zero `MANAGE_EXTERNAL_STORAGE`).
  - Recursive search, create folder, rename, copy, move, 2-step confirm delete, streaming SHA-256 duplicate finder (size-first collision check).
  - Reuses `fflate` for safe ZIP create/extract (zip-slip protection + 40 MB cap), `.docx` / `.xlsx` / `.pptx` readers, `.docx` generator, and multi-page PDF 1.4 generator.
- **UI & Voice Routing (`DeviceTab.tsx`, `SuperAgent.tsx`, `commands.ts`):**
  - Added **Device & Files** tab (`Control Center` | `Calls & SMS` | `SAF File Manager`).
  - Added voice intents for `dnd`, `timer`, `powerDialog`, `openSystemSettings`, `readCalls`, `readSms`, `call`, and `sms`.

## JARVIS ULTRA — Phase 1 (Core Foundation & AI Model Manager)
- **Backup Baseline:** Git tag `backup/pre-ultra-phase1` & branch `backup/v1.2.29-pre-ultra` (commit `b23cd3c`).
- **Unified Multi-Provider AI Router (`mobile/src/lib/ai/router.ts`):**
  - Added **OpenAI (ChatGPT)**, **Anthropic (Claude native `/v1/messages`)**, and **Hugging Face (`router.huggingface.co/v1`)** alongside existing Gemini, OpenRouter, NVIDIA NIM, Groq, and DeepSeek.
  - Added **Complexity Classifier** & **Auto Model Selection** (`auto` / `fast` / `powerful`), selecting fast models for simple turns and powerful models for coding/audit/research/architecture queries.
  - Added **Multi-Model Side-by-Side Comparison (`compareModels`)** with transparent latency, token, cost, and quality heuristic scoring.
  - Added **Claim Verification Pass (`verifyAnswerClaims` / `needsVerification`)** flagging uncertain numeric/date/version/pricing/legal claims when enabled.
- **Real-Time AI Model Telemetry (`mobile/src/lib/ai/telemetry.ts`):**
  - Tracks per-call latency (`ms`), provider, model, success/error counts, estimated tokens, and estimated USD cost (never stores API keys or prompts).
- **6 Callable Specialist Sub-Roles (`mobile/src/lib/agents/specialistRoles.ts`):**
  - Added `browser`, `file`, `web`, `upgrade`, `testing`, and `recovery` sub-roles routed via `agentPipeline`, while keeping **all 9 core agents** (`Jarvis`, `Ultron`, `Spidey`, `Thunder`, `Vision`, `Hacker`, `Biz`, `Sentinel`, `Dilruba` + pink holographic avatar + Voice ID `06llJPvI62CjqSWOX9Gp`) **100% unrestricted**.
- **Phase 1 UI Screens:**
  - `AiModelManagerCard.tsx`: Auto/Fast/Powerful routing toggle, Verify Claims toggle, Light/Dark appearance toggle, Free/Paid provider badges, Side-by-Side Compare runner, live Latency/Token/Cost summary table, and 6 Specialist Sub-Roles strip.
  - `MemoryManagerCard.tsx`: Unified search/filter/pin/delete across **Permanent Pinned Memory**, **Per-Agent Adaptive Memory** (all 9 agents), and **Project Status Logs** (alongside existing Core Memory editor).
  - Optional **Light Appearance** CSS overrides (default Dark Iron Man Blueprint HUD untouched).
- **Permissions Note:** Zero new Android permissions added in Phase 1. *(Approved plan for Phase 2: Option B sideload runtime permissions for Calls & SMS gated behind Sentinel confirmation.)*

## Baseline — v1.2.29 (`b23cd3c`, `versionCode: 128`)
- Hardcoded Dilruba ElevenLabs Voice ID `06llJPvI62CjqSWOX9Gp` + visible HTTP error reporting (`401/402/404/429`) + female Android TTS fallback.
- Strict half-duplex voice lock (`JarvisVoiceService` + `FloatingOrbService` `LISTENING`/`THINKING`/`SPEAKING` states + ~550ms echo cooldown, removed `STREAM_MUSIC` mute).
- WhatsApp Send Button 3-layer fallback + composer-cleared check + zero-LLM `"send button dabao"` / `"bhej do"` shortcut.
- Instagram Reel vertical swipe (`78% ↔ 22%`), double-tap like, and center-tap pause/play shortcuts.

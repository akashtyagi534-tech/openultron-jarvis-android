# Android Automation & Integration Layer

A modular layer added on top of the HUD. Nothing in OpenUltron or OpenJarvis was removed; the upstream trees under `upstream/` are untouched. Each module is separate, off by default, and controlled by Android's own permission screens.

| # | Module | Native | Web API |
|---|---|---|---|
| 1 | Notification reader | `automation/UltronNotificationListener.java` | `plugins/automation.ts` |
| 2 | Accessibility app controller & text reader | `automation/UltronAccessibilityService.java` | `plugins/automation.ts` |
| 3 | Screen capture + OCR + vision | `automation/UltronScreenPlugin.java`, `ScreenCaptureService.java` | `plugins/screen.ts`, `lib/orchestrator.ts` |
| 4 | AI orchestrator bridge | `automation/UltronAutomationPlugin.java` | `lib/orchestrator.ts` |
| 5 | Social media automation | - (APIs from the web layer) | `lib/social/*` |
| 6 | Permission-based self-upgrade | `ApkInstallerPlugin.java` | `lib/updater.ts`, `components/MobileExtras.tsx` |
| 7 | Persistent memory brain | `automation/BrainMemoryPlugin.java`, `MemoryDb.java` | `plugins/brain-memory.ts`, `lib/memory/brain.ts` |
| 8 | Hands-free wake-word loop | `automation/JarvisVoiceService.java` | `lib/voice/{loop,commands}.ts` |
| 9 | Floating orb | `automation/FloatingOrbService.java`, `MainActivity.java` | `lib/jarvis-nav.ts`, `components/SuperAgent.tsx` |
| 10 | Multi-AI key pool & agent executor | - (web layer) | `lib/ai/router.ts`, `lib/agent/executor.ts`, `lib/orchestrator.ts` |
| 11 | Autonomous R&D upgrade drafts | GitHub API from the web layer | `lib/agent/research.ts` |
| 12 | Unified business workflows | - (pure web layer + optional backends) | `lib/workflows/*`, `components/SuperAgentApps.tsx` |

The **Studio** tab in the bottom sheet (`components/StudioPanel.tsx`) holds the original manual tools. The full super-agent dashboard is the **Jarvis** tab (Sparkles button in the top bar), with five tabs: `Voice Orb`, `Notes & Brain`, `Apps & Workflows`, `Self-Upgrade`, `Settings & Permissions`. Every capability also appears in **Settings → What this app can do**.

## Permission model

| Module | Android permission/consent | How the user grants it | Revoke |
|---|---|---|---|
| 1 | Notification access | Studio → Enable → Android's notification-access list | same screen |
| 2 | Accessibility | Studio → Enable → Android's accessibility settings | same screen |
| 3 | MediaProjection | Android's own dialog on every capture | automatic after each shot |
| 3 | Camera/mic | runtime permission | Android app settings |
| 4 | Accessibility (types/taps) | same as module 2 | same |
| 5 | Your own YouTube/Instagram OAuth tokens | Studio → Connectors (stored in Keystore) | Forget button |
| 6 | Install unknown apps | Android's installer settings, requested only when you install | Android settings |
| 8 | Microphone + foreground service | runtime `RECORD_AUDIO` + `FOREGROUND_SERVICE_MICROPHONE` | Voice Orb tab / Settings onboarding checklist | Voice Orb → stop |
| 9 | Display over other apps (`SYSTEM_ALERT_WINDOW`) + `FOREGROUND_SERVICE_SPECIAL_USE` | Android's overlay settings | Settings onboarding checklist / Voice Orb tab | Hide orb or long-press it |
| 10 | `QUERY_ALL_PACKAGES` | install-time only, used solely by the app bridge to launch named apps | manifest | uninstall |
| 11 | GitHub token (fine-grained, your repo only) | stored in Keystore via Settings → Self-Upgrade | Forget button |
| 12 | Optional backend base URLs + API keys | Settings → Apps & Workflows | Forget button |

No location, contacts, SMS or storage permissions are requested. Foreground services are always visible: `ScreenCaptureService` exists only during one screenshot, `JarvisVoiceService` shows a persistent "Jarvis is listening" notification, and `FloatingOrbService` shows an "Ultron orb is showing" notification; both stop from the UI or their notification/action and never read the microphone or screen on their own.

## 1. Notification reader

- `NotificationListenerService` stores the newest 200 notifications (app package, title, text, subtext, time, ongoing) in memory only.
- API: `notifications({limit, pkg})`, `clearNotifications()`, and a `notification` event.
- Nothing is uploaded automatically. The Studio shows WhatsApp/Gmail/Instagram/system filters; "Ask Ultron about this" is the only thing that sends a notification's text to a model.
- The buffer disappears when the process dies; there is no disk history.

## 2. App controller & text reader

- `AccessibilityService` exposes the visible `AccessibilityNodeInfo` tree as JSON (text, description, hint, class, view id, bounds, clickable/editable/scrollable).
- Actions: `tap({text | x,y})`, `scroll({direction})`, `typeText({text})`, `press({action: back|home|recents})`.
- Tap falls back from `ACTION_CLICK` to a gesture at the node's centre; typing falls back from `ACTION_SET_TEXT` to focus + clipboard paste; scrolling falls back to a swipe.
- The service does nothing on accessibility events: it only answers calls from the HUD after the user asks.

## 3. See & read screen

1. User presses **Capture + OCR**.
2. Android shows its MediaProjection consent dialog (every time).
3. A short-lived foreground service with a visible notification keeps the projection legal on Android 14+.
4. One frame is captured, OCR'd on-device with ML Kit (Latin script), and returned as text + JPEG.
5. The JPEG goes to a vision model **only** when the user asks a question about it (`askAboutImage`). It is not stored.

Accessibility reading (`Read screen`) is a lighter path that returns the text hierarchy without a screenshot.

## 4. AI orchestrator bridge

- **Cloud reasoning:** `askCloud()` reuses the HUD's provider routes (OpenRouter, NVIDIA, Google, Claude, OpenAI, or your own endpoint) with the keys already configured, trying each in order. Vision uses the same path with an image.
- **App bridge:** `askApp({app, prompt})` opens AntiGem / Gemini / ChatGPT / WhatsApp / Instagram, types the prompt with accessibility, presses send, and reads the new lines off the screen. Sending needs a second confirmation press in the UI.
- This is best effort by nature: app layouts change. Failures return a clear message, never a fake answer.

## 5. Social media automation

`lib/social/` is split into small modules:

- `script.ts` - one prompt produces title, script, description, tags, caption, thumbnail idea; `parseGenerated` tolerates prose around the JSON.
- `pipeline.ts` - the video pipeline is a hook: manual, or a webhook that receives the script and returns `{videoUrl}`. Rendering does not happen on the phone.
- `youtube.ts` - Data API v3 with your own OAuth token (or refresh token + client id): channel info, metadata update, resumable private upload.
- `instagram.ts` - Graph API reel publishing from a public video URL (Instagram fetches the media itself).
- `store.ts` - drafts and the approval state machine, with an audit log.
- `publish.ts` - the **only** code that posts, and it re-checks `status === 'approved'` itself.

Flow: generate → save draft → queue → **Approve / Reject** → publish (second confirm) → audit. A rejected or unapproved draft can never be posted, even if the UI is buggy.

## 6. Permission-based self-upgrade

- **Check GitHub Releases:** `latestGitHubRelease()` reads `akashtyagi534-tech/openultron-jarvis-android` and shows the tag, notes and assets.
- **Signed update:** the app verifies an Ed25519-signed manifest with your trusted public key, shows version/notes/size/security changes/compatibility, and only then offers **Approve** or **Reject**.
- Download happens after approval; SHA-256 is verified against the signed value; Android's installer asks for the final confirmation.
- Without a signed manifest the app refuses to install and only offers the release page.
- Full details in `docs/ARCHITECTURE.md` §6.

## 7. Super-agent layer (voice-first, hands-free)

The dashboard lives in `components/SuperAgent.tsx` (+ `SuperAgentApps.tsx`, `superagent/ui.tsx`); the singleton voice loop is `lib/voice/loop.ts` so closing the sheet never stops listening.

### 7.1 Voice loop and commands

- `JarvisVoiceService` is a microphone-typed foreground service using Android's `SpeechRecognizer` (`en-IN`). With the wake word on it ignores phrases until it hears "Jarvis"/"जार्विस"; with it off every phrase is a command. `UltronAutomationPlugin` registers the service hook and emits `voiceCommand` events to the WebView.
- `lib/voice/commands.ts` is a pure parser: notes (`note likho`), rules (`yaad rakho`), recall, WhatsApp read/compose/send, app macros (`Gemini se poochho …`, `ChatGPT ko bolo …`, `YouTube par lofi songs chalao`), open app, screen question, self-upgrade research, web search, or a normal chat question.
- `lib/voice/loop.ts` turns each phrase into an intent, runs it with `lib/agent/executor.ts`, speaks the reply with Android TTS (`hi-IN` by default, Hinglish-aware) and listens again.
- **Read-back gate:** every WhatsApp send - whether asked as compose or send - is read back ("Bhej doon? …") and waits for a spoken `haan`/`nahi` or the buttons in the Voice Orb tab. "Nahi" leaves the draft open. `yesNo()` is pure and tested.
- Optional speaker check is a toggle in Settings, carried out best-effort through a linked PC voice check and explicitly fails open when no audio sample is available; it is labeled honestly in the UI.
- App macros (`askApp`) open Gemini/ChatGPT, type the prompt with accessibility, press send and read the new screen lines; YouTube search uses the native `openUrl` (http/https only) to open `youtube.com/results?search_query=…`.

### 7.2 Brain memory

- `BrainMemoryPlugin` (`put`, `get`, `all`, `search`, `delete`, `clear`, `stats`) backs onto SQLite (`MemoryDb`, table `memories`) on Android and IndexedDB/localStorage in the browser.
- Kinds: note, task, reminder, idea, config, checklist, preference, rule, conversation.
- `lib/memory/brain.ts` scores memories for the current question (title/tags weighted above body, small recency bonus) and injects the top matches into the AI system prompt via `memoryContext()` in `askWithMemory` (`lib/orchestrator.ts`).
- Memories that look like passwords, OTPs, PINs, tokens or API keys are refused in both the Java plugin and the TS layer. Secrets belong in `SecureKeys`.
- Every chat turn is stored compactly with `rememberTurn()` so the assistant remembers earlier conversations.

### 7.3 Multi-AI failover router

- `lib/ai/router.ts` stores a pool of Gemini / Groq / DeepSeek / OpenRouter keys inside `SecureKeys` (`ai.keypool`).
- Calls rotate through the pool with a cursor and fail over on any error; the next call starts after whichever key actually succeeded. Both OpenAI-compatible providers (`groq`, `deepseek`, `openrouter`) and Gemini's `generateContent` endpoint are mapped to the same `askRouted` API, with a vision model when an image is attached.
- `askWithMemory()` tries the pool first when non-empty and falls back to the original `askCloud()` routes on a PC link or single key.

### 7.4 Self-upgrade R&D (draft-only)

- Voice "Khud ko upgrade karo: <topic>" or the Self-Upgrade tab runs `researchUpgrades()` in `lib/agent/research.ts`: GitHub repository search + web search (configured endpoint with a Keystore key, DuckDuckGo fallback), then the AI writes a Hindi **Upgrade Report** grounded only in fetched sources.
- The report is shown in the app and saved as a memory.
- **Nothing merges or publishes by itself.** With an explicit confirm press and a stored GitHub token, "Create draft PR" (`createUpgradePr`) commits the report under `docs/upgrade-reports/` on a new branch and opens a **draft** PR; "Release draft" (`createUpgradeReleaseDraft`) creates only a **draft prerelease**. Neither action merges, tags a release, or installs anything.

### 7.5 Unified workflow modules (`Apps & Workflows`)

| Module | What it does | Backend |
|---|---|---|
| E-Commerce Auto-Lister Hub | Titles rotated across 4 styles (brand-locked, ≤120 chars), descriptions, sequential SKUs, size/color/combo variants, QC pass with fixes, and `FLIPKART_BULK_READY.xlsx` export for Flipkart/Meesho/Myntra/Shopify | optional Flipkart connector |
| Shree Balaji Security Services Ops | Guard deployment/site planner, GST invoice builder with printable HTML/PDF, outreach drafts for WhatsApp/email, payment reminders | optional Balaji backend |
| CinePop AI Studio | AI story/script, rap lyrics and video prompts; save ideas to the Brain | optional CinePop backend |
| Truth Lens Pro | Claim/headline/transcript analysis with a structured verdict from the AI; audio/video URL analysis and wallet check | optional Truth Lens backend |
| JhatpatCompare | Live web-search comparison of a product query with links back to sources; barcode/SKU list lookup | optional JhatpatCompare backend |
| Clone X Pro | GitHub repo audit (stars, forks, issues, branch, last push, recent workflow runs and releases), AI next steps, approval-gated workflow build trigger | optional Clone X backend |

The workflow helpers are pure, unit-tested TypeScript (`lib/workflows/{ecommerce,xlsx,invoice,integrations}.ts`). Export files use `lib/files.ts` (`@capacitor/filesystem` + `@capacitor/share`, browser fallback to download / `navigator.share`). Each module works on the phone; connector URLs are optional and stored locally, keys in `SecureKeys`.

### 7.6 Floating orb, navigation and onboarding

- `FloatingOrbService` draws a small hand-drawn orb over other apps plus a full-screen **pass-through** transcript HUD (`FLAG_NOT_TOUCHABLE | FLAG_NOT_FOCUSABLE`), so taps still go to YouTube / Browser / WhatsApp underneath. Only the orb is tappable: drag moves it; a long-press removes it; a tap brings `MainActivity` forward with `orbVoice=true`.
- Warm resumes dispatch `ultron:orb-voice` from `MainActivity.onNewIntent`; cold starts are picked up through `UltronAutomation.consumeOrbVoice()`, which clears the flag so one tap can never trigger two listens.
- `lib/jarvis-nav.ts` exposes `openJarvis(tab)` / `onOpenJarvis` / `onOrbVoice`; the dashboard opens as the `jarvis` sheet tab in `PhoneHud`.
- `OnboardingChecklist` (rendered at the top of the Settings drawer and in Settings & Permissions) walks through notification access, accessibility, microphone, overlay, battery optimisation and the optional GitHub/search keys, with a live status per row.

## Security rules followed

1. User-triggered only; no autonomous loops, no hidden background work.
2. Confirmation before anything with outside effects (send message, upload, publish).
3. Approval is enforced in code (`publishDraft`, `installUpdate`), not only in the UI.
4. Secrets in the Android Keystore (AI keys, pairing key, OAuth tokens).
5. Least-privilege manifest; every extra permission is documented.
6. Model output, screen text and notifications are treated as untrusted input: they are shown, never executed.
7. Local audit logs for update and social actions.

## Honest status

- The web layer is unit-tested (`npm test`, 361 tests across 53 files) and type-checked. Tests cover the command parser (including notifications, WhatsApp compose, fuzzy apps, voice themes, maths, time and file tools), fuzzy wake matching, eight HUD themes, offline maths/time/file helpers, the executor's honest tool-failure paths, router rotation/failover, memory scoring/secret refusal, research/draft PR payloads, workflow outputs and Jarvis settings.
- Hands-free modes: `ON` (continuous wake word), `QUIET` (AudioRecord RMS energy gate) and `SHAKE` (accelerometer double-shake with an 8-second follow-up window). The recognizer runs on the Android main looper with backoff on `ERROR_NO_MATCH` / `ERROR_SPEECH_TIMEOUT` and no repeated "Didn't understand" errors. Assistant name and HUD theme are configurable in the Jarvis → Voice Orb tab (8 themes, each with `HEAR VOICE` and `ACTIVATE`); WhatsApp paste uses the clipboard and clears it shortly afterwards.
- The Android modules compile in CI and produce an APK, but their on-device behaviour (notification stream, accessibility tree of each app, MediaProjection on a real phone, typing into third-party apps, always-on speech recognition, floating orb, SQLite plugin persistence, orb tap events) has **not** been verified on a real device in this environment. The UI shows errors instead of pretending when a module is off or an action fails.
- Android background microphone limits, battery optimisation and each vendor's speech recognizer can pause or degrade the hands-free loop; the service notification makes it obvious when it is running.
- API connectors and the GitHub token need your own credentials; nothing is bundled.

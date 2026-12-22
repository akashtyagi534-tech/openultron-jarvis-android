# Architecture

## 1. What this project is

An Android phone app for Ultron, built as a **client** of the preserved OpenUltron/OpenJarvis codebase:

- `upstream/` keeps both projects exactly as uploaded (plus the original ZIPs).
- `mobile/` is a Capacitor Android app whose UI is a derivative of OpenUltron's React HUD.
- Heavy brain work (agents, tools, memory, channels, local models) stays on the PC/server, where the Python engine already runs.

```
┌────────────────────────── Android phone (APK) ──────────────────────────┐
│  WebView (https://localhost)                                            │
│   React HUD  ── src/shims/tauri-*.ts ──┐                                │
│   new mobile screens (updates, caps)   │                                │
│                                       ▼                                │
│  Capacitor bridge                                                     │
│   speech-recognition · text-to-speech · clipboard · browser ·          │
│   filesystem · app · CapacitorHttp · SecureKeys* · ApkInstaller*       │
└───────────────────────────────┬────────────────────────────────────────┘
                                │  Tailscale (private) / HTTPS
┌───────────────────────────────▼────────────────────────────────────────┐
│  PC or server: the Ultron engine (Python + Rust extension)             │
│   /v1/chat/completions · agents · tools · memory · scheduler · MCP      │
│   channels · connectors · traces · approvals · /v1/ultron/phone*       │
└────────────────────────────────────────────────────────────────────────┘
        * app-local Android plugins written in this repo
```

With no PC reachable the phone still works standalone: it calls the AI provider directly with the user's own key and uses Android's speech engines.

## 2. Repository layout

```
upstream/OpenUltron-main/   preserved source (never edited)
upstream/OpenJarvis-main/   preserved source (never edited)
upstream/originals/         the uploaded ZIPs, byte-for-byte
mobile/                     the app built here
  src/                      HUD copy + shims + new mobile modules
  android/                  Capacitor Android project
docs/                       this documentation
scripts/                    inventory and splash generators
.github/workflows/          APK CI
```

Rule: changes never touch `upstream/`. If an upstream file must change for the app, the copy in `mobile/` changes instead, and the difference is listed in §12.

## 3. Mobile app architecture

### 3.1 UI

The HUD is OpenUltron's `frontend/` (React 19, Vite 8, Tailwind 4, zustand, react-router). On Android, `main.tsx` renders `UltronPage` (the phone HUD) because `onPhone()` is true. In a browser it renders the desktop app as before.

### 3.2 Tauri → Capacitor shim

The HUD talked to Tauri through a small IPC surface. Vite aliases the `@tauri-apps/*` imports to `mobile/src/shims/`:

| Import used by the HUD | Shim | Backed by |
|---|---|---|
| `@tauri-apps/api/core` → `invoke`, `Channel` | `shims/tauri-core.ts` | speech, TTS, clipboard, browser, fetch/CapacitorHttp, SecureKeys |
| `@tauri-apps/api/app` → `onBackButtonPress` | `shims/tauri-app.ts` | `@capacitor/app` back button |
| `@tauri-apps/plugin-process` → `relaunch` | `shims/tauri-process.ts` | `App.exitApp()` (no native restart) |
| `@tauri-apps/plugin-dialog` | `shims/tauri-dialog.ts` | no-op on the phone |
| `@tauri-apps/plugin-updater` | `shims/tauri-updater.ts` | returns null; the Android updater is separate |

Command mapping in `tauri-core.ts`:

| Tauri command | Android behaviour |
|---|---|
| `plugin:ultronvoice\|listen` | Android `SpeechRecognizer` via Capacitor plugin |
| `plugin:ultronvoice\|speak` / `stop` | Android TTS via Capacitor plugin |
| `plugin:ultronvoice\|qr` | jsQR decode of the camera frame |
| `plugin:ultronbrain\|cloud` | streaming `fetch`; CapacitorHttp retry when CORS blocks it |
| `plugin:ultronbrain\|aistop` | abort all in-flight requests |
| `plugin:ultronbrain\|gemma*` | `gemmastatus` returns `none`; the rest throw an honest error |
| `plugin:ultronbrain\|open` / `paste` | `@capacitor/browser`, `@capacitor/clipboard` |
| `get_api_base`, `get_setup_status`, … | honest defaults or a clear "runs on the PC" error |
| `fetch_energy` / `fetch_telemetry` / `fetch_traces` | HTTP to the linked PC, or an error when not linked |

`isTauri()` stays **false** on Android, so every desktop-only code path falls back to its normal browser/HTTP path instead of pretending to have a native backend.

### 3.3 Super-agent layer

On top of the HUD and the automation modules sits a voice-first super-agent layer:

- **Native additions:** `BrainMemoryPlugin` + `MemoryDb` (SQLite memory), `JarvisVoiceService` (wake-word microphone foreground service), `FloatingOrbService` (overlay orb), extended `UltronAutomationPlugin` (voice/orb control, `openUrl`, WhatsApp send button, `consumeOrbVoice`), and `MainActivity.onNewIntent` (orb tap → `ultron:orb-voice`).
- **Web layer:** `lib/voice/*` (parser + singleton loop + confirmation gate), `lib/memory/brain.ts`, `lib/ai/router.ts` (multi-key pool in `SecureKeys`), `lib/agent/{executor,research}.ts` (intents + draft-only GitHub R&D), `lib/workflows/*` (pure e-commerce/XLSX/invoice/integration helpers), `lib/files.ts`, `lib/jarvis-settings.ts`, `lib/jarvis-nav.ts`.
- **UI:** `SuperAgent.tsx` renders the `jarvis` sheet tab (opened by the Sparkles top-bar button or `openJarvis()`), and `OnboardingChecklist` appears at the top of the Settings drawer. The dashboard is bilingual (Hinglish/Hindi/English).
- **AI path:** `askWithMemory()` in `lib/orchestrator.ts` tries `askRouted()` (multi-key pool) first, then falls back to `askCloud()`, and injects relevant Brain memories into the system prompt via `memoryContext()`.

Details, permissions and security rules: `docs/AUTOMATION.md` §7.

### 3.3 Native code written here

| Plugin | File | Purpose |
|---|---|---|
| `SecureKeys` | `android/app/src/main/java/com/ultron/mobile/SecureKeysPlugin.java` | AES-256-GCM secrets with a Keystore-held key; get/set/remove/keys |
| `ApkInstaller` | `.../ApkInstallerPlugin.java` | Hands an already verified APK in the app cache to Android's installer; refuses anything outside the cache |
| `UltronAutomation` | `.../automation/UltronAutomationPlugin.java` | Notification inbox, accessibility screen text/actions, app bridge (AntiGem/Gemini/ChatGPT/WhatsApp/Instagram) |
| `UltronScreen` | `.../automation/UltronScreenPlugin.java` | MediaProjection consent, one screenshot, ML Kit OCR, JPEG return |
| `UltronNotificationListener` | `.../automation/UltronNotificationListener.java` | NotificationListenerService with a bounded in-memory buffer |
| `UltronAccessibilityService` | `.../automation/UltronAccessibilityService.java` | Reads the node tree; taps, scrolls, types |
| `ScreenCaptureService` | `.../automation/ScreenCaptureService.java` | Short-lived mediaProjection foreground service |

The automation layer has its own document: [AUTOMATION.md](AUTOMATION.md).

Both are registered in `MainActivity.onCreate` before the bridge starts.

### 3.4 Capacitor plugins

`@capacitor/core`, `android`, `app`, `browser`, `clipboard`, `filesystem`, `preferences`, `@capacitor-community/speech-recognition`, `@capacitor-community/text-to-speech`, plus `jsqr` and `@noble/ed25519` in the web layer.

## 4. Data flows

**Standalone chat:** HUD → `PhoneLink` keys → provider `/chat/completions` (fetch, or CapacitorHttp fallback) → streamed text → Android TTS.

**Linked chat:** HUD → `checkLink()` hits `GET {pc}/v1/ultron/phone` with `X-Ultron-Phone: <pairing key>` → `hub()` returns the PC address → normal `/v1` calls go to the PC → PC history and tools are shared. Offline turns queue in localStorage and flush on the next successful link.

**Voice:** mic button → `listen` shim → Android recognizer → transcript → chat → reply → Android TTS.

**Updates:** see §6.

## 5. Secret storage

- The Android Keystore holds a non-exportable AES-256 key (`ultron-mobile-secrets-v1`).
- Values are encrypted with AES-GCM (random IV, 128-bit tag) and stored as `iv:ciphertext` in app-private SharedPreferences.
- `mobile/src/lib/phone.ts` keeps a synchronous in-memory map hydrated at startup (`hydratePhoneSecrets()`), so the HUD's synchronous `loadLink()` still works.
- AI keys and the PC pairing key are saved only through that map. On first start, legacy keys found in plain localStorage are migrated and deleted.
- `android:allowBackup="false"`: ciphertext would be useless after restore anyway because the Keystore key is not backed up, but nothing sensitive leaves the device.
- In a browser (dev/tests) the store falls back to localStorage; the Android build always uses the Keystore plugin.

Still in localStorage (not secrets): the PC address, model choice, flags, chat history, settings, update audit log.

## 6. Updater trust model

**Goal:** the app may recommend updates but never updates itself without approval.

**Threats considered:** a stolen/hijacked update URL, a tampered APK, a malicious manifest, a user tricked into approving, and a compromised manifest host.

**Design:**
1. A manifest envelope `{payload, signature}` is fetched from a configurable URL.
2. `payload` is base64 JSON; `signature` is Ed25519 over the exact payload bytes.
3. The app verifies with a **trusted public key** the user configured (or baked at build time via `VITE_UPDATE_PUBKEY`). No key → update checks are disabled.
4. Only after the signature passes does the app display version, date, size, notes, **security/permission changes**, minimum Android and the recommendation reason.
5. The user chooses **Approve** or **Reject**. Nothing is downloaded before approval.
6. After approval the APK streams into the app cache while SHA-256 is computed; it must equal the signed `sha256` or the file is deleted and the update refused.
7. The verified file goes to Android's installer (`ApkInstaller`), which shows the system confirmation. `REQUEST_INSTALL_PACKAGES` is only used here.
8. Every step is appended to a local audit log (last 100) shown in the same screen.
9. No voice phrase, background task, agent or remote server can trigger steps 4–7: the only entry points are the buttons in the update panel.
10. The private signing key never ships. `mobile/scripts/sign-update.mjs` generates and uses it on the developer's machine; `update-key.json` is gitignored.

**Key rotation:** replace the public key in Settings; old manifests then fail verification. That is deliberate.

**What the signature does not protect:** the APK is only as trustworthy as the key that signed its manifest hash. That is why the public key is user-visible and changeable.

## 7. PC link security

- The PC mutates pairing only locally: linking and unlinking happen on the PC, never from the phone.
- Every phone request carries `X-Ultron-Phone: <pairing key>`; the PC checks it on every route.
- Transport is Tailscale (`*.ts.net`, HTTPS) by default. The app accepts a typed address too, but the docs recommend Tailscale.
- Linking may copy AI keys from PC to phone (existing behaviour); mail/Telegram/calendar secrets are never copied. Already-copied keys stay until the user taps "Forget this PC and its AI keys".

## 8. Capability detection

`mobile/src/lib/capabilities.ts` is a single data list with an availability value (`available`, `needs-key`, `needs-link`, `companion`, `unsupported`). The same list feeds the Settings screen and `docs/ANDROID_COMPATIBILITY.md`. Rule for contributors: add a row when you add a feature, and never mark something `available` unless it is implemented and tested.

## 9. Language

`mobile/src/lib/i18n.ts` stores `ultron.lang` and defaults to **Hinglish**. The mobile additions (updates, capabilities, language) are translated into Hinglish/English/Hindi. The upstream HUD (chat, settings pages copied from Ultron) remains English in this phase; the capability screen says so instead of pretending the whole app is localized. Extending the dictionary is the next step.

## 10. Build and release

- Local: `npm ci && npm run build && npx cap sync android && cd android && ./gradlew assembleDebug`.
- CI (`.github/workflows/android.yml`): Node 24, Temurin 21, Android SDK; runs the web build, the unit tests, `cap sync`, `assembleDebug`, uploads the APK artifact. On a `v*` tag it attaches the APK to a GitHub release.
- The APK is debug-signed. For a store or a trusted release, add a release keystore in CI secrets and sign the release build (documented as next work).

## 11. Testing strategy

- **Unit:** the upstream frontend suite plus new tests for updater signature verification, version ordering, the capability matrix, voice intents/fuzzy wake, themes, offline maths/time/files and executor honesty (361 tests). `npm test`.
- **Type-check:** `tsc -b` in the same build.
- **Native:** CI compiles the Android project (Java plugins included) and produces the APK.
- **Manual:** install the artifact, test voice, key save, PC link, update approve/reject. Not automated on a real device.

## 12. Changes against the upstream frontend

Copied from `upstream/OpenUltron-main/frontend` into `mobile/`; everything else is unchanged:

| File | Change |
|---|---|
| `package.json` | Tauri deps removed; Capacitor/web deps added; Android scripts |
| `vite.config.ts` | shim aliases, `dist` output, PWA plugin removed, dev proxy kept |
| `tsconfig.json` | path mappings for the shims |
| `index.html` | unchanged content (title "Ultron") |
| `src/lib/phone.ts` | `onPhone()` uses Capacitor Android; secrets via Keystore + migration |
| `src/components/PhoneSetup.tsx` | hides on-phone Gemma (unsupported in this build) |
| `src/pages/UltronPage.tsx` | mounts `<MobileExtras />` in the settings drawer and `<StudioPanel />` in the Studio sheet |
| `src/components/PhoneHud.tsx` | adds the Studio tab |
| `src/main.tsx` | hydrates secure keys before render |

New files: `src/shims/*`, `src/plugins/*`, `src/lib/{platform,secure-keys,updater,capabilities,i18n,version,orchestrator,files,jarvis-settings,jarvis-nav}.ts`, `src/lib/{social,voice,ai,agent,memory,workflows}/*`, `src/components/{MobileExtras,StudioPanel,SuperAgent,SuperAgentApps}.tsx`, `src/components/superagent/ui.tsx`, tests, `capacitor.config.ts`, `scripts/sign-update.mjs`, and the Android project under `mobile/android` (including the automation services and the app-local plugins `SecureKeysPlugin`, `ApkInstallerPlugin`, `UltronAutomationPlugin`, `UltronScreenPlugin`, `BrainMemoryPlugin`).

## 13. Known limits / next work

1. i18n coverage of the whole HUD.
2. Release signing + reproducible APK builds.
3. A native streaming HTTP plugin so providers that block CORS also stream (currently one chunk).
4. On-device verification of the foreground listening modes (ON/QUIET/SHAKE), accelerator shake tuning and vendor speech recognizers; battery optimisation can still pause the service.
5. Agent/tools/memory screens as richer clients of the PC API.
6. Instrumented UI tests on an emulator.

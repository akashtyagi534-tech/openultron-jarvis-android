# JARVIS ULTRA — Repository Audit Report

- **Repository:** `https://github.com/akashtyagi534-tech/openultron-jarvis-android.git`
- **Audited Baseline:** Commit `5f03bdc` (`v1.2.39`, `versionCode: 138`)
- **Backup Tag Created:** `backup/pre-jarvis-ultra-audit-fixes` (`5f03bdc`)
- **Audit Date:** 2026-12-23
- **Audited By:** Automated Engineering Audit (static source inspection + unit tests + CI build history)

## 1. Architecture Summary (Verified From Source)
- **Framework:** Hybrid **Capacitor 9** Android app (`com.ultron.mobile`) wrapping a **React 19 + TypeScript 7 + Vite 8** web UI (`mobile/src/`, **313 files**).
- **Native Android Layer:** **Pure Java** (**31 `.java` files**, **11,531 total lines**, **0 Kotlin files**). Zero Kotlin Gradle plugin is configured.
- **Database & Local Storage:** Native Android `SQLiteOpenHelper` (`MemoryDb.java`, `RoutineDb.java`), Android Keystore-backed AES-256-GCM `SharedPreferences` (`SecureKeysPlugin.java`), and non-secret `localStorage` preferences. Room is **not** used (existing SQLite schema preserved for compatibility).
- **Build & SDK Versions (`mobile/android/variables.gradle`):**
  - `minSdkVersion = 26` (Android 8.0)
  - `compileSdkVersion = 37`, `targetSdkVersion = 37`
  - Android Gradle Plugin `9.4.1`, `minifyEnabled false` (keeps Capacitor reflection & ML Kit intact)
  - Bundled native dependency: `com.google.mlkit:text-recognition:16.0.1` (on-device OCR)
- **CI / Signing / OTA (`.github/workflows/android.yml`):**
  - Persistent release keystore decoded from GitHub Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`)
  - Signed release APK built on `main`/tags, verified with `apksigner`, hashed into `update-info.json`, and published to GitHub Releases (`latest`)
  - Debug APK built on `pull_request` events

## 2. Subsystem Inspection Results
| Subsystem | Primary Files | Actual State |
| :--- | :--- | :--- |
| **Android Manifest & Services** | `AndroidManifest.xml` | 4 exported system-bound services (`BIND_NOTIFICATION_LISTENER_SERVICE`, `BIND_ACCESSIBILITY_SERVICE`, `BIND_INPUT_METHOD`), 3 non-exported typed foreground services (`mediaProjection`, `microphone`, `specialUse`), `RoutineAlarmReceiver` (`exported=false`), `FileProvider` (`exported=false`), `android:allowBackup="false"`. |
| **Voice & Wake Word** | `JarvisVoiceService.java` (1,048 lines), `voice/loop.ts`, `voice/commands.ts` | Continuous `ON` / `QUIET` (AudioRecord gate) / `SHAKE` (accelerometer) modes, Levenshtein fuzzy wake-word matching (`Jarvis`/`Ultron` + Devanagari variants), half-duplex TTS cooldown (450 ms native + 100 ms JS), `SpeakerVerifier` voiceprint gate. **Gap fixed:** silent catches logged; added `hasBluetoothInputDevice()`. Active Bluetooth SCO routing still needs optional `BLUETOOTH_CONNECT` runtime permission on Android 12+. |
| **Floating Orb & HUD** | `FloatingOrbService.java` (503 lines) | Pass-through transcript HUD + draggable orb + Visual Agent `STOP` pill. **Bug fixed:** orb redrew at 20 fps even while `IDLE`; throttled to 1 Hz in `IDLE`. |
| **Screen Vision & OCR** | `ScreenCaptureService.java` (529 lines), `UltronScreenPlugin.java`, ML Kit OCR | Android 14/15-safe ordering (`startForeground` → `getMediaProjection` → `registerCallback` → `createVirtualDisplay`), single cached session, 450 ms frame throttle, bundled ML Kit text recognition. Requires user permission prompt per session on Android 14+. |
| **Accessibility Automation** | `UltronAccessibilityService.java` (761 lines), `UltronAutomationPlugin.java` (1,574 lines), `JarvisKeyboardIME.java` | Screen node tree read, tap/swipe/scroll, WhatsApp/Instagram/Gemini flows, custom IME typing bridge, deep-link resolver (`DeepLinkResolver.java`). Guarded by `PortalSafetyGuard.java` against password/OTP/PIN/CVV fields. |
| **Local Companion Server** | `LocalJsonRpcServer.java` (542 lines) | Optional pure-Java HTTP (`8080`) / WebSocket (`8081`) JSON-RPC server. Default OFF, binds `127.0.0.1` unless LAN explicitly enabled, requires constant-time Keystore Bearer token on all endpoints except `/ping`. |
| **AI Brain & Router** | `lib/ai/router.ts`, `lib/ai/telemetry.ts`, `lib/orchestrator.ts` | 8 cloud providers (`gemini`, `groq`, `deepseek`, `openrouter`, `nvidia`, `openai`, `anthropic`, `huggingface`) + Privacy Mode local endpoint (`http://127.0.0.1:11434`). **Bugs fixed:** added 30s `AbortSignal.timeout`, HTTPS enforcement, user-configurable provider priority, `checkProviderHealth()`, `streamRoutedCloudFirst()`, and **Check Key Health** button in `AiModelManagerCard.tsx`. |
| **Memory & RAG** | `MemoryDb.java`, `lib/memory/brain.ts`, `permanentMemory.ts`, `agents/agentMemory.ts`, `knowledge/rag.ts` | Shared core SQLite memory, permanent memory, per-agent adaptive memory (`agent_memory`), 10–13 turn rolling buffer, RAG chunks, Google Drive `/Jarvis-Brain/` sync. |
| **Multi-Agent System** | `lib/agents/registry.ts`, `personaConfig.ts`, `specialistRoles.ts`, `taskQueue.ts`, `warRoom.ts` | 9 unrestricted core agents (`Jarvis`, `Ultron`, `Spidey`, `Thunder`, `Vision`, `Hacker`, `Biz`, `Sentinel`, `Dilruba` with avatar & ElevenLabs voice `06llJPvI62CjqSWOX9Gp`) + 6 callable specialist sub-roles + `P0–P2` DAG task queue + War Room. |
| **Instagram Growth & Video Pipeline** | `igHooks.ts`, `igSkills.ts`, `videoGenerator.ts`, `contentPipeline.ts` | 13 MIT skills + 26 hook formulas + Step A–D pipeline (`veo`, `kling`, `runway`, `muse`, `openai_compat`, `custom` + Gemini app fallback + SAF MP4 auto-scan). Sentinel confirmation defaults ON (`autoPublishGraph: false`). |
| **Self-Upgrade Engine** | `lib/upgrade/engine.ts`, `SelfUpgradeCenterCard.tsx` | Module scanner, dependency freshness check, safety validator, draft PR creator under `docs/upgrade-proposals/`, non-secret config rollback snapshots. **Bug fixed:** `SNAPSHOT_KEYS` had wrong key `'ultron.jarvis.extPrefs'` instead of `'jarvis.extended.prefs'`. |
| **Security & App Lock** | `SecureKeysPlugin.java`, `SecurityLockPlugin.java`, `lib/security/center.ts` | Android Keystore AES-256-GCM key storage, `BiometricPrompt` + salted SHA-256 PIN lock, crash logger with secret redaction, PBKDF2 + AES-256-GCM encrypted backup export. **Bug fixed:** `smartHome.ts` now blocks remote plain-`http://` URLs. |
| **Android Native Tests** | `ExampleUnitTest.java`, `ExampleInstrumentedTest.java` | Template stubs only (`2 + 2 == 4`). Automated tests live primarily in Vitest (**95 test files, 503+ tests**). |
| **Local Build Environment** | Termux shell | `node`, `npm`, `java`, `javac` present; **`gradle`, `adb`, `ANDROID_HOME`, `ANDROID_SDK_ROOT` are NOT installed locally**, so APK compilation is verified via GitHub Actions. |

## 3. Scope Honesty Statement
- Static inspection + Vitest unit tests + CI Gradle builds **do not** replace physical-device testing for: Android 14/15 background microphone survival across OEM battery killers, Bluetooth earbud SCO audio handoff, `MediaProjection` revocation behavior, WhatsApp/Instagram/Gemini UI changes, and `BiometricPrompt` hardware enrollment. See `BUILD_GUIDE.md` for the physical-device test checklist.

# Implementation plan

Staged, smallest useful slice first. Status is what this repository actually contains.

## Stage 0 - Inspect and preserve
- Extract both archives, keep the originals untouched, inventory every tree.
- Produce the feature matrix and the compatibility matrix.
- **Status: done.** `upstream/`, `docs/INVENTORY.md`, `docs/FEATURE_MATRIX.md`, `docs/ANDROID_COMPATIBILITY.md`.

## Stage 1 - Android shell and build pipeline
- Pick the phone HUD already inside OpenUltron (`frontend/` + its phone entry page).
- Replace the Tauri shell with Capacitor (WebView) while keeping the UI.
- Add CI that builds a debug APK and uploads it.
- **Status: done.** `mobile/`, `.github/workflows/android.yml`.

## Stage 2 - Bridge the native calls
- Alias the handful of `@tauri-apps/*` imports to Capacitor shims.
- Map voice/brain/PC commands; make unavailable ones fail with clear messages.
- Keep `isTauri()` false so desktop-only code falls back to HTTP instead of faking a backend.
- **Status: done.** `mobile/src/shims/`, documented mapping in `docs/ARCHITECTURE.md`.

## Stage 3 - Voice, camera and pairing
- Android speech recognition and TTS through Capacitor plugins.
- Camera frames for vision questions; jsQR for pairing codes.
- Manifest permissions: mic, camera only.
- **Status: done.** `tauri-core.ts`, `PhoneVision`/`PhoneLink` from upstream, `AndroidManifest.xml`.

## Stage 4 - Secure storage
- Keystore-backed AES-GCM plugin.
- Hydrate secrets before render, migrate old plaintext keys, keep only non-secrets in localStorage.
- **Status: done.** `SecureKeysPlugin.java`, `lib/secure-keys.ts`, `hydratePhoneSecrets()`.

## Stage 5 - PC link
- Keep the existing Tailscale + pairing-key protocol; render the phone HUD on Android.
- Offline queue for shared history.
- **Status: done (client side, from upstream).** Needs a running PC server to exercise end-to-end.

## Stage 6 - Approval-based updater
- Signed manifest (Ed25519), trusted key setting, details screen, Approve/Reject.
- Download after approval only, SHA-256 verification, Android installer hand-off, audit log.
- **Status: done.** `lib/updater.ts`, `UpdatePanel` in `components/MobileExtras.tsx`, `ApkInstallerPlugin.java`, `scripts/sign-update.mjs`.

## Stage 7 - Capability detection and language
- One honest list used by the UI and the docs.
- Hinglish default with English/Hindi switch for the mobile surfaces.
- **Status: done.** `lib/capabilities.ts`, `lib/i18n.ts`. Full HUD translation is listed as next work.

## Stage 8 - Tests and artifacts
- Upstream unit suite + new updater/capability tests.
- Type-check and web build.
- CI compiles the Android project and uploads the APK.
- **Status: done.** `npm test` (322 tests), `npm run build`, APK artifact from the workflow.

## Stage 9 - Automation & integration layer
- Notification reader, accessibility controller, MediaProjection + ML Kit OCR + vision,
  AI app bridge, social studio with approval-gated posting, GitHub-release-aware updater.
- **Status: done (web logic tested; native modules compile in CI but need a real device to validate interactions).**
  `docs/AUTOMATION.md`.

## Stage 11 - Super-agent layer (voice-first, hands-free)
- Hands-free wake-word loop with Hinglish TTS and read-back/tap confirmation for WhatsApp.
- SQLite memory brain auto-injected into prompts (no raw passwords/OTPs).
- Screen vision, full phone control, floating orb, guided onboarding checklist.
- Multi-AI key failover pool (Gemini/Groq/DeepSeek/OpenRouter) + Gemini/ChatGPT/YouTube macros + headless web search.
- Voice-triggered Autonomous R&D → Hindi Upgrade Report → draft PR / draft release only after confirm.
- Unified workflow modules: E-Commerce Auto-Lister Hub (`FLIPKART_BULK_READY.xlsx`), Shree Balaji Security Services Ops, CinePop AI Studio, Truth Lens Pro, JhatpatCompare, Clone X Pro.
- **Status: done in code; web logic unit-tested (`npm test`, 322 tests), Java compiled in CI; on-device interactions (speech service, overlay orb, SQLite persistence, accessibility typing) still need a real phone to validate.** `docs/AUTOMATION.md` §7.

## Stage 10 - Next work (not claimed as done)
1. Translate the whole HUD and add a per-screen language audit.
2. Release signing in CI + a published, signed update manifest.
3. Native streaming HTTP plugin so CORS-blocked providers stream too.
4. Background wake word with a foreground service and battery budget.
5. Richer agent/tool/memory screens as PC API clients.
6. Emulator/instrumented UI tests for voice, updater and pairing.
7. Rebase helper: a script that diffs `mobile/src` against `upstream/OpenUltron-main/frontend/src` so upstream updates stay mergeable.

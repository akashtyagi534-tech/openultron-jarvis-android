# JARVIS ULTRA — Phased Implementation Plan

Baseline: `v1.2.39` (`5f03bdc`). Strict rule: zero regressions, preserve all 9 unrestricted core agents (`Dilruba` avatar & voice ID `06llJPvI62CjqSWOX9Gp`), zero silent permission escalations, zero hardcoded keys.

## Completed in Prior Releases (`v1.2.30` → `v1.2.39`)
- **Phase 1–7 Core Platform (`v1.2.30`–`v1.2.37`):** 8-provider AI router + telemetry + Compare + Claim Verifier; 6 specialist sub-roles; `DeviceControlPlugin`, `CallsSmsPlugin`, `SafFilesPlugin`, `CalendarPlugin`, `SecurityLockPlugin` (`BiometricPrompt`); `P0–P2` DAG queue; Smart Rules; Personal Suite; Controlled Self-Upgrade Engine; Declarative Custom Skills; SVG Knowledge Graph; Home Assistant IoT; AI Benchmarks.
- **Instagram Growth Studio (`v1.2.38`–`v1.2.39`):** 13 MIT skills + 26 Hook Formulas + Step A–D video pipeline (`veo`, `kling`, `runway`, `muse`, `openai_compat`, `custom` + Gemini app fallback + SAF MP4 auto-scan + Drive `/Jarvis-Brain/Content/` MP4 upload).

## Executed in This Audit & Hardening Pass (`v1.2.40`)
1. **Safety Backup:** Tagged `backup/pre-jarvis-ultra-audit-fixes` at `5f03bdc`.
2. **Phase 1 Audit Docs:** Created `AUDIT_REPORT.md`, `FEATURE_STATUS.md`, `BUG_REPORT.md`, `IMPLEMENTATION_PLAN.md`.
3. **Phase 2 Bug Fixes:**
   - Explicit `targetSdkVersion` in `mobile/android/app/build.gradle`.
   - Fix `SNAPSHOT_KEYS` mismatch in `mobile/src/lib/upgrade/engine.ts`.
   - Add `Log.w` error logging in `MainActivity.java`, `FloatingOrbService.java`, and `JarvisVoiceService.java`.
   - Throttle `FloatingOrbService` orb redraw from 20 fps to 1 Hz while `IDLE` to reduce battery drain.
   - Add `--testTimeout=15000` in `.github/workflows/android.yml`.
4. **Phase 3 AI Brain 2.0 Hardening:**
   - Add `DEFAULT_PROVIDER_PRIORITY`, `loadProviderPriority()`, `saveProviderPriority()` honored by `cloudFirstOrder()`.
   - Add `30s` `AbortSignal.timeout` on all `callProvider()` requests.
   - Add `checkProviderHealth()` / `checkAllProvidersHealth()` + **Check Key Health** button in `AiModelManagerCard.tsx`.
   - Add `streamRoutedCloudFirst()` SSE streaming helper with automatic non-streaming fallback.
5. **Phase 4 Voice Helper:**
   - Add permissionless `JarvisVoiceService.hasBluetoothInputDevice(Context)`.
6. **Phase 11 Security Hardening:**
   - Add `assertSecureEndpoint()` blocking non-HTTPS external API calls (while keeping local/private LAN HTTP allowed for Ollama/Home Assistant) and apply it in `router.ts` & `smartHome.ts`.
7. **Phase 12 & 13 Verification & Deliverables:**
   - Add unit tests in `mobile/src/lib/ai/router.test.ts`.
   - Create `BUG_FIX_REPORT.md`, `API_SETUP_GUIDE.md`, `BUILD_GUIDE.md`, `SECURITY_REPORT.md`, update `CHANGELOG.md`.
   - Verify `tsc --noEmit`, Vitest, `npm run build`, `npx cap sync android`, push to `main`, watch GitHub Actions signed release build, verify `update-info.json`.

## Next Recommended Iterations (Future PRs — Require Approval Where Noted)
1. **Opt-in Bluetooth Headset Audio Routing (Android 12+):** Add runtime `BLUETOOTH_CONNECT` permission prompt (requires user approval before manifest change) and wire `AudioManager.setCommunicationDevice()`.
2. **Native Android Tests:** Add JUnit unit tests for `PortalSafetyGuard`, `DeepLinkResolver`, and `JarvisVoiceService` wake-word matching, plus Espresso smoke tests on emulator/device.
3. **CI Action Upgrades:** Bump `checkout`, `setup-node`, `upload-artifact`, and `action-gh-release` to Node 24 native releases when available.
4. **Unified Custom OpenAI-Compatible Chat Pool Entry:** Promote custom base URL + model entries directly into `router.ts` pool entries alongside `PROVIDERS`.
5. **Optional SQLCipher At-Rest Encryption:** Evaluate encrypted SQLite database if storing regulated/high-sensitivity data beyond Android's app sandbox.

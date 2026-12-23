# JARVIS ULTRA — Bug Fix Report (`v1.2.40` Hardening Pass)

- **Baseline Tag:** `backup/pre-jarvis-ultra-audit-fixes` (`5f03bdc`)
- **Date:** 2026-12-23
- **Permissions Changed:** None (`AndroidManifest.xml` untouched)

## Fixed Issues

1. **BUG-01 — Missing HTTP timeout on AI provider calls**
   - **File:** `mobile/src/lib/ai/router.ts`
   - **Fix:** Added `DEFAULT_PROVIDER_TIMEOUT_MS = 30_000` and `makeTimeoutSignal()` (`AbortSignal.timeout`) applied to both Anthropic (`/messages`) and OpenAI-compatible (`/chat/completions`) calls, health probes, and streaming calls so hung providers fail over promptly.
2. **BUG-02 — Rollback snapshot missed extended preferences**
   - **File:** `mobile/src/lib/upgrade/engine.ts`
   - **Fix:** Replaced stale key `'ultron.jarvis.extPrefs'` with actual key `'jarvis.extended.prefs'` (matching `mobile/src/lib/jarvis-prefs.ts`), and added `'jarvis.ai.providerPriority.v1'` and `'jarvis.content_pipeline.config'` (strictly non-secret keys).
3. **BUG-03 — Missing explicit `targetSdkVersion` in `app/build.gradle`**
   - **File:** `mobile/android/app/build.gradle`
   - **Fix:** Explicitly added `targetSdkVersion rootProject.ext.targetSdkVersion` inside `defaultConfig` (`37` from `variables.gradle`).
4. **BUG-04 — Remote cleartext `http://` allowed for Home Assistant Bearer token**
   - **Files:** `mobile/src/lib/ai/router.ts`, `mobile/src/lib/ecosystem/smartHome.ts`
   - **Fix:** Added `assertSecureEndpoint(rawUrl, allowLocalHttp)` enforcing `https://` for all public hosts while permitting `http://` strictly for loopback/private LAN hosts (`localhost`, `127.*`, `::1`, `10.*`, `192.168.*`, `172.16–31.*`, `*.local`). Applied in `router.ts` (`allowLocalHttp = false`) and `smartHome.ts` (`allowLocalHttp = true`).
5. **BUG-05 — 20 fps idle redraw battery drain in floating orb**
   - **File:** `mobile/android/app/src/main/java/com/ultron/mobile/automation/FloatingOrbService.java`
   - **Fix:** Changed `OrbView.onDraw()` reschedule delay from constant `50 ms` to `1000 ms` while `IDLE` and `60 ms` only when `LISTENING` / `THINKING` / `SPEAKING`.
6. **BUG-06 — Silent `catch` blocks hiding runtime failures**
   - **Files:** `MainActivity.java`, `FloatingOrbService.java`, `JarvisVoiceService.java`
   - **Fix:** Added `Log.w(TAG, ...)` diagnostics (never logging API keys, tokens, OTPs, or raw speech) for broadcast registration/unregistration, `evaluateJavascript`, overlay `addView`/`Color.parseColor`, `SpeechRecognizer.startListening`, `AudioRecord` quiet gate, `WakeLock`, `AudioFocus`, and notification updates.
7. **BUG-07 — Missing configurable priority, health probe, and SSE streaming in `router.ts`**
   - **Files:** `mobile/src/lib/ai/router.ts`, `mobile/src/components/AiModelManagerCard.tsx`
   - **Fix:** Added `loadProviderPriority()` / `saveProviderPriority()`, `checkProviderHealth()` / `checkAllProvidersHealth()`, `streamRoutedCloudFirst()` (with non-streaming fallback), and a live **Check Key Health** button in `AiModelManagerCard.tsx`.
8. **BUG-08 — CI `npm test` timeout fragility**
   - **File:** `.github/workflows/android.yml`
   - **Fix:** Changed `npm test` to `npm test -- --testTimeout=15000`.
9. **Phase 4 Addition — Permissionless Bluetooth Input Detection**
   - **File:** `mobile/android/app/src/main/java/com/ultron/mobile/automation/JarvisVoiceService.java`
   - **Fix:** Added `hasBluetoothInputDevice(Context)` checking `TYPE_BLUETOOTH_SCO` and API-31+ `TYPE_BLE_HEADSET` safely without adding unapproved permissions.

## Remaining Open Items (Honest Backlog)
- **BUG-09:** Active Bluetooth SCO forcing on Android 12+ awaits opt-in `BLUETOOTH_CONNECT` runtime permission approval.
- **BUG-10:** Native Android unit/instrumentation test stubs (`ExampleUnitTest.java`, `ExampleInstrumentedTest.java`).
- **BUG-11:** GitHub Actions Node 20 deprecation warnings on `v4`/`v2` action majors.
- **BUG-12:** Unified custom OpenAI-compatible remote chat entries inside `router.ts` key pool.

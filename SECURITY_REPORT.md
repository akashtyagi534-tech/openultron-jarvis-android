# JARVIS ULTRA — Security Report

- **Audited Baseline:** `5f03bdc` (`v1.2.39`) → Hardened in `v1.2.40`
- **Date:** 2026-12-23

## 1. Secret & Credential Hygiene
- **Zero hardcoded API keys/tokens found** across `mobile/src/` and `mobile/android/app/src/main/java/` (regex scan for `sk-`, `AIza`, `ghp_`, `github_pat_`, `xoxb-` returned 0 hits outside test fixtures and secret-redaction patterns).
- **Android Keystore AES-256-GCM (`SecureKeysPlugin.java`):** Hardware-backed key under alias `ultron-mobile-secrets-v1` never leaves the Keystore; only `iv:ciphertext` is written to `MODE_PRIVATE` `SharedPreferences`.
- **Backup Disabled:** `android:allowBackup="false"` prevents cloud/ADB extraction of app data.
- **Encrypted Export (`lib/security/center.ts`):** Manual backups use Web Crypto PBKDF2 + AES-256-GCM.
- **Crash Log Redaction:** `looksLikeSecret()` + `TOKEN_LEAK_RE` redact secret-like tokens before persistence.
- **Logcat Hygiene:** New `Log.w` diagnostics in `MainActivity`, `FloatingOrbService`, and `JarvisVoiceService` log exception class/context only — never keys, tokens, OTPs, or raw speech transcripts.

## 2. Transport Security (HTTPS Enforcement)
- **WebView:** `allowMixedContent: false`, serving bundled assets strictly from `https://localhost`.
- **Cloud AI Calls (`router.ts`):** Hardened with `assertSecureEndpoint(info.base, false)` — strictly HTTPS-only + 30 s timeout.
- **Local / LAN Exceptions (`smartHome.ts`, `orchestrator.ts`):** `assertSecureEndpoint(url, true)` permits plain `http://` strictly for loopback/private LAN hosts (`localhost`, `127.*`, `::1`, `10.*`, `192.168.*`, `172.16–31.*`, `*.local`) and **blocks remote cleartext `http://`**.
- **Local JSON-RPC Companion (`LocalJsonRpcServer.java`):** Default OFF, binds `127.0.0.1` loopback unless LAN exposure is explicitly toggled, requires constant-time Keystore bearer token comparison on every endpoint except `GET /ping`.

## 3. Android Component & Permission Review
- **Exported Components:** Only `MainActivity` (launcher) and 3 OS-permission-gated system services (`BIND_NOTIFICATION_LISTENER_SERVICE`, `BIND_ACCESSIBILITY_SERVICE`, `BIND_INPUT_METHOD`). All other services/receivers/`FileProvider` have `android:exported="false"`.
- **Sensitive Actions Gate (`PortalSafetyGuard.java` + Sentinel):** Confirmation required before SMS/message send, phone calls, APK install, uninstall, data wipe, sensitive URI schemes (`sms:`, `tel:`, `package:`, etc.), and Reel publishing (`autoPublishGraph` defaults to `false`). Automated typing is **blocked** on password, OTP, PIN, and CVV fields.
- **High-Privilege Permissions (Transparently Documented):**
  - `QUERY_ALL_PACKAGES` (launch/search installed apps by voice)
  - `CALL_PHONE`, `READ_CONTACTS`, `READ_CALL_LOG`, `READ_SMS`, `SEND_SMS` (Option B sideload; Sentinel-gated)
  - `SYSTEM_ALERT_WINDOW`, `REQUEST_INSTALL_PACKAGES` (floating orb + SHA-256-verified self-updater)
  - `FOREGROUND_SERVICE_MEDIA_PROJECTION`, `FOREGROUND_SERVICE_MICROPHONE`, `FOREGROUND_SERVICE_SPECIAL_USE`
  - `USE_BIOMETRIC`, `READ/WRITE_CALENDAR`, `WRITE_SETTINGS`
  - **Note:** Zero new permissions were added in this pass.

## 4. App Update & Code Integrity
- Release APKs are signed with a single persistent keystore stored in GitHub Secrets (wiped in CI `if: always()` step).
- `updater.ts` verifies the downloaded APK's SHA-256 against signed/release `update-info.json` before invoking Android's installer (`FileProvider` + user confirmation required).
- **Self-Upgrade Engine (`upgrade/engine.ts`):** Blocks `eval()`, Sentinel weakening, auto-merge, direct push to `main`, and risky permission escalation; draft PRs only.

## 5. Residual Risks & Recommendations
- **SQLite at Rest:** Memories/routines sit in unencrypted sandboxed SQLite (`MODE_PRIVATE`, `allowBackup="false"`). Consider SQLCipher if regulated data is stored later.
- **No R8 Minification:** `minifyEnabled false` preserves Capacitor reflection & ML Kit stability (revisit only with full keep rules + device QA).
- **Third-Party API Trust:** Prompts sent to cloud AI / ElevenLabs / video APIs follow each provider's privacy terms; use Privacy Mode local LLM for sensitive personal notes.
- **No Root / Sandbox Bypass:** App respects Android security boundaries at all times.

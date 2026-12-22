# Ultron Mobile (Capacitor Android)

The Android app in this repository. It is the OpenUltron phone HUD inside a Capacitor WebView, with the Tauri IPC layer replaced by Capacitor shims.

## Develop

```bash
npm ci
npm run dev        # browser preview (desktop app renders in a browser)
npm test           # 220+ unit tests
npm run build      # type-check + production bundle into dist/
```

Open the built app on a phone:

```bash
npx cap sync android
cd android && ./gradlew assembleDebug
```

Or let GitHub Actions build it (`.github/workflows/android.yml`).

> Building the APK **on the phone itself** is not supported: Google ships the Android build tools (`aapt2`) only for x86_64 hosts, so Gradle cannot run them on an ARM device. Use the CI workflow or an x86_64 PC.

## What runs where

- **In the APK:** the HUD, chat with your own AI key, Android speech recognition and TTS, camera frames, pairing QR scan, Keystore secret storage, the approval-based updater.
- **On your PC/server:** the Ultron engine - agents, tools, skills, memory, scheduler, MCP, channels, connectors, local models, Pilot mode. Link the phone to it over Tailscale.
- **Not supported:** on-phone Gemma (needs the Tauri Rust shell). The app's Settings screen lists all of this from `src/lib/capabilities.ts`.

## The bridge

`@tauri-apps/*` imports are aliased in `vite.config.ts` to `src/shims/`:

| Shim | Does |
|---|---|
| `tauri-core.ts` | `invoke`/`Channel` over Capacitor plugins and fetch |
| `tauri-app.ts` | Android back button |
| `tauri-process.ts` | app exit |
| `tauri-dialog.ts` | no-op file dialog |
| `tauri-updater.ts` | no-op desktop updater |

`isTauri()` is false on Android, so desktop-only screens use their HTTP fallbacks instead of pretending to have a native backend.

## Secrets

AI keys and the PC pairing key are encrypted with a Keystore-held AES-GCM key (`android/app/src/main/java/com/ultron/mobile/SecureKeysPlugin.java`). `src/lib/phone.ts` hydrates them before render and migrates old plaintext keys out of localStorage. Browser dev falls back to localStorage.

## Updates

`src/lib/updater.ts` verifies an Ed25519-signed manifest, downloads only after **Approve**, checks the signed SHA-256, then hands the APK to Android's installer. `scripts/sign-update.mjs` generates keys, hashes an APK and signs a manifest. The private key (`update-key.json`) is gitignored and must never be committed.

## Layout

```
src/                 HUD + shims + mobile modules
android/             Capacitor Android project (plugins, manifest, icons, splash)
scripts/sign-update.mjs
capacitor.config.ts
```

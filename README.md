# Ultron Jarvis Mobile

Ultron on your Android phone: the voice HUD from **OpenUltron** (itself a fork of **OpenJarvis**), wrapped as a real Android app with Capacitor, plus an approval-based updater, Keystore-backed key storage and an honest capability screen.

Both original projects are preserved **unmodified** under [`upstream/`](upstream/) together with their original archives, so you can diff, read or re-sync against them at any time. The phone app lives in [`mobile/`](mobile/).

> **What this is not:** the Python Ultron/Jarvis engine does not run inside the APK. It runs on a PC or server (the *companion*), and the phone app is its client. With no PC around, the phone still chats using your own AI key, speaks and listens with Android's own engines. Every partial capability is listed in the app under **Settings → What this app can do** and in [`docs/ANDROID_COMPATIBILITY.md`](docs/ANDROID_COMPATIBILITY.md). Nothing is shown as working until it actually works.

## Install

1. Download the APK from the latest release (built by GitHub Actions on every push).
2. Open it on the phone and allow installation for that one file (debug-signed builds show Android's "unknown developer" warning).
3. On first run, pick a brain:
   - **AI key** - a free key from OpenRouter, NVIDIA or Google (or your own Claude/OpenAI key), or
   - **Link my PC** - if Ultron runs on your PC: Tailscale on both devices, `tailscale serve --bg 8001` on the PC, then scan the pairing code from the PC app.
4. Tap the core to talk, or type. Swipe through the settings sheet for voice, language, updates and the capability list.

Keys are stored encrypted by the Android Keystore, never in plain preferences. The app has no server of its own. Phone automation is opt-in through Android's own permission screens and never acts without a user command (and, for sending/publishing, a confirmation).

## Automation layer

On top of the HUD, the app adds a modular Android Automation & Integration Layer - all opt-in, all user-triggered:

1. **Notification reader** (`NotificationListenerService`) - WhatsApp, Gmail, Instagram and system notifications, readable by the assistant.
2. **App controller & text reader** (`AccessibilityService`) - read the screen hierarchy, tap, scroll, type.
3. **See & read screen** - `MediaProjection` capture after Android's consent + on-device ML Kit OCR, forwarded to a vision model only when you ask.
4. **AI orchestrator bridge** - direct Gemini/OpenRouter reasoning plus an Intent/accessibility bridge to AntiGem, Gemini and ChatGPT.
5. **Social studio** - YouTube Data API + Instagram Graph API (accessibility as fallback), daily script generation, video pipeline hook, approval-gated posting.
6. **Permission-based self-upgrade** - checks GitHub Releases of `akashtyagi534-tech/openultron-jarvis-android`, verifies a signed manifest, and installs only after your explicit approval.

## Super-agent layer (voice-first)

Open the **Jarvis** tab (Sparkles button in the top bar) for the five-tab super-agent dashboard: `Voice Orb`, `Notes & Brain`, `Apps & Workflows`, `Self-Upgrade`, `Settings & Permissions`.

- **Hands-free voice loop** - wake-word listening ("Jarvis …") in a visible foreground service, Hinglish spoken replies, and a read-back + spoken/tap yes gate before any WhatsApp message is sent. Optional best-effort speaker check via a linked PC.
- **Persistent memory brain** - SQLite on the phone (`BrainMemoryPlugin`) for notes, tasks, reminders, ideas, configs and learned rules, auto-injected into AI prompts. Passwords/OTPs/API keys are refused and stay in `SecureKeys`.
- **WhatsApp automation** - read notifications aloud, compose by contact or number, send only after confirmation.
- **Full phone control + floating orb** - accessibility screen read/tap/type/scroll, MediaProjection + OCR + vision, and a draggable orb that opens onto a one-shot listen. Guided permission checklist in Settings.
- **Multi-AI failover router + app macros** - Gemini/Groq/DeepSeek/OpenRouter key pool with rotation and failover; voice macros for Gemini, ChatGPT and YouTube; headless web search.
- **Autonomous R&D (draft-only)** - voice "Khud ko upgrade karo: <topic>" researches GitHub + the web, writes a Hindi Upgrade Report, and only after an explicit confirm press opens a **draft** PR or **draft** release with your GitHub token. Nothing merges or installs by itself.
- **Unified workflow modules** - E-Commerce Auto-Lister Hub (with `FLIPKART_BULK_READY.xlsx` export), Shree Balaji Security Services Ops, CinePop AI Studio, Truth Lens Pro, JhatpatCompare and Clone X Pro.

Every permission is optional and revocable; the details, module APIs and security rules are in [`docs/AUTOMATION.md`](docs/AUTOMATION.md).

## Build

Requires Node 24+, JDK 21 and the Android SDK (platform/build-tools as pinned by Capacitor). Everything is also built by CI: see [`.github/workflows/android.yml`](.github/workflows/android.yml).

```bash
cd mobile
npm ci
npm run build          # type-check + Vite build into dist/
npx cap sync android
cd android && ./gradlew assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

The workflow uploads the APK as an artifact on every run and attaches it to a GitHub release on a `v*` tag.

## Updates (never silent)

The app can check a **signed** update manifest, show you version, notes, size, permission/security changes and compatibility, and only then offer **Approve** or **Reject**. Download happens after approval, the APK is checked against the signed SHA-256, and Android's own installer asks for final confirmation. Every step lands in the visible update history.

```bash
cd mobile
node scripts/sign-update.mjs keygen         # creates update-key.json (SECRET, gitignored)
node scripts/sign-update.mjs sha256 app-debug.apk
node scripts/sign-update.mjs sign manifest.json
```

Paste the printed public key into **Settings → Updates → Trusted public key**, publish `update-manifest.json` with the APK, and the phone can verify it. A stolen update URL is useless without the private key.

## Repository layout

```
upstream/
  OpenUltron-main/     original Ultron source (incl. its Tauri Android shell)
  OpenJarvis-main/     original OpenJarvis source
  originals/           the two uploaded ZIPs, byte-for-byte
mobile/                the Capacitor Android app built in this repo
  src/                 Ultron HUD + the Capacitor shims and new mobile screens
  android/             the Capacitor Android project (plugins, manifest, icons)
  scripts/             update signing helper
docs/                  inventory, feature matrix, compatibility, architecture, plan
scripts/               inventory + splash generators
.github/workflows/     the CI that builds the APK
```

## Changes against upstream

The mobile app is a *derivative* of `upstream/OpenUltron-main/frontend`, not a rewrite. All changes are tracked in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#changes-against-the-upstream-frontend); the originals were not touched. Upstream code stays Apache-2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE).

# Feature matrix

Both upstream projects are the same codebase lineage: OpenUltron is a fork of OpenJarvis that adds Ultron branding, phone/PC features and a Tauri Android shell. The table says what exists where, where the code lives, and what the **Capacitor phone app in this repo** offers.

Legend: ✅ present · ➕ only in that fork · 📱 phone app status · ❌ not in this build

| Area | OpenJarvis | OpenUltron | Code (upstream) | Phone app (this repo) |
|---|---|---|---|---|
| Chat completions, OpenAI-compatible API | ✅ | ✅ | `src/*/server`, `engine` | 📱 text chat with a key; PC-linked chat when paired |
| Model registry, providers, pull/delete | ✅ | ✅ | `server/models.py`, `intelligence` | ❌ local models are on the PC |
| Managed agents + agent events | ✅ | ✅ | `agents/`, `server/agent_manager_routes.py` | ❌ PC, shown when linked |
| Tools | ✅ | ✅ | `tools/` | ❌ PC executes them |
| Skills | ✅ | ✅ | `skills/` | ❌ PC |
| Memory (long-term + sessions) | ✅ | ✅ | `memory/`, `sessions/` | ❌ PC database |
| Scheduler, reminders, digest | ✅ | ✅ | `scheduler/`, `digest_routes` | ❌ PC |
| MCP servers | ✅ | ✅ | `mcp/` | ❌ PC |
| Channels (Telegram, WhatsApp, Slack…) | ✅ | ✅ | `channels/` | ❌ companion PC |
| Connectors (Gmail, Calendar, OAuth) | ✅ | ✅ | `connectors/` | ❌ companion PC |
| Speech (Whisper STT, TTS) server-side | ✅ | ✅ | `speech/` | 📱 Android's own STT/TTS instead |
| Voice identification / owner lock | ❌ | ➕ | `voice_id.py`, `owner_lock.py` | ❌ PC |
| Pilot mode / desktop control | ❌ | ➕ | `pilot_cursor.py`, `pilot_pill.py`, `server/pilot_mode.py` | ❌ PC only |
| Phone ↔ PC link | ❌ | ➕ | `phone_link.py`, `/v1/ultron/phone*` | 📱 supported (Tailscale + pairing key) |
| Sandbox + safety | ✅ | ✅ | `sandbox/`, `security/`, `server/ultron_safety.py` | ❌ PC |
| Learning loop | ✅ | ✅ | `learning/` | ❌ PC |
| Evals, benchmarks, mining, intelligence | ✅ | ✅ | `evals/`, `bench/`, `mining/`, `intelligence/` | ❌ PC (compute-heavy) |
| Workflows | ✅ | ✅ | `workflow/` | ❌ PC |
| A2A (agent-to-agent) | ✅ | ✅ | `a2a/` | ❌ PC |
| Traces, telemetry, analytics, savings | ✅ | ✅ | `traces/`, `telemetry/`, `analytics/` | 📱 read-only views once linked |
| Approvals | ✅ | ✅ | `server/approval_routes.py` | ❌ PC, events shown when linked |
| Daemon + server + CLI | ✅ | ✅ | `daemon/`, `server/`, `cli/` | ❌ PC |
| Python SDK | ✅ | ✅ | `sdk.py` | ❌ PC |
| Desktop app (Tauri) | ✅ | ✅ | `desktop/`, `frontend/` | ❌ not applicable |
| Web HUD | ✅ | ✅ | `frontend/` | 📱 reused as the app UI (adapted) |
| Android phone project | ❌ | ➕ | `android/` (Tauri) | 📱 **replaced by the Capacitor app** |
| On-phone Gemma | ❌ | ➕ (Tauri only) | `BrainPlugin.kt` | ❌ needs the Tauri Rust shell |
| Auto-update | ✅ desktop | ✅ desktop + phone | `frontend/.../UpdateChecker.tsx` | 📱 new approval-based updater |
| Notification reader | ❌ | ❌ | - | 📱 new `NotificationListenerService` |
| App controller / text reader | ❌ | ❌ | - | 📱 new `AccessibilityService` |
| Screen capture + OCR + vision | ❌ | ❌ | - | 📱 new `MediaProjection` + ML Kit |
| AI app bridge (AntiGem/Gemini/ChatGPT) | ❌ | ❌ | - | 📱 new intent + accessibility bridge |
| Social studio (YouTube/Instagram) | ❌ | ❌ | - | 📱 new API connectors + approvals |

## What the phone app actually is

- **Shell:** Capacitor 9 Android WebView (`mobile/android`), app id `com.ultron.mobile`.
- **UI:** `upstream/OpenUltron-main/frontend` (React 19 + Vite + Tailwind 4), copied into `mobile/src` and adapted.
- **Native bridge:** Tauri `invoke` is shimmed onto Capacitor plugins (`mobile/src/shims/tauri-core.ts`).
- **Native code kept:** Android speech recognition, text-to-speech, clipboard, browser, filesystem, plus two small app-local plugins (Keystore secure storage, APK install hand-off).
- **Not kept:** the Rust Tauri runtime, the on-phone Gemma engine, and the desktop shell commands.

Every feature the app lists is either implemented, clearly marked as needing the PC, or marked unsupported. The app's own screen is `Settings → What this app can do`, generated from `mobile/src/lib/capabilities.ts`.

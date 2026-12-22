# Android compatibility matrix

What runs **inside the APK**, what runs on the **companion PC/server**, and what this build does **not** support. The app shows the same list at runtime (Settings → What this app can do) from `mobile/src/lib/capabilities.ts`; this document adds the engineering reasons.

Status values: **Available** (implemented here), **Needs PC link** (implemented as a client, requires the Ultron server), **Requires companion** (only the PC can do it), **Not supported** (would need a different shell or hardware).

## Runtime pieces

| Piece | Where it runs | Status on Android | Why / notes |
|---|---|---|---|
| HUD UI (React 19 + Vite) | WebView | **Available** | Built to `mobile/dist`, served by Capacitor from `https://localhost`. |
| Chat with a cloud model | WebView + network | **Available** | Direct provider calls with the user's key; OpenRouter/Google allow CORS, others go through CapacitorHttp or hand over to the next provider. |
| Chat with the PC's brain | PC server | **Needs PC link** | `GET /v1/ultron/phone` proves reachability, then the HUD uses the PC address. Tailscale keeps it private. |
| Speech-to-text | Native plugin | **Available** | `@capacitor-community/speech-recognition` → Android `SpeechRecognizer` (needs `RECORD_AUDIO`). |
| Text-to-speech | Native plugin | **Available** | `@capacitor-community/text-to-speech` → Android TTS engine. |
| Camera frame questions | WebView `getUserMedia` | **Available** | `CAMERA` permission; Capacitor's WebChromeClient grants the WebView request. Model must accept images. |
| QR pairing scan | WebView + jsQR | **Available** | Pure-JS decode of the camera frame. |
| Secure key storage | Native plugin | **Available** | AES-256-GCM key in Android Keystore; ciphertext in private prefs. |
| Approval-based updates | WebView + native install | **Available** | Ed25519 manifest, SHA-256 APK check, explicit Approve/Reject, then Android installer (`REQUEST_INSTALL_PACKAGES`). |
| Audit log | WebView storage | **Available** | Last 100 update actions, visible and clearable. |
| Notification reader | Native service | **Available** (opt-in) | `NotificationListenerService`; needs notification access, memory-only buffer, nothing uploaded by itself. |
| Screen reader / controller | Native service | **Available** (opt-in) | `AccessibilityService`; reads the node hierarchy, taps/scrolls/types on user command. |
| Screenshot + OCR + vision | Native + WebView | **Available** (consent each time) | MediaProjection consent, ML Kit OCR on-device, vision model only when asked. |
| AI app bridge | Native + WebView | **Available** (opt-in, best effort) | Opens AntiGem/Gemini/ChatGPT, types, sends, reads the answer through accessibility. |
| Social studio | WebView + APIs | **Available** (your tokens) | YouTube Data API / Instagram Graph; approval required before posting. |
| PC history sync / queue | PC server | **Needs PC link** | `/v1/ultron/history`, queued offline and flushed when linked. |
| Tools / skills execution | PC | **Requires companion** | Python engine and its sandbox do not run in the APK. |
| Agents, approvals, scheduler | PC | **Requires companion** | Same reason; the app shows status when linked. |
| Memory database | PC | **Requires companion** | Long-term memory lives in the PC database. |
| Local models (Ollama/MLX) | PC | **Requires companion** | The phone cannot run the desktop model stack. |
| Channels/connectors (Telegram, WhatsApp, Gmail…) | PC | **Requires companion** | Need always-on server + OAuth credentials. |
| Pilot mode / PC control | PC | **Requires companion** | Controls a desktop, never the phone. |
| On-phone Gemma | Tauri Rust shell | **Not supported** | Needs the Rust `BrainPlugin` and a 2.5 GB model; the Capacitor build has neither. |
| Full Python backend in APK | — | **Not supported** | Python + Rust extension + model runtimes are not packaged; use the PC server. |
| Silent self-update | — | **Not supported by design** | Every update needs explicit approval. |

## Android permissions (least privilege)

| Permission | Why | Used by |
|---|---|---|
| `INTERNET` | AI providers, PC link, update check | WebView, all network features |
| `RECORD_AUDIO` | voice input | speech recognition plugin |
| `CAMERA` | vision questions, QR pairing | WebView `getUserMedia` |
| `MODIFY_AUDIO_SETTINGS` | speech/TTS audio routing | speech plugins |
| `REQUEST_INSTALL_PACKAGES` | only to open Android's installer after approval | updater |

No location, contacts, SMS, storage, notification or background-service permissions are requested. The app cannot control the phone.

## Platform limitations that are documented, not hidden

- **No on-device Python/agents.** The app is a client; tools and memory need the PC.
- **PC link transport.** The WebView loads over HTTPS and blocks plain `http://` requests (mixed content), so the PC address must be HTTPS - Tailscale serve (`tailscale serve --bg 8001`) is the recommended way. A plain-http LAN address is refused by the secure WebView.
- **Cloud provider streaming.** WebView `fetch` streams when the provider allows CORS. For providers that refuse browser requests, the app retries through CapacitorHttp, which returns the answer in one piece instead of streaming.
- **On-device model.** Not included; the Gemma option is hidden in setup and marked unsupported.
- **Background voice.** Listening only happens while the app is open and the HUD is running; no always-on wake word in this build.
- **Update installer.** The app verifies the APK but Android still shows its own install confirmation. That is intentional and cannot be bypassed by the app.

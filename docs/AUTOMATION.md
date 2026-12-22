# Android Automation & Integration Layer

A modular layer added on top of the HUD. Nothing in OpenUltron or OpenJarvis was removed; the upstream trees under `upstream/` are untouched. Each module is separate, off by default, and controlled by Android's own permission screens.

| # | Module | Native | Web API |
|---|---|---|---|
| 1 | Notification reader | `automation/UltronNotificationListener.java` | `plugins/automation.ts` |
| 2 | Accessibility app controller & text reader | `automation/UltronAccessibilityService.java` | `plugins/automation.ts` |
| 3 | Screen capture + OCR + vision | `automation/UltronScreenPlugin.java`, `ScreenCaptureService.java` | `plugins/screen.ts`, `lib/orchestrator.ts` |
| 4 | AI orchestrator bridge | `automation/UltronAutomationPlugin.java` | `lib/orchestrator.ts` |
| 5 | Social media automation | - (APIs from the web layer) | `lib/social/*` |
| 6 | Permission-based self-upgrade | `ApkInstallerPlugin.java` | `lib/updater.ts`, `components/MobileExtras.tsx` |

The UI is the **Studio** tab in the bottom sheet (`components/StudioPanel.tsx`). Every capability also appears in **Settings → What this app can do**.

## Permission model

| Module | Android permission/consent | How the user grants it | Revoke |
|---|---|---|---|
| 1 | Notification access | Studio → Enable → Android's notification-access list | same screen |
| 2 | Accessibility | Studio → Enable → Android's accessibility settings | same screen |
| 3 | MediaProjection | Android's own dialog on every capture | automatic after each shot |
| 3 | Camera/mic | runtime permission | Android app settings |
| 4 | Accessibility (types/taps) | same as module 2 | same |
| 5 | Your own YouTube/Instagram OAuth tokens | Studio → Connectors (stored in Keystore) | Forget button |
| 6 | Install unknown apps | Android's installer settings, requested only when you install | Android settings |

No location, contacts, SMS, storage or background permissions are requested. There is no overlay permission and no background service doing hidden work: the capture foreground service exists only during one screenshot.

## 1. Notification reader

- `NotificationListenerService` stores the newest 200 notifications (app package, title, text, subtext, time, ongoing) in memory only.
- API: `notifications({limit, pkg})`, `clearNotifications()`, and a `notification` event.
- Nothing is uploaded automatically. The Studio shows WhatsApp/Gmail/Instagram/system filters; "Ask Ultron about this" is the only thing that sends a notification's text to a model.
- The buffer disappears when the process dies; there is no disk history.

## 2. App controller & text reader

- `AccessibilityService` exposes the visible `AccessibilityNodeInfo` tree as JSON (text, description, hint, class, view id, bounds, clickable/editable/scrollable).
- Actions: `tap({text | x,y})`, `scroll({direction})`, `typeText({text})`, `press({action: back|home|recents})`.
- Tap falls back from `ACTION_CLICK` to a gesture at the node's centre; typing falls back from `ACTION_SET_TEXT` to focus + clipboard paste; scrolling falls back to a swipe.
- The service does nothing on accessibility events: it only answers calls from the HUD after the user asks.

## 3. See & read screen

1. User presses **Capture + OCR**.
2. Android shows its MediaProjection consent dialog (every time).
3. A short-lived foreground service with a visible notification keeps the projection legal on Android 14+.
4. One frame is captured, OCR'd on-device with ML Kit (Latin script), and returned as text + JPEG.
5. The JPEG goes to a vision model **only** when the user asks a question about it (`askAboutImage`). It is not stored.

Accessibility reading (`Read screen`) is a lighter path that returns the text hierarchy without a screenshot.

## 4. AI orchestrator bridge

- **Cloud reasoning:** `askCloud()` reuses the HUD's provider routes (OpenRouter, NVIDIA, Google, Claude, OpenAI, or your own endpoint) with the keys already configured, trying each in order. Vision uses the same path with an image.
- **App bridge:** `askApp({app, prompt})` opens AntiGem / Gemini / ChatGPT / WhatsApp / Instagram, types the prompt with accessibility, presses send, and reads the new lines off the screen. Sending needs a second confirmation press in the UI.
- This is best effort by nature: app layouts change. Failures return a clear message, never a fake answer.

## 5. Social media automation

`lib/social/` is split into small modules:

- `script.ts` - one prompt produces title, script, description, tags, caption, thumbnail idea; `parseGenerated` tolerates prose around the JSON.
- `pipeline.ts` - the video pipeline is a hook: manual, or a webhook that receives the script and returns `{videoUrl}`. Rendering does not happen on the phone.
- `youtube.ts` - Data API v3 with your own OAuth token (or refresh token + client id): channel info, metadata update, resumable private upload.
- `instagram.ts` - Graph API reel publishing from a public video URL (Instagram fetches the media itself).
- `store.ts` - drafts and the approval state machine, with an audit log.
- `publish.ts` - the **only** code that posts, and it re-checks `status === 'approved'` itself.

Flow: generate → save draft → queue → **Approve / Reject** → publish (second confirm) → audit. A rejected or unapproved draft can never be posted, even if the UI is buggy.

## 6. Permission-based self-upgrade

- **Check GitHub Releases:** `latestGitHubRelease()` reads `akashtyagi534-tech/openultron-jarvis-android` and shows the tag, notes and assets.
- **Signed update:** the app verifies an Ed25519-signed manifest with your trusted public key, shows version/notes/size/security changes/compatibility, and only then offers **Approve** or **Reject**.
- Download happens after approval; SHA-256 is verified against the signed value; Android's installer asks for the final confirmation.
- Without a signed manifest the app refuses to install and only offers the release page.
- Full details in `docs/ARCHITECTURE.md` §6.

## Security rules followed

1. User-triggered only; no autonomous loops, no hidden background work.
2. Confirmation before anything with outside effects (send message, upload, publish).
3. Approval is enforced in code (`publishDraft`, `installUpdate`), not only in the UI.
4. Secrets in the Android Keystore (AI keys, pairing key, OAuth tokens).
5. Least-privilege manifest; every extra permission is documented.
6. Model output, screen text and notifications are treated as untrusted input: they are shown, never executed.
7. Local audit logs for update and social actions.

## Honest status

- The web layer is unit-tested (`npm test`, 230 tests) and type-checked.
- The Android modules compile in CI and produce an APK, but their on-device behaviour (notification stream, accessibility tree of each app, MediaProjection on a real phone, typing into third-party apps) has **not** been verified on a real device in this environment. The Studio shows errors instead of pretending when a module is off or an action fails.
- API connectors need your own tokens; nothing is bundled.

# VANI ULTRA 4.0 — Offline Capability Matrix (`com.ultron.mobile`)

| Execution Class | Capability | Works Without Internet? | Works Without AI API Key? | Required Android Permission / Access | Fallback When Restricted |
|---|---|---|---|---|---|
| CLASS 1 — Local Device | Torch ON / OFF / Toggle / Check | Yes | Yes | `CAMERA` / `FLASHLIGHT` (API 23+) | Reports unavailable honestly |
| CLASS 1 — Local Device | Battery %, charging state, plug source, temp, voltage, health | Yes | Yes | None | Reports `--` if unavailable |
| CLASS 1 — Local Device | Charging / low / full / headset / BT announcements | Yes | Yes | `POST_NOTIFICATIONS` (alerts), optional `BLUETOOTH_CONNECT` (BT names) | Generic `"Bluetooth device"` if denied |
| CLASS 1 — Local Device | Media Volume up/down/set/mute/unmute, Alarm/Ring volume | Yes | Yes | `MODIFY_AUDIO_SETTINGS` | Android DND limits respected |
| CLASS 1 — Local Device | Ringer mode (`normal`/`vibrate`/`silent`) | Yes | Yes | `ACCESS_NOTIFICATION_POLICY` (silent/DND) | Opens DND Access settings |
| CLASS 1 — Local Device | Brightness up/down/set | Yes | Yes | `WRITE_SETTINGS` | Opens Display Settings |
| CLASS 1 — Local Device | Media play/pause/resume/stop/next/prev/seek | Yes | Yes | None (media key events) | App must expose MediaSession |
| CLASS 1 — Local Device | Now-playing media metadata | Yes | Yes | Notification Access (`UltronNotificationListener`) | Honest error explaining access needed |
| CLASS 1 — Local Device | Open installed apps (Hindi/English fuzzy search) | Yes | Yes | `QUERY_ALL_PACKAGES` | Suggests closest match |
| CLASS 1 — Local Device | Back / Home / Recent Apps / Notification Shade / Quick Settings / Scroll | Yes | Yes | Accessibility Service | Honest error prompting enable |
| CLASS 1 — Local Device | Screenshot (`GLOBAL_ACTION_TAKE_SCREENSHOT`) | Yes | Yes | Accessibility Service (Android 9+) | Honest error on older OS / OFF |
| CLASS 1 — Local Device | Open Front / Rear / Video Camera | Yes | Yes | None (system camera intent) | Never captures silently |
| CLASS 1 — Local Device | Alarms & Timers | Yes | Yes | `SET_ALARM` | Opens Clock UI |
| CLASS 1 — Local Device | Settings Panels (Wi-Fi, BT, NFC, Display, Sound, Privacy, Storage, Battery, Downloads, App Permissions, Location, Accessibility Shortcut) | Yes | Yes | None | Falls back to main Settings |
| CLASS 1 — Local Device | Copy text to clipboard | Yes | Yes | None | — |
| CLASS 1 — Local Device | Calls / SMS / Contacts (confirmation-gated) | Yes | Yes | `READ_CONTACTS`, `CALL_PHONE`, `SEND_SMS`, `READ_SMS` | Sentinel confirmation required |
| CLASS 1 — Local Device | Math / Time / Date | Yes | Yes | None | — |
| CLASS 2 — Local Knowledge | Saved memories, notes, local SQLite DB | Yes | Yes | None | — |
| CLASS 2 — Local Knowledge | Local RAG search (`lib/knowledge/rag.ts`) | Yes | Yes | None | — |
| CLASS 2 — Local Knowledge | Installed Skill Store playbooks (`use_skill` & offline trigger lookup) | Yes | Yes | None (online only to install/update) | — |
| CLASS 2 — Local Knowledge | SAF file browse/search/details/hash | Yes | Yes | SAF folder grant | — |
| CLASS 3 — Online AI | Complex Q&A, web search, live news, Gemini/Groq/OpenRouter/NVIDIA | No (unless local Gemma loaded) | No (requires key or local Gemma) | `INTERNET` | Honest offline notice; never fakes web results |
| CLASS 3 — Online AI | Cloud TTS (ElevenLabs / Gemini Audio opt-in) | No | No | `INTERNET` + BYOK key | Silent automatic fallback to Local Android TTS |

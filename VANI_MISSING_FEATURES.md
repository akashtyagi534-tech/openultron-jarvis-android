# VANI ULTRA 4.0 — Missing Features & Gap Tracker (`com.ultron.mobile`)

Features identified as missing or partial in `openultron-jarvis` (`v1.2.103`) before this upgrade, and whether each is addressed in `v1.2.104`:

| # | Feature / Gap | Previous State | Action in `v1.2.104` |
|---|---|---|---|
| 1 | Native battery & charging broadcast announcements (charger connect/disconnect, AC/USB/wireless source, low ≤20%, critical ≤10%, full 100%) | MISSING | IMPLEMENTED via `DeviceEventReceiver.java` + independent toggles |
| 2 | Headphones & Bluetooth ACL connect/disconnect voice alerts | MISSING | IMPLEMENTED via `DeviceEventReceiver.java` (`ACTION_HEADSET_PLUG`, `ACTION_ACL_CONNECTED/DISCONNECTED`) |
| 3 | `battery.plugged`, `battery.status`, `audio.ringerMode`, `audio.musicPct` & live capability flags in `getTelemetry()` | PARTIAL | IMPLEMENTED in `DeviceControlPlugin.java` |
| 4 | Accessibility global actions: Notification shade, Quick Settings, Take Screenshot (API 28+) | MISSING | IMPLEMENTED in `UltronAutomationPlugin.press()` |
| 5 | Extended media actions (`play`, `pause`, `resume`, `stop`, `seek_forward`, `seek_backward`, `media_now_playing`) | PARTIAL | IMPLEMENTED in `UltronAutomationPlugin.deviceControl()` using `MediaSessionManager` + `UltronNotificationListener` |
| 6 | Brightness step (`brightness_up`/`brightness_down`), `alarm_volume_set`, `ring_volume_set`, `set_ringer_mode` | PARTIAL | IMPLEMENTED (respects `WRITE_SETTINGS` & DND access) |
| 7 | Explicit front/rear/video camera launch intents + `has_flashlight` + `torch_toggle` + `copy_text` | MISSING | IMPLEMENTED in `UltronAutomationPlugin.deviceControl()` |
| 8 | Additional system settings shortcuts (`nfc`, `privacy`, `downloads`, `appPermissions`, `accessibilityShortcut`, `mediaControls`) | PARTIAL | IMPLEMENTED in `DeviceControlPlugin.openSystemSettings()` |
| 9 | Central 3-Class Offline/Online Router + Command/Skill/Failed History (`CLASS_1_LOCAL_DEVICE`, `CLASS_2_LOCAL_KNOWLEDGE`, `CLASS_3_ONLINE_AI`) | PARTIAL | IMPLEMENTED in `mobile/src/lib/offline/offlineEngine.ts` + wired in `executor.ts` & `UltronPage.tsx` |
| 10 | Expanded Hindi/Hinglish/English intent aliases (`light jala do`, `agla gana`, `phone peeche karo`, `brightness kam karo`, `volume 60%`, `charging par laga hai?`, etc.) | PARTIAL | IMPLEMENTED in `mobile/src/lib/voice/commands.ts` |
| 11 | `vani-skills-catalog` (22 MIT playbooks) integrated into existing `SkillStoreCard` with SHA-256 verification + Hinglish voice trigger discovery | MISSING | IMPLEMENTED in `skillStore.ts` + `SkillStoreCard.tsx` |
| 12 | Offline Settings & Diagnostics UI (live Offline/Online mode, Battery Announcement toggles, Command History, Skill History, Failed Command Report, Device Capabilities, Offline Model Status) | MISSING | IMPLEMENTED in `OfflineJarvisCard.tsx` mounted in `MobileExtras.tsx` |
| 13 | Bundled Piper ONNX, Vosk offline ASR `.zip`, Silero VAD ONNX, DTLN AEC native models | NOT BUNDLED | HONESTLY DEFERRED — keeping APK compact (~52 MB); Jarvis uses Android on-device SpeechRecognizer + Android TTS + JS `vad.ts` + `SpeakerVerifier.java` |
| 14 | On-device offline OCR / object-detection binary model | NOT BUNDLED | HONESTLY DEFERRED — cloud vision & screen OCR remain available when online/permitted |

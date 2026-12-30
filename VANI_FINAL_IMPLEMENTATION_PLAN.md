# VANI ULTRA 4.0 — Final Implementation Plan (`openultron-jarvis` / `com.ultron.mobile`)

1. **Phase 0 (Done):** Backup branch `backup/v1.2.103-pre-vani-offline-first` created; package ID `com.ultron.mobile` preserved; zero edits outside `openultron-jarvis`.
2. **Phase 1–2 (Done):** Complete audit of existing Jarvis plugins/TS libs and GitHub skill catalogs documented honestly.
3. **Phase 3–5 (Native Android — Zero Duplicate Services):**
   - Add `DeviceEventReceiver.java` for power connected/disconnected (AC/USB/wireless), battery low/critical/full, headphones plug/unplug, and Bluetooth ACL connect/disconnect announcements with independent SharedPreferences toggles.
   - Add `JarvisVoiceService.speakEvent(ctx, text)` reusing the existing Android `TextToSpeech` instance (no duplicate TTS engine).
   - Extend `DeviceControlPlugin.java`: `battery.plugged`, `battery.status`, `audio.ringerMode`, `audio.musicPct`, live `capabilities`, extended `openSystemSettings` (`nfc`, `privacy`, `downloads`, `appPermissions`, `accessibilityShortcut`, `mediaControls`), plus `getEventAnnouncementConfig`, `setEventAnnouncementConfig`, `consumePendingDeviceEvents`, `testEventAnnouncement`, and live `deviceEvent` listener events.
   - Extend `UltronAutomationPlugin.java`: `press()` (`notifications`, `quickSettings`, `screenshot`), `deviceControl()` (`media_play`, `media_pause`, `media_resume`, `media_stop`, `media_seek_forward`, `media_seek_backward`, `media_now_playing`, `brightness_up`, `brightness_down`, `alarm_volume_set`, `ring_volume_set`, `set_ringer_mode`, `open_camera_front`, `open_camera_rear`, `open_camera_video`, `has_flashlight`, `torch_toggle`, `copy_text`).
   - Update `AndroidManifest.xml` (`BLUETOOTH_CONNECT` optional runtime perm + static power-event receiver).
4. **Phase 6, 8, 9 (Offline-First Engine & Router):**
   - Add `mobile/src/lib/offline/offlineEngine.ts`: 3-class classifier (`CLASS_1_LOCAL_DEVICE`, `CLASS_2_LOCAL_KNOWLEDGE`, `CLASS_3_ONLINE_AI`), persisted command history / skill execution history / failed command report ring buffers.
   - Extend `mobile/src/lib/voice/commands.ts`: natural Hindi/Hinglish/English aliases for torch, battery/charging/storage, volume/ringer, brightness, media transport/seek/now-playing, camera front/rear/video, recents/notifications/quick settings/screenshot, extended settings panels, copy text.
   - Extend `mobile/src/lib/agent/executor.ts` & `UltronPage.tsx`: execute new Class 1 actions locally without cloud AI, log all executions into `offlineEngine`, wire native `deviceEvent` announcements to local TTS, and enforce honest offline handling for Class 3 requests.
5. **Phase 2 Skills Integration & Phase 12 UI:**
   - Extend `skillStore.ts` + `SkillStoreCard.tsx` with built-in catalog presets (`dilruba-jarvis-skills` + `vani-skills-catalog` 22 MIT skills, identical LF-normalized SHA-256), license/permission badges, and `matchLocalSkillTrigger()`.
   - Add `OfflineJarvisCard.tsx` mounted in `MobileExtras.tsx`: live Offline/Online mode badge, independent Battery & Device Event announcement switches + owner name + test button, Command History, Skill Execution History, Failed Command Report, Device Capabilities, and honest Offline Model Status.
6. **Phase 13–14 (Verify & Release):**
   - Add `mobile/src/lib/offline/offlineEngine.test.ts`, run `npx tsc --noEmit`, Vitest suites, `./gradlew :app:compileDebugJavaWithJavac --offline`.
   - Write `VANI_ULTRA_4_FINAL_REPORT.md`, bump to `1.2.104` (`versionCode 202`), commit, push to `main`, watch GitHub Actions signed release build, and verify APK + `update-info.json` + SHA-256.

# VANI ULTRA 4.0 — GitHub Skills & Resource Audit (`com.ultron.mobile`)

Every repository referenced in the mission prompt was checked via `gh repo view` / local inspection (read-only). No desktop-only Python code or unverified executable scripts are imported into Android.

## Repository Compatibility Table

| Repository | License | Contents / Type | Android Compatibility | Integration Status in Jarvis |
|---|---|---|---|---|
| `akashtyagi534-tech/vani-skills-catalog` | MIT | 22 offline `SKILL.md` + `skill.json` playbooks with LF-normalized SHA-256 `index.json` | Full (declarative playbooks, zero executable Python) | **INTEGRATED** as built-in catalog preset inside existing `SkillStoreCard` + `skillStore.ts` |
| `akashtyagi534-tech/dilruba-jarvis-skills` | Clean-room public | 8 Hinglish `SKILL.md` + `skill.json` playbooks with LF-normalized SHA-256 `index.json` | Full (declarative playbooks) | **INTEGRATED** (default preset in `SkillStoreCard`) |
| `akashtyagi534-tech/mobile-maya-skills` | None declared (SPDX) | Reference `SKILL.md` + `index.json` schema (`updated` stamp auto-update) | Pattern only (not copied verbatim) | Pattern already implemented in `skillStore.ts` |
| `akashtyagi534-tech/maya-plugins-marketplace` | MIT mirror (SPDX not set) | Desktop Python plugin marketplace reference | Desktop-only plugins NOT imported into Android | Reference only (no arbitrary `.py` execution on Android) |
| `akashtyagi534-tech/Maya-RAG` | MIT mirror (SPDX not set) | Python/desktop RAG reference | Jarvis already has local TS `lib/knowledge/rag.ts` + SQLite `BrainMemoryPlugin` | Existing native/TS RAG reused (no duplicate) |
| `akashtyagi534-tech/omni-voice` | None declared | Voice/TTS research repository | Desktop/server-side model weights, not Android APK-bundled | Not imported (Jarvis uses local Android TTS + optional BYOK) |
| `akashtyagi534-tech/hunter-tts-lab` | MIT mirror (SPDX not set) | TTS lab/server reference | Server-side/desktop | Not imported into APK (optional external TTS provider pattern exists in `VoiceSettingsCard`) |
| `akashtyagi534-tech/ghost-creator-vani` | None declared | Creator/voice helper scripts | Incompatible Python/desktop tooling | Not imported |
| `akashtyagi534-tech/Turmux-setup` | MIT mirror (SPDX not set) | Termux shell setup scripts | Termux-only (outside APK sandbox) | Not imported into Android APK |

## Integrated Skill Registry

| Skill Name | Source Repository | Existing Status | Integration Status | Offline/Online | Required Permissions |
|---|---|---|---|---|---|
| `morning-digest` | `dilruba-jarvis-skills` | Published (SHA-256 verified) | Available in Skill Store (default) | Offline / Optional weather | None |
| `whatsapp-etiquette` | `dilruba-jarvis-skills` | Published (SHA-256 verified) | Available in Skill Store (default) | Offline | Sentinel confirm on send |
| `call-helper` | `dilruba-jarvis-skills` | Published (SHA-256 verified) | Available in Skill Store (default) | Offline | `READ_CONTACTS` / `CALL_PHONE` confirm |
| `music-mood` | `dilruba-jarvis-skills` | Published (SHA-256 verified) | Available in Skill Store (default) | Offline | Media controls |
| `focus-sprint` | `dilruba-jarvis-skills` | Published (SHA-256 verified) | Available in Skill Store (default) | Offline | Timer / DND |
| `phone-health` | `dilruba-jarvis-skills` | Published (SHA-256 verified) | Available in Skill Store (default) | Offline | None |
| `quick-note-flow` | `dilruba-jarvis-skills` | Published (SHA-256 verified) | Available in Skill Store (default) | Offline | Local Memory / RAG |
| `remote-check` | `dilruba-jarvis-skills` | Published (SHA-256 verified) | Available in Skill Store (default) | Online (paired bridge) | Explicit owner opt-in |
| `call-secretary` | `vani-skills-catalog` | Published (MIT, SHA-256 verified) | Integrated preset | Offline | `reminders`, `open_app` |
| `camera-ocr-helper` | `vani-skills-catalog` | Published (MIT, SHA-256 verified) | Integrated preset | Offline (guide) / Online (cloud vision) | `rag` |
| `currency-converter` | `vani-skills-catalog` | Published (MIT, SHA-256 verified) | Integrated preset | Online (live) / Offline (manual formula) | `network` |
| `daily-briefing` | `vani-skills-catalog` | Published (MIT, SHA-256 verified) | Integrated preset | Offline / Optional weather | `device_status`, `weather`, `reminders` |
| `data-dashboard` | `vani-skills-catalog` | Published (MIT, SHA-256 verified) | Integrated preset | Offline | None |
| `email-writing-pro` | `vani-skills-catalog` | Published (MIT, SHA-256 verified) | Integrated preset | Offline | None |
| `file-organizer` | `vani-skills-catalog` | Published (MIT, SHA-256 verified) | Integrated preset | Offline | `rag` |
| `image-gen-guide`, `interview-prep-coach`, `music-dj`, `password-generator`, `pdf-summary-maker`, `phone-care`, `photo-share`, `research-planner`, `security-checkup`, `speed-check`, `study-focus`, `system-health-report`, `translator-hinglish`, `video-story-studio`, `whatsapp-assistant` | `vani-skills-catalog` | Published (MIT, SHA-256 verified) | Integrated preset (all 22 indexed & verified with identical LF-normalized SHA-256) | Mostly Offline (online only where labeled) | Per `skill.json` `permissions` |

## Security Controls
- `skillStore.ts` accepts only `raw.githubusercontent.com` HTTPS URLs, rejects non-`playbook`/`prompt` executable types (`.py`, `.sh`, `.js`), and verifies deterministic LF-normalized SHA-256 before saving locally.

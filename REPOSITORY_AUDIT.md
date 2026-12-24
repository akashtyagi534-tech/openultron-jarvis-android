# REPOSITORY_AUDIT — JARVIS ULTRA — PRO ORCHESTRATOR

Audit baseline: `main` at `544bed7` (v1.2.49 release APK published).
Scope: existing `openultron-jarvis-android` / `mobile` Capacitor app.
Method: read-only inspection of source, build config, docs and tests before any modification.

## 1. What the project is today

| Item | Finding |
|---|---|
| App shell | Capacitor 9 Android WebView (`mobile/android`, id `com.ultron.mobile`) |
| UI | React 19 + TypeScript + Vite 8 + Tailwind 4 + zustand + react-router |
| Voice/chat surface | `mobile/src/pages/UltronPage.tsx` (HUD) + `PhoneHud.tsx` |
| Settings surface | `mobile/src/pages/SettingsPage.tsx` (sections: Appearance, Connection, Inference, Models, API Keys, Tools, Memory, Model Defaults, Personality, Speech, Voice Lab, Data, Updates, Diagnostics, About) |
| Native layer | Java plugins under `mobile/android/app/src/main/java/com/ultron/mobile/` (Keystore secrets, Accessibility/MediaProjection/Notification services, calls/SMS, files, calendar, device control, voice service, orb overlay) |
| Upstream | `upstream/OpenUltron-main`, `upstream/OpenJarvis-main` preserved untouched |
| Tests | Vitest unit suite (`mobile/src/**/*.test.ts(x)`), 575+ tests green |
| CI | GitHub Actions Android APK build (+ signed release on `v*` tags) |

## 2. Existing modules relevant to the master prompt

| Master-prompt area | Existing code | State |
|---|---|---|
| Core engine / routing | `mobile/src/lib/orchestrator.ts`, `mobile/src/lib/brain.ts`, `mobile/src/lib/ai/router.ts` | Multi-provider pool (Gemini/Groq/DeepSeek/OpenRouter/NVIDIA/OpenAI/Anthropic/HuggingFace), key rotation, failover, health checks, SSE streaming |
| Telemetry / cost | `mobile/src/lib/ai/telemetry.ts`, `AiModelManagerCard.tsx`, `Dashboard/CostComparison.tsx` | Per-call latency/tokens/cost ring buffer, provider summaries, compare UI |
| Multi-agent orchestration | `mobile/src/lib/agents/{registry,pipeline,taskQueue,warRoom,specialistRoles,agentMemory,contextBuffer,autonomousRunner}.ts`, `lib/agent/executor.ts` | 9 core agents (incl. Dilruba `06llJPvI62CjqSWOX9Gp`), 6 specialist sub-roles, P0–P2 DAG queue, event bus handoffs, Sentinel approval gate |
| Voice engine | `mobile/src/lib/voice/*`, `lib/elevenlabs.ts`, `lib/tts/*`, `plugins/edge-tts.ts`, `VoiceLabPanel.tsx` | Android STT, Edge Neural TTS, offline Android TTS fallback, VelvetVoice clone/design, voice profiles, lip-sync bus |
| Memory | `mobile/src/lib/memory/*`, `lib/agents/agentMemory.ts`, `lib/agents/contextBuffer.ts`, `lib/knowledge/rag.ts`, `MemoryDb.java` | SQLite + permanent + per-agent + RAG + rolling context; export/delete UI in Settings/Memory |
| Web intelligence | `mobile/src/lib/web/intel.ts`, `lib/agent/research.ts`, `lib/agent/geminiResearch.ts` | Search connectors (Google CSE/Bing/DDG/custom), page extraction, YouTube captions, form preview, research reports |
| Vision/UI automation | `mobile/src/lib/agent/visualAgent.ts`, `lib/vision/docScanner.ts`, `UltronAccessibilityService.java`, `UltronScreenPlugin.java` | Accessibility tree actions, OCR, screen capture, visual loop, Sentinel sensitive-field guard |
| Video/content studio | `mobile/src/lib/social/{videoGenerator,contentPipeline,script,igHooks,igSkills}.ts`, `lib/agent/reelPipeline.ts`, `lib/learning/studio.ts`, `DailyContentPipelineCard.tsx`, `StudioPanel.tsx` | Script/storyboard/asset pipeline, video assembly helpers, daily content card |
| Social publishing | `mobile/src/lib/social/{youtube,instagram,instagramGraph,adapters,publish,pipeline,store}.ts` | YouTube Data API, IG Graph, FB, Telegram, WhatsApp deep-link helpers, Sentinel confirmation defaults |
| Local AI | `mobile/src/lib/offline/{files,math,time}.ts`, `lib/brain.ts`, `lib/platform.ts` | Offline utilities + honest unsupported-state for on-phone Gemma; no compatibility catalog |
| Security | `mobile/src/lib/security/center.ts`, `lib/secure-keys.ts`, `lib/portal/sentinel.ts`, `SecureKeysPlugin.java` | Keystore AES-256-GCM, biometric/PIN lock, Sentinel confirmation gate, audit logs |
| Scheduler | `mobile/src/lib/routines/scheduler.ts`, `lib/agents/contextBuffer.ts` | Daily/once routines via native AlarmManager + localStorage fallback |
| Device diagnostics | `mobile/src/lib/device/perfReport.ts`, `plugins/device-control.ts`, `DeviceTab.tsx` | Battery/RAM/storage/network/CPU telemetry, health score, findings |
| E-commerce listings | `mobile/src/lib/workflows/ecommerce.ts`, `lib/workflows/fulfillment.ts` | Titles/description/variants/QC/Flipkart sheet |

## 3. Gaps identified against the master prompt

| # | Missing / partial capability | Action |
|---|---|---|
| G1 | **Smart Data Saver & API cost control** (daily budget, usage today/week/month/per provider/model, context compression, answer cache, text-only mode, image resolution cap) | Implement `lib/ai/dataSaver.ts` + tests + UI |
| G2 | **Trend Scanner** (categorise, dedupe, relevance score, video ideas, saved reports, scan config) | Implement `lib/web/trends.ts` + tests + UI |
| G3 | **Federated Swarm Node Manager** (enroll/revoke, token auth, heartbeat/online status, capabilities, task assignment, reassignment, audit log) | Implement `lib/ecosystem/swarm.ts` + tests + UI |
| G4 | **Local AI Engine compatibility** (model catalog, RAM/storage fit, lightweight mode, local routing decision) | Implement `lib/local/engine.ts` + tests + UI |
| G5 | **Sentiment & stress analysis** (optional, confidence-scored, non-medical disclaimer, toggle) | Implement `lib/personal/sentiment.ts` + tests + UI |
| G6 | Root-level planning docs requested by the prompt | This file + `ARCHITECTURE.md` + `IMPLEMENTATION_ROADMAP.md` + updated `FEATURE_STATUS.md` |
| G7 | Native JUnit/Espresso tests | Documented as future (requires device/emulator) |
| G8 | On-device LLM inference (Gemma) | Documented as future (requires Tauri/Rust shell or native inference build); lightweight mode + honest unsupported state provided |

## 4. Constraints confirmed

- No API keys or secrets in source (Keystore-backed).
- No new Android manifest permissions added.
- Preserve Dilruba voice ID `06llJPvI62CjqSWOX9Gp` and all 9 core agents.
- Preserve Phase 1–7 features and existing build/test pipeline.
- New capabilities that require external credentials or OS permissions are clearly marked and degrade honestly.

## 5. Build / test commands

```bash
cd mobile
node ./node_modules/typescript/bin/tsc -b   # type-check
npx vitest run                               # unit tests
node ./node_modules/vite/bin/vite.js build   # production web bundle
npx cap sync android                         # copy bundle into Android project
```

*End of audit.*

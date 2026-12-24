# IMPLEMENTATION_ROADMAP — JARVIS ULTRA — PRO ORCHESTRATOR

Baseline: `main` @ `544bed7` (v1.2.49, existing Phase 1–7 work delivered).
Guiding rule: preserve working features; add missing modules in tested,
modular increments; never fake integrations; report limits honestly.

## Phase status

| Phase | Scope | Status |
|---|---|---|
| 0 | Repository audit + planning docs | **Done** (`REPOSITORY_AUDIT.md`, `ARCHITECTURE.md`, this file, `FEATURE_STATUS.md`) |
| 1 | Core Jarvis: dashboard, chat, multi-provider manager, API key manager, model selection, fallback routing, usage dashboard | **Done** (pre-existing `orchestrator`, `ai/router`, `telemetry`, `AiModelManagerCard`) — **extended** this pass with Smart Data Saver + usage budget guard |
| 2 | Voice system: STT, online TTS, offline fallback, voice profiles, animations, Hindi/English | **Done** (pre-existing `voice/*`, `elevenlabs`, `edge-tts`, `VoiceLabPanel`, lip-sync) |
| 3 | Agent orchestration: Main, Research, Hacker, Creator, Dilruba, Memory, Automation + delegation/priority/retry/approval | **Done** (pre-existing 9 agents, DAG queue, pipeline bus, Sentinel gate) |
| 4 | Research & automation: live research, citations, trend scanning, accessibility UI automation, OCR, product listings | **Mostly done** (pre-existing `web/intel`, `agent/research`, `visualAgent`, `docScanner`, `ecommerce`) — **added** Trend Scanner |
| 5 | Creator studio: scripts, storyboards, TTS voiceover, captions, assembly, export/preview | **Done** (pre-existing `social/videoGenerator`, `contentPipeline`, `reelPipeline`, `learning/studio`, `StudioPanel`) |
| 6 | Social media: YouTube, Instagram, Facebook, WhatsApp, Telegram, identity verification, approval modes | **Done** (pre-existing `social/*` with Sentinel confirmation defaults) |
| 7 | Local AI & swarm: local model compatibility, hybrid routing, device pairing, heartbeat, delegation, diagnostics | **Partially done** — **added** Local AI compatibility (`lib/local/engine.ts`) + Swarm Node Manager (`lib/ecosystem/swarm.ts`) + diagnostics existed; on-device inference itself remains future |
| 8 | Final hardening: security review, permission review, tests, build verification | **In progress** — new modules unit-tested; full device/emulator tests remain future |

## What this pass adds (Phase 1 + Phase 4 + Phase 7 completion)

1. `mobile/src/lib/ai/dataSaver.ts` + tests — Smart Data Saver & API cost control:
   - Settings (enable, text-only mode, Wi-Fi-only downloads, context compression,
     history turns, max image dimension, response length, daily budget USD).
   - `usageReport(rows)` → today / this week / this month / per-provider / per-model.
   - `requestGuard()` → blocks when over budget or over per-request token cap with a clear reason.
   - `compressConversation()` → keeps system + recent turns only.
   - TTL answer cache (`getCachedAnswer`/`setCachedAnswer`/`clearAnswerCache`).
2. `mobile/src/lib/web/trends.ts` + tests — Trend Scanner:
   - Category classification, tokenise, dedupe (normalized title + token overlap),
     relevance scoring against optional user interest profile, per-trend video ideas.
   - Scan config (enabled, frequencyHours, maxItems, categories) and saved reports.
3. `mobile/src/lib/ecosystem/swarm.ts` + tests — Federated Swarm Node Manager:
   - Enroll node (unique id + revocable token + capabilities), authenticate,
     heartbeat, online/offline status, revoke.
   - Task assignment to least-loaded capable online node, failed-task reassignment.
   - Bounded audit log.
4. `mobile/src/lib/local/engine.ts` + tests — Local AI compatibility:
   - Local model catalog (params, quant, size, RAM/storage minimums).
   - `assessLocalFit(device)` → tier + recommended models + lightweight mode.
   - `shouldRouteLocal(task, available, enabled)` decision helper.
5. `mobile/src/lib/personal/sentiment.ts` + tests — Sentiment & stress signal:
   - Heuristic text sentiment labels + confidence + signals + disclaimer.
   - Voice stress estimate from energy variance / rate / pause ratio with
     explicit non-medical disclaimer and optional toggle setting.
6. `mobile/src/components/JarvisUltraPanel.tsx` — Settings → "JARVIS ULTRA" section
   surfacing: Data Saver controls + usage report, Swarm nodes, Trend scanner,
   Local AI fit, Sentiment demo. All inputs are user-driven and local.

## Deliberately future / limited (honest status)

| Item | Reason | Closest legitimate alternative |
|---|---|---|
| On-device Gemma/LLM inference | Existing build does not ship Tauri/Rust shell; adding native inference is a large platform change | Compatibility assessment + lightweight mode + honest unsupported state; cloud fallback |
| Native JUnit/Espresso tests | No emulator/device in this environment | Vitest unit tests + CI Android build |
| Bluetooth SCO mic routing | Requires `BLUETOOTH_CONNECT` runtime permission | Documented, permissionless detection only |
| Exact provider cost figures | APIs don't always expose usage | Estimated cost clearly labelled as estimate |
| SQLCipher at-rest DB encryption | Not required for non-secret memories in app sandbox | Secrets already Keystore AES-256-GCM; `allowBackup=false` |

## Recommended next iterations

1. Wire Data Saver `requestGuard` into every cloud chat call path (currently callable + UI panel).
2. Persist Trend Scanner runs to WorkManager/foreground scheduler for periodic scans.
3. Add signed swarm task envelopes + TLS pairing flow using existing SecureKeys.
4. Add native JUnit tests for `PortalSafetyGuard`, `DeepLinkResolver`, wake-word matching.
5. Evaluate integrating a lightweight on-device inference runtime (e.g. MediaPipe LLM) behind feature flag.

## v3.0 Master Prompt pass (this iteration)

Added with unit tests and wired into **Settings → JARVIS ULTRA** (new `Repos` and `3-Tier` tabs, plus a swarm command router):

1. **Dynamic GitHub Repo Registry** (`lib/repos/githubRegistry.ts`) — zero-clone ingestion of README + top-level tree via GitHub API / raw URLs, Bearer token from `GITHUB_TOKEN` env or Keystore `github.token`, lightweight local `repo_registry`, read-only by default, writes blocked without explicit confirmation.
2. **Catalog parsers/store** (`lib/repos/catalogParsers.ts`, `catalogStore.ts`) — public-apis (JSON or markdown tables), awesome-chatgpt-prompts, free-for-dev; Auth: No + HTTPS: Yes prioritised.
3. **3-Tier resolution engine** (`lib/ai/threeTier.ts`) — Tier 1 local catalogs/registry, Tier 2 live configured search connectors, Tier 3 cloud synthesis; every attempt traced with sources; honest failure when all tiers fail.
4. **Swarm conditional broadcasting** (`lib/ecosystem/swarm.ts`) — targeted-by-default target resolution, explicit swarm activation detector (English + Hinglish), per-node task assignment, command dispatch.
5. **Publishing identity guard + WhatsApp drafts** (`lib/social/accountGuard.ts`) — blocks publishing on active-account mismatch/unverified identity with manual switch steps; never automates credentials.
6. **Proactive posting advisory** (`lib/social/scheduling.ts`) — local-history peak-hour calculation with labelled heuristic fallback.

### Still intentionally not implemented / limitations for v3.0

| Prompt item | Status | Honest reason / next step |
|---|---|---|
| Auto profile switching on social apps | **Not Implemented** | Security-sensitive & platform-restricted; guard blocks publish and instructs manual switch. |
| WhatsApp Status/Channel publishing | **Not Implemented** | Only `wa.me` chat-draft links exist; no silent sending / no status automation. |
| Live swarm TLS transport | **Not Implemented** | Registry/protocol is local; needs a real authenticated relay/server. |
| Fully unattended multi-platform Reel publish | **Partially Working** | Existing pipeline + approval-gated publishers; live publish requires user OAuth/tokens and explicit authorization. |
| Self-healing UI automation across app updates | **Partially Working** | Existing `visualAgent` / popup handling / repeatTap; broad autonomous re-layout healing not verified on device. |
| On-device local LLM fallback | **Not Implemented** | No inference runtime bundled; compatibility + cloud fallback only. |
| Platform analytics for engagement peaks | **Not Implemented** | Scheduling uses caller-supplied history only. |

## Acceptance checks per phase

- `node ./node_modules/typescript/bin/tsc -b` clean
- `npx vitest run` all green (including new module tests)
- `node ./node_modules/vite/bin/vite.js build` success
- `npx cap sync android` copies bundle
- Commit/push `main`; GitHub Actions APK build green; release APK published

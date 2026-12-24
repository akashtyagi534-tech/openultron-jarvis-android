# ARCHITECTURE — JARVIS ULTRA — PRO ORCHESTRATOR

This document describes the JARVIS ULTRA module layout on top of the existing
Capacitor Android app. The lower-level shell details (WebView, Tauri→Capacitor
shims, update trust model, PC link security) live in `docs/ARCHITECTURE.md`.

## 1. Layered view

```
┌─────────────────────────────────────────────────────────────────────────┐
│ UI (React HUD)                                                          │
│  UltronPage · PhoneHud · SettingsPage · JarvisUltraPanel · VoiceLabPanel │
├─────────────────────────────────────────────────────────────────────────┤
│ Orchestration                                                           │
│  agents/registry · pipeline · taskQueue · warRoom · specialistRoles      │
│  agent/executor · orchestrator.ts · JarvisUltraPanel                     │
├─────────────────────────────────────────────────────────────────────────┤
│ Engines (pure TS modules, unit-tested)                                  │
│  AI: ai/router · ai/telemetry · ai/dataSaver                            │
│  Voice: voice/commands · tts/* · plugins/edge-tts · elevenlabs          │
│  Memory: memory/brain · agents/agentMemory · knowledge/rag              │
│  Web: web/intel · web/trends · agent/research                           │
│  Automation: agent/visualAgent · vision/docScanner · automation/rules   │
│  Content: social/videoGenerator · social/pipeline · agent/reelPipeline   │
│  Social: social/{youtube,instagram,instagramGraph,adapters,publish}      │
│  Local AI: local/engine (compatibility) · offline/*                     │
│  Swarm: ecosystem/swarm                                                 │
│  Diagnostics: device/perfReport                                         │
│  Sentiment: personal/sentiment                                          │
├─────────────────────────────────────────────────────────────────────────┤
│ Platform bridges                                                        │
│  secure-keys · plugins/* (Capacitor) · security/center · portal/sentinel │
├─────────────────────────────────────────────────────────────────────────┤
│ Android native (Java)                                                   │
│  SecureKeysPlugin · UltronAutomation/Screen/Accessibility services      │
│  CallsSmsPlugin · SafFilesPlugin · CalendarPlugin · DeviceControlPlugin  │
│  JarvisVoiceService · FloatingOrbService · MainActivity                │
└─────────────────────────────────────────────────────────────────────────┘
```

## 2. Module contracts

Every engine module is a pure TypeScript module with explicit
`load*` / `save*` (localStorage, guarded) functions and pure calculation
helpers so it can be unit-tested in Node without Android.

| Module | Responsibility | Storage key(s) |
|---|---|---|
| `lib/ai/router.ts` | Provider pool, priority, routing, health, streaming | secrets via SecureKeys |
| `lib/ai/telemetry.ts` | Per-call latency/tokens/cost ring buffer | `jarvis.ai.telemetry.v1` |
| `lib/ai/dataSaver.ts` | Budgets, usage reports, context compression, answer cache | `jarvis.dataSaver.v1`, `jarvis.dataSaver.cache.v1` |
| `lib/web/trends.ts` | Trend categorisation/dedupe/scoring/ideas/reports | `jarvis.trends.config.v1`, `jarvis.trends.reports.v1` |
| `lib/ecosystem/swarm.ts` | Node enroll/revoke, heartbeat, auth, task assignment, audit | `jarvis.swarm.nodes.v1`, `jarvis.swarm.tasks.v1`, `jarvis.swarm.audit.v1` |
| `lib/local/engine.ts` | Local model catalog + device fit + lightweight mode | (stateless) |
| `lib/personal/sentiment.ts` | Text sentiment + voice stress signal (optional, confidence-scored) | `jarvis.sentiment.enabled.v1` |
| `lib/agents/*` | 9 agents, DAG queue, handoff pipeline, memory, war room | `jarvis.ultra.taskQueue.v1` etc. |
| `lib/repos/githubRegistry.ts` | Zero-bloat GitHub ingestion (README + top-level tree), token auth, registry search, raw fetch, confirmation-gated writes | `jarvis.repo_registry.v1` |
| `lib/repos/catalogParsers.ts` + `catalogStore.ts` | Parse/store public-apis, awesome-chatgpt-prompts, free-for-dev catalogs; API/prompt/service search | `jarvis.api_catalog.v1`, `jarvis.prompt_catalog.v1`, `jarvis.free_services.v1` |
| `lib/ai/threeTier.ts` | Sequential Tier 1 → Tier 2 → Tier 3 resolver with trace + sources | (stateless) |
| `lib/social/accountGuard.ts` | Publish identity verification, manual switch steps, WhatsApp phone normalization + wa.me drafts | (stateless) |
| `lib/social/scheduling.ts` | Peak posting-window advisory from supplied engagement history | (stateless) |

## 3. Security rules

1. Secrets are stored only through `SecureKeys` (Android Keystore AES-256-GCM).
2. All high-impact actions pass the `portal/sentinel.ts` confirmation gate.
3. Swarm nodes authenticate with per-node revocable tokens; only enrolled nodes
   may participate; heartbeat/offline detection is explicit.
4. Sentiment/stress results are heuristics presented with confidence and a
   disclaimer, never as medical or psychological diagnosis.
5. No new Android manifest permissions were introduced by this work.
6. Data Saver never claims exact costs where providers do not expose usage;
   costs are estimates stored with telemetry.

## 4. Data flow examples

- **Chat with budget guard:** UI → `requestGuard(loadDataSaver(), rows, est)`
  → allowed/blocked → `orchestrator.askWithMemory()` → `ai/router` → provider
  → `recordModelCall()` → `usageReport()` renders usage in JarvisUltraPanel.
- **Trend scan:** user/scheduler → `scanTrends(raw)` → category + dedupe +
  relevance + video ideas → `saveTrendReport()` → panel lists suggestions.
- **Swarm task:** `enrollNode()` → `heartbeatNode()` → `assignTask()` chooses
  least-loaded online node with capability → `reassignFailedTasks()` on failure.
- **Local AI:** `assessLocalFit(device)` → tier/models/lightweight mode →
  `shouldRouteLocal(task, available, enabled)` decides local vs cloud.

## 5. Documentation map

- `REPOSITORY_AUDIT.md` — what existed before this phase.
- `FEATURE_STATUS.md` — current status of every feature with caveats.
- `IMPLEMENTATION_ROADMAP.md` — phase-by-phase plan and remaining work.
- `docs/ARCHITECTURE.md` — underlying Capacitor/Tauri shim architecture.
- `docs/AUTOMATION.md` — accessibility/media projection/permissions detail.
- `docs/ANDROID_COMPATIBILITY.md` — capability matrix.

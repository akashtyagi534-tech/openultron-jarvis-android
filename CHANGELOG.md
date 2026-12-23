# Changelog — JARVIS ULTRA (`openultron-jarvis-android`)

## JARVIS ULTRA — Phase 1 (Core Foundation & AI Model Manager)
- **Backup Baseline:** Git tag `backup/pre-ultra-phase1` & branch `backup/v1.2.29-pre-ultra` (commit `b23cd3c`).
- **Unified Multi-Provider AI Router (`mobile/src/lib/ai/router.ts`):**
  - Added **OpenAI (ChatGPT)**, **Anthropic (Claude native `/v1/messages`)**, and **Hugging Face (`router.huggingface.co/v1`)** alongside existing Gemini, OpenRouter, NVIDIA NIM, Groq, and DeepSeek.
  - Added **Complexity Classifier** & **Auto Model Selection** (`auto` / `fast` / `powerful`), selecting fast models for simple turns and powerful models for coding/audit/research/architecture queries.
  - Added **Multi-Model Side-by-Side Comparison (`compareModels`)** with transparent latency, token, cost, and quality heuristic scoring.
  - Added **Claim Verification Pass (`verifyAnswerClaims` / `needsVerification`)** flagging uncertain numeric/date/version/pricing/legal claims when enabled.
- **Real-Time AI Model Telemetry (`mobile/src/lib/ai/telemetry.ts`):**
  - Tracks per-call latency (`ms`), provider, model, success/error counts, estimated tokens, and estimated USD cost (never stores API keys or prompts).
- **6 Callable Specialist Sub-Roles (`mobile/src/lib/agents/specialistRoles.ts`):**
  - Added `browser`, `file`, `web`, `upgrade`, `testing`, and `recovery` sub-roles routed via `agentPipeline`, while keeping **all 9 core agents** (`Jarvis`, `Ultron`, `Spidey`, `Thunder`, `Vision`, `Hacker`, `Biz`, `Sentinel`, `Dilruba` + pink holographic avatar + Voice ID `06llJPvI62CjqSWOX9Gp`) **100% unrestricted**.
- **Phase 1 UI Screens:**
  - `AiModelManagerCard.tsx`: Auto/Fast/Powerful routing toggle, Verify Claims toggle, Light/Dark appearance toggle, Free/Paid provider badges, Side-by-Side Compare runner, live Latency/Token/Cost summary table, and 6 Specialist Sub-Roles strip.
  - `MemoryManagerCard.tsx`: Unified search/filter/pin/delete across **Permanent Pinned Memory**, **Per-Agent Adaptive Memory** (all 9 agents), and **Project Status Logs** (alongside existing Core Memory editor).
  - Optional **Light Appearance** CSS overrides (default Dark Iron Man Blueprint HUD untouched).
- **Permissions Note:** Zero new Android permissions added in Phase 1. *(Approved plan for Phase 2: Option B sideload runtime permissions for Calls & SMS gated behind Sentinel confirmation.)*

## Baseline — v1.2.29 (`b23cd3c`, `versionCode: 128`)
- Hardcoded Dilruba ElevenLabs Voice ID `06llJPvI62CjqSWOX9Gp` + visible HTTP error reporting (`401/402/404/429`) + female Android TTS fallback.
- Strict half-duplex voice lock (`JarvisVoiceService` + `FloatingOrbService` `LISTENING`/`THINKING`/`SPEAKING` states + ~550ms echo cooldown, removed `STREAM_MUSIC` mute).
- WhatsApp Send Button 3-layer fallback + composer-cleared check + zero-LLM `"send button dabao"` / `"bhej do"` shortcut.
- Instagram Reel vertical swipe (`78% ↔ 22%`), double-tap like, and center-tap pause/play shortcuts.

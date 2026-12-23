# JARVIS ULTRA — API & External Services Setup Guide

All secrets are stored strictly inside **Android Keystore (AES-256-GCM)** via `SecureKeysPlugin.java`. Never hardcode keys in source code or commit them to Git.

> **Cost Notice:** Verify current pricing, quotas, and free-tier availability directly on each provider's console before enabling billing. Never extract private API keys from email or unrelated apps.

## 1. Cloud AI Providers (`Settings → AI Keys / Model Manager`)
| Provider | Tier Note | Endpoint (`HTTPS` enforced) | Where to Configure |
| :--- | :--- | :--- | :--- |
| **Google Gemini** | Free tier available (rate-limited) / Paid | `https://generativelanguage.googleapis.com/v1beta/openai` | Key Pool (`gemini`) |
| **OpenRouter** | Selected `:free` models / Paid | `https://openrouter.ai/api/v1` | Key Pool (`openrouter`) |
| **NVIDIA NIM** | Free trial credits / Paid | `https://integrate.api.nvidia.com/v1` | Key Pool (`nvidia`) |
| **Groq** | Free tier available / Paid | `https://api.groq.com/openai/v1` | Key Pool (`groq`) |
| **DeepSeek** | Paid | `https://api.deepseek.com/v1` | Key Pool (`deepseek`) |
| **OpenAI (ChatGPT)** | Paid | `https://api.openai.com/v1` | Key Pool (`openai`) |
| **Anthropic (Claude)** | Paid | `https://api.anthropic.com/v1` | Key Pool (`anthropic`) |
| **Hugging Face Router** | Free tier / Paid | `https://router.huggingface.co/v1` | Key Pool (`huggingface`) |

Use **AI Model Manager → Check Key Health** after saving keys to probe connectivity and latency (`GET /models`, 8 s timeout).

## 2. Local / Offline LLM (Privacy Mode)
- Run **Ollama** or **llama.cpp server** in Termux or on your trusted LAN (e.g., `http://127.0.0.1:11434`, model `qwen2.5:3b`).
- Switch **Brain Mode** to **Privacy (Local / Offline)** in Settings. No prompts leave your device/LAN.

## 3. ElevenLabs Multi-Voice TTS (`Agents → ElevenLabs Multi-Voice TTS`)
- Paste your **paid/quota-limited ElevenLabs API key** once (saved in Keystore).
- Voices auto-map from `GET /v1/voices` across all 9 agents (**Dilruba** uses `06llJPvI62CjqSWOX9Gp`).
- Falls back automatically to Android native TTS (distinct pitch/rate per agent) when offline or out of quota.

## 4. Instagram Reel Video Pipeline (`Life & Rules → Social Ops`)
- **Path 1 (Automatic API — Paid):** Save `MEDIA_GEN_VIDEO_KEY` + provider (`veo`, `kling`, `runway`, `muse`, `openai_compat`, `custom`) + REST proxy URL + optional model (e.g., `sora-2`, `muse-video`, `veo-2.0-generate-001`). Generated MP4s save to a linked SAF folder or `Directory.Data/Jarvis-Brain/Content/` and upload to Drive when linked.
- **Path 2 (No-API Fallback):** Leave key empty; scene prompts are copied & sent to the Gemini app (`Notebooks → J.A.R.V.I.S`). Link `Downloads` / `Movies` / `Content` once in **Device/Files** so **Scan Latest MP4** attaches downloaded clips automatically.
- **Instagram Graph API v21.0 (`Routines → Daily Content Pipeline`):** Requires an Instagram Business/Creator account ID and Meta Graph Access Token (`instagram_content_publish`). Sentinel confirmation stays **ON** (`autoPublishGraph: false`) by default.

## 5. Google Drive Sync (`/Jarvis-Brain/`)
- Configure a user-authorized OAuth access token with `drive.file` scope in Settings.
- Backs up SQLite memories, permanent memory, per-agent memory, War Room board/tasks, RAG chunks, and `/Jarvis-Brain/Content/` drafts + MP4s.

## 6. Optional Connectors
- **Telegram Bot / Facebook Page Graph v21.0:** Keystore tokens in **Life & Rules → Social Ops** (2-step Sentinel confirmation).
- **Home Assistant IoT:** Opt-in URL (`http://` allowed ONLY for loopback/private LAN/`*.local`; public hosts must use `https://`) + Long-Lived Access Token in **Ecosystem → Smart Home**.
- **GitHub Self-Upgrade Proposals:** Fine-grained personal access token (`contents:write` + `pull_requests:write`) in Settings; proposals open draft PRs only and never push directly to `main`.
- **Google CSE / Bing Web Search v7:** Optional Keystore keys for richer web research fallback.

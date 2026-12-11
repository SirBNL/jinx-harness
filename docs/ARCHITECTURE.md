# Jinx Harness — Architecture Guide (v2.3.0)

Jinx Harness is a self-hosted, zero-dependency-at-runtime 24/7 Telegram AI Agent Engine built on Node.js + SQLite (WAL) and compiled to a single portable CommonJS artifact (`dist/portable.cjs`).

---

## 1. High-Level System Architecture

```
                     ┌─────────────────────────────────────────┐
                     │        Telegram Bot API (10.3)          │
                     │  Long-Polling  /  Webhook  /  Widgets   │
                     └────────────────────┬────────────────────┘
                                          │
                                          ▼
                     ┌─────────────────────────────────────────┐
                     │       portable/runtime.mjs (HTTP)       │
                     │  /health · /admin · /admin/api/*        │
                     │  /oauth/mcp/* · /webhook · SQLite WAL   │
                     └────────────────────┬────────────────────┘
                                          │ per-chat serialization
                                          ▼
                     ┌─────────────────────────────────────────┐
                     │     src/bot/dispatcher.js (Ingress)     │
                     │  ┌───────────────────────────────────┐  │
                     │  │ src/core/access.js (Policy Gate)  │  │
                     │  │ Ban · Maintenance · Quota · Cap   │  │
                     │  └───────────────────────────────────┘  │
                     └──────────┬───────────────────┬──────────┘
                                │                   │
                 slash commands │                   │ natural messages
                                ▼                   ▼
                  ┌───────────────────────┐  ┌──────────────────────────┐
                  │  src/bot/commands.js  │  │     src/ai/agent.js      │
                  │  src/bot/admin.js     │  │  ┌────────────────────┐  │
                  │  src/core/            │  │  │ model-context.js   │  │
                  │   • command-registry  │  │  │ 5-tier ctx detect  │  │
                  │   • prefs · export    │  │  ├────────────────────┤  │
                  │   • doctor            │  │  │ compact.js         │  │
                  └───────────────────────┘  │  │ 3-stage compaction │  │
                                             │  ├────────────────────┤  │
                                             │  │ tokens.js          │  │
                                             │  │ hourly telemetry   │  │
                                             │  └────────────────────┘  │
                                             └────────────┬─────────────┘
                                                          │
                              ┌───────────────────────────┼──────────────────────────┐
                              ▼                           ▼                          ▼
                  ┌───────────────────────┐  ┌────────────────────────┐  ┌───────────────────────┐
                  │   src/ai/client.js    │  │   src/tools/* (60+)    │  │  src/security/*       │
                  │ Key Pool · Failover   │  │ Web · QuickJS · Files  │  │ Channel Ownership ACL │
                  │ Streaming · Vision    │  │ MCP Bridge · Subagents │  │ Secret Redaction      │
                  └───────────────────────┘  └────────────────────────┘  └───────────────────────┘
```

---

## 2. Layered Module Boundaries

| Layer | Directory | Responsibility |
|---|---|---|
| **Boot & Runtime** | `src/portable/`, `portable/` | Single-instance lock, WAL SQLite + D1 adapter, durable alarm engine, rolling backups, HTTP admin API (`/health`, `/admin/api/stats`, `/admin/api/tokens`, `/admin/api/db`). |
| **Core Architecture** | `src/core/` | `config.js` (typed env schema & boot validation), `errors.js` (error taxonomy, classification & secret redaction), `access.js` (unified ban/maintenance/quota/token-cap policy engine), `command-registry.js` (declarative command catalog), `prefs.js` (per-user reply style & language), `export.js` (Markdown/JSON/HTML export, `/undo`, `/pin`), `doctor.js` (live 6-point health diagnostics), `cortex-v9.js` (media collection & memory extraction). |
| **Bot Surface** | `src/bot/` | `dispatcher.js` (update routing), `commands.js` (user commands & callbacks), `admin.js` (Telegram admin control panel), `cron.js` (scheduled reminders, autonomous jobs & 90-day retention cleanup), `guest.js` (guest @-mention replies). |
| **AI Engine** | `src/ai/` | `agent.js` (multi-turn tool loop, streaming drafts, crash checkpoints, live compaction & telemetry), `client.js` (OpenAI-compatible transport, LRU key pool, failover, vision probing), `subagent.js` (parallel delegated workers), `prompts.js` (system prompt composer), `concierge.js` (guided setup chat). |
| **Context & Telemetry** | `src/lib/` | `model-context.js` (5-tier context window detector + multi-script BPE token estimator), `compact.js` (3-stage progressive compaction engine), `tokens.js` (local-timezone hourly analytics & Telegram Bot API 10.3 Rich HTML reports), `log.js` (secret-scrubbed structured logger). |
| **Security** | `src/security/` | `jinx-sec.js` (fail-closed channel ownership ACL, live Telegram authority re-check, interactive permission cards, guest memory isolation), `jinx-identity.js` (prompt identity firewall). |
| **Tools & Skills** | `src/tools/`, `src/skills/` | 60+ built-in tools (web search, crawling, QuickJS WASM sandbox, project workspace, scheduling, Telegram widgets, MCP dynamic bridge) + 29 engineered skill playbooks. |

---

## 3. Intelligence Pipelines

### 3.1 Five-Tier Model Context Auto-Detection (`src/lib/model-context.js`)
1. **Explicit Operator Override:** `JINX_CONTEXT_WINDOW` or `cfg.agent.context_window`.
2. **Runtime Overflow Learning:** Automatically parses exact token limits from provider 400/413 overflow error strings and caches them per `host|model`.
3. **Live Provider `/models` Probe:** Queries the active provider's `/models` metadata (OpenRouter, OpenAI, vLLM, Ollama, Gemini schemas), caching context & pricing for 6h in RAM and 24h in SQLite.
4. **Curated Model Catalog:** Built-in knowledge of 50+ model families (GPT-5/4.1/4o/o3, Claude 4/3.7/3.5, Gemini 3/2.5/2.0, DeepSeek R1/V3, Qwen 3/2.5, Grok 4/3, Llama 4/3.x, Mistral, Kimi, GLM-4, MiniMax) + suffix parsing (`-64k`, `-1m`).
5. **Safe Fallback:** `128,000` tokens for unknown tool-capable models (prevents false-positive premature compaction while letting tier 2 learn smaller limits instantly).

### 3.2 Three-Stage Smart Compaction (`src/lib/compact.js`)
- **Atomic Unit Grouping:** Never splits an `assistant(tool_calls)` message from its corresponding `tool` result messages.
- **Stage 0 (`< 72%` usable input):** Untouched verbatim transcript.
- **Stage 1 — Micro-Compaction (`72% – 82%`):** Zero extra LLM calls. Strips older reasoning traces, deduplicates identical earlier tool responses, and structurally shrinks oversized JSON/HTML payloads while preserving top-level keys.
- **Stage 2 — Semantic Rolling Checkpoint (`82% – 90%`):** Summarizes older conversation spans into a structured cumulative checkpoint (`[CONTEXT CHECKPOINT]`) while preserving recent turns verbatim, pinned notes (`kind='pin'`), URLs, IDs, and file paths. Includes an automatic deterministic extractive fallback if the summarizer call fails.
- **Stage 3 — Emergency Sliding Window (`≥ 90%` or overflow error):** Aggressively compacts to guarantee forward progress without crashing the run.

### 3.3 Secret Scrubbing & Fail-Closed Security (`src/core/errors.js`, `src/security/jinx-sec.js`)
- All event logs (`events` table), structured console logs, and admin alerts pass through `redactSecrets()` / `redactObject()` to strip Telegram bot tokens, `sk-*` / `gsk_*` / `AIza*` keys, Bearer headers, and query secrets.
- Channel actions enforce strict ownership verification against Telegram's live `getChatMember` API; bot admins cannot post to another user's channel unless `JINX_ADMIN_ALL_CHATS=1` is explicitly enabled.

---

## 4. Verification Pyramid

Run the full test pyramid anytime via:

```bash
npm run build && npm test
```

| Layer | Suite | Scope |
|---|---|---|
| 1 | `static` | Bundle syntax & v2.2/v2.3 wiring assertions |
| 2 | `test/unit-bridge.cjs` | MCP bridge & OAuth protocol (38 checks) |
| 3 | `test/unit-v21.cjs` | Portable runtime, gateway, setup & migrations (43 checks) |
| 4 | `test/unit-sec.cjs` | Channel ownership ACL & security regressions (44 checks) |
| 5 | `test/unit-tokens-compact.cjs` | Model detection, 3-stage compaction & hourly telemetry (17 checks) |
| 6 | `test/unit-v23-arch.cjs` | Config, error redaction, access policy, prefs, export, undo, pins & doctor |
| 7 | `test/e2e.cjs` | Full Telegram → Agent → MCP → OAuth → Answer loop (19 checks) |
| 8 | `test/e2e-sec.cjs` | End-to-end channel ownership security regression (13 checks) |

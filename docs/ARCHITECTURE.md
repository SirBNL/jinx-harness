# Jinx Harness — Architecture Guide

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
| **Bot Surface** | `src/bot/` | `dispatcher.js` (update routing), `commands.js` (user commands & callbacks), `admin.js` (Telegram admin control panel), `tasks.js` (reminder commands and controls), `scheduler.js` (task claims and delivery), `cron.js` (ticks and retention cleanup), `guest.js` (guest @-mention replies). |
| **AI Engine** | `src/ai/` | `agent.js` (multi-turn tool loop, streaming drafts, crash checkpoints, live compaction & telemetry), `client.js` (OpenAI-compatible transport, LRU key pool, failover, vision probing), `subagent.js` (parallel delegated workers), `prompts.js` (system prompt composer), `concierge.js` (guided setup chat). |
| **Context & Telemetry** | `src/lib/` | `model-context.js` (5-tier context window detector + multi-script BPE token estimator), `compact.js` (3-stage progressive compaction engine), `tokens.js` (local-timezone hourly analytics & Telegram Bot API 10.3 Rich HTML reports), `log.js` (secret-scrubbed structured logger). |
| **Security** | `src/security/` | `jinx-sec.js` (fail-closed channel ownership ACL, live Telegram authority re-check, interactive permission cards, guest memory isolation), [private handoffs and correlated media replies](TELEGRAM-MEDIA.md). |
| **Tools & Skills** | `src/tools/`, `src/skills/` | 60+ built-in tools (web search, crawling, QuickJS WASM sandbox, project workspace, scheduling, Telegram widgets, MCP dynamic bridge) + 32 engineered skill playbooks. |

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

### 3.4 Scheduled delivery

Both `/remind` and the scheduling tools use `src/lib/tasks.js` and `src/lib/schedule.js`. Recurring wall times are resolved with the bot’s IANA time zone at each run. Intervals count from completion with a one-minute minimum. Missed intervals do not generate catch-up bursts.

- A Telegram message ID can create one direct reminder per chat while its task record exists. Postpone and cancel buttons check the chat, current due time and creator or bot admin.
- Each tick claims at most three due tasks using a conditional SQLite update. A 180-second lease renews every minute. Interrupted work becomes eligible when the lease expires. The engine considers expiry separately from the original due time.
- The worker’s claim ID protects checkpoints, retries and completion. A continuation releases the claim and can run again after 15 seconds. Each occurrence gets at most five attempts including continuations. Transient errors back off from 30 seconds, respecting longer Telegram retry delays. Maintenance and token-budget deferrals do not consume attempts.
- Cross-chat reminders check current permissions before delivery. A job that cannot deliver its final response is marked failed to avoid replaying completed tools.
- The portable runtime expects one process per database. Delivery to an external API and a local SQLite commit cannot be atomic. A crash or lost response after a successful send can still cause a duplicate. Cancellation cannot recall a request already in flight.
- Digests are grouped by user and chat, with up to 25 items per flush. A successful page is marked sent before the next page starts. Manual flushes bypass the daily schedule and stay in the current chat.

---

## 4. Verification Pyramid

Use Node.js 24 and run `npm ci` before the full suite.

```bash
npm run build && npm test
```

| Layer | Suite | Scope |
|---|---|---|
| 1 | `static` | Bundle syntax and runtime wiring assertions |
| 2 | `test/unit-bridge.cjs` | MCP bridge & OAuth protocol (38 checks) |
| 3 | `test/unit-v21.cjs` | Portable runtime, gateway, setup & migrations (43 checks) |
| 4 | `test/unit-sec.cjs` | Channel ownership ACL & security regressions (44 checks) |
| 5 | `test/unit-tokens-compact.cjs` | Model detection, 3-stage compaction & hourly telemetry (17 checks) |
| 6 | `test/unit-v23-arch.cjs` | Config, error redaction, access policy, prefs, export, undo, pins & doctor |
| 7 | `test/unit-v24-autonomous.cjs` | Watchers, missions, webhooks and HTTP routes |
| 8 | `test/unit-v25-skills-coding.cjs` | Skills, installer and workspace |
| 9 | `test/unit-agent-guard.cjs` | Agent loop, draft and tool-call handling |
| 10 | `test/unit-knowledge.cjs` | Document ingestion and search |
| 11 | `test/unit-shared.mjs` | Queue recovery and shared-host storage |
| 12 | `test/unit-scheduler.mjs` | Time zones, concurrent ticks, cancellation, recovery, delivery, chat isolation and UI controls |
| 13 | `test/e2e.cjs` | Compiled Telegram, agent, MCP, OAuth, reminder and heartbeat job flows |
| 14 | `test/e2e-sec.cjs` | End-to-end channel ownership regression |

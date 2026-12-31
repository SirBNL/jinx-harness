# Changelog

## v2.7.0 — Work, Coder and long-running projects

- Add persistent `/run` projects in private Coder chats. A single background worker coordinates role-specific agents, batches QuickJS tests and saves guarded progress, reports and token reservations in SQLite. Migration 0011 tracks file revisions. See [shared-hosting guidance](docs/PROJECT-RUNS-FA.md).
- Add private Work and Coder spaces with persistent chats, localized inline navigation, per-chat effort, scoped history and import of existing private projects.
- Add read-only planning, one-tap implementation, bounded source import, pre-edit snapshots, diff and confirmed restore, QuickJS checks and a bounded repair loop. See the [Persian user guide](docs/STUDIO-FA.md).
- Require a one-time file key for the setup wizard and a unique `WEBHOOK_SECRET` for configured installations. Install the whole tree including `portable/config.cjs`. See [upgrade instructions](docs/SETUP.md#upgrade).
- Preserve webhooks through the CGI gateway. Confirm Telegram updates after queue acceptance and persist the sql.js snapshot before acknowledgement. Route widget queries and let cancellation reach a running turn.
- Scope watcher and mission controls to their owner and chat. Create webhook watchers in private chat. Respect access changes, pending digest pages, independent token budgets and concurrent settings updates.
- Open one MCP session after OAuth login, share concurrent renewals, preserve refresh tokens when the issuer omits a replacement and require panel authorization for the MCP status route.
- Rotate available provider keys, honor cooldowns and handle JSON responses to streaming requests. Report incomplete streams and failed provider checks.
- Prevent competing boots from opening the same installation. Keep the last working backup and bundle if replacement fails. Record interrupted autonomous events as failed without automatically repeating tool calls.
- Add offline coverage for setup, CGI, webhook registration, restart, delivery, scheduling and provider failures. `npm test` also verifies that the committed bundle matches its source.

## v2.6.1 — Guest delivery and media requests

- Remove hidden model attribution instructions and rewrites of user messages, tool data and provider responses. Return localized feedback for provider content filters without retrying, rotating keys, forwarding the request to another provider or alerting the admin with the raw response.
- Separate guest queues and tool access from private chats. Keep guest replies on `answerGuestQuery`, enforce guest memory expiry and deduplicate facts.
- Add requester-bound, expiring private confirmations and a Start link for unreachable DMs. Protect approvals and media results against duplicate delivery.
- Route Persian and English [media requests](docs/TELEGRAM-MEDIA.md) to a configured Telegram bot after confirmation. Migration `0009_telegram_delivery.sql` adds two SQLite tables. Back up the installation and restart with the updated portable bundle.

## v2.6.0 — Telegram scheduling and background delivery

- Schedule one-off, daily and weekly reminders directly with `/remind` in Persian or English. `/tasks` displays local time and offers paginated controls to postpone or cancel a task.
- Resolve daily and weekly schedules by local calendar time. Repeated daylight-saving minutes run once. Missing minutes are skipped.
- Give each scheduled run a renewable SQLite claim and guard checkpoints, retries and completion against cancellation or replacement. Honor Telegram retry delays and defer AI jobs at the configured token cap.
- Recheck channel access before scheduled delivery. Show heartbeat setup credentials only in the administrator’s private chat.
- Deduplicate concurrent webhook events and mission wake-ups. Scope digest deliveries to a user and chat, split long messages and track delivery per page.
- Correct the quick-start instructions and add scheduler coverage for both SQLite implementations and the compiled runtime.

Stop the old process and cron and back up the full installation before upgrading. Migration `0008_task_claims.sql` keeps existing tasks and requeues legacy running jobs with their saved history. See [delivery guarantees](docs/ARCHITECTURE.md#34-scheduled-delivery).

## v2.5.1 — Shared hosting improvements

Private greetings in Persian and English now use a shorter prompt and skip tool schemas. In a local mock API test with a fresh chat and «سلام», the request body dropped from 99,502 bytes in full mode to 4,470 bytes in smart mode. Use `JINX_TOOL_ROUTING=full` to restore the previous behavior.

- Reuse SQLite statements and token estimates. Compile QuickJS on first use.
- Recover queued chats on restart and retry failed Telegram ingestion.
- Leave unstarted watchers due and reuse HTTP validators for URL and RSS checks.
- Fix sql.js startup and persist snapshots with atomic replacement.

**Install** the attached `jinx-harness-v2.5.1-shared.zip` for prebuilt files and the sql.js fallback. Node.js 24 is recommended. Back up the entire installation before upgrading, including `portable/.env` and `portable/data/`. Stop the previous process before switching versions.

Local results depend on workload and hardware. Model latency and live cPanel performance were not measured.

## v2.5.0 — "Principal Skill Library, Official GitHub Skill Installer & IDE-Grade Coding Engine" (2026-12-11)

### Added & Re-Engineered
- **32 Principal-Engineered Skills (`src/skills/library/`)**: Completely rewrote all 29 bundled playbooks and added 3 specialized engineering skills (`refactoring-architecture`, `database-sql-design`, `frontend-engineering`) with concrete execution protocols, tool choreography, quality gates, bilingual EN/FA synonym-aware triggers, and hard anti-patterns.
- **Official GitHub Skill Installer (`src/skills/github.js`, `migrations/0007_skills_and_coding_v25.sql`)**: Install any skill directly from GitHub (`https://github.com/owner/repo`, `/tree/<branch>/<dir>`, `/blob/<branch>/.../SKILL.md`, `raw.githubusercontent.com`, or `owner/repo[@branch][/subpath]`) via `install_skill_from_github` or `/skills install`. Automatically discovers `SKILL.md` (including multi-skill repos), downloads companion `references/`/`templates/`/`examples/` (accessed on demand via `read_skill_resource`), runs a static security audit (`auditSkillSafety` blocking prompt-override, secret-exfiltration, and pipe-to-shell patterns), and tracks commit SHA + SHA-256 provenance for one-command updates (`update_github_skill`, `/skills update <id>`).
- **IDE-Grade Coding Workspace (`src/tools/workspace.js`)**:
  - `check_syntax`: Static analyzer catching JS/JSON syntax errors, broken relative `require()` paths, DFS circular dependency cycles, orphan modules, and leftover TODOs/stubs/secrets before execution.
  - `project_symbols`: Fast codebase indexer mapping exports, classes, functions, arrow exports, and exact line numbers across the project in one call.
  - `read_files` upgraded with line-numbered output and `start_line` / `end_line` slice ranges.
  - Built-in VCS checkpoints: `project_snapshot`, unified line-by-line `project_diff`, and atomic `project_rollback`.
  - Upgraded QuickJS sandbox & test runner: pure-JS `node:path` and `node:url` shims, `describe`/`it`/`beforeEach`/`afterEach` suites, structural `deepEqual` (key-order-independent Objects/Arrays/Dates/RegExps/Maps/Sets), and `assert.match`/`includes`/`closeTo`.

## v2.4.0 — "True 24/7 Proactive Autonomous Agent" (2026-12-10)

### Added
- **Zero-Token Deterministic Watchers (`src/lib/autonomous.js`, `migrations/0006_autonomous_247.sql`)**: Monitor URLs (normalized HTML diff), RSS/Atom feeds (GUID tracking), JSON APIs (zero-eval safe condition parser like `bitcoin.usd < 60000` or `tag_name changed`), and HTTP uptime probes — spending **0 LLM tokens** when nothing changed and waking the agent only on real deltas. All fetches go through `safeFetch` with SSRF/private-IP blocking.
- **Authenticated Inbound Webhooks (`POST /hooks/:id`)**: Generate per-watcher webhook endpoints secured with constant-time `X-Hub-Signature-256` (GitHub/Stripe HMAC-SHA256) or `X-Webhook-Token` / Bearer auth, 128 KB payload cap, burst rate limiting, and optional JSON condition filtering.
- **Long-Horizon Autonomous Missions (`/mission`, `mission_create`, `mission_update_state`)**: Multi-day scheduled missions with persistent SQLite working memory (`state_json`) across wake-ups, daily run caps, auto-expiry, and `[[SILENT]]` / `[[NOOP]]` noise suppression (zero phantom typing indicators or empty notifications).
- **Signal Hygiene — Deduplication, Quiet Hours & Daily Digest (`/quiet`, `/digest`)**: Content-hash event deduplication, timezone-aware Quiet Hours (including midnight wrap like `23:00-07:30`) that defer non-urgent updates into a single morning Daily Briefing while letting `urgent` alerts (such as server outages) break through immediately.
- **Shared-Hosting Survival & Production Guardrails (`/internal/heartbeat`, `/heartbeat`)**: Dedicated token-authenticated HTTP heartbeat endpoint (`GET/POST /internal/heartbeat`) with in-flight mutex, cooldown protection, bounded tick budget, atomic SQLite watcher claiming, exponential-backoff Circuit Breaker (auto-pauses after 5 consecutive errors), and a separate **24h background token budget cap** (`daily_bg_token_cap` / `JINX_BG_DAILY_TOKEN_CAP`) with zero-token fallback alerts.
- **Native LLM Autonomy Tools (`src/tools/autonomous.js`)**: `watch_create`, `watch_list`, `watch_toggle`, `watch_delete`, `mission_create`, `mission_list`, `mission_update_state`, `mission_stop`, `set_quiet_hours`, and `digest_flush` — manage 24/7 autonomy in plain Persian or English.

## v2.3.0 — "Production Architecture & Power-User Suite" (2026-12-10)

### Architecture
- **Centralized Configuration (`src/core/config.js`)**: Single source of truth for env parsing, portable defaults, boot validation (`validateBootConfig`), and secret-safe config diagnostics (`safeConfigSummary`).
- **Error Taxonomy & Automatic Secret Redaction (`src/core/errors.js`, `src/lib/log.js`)**: Typed domain errors (`ConfigError`, `AuthError`, `QuotaError`, `ValidationError`), smart provider error classification, and automatic scrubbing of Telegram tokens, API keys (`sk-*`, `gsk_*`, `AIza*`), Bearer headers, and query secrets across all SQLite event logs, console output, and admin alerts.
- **Unified Access & Quota Policy Engine (`src/core/access.js`)**: Eliminates duplicated ban/maintenance/admin-only/quota checks across message, button, and widget handlers, and adds optional **per-user 24h token budgets** (`quota.tokens_per_day` / `JINX_DAILY_TOKEN_CAP`).
- **Declarative Command Registry (`src/core/command-registry.js`)**: Single command catalog driving Telegram `setMyCommands` and bilingual `/help` reference tables.
- **Automated Telemetry Retention & Web Admin API**: 90-day automatic pruning of `token_usage` and `context_compactions` in `cron.js`, plus `/admin/api/tokens` and `tokens24h` inside `/admin/api/stats`.
- **Architecture Documentation (`docs/ARCHITECTURE.md`)**: Complete system dataflow, module boundaries, security model, and verification pyramid.

### Added (Zero-Hassle Features)
- **`/mode` (`/style`, `/lang`)**: Per-user response style presets (`Balanced`, `Concise`, `Detailed`, `Code-First`, `Tutor`) and language preference (`Auto` / `Persian` / `English`), stored in `users.prefs` and injected directly into the agent prompt.
- **`/export [md|html|json]`**: One-tap downloadable chat history export via Telegram document delivery (escaped standalone HTML, formatted Markdown, or structured JSON).
- **`/undo` (`/back`)**: Clean 1-turn rewind that removes only the last user+assistant exchange from short-term history without wiping the chat.
- **`/pin` & `/pins`**: Bookmark any replied message or note into durable high-importance memory (`kind='pin'`) that survives automatic context compaction, with inline unpin buttons.
- **`/doctor` (`/health`)**: Admin-only live 6-point self-diagnostics report (SQLite, active provider & latency, key pool/failover, 24h token telemetry & compaction savings, security posture, runtime/errors) rendered in Telegram Rich HTML.

## v2.2.0 — "Precision Hourly Token Telemetry & Smart Context Compaction" (2026-12-10)

- **Hourly Per-User Token Analytics (`/tokens`, `/tokens all`, `/tokens <uid>`)**: Tracks exact prompt, completion, cached, reasoning, total tokens, context fill %, and estimated USD cost per local hour with 24h sparklines, time-of-day distribution, and Telegram Bot API 10.3 Rich HTML reports.
- **5-Tier Model Context Auto-Detection (`src/lib/model-context.js`)**: Override → runtime overflow learning → live `/models` probe → 50+ model catalog → safe 128K fallback, with multi-script Persian/CJK/image BPE estimation.
- **3-Stage Progressive Context Compaction (`src/lib/compact.js`, `/compact`)**: Atomic tool-call grouping, Stage 1 zero-LLM micro-compaction, Stage 2 semantic rolling checkpoints with deterministic extractive fallback, and Stage 3 emergency overflow recovery.

---

## v2.1.0 — "Connect it yourself" (2026-11-20)

The headline: **the agent can now connect MCP servers itself — with a human permission gate — and login-required (OAuth) servers just work.** Tell it *"connect to https://mcp.example.com/mcp"*; it shows you a 🔐 approval card (Allow / Deny / allow-for-this-run), then figures out what the server needs: nothing, an API key, or a full OAuth login.

### Added

- **Agent self-connect (`mcp_connect`)** — ADMIN-only tool that:
  - fires the engine's real approval card before any request leaves the host (block-until-decided, 8-min window, every decision logged)
  - preflights the server and auto-detects the auth shape: no-auth / API-key / OAuth
  - persists approved servers to `portable/data/mcp-dynamic.json` (survives restarts, removable with `mcp_disconnect`)
  - `JINX_MCP_ALLOW_CONNECT=0` disables the whole path for paranoid hosts
- **MCP OAuth module (`mcp-oauth.cjs`)** — full MCP authorization (spec 2025-06-18) for login-required servers (Higgsfield, Runway, HeyGen style):
  - 401 → protected-resource metadata → authorization-server metadata
  - OAuth 2.0 Dynamic Client Registration (RFC 7591), public client, no secrets on disk beyond the tokens themselves
  - Authorization-code flow with **PKCE (S256)**; the callback is served by the agent itself at `/oauth/mcp/callback` (works through `index.cgi` / `jadmin.cgi` on shared hosting — set `JINX_PUBLIC_URL`)
  - manual fallback: the user copies the final browser URL into the chat and the agent finishes the exchange (`mcp_oauth_complete`)
  - tokens stored chmod-600, auto-refreshed on expiry, refreshed-and-retried on 401
- **API-key servers as first-class citizens**: `mcp_connect(url, {apiKey})` tries `Authorization: Bearer`, falls back to `X-Api-Key`
- **`/oauth/mcp/status`** endpoint — JSON view of pending flows and stored tokens (no secrets) for quick debugging
- Meta tools for the model: `mcp_connect`, `mcp_disconnect`, `mcp_oauth_complete` next to `mcp_servers` / `mcp_refresh`

### Fixed

- **The tool-history 400 loop** (the "bot stopped answering" bug): `repairToolHistory()` is now injected into the engine's request builder — a malformed tool exchange (orphan `tool` message, dangling `tool_calls` without results, duplicate results, empty tool content) can never reach a strict OpenAI-compatible provider again. The checkpoint size-trimmer is also tool-safe now (its 20-message window can no longer start on an orphaned `tool` message after a resume), and a 400 that is specifically a tool-ordering error is no longer pointlessly retried on the fallback provider.

### Engine bundle

- `dist/portable.cjs` carries seven byte-precise patches on top of the v2.0.0 bundle (all verified by `node --check` + the test suite): tool-history repair, tool-safe checkpoint trim, failover carve-out, `requestApproval` export (the permission gate), the `/oauth/mcp/*` route, the MCP hook v2 (passes the gate to the bridge), and the version bump to `9.3.1-oss`.

### Tests

- 43 new unit checks (`test/unit-v21.cjs`): permission gate (non-admin / denied / approved), API-key paths, the complete OAuth flow against a mock authorization server (DCR → PKCE → code exchange → refresh → callback handler → manual paste), disconnect + persistence + redaction
- E2E grew from 11 to 19 checks: the real engine now walks the whole journey — connect request → approval card → button click → OAuth login link relayed → browser redirect → **the daemon's own `/oauth/mcp/callback` route** → token stored → login-gated tool called end-to-end
- Mocks upgraded: the mock MCP server can also act as a full OAuth authorization server; the mock Telegram mirrors real Bot API behavior for widget methods (404 → plain-message fallback); the mock LLM is context-aware
- Full suite: **static + 38 + 43 + 19 = 100 checks**, all offline

## v2.0.0 — "The whole tool internet" (2026-11-19)

The headline: **a built-in MCP client.** Connect any Model Context Protocol server over Streamable HTTP and every tool it exposes becomes a first-class agent tool — no code, no rebuild, no npm install. *"Give any model hands"* now means *all the hands*.

### Added

- **MCP client bridge** (`mcp-bridge.cjs`, wired into the engine bundle):
  - Streamable HTTP transport (JSON-RPC 2.0, protocol `2025-06-18`) with JSON **and** SSE response handling
  - Automatic `Mcp-Session-Id` management with transparent re-initialization on session expiry
  - Tools list pagination (`nextCursor`), name sanitization (`mcp_<server>_<tool>`) with collision handling, JSON-Schema cleanup for maximum provider compatibility
  - **Registry cache** (`portable/data/mcp-registry.json`): restarts register tools instantly with zero network; stale caches re-scan in the background
  - Per-server auth (`Authorization`) and custom headers via `portable/mcp.json` (advanced) or `JINX_MCP_SERVERS` + `JINX_MCP_AUTH_<NAME>` (simple)
  - Meta tools for the model: `mcp_servers` (status) and `mcp_refresh` (re-scan after config edits)
  - Safety rails: 48 KB result cap, 300-tool cap, per-request timeouts, dead-server isolation, secrets never logged
- **Offline test suite** (`test/`, `npm test`):
  - 38 unit checks — transports (JSON/SSE), auth reject/accept, pagination, session-expiry recovery, cache round-trip, redaction, config parsing
  - 11 E2E checks — boots the real engine against mock Telegram API + mock OpenAI-compatible provider + mock MCP server, and asserts the full loop: message → model → `mcp_calc_add(19,23)` → answer "42" delivered
  - Static layer — syntax of all 12 JS files + bundle-wiring verification
- `SECURITY.md` — full threat model including the MCP trust boundary
- `docs/MCP.md` — Persian MCP guide (setup, auth, mcp.json, env knobs, troubleshooting)
- `portable/mcp.json.example` — advanced config sample
- `check.js` now verifies: MCP bridge present, bundle MCP-wired, and per-server `initialize` + `tools/list` connectivity with tool counts

### Changed

- `package.json` → 2.0.0, description mentions MCP, `test` script, new keywords (`mcp`, `model-context-protocol`, `mcp-client`)
- `app.js` boot banner reports the MCP bridge and points to `docs/MCP.md`
- README: MCP badge + section, honest comparison table (vs OpenClaw / Hermes / E2B), "Tested like it matters" section, updated layout & security notes
- `.env.example` — full MCP configuration block

### Engine bundle

- `dist/portable.cjs` carries a 486-byte, byte-precise hook after tool initialization that loads `mcp-bridge.cjs`. Failure to load is non-fatal by design: the agent keeps every built-in capability. All other bytes identical to v1.0.0's engine (9.3.0-oss).

### Compatibility

- Drop-in upgrade from v1.0.0: replace `app.js`, `check.js`, `dist/portable.cjs` and add `mcp-bridge.cjs`; `portable/` (data + config) untouched. No MCP configured? Zero behavior change.

## v1.0.0 — first public release (2026-11-18)

- One-zip deploy to shared hosting (cPanel/CGI), Passenger, or VPS
- 24/7 Telegram agent: 60+ tools, 20 research engines, QuickJS/WASM sandbox, virtual browser, per-chat memory, scheduling, sub-agents, skills
- Any OpenAI-compatible provider, one-time web wizard, web admin panel
- Zero build step, zero npm install, zero telemetry

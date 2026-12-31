<div align="center">

<a href="https://github.com/SirBNL/jinx-harness">
  <img src="assets/hero-banner.svg" alt="Jinx Harness — Self-hosted Telegram AI agent runtime" width="100%" />
</a>

<br />

[![Release](https://img.shields.io/badge/release-v2.7.0-f59e0b?style=flat-square)](https://github.com/SirBNL/jinx-harness/releases/tag/v2.7.0)
[![Node](https://img.shields.io/badge/node-20%2B-10b981?style=flat-square)](package.json)
[![License](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)](LICENSE)

<p align="center">
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#247-proactive-autonomy">24/7 Autonomy</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#telemetry--context-management">Telemetry</a> &nbsp;·&nbsp;
  <a href="#security-model">Security</a> &nbsp;·&nbsp;
  <a href="#commands">Commands</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="README-FA.md">فارسی</a>
</p>

</div>

**Jinx Harness** is a self-hosted 24/7 autonomous Telegram AI agent runtime compiled into a single portable Node.js bundle (`dist/portable.cjs`). It pairs any OpenAI-compatible, Anthropic, Gemini, OpenRouter, or local model with **32 engineered skill playbooks**, an **official GitHub skill installer**, an **IDE-grade coding workspace** inside QuickJS WebAssembly, **zero-token watchers & webhooks**, **remote MCP servers with OAuth 2.0**, **adaptive context compaction**, and **per-user hourly token telemetry** — built to run smoothly on $3 cPanel shared hosting without Docker, Redis, Postgres, or `npm install`.

## Long-running projects on shared hosting

In a private Coder chat, send `/run Build a CommonJS library with tests`. Confirm a cumulative token ceiling and check the rolling daily limit. The orchestrator delegates bounded tasks to builder, test and analysis agents. A separate read-only reviewer inspects files or the actual diff. Each step persists in SQLite. Use `/run` to pause, steer, resume, inspect milestones or cancel. `/stop` pauses the current project.

One background model call runs at a time across the project queue. The maximum project budget of 80 million tokens spans many requests. The default 150,000 rolling daily allowance is shared across background work. Usage can be estimated. Configure provider spending limits separately. Set `JINX_PROJECT_TOKEN_CAP`, `JINX_PROJECT_SLICE_MS` and optionally `JINX_BG_DAILY_TOKEN_CAP` in `portable/.env`. Hosts that suspend Node need a permitted periodic wake-up such as the admin `/heartbeat` cron. Back up before migration 0011. [راهنمای فارسی اجرای پروژه](docs/PROJECT-RUNS-FA.md)

## Work and Coder in private chats

Open `/work` for documents, research and follow-up. Start a persistent project with `/coder shop`, import a UTF-8 file or ZIP with `/import`, then use `/plan` to review it with writes and execution disabled. **Implement this plan** starts a build against the reviewed files. Use `/build` to enable editing without starting a turn. Inspect files, run `/test`, review `/diff`, restore a snapshot or download `/zip` from the inline controls.

Switch environments with `/spaces` and conversations with `/chats`. Each conversation has separate history and `/effort low|medium|high|max`. New chats created with `/new` keep earlier chats intact and share the current project's files. Effort adjusts the main loop, context, reasoning on compatible models and up to three repair attempts.

The sandbox runs CommonJS JavaScript with QuickJS and a subset of Node APIs. Other languages can be edited and exported. Host shell, network and package installation are unavailable inside the sandbox. Import up to 500 UTF-8 source files (4 MB total, 8 MiB upload). Remove secrets before uploading. Keep external backups as only the latest 20 snapshots per project are retained.

Back up your database before upgrading. Migration 0010 retains previous private history in the first Work chat. Opening Coder discovers existing private projects. [راهنمای فارسی](docs/STUDIO-FA.md)

## Telegram media requests and private delivery

Enable **Bot-to-Bot Communication** for **both** bots in [BotFather](https://t.me/BotFather). Enable Guest Mode on Jinx for mentions. `@JinxAgent` defaults to `@forjinxfbot`. Other installations opt in with `JINX_MEDIA_BOT=forjinxfbot` in `portable/.env`. Set `JINX_MEDIA_BOT=off` to disable. Restart after changes.

| Send privately or after a guest mention | Expected direct reply from the helper |
|---|---|
| `/reel https://www.instagram.com/reel/SHORTCODE/` | Video |
| `/identify https://www.instagram.com/reel/SHORTCODE/` | Artist and title |
| `/track Placebo - Try Better Next Time` | Audio |
| `/lyrics Placebo - Try Better Next Time` | Text |

Jinx also recognizes requests like “send me the song Placebo - Try Better Next Time” and “what song is this?” with a Reel link. It shows the exact outgoing query in private. Confirm within ten minutes. If Telegram blocks the initial DM, open the guest reply's **Continue in private** link and press **Start**. Only the original requester can resume and approve.

The helper must accept bot messages and **reply to the request**. Telegram's Bot API cannot click another bot's track or Lyrics buttons. For a menu, Jinx offers a copy button and a link to finish there. See the [helper protocol, setup and smoke test](docs/TELEGRAM-MEDIA.md) before relying on automatic delivery.

## Reminders without model calls

Jinx Harness accepts Persian and English schedules directly in Telegram. Send one of these commands in the chat where you want the reminder.

| Command | Delivery |
|---|---|
| `/remind 20m Take a break` | Once, twenty minutes from now |
| `/remind 18:30 Call home` | Once, at the next local 18:30 |
| `/remind daily 09:00 Review plans` | Every morning |
| `/remind weekly mon 10:00 Team meeting` | Every Monday |
| `/remind هر سه‌شنبه ۱۵:۰۰ جلسه` | Every Tuesday at 15:00 |

Use `s`, `m`, `h`, or `d` for relative times of at least five seconds. The bot uses `TIMEZONE` (default `Asia/Tehran`). A missing daylight-saving minute is skipped. A repeated minute fires on the first occurrence only. If your host sleeps, delivery waits for the next wake-up.

Open `/tasks` to see upcoming reminders and AI jobs in the bot’s local time. The creator or bot admin can postpone a pending occurrence by 10 minutes or one hour, or confirm cancellation of the whole series. An operation already sent to Telegram or another service may still complete. Use `/digest now` for queued updates belonging to you in the current chat. Create inbound webhook watchers in private chat so their secrets stay private. Interactive and background token limits are checked separately before new runs. A run already in progress can exceed its limit.

**Upgrading from v2.5.1** requires the new portable bundle. Stop the old process and cron, then back up the installation including `portable/.env` and `portable/data/`. Startup applies migration `0008` automatically. Restore the matching backup if you roll back.

## Shared hosting in v2.5.1

A fresh private chat that starts with **«سلام»** now sends a **4,470-byte** model request. The full request was **99,502 bytes**. Smart routing recognizes common Persian and English greetings. Attachments, ambiguous requests and resumed tasks keep the full toolset.

![A private greeting sends 95.5% fewer bytes in smart mode](assets/shared-performance.svg)

| Local operation | v2.5.0 | v2.5.1 | Speedup |
|---|---:|---:|---:|
| Check 100 duplicates at the end of a 500-message queue | 156.25 ms | 1.28 ms | **122×** |
| Read one SQLite key 10,000 times | 106.58 ms | 33.30 ms | **3.2×** |
| Estimate the same transcript and 91 tool schemas 500 times | 366.49 ms | 1.47 ms | **249×** |

Median of five warm runs on Node.js 24 with in-memory SQLite and 1 KiB message bodies. The request size comparison used mock APIs on Node.js 20 and 24. These measurements cover local operations only. Live model response times depend on the provider and network.

[Download the previous v2.5.1 ZIP](https://github.com/SirBNL/jinx-harness/releases/tag/v2.5.1) · [Upgrade notes](CHANGELOG.md) · Set `JINX_TOOL_ROUTING=full` to disable smart routing.

---

## Features

- **32 Engineered Skills & Official GitHub Skill Installer** — Ships with 32 domain playbooks (covering multi-file architecture, refactoring, SQL/database design, frontend engineering, debugging, testing, code review, security, research, writing, Persian orthography, and Telegram Bot API 10.3/10.4 widgets) with synonym-aware EN/FA discovery. Pass any GitHub skill URL (`github.com/owner/repo`, `/tree/...`, `/blob/.../SKILL.md`, or `owner/repo`) via chat or `/skills install` to automatically fetch `SKILL.md` + companion `references/`, run a static security audit, and keep skills updated from upstream.
- **IDE-Grade Coding Engine (QuickJS WASM)** — Full persistent multi-file workspace featuring line-numbered range reads (`read_files`), codebase symbol indexing (`project_symbols`), static syntax/import/circular-dependency/secret analysis (`check_syntax`), built-in VCS checkpoints (`project_snapshot`, unified `project_diff`, atomic `project_rollback`), and a sandboxed test runner (`describe`/`it`/`beforeEach`, structural `deepEqual`, `node:path` & `node:url` shims).
- **24/7 Proactive Autonomous Engine** — Runs deterministic, zero-token sensors (`url`, `rss`, `json`, `uptime`) and authenticated inbound webhooks (`POST /hooks/:id`) in the background, waking the LLM only when a real signal changes. Supports multi-day stateful missions, quiet hours, daily digest briefings, circuit breakers, and a separate background token budget.
- **Zero-Build Portable Runtime** — Ships as a single self-contained CJS bundle backed by embedded SQLite in WAL mode with 90-day log retention. Survives shared-hosting process recycling via an authenticated `/internal/heartbeat` endpoint driven by a single cPanel Cron Job.
- **Adaptive Context Detection & 3-Stage Compaction** — Resolves model context limits across five fallback tiers (provider `/v1/models`, OpenRouter catalog, built-in model registry, pattern heuristics, and overflow-error learning) and compacts long histories progressively while keeping `/pin` notes and tool-call pairs intact.
- **Hourly Per-User Token Telemetry** — Records input, output, cached (discounted), and reasoning tokens per user per hour in SQLite. Renders 24-hour sparklines and cost estimates in Telegram (`/tokens`) and exposes an authenticated JSON feed (`/admin/api/tokens`), with optional rolling 24-hour user caps.
- **MCP Client + OAuth 2.0 (PKCE & DCR)** — Connects dynamically to external Model Context Protocol servers (`mcp_connect`) with RFC 7636 PKCE, RFC 7591 dynamic client registration, automatic token refresh, and a Telegram inline-button approval gate.
- **Fail-Closed Security** — Verifies live channel ownership before posting, audits external GitHub skills against prompt injection and secret exfiltration, enforces SSRF-safe egress and constant-time HMAC webhook auth, and scrubs secrets automatically from logs and SQLite events.

---

## 24/7 Proactive Autonomy

Most self-hosted Telegram bots stay idle until messaged — or waste thousands of tokens polling an LLM every few minutes. Jinx Harness splits autonomous operation into a **deterministic zero-token perception layer** and an **on-demand reasoning layer**:

| Component | Behavior | Token Cost |
| :--- | :--- | :---: |
| **Zero-Token Watchers** (`/watch`) | Polls URLs (normalized text diff), RSS/Atom feeds (GUID tracking), JSON APIs (zero-eval JSONPath edge-triggered conditions), and Uptime probes | **0 tokens** while unchanged |
| **Inbound Webhooks** (`POST /hooks/:id`) | Receives push events from GitHub, Stripe, UptimeRobot, or custom scripts with HMAC-SHA256 or Bearer auth and optional condition filtering | **0 tokens** when filtered |
| **Long-Horizon Missions** (`/mission`) | Persistent goals with `state_json` working memory across wake-ups, daily run limits, and `[[SILENT]]` noise suppression when nothing warrants interrupting the user | Bounded by mission cap |
| **Signal Hygiene** (`/quiet`, `/digest`) | Content-hash deduplication, timezone-aware Quiet Hours (handling midnight wrap like `23:00-07:30`), urgent outage bypass, and scheduled Daily Digest briefings | Batch-friendly |
| **Survival & Cost Guardrails** | Atomic SQLite claims, 14s bounded ticks, Circuit Breaker (exponential backoff + auto-pause after 5 errors), and a dedicated 24h background token cap (`JINX_BG_DAILY_TOKEN_CAP`) with zero-token direct fallback alerts | Hard-capped |

---

## Architecture

The runtime separates core infrastructure (`src/core/*`) from agent reasoning and autonomous perception (`src/lib/*`), protocol bridges (`mcp-bridge.cjs`, `mcp-oauth.cjs`), and authorization guards (`src/security/*`). Every incoming update, webhook, or heartbeat tick passes through boot-validated configuration, unified access and budget checks, and secret-redacting error boundaries.

<div align="center">
  <img src="assets/architecture-flow.svg" alt="Jinx Harness system architecture and request pipeline" width="100%" />
</div>

<details>
<summary><strong>Module layout &amp; design notes</strong></summary>

```text
src/
├── core/
│   ├── config.js            # Typed environment schema, defaults & boot validation
│   ├── errors.js            # Structured error taxonomy + automatic secret scrubbing
│   ├── access.js            # Allowlist, RBAC, maintenance gate & 24h token caps
│   └── command-registry.js  # Declarative slash-command router & /help generator
├── lib/
│   ├── autonomous.js        # 24/7 watchers, webhooks, missions, quiet hours, circuit breaker
│   ├── model-context.js     # 5-tier model context window resolver
│   ├── compact.js           # 3-stage progressive compactor + extractive fallback
│   ├── tokens.js            # Hourly per-user SQLite telemetry, sparklines & cost
│   ├── serialize.js         # Per-chat sequencing, guest isolation and interrupts
│   └── log.js               # Secret-safe structured logger
├── skills/
│   ├── github.js            # Official GitHub skill resolver, companion fetcher & updater
│   ├── types.js             # YAML frontmatter parser & static skill security auditor
│   └── library/             # 32 engineered domain playbooks (EN/FA synonym-indexed)
├── bot/                     # Commands, update dispatcher and scheduled task delivery
├── security/
│   └── jinx-sec.js          # Fail-closed channel ownership ACL & sensitive tool guards
└── tools/                   # 80+ native tools, IDE coding workspace, QuickJS WASM sandbox
```

Full systems design and threat model: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

</details>

---

## Telemetry & Context Management

Token usage is aggregated hourly per user in SQLite WAL, distinguishing prompt-cache hits, reasoning tokens, and background autonomous runs from interactive turns. Admins can inspect fleet-wide consumption via `/tokens all`, drill into individual users via `/tokens <uid>`, or cap rolling 24-hour usage with `JINX_DAILY_TOKEN_CAP` and `JINX_BG_DAILY_TOKEN_CAP`.

<div align="center">
  <img src="assets/token-telemetry.svg" alt="Hourly per-user token telemetry and Telegram card preview" width="100%" />
</div>

As a session approaches the active model's context limit, Jinx Harness transitions cleanly across progressive compaction stages — pruning stale tool payloads first (`72%`), summarizing into a structured checkpoint with extractive fallback (`82%`), and applying a safe sliding window only under critical pressure (`90%`). Pinned notes (`/pin`) are preserved across every cycle.

<div align="center">
  <img src="assets/compaction-pipeline.svg" alt="3-stage progressive compaction and 5-tier context detection" width="100%" />
</div>

---

## Security Model

- **Fail-Closed Channel Ownership (`src/security/jinx-sec.js`):** Outbound channel actions re-verify that the requester is the authenticated owner; bot-admin privileges alone cannot bypass ownership boundaries or post to another user's channel.
- **Hardened Autonomous Surface (`src/lib/autonomous.js`, `portable/runtime.mjs`):** Watchers enforce SSRF private-IP blocking and zero-eval JSONPath evaluation (blocking `__proto__`/`constructor` traversal); inbound webhooks verify `X-Hub-Signature-256` HMAC-SHA256 or Bearer tokens with a strict 128 KB payload limit; `/internal/heartbeat` uses a dedicated derived token so cPanel cron logs never expose `WEBHOOK_SECRET`.
- **Automatic Secret Scrubbing (`src/core/errors.js`, `src/lib/log.js`):** Telegram bot tokens, `sk-*` keys, Bearer JWTs, and sensitive query parameters are redacted before writing to logs, SQLite, or error notifications.
- **Human-in-the-Loop OAuth Approval:** Dynamic MCP connections pause for explicit inline-button approval in Telegram before exchanging credentials or registering remote tools.
- **WASM Code Isolation:** Model-generated JavaScript runs inside an embedded QuickJS WebAssembly VM with memory and execution limits instead of host `eval`.

---

## Commands

| Command | Scope | Description |
| :--- | :---: | :--- |
| `/skills [install <github-url> \| update <id> \| info <id> \| remove <id>]` | User / Admin | Browse 32 engineered skills, inspect metadata/references, or install &amp; update official GitHub skills |
| `/remind <schedule> <text>` | User | Create a one-time, daily or weekly reminder in this chat |
| `/tasks` | User | View, postpone and cancel scheduled tasks |
| `/watch [list \| url \| rss \| json \| uptime \| webhook]` | User | Create, pause, resume, or remove 24/7 zero-token watchers and inbound webhooks |
| `/mission [list \| add \| stop]` | User | Manage persistent multi-day autonomous goals with stateful working memory |
| `/quiet [HH:MM-HH:MM \| off \| cap <N>]` | User | Configure timezone-aware Quiet Hours and 24h background token budget cap |
| `/digest [now \| time HH:MM]` | User | Flush queued non-urgent updates immediately or schedule your daily briefing |
| `/heartbeat` | Admin | Inspect live 24/7 daemon health and copy the 1-line cPanel Cron Job command |
| `/tokens [all \| <uid>]` | User / Admin | 24h hourly sparkline, peak hour, cache/reasoning breakdown, cost estimate &amp; context meter |
| `/compact [status \| now]` | User | Inspect live context pressure or trigger progressive compaction on demand |
| `/mode` and `/style` | User | Configure tool approvals and reply style |
| `/pin <note>` / `/pins` | User | Pin persistent notes that survive context compaction |
| `/undo` | User | Rewind the last conversation turn cleanly in SQLite |
| `/export [md \| html \| json]` | User | Export the current chat transcript as a Telegram document |
| `/model [name]` | User | Switch active model mid-session and re-detect its context window |
| `/doctor` | Admin | Run a live 6-point health check (SQLite WAL, LLM, context cache, disk, MCP, ACL) |

---

## Quick Start

**Upgrading to this revision** — Stop the process and cron, then back up the whole installation, including `portable/.env`, `portable/data/` and `portable/mcp.json` if present. Install the full tree, including `portable/config.cjs`. Restore your configuration and data before starting one instance. Replace missing or example `WEBHOOK_SECRET` values even in polling mode. See [the example](portable/.env.example) for a generation command. A changed secret also changes the default heartbeat token. Refresh your cron command with `/heartbeat` in a private admin chat.

The release link below points to the latest published build. For unreleased changes use a ZIP built from this revision or the source instructions.

### Shared Hosting (cPanel — No SSH)

1. Download the [shared-hosting ZIP](https://github.com/SirBNL/jinx-harness/releases/latest) and extract it in your cPanel app directory.
2. Create a **Node.js App** with `app.js` as the startup file. Node.js 24 includes SQLite. The shared-hosting ZIP includes sql.js for Node.js 20.
3. Open the app over HTTPS. In this revision, copy the one-time key from `portable/data/setup-key.txt` in File Manager into the setup wizard. It changes when setup restarts. Complete the Telegram and model fields. A fully configured installation skips the wizard.
4. *(For true 24/7 autonomy)* Send `/heartbeat` in a private admin chat and paste the generated 1-line `curl` command into **cPanel → Cron Jobs** (every 1 or 2 minutes) so Passenger wakes and ticks reliably even after idle sleep.

### VPS / Local

Node.js 24 includes SQLite. On Node.js 20, run `npm ci --omit=dev` after cloning to install sql.js. Environment variables override the file. You can supply comma-separated `JINX_API_KEYS` in place of `JINX_API_KEY`. Run `node app.js --check` to check your configured services before starting.

```bash
git clone https://github.com/SirBNL/jinx-harness.git
cd jinx-harness
cp portable/.env.example portable/.env
# Set BOT_TOKEN, ADMIN_ID, WEBHOOK_SECRET, JINX_API_KEY, JINX_BASE_URL and JINX_MODEL
node app.js
```

<details>
<summary><strong>Environment variables, building &amp; running tests</strong></summary>

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `BOT_TOKEN` | *(setup wizard)* | Bot token from `@BotFather` |
| `JINX_API_KEY` / `JINX_BASE_URL` / `JINX_MODEL` | *(setup wizard)* | OpenAI-compatible, Anthropic, Gemini, or Ollama endpoint |
| `ADMIN_ID` | *(setup wizard)* | Numeric Telegram administrator ID. Set access mode separately in the admin panel |
| `WEBHOOK_SECRET` | *(wizard-generated)* | Use a long random value for manual setups |
| `TIMEZONE` | `Asia/Tehran` | IANA time zone for schedules |
| `JINX_DAILY_TOKEN_CAP` | `0` *(unlimited)* | Rolling 24-hour per-user interactive token budget |
| `JINX_BG_DAILY_TOKEN_CAP` | `150000` | Separate rolling 24-hour background autonomy token cap |
| `JINX_HEARTBEAT_TOKEN` | *(auto-derived)* | Optional custom token for `/internal/heartbeat` cron pings |
| `JINX_CONTEXT_WINDOW` | *(auto-detected)* | Optional manual context window override |

```bash
# Rebuild dist/portable.cjs after modifying src/
npm ci
npm run build

# Full suite on Node.js 22.13+ or 24, including bundle verification and local API mocks
npm test
```

</details>

---

<p align="center">
  <a href="docs/ARCHITECTURE.md">Architecture</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a> &nbsp;·&nbsp;
  <a href="LICENSE">MIT License</a> &nbsp;·&nbsp;
  <a href="README-FA.md">نسخه فارسی</a>
</p>

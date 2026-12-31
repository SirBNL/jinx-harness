<h1 align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/readme/jinx.svg#still">
    <img src="assets/readme/jinx.svg" width="100%" alt="Jinx Harness">
  </picture>
</h1>

<p align="center">
  <a href="README-FA.md" lang="fa"><strong>فارسی</strong></a> &nbsp;·&nbsp;
  <a href="#quick-start">Install</a> &nbsp;·&nbsp;
  <a href="https://raw.githubusercontent.com/SirBNL/jinx-harness/builds/v2.7.0/jinx-harness-v2.7.0-shared.zip"><strong>cPanel ZIP</strong></a> &nbsp;·&nbsp;
  <a href="https://github.com/SirBNL/jinx-harness/releases/tag/v2.7.0">v2.7.0</a>
</p>

**Jinx Harness is a self-hosted AI assistant for Telegram.** Run it on a laptop, a VPS or shared hosting with Node.js. You choose the model and keep your files, schedules and project state in SQLite on your host.

If you run an online store, you can compare two supplier price lists, fix a discount rule and monitor checkout from your phone. When you return to the project, the code and its history are still there.

| Private chat | What opens |
| --- | --- |
| `/work` | A workspace for documents, web research, reports and follow-ups. Project editing and code execution are disabled. |
| `/coder` | A project with its own files, tests and snapshots. The coding agent has no access to your Work archive, reminders or messaging tools. |

Add a name to open or create a workspace, for example `/coder checkout`. Switch workspaces with `/spaces` and conversations with `/chats`. In Coder, `/new Review` opens a chat with separate history and access to the same files.

## Work with documents

Send `/work shop` and attach two price lists as Telegram documents. Then ask a question that’s easy to check.

> Compare April and May by product ID. List price increases over 10%, show the old and new prices, and flag missing IDs. Send the result as a CSV.

Jinx extracts text from PDFs, Word documents, spreadsheets and slide decks. Use `/kb` to list archived documents or `/kb search shipping` to find passages with source references. Archive search runs locally. For a scanned PDF, provide a copy with selectable text.

You can also ask Jinx to check public sources, compare the results with your files and return a report. For independent questions, the assistant can delegate research to parallel subagents and combine their findings.

### Follow up when something changes

Use reminders for known dates, watchers for changes and missions for questions that need repeated research.

| What you need | What to send |
| --- | --- |
| Review prices every Monday | `/remind weekly mon 09:00 Review prices` |
| Know when the store goes down or recovers | `/watch add uptime https://example.com` |
| Follow a topic over several days | `/mission add Track supplier announcements and report changes to delivery terms` |

<p align="center">
  <a href="assets/readme/uptime.svg">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="assets/readme/uptime.svg#still">
      <img src="assets/readme/uptime.svg" width="100%" alt="An example of seven uptime checks. The site goes down at 09:09 and recovers at 09:15.">
    </picture>
  </a>
</p>

In this example, **seven checks produce two events**. The second 503 adds nothing new. Status checks and plain reminders need no model calls. A triggered event can use the model to prepare a notification.

Watchers also support page changes, RSS, JSON conditions and authenticated webhooks. Postpone a reminder with `/tasks`, set quiet hours with `/quiet` and collect non-urgent updates with `/digest`.

## Code from Telegram

Open `/coder checkout`. Start with an empty project or send `/import` and attach a ZIP. Remove credentials and customer data first. Your model provider can receive source code.

1. **Inspect** — Send `/plan` to turn off writes and execution. Then describe the change.

   > Find the discount calculation. A 100% discount is valid, but 110% should fail. Keep the public API and propose tests for both cases.

2. **Edit** — Review the proposal and tap **Implement this plan**. Jinx takes a snapshot before editing. The agent can locate symbols, read selected lines and patch files.
3. **Check** — Tap **Turn diff** to inspect the patch and **Test** to run checks. Use **History** to restore a snapshot or **ZIP** to download the project.

The sandbox runs CommonJS `*.test.js` files in QuickJS. It has no host shell, network or package installer. You can edit other languages and run them in your own environment. [Import limits and test support](docs/PROJECTS.md#limits)

### Keep working after you close Telegram

In build mode (`/build`), send a goal with `/run`. Describe the result you expect and approve a token budget before work starts.

> /run Update discounts in the cart and checkout. Keep existing API signatures, cover invalid rates and rounding, then report changed files and test results.

<p align="center">
  <a href="assets/readme/run.svg">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="assets/readme/run.svg#still">
      <img src="assets/readme/run.svg" width="100%" alt="A manager delegates a task. Checks and a separate review lead to a report or another edit. Work resumes from SQLite after a restart.">
    </picture>
  </a>
</p>

The manager assigns each task to an analyst, builder or test writer. Automated checks run before a separate read-only reviewer inspects the files or diff. The reviewer can request a correction. Approved tasks get a report.

These roles share your configured model. The project queue makes **one model request at a time** to keep resource use manageable on shared hosting. Each completed step is saved. When Node.js starts again, the worker can pick up from the last saved step.

Open `/run` for progress, reports and usage. Send `/stop` to pause, add guidance, then tap **Resume**. [Project guide](docs/PROJECTS.md#background-runs)

## Effort and cost

`/effort` controls how much work Jinx can do **in one reply**. Higher levels allow more steps, more conversation history and more attempts to repair failing code. Work starts at `medium` and Coder at `high`.

<p align="center">
  <a href="assets/readme/effort.svg">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="assets/readme/effort.svg#still">
      <img src="assets/readme/effort.svg" width="100%" alt="Steps per reply at low, medium, high and max. Work allows 5, 12, 22 and 36. Coder allows 8, 16, 28 and 48 before the server limit.">
    </picture>
  </a>
</p>

The dashed line is the default server limit of **36 steps**. The striped portion of Coder’s `max` setting is available if the administrator raises that limit.

For `/run`, the proposed starting budget is **100,000 tokens**. Background work shares a rolling allowance of **150,000 tokens per user per 24 hours** by default. The 80 million token ceiling counts input and output across an entire run. The model’s context window still limits each request.

Use `/tokens` to inspect usage. Estimates can differ from billing, so set a spending limit with your provider too.

## Tools and access

| Feature | How it works |
| --- | --- |
| Long conversations | Pin decisions with `/pin`, summarize older context with `/compact` and export the conversation with `/export md`. |
| Skills | Browse 32 built-in guides with `/skills`, from code review to Persian writing. Administrators can install additional skills from trusted GitHub repositories. |
| External tools | Connect [MCP servers](docs/MCP.md) with API keys or OAuth. The owner approves connections initiated through chat. |
| Telegram delivery | Channel actions check the requester’s permissions. [Media requests](docs/TELEGRAM-MEDIA.md) can go to a compatible helper bot after private confirmation. |
| Administration | Choose providers in the web panel, set tool approvals with `/mode` and check bot health as an administrator with `/doctor`. |

## Quick Start

Have your [BotFather token](https://t.me/BotFather), numeric Telegram ID, API key, base URL and model name ready. Choose an OpenAI-compatible endpoint that supports tool calling. For an existing installation, [back up before upgrading](docs/SETUP.md#upgrade).

**Access is open by default.** For a personal bot, send `/admin` in Telegram after setup. Under **Access and quotas** select **Admin only** to prevent others from using your API budget.

### Shared hosting with cPanel

1. Extract the [prebuilt ZIP](https://raw.githubusercontent.com/SirBNL/jinx-harness/builds/v2.7.0/jinx-harness-v2.7.0-shared.zip) into a private application directory. No build or npm install is required.
2. In **Setup Node.js App**, select **Node.js 24**, set the startup file to `app.js` and start the app.
3. Open the app over HTTPS. In File Manager, copy the one-time key from `portable/data/setup-key.txt` into the setup form. Enter your Telegram and model details.

If your host suspends idle processes, [configure cron](docs/SETUP.md#scheduled-work) using `/heartbeat` in a private admin chat. Scheduled work needs the process to wake up.

### Local · Node.js 24

```sh
git clone https://github.com/SirBNL/jinx-harness.git
cd jinx-harness
node app.js
```

Open the setup URL printed in your terminal. The key is in `portable/data/setup-key.txt`. Long polling works without a public domain. Send `/work` to your bot to check the connection.

---

[Configuration](docs/SETUP.md#configuration) · [Development](docs/SETUP.md#development) · [Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

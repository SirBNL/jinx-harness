<h1 align="center">
  <img src="assets/logo.svg" width="64" height="64" alt=""><br>
  Jinx Harness
</h1>

<p align="center">A self-hosted AI assistant for Telegram. Read documents, set reminders, and write code.</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/SirBNL/jinx-harness/builds/v2.7.0/jinx-harness-v2.7.0-shared.zip"><strong>Download ZIP</strong></a> &nbsp;·&nbsp;
  <a href="https://github.com/SirBNL/jinx-harness/releases/tag/v2.7.0">Release notes</a> &nbsp;·&nbsp;
  <a href="README-FA.md" lang="fa">فارسی</a>
</p>

## Try it in a private chat

| Mode | Example |
| --- | --- |
| `/work` | Attach your meeting notes. “What did we agree to deliver by Friday, and who owns each task?” |
| `/coder` | “Write a JavaScript discount function and tests for 0%, 100%, and invalid rates.” |

Tap **Test** to run CommonJS tests in QuickJS, **Turn diff** to review edits, or **ZIP** to download the code.

Use `/spaces` to switch projects and `/chats` to switch conversations. Chats in a project share files and keep separate histories. Set the step limit for each chat with `/effort`.

## Quick Start

Get a bot token from [@BotFather](https://t.me/BotFather). Have your numeric Telegram ID, API key, base URL, and model name ready. Choose an OpenAI-compatible model that supports tool calling.

### Shared hosting with cPanel

1. Extract the [prebuilt ZIP](https://raw.githubusercontent.com/SirBNL/jinx-harness/builds/v2.7.0/jinx-harness-v2.7.0-shared.zip) into a private application directory.
2. In **Setup Node.js App**, select **Node.js 24**, set `app.js` as the startup file, and start the app.
3. Open the HTTPS URL and enter the one-time key from `portable/data/setup-key.txt` in the form.

If your host suspends idle apps, [configure cron](docs/SETUP.md#scheduled-work) for reminders and background tasks.

### Local · Node.js 24

```sh
git clone https://github.com/SirBNL/jinx-harness.git
cd jinx-harness
node app.js
```

Open the URL printed in your terminal. The setup key is in `portable/data/setup-key.txt`.

## Existing projects

Remove secrets from your source ZIP before uploading it with `/import` in Coder. Your model provider can see the files Jinx reads.

- **Review before editing.** Send `/plan`, describe the change, then tap **Implement this plan** when ready.
- **Run in the background.** Send `/run` with a goal and approve a token budget. Jinx saves progress between steps and can resume after a restart.

[Project guide](docs/PROJECTS.md) · [Upgrade](docs/SETUP.md#upgrade) · [Configuration](docs/SETUP.md#configuration) · [Development](docs/SETUP.md#development) · [Security](SECURITY.md) · [MIT license](LICENSE)

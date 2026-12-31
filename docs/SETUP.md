# Running Jinx Harness

[Quick Start](../README.md#quick-start) · [راهنمای فارسی](SHARED-FA.md)

## Upgrade

1. Stop the bot and pause its cron jobs. Back up the entire installation.
2. Extract the new release into a separate directory. Keep `app.js`, `portable/config.cjs`, `dist/` and the migrations from the same release.
3. Copy over `portable/.env`, the entire `portable/data/` directory and `portable/mcp.json` if present. Keep `portable/` inaccessible from the web.
4. Check `WEBHOOK_SECRET`. Even in polling mode the admin panel needs a unique secret. If it’s missing or still an example, generate a new one with the command in [the configuration example](../portable/.env.example).
5. Start **one** instance. Jinx migrates the database on startup. Check `/health`, send `/work` in a private chat, then re-enable cron. If you changed the secret, refresh the default [heartbeat command](#scheduled-work).

To roll back, stop Jinx and restore the old application and its matching data backup together.

## Scheduled work

Jinx uses long polling by default. On an always-on host the scheduler runs inside the bot. If your host suspends idle apps, use a cron job to wake it.

1. Set `PORTABLE_PUBLIC_URL` in `portable/.env` to the public HTTPS URL of your app, including any subpath. Restart Jinx.
2. As the admin, send `/heartbeat` in a private chat. Check the domain and path. Keep the returned command private because it includes a token.
3. In **cPanel → Cron Jobs**, choose once per minute if allowed. Paste only the `curl` command into **Command**. The five leading stars are for a raw crontab.
4. Send `/heartbeat` again after a minute to check the last ping. Try `/remind 2m Check the scheduler`.

For webhook delivery, set `PORTABLE_MODE=webhook` and `PORTABLE_WEBHOOK_URL` to the full HTTPS endpoint ending in `/webhook`. A webhook delivers messages. Scheduled work still needs an active process.

## Configuration

The setup form writes `portable/.env`. Hosting environment variables override the file. Restart after edits. For manual setup, copy [`portable/.env.example`](../portable/.env.example) to `portable/.env` on a fresh install, replace the example values and run `node app.js --check` to test connectivity.

Node.js 24 includes SQLite. If you use Node.js 20, the release ZIP includes `sql.js`. For a source checkout on Node.js 20, install it with `npm ci --omit=dev`.

## Development

Use Node.js 24. The app runs the committed bundle. Rebuild it after changing `src/`.

```sh
npm ci
npm run build
npm test
```

[Architecture](ARCHITECTURE.md) · [Telegram media](TELEGRAM-MEDIA.md) · [MCP (فارسی)](MCP.md) · [Changelog](../CHANGELOG.md)

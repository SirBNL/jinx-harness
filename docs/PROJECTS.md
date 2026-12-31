# Coding in Telegram

[Work و Coder به فارسی](STUDIO-FA.md) · [اجرای پروژه در پس‌زمینه](PROJECT-RUNS-FA.md)

## Change an existing project

1. In a private chat, send `/coder shop` to create or reopen a project called `shop`.
2. Send `/import`, then attach a UTF-8 source file or ZIP as a document. Remove secrets and private data first. Your model provider can receive source code.
3. Send `/plan` to disable editing and execution. Then describe the change.

   > Find where we calculate discounts. How would you reject rates outside 0–100% without changing existing callers?

4. Review the reply. Tap **Implement this plan** to apply it, or ask for a revision.
5. Inspect `/diff`, run `/test` and download `/zip`. Use **History** to restore a snapshot. Restoring changes the files for every chat in this project.

Open `/new Review` for a fresh conversation about the same files. Use `/chats` to switch conversations, `/spaces` to change projects, and `/effort` to set the step limit for the current chat.

## Background runs

In build mode (`/build`), send a goal that makes sense on its own.

> /run Add discount validation to the checkout module. Keep its public API. Cover invalid input and boundary values with CommonJS tests. Report the changed files and test results.

Review the token allowance and approve the run. A coordinator assigns analysis, coding and testing tasks. A separate reviewer inspects the result. These roles use the configured model, one project request at a time. SQLite stores progress across restarts.

- Send `/run` again to check progress, usage and reports. Use `/stop` to pause, then resume or cancel from the panel.
- The suggested starting budget is 100,000 tokens. The default rolling 24-hour allowance is 150,000 tokens per user across background work. The 80 million maximum counts all requests in a run combined.
- Usage can be estimated. Set spending limits with your provider. If the host sleeps, [configure cron](SETUP.md#scheduled-work).

## Limits

| Resource | Limit |
| --- | --- |
| Import | 8 MiB upload, 500 UTF-8 files, 220,000 bytes per file and 4 MB total source |
| Tests | CommonJS `*.test.js` files in QuickJS with a subset of Node.js APIs. No host shell, npm installs or network access |
| Other languages | Edit and export files. Run them in your own environment |
| Recovery | Last 20 snapshots per project. Keep a separate backup |

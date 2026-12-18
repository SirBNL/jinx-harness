# Telegram media helper

Jinx sends one private Telegram message to a trusted media bot after the requester approves the exact query. The helper supplies the download, search, lyrics or recognition service. No helper token or user session is needed in Jinx.

## Setup

1. Enable [Bot-to-Bot Communication](https://core.telegram.org/bots/features#bot-to-bot-communication) on **both** bots in BotFather. The helper must accept Jinx as a sender in its own application code too. Enable Guest Mode on Jinx for guest mentions. Use the default callback mode so private approval buttons include the original message.
2. Keep the Telegram tool group enabled. The installation running as `@JinxAgent` uses `@forjinxfbot` by default. Other bots have no default destination. Set `JINX_MEDIA_BOT=forjinxfbot` to select this helper explicitly, or `JINX_MEDIA_BOT=off` to disable media routing. Do not put an API token here.
3. For a custom helper, set `JINX_MEDIA_BOT` to its username and optionally `JINX_MEDIA_PROTOCOL=commands`. To pin a known peer after establishing contact, set `JINX_MEDIA_BOT_ID` to its numeric bot ID. With pinning, Jinx checks the private chat's username via `getChat` before sending to that numeric ID. If this check fails, the request stops.
4. Back up the database, deploy the updated `dist/portable.cjs` and restart. The bundle includes migration `0009_telegram_delivery.sql`. Environment changes belong in `portable/.env`. Keep your current credentials.

## Helper contract

| Jinx request | Default message sent to helper | With `commands` | Final response |
|---|---|---|---|
| `/track TITLE` | `TITLE` | `/track TITLE` | Telegram audio or audio document |
| `/lyrics TITLE` | `/lyrics TITLE` | `/lyrics TITLE` | One text message |
| `/reel URL` | `URL` | `/reel URL` | Telegram video or video document |
| `/identify URL` | `/identify URL` | `/identify URL` | Artist and title in one text message |

Jinx recognizes common Persian and English requests and these explicit commands in private chats and guest mentions. For reliable routing use one title or one Instagram link. Jinx normalizes public Instagram reel, post and TV links and strips tracking parameters. Direct media requests skip the language model. The private approval shows exactly what will be shared. The helper sees Jinx as the sender.

A compatible helper should accept only Jinx's numeric sender ID in private bot chats. Send the **final result as a reply** within 120 seconds. For example, in the helper's Telegram handler, after resolving a track with the helper's existing catalog:

```js
if (message.chat.type !== "private" || !message.from?.is_bot ||
    message.from.id !== Number(process.env.JINX_BOT_ID)) return;
await telegram("sendAudio", {
  chat_id: message.chat.id,
  audio: audioFileId,
  reply_parameters: { message_id: message.message_id }
});
```

Use the helper's own file ID. Jinx reuses the file ID Telegram supplies to Jinx. For text results, skip progress messages and send one final reply with the same `reply_parameters`. If you operate the helper, keep the human menu for human senders and return the selected result directly for Jinx.

**Compatibility limit.** Bot API has no method to press another bot's callback buttons. If a helper only offers track selection or Lyrics via a keyboard, Jinx shows available labels, a copy button and a link to the helper. Complete the search there. Automatic lyrics and identification require the corresponding text commands. Merely enabling bot communication cannot add these handlers to a third-party service.

## Delivery and failure handling

- A guest reply uses [answerGuestQuery](https://core.telegram.org/bots/api#answerguestquery). The guest chat ID can overlap a private chat, so it is never used as a fallback destination. The guest model has web reads, isolated guest memory and requester-only DM delivery, subject to tool settings.
- Both media requests and guest DMs use a ten-minute approval card in the requester's own chat. If Telegram cannot send the card, the guest receives a one-time Start link. A random token, the requester's ID and the private card message ID bind the decision. Cancelling removes the pending payload.
- SQLite stores pending approvals and the query needed to match a reply. Jinx accepts one matching private reply from the configured bot. It ignores unsolicited, forwarded, protected, expired and unmatched messages. Other bots never enter the agent loop. Unmatched results time out and offer manual search on the next maintenance tick.
- Claims are consumed before delivery to prevent duplicate taps and duplicate results. An interrupted outbound send may require a new request. Expired entries are cleaned on engine ticks. Backups may still contain earlier records.

## Smoke test after deployment

Send `/track Placebo - Try Better Next Time` privately. Verify the displayed peer and query, then confirm. Expect audio if supported or a menu handoff. Try a public Reel you can share, then repeat with `/identify`. From another chat mention Jinx and request a DM. Check that the guest reply contains no private content and that a different account cannot redeem the link. If requests time out, check the helper's bot-sender policy and its reply IDs.

Run `npm run build` and `npm test` locally. The automated tests use mock Telegram and model endpoints with native SQLite and sql.js. They cannot verify a live helper's command support.

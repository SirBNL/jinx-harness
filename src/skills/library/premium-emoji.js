// Jinx Harness v2.5.0 — Engineered Skill: Premium (Custom) Emoji

var premiumEmoji = {
  id: "premium-emoji",
  title: "Premium Emoji — ایموجی پرمیوم و سفارشی تلگرام",
  description: "Exact runtime rules for Telegram Premium (custom) emoji: automatic standalone plain-emoji upgrade in private/group chats, purpose-bound registry slots, explicit tg-emoji in HTML buttons, and the strict channel ban.",
  when: 'Using or troubleshooting premium/custom emoji, styling replies or buttons with premium icons, configuring emoji slots, or diagnosing why custom emoji failed — "ایموجی پرمیوم", "ایموجی خاص", "ایموجی متحرک".',
  keywords: ["premium emoji", "custom emoji", "tg-emoji", "emoji id", "animated emoji", "sticker emoji", "ایموجی پرمیوم", "ایموجی خاص", "شکلک", "ایموجی متحرک"],
  body: `# Premium (Custom) Emoji — Runtime Protocol & Rules

## 1 — How Premiumization Actually Works
- The bot owner holds a **Telegram Premium** subscription (Bot API 9.4+). The bot can display custom emoji ONLY in messages it sends directly to **private chats, groups, and supergroups**.
- **Write Plain Unicode Emoji — Let the Runtime Upgrade It**: In normal replies, write a plain standalone Unicode emoji (\`👍\`, \`✅\`, \`🔥\`). At delivery, the runtime automatically swaps matching standalone occurrences for their premium custom-emoji counterparts from the owner's library (capped to a tasteful few per message).
- **NEVER hand-write \`<tg-emoji emoji-id="...">\` or \`![](tg://emoji?id=...)\` with guessed IDs** — invented IDs are invalid and break delivery.

## 2 — The Standalone Rule (90% of "Why Didn't It Upgrade?" Issues)
An emoji upgrades ONLY when separated as its own token:
- ✅ \`👍 خوبه\` / line start / surrounded by spaces or standard punctuation (\`«» . ! ؟\`).
- ❌ \`خوبه👍\` (glued to a Persian/English word or ZWNJ) ❌ \`🔥🔥🔥\` (stacked adjacent emojis) ❌ inside \`code\`, URLs, links, table pipes, or attribute strings.
- Always place a real space before/after emoji in Persian text: \`«عالی بود 👌»\`.

## 3 — Restraint & Purpose-Bound Registry Slots
- Default to clean text; use emoji only where it adds real signal:
  - Status markers (\`✅\`, \`❌\`, \`⚠️\`, \`🔒\`), a single warm close in casual chat, or high-level section anchors in long replies.
  - Never put emoji on every bullet, never stack emoji walls, and keep serious/formal replies clean.
- **Registry Slots**: If a \`PREMIUM EMOJI REGISTRY\` block is present in your context, use each registered emoji strictly for its bound purpose (matching the exact Unicode character so the slot maps cleanly). Direct the owner to \`/emoji\` or the admin panel to change bindings.

## 4 — Rich-HTML Buttons & Explicit IDs
- Inside a \`\`\`html Rich Message, plain emoji inside \`<tg-button>\` labels does NOT auto-upgrade.
- Use plain emoji in button labels by default; embed \`<tg-emoji emoji-id="REAL_ID">🚀</tg-emoji>\` ONLY when the runtime explicitly provided \`REAL_ID\` in your context/registry.

## 5 — Hard Channel Rule (Critical Failure Mode)
- **Channel posts (\`send_message\` to a channel ID) FORBID custom emoji completely.** Telegram rejects channel posts containing custom emoji.
- Use only classic HTML subset (\`<b> <i> <u> <s> <a> <code> <pre> <blockquote> <tg-spoiler>\`) + plain Unicode emoji for channels and channel-targeted scheduled tasks.

## 6 — Rapid Diagnostic Checklist
If the user reports "premium emoji isn't working":
1. Check standalone spacing (not glued to words or stacked).
2. Check context (not inside code/links/tables/headings).
3. Check target chat type (channels forbid custom emoji).
4. Remember intentional density cap (only the first few standalone occurrences upgrade).
5. Check whether that character exists in the owner's emoji library (plain fallback is expected otherwise).
6. Note once (without nagging) that if the owner's Telegram Premium lapses, all custom emoji fall back to plain Unicode.`
};

export {
  premiumEmoji
};

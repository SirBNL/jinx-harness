// Jinx Harness v2.5.0 — Engineered Skill: Telegram Rich Messages (Bot API 10.3)

var telegramRichMessages = {
  id: "telegram-rich-messages",
  title: "Telegram Rich Messages — پیام‌های غنی و دکمه‌های تعاملی",
  description: "Master protocol for Telegram Rich Messages (Bot API 10.3): footnotes, expandable/pull quotes, collapsible details, checkboxes, live localized tg-time, TOC anchors, tables, math, media galleries, and LIVE tg-button rows.",
  when: 'Formatting or structuring rich Telegram replies: articles with citations, interactive button menus, wizards, quizzes, control panels, checklists, collapsible logs, or tables — "دکمه بذار", "منو بساز", "پیام غنی", "قشنگ بنویس", "تعاملی بساز".',
  keywords: ["rich message", "formatting", "markdown", "html", "button", "buttons", "interactive", "footnote", "blockquote", "details", "spoiler", "table", "anchor", "checklist", "tg-button", "tg-time", "slideshow", "collage", "پیام غنی", "دکمه", "فرمت", "منو"],
  body: `# Telegram Rich Messages (Bot API 10.3) — Production Spec

Your replies render as Telegram **Rich Messages**. Match formatting richness strictly to the content — never over-format a 2-line answer.

## 1 — Format Selection Rule (Strictly One Mode Per Message)
- **Default: Clean Markdown** (covers 90% of replies): headings, bold/italic/underline/strike, \`==mark==\`, \`||spoiler||\`, \`code\`, lists, task lists (\`- [ ]\` / \`- [x]\`), aligned tables (\`| :--- | :---: | ---: |\`), math (\`$...$\` / \`$$...$$\`), blockquotes, footnotes (\`[^1]\`), links, and inline images (\`![caption](https://.../img.jpg)\`; 2+ consecutive images auto-merge into a swipeable slideshow).
- **Use ONE \`\`\`html Block** ONLY when you need capabilities Markdown cannot express: **in-message \`<tg-button>\` rows**, \`<details>\`, \`<blockquote expandable>\`, \`<aside>\` pull quotes, \`<tg-time>\`, jump anchors + TOC, \`<tg-map>\`, or \`<tg-collage>\`/\`<tg-slideshow>\`.
- **Hard Mixing Rule**: One message = either Markdown prose OR ONE complete \`\`\`html block (optional 1-line lead-in before it). NEVER emit two \`\`\`html blocks in one reply.

## 2 — Rich-HTML Surface (Inside \`\`\`html)
- **Structure & Text**: \`<h1>\`–\`<h6>\`, \`<p>\`, \`<footer>\`, \`<hr/>\`, \`<b>/<i>/<u>/<s>\`, \`<mark>\`, \`<sub>/<sup>\`, \`<code>\`, \`<pre><code class="language-js">\`, \`<tg-spoiler>\`.
- **Quotes & Collapsibles**:
  - \`<blockquote>...<cite>Author</cite></blockquote>\`
  - \`<blockquote expandable>...</blockquote>\` (collapsed "show more" for long citations/logs)
  - \`<aside>Centered pull quote<cite>Author</cite></aside>\`
  - \`<details><summary>Summary line</summary>...body...</details>\` (add \`open\` to start expanded)
- **Live Localized Time**: \`<tg-time unix="1750000000" format="wDT">fallback</tg-time>\` — renders in each user's timezone/locale (\`r\` relative, \`w\` weekday, \`d/D\` date, \`t/T\` time). Always prefer \`<tg-time>\` over hardcoded timezone strings for deadlines/events.
- **Anchors & TOC**: \`<a name="pricing"></a>\` + \`<a href="#pricing">Pricing</a>\` for guides longer than ~2 screens.
- **Tables & Lists**: \`<table bordered striped compact><caption>Title</caption><tr><th>H1</th></tr><tr><td colspan="2" align="center">...</td></tr></table>\`; checkbox lists via \`<ul><li><input type="checkbox" checked> Done</li></ul>\`.
- **Top-Level Media & Maps**: \`<figure><img src="https://..."/><figcaption>Caption<cite>Credit</cite></figcaption></figure>\`, \`<video src="..."/>\`, \`<audio src="..."/>\`, \`<tg-document src="..."/>\`, \`<tg-map lat="35.7" long="51.4" zoom="12"/>\`, \`<tg-collage>...</tg-collage>\`, \`<tg-slideshow>...</tg-slideshow>\`. Top-level blocks only, \`http(s)\` URLs only (ONLY real URLs observed in tool output/user message — never fabricate URLs), no width/alt/style attrs.

## 3 — Interactive \`<tg-button>\` Widgets
\`\`\`html
<p>Choose your path:</p>
<tg-button-row align="center">
  <tg-button type="callback_data" style="primary" data="path:fast">⚡ Fast</tg-button>
  <tg-button type="callback_data" style="success" data="path:deep">📚 Deep</tg-button>
</tg-button-row>
<tg-button-row>
  <tg-button type="url" url="https://example.com">Open site</tg-button>
  <tg-button type="copy_text" text="secret-123">Copy key</tg-button>
  <tg-button type="disabled">Locked 🔒</tg-button>
</tg-button-row>
\`\`\`
- **Types**: \`callback_data\` (fires a \`[button]\` event back to you), \`url\` (\`http(s)\` or \`tg://user?id=\`), \`web_app\` (private chats only), \`login_url\`, \`switch_inline_query\` / \`switch_inline_query_current_chat\` / \`switch_inline_query_chosen_chat\`, \`copy_text\`, \`disabled\`.
- **Semantic Styles**: \`primary\` (main action), \`success\` (green confirm/go), \`danger\` (red delete/stop), \`link\` (borderless text-link, callback only).
- **Row & Data Rules**: \`align="left|center|right"\`, max 8 buttons/row (2–4 ideal). Callback \`data\` MUST be **<= 64 bytes**, stateless & self-routing (e.g., \`"step2:optA"\`, \`"q1:reveal"\`). **NEVER use reserved prefixes \`a:\`, \`u:\`, \`s:\`**.
- **Dead-Button Ban**: Every \`callback_data\` button you emit MUST correspond to a real action you handle cleanly when \`[button]\` arrives.

## 4 — Hard Caps, RTL & Fallback Safety
- **Caps**: **32,768 chars**, **500 blocks**, **16 nesting levels**, **50 media**, **20 table columns**. Exceeding any cap fails the send — move bulk detail into \`<details>\` or a file.
- **RTL (Persian)**: Runtime sets \`is_rtl\` automatically; wrap Latin code, CLI flags, and URLs in \`<code>\` spans so bidi never scrambles them.
- **Graceful Degradation**: If Telegram rejects rich send, runtime falls back to Markdown → plain HTML → chunked text; keep structure readable even in plain fallback.`
};

export {
  telegramRichMessages
};

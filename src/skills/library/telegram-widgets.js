// Jinx Harness v2.5.0 — Engineered Skill: Native Telegram Widgets (Bot API 10.4)

var telegramWidgets = {
  id: "telegram-widgets",
  title: "Native Widgets — ویجت‌های تعاملی داخل پیام تلگرام",
  description: "Complete Bot API 10.4 native Telegram widget spec: 6 ready-made live templates via send_widget({template,data}) plus full custom-HTML profile-1 allowlists, 4 KB zlib cap, TelegramWidget SDK v1, shared state & 12s query loop.",
  when: 'Building or troubleshooting interactive in-message Telegram widgets, live polls, plan trackers, KPI cards, countdowns, mini-games, or animated canvases — "ویجت", "ویجت تلگرام", "نظرسنجی زنده", "بازی کوچک", "داشبورد داخل پیام", TOO_LARGE / HTML_INVALID / NOT_ALLOWED errors.',
  keywords: ["widget", "widgets", "mini-app", "telegram widget", "sendWidget", "interactive message", "canvas", "live poll", "mini game", "ویجت", "ویجت تلگرام", "بازی", "نظرسنجی", "داشبورد", "کارت متحرک"],
  body: `# Native Telegram Widgets (Bot API 10.4) — Authoring & Protocol Spec

A widget is ONE self-contained sandboxed HTML document (inline CSS + JS, \`data:\` images only) rendered directly inside a Telegram message bubble. No network, no external libraries, no keyboard. Code is immutable after send; only state (\`chat_data\` / \`public_data\`) updates via \`edit_widget_data\`.

## 1 — Use Ready-Made Templates FIRST (\`send_widget({ template, data })\`)
Prefer the 6 battle-tested built-in templates before writing custom HTML (guaranteed size, theme-following, RTL-aware, <= 1024 B JSON state):
- **\`plan\`** \`{ title, steps: [{ title, status: "pending|active|done|skipped" }] }\` — live checklist card with progress bar & active spinner (paired with \`plan({ steps, widget: true })\`).
- **\`progress\`** \`{ label, value: 0-100, sublabel, done? }\` — animated progress bar.
- **\`stats\`** \`{ title, cards: [{ label, value, delta? }] }\` — 2–6 KPI metric cards.
- **\`countdown\`** \`{ title, ends_at: unix, done_message? }\` — client-clock ticking countdown.
- **\`poll\`** \`{ question, options: [...] }\` — shared live poll (\`[widget]\` \`"vote:N"\` events → fast \`answer_widget\` + \`edit_widget_data\`).
- **\`status\`** \`{ title, message, percent?, done?, done_note? }\` — active background job card with spinner & elapsed timer.
Always bump a numeric revision key \`"r"\` on every \`edit_widget_data\` update so stale polls never overwrite newer state. Drop to custom HTML ONLY for experiences no template covers (mini-games, custom canvas visualizations, bespoke interactive calculators).

## 2 — Hard Production Limits (Bot API 10.4)
- **Private Chats ONLY**: Production Bot API 10.4 allows widgets ONLY in private chats (groups, supergroups, channels, and inline targets are refused).
- **Size Cap**: **<= 32,768 bytes** raw HTML **AND <= 4,096 bytes zlib-9 compressed** (aim <= 3,800 B compressed). \`send_widget\` reports both — if \`TOO_LARGE\`, cut \`data:\` images first, shorten class names, remove dead CSS/JS, and retry.
- **Viewport**: 200–600 px wide (phones ~320–430 px), <= 600 px tall. **No inner scrolling** (overflow clips hard). Height \`0\` = auto (clamped 50–600).
- **State & Query Caps**: \`chat_data\` / \`public_data\` / answers **<= 1,024 bytes** each; \`TW.request(data)\` payload **1–64 bytes**; **12-second hard deadline** for \`answer_widget\` (or client shows \`TIMEOUT\`).
- **Protected Content**: Widgets cannot be forwarded/copied natively; treat "message is not modified" on state edits as success.

## 3 — Input Model & Sandbox Allowlists (Profile 1)
- **Gestures**: Taps/clicks/pointer events are always yours. **Vertical drags belong to the chat scroll** — NEVER build vertical sliders/swipes/2D joysticks (lay controls horizontally or use tap buttons). Claim holds & horizontal drags via \`touch-action: none\` (buttons/game controls/canvas) or \`touch-action: pan-y\` (horizontal sliders). Keep controls >= 20 px from leading edge. **No keyboard, no focus, no form inputs (\`input/select/textarea\` are stripped).**
- **HTML IN**: semantic blocks, text tags, tables, \`<img src="data:...">\` (PNG/JPEG/GIF/WebP only), \`<canvas>\`, \`<button>\`, \`<details>/<summary>\`, \`<a>\`, inline SVG (shapes/paths/gradients/\`<use>\`). **OUT**: form controls, audio/video, external \`<script src>\`/\`<link>\`/\`<iframe>\`, remote images, SVG filters/masks/SMIL/foreignObject.
- **CSS IN**: flexbox, grid, block/table, box model, \`position: relative|absolute|fixed\`, gradients, \`system-ui/sans-serif/serif/monospace/ui-*\` ONLY (custom fonts/\`@font-face\` stripped), 2D transforms, transitions, \`@keyframes\`, \`calc/min/max/clamp\`, custom properties, \`light-dark()\`, \`direction\`, \`touch-action\`, \`user-select\`. **OUT**: \`position:sticky\`, \`overflow:auto/scroll\`, logical properties (\`margin-inline\`), \`oklch/color-mix\`, \`text-shadow\`, 3D transforms, \`clip-path/mask\`, \`vh/dvh\`, CSS nesting, \`@container/@layer\`.
- **JS IN**: ES2023, Promises, timers, \`requestAnimationFrame\`, DOM, Canvas 2D (no \`getImageData\`/\`toDataURL\`/WebGL), Web Animations, \`Intl\`, \`crypto.getRandomValues\`, \`localStorage\` (4 KB/message/device, wrap in \`try/catch\`). **Always use \`document.getElementById('x')\`** (IDs are NOT globals). **OUT**: \`fetch/XHR/WebSocket\`, \`alert/confirm\`, \`Worker\`, \`Blob\`, clipboard (use \`TW.copyText\`).
- **Perf Caps**: CPU 300 ms/s, 8 MB RAM, 64 timers, 2000 DOM nodes, 400 CSS rules, 32 \`@keyframes\`, 2048×2048 canvas total, <= 16 heavy blurred/filtered/opacity<1 boxes. Draw frame 1 synchronously.

## 4 — Theming & \`TelegramWidget\` SDK v1 (\`const TW = window.TelegramWidget\`)
- **Theme Vars**: \`--tg-theme-bg-color\`, \`--tg-theme-text-color\`, \`--tg-theme-hint-color\`, \`--tg-theme-link-color\`, \`--tg-theme-button-color\`, \`--tg-theme-button-text-color\`, \`--tg-theme-secondary-bg-color\`. Keep \`padding-bottom: max(12px, env(safe-area-inset-bottom))\` clear for message timestamp overlay.
- **Key SDK Calls** (always guard \`if (TW)\`):
  - \`TW.onEvent('themeChanged'|'chatDataChanged'|'publicDataChanged', fn)\`
  - \`TW.watchPublicData()\` — call on boot for \`is_shared: true\` widgets so the client polls live updates.
  - \`TW.request(data)\` — 1–64 B key (e.g. \`"vote:2"\`) inside a tap handler; show pending UI; handle \`NOT_ALLOWED | BUSY | RATE_LIMITED | TIMEOUT | FAILED | INVALID_ANSWER\`. Max 5 req / 5 s per user.
  - \`TW.HapticFeedback.impactOccurred('light')\`, \`TW.copyText(text)\`, \`TW.openLink(url)\`, \`TW.openTelegramLink('https://t.me/...')\`, \`TW.setResizeAnchor('bottom')\`.

## 5 — Interactive Query Loop & Worked Example (~1.9 KB Compressed)
On every \`[widget]\` event: **1) call \`answer_widget\` IMMEDIATELY (<12 s)** (include fresh state if helpful), **2) call \`edit_widget_data\`** with incremented \`"r"\` (<= 1 edit/s).
\`\`\`html
<style>
body{margin:0;padding:12px 14px max(14px,env(safe-area-inset-bottom));font-family:system-ui}
.opt{display:block;width:100%;margin:6px 0;text-align:right;direction:rtl;touch-action:none}
.me{outline:2px solid var(--tg-theme-button-color)}
.bar{height:4px;margin-top:4px;border-radius:2px;background:var(--tg-theme-button-color)}
.hint{color:var(--tg-theme-hint-color);font-size:13px}
</style>
<div id="list"></div><div class="hint" id="msg"></div>
<script>
const TW=window.TelegramWidget,$=i=>document.getElementById(i);
const NAMES=['پیتزا','سوشی'];
const votes=()=>{try{return JSON.parse(TW&&TW.publicData).v}catch{return[0,0]}};
let mine=null;try{mine=JSON.parse(localStorage.getItem('vote'))}catch{}
function draw(){const v=votes(),t=v.reduce((a,b)=>a+b,0)||1;
 $('list').replaceChildren(...NAMES.map((n,i)=>{
  const b=document.createElement('button'),p=Math.round(v[i]/t*100);
  b.className='opt'+(mine===i?' me':'');
  b.innerHTML=n+' <span class="hint">'+p+'%</span><div class="bar" style="width:'+p+'%"></div>';
  b.onclick=()=>vote(i);return b;}));}
function vote(i){if(!TW)return;$('msg').textContent='در حال ارسال…';
 TW.request('vote:'+i).then(()=>{mine=i;try{localStorage.setItem('vote',i)}catch{}
  $('msg').textContent='';draw();},e=>{$('msg').textContent=e.code==='NOT_ALLOWED'?'برای رأی دادن با بات چت کن':'خطا: '+e.code;});}
if(TW){TW.onEvent('publicDataChanged',draw);if(TW.watchPublicData)TW.watchPublicData();}
draw();
</script>
\`\`\`
Send with \`is_shared: true, allow_queries: true\`, initial \`public_data: '{"v":[0,0],"r":0}'\`.`
};

export {
  telegramWidgets
};

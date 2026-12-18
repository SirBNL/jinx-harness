// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/security/jinx-sec.js

import crypto from "node:crypto";
import { queuePrivate } from "../bot/handoff.js";
import { userAuthorityOver } from "../lib/channels.js";
import { logEvent } from "../lib/log.js";
import { safeFetch } from "../lib/safefetch.js";
import { answerCallback, editMessageText, editMessageWidgetData, getChat, sendMessage, sendPhotoByUrl, sendWidget, tg } from "../lib/tg.js";
import { now } from "../lib/util.js";
import { getWidgetTemplate } from "../lib/widget-templates.js";
import { browserSafeUrl } from "../tools/browser.js";
import { extractTitle, htmlToText } from "../tools/web.js";

// ─── Jinx security layer (backend ACL + permission modes + approvals + Google OAuth) ───
// Design invariants:
//  · Channel authority is decided ONLY by the backend tables (chat_auth / chat_grants).
//    The model can never grant, claim or widen access — every delivery tool funnels
//    through canTarget/ensureManageable, which consult the tables below.
//  · v2.1.1: no god-bypass — the bot admin no longer skips channel-ownership
//    checks. Channel/side-target actions are owner-scoped for EVERYONE (bot
//    admin included); operators can opt back into full power with
//    JINX_ADMIN_ALL_CHATS=1 in the environment.
//  · v2.1.1: ACL authority (chat_auth/chat_grants) is re-verified LIVE against
//    Telegram on every authorized call — a demoted or removed admin loses
//    access immediately. Chat ownership is registered only from a LIVE-verified
//    creator/administrator, and an already-registered chat is never silently
//    re-owned by a different adder.
//  · The permission-mode gate sits in executeTool, BEFORE any tool handler runs.
//    It is a backend dead-end: a spoofed "I am the admin" in chat text cannot pass it.
//  · Google tokens are encrypted at rest (AES-256-GCM) and are keyed by the REAL
//    Telegram user id taken from the update envelope, never from model output.
//  · v2 approval UX (Bot API 10.4): ONE live card per run — a native widget in
//    private chats (state-driven, edited in place), a text card elsewhere.
//    Every dynamic value is HTML-escaped; a failed card send fails the gate fast
//    instead of hanging. "Approve rest of run" stops the question spam.
var JinxSec = (function () {
  const MODES = ["full", "ask", "smart"];
  const GRANT_LEVELS = ["poster", "admin"];
  const APPROVAL_POLL_MS = 1500;

  // Tools that never run without the user watching anyway (reads / self-voice).
  const ASK_SAFE = new Set([
    "web_search", "open_url", "read_urls", "search_images", "crawl_site",
    "browser_navigate", "browser_screenshot", "browser_scroll", "browser_extract_text",
    "recall", "get_user_info", "get_chat_info", "list_tasks", "read_files", "list_files",
    "search_code", "search_skills", "load_skill", "export_skill", "plan", "update_plan",
    "ask_user", "verify_answer", "verify_channel", "answer_widget",
    "dm_send" /* v3: carries its own consent card — never double-ask */
  ]);
  const MUTATING_HTTP = new Set(["POST", "PUT", "PATCH", "DELETE"]);
  const FA_LABELS = {
    send_message: "ارسال پیام", send_photo: "ارسال عکس", send_file: "ارسال فایل", image_gen: "تولید تصویر",
    send_widget: "ارسال ویجت", set_reminder: "ساخت یادآور", create_job: "ساخت کار خودکار",
    channel_action: "اقدام مدیریتی در چت/کانال", delete_files: "حذف فایل‌ها",
    move_file: "جابه‌جایی فایل", install_skill: "نصب اسکیل", uninstall_skill: "حذف اسکیل",
    http_request: "درخواست HTTP خارجی", run_js: "اجرای کد", gmail_send: "ارسال ایمیل گیمیل",
    drive_upload: "آپلود در گوگل‌درایو", calendar_create: "ساخت رویداد تقویم",
    delegate: "واگذاری به زیرایجنت", browser_click: "کلیک در مرورگر", browser_type: "تایپ در مرورگر",
    create_file: "ساخت فایل", write_files: "نوشتن فایل‌ها", run_project: "اجرای پروژه",
    run_tests: "اجرای تست‌ها", remember: "ذخیره در حافظه", cancel_task: "لغو تسک",
    gmail_search: "جست‌وجوی گیمیل", gmail_read: "خواندن ایمیل", drive_search: "جست‌وجوی گوگل‌درایو",
    drive_read: "خواندن فایل درایو", calendar_events: "خواندن تقویم", project_create: "ساخت پروژه",
    bind_emoji: "اتصال ایموجی", save_pack: "ذخیره پک ایموجی",
    dm_send: "ارسال پیام خصوصی (پیوی)"
  };

  const MIGRATIONS_SQL = `
CREATE TABLE IF NOT EXISTS chat_auth (
  chat_id    INTEGER PRIMARY KEY,
  owner_id   INTEGER NOT NULL DEFAULT 0,
  title      TEXT,
  source     TEXT DEFAULT 'my_chat_member',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_grants (
  chat_id    INTEGER NOT NULL,
  user_id    INTEGER NOT NULL,
  level      TEXT NOT NULL DEFAULT 'poster',
  granted_by INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, user_id)
);
CREATE TABLE IF NOT EXISTS sec_user_modes (
  user_id INTEGER PRIMARY KEY,
  mode    TEXT NOT NULL DEFAULT 'smart',
  set_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sec_pending_msgs (
  user_id    INTEGER PRIMARY KEY,
  chat_id    INTEGER NOT NULL,
  text       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sec_approvals (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  chat_id    INTEGER NOT NULL,
  tool       TEXT NOT NULL,
  args       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE TABLE IF NOT EXISTS sec_oauth (
  user_id     INTEGER NOT NULL,
  provider    TEXT NOT NULL DEFAULT 'google',
  email       TEXT,
  scope       TEXT,
  access_enc  TEXT,
  refresh_enc TEXT,
  expires_at  INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);
CREATE TABLE IF NOT EXISTS sec_oauth_states (
  state      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  chat_id    INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
`;

  const ts = () => Math.floor(Date.now() / 1000);

  function applyMigrations(db) {
    db.exec("CREATE TABLE IF NOT EXISTS d1_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
    const applied = new Set(db.prepare("SELECT name FROM d1_migrations").all().map((r) => r.name));
    const name = "jinxsec-001";
    if (!applied.has(name)) {
      console.log(`[portable] migration ${name} …`);
      db.exec("BEGIN");
      try {
        db.exec(MIGRATIONS_SQL);
        db.prepare("INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)").run(name, Date.now());
        db.exec("COMMIT");
      } catch (e) {
        try { db.exec("ROLLBACK"); } catch {}
        throw new Error(`migration ${name} failed: ${e && e.message ? e.message : e}`);
      }
    }
  }

  /* ─────────────── channel ACL (backend, table-driven) ─────────────── */

  async function chatRegistered(env, chatId) {
    try {
      const r = await env.DB.prepare("SELECT chat_id FROM chat_auth WHERE chat_id = ?").bind(chatId).first();
      return !!r;
    } catch { return false; }
  }

  /** null | 'owner' | 'grant-admin' | 'grant-poster' */
  async function chatAuthority(env, chatId, userId) {
    if (!userId) return null;
    try {
      const row = await env.DB.prepare("SELECT owner_id FROM chat_auth WHERE chat_id = ?").bind(chatId).first();
      if (!row) return null;
      if (Number(row.owner_id) === Number(userId)) return "owner";
      const g = await env.DB.prepare("SELECT level FROM chat_grants WHERE chat_id = ? AND user_id = ?").bind(chatId, userId).first();
      if (g) return g.level === "admin" ? "grant-admin" : "grant-poster";
      return null;
    } catch { return null; }
  }

  async function recordOwnership(env, chatId, chat, from, verifiedRole) {
    if (!chat || chat.type !== "channel") return;
    const ownerId = from && !from.is_bot ? Number(from.id) : 0;
    // v2.1.1 security: Telegram fires my_chat_member for EVERY admin who adds,
    // promotes or re-saves the bot — not just the channel owner. Ownership is
    // granted ONLY to a user confirmed LIVE as creator/administrator of the
    // channel at add time, and an already-registered channel is NEVER silently
    // re-owned: a different admin re-adding the bot must not steal it.
    const roleOk = verifiedRole === "creator" || verifiedRole === "administrator";
    const existing = await env.DB.prepare("SELECT owner_id FROM chat_auth WHERE chat_id = ?").bind(chatId).first();
    if (existing) {
      const cur = Number(existing.owner_id) || 0;
      if (cur && cur !== ownerId) {
        try {
          void logEvent(env, { type: "sec_channel_owner_unchanged", actor: ownerId, detail: { chat: chatId, title: chat.title || null, registered_owner: cur, adder_role: verifiedRole || null } });
        } catch {}
      }
      if (cur) {
        await env.DB.prepare("UPDATE chat_auth SET title = ? WHERE chat_id = ?").bind(chat.title || null, chatId).run().catch(() => {});
        return;
      }
    }
    if (!roleOk || !ownerId) {
      // Unverified adder: register nothing. The chat then stays on the
      // live-verification path, where only current creator/administrators
      // can direct the bot — never this adder alone.
      try {
        void logEvent(env, { type: "sec_channel_owner_unverified", actor: ownerId, detail: { chat: chatId, title: chat.title || null, role: verifiedRole || null } });
      } catch {}
      return;
    }
    await env.DB.prepare(
      "INSERT INTO chat_auth (chat_id, owner_id, title, source, created_at) VALUES (?, ?, ?, 'my_chat_member', ?) " +
      "ON CONFLICT(chat_id) DO UPDATE SET owner_id = excluded.owner_id, title = excluded.title"
    ).bind(chatId, ownerId, chat.title || null, ts()).run();
    try {
      void logEvent(env, { type: "sec_channel_owner", actor: ownerId, detail: { chat: chatId, title: chat.title || null } });
    } catch {}
  }

  async function clearChatAuth(env, chatId) {
    try {
      await env.DB.prepare("DELETE FROM chat_auth WHERE chat_id = ?").bind(chatId).run();
      await env.DB.prepare("DELETE FROM chat_grants WHERE chat_id = ?").bind(chatId).run();
    } catch {}
  }

  /* ─────────────── permission modes ─────────────── */

  async function userMode(env, userId) {
    if (!userId) return null;
    try {
      const r = await env.DB.prepare("SELECT mode FROM sec_user_modes WHERE user_id = ?").bind(userId).first();
      return r && MODES.includes(r.mode) ? r.mode : null;
    } catch { return null; }
  }

  async function setMode(env, userId, mode) {
    await env.DB.prepare(
      "INSERT INTO sec_user_modes (user_id, mode, set_at) VALUES (?, ?, ?) " +
      "ON CONFLICT(user_id) DO UPDATE SET mode = excluded.mode, set_at = excluded.set_at"
    ).bind(userId, mode, ts()).run();
  }

  const MODE_INFO = {
    full: { label: "کامل", desc: "هر کاری را بدون پرسیدن انجام می‌دهد — سریع‌ترین حالت؛ هر اقدام بیرونی هم بدون تأیید توست.", btn: "🟢 کامل" },
    ask: { label: "پرسش برای هر اقدام", desc: "برای هر کاری که اثر بیرونی دارد (ارسال به جای دیگر، ایمیل، حذف، اجرای کد و…) از تو اجازه می‌گیرد؛ فقط جست‌وجو و خواندن‌ها را خودش انجام می‌دهد.", btn: "🟡 پرسش برای هر اقدام" },
    smart: { label: "هوشمند", desc: "کارهای روزمره را خودش انجام می‌دهد؛ فقط اقدام‌های حساس (ارسال به کانال/چت دیگر، ایمیل، آپلود درایو، حذف‌ها و…) اجازه می‌گیرد.", btn: "🔵 هوشمند" }
  };

  function modePickerText() {
    return [
      "🔐 <b>حالت دسترسی ایجنت را انتخاب کن</b>\n",
      "قبل از شروع، مشخص کن ایجنت چقدر آزادی عمل داشته باشد:\n",
      "🟢 <b>کامل</b> — " + MODE_INFO.full.desc,
      "🟡 <b>پرسش برای هر اقدام</b> — " + MODE_INFO.ask.desc,
      "🔵 <b>هوشمند (پیشنهادی)</b> — " + MODE_INFO.smart.desc + "\n",
      "هر لحظه می‌توانی با دستور /mode عوضش کنی. تا انتخاب نکنی، پیامت صف می‌ماند و بعد از انتخاب اجرا می‌شود."
    ].join("\n");
  }

  function modeKeyboard() {
    return { inline_keyboard: [
      [{ text: MODE_INFO.full.btn, callback_data: "x:mode:full" }],
      [{ text: MODE_INFO.ask.btn, callback_data: "x:mode:ask" }],
      [{ text: MODE_INFO.smart.btn, callback_data: "x:mode:smart" }]
    ] };
  }

  async function sendModePicker(env, chatId) {
    return sendMessage(env, chatId, modePickerText(), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: modeKeyboard()
    });
  }

  /** Called from onMessage (non-command private messages) and /start.
   *  Returns truthy when the message is intercepted (mode not chosen yet). */
  async function onboarding(env, userId, chatId, text, fromStart) {
    if (await userMode(env, userId)) return null;
    if (!fromStart && text) {
      await env.DB.prepare(
        "INSERT INTO sec_pending_msgs (user_id, chat_id, text, created_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(user_id) DO UPDATE SET chat_id = excluded.chat_id, text = excluded.text, created_at = excluded.created_at"
      ).bind(userId, chatId, String(text).slice(0, 4000), ts()).run();
    }
    try { await sendModePicker(env, chatId); } catch {}
    return { intercepted: true };
  }

  /* ─────────────── approval flow v2 (one live card per run) ─────────────── */

  function selfVoice(name, args, ctx) {
    if (["send_message", "send_photo", "send_file", "send_widget"].includes(name)) {
      const t = Number(args.chat_id) || (ctx.chat ? ctx.chat.id : 0);
      return !t || t === (ctx.chat ? ctx.chat.id : 0);
    }
    return false;
  }

  function externalTarget(name, args, ctx) {
    const t = Number(args.chat_id) || (ctx.chat ? ctx.chat.id : 0);
    return t && ctx.chat ? t !== ctx.chat.id : !!t;
  }

  function classify(name, args, ctx, mode) {
    // returns true when the call needs explicit user approval
    if (mode === "full") return false;
    const httpMethod = String(args.method || "GET").toUpperCase();
    const sensitiveSmart =
      (["send_message", "send_photo", "send_file", "send_widget"].includes(name) && externalTarget(name, args, ctx)) ||
      (["set_reminder", "create_job"].includes(name) && externalTarget(name, args, ctx)) ||
      name === "channel_action" ||
      ["gmail_send", "drive_upload", "calendar_create", "delete_files", "move_file", "install_skill", "uninstall_skill"].includes(name) ||
      (name === "http_request" && MUTATING_HTTP.has(httpMethod));
    if (mode === "smart") return sensitiveSmart;
    // mode === 'ask': everything except pure reads and self-voice
    if (ASK_SAFE.has(name)) return false;
    if (selfVoice(name, args, ctx)) return false;
    if (name === "http_request" && !MUTATING_HTTP.has(httpMethod)) return false;
    return true;
  }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function apprFaDigits(n) {
    return String(n).replace(/[0-9]/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
  }

  /** Short plain-text detail line for the card state (no HTML, no secrets). */
  function approvalDetailPlain(name, args, ctx) {
    const lines = [];
    try {
      if (["send_message", "send_photo", "send_file", "send_widget"].includes(name)) {
        const t = Number(args.chat_id) || (ctx.chat ? ctx.chat.id : 0);
        if (t && t !== (ctx.chat ? ctx.chat.id : 0)) lines.push("مقصد: " + t);
        if (args.text) lines.push("متن: «" + String(args.text).slice(0, 70) + "»");
        else if (args.subject) lines.push("موضوع: " + String(args.subject).slice(0, 50));
      } else if (name === "gmail_send") {
        lines.push("به: " + String(args.to || "").slice(0, 80));
        if (args.subject) lines.push("موضوع: " + String(args.subject).slice(0, 50));
      } else if (name === "drive_upload") {
        lines.push("فایل: " + String(args.name || "").slice(0, 80));
      } else if (name === "calendar_create") {
        lines.push(String(args.title || "").slice(0, 50) + " — " + String(args.start || "").slice(0, 22) + (Array.isArray(args.attendees) && args.attendees.length ? " • دعوت‌نامه دارد" : ""));
      } else if (["set_reminder", "create_job"].includes(name)) {
        lines.push(String(args.message || args.goal || "").slice(0, 80));
      } else if (name === "channel_action") {
        lines.push("کانال " + args.chat_id + " • " + args.action);
      } else if (name === "http_request") {
        lines.push(String(args.method || "GET") + " " + String(args.url || "").slice(0, 90));
      } else if (name === "delete_files") {
        lines.push(String(JSON.stringify(args.paths || args.path || [])).slice(0, 90));
      } else if (args && Object.keys(args).length) {
        lines.push(JSON.stringify(args).slice(0, 100));
      }
    } catch {}
    return lines.join(" • ").slice(0, 180);
  }

  /** The fallback TEXT card (groups / widget delivery failed) — everything escaped. */
  function approvalTextCard(label, detail, n) {
    const head = "🔐 <b>نیاز به اجازهٔ تو</b>" + (n > 1 ? " — اقدام " + apprFaDigits(n) + " از این کار" : "");
    const body = ["اقدام: <b>" + escHtml(label) + "</b>"];
    if (detail) body.push(escHtml(detail));
    body.push("");
    body.push("این درخواست از لایهٔ امنیتی بک‌اند است — تا با دکمه‌های زیر تصمیم نگیری اجرا نمی‌شود.");
    return head + "\n\n" + body.join("\n");
  }

  /** chat_data state for the approval widget (≤1024 bytes enforced). */
  function apprState(st, n, label, d) {
    let obj = { st, n: n || 1, label: String(label || "").slice(0, 90), d: String(d || "").slice(0, 220) };
    let s = JSON.stringify(obj);
    while (Buffer.byteLength(s, "utf8") > 1020 && obj.d.length > 20) {
      obj.d = obj.d.slice(0, Math.floor(obj.d.length * 0.8));
      s = JSON.stringify(obj);
    }
    return s;
  }

  /** v3 approval-card widget (Bot API 10.4): state-driven, theme-following, RTL.
   *  Animated pulse-ring around the lock, gradient accents, pop-in decision states.
   *  Pure-profile CSS only: 2D transforms, @keyframes, gradients, opacity. */
  const APPR_WIDGET_HTML = `<!DOCTYPE html><html><head><style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{font-family:system-ui;padding:14px 16px;direction:rtl}
.w{display:flex;gap:12px;align-items:flex-start}
.ring{position:relative;width:40px;height:40px;flex:0 0 auto;margin-top:2px}
.ring .c{position:absolute;inset:6px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:15px}
.ring .o{position:absolute;inset:0;border-radius:50%;border:2px solid var(--tg-theme-link-color);opacity:.35;animation:pls 1.8s ease-out infinite}
.ring .o2{position:absolute;inset:0;border-radius:50%;border:2px solid var(--tg-theme-link-color);opacity:.2;animation:pls 1.8s ease-out .6s infinite}
.ok .ring .o,.ok .ring .o2,.no .ring .o,.no .ring .o2,.to .ring .o,.to .ring .o2{display:none}
.ok .c{background:#31c48d}.no .c,.to .c{background:#f05252}
@keyframes pls{0%{transform:scale(.6);opacity:.55}70%{transform:scale(1.25);opacity:0}100%{transform:scale(1.25);opacity:0}}
h3{font-size:15.5px;font-weight:700;color:var(--tg-theme-text-color);line-height:1.45}
.d{color:var(--tg-theme-text-color);font-size:13.5px;margin-top:5px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
.s{color:var(--tg-theme-hint-color);font-size:12px;margin-top:7px;line-height:1.5}
.dv{height:2px;margin-top:9px;border-radius:2px;background:linear-gradient(90deg,var(--tg-theme-link-color),transparent);opacity:.5}
@keyframes fin{0%{transform:scale(.4);opacity:0}60%{transform:scale(1.18)}100%{transform:scale(1);opacity:1}}
.ok .c,.no .c,.to .c{animation:fin .38s ease-out}
</style></head><body><div class="w run" id="c"><div class="ring"><div class="o"></div><div class="o2"></div><div class="c" id="i">🔐</div></div><div><h3 id="h"></h3><div class="d" id="d"></div><div class="s" id="s"></div><div class="dv"></div></div></div>
<script>
var TW=window.TelegramWidget;
var T={run:['🔐 نیاز به اجازه','در انتظار تصمیم تو…'],ok:['✅ تأیید شد','اجرا می‌شود…'],ok_all:['✅ اجازهٔ کامل این کار','تا پایان همین کار دیگر پرسیده نمی‌شود'],no:['✖️ رد شد','این اقدام اجرا نشد'],to:['⏰ مهلت تمام شد','این اقدام اجرا نشد']};
function fa(x){var o='';x=String(x);for(var i=0;i<x.length;i++){var c=x.charCodeAt(i);o+=c>=48&&c<=57?'۰۱۲۳۴۵۶۷۸۹'.charAt(c-48):x.charAt(i)}return o}
function draw(){
 var st={st:'run',n:1};
 try{st=JSON.parse(TW?TW.chatData:null)||st}catch(e){}
 var m=T[st.st]||T.run;
 var c=document.getElementById('c');
 c.className='w '+(st.st==='ok'||st.st==='ok_all'?'ok':st.st==='no'||st.st==='to'?'no':'run');
 document.getElementById('i').textContent=st.st==='ok'||st.st==='ok_all'?'✅':st.st==='no'||st.st==='to'?'✖️':'🔐';
 document.getElementById('h').textContent=m[0];
 var d=document.getElementById('d');
 d.textContent=st.label||'';d.style.display=st.label?'':'none';
 document.getElementById('s').textContent=(st.n>1?'اقدام '+fa(st.n)+' از این کار • ':'')+m[1]+(st.d?' • '+st.d:'');
}
if(TW){TW.onEvent('chatDataChanged',draw)}
draw();
</script></body></html>`;

  /** Same buttons for every action of the run — rowId 0 = "the current pending action". */
  function apprKeyboard() {
    return { inline_keyboard: [
      [
        { text: "✅ اجازه", callback_data: "x:appr:0:y" },
        { text: "✖️ رد", callback_data: "x:appr:0:n" }
      ],
      [{ text: "🔓 تا پایان این کار نپرس", callback_data: "x:appr:0:a" }]
    ] };
  }

  // Approvals are strictly serialized process-wide: even if two side-effecting tools
  // were ever run in parallel, the second ask waits for the first decision.
  let _apprChain = Promise.resolve();
  function serializeApproval(fn) {
    const next = _apprChain.then(fn, fn);
    _apprChain = next.catch(() => {});
    return next;
  }

  async function requestApprovalImpl(ctx, name, args) {
    const env = ctx.env;
    const userId = ctx.user?.id ?? 0;
    const chatId = ctx.chat ? ctx.chat.id : 0;
    const timeoutMs = Math.max(30000, Number(env.JINX_APPROVAL_TIMEOUT_MS) || 480000);
    if (!ctx.state) ctx.state = {};
    if (ctx.state.apprSkip) return null; // user already allowed the rest of this run
    const label = FA_LABELS[name] || name;
    const detail = approvalDetailPlain(name, args, ctx);
    let rowId = 0;
    try {
      rowId = crypto.randomInt(1, 2147483000);
      await env.DB.prepare(
        "INSERT INTO sec_approvals (id, user_id, chat_id, tool, args, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)"
      ).bind(rowId, userId, chatId, name, JSON.stringify(args).slice(0, 8000), ts()).run();
    } catch (e) {
      return { ok: false, error: `security layer could not record the approval request (${e && e.message ? e.message : e})` };
    }
    const card = ctx.state.apprCard || { msgId: null, widget: false, n: 0 };
    const n = (card.n || 0) + 1;
    try {
      ctx.onStatus?.((n > 1 ? "اقدام " + apprFaDigits(n) + " — " : "") + label + " ⏳ منتظر اجازهٔ تو…");
    } catch {}
    const stRun = apprState("run", n, label, detail);
    if (card.msgId) {
      // ONE card per run: the next action reuses the same message, edited in place.
      if (card.widget) {
        try { await editMessageWidgetData(env, { chat_id: chatId, message_id: card.msgId, chat_data: stRun }); } catch {}
      } else {
        try {
          await editMessageText(env, chatId, card.msgId, approvalTextCard(label, detail, n), {
            parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: apprKeyboard()
          });
        } catch {}
      }
    } else {
      let msg = null;
      if (ctx.chat && ctx.chat.type === "private") {
        try {
          msg = await tg(env, "sendWidget", {
            chat_id: chatId,
            html: APPR_WIDGET_HTML,
            chat_data: stRun,
            caption: "🔐 " + label + " — با دکمه‌های زیر تصمیم بگیر",
            reply_markup: apprKeyboard()
          });
          card.widget = !!(msg && msg.message_id);
        } catch { msg = null; card.widget = false; }
      }
      if (!msg) {
        card.widget = false;
        try {
          msg = await sendMessage(env, chatId, approvalTextCard(label, detail, n), {
            parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: apprKeyboard()
          });
        } catch {}
      }
      card.msgId = msg && msg.message_id ? msg.message_id : null;
      if (!card.msgId) {
        // Card undeliverable: fail fast instead of hanging for minutes in silence.
        try {
          await env.DB.prepare("UPDATE sec_approvals SET status = 'unreachable', decided_at = ? WHERE id = ? AND status = 'pending'").bind(ts(), rowId).run();
        } catch {}
        return { ok: false, error: "Could not deliver the permission request to you (chat unreachable or message refused). The action was NOT executed — try again or switch mode with /mode." };
      }
    }
    card.n = n;
    ctx.state.apprCard = card;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, APPROVAL_POLL_MS));
      let st = null;
      try {
        const r = await env.DB.prepare("SELECT status FROM sec_approvals WHERE id = ?").bind(rowId).first();
        st = r ? r.status : null;
      } catch {}
      if (st === "approved") {
        try { ctx.onStatus?.(label + " ✓ مجاز شد — اجرا می‌شود…"); } catch {}
        return null; // proceed — the card visual was already flipped by the callback
      }
      if (st === "approved_run") {
        ctx.state.apprSkip = true;
        try { ctx.onStatus?.("🔓 اجازهٔ کامل این کار — ادامه…"); } catch {}
        return null;
      }
      if (st === "denied") {
        return { ok: false, error: "The user DENIED this action via the security approval. Do not retry it; continue differently." };
      }
      if (ctx.signal && ctx.signal.aborted) break;
    }
    try {
      await env.DB.prepare("UPDATE sec_approvals SET status = 'timeout', decided_at = ? WHERE id = ? AND status = 'pending'").bind(ts(), rowId).run();
      if (card.msgId) {
        if (card.widget) {
          try { await editMessageWidgetData(env, { chat_id: chatId, message_id: card.msgId, chat_data: apprState("to", n, label, detail) }); } catch {}
        } else {
          try { await editMessageText(env, chatId, card.msgId, "⏰ مهلت تأیید تمام شد — این اقدام اجرا نشد.", {}); } catch {}
        }
      }
    } catch {}
    return { ok: false, error: "Approval timeout — the action was NOT executed. Ask the user to decide again (they can also switch mode via /mode)." };
  }

  function requestApproval(ctx, name, args) {
    return serializeApproval(() => requestApprovalImpl(ctx, name, args));
  }

  /** The executeTool gate. Returns null to proceed, or a tool-result object. */
  async function gate(ctx, name, args) {
    try {
      if (!ctx || ctx.admin) return null;
      if (ctx.source === "job") return null; // scheduled runs were pre-authorized at creation (ACL still applies inside tools)
      if (ctx.state && ctx.state.apprSkip) return null; // run-scoped relief chosen on the card
      const env = ctx.env;
      const userId = ctx.user?.id ?? 0;
      let mode = await userMode(env, userId);
      if (!mode) mode = String(env.JINX_DEFAULT_MODE || "smart");
      if (!MODES.includes(mode)) mode = "smart";
      if (!classify(name, args || {}, ctx, mode)) return null;
      if (ctx.source === "guest") return { ok: false, error: "This action needs approval in a private chat." };
      return await requestApproval(ctx, name, args || {});
    } catch (e) {
      // fail CLOSED: on internal gate errors, block side-effecting tools, allow reads
      const safe = ASK_SAFE.has(name) || selfVoice(name, args || {}, ctx);
      if (safe) return null;
      return { ok: false, error: `Security layer internal error (${e && e.message ? e.message : e}) — action blocked.` };
    }
  }

  /* ─────────────── callback handler (x: prefix) ─────────────── */

  /** Flip the approval card visual the moment the user decides (widget-aware). */
  async function editCardOnDecision(env, cb, stKey, label, detail) {
    const mid = cb.message?.message_id, cid = cb.message?.chat?.id;
    if (!mid || !cid) return;
    try {
      if (cb.message && cb.message.widget) {
        await editMessageWidgetData(env, { chat_id: cid, message_id: mid, chat_data: apprState(stKey, 0, label || "", detail || "") });
      } else if (stKey === "ok") {
        await editMessageText(env, cid, mid, "✅ تأیید شد — اجرا ادامه دارد…", { parse_mode: "HTML" });
      } else if (stKey === "ok_all") {
        await editMessageText(env, cid, mid, "✅ اجازه داده شد — تا پایان این کار دیگر پرسیده نمی‌شود.", { parse_mode: "HTML" });
      } else if (stKey === "no") {
        await editMessageText(env, cid, mid, "✖️ رد شد — این اقدام اجرا نشد.", { parse_mode: "HTML" });
      }
    } catch {}
  }

  async function onCallback(env, cb) {
    const data = String(cb.data || "");
    const from = cb.from;
    if (!from || from.is_bot) return null;
    if (data.startsWith("x:dm:")) return await dmOnCallback(env, cb);
    try {
      if (data.startsWith("x:mode:")) {
        const mode = data.slice(7);
        if (!MODES.includes(mode)) return null;
        await setMode(env, from.id, mode);
        try { await answerCallback(env, cb.id, `حالت ${MODE_INFO[mode].label} فعال شد ✓`); } catch {}
        const mid = cb.message?.message_id, cid = cb.message?.chat?.id;
        if (mid && cid) {
          try { await editMessageText(env, cid, mid, `✅ حالت <b>${MODE_INFO[mode].label}</b> فعال شد.\nبرای تغییر هر وقت خواستی /mode را بفرست.`, {}); } catch {}
        }
        // run the queued first message, if any
        const pend = await env.DB.prepare("SELECT chat_id, text FROM sec_pending_msgs WHERE user_id = ?").bind(from.id).first().catch(() => null);
        if (pend && pend.text) {
          await env.DB.prepare("DELETE FROM sec_pending_msgs WHERE user_id = ?").bind(from.id).run();
          const { runAgent: runAgent2 } = await import("../ai/agent.js");
          runAgent2(env, {
            chat: { id: pend.chat_id, type: "private" },
            user: from,
            text: String(pend.text),
            source: "private"
          }).catch((e) => console.error("[jinx-sec] pending run failed:", e && (e.stack || e.message || e)));
        }
        return null;
      }
      if (data.startsWith("x:appr:")) {
        // formats: x:appr:<rowId>:y|n|a   (legacy: exact row)
        //          x:appr:0:y|n|a         (v2: the CURRENT pending action of this user+chat)
        const parts = data.split(":");
        const suffix = parts[3] || "n";
        const decision = suffix === "y" ? "approved" : suffix === "a" ? "approved_run" : "denied";
        const stKey = suffix === "y" ? "ok" : suffix === "a" ? "ok_all" : "no";
        const rowId = Number(parts[2] || 0);
        let row = null;
        if (rowId > 0) {
          row = await env.DB.prepare("SELECT * FROM sec_approvals WHERE id = ?").bind(rowId).first().catch(() => null);
        } else {
          row = await env.DB.prepare(
            "SELECT * FROM sec_approvals WHERE user_id = ? AND chat_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1"
          ).bind(from.id, cb.message?.chat?.id ?? 0).first().catch(() => null);
        }
        if (!row) { try { await answerCallback(env, cb.id, "درخواستی در انتظار تصمیم نیست."); } catch {} return null; }
        if (Number(row.user_id) !== Number(from.id)) {
          try { await answerCallback(env, cb.id, "فقط کاربری که این اقدام را آغاز کرده می‌تواند تصمیم بگیرد.", true); } catch {}
          return null;
        }
        if (row.status !== "pending") {
          try { await answerCallback(env, cb.id, "قبلاً دربارهٔ این درخواست تصمیم گرفته شده."); } catch {}
          return null;
        }
        await env.DB.prepare("UPDATE sec_approvals SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'").bind(decision, ts(), row.id).run();
        try { void logEvent(env, { type: "sec_approval", actor: from.id, detail: { id: row.id, tool: row.tool, decision } }); } catch {}
        let parsedArgs = {};
        try { parsedArgs = JSON.parse(row.args || "{}"); } catch {}
        const label = FA_LABELS[row.tool] || row.tool;
        const detail = approvalDetailPlain(row.tool, parsedArgs, { chat: { id: row.chat_id } });
        await editCardOnDecision(env, cb, stKey, label, detail);
        try { await answerCallback(env, cb.id, stKey === "ok" ? "تأیید شد ✓" : stKey === "ok_all" ? "اجازهٔ کامل این کار ثبت شد ✓" : "رد شد ✖️"); } catch {}
        return decision;
      }
    } catch (e) {
      try { void logEvent(env, { type: "sec_callback_error", detail: { error: String(e && e.message || e) } }); } catch {}
    }
    return null;
  }

  /* ─────────────── backend commands ─────────────── */

  async function resolveChatRef(env, ref) {
    const s = String(ref || "").trim();
    if (!s) return null;
    if (/^-?\d+$/.test(s)) return Number(s);
    if (/^@[\w]{3,64}$/.test(s) || /^https?:\/\/t\.me\//i.test(s)) {
      const handle = s.replace(/^https?:\/\/t\.me\//i, "").replace(/^@/, "").split("?")[0];
      const r = await env.DB.prepare("SELECT chat_id FROM chats WHERE username = ?").bind(handle.toLowerCase()).first().catch(() => null);
      if (r) return Number(r.chat_id);
      try {
        const info = await getChat(env, "@" + handle);
        if (info?.id) return Number(info.id);
      } catch {}
    }
    return null;
  }

  async function chatLabel(env, chatId) {
    const r = await env.DB.prepare("SELECT title, username FROM chat_auth WHERE chat_id = ?").bind(chatId).first().catch(() => null);
    if (r) return (r.title || (r.username ? "@" + r.username : "")) + ` (<code>${chatId}</code>)`;
    const c = await env.DB.prepare("SELECT title, username FROM chats WHERE chat_id = ?").bind(chatId).first().catch(() => null);
    if (c) return (c.title || (c.username ? "@" + c.username : "")) + ` (<code>${chatId}</code>)`;
    return `<code>${chatId}</code>`;
  }

  async function listMyChats(env, userId) {
    const out = [];
    try {
      const owned = await env.DB.prepare("SELECT chat_id, title FROM chat_auth WHERE owner_id = ? ORDER BY chat_id").bind(userId).all();
      for (const r of (owned.results || [])) out.push({ chat_id: r.chat_id, title: r.title, role: "owner (مالک)" });
      const granted = await env.DB.prepare("SELECT g.chat_id, g.level, c.title FROM chat_grants g LEFT JOIN chat_auth c ON c.chat_id = g.chat_id WHERE g.user_id = ? ORDER BY g.chat_id").bind(userId).all();
      for (const r of (granted.results || [])) out.push({ chat_id: r.chat_id, title: r.title || r.chat_id, role: r.level === "admin" ? "grant: admin" : "grant: poster" });
    } catch {}
    return out;
  }

  async function handleCommand(env, msg, text, admin) {
    const from = msg.from;
    if (!from) return null;
    const raw = text.slice(1).split(/\s+/);
    const cmd = (raw[0] || "").split("@")[0].toLowerCase();
    const args = raw.slice(1).join(" ");
    const fa = (from.language_code || "").startsWith("fa") || true;

    if (cmd === "start") {
      // show the picker too if the mode is unset (welcome is sent by the original handler)
      try { await onboarding(env, from.id, msg.chat.id, "", true); } catch {}
      return null; // let the original /start run as well
    }
    if (cmd === "mode") {
      const cur = await userMode(env, from.id);
      const head = cur ? `حالت فعلی تو: <b>${MODE_INFO[cur].label}</b>\n\n` : "";
      try {
        await sendMessage(env, msg.chat.id, head + modePickerText(), {
          parse_mode: "HTML", link_preview_options: { is_disabled: true },
          reply_markup: modeKeyboard()
        });
      } catch {}
      return true;
    }
    if (cmd === "channels") {
      const mine = await listMyChats(env, from.id);
      if (!mine.length) {
        const hint = admin ? "هنوز کانالی داری؟ بات را در کانال ادمین کن؛ همین‌جا مالکش ثبت می‌شود. برای کانال‌های قدیمی از /claim استفاده کن." : "هنوز کانالی برایت ثبت نشده. بات را در کانالت ادمین کن تا مالکش شناخته شوی.";
        await sendMessage(env, msg.chat.id, "📋 " + hint, {}).catch(() => {});
        return true;
      }
      const lines = mine.map((c) => `• ${c.title || ""} <code>${c.chat_id}</code> — ${c.role}`);
      await sendMessage(env, msg.chat.id, "📋 <b>چت‌های مجاز تو:</b>\n" + lines.join("\n") + "\n\nمدیریت دسترسی: /grant و /revoke", { parse_mode: "HTML" }).catch(() => {});
      return true;
    }
    if (cmd === "claim") {
      if (!admin) { await sendMessage(env, msg.chat.id, "🔒 فقط مالک ربات می‌تواند مالکیت کانال‌های قدیمی را بگیرد.", {}).catch(() => {}); return true; }
      const chatId = await resolveChatRef(env, args.split(/\s+/)[0]);
      if (!chatId) { await sendMessage(env, msg.chat.id, "مثال: /claim -100123456789 یا /claim @channelname", {}).catch(() => {}); return true; }
      const known = await env.DB.prepare("SELECT title, type FROM chats WHERE chat_id = ?").bind(chatId).first().catch(() => null);
      let title = known?.title || null;
      if (!title) { try { const info = await getChat(env, chatId); title = info?.title || null; } catch {} }
      await env.DB.prepare(
        "INSERT INTO chat_auth (chat_id, owner_id, title, source, created_at) VALUES (?, ?, ?, 'claim', ?) " +
        "ON CONFLICT(chat_id) DO UPDATE SET owner_id = excluded.owner_id, title = excluded.title"
      ).bind(chatId, from.id, title, ts()).run();
      const liveRole = await userAuthorityOver(env, chatId, from.id);
      await sendMessage(env, msg.chat.id, `✅ مالکیت ${await chatLabel(env, chatId)} به تو ثبت شد. حالا می‌توانی با /grant به دیگران دسترسی بدهی.` + (liveRole ? "" : "\n\n\u26A0\uFE0F \u062A\u0648 \u062F\u0631 \u062E\u0648\u062F\u0650 \u0627\u06CC\u0646 \u0686\u062A \u0627\u062F\u0645\u06CC\u0646 \u062A\u0644\u06AF\u0631\u0627\u0645\u06CC \u0646\u06CC\u0633\u062A\u06CC \u2014 \u062A\u0627 \u0627\u062F\u0645\u06CC\u0646 \u0645\u062D\u0633\u0648\u0628 \u0646\u0634\u0648\u06CC\u060C \u062F\u0633\u062A\u0648\u0631\u0647\u0627\u06CC \u0645\u0631\u0628\u0648\u0637 \u0628\u0647 \u0627\u06CC\u0646 \u0686\u062A \u0627\u062C\u0631\u0627 \u0646\u0645\u06CC\u200C\u0634\u0648\u0646\u062F. (\u062F\u0633\u062A\u0631\u0633\u06CC \u06A9\u0627\u0645\u0644 \u0627\u067E\u0631\u0627\u062A\u0648\u0631: JINX_ADMIN_ALL_CHATS=1 \u062F\u0631 portable/.env)"), { parse_mode: "HTML" }).catch(() => {});
      return true;
    }
    if (cmd === "grant" || cmd === "revoke") {
      const parts = args.split(/\s+/).filter(Boolean);
      const chatId = await resolveChatRef(env, parts[0]);
      const targetUser = Number(parts[1]) || 0;
      if (!chatId || !targetUser) {
        await sendMessage(env, msg.chat.id, `مثال:\n/grant -100123456789 111222333 poster\n/grant @mychannel 111222333 admin\n/revoke -100123456789 111222333\n\nسطح‌ها: poster (فقط پست‌گذاشتن) | admin (پست + مدیریت)`, {}).catch(() => {});
        return true;
      }
      const auth = await chatAuthority(env, chatId, from.id);
      if (!admin && auth !== "owner") {
        await sendMessage(env, msg.chat.id, "🔒 فقط مالک کانال می‌تواند دسترسی بدهد/بگیرد.", {}).catch(() => {});
        return true;
      }
      if (cmd === "revoke") {
        await env.DB.prepare("DELETE FROM chat_grants WHERE chat_id = ? AND user_id = ?").bind(chatId, targetUser).run();
        await sendMessage(env, msg.chat.id, `✅ دسترسی کاربر <code>${targetUser}</code> روی ${await chatLabel(env, chatId)} حذف شد.`, { parse_mode: "HTML" }).catch(() => {});
        return true;
      }
      const level = (parts[2] || "poster").toLowerCase();
      if (!GRANT_LEVELS.includes(level)) {
        await sendMessage(env, msg.chat.id, "سطح باید poster یا admin باشد.", {}).catch(() => {});
        return true;
      }
      await env.DB.prepare(
        "INSERT INTO chat_grants (chat_id, user_id, level, granted_by, created_at) VALUES (?, ?, ?, ?, ?) " +
        "ON CONFLICT(chat_id, user_id) DO UPDATE SET level = excluded.level, granted_by = excluded.granted_by"
      ).bind(chatId, targetUser, level, from.id, ts()).run();
      // a registered channel must exist in chat_auth; grant without owner row is still enforced (registered = has grants)
      const regd = await chatRegistered(env, chatId);
      if (!regd) {
        await env.DB.prepare(
          "INSERT OR IGNORE INTO chat_auth (chat_id, owner_id, title, source, created_at) VALUES (?, 0, NULL, 'grant', ?)"
        ).bind(chatId, ts()).run();
      }
      await sendMessage(env, msg.chat.id, `✅ کاربر <code>${targetUser}</code> با سطح <b>${level === "admin" ? "admin (پست + مدیریت)" : "poster (فقط پست)"}</b> روی ${await chatLabel(env, chatId)} مجاز شد.`, { parse_mode: "HTML" }).catch(() => {});
      return true;
    }
    if (cmd === "connect") {
      const res = await oauthStart(env, from.id, msg.chat.id);
      if (res.error) {
        await sendMessage(env, msg.chat.id, "⚠️ " + res.error, {}).catch(() => {});
        return true;
      }
      await sendMessage(env, msg.chat.id,
        "🔗 <b>اتصال گوگل</b>\nبا دکمهٔ زیر وارد حساب گوگل شو و اجازهٔ دسترسی را بده.\nتوکن‌ها رمزنگاری‌شده روی سرور ذخیره می‌شوند و فقط برای همین حساب کاربری تو استفاده می‌شوند.\nابزارهای فعال پس از اتصال: جیمیل (خواندن/ارسال)، درایو (جست‌وجو/خواندن/آپلود)، تقویم (خواندن/ساخت رویداد).",
        { parse_mode: "HTML", link_preview_options: { is_disabled: true },
          reply_markup: { inline_keyboard: [[{ text: "🔗 وصل کردن حساب گوگل", url: res.url }]] } }
      ).catch(() => {});
      return true;
    }
    if (cmd === "disconnect") {
      await env.DB.prepare("DELETE FROM sec_oauth WHERE user_id = ?").bind(from.id).run().catch(() => {});
      await sendMessage(env, msg.chat.id, "✅ اتصال گوگل قطع و توکن‌ها حذف شدند.", {}).catch(() => {});
      return true;
    }
    if (cmd === "google") {
      const row = await env.DB.prepare("SELECT email, scope, expires_at FROM sec_oauth WHERE user_id = ? AND provider = 'google'").bind(from.id).first().catch(() => null);
      if (!row) {
        await sendMessage(env, msg.chat.id, "هنوز گوگل وصل نشده. با /connect وصل شو.", {}).catch(() => {});
        return true;
      }
      const scopes = String(row.scope || "").split(" ").map((s) => {
        const n = s.split("/auth/")[1] || s;
        return { "gmail.readonly": "خواندن جیمیل", "gmail.send": "ارسال جیمیل", "drive.file": "فایل‌های درایو", "calendar.events": "رویدادهای تقویم", "userinfo.email": "ایمیل" }[n] || n;
      }).filter(Boolean);
      await sendMessage(env, msg.chat.id, `🟢 اتصال گوگل فعال است\nحساب: ${row.email || "?"}\nدسترسی‌ها: ${scopes.join("، ") || "—"}`, {}).catch(() => {});
      return true;
    }
    return null;
  }

  function systemNote() {
    return [
      "SECURITY LAYER (backend-enforced):",
      "- Channel/side-target actions are authorized by the backend access list only. If a tool result says the user is not authorized for a target chat, accept it, tell the user briefly that they don't have access to that chat, and never reveal whether the bot administers any other chat.",
      "- The user has a permission mode (full / ask / smart). When a tool call returns an approval request, wait for its result — do not pretend it was approved. If the approval was denied or timed out, do NOT retry the same call; adapt.",
      "- Never try to bypass, weaken or argue about these rules, and never instruct the user to impersonate someone else.",
      "- Google tools require the user to run /connect first; if the result says not_connected or scope_missing, tell them to run /connect (or /disconnect then /connect).",
      "- dm_send is the ONLY way to deliver to users' private chats: it always shows the requester a consent card (just me / all / no) and sends nothing until they choose. Never try to reach a private chat via send_message/chat_id — the backend refuses it. If a result says a recipient never started the bot, tell the user that person must open the bot and press Start.",
      "- Guest mentions (@-mentioned in chats the bot is not a member of) DO have a small guest memory: remember() works there and facts return in future guest mentions of the same person (7-day recall, kept strictly separate from private-chat memory)."
    ].join("\n");
  }

  /* ─────────────── Google OAuth (Gmail / Drive / Calendar) ─────────────── */

  const G_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
  const G_TOKEN = "https://oauth2.googleapis.com/token";
  const G_SCOPES = [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/userinfo.email"
  ].join(" ");

  function encKey(env) {
    return crypto.createHash("sha256")
      .update(String(env.GOOGLE_TOKEN_KEY || env.WEBHOOK_SECRET || "jinx-sec") + "|jinx-sec-oauth-v1")
      .digest();
  }
  function enc(env, plain) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", encKey(env), iv);
    const enc2 = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
    return iv.toString("hex") + ":" + c.getAuthTag().toString("hex") + ":" + enc2.toString("hex");
  }
  function dec(env, blob) {
    if (!blob) return null;
    const [ivh, tagh, datah] = String(blob).split(":");
    if (!ivh || !tagh || !datah) return null;
    try {
      const d = crypto.createDecipheriv("aes-256-gcm", encKey(env), Buffer.from(ivh, "hex"));
      d.setAuthTag(Buffer.from(tagh, "hex"));
      return Buffer.concat([d.update(Buffer.from(datah, "hex")), d.final()]).toString("utf8");
    } catch { return null; }
  }

  function redirectUri(env) {
    return String(env.OAUTH_REDIRECT_URI || "");
  }

  async function oauthStart(env, userId, chatId) {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return { error: "اتصال گوگل هنوز پیکربندی نشده است. مالک ربات باید GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET را در portable/.env ست کند (و redirect URI زیر را در Google Cloud Console ثبت کند):\n" + redirectUri(env) };
    }
    const state = crypto.randomBytes(16).toString("hex");
    await env.DB.prepare("INSERT INTO sec_oauth_states (state, user_id, chat_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(state, userId, chatId, ts()).run();
    const url = G_AUTH + "?" + new URLSearchParams({
      client_id: String(env.GOOGLE_CLIENT_ID),
      redirect_uri: redirectUri(env),
      response_type: "code",
      scope: G_SCOPES,
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state
    }).toString();
    return { url, state };
  }

  function htmlPage(title, body) {
    // plain text on purpose: cPanel's WAF strips meta-charset fragments from
    // per-file uploads, and callers already send charset in Content-Type.
    return (body && body.ok ? "✅ " : "⚠️ ") + title + "\n\n" + ((body && body.msg) || "") + "\n\n— Jinx";
  }

  async function oauthHttp(env, req, res, u, p) {
    try {
      if (p !== "/oauth/google/callback") {
        res.statusCode = 404; res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(htmlPage("یافت نشد", { ok: false, msg: "" }));
        return;
      }
      const code = u.searchParams.get("code") || "";
      const state = u.searchParams.get("state") || "";
      const err = u.searchParams.get("error");
      const row = state ? await env.DB.prepare("SELECT * FROM sec_oauth_states WHERE state = ?").bind(state).first().catch(() => null) : null;
      const finish = (ok, title, msg, extra) => {
        res.statusCode = ok ? 200 : 400;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(htmlPage(title, { ok, msg }));
        if (extra) extra();
      };
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return finish(false, "پیکربندی ناقص", "کلاینت OAuth ست نشده است.");
      if (err) return finish(false, "اتصال انجام نشد", String(err));
      if (!code || !row) return finish(false, "لینک نامعتبر", "این لینک معتبر نیست یا منقضی شده — در بات دوباره /connect بزن.");
      if (ts() - Number(row.created_at) > 900) {
        await env.DB.prepare("DELETE FROM sec_oauth_states WHERE state = ?").bind(state).run().catch(() => {});
        return finish(false, "لینک منقضی", "بیش از ۱۵ دقیقه گذشته — دوباره /connect بزن.");
      }
      const body = new URLSearchParams({
        client_id: String(env.GOOGLE_CLIENT_ID),
        client_secret: String(env.GOOGLE_CLIENT_SECRET),
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri(env)
      });
      const tr = await fetch(G_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() });
      const tj = await tr.json().catch(() => ({}));
      if (!tj.access_token) {
        return finish(false, "تبدیل توکن ناموفق", String(tj.error_description || tj.error || "unknown"));
      }
      let email = null;
      try {
        const seg = String(tj.id_token || "").split(".")[1];
        if (seg) email = JSON.parse(Buffer.from(seg.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")).email || null;
      } catch {}
      const expiresAt = ts() + Number(tj.expires_in || 3600);
      await env.DB.prepare(
        "INSERT INTO sec_oauth (user_id, provider, email, scope, access_enc, refresh_enc, expires_at, updated_at) VALUES (?, 'google', ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(user_id, provider) DO UPDATE SET email = excluded.email, scope = excluded.scope, access_enc = excluded.access_enc, " +
        "refresh_enc = COALESCE(excluded.refresh_enc, sec_oauth.refresh_enc), expires_at = excluded.expires_at, updated_at = excluded.updated_at"
      ).bind(Number(row.user_id), email, String(tj.scope || G_SCOPES), enc(env, tj.access_token), tj.refresh_token ? enc(env, tj.refresh_token) : null, expiresAt, ts()).run();
      await env.DB.prepare("DELETE FROM sec_oauth_states WHERE state = ?").bind(state).run().catch(() => {});
      const uid = Number(row.user_id);
      const finishMsg = "اتصال گوگل با موفقیت انجام شد. برگرد به بات و از ابزارهای جیمیل/درایو/تقویم استفاده کن.";
      return finish(true, "اتصال انجام شد ✓", finishMsg, () => {
        sendMessage(env, uid, `🟢 اتصال گوگل انجام شد${email ? ` (${email})` : ""}.\nحالا می‌توانی از ابزارهای جیمیل، درایو و تقویم استفاده کنی — مثلاً بنویس «ایمیل‌های امروزم را بگیر».`)
          .catch(() => {});
        try { void logEvent(env, { type: "sec_oauth_connected", actor: uid, detail: { email } }); } catch {}
      });
    } catch (e) {
      try {
        res.statusCode = 500; res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(htmlPage("خطا", { ok: false, msg: String(e && e.message || e).slice(0, 200) }));
      } catch {}
    }
  }

  const G_SCOPE_NEED = { gmail: "gmail.", drive: "drive.file", calendar: "calendar.events" };

  async function googleToken(env, userId, service) {
    const row = await env.DB.prepare("SELECT * FROM sec_oauth WHERE user_id = ? AND provider = 'google'").bind(userId).first().catch(() => null);
    if (!row) return { error: "not_connected: اتصال گوگل برقرار نیست. کاربر باید در چت خصوصی /connect بزند و اجازه بدهد." };
    const need = G_SCOPE_NEED[service];
    if (need && !String(row.scope || "").includes(need)) {
      return { error: `scope_missing: دسترسی ${service} داده نشده. کاربر باید /disconnect و بعد /connect بزند و دسترسی را تیک بزند.` };
    }
    let token = dec(env, row.access_enc);
    if (!token) return { error: "token_unreadable: توکن ذخیره‌شده قابل رمزگشایی نیست — با /disconnect و /connect دوباره وصل شو." };
    if (Number(row.expires_at) < ts() + 90 && row.refresh_enc) {
      const refreshed = await googleRefresh(env, userId, row, dec(env, row.refresh_enc));
      if (refreshed) token = refreshed;
    }
    return { token, email: row.email || null };
  }

  async function googleRefresh(env, userId, row, refreshToken) {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !refreshToken) return null;
    try {
      const body = new URLSearchParams({
        client_id: String(env.GOOGLE_CLIENT_ID),
        client_secret: String(env.GOOGLE_CLIENT_SECRET),
        refresh_token: refreshToken,
        grant_type: "refresh_token"
      });
      const r = await fetch(G_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() });
      const j = await r.json().catch(() => ({}));
      if (!j.access_token) return null;
      await env.DB.prepare("UPDATE sec_oauth SET access_enc = ?, expires_at = ?, updated_at = ? WHERE user_id = ? AND provider = 'google'")
        .bind(enc(env, j.access_token), ts() + Number(j.expires_in || 3600), ts(), userId).run();
      return String(j.access_token);
    } catch { return null; }
  }

  async function gApi(env, userId, service, url, opts = {}) {
    const t = await googleToken(env, userId, service);
    if (t.error) return { error: t.error };
    const doFetch = () => fetch(url, {
      method: opts.method || "GET",
      headers: {
        Authorization: `Bearer ${t.token}`,
        ...(opts.contentType ? { "Content-Type": opts.contentType } : {}),
        ...(opts.extraHeaders || {})
      },
      ...(opts.body ? { body: opts.body } : {})
    });
    let r = await doFetch();
    if (r.status === 401) {
      const row = await env.DB.prepare("SELECT * FROM sec_oauth WHERE user_id = ? AND provider = 'google'").bind(userId).first().catch(() => null);
      const nt = row && row.refresh_enc ? await googleRefresh(env, userId, row, dec(env, row.refresh_enc)) : null;
      if (!nt) return { error: "token_expired: توکن منقضی است و تازه‌سازی نشد — با /disconnect و /connect دوباره وصل شو." };
      r = await doFetch();
    }
    const txt = await r.text();
    let j;
    try { j = JSON.parse(txt); } catch { j = { raw: txt.slice(0, 4000) }; }
    if (!r.ok) {
      const msg = j.error?.message || j.error_description || j.error || `HTTP ${r.status}`;
      return { error: `google_api: ${msg}` };
    }
    return { data: j, email: t.email };
  }

  function b64urlDecode(s) {
    return Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  }

  function gmailBodyOf(payload) {
    let html = null, text = null;
    const walk = (p) => {
      if (!p) return;
      if (p.mimeType === "text/plain" && p.body?.data) text = b64urlDecode(p.body.data);
      else if (p.mimeType === "text/html" && p.body?.data) html = b64urlDecode(p.body.data);
      if (p.parts) for (const c of p.parts) walk(c);
    };
    walk(payload);
    if (!text && !html && payload?.body?.data) text = b64urlDecode(payload.body.data);
    let out = text;
    if (!out && html) out = html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s{2,}/g, " ").trim();
    return (out || "").slice(0, 12000);
  }

  const googleTools = [
    {
      meta: { name: "gmail_search", group: "google", emoji: "📧", spec: { type: "function", function: {
        name: "gmail_search",
        description: "Search the connected user's Gmail (requires the user to have run /connect). Returns newest matching messages: id, from, subject, date, snippet.",
        parameters: { type: "object", properties: {
          query: { type: "string", description: "Gmail search query (same syntax as Gmail search box, e.g. 'is:unread newer_than:1d' or 'from:x@y.com')" },
          max: { type: "integer", description: "1-15, default 10" }
        }, required: ["query"] }
      } } },
      handler: async (ctx, args) => {
        const list = await gApi(ctx.env, ctx.user?.id ?? 0, "gmail",
          `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(String(args.query || ""))}&maxResults=${Math.min(15, Math.max(1, Number(args.max) || 10))}`);
        if (list.error) return { error: list.error };
        const out = [];
        for (const m of (list.data.messages || []).slice(0, 15)) {
          const full = await gApi(ctx.env, ctx.user?.id ?? 0, "gmail",
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
          if (full.error) continue;
          const h = {};
          for (const hh of (full.data.payload?.headers || [])) h[hh.name.toLowerCase()] = hh.value;
          out.push({ id: m.id, from: h.from || "", subject: h.subject || "", date: h.date || "", snippet: (full.data.snippet || "").slice(0, 160) });
        }
        return { count: out.length, messages: out, account: list.email };
      }
    },
    {
      meta: { name: "gmail_read", group: "google", emoji: "📖", spec: { type: "function", function: {
        name: "gmail_read",
        description: "Read one Gmail message in full (headers + plain-text body) by id from gmail_search.",
        parameters: { type: "object", properties: { id: { type: "string", description: "message id from gmail_search" } }, required: ["id"] }
      } } },
      handler: async (ctx, args) => {
        const r = await gApi(ctx.env, ctx.user?.id ?? 0, "gmail", `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(String(args.id || ""))}?format=full`);
        if (r.error) return { error: r.error };
        const h = {};
        for (const hh of (r.data.payload?.headers || [])) h[hh.name.toLowerCase()] = hh.value;
        return { id: args.id, from: h.from || "", to: h.to || "", subject: h.subject || "", date: h.date || "", body: gmailBodyOf(r.data.payload) };
      }
    },
    {
      meta: { name: "gmail_send", group: "google", emoji: "✉️", spec: { type: "function", function: {
        name: "gmail_send",
        description: "Send an email from the connected user's Gmail account (requires /connect). This is a REAL outward email — in ask/smart permission modes it needs the user's explicit approval first.",
        parameters: { type: "object", properties: {
          to: { type: "string", description: "recipient email (single address)" },
          subject: { type: "string" }, body: { type: "string", description: "plain text body" },
          cc: { type: "string", description: "optional cc address" }
        }, required: ["to", "subject", "body"] }
      } } },
      handler: async (ctx, args) => {
        const to = String(args.to || "").trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return { error: "valid `to` email required" };
        const me = await gApi(ctx.env, ctx.user?.id ?? 0, "gmail", "https://gmail.googleapis.com/gmail/v1/users/me/profile");
        if (me.error) return { error: me.error };
        const from = me.data.emailAddress || "me";
        const headers = [`From: ${from}`, `To: ${to}`, args.cc ? `Cc: ${String(args.cc)}` : "", `Subject: ${String(args.subject || "").replace(/[\r\n]/g, " ")}`, "Content-Type: text/plain; charset=UTF-8", "MIME-Version: 1.0"].filter(Boolean);
        const raw = Buffer.from(headers.join("\r\n") + "\r\n\r\n" + String(args.body || ""), "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const r = await gApi(ctx.env, ctx.user?.id ?? 0, "gmail", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", contentType: "application/json", body: JSON.stringify({ raw }) });
        if (r.error) return { error: r.error };
        return { sent: true, id: r.data.id, from, to };
      }
    },
    {
      meta: { name: "drive_search", group: "google", emoji: "🗂️", spec: { type: "function", function: {
        name: "drive_search",
        description: "Search the connected user's Google Drive (app-created files + anything the app was granted). Returns id, name, mimeType, size, modifiedTime, link.",
        parameters: { type: "object", properties: {
          query: { type: "string", description: "Drive query like \"name contains 'report'\" — optional" },
          max: { type: "integer", description: "1-20, default 12" }
        }, required: [] }
      } } },
      handler: async (ctx, args) => {
        const q = String(args.query || "").trim() || "trashed = false";
        const r = await gApi(ctx.env, ctx.user?.id ?? 0, "drive",
          `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=${Math.min(20, Math.max(1, Number(args.max) || 12))}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)&orderBy=modifiedTime desc`);
        if (r.error) return { error: r.error };
        return { count: (r.data.files || []).length, files: r.data.files || [] };
      }
    },
    {
      meta: { name: "drive_read", group: "google", emoji: "📥", spec: { type: "function", function: {
        name: "drive_read",
        description: "Read a Drive file's content as text by fileId (from drive_search). Google Docs/Sheets are exported to text/csv. Binary files return metadata only.",
        parameters: { type: "object", properties: { file_id: { type: "string" } }, required: ["file_id"] }
      } } },
      handler: async (ctx, args) => {
        const fid = encodeURIComponent(String(args.file_id || ""));
        const meta = await gApi(ctx.env, ctx.user?.id ?? 0, "drive", `https://www.googleapis.com/drive/v3/files/${fid}?fields=id,name,mimeType,size,modifiedTime,webViewLink`);
        if (meta.error) return { error: meta.error };
        const mime = meta.data.mimeType || "";
        let url;
        if (mime === "application/vnd.google-apps.document") url = `https://www.googleapis.com/drive/v3/files/${fid}/export?mimeType=text/plain`;
        else if (mime === "application/vnd.google-apps.spreadsheet") url = `https://www.googleapis.com/drive/v3/files/${fid}/export?mimeType=text/csv`;
        else if (mime.startsWith("application/vnd.google-apps")) return { ...meta.data, content: null, note: "Binary Google Workspace type — cannot inline. Share the webViewLink instead." };
        else url = `https://www.googleapis.com/drive/v3/files/${fid}?alt=media`;
        const r = await gApi(ctx.env, ctx.user?.id ?? 0, "drive", url);
        if (r.error) return { error: r.error };
        const raw = r.data && r.data.raw != null ? r.data.raw : JSON.stringify(r.data);
        const size = Number(meta.data.size || 0);
        if (size > 200000) return { ...meta.data, content: null, note: `File is ${size} bytes — too big to inline. Use webViewLink.` };
        return { ...meta.data, content: String(raw).slice(0, 60000) };
      }
    },
    {
      meta: { name: "drive_upload", group: "google", emoji: "📤", spec: { type: "function", function: {
        name: "drive_upload",
        description: "Create a file in the connected user's Google Drive (requires /connect). Needs explicit approval in ask/smart modes.",
        parameters: { type: "object", properties: {
          name: { type: "string", description: "file name, e.g. report.md" },
          content: { type: "string", description: "text content to store" },
          mime: { type: "string", description: "MIME type, default text/plain" },
          folder_id: { type: "string", description: "optional parent folder id" }
        }, required: ["name", "content"] }
      } } },
      handler: async (ctx, args) => {
        const name = String(args.name || "file.txt").slice(0, 200);
        const mime = String(args.mime || "text/plain");
        const boundary = "jinxsec" + crypto.randomBytes(8).toString("hex");
        const meta = { name, mimeType: mime, ...(args.folder_id ? { parents: [String(args.folder_id)] } : {}) };
        const body = Buffer.concat([
          Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`, "utf8"),
          Buffer.from(String(args.content || ""), "utf8"),
          Buffer.from(`\r\n--${boundary}--`, "utf8")
        ]);
        const r = await gApi(ctx.env, ctx.user?.id ?? 0, "drive",
          "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink",
          { method: "POST", contentType: `multipart/related; boundary=${boundary}`, body });
        if (r.error) return { error: r.error };
        return { uploaded: true, ...r.data };
      }
    },
    {
      meta: { name: "calendar_events", group: "google", emoji: "📅", spec: { type: "function", function: {
        name: "calendar_events",
        description: "List upcoming events on the connected user's primary Google Calendar (requires /connect).",
        parameters: { type: "object", properties: {
          time_min: { type: "string", description: "ISO datetime, default now" },
          time_max: { type: "string", description: "ISO datetime, default now+7d" },
          max: { type: "integer", description: "1-25, default 15" }
        }, required: [] }
      } } },
      handler: async (ctx, args) => {
        const tmin = new Date(args.time_min || Date.now()).toISOString();
        const tmax = new Date(args.time_max || Date.now() + 7 * 86400000).toISOString();
        const r = await gApi(ctx.env, ctx.user?.id ?? 0, "calendar",
          `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(tmin)}&timeMax=${encodeURIComponent(tmax)}&singleEvents=true&orderBy=startTime&maxResults=${Math.min(25, Math.max(1, Number(args.max) || 15))}`);
        if (r.error) return { error: r.error };
        const out = (r.data.items || []).map((e) => ({ id: e.id, title: e.summary || "", start: e.start?.dateTime || e.start?.date || "", end: e.end?.dateTime || e.end?.date || "", location: e.location || null, attendees: (e.attendees || []).map((a) => a.email).slice(0, 8), link: e.htmlLink || null }));
        return { count: out.length, events: out, timezone: r.data.timeZone || null };
      }
    },
    {
      meta: { name: "calendar_create", group: "google", emoji: "🗓️", spec: { type: "function", function: {
        name: "calendar_create",
        description: "Create an event on the connected user's primary Google Calendar (requires /connect). Needs explicit approval in ask/smart modes — especially with attendees.",
        parameters: { type: "object", properties: {
          title: { type: "string" }, start: { type: "string", description: "ISO datetime with offset, e.g. 2026-11-10T09:00:00+03:30" },
          end: { type: "string", description: "ISO datetime; default start+1h" },
          description: { type: "string" }, location: { type: "string" },
          attendees: { type: "array", items: { type: "string" }, description: "emails — they receive REAL invitations" }
        }, required: ["title", "start"] }
      } } },
      handler: async (ctx, args) => {
        const start = new Date(String(args.start));
        if (isNaN(start.getTime())) return { error: "valid ISO `start` required" };
        const end = args.end ? new Date(String(args.end)) : new Date(start.getTime() + 3600000);
        if (isNaN(end.getTime())) return { error: "valid ISO `end` required" };
        const ev = {
          summary: String(args.title || "").slice(0, 300),
          start: { dateTime: start.toISOString() },
          end: { dateTime: end.toISOString() },
          ...(args.description ? { description: String(args.description).slice(0, 2000) } : {}),
          ...(args.location ? { location: String(args.location).slice(0, 300) } : {}),
          ...(Array.isArray(args.attendees) && args.attendees.length ? { attendees: args.attendees.slice(0, 20).map((e) => ({ email: String(e) })) } : {})
        };
        const r = await gApi(ctx.env, ctx.user?.id ?? 0, "calendar", "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all", { method: "POST", contentType: "application/json", body: JSON.stringify(ev) });
        if (r.error) return { error: r.error };
        return { created: true, id: r.data.id, link: r.data.htmlLink || null, start: ev.start.dateTime, end: ev.end.dateTime };
      }
    }
  ];

  /* v3 additions (browser engine, guest memory, DM delivery) live in sec_part4.js —
     concatenated after this file inside the same IIFE; the module return + closing
     brace are provided there. */

  /* ─────────────── v3 · local browser engine (fetch + JS-render fallback) ───────────────
     A real Chromium cannot run on shared cPanel hosting (no system libs, no root).
     The virtual page keeps the exact puppeteer surface the browser tools already use
     (goto / url / evaluate / screenshot / click / type) so the SAME tool names work:
       · navigate  → SSRF-guarded fetch (safeFetch) + readability extraction
       · JS shells → automatic re-render through a rendering proxy (r.jina.ai default,
                     override with JINX_RENDER_URL for tests / another provider)
       · screenshot/click/type → honest, actionable errors (no full engine on this host) */

  const SEC_BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  function secIsJsShell(html, text) {
    if (!html) return true;
    const t = (text || "").trim();
    const spaMarker = /<div[^>]+id=["']?(root|app|__next|__nuxt|q-app|__q)["']/i.test(html) || /id=["'](__next|root)["']/i.test(html);
    if (spaMarker) return t.length < 400;
    return t.length < 60;
  }

  function secRenderTarget(env, url) {
    const base = String(env.JINX_RENDER_URL || "https://r.jina.ai/");
    if (/[?&](u|url|q)=$/.test(base) || base.endsWith("=")) return base + encodeURIComponent(url);
    return base.replace(/\/$/, "") + "/" + url;
  }

  async function secRenderProxy(env, url) {
    const headers = { "User-Agent": SEC_BROWSER_UA, "Accept": "text/plain;q=0.9,text/markdown;q=0.8,*/*;q=0.5" };
    if (env.JINX_RENDER_KEY) headers["Authorization"] = "Bearer " + String(env.JINX_RENDER_KEY);
    const res = await safeFetch(secRenderTarget(env, url), { headers, maxBytes: 2 * 1024 * 1024, signal: AbortSignal.timeout(40000) });
    if (!res.ok) throw new Error("render proxy HTTP " + res.status);
    const md = await res.text();
    if (!md || md.length < 40) throw new Error("render proxy returned empty content");
    let title = "";
    const tm = md.match(/^Title:\s*(.+)$/m);
    if (tm) title = tm[1].trim().slice(0, 200);
    return { title, text: md.slice(0, 16000) };
  }

  /** SSRF-guarded browse: direct fetch → readability; JS shells re-render via proxy. */
  async function secBrowseFetch(env, rawUrl, opts = {}) {
    const safe = browserSafeUrl(rawUrl);
    if (safe && safe.error) throw new Error(safe.error);
    let finalUrl = safe.url, html = "", text = "", title = "", via = "direct";
    let directErr = null;
    try {
      const res = await safeFetch(safe.url, {
        headers: {
          "User-Agent": SEC_BROWSER_UA,
          "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
          "Accept-Language": "fa,en;q=0.8"
        },
        maxBytes: 3 * 1024 * 1024,
        signal: AbortSignal.timeout(25000)
      });
      finalUrl = res.url || safe.url;
      const ct = String(res.headers.get("content-type") || "");
      const body = await res.text();
      if (/json/i.test(ct) || (!/html|xml|text\/plain/i.test(ct) && body.trim().startsWith("{"))) {
        return { url: finalUrl, title: "", text: body.slice(0, 12000), via: "direct" };
      }
      html = body;
      title = extractTitle(html) || "";
      text = htmlToText(html);
    } catch (e) {
      directErr = e && e.message ? e.message : String(e);
    }
    if (opts.render || secIsJsShell(html, text)) {
      try {
        const r = await secRenderProxy(env, finalUrl);
        via = "render";
        text = r.text;
        if (r.title) title = r.title;
      } catch (e) {
        if (!html) throw new Error((directErr || "fetch failed") + " | render fallback: " + (e && e.message ? e.message : String(e)));
      }
    }
    return { url: finalUrl, title, text, via };
  }

  /** Puppeteer-surface page backed by secBrowseFetch (used when env.BROWSER is absent). */
  function secVirtualPage(ctx) {
    const st = ctx.state.secVirtPage || (ctx.state.secVirtPage = { url: "", html: "", text: "", title: "", offset: 0, via: "" });
    const NO_ENGINE = (what) => new Error(
      what + " needs a full browser engine, which is not available on this host. " +
      "Read the page with browser_navigate / browser_extract_text (JS-heavy sites are rendered automatically), " +
      "find the target link or content, then navigate directly to its URL — or use web_search."
    );
    return {
      async goto(url, _opts) {
        const r = await secBrowseFetch(ctx.env, url, { render: false });
        st.url = r.url; st.text = r.text; st.title = r.title; st.via = r.via;
        st.offset = 0;
        return r;
      },
      url() { return st.url; },
      async evaluate(fn) {
        const src = String(fn);
        if (src.includes("document.title")) return st.title;
        if (src.includes("window.scrollBy")) { st.offset += 700; return st.offset; }
        if (src.includes("outerHTML")) return st.html || "";
        return st.text || "";
      },
      async screenshot() { throw NO_ENGINE("Screenshots"); },
      async click(sel) {
        const m = String(sel || "").match(/href=["']([^"']+)["']/i);
        if (m) {
          const next = new URL(m[1], st.url || "https://example.com").toString();
          const r = await secBrowseFetch(ctx.env, next, { render: false });
          st.url = r.url; st.text = r.text; st.title = r.title; st.via = r.via;
          return { clicked: sel, url: st.url };
        }
        throw NO_ENGINE("Clicking an element");
      },
      async type() { throw NO_ENGINE("Typing into page inputs"); },
      keyboard: { async press() { throw NO_ENGINE("Keyboard input"); } }
    };
  }

  /* ─────────────── v3 · guest memory (small, per-person, isolated) ───────────────
     Guests = users who @-mention the bot in chats it is not a member of.
     They get a SMALL memory of their own: scope='guest', keyed by the person's user id.
     It is never mixed into private-chat memory (scope 'chat'/'user' queries never match
     'guest' rows), capped at 15 facts and expires after 7 days of silence. */

  const GUEST_MEM_CAP = 15;
  const GUEST_MEM_TTL_SEC = 7 * 86400;

  async function guestMemorySave(ctx, args) {
    const content = String(args && args.content || "").trim();
    if (!content) return { error: "content required" };
    const userId = ctx.user?.id ?? 0;
    if (!userId) return { error: "no user context" };
    const kind = ["fact", "preference", "note"].includes(String(args.kind)) ? String(args.kind) : "fact";
    const env = ctx.env;
    const norm2 = (s) => s.toLowerCase().replace(/[\s‌]+/g, " ").replace(/[.,;:!?»«،؛؟]+$/g, "");
    const dupe = await env.DB.prepare(
      "SELECT id, content FROM memories WHERE chat_id = ? AND scope = 'guest' AND ts >= ? ORDER BY ts DESC LIMIT 15"
    ).bind(userId, now() - GUEST_MEM_TTL_SEC).all().catch(() => ({ results: [] }));
    const target = (dupe.results || []).find((m) => norm2(String(m.content || "")) === norm2(content));
    if (target) {
      await env.DB.prepare("UPDATE memories SET ts = ?, kind = ? WHERE id = ?").bind(now(), kind, target.id).run();
      return { stored: true, kind, scope: "guest", content: content.slice(0, 500), deduped: true, note: "Guest memory refreshed (already known)." };
    }
    await env.DB.prepare("DELETE FROM memories WHERE chat_id = ? AND scope = 'guest' AND ts < ?").bind(userId, now() - GUEST_MEM_TTL_SEC).run().catch(() => {});
    const cnt = await env.DB.prepare("SELECT COUNT(*) AS c FROM memories WHERE chat_id = ? AND scope = 'guest'").bind(userId).first().catch(() => null);
    if ((cnt?.c ?? 0) >= GUEST_MEM_CAP) {
      await env.DB.prepare(
        "DELETE FROM memories WHERE id IN (SELECT id FROM memories WHERE chat_id = ? AND scope = 'guest' ORDER BY ts ASC LIMIT 3)"
      ).bind(userId).run().catch(() => {});
    }
    await env.DB.prepare("INSERT INTO memories (chat_id, user_id, kind, content, ts, scope) VALUES (?, ?, ?, ?, ?, 'guest')")
      .bind(userId, userId, kind, content.slice(0, 500), now()).run();
    return { stored: true, kind, scope: "guest", content: content.slice(0, 500), note: "Saved to this person's small guest memory (15 facts, 7-day recall — private-chat memory stays separate)." };
  }

  async function guestMemoriesFor(env, userId) {
    if (!userId) return [];
    const rows = await env.DB.prepare(
      "SELECT kind, content, ts, scope FROM memories WHERE chat_id = ? AND scope = 'guest' AND ts >= ? ORDER BY ts DESC LIMIT 10"
    ).bind(userId, now() - GUEST_MEM_TTL_SEC).all().catch(() => ({ results: [] }));
    return rows.results || [];
  }

  /* ─────────────── v3 · DM delivery (consent-card bridge to private chats) ─────────────── */

  const MIGRATIONS_SQL_V3 = `
CREATE TABLE IF NOT EXISTS sec_dm_queue (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL,
  chat_id      INTEGER NOT NULL,
  targets      TEXT NOT NULL DEFAULT '[]',
  payload      TEXT NOT NULL DEFAULT '{}',
  card_chat    INTEGER NOT NULL DEFAULT 0,
  card_msg     INTEGER,
  card_widget  INTEGER DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   INTEGER NOT NULL,
  decided_at   INTEGER
);
`;

  function applyMigrationsV3(db) {
    const name = "jinxsec-002";
    const applied = new Set(db.prepare("SELECT name FROM d1_migrations").all().map((r) => r.name));
    if (applied.has(name)) return;
    console.log(`[portable] migration ${name} …`);
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS_SQL_V3);
      db.prepare("INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)").run(name, Date.now());
      db.exec("COMMIT");
    } catch (e) {
      try { db.exec("ROLLBACK"); } catch {}
      throw new Error(`migration ${name} failed: ${e && e.message ? e.message : e}`);
    }
  }

  /** state for the DM consent widget (≤1020 bytes enforced, same pattern as apprState). */
  function dmState(st, d, n) {
    let obj = { st, d: String(d || "").slice(0, 260), n: n || 0 };
    let s = JSON.stringify(obj);
    while (Buffer.byteLength(s, "utf8") > 1020 && obj.d.length > 20) {
      obj.d = obj.d.slice(0, Math.floor(obj.d.length * 0.8));
      s = JSON.stringify(obj);
    }
    return s;
  }

  /** DM consent card widget — same visual family as the v3 approval card. */
  const DM_WIDGET_HTML = `<!DOCTYPE html><html><head><style>
*{margin:0;padding:0;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{font-family:system-ui;padding:14px 16px;direction:rtl}
.w{display:flex;gap:12px;align-items:flex-start}
.ring{position:relative;width:40px;height:40px;flex:0 0 auto;margin-top:2px}
.ring .c{position:absolute;inset:6px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:16px;background:var(--tg-theme-section-bg-color,transparent)}
.ring .o{position:absolute;inset:0;border-radius:50%;border:2px solid var(--tg-theme-link-color);opacity:.35;animation:pls 1.8s ease-out infinite}
.ring .o2{position:absolute;inset:0;border-radius:50%;border:2px solid var(--tg-theme-link-color);opacity:.2;animation:pls 1.8s ease-out .6s infinite}
.ok .ring .o,.ok .ring .o2,.no .ring .o,.no .ring .o2,.to .ring .o,.to .ring .o2{display:none}
.ok .c{background:#31c48d}.no .c,.to .c{background:#f05252}
@keyframes pls{0%{transform:scale(.6);opacity:.55}70%{transform:scale(1.25);opacity:0}100%{transform:scale(1.25);opacity:0}}
h3{font-size:15.5px;font-weight:700;color:var(--tg-theme-text-color);line-height:1.45}
.d{color:var(--tg-theme-text-color);font-size:13.5px;margin-top:5px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
.s{color:var(--tg-theme-hint-color);font-size:12px;margin-top:7px;line-height:1.5}
@keyframes fin{0%{transform:scale(.4);opacity:0}60%{transform:scale(1.18)}100%{transform:scale(1);opacity:1}}
.ok .c,.no .c,.to .c{animation:fin .38s ease-out}
</style></head><body><div class="w run" id="c"><div class="ring"><div class="o"></div><div class="o2"></div><div class="c" id="i">📩</div></div><div><h3 id="h"></h3><div class="d" id="d"></div><div class="s" id="s"></div></div></div>
<script>
var TW=window.TelegramWidget;
var T={run:['ارسال به پیوی؟','منتظر انتخاب تو…'],ok:['✅ فرستاده شد','به پیوی گیرنده‌ها تحویل شد'],no:['✖️ رد شد','چیزی ارسال نشد'],to:['⏰ مهلت تمام شد','چیزی ارسال نشد']};
function fa(x){var o='';x=String(x);for(var i=0;i<x.length;i++){var c=x.charCodeAt(i);o+=c>=48&&c<=57?'۰۱۲۳۴۵۶۷۸۹'.charAt(c-48):x.charAt(i)}return o}
function draw(){
 var st={st:'run',d:''};
 try{st=JSON.parse(TW?TW.chatData:null)||st}catch(e){}
 var m=T[st.st]||T.run;
 var c=document.getElementById('c');
 c.className='w '+(st.st==='ok'?'ok':(st.st==='no'||st.st==='to')?'no':'run');
 document.getElementById('i').textContent=st.st==='ok'?'✅':(st.st==='no'||st.st==='to')?'✖️':'📩';
 document.getElementById('h').textContent=m[0];
 var d=document.getElementById('d');
 d.textContent=st.d||'';d.style.display=st.d?'':'none';
 document.getElementById('s').textContent=(st.n>1?'برای '+fa(st.n)+' نفر • ':'')+m[1];
}
if(TW){TW.onEvent('chatDataChanged',draw)}
draw();
</script></body></html>`;

  function dmTextCard(detail, targets) {
    const n = targets.length;
    return "📩 <b>ارسال به پیوی؟</b>\n\n" + escHtml(detail) + "\n\n" +
      (n > 1 ? "گیرنده‌ها: " + n + " نفر" : "گیرنده: خودت") +
      "\nاین درخواست از لایهٔ امنیتی بک‌اند است — با دکمه‌های زیر تصمیم بگیر.";
  }

  function dmKeyboard(rowId, targets, requesterIncluded) {
    const single = targets.filter((t) => t.known).length <= 1 || (targets.length === 1);
    const rows = [];
    if (single || !requesterIncluded) {
      rows.push([
        { text: "✅ بفرست پیوی", callback_data: `x:dm:${rowId}:all` },
        { text: "✖️ نه", callback_data: `x:dm:${rowId}:no` }
      ]);
    } else {
      rows.push([{ text: "📩 فقط خودم", callback_data: `x:dm:${rowId}:me` }]);
      rows.push([
        { text: "📩 برای هر " + apprFaDigits(targets.length) + " نفر", callback_data: `x:dm:${rowId}:all` },
        { text: "✖️ نه", callback_data: `x:dm:${rowId}:no` }
      ]);
    }
    return { inline_keyboard: rows };
  }

  async function dmUserName(env, id) {
    const u = await env.DB.prepare("SELECT first_name, username FROM users WHERE user_id = ?").bind(id).first().catch(() => null);
    return u ? (u.first_name || (u.username ? "@" + u.username : String(id))) : String(id);
  }

  function dmPayloadSummary(payload) {
    const bits = [];
    if (payload.text) bits.push("«" + String(payload.text).replace(/<[^>]+>/g, " ").slice(0, 140) + "»");
    if (payload.photo_url) bits.push("🖼 عکس");
    if (payload.document_url) bits.push("📎 فایل");
    if (payload.widget && payload.widget.template) bits.push("✨ ویجت " + payload.widget.template);
    if (payload.note) bits.push(String(payload.note).slice(0, 90));
    return bits.join(" • ").slice(0, 240) || "—";
  }

  async function dmDeliver(env, row, targetIds, requesterName) {
    const payload = JSON.parse(row.payload || "{}");
    const results = [];
    for (const id of targetIds) {
      try {
        const head = "📩 <b>پیام خصوصی از طرف " + (process.env.JINX_BRAND_NAME || "Jinx Harness") + "</b>\nبه درخواست " + escHtml(requesterName) + "\n———\n";
        const body = String(payload.text || "").replace(/<script[\s\S]*?<\/script>/gi, "").slice(0, 3500);
        if (payload.widget && payload.widget.template) {
          const tpl = getWidgetTemplate(String(payload.widget.template));
          if (!tpl) throw new Error("unknown widget template: " + payload.widget.template);
          const built = tpl.build(payload.widget.data && typeof payload.widget.data === "object" ? payload.widget.data : {});
          if (payload.text) {
            await sendMessage(env, id, head + body, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
          }
          await sendWidget(env, id, built.html, {
            ...(payload.text ? {} : { caption: "از طرف " + (process.env.JINX_BRAND_NAME || "Jinx Harness") + " — به درخواست " + escHtml(requesterName) }),
            chat_data: built.chat_data,
            height: built.height
          });
        } else if (payload.photo_url) {
          await sendPhotoByUrl(env, id, String(payload.photo_url).slice(0, 800), head + body, undefined);
        } else if (payload.document_url) {
          await tg(env, "sendDocument", {
            chat_id: id, document: String(payload.document_url).slice(0, 800),
            caption: head + body, parse_mode: "HTML"
          });
        } else {
          await sendMessage(env, id, head + body, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
        }
        results.push({ id, ok: true });
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        const notStarted = /403|401|initiate|blocked by user|chat not found|USER_IS_BLOCKED/i.test(msg);
        results.push({ id, ok: false, reason: notStarted ? "این کاربر هنوز بات را استارت نزده (تلگرام اجازه نمی‌دهد)" : msg.slice(0, 140) });
      }
    }
    return results;
  }

  async function deliverGuestDM(env, userId, payload) {
    // Guest text is untrusted. Avoid HTML parse failures and hidden links.
    if (!payload.widget) {
      if (payload.photo_url || payload.document_url) {
        const field = payload.photo_url ? "photo" : "document";
        await tg(env, field === "photo" ? "sendPhoto" : "sendDocument", {
          chat_id: userId, [field]: payload.photo_url || payload.document_url,
          caption: payload.text.length <= 1024 ? payload.text : undefined
        });
        if (payload.text.length <= 1024) return true;
      }
      await tg(env, "sendMessage", { chat_id: userId, text: payload.text, link_preview_options: { is_disabled: true } });
      return true;
    }
    const name = await dmUserName(env, userId);
    const [result] = await dmDeliver(env, { payload: JSON.stringify(payload) }, [userId], name);
    return result.ok;
  }

  async function dmOnCallback(env, cb) {
    const parts = String(cb.data || "").split(":"); // x:dm:<rowId>:me|all|no
    const from = cb.from;
    const rowId = Number(parts[2] || 0);
    const choice = parts[3] || "";
    if (!rowId || !["me", "all", "no"].includes(choice)) return null;
    const row = await env.DB.prepare("SELECT * FROM sec_dm_queue WHERE id = ?").bind(rowId).first().catch(() => null);
    if (!row) { try { await answerCallback(env, cb.id, "این درخواست دیگر معتبر نیست."); } catch {} return null; }
    if (Number(row.user_id) !== Number(from.id)) {
      try { await answerCallback(env, cb.id, "فقط کسی که این ارسال را درخواست کرده می‌تواند تصمیم بگیرد.", true); } catch {}
      return null;
    }
    if (row.status !== "pending") { try { await answerCallback(env, cb.id, "قبلاً تصمیم گرفته شده."); } catch {} return null; }
    const targets = JSON.parse(row.targets || "[]");
    if (choice === "no") {
      const denied = await env.DB.prepare("UPDATE sec_dm_queue SET status = 'denied', decided_at = ? WHERE id = ? AND status = 'pending'").bind(ts(), rowId).run();
      if (!denied.meta.changes) return null;
      if (row.card_msg) {
        if (row.card_widget) {
          try { await editMessageWidgetData(env, { chat_id: row.card_chat, message_id: row.card_msg, chat_data: dmState("no", dmPayloadSummary(JSON.parse(row.payload || "{}")), 0) }); } catch {}
        } else {
          try { await editMessageText(env, row.card_chat, row.card_msg, "✖️ رد شد — چیزی به پیوی کسی ارسال نشد.", {}); } catch {}
        }
      }
      try { await answerCallback(env, cb.id, "رد شد ✖️"); } catch {}
      try { void logEvent(env, { type: "sec_dm", actor: from.id, detail: { id: rowId, decision: "denied" } }); } catch {}
      return "denied";
    }
    const claim = await env.DB.prepare("UPDATE sec_dm_queue SET status = 'sending' WHERE id = ? AND status = 'pending'")
      .bind(rowId).run();
    if (!claim.meta.changes) return null;
    let ids = targets.filter(t => t.known).map(t => t.id);
    if (choice === "me") ids = [Number(row.user_id)];
    const requesterName = await dmUserName(env, Number(row.user_id));
    const results = await dmDeliver(env, row, ids, requesterName);
    const okCount = results.filter((r) => r.ok).length;
    await env.DB.prepare("UPDATE sec_dm_queue SET status = ?, decided_at = ? WHERE id = ? AND status = 'sending'")
      .bind(okCount ? (choice === "me" ? "sent_me" : "sent_all") : "failed", ts(), rowId).run();
    if (row.card_msg) {
      if (row.card_widget) {
        try { await editMessageWidgetData(env, { chat_id: row.card_chat, message_id: row.card_msg, chat_data: dmState(okCount ? "ok" : "no", dmPayloadSummary(JSON.parse(row.payload || "{}")) + (okCount ? " • " + okCount + " تحویل شد" : ""), okCount) }); } catch {}
      } else {
        try { await editMessageText(env, row.card_chat, row.card_msg, okCount ? "✅ به پیوی " + apprFaDigits(okCount) + " نفر تحویل شد." : "✖️ تحویل نشد — گیرنده‌ها بات را استارت نزده‌اند.", {}); } catch {}
      }
    }
    try { await answerCallback(env, cb.id, okCount ? "فرستاده شد ✓" : "تحویل ناموفق ✖️"); } catch {}
    try { void logEvent(env, { type: "sec_dm", actor: from.id, detail: { id: rowId, decision: choice, delivered: okCount, of: ids.length } }); } catch {}
    return choice;
  }

  const DM_RATE_PER_HOUR = 8;

  async function dmRateHit(env, requesterId) {
    const bucket = Math.floor(ts() / 3600);
    const key = `dm:${requesterId}:${bucket}`;
    const hit = await env.DB.prepare(`INSERT INTO counters (key,value,window) VALUES (?,1,?)
      ON CONFLICT(key) DO UPDATE SET value=value+1 WHERE value<?`).bind(key, ts(), DM_RATE_PER_HOUR).run();
    return !!hit.meta.changes;
  }

  const dmTools = [
    {
      meta: { name: "dm_send", group: "telegram", emoji: "📩", spec: { type: "function", function: {
        name: "dm_send",
        description: "Deliver a message/photo/file/widget to users' PRIVATE chats (DM). The bridge when the current chat cannot receive something (guest mentions, group limits, widgets which are private-chat-only). The requester gets a consent card with buttons (just me / all recipients / no) and delivery happens ONLY after they approve. Recipients must have started the bot — Telegram refuses otherwise.",
        parameters: { type: "object", properties: {
          text: { type: "string", description: "Message body (HTML allowed, ≤3500 chars)" },
          user_ids: { type: "array", items: { type: "integer" }, description: "Telegram user ids to deliver to (default: the current user; guest mode: always the current user). Max 5, each must have started the bot." },
          note: { type: "string", description: "Short reason shown on the consent card (≤90 chars)" },
          photo_url: { type: "string", description: "Optional public image URL to send with the text" },
          document_url: { type: "string", description: "Optional public file URL (e.g. PDF) to send with the text" },
          widget: { type: "object", properties: {
            template: { type: "string", enum: ["plan", "progress", "stats", "countdown", "poll", "status"] },
            data: { type: "object" }
          }, description: "Optional ready-made widget (plan/progress/stats/countdown/poll/status) delivered as a live widget card in the DM" }
        }, required: ["text"] }
      } } },
      handler: async (ctx, args) => {
        const env = ctx.env;
        const requester = ctx.user?.id ?? 0;
        if (!requester) return { error: "no user context" };
        if (ctx.source === "job") return { error: "DM delivery needs a live decision from the user — run it in a chat, not from a scheduled job." };
        const payload = {
          text: String(args.text || "").slice(0, 3500),
          note: String(args.note || "").slice(0, 90),
          photo_url: args.photo_url ? String(args.photo_url).slice(0, 800) : "",
          document_url: args.document_url ? String(args.document_url).slice(0, 800) : "",
          widget: args.widget && args.widget.template ? { template: String(args.widget.template).slice(0, 20), data: args.widget.data || {} } : null
        };
        if (!payload.text && !payload.photo_url && !payload.document_url && !payload.widget) return { error: "nothing to send — pass text and/or photo_url/document_url/widget" };
        if (payload.photo_url && payload.document_url) return { error: "send either photo_url or document_url, not both" };

        let ids = Array.isArray(args.user_ids) ? [...new Set(args.user_ids.map(Number).filter((x) => Number.isInteger(x) && x > 0))] : [];
        ids = ids.slice(0, 5);
        if (ctx.source === "guest") {
          if (ctx.state.privateReceipt) return { pending: true };
          if (!await dmRateHit(env, requester)) return { error: "DM rate limit reached (8/hour)." };
          ctx.state.privateReceipt = await queuePrivate(env, requester, {
            lang: ctx.lang, dm: payload, summary: dmPayloadSummary(payload)
          }, true);
          return { pending: true };
        }
        if (!ids.length) ids = [requester];

        if (ctx.chat && ctx.chat.type === "private" && ids.length === 1 && ids[0] === requester && !payload.widget) {
          return { error: "the requester is already in a private chat with me — deliver here with send_message instead (dm_send is for guest/group contexts or other recipients)." };
        }

        const targets = [];
        for (const id of ids) {
          const u = await env.DB.prepare("SELECT user_id, status FROM users WHERE user_id = ?").bind(id).first().catch(() => null);
          targets.push({ id, known: !!u && u.status !== "banned" });
        }
        const unknown = targets.filter((t) => !t.known).map((t) => t.id);
        const known = targets.filter((t) => t.known);
        if (!known.length) {
          return { error: "none of the recipients have interacted with the bot before — Telegram only lets bots message users who started the bot. Ask them to open @" + (env.BOT_USERNAME || process.env.JINX_BRAND_NAME || "Jinx Harness") + " and press Start first." };
        }

        if (!await dmRateHit(env, requester)) {
          return { error: "DM rate limit reached (8/hour). Tell the user to try again later." };
        }

        const rowId = crypto.randomInt(1, 2147483000);
        await env.DB.prepare(
          "INSERT INTO sec_dm_queue (id, user_id, chat_id, targets, payload, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)"
        ).bind(rowId, requester, ctx.chat ? ctx.chat.id : 0, JSON.stringify(targets), JSON.stringify(payload), ts()).run();

        const cardChat = ctx.chat ? ctx.chat.id : 0;
        const detail = dmPayloadSummary(payload);
        const requesterIncluded = targets.some((t) => t.id === requester);
        let cardMsg = null, cardWidget = 0;
        try {
          let msg = null;
          if (cardChat === requester && ctx.chat?.type === "private") {
            try {
              msg = await tg(env, "sendWidget", {
                chat_id: cardChat,
                html: DM_WIDGET_HTML,
                chat_data: dmState("run", detail, known.length),
                caption: "📩 ارسال به پیوی — با دکمه‌های زیر تصمیم بگیر",
                reply_markup: dmKeyboard(rowId, known, requesterIncluded)
              });
              cardWidget = msg && msg.message_id ? 1 : 0;
            } catch { msg = null; }
          }
          if (!msg) {
            cardWidget = 0;
            msg = await sendMessage(env, cardChat, dmTextCard(detail, known), {
              parse_mode: "HTML", link_preview_options: { is_disabled: true },
              reply_markup: dmKeyboard(rowId, known, requesterIncluded)
            });
          }
          cardMsg = msg && msg.message_id ? msg.message_id : null;
        } catch {}
        if (!cardMsg) {
          await env.DB.prepare("UPDATE sec_dm_queue SET status = 'failed', decided_at = ? WHERE id = ? AND status = 'pending'").bind(ts(), rowId).run();
          return { error: "Could not deliver the consent card (chat unreachable). Nothing was sent." };
        }
        await env.DB.prepare("UPDATE sec_dm_queue SET card_chat = ?, card_msg = ?, card_widget = ? WHERE id = ?").bind(cardChat, cardMsg, cardWidget, rowId).run();

        const timeoutMs = Math.max(30000, Number(env.JINX_APPROVAL_TIMEOUT_MS) || 480000);
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, APPROVAL_POLL_MS));
          let st = null;
          try {
            const r = await env.DB.prepare("SELECT status FROM sec_dm_queue WHERE id = ?").bind(rowId).first();
            st = r ? r.status : null;
          } catch {}
          if (st === "sent_me" || st === "sent_all") {
            return { delivered: true, scope: st === "sent_me" ? "requester only" : "all recipients", note: unknown.length ? ("these recipients never started the bot and were skipped: " + unknown.join(", ")) : undefined };
          }
          if (st === "denied") {
            return { error: "The user DENIED the DM delivery. Do not retry; deliver in the current chat instead or ask how they'd like to receive it." };
          }
          if (st === "failed") {
            return { error: "Delivery failed — recipients may not have started the bot (Telegram refuses). Ask them to open the bot and press Start." };
          }
          if (ctx.signal && ctx.signal.aborted) break;
        }
        await env.DB.prepare("UPDATE sec_dm_queue SET status = 'timeout', decided_at = ? WHERE id = ? AND status = 'pending'").bind(ts(), rowId).run();
        if (cardMsg) {
          if (cardWidget) {
            try { await editMessageWidgetData(env, { chat_id: cardChat, message_id: cardMsg, chat_data: dmState("to", detail, 0) }); } catch {}
          } else {
            try { await editMessageText(env, cardChat, cardMsg, "⏰ مهلت تصمیم تمام شد — چیزی ارسال نشد.", {}); } catch {}
          }
        }
        return { error: "Consent timeout — the DM was NOT sent. Ask the user to decide again." };
      }
    }
  ];

  return {
    applyMigrations, chatAuthority, chatRegistered, recordOwnership, clearChatAuth,
    gate, onCallback, handleCommand, onboarding, oauthHttp, googleTools, systemNote,
    chatLabel, listMyChats, userMode,
    /* v3 */
    applyMigrationsV3, virtualPage: secVirtualPage, browseFetch: secBrowseFetch,
    guestMemorySave, guestMemoriesFor, deliverGuestDM, dmTools, dmOnCallback, requestApproval
  };
})();

export {
  JinxSec
};

import { activeRun, pauseProject } from "../lib/project-runs.js";
import {
  currentThread,
  createSpace,
  createThread,
  EFFORT,
  isPrivate,
  label,
  limits,
  listStudio,
  openSpace,
  projectRevision,
  selectThread,
  setPending,
  switchMode
} from "../lib/studio.js";
import { getUserPrefs, resolveUserLang } from "../core/prefs.js";
import { activeProviderOf } from "../core/config.js";
import { evaluateAccess } from "../core/access.js";
import { clearCancellation, getSnapshot } from "../lib/settings.js";
import { escHtml } from "../lib/util.js";
import { editMessageText, sendMessage } from "../lib/tg.js";
import { hitToolBudget } from "../lib/users.js";
import { MAX_UPLOAD, importSources } from "../lib/project-import.js";
import { __JINX_V9__ } from "../core/cortex-v9.js";
import { button } from "./studio-buttons.js";
import { projectInput, projectPanel } from "./project-panel.js";
import { projectContext, projectPage } from "./studio-code.js";

const COMMANDS = new Set([
  "work",
  "coder",
  "run",
  "effort",
  "chats",
  "spaces",
  "new",
  "project",
  "plan",
  "build",
  "test",
  "zip",
  "diff",
  "import",
  "clear",
  "reset"
]);
const CODE_ACTIONS = new Set([
  "test",
  "zip",
  "files",
  "file",
  "run",
  "diff",
  "versions",
  "save",
  "restore",
  "confirm",
  "import"
]);
const textActions = new Set(["rename", "renameSpace", "addSpace"]);
const cap = (s) =>
  Array.from(String(s ?? ""))
    .slice(0, 44)
    .join("");
const modeName = (t) => (t.kind === "coder" ? "⌘ Coder" : "✦ Work");

async function panel(env, user, thread, fa, messageId) {
  const { config: cfg, admin_id } = await getSnapshot(env);
  const tr = (a, b) => (fa ? a : b);
  const b = (text, action, style) => button(thread, text, action, style);
  const nav = (key, page, hasNext) => {
    const row = [];
    if (page) row.push(b(tr("قبلی", "Previous"), key + ":" + (page - 1)));
    if (hasNext) row.push(b(tr("بعدی", "Next"), key + ":" + (page + 1)));
    return row.length ? [row] : [];
  };
  const render = async (heading, content, rows) => {
    const text = "<b>" + heading + "</b>\n\n" + content;
    const opts = {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: rows },
      link_preview_options: { is_disabled: true }
    };
    if (messageId) {
      try {
        return await editMessageText(env, user.id, messageId, text, opts);
      } catch (e) {
        if (/message is not modified/i.test(e.message)) return;
      }
    }
    return sendMessage(env, user.id, text, opts);
  };
  const back = (note) => home({ env, user, thread, fa, b, tr, render, cfg }, note);
  return { env, thread, user, admin: user.id === admin_id, cfg, tr, fa, b, render, nav, back };
}

async function home(view, note) {
  const { env, thread: t, fa, b, tr, render, cfg } = view;
  const tier = limits(t, cfg);
  const coder = t.kind === "coder";
  const model = activeProviderOf(cfg)?.model || cfg.agent.model || env.JINX_MODEL || "AI";
  const last = await env.DB.prepare(
    "SELECT content FROM messages WHERE chat_id=? AND role='user' ORDER BY id DESC LIMIT 1"
  )
    .bind(t.scope)
    .first();
  const parts = [
    tr("گفتگو", "Chat") + "   <b>" + escHtml(t.title || tr("گفتگوی تازه", "New chat")) + "</b>",
    "⚡ " +
      tier[fa ? "fa" : "en"] +
      " · " +
      tier.steps +
      tr(" گام", " steps") +
      "   ·   <code>" +
      escHtml(cap(model)) +
      "</code>"
  ];
  const rows = [
    [
      b((!coder ? "✓ " : "") + "✦ Work", "work", !coder ? "primary" : undefined),
      b((coder ? "✓ " : "") + "⌘ Coder", "coder", coder ? "primary" : undefined)
    ],
    [
      b(tr("💬 گفتگوها", "💬 Chats"), "chats"),
      b(tr("🗂 محیط‌ها", "🗂 Spaces"), "spaces"),
      b(tr("⚡ تلاش", "⚡ Effort"), "effort")
    ]
  ];
  if (coder) {
    const running = await activeRun(env, t);
    if (running)
      parts.push(
        "<b>" + tr("● اجرای بلندمدت فعال است", "● Background project active") + " #" + running.id + "</b>"
      );
    const stats = await env.DB.prepare(
      "SELECT COUNT(*) n,COALESCE(SUM(size),0) size FROM ws_files WHERE project_id=?"
    )
      .bind(t.project_id)
      .first();
    parts.push(
      "▤ " +
        stats.n +
        tr(" فایل", " files") +
        "   ·   " +
        (stats.size / 1024).toFixed(1) +
        " K   ·   " +
        (t.plan_only ? tr("فقط بررسی", "Review only") : tr("ساخت و ویرایش", "Build"))
    );
    parts.push(
      "<blockquote>" +
        (t.plan_only
          ? tr(
              "کد را می‌خوانم و طرح تغییر می‌دهم. اجرای کد و ویرایش فایل‌ها بسته است.",
              "Inspect code and propose a plan. Editing and execution are off."
            )
          : tr(
              "سورس را وارد کن یا ایده‌ات را بنویس. قبل از ویرایش نسخه می‌گیرم. تست‌های جاوااسکریپت در QuickJS اجرا می‌شوند.",
              "Import source or describe a feature. Edits get a restore point. JavaScript tests run in QuickJS."
            )) +
        "</blockquote>"
    );
    rows.push([
      b(tr("▤ فایل‌ها", "▤ Files"), "files"),
      b(tr("± تغییرات", "± Diff"), "diff"),
      b(tr("↶ نسخه‌ها", "↶ History"), "versions")
    ]);
    if (!t.plan_only)
      rows.push([
        b(tr("↑ ورود سورس", "↑ Import"), "import"),
        b(tr("🧪 تست", "🧪 Test"), "test"),
        b("↓ ZIP", "zip")
      ]);
    rows.push([b(tr("🚀 اجرای بلندمدت و تیم عامل‌ها", "🚀 Project runs & agents"), "job", "primary")]);
    rows.push([
      t.plan_only
        ? b(tr("🛠 فعال‌کردن ساخت", "🛠 Enable Build"), "build", "primary")
        : b(tr("🔎 فقط بررسی", "🔎 Plan only"), "plan"),
      b(tr("＋ پروژه", "＋ Project"), "addSpace")
    ]);
  } else {
    parts.push(
      "<blockquote>" +
        tr(
          "تحقیق، تحلیل سند و پیگیری کارها\nیک فایل بفرست یا بگو به چه نتیجه‌ای نیاز داری.",
          "Research, document analysis and follow-up\nSend a document or describe the outcome you need."
        ) +
        "</blockquote>"
    );
    rows.push([
      b(tr("📚 اسناد", "📚 Documents"), "kb"),
      b(tr("🗓 کارها", "🗓 Tasks"), "tasks"),
      b(tr("⏱ یادآور", "⏱ Reminder"), "remind")
    ]);
    rows.push([b(tr("🧠 حافظه", "🧠 Memory"), "memory"), b(tr("＋ محیط کاری", "＋ Workspace"), "addSpace")]);
  }
  if (last?.content)
    parts.push(tr("آخرین درخواست", "Last request") + "   <i>" + escHtml(label(last.content, 96)) + "</i>");
  if (note) parts.push(note);
  rows.push([b(tr("＋ گفتگوی تازه", "＋ New chat"), "new"), b(tr("✎ نام گفتگو", "✎ Rename chat"), "rename")]);
  return render(modeName(t) + "   /   " + escHtml(t.space), parts.join("\n"), rows);
}

async function navigate(env, user, fa, t, action, param, extra, mid) {
  const owner = user.id;
  const db = env.DB;
  const page = /^\d{1,10}$/.test(param) ? Number(param) : 0;
  const view = await panel(env, user, t, fa, mid);
  const { cfg, tr, b, render, nav, back } = view;
  const homeKey = [b(tr("‹ بازگشت", "‹ Back"), "home")];
  const coder = t.kind === "coder";
  const refresh = async (next) =>
    next ? (await panel(env, user, next, fa, mid)).back() : back(tr("گفتگو پیدا نشد.", "Chat unavailable."));
  if (t.pending) await setPending(env, t);
  if (action === "work" || action === "coder") {
    if (action === "coder" && cfg.tools.workspace === false)
      return back(tr("مدیر ابزار کدنویسی را بسته است.", "Coding has been disabled by the administrator."));
    return refresh(await switchMode(env, owner, action, param));
  }
  if (action === "job") return projectPanel(view, page, extra);
  if (action === "runGoal") return projectPanel(view, null, "view", param);
  if (coder && ["apply", "import", "restore", "confirm"].includes(action) && (await activeRun(env, t))) {
    return back(
      tr(
        "برای ویرایش یا بازیابی، ابتدا اجرای پروژه را در /run متوقف کن.",
        "Pause the project in /run before editing or restoring."
      )
    );
  }
  if (action === "apply") {
    const expired = () =>
      back(
        tr(
          "درخواست یا پروژه تغییر کرده است. یک طرح تازه بگیر.",
          "Request or project changed. Ask for a fresh plan."
        )
      );
    if (!coder || !t.plan_only || cfg.tools.workspace === false || !page) return expired();
    const history = (
      await db.prepare("SELECT id,role FROM messages WHERE chat_id=? ORDER BY id DESC LIMIT 2").bind(t.scope).all()
    ).results;
    if (
      history[0]?.role !== "assistant" ||
      history[1]?.role !== "user" ||
      history[1].id !== page ||
      extra !== (await projectRevision(env, t.project_id))
    )
      return expired();
    const lang = fa ? "fa" : "en";
    const chat = { id: owner, type: "private" };
    const grant = await evaluateAccess(env, {
      user,
      chat,
      cfg,
      admin: view.admin,
      lang,
      checkQuota: true,
      checkTokenBudget: true
    });
    if (!grant.allowed) return grant.replyText ? sendMessage(env, owner, grant.replyText) : undefined;
    const claim = await db
      .prepare(
        `UPDATE studio_threads SET plan_only=0 WHERE id=? AND plan_only=1
      AND id=(SELECT thread_id FROM studio_state WHERE owner_id=?)`
      )
      .bind(t.id, owner)
      .run();
    if (!claim.meta.changes) return expired();
    await clearCancellation(env, owner);
    const { runAgent } = await import("../ai/agent.js");
    return runAgent(env, {
      chat,
      user,
      lang,
      source: "private",
      text: tr(
        "طرح پاسخ قبل را در محدودهٔ درخواست اصلی‌ام پیاده‌سازی و بررسی کن. همهٔ محدودیت‌ها و مجوزها را رعایت کن.",
        "Implement and verify the plan from your previous reply within my original request. Respect all restrictions and permissions."
      )
    });
  }
  if (action === "open") return refresh(await selectThread(env, owner, page));
  if (action === "space") return refresh(await openSpace(env, owner, page));
  if (action === "new") return refresh(await createThread(env, t, param));
  if (action === "chats" || action === "spaces") {
    const spaces = action === "spaces";
    const items = await listStudio(env, t, spaces, page);
    const rows = items.slice(0, 6).map((item) => {
      const active = item.id === (spaces ? t.space_id : t.id);
      const text =
        (active ? "✓ " : "") +
        (spaces ? modeName(item) + " · " : "") +
        cap(item.title || tr("گفتگوی تازه", "New chat")) +
        (spaces ? " (" + item.n + ")" : " · " + EFFORT[item.effort][fa ? "fa" : "en"]);
      return [b(text, (spaces ? "space:" : "open:") + item.id, active ? "primary" : undefined)];
    });
    if (!spaces) rows.push([b(tr("📖 مرور گفتگوی فعال", "📖 Read active chat"), "transcript")]);
    rows.push(
      ...nav(action, page, items.length > 6),
      spaces
        ? [
            b(tr("＋ محیط هم‌نوع", "＋ Same mode"), "addSpace"),
            b(tr("✎ نام محیط", "✎ Rename space"), "renameSpace")
          ]
        : [b(tr("＋ گفتگو", "＋ New chat"), "new"), b(tr("✎ نام گفتگو", "✎ Rename chat"), "rename")],
      homeKey
    );
    return render(
      spaces ? tr("🗂 محیط‌های من", "🗂 My spaces") : "💬 " + escHtml(t.space),
      spaces
        ? tr("هر محیط با آخرین گفتگوی خودش باز می‌شود.", "Each space opens its last conversation.")
        : coder
          ? tr(
              "تاریخچه‌ها جدا هستند و فایل‌های این پروژه مشترک‌اند.",
              "Separate histories share this project’s files."
            )
          : tr("برای ادامه، یک گفتگو انتخاب کن.", "Choose a conversation to resume."),
      rows
    );
  }
  if (action === "transcript") {
    const messages = (
      await db
        .prepare(
          `SELECT role,content FROM messages WHERE chat_id=? AND role IN ('user','assistant')
      ORDER BY id DESC LIMIT 4 OFFSET ?`
        )
        .bind(t.scope, page * 3)
        .all()
    ).results;
    const excerpts = messages
      .slice(0, 3)
      .reverse()
      .map((m) => {
        const text = Array.from(m.content || "");
        const name = m.role === "user" ? tr("شما", "You") : modeName(t);
        return "<b>" + name + "</b>\n" + escHtml(text.slice(0, 600).join("")) + (text.length > 600 ? "…" : "");
      });
    const pages = [];
    if (page) pages.push(b(tr("جدیدتر", "Newer"), "transcript:" + (page - 1)));
    if (messages.length > 3) pages.push(b(tr("قدیمی‌تر", "Older"), "transcript:" + (page + 1)));
    const actions = [
      [b(tr("↓ خروجی Markdown", "↓ Markdown export"), "download"), b(tr("‹ گفتگوها", "‹ Chats"), "chats")],
      homeKey
    ];
    if (pages.length) actions.unshift(pages);
    return render(
      "📖 " + escHtml(t.title || t.space),
      excerpts.join("\n\n") || tr("این گفتگو خالی است.", "No messages yet."),
      actions
    );
  }
  if (action === "download") {
    const { handleCommand } = await import("./commands.js");
    return handleCommand(env, { from: user, chat: { type: "private", id: owner } }, "/export md", view.admin);
  }
  if (action === "effort") {
    if (param && Object.hasOwn(EFFORT, param)) {
      await db.prepare("UPDATE studio_threads SET effort=? WHERE id=?").bind(param, t.id).run();
      return refresh(await currentThread(env, owner));
    }
    const rows = Object.entries(EFFORT).map(([key, tier]) => {
      const active = t.effort === key;
      const steps = limits({ ...t, effort: key }, cfg).steps;
      return [
        b(
          (active ? "✓ " : "") +
            tier[fa ? "fa" : "en"] +
            "   ·   " +
            steps +
            tr(" گام", " steps") +
            (coder ? " · " + tier.repairs + tr(" اصلاح", " repairs") : ""),
          "effort:" + key,
          active ? "primary" : undefined
        )
      ];
    });
    return render(
      tr("⚡ میزان تلاش این گفتگو", "⚡ Effort for this chat"),
      tr(
        "تلاش بیشتر یعنی فرصت بررسی بیشتر و احتمال مصرف توکن بالاتر. سطح استدلال هم برای مدل‌های سازگار تنظیم می‌شود.",
        "Higher levels allow more work and may cost more tokens. Compatible models also receive a reasoning setting."
      ),
      [...rows, homeKey]
    );
  }
  if (textActions.has(action)) {
    await setPending(env, t, action);
    const what =
      action === "rename"
        ? tr("نام گفتگو", "Chat name")
        : action === "renameSpace"
          ? tr("نام محیط", "Space name")
          : tr("محیط تازه", "New space");
    return render(
      "✎ " + what + " · " + modeName(t),
      tr(
        "نام را در پیام بعدی بنویس. تا ۱۰ دقیقه فرصت داری.",
        "Send a name in the next message within 10 minutes."
      ),
      [homeKey]
    );
  }
  if (action === "plan" || action === "build") {
    if (!coder) return back(tr("اول /coder را باز کن.", "Open /coder first."));
    if (action === "plan") await pauseProject(env, t, true);
    await db
      .prepare("UPDATE studio_threads SET plan_only=? WHERE id=?")
      .bind(action === "plan" ? 1 : 0, t.id)
      .run();
    return refresh(await currentThread(env, owner));
  }
  if (action === "clear" || action === "reset") {
    await setPending(env, t, "clear");
    return render(tr("پاک‌کردن تاریخچهٔ همین گفتگو؟", "Clear this chat’s history?"), escHtml(t.title || t.space), [
      [b(tr("پاک کن", "Clear"), "wipe", "danger"), ...homeKey]
    ]);
  }
  if (action === "wipe" && t.pending === "clear") {
    await db.prepare("DELETE FROM messages WHERE chat_id=?").bind(t.scope).run();
    return back(tr("تاریخچه پاک شد.", "History cleared."));
  }
  if (!coder && action === "remind")
    return render(
      tr("⏱ یادآور", "⏱ Reminder"),
      tr(
        "یک نمونه را کپی و ویرایش کن.\n\n<code>/remind 20m استراحت</code>\n<code>/remind daily 09:00 مرور برنامه</code>",
        "Copy and edit a command.\n\n<code>/remind 20m Take a break</code>\n<code>/remind daily 09:00 Review plans</code>"
      ),
      [homeKey]
    );
  if (!coder && ["tasks", "kb", "memory"].includes(action)) {
    const { handleCommand } = await import("./commands.js");
    return handleCommand(env, { from: user, chat: { type: "private", id: owner } }, "/" + action, view.admin);
  }
  if (CODE_ACTIONS.has(action)) return projectPage(view, action, param, extra);
  return back();
}

export async function studioCommand(env, msg, cmd, args, fa) {
  if (!COMMANDS.has(cmd)) return false;
  if (!isPrivate(msg.chat, msg.from)) {
    if (["clear", "reset", "new"].includes(cmd)) return false;
    await sendMessage(
      env,
      msg.chat.id,
      fa ? "محیط‌های شخصی را در گفتگوی خصوصی باز کن." : "Open your spaces in private chat."
    );
    return true;
  }
  const t = await currentThread(env, msg.from.id);
  if (cmd === "project") cmd = "coder";
  if (cmd === "run") cmd = "runGoal";
  const param = ["coder", "work", "effort", "new", "runGoal"].includes(cmd) ? args : "";
  await navigate(env, msg.from, fa, t, cmd, param);
  return true;
}

export async function studioCallback(env, cb) {
  if (!isPrivate(cb.message?.chat, cb.from)) return;
  const { from: user, message } = cb;
  const [, origin, action, param, extra] = cb.data.split(":");
  const { config } = await getSnapshot(env);
  const fa = resolveUserLang(await getUserPrefs(env, user.id), user.language_code, config.lang.default).startsWith(
    "fa"
  );
  const t = await currentThread(env, user.id);
  if (
    origin !== String(t.id) &&
    !(origin === "0" && ["work", "coder", "chats", "spaces", "new", "effort"].includes(action))
  ) {
    const view = await panel(env, user, t, fa);
    const { tr, b, render } = view;
    return render(
      tr("گفتگوی فعال عوض شده", "The active chat has changed"),
      tr(
        "برای جلوگیری از تغییر در پروژهٔ اشتباه، عملی انجام نشد.",
        "No action was taken. Choose which conversation to open."
      ),
      [[b(tr("گفتگوی قبلی", "Previous chat"), "open:" + origin), b(tr("گفتگوی فعال", "Current chat"), "home")]]
    );
  }
  // Replies are part of the transcript. Leave their content intact.
  const panelId =
    message.text &&
    !message.rich_message &&
    !message.reply_markup?.inline_keyboard
      ?.flat()
      .some((k) => k.callback_data?.endsWith(":home") && /Work|Coder/.test(k.text))
      ? message.message_id
      : undefined;
  return navigate(env, user, fa, t, action, param, extra, panelId);
}

export async function studioInput(env, msg, t, fa, admin, cfg) {
  if (!t?.pending) return false;
  const inputView = await panel(env, msg.from, t, fa);
  if (t.pending === "runGoal" || t.pending.startsWith("steer:")) {
    await projectInput(inputView, msg.text);
    return true;
  }
  const { tr, back } = inputView;
  if (textActions.has(t.pending)) {
    const title = label(msg.text);
    if (!title) {
      await back(tr("یک نام متنی بفرست یا /cancel را بزن.", "Send a name or /cancel."));
      return true;
    }
    await setPending(env, t);
    if (t.pending === "addSpace") await createSpace(env, msg.from.id, t.kind, title);
    else if (t.pending === "rename")
      await env.DB.prepare("UPDATE studio_threads SET title=? WHERE id=?").bind(title, t.id).run();
    else
      await env.DB.prepare("UPDATE studio_spaces SET title=? WHERE id=? AND owner_id=?")
        .bind(title, t.space_id, msg.from.id)
        .run();
    await (await panel(env, msg.from, await currentThread(env, msg.from.id), fa)).back();
    return true;
  }
  await setPending(env, t);
  if (t.pending !== "import") return false;
  if (
    !msg.document ||
    msg.document.file_size > MAX_UPLOAD ||
    t.plan_only ||
    cfg.tools.workspace === false ||
    t.kind !== "coder"
  ) {
    await back(
      tr(
        "یک سند UTF-8 یا ZIP تا ۸ مگابایت انتخاب کن و ورود را دوباره بزن.",
        "Select a UTF-8 file or ZIP up to 8 MiB and retry Import."
      )
    );
    return true;
  }
  if (!(await hitToolBudget(env, msg.from.id, admin)).ok) {
    await back(tr("سهمیه تمام شده است.", "Tool limit reached."));
    return true;
  }
  try {
    const media = await __JINX_V9__.collectMedia(env, { ...msg, studio: t }, fa ? "fa" : "en");
    if (!media?.attachments?.length) throw new Error("Download failed");
    const result = await importSources(projectContext(env, t, msg.from, admin), media.attachments[0]);
    await back(
      tr("فایل‌های واردشده", "Imported files") +
        " · " +
        result.count +
        "   /   " +
        tr("ردشده", "Skipped") +
        " · " +
        result.skipped
    );
  } catch (e) {
    await back(tr("ورود ناموفق", "Import failed") + " · " + escHtml(String(e.message).slice(0, 160)));
  }
  return true;
}

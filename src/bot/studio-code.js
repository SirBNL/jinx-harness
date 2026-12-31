import { checkProject, reportText, snapshot } from "../ai/studio.js";
import { workspaceTools } from "../tools/workspace.js";
import { escHtml, now } from "../lib/util.js";
import { hitToolBudget } from "../lib/users.js";
import { setPending, fingerprint, projectRevision } from "../lib/studio.js";

export function projectContext(env, t, user, admin) {
  return {
    env,
    chat: { id: user.id, type: "private" },
    user,
    admin,
    source: "private",
    studio: t,
    state: {},
    files: new Map(),
    toolCalls: 0
  };
}
const number = (n) => (/^\d{1,10}$/.test(n) ? Number(n) : 0);

export async function projectPage(view, action, param, extra) {
  const { env, thread: t, user, admin, cfg, tr, fa, b, render, nav, back } = view;
  const db = env.DB,
    id = t.project_id;
  if (!id || t.kind !== "coder" || cfg.tools.workspace === false)
    return back(tr("محیط کدنویسی در دسترس نیست.", "Workspace unavailable."));
  const ctx = projectContext(env, t, user, admin);
  if (t.plan_only && !["files", "file", "diff", "versions"].includes(action))
    return back(tr("برای این کار ابتدا حالت ساخت را فعال کن.", "Switch to Build first."));
  const page = number(param);
  const code = (text) => "<pre>" + escHtml(text) + "</pre>";
  const home = [b(tr("‹ پروژه", "‹ Project"), "home")];
  const deny = () => back(tr("سهمیهٔ روزانهٔ ابزارها تمام شده است.", "Daily tool limit reached."));
  const stale = () =>
    back(tr("این نسخه دیگر در دسترس نیست. فهرست را دوباره باز کن.", "Version unavailable. Reopen the list."));
  // These handlers are explicit, fixed user actions. The model goes through
  // executeTool instead, including the user's configured approval policy.
  const tool = async (name, args = {}) => workspaceTools.find((w) => w.meta.name === name).handler(ctx, args);
  if (action === "files") {
    const rows = (
      await db
        .prepare("SELECT rowid AS rid,path,size FROM ws_files WHERE project_id=? ORDER BY path LIMIT 7 OFFSET ?")
        .bind(id, page * 6)
        .all()
    ).results;
    const keys = rows.slice(0, 6).map((r) => [b("▤ " + r.path.slice(-42) + " · " + r.size, "file:" + r.rid)]);
    if (!t.plan_only) keys.push([b(tr("＋ ورود فایل یا ZIP", "＋ Import file or ZIP"), "import")]);
    const hint = rows.length
      ? tr("برای دیدن کد، فایل را انتخاب کن.", "Choose a file to inspect it.")
      : tr("هنوز فایلی اینجا نیست.", "No files on this page.");
    return render("🗂 " + tr("فایل‌ها", "Files"), hint, [...keys, ...nav("files", page, rows.length > 6), home]);
  }
  if (action === "file" || action === "run") {
    const file = await db
      .prepare("SELECT path,content FROM ws_files WHERE project_id=? AND rowid=?")
      .bind(id, page)
      .first();
    if (!file) return stale();
    const keys = [];
    if (action === "run") {
      if (extra !== (await projectRevision(env, id))) return stale();
      if (!/\.c?js$/i.test(file.path) || cfg.tools.run_js === false)
        return back(tr("اجرا در دسترس نیست.", "Execution unavailable."));
      if (!(await hitToolBudget(env, user.id, admin)).ok) return deny();
      const result = await tool("run_project", { entry: file.path });
      const text = result.error || [...(result.logs || []), result.result].join("\n");
      return render("▶ QuickJS", code(text.slice(0, 2400)), [[b(tr("‹ فایل", "‹ File"), "file:" + page)], home]);
    }
    const chunk = number(extra);
    const lines = file.content.split("\n").map((line, i) => i + 1 + "│ " + line);
    const content = Array.from(lines.join("\n"));
    const start = chunk * 1800;
    const part = content.slice(start, start + 1800).join("");
    if (
      !t.plan_only &&
      cfg.tools.run_js !== false &&
      /\.c?js$/i.test(file.path) &&
      !file.path.endsWith(".test.js")
    ) {
      keys.push([b(tr("▶ اجرای فایل", "▶ Run file"), "run:" + page + ":" + (await projectRevision(env, id)))]);
    }
    keys.push([b(tr("‹ فایل‌ها", "‹ Files"), "files"), ...home]);
    return render("▤ " + escHtml(file.path.slice(-100)), code(part), [
      ...nav("file:" + page, chunk, start + 1800 < content.length),
      ...keys
    ]);
  }
  if (action === "import") {
    await setPending(env, t, "import");
    return render(
      tr("ورود سورس", "Import source"),
      tr(
        "فایل متنی UTF-8 یا ZIP را تا ۱۰ دقیقهٔ دیگر به‌صورت سند بفرست. فایل‌های هم‌نام جایگزین نمی‌شوند. فایل محرمانه نفرست.\n\nحداکثر ۸ مگابایت آپلود، ۵۰۰ فایل و ۴ مگابایت سورس. فایل‌های باینری پشتیبانی نمی‌شوند.",
        "Send one UTF-8 file or a ZIP as a document within 10 minutes. Existing files are preserved. Exclude credentials and binary assets.\n\n8 MiB upload · 500 files · 4 MB of source."
      ),
      [home]
    );
  }
  if (action === "versions") {
    const rows = (
      await db
        .prepare(
          "SELECT id,label,file_count FROM ws_snapshots WHERE project_id=? ORDER BY id DESC LIMIT 7 OFFSET ?"
        )
        .bind(id, page * 6)
        .all()
    ).results;
    const keys = rows
      .slice(0, 6)
      .map((r) => [b("± #" + r.id + " · " + r.label.slice(0, 28) + " (" + r.file_count + ")", "diff:" + r.id)]);
    if (!t.plan_only) keys.push([b(tr("＋ ذخیرهٔ نسخه", "＋ Save snapshot"), "save")]);
    return render(
      tr("نسخه‌های پروژه", "Project snapshots"),
      tr(
        "۲۰ نسخهٔ اخیر نگه داشته می‌شود. برای مقایسه، یک نسخه را انتخاب کن.",
        "The last 20 snapshots are kept. Pick one to compare."
      ),
      [...keys, ...nav("versions", page, rows.length > 6), home]
    );
  }
  if (!(await hitToolBudget(env, user.id, admin)).ok) return deny();
  if (action === "zip") {
    const result = await tool("export_project");
    return back(result.error ? escHtml(result.error.slice(0, 240)) : tr("فایل ZIP ارسال شد.", "ZIP sent."));
  }
  if (action === "test") {
    const report = await checkProject(ctx, async (_, name) => {
      if (name === "run_tests" && cfg.tools.run_js === false) return { ok: false, error: "QuickJS disabled" };
      return { ok: true, result: await tool(name) };
    });
    return render(tr("بررسی پروژه", "Project checks"), code(reportText(report, fa)), [
      [b(tr("↻ بررسی دوباره", "↻ Recheck"), "test"), b(tr("± تغییرات", "± Diff"), "diff")],
      home
    ]);
  }
  if (action === "save") {
    const saved = await snapshot(ctx, "Manual · " + (t.title || t.space));
    return saved.snapshot_id ? back(tr("نسخه ذخیره شد", "Saved snapshot") + " #" + saved.snapshot_id) : stale();
  }
  if (action === "diff") {
    const result = await tool("project_diff", { snapshot_id: page || undefined });
    if (result.error) return back(tr("هنوز نسخه‌ای برای مقایسه نیست.", "No snapshot available to compare."));
    const sid = result.against_snapshot.id;
    const chunk = number(extra);
    const diff = Array.from(result.diff || tr("بدون تغییر", "No changes"));
    const stats = "+" + result.added.length + "   ~" + result.modified.length + "   −" + result.deleted.length;
    const keys = nav("diff:" + sid, chunk, (chunk + 1) * 2100 < diff.length);
    if (!t.plan_only && result.changed)
      keys.push([b(tr("↶ بازگردانی این نسخه", "↶ Restore this version"), "restore:" + sid)]);
    return render(
      "± " + tr("پیش‌نمایش تغییرات", "Diff preview") + " #" + sid + " · " + stats,
      code(diff.slice(chunk * 2100, chunk * 2100 + 2100).join("")),
      [...keys, [b(tr("نسخه‌ها", "Snapshots"), "versions"), ...home]]
    );
  }
  if (action === "restore" || action === "confirm") {
    const saved = await db
      .prepare("SELECT id,files_json FROM ws_snapshots WHERE project_id=? AND id=?")
      .bind(id, page)
      .first();
    if (!saved) return stale();
    const current = (
      await db.prepare("SELECT path,content FROM ws_files WHERE project_id=? ORDER BY path").bind(id).all()
    ).results;
    const revision = fingerprint(current);
    if (action === "restore") {
      await setPending(env, t, "restore:" + page + ":" + revision);
      return render(
        tr("بازگردانی", "Restore") + " #" + page,
        tr(
          "فایل‌های پروژه در تمام گفتگوهای این محیط جایگزین می‌شوند. ابتدا یک نسخه از وضعیت فعلی ذخیره می‌شود.",
          "This replaces files in every chat in this project. A backup of the current state will be saved first."
        ),
        [[b(tr("تأیید بازگردانی", "Confirm restore"), "confirm:" + page + ":" + revision, "danger"), ...home]]
      );
    }
    if (extra !== revision || t.pending !== "restore:" + page + ":" + revision) return stale();
    const files = Object.entries(JSON.parse(saved.files_json));
    const ts = now();
    const existing = Object.fromEntries(current.map((r) => [r.path, r.content]));
    await db.batch([
      db
        .prepare(
          "INSERT INTO ws_snapshots(project_id,label,files_json,file_count,total_size,created_at) VALUES(?,?,?,?,?,?)"
        )
        .bind(
          id,
          "Before restore #" + page,
          JSON.stringify(existing),
          current.length,
          current.reduce((s, r) => s + Buffer.byteLength(r.content), 0),
          ts
        ),
      db.prepare("DELETE FROM ws_files WHERE project_id=?").bind(id),
      ...files.map(([path, text]) =>
        db
          .prepare("INSERT INTO ws_files(project_id,path,content,size,updated_at) VALUES(?,?,?,?,?)")
          .bind(id, path, text, Buffer.byteLength(text), ts)
      ),
      db.prepare("UPDATE ws_projects SET updated_at=? WHERE id=?").bind(ts, id),
      db
        .prepare(
          "DELETE FROM ws_snapshots WHERE project_id=? AND id NOT IN (SELECT id FROM ws_snapshots WHERE project_id=? ORDER BY id DESC LIMIT 20)"
        )
        .bind(id, id)
    ]);
    return back(tr("نسخه بازیابی شد.", "Snapshot restored."));
  }
  return stale();
}

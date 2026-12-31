import { checkBackgroundTokenBudget, saveAutonomyPrefs } from "../lib/autonomous.js";
import { escHtml, now } from "../lib/util.js";
import { setPending, label } from "../lib/studio.js";
import { runFor, controlRun, reasonText, projectCap, draftRun } from "../lib/project-runs.js";

const fmt = (n) => Number(n).toLocaleString("en-US");
const tags = {
  manager: ["مدیر پروژه", "Orchestrator"],
  builder: ["پیاده‌سازی", "Builder"],
  tester: ["آزمون‌نویسی", "Tester"],
  analyst: ["تحلیل", "Analyst"],
  reviewer: ["بازبین مستقل", "Reviewer"],
  check: ["بررسی خودکار", "Checks"],
  draft: ["در انتظار تأیید", "Awaiting confirmation"],
  ready: ["فعال", "Running"],
  paused: ["متوقف", "Paused"],
  exhausted: ["اتمام بودجه", "Out of budget"],
  done: ["پایان‌یافته", "Completed"],
  cancelled: ["لغوشده", "Cancelled"]
};

export async function projectPanel(view, id, action = "view", goal = "") {
  const { thread: t, cfg, render, back, b, fa, tr, env } = view;
  const home = b(tr("‹ پروژه", "‹ Project"), "home");
  const tag = (key) => tags[key]?.[fa ? 0 : 1] || key;
  if (t.kind !== "coder") return back(tr("ابتدا با /coder پروژه را انتخاب کن.", "Select a /coder project first."));
  let run = await runFor(env, t, id || null);
  if (id && !run) return back(reasonText("stale", fa));
  const active = (r) => r && ["draft", "ready", "paused"].includes(r.status);
  const closed = projectCap(env) < 10000 || !cfg.tools.workspace || !cfg.tools.agents;
  if (!active(run) && (!run || action === "new" || goal)) {
    if (closed || t.plan_only) return back(reasonText(t.plan_only ? "plan" : "disabled", fa));
    if (!goal.trim()) {
      await setPending(env, t, "runGoal");
      return render(
        tr("🚀 اجرای بلندمدت", "🚀 Long-running project"),
        tr(
          "هدف، محدودیت‌ها و معیار تحویل را در پیام بعدی بنویس. سپس بودجه را می‌بینی و شروع را تأیید می‌کنی.",
          "Send the goal, constraints and acceptance criteria in your next message. Review the budget before starting."
        ),
        [[home]]
      );
    }
    run = await draftRun(env, t, goal, fa);
    if (!run) return back(reasonText("project", fa));
    goal = "";
  }
  if (run.thread_id !== t.id)
    return render(
      tr("اجرای این پروژه در گفتگوی دیگری است", "This project run belongs to another chat"),
      escHtml(label(run.goal, 180)),
      [[b(tr("بازکردن گفتگو", "Open chat"), "open:" + run.thread_id), home]]
    );
  const key = (text, op, style) => b(text, "job:" + run.id + ":" + op, style);
  const refresh = key(tr("↻ وضعیت", "↻ Status"), "view");
  const operatorLimit = Number(env.JINX_BG_DAILY_TOKEN_CAP) > 0 ? Number(env.JINX_BG_DAILY_TOKEN_CAP) : Infinity;
  const options = [150000, 500000, 1000000, 5000000].filter((c) => c <= operatorLimit);
  if (active(run) && action === "daily") {
    return render(
      tr("سقف متحرک ۲۴ ساعت", "Rolling 24-hour limit"),
      tr(
        "این سقف بین همهٔ کارهای پس‌زمینه مشترک است. تغییرش می‌تواند هزینه را بالا ببرد. برای عدد دلخواه از /quiet cap استفاده کن.",
        "Shared across all background work. Increasing it may increase costs. Use /quiet cap for a custom value."
      ),
      [...options.map((n) => [key(fmt(n), "day" + n)]), [refresh]]
    );
  }
  if (active(run) && /^day[0-9]+$/.test(action) && options.includes(Number(action.slice(3)))) {
    const n = Number(action.slice(3));
    await setPending(env, t, "daily:" + run.id + ":" + n);
    return render(
      tr("تغییر سقف کارهای پس‌زمینه", "Change background token limit"),
      tr("حداکثر توکن در ۲۴ ساعت", "Maximum tokens in 24 hours") + "   <b>" + fmt(n) + "</b>",
      [[key(tr("تأیید هزینه", "Confirm limit"), "set" + n, "primary"), refresh]]
    );
  }
  if (
    active(run) &&
    /^set[0-9]+$/.test(action) &&
    options.includes(Number(action.slice(3))) &&
    t.pending === "daily:" + run.id + ":" + action.slice(3)
  ) {
    await saveAutonomyPrefs(env, t.owner_id, t.owner_id, { daily_bg_token_cap: Number(action.slice(3)) });
    await env.DB.prepare("UPDATE project_runs SET due=? WHERE id=? AND note='daily' AND status='ready'")
      .bind(now(), run.id)
      .run();
    env.wakeProjects?.();
  }
  if (action === "cancel" && active(run)) {
    await setPending(env, t, "endRun:" + run.id);
    return render(
      tr("لغو قطعی اجرا؟", "Cancel this run?"),
      tr(
        "فایل‌های ذخیره‌شده باقی می‌مانند. ادامهٔ این اجرا ممکن نخواهد بود.",
        "Saved files will remain. This run cannot be resumed."
      ),
      [[key(tr("تأیید لغو", "Confirm cancellation"), "stop", "danger"), refresh]]
    );
  }
  if (action === "steer" && run.status === "paused") {
    await setPending(env, t, "steer:" + run.id);
    return render(
      tr("راهنمایی مدیر پروژه", "Guide the project team"),
      tr(
        "توضیحات تکمیلی را بفرست. پس از ثبت، ادامه را بزن.",
        "Send instructions for the team. Then press Resume."
      ),
      [[refresh]]
    );
  }
  let error;
  if (action.startsWith("go")) action = action === "go" + run.budget ? "start" : "stale";
  else if (action === "start") action = "stale";
  if (action === "stale") error = "stale";
  else if (action === "stop" && t.pending !== "endRun:" + run.id) error = "stale";
  else if (action.startsWith("cap") || ["pause", "resume", "stop", "start"].includes(action)) {
    error = await controlRun(env, t, run, action);
    run = await runFor(env, t, run.id);
  }
  const s = JSON.parse(run.state);
  if (/^log\d+$/.test(action)) {
    const page = Number(action.slice(3));
    const data = (
      await env.DB.prepare(
        "SELECT seq,title,report FROM project_reports WHERE run_id=? ORDER BY seq DESC LIMIT 2 OFFSET ?"
      )
        .bind(run.id, page)
        .all()
    ).results;
    const arrows = [];
    if (page) arrows.push(key(tr("جدیدتر", "Newer"), "log" + (page - 1)));
    if (data.length === 2) arrows.push(key(tr("قدیمی‌تر", "Older"), "log" + (page + 1)));
    const report = data[0];
    return render(
      tr("گزارش مرحله", "Milestone report") + " #" + (report?.seq || "—"),
      report
        ? "<b>" + escHtml(label(report.title, 180)) + "</b>\n\n" + escHtml(report.report.slice(0, 3200))
        : "—",
      [...(arrows.length ? [arrows] : []), [refresh, home]]
    );
  }
  const daily = await checkBackgroundTokenBudget(env, t.owner_id);
  const cap = Math.min(daily.cap, operatorLimit);
  const rows = [];
  const data = [
    "<blockquote>" + escHtml(label(run.goal, 420)) + "</blockquote>",
    "<b>" + tag(run.status) + "</b>   ·   " + tag(s.role) + "   ·   " + fmt(run.calls) + tr(" فراخوانی", " calls"),
    tr("مصرف پروژه", "Project tokens") + "   <code>" + fmt(run.spent) + " / " + fmt(run.budget) + "</code>",
    tr("پس‌زمینهٔ ۲۴ ساعت اخیر", "Rolling 24h background") +
      "   <code>" +
      fmt(daily.used) +
      " / " +
      fmt(cap) +
      "</code>",
    "✓ " +
      s.accepted +
      tr(" مرحلهٔ تأییدشده", " approved") +
      "   ·   " +
      s.writes +
      tr(" ویرایش", " edits") +
      "   ·   " +
      s.queue.length +
      tr(" در صف", " queued")
  ];
  if (run.status === "ready" && run.lease_until > now())
    data.push(tr("⏳ در حال اجرای یک گام", "⏳ Step in progress"));
  if (run.estimated)
    data.push(tr("فراخوانی‌های تخمینی یا در حال اجرا", "Estimated or in-flight calls") + "   " + run.estimated);
  if (s.history.length && !s.result) data.push("✓ " + escHtml(label(s.history.at(-1).goal, 140)));
  if (s.task) data.push("<b>" + escHtml(label(s.task.goal, 260)) + "</b>");
  if (s.roadmap) data.push(escHtml(label(s.roadmap, 320)));
  if (s.steering) data.push("↪ " + escHtml(label(s.steering, 180)));
  if (s.checks) data.push("<code>" + escHtml(s.checks.split("\n").slice(0, 2).join(" · ")) + "</code>");
  if (s.result || s.feedback) data.push(escHtml((s.result || s.feedback).slice(0, 1000)));
  if (goal && active(run))
    data.push(
      tr("یک اجرا برای این پروژه وجود دارد. هدف تغییر نکرد.", "Existing run found. Its goal is unchanged.")
    );
  if (error || run.note) data.push("⚠ " + reasonText(error || run.note, fa));
  if (run.status === "draft") {
    const choices = [
      ...new Set(
        [100000, 1000000, 10000000, 80000000, projectCap(env)].filter((n) => n <= projectCap(env) && n >= 10000)
      )
    ].sort((a, b) => a - b);
    rows.push(
      choices.map((n) =>
        key(
          (n === run.budget ? "✓ " : "") + (n >= 1000000 ? n / 1000000 + "M" : fmt(n)),
          "cap" + n,
          n === run.budget ? "primary" : undefined
        )
      )
    );
    data.push(
      tr(
        "سقف کل توکن را انتخاب کن. این اجرا از API مدل هزینه دارد. شروع، خواندن و ویرایش فایل‌های پروژه و اجرای تست‌های محلی را تا این سقف مجاز می‌کند.",
        "Choose a cumulative token ceiling. API usage can cost money. Starting authorizes project reads, edits and local tests within that budget."
      )
    );
    if (cap)
      data.push(
        tr("حداقل روز برای مصرف کل بودجه با سقف فعلی", "Minimum days to spend this budget at the current cap") +
          "   " +
          fmt(Math.ceil(run.budget / cap)) +
          "   ·   /quiet"
      );
    rows.push([
      key(tr("▶ شروع با ", "▶ Start with ") + fmt(run.budget), "go" + run.budget, "success"),
      key(tr("لغو", "Cancel"), "cancel")
    ]);
  } else if (active(run)) {
    rows.push([
      refresh,
      run.status === "ready"
        ? key(tr("⏸ مکث", "⏸ Pause"), "pause")
        : key(tr("▶ ادامه", "▶ Resume"), "resume", "success")
    ]);
    rows.push([
      ...(run.status === "paused" ? [key(tr("✎ راهنمایی", "✎ Guide"), "steer")] : []),
      key(tr("لغو اجرا", "Cancel run"), "cancel", "danger")
    ]);
  } else rows.push([key(tr("＋ اجرای تازه", "＋ New run"), "new", "primary")]);
  if (active(run) && options.length) rows.push([key(tr("⚡ سقف روزانه", "⚡ Daily limit"), "daily")]);
  if (s.accepted) rows.push([key(tr("📖 گزارش مرحله‌ها", "📖 Milestone reports"), "log0")]);
  rows.push([b(tr("± تغییرات", "± Diff"), "diff"), b("↓ ZIP", "zip"), home]);
  return render("🚀 " + escHtml(label(t.space, 48)) + "   ·   #" + run.id, data.join("\n"), rows);
}

export async function projectInput(view, text) {
  const { env, thread: t, back, tr } = view;
  const value = String(text || "").trim();
  if (!value) return back(tr("هدف را به‌صورت متن بفرست.", "Send a text description."));
  await setPending(env, t);
  if (t.pending === "runGoal") return projectPanel(view, null, "new", value);
  const id = Number(t.pending.split(":")[1]);
  const run = await runFor(env, t, id);
  if (!run || run.thread_id !== t.id || run.status !== "paused") return back(reasonText("stale", view.fa));
  const s = JSON.parse(run.state);
  s.steering = value.slice(0, 1800);
  s.notes = [];
  await env.DB.prepare("UPDATE project_runs SET state=?,updated_at=? WHERE id=? AND status='paused'")
    .bind(JSON.stringify(s), now(), id)
    .run();
  return projectPanel(view, id);
}

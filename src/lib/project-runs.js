import { now } from "./util.js";
import { threadFor } from "./studio.js";
import { getSnapshot } from "./settings.js";
import { evaluateAccess } from "../core/access.js";
import { JinxSec } from "../security/jinx-sec.js";
import { intEnv } from "../core/config.js";

export function projectCap(env) {
  return intEnv(env.JINX_PROJECT_TOKEN_CAP ?? 80000000, 80000000, { min: 0, max: 80000000 });
}

export function initialState() {
  return { role: "manager", queue: [], accepted: 0, writes: 0, history: [], notes: [], turns: 0, invalid: 0 };
}

export async function permission(env, run) {
  const { config: cfg, admin_id } = await getSnapshot(env);
  const admin = admin_id === run.owner_id;
  const user = { id: run.owner_id };
  const chat = { type: "private", id: user.id };
  const t = await threadFor(env, user.id, run.thread_id);
  if (!t || t.kind !== "coder" || t.project_id !== run.project_id) return { error: "project" };
  if (t.plan_only) return { error: "plan" };
  if (!cfg.tools.workspace || !cfg.tools.agents) return { error: "disabled" };
  if (run.budget > projectCap(env)) return { error: "limit" };
  const gate = await evaluateAccess(env, { cfg, admin, user, chat });
  if (!gate.allowed) return { error: "access" };
  if (!admin) {
    const mode = (await JinxSec.userMode(env, user.id)) || env.JINX_DEFAULT_MODE || "smart";
    if (!["smart", "full"].includes(mode)) return { error: "approval" };
  }
  return { cfg, admin, thread: t, user, chat };
}

export async function runFor(env, t, id) {
  if (!t?.project_id) return null;
  return env.DB.prepare(
    `SELECT * FROM project_runs WHERE owner_id=? AND project_id=?
    ${id == null ? "ORDER BY id DESC LIMIT 1" : "AND id=?"}`
  )
    .bind(t.owner_id, t.project_id, ...(id == null ? [] : [id]))
    .first();
}

export async function draftRun(env, t, goal, fa) {
  const stamp = now();
  const budget = Math.min(100000, projectCap(env));
  if (t.kind !== "coder" || t.plan_only || !goal.trim() || budget < 10000) return null;
  // Only one editable queue per project, even with multiple Telegram conversations.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO project_runs(owner_id,thread_id,project_id,goal,lang,status,budget,
    state,project_rev,created_at,updated_at,due)
    SELECT chat_id,?,id,?,?,'draft',?,?,revision,?,?,? FROM ws_projects WHERE id=? AND chat_id=?`
  )
    .bind(
      t.id,
      goal.trim().slice(0, 3500),
      fa ? "fa" : "en",
      budget,
      JSON.stringify(initialState()),
      stamp,
      stamp,
      stamp,
      t.project_id,
      t.owner_id
    )
    .run();
  return runFor(env, t);
}

export async function revisionOf(env, run) {
  const row = await env.DB.prepare("SELECT revision FROM ws_projects WHERE id=? AND chat_id=?")
    .bind(run.project_id, run.owner_id)
    .first();
  return row?.revision;
}

// All UI actions compare the expected status. A replay of Start or Resume
// cannot create a second worker or change the approved spending limit.
export async function controlRun(env, t, run, action) {
  if (!run || run.owner_id !== t.owner_id || run.thread_id !== t.id || run.project_id !== t.project_id)
    return "project";
  const allowed = { start: ["draft"], pause: ["ready"], resume: ["paused"], stop: ["draft", "ready", "paused"] };
  const cap = action.startsWith("cap") ? Number(action.slice(3)) : null;
  const stamp = now();
  let set,
    params = [];
  if (cap !== null) {
    if (run.status !== "draft" || !Number.isSafeInteger(cap) || cap > projectCap(env) || cap < 10000)
      return "limit";
    set = "budget=?";
    params = [cap];
  } else {
    if (!Object.hasOwn(allowed, action) || !allowed[action].includes(run.status)) return "stale";
    if (action === "pause" || action === "stop") {
      set = "status=?,note='',claim=NULL,lease_until=0";
      params = [action === "stop" ? "cancelled" : "paused"];
    } else {
      const auth = await permission(env, run);
      if (auth.error) return auth.error;
      const gate = await evaluateAccess(env, { ...auth, checkQuota: true, checkTokenBudget: true });
      if (!gate.allowed) return "quota";
      const revision = await revisionOf(env, run);
      if (revision == null) return "project";
      const s = JSON.parse(run.state);
      if (run.project_rev !== revision) {
        // Changes made by another conversation invalidate all previous reviews.
        Object.assign(s, initialState(), {
          accepted: s.accepted,
          writes: s.writes,
          needsReview: true,
          notes: [
            "The user modified the project. Inspect current source and assign a fresh task before completion."
          ]
        });
        delete s.testing;
        delete s.task;
        delete s.checks;
        delete s.snapshot;
        s.feedback = "";
      }
      s.invalid = 0;
      s.turns = 0;
      s.repairs = 0;
      set = "status='ready',due=?,note='',claim=NULL,lease_until=0,failures=0,state=?,project_rev=?";
      params = [stamp, JSON.stringify(s), revision];
    }
  }
  const result = await env.DB.prepare(
    `UPDATE project_runs SET ${set},updated_at=?
    WHERE id=? AND owner_id=? AND thread_id=? AND status=? AND budget=?`
  )
    .bind(...params, stamp, run.id, t.owner_id, t.id, run.status, run.budget)
    .run();
  if (!result.meta.changes) return "stale";
  env.DB.schemaIdentity?.flush?.();
  env.wakeProjects?.();
  return null;
}

export const reasonText = (key, fa) => {
  const reasons = {
    project: ["پروژه یا گفتگوی اصلی را باز کن.", "Open the original project and chat."],
    plan: ["ابتدا حالت ساخت را فعال کن.", "Enable Build first."],
    disabled: ["ابزارهای پروژه یا عامل‌ها غیرفعال‌اند.", "Workspace or agent tools disabled."],
    limit: ["بودجه خارج از محدودهٔ مدیر است.", "Budget outside operator limits."],
    access: ["دسترسی فعلی اجازهٔ ادامه نمی‌دهد.", "Access is currently unavailable."],
    approval: [
      "حالت تأیید تک‌تک ابزارها با اجرای خودکار سازگار نیست. از گفتگوی عادی استفاده کن.",
      "Per-tool approval is active. Use interactive chat."
    ],
    quota: ["سهمیهٔ پیام یا ابزار تمام شده است.", "Message or tool quota reached."],
    daily: [
      "منتظر آزاد شدن سهمیهٔ ۲۴ ساعته. ادامه خودکار است.",
      "Waiting for rolling daily budget. Retries automatically."
    ],
    small: [
      "سقف روزانه برای یک گام کافی نیست. /quiet را بررسی کن.",
      "Daily limit too small for one step. See /quiet."
    ],
    stale: ["وضعیت تغییر کرده است. پنل را تازه کن.", "State changed. Refresh the panel."],
    changed: [
      "فایل‌ها بیرون از این اجرا تغییر کردند. ادامه، برنامه را از نو ارزیابی می‌کند.",
      "External edit detected. Resume to replan against the current files."
    ],
    budget: ["بودجهٔ باقی‌مانده برای گام بعد کافی نیست.", "Insufficient project budget for another step."],
    provider: [
      "پاسخ مدل دریافت نشد. تنظیمات و زمان پاسخ سرویس را بررسی کن.",
      "Model call failed. Check provider and timeout."
    ],
    interrupted: [
      "اجرا چند بار قطع شد. محدودیت زمان هاست را بررسی کن.",
      "Repeated interruptions. Check host runtime limits."
    ],
    loop: ["پیشرفت متوقف شد. هدف و آخرین گزارش را بررسی کن.", "No progress. Review the goal and latest report."],
    checks: ["بررسی پروژه پس از چند تلاش موفق نشد.", "Repeated verification or review failure."],
    blocked: ["عامل به راهنمایی نیاز دارد.", "The agent needs input."],
    internal: ["خطای داخلی در یک گام. گزارش سرور را بررسی کن.", "Step failed. Check server logs."]
  };
  return reasons[key]?.[fa ? 0 : 1] || "";
};

export async function activeRun(env, t) {
  if (!t?.project_id) return null;
  return env.DB.prepare(
    "SELECT id,thread_id FROM project_runs WHERE project_id=? AND owner_id=? AND status='ready'"
  )
    .bind(t.project_id, t.owner_id)
    .first();
}

export async function pauseProject(env, t, threadOnly = false) {
  if (!t?.project_id) return false;
  const result = await env.DB.prepare(
    `UPDATE project_runs SET status='paused',claim=NULL,lease_until=0,note='',updated_at=?
    WHERE project_id=? AND owner_id=? AND status='ready' ${threadOnly ? "AND thread_id=?" : ""}`
  )
    .bind(now(), t.project_id, t.owner_id, ...(threadOnly ? [t.id] : []))
    .run();
  if (result.meta.changes) env.DB.schemaIdentity?.flush?.();
  return !!result.meta.changes;
}

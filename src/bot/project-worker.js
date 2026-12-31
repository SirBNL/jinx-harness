import { randomUUID } from "node:crypto";
import { chat } from "../ai/client.js";
import { applyAction, nextPrompt, verifyTask } from "../ai/orchestrator.js";
import { activeProviderOf, intEnv } from "../core/config.js";
import { permission, reasonText, revisionOf } from "../lib/project-runs.js";
import {
  estimateTranscriptTokens,
  estimateMessageTokens,
  estimateCostUsd,
  resolveModelSpecSync
} from "../lib/model-context.js";
import { normalizeUsage } from "../lib/tokens.js";
import { checkBackgroundTokenBudget } from "../lib/autonomous.js";
import { now, escHtml } from "../lib/util.js";
import { sendMessage } from "../lib/tg.js";

const owned = "id=? AND status='ready' AND claim=? AND lease_until>?";
const guard = { requireFirstChange: true };
const running = new WeakMap();

async function notify(env, run, s, status, reason) {
  if (status === "ready" || reason === "access" || reason === "project") return;
  const fa = run.lang === "fa";
  const title =
    status === "done"
      ? fa
        ? "پایان پروژه"
        : "Project finished"
      : status === "exhausted"
        ? fa
          ? "پایان بودجه"
          : "Budget reached"
        : fa
          ? "توقف پروژه"
          : "Project paused";
  const content = [
    title + " #" + run.id,
    run.goal.slice(0, 100),
    reasonText(reason, fa),
    status === "done" ? s.result : s.feedback?.slice(0, 500),
    s.checks?.split("\n").slice(0, 2).join(" · ")
  ].filter(Boolean);
  await sendMessage(
    env,
    run.owner_id,
    "<b>" + escHtml(content.shift()) + "</b>\n\n" + escHtml(content.join("\n\n")),
    {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: fa ? "مشاهدهٔ اجرا" : "View run",
              callback_data: "st:" + run.thread_id + ":job:" + run.id + ":view"
            }
          ]
        ]
      }
    }
  ).catch(() => {});
}

async function commit(env, run, s, outcome = {}) {
  const { status = "ready", note = "", delay = 2, statements = [], edit = false, retry = false } = outcome;
  const stamp = now();
  const db = env.DB;
  const save = db
    .prepare(
      `UPDATE project_runs SET status=?,state=?,note=?,project_rev=project_rev+?,
    updated_at=?,due=?,claim=NULL,lease_until=0,failures=? WHERE ${owned}
    AND project_rev=(SELECT revision FROM ws_projects WHERE id=project_id AND chat_id=owner_id)`
    )
    .bind(
      status,
      JSON.stringify(s),
      note,
      edit ? 1 : 0,
      stamp,
      stamp + delay,
      retry ? run.failures : 0,
      run.id,
      run.claim,
      stamp
    );
  // A proposal, its pre-edit snapshot, and the next role become visible together.
  const [result] = await db.batch([save, ...statements], guard);
  if (!result.meta.changes) {
    const paused = await db
      .prepare(
        `UPDATE project_runs SET status='paused',note='changed',
      claim=NULL,lease_until=0,updated_at=? WHERE ${owned}`
      )
      .bind(stamp, run.id, run.claim, stamp)
      .run();
    if (paused.meta.changes) await notify(env, run, JSON.parse(run.state), "paused", "changed");
    return;
  }
  db.schemaIdentity?.flush?.();
  await notify(env, run, s, status, note);
}

async function claimNext(env, sliceMs) {
  const at = now();
  const db = env.DB;
  const row = await db
    .prepare(
      `SELECT * FROM project_runs WHERE status='ready' AND due<=? AND lease_until<=?
    ORDER BY due,updated_at,id LIMIT 1`
    )
    .bind(at, at)
    .first();
  if (!row) return null;
  const claim = randomUUID();
  const got = await db
    .prepare(
      `UPDATE project_runs SET claim=?,lease_until=?,failures=failures+1
    WHERE id=? AND status='ready' AND due<=? AND lease_until<=? AND calls=? AND updated_at=?`
    )
    .bind(claim, at + Math.ceil(sliceMs / 1000) + 25, row.id, at, at, row.calls, row.updated_at)
    .run();
  return got.meta.changes ? { ...row, claim, failures: row.failures + 1 } : null;
}

// Reserve before network I/O. Lost or ambiguous calls keep their conservative
// estimate. The same row feeds rolling background limits across restarts.
async function reserve(env, run, amount, model) {
  const ts = now(),
    db = env.DB;
  const [, insert] = await db.batch(
    [
      db
        .prepare(
          `UPDATE project_runs SET spent=spent+?,estimated=estimated+1,calls=calls+1
      WHERE ${owned} AND spent+?<=budget`
        )
        .bind(amount, run.id, run.claim, ts, amount),
      db
        .prepare(
          `INSERT INTO token_usage(ts,hour_bucket,user_id,chat_id,model,source,prompt_tokens,total_tokens,estimated)
      VALUES (?,?,?,?,?,'project',?,?,1)`
        )
        .bind(ts, ts - (ts % 3600), run.owner_id, run.owner_id, model, amount, amount)
    ],
    guard
  );
  if (!insert) return null;
  db.schemaIdentity?.flush?.();
  return insert.meta.last_row_id;
}

async function settle(env, run, id, reserved, response, spec, prompt) {
  const db = env.DB;
  const u = normalizeUsage(response.usage, prompt, estimateMessageTokens(response.message));
  // Missing provider usage cannot reveal hidden reasoning. Retain the output allowance.
  if (u.estimated && u.total < reserved) {
    u.completion += reserved - u.total;
    u.total = reserved;
  }
  const [settled] = await db.batch(
    [
      db
        .prepare(`UPDATE project_runs SET spent=spent+?,estimated=estimated-? WHERE ${owned}`)
        .bind(u.total - reserved, 1 - u.estimated, run.id, run.claim, now()),
      db
        .prepare(
          `UPDATE token_usage SET model=?,prompt_tokens=?,completion_tokens=?,cached_tokens=?,reasoning_tokens=?,
      total_tokens=?,estimated=?,context_tokens=?,context_limit=?,cost_usd=? WHERE id=? AND user_id=? AND source='project'`
        )
        .bind(
          response.model || spec.model || "",
          u.prompt,
          u.completion,
          u.cached,
          u.reasoning,
          u.total,
          u.estimated,
          u.prompt,
          spec.contextTokens,
          estimateCostUsd(spec, u.prompt, u.completion, u.cached),
          id,
          run.owner_id
        )
    ],
    guard
  );
  return !!settled.meta.changes;
}

async function step(env, run, s, sliceMs) {
  const pause = (note) => commit(env, run, s, { status: "paused", note });
  if (run.failures > 3) return pause("interrupted");
  const auth = await permission(env, run);
  if (auth.error) return pause(auth.error);
  if (run.project_rev !== (await revisionOf(env, run))) return pause("changed");
  const { thread, cfg } = auth;
  const ctx = { ...auth, env, studio: thread, state: {}, source: "private" };
  if (s.role === "check") return commit(env, run, s, await verifyTask(ctx, s));
  const daily = await checkBackgroundTokenBudget(env, run.owner_id);
  const ceiling = Number(env.JINX_BG_DAILY_TOKEN_CAP);
  const cap = ceiling > 0 ? Math.min(daily.cap, ceiling) : daily.cap;
  const left = cap - daily.used;
  const defer = () => commit(env, run, s, { note: "daily", delay: 900 });
  if (left < 512) return defer();
  const request = await nextPrompt(env, run, s, thread);
  const provider = activeProviderOf(cfg);
  const spec = resolveModelSpecSync(env, cfg, { model: provider?.model || cfg.agent.model || env.JINX_MODEL });
  const prompt = Math.ceil(estimateTranscriptTokens(request.messages, request.tools) * 1.25) + 128;
  const minimum = prompt + 384;
  if (run.budget - run.spent < minimum) return commit(env, run, s, { status: "exhausted", note: "budget" });
  if (cap < minimum) return pause("small");
  if (left < minimum) return defer();
  const output = Math.floor(
    Math.min(
      { low: 1200, medium: 2000, high: 3000, max: 4000 }[thread.effort],
      Number(cfg.agent.max_tokens) || 4096,
      spec.maxOutputTokens,
      spec.contextTokens - prompt,
      run.budget - run.spent - prompt,
      left - prompt
    )
  );
  if (!Number.isFinite(output) || output < 128) return pause("provider");
  const amount = prompt + output;
  const ticket = await reserve(env, run, amount, spec.model || "");
  if (!ticket) return;
  let response;
  try {
    response = await chat(env, {
      ...request,
      stream: false,
      effort: thread.effort,
      max_tokens: output,
      deadlineAt: Date.now() + sliceMs,
      signal: AbortSignal.timeout(sliceMs)
    });
  } catch {
    return commit(env, run, s, {
      status: run.failures >= 3 ? "paused" : "ready",
      note: "provider",
      delay: 15 * run.failures,
      retry: true
    });
  }
  if (!(await settle(env, run, ticket, amount, response, spec, prompt))) return;
  const latest = await permission(env, run);
  if (latest.error) return pause(latest.error);
  if (run.project_rev !== (await revisionOf(env, run))) return pause("changed");
  const outcome = await applyAction({ ...ctx, ...latest, studio: latest.thread }, run, s, response.message);
  return commit(env, run, s, outcome);
}

// One in-flight model request for the entire instance. No Telegram update,
// alarm, or heartbeat waits for a model to finish.
export async function projectTick(env, windowMs = Infinity) {
  const key = env.DB.schemaIdentity ?? env.DB;
  if (running.has(key)) return false;
  running.set(key, true);
  try {
    const sliceMs = Math.min(windowMs, intEnv(env.JINX_PROJECT_SLICE_MS, 20000, { min: 3000, max: 120000 }));
    const run = await claimNext(env, sliceMs);
    if (!run) return false;
    try {
      await step(env, run, JSON.parse(run.state), sliceMs);
    } catch (e) {
      console.error("[project] step failed", run.id, e.name, e.code || "");
      // Restore only the durable state, never an uncommitted in-memory proposal.
      await commit(env, run, JSON.parse(run.state), {
        note: "internal",
        status: run.failures >= 3 ? "paused" : "ready",
        delay: 30,
        retry: true
      });
    }
    return true;
  } finally {
    running.delete(key);
  }
}

export function startProjectWorker(env, maxLife) {
  const until = Number(maxLife) >= 5000 ? Date.now() + Number(maxLife) : Infinity;
  let timer,
    active = false;
  function schedule(delay) {
    if (active) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      active = true;
      let soon = false;
      try {
        if (Date.now() + 4000 > until) return;
        soon = await projectTick(env, until - Date.now() - 1000);
      } catch (e) {
        console.error("[project] queue unavailable", e.name);
      } finally {
        active = false;
        if (Date.now() + 4000 < until) schedule(soon ? 2000 : 10000);
      }
    }, delay);
    timer.unref?.();
  }
  env.wakeProjects = () => schedule(30);
  env.wakeProjects();
}

import { evaluateAccess } from "../core/access.js";
import { checkBackgroundTokenBudget } from "../lib/autonomous.js";
import { ensureManageable } from "../lib/channels.js";
import { mdToTgHtml, premiumize } from "../lib/format.js";
import { kickEngine } from "../lib/kick.js";
import { errText, logEvent, notifyAdmin } from "../lib/log.js";
import { advanceRecurring } from "../lib/schedule.js";
import { isAdmin } from "../lib/settings.js";
import { sendMessage, sendRawText, sendRichMessage, TgError } from "../lib/tg.js";
import { emojiMap } from "../lib/users.js";
import { escHtml, jsonTry, now } from "../lib/util.js";

const MAX_ATTEMPTS = 5;
const LEASE_SEC = 180;
const CLAIM_WINDOW_MS = 120000;
const OWNED = "id=? AND status='running' AND claim_id=? AND lease_until>?";

// Each worker owns a particular occurrence. A late response from an old
// worker cannot overwrite cancellation, a retry or the next occurrence.
function taskRun(env, task, payload) {
  const update = async (set, ...params) => {
    const r = await env.DB.prepare(`UPDATE tasks SET ${set} WHERE ${OWNED}`)
      .bind(...params, task.id, task.claim_id, now()).run();
    return !!r.meta.changes;
  };
  return {
    isCurrent: async () => !!await env.DB.prepare(`SELECT 1 FROM tasks WHERE ${OWNED}`)
      .bind(task.id, task.claim_id, now()).first(),
    renew: () => update("lease_until=?", now() + LEASE_SEC),
    async saveProgress(msgs) {
      // Keep the latest tool history for crash recovery without making a
      // still-active job runnable by the next heartbeat.
      const history = [];
      let size = 0;
      for (let i = msgs.length - 1; i > 0 && history.length < 50 && size < 60000; i--) {
        size += JSON.stringify(msgs[i]).length;
        history.unshift(msgs[i]);
      }
      payload.history = history;
      return update("payload=?", JSON.stringify(payload));
    },
    finish: (set, ...params) => update(set + ", claim_id=NULL, lease_until=NULL", ...params)
  };
}

async function fireReminder(env, task, payload, cfg, run, admin) {
  const message = String(payload.message || "");
  if (!message) throw new Error("Missing reminder text");
  const chatId = Number(payload.target_chat_id) || task.chat_id;
  if (chatId !== task.chat_id) {
    // Registration and Telegram roles can change after a reminder was created.
    const gate = await ensureManageable(env, chatId, task.user_id, admin, "post", { fresh: true });
    if (!gate.ok) throw new Error("Scheduled delivery blocked: " + gate.error);
  }
  if (payload.plain) {
    if (await run.isCurrent()) await sendRawText(env, chatId, message, { link_preview_options: { is_disabled: true } });
    return;
  }
  const lib = cfg.premium.custom_emoji ? await emojiMap(env) : new Map();
  if (cfg.agent.reply_mode === "rich") {
    const markdown = premiumize(message, "rich", lib, cfg.premium.emoji_density);
    if (!await run.isCurrent()) return;
    try {
      await sendRichMessage(env, chatId, { markdown });
      return;
    } catch (e) {
      // Only a definitive format/method rejection warrants an immediate
      // fallback. Respect rate limits and ambiguous transport failures.
      if (!(e instanceof TgError) || ![400, 404].includes(e.code)) throw e;
    }
  }
  const text = premiumize(message, "html", lib, cfg.premium.emoji_density);
  if (await run.isCurrent()) await sendMessage(env, chatId, mdToTgHtml(text));
}

async function execute(env, task, payload, cfg, run, agentRunner) {
  const admin = await isAdmin(env, task.user_id);
  const user = task.user_id ? { id: task.user_id } : null;
  const chat = { id: task.chat_id, type: task.chat_id > 0 ? "private" : "supergroup" };
  const gate = await evaluateAccess(env, {
    user, chat, cfg, admin, checkTokenBudget: task.type === "job"
  });
  const capped = gate.code === "TOKEN_BUDGET" ||
    (gate.allowed && task.type === "job" && !(await checkBackgroundTokenBudget(env, task.user_id)).ok);
  if (capped || gate.code === "MAINTENANCE") {
    // No work has started. A budget/maintenance deferral costs no attempts.
    const delay = capped ? 3600 : 120;
    await run.finish("status='pending', run_at=?, attempts=attempts-1", now() + delay);
    return;
  }
  if (!gate.allowed) throw new Error("Task blocked: " + gate.code);

  let result = null;
  if (task.type === "reminder") {
    await fireReminder(env, task, payload, cfg, run, admin);
  } else {
    if (!await run.isCurrent()) return;
    const outcome = await agentRunner(env, {
      chat, user, text: "", source: "job", taskId: task.id, taskRun: run,
      jobHistory: Array.isArray(payload.history) ? payload.history : [],
      jobGoal: String(payload.goal || ""),
      maxIterationsOverride: Math.min(25, Math.max(2, Number(payload.budget) || 8))
    });
    if (outcome?.stopped) {
      await run.finish("status='cancelled', finished_at=?", now());
      return;
    }
    if (outcome?.deliveryFailed) {
      // Replaying the whole agent could repeat tools with side effects.
      await run.finish("status='failed', finished_at=?, result=?", now(), "Job output could not be delivered");
      return;
    }
    if (!outcome?.ok) throw new Error(outcome?.error || "No job result");
    if (outcome.continued) {
      if (task.attempts >= MAX_ATTEMPTS) throw new Error("Job continuation limit reached");
      await run.finish("status='pending', run_at=?", now() + 15);
      return;
    }
    result = outcome.silent ? "(silent)" : outcome.finalText?.slice(0, 4000) || "(delivered via tools)";
    payload.history = [];
  }
  const end = now();
  const next = advanceRecurring({ payload }, end, env.TIMEZONE || "Asia/Tehran");
  const saved = next
    ? await run.finish("status='pending', run_at=?, attempts=0, finished_at=NULL, result=?, payload=?",
        next, result, JSON.stringify(payload))
    : await run.finish("status='done', finished_at=?, result=?", end, result);
  if (saved && task.type === "reminder") {
    void logEvent(env, { type: "reminder_fired", detail: { task: task.id, chat: payload.target_chat_id || task.chat_id } });
  }
}

async function handleFailure(env, task, run, error) {
  const message = errText(error).slice(0, 400);
  const terminal = task.attempts >= MAX_ATTEMPTS;
  const wait = Math.max(30 * 2 ** (task.attempts - 1), Math.ceil(Number(error?.retry_after) || 0));
  const saved = terminal
    ? await run.finish("status='failed', finished_at=?, result=?", now(), "error: " + message)
    : await run.finish("status='pending', run_at=?", now() + wait);
  if (!saved) return;
  if (terminal) void notifyAdmin(env, `⚠️ تسک <code>#${task.id}</code> ناموفق شد.\n<code>${escHtml(message.slice(0, 200))}</code>`);
  void logEvent(env, { type: "task_error", detail: { task: task.id, attempt: task.attempts, error: message } });
}

export async function runDueTasks(env, cfg, agentRunner) {
  const started = Date.now();
  const at = now();
  await env.DB.prepare(
    `UPDATE tasks SET status='failed', finished_at=?, result='max attempts reached', claim_id=NULL, lease_until=NULL
     WHERE status='running' AND lease_until<=? AND attempts>=?`
  ).bind(at, at, MAX_ATTEMPTS).run();
  await env.DB.prepare(
    `UPDATE tasks SET status='pending', claim_id=NULL, lease_until=NULL
     WHERE status='running' AND lease_until<=?`
  ).bind(at).run();
  const due = await env.DB.prepare(
    "SELECT id FROM tasks WHERE status='pending' AND run_at<=? ORDER BY run_at, id LIMIT 3"
  ).bind(at).all();
  for (const { id } of due.results) {
    if (Date.now() - started > CLAIM_WINDOW_MS) break;
    const task = await env.DB.prepare(
      `UPDATE tasks SET status='running', attempts=COALESCE(attempts,0)+1,
         claim_id=lower(hex(randomblob(16))), lease_until=?
       WHERE id=? AND status='pending' AND run_at<=? RETURNING *`
    ).bind(now() + LEASE_SEC, id, at).first();
    if (!task) continue;
    const payload = jsonTry(task.payload, null);
    const run = taskRun(env, task, payload);
    const timer = setInterval(() => {
      run.renew().then(active => { if (!active) clearInterval(timer); })
        .catch(e => console.error("Task lease renewal failed", errText(e)));
    }, LEASE_SEC * 1000 / 3);
    timer.unref?.();
    try {
      if (!payload || (task.type === "job" ? !payload.goal : task.type !== "reminder")) {
        throw new Error("Invalid task payload or type");
      }
      await execute(env, task, payload, cfg, run, agentRunner);
    } catch (error) {
      await handleFailure(env, task, run, error);
    } finally {
      clearInterval(timer);
    }
  }
  if (due.results.length) kickEngine(env);
}

// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/bot/cron.js

import { runAgent } from "../ai/agent.js";
import { __JINX_V9__ } from "../core/cortex-v9.js";
import { autonomousTick } from "../lib/autonomous.js";
import { premiumize } from "../lib/format.js";
import { logEvent, notifyAdmin } from "../lib/log.js";
import { getConfig, getSnapshot } from "../lib/settings.js";
import { sendMessage } from "../lib/tg.js";
import { emojiMap } from "../lib/users.js";
import { now } from "../lib/util.js";

function parsePayload(t) {
  try {
    return typeof t.payload === "string" ? JSON.parse(t.payload) : t.payload || {};
  } catch {
    return {};
  }
}
async function advanceTask(env, task, firedAt) {
  const payload = parsePayload(task);
  const when = payload.when;
  if (!when) return null;
  if (when.interval_min && when.interval_min > 0) return firedAt + Math.round(when.interval_min * 60);
  if (when.daily || when.weekly) {
    const { computeNext: computeNext2 } = await import("../tools/schedule.js");
    return computeNext2(when, firedAt + 60, env.TIMEZONE || "Asia/Tehran");
  }
  return null;
}
async function cronTick(env, opts = {}) {
  const t0 = now();
  const tickStart = Date.now();
  const cfg = await getConfig(env);
  let autonomousStats = null;
  try { await __JINX_V9__.cronMaintenance(env, cfg); } catch {}
  await env.DB.prepare(
    `UPDATE tasks SET status='failed', finished_at=?, result='max attempts reached'
     WHERE status='running' AND run_at < ? AND attempts >= ?`
  ).bind(t0, t0 - STUCK_GRACE_SEC, MAX_ATTEMPTS).run();
  await env.DB.prepare(
    `UPDATE tasks SET status='pending', run_at=?
     WHERE status='running' AND run_at < ?`
  ).bind(t0 + 5, t0 - STUCK_GRACE_SEC).run();
  const due = await env.DB.prepare(
    `SELECT * FROM tasks WHERE status IN ('pending','running') AND run_at <= ? ORDER BY run_at ASC LIMIT 3`
  ).bind(t0).all();
  for (const task of due.results || []) {
    if (Date.now() - tickStart > CLAIM_WINDOW_MS) {
      break;
    }
    const claim = await env.DB.prepare(
      `UPDATE tasks SET status='running', attempts = attempts + 1 WHERE id = ? AND status IN ('pending','running') AND run_at <= ?`
    ).bind(task.id, t0).run();
    if (!claim.meta.changes) continue;
    const payload = parsePayload(task);
    try {
      if (task.type === "reminder") {
        await fireReminder(env, task, payload, cfg);
      } else {
        await fireJob(env, task, payload, cfg);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if ((task.attempts ?? 0) + 1 >= MAX_ATTEMPTS) {
        await env.DB.prepare(`UPDATE tasks SET status='failed', finished_at=?, result=? WHERE id=?`).bind(now(), `error: ${msg.slice(0, 400)}`, task.id).run();
        void notifyAdmin(env, `\u26A0\uFE0F \u062A\u0633\u06A9 <code>#${task.id}</code> \u067E\u0633 \u0627\u0632 \u0686\u0646\u062F \u062A\u0644\u0627\u0634 \u0646\u0627\u0645\u0648\u0641\u0642 \u0634\u062F:
<code>${msg.slice(0, 200)}</code>`);
      } else {
        await env.DB.prepare(`UPDATE tasks SET status='pending', run_at=? WHERE id=?`).bind(now() + 120, task.id).run();
      }
      void logEvent(env, { type: "task_error", detail: { task: task.id, error: msg.slice(0, 200) } });
    }
  }
  if (cfg.autonomous.enabled) {
    const interval = Math.max(5, cfg.autonomous.interval_min);
    const last = await env.DB.prepare("SELECT value FROM counters WHERE key='auto:last'").first();
    if (!last || t0 - last.value >= interval * 60) {
      await env.DB.prepare(
        `INSERT INTO counters (key, value, window) VALUES ('auto:last', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).bind(t0, t0).run();
      const snap = await getSnapshot(env);
      if (snap.admin_id) {
        try {
          await runAgent(env, {
            chat: { id: snap.admin_id, type: "private" },
            user: { id: snap.admin_id, is_premium: true },
            text: "",
            source: "job",
            jobGoal: cfg.autonomous.prompt,
            maxIterationsOverride: 6
          });
        } catch (e) {
          void logEvent(env, { type: "autonomous_error", detail: { error: String(e).slice(0, 200) } });
        }
      }
    }
  }
  // v2.4 Proactive 24/7 Autonomous Engine (zero-token watchers, webhooks, missions, quiet hours, digests)
  try {
    autonomousStats = await autonomousTick(env, {
      budgetMs: opts.budgetMs || 14000,
      maxWatchers: opts.maxWatchers || 8,
      maxEvents: opts.maxEvents || 2,
      maxMissions: opts.maxMissions ?? 1
    });
  } catch (e) {
    void logEvent(env, { type: "autonomous_tick_error", detail: { error: String(e).slice(0, 200) } });
  }
  try {
    const day = Math.floor(t0 / 86400);
    const cur = await env.DB.prepare("SELECT value FROM counters WHERE key='cleanup:day'").first();
    if (!cur || cur.value < day) {
      await env.DB.prepare(
        `INSERT INTO counters (key, value, window) VALUES ('cleanup:day', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      ).bind(day, t0).run();
      await env.DB.batch([
        env.DB.prepare(
          "DELETE FROM counters WHERE (key LIKE 'msgs:%' OR key LIKE 'guest:%' OR key LIKE 'tools:%' OR key LIKE 'admnotify:%') AND window < ?"
        ).bind(t0 - RETENTION.quota_counters_sec),
        env.DB.prepare("DELETE FROM counters WHERE key LIKE 'cancel:%' AND window < ?").bind(t0 - RETENTION.cancel_flags_sec),
        env.DB.prepare("DELETE FROM events WHERE ts < ?").bind(t0 - RETENTION.events_days * 86400),
        env.DB.prepare(
          "DELETE FROM tasks WHERE status IN ('done','failed','cancelled') AND finished_at IS NOT NULL AND finished_at < ?"
        ).bind(t0 - RETENTION.finished_tasks_days * 86400),
        env.DB.prepare("DELETE FROM messages WHERE ts < ?").bind(t0 - RETENTION.messages_days * 86400)
      ]);
      // Prune telemetry & autonomous tables independently so missing tables on older DBs never block core cleanup
      await env.DB.prepare("DELETE FROM token_usage WHERE ts < ?").bind(t0 - RETENTION.token_usage_days * 86400).run().catch(() => {});
      await env.DB.prepare("DELETE FROM context_compactions WHERE ts < ?").bind(t0 - RETENTION.compactions_days * 86400).run().catch(() => {});
      await env.DB.prepare("DELETE FROM autonomous_events WHERE created_at < ?").bind(t0 - RETENTION.events_days * 86400).run().catch(() => {});
      await env.DB.prepare("DELETE FROM digest_queue WHERE flushed_at IS NOT NULL AND flushed_at < ?").bind(t0 - RETENTION.events_days * 86400).run().catch(() => {});
      void logEvent(env, { type: "retention_cleanup", detail: { day } });
    }
  } catch {
  }
  return { ok: true, durationMs: Date.now() - tickStart, autonomous: autonomousStats };
}
async function fireReminder(env, task, payload, cfg) {
  const message = String(payload.message || "");
  const chatId = Number(payload.target_chat_id) || task.chat_id;
  const lib = cfg.premium.custom_emoji ? await emojiMap(env) : /* @__PURE__ */ new Map();
  const useRich = cfg.agent.reply_mode === "rich";
  const text = premiumize(message, useRich ? "rich" : "html", lib, cfg.premium.emoji_density);
  let delivered = false;
  if (useRich) {
    const { sendRichMessage: sendRichMessage2 } = await import("../lib/tg.js");
    delivered = await sendRichMessage2(env, chatId, { markdown: text }, {}).then(() => true).catch(() => false);
  }
  if (!delivered) {
    const { mdToTgHtml: mdToTgHtml2 } = await import("../lib/format.js");
    await sendMessage(env, chatId, mdToTgHtml2(text), { parse_mode: "HTML" });
  }
  const next = await advanceTask(env, task, now());
  if (next) {
    await env.DB.prepare(`UPDATE tasks SET status='pending', run_at=?, attempts=0 WHERE id=?`).bind(next, task.id).run();
  } else {
    await env.DB.prepare(`UPDATE tasks SET status='done', finished_at=? WHERE id=?`).bind(now(), task.id).run();
  }
  void logEvent(env, { type: "reminder_fired", detail: { task: task.id, chat: chatId } });
}
async function fireJob(env, task, payload, _cfg) {
  const history = Array.isArray(payload.history) ? payload.history : [];
  const result = await runAgent(env, {
    chat: { id: task.chat_id, type: task.chat_id > 0 ? "private" : "supergroup" },
    user: task.user_id ? { id: task.user_id } : null,
    text: "",
    source: "job",
    taskId: task.id,
    jobHistory: history,
    jobGoal: String(payload.goal || ""),
    maxIterationsOverride: Math.min(25, Math.max(2, Number(payload.budget) || 8))
  });
  void result;
}
var MAX_ATTEMPTS = 5;
var STUCK_GRACE_SEC = 600;
var CLAIM_WINDOW_MS = 2 * 60 * 1e3;
var RETENTION = {
  quota_counters_sec: 48 * 3600,
  // msgs: guest: tools: admnotify: buckets
  cancel_flags_sec: 24 * 3600,
  // cancel:<chat> leftovers
  events_days: 30,
  finished_tasks_days: 30,
  messages_days: 180,
  token_usage_days: 90,
  compactions_days: 90
  // context window only ever reads the last ~N anyway
};

export {
  cronTick
};

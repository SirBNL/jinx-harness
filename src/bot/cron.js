// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/bot/cron.js

import { expireDeliveries } from "./media.js";
import { runAgent } from "../ai/agent.js";
import { __JINX_V9__ } from "../core/cortex-v9.js";
import { autonomousTick, checkBackgroundTokenBudget } from "../lib/autonomous.js";
import { runDueTasks } from "./scheduler.js";
import { logEvent } from "../lib/log.js";
import { getConfig, getSnapshot } from "../lib/settings.js";
import { now } from "../lib/util.js";

async function cronTick(env, opts = {}) {
  const t0 = now();
  const tickStart = Date.now();
  env.wakeProjects?.();
  const cfg = await getConfig(env);
  let autonomousStats = null;
  try { await __JINX_V9__.cronMaintenance(env, cfg); } catch {}
  await expireDeliveries(env).catch(() => logEvent(env, { type: "delivery_cleanup_error" }));
  await runDueTasks(env, cfg, runAgent);
  if (cfg.autonomous.enabled) {
    const interval = Math.max(5, cfg.autonomous.interval_min);
    const claim = await env.DB.prepare(
      `INSERT INTO counters (key, value, window) VALUES ('auto:last', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE counters.value <= ?`
    ).bind(t0, t0, t0 - interval * 60).run();
    if (claim.meta.changes) {
      const snap = await getSnapshot(env);
      if (snap.admin_id && (await checkBackgroundTokenBudget(env, snap.admin_id)).ok) {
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
      maxWatchers: opts.maxWatchers ?? 8,
      maxEvents: opts.maxEvents ?? 2,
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
          "DELETE FROM counters WHERE (key LIKE 'msgs:%' OR key LIKE 'guest:%' OR key LIKE 'tools:%' OR key LIKE 'admnotify:%' OR key LIKE 'digest:last:%') AND window < ?"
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

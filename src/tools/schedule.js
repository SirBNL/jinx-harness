// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/schedule.js

import { ensureManageable } from "../lib/channels.js";
import { kickEngine } from "../lib/kick.js";
import { now } from "../lib/util.js";

function wallParts(tz, atSec) {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hour12: false
    });
    const parts = fmt.formatToParts(new Date(atSec * 1e3));
    const get = (t) => parts.find((p) => p.type === t)?.value;
    const wd = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
    let hour = parseInt(get("hour") || "0", 10);
    if (hour === 24) hour = 0;
    return { dow: wd[get("weekday") || "Mon"] ?? 1, hour, minute: parseInt(get("minute") || "0", 10) };
  } catch {
    return { dow: 1, hour: 0, minute: 0 };
  }
}
function nextOccurrence(tz, fromSec, timeHHMM, dow) {
  const [h, m] = String(timeHHMM).split(":").map((n) => parseInt(n, 10) || 0);
  const wp = wallParts(tz, fromSec);
  const nowMin = wp.hour * 60 + wp.minute;
  const tMin = h * 60 + m;
  if (dow == null) {
    let delta = ((tMin - nowMin) % 1440 + 1440) % 1440;
    if (delta < 2) delta += 1440;
    return fromSec + delta * 60 + 30;
  }
  for (let d = 0; d < 8; d++) {
    const candidateDow = (wp.dow - 1 + d) % 7 + 1;
    if (candidateDow !== dow) continue;
    if (d === 0 && tMin > nowMin + 1) return fromSec + (tMin - nowMin) * 60 + 30;
    if (d > 0) return fromSec + d * 86400 + (tMin - nowMin) * 60 + 30;
  }
  return fromSec + 7 * 86400;
}
function computeNext(when, fromSec, tz) {
  if (!when || typeof when !== "object") return null;
  if (typeof when.unix === "number" && when.unix > fromSec + 30) return Math.round(when.unix);
  if (typeof when.delay_sec === "number" && when.delay_sec > 0) return fromSec + Math.max(MIN_DELAY_SEC, Math.round(when.delay_sec));
  if (typeof when.interval_min === "number" && when.interval_min > 0) {
    return fromSec + Math.max(MIN_INTERVAL_SEC, Math.round(when.interval_min * 60));
  }
  if (typeof when.daily === "string" && /^\d{1,2}:\d{2}$/.test(when.daily)) {
    return nextOccurrence(tz, fromSec, when.daily);
  }
  if (when.weekly && typeof when.weekly === "object" && /^\d{1,2}:\d{2}$/.test(String(when.weekly.time || ""))) {
    const dow = Number(when.weekly.dow ?? when.weekly.day ?? 1) || 1;
    return nextOccurrence(tz, fromSec, String(when.weekly.time), Math.min(7, Math.max(1, dow)));
  }
  return null;
}
function isRecurring(when) {
  return !!(when && (when.daily || when.weekly || when.interval_min));
}
function advanceRecurring(task, firedAt, tz) {
  const when = task.payload?.when ?? task.payload?.schedule;
  if (!isRecurring(when)) return null;
  if (when.interval_min) return firedAt + Math.max(MIN_INTERVAL_SEC, Math.round(when.interval_min * 60));
  return computeNext(when, firedAt + 60, tz);
}
var MIN_INTERVAL_SEC = 60;
var MIN_DELAY_SEC = 5;
var scheduleTools = [
  {
    meta: {
      name: "set_reminder",
      group: "schedule",
      emoji: "\u23F0",
      spec: {
        type: "function",
        function: {
          name: "set_reminder",
          description: 'Schedule a reminder/message for a chat. `when` is one of: {unix: <epoch seconds>} for one-shot, {delay_sec}, {daily: "HH:MM"} (bot timezone, recurs), {weekly: {dow: 1-7 (Mon=1), time: "HH:MM"}} (recurs), {interval_min} (recurs). Compute unix yourself from CURRENT_TIME. Always confirm the exact time to the user in their language. Optional chat_id: deliver into a DIFFERENT chat \u2014 e.g. the user\u2019s channel (cron-style scheduled channel posts): pass the channel id from verify_channel; the gate requires the requesting user to manage that chat (or you to be the bot owner).',
          parameters: {
            type: "object",
            properties: {
              when: { type: "object", description: "Schedule spec (see description)" },
              message: { type: "string", description: "Message to deliver when the reminder fires" },
              chat_id: { type: "integer", description: "Optional delivery target (e.g. the user\u2019s channel id from verify_channel). Default: this chat." }
            },
            required: ["when", "message"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot schedule tasks \u2014 ask the user to open a private chat with the bot first." };
      }
      const tz = ctx.env.TIMEZONE || "Asia/Tehran";
      const runAt = computeNext(args.when, now(), tz);
      if (!runAt) return { error: "Invalid or past `when`. Provide {unix}, {delay_sec}, {daily}, {weekly} or {interval_min}." };
      const message = String(args.message || "").trim();
      if (!message) return { error: "message required" };
      const recurring = isRecurring(args.when);
      const originChatId = ctx.chat.id;
      let targetChatId = originChatId;
      const wanted = Number(args.chat_id) || 0;
      if (wanted && wanted !== originChatId) {
        const gate = await ensureManageable(ctx.env, wanted, ctx.user?.id ?? 0, !!ctx.admin, "post");
        if (!gate.ok) return { error: gate.error };
        targetChatId = wanted;
      }
      const r = await ctx.env.DB.prepare(
        `INSERT INTO tasks (type, chat_id, user_id, payload, status, run_at, created_at)
     VALUES ('reminder', ?, ?, ?, 'pending', ?, ?) RETURNING id`
      ).bind(originChatId, ctx.user?.id ?? null, JSON.stringify({ message, when: args.when, recurring, ...targetChatId !== originChatId ? { target_chat_id: targetChatId } : {} }), runAt, now()).first();
      kickEngine(ctx.env);
      return {
        task_id: r?.id,
        type: "reminder",
        deliver_to: targetChatId,
        deliver_to_is_channel: targetChatId !== originChatId,
        run_at: runAt,
        run_at_iso: new Date(runAt * 1e3).toISOString(),
        timezone: tz,
        recurring
      };
    }
  },
  {
    meta: {
      name: "create_job",
      group: "schedule",
      emoji: "\u{1F916}",
      spec: {
        type: "function",
        function: {
          name: "create_job",
          description: "Create a 24/7 autonomous background job: at each scheduled time, YOU (the AI) wake up with full tool access and pursue the goal, then report to the chat. `when` follows the same spec as set_reminder (daily/weekly/interval/unix). Use for monitoring, digests, research pipelines, any recurring work.",
          parameters: {
            type: "object",
            properties: {
              goal: { type: "string", description: "What to accomplish on each wake-up" },
              when: { type: "object", description: 'Schedule spec: {daily:"HH:MM"} | {weekly:{dow,time}} | {interval_min} | {unix}' },
              budget_iterations: { type: "integer", description: "Max agent steps per wake-up (default 8)" }
            },
            required: ["goal", "when"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot create background jobs \u2014 ask the user to open a private chat with the bot first." };
      }
      const tz = ctx.env.TIMEZONE || "Asia/Tehran";
      const runAt = computeNext(args.when, now(), tz);
      if (!runAt) return { error: "Invalid or past `when`." };
      const goal = String(args.goal || "").trim();
      if (!goal) return { error: "goal required" };
      const payload = {
        goal,
        when: args.when,
        recurring: isRecurring(args.when),
        history: [],
        budget: Math.min(25, Math.max(2, Number(args.budget_iterations) || 8))
      };
      const r = await ctx.env.DB.prepare(
        `INSERT INTO tasks (type, chat_id, user_id, payload, status, run_at, created_at)
     VALUES ('job', ?, ?, ?, 'pending', ?, ?) RETURNING id`
      ).bind(ctx.chat.id, ctx.user?.id ?? null, JSON.stringify(payload), runAt, now()).first();
      kickEngine(ctx.env);
      return {
        task_id: r?.id,
        type: "job",
        run_at: runAt,
        run_at_iso: new Date(runAt * 1e3).toISOString(),
        timezone: tz,
        recurring: payload.recurring
      };
    }
  },
  {
    meta: {
      name: "list_tasks",
      group: "schedule",
      emoji: "\u{1F4CB}",
      spec: {
        type: "function",
        function: {
          name: "list_tasks",
          description: "List scheduled tasks (reminders + jobs) for this chat with their next run time, delivery target and status.",
          parameters: {
            type: "object",
            properties: {
              include_done: { type: "boolean", description: "Include finished/cancelled (default false)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const statusFilter = args.include_done ? "" : "AND status IN ('pending','running')";
      const rows2 = await ctx.env.DB.prepare(
        `SELECT id, type, status, run_at, payload FROM tasks
     WHERE chat_id = ? ${statusFilter} ORDER BY run_at ASC LIMIT 20`
      ).bind(ctx.chat.id).all();
      return {
        tasks: (rows2.results || []).map((t) => {
          let p = {};
          try {
            p = JSON.parse(t.payload);
          } catch {
          }
          return {
            id: t.id,
            type: t.type,
            status: t.status,
            next_run: new Date(t.run_at * 1e3).toISOString(),
            deliver_to: p.target_chat_id || t.chat_id,
            detail: t.type === "reminder" ? String(p.message || "").slice(0, 120) : String(p.goal || "").slice(0, 120)
          };
        })
      };
    }
  },
  {
    meta: {
      name: "cancel_task",
      group: "schedule",
      emoji: "\u{1F5D1}",
      spec: {
        type: "function",
        function: {
          name: "cancel_task",
          description: "Cancel a scheduled task (reminder or job) by its id.",
          parameters: {
            type: "object",
            properties: { id: { type: "integer", description: "Task id from list_tasks" } },
            required: ["id"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const id = Number(args.id);
      if (!id) return { error: "id required" };
      const r = await ctx.env.DB.prepare(
        `UPDATE tasks SET status = 'cancelled', finished_at = ?
     WHERE id = ? AND status IN ('pending','running') AND (? OR chat_id = ?)`
      ).bind(now(), id, ctx.admin ? 1 : 0, ctx.chat.id).run();
      return { cancelled: !!r.meta.changes, id };
    }
  }
];

export {
  advanceRecurring,
  computeNext,
  scheduleTools
};

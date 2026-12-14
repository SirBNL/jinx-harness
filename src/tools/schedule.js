// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/schedule.js

import { ensureManageable } from "../lib/channels.js";
import { cancelTask, scheduleTask } from "../lib/tasks.js";
export { advanceRecurring, computeNext } from "../lib/schedule.js";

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
          description: 'Schedule a reminder/message for a chat. `when` is one of: {unix: <epoch seconds>} for one-shot, {delay_sec}, {daily: "HH:MM"} (bot timezone, recurs), {weekly: {dow: 1-7 (Mon=1), time: "HH:MM"}} (recurs), {interval_min} (recurs). Compute unix yourself from CURRENT_TIME. Always confirm the exact time to the user in their language. Optional chat_id: deliver into a DIFFERENT chat \u2014 e.g. the user\u2019s channel (cron-style scheduled channel posts): pass the channel id from verify_channel; the requesting user must manage that chat.',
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
      const message = String(args.message || "").trim();
      if (!message) return { error: "message required" };
      const originChatId = ctx.chat.id;
      let targetChatId = originChatId;
      const wanted = Number(args.chat_id) || 0;
      if (wanted && wanted !== originChatId) {
        const gate = await ensureManageable(ctx.env, wanted, ctx.user?.id ?? 0, !!ctx.admin, "post");
        if (!gate.ok) return { error: gate.error };
        targetChatId = wanted;
      }
      const result = await scheduleTask(ctx.env, {
        type: "reminder", chatId: originChatId, userId: ctx.user?.id, when: args.when,
        payload: { message, ...targetChatId !== originChatId ? { target_chat_id: targetChatId } : {} }
      });
      if (result.error) return result;
      return { ...result, deliver_to: targetChatId, deliver_to_is_channel: targetChatId !== originChatId };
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
      const goal = String(args.goal || "").trim();
      if (!goal) return { error: "goal required" };
      return scheduleTask(ctx.env, {
        type: "job", chatId: ctx.chat.id, userId: ctx.user?.id, when: args.when,
        payload: {
          goal, history: [],
          budget: Math.min(25, Math.max(2, Number(args.budget_iterations) || 8))
        }
      });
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
        `SELECT id, chat_id, type, status, run_at, payload FROM tasks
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
      const cancelled = await cancelTask(ctx.env, {
        id, chatId: ctx.chat.id, userId: ctx.user?.id, admin: ctx.admin
      });
      return { cancelled, id };
    }
  }
];

export { scheduleTools };

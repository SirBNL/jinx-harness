// Jinx Harness v2.4.0 — Native LLM Tools for 24/7 Proactive Autonomy
// Enables natural-language setup of zero-token watchers, webhooks, long-horizon
// missions, quiet hours, and daily digests directly from chat.

import {
  createMission,
  createWatcher,
  deleteWatcher,
  flushDigestForUser,
  getAutonomyPrefs,
  listMissions,
  listWatchers,
  saveAutonomyPrefs,
  toggleWatcher,
  updateMissionState,
  updateMissionStatus
} from "../lib/autonomous.js";
import { kickEngine } from "../lib/kick.js";
import { jsonTry } from "../lib/util.js";

const autonomousTools = [
  {
    meta: {
      name: "watch_create",
      group: "schedule",
      emoji: "👁",
      spec: {
        type: "function",
        function: {
          name: "watch_create",
          description:
            "Create a ZERO-TOKEN 24/7 deterministic watcher or inbound webhook. Unlike create_job, watchers consume 0 LLM tokens when nothing changed and only wake the agent when a real change/condition/webhook fires. Kinds: 'url' (webpage content diff), 'rss' (RSS/Atom new items), 'json' (API JSON condition like 'bitcoin.usd < 60000' or 'tag_name changed'), 'uptime' (HTTP health/latency monitor, urgent alerts), 'webhook' (generates a secure POST /hooks/<id> endpoint with HMAC/Bearer secret).",
          parameters: {
            type: "object",
            properties: {
              name: { type: "string", description: "Short human label (e.g. 'BTC < 60k', 'Node.js Releases', 'My Site Uptime')" },
              kind: { type: "string", enum: ["url", "rss", "json", "uptime", "webhook"], description: "Sensor type" },
              target_url: { type: "string", description: "HTTP(S) URL to monitor (required for url, rss, json, uptime; omit for webhook)" },
              condition_expr: { type: "string", description: "Optional zero-eval condition for json/webhook (e.g. 'bitcoin.usd < 60000', 'status != \"ok\"', 'tag_name changed', 'items.length > 0') or focus regex for url" },
              interval_min: { type: "number", description: "Check interval in minutes (min 1, default 5; ignored for webhook)" },
              prompt_hint: { type: "string", description: "Optional instruction for what you should analyze/say when the watcher triggers" },
              quiet_bypass: { type: "boolean", description: "If true, alerts break through Quiet Hours immediately (default true for uptime)" }
            },
            required: ["name", "kind"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot create 24/7 watchers — ask the user to open a private chat first." };
      }
      const res = await createWatcher(ctx.env, {
        userId: ctx.user?.id ?? 0,
        chatId: ctx.chat.id,
        name: args.name,
        kind: args.kind,
        targetUrl: args.target_url || "",
        conditionExpr: args.condition_expr || "",
        intervalMin: args.interval_min || 5,
        promptHint: args.prompt_hint || "",
        quietBypass: !!args.quiet_bypass
      });
      if (!res.ok) return { error: res.error };
      kickEngine(ctx.env);
      return res.watcher;
    }
  },
  {
    meta: {
      name: "watch_list",
      group: "schedule",
      emoji: "📋",
      spec: {
        type: "function",
        function: {
          name: "watch_list",
          description: "List all 24/7 watchers and webhooks for this chat, including status, interval, errors, and trigger count.",
          parameters: {
            type: "object",
            properties: {
              include_disabled: { type: "boolean", description: "Include paused watchers (default true)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const list = await listWatchers(ctx.env, {
        userId: ctx.user?.id,
        chatId: ctx.chat.id,
        includeDisabled: args.include_disabled !== false,
        isAdmin: !!ctx.admin
      });
      return {
        watchers: list.map((w) => ({
          id: w.id,
          name: w.name,
          kind: w.kind,
          target_url: w.target_url,
          condition: w.condition_expr,
          interval_sec: w.interval_sec,
          enabled: !!w.enabled,
          paused_reason: w.paused_reason || null,
          consecutive_errors: w.consecutive_errors,
          trigger_count: w.trigger_count,
          last_value: w.last_value || null,
          webhook_path: w.kind === "webhook" ? `/hooks/${w.id}` : null
        }))
      };
    }
  },
  {
    meta: {
      name: "watch_toggle",
      group: "schedule",
      emoji: "⏯",
      spec: {
        type: "function",
        function: {
          name: "watch_toggle",
          description: "Pause or resume a 24/7 watcher by its id (resuming also resets its Circuit Breaker error count).",
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "Watcher id (e.g. w_abc123)" },
              enabled: { type: "boolean", description: "true to resume, false to pause" }
            },
            required: ["id", "enabled"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const res = await toggleWatcher(ctx.env, String(args.id || "").trim(), !!args.enabled, {
        userId: ctx.user?.id,
        chatId: ctx.chat.id,
        isAdmin: !!ctx.admin,
        reason: args.enabled ? null : "Paused by user"
      });
      if (!res.ok) return { error: "Watcher not found or permission denied." };
      if (args.enabled) kickEngine(ctx.env);
      return res;
    }
  },
  {
    meta: {
      name: "watch_delete",
      group: "schedule",
      emoji: "🗑",
      spec: {
        type: "function",
        function: {
          name: "watch_delete",
          description: "Permanently delete a 24/7 watcher or webhook by its id.",
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "Watcher id (e.g. w_abc123)" }
            },
            required: ["id"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const res = await deleteWatcher(ctx.env, String(args.id || "").trim(), {
        userId: ctx.user?.id,
        chatId: ctx.chat.id,
        isAdmin: !!ctx.admin
      });
      return res.ok ? res : { error: "Watcher not found or permission denied." };
    }
  },
  {
    meta: {
      name: "mission_create",
      group: "schedule",
      emoji: "🎯",
      spec: {
        type: "function",
        function: {
          name: "mission_create",
          description:
            "Create a Long-Horizon Autonomous Mission with persistent working memory (state_json) across wake-ups. Ideal for multi-day research, competitor tracking, daily briefings, or ongoing goal pursuit where the agent wakes up periodically, updates its own notebook, stays [[SILENT]] when nothing changed, and reports only meaningful progress.",
          parameters: {
            type: "object",
            properties: {
              title: { type: "string", description: "Short mission title" },
              goal: { type: "string", description: "Detailed autonomous goal & reporting criteria" },
              schedule: { type: "object", description: 'Schedule: {interval_min: 60} | {daily: "09:00"} | {weekly: {dow: 1, time: "09:00"}}' },
              max_runs_per_day: { type: "integer", description: "Max wake-ups per day (default 12)" },
              duration_days: { type: "number", description: "Optional auto-expiry in days (e.g. 7 or 30)" },
              initial_state: { type: "object", description: "Optional initial structured state JSON" }
            },
            required: ["title", "goal"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return { error: "Guest chats cannot create autonomous missions — open a private chat first." };
      }
      const res = await createMission(ctx.env, {
        userId: ctx.user?.id ?? 0,
        chatId: ctx.chat.id,
        title: args.title,
        goal: args.goal,
        schedule: args.schedule || { interval_min: 60 },
        maxRunsPerDay: args.max_runs_per_day || 12,
        durationDays: args.duration_days || null,
        initialState: args.initial_state || {},
        timezone: ctx.env.TIMEZONE || "Asia/Tehran"
      });
      if (!res.ok) return { error: res.error };
      kickEngine(ctx.env);
      return res.mission;
    }
  },
  {
    meta: {
      name: "mission_list",
      group: "schedule",
      emoji: "🗺",
      spec: {
        type: "function",
        function: {
          name: "mission_list",
          description: "List active and paused long-horizon missions with their schedule and saved state.",
          parameters: {
            type: "object",
            properties: {
              include_finished: { type: "boolean", description: "Include completed/failed missions" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const list = await listMissions(ctx.env, {
        userId: ctx.user?.id,
        chatId: ctx.chat.id,
        includeFinished: !!args.include_finished,
        isAdmin: !!ctx.admin
      });
      return {
        missions: list.map((m) => ({
          id: m.id,
          title: m.title,
          goal: m.goal.slice(0, 180),
          status: m.status,
          runs_today: m.runs_today,
          max_runs_per_day: m.max_runs_per_day,
          next_run_iso: m.next_run_at ? new Date(m.next_run_at * 1000).toISOString() : null,
          state: jsonTry(m.state_json, {})
        }))
      };
    }
  },
  {
    meta: {
      name: "mission_update_state",
      group: "schedule",
      emoji: "💾",
      spec: {
        type: "function",
        function: {
          name: "mission_update_state",
          description: "Persist structured working memory (cursors, seen items, progress notes) into a mission's state_json so future wake-ups never repeat work.",
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "Mission id (e.g. m_abc123)" },
              state: { type: "object", description: "JSON key-value patch to merge into mission state" }
            },
            required: ["id", "state"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const res = await updateMissionState(ctx.env, String(args.id || "").trim(), args.state || {}, {
        userId: ctx.user?.id,
        chatId: ctx.chat.id,
        isAdmin: !!ctx.admin
      });
      return res.ok ? res : { error: res.error };
    }
  },
  {
    meta: {
      name: "mission_stop",
      group: "schedule",
      emoji: "🏁",
      spec: {
        type: "function",
        function: {
          name: "mission_stop",
          description: "Pause, resume, or mark a long-horizon mission completed.",
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "Mission id" },
              status: { type: "string", enum: ["active", "paused", "completed"], description: "Target status (default completed)" }
            },
            required: ["id"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const res = await updateMissionStatus(ctx.env, String(args.id || "").trim(), args.status || "completed", {
        userId: ctx.user?.id,
        chatId: ctx.chat.id,
        isAdmin: !!ctx.admin
      });
      return res.ok ? res : { error: res.error || "Mission not found." };
    }
  },
  {
    meta: {
      name: "set_quiet_hours",
      group: "schedule",
      emoji: "🌙",
      spec: {
        type: "function",
        function: {
          name: "set_quiet_hours",
          description: "Configure Quiet Hours (e.g. 23:00 to 07:30), Daily Digest delivery time, and background daily token budget cap for this user.",
          parameters: {
            type: "object",
            properties: {
              quiet_start: { type: "string", description: "Start HH:MM (24h) or empty string to disable" },
              quiet_end: { type: "string", description: "End HH:MM (24h) or empty string to disable" },
              digest_time: { type: "string", description: "Daily briefing time HH:MM (default 08:30)" },
              daily_bg_token_cap: { type: "integer", description: "Max background autonomous tokens per 24h (default 150000)" }
            }
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const patch = {};
      if (args.quiet_start !== void 0) patch.quiet_start = String(args.quiet_start || "");
      if (args.quiet_end !== void 0) patch.quiet_end = String(args.quiet_end || "");
      if (args.digest_time !== void 0) patch.digest_time = String(args.digest_time || "08:30");
      if (args.daily_bg_token_cap !== void 0) patch.daily_bg_token_cap = Number(args.daily_bg_token_cap);
      const saved = await saveAutonomyPrefs(ctx.env, ctx.user?.id ?? ctx.chat.id, ctx.chat.id, patch);
      return saved;
    }
  },
  {
    meta: {
      name: "digest_flush",
      group: "schedule",
      emoji: "🌅",
      spec: {
        type: "function",
        function: {
          name: "digest_flush",
          description: "Send up to 25 queued quiet-hours digest items for the requesting user in this chat.",
          parameters: { type: "object", properties: {} }
        }
      }
    },
    handler: async (ctx) => {
      const prefs = await getAutonomyPrefs(ctx.env, ctx.user?.id ?? ctx.chat.id, ctx.chat.id);
      const r = await flushDigestForUser(ctx.env, prefs.user_id, ctx.chat.id, { force: true });
      return r;
    }
  }
];

export {
  autonomousTools
};

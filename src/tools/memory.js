// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/memory.js

import { __JINX_V9__ } from "../core/cortex-v9.js";
import { fullName } from "../lib/users.js";
import { now } from "../lib/util.js";
import { JinxSec } from "../security/jinx-sec.js";

var memoryTools = [
  {
    meta: {
      name: "remember",
      group: "memory",
      emoji: "\u{1F9E0}",
      spec: {
        type: "function",
        function: {
          name: "remember",
          description: 'Store a durable fact/preference/note in long-term memory. Memories are injected SELECTIVELY into future context (core profile + facts relevant to the current message) \u2014 so store liberally, relevance filtering is automatic. scope:"user" follows this PERSON into every chat. When a fact CHANGES, call with mode:"update" and update_of:<id from context or recall> \u2014 the old value is retired, not deleted. kind:"profile" = core identity facts that are always injected.',
          parameters: {
            type: "object",
            properties: {
              content: { type: "string", description: `The fact to remember, e.g. "User's name is Sara; prefers concise answers; project X due Nov 20"` },
              kind: { type: "string", enum: ["fact", "preference", "note", "profile", "episodic"], description: 'Default "fact". "profile" = core identity (always in context)' },
              scope: { type: "string", enum: ["chat", "user"], description: '"chat" = this conversation only (default); "user" = follows this person into every chat (only meaningful in groups)' },
              importance: { type: "integer", description: "1-10 (default 5, profile defaults 8). 9-10 = identity/critical, 7-8 = preferences/projects, 4-6 = facts, 1-3 = transient notes" },
              mode: { type: "string", enum: ["add", "update", "refresh"], description: '"add" (default) = new fact; "update" = supersedes the memory given in update_of; "refresh" = force-store even though a similar memory exists' },
              update_of: { type: "integer", description: "Memory id being replaced/corrected (the #id shown in context or recall results)" }
            },
            required: ["content"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      if (ctx.source === "guest") {
        return JinxSec.guestMemorySave(ctx, args);
      }
      const content = String(args.content || "").trim();
      if (!content) return { error: "content required" };
      const wantUser = String(args.scope) === "user" && ctx.chat.type !== "private" && !!ctx.user;
      return await __JINX_V9__.writeMemory(ctx.env, {
        chatId: wantUser ? ctx.user.id : ctx.studio?.scope ?? ctx.chat.id,
        userId: ctx.user?.id ?? null,
        scope: wantUser ? "user" : "chat",
        content,
        kind: args.kind,
        importance: args.importance,
        mode: args.mode,
        updateOf: args.update_of
      });
    }
  },
  {
    meta: {
      name: "recall",
      group: "memory",
      emoji: "\u{1F9E0}",
      spec: {
        type: "function",
        function: {
          name: "recall",
          description: "Search long-term memory semantically \u2014 this chat's notes and the user's cross-chat profile. Ranked by relevance + importance + recency. Superseded (outdated) memories are hidden unless include_superseded:true. Use update_of:<id> in remember to correct an outdated fact.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "What to look for (a phrase works better than one keyword)" },
              limit: { type: "integer", description: "Max results (default 8)" },
              include_superseded: { type: "boolean", description: "Also show retired/outdated values with their history (default false)" }
            },
            required: ["query"]
          }
        }
      }
    },
    handler: async (ctx, args) => {
      const q = String(args.query || "").trim();
      if (!q) return { error: "query required" };
      if (ctx.source === "guest") {
        const limit = Math.min(30, Math.max(1, Number(args.limit) || 8));
        const like = `%${q.replace(/[%_]/g, " ")}%`;
        const rows2 = await ctx.env.DB.prepare(
          `SELECT kind, content, ts, scope FROM memories
     WHERE (chat_id = ? AND scope = 'guest' AND ts >= ?)
     AND content LIKE ?
     ORDER BY ts DESC LIMIT ?`
        ).bind(ctx.user?.id ?? 0, now() - 7 * 86400, like, limit).all();
        const items = (rows2.results || []).map((r) => ({
          kind: r.kind,
          content: r.content,
          scope: "guest",
          age: r.ts ? `${Math.max(1, Math.round((now() - r.ts) / 86400))}d ago` : "?"
        }));
        return items.length ? { matches: items } : { matches: [], note: "No memories matched this keyword." };
      }
      return await __JINX_V9__.searchMemory(ctx.env, {
        chatId: ctx.studio?.scope ?? ctx.chat.id,
        userId: ctx.user?.id ?? 0,
        query: q,
        limit: args.limit,
        includeInvalidated: args.include_superseded
      });
    }
  },
  {
    meta: {
      name: "get_user_info",
      group: "memory",
      emoji: "\u{1F464}",
      spec: {
        type: "function",
        function: {
          name: "get_user_info",
          description: "Get the profile of the current user (the one you are talking to): name, username, language, Telegram Premium status, message count, first/last seen, and their stored memories (chat + cross-chat user profile).",
          parameters: { type: "object", properties: {} }
        }
      }
    },
    handler: async (ctx) => {
      if (!ctx.user) return { error: "No user in this context" };
      const row = await ctx.env.DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(ctx.user.id).first();
      const mem = await ctx.env.DB.prepare(
        `SELECT kind, content, ts, scope FROM memories
     WHERE (chat_id = ? AND scope = 'chat') OR (chat_id = ? AND scope = 'user')
     ORDER BY ts DESC LIMIT 15`
      ).bind(ctx.studio?.scope ?? ctx.chat.id, ctx.user.id).all();
      return {
        user: {
          id: ctx.user.id,
          name: fullName(ctx.user),
          username: ctx.user.username ? "@" + ctx.user.username : null,
          language: ctx.user.language_code || null,
          telegram_premium: !!ctx.user.is_premium,
          first_seen: row?.first_seen ?? null,
          last_seen: row?.last_seen ?? null,
          messages_total: row?.msg_count ?? 0,
          status: row?.status ?? "unknown"
        },
        chat: { id: ctx.chat.id, type: ctx.chat.type, title: ctx.chat.title ?? null },
        memories: (mem.results || []).map((m) => ({
          kind: m.kind,
          content: m.content,
          scope: m.scope === "user" ? "user (cross-chat)" : "chat"
        }))
      };
    }
  }
];

export {
  memoryTools
};

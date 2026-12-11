// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/lib/users.js

import { getConfig } from "./settings.js";
import { now } from "./util.js";

function fullName(u) {
  const n = [u.first_name, u.last_name].filter(Boolean).join(" ");
  return n || (u.username ? "@" + u.username : "unknown");
}
async function upsertUser(env, u, countMsg = false) {
  const t = now();
  const existing = await env.DB.prepare("SELECT user_id FROM users WHERE user_id = ?").bind(u.id).first();
  await env.DB.prepare(
    `INSERT INTO users (user_id, first_name, last_name, username, language_code, is_premium, is_bot, first_seen, last_seen, msg_count, status, prefs)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '{}')
     ON CONFLICT(user_id) DO UPDATE SET
       first_name = excluded.first_name,
       last_name = excluded.last_name,
       username = excluded.username,
       language_code = excluded.language_code,
       is_premium = excluded.is_premium,
       last_seen = excluded.last_seen,
       msg_count = users.msg_count + ?`
  ).bind(
    u.id,
    u.first_name ?? null,
    u.last_name ?? null,
    u.username ?? null,
    u.language_code ?? null,
    u.is_premium ? 1 : 0,
    u.is_bot ? 1 : 0,
    t,
    t,
    countMsg ? 1 : 0,
    countMsg ? 1 : 0
  ).run();
  return !existing;
}
async function upsertChat(env, c) {
  const t = now();
  const existing = await env.DB.prepare("SELECT chat_id FROM chats WHERE chat_id = ?").bind(c.id).first();
  await env.DB.prepare(
    `INSERT INTO chats (chat_id, type, title, username, joined_at, last_seen, status, settings)
     VALUES (?, ?, ?, ?, ?, ?, 'active', '{}')
     ON CONFLICT(chat_id) DO UPDATE SET
       type = excluded.type, title = excluded.title, username = excluded.username, last_seen = excluded.last_seen`
  ).bind(c.id, c.type, c.title ?? c.first_name ?? null, c.username ?? null, t, t).run();
  return !existing;
}
async function getUserRow(env, id) {
  return env.DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(id).first();
}
async function countUsers(env) {
  const r = await env.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE status = 'active'").first();
  return r?.c ?? 0;
}
async function listUsers(env, page = 0, per = 8) {
  const total = await countUsers(env);
  const r = await env.DB.prepare(
    `SELECT * FROM users WHERE status != 'gone' ORDER BY last_seen DESC LIMIT ? OFFSET ?`
  ).bind(per, page * per).all();
  return { rows: r.results || [], total };
}
async function setBan(env, id, banned) {
  await env.DB.prepare("UPDATE users SET status = ? WHERE user_id = ?").bind(banned ? "banned" : "active", id).run();
}
function bustEmojiCache() {
  emojiCache = null;
}
async function emojiMap(env) {
  if (emojiCache && Date.now() - emojiCache.at < 3e4) return emojiCache.map;
  const r = await env.DB.prepare("SELECT alt, custom_emoji_id FROM emoji_lib").all();
  const map = /* @__PURE__ */ new Map();
  for (const row of r.results || []) map.set(row.alt, row.custom_emoji_id);
  emojiCache = { at: Date.now(), map };
  return map;
}
async function listEmoji(env) {
  const r = await env.DB.prepare("SELECT * FROM emoji_lib ORDER BY added_at DESC LIMIT 200").all();
  return r.results || [];
}
async function harvest(env, msg) {
  let added = 0;
  const t = now();
  const collect = (text, ents) => {
    if (!ents || !text) return;
    for (const e of ents) {
      if (e.type === "custom_emoji" && e.custom_emoji_id) {
        const alt = text.slice(e.offset, e.offset + e.length) || "\u2728";
        added++;
        void env.DB.prepare(
          `INSERT INTO emoji_lib (custom_emoji_id, alt, source, added_at) VALUES (?, ?, 'harvested', ?)
           ON CONFLICT(custom_emoji_id) DO NOTHING`
        ).bind(e.custom_emoji_id, alt, t).run().then(() => bustEmojiCache()).catch(() => {
        });
      }
    }
  };
  collect(msg.text, msg.entities);
  collect(msg.caption, msg.caption_entities);
  if (msg.effect_id) {
    void env.DB.prepare(
      `INSERT INTO effects_lib (effect_id, label, source, added_at) VALUES (?, NULL, 'harvested', ?)
       ON CONFLICT(effect_id) DO NOTHING`
    ).bind(msg.effect_id, t).run().catch(() => {
    });
  }
  return added;
}
async function hitMessageQuota(env, chatId, userId, admin) {
  if (admin) return { ok: true };
  const cfg = await getConfig(env);
  const limit = cfg.quota.msgs_per_hour;
  if (limit <= 0) return { ok: true };
  const bucket = Math.floor(now() / 3600);
  const key = `msgs:${chatId}:${bucket}`;
  const r = await env.DB.prepare(
    `INSERT INTO counters (key, value, window) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET value = value + 1 WHERE value < ?
     RETURNING value`
  ).bind(key, now(), limit).first();
  if (!r) return { ok: false, reason: `hourly limit (${limit} msgs/h)` };
  return { ok: true };
}
async function hitToolBudget(env, userId, admin) {
  if (admin) return { ok: true };
  const cfg = await getConfig(env);
  const limit = cfg.quota.tool_calls_per_day;
  if (limit <= 0) return { ok: true };
  const bucket = Math.floor(now() / 86400);
  const key = `tools:${userId}:${bucket}`;
  const r = await env.DB.prepare(
    `INSERT INTO counters (key, value, window) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET value = value + 1 WHERE value < ?
     RETURNING value`
  ).bind(key, now(), limit).first();
  if (!r) return { ok: false, reason: `daily tool budget (${limit}/day)` };
  return { ok: true };
}
var emojiCache = null;

export {
  bustEmojiCache,
  countUsers,
  emojiMap,
  fullName,
  getUserRow,
  harvest,
  hitMessageQuota,
  hitToolBudget,
  listEmoji,
  listUsers,
  setBan,
  upsertChat,
  upsertUser
};

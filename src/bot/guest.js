// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/bot/guest.js

import { runAgent } from "../ai/agent.js";
import { logEvent } from "../lib/log.js";
import { getSnapshot } from "../lib/settings.js";
import { harvest, upsertUser } from "../lib/users.js";
import { now, pickLang } from "../lib/util.js";

async function handleGuest(env, gmsg) {
  const from = gmsg.from;
  const guestQueryId = gmsg.guest_query_id;
  if (!from || !guestQueryId) return;
  const snap = await getSnapshot(env);
  const cfg = snap.config;
  const lang = pickLang(from.language_code, cfg.lang.default);
  await harvest(env, gmsg).catch(() => 0);
  if (cfg.maintenance) return;
  if (cfg.access_mode === "admin_only") return;
  const userRow = await env.DB.prepare("SELECT status FROM users WHERE user_id = ?").bind(from.id).first();
  if (userRow?.status === "banned") return;
  const limit = cfg.quota.msgs_per_hour > 0 ? Math.max(3, cfg.quota.msgs_per_hour) : 20;
  const bucket = Math.floor(now() / 3600);
  const key = `guest:${from.id}:${bucket}`;
  const cur = await env.DB.prepare("SELECT value FROM counters WHERE key = ?").bind(key).first();
  if ((cur?.value ?? 0) >= limit) {
    void logEvent(env, { type: "guest_quota", actor: from.id, detail: { chat: gmsg.chat.id } });
    return;
  }
  await env.DB.prepare(
    `INSERT INTO counters (key, value, window) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET value = value + 1`
  ).bind(key, now()).run();
  await upsertUser(env, from, true).catch(() => {
  });
  const text = (gmsg.text || gmsg.caption || "").trim();
  if (!text) return;
  await runAgent(env, {
    chat: gmsg.chat,
    user: from,
    text,
    source: "guest",
    guestQueryId
  });
}

export {
  handleGuest
};

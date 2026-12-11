// Jinx Harness v2.3 — Structured, Secret-Scrubbed Event Logging & Admin Alerts

import { redactObject, redactSecrets } from "../core/errors.js";
import { now } from "./util.js";

const LOG_LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

function currentLogLevel() {
  const raw = String(process.env.JINX_LOG_LEVEL || "info").toLowerCase();
  return LOG_LEVELS[raw] ?? LOG_LEVELS.info;
}

function createLogger(scope = "jinx") {
  const emit = (level, msg, meta) => {
    if (LOG_LEVELS[level] < currentLogLevel()) return;
    const cleanMsg = redactSecrets(msg);
    const suffix = meta !== void 0 ? " " + safeJson(redactObject(meta)) : "";
    const line = `[${scope}] ${cleanMsg}${suffix}`;
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  };
  return {
    debug: (m, meta) => emit("debug", m, meta),
    info: (m, meta) => emit("info", m, meta),
    warn: (m, meta) => emit("warn", m, meta),
    error: (m, meta) => emit("error", m, meta)
  };
}

function safeJson(v) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

async function logEvent(env, ev) {
  try {
    if (!env?.DB) return;
    const scrubbedDetail = redactObject(ev.detail ?? {});
    await env.DB.prepare(
      "INSERT INTO events (ts, type, actor, detail) VALUES (?, ?, ?, ?)"
    ).bind(now(), ev.type, ev.actor ?? null, safeJson(scrubbedDetail)).run();
  } catch (e) {
    console.error("logEvent failed", redactSecrets(errText(e)));
  }
}

async function recentEvents(env, limit = 20) {
  const r = await env.DB.prepare(
    "SELECT ts, type, actor, detail FROM events ORDER BY ts DESC LIMIT ?"
  ).bind(limit).all();
  return r.results || [];
}

async function recentErrorSummary(env, hours = 24) {
  const since = now() - Math.max(1, hours) * 3600;
  try {
    const r = await env.DB.prepare(
      `SELECT type, COUNT(*) AS c FROM events
       WHERE ts >= ? AND (type LIKE '%error%' OR type LIKE '%fail%' OR type LIKE '%denied%')
       GROUP BY type ORDER BY c DESC LIMIT 6`
    ).bind(since).all();
    const topTypes = (r.results || []).map((x) => ({ type: String(x.type), c: Number(x.c) || 0 }));
    const total = topTypes.reduce((acc, x) => acc + x.c, 0);
    return { total, topTypes };
  } catch {
    return { total: 0, topTypes: [] };
  }
}

async function notifyAdmin(env, text) {
  try {
    const { getAdminId: getAdminId2 } = await import("./settings.js");
    const admin = await getAdminId2(env);
    if (!admin) return;
    const { sendMessage: sendMessage2 } = await import("./tg.js");
    await sendMessage2(env, admin, redactSecrets(text), { parse_mode: "HTML" });
  } catch (e) {
    console.error("notifyAdmin failed", redactSecrets(errText(e)));
  }
}

function errText(e) {
  const raw = e instanceof Error ? e.message : String(e);
  return redactSecrets(raw);
}

export {
  createLogger,
  errText,
  logEvent,
  notifyAdmin,
  recentErrorSummary,
  recentEvents
};

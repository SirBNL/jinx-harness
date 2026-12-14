import { kickEngine } from "./kick.js";
import { computeNext, isRecurring } from "./schedule.js";
import { now } from "./util.js";

export async function scheduleTask(env, { chatId, userId, type, when, payload, messageId = null }) {
  const timezone = env.TIMEZONE || "Asia/Tehran";
  const created = now();
  const runAt = computeNext(when, created, timezone);
  if (!runAt) return { error: "Invalid or past schedule. Provide one future unix time, delay_sec, daily, weekly or interval_min." };
  const recurring = isRecurring(when);
  const row = await env.DB.prepare(
    `INSERT INTO tasks (type, chat_id, user_id, payload, status, run_at, created_at, source_message_id)
     VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)
     ON CONFLICT(chat_id, source_message_id) WHERE source_message_id IS NOT NULL DO NOTHING RETURNING id`
  ).bind(type, chatId, userId, JSON.stringify({ ...payload, when, recurring }), runAt, created, messageId).first();
  if (!row) return { duplicate: true };
  kickEngine(env);
  return {
    task_id: row.id, type, run_at: runAt, run_at_iso: new Date(runAt * 1000).toISOString(),
    timezone, recurring
  };
}

// A Telegram button is valid only for the occurrence shown in its message.
// The agent tool resolves a current task by ID, always within the same chat.
export async function cancelTask(env, { id, userId, chatId, admin, expectedAt = null }) {
  const r = await env.DB.prepare(
    `UPDATE tasks SET status='cancelled', finished_at=?, claim_id=NULL, lease_until=NULL
     WHERE id=? AND chat_id=? AND (user_id=? OR ?=1) AND status IN ('pending','running')
       AND (? IS NULL OR run_at=?)`
  ).bind(now(), id, chatId, userId, admin ? 1 : 0, expectedAt, expectedAt).run();
  return !!r.meta.changes;
}

export async function postponeTask(env, { id, userId, chatId, admin, expectedAt, minutes }) {
  if (![10, 60].includes(minutes)) return false;
  const r = await env.DB.prepare(
    `UPDATE tasks SET run_at=MAX(run_at, ?)+?
     WHERE id=? AND chat_id=? AND (user_id=? OR ?=1) AND status='pending' AND run_at=?`
  ).bind(now(), minutes * 60, id, chatId, userId, admin ? 1 : 0, expectedAt).run();
  return !!r.meta.changes;
}

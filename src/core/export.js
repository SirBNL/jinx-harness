// Jinx Harness v2.3 — Chat Export (Markdown/JSON/HTML), Turn Undo, and Pinned Memory Notes
// Zero external dependencies; works seamlessly on SQLite + Telegram sendDocument.

import { escHtml, now } from "../lib/util.js";

function fmtIso(ts) {
  try {
    return new Date((Number(ts) || 0) * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
  } catch {
    return "";
  }
}

async function exportChatHistory(env, chatId, { format = "md", limit = 400, chatTitle = "" } = {}) {
  const fmt = ["md", "json", "html"].includes(String(format || "").toLowerCase())
    ? String(format).toLowerCase()
    : "md";
  const r = await env.DB.prepare(
    `SELECT id, role, content, ts FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?`
  ).bind(chatId, Math.max(1, Math.min(2000, Number(limit) || 400))).all();
  const rows = (r.results || []).reverse();
  if (!rows.length) {
    return { ok: false, count: 0, filename: "", mime: "", content: "" };
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const safeId = String(chatId).replace(/[^0-9-]/g, "");
  const title = chatTitle || `Chat ${chatId}`;

  if (fmt === "json") {
    const payload = {
      exported_at: new Date().toISOString(),
      chat_id: chatId,
      title,
      message_count: rows.length,
      messages: rows.map((m) => ({
        id: m.id,
        role: m.role,
        ts: m.ts,
        iso: fmtIso(m.ts),
        content: m.content
      }))
    };
    return {
      ok: true,
      count: rows.length,
      format: "json",
      filename: `jinx-chat-${safeId}-${stamp}.json`,
      mime: "application/json",
      content: JSON.stringify(payload, null, 2)
    };
  }

  if (fmt === "html") {
    const bubbles = rows.map((m) => {
      const isUser = m.role === "user";
      const cls = isUser ? "msg user" : m.role === "system" ? "msg sys" : "msg bot";
      const label = isUser ? "User" : m.role === "system" ? "System / Checkpoint" : "Assistant";
      return `<article class="${cls}"><header><strong>${escHtml(label)}</strong><time>${escHtml(fmtIso(m.ts))}</time></header><pre>${escHtml(String(m.content || ""))}</pre></article>`;
    }).join("\n");
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escHtml(title)} — Jinx Export</title>
<style>
  :root { color-scheme: dark light; }
  body { font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; max-width: 860px; margin: 24px auto; padding: 0 16px; background: #0b1020; color: #e8ecf8; line-height: 1.65; }
  h1 { font-size: 1.35rem; margin-bottom: 4px; }
  .meta { opacity: .65; font-size: .85rem; margin-bottom: 24px; }
  .msg { border: 1px solid rgba(255,255,255,.1); border-radius: 12px; padding: 12px 16px; margin-bottom: 12px; background: rgba(255,255,255,.04); }
  .msg.user { border-left: 4px solid #38bdf8; }
  .msg.bot { border-left: 4px solid #a78bfa; }
  .msg.sys { border-left: 4px solid #f59e0b; opacity: .88; }
  .msg header { display: flex; justify-content: space-between; font-size: .8rem; opacity: .75; margin-bottom: 8px; }
  .msg pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: inherit; }
</style>
</head>
<body>
  <h1>${escHtml(title)}</h1>
  <div class="meta">Exported ${escHtml(new Date().toISOString())} · ${rows.length} messages</div>
  ${bubbles}
</body>
</html>`;
    return {
      ok: true,
      count: rows.length,
      format: "html",
      filename: `jinx-chat-${safeId}-${stamp}.html`,
      mime: "text/html",
      content: html
    };
  }

  // Default: Markdown
  const lines = [
    `# ${title}`,
    "",
    `- **Exported:** ${new Date().toISOString()}`,
    `- **Messages:** ${rows.length}`,
    "",
    "---",
    ""
  ];
  for (const m of rows) {
    const roleLabel = m.role === "user" ? "👤 User" : m.role === "system" ? "⚙️ System / Checkpoint" : "🤖 Assistant";
    lines.push(`### ${roleLabel} — ${fmtIso(m.ts)}`);
    lines.push("");
    lines.push(String(m.content || "").trim());
    lines.push("");
    lines.push("---");
    lines.push("");
  }
  return {
    ok: true,
    count: rows.length,
    format: "md",
    filename: `jinx-chat-${safeId}-${stamp}.md`,
    mime: "text/markdown",
    content: lines.join("\n")
  };
}

/**
 * Rewinds the last user turn (+ its assistant reply if present) in `messages`.
 * Never wipes the whole chat — clean surgical 1-turn step-back.
 */
async function undoLastTurn(env, chatId) {
  const r = await env.DB.prepare(
    `SELECT id, role, content FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 6`
  ).bind(chatId).all();
  const recent = r.results || [];
  if (!recent.length) {
    return { ok: false, removed: 0, preview: "" };
  }

  const toDelete = [];
  let preview = "";
  for (const row of recent) {
    toDelete.push(row.id);
    if (row.role === "user") {
      preview = String(row.content || "").trim().slice(0, 90);
      break;
    }
    // If no user message in last 2 rows (e.g. lone assistant message), delete just the latest message
    if (toDelete.length >= 2) break;
  }

  for (const id of toDelete) {
    await env.DB.prepare("DELETE FROM messages WHERE id = ? AND chat_id = ?").bind(id, chatId).run();
  }
  return { ok: true, removed: toDelete.length, preview };
}

/**
 * Pins an important note/message into `memories` with kind='pin' & importance=10.
 * Pinned notes are prioritized in prompts and preserved across context compaction.
 */
async function addPinnedNote(env, chatId, userId, content) {
  const text = String(content || "").trim().slice(0, 1200);
  if (!text) return { ok: false, error: "empty" };
  const t = now();
  try {
    const r = await env.DB.prepare(
      `INSERT INTO memories (chat_id, user_id, kind, content, ts, scope)
       VALUES (?, ?, 'pin', ?, ?, 'chat')`
    ).bind(chatId, userId ?? null, text, t).run();
    return { ok: true, id: r?.meta?.last_row_id || 0, content: text };
  } catch {
    // Fallback if older DB lacks scope column
    const r = await env.DB.prepare(
      `INSERT INTO memories (chat_id, user_id, kind, content, ts)
       VALUES (?, ?, 'pin', ?, ?)`
    ).bind(chatId, userId ?? null, text, t).run();
    return { ok: true, id: r?.meta?.last_row_id || 0, content: text };
  }
}

async function listPinnedNotes(env, chatId, limit = 15) {
  const r = await env.DB.prepare(
    `SELECT id, content, ts FROM memories WHERE chat_id = ? AND kind = 'pin' ORDER BY ts DESC LIMIT ?`
  ).bind(chatId, limit).all();
  return r.results || [];
}

async function removePinnedNote(env, chatId, pinId) {
  const r = await env.DB.prepare(
    `DELETE FROM memories WHERE id = ? AND chat_id = ? AND kind = 'pin'`
  ).bind(pinId, chatId).run();
  return !!(r?.meta?.changes);
}

export {
  addPinnedNote,
  exportChatHistory,
  listPinnedNotes,
  removePinnedNote,
  undoLastTurn
};

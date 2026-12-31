import { createHash } from "node:crypto";

// Telegram addresses stay on ctx.chat. Only conversational storage uses a
// synthetic id, beyond Telegram's 52 significant bits but safe in JS/SQLite.
export const isPrivate = (chat, user) =>
  chat?.type === "private" && chat.id === user?.id && !!user?.id && !user.is_bot;
export const label = (value, limit = 44) =>
  Array.from(
    String(value ?? "")
      .replace(/[\s\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/gu, " ")
      .trim()
  )
    .slice(0, limit)
    .join("");
export const EFFORT = Object.freeze({
  low: { work: 5, coder: 8, repairs: 0, history: 10, fa: "سریع", en: "Quick" },
  medium: { work: 12, coder: 16, repairs: 1, history: 20, fa: "متعادل", en: "Balanced" },
  high: { work: 22, coder: 28, repairs: 2, history: 30, fa: "عمیق", en: "Deep" },
  max: { work: 36, coder: 48, repairs: 3, history: 60, fa: "حداکثر", en: "Max" }
});
export function limits(thread, cfg) {
  const tier = EFFORT[thread.effort];
  return {
    ...tier,
    steps: Math.min(tier[thread.kind], cfg.agent.max_iterations),
    history: Math.min(tier.history, cfg.agent.context_messages)
  };
}

const SELECT = `SELECT t.*, s.kind, s.owner_id, s.title AS space, s.project_id,
  a.pending, a.pending_at, p.name AS project
  FROM studio_threads t JOIN studio_spaces s ON s.id=t.space_id
  LEFT JOIN studio_state a ON a.owner_id=s.owner_id AND a.thread_id=t.id
  LEFT JOIN ws_projects p ON p.id=s.project_id AND p.chat_id=s.owner_id
  WHERE s.owner_id=? AND (s.kind='work' OR p.id IS NOT NULL)`;

export async function threadFor(env, owner, id) {
  const row = await env.DB.prepare(SELECT + (id == null ? " AND a.thread_id=t.id" : " AND t.id=?"))
    .bind(owner, ...(id == null ? [] : [id]))
    .first();
  if (!row) return null;
  row.scope = row.legacy ? owner : -(2 ** 52 + row.id);
  if (Date.now() - row.pending_at > 600000) row.pending = null;
  return row;
}

const selectSql = `INSERT INTO studio_state(owner_id,thread_id) VALUES (?,last_insert_rowid())
  ON CONFLICT(owner_id) DO UPDATE SET thread_id=excluded.thread_id,pending=NULL,pending_at=NULL`;

export async function currentThread(env, owner) {
  const found = await threadFor(env, owner);
  if (found) return found;
  // Per-chat delivery is serialized. Guard the first boot as well for callers
  // arriving from separate Telegram callbacks.
  const db = env.DB;
  await db.batch([
    db
      .prepare(
        "INSERT INTO studio_spaces(owner_id,kind,title) SELECT ?,'work','Work' WHERE NOT EXISTS(SELECT 1 FROM studio_state WHERE owner_id=?)"
      )
      .bind(owner, owner),
    db
      .prepare(
        `INSERT INTO studio_threads(space_id,effort,legacy,visited)
      SELECT last_insert_rowid(),'medium',1,? WHERE NOT EXISTS(SELECT 1 FROM studio_state WHERE owner_id=?)`
      )
      .bind(Date.now(), owner),
    db.prepare("INSERT OR IGNORE INTO studio_state(owner_id,thread_id) VALUES (?,last_insert_rowid())").bind(owner)
  ]);
  return threadFor(env, owner);
}

export async function selectThread(env, owner, id) {
  const target = await threadFor(env, owner, id);
  if (!target) return null;
  await env.DB.batch([
    env.DB.prepare("UPDATE studio_threads SET visited=? WHERE id=?").bind(Date.now(), id),
    env.DB.prepare("UPDATE studio_state SET thread_id=?,pending=NULL,pending_at=NULL WHERE owner_id=?").bind(
      id,
      owner
    )
  ]);
  return threadFor(env, owner);
}

export async function createThread(env, thread, title = "") {
  const { owner_id: owner, space_id: space, effort, plan_only } = thread;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO studio_threads(space_id,title,effort,plan_only,visited) VALUES(?,?,?,?,?)").bind(
      space,
      label(title),
      effort,
      plan_only,
      Date.now()
    ),
    env.DB.prepare(selectSql).bind(owner)
  ]);
  return threadFor(env, owner);
}

export async function createSpace(env, owner, kind, title) {
  const db = env.DB;
  const name = label(title);
  const coder = kind === "coder";
  const ts = Date.now();
  const statements = [];
  if (coder) {
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);
    statements.push(
      db
        .prepare("INSERT INTO ws_projects(chat_id,name,description,created_at,updated_at) VALUES (?,?,?,?,?)")
        .bind(owner, slug || "project-" + ts.toString(36), name, Math.floor(ts / 1000), Math.floor(ts / 1000))
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO studio_spaces(owner_id,kind,title,project_id) VALUES (?,?,?,${coder ? "last_insert_rowid()" : "NULL"})`
      )
      .bind(owner, kind, name || (coder ? "Coder" : "Work")),
    db
      .prepare("INSERT INTO studio_threads(space_id,effort,visited) VALUES(last_insert_rowid(),?,?)")
      .bind(coder ? "high" : "medium", ts),
    db.prepare(selectSql).bind(owner)
  );
  await db.batch(statements);
  return threadFor(env, owner);
}

export async function switchMode(env, owner, kind, title) {
  const current = await currentThread(env, owner);
  if (kind === "coder") {
    // Existing private projects become selectable without moving any files.
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO studio_spaces(owner_id,kind,title,project_id)
        SELECT chat_id,'coder',name,id FROM ws_projects WHERE chat_id=?`
      ).bind(owner),
      env.DB.prepare(
        `INSERT INTO studio_threads(space_id,effort,visited)
        SELECT s.id,'high',p.updated_at*1000 FROM studio_spaces s JOIN ws_projects p ON p.id=s.project_id
        WHERE s.owner_id=? AND NOT EXISTS(SELECT 1 FROM studio_threads WHERE space_id=s.id)`
      ).bind(owner)
    ]);
  }
  const last = await env.DB.prepare(
    SELECT + " AND s.kind=? AND (?='' OR s.title=? COLLATE NOCASE) ORDER BY t.visited DESC,t.id DESC LIMIT 1"
  )
    .bind(owner, kind, label(title), label(title))
    .first();
  if (!title && current.kind === kind) return selectThread(env, owner, current.id);
  return last ? selectThread(env, owner, last.id) : createSpace(env, owner, kind, title || "Project 1");
}

export async function listStudio(env, thread, spaces, page) {
  const sql = spaces
    ? `SELECT s.id, s.title,s.kind,COUNT(*) n,MAX(t.visited) updated
       FROM studio_spaces s JOIN studio_threads t ON t.space_id=s.id WHERE s.owner_id=?
       GROUP BY s.id ORDER BY updated DESC,s.id DESC`
    : `SELECT t.id,t.title,t.effort FROM studio_threads t WHERE t.space_id=? ORDER BY t.visited DESC,t.id DESC`;
  return (
    await env.DB.prepare(sql + " LIMIT 7 OFFSET ?")
      .bind(spaces ? thread.owner_id : thread.space_id, page * 6)
      .all()
  ).results;
}

export async function openSpace(env, owner, space) {
  const last = await env.DB.prepare(SELECT + " AND s.id=? ORDER BY t.visited DESC,t.id DESC LIMIT 1")
    .bind(owner, space)
    .first();
  return last ? selectThread(env, owner, last.id) : null;
}

export async function setPending(env, thread, value = null) {
  await env.DB.prepare("UPDATE studio_state SET pending=?,pending_at=? WHERE owner_id=? AND thread_id=?")
    .bind(value, Date.now(), thread.owner_id, thread.id)
    .run();
}
export async function nameThread(env, thread, text) {
  if (!thread.title && label(text))
    await env.DB.prepare("UPDATE studio_threads SET title=? WHERE id=? AND title=''")
      .bind(label(text, 35), thread.id)
      .run();
}

export const fingerprint = (rows) => createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);

export async function projectRevision(env, id) {
  const rows = (
    await env.DB.prepare("SELECT path,content FROM ws_files WHERE project_id=? ORDER BY path").bind(id).all()
  ).results;
  return fingerprint(rows);
}

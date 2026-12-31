// Recovered from dist/portable.cjs (v2.1.1 security-patched) — portable/runtime.mjs

import fs from "node:fs";
import path from "node:path";
import _http from "node:http";
import os from "node:os";
import crypto from "node:crypto";
import { JinxSec } from "../src/security/jinx-sec.js";

import bootstrap from "./config.cjs";
import { redactObject, redactSecrets } from "../src/core/errors.js";
import { activeProviderOf } from "../src/core/config.js";
import { getConfig } from "../src/lib/settings.js";

function config() {
  return { ...bootstrap.readEnv(process.cwd()), ...process.env };
}
function defaultDbPath() {
  return path.resolve(process.cwd(), "portable", "data", "jinx.db");
}
function readAssetBytes(assetPath) {
  const p = path.isAbsolute(assetPath) ? assetPath : path.resolve(bundleDir(), assetPath);
  return fs.readFileSync(p);
}
function bundleDir() {
  return typeof __dirname === "string" ? __dirname : process.cwd();
}
function exitFail(msg) {
  console.error(msg);
  process.exit(1);
}
function convParam(p) {
  if (p === void 0) return null;
  if (typeof p === "boolean") return p ? 1 : 0;
  return p;
}
async function openNodeSqlite(dbPath) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath);
  // One bounded statement pool per connection. Never retain result rows.
  const statements = new Map();
  function prepareCached(sql) {
    if (sql.length > 4096 || !/^\s*(SELECT|INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql)) {
      return db.prepare(sql);
    }
    let stmt = statements.get(sql);
    if (stmt) statements.delete(sql);
    else stmt = db.prepare(sql);
    statements.set(sql, stmt);
    if (statements.size > 64) statements.delete(statements.keys().next().value);
    return stmt;
  }
  for (const pragma of [
    "PRAGMA journal_mode = WAL",
    "PRAGMA synchronous = NORMAL",
    "PRAGMA busy_timeout = 5000",
    "PRAGMA foreign_keys = ON"
  ]) {
    try {
      db.exec(pragma);
    } catch {
    }
  }
  return {
    engine: "node:sqlite",
    /** Consistent point-in-time snapshot (online backup). */
    backupTo(target) {
      // A failed repeat backup must leave today's last good copy intact.
      const temp = target + "." + crypto.randomUUID() + ".tmp";
      try {
        db.exec(`VACUUM INTO '${temp.replace(/'/g, "''")}'`);
        fs.chmodSync(temp, 0o600);
        fs.renameSync(temp, target);
      } finally {
        fs.rmSync(temp, { force: true });
      }
    },
    close() {
      try {
        statements.clear();
        db.close();
      } catch {
      }
    },
    prepare(sql) {
      const stmt = prepareCached(sql);
      return {
        get: (...p) => stmt.get(...p.map(convParam)),
        all: (...p) => stmt.all(...p.map(convParam)),
        run: (...p) => {
          const r = stmt.run(...p.map(convParam));
          return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
        }
      };
    },
    exec(sql) {
      db.exec(sql);
    }
  };
}
async function openSqlJs(dbPath) {
  let initSqlJs;
  try {
    const mod = globalThis.__JINX_WASM_UNAVAILABLE__
      ? await import("sql.js/dist/sql-asm.js")
      : await import("sql.js");
    initSqlJs = mod.default ?? mod.initSqlJs;
  } catch {
    throw new Error(
      "\u0627\u06CC\u0646 \u0631\u0627\u0646\u200C\u062A\u0627\u06CC\u0645 \u0628\u0647 SQLite \u0646\u06CC\u0627\u0632 \u062F\u0627\u0631\u062F: Node \u2265 22.5 (node:sqlite \u062F\u0627\u062E\u0644\u06CC) \u06CC\u0627 \u0646\u0635\u0628 \u067E\u06A9\u06CC\u062C \u0631\u0627\u06CC\u06AF\u0627\u0646 sql.js \u0628\u0627 \xABnpm install sql.js\xBB"
    );
  }
  // sql.js reads only the main file, never SQLite's pending journal.
  for (const suffix of ["-wal", "-journal"]) {
    if (fs.statSync(dbPath + suffix, { throwIfNoEntry: false })?.size) {
      throw new Error("Open this database with native SQLite first to recover its journal");
    }
  }
  const SQL = await initSqlJs();
  const existed = fs.existsSync(dbPath);
  const db = existed ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  db.exec("PRAGMA foreign_keys = ON");
  let dirty = false;
  function snapshot(target) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temp = target + "." + crypto.randomUUID() + ".tmp";
    try {
      // export() reopens the in-memory connection and resets its pragmas.
      const bytes = db.export();
      db.exec("PRAGMA foreign_keys = ON");
      fs.writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
      fs.renameSync(temp, target);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  function flush() {
    if (!dirty) return;
    snapshot(dbPath);
    dirty = false;
  }
  function tryFlush() {
    try {
      flush();
    } catch (e) {
      console.error("[portable] sqlite flush failed:", e);
    }
  }
  const timer = setInterval(tryFlush, 3000);
  timer.unref();
  process.prependListener("exit", tryFlush); // persist before releasing the instance lock
  return {
    engine: "sql.js",
    backupTo: snapshot,
    flush,
    close() {
      flush();
      clearInterval(timer);
      process.off("exit", tryFlush);
      db.close();
    },
    prepare(sql) {
      // .first() and .all() also serve INSERT/UPDATE ... RETURNING.
      const writes = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql);
      return {
        get: (...p) => {
          const s = db.prepare(sql);
          try {
            s.bind(p.map(convParam));
            return s.step() ? s.getAsObject() : null;
          } finally {
            s.free();
            if (writes) dirty = true;
          }
        },
        all: (...p) => {
          const s = db.prepare(sql);
          const out = [];
          try {
            s.bind(p.map(convParam));
            while (s.step()) out.push(s.getAsObject());
          } finally {
            s.free();
            if (writes) dirty = true;
          }
          return out;
        },
        run: (...p) => {
          const s = db.prepare(sql);
          try {
            s.bind(p.map(convParam));
            s.step();
          } finally {
            s.free();
          }
          const changes = db.getRowsModified();
          // Ignore idle scheduler updates that matched no rows. DDL and
          // inserts (including IGNORE on AUTOINCREMENT) can change metadata.
          if (changes || !/^\s*(UPDATE|DELETE)\b/i.test(sql)) dirty = true;
          let lastInsertRowid = 0;
          try {
            const r = db.exec("SELECT last_insert_rowid() AS i");
            if (r[0] && r[0].values[0]) lastInsertRowid = Number(r[0].values[0][0]);
          } catch {
          }
          return { changes, lastInsertRowid };
        }
      };
    },
    exec(sql) {
      db.exec(sql);
      dirty = true;
    }
  };
}
async function openDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  try {
    return await openNodeSqlite(dbPath);
  } catch (error) {
    // A native I/O or permission failure must not switch storage engines.
    if (error.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw error;
    return await openSqlJs(dbPath);
  }
}
function applyMigrations(db, migrations) {
  db.exec("CREATE TABLE IF NOT EXISTS d1_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const applied = new Set(db.prepare("SELECT name FROM d1_migrations").all().map((r) => r.name));
  for (const [name, sql] of migrations) {
    if (applied.has(name)) continue;
    console.log(`[portable] migration ${name} \u2026`);
    db.exec("BEGIN");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)").run(name, Date.now());
      db.exec("COMMIT");
    } catch (e) {
      try {
        db.exec("ROLLBACK");
      } catch {
      }
      throw new Error(`migration ${name} failed: ${e && e.message ? e.message : e}`);
    }
  }
}
function fmtLogArg(a) {
  if (a instanceof Error) return a.stack || a.message;
  if (typeof a === "string") return a;
  try {
    return JSON.stringify(redactObject(a));
  } catch {
    return String(a);
  }
}
function installFileLogger(logDir, keepDays = 7) {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    let stream = null;
    let day = "";
    const prune = () => {
      try {
        const files = fs.readdirSync(logDir).filter((f) => /^bot-\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort();
        for (const f of files.slice(0, Math.max(0, files.length - keepDays))) {
          try {
            fs.rmSync(path.join(logDir, f), { force: true });
          } catch {
          }
        }
      } catch {
      }
    };
    const openFor = () => {
      const d = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      if (d === day && stream) return;
      if (stream) {
        try {
          stream.end();
        } catch {
        }
      }
      day = d;
      stream = fs.createWriteStream(path.join(logDir, `bot-${d}.log`), { flags: "a" });
      stream.on("error", () => {
        stream = null;
      });
      prune();
    };
    const write = (tag, args) => {
      openFor();
      if (!stream) return;
      try {
        stream.write(`${(/* @__PURE__ */ new Date()).toISOString()} ${tag} ${args.map(fmtLogArg).join(" ")}
`);
      } catch {
      }
    };
    for (const [name, tag] of [["log", "INFO"], ["warn", "WARN"], ["error", "ERR "]]) {
      const orig = console[name].bind(console);
      console[name] = (...args) => {
        const clean = args.map(arg => redactSecrets(fmtLogArg(arg)));
        orig(...clean);
        write(tag, clean);
      };
    }
    prune();
    console.log(`[portable] file log \u2192 ${path.join(logDir, "bot-YYYY-MM-DD.log")} (\u0646\u06AF\u0647\u062F\u0627\u0631\u06CC ${keepDays} \u0631\u0648\u0632)`);
  } catch (e) {
    console.error("[portable] file logger unavailable:", e && e.message);
  }
}
function installBackups(db, dbPath, keep = 7) {
  const dir = path.join(path.dirname(dbPath), "backups");
  const localDate = (d = /* @__PURE__ */ new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const list = () => {
    try {
      return fs.readdirSync(dir).filter((f) => /^jinx-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().map((f) => {
        const st = fs.statSync(path.join(dir, f));
        return { name: f, size: st.size, mtime: st.mtimeMs };
      });
    } catch {
      return [];
    }
  };
  const run = (label) => {
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `jinx-${localDate()}.db`);
    db.backupTo(target);
    for (const f of list().slice(keep)) {
      try {
        fs.rmSync(path.join(dir, f.name), { force: true });
      } catch {
      }
    }
    console.log(`[portable] backup (${label}) \u2192 ${path.basename(target)} \u2014 ${list().length} \u0646\u0633\u062E\u0647 \u0646\u06AF\u0647 \u062F\u0627\u0634\u062A\u0647 \u0645\u06CC\u200C\u0634\u0648\u062F`);
    return target;
  };
  const hasToday = () => list().some((b) => b.name === `jinx-${localDate()}.db`);
  if (!hasToday()) {
    try {
      run("boot");
    } catch (e) {
      console.error("[portable] boot backup failed:", e && e.message);
    }
  }
  const timer = setInterval(() => {
    if (hasToday()) return;
    try {
      run("daily");
    } catch (e) {
      console.error("[portable] daily backup failed:", e && e.message);
    }
  }, 30 * 6e4);
  if (timer.unref) timer.unref();
  return { list, run, dir };
}
function installCrashGuard() {
  process.on("uncaughtException", (e) => {
    console.error("[portable] UNCAUGHT EXCEPTION \u2014 state is safe in SQLite; exiting for a clean restart:", e && (e.stack || e));
    process.exit(1);
  });
  process.on("unhandledRejection", (e) => {
    console.error("[portable] unhandled rejection (logged, bot keeps running):", e instanceof Error ? e.stack || e.message : e);
  });
}
function makeD1(db) {
  class Stmt {
    constructor(sql, params) {
      this.sql = sql;
      this.params = params || [];
    }
    bind(...params) {
      return new Stmt(this.sql, params);
    }
    async first() {
      const r = db.prepare(this.sql).get(...this.params);
      return r === void 0 || r === null ? null : r;
    }
    async run() {
      return this.runSync();
    }
    runSync() {
      const r = db.prepare(this.sql).run(...this.params);
      return {
        success: true,
        meta: {
          duration: 0.01,
          changes: r.changes,
          last_row_id: r.lastInsertRowid,
          rows_read: r.changes,
          rows_written: r.changes,
          served_by: "portable-sqlite"
        }
      };
    }
    async all() {
      const results = db.prepare(this.sql).all(...this.params);
      return {
        results,
        success: true,
        meta: { duration: 0.01, rows_read: results.length, rows_written: 0, served_by: "portable-sqlite" }
      };
    }
    async raw() {
      return db.prepare(this.sql).all(...this.params).map((r) => Object.values(r));
    }
  }
  return {
    // The per-run query counter wraps this object. Schema checks belong to
    // the underlying connection and can be reused across those wrappers.
    schemaIdentity: db,
    prepare: (sql) => new Stmt(sql, []),
    async batch(stmts, { requireFirstChange = false } = {}) {
      db.exec("BEGIN");
      const out = [];
      try {
        // Yielding inside a transaction lets another request join it.
        for (const s of stmts) {
          out.push(s.runSync());
          // A lost claim or changed project must skip every dependent write.
          if (requireFirstChange && out.length === 1 && !out[0].meta.changes) break;
        }
        db.exec("COMMIT");
        return out;
      } catch (e) {
        try {
          db.exec("ROLLBACK");
        } catch {
        }
        throw e;
      }
    }
  };
}
function makeDurable(db) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS do_kv (ns TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (ns, k)) WITHOUT ROWID;CREATE TABLE IF NOT EXISTS do_alarm (ns TEXT PRIMARY KEY, at INTEGER NOT NULL);"
  );
  const timers = /* @__PURE__ */ new Map();
  const namespacesByClass = /* @__PURE__ */ new Map();
  const escLike = (s) => s.replace(/[\\%_]/g, (c) => "\\" + c);
  function kv(ns) {
    return {
      async get(key) {
        const r = db.prepare("SELECT v FROM do_kv WHERE ns = ? AND k = ?").get(ns, key);
        return r ? JSON.parse(r.v) : void 0;
      },
      async put(key, value) {
        db.prepare("INSERT OR REPLACE INTO do_kv (ns, k, v) VALUES (?, ?, ?)").run(ns, key, JSON.stringify(value));
      },
      async delete(key) {
        db.prepare("DELETE FROM do_kv WHERE ns = ? AND k = ?").run(ns, key);
      },
      async list(opts = {}) {
        const { prefix = "", limit, startAfter } = opts;
        let sql = "SELECT k, v FROM do_kv WHERE ns = ? AND k LIKE ? ESCAPE '\\'";
        const params = [ns, escLike(prefix) + "%"];
        if (startAfter != null) {
          sql += " AND k > ?";
          params.push(startAfter);
        }
        sql += " ORDER BY k";
        if (limit != null) {
          sql += " LIMIT ?";
          params.push(limit);
        }
        const rows2 = db.prepare(sql).all(...params);
        const out = /* @__PURE__ */ new Map();
        for (const r of rows2) out.set(r.k, JSON.parse(r.v));
        return out;
      },
      async getAlarm() {
        const r = db.prepare("SELECT at FROM do_alarm WHERE ns = ?").get(ns);
        return r ? r.at : null;
      },
      async setAlarm(at) {
        db.prepare("INSERT OR REPLACE INTO do_alarm (ns, at) VALUES (?, ?)").run(ns, at);
        notifyAlarm(ns, at);
      },
      async deleteAlarm() {
        db.prepare("DELETE FROM do_alarm WHERE ns = ?").run(ns);
        const t = timers.get(ns);
        if (t) {
          clearTimeout(t.timer);
          timers.delete(ns);
        }
      }
    };
  }
  function notifyAlarm(ns, at) {
    const cur = timers.get(ns);
    if (cur && cur.at <= at) return;
    if (cur) clearTimeout(cur.timer);
    const delay = Math.max(0, at - Date.now());
    const timer = setTimeout(() => {
      timers.delete(ns);
      fire(ns).catch((e) => console.error(`[portable] alarm fire failed for ${ns}:`, e));
    }, delay);
    timers.set(ns, { timer, at });
  }
  async function fire(ns) {
    const kvs = kv(ns);
    const at = await kvs.getAlarm();
    if (at == null) return;
    if (at > Date.now() + 50) {
      notifyAlarm(ns, at);
      return;
    }
    await kvs.deleteAlarm();
    const sep = ns.indexOf("::");
    if (sep === -1) return;
    const className = ns.slice(0, sep);
    const name = ns.slice(sep + 2);
    const nsObj = namespacesByClass.get(className);
    if (!nsObj) return;
    try {
      await nsObj.runAlarm(name);
    } catch (e) {
      console.error(`[portable] ${className}(${name}) alarm handler failed:`, e);
    }
    const next = await kvs.getAlarm();
    if (next != null) notifyAlarm(ns, next);
  }
  function namespace(className, factory, env) {
    const instances = /* @__PURE__ */ new Map();
    const fetchChains = /* @__PURE__ */ new Map();
    const alarmChains = /* @__PURE__ */ new Map();
    function instance(name) {
      let inst = instances.get(name);
      if (!inst) {
        const ns = `${className}::${name}`;
        const state = {
          storage: kv(ns),
          id: { name, toString: () => ns, equals: (o) => o && o.name === name },
          env
        };
        inst = factory(state, env);
        instances.set(name, inst);
      }
      return inst;
    }
    function exclusiveOn(map, name, fn) {
      const prev = map.get(name) || Promise.resolve();
      const run = prev.catch(() => {
      }).then(fn);
      const tail = run.catch(() => {}).then(() => {
        if (map.get(name) === tail) map.delete(name);
        if (className === "JinxChat" && !fetchChains.has(name) && !alarmChains.has(name)) {
          instances.delete(name);
        }
      });
      map.set(name, tail);
      return run;
    }
    const nsObj = {
      className,
      idFromName(name) {
        return { name, toString: () => `${className}::${name}`, equals: (o) => o && o.name === name };
      },
      get(id) {
        const name = id && typeof id === "object" ? id.name : String(id);
        return {
          fetch: (url, init) => exclusiveOn(fetchChains, name, async () => {
            const inst = instance(name);
            return inst.fetch(new Request(url, init));
          })
        };
      },
      runAlarm: (name) => exclusiveOn(alarmChains, name, async () => {
        const inst = instance(name);
        if (typeof inst.alarm === "function") await inst.alarm();
      })
    };
    namespacesByClass.set(className, nsObj);
    return nsObj;
  }
  function boot() {
    // An alarm is consumed before running its handler. Restore outstanding
    // chats if Passenger killed the process mid-turn, including checkpoints.
    db.prepare(
      "INSERT OR IGNORE INTO do_alarm (ns, at) SELECT DISTINCT ns, ? FROM do_kv WHERE ns GLOB 'JinxChat::*' AND k GLOB 'q:*'"
    ).run(Date.now());
    for (const r of db.prepare("SELECT ns, at FROM do_alarm").all()) {
      notifyAlarm(r.ns, r.at);
    }
  }
  function stop() {
    for (const { timer } of timers.values()) clearTimeout(timer);
    timers.clear();
  }
  return { kv, namespace, boot, stop };
}
var ALLOWED_UPDATES = [
  "message",
  "edited_message",
  "callback_query",
  "my_chat_member",
  "guest_message",
  "stopped_message_generation",
  "widget_query",
  "shared_widget_query"
  // v8.5 — native message widgets
];
var OFFSET_NS = "portable::runtime";
var OFFSET_KEY = "tg_offset";
function sha256(s) {
  return crypto.createHash("sha256").update(String(s)).digest();
}
function tokenOk(req, u, secret) {
  if (!secret) return false;
  let given = u.searchParams.get("t") || req.headers["x-jinx-token"] || "";
  const auth = req.headers.authorization || "";
  if (!given && /^Bearer\s+/i.test(auth)) given = auth.replace(/^Bearer\s+/i, "");
  if (!given) return false;
  const a = sha256(given);
  const b = sha256(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function oneCount(db, sql, ...params) {
  try {
    const r = db.prepare(sql).get(...params);
    if (!r) return 0;
    return Number(r[Object.keys(r)[0]]) || 0;
  } catch {
    return 0;
  }
}
function fileSize(p) {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
}
function dbBytesOf(dbPath) {
  return fileSize(dbPath) + fileSize(dbPath + "-wal") + fileSize(dbPath + "-shm");
}
function buildStats2(db, dbPath, state, mode, backups) {
  const nowSec = Math.floor(Date.now() / 1e3);
  const mem = process.memoryUsage();
  let alarms = [];
  try {
    alarms = db.prepare("SELECT ns, at FROM do_alarm ORDER BY at LIMIT 12").all();
  } catch {
  }
  let events = [];
  try {
    events = db.prepare("SELECT ts, type, actor, detail FROM events ORDER BY ts DESC LIMIT 15").all().map((e) => ({ ts: e.ts, type: e.type, actor: e.actor, detail: String(e.detail || "").slice(0, 160) }));
  } catch {
  }
  let topChats = [];
  try {
    topChats = db.prepare(
      "SELECT m.chat_id AS id, COUNT(*) AS c, COALESCE(ch.title, ch.username, CAST(m.chat_id AS TEXT)) AS name FROM messages m LEFT JOIN chats ch ON ch.chat_id = m.chat_id GROUP BY m.chat_id ORDER BY c DESC LIMIT 8"
    ).all();
  } catch {
  }
  let tasksByStatus = [];
  try {
    tasksByStatus = db.prepare("SELECT status, COUNT(*) AS c FROM tasks GROUP BY status").all();
  } catch {
  }
  return {
    status: "ok",
    now: Date.now(),
    version: state.version,
    mode,
    uptimeSec: Math.floor((Date.now() - state.startedAt) / 1e3),
    process: {
      pid: process.pid,
      node: process.version,
      platform: `${os.platform()}/${os.arch()}`,
      rssMB: +(mem.rss / 1048576).toFixed(1),
      heapMB: +(mem.heapUsed / 1048576).toFixed(1),
      loadavg: os.loadavg().map((n) => +n.toFixed(2))
    },
    telegram: {
      lastPollOkAgoSec: Math.floor((Date.now() - state.lastPollOk) / 1e3),
      ingested: state.ingested
    },
    db: {
      engine: db.engine,
      bytes: dbBytesOf(dbPath),
      journal: (() => {
        try {
          const r = db.prepare("PRAGMA journal_mode").get();
          return r ? String(r[Object.keys(r)[0]]) : "?";
        } catch {
          return "?";
        }
      })(),
      users: oneCount(db, "SELECT COUNT(*) c FROM users"),
      usersActive: oneCount(db, "SELECT COUNT(*) c FROM users WHERE status = 'active'"),
      chats: oneCount(db, "SELECT COUNT(*) c FROM chats"),
      messages: oneCount(db, "SELECT COUNT(*) c FROM messages"),
      messages24h: oneCount(db, "SELECT COUNT(*) c FROM messages WHERE ts > ?", nowSec - 86400),
      memories: oneCount(db, "SELECT COUNT(*) c FROM memories"),
      projects: oneCount(db, "SELECT COUNT(*) c FROM ws_projects"),
      files: oneCount(db, "SELECT COUNT(*) c FROM ws_files"),
      tasksByStatus
    },
    tokens24h: (() => {
      try {
        const r = db.prepare(
          "SELECT COUNT(*) AS requests, COALESCE(SUM(prompt_tokens),0) AS prompt, COALESCE(SUM(completion_tokens),0) AS completion, COALESCE(SUM(cached_tokens),0) AS cached, COALESCE(SUM(total_tokens),0) AS total, COALESCE(SUM(cost_usd),0) AS costUsd FROM token_usage WHERE ts >= ?"
        ).get(nowSec - 86400);
        const c = db.prepare(
          "SELECT COUNT(*) AS runs, COALESCE(SUM(MAX(0, tokens_before - tokens_after)),0) AS savedTokens FROM context_compactions WHERE ts >= ?"
        ).get(nowSec - 86400);
        return {
          requests: Number(r?.requests) || 0,
          prompt: Number(r?.prompt) || 0,
          completion: Number(r?.completion) || 0,
          cached: Number(r?.cached) || 0,
          total: Number(r?.total) || 0,
          costUsd: Number((Number(r?.costUsd) || 0).toFixed(6)),
          compactions: Number(c?.runs) || 0,
          compactionSavedTokens: Number(c?.savedTokens) || 0
        };
      } catch {
        return { requests: 0, prompt: 0, completion: 0, cached: 0, total: 0, costUsd: 0, compactions: 0, compactionSavedTokens: 0 };
      }
    })(),
    alarms: alarms.map((a) => ({ ns: a.ns, at: a.at, inSec: Math.max(0, Math.round((a.at - Date.now()) / 1e3)) })),
    events,
    topChats,
    backups: backups ? backups.list() : []
  };
}
function dashboardHtml(version, base) {
  const v = String(version).replace(/[^\w.\-]/g, "");
  const B = JSON.stringify(String(base || ""));
  return `<!doctype html><html lang="fa" dir="rtl"><head>
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${process.env.JINX_BRAND_NAME || "Jinx Harness"} \u2014 \u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Vazirmatn,Tahoma,'Segoe UI',sans-serif;background:linear-gradient(160deg,#0b1020,#0e1428 60%,#0b1020);color:#e8ecf8;min-height:100vh;padding-bottom:60px}
.wrap{max-width:1060px;margin:0 auto;padding:0 16px}
header{position:sticky;top:0;z-index:9;backdrop-filter:blur(12px);background:rgba(11,16,32,.82);border-bottom:1px solid rgba(255,255,255,.09);padding:12px 0}
.hrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
h1{font-size:19px;font-weight:800}
.badge{font-size:11px;padding:3px 9px;border-radius:99px;background:rgba(124,92,255,.18);color:#b9a6ff;border:1px solid rgba(124,92,255,.35)}
.badge.green{background:rgba(33,208,122,.14);color:#6fe3ab;border-color:rgba(33,208,122,.35)}
.badge.blue{background:rgba(64,158,255,.14);color:#7cc0ff;border-color:rgba(64,158,255,.35)}
.spacer{flex:1}
button,.btn{font:inherit;font-size:12.5px;padding:7px 13px;border-radius:10px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#e8ecf8;cursor:pointer;transition:.18s;text-decoration:none;display:inline-block}
button:hover,.btn:hover{background:rgba(124,92,255,.22);border-color:rgba(124,92,255,.5)}
button:disabled{opacity:.5;cursor:wait}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(158px,1fr));gap:10px;margin-top:16px}
.card{background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:14px 14px 12px}
.card .v{font-size:24px;font-weight:800;font-variant-numeric:tabular-nums}
.card .v small{font-size:12px;font-weight:600;opacity:.55;margin-inline-start:4px}
.card .l{font-size:12px;opacity:.62;margin-top:3px}
.panel{background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.08);border-radius:14px;padding:16px;margin-top:14px}
.panel h2{font-size:14.5px;margin-bottom:10px;color:#c9d2ee}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:720px){.two{grid-template-columns:1fr}}
.kv{display:flex;justify-content:space-between;gap:8px;font-size:13px;padding:5.5px 0;border-bottom:1px dashed rgba(255,255,255,.07)}
.kv:last-child{border-bottom:none}
.kv b{font-variant-numeric:tabular-nums;direction:ltr}
.dim{opacity:.55;font-size:12px}
.ev{display:flex;gap:8px;align-items:baseline;font-size:12.5px;padding:6px 0;border-bottom:1px dashed rgba(255,255,255,.07)}
.ev:last-child{border-bottom:none}
.ev .t{color:#8b93b8;font-size:11px;direction:ltr;white-space:nowrap;font-variant-numeric:tabular-nums}
.ev .ty{background:rgba(124,92,255,.15);color:#b9a6ff;border-radius:7px;padding:1px 7px;font-size:11px;white-space:nowrap}
.ev .d{opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:ltr;flex:1;text-align:left}
.bar{height:7px;border-radius:99px;background:linear-gradient(90deg,#7c5cff,#21d07a);min-width:4px}
.chip{display:inline-block;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:2px 8px;font-size:11.5px;margin:2px}
.ok{color:#6fe3ab}.bad{color:#ff7d97}
#toast{position:fixed;bottom:18px;right:50%;transform:translateX(50%);background:rgba(33,208,122,.92);color:#04150d;font-weight:700;padding:10px 18px;border-radius:12px;opacity:0;transition:.3s;pointer-events:none;z-index:99}
#toast.show{opacity:1}
#hc{margin-top:10px;font-size:12.5px;line-height:1.9}
a.btn{color:#e8ecf8}
</style></head><body>
<header><div class="wrap"><div class="hrow">
<h1>\u{1F916} ${process.env.JINX_BRAND_NAME || "Jinx Harness"} <span style="opacity:.5;font-size:13px">\u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A</span></h1>
<span class="badge">v${v}</span><span class="badge green" id="mode">\u2026</span><span class="badge" id="up">\u2026</span>
<span class="spacer"></span>
<button id="btnBackup" onclick="backupNow()">\u{1F4BE} \u0628\u06A9\u0627\u067E \u0641\u0648\u0631\u06CC</button>
<a class="btn" id="dl" href="#">\u2B07\uFE0F \u062F\u0627\u0646\u0644\u0648\u062F \u062F\u06CC\u062A\u0627\u0628\u06CC\u0633</a>
<button onclick="healthCheck()">\u{1FA7A} \u062A\u0633\u062A \u0633\u0644\u0627\u0645\u062A</button>
<button id="btnAuto" onclick="toggleAuto()">\u23F8 \u062A\u0648\u0642\u0641 \u0631\u0641\u0631\u0634</button>
</div></div></header>
<div class="wrap">
<div class="grid" id="cards"></div>
<div class="two">
  <div class="panel"><h2>\u{1F5A5} \u0633\u06CC\u0633\u062A\u0645</h2><div id="sys"></div></div>
  <div class="panel"><h2>\u23F0 \u0622\u0644\u0627\u0631\u0645\u200C\u0647\u0627\u06CC \u0632\u0646\u062F\u0647 (\u0645\u0648\u062A\u0648\u0631 \u06F2\u06F4/\u06F7)</h2><div id="alarms"></div></div>
</div>
<div class="panel"><h2>\u{1FA7A} \u0648\u0636\u0639\u06CC\u062A \u0633\u0631\u0648\u06CC\u0633\u200C\u0647\u0627</h2><div class="dim">\u062F\u06A9\u0645\u0647\u0654 \xAB\u062A\u0633\u062A \u0633\u0644\u0627\u0645\u062A\xBB \u0631\u0627 \u0628\u0632\u0646 \u062A\u0627 \u0627\u062A\u0635\u0627\u0644 \u0628\u0647 \u062A\u0644\u06AF\u0631\u0627\u0645 \u0648 \u0633\u0631\u0648\u06CC\u0633 \u0647\u0648\u0634 \u0645\u0635\u0646\u0648\u0639\u06CC \u0647\u0645\u06CC\u0646 \u0644\u062D\u0638\u0647 \u0628\u0631\u0631\u0633\u06CC \u0634\u0648\u062F.</div><div id="hc"></div></div>
<div class="two">
  <div class="panel"><h2>\u{1F4DC} \u0622\u062E\u0631\u06CC\u0646 \u0631\u062E\u062F\u0627\u062F\u0647\u0627</h2><div id="events"></div></div>
  <div class="panel"><h2>\u{1F4AC} \u0641\u0639\u0627\u0644\u200C\u062A\u0631\u06CC\u0646 \u0686\u062A\u200C\u0647\u0627</h2><div id="chats"></div></div>
</div>
<div class="panel"><h2>\u{1F4BD} \u0646\u0633\u062E\u0647\u200C\u0647\u0627\u06CC \u067E\u0634\u062A\u06CC\u0628\u0627\u0646 (\u0631\u0648\u0632\u0627\u0646\u0647 \u062E\u0648\u062F\u06A9\u0627\u0631)</h2><div id="backups"></div></div>
</div>
<div id="toast"></div>
<script>
var B=${B};
var T=new URLSearchParams(location.search).get('t')||'';
document.getElementById('dl').href=B+'/admin/api/db?t='+encodeURIComponent(T);
var AUTO=true,BUSY=false,S=null;
function $(i){return document.getElementById(i)}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function fmtB(n){n=Number(n)||0;if(n>=1073741824)return(n/1073741824).toFixed(2)+' GB';if(n>=1048576)return(n/1048576).toFixed(1)+' MB';if(n>=1024)return(n/1024).toFixed(1)+' KB';return n+' B'}
function fmtUp(s){s=Number(s)||0;var d=Math.floor(s/86400),h=Math.floor((s%86400)/3600),m=Math.floor((s%3600)/60),o=[];if(d)o.push(d+' \u0631\u0648\u0632');if(h)o.push(h+' \u0633\u0627\u0639\u062A');if(m)o.push(m+' \u062F\u0642\u06CC\u0642\u0647');return o.join(' \u0648 ')||'\u0686\u0646\u062F \u062B\u0627\u0646\u06CC\u0647'}
function fmtIn(s){s=Number(s)||0;if(s<60)return s+' \u062B\u0627\u0646\u06CC\u0647 \u062F\u06CC\u06AF\u0631';if(s<3600)return Math.floor(s/60)+' \u062F\u0642\u06CC\u0642\u0647 \u062F\u06CC\u06AF\u0631';if(s<86400)return Math.floor(s/3600)+' \u0633\u0627\u0639\u062A \u062F\u06CC\u06AF\u0631';return Math.floor(s/86400)+' \u0631\u0648\u0632 \u062F\u06CC\u06AF\u0631'}
function ago(ms,now){var d=Math.floor((now-ms)/1000);if(d<0)d=0;if(d<60)return d+' \u062B\u0627\u0646\u06CC\u0647 \u067E\u06CC\u0634';if(d<3600)return Math.floor(d/60)+' \u062F\u0642\u06CC\u0642\u0647 \u067E\u06CC\u0634';if(d<86400)return Math.floor(d/3600)+' \u0633\u0627\u0639\u062A \u067E\u06CC\u0634';return Math.floor(d/86400)+' \u0631\u0648\u0632 \u067E\u06CC\u0634'}
function tsec(sec){try{return new Date(sec*1000).toLocaleTimeString('fa-IR')}catch(e){return new Date(sec*1000).toLocaleTimeString()}}
function card(v,l,sub){return '<div class="card"><div class="v">'+v+'</div><div class="l">'+l+(sub?' \u2014 '+sub:'')+'</div></div>'}
function kv(k,v){return '<div class="kv"><span>'+k+'</span><b>'+v+'</b></div>'}
function flash(m){var t=$('toast');t.textContent=m;t.classList.add('show');setTimeout(function(){t.classList.remove('show')},2600)}
function load(){
  fetch(B+'/admin/api/stats?t='+encodeURIComponent(T)).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(s){S=s;render()}).catch(function(){});
}
function render(){
  var s=S;if(!s)return;
  $('mode').textContent=s.mode==='webhook'?'webhook':'long-polling';
  $('mode').className='badge '+(s.mode==='webhook'?'blue':'green');
  $('up').textContent='\u23F1 '+fmtUp(s.uptimeSec);
  var d=s.db,tasks={};(d.tasksByStatus||[]).forEach(function(t){tasks[t.status]=t.c});
  var active=(tasks.pending||0)+(tasks.running||0);
  var h='';
  h+=card(d.users,'\u06A9\u0627\u0631\u0628\u0631','<small>'+d.usersActive+' \u0641\u0639\u0627\u0644</small>');
  h+=card(d.messages,'\u06A9\u0644 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627','<small>\u06F2\u06F4\u0633\u0627\u0639\u062A: '+d.messages24h+'</small>');
  h+=card(d.chats,'\u0686\u062A');
  h+=card(active,'\u062A\u0633\u06A9 \u0641\u0639\u0627\u0644','<small>\u0627\u0646\u062C\u0627\u0645\u200C\u0634\u062F\u0647: '+(tasks.done||0)+'</small>');
  h+=card(d.memories,'\u062D\u0627\u0641\u0638\u0647 \u0628\u0644\u0646\u062F\u0645\u062F\u062A');
  h+=card(d.projects,'\u067E\u0631\u0648\u0698\u0647','<small>'+d.files+' \u0641\u0627\u06CC\u0644</small>');
  h+=card(fmtB(d.bytes),'\u062D\u062C\u0645 \u062F\u06CC\u062A\u0627\u0628\u06CC\u0633','<small>'+d.journal+'</small>');
  h+=card(s.process.rssMB+'<small>MB</small>','\u0645\u0635\u0631\u0641 RAM','<small>heap '+s.process.heapMB+'</small>');
  $('cards').innerHTML=h;
  var p=s.process;
  $('sys').innerHTML=
    kv('\u0646\u0633\u062E\u0647',esc(s.version))+
    kv('\u0622\u067E\u062A\u0627\u06CC\u0645',fmtUp(s.uptimeSec))+
    kv('Node',esc(p.node))+
    kv('\u067E\u0644\u062A\u0641\u0631\u0645',esc(p.platform))+
    kv('PID',p.pid)+
    kv('\u0645\u0648\u062A\u0648\u0631 \u062F\u06CC\u062A\u0627\u0628\u06CC\u0633',esc(d.engine))+
    kv('Load (1m)',p.loadavg[0])+
    kv('\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u0627\u06CC\u0646 \u067E\u0631\u0648\u0633\u0647',s.telegram.ingested)+
    kv('\u0622\u062E\u0631\u06CC\u0646 polling \u0645\u0648\u0641\u0642',s.telegram.lastPollOkAgoSec+' \u062B\u0627\u0646\u06CC\u0647 \u067E\u06CC\u0634');
  var a='';
  if(!(s.alarms||[]).length)a='<div class="dim">\u0622\u0644\u0627\u0631\u0645\u06CC \u0641\u0639\u0627\u0644 \u0646\u06CC\u0633\u062A</div>';
  (s.alarms||[]).slice(0,8).forEach(function(x){
    var parts=String(x.ns).split('::');var cls=esc(parts[0]);var nm=esc(parts[1]||'');
    a+='<div class="kv"><span>\u2699 '+cls+' <span class="dim">'+nm+'</span></span><b style="color:#6fe3ab">'+fmtIn(x.inSec)+'</b></div>';
  });
  $('alarms').innerHTML=a;
  var e='';
  if(!(s.events||[]).length)e='<div class="dim">\u0631\u062E\u062F\u0627\u062F\u06CC \u062B\u0628\u062A \u0646\u0634\u062F\u0647</div>';
  (s.events||[]).slice(0,10).forEach(function(x){
    e+='<div class="ev"><span class="t">'+tsec(x.ts)+'</span><span class="ty">'+esc(x.type)+'</span><span class="d" title="'+esc(x.detail)+'">'+esc(x.detail)+'</span></div>';
  });
  $('events').innerHTML=e;
  var c='',mx=1;(s.topChats||[]).forEach(function(x){if(x.c>mx)mx=x.c});
  if(!(s.topChats||[]).length)c='<div class="dim">\u0686\u062A\u06CC \u062B\u0628\u062A \u0646\u0634\u062F\u0647</div>';
  (s.topChats||[]).forEach(function(x){
    var w=Math.round(x.c*100/mx);
    c+='<div style="margin-bottom:9px"><div class="kv" style="border:none;padding:0 0 4px"><span>'+esc(x.name)+' <span class="dim">('+x.id+')</span></span><b>'+x.c+'</b></div><div class="bar" style="width:'+w+'%"></div></div>';
  });
  $('chats').innerHTML=c;
  var b='';
  if(!(s.backups||[]).length)b='<div class="dim">\u0647\u0646\u0648\u0632 \u0628\u06A9\u0627\u067E\u06CC \u0646\u06CC\u0633\u062A</div>';
  (s.backups||[]).forEach(function(x){
    b+='<div class="kv"><span>\u{1F4BE} '+esc(x.name)+'</span><b>'+fmtB(x.size)+' \u2022 '+ago(x.mtime,s.now)+'</b></div>';
  });
  $('backups').innerHTML=b;
}
function backupNow(){
  if(BUSY)return;BUSY=true;$('btnBackup').disabled=true;
  fetch(B+'/admin/api/backup?t='+encodeURIComponent(T),{method:'POST'}).then(function(r){return r.json()}).then(function(j){
    BUSY=false;$('btnBackup').disabled=false;flash(j.ok?'\u2705 \u0633\u0627\u062E\u062A\u0647 \u0634\u062F: '+j.file:'\u274C '+(j.error||'\u062E\u0637\u0627'));load();
  }).catch(function(){BUSY=false;$('btnBackup').disabled=false;flash('\u274C \u062E\u0637\u0627\u06CC \u0634\u0628\u06A9\u0647')});
}
function healthCheck(){
  $('hc').innerHTML='<span class="dim">\u062F\u0631 \u062D\u0627\u0644 \u0628\u0631\u0631\u0633\u06CC\u2026</span>';
  fetch(B+'/admin/api/health?t='+encodeURIComponent(T)).then(function(r){return r.json()}).then(function(j){
    var t=j.telegram||{},a=j.ai||{};
    $('hc').innerHTML='<div class="kv"><span>\u{1F4E1} \u062A\u0644\u06AF\u0631\u0627\u0645 (getMe)</span><b class="'+(t.ok?'ok':'bad')+'">'+(t.ok?'\u2713 ':'\u2717 ')+esc(t.detail)+'</b></div>'+
    '<div class="kv"><span>\u{1F9E0} \u0633\u0631\u0648\u06CC\u0633 \u0647\u0648\u0634 \u0645\u0635\u0646\u0648\u0639\u06CC</span><b class="'+(a.ok?'ok':'bad')+'">'+(a.ok?'\u2713reachable ':'\u2717 ')+esc(a.detail)+'</b></div>';
  }).catch(function(){$('hc').innerHTML='<span class="bad">\u062E\u0637\u0627\u06CC \u0634\u0628\u06A9\u0647</span>'});
}
function toggleAuto(){AUTO=!AUTO;$('btnAuto').textContent=AUTO?'\u23F8 \u062A\u0648\u0642\u0641 \u0631\u0641\u0631\u0634':'\u25B6 \u0631\u0641\u0631\u0634 \u062E\u0648\u062F\u06A9\u0627\u0631'}
load();setInterval(function(){if(AUTO)load()},10000);
</script></body></html>`;
}
async function startIngestion(opts) {
  const { env, ingest, mode = "poll", port = 8788, webhookUrl, secret } = opts;
  const admin = opts.admin || null;
  const db = admin && admin.db;
  async function acceptUpdate(update) {
    const response = await ingest(update);
    if (response instanceof Response && !response.ok) {
      throw new Error("Chat queue returned HTTP " + response.status);
    }
  }
  const autonomous = opts.autonomous || null;
  const rawBase = String(opts.basePath || "").trim();
  const basePath = rawBase && rawBase !== "/" ? (rawBase.startsWith("/") ? rawBase : "/" + rawBase).replace(/\/+$/, "") : "";
  const base = (env.TELEGRAM_API_BASE || "https://api.telegram.org") + "/bot" + env.BOT_TOKEN;
  const post = async (method, payload, timeoutMs) => {
    const res = await fetch(`${base}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(timeoutMs || 2e4)
    });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const state = {
    startedAt: Date.now(),
    lastPollOk: Date.now(),
    ingested: 0,
    version: admin && admin.version || "portable",
    lastHeartbeatAt: 0,
    heartbeatCount: 0,
    heartbeatInFlight: false
  };
  globalThis.__JINX_PORTABLE__ = {
    version: state.version,
    mode,
    startedAt: state.startedAt,
    basePath,
    stats: () => ({
      version: state.version,
      mode,
      engine: admin && admin.db ? admin.db.engine : "?",
      uptimeSec: Math.floor((Date.now() - state.startedAt) / 1e3),
      rssMB: +(process.memoryUsage().rss / 1048576).toFixed(1),
      dbBytes: admin && admin.dbPath ? dbBytesOf(admin.dbPath) : 0,
      lastHeartbeatAt: state.lastHeartbeatAt,
      heartbeatCount: state.heartbeatCount
    })
  };
  async function serviceHealth() {
    const out = { telegram: { ok: false, detail: "" }, ai: { ok: false, detail: "" }, checkedAt: Date.now() };
    try {
      const r = await post("getMe", {}, 8e3);
      out.telegram.ok = !!(r.json && r.json.ok);
      out.telegram.detail = r.json && r.json.result && r.json.result.username ? "@" + r.json.result.username : r.json && r.json.description || `HTTP ${r.status}`;
    } catch (e) {
      out.telegram.detail = String(e && e.message || e);
    }
    try {
      const t0 = Date.now();
      const provider = activeProviderOf(await getConfig(env));
      const aiBase = String(provider?.baseUrl || env.JINX_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
      const res = await fetch(aiBase + "/models", {
        headers: { Authorization: "Bearer " + (provider?.apiKey || env.JINX_API_KEY) },
        signal: AbortSignal.timeout(8e3)
      });
      out.ai.ok = res.ok;
      await res.body?.cancel().catch(() => {});
      out.ai.detail = `HTTP ${res.status} \u2022 ${Date.now() - t0}ms`;
    } catch (e) {
      out.ai.detail = String(e && e.message || e);
    }
    return out;
  }
  const stripBase = (pathname) => {
    if (!basePath) return pathname;
    if (pathname === basePath) return "/";
    if (pathname.startsWith(basePath + "/")) return pathname.slice(basePath.length) || "/";
    return null;
  };
  const server = _http.createServer((req, res) => {
    Promise.resolve().then(async () => {
      const u = new URL(req.url, "http://localhost");
      const p = stripBase(u.pathname);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      if (req.method === "GET" && p === "/health") {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({
          name: (process.env.JINX_BRAND_NAME || "Jinx Harness") + " (portable)",
          status: "alive",
          mode,
          version: state.version,
          pid: process.pid,
          uptimeSec: Math.floor((Date.now() - state.startedAt) / 1e3),
          ...mode === "poll" ? {
            pollIdleSec: Math.floor((Date.now() - state.lastPollOk) / 1e3),
            ingested: state.ingested
          } : {}
        }));
        return;
      }
      if (req.method === "GET" && (p === "/" || p === "")) {
        if (admin) {
          res.statusCode = 302;
          res.setHeader("Location", basePath + "/admin");
          res.end();
          return;
        }
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end((process.env.JINX_BRAND_NAME || "Jinx Harness") + " (portable) is running. Health: /health");
        return;
      }
      if (p && p.startsWith("/oauth/mcp/")) {
        try { await require("../mcp-oauth.cjs").http(env, req, res, u, p); }
        catch (e3) { res.statusCode = 500; res.setHeader("Content-Type", "text/plain; charset=utf-8"); res.end("mcp-oauth error: " + String(e3 && e3.message || e3)); }
        return;
      }
      if (p && p.startsWith("/oauth/")) {
        await JinxSec.oauthHttp(env, req, res, u, p);
        return;
      }
      // v2.4 Shared-Hosting 24/7 Heartbeat endpoint (cPanel Cron / UptimeRobot / systemd timer)
      if (autonomous && p === "/internal/heartbeat" && (req.method === "GET" || req.method === "POST")) {
        const authHdr = String(req.headers.authorization || "");
        const bearer = /^Bearer\s+/i.test(authHdr) ? authHdr.replace(/^Bearer\s+/i, "").trim() : "";
        const given = u.searchParams.get("token") || req.headers["x-heartbeat-token"] || bearer || "";
        if (!autonomous.verifyHeartbeatToken(env, given)) {
          res.statusCode = 403;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ ok: false, error: "forbidden" }));
          return;
        }
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        const nowMs = Date.now();
        if (state.heartbeatInFlight) {
          res.end(JSON.stringify({ ok: true, skipped: "in_flight", heartbeatCount: state.heartbeatCount }));
          return;
        }
        const minGapMs = Number(env.JINX_HEARTBEAT_MIN_GAP_MS) >= 0 ? Number(env.JINX_HEARTBEAT_MIN_GAP_MS) : 8000;
        if (state.lastHeartbeatAt && nowMs - state.lastHeartbeatAt < minGapMs) {
          res.end(JSON.stringify({ ok: true, skipped: "cooldown", heartbeatCount: state.heartbeatCount }));
          return;
        }
        state.heartbeatInFlight = true;
        try {
          const tickRes = await autonomous.cronTick(env, { budgetMs: 14000, maxWatchers: 8, maxEvents: 2, maxMissions: 1 });
          state.lastHeartbeatAt = Date.now();
          state.heartbeatCount++;
          res.end(JSON.stringify({
            ok: true,
            heartbeat: true,
            heartbeatCount: state.heartbeatCount,
            uptimeSec: Math.floor((Date.now() - state.startedAt) / 1e3),
            ...tickRes
          }));
        } finally {
          state.heartbeatInFlight = false;
        }
        return;
      }
      // v2.4 Authenticated Inbound Webhook receiver (GitHub / Stripe / Monitoring / Custom)
      if (autonomous && req.method === "POST" && p && p.startsWith("/hooks/")) {
        const hookId = p.slice(7).split("/")[0];
        const MAX_HOOK_BYTES = 128 * 1024;
        const chunks = [];
        let totalBytes = 0;
        let tooLarge = false;
        await new Promise((resolve, reject) => {
          req.on("data", (c) => {
            totalBytes += c.length;
            if (totalBytes > MAX_HOOK_BYTES) {
              tooLarge = true;
              return;
            }
            chunks.push(c);
          });
          req.on("end", resolve);
          req.on("error", reject);
        });
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (tooLarge) {
          res.statusCode = 413;
          res.end(JSON.stringify({ ok: false, error: "Payload too large" }));
          return;
        }
        const rawBody = Buffer.concat(chunks).toString("utf8");
        const out = await autonomous.ingestWebhook(env, hookId, {
          rawBody,
          headers: req.headers,
          queryToken: u.searchParams.get("token") || ""
        });
        if (out.ok && (out.queued || out.deduped)) db?.flush?.();
        res.statusCode = out.status || (out.ok ? 202 : 400);
        res.end(JSON.stringify({ ok: !!out.ok, queued: !!out.queued, deduped: !!out.deduped, filtered: !!out.filtered, eventId: out.eventId || null, error: out.error || void 0 }));
        if (out.ok && out.queued && !state.heartbeatInFlight) {
          Promise.resolve().then(() => autonomous.cronTick(env, { budgetMs: 12000, maxWatchers: 0, maxEvents: 1, maxMissions: 0 })).catch(() => {});
        }
        return;
      }
      if (admin && p && (p === "/admin" || p.startsWith("/admin/"))) {
        if (!tokenOk(req, u, secret)) {
          res.statusCode = 403;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end('<!doctype html><body style="background:#0b1020;color:#e8ecf8;font-family:Tahoma,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:42px">\u{1F512}</div><h3>\u062A\u0648\u06A9\u0646 \u0644\u0627\u0632\u0645 \u0627\u0633\u062A</h3><p style="opacity:.55;direction:ltr">' + (basePath || "") + "/admin?t=YOUR_WEBHOOK_SECRET</p></div></body>");
          return;
        }
        if (req.method === "GET" && p === "/admin") {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(dashboardHtml(state.version, basePath));
          return;
        }
        if (p === "/admin/api/stats") {
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(buildStats2(admin.db, admin.dbPath, state, mode, admin.backups)));
          return;
        }
        if (req.method === "POST" && p === "/admin/api/backup") {
          try {
            const file = admin.backups.run("manual");
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ ok: true, file: path.basename(file) }));
          } catch (e) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify({ ok: false, error: String(e && e.message || e) }));
          }
          return;
        }
        if (req.method === "GET" && p === "/admin/api/db") {
          const snap = path.join(admin.backups.dir, "jinx-snapshot.db");
          admin.db.backupTo(snap);
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("Content-Disposition", 'attachment; filename="jinx-snapshot.db"');
          fs.createReadStream(snap).pipe(res);
          return;
        }
        if (req.method === "GET" && p === "/admin/api/health") {
          const h = await serviceHealth();
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(h));
          return;
        }
        if (req.method === "GET" && p === "/admin/api/tokens") {
          const range = u.searchParams.get("range") || "24h";
          const secMap = { "24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400, all: 0 };
          const sec = secMap[range] ?? 86400;
          const since = sec > 0 ? Math.floor(Date.now() / 1e3) - sec : 0;
          let payload = { ok: true, range, totals: { requests: 0, total: 0, costUsd: 0 }, hourly: [], users: [] };
          try {
            const totals = admin.db.prepare(
              "SELECT COUNT(*) AS requests, COALESCE(SUM(prompt_tokens),0) AS prompt, COALESCE(SUM(completion_tokens),0) AS completion, COALESCE(SUM(cached_tokens),0) AS cached, COALESCE(SUM(reasoning_tokens),0) AS reasoning, COALESCE(SUM(total_tokens),0) AS total, COALESCE(SUM(cost_usd),0) AS costUsd FROM token_usage WHERE ts >= ?"
            ).get(since);
            const hourly = admin.db.prepare(
              "SELECT hour_bucket, COUNT(*) AS requests, SUM(prompt_tokens) AS prompt, SUM(completion_tokens) AS completion, SUM(total_tokens) AS total, SUM(cost_usd) AS costUsd FROM token_usage WHERE ts >= ? GROUP BY hour_bucket ORDER BY hour_bucket ASC"
            ).all(since);
            const users = admin.db.prepare(
              "SELECT t.user_id, COALESCE(u.first_name,'') AS first_name, COALESCE(u.username,'') AS username, COUNT(*) AS requests, SUM(t.total_tokens) AS total, SUM(t.cost_usd) AS costUsd FROM token_usage t LEFT JOIN users u ON u.user_id = t.user_id WHERE t.ts >= ? GROUP BY t.user_id ORDER BY total DESC LIMIT 25"
            ).all(since);
            payload = { ok: true, range, totals, hourly, users };
          } catch (eTok) {
            payload = { ok: false, range, error: String(eTok && eTok.message || eTok) };
          }
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(payload));
          return;
        }
        if (req.method === "GET" && p === "/admin/api/autonomous") {
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          try {
            const ov = autonomous ? await autonomous.getAutonomousOverview(env) : {};
            res.end(JSON.stringify({
              ok: true,
              heartbeatCount: state.heartbeatCount,
              lastHeartbeatAt: state.lastHeartbeatAt,
              ...ov
            }));
          } catch (eAuto) {
            res.statusCode = 500;
            res.end(JSON.stringify({ ok: false, error: String(eAuto && eAuto.message || eAuto) }));
          }
          return;
        }
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      if (mode === "webhook" && p === "/webhook" && req.method === "POST") {
        if (req.headers["x-telegram-bot-api-secret-token"] !== secret) {
          res.statusCode = 403;
          res.end("forbidden");
          return;
        }
        // Telegram sends file IDs and metadata, never the attachment bytes.
        const chunks = [];
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes <= 1024 * 1024) chunks.push(chunk);
        }
        if (bytes > 1024 * 1024) {
          res.statusCode = 413;
          res.end("payload too large");
          return;
        }
        let update;
        try {
          update = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) throw new Error("invalid update");
        } catch {
          res.statusCode = 400;
          res.end("bad request");
          return;
        }
        // Confirm only after the queue accepts the update. Telegram retries
        // a failed HTTP request, and the per-chat queue deduplicates it.
        await acceptUpdate(update);
        db?.flush?.();
        state.ingested++;
        res.end("ok");
        return;
      }
      res.statusCode = 404;
      res.end("not found");
    }).catch((e) => {
      console.error("[portable] http handler failed:", e);
      try {
        res.statusCode = 500;
        res.end("internal error");
      } catch {
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    const host = process.env.JINX_GATEWAY === "1" ? "127.0.0.1" : undefined;
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  console.log(
    `[portable] http up on port ${port} \u2192 ${basePath || ""}/health${admin ? " \u2022 " + (basePath || "") + "/admin?t=\u2026 (\u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A)" : ""}${mode === "webhook" ? " \u2022 /webhook" : ""}`
  );
  if (mode === "webhook") {
    try {
      if (!webhookUrl || !secret) throw new Error("Webhook URL and secret are required");
      const hook = await post("setWebhook", {
        url: webhookUrl,
        secret_token: secret,
        allowed_updates: ALLOWED_UPDATES
      });
      if (!hook.json?.ok) throw new Error(`Telegram rejected setWebhook (HTTP ${hook.status})`);
      console.log("[portable] Telegram webhook registered");
      return server;
    } catch (error) {
      server.close();
      throw error;
    }
  }
  console.log("[portable] Telegram long-polling started (works behind NAT \u2014 no domain needed)");
  let offset = 0;
  if (db) {
    try {
      const r = db.prepare("SELECT v FROM do_kv WHERE ns = ? AND k = ?").get(OFFSET_NS, OFFSET_KEY);
      if (r) offset = Number(JSON.parse(r.v)) || 0;
    } catch {
    }
  }
  if (offset > 0) {
    console.log(`[portable] polling resumes from persisted offset ${offset} \u2014 \u0631\u06CC\u200C\u0627\u0633\u062A\u0627\u0631\u062A\u060C \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u0642\u062F\u06CC\u0645\u06CC \u0631\u0627 \u062F\u0648\u0628\u0627\u0631\u0647 \u067E\u0631\u062F\u0627\u0632\u0634 \u0646\u0645\u06CC\u200C\u06A9\u0646\u062F`);
  }
  function persistOffset(next) {
    if (db) {
      db.prepare("INSERT OR REPLACE INTO do_kv (ns, k, v) VALUES (?, ?, ?)").run(OFFSET_NS, OFFSET_KEY, JSON.stringify(next));
      db.flush?.();
    }
    offset = next;
  }
  let backoff = 1e3;
  let clearedConflict = false;
  let stallWarned = false;
  (async function loop() {
    for (; ; ) {
      try {
        let pollTimer;
        const hardTimeout = new Promise((_, reject) => {
          pollTimer = setTimeout(() => reject(new Error("poll hard-timeout (fetch never settled)")), 45000);
        });
        const { status, json } = await Promise.race([
          post("getUpdates", { timeout: 25, offset, allowed_updates: ALLOWED_UPDATES }, 35000),
          hardTimeout
        ]).finally(() => clearTimeout(pollTimer));
        if (!json?.ok || !Array.isArray(json.result)) {
          const desc = String(json?.description || `HTTP ${status}`);
          if ((status === 409 || /conflict/i.test(desc)) && !clearedConflict) {
            clearedConflict = true;
            console.warn("[portable] an active webhook conflicts with polling \u2014 deleting it (this machine now receives all updates)");
            await post("deleteWebhook", { drop_pending_updates: false });
            continue;
          }
          throw new Error(desc);
        }
        // Acknowledge only the accepted prefix of the batch, even when
        // enqueueing a subsequent update fails. Persist once per poll.
        let next = offset;
        try {
          for (const u of json.result || []) {
            await acceptUpdate(u);
            state.ingested++;
            next = u.update_id + 1;
          }
        } finally {
          if (next !== offset) persistOffset(next);
        }
        state.lastPollOk = Date.now();
        backoff = 1e3;
        stallWarned = false;
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        console.error(`[portable] getUpdates error: ${msg} \u2014 retrying in ${Math.round(backoff / 1e3)}s`);
        if (!stallWarned && Date.now() - state.lastPollOk > 3e5) {
          stallWarned = true;
          console.warn("[portable] polling stalled > 5min \u2014 \u0634\u0628\u06A9\u0647 \u06CC\u0627 \u062A\u0644\u06AF\u0631\u0627\u0645 \u0642\u0637\u0639 \u0627\u0633\u062A\u061B \u062A\u0644\u0627\u0634 \u0627\u062F\u0627\u0645\u0647 \u062F\u0627\u0631\u062F");
        }
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 15e3);
      }
    }
  })();
}
var shutdownHooks = [];
function onShutdown(fn) {
  shutdownHooks.push(fn);
}
function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    if (error.code === "EPERM") return true;
    throw error;
  }
}

function installSingleInstance(dbPath) {
  const dir = path.dirname(dbPath);
  const lock = path.join(dir, ".instance.lock");
  fs.mkdirSync(dir, { recursive: true });
  // Respect a live lock from the previous file-based implementation.
  try {
    if (fs.statSync(lock, { throwIfNoEntry: false })?.isFile()) {
      const previous = JSON.parse(fs.readFileSync(lock, "utf8") || "{}");
      if (pidAlive(Number(previous.pid))) return false;
      fs.unlinkSync(lock);
    }
  } catch (error) {
    // A concurrent boot may already have replaced the legacy file.
    if (!["ENOENT", "EISDIR"].includes(error.code)) throw error;
  }
  // Publish a non-empty directory atomically. Two racing cron/CGI boots
  // cannot both rename over it. Cleanup removes only the exact owner marker
  // we observed, never a successor's lock, even after a long uptime.
  const marker = process.pid + "-" + crypto.randomUUID();
  const candidate = fs.mkdtempSync(lock + "-");
  try {
    fs.writeFileSync(path.join(candidate, marker), "");
    for (;;) {
      try {
        fs.renameSync(candidate, lock);
        break;
      } catch (error) {
        if (!["EEXIST", "ENOTEMPTY"].includes(error.code)) throw error;
      }
      let owners;
      try { owners = fs.readdirSync(lock); }
      catch (error) {
        if (error.code === "ENOENT") continue;
        throw error;
      }
      for (const owner of owners) {
        if (!/^\d+-[a-f0-9-]{36}$/.test(owner)) throw new Error("Unrecognized instance lock");
        if (pidAlive(Number(owner.split("-")[0]))) return false;
        fs.rmSync(path.join(lock, owner), { force: true });
      }
    }
  } finally {
    fs.rmSync(path.join(candidate, marker), { force: true });
    try { fs.rmdirSync(candidate); } catch { /* already renamed */ }
  }
  process.on("exit", () => {
    try {
      fs.unlinkSync(path.join(lock, marker));
      fs.rmdirSync(lock);
    } catch { /* another process may already own the lock */ }
  });
  return true;
}
function installMaxLife(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t) || t < 5e3) return;
  setTimeout(() => {
    console.log(`[portable] max-life ${Math.round(t / 1e3)}s reached \u2014 clean exit (cron cadence; everything is persisted)`);
    process.exit(0);
  }, t);
}
function graceful(signal) {
  console.log(`
[portable] ${signal} received \u2014 shutting down cleanly (state is already persisted)`);
  for (const fn of shutdownHooks) {
    try {
      fn();
    } catch {
    }
  }
  process.exit(0);
}
process.on("SIGINT", () => graceful("SIGINT"));
process.on("SIGTERM", () => graceful("SIGTERM"));

export {
  applyMigrations,
  config,
  defaultDbPath,
  exitFail,
  installBackups,
  installCrashGuard,
  installFileLogger,
  installMaxLife,
  installSingleInstance,
  makeD1,
  makeDurable,
  onShutdown,
  openDatabase,
  openSqlJs,
  readAssetBytes,
  startIngestion
};

// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/portable/entry.js

import path from "node:path";
import init_default from "../../migrations/0001_init.sql";
import slots_default from "../../migrations/0002_slots.sql";
import agent_default from "../../migrations/0003_agent.sql";
import memory_scope_default from "../../migrations/0004_memory_scope.sql";
import tokens_analytics_default from "../../migrations/0005_tokens_analytics.sql";
import autonomous_247_default from "../../migrations/0006_autonomous_247.sql";
import skills_coding_v25_default from "../../migrations/0007_skills_and_coding_v25.sql";
import task_claims_default from "../../migrations/0008_task_claims.sql";
import telegram_delivery from "../../migrations/0009_telegram_delivery.sql";
import projectRuns from "../../migrations/0011_project_runs.sql";
import { startProjectWorker } from "../bot/project-worker.js";
import studio from "../../migrations/0010_studio.sql";
import { applyMigrations, config, defaultDbPath, exitFail, installBackups, installCrashGuard, installFileLogger, installMaxLife, installSingleInstance, makeD1, makeDurable, onShutdown, openDatabase, readAssetBytes, startIngestion } from "../../portable/runtime.mjs";
import { cronTick } from "../bot/cron.js";
import { RUNTIME_VERSION, buildRuntimeEnv, intEnv, validateBootConfig } from "../core/config.js";
import { __JINX_V9__ } from "../core/cortex-v9.js";
import { JinxChat } from "../do/chats.js";
import { JinxEngine } from "../do/engine.js";
import { getAutonomousOverview, ingestWebhook, verifyHeartbeatToken } from "../lib/autonomous.js";
import { kickEngine } from "../lib/kick.js";
import { queueKey, serialize } from "../lib/serialize.js";
import { JinxSec } from "../security/jinx-sec.js";
import { setQuickJsLoader } from "../tools/quickjs.js";
import quickjs_default from "../tools/quickjs.wasm";

var VERSION = RUNTIME_VERSION;
var MIGRATIONS = [
  ["0001_init.sql", init_default],
  ["0002_slots.sql", slots_default],
  ["0003_agent.sql", agent_default],
  ["0004_memory_scope.sql", memory_scope_default],
  ["0005_tokens_analytics.sql", tokens_analytics_default],
  ["0006_autonomous_247.sql", autonomous_247_default],
  ["0007_skills_and_coding_v25.sql", skills_coding_v25_default],
  ["0008_task_claims.sql", task_claims_default],
  ["0009_telegram_delivery.sql", telegram_delivery],
  ["0010_studio.sql", studio],
  ["0011_project_runs.sql", projectRuns]
];
async function main() {
  const cfg = config();
  const bootCheck = validateBootConfig(cfg);
  if (!bootCheck.ok) {
    exitFail(bootCheck.errorMessage);
  }
  for (const w of bootCheck.warnings) {
    console.warn(`[portable] config warning: ${w}`);
  }
  installCrashGuard();
  const dbPath = cfg.JINX_PORTABLE_DB || defaultDbPath();
  installFileLogger(path.join(path.dirname(dbPath), "logs"));
  if (!installSingleInstance(dbPath)) {
    console.log("[portable] another instance is still alive — skipping this boot");
    process.exit(0);
  }
  installMaxLife(cfg.PORTABLE_MAX_LIFE_MS);
  const db = await openDatabase(dbPath);
  console.log(`[portable] database (${db.engine}) \u2192 ${dbPath}`);
  applyMigrations(db, MIGRATIONS);
  // Startup has exclusive ownership. A previous process may have died
  // after a tool call, so record an interrupted event without replaying it.
  db.prepare("UPDATE autonomous_events SET status='failed', result_note='interrupted', processed_at=? WHERE status='processing'")
    .run(Math.floor(Date.now() / 1000));
  try { JinxSec.applyMigrations(db); } catch (e) { console.error("[jinx-sec] migrations failed:", e && e.message ? e.message : e); }
  try { JinxSec.applyMigrationsV3(db); } catch (e) { console.error("[jinx-sec] v3 migrations failed:", e && e.message ? e.message : e); }
  const d1 = makeD1(db);
  const durable = makeDurable(db);
  const env = buildRuntimeEnv(cfg, { d1 });
  const nsEngine = durable.namespace(
    "JinxEngine",
    (state, e) => new JinxEngine(state, e),
    env
  );
  const nsChat = durable.namespace(
    "JinxChat",
    (state, e) => new JinxChat(state, e),
    env
  );
  env.ENGINE = nsEngine;
  env.CHAT_WORKER = nsChat;
  setQuickJsLoader(() => WebAssembly.compile(readAssetBytes(quickjs_default)));
  startProjectWorker(env, cfg.PORTABLE_MAX_LIFE_MS);
  durable.boot();
  kickEngine(env);
  const backups = installBackups(db, dbPath, intEnv(cfg.JINX_BACKUP_KEEP, 7, { min: 1, max: 90 }));
  const ingest = (u) => {
    kickEngine(env);
    if (u.callback_query && /^x:(appr|mode|dm):/.test(String(u.callback_query.data || ""))) {
      return serialize(env, u);
    }
    const key = queueKey(u);
    const ns = env.CHAT_WORKER;
    return ns.get(ns.idFromName(key)).fetch("https://chat.internal/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(u)
    });
  };
  await startIngestion({
    env,
    ingest: (u) => ingest(u),
    mode: cfg.PORTABLE_MODE === "webhook" ? "webhook" : "poll",
    port: intEnv(cfg.PORTABLE_PORT, 8788, { min: 1, max: 65535 }),
    webhookUrl: cfg.PORTABLE_WEBHOOK_URL,
    basePath: cfg.PORTABLE_BASE_PATH,
    secret: env.WEBHOOK_SECRET,
    admin: { db, dbPath, backups, version: VERSION },
    autonomous: { cronTick, ingestWebhook, verifyHeartbeatToken, getAutonomousOverview }
  });
  onShutdown(() => durable.stop());
  console.log(
    "\n\u250C\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2510\n\u2502  " + (process.env.JINX_BRAND_NAME || "Jinx Harness") + " \u2014 portable (Node) v" + VERSION + " \u2014 \u0628\u062F\u0648\u0646 \u06A9\u0644\u0648\u062F\u0641\u0644\u0631 \u{1F680}     \u2502\n\u2502  \u2022 \u0645\u0648\u062A\u0648\u0631 \u06F2\u06F4/\u06F7: \u0632\u0646\u062C\u06CC\u0631\u0647 \u0622\u0644\u0627\u0631\u0645 + \u0631\u0632\u0648\u0645\u0647 \u0628\u0639\u062F \u0627\u0632 \u0631\u06CC\u200C\u0627\u0633\u062A\u0627\u0631\u062A          \u2502\n\u2502  \u2022 \u062D\u0627\u0641\u0638\u0647/\u062F\u06CC\u062A\u0627\u0628\u06CC\u0633: \u0641\u0627\u06CC\u0644 SQLite (WAL) + \u0628\u06A9\u0627\u067E \u0631\u0648\u0632\u0627\u0646\u0647 \u062E\u0648\u062F\u06A9\u0627\u0631      \u2502\n\u2502  \u2022 \u067E\u0646\u0644 \u0645\u062F\u06CC\u0631\u06CC\u062A: /admin?t=\u2026 \u2022 \u0644\u0627\u06AF: portable/data/logs          \u2502\n\u2502  \u2022 \u062A\u0648\u0642\u0641: Ctrl+C (\u0648\u0636\u0639\u06CC\u062A \u0630\u062E\u06CC\u0631\u0647 \u0627\u0633\u062A)                             \u2502\n\u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2518"
  );
}
if (process.env.JINX_PATCH_TEST === "1") {
  __JINX_V9__.runSelfTests().then((r) => {
    console.log(r.summary);
    process.exit(r.fail ? 1 : 0);
  }).catch((e) => {
    console.error("SELFTEST CRASH", e);
    process.exit(1);
  });
} else {
  main().catch((e) => {
    exitFail(`[portable] fatal: ${e instanceof Error ? e.stack || e.message : String(e)}`);
  });
}


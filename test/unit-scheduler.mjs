import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applyMigrations, openDatabase, openSqlJs, makeD1 } from "../portable/runtime.mjs";
import { runDueTasks } from "../src/bot/scheduler.js";
import { JinxEngine } from "../src/do/engine.js";
import {
  autonomousTick, createMission, createWatcher, enqueueDigestItem, flushDigestForUser,
  flushDueDigests, ingestWebhook, saveAutonomyPrefs, listWatchers, toggleWatcher, deleteWatcher,
  listMissions, updateMissionState, updateMissionStatus, enqueueAutonomousEvent, checkBackgroundTokenBudget
} from "../src/lib/autonomous.js";
import { advanceRecurring, computeNext } from "../src/lib/schedule.js";
import { checkDailyTokenBudget } from "../src/core/access.js";
import { bustCache, defaultSettings, saveConfig, getConfig } from "../src/lib/settings.js";
import { cancelTask, postponeTask } from "../src/lib/tasks.js";
import { now } from "../src/lib/util.js";
import { JinxSec } from "../src/security/jinx-sec.js";
import { scheduleTools } from "../src/tools/schedule.js";

const epoch = iso => Date.parse(iso + "Z") / 1000;
const migrations = fs.readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()
  .map(f => [f, fs.readFileSync(path.join("migrations", f), "utf8")]);

test("exact next wall minute, midnight, weekly rollover and Persian digits", () => {
  const tehran = epoch("2026-01-08T05:29:47");
  const nine = epoch("2026-01-08T05:30:00");
  assert.equal(computeNext({ daily: "۰۹:۰۰" }, tehran, "Asia/Tehran"), nine);
  assert.equal(computeNext({ weekly: { dow: 4, time: "9:00" } }, tehran, "Asia/Tehran"), nine);
  assert.equal(computeNext({ weekly: { dow: 4, time: "9:00" } }, nine, "Asia/Tehran"), nine + 7 * 86400);
  assert.equal(computeNext({ daily: "00:00" }, tehran, "Asia/Tehran"), epoch("2026-01-08T20:30:00"));
  assert.equal(advanceRecurring({ payload: { when: { interval_min: 0.1 } } }, nine), nine + 60);
  assert.equal(advanceRecurring({ payload: { when: { delay_sec: 60 } } }, nine), null);
  for (const spec of [{ daily: "25:00" }, { daily: "12:60" }, { weekly: { dow: 8, time: "12:00" } },
      { unix: Infinity }, { unix: tehran }, { delay_sec: 1e15 }, { delay_sec: 60, daily: "12:00" }]) {
    assert.equal(computeNext(spec, tehran, "UTC"), null);
  }
  assert.equal(computeNext({ daily: "12:00" }, tehran, "Bad/Zone"), null);
});

test("DST skips nonexistent minutes and fires only once in the repeated hour", () => {
  const next = (daily, from) => computeNext({ daily }, epoch(from), "America/New_York");
  assert.equal(next("09:00", "2026-03-07T15:00:00"), epoch("2026-03-08T13:00:00"));
  assert.equal(next("02:30", "2026-03-08T05:00:00"), epoch("2026-03-09T06:30:00"));
  assert.equal(next("01:30", "2026-11-01T04:30:00"), epoch("2026-11-01T05:30:00"));
  assert.equal(next("01:30", "2026-11-01T05:30:00"), epoch("2026-11-02T06:30:00"));
});

const owner = { chatId: 25, userId: 25 };
async function fixture(t, open = openDatabase) {
  bustCache();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jinx-scheduler-"));
  const db = await open(path.join(dir, "test.db"));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    const method = url.split("/").pop();
    const params = JSON.parse(opts.body);
    calls.push({ method, params });
    return Response.json({ ok: true, result: { message_id: 1 } });
  };
  applyMigrations(db, migrations.slice(0, 7));
  const insert = (type, payload, status = "pending", attempts = 0) => db.prepare(
    "INSERT INTO tasks(type, user_id, chat_id, payload, status, run_at, created_at, attempts) VALUES (?,25,25,?,?,?,?,?)"
  ).run(type, JSON.stringify(payload), status, now() - 10, now() - 20, attempts).lastInsertRowid;
  const legacy = insert("job", { goal: "legacy", history: [{ role: "user", content: "resume" }] }, "running", 7);
  applyMigrations(db, migrations);
  applyMigrations(db, migrations);
  const task = id => db.prepare("SELECT * FROM tasks WHERE id=?").get(id);
  assert.equal(task(legacy).status, "pending");
  assert.equal(JSON.parse(task(legacy).payload).history[0].content, "resume");
  db.prepare("DELETE FROM tasks WHERE id=?").run(legacy);
  const env = { DB: makeD1(db), TELEGRAM_API_BASE: "https://mock.invalid", TIMEZONE: "Asia/Tehran" };
  const cfg = defaultSettings(env);
  const tick = runner => runDueTasks(env, cfg, runner);
  return { env, cfg, db, task, insert, tick, calls };
}

for (const open of [openDatabase, openSqlJs]) {
  test(open.name + " migrates old jobs and consumes a reminder once across overlapping ticks", async t => {
    const { task, insert, tick, calls } = await fixture(t, open);
    const id = insert("reminder", { message: "one", plain: true });
    const recurring = insert("reminder", { message: "two", plain: true, when: { interval_min: 0.1 } });
    const start = now();
    await Promise.all(Array.from({ length: 10 }, () => tick()));
    assert.deepEqual(calls.map(c => c.params.text).sort(), ["one", "two"]);
    assert.equal(task(id).status, "done");
    assert.equal(task(id).attempts, 1);
    assert.equal(task(recurring).status, "pending");
    assert.equal(task(recurring).attempts, 0);
    assert.ok(task(recurring).run_at >= start + 60);
  });
}

test("active jobs stay leased during checkpoints, then resume only when due", async t => {
  const { db, env, task, insert, tick } = await fixture(t);
  const id = insert("job", { goal: "work", when: { daily: "14:00" } });
  const history = [{ role: "assistant", content: "progress" }];
  let started = 0;
  await tick(async (_, req) => {
    started++;
    assert.ok(await req.taskRun.saveProgress([{}, ...history]));
    await tick(() => { started++; });
    let alarm;
    await new JinxEngine({ storage: { getAlarm: async () => null, setAlarm: async value => alarm = value } }, env).ensureAlarm();
    assert.ok(alarm > Date.now() + 50000);
    return { ok: true, continued: true };
  });
  assert.equal(started, 1);
  assert.equal(task(id).status, "pending");
  assert.equal(task(id).claim_id, null);
  assert.ok(task(id).run_at > now());
  db.prepare("UPDATE tasks SET run_at=0 WHERE id=?").run(id);
  await tick(async (_, req) => {
    assert.deepEqual(req.jobHistory, history);
    return { ok: true, silent: true };
  });
  assert.equal(task(id).attempts, 0);
  assert.equal(task(id).result, "(silent)");
  assert.deepEqual(JSON.parse(task(id).payload).history, []);
});

test("a cancelled task cannot be revived by a late checkpoint, completion or failure", async t => {
  const { env, task, insert, tick } = await fixture(t);
  for (const fail of [true, false]) {
    const id = insert("job", { goal: "cancel", when: { daily: "12:00" } });
    await tick(async (_, req) => {
      assert.ok(await cancelTask(env, { ...owner, id }));
      assert.equal(await req.taskRun.isCurrent(), false);
      assert.equal(await req.taskRun.saveProgress([{}, {}]), false);
      if (fail) throw new Error("late error");
      return { ok: true, finalText: "late" };
    });
    assert.equal(task(id).status, "cancelled");
    assert.equal(task(id).claim_id, null);
  }
});

test("expired claims recover and fence out the previous worker, including on the last attempt", async t => {
  const { db, task, insert, tick } = await fixture(t);
  const id = insert("job", { goal: "recover" });
  await tick(async (_, old) => {
    db.prepare("UPDATE tasks SET lease_until=0 WHERE id=?").run(id);
    await tick(async (_, current) => {
      assert.equal(await old.taskRun.isCurrent(), false);
      assert.equal(await old.taskRun.saveProgress([{}, {}]), false);
      assert.ok(await current.taskRun.isCurrent());
      return { ok: true, finalText: "new" };
    });
    return { ok: true, finalText: "old" };
  });
  assert.equal(task(id).result, "new");
  assert.equal(task(id).attempts, 2);
  const stuck = insert("job", { goal: "stop" }, "running", 5);
  db.prepare("UPDATE tasks SET lease_until=0 WHERE id=?").run(stuck);
  await tick();
  assert.equal(task(stuck).status, "failed");
});

test("respects Telegram retry_after, bounds provider failures and avoids replaying failed delivery", async t => {
  const { task, insert, tick } = await fixture(t);
  const reminder = insert("reminder", { message: "slow" });
  let sends = 0;
  globalThis.fetch = async () => {
    sends++;
    return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 90 } });
  };
  const start = now();
  await tick();
  assert.equal(sends, 1);
  assert.ok(task(reminder).run_at >= start + 90);
  const job = insert("job", { goal: "failed" }, "pending", 4);
  await tick(async () => ({ ok: false, error: "provider failed" }));
  assert.equal(task(job).status, "failed");
  assert.equal(task(job).attempts, 5);
  const delivery = insert("job", { goal: "delivery" });
  await tick(async () => ({ ok: false, deliveryFailed: true }));
  assert.equal(task(delivery).status, "failed");
});

test("background token cap defers jobs without taking an attempt or stopping direct reminders", async t => {
  const { env, db, task, insert, tick, calls } = await fixture(t);
  env.JINX_BG_DAILY_TOKEN_CAP = "1000";
  db.prepare("INSERT INTO token_usage (user_id, ts, hour_bucket, source, total_tokens) VALUES (25,?,0,'job',1000)").run(now());
  const job = insert("job", { goal: "capped" });
  insert("reminder", { message: "free", plain: true });
  let runs = 0;
  await tick(() => { runs++; });
  assert.equal(runs, 0);
  assert.equal(task(job).attempts, 0);
  assert.ok(task(job).run_at > now() + 3500);
  assert.equal(calls[0].params.text, "free");
});

test("delayed channel posts check live authority again even inside a positive cache TTL", async t => {
  const { env, db, task, tick } = await fixture(t);
  JinxSec.applyMigrations(db);
  db.exec("INSERT INTO chat_auth (chat_id,owner_id,created_at) VALUES (-42,25,0)");
  let revoked = false;
  const methods = [];
  globalThis.fetch = async (url, opts) => {
    const method = url.split("/").pop();
    methods.push(method);
    const { user_id } = JSON.parse(opts.body);
    const result = method === "getMe" ? { id: 7001 } :
      { status: user_id === 25 && revoked ? "member" : "administrator", can_post_messages: true };
    return Response.json({ ok: true, result });
  };
  const tool = scheduleTools.find(t => t.meta.name === "set_reminder");
  const result = await tool.handler({ env, chat: { id: 25 }, user: { id: 25 } },
    { chat_id: -42, when: { delay_sec: 30 }, message: "authorized at creation" });
  assert.ok(result.task_id);
  revoked = true;
  db.prepare("UPDATE tasks SET run_at=0 WHERE id=?").run(result.task_id);
  await tick();
  assert.equal(methods.filter(m => m === "getChatMember").length, 4);
  assert.equal(methods.some(m => m.startsWith("send")), false);
  assert.equal(task(result.task_id).status, "pending");
});

test("webhook ticks can disable watcher polling and concurrent missions consume a single run", async t => {
  const { env } = await fixture(t);
  const watcher = await createWatcher(env, { ...owner, kind: "uptime", name: "test", targetUrl: "https://example.com" });
  assert.ok(watcher.ok);
  await env.DB.prepare("UPDATE watchers SET next_check_at=0").run();
  const invalid = await createMission(env, {
    ...owner, goal: "invalid", runImmediately: true, schedule: { daily: "24:09" }
  });
  assert.equal(invalid.ok, false);
  const mission = await createMission(env, { ...owner, goal: "read", runImmediately: true });
  assert.ok(mission.ok);
  let runs = 0;
  const opts = { maxWatchers: 0, maxEvents: 0, agentRunner: async () => { runs++; return { ok: true }; } };
  const stats = await Promise.all([autonomousTick(env, opts), autonomousTick(env, opts)]);
  assert.ok(stats.every(s => s.watchersChecked === 0));
  assert.equal(runs, 1);
});

test("bilingual commands preserve content, recognize weekly days and reject ambiguous times", async () => {
  const { parseReminder } = await import("../src/bot/tasks.js");
  const parse = text => parseReminder(text, epoch("2026-01-08T05:29:47"), "Asia/Tehran");
  assert.deepEqual(parse("۲۰ دقیقه دیگر کار  ۴\n۵"), { when: { delay_sec: 1200 }, message: "کار  ۴\n۵" });
  assert.deepEqual(parse("09:00 call").when, { unix: epoch("2026-01-08T05:30:00") });
  assert.deepEqual(parse("2H call").when, { delay_sec: 7200 });
  assert.deepEqual(parse("daily 08:15 breakfast").when, parse("هر روز ٠٨:١٥ صبحانه").when);
  assert.deepEqual(parse("weekly tue 15:10 work").when, parse("هر سه‌شنبه ۱۵:۱۰ کار").when);
  assert.equal(parse("هر پنج شنبه ۱۱:۳۰ ناهار").when.weekly.dow, 4);
  for (const bad of ["99:60 nope", "weekly abc 13:15 x", "0m nope", "4s nope", "1h", "daily 8:00", "bad"]) {
    assert.equal(parse(bad), null, bad);
  }
});

test("task buttons handle old menus, pagination, stale taps, owner checks and cancellation confirmation", async t => {
  const { handleCommand, handleUserCallback } = await import("../src/bot/commands.js");
  const { env, calls, db, task } = await fixture(t);
  const from = { id: 25, language_code: "fa" };
  const chat = { id: -200, type: "supergroup" };
  const msg = { from, chat, message_id: 1 };
  const command = text => handleCommand(env, { ...msg, message_id: msg.message_id++ }, text, false);
  const tap = (data, user = from, room = chat) => handleUserCallback(env, {
    id: "cb", data, message: { ...msg, chat: room }, from: user
  });
  const button = action => calls.at(-1).params.reply_markup.inline_keyboard.flat()
    .find(b => b.callback_data.startsWith("u:tasks:" + action)).callback_data;
  await command("/remind@testbot ۱۰ دقیقه <کار>  الف\n۲ & ۳");
  assert.match(calls.at(-1).params.text, /&lt;کار&gt;  الف\n۲ &amp; ۳/);
  const { id, run_at, payload } = db.prepare("SELECT * FROM tasks").get();
  assert.equal(JSON.parse(payload).message, "<کار>  الف\n۲ & ۳");
  for (let i = 1; i <= 5; i++) await command("/remind " + i + "h test");
  await tap("u:tasks");
  assert.match(calls.at(-1).params.text, /Asia\/Tehran/);
  assert.doesNotMatch(calls.at(-1).params.text, /<کار>/);
  await tap(button("page:1"));
  assert.match(calls.at(-1).params.text, new RegExp("#" + (id + 5) + "<"));
  await tap(button("page:0"));
  const delay = button("10:");
  const cancel = button("ask:");
  await tap(delay, { id: 77 });
  assert.equal(calls.at(-1).method, "answerCallbackQuery");
  await tap(delay, from, { id: -201, type: "group" });
  assert.equal(task(id).run_at, run_at);
  await tap(delay);
  await tap(delay);
  await tap(cancel);
  assert.equal(task(id).run_at, run_at + 600);
  assert.equal(task(id).status, "pending");
  await command("/tasks");
  await tap(button("ask:"));
  assert.equal(task(id).status, "pending");
  const confirm = button("cancel:");
  await tap(confirm, { id: 77 });
  assert.equal(task(id).status, "pending");
  await tap(confirm);
  assert.equal(task(id).status, "cancelled");
  assert.ok(calls.every(({ method }) => ["answerCallbackQuery", "sendMessage", "editMessageText"].includes(method)));
});

test("schedule switch and hourly limits apply to direct commands", async t => {
  const { env, cfg, db, calls } = await fixture(t);
  const { handleRemind } = await import("../src/bot/tasks.js");
  const msg = { chat: { id: 25, type: "private" }, from: { id: 25 } };
  const create = () => handleRemind(env, msg, "10m hello", cfg, false, false);
  cfg.tools.schedule = false;
  await create();
  assert.match(calls.at(-1).params.text, /disabled/);
  cfg.tools.schedule = true;
  db.exec(`INSERT INTO settings (key, value) VALUES ('config','{"quota":{"msgs_per_hour":1}}')`);
  await create();
  await create();
  assert.match(calls.at(-1).params.text, /limit/);
  assert.equal(db.prepare("SELECT count(*) n FROM tasks").get().n, 1);
});

test("tool-created jobs share the same chat and owner restrictions as direct controls", async t => {
  const { env, task, db } = await fixture(t);
  const ctx = { env, user: { id: owner.userId }, chat: { id: owner.chatId } };
  const tool = name => scheduleTools.find(t => t.meta.name === name).handler;
  const job = await tool("create_job")(ctx, { when: { daily: "14:00" }, goal: "write" });
  const id = job.task_id;
  assert.equal((await tool("list_tasks")(ctx, {})).tasks[0].deliver_to, owner.chatId);
  assert.equal((await tool("cancel_task")({ ...ctx, user: { id: 99 } }, { id })).cancelled, false);
  assert.equal((await tool("cancel_task")({ ...ctx, chat: { id: 50 }, admin: true }, { id })).cancelled, false);
  db.prepare("UPDATE tasks SET status='running' WHERE id=?").run(id);
  assert.equal(await postponeTask(env, { ...owner, id, expectedAt: task(id).run_at, minutes: 60 }), false);
  assert.equal((await tool("cancel_task")(ctx, { id })).cancelled, true);
});

test("replaying the same Telegram command is idempotent within a chat", async t => {
  const { env, cfg, db, calls } = await fixture(t);
  const { handleRemind } = await import("../src/bot/tasks.js");
  const create = chatId => handleRemind(env, {
    chat: { id: chatId }, from: { id: 25 }, message_id: 42
  }, "daily 08:00 test", cfg, false, false);
  await Promise.all([create(25), create(25), create(-100)]);
  assert.equal(db.prepare("SELECT count(*) n FROM tasks").get().n, 2);
  assert.equal(calls.length, 2);
});

test("simultaneous webhooks deduplicate atomically and distinguish data past the first 4 KiB", async t => {
  const { env, db } = await fixture(t);
  const { watcher } = await createWatcher(env, { ...owner, kind: "webhook", name: "ingest" });
  const ingest = n => ingestWebhook(env, watcher.id, {
    rawBody: JSON.stringify({ data: "x".repeat(4500), n }), headers: { "x-webhook-token": watcher.webhook_secret }
  });
  const batch = await Promise.all([ingest(1), ingest(1), ingest(1), ingest(2)]);
  assert.equal(batch.filter(r => r.queued).length, 2);
  assert.equal(batch.filter(r => r.deduped).length, 2);
  assert.equal(db.prepare("SELECT trigger_count FROM watchers").get().trigger_count, 2);
});

test("manual and scheduled digests stay scoped to both user and chat under concurrent ticks", async t => {
  const { env, calls } = await fixture(t);
  const enqueue = (chatId, body) => enqueueDigestItem(env, { ...owner, chatId, title: "Test", body, sourceLabel: "watch" });
  await saveAutonomyPrefs(env, 25, 25, { digest_time: "00:00" });
  await enqueue(25, "private note");
  await enqueue(-100, "group note");
  const flush = () => flushDigestForUser(env, 25, -100, { force: true });
  const manual = await Promise.all([flush(), flush()]);
  assert.equal(manual.reduce((n, r) => n + r.flushed, 0), 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.chat_id, -100);
  assert.match(calls[0].params.text, /group note/);
  assert.doesNotMatch(calls[0].params.text, /private note/);
  await enqueue(-100, "next group note");
  await Promise.all([flushDueDigests(env), flushDueDigests(env)]);
  assert.equal(calls.length, 3);
  assert.equal(calls.find(c => c.params.text.includes("private note")).params.chat_id, 25);
  await enqueue(-100, "tomorrow");
  assert.equal(await flushDueDigests(env), 0);
  assert.equal((await flush()).flushed, 1);
});

test("large digests resume at the first unsent page after a failed Telegram request", async t => {
  const { env, db } = await fixture(t);
  const body = "&".repeat(320);
  for (let i = 0; i < 9; i++) {
    await enqueueDigestItem(env, { ...owner, sourceLabel: "watch", title: "item-" + i, body });
  }
  const sent = [];
  let fail = true;
  globalThis.fetch = async (url, opts) => {
    const { text } = JSON.parse(opts.body);
    assert.ok(text.length <= 4096);
    if (fail && sent.length === 1) return Response.json({ ok: false, error_code: 503 });
    sent.push(text);
    return Response.json({ ok: true, result: true });
  };
  const flush = () => flushDigestForUser(env, 25, 25, { force: true });
  await assert.rejects(flush, /503/);
  const pending = db.prepare("SELECT COUNT(*) n FROM digest_queue WHERE flushed_at IS NULL").get().n;
  assert.ok(pending > 0 && pending < 9);
  fail = false;
  assert.equal((await flush()).flushed, pending);
  for (let i = 0; i < 9; i++) assert.equal(sent.filter(s => s.includes("item-" + i)).length, 1);
});

test("admin heartbeat credentials are only returned to the private admin chat", async t => {
  const { env, calls } = await fixture(t);
  const { handleCommand } = await import("../src/bot/commands.js");
  env.JINX_HEARTBEAT_TOKEN = "private-test-token";
  const from = { id: 25, language_code: "en" };
  await handleCommand(env, { from, chat: { id: -200, type: "supergroup" } }, "/heartbeat", true);
  assert.doesNotMatch(calls.at(-1).params.text, /private-test-token/);
  await handleCommand(env, { from, chat: { id: 25, type: "private" } }, "/cron", true);
  assert.match(calls.at(-1).params.text, /private-test-token/);
});

for (const open of [openDatabase, openSqlJs]) {
  test(open.name + " scopes watcher and mission controls to the chat and owner, including concurrent state changes", async t => {
    const { env, db } = await fixture(t, open);
    const group = { userId: 25, chatId: -100 };
    const stranger = { ...group, userId: 26 };
    const admin = { ...stranger, isAdmin: true };
    const { watcher } = await createWatcher(env, { ...group, kind: "url", targetUrl: "https://example.com" });
    assert.equal((await createWatcher(env, { ...group, kind: "webhook" })).ok, false);
    const { mission } = await createMission(env, { ...group, goal: "summarize" });
    for (const scope of [stranger, owner, { ...owner, isAdmin: true }]) {
      assert.equal((await listWatchers(env, scope)).length, 0);
      assert.equal((await listMissions(env, scope)).length, 0);
      assert.equal((await toggleWatcher(env, watcher.id, false, scope)).ok, false);
      assert.equal((await deleteWatcher(env, watcher.id, scope)).ok, false);
      assert.equal((await updateMissionStatus(env, mission.id, "completed", scope)).ok, false);
      assert.equal((await updateMissionState(env, mission.id, { bad: true }, scope)).ok, false);
    }
    assert.equal((await listWatchers(env, admin)).length, 1);
    assert.equal((await listMissions(env, group)).length, 1);
    const update = patch => updateMissionState(env, mission.id, patch, group);
    const changes = await Promise.all([update({ first: true }), update({ second: 2 })]);
    assert.ok(changes.every(r => r.ok));
    assert.equal((await update({ large: "x".repeat(16000) })).ok, false);
    assert.deepEqual(JSON.parse(db.prepare("SELECT state_json FROM missions").get().state_json), { first: true, second: 2 });
    assert.equal((await deleteWatcher(env, watcher.id, admin)).ok, true);
    assert.equal((await updateMissionStatus(env, mission.id, "completed", group)).ok, true);
  });

  test(open.name + " separates interactive and background spending and merges simultaneous admin settings", async t => {
    const { env, db, cfg, tick, insert, task } = await fixture(t, open);
    await Promise.all([saveConfig(env, { tools: { web_search: false } }), saveConfig(env, { agent: { stream: false } })]);
    const settings = await getConfig(env);
    assert.equal(settings.tools.web_search, false);
    assert.equal(settings.agent.stream, false);
    cfg.quota.tokens_per_day = 100;
    const usage = db.prepare("INSERT INTO token_usage(user_id,ts,hour_bucket,source,total_tokens) VALUES (25,?,0,?,?)");
    usage.run(now(), "mission", 200);
    usage.run(now() - 86401, "private", 500);
    assert.equal((await checkDailyTokenBudget(env, 25, 100, false)).used, 0);
    usage.run(now(), "private", 150);
    assert.equal((await checkDailyTokenBudget(env, 25, 100, false)).ok, false);
    assert.equal((await checkBackgroundTokenBudget(env, 25)).used, 200);
    const id = insert("job", { goal: "run" });
    await tick(async () => ({ ok: true, finalText: "completed" }));
    assert.equal(task(id).status, "done");
  });
}

test("a paused watcher stays paused even when an in-flight check fails", async t => {
  const { env, db } = await fixture(t);
  const { watcher } = await createWatcher(env, { ...owner, kind: "url", targetUrl: "https://example.com" });
  let checked = false;
  await autonomousTick(env, { fetcher: async () => {
    checked = true;
    await toggleWatcher(env, watcher.id, false, owner);
    throw new Error("late failure");
  } });
  assert.equal(checked, true);
  assert.equal(db.prepare("SELECT enabled FROM watchers").get().enabled, 0);
});

test("a failed agent run is never marked silent and revoked users do not trigger the model", async t => {
  const { env, db } = await fixture(t);
  const enqueue = dedupHash => enqueueAutonomousEvent(env, {
    ...owner, sourceType: "webhook", sourceId: "w_1", dedupHash, title: "change", urgency: "urgent"
  });
  let runs = 0;
  const tick = () => autonomousTick(env, { agentRunner: async () => {
    runs++;
    return { ok: false, deliveryFailed: true };
  } });
  await enqueue("change1");
  await tick();
  assert.equal(db.prepare("SELECT status FROM autonomous_events").get().status, "failed");
  await enqueue("change2");
  await createMission(env, { ...owner, goal: "update", runImmediately: true });
  await saveConfig(env, { access_mode: "admin_only" });
  await tick();
  assert.equal(runs, 1);
  assert.equal(db.prepare("SELECT runs_today FROM missions").get().runs_today, 0);
});

test("queued digests beyond the first twenty disabled recipients still get delivered", async t => {
  const { env, calls } = await fixture(t);
  for (let id = 1; id <= 21; id++) {
    await saveAutonomyPrefs(env, id, id, { digest_enabled: id === 21, digest_time: "00:00" });
    await enqueueDigestItem(env, { userId: id, chatId: id, title: "Test", body: "change" });
  }
  assert.equal(await flushDueDigests(env), 0);
  assert.equal(await flushDueDigests(env), 1);
  assert.equal(calls[0].params.chat_id, 21);
});

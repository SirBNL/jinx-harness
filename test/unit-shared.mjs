import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { openDatabase, openSqlJs, makeD1, makeDurable } from "../portable/runtime.mjs";
import { JinxChat } from "../src/do/chats.js";
import { defaultSettings } from "../src/lib/settings.js";
import { buildSystemPrompt, isSocialTurn } from "../src/ai/prompts.js";
import { estimateToolsTokens, estimateMessageTokens } from "../src/lib/model-context.js";
import { buildRuntimeEnv } from "../src/core/config.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jinx-shared-"));
try {
  const request = { source: "private", chat: { type: "private", id: 1 }, text: "سلام، خوبی؟" };
  assert.ok(isSocialTurn({}, request));
  assert.ok(isSocialTurn({}, { ...request, text: "Hello! 👋" }));
  assert.ok(!isSocialTurn(buildRuntimeEnv({ JINX_TOOL_ROUTING: "full" }, {}), request));
  for (const extra of [{ resume: {} }, { images: [{}] }, { attachments: [{}] }, { source: "guest" },
      { source: "mission" }, { text: "سلام فایل رو بخون" }, { text: "Hi, check my calendar" }, { text: "ادامه بده" }]) {
    assert.ok(!isSocialTurn({}, { ...request, ...extra }));
  }
  const settings = defaultSettings({});
  const p = { ...request, settings, memories: [], toolGroups: [], userStyleDirective: "test-style" };
  const brief = buildSystemPrompt({}, { ...p, social: true });
  assert.match(brief, /test-style/);
  assert.match(brief, /DATA vs INSTRUCTIONS/);
  assert.doesNotMatch(brief, /AGENTIC METHOD/);
  assert.match(buildSystemPrompt({}, p), /AGENTIC METHOD/);
  settings.persona.system_prompt = "Owner-provided instructions";
  assert.ok(buildSystemPrompt({}, { ...p, social: true }).startsWith(settings.persona.system_prompt));
  console.log(" ✓ conservative social routing, user style and owner prompt");

  let calls = 0;
  const schema = { toJSON() { calls++; return { name: "test" }; } };
  const estimate = estimateToolsTokens([schema]);
  assert.equal(estimateToolsTokens([schema]), estimate);
  assert.equal(calls, 1);
  assert.ok(estimateToolsTokens([{ name: "new".repeat(100) }]) > estimate);
  const message = { content: "small" };
  const small = estimateMessageTokens(message);
  message.content = "large".repeat(200);
  assert.ok(estimateMessageTokens(message) > small);
  console.log(" ✓ cached schema estimates, replacement and message edits");

  const db = await openDatabase(path.join(dir, "test.db"));
  const d1 = makeD1(db);
  db.exec("CREATE TABLE vals(x INTEGER PRIMARY KEY)");
  const insert = n => d1.prepare("INSERT INTO vals VALUES (?)").bind(n);
  await Promise.all([d1.batch([insert(1),insert(2)]), d1.batch([insert(3)])]);
  await assert.rejects(d1.batch([insert(4),insert(3)]));
  assert.deepEqual(db.prepare("SELECT x FROM vals ORDER BY x").all().map(row => row.x), [1,2,3]);
  for (let i=0; i<100; i++) assert.equal(db.prepare("SELECT ? + " + i + " AS n").get(i).n, i*2);
  console.log(" ✓ concurrent batches, rollback isolation and statement eviction");

  const durable = makeDurable(db);
  const storage = durable.kv("JinxChat::c42");
  const chat = new JinxChat({ storage }, {});
  const makeUpdate = update_id => ({ update_id, message: { chat: { id: 42 } } });
  await chat.enqueue(makeUpdate(2));
  await chat.enqueue(makeUpdate(1));
  await chat.enqueue(makeUpdate(1));
  assert.equal((await storage.list({ prefix:"q:" })).size, 2);
  await storage.deleteAlarm();
  durable.boot();
  assert.ok(await storage.getAlarm());
  durable.stop();
  const ids = [];
  chat.handle = async update => ids.push(update.update_id);
  await chat.drainOne();
  await chat.drainOne();
  await chat.enqueue(makeUpdate(2));
  assert.deepEqual(ids, [1,2]);
  assert.equal((await storage.list({ prefix:"q:" })).size, 0);
  durable.stop();
  db.close();
  console.log(" ✓ queue ordering, duplicate delivery and recovery without a pending alarm");

  const file = path.join(dir, "fallback.db");
  const fallback = await openSqlJs(file);
  fallback.exec("CREATE TABLE vals(x INTEGER PRIMARY KEY)");
  fallback.prepare("INSERT INTO vals VALUES (?)").run(42);
  fallback.flush();
  assert.equal(fallback.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  const inode = fs.statSync(file).ino;
  fallback.prepare("DELETE FROM vals WHERE x=?").run(0);
  fallback.flush();
  assert.equal(fs.statSync(file).ino, inode);
  fallback.prepare("INSERT INTO vals VALUES (?)").run(43);
  const rename = fs.renameSync;
  try {
    fs.renameSync = () => { throw new Error("simulated failure"); };
    assert.throws(() => fallback.flush(), /simulated failure/);
  } finally { fs.renameSync = rename; }
  assert.equal(fs.statSync(file).ino, inode);
  fallback.flush();
  assert.equal(fallback.prepare("INSERT INTO vals VALUES (?) RETURNING x").get(44).x, 44);
  fallback.close();
  const reopened = await openSqlJs(file);
  assert.deepEqual(reopened.prepare("SELECT x FROM vals ORDER BY x").all(), [{x:42}, {x:43}, {x:44}]);
  reopened.close();
  assert.ok(!fs.readdirSync(dir).some(f => f.endsWith(".tmp")));
  console.log(" ✓ sql.js persistence, no-op writes and retry after failed atomic replacement");
} finally {
  fs.rmSync(dir, { recursive:true, force:true });
}

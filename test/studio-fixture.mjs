import { currentThread } from "../src/lib/studio.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyMigrations, makeD1 } from "../portable/runtime.mjs";
import { handleUpdate } from "../src/bot/dispatcher.js";
import { makeZip } from "../src/lib/zip.js";
import { saveConfig } from "../src/lib/settings.js";
import { setQuickJsModuleForTests } from "../src/tools/quickjs.js";
import { JinxSec } from "../src/security/jinx-sec.js";

setQuickJsModuleForTests(new WebAssembly.Module(fs.readFileSync("src/tools/quickjs.wasm")));
const migrations = fs
  .readdirSync("migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => [f, fs.readFileSync(path.join("migrations", f), "utf8")]);
const zip = (entries) =>
  makeZip(entries.map(([path, content]) => ({ path, data: new TextEncoder().encode(content) })));
const actor = { id: 4411, first_name: "Test", language_code: "en" };
const room = { id: actor.id, type: "private" };
const tool = (name, args) => ({
  role: "assistant",
  content: null,
  tool_calls: [
    {
      type: "function",
      id: "t-" + name,
      function: { name, arguments: JSON.stringify(args) }
    }
  ]
});
const prose = (content) => ({ role: "assistant", content });
async function fixture(t, open) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jinx-studio-"));
  const dbPath = path.join(root, "data.db");
  let db = await open(dbPath);
  const oldFetch = global.fetch;
  t.after(() => {
    global.fetch = oldFetch;
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  applyMigrations(db, migrations);
  JinxSec.applyMigrations(db);
  JinxSec.applyMigrationsV3(db);
  const env = {
    DB: makeD1(db),
    ADMIN_ID: String(actor.id),
    JINX_MODEL: "gpt-5-mini",
    BOT_TOKEN: "441:test",
    TELEGRAM_API_BASE: "https://telegram.invalid",
    JINX_BASE_URL: "https://provider.invalid/v1",
    JINX_API_KEY: "test"
  };
  await saveConfig(env, { agent: { stream: false }, notify_admin: { new_user: false, errors: false } });
  const calls = [],
    requests = [],
    script = [],
    uploads = [];
  let n = 1;
  global.fetch = async (url, opts = {}) => {
    if (url.includes("/file/bot"))
      return new Response(
        zip([
          ["lib/a.js", "exports.a = 42;"],
          [".env", "private"]
        ])
      );
    if (url.endsWith("/sendDocument")) {
      uploads.push(opts.body.get("document"));
      return Response.json({ ok: true, result: { message_id: n++ } });
    }
    const body = JSON.parse(opts.body || "{}");
    if (url.endsWith("/chat/completions")) {
      requests.push(body);
      const next = script.shift();
      const message = typeof next === "function" ? await next() : next || prose("Complete");
      return Response.json({
        usage: { prompt_tokens: 100, completion_tokens: 13, total_tokens: 113 },
        choices: [{ message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }]
      });
    }
    if (url.endsWith("/models")) return Response.json({ data: [] });
    if (url.endsWith("/getFile")) return Response.json({ ok: true, result: { file_path: "test.zip" } });
    if (url.endsWith("/getMe")) return Response.json({ ok: true, result: { id: 123, username: "JinxTest" } });
    if (/\/(editMessageText|sendMessage|sendRichMessage)$/.test(url)) calls.push(body);
    return Response.json({ ok: true, result: { message_id: n++ } });
  };
  const active = () => currentThread(env, actor.id);
  const say = (text, more = {}) =>
    handleUpdate(env, { message: { message_id: n++, from: actor, chat: room, text, ...more } });
  const tap = (data, from = actor) =>
    handleUpdate(env, {
      callback_query: { message: { ...calls.at(-1), message_id: n++, chat: room }, id: "id" + n++, from, data }
    });
  const button = (suffix) => {
    const keyboard = calls.at(-1)?.reply_markup?.inline_keyboard?.flat() || [];
    for (const b of keyboard) assert.ok(Buffer.byteLength(b.callback_data) <= 64);
    const result = keyboard.find((b) => b.callback_data.endsWith(":" + suffix));
    assert.ok(result, "Missing button " + suffix + " in " + JSON.stringify(calls.at(-1)).slice(0, 1300));
    return result.callback_data;
  };
  const restart = async () => {
    db.close();
    db = await open(dbPath);
    env.DB = makeD1(db);
  };
  return { env, active, say, tap, button, requests, calls, script, uploads, restart };
}

export { actor, room, fixture, tool, prose, zip };

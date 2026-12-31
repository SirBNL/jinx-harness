import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyMigrations, makeD1, openDatabase, openSqlJs } from "../portable/runtime.mjs";
import { handleUpdate } from "../src/bot/dispatcher.js";
import { currentThread, createSpace, threadFor, selectThread, limits } from "../src/lib/studio.js";
import { readSources } from "../src/lib/project-import.js";
import { makeZip } from "../src/lib/zip.js";
import { saveConfig } from "../src/lib/settings.js";
import { setQuickJsModuleForTests } from "../src/tools/quickjs.js";
import { executeTool } from "../src/tools/index.js";
import { projectContext } from "../src/bot/studio-code.js";
import { chat } from "../src/ai/client.js";
import { studioAllows } from "../src/ai/studio.js";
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
      const message = script.shift() || prose("Complete");
      return Response.json({ choices: [{ message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }] });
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

for (const open of [openDatabase, openSqlJs]) {
  test(open.name + " · mode, effort, context switching and persistence", async (t) => {
    const { env, active, say, tap, button, requests, calls, restart, uploads } = await fixture(t, open);
    await env.DB.prepare(
      "INSERT INTO messages(chat_id,role,content,ts) VALUES(4411,'user','old dialogue',1)"
    ).run();
    await say("/work");
    const home = await active();
    assert.equal(home.scope, actor.id);
    await tap(button("effort"));
    await tap(button("effort:low"));
    assert.equal((await active()).effort, "low");
    await say("Summarize the report");
    const work = requests[0];
    assert.equal(work.reasoning_effort, "low");
    assert.ok(work.tools.some((t) => t.function.name === "kb_search"));
    assert.ok(!work.tools.some((t) => t.function.name === "write_files"));
    assert.match(JSON.stringify(work.messages), /old dialogue/);
    await say("/coder tools");
    const project = await active();
    assert.equal(project.kind, "coder");
    assert.notEqual(project.scope, home.scope);
    await tap(button("plan"));
    await say("Review the CLI");
    const review = requests.at(-1);
    assert.match(review.messages[0].content, /PLAN \/ REVIEW/);
    assert.doesNotMatch(JSON.stringify(review.messages), /old dialogue|Summarize the report/);
    assert.ok(
      !review.tools.some((t) =>
        ["write_files", "move_file", "run_tests", "delegate", "set_reminder"].includes(t.function.name)
      )
    );
    const ctx = projectContext(env, await active(), actor, true);
    assert.equal((await executeTool(ctx, "delete_files", "{}")).ok, false);
    await tap(button("build"));
    await tap(button("new"));
    const next = await active();
    assert.equal(next.project_id, project.project_id);
    assert.notEqual(next.scope, project.scope);
    await say("/effort max");
    await say("Inspect project");
    assert.doesNotMatch(JSON.stringify(requests.at(-1).messages), /Review the CLI/);
    await say("/chats");
    await tap(button("open:" + project.id));
    assert.equal((await active()).id, project.id);
    assert.equal((await active()).effort, "high");
    await say("/work");
    assert.equal((await active()).effort, "low");
    await say("/new another");
    await say("Draft an email");
    await say("/chats");
    await tap(button("transcript"));
    assert.match(calls.at(-1).text, /Draft an email/);
    assert.doesNotMatch(calls.at(-1).text, /old dialogue/);
    await tap(button("download"));
    const exportText = await uploads.at(-1).text();
    assert.match(exportText, /Draft an email/);
    assert.doesNotMatch(exportText, /old dialogue|Review the CLI/);
    await say("/clear");
    await tap(button("wipe"));
    await say("/chats");
    await tap(button("open:" + home.id));
    await say("/coder");
    await restart();
    assert.equal((await active()).id, project.id);
    assert.ok(await env.DB.prepare("SELECT id FROM messages WHERE content='old dialogue'").first());
    await say("/spaces");
    assert.match(calls.at(-1).text, /My spaces/);
    assert.equal(await threadFor(env, 99999, project.id), null);
    await currentThread(env, 99999);
    assert.equal(await selectThread(env, 99999, project.id), null);
  });

  test(open.name + " · model writes, QuickJS fails, repair is rechecked, diff, ZIP and rollback", async (t) => {
    const { env, active, say, tap, button, calls, script, requests, uploads } = await fixture(t, open);
    await say("/coder add");
    script.push(
      tool("write_files", {
        files: [
          { path: "sum.js", content: "module.exports = (a,b) => a-b;" },
          {
            path: "sum.test.js",
            content: "const sum = require('./sum'); test('sum', t => t.equal(sum(19,23),42));"
          }
        ]
      }),
      prose("Ready."),
      tool("edit_files", { edits: [{ path: "sum.js", old_string: "a-b", new_string: "a+b" }] }),
      prose("Fixed arithmetic.")
    );
    await say("Build a CommonJS adder with unit tests");
    assert.equal(requests.length, 4, JSON.stringify(calls.at(-1)).slice(0, 600));
    assert.match(requests[2].messages.at(-1).content, /Verification.*failed/);
    assert.ok(requests[0].tools.some((t) => t.function.name === "write_files"));
    assert.ok(
      !requests[0].tools.some((t) =>
        ["project_create", "kb_search", "set_reminder", "project_rollback"].includes(t.function.name)
      )
    );
    assert.match(JSON.stringify(calls.at(-1)), /1 passed, 0 failed/);
    const t1 = await active();
    const one = await env.DB.prepare("SELECT count(*) n FROM ws_snapshots WHERE project_id=?")
      .bind(t1.project_id)
      .first();
    assert.equal(one.n, 1);
    const diff = button("diff:1");
    await tap(diff);
    assert.match(calls.at(-1).text, /sum.js/);
    await say("/zip");
    const content = readSources({ name: "add.zip", data: await uploads.at(-1).arrayBuffer() });
    assert.match(content.files.get("sum.js"), /a\+b/);
    await say("/test");
    assert.match(calls.at(-1).text, /1 passed, 0 failed/);
    await say("/coder separate");
    const t2 = await active();
    const ctx = projectContext(env, t2, actor, true);
    ctx.state.projectId = t1.project_id;
    const list = await executeTool(ctx, "list_files", "{}");
    assert.doesNotMatch(JSON.stringify(list), /sum.js/);
    await tap(diff);
    assert.match(calls.at(-1).text, /active chat has changed/);
    await say("/coder add");
    await tap(diff);
    await tap(button("restore:1"));
    const confirm = calls.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
    assert.match(confirm, /confirm:1:/);
    await tap(confirm);
    const files = async () =>
      (await env.DB.prepare("SELECT COUNT(*) n FROM ws_files WHERE project_id=?").bind(t1.project_id).first()).n;
    assert.equal(await files(), 0);
    await tap(confirm);
    assert.equal(await files(), 0);
    await say("/diff");
    await tap(button("restore:2"));
    await tap(calls.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
    assert.equal(await files(), 2);
  });

  test(open.name + " · a plan can only be applied once and to unchanged files", async (t) => {
    const { env, active, say, tap, calls, script, requests } = await fixture(t, open);
    await say("/project calculator");
    const space = await active();
    assert.equal(space.kind, "coder");
    await say("/plan");
    const apply = () =>
      calls
        .at(-1)
        .reply_markup.inline_keyboard.flat()
        .find((k) => k.callback_data.includes(":apply:")).callback_data;
    script.push(prose("Inspect and implement multiply()"));
    await say("Plan the multiplication command");
    const old = apply();
    await env.DB.prepare(
      "INSERT INTO ws_files(project_id,path,content,size,updated_at) VALUES(?, 'lib.js', '1', 1, 1)"
    )
      .bind(space.project_id)
      .run();
    await tap(old);
    assert.equal(requests.length, 1);
    assert.match(calls.at(-1).text, /fresh plan/);
    assert.equal((await active()).plan_only, 1);
    script.push(prose("Update lib.js with multiplication."));
    await say("Refresh this plan after the change");
    const valid = apply();
    await tap(old);
    assert.equal(requests.length, 2);
    script.push(
      tool("write_files", { files: [{ path: "lib.js", content: "module.exports = (a,b) => a*b;" }] }),
      prose("Implemented")
    );
    await tap(valid);
    assert.equal((await active()).plan_only, 0);
    assert.equal(requests.length, 4);
    assert.match(JSON.stringify(requests[2].messages), /Update lib.js with multiplication/);
    assert.ok(requests[2].tools.some((t) => t.function.name === "write_files"));
    assert.match(
      (await env.DB.prepare("SELECT content FROM ws_files WHERE project_id=?").bind(space.project_id).first())
        .content,
      /a\*b/
    );
    await tap(valid);
    assert.equal(requests.length, 4);
  });

  test(
    open.name + " · failed checks precede model export and execution honors administrator settings",
    async (t) => {
      const { env, say, script, requests, uploads } = await fixture(t, open);
      await say("/coder calculator");
      script.push(
        tool("write_files", { files: [{ path: "a.json", content: "{" }] }),
        tool("export_project", {}),
        tool("edit_files", { edits: [{ path: "a.json", old_string: "{", new_string: "{}" }] }),
        tool("export_project", {}),
        prose("Delivered.")
      );
      await say("Create a JSON example and send a ZIP");
      assert.match(requests[2].messages.at(-1).content, /Verification.*failed/);
      assert.equal(uploads.length, 1);
      assert.equal(readSources({ name: "a.zip", data: await uploads[0].arrayBuffer() }).files.get("a.json"), "{}");
      await saveConfig(env, { tools: { run_js: false } });
      await say("Check syntax");
      const names = requests.at(-1).tools.map((s) => s.function.name);
      assert.ok(names.includes("check_syntax") && !names.includes("run_tests") && !names.includes("run_project"));
    }
  );

  test(open.name + " · private import, no overwrite, no crossing owners or disabled tools", async (t) => {
    const { env, say, tap, button, calls, requests, active } = await fixture(t, open);
    await say("/coder");
    const t1 = await active();
    const upload = () => say("", { document: { file_name: "test.zip", file_id: "abc", file_size: 240 } });
    const action = button("import");
    const n = calls.length;
    await tap(action, { id: 45, first_name: "Someone else" });
    assert.equal(calls.length, n);
    await tap(action);
    await upload();
    assert.match(calls.at(-1).text, /Imported files · 1/);
    assert.equal(requests.length, 0);
    await tap(action);
    await upload();
    assert.match(calls.at(-1).text, /already exists/);
    await tap(button("files"));
    await tap(calls.at(-1).reply_markup.inline_keyboard[0][0].callback_data);
    assert.match(calls.at(-1).text, /exports.a/);
    const oldRun = calls
      .at(-1)
      .reply_markup.inline_keyboard.flat()
      .find((k) => k.callback_data.includes(":run:")).callback_data;
    await env.DB.prepare("UPDATE ws_files SET content='throw 1;' WHERE project_id=?").bind(t1.project_id).run();
    await tap(oldRun);
    assert.match(calls.at(-1).text, /Version unavailable/);
    await say("/spaces");
    await tap(button("renameSpace"));
    await say("<site & app>");
    assert.match(calls.at(-1).text, /&lt;site &amp; app&gt;/);
    await saveConfig(env, { tools: { workspace: false } });
    await tap(action);
    assert.notEqual((await active()).pending, "import");
    assert.equal((await active()).project_id, t1.project_id);
    await say("/work");
    await say("/coder");
    assert.equal((await active()).kind, "work");
  });
}

test("Persian controls, scoped questions and denied group use", async (t) => {
  const { env, calls, requests, active, say, tap } = await fixture(t, openDatabase);
  const fa = { ...actor, language_code: "fa" };
  await say("/coder ابزار", { from: fa });
  assert.match(calls.at(-1).text, /ساخت و ویرایش/);
  const chat = await active();
  const ctx = projectContext(env, chat, fa, true);
  await executeTool(ctx, "ask_user", JSON.stringify({ question: "انتخاب", options: ["الف", "ب"] }));
  const answer = calls.at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  assert.ok(answer.startsWith("sq:" + chat.id + ":"));
  await say("✦ Work", { from: fa });
  await tap(answer, fa);
  assert.equal(requests.length, 0);
  assert.equal((await active()).kind, "work");
  await say("/coder", { from: fa, chat: { type: "group", id: -100011 } });
  assert.equal((await active()).kind, "work");
});

test("effort respects owner limits, streams fall back on rejected parameters, and child calls cannot escape mode", async (t) => {
  const { env } = await fixture(t, openDatabase);
  const coder = await createSpace(env, actor.id, "coder", "x");
  assert.equal(limits(coder, { agent: { max_iterations: 10, context_messages: 12 } }).steps, 10);
  assert.equal(studioAllows(coder, "write_files", true), false);
  assert.equal(studioAllows(coder, "read_files", true), true);
  const work = await createSpace(env, actor.id, "work", "y");
  assert.equal(studioAllows(work, "run_js", true), false);
  const calls = [];
  global.fetch = async (_, opts) => {
    calls.push(JSON.parse(opts.body));
    return calls.length === 1
      ? Response.json({ error: "unsupported reasoning_effort" }, { status: 400 })
      : Response.json({ choices: [{ message: prose("OK") }] });
  };
  const res = await chat(env, { messages: [{ role: "user", content: "hello" }], effort: "medium", stream: true });
  assert.equal(calls[0].reasoning_effort, "medium");
  assert.ok(!("reasoning_effort" in calls[1]));
  assert.equal(res.message.content, "OK");
});

test("bounded ZIP input validates duplicate paths, size, directories, CRC and text", () => {
  const read = (data) => readSources({ name: "file.zip", data });
  const filename = "src/صفحه/[id]/@item.js";
  assert.equal(read(zip([[filename, "true"]])).files.get(filename), "true");
  assert.throws(
    () =>
      read(
        zip([
          ["a.js", "1"],
          ["a.js", "2"]
        ])
      ),
    /duplicate/
  );
  assert.throws(() => read(zip([["a.js", "a".repeat(220001)]])), /limits/);
  const bytes = zip([["a.js", "source"]]);
  bytes[34] ^= 8;
  assert.throws(() => read(bytes), /checksum/);
  assert.throws(() => read(Buffer.from("zip")), /Invalid/);
  assert.throws(() => readSources({ name: "../x", data: [1] }), /path/);
});

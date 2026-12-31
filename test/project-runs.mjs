import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture, actor, tool, prose } from "./studio-fixture.mjs";
import { openDatabase, openSqlJs } from "../portable/runtime.mjs";
import { projectTick } from "../src/bot/project-worker.js";
import { runFor, controlRun, permission } from "../src/lib/project-runs.js";
import { tokensUsedToday } from "../src/lib/tokens.js";
import { saveConfig } from "../src/lib/settings.js";

const assign = tool("assign_tasks", {
  roadmap: "Build and test a library.",
  tasks: [
    { role: "builder", goal: "Implement add()", acceptance: "Accept two inputs" },
    { role: "tester", goal: "Cover positive sums", acceptance: "19+23=42" }
  ]
});
const write = (path, new_string, old_string = "") => tool("patch_file", { path, old_string, new_string });
const submit = tool("submit_task", { report: "Check the implementation and boundary cases." });
const review = tool("review_task", {
  approved: true,
  report: "Inspected the diff and confirmed the requested behavior."
});
const inspect = tool("project_diff", {});
const finish = tool("finish_project", { report: "Addition implemented and verified." });

async function ready(t, open = openDatabase, seed) {
  const f = await fixture(t, open);
  const { env, active, say, button, tap } = f;
  await say("/coder library");
  const thread = await active();
  if (seed) await seed(env, thread);
  const run = () => runFor(env, thread);
  await say("/run Build an arithmetic library with tests");
  assert.equal((await run())?.status, "draft", JSON.stringify(f.calls.at(-1)).slice(0, 200));
  const stale = button("go100000");
  await tap(button("cap80000000"));
  assert.equal((await run()).budget, 80000000);
  await tap(stale);
  assert.equal((await run()).status, "draft");
  assert.equal(await projectTick(env), false);
  await tap(button("go80000000"));
  assert.equal((await run()).status, "ready");
  const tick = async () => {
    await env.DB.prepare("UPDATE project_runs SET due=0 WHERE id=1").run();
    const before = f.requests.length;
    const ran = await projectTick(env);
    assert.ok(f.requests.length - before <= 1);
    return ran;
  };
  return { ...f, thread, run, tick };
}

for (const open of [openDatabase, openSqlJs]) {
  test(
    open.name + " · orchestrator survives restart and chat changes, test repair and independent review",
    async (t) => {
      const f = await ready(t, open);
      const { script, env, thread, requests, tick, run, say, button, tap, restart, calls } = f;
      script.push(
        assign,
        write("sum.js", "module.exports=(a,b)=>a-b;"),
        submit,
        inspect,
        tool("review_task", { approved: false, report: "Incorrect subtraction. Fix a-b." }),
        write("sum.js", "a+b", "a-b"),
        submit,
        inspect,
        review,
        write("sum.test.js", "const sum=require('./sum');test('sum', t=>t.equal(sum(19,23),41));"),
        submit,
        write("sum.test.js", "42", "41"),
        submit,
        inspect,
        review,
        finish
      );
      await tick();
      await tick();
      const saved = JSON.parse((await run()).state);
      assert.equal(saved.snapshot, 1, JSON.stringify(await run()).slice(0, 550));
      await say("/new another");
      await say("/run");
      assert.match(calls.at(-1).text, /another chat/);
      await say("/work");
      await restart();
      for (let i = 0; i < 24 && (await run()).status === "ready"; i++) await tick();
      const result = await run();
      const state = JSON.parse(result.state);
      assert.equal(result.status, "done", JSON.stringify(result).slice(0, 1400));
      assert.equal(result.calls, 16);
      assert.equal(result.spent, 16 * 113);
      assert.equal(result.estimated, 0);
      assert.equal(await tokensUsedToday(env, actor.id, true), 16 * 113);
      assert.equal(await tokensUsedToday(env, actor.id, false), 0);
      assert.equal(state.writes, 4);
      assert.equal(state.accepted, 2);
      assert.match(state.checks, /1 passed, 0 failed/);
      assert.match(JSON.stringify(requests[11].messages), /1 failed/);
      assert.equal((await f.active()).kind, "work");
      const roles = requests.map((req) => req.tools.map((s) => s.function.name));
      assert.ok(roles[0].includes("assign_tasks") && !roles[0].includes("patch_file"));
      assert.ok(roles[3].includes("review_task") && !roles[3].includes("patch_file"));
      assert.ok(
        roles.every((names) => !names.some((n) => ["send_message", "write_files", "http_request"].includes(n)))
      );
      assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_snapshots").first()).n, 2);
      await say("/coder");
      await say("/chats");
      await tap(button("open:" + thread.id));
      await say("/run");
      await tap(button("log0"));
      assert.match(calls.at(-1).text, /Cover positive sums/);
      await tap(button("log1"));
      assert.match(calls.at(-1).text, /Implement add/);
      assert.equal(await tick(), false);
    }
  );

  test(
    open.name + " · pause fences a late model response, resume with steering, cancel survives a reboot",
    async (t) => {
      const { env, script, run, tick, restart, say, tap, button, requests } = await ready(t, open);
      script.push(assign);
      await tick();
      let release, signal;
      const waiting = new Promise((resolve) => {
        signal = resolve;
      });
      script.push(async () => {
        signal();
        return new Promise((resolve) => {
          release = resolve;
        });
      });
      const p = tick();
      await waiting;
      assert.equal(await projectTick(env), false);
      assert.ok((await run()).spent > 113);
      await say("/run");
      await tap(button("pause"));
      release(write("late.js", "1"));
      await p;
      assert.equal((await run()).status, "paused");
      assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_files").first()).n, 0);
      await tap(button("steer"));
      await say("Also support decimal amounts.");
      await tap(button("resume"));
      script.push(write("sum.js", "module.exports=(a,b)=>a+b;"));
      await tick();
      assert.match(JSON.stringify(requests.at(-1)), /decimal amounts/);
      await say("/run");
      await tap(button("cancel"));
      await tap(button("stop"));
      await restart();
      assert.equal((await run()).status, "cancelled");
      assert.equal(await tick(), false);
    }
  );

  test(open.name + " · no stale writes after an external project change or an expired lease", async (t) => {
    const { script, env, thread, run, tick } = await ready(t, open);
    script.push(assign, async () => {
      await env.DB.prepare(
        "INSERT INTO ws_files(project_id,path,content,size,updated_at) VALUES(?,'my.js','1',1,1)"
      )
        .bind(thread.project_id)
        .run();
      return write("stale.js", "2");
    });
    await tick();
    await tick();
    assert.equal((await run()).note, "changed");
    assert.equal((await run()).status, "paused");
    await controlRun(env, thread, await run(), "resume");
    assert.equal(JSON.parse((await run()).state).role, "manager");
    script.push(assign, async () => {
      await env.DB.prepare("UPDATE project_runs SET lease_until=0").run();
      return write("stale.js", "3");
    });
    await tick();
    await tick();
    assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_files").first()).n, 1);
    assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_snapshots").first()).n, 0);
    script.push(write("recovered.js", "4"));
    await tick();
    assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_files").first()).n, 2);
  });
}

test("Project ceiling, daily deferral and revoked access stop calls before the model", async (t) => {
  const { env, thread, requests, tick, run } = await ready(t);
  env.JINX_BG_DAILY_TOKEN_CAP = "20000";
  await env.DB.prepare(
    "INSERT INTO token_usage(user_id,source,ts,hour_bucket,total_tokens) VALUES(?,'mission',?,0,19999)"
  )
    .bind(actor.id, Math.floor(Date.now() / 1000))
    .run();
  await tick();
  assert.equal((await run()).note, "daily");
  await env.DB.prepare("UPDATE token_usage SET ts=0").run();
  await env.DB.prepare("UPDATE project_runs SET spent=budget-1").run();
  await tick();
  assert.equal((await run()).status, "exhausted");
  assert.equal(await runFor(env, { ...thread, owner_id: 999 }), null);
  assert.equal(await controlRun(env, { ...thread, owner_id: 999 }, await run(), "resume"), "project");
  await saveConfig(env, { tools: { workspace: false } });
  assert.equal((await permission(env, await run())).error, "disabled");
  assert.equal(requests.length, 0);
});

test("Manager cannot modify files, bypass review or repeat invalid actions indefinitely", async (t) => {
  const { env, script, tick, run } = await ready(t);
  script.push(write("invalid.js", "test"), finish, prose("done"), tool("http_request", {}));
  for (let i = 0; i < 4; i++) await tick();
  assert.equal((await run()).note, "loop");
  assert.equal((await run()).status, "paused");
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_files").first()).n, 0);
});

test("26 real QuickJS test files resume from the last batch without another model call", async (t) => {
  const { env, script, run, tick, restart, requests } = await ready(t, openDatabase, async (env, thread) => {
    const text = "test('adds', t=>t.equal(require('./sum')(2,3),5))";
    await env.DB.batch(
      Array.from({ length: 26 }, (_, i) =>
        env.DB.prepare("INSERT INTO ws_files(project_id,path,content,size,updated_at) VALUES(?,?,?,?,0)").bind(
          thread.project_id,
          "case-" + i + ".test.js",
          text,
          text.length
        )
      )
    );
  });
  script.push(assign, write("sum.js", "module.exports=(a,b)=>a+b;"), submit);
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(JSON.parse((await run()).state).testing.offset, 8);
  await restart();
  for (let i = 0; i < 5; i++) await tick();
  const result = JSON.parse((await run()).state);
  assert.equal(result.role, "reviewer");
  assert.match(result.checks, /26 passed, 0 failed, 26 assertions/);
  assert.equal(requests.length, 3);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_snapshots").first()).n, 1);
});

test("Daily limits use explicit confirmation, stale buttons cannot increase them", async (t) => {
  const { env, say, button, tap, calls } = await ready(t);
  await say("/run");
  await tap(button("daily"));
  await tap(button("day1000000"));
  const confirm = button("set1000000");
  await tap(button("view"));
  await tap(confirm);
  assert.match(calls.at(-1).text, /150,000/);
  await tap(button("daily"));
  await tap(button("day1000000"));
  await tap(button("set1000000"));
  assert.match(calls.at(-1).text, /1,000,000/);
  env.JINX_BG_DAILY_TOKEN_CAP = "500000";
  await tap(button("daily"));
  assert.ok(!JSON.stringify(calls.at(-1)).includes("day1000000"));
});

test("A changed permission mode pauses before making a call, even with an active lease", async (t) => {
  const { env, run, tick, requests } = await ready(t);
  env.ADMIN_ID = "99";
  await saveConfig(env, { access_mode: "public" });
  await env.DB.prepare("INSERT INTO sec_user_modes(user_id,mode,set_at) VALUES(?,'ask',?)")
    .bind(actor.id, 1)
    .run();
  await tick();
  assert.equal((await run()).note, "approval");
  assert.equal(requests.length, 0);
});

test("A transaction error cannot commit an edit, its snapshot or a role transition", async (t) => {
  const { env, run, tick, script } = await ready(t);
  script.push(assign, write("file.js", "1"));
  await tick();
  await env.DB.prepare(
    "CREATE TRIGGER fail_edit BEFORE INSERT ON ws_files BEGIN SELECT RAISE(FAIL,'disk unavailable'); END"
  ).run();
  await tick();
  const row = await run();
  assert.equal(row.note, "internal");
  assert.equal(JSON.parse(row.state).writes, 0);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_snapshots").first()).n, 0);
  assert.equal(row.spent, 226);
});

test("Repeated orchestration scales past a single chat, bounded context retains access to early reports", async (t) => {
  const { env, tick, run, script, requests } = await ready(t);
  for (let i = 1; i <= 21; i++) {
    script.push(
      tool("assign_tasks", {
        roadmap: "Modules 1–21",
        tasks: [{ role: "builder", goal: "module " + i, acceptance: "exports " + i }]
      }),
      write("module-" + i + ".js", "module.exports=" + i + ";"),
      submit,
      inspect,
      review
    );
  }
  script.push(tool("read_reports", { start: 1 }), finish);
  for (let i = 0; i < 128; i++) await tick();
  const row = await run(),
    s = JSON.parse(row.state);
  assert.equal(row.status, "done", row.note);
  assert.equal(row.calls, 107);
  assert.equal(s.accepted, 21);
  assert.equal(s.history.length, 6);
  assert.match(
    JSON.parse(requests.at(-1).messages.at(-1).content).recentObservations.at(-1),
    /"title":"module 1"/
  );
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM ws_snapshots").first()).n, 20);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM project_reports").first()).n, 21);
});

test("Interactive edits and restores require a paused project, /stop immediately pauses across chats", async (t) => {
  const { env, thread, say, run, calls } = await ready(t);
  const { executeTool } = await import("../src/tools/index.js");
  const { projectContext } = await import("../src/bot/studio-code.js");
  const ctx = projectContext(env, thread, actor, true);
  const write = () => executeTool(ctx, "write_files", JSON.stringify({ files: [{ path: "a.js", content: "1" }] }));
  assert.equal((await write()).ok, false);
  await say("/import");
  assert.match(calls.at(-1).text, /Pause the project/);
  await say("/new another");
  await say("/stop");
  assert.equal((await run()).status, "paused");
  assert.equal((await write()).ok, true);
});

test("An interrupted or rejected provider call is charged conservatively and retries stop", async (t) => {
  const { env, run, tick, requests, script } = await ready(t);
  script.push(
    ...Array(3).fill(() => {
      throw new Error("offline");
    })
  );
  for (let i = 0; i < 3; i++) await tick();
  const result = await run();
  assert.equal(requests.length, 3);
  assert.equal(result.estimated, 3);
  assert.equal(result.note, "provider");
  assert.equal(result.status, "paused");
  assert.ok(result.spent > 0);
  assert.equal(result.spent, await tokensUsedToday(env, actor.id, true));
});

test("Large UTF-8 archive round-trips with a central directory larger than the JS argument limit", async () => {
  const { zip } = await import("./studio-fixture.mjs");
  const { readSources } = await import("../src/lib/project-import.js");
  const folder = "projects/" + "x".repeat(115) + "/" + "y".repeat(115) + "/";
  const entries = Array.from({ length: 500 }, (_, i) => [folder + i + ".js", "س".repeat(3500)]);
  const result = readSources({ name: "project.zip", data: zip(entries) });
  assert.equal(result.files.size, 500);
  assert.equal(result.files.get(entries[499][0]), entries[499][1]);
});

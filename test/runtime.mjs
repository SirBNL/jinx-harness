import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import bootstrap from "../portable/config.cjs";
import { installSingleInstance, makeD1, openDatabase, startIngestion } from "../portable/runtime.mjs";
import { chat } from "../src/ai/client.js";
import { buildRuntimeEnv, validateBootConfig } from "../src/core/config.js";
import { redactObject, redactSecrets } from "../src/core/errors.js";
import { bustCache, getConfig, saveConfig } from "../src/lib/settings.js";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jinx-runtime-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function runNode(args, env = {}, input = "", cwd = process.cwd()) {
  const child = spawn(process.execPath, args, {
    env: { PATH: process.env.PATH, ...env }, cwd, timeout: 10000, stdio: "pipe"
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", c => { stdout += c; });
  child.stderr.on("data", c => { stderr += c; });
  child.stdin.end(input);
  const [code] = await once(child, "close");
  return { code, stdout, stderr };
}

async function serve(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

test("wizard quoting, real environment precedence, key pool and portable settings", t => {
  const root = fixture(t);
  fs.mkdirSync(path.join(root, "portable/data"), { recursive: true });
  fs.writeFileSync(path.join(root, "portable/data/port.txt"), "4567\n");
  const prompt = 'لطفاً "سلام"\nsecond line\\path';
  fs.writeFileSync(path.join(root, "portable/.env"),
    'JINX_PERSONA=' + JSON.stringify(prompt) + "\nPORTABLE_PORT='6789'\nJINX_API_KEYS= , first, second\n");
  const file = bootstrap.readEnv(root);
  assert.equal(file.JINX_PERSONA, prompt);
  assert.equal(bootstrap.resolvePort(root, {}, {}), 4567);
  assert.equal(bootstrap.resolvePort(root, {}, file), 6789);
  assert.equal(bootstrap.resolvePort(root, { PORT: "8765" }, file), 8765);
  assert.throws(() => bootstrap.resolvePort(root, { PORT: "3.2" }, file), /integer/);
  const cfg = { ...file, BOT_TOKEN: "test", JINX_HEARTBEAT_MIN_GAP_MS: "0", JINX_CALL_TIMEOUT_MS: "12345" };
  const env = buildRuntimeEnv(cfg);
  assert.equal(env.JINX_API_KEY, "first");
  assert.equal(env.JINX_HEARTBEAT_MIN_GAP_MS, "0");
  assert.equal(env.JINX_CALL_TIMEOUT_MS, "12345");
  for (const WEBHOOK_SECRET of ["", "portable-local", "change-me-to-a-long-random-string"]) {
    assert.equal(validateBootConfig({ ...cfg, WEBHOOK_SECRET }).ok, false);
  }
  assert.equal(validateBootConfig({ ...cfg, WEBHOOK_SECRET: "unique-test-value" }).ok, true);
  assert.equal(validateBootConfig({ ...cfg, WEBHOOK_SECRET: "unique-test-value", JINX_API_KEYS: " , " }).ok, false);
  assert.doesNotMatch(redactSecrets("/bot123456:abcdefghijklmnopqrst-/getMe?t=secret&code=value"), /abcd|secret|value/);
  assert.doesNotMatch(JSON.stringify(redactObject({ a: { b: { c: { d: { e: { f: { g: "secret" } } } } } } })), /secret/);
});

test("old live owners, stale instances and simultaneous starts", async t => {
  const dir = fixture(t);
  const db = path.join(dir, "test.db");
  const lock = path.join(dir, ".instance.lock");
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }));
  fs.utimesSync(lock, 1, 1);
  assert.equal(installSingleInstance(db), false);
  fs.writeFileSync(lock, JSON.stringify({ pid: 0 }));
  const code = `
    import { installSingleInstance } from "./portable/runtime.mjs";
    import fs from "node:fs";
    if (installSingleInstance(process.argv[1])) {
      console.log("acquired");
      // Simulate an unclean shutdown, leaving the marker behind.
      process.removeAllListeners("exit");
      await new Promise(resolve => setTimeout(resolve, 1200));
    }`;
  const runs = await Promise.all(Array.from({ length: 3 }, () =>
    runNode(["--input-type=module", "-e", code, db])));
  for (const run of runs) assert.equal(run.code, 0, run.stderr);
  assert.equal(runs.filter(r => r.stdout.includes("acquired")).length, 1);
  const recovery = await runNode(["--input-type=module", "-e",
    'import { installSingleInstance } from "./portable/runtime.mjs"; console.log(installSingleInstance(process.argv[1]))', db]);
  assert.equal(recovery.stdout.trim(), "true", recovery.stderr);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("failed native backup replacement preserves the previous snapshot", async t => {
  const dir = fixture(t);
  const db = await openDatabase(path.join(dir, "live.db"));
  t.after(() => db.close());
  const backup = path.join(dir, "owner's backup.db");
  db.exec("CREATE TABLE data(id INTEGER); INSERT INTO data VALUES (1)");
  db.backupTo(backup);
  db.exec("INSERT INTO data VALUES (2)");
  const rename = fs.renameSync;
  try {
    fs.renameSync = () => { throw new Error("disk unavailable"); };
    assert.throws(() => db.backupTo(backup), /disk unavailable/);
  } finally { fs.renameSync = rename; }
  const copy = await openDatabase(backup);
  t.after(() => copy.close());
  assert.equal(copy.prepare("SELECT COUNT(*) n FROM data").get().n, 1);
  assert.ok(!fs.readdirSync(dir).some(f => f.endsWith(".tmp")));
});

test("CGI passes webhook authentication, content type and the complete UTF-8 body", async t => {
  const requests = [];
  const url = await serve(t, (req, res) => {
    if (req.url.endsWith("/health")) return res.end('{"mode":"webhook"}');
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      requests.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
      res.end("ok");
    });
  });
  const body = JSON.stringify({ message: "سلام" });
  const env = {
    PORTABLE_PORT: new URL(url).port, SCRIPT_NAME: "/bot/index.cgi", REQUEST_URI: "/bot/webhook",
    REQUEST_METHOD: "POST", CONTENT_LENGTH: String(Buffer.byteLength(body)), CONTENT_TYPE: "application/json",
    HTTP_X_JINX_SETUP_KEY: "test-key", HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN: "test-token", HTTP_X_HUB_SIGNATURE_256: "test-signature"
  };
  const out = await runNode(["gateway.cjs"], env, body);
  assert.match(out.stdout, /^Status: 200/);
  assert.equal(requests[0].body, body);
  assert.equal(requests[0].headers["x-jinx-setup-key"], "test-key");
  assert.equal(requests[0].headers["x-telegram-bot-api-secret-token"], "test-token");
  assert.equal(requests[0].headers["x-hub-signature-256"], "test-signature");
  assert.equal(requests[0].headers["content-type"], "application/json");
  const truncated = await runNode(["gateway.cjs"], env, "{}");
  assert.match(truncated.stdout, /^Status: 400/);
  assert.equal(requests.length, 1);
});

test("webhook registration, port conflicts, body limits, queue acknowledgement and provider health", async t => {
  const db = await openDatabase(path.join(fixture(t), "test.db"));
  db.exec("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)");
  t.after(() => db.close());
  let accept = false;
  const api = await serve(t, (req, res) => {
    req.resume();
    res.setHeader("Content-Type", "application/json");
    if (req.url.endsWith("/setWebhook") && !accept) {
      res.writeHead(400);
      return res.end('{"ok":false}');
    }
    if (req.url.endsWith("/models")) {
      res.writeHead(401);
      return res.end("{}");
    }
    res.end('{"ok":true,"result":{}}');
  });
  const env = { TELEGRAM_API_BASE: api, BOT_TOKEN: "mock", DB: makeD1(db) };
  await saveConfig(env, { providers: { activeId: "p", list: [{ id: "p", baseUrl: api, apiKey: "mock" }] } });
  const received = [];
  const opts = { env, mode: "webhook", webhookUrl: "https://example.invalid/webhook", port: 0,
    secret: "test-secret", admin: { db }, ingest: update => {
      received.push(update.update_id);
      return new Response(null, { status: update.update_id === 2 ? 500 : 200 });
    } };
  await assert.rejects(startIngestion(opts), /rejected setWebhook/);
  accept = true;
  const server = await startIngestion(opts);
  t.after(() => server.close());
  const port = server.address().port;
  await assert.rejects(startIngestion({ ...opts, port }), { code: "EADDRINUSE" });
  const base = "http://127.0.0.1:" + port;
  const post = async (body, token = opts.secret) => (await fetch(base + "/webhook", {
    method: "POST", body, headers: { "x-telegram-bot-api-secret-token": token }
  })).status;
  assert.equal(await post("{}", "wrong"), 403);
  assert.equal(await post("null"), 400);
  assert.equal(await post("آ".repeat(600000)), 413);
  assert.equal(await post('{"update_id":1}'), 200);
  assert.equal(await post('{"update_id":2}'), 500);
  assert.deepEqual(received, [1, 2]);
  const health = await fetch(base + "/admin/api/health?t=" + opts.secret);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal((await health.json()).ai.ok, false);
});

test("model pool cooldown, fallback, JSON on stream and filtering", async t => {
  bustCache();
  const db = await openDatabase(path.join(fixture(t), "test.db"));
  db.exec("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)");
  const original = global.fetch;
  t.after(() => { db.close(); global.fetch = original; });
  const env = buildRuntimeEnv({ JINX_API_KEYS: "first, first, second", JINX_MODEL: "main",
    JINX_BASE_URL: "https://example.invalid/v1/", JINX_FALLBACK_URL: "https://backup.invalid/v1",
    JINX_FALLBACK_MODEL: "backup", JINX_FALLBACK_KEY: "backup" }, { d1: makeD1(db) });
  const calls = [];
  const req = { messages: [{ role: "user", content: "test" }], stream: true };
  global.fetch = async (url, opts) => {
    assert.ok(url.endsWith("/v1/chat/completions"));
    const key = opts.headers.Authorization;
    calls.push(key);
    if (key !== "Bearer backup") return Response.json({ error: "rate limit" }, { status: 429 });
    return Response.json({ choices: [{ message: { role: "assistant", content: "answer" } }] });
  };
  assert.equal((await chat(env, req)).message.content, "answer");
  assert.equal((await chat(env, req)).model, "backup");
  assert.deepEqual(calls, ["Bearer first", "Bearer second", "Bearer backup", "Bearer backup"]);
  delete env.JINX_FALLBACK_KEY;
  await assert.rejects(chat(env, req), /cooling down/);
  assert.equal(calls.length, 4);
  env.JINX_API_KEYS = "third, fourth";
  let count = 0;
  global.fetch = async () => {
    count++;
    return Response.json({ choices: [{ finish_reason: "content_filter" }] });
  };
  await assert.rejects(chat(env, req), /content_filter/);
  assert.equal(count, 1);
  global.fetch = async () => new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n');
  delete env.JINX_API_KEYS;
  await assert.rejects(chat(env, req), /ended before completion/);
  global.fetch = async () => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'));
  } }));
  assert.equal((await chat(env, req)).message.content, "ok");
});

test("a delayed settings read cannot cache an outdated admin decision after invalidation", async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let first = true;
  const env = { DB: { prepare: () => ({ bind: key => ({
    first: () => {
      if (key !== "config") return null;
      if (!first) return { value: '{"maintenance":true}' };
      first = false;
      return pending;
    }
  }) }) } };
  const oldRead = getConfig(env);
  bustCache();
  release({ value: '{"maintenance":false}' });
  await oldRead;
  assert.equal((await getConfig(env)).maintenance, true);
});

test("pre-flight supports environment-only installs and reports a rejected provider", async t => {
  const root = fixture(t);
  for (const f of ["app.js", "check.js", "package.json", "portable/config.cjs", "dist/portable.cjs"]) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.copyFileSync(f, path.join(root, f));
  }
  let status = 200;
  const api = await serve(t, (req, res) => {
    if (req.url.endsWith("/getMe")) return res.end('{"ok":true,"result":{"username":"test"}}');
    res.statusCode = req.url === "/models" && req.headers.authorization === "Bearer test-first" ? status : 401;
    res.end("{}");
  });
  const env = { BOT_TOKEN: "123456:telegram-local-test-token", TELEGRAM_API_BASE: api,
    JINX_API_KEYS: "test-first,test-second", JINX_BASE_URL: api + "/", JINX_MODEL: "test",
    WEBHOOK_SECRET: "test-local-config-value" };
  const valid = await runNode(["app.js", "--check"], env, "", root);
  assert.equal(valid.code, 0, valid.stdout + valid.stderr);
  assert.doesNotMatch(valid.stdout, /missing or invalid|incomplete →|test-first|telegram-local-test-token/);
  assert.deepEqual(fs.readdirSync(path.join(root, "portable/data")), []);
  status = 401;
  const invalid = await runNode(["app.js", "--check"], env, "", root);
  assert.equal(invalid.code, 1);
  assert.match(invalid.stdout, /✗ AI provider connection.*401/);
});

test("only a local setup key can configure a fresh install, and saving consumes it", async t => {
  const root = fixture(t);
  fs.mkdirSync(path.join(root, "portable/data"), { recursive: true });
  fs.writeFileSync(path.join(root, "portable/.env"), "JINX_BACKUP_KEEP=12\n");
  const keyFile = path.join(root, "portable/data/setup-key.txt");
  fs.writeFileSync(keyFile, "previous-key");
  // Run the real installer in isolation and exit before it schedules a reboot.
  const script = `
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    const root = process.argv[1];
    const server = require("./setup-server.cjs").start({ port: 0, root, hostEnv: {} });
    server.once("listening", async () => {
      const url = "http://127.0.0.1:" + server.address().port + "/setup";
      const file = root + "/portable/data/setup-key.txt";
      const key = fs.readFileSync(file, "utf8").trim();
      assert.match(key, /^[a-f0-9]{48}$/);
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      const page = await fetch(url);
      assert.equal(page.headers.get("referrer-policy"), "no-referrer");
      const html = await page.text();
      assert.equal(html.includes(key), false);
      assert.ok(html.includes("X-Jinx-Setup-Key"));
      new (require("node:vm").Script)(html.split("<script>")[1].split("</script>")[0]);
      const submit = token => fetch(url + "/api/finish", {
        method: "POST", headers: {"x-jinx-setup-key":token,"content-type":"application/json"},
        body: JSON.stringify({ botToken:"123456:test-token-local-12345678", adminId:"789123",
          baseUrl:"https://provider.invalid/", apiKey:"fixture", model:"test", persona:'"quoted"\\nسلام' })
      });
      assert.equal((await submit("")).status, 403);
      assert.equal((await submit("previous-key")).status, 403);
      const result = await (await submit(key)).json();
      assert.equal(result.ok, true, result.error);
      assert.equal(fs.existsSync(file), false);
      assert.equal((await submit(key)).status, 409);
      process.exit(0);
    });
  `;
  const run = await runNode(["-e", script, root]);
  assert.equal(run.code, 0, run.stderr);
  const cfg = bootstrap.readEnv(root);
  assert.equal(cfg.JINX_PERSONA, '"quoted"\nسلام');
  assert.equal(cfg.JINX_BACKUP_KEEP, "12");
  assert.equal(cfg.JINX_BASE_URL, "https://provider.invalid");
  assert.match(cfg.WEBHOOK_SECRET, /^[a-f0-9]{64}$/);
  assert.equal(run.stdout.includes(cfg.WEBHOOK_SECRET), false);
});

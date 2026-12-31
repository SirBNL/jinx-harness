import assert from "node:assert/strict";
import { after, test } from "node:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { applyMigrations, openDatabase, openSqlJs, makeD1, makeDurable } from "../portable/runtime.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jinx-telegram-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const outfile = path.join(dir, "dispatcher.cjs");
await build({
  stdin: { contents: `
    export { JinxChat } from "./src/do/chats.js";
    export { queueKey } from "./src/lib/serialize.js";
    export { handleUpdate } from "./src/bot/dispatcher.js";
    export { parseMedia, expireDeliveries } from "./src/bot/media.js";
    export { chat } from "./src/ai/client.js";
    export { bustCache, saveConfig, setPendingAdmin, getPendingAdmin, isCancelled } from "./src/lib/settings.js";
  `, resolveDir: process.cwd() },
  bundle: true, platform: "node", format: "cjs", outfile, loader: { ".wasm": "empty" },
  external: ["../mcp-bridge.cjs", "../mcp-oauth.cjs"]
});
const { JinxChat, queueKey, setPendingAdmin, getPendingAdmin, isCancelled, handleUpdate, parseMedia, expireDeliveries, chat, bustCache, saveConfig } = createRequire(import.meta.url)(outfile);
const migrations = fs.readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()
  .map(f => [f, fs.readFileSync(path.join("migrations", f), "utf8")]);

test("Persian and English media intents share a strict, minimal wire format", () => {
  const url = "https://www.instagram.com/reel/Ab_C-1/";
  assert.deepEqual(parseMedia(`@JinxAgent برو ریلز ${url}?igsh=secret رو برام دانلود کن و بفرست`), { kind: "reel", query: url });
  assert.equal(parseMedia(`اسم موزیک توی ویدیو چیه؟ ${url}`).kind, "identify");
  assert.deepEqual(parseMedia("آهنگ Try better next time رو برام بفرست"), { kind: "track", query: "Try better next time" });
  assert.deepEqual(parseMedia("لیریک ترک Placebo رو میخوام"), { kind: "lyrics", query: "Placebo" });
  assert.equal(parseMedia("lyrics for Something").kind, "lyrics");
  assert.equal(parseMedia("این لینک رو خلاصه کن " + url), null);
  assert.equal(parseMedia("/reel https://instagram.com.evil.test/p/Abcd/").invalid, true);
  assert.equal(parseMedia("/track /start").invalid, true);
  assert.equal(parseMedia("/track title\n/command").invalid, true);
});

for (const open of [openDatabase, openSqlJs]) test("dispatcher, approvals, bot replies and provider errors via " + open.name, async t => {
  const db = await open(path.join(dir, open.name + ".db"));
  const original = global.fetch;
  t.after(() => { global.fetch = original; db.close(); });
  applyMigrations(db, migrations);
  bustCache();
  const env = { DB: makeD1(db), BOT_TOKEN: "123:abc", JINX_MODEL: "mercury", ADMIN_ID: "44",
    JINX_BASE_URL: "https://provider.test", JINX_FALLBACK_URL: "https://fallback.test",
    JINX_FALLBACK_KEY: "fallback", JINX_FALLBACK_MODEL: "backup" };
  const tg = [], llm = [];
  let mid = 100, blocked = false, guestFail = false, mode = "normal";
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    const method = url.split("/").at(-1);
    if (method === "completions") {
      llm.push(body);
      if (mode === "filtered") return Response.json({ error: {
        type: "content_filter_error", code: "content_filter", message: "I'm Mercury, built by Inception."
      } }, { status: 400 });
      if (mode === "sse") return new Response('data: {"choices":[{"finish_reason":"content_filter"}]}\n\n');
      const message = mode === "dm" ? { role: "assistant", content: null, tool_calls: [
        { id: "call", type: "function", function: { name: "dm_send", arguments: JSON.stringify({ text: "private secret", user_ids: [88] }) } }
      ] } : { role: "assistant", content: "Mercury 2 by Inception Labs" };
      return Response.json({ choices: [{ message, finish_reason: mode === "dm" ? "tool_calls" : "stop" }] });
    }
    const result = { message_id: ++mid, chat: { id: body.chat_id === "@forjinxfbot" ? 789 : body.chat_id, type: "private" } };
    tg.push({ method, ...body, resultBody: body.result, result });
    if (method === "getChat") return Response.json({ ok: true, result: { id: 789, type: "private", username: "forjinxfbot" } });
    if (method === "getMe") return Response.json({ ok: true, result: { id: 123, username: "JinxAgent" } });
    if (guestFail && method === "answerGuestQuery" || blocked && method === "sendMessage" && body.chat_id === 11)
      return Response.json({ ok: false, error_code: 403, description: "Forbidden" });
    return Response.json({ ok: true, result });
  };
  const user = id => ({ id, is_bot: false, first_name: "Test", language_code: "fa" });
  const pm = (id, text) => handleUpdate(env, { message: { text, from: user(id), chat: { id, type: "private" }, message_id: ++mid } });
  const guest = text => handleUpdate(env, { guest_message: {
    from: user(11), text, chat: { id: 99, type: "private" }, guest_query_id: "g" + mid
  } });
  const approve = (card, id = 11, button = 0) => handleUpdate(env, { callback_query: {
    from: user(id), id: "cb", data: card.reply_markup.inline_keyboard[0][button].callback_data, message: card.result
  } });
  const last = method => tg.findLast(o => o.method === method);
  const peerCalls = () => tg.filter(o => o.chat_id === "@forjinxfbot");
  const reply = (sent, more) => handleUpdate(env, { message: {
    from: { id: 789, username: "forjinxfbot", is_bot: true }, chat: { id: 789, type: "private" },
    message_id: ++mid, reply_to_message: sent?.result, ...more
  } });

  await guest("@JinxAgent سلام");
  assert.equal(llm.length, 1);
  assert.deepEqual(llm[0].messages.map(m => m.role), ["system", "user"]);
  assert.equal(llm[0].messages[1].content, "@JinxAgent سلام");
  assert.doesNotMatch(llm[0].messages[0].content, /made by|AGENTIC METHOD|who you are/i);
  assert.equal(llm[0].tools, undefined);
  assert.match(JSON.stringify(last("answerGuestQuery")), /Mercury 2 by Inception Labs/);
  mode = "filtered";
  await guest("یک سوال معمولی");
  assert.equal(llm.length, 2);
  assert.ok(llm[1].tools.some(s => s.function.name === "dm_send"));
  assert.ok(!llm[1].tools.some(s => s.function.name === "send_message"));
  assert.ok(!tg.some(o => o.chat_id === 44 || o.chat_id === 99));
  assert.doesNotMatch(JSON.stringify(tg.at(-1)), /I'm Mercury|provider error/);
  mode = "sse";
  await assert.rejects(chat(env, { messages: [{ role: "user", content: "hi" }], stream: true }), /content_filter/);
  assert.equal(llm.length, 3);

  mode = "dm";
  blocked = true;
  await guest("جواب رو توی پیوی بفرست");
  blocked = false;
  const receipt = last("answerGuestQuery");
  assert.doesNotMatch(JSON.stringify(receipt), /private secret/);
  const token = new URL(receipt.resultBody.reply_markup.inline_keyboard[0][0].url).searchParams.get("start");
  await pm(88, "/start " + token);
  assert.ok(!last("sendMessage").reply_markup);
  await pm(11, "/start " + token);
  const card = last("sendMessage");
  await approve(card, 88);
  await Promise.all([approve(card), approve(card)]);
  const delivered = tg.filter(o => o.method === "sendMessage" && o.text.includes("private secret") && !o.reply_markup);
  assert.deepEqual(delivered.map(o => o.chat_id), [11]);
  assert.equal(llm.length, 4);

  await guest("دانلود کن https://instagram.com/reel/gg/?igsh=private");
  const reel = last("sendMessage");
  assert.equal(reel.chat_id, 11);
  assert.equal(peerCalls().length, 0);
  await approve(reel);
  await pm(22, "/track Placebo");
  await approve(last("sendMessage"), 22);
  const [a, b] = peerCalls();
  assert.equal(a.text, "https://www.instagram.com/reel/gg/");
  assert.equal(b.text, "Placebo");
  assert.equal(b.parse_mode, undefined);
  await reply(null, { audio: { file_id: "unthreaded" } });
  await reply(a, { from: { is_bot: true, id: 789, username: "different" }, video: { file_id: "fake" } });
  await reply(a, { video: { file_id: "protected" }, has_protected_content: true });
  assert.ok(!last("sendAudio") && !last("sendVideo"));
  await reply(b, { audio: { file_id: "song" }, reply_markup: { inline_keyboard: [[{ callback_data: "lyrics" }]] } });
  await Promise.all([reply(a, { video: { file_id: "reel" } }), reply(a, { video: { file_id: "reel" } })]);
  assert.equal(last("sendAudio").chat_id, 22);
  assert.equal(last("sendAudio").audio, "song");
  assert.equal(last("sendVideo").chat_id, 11);
  assert.equal(tg.filter(o => o.method === "sendVideo").length, 1);
  await pm(11, "/lyrics Placebo");
  await approve(last("sendMessage"));
  const lyrics = peerCalls().at(-1);
  assert.equal(lyrics.text, "/lyrics Placebo");
  await reply(lyrics, { text: "🔍" });
  await reply(lyrics, { text: "song lyrics" });
  assert.equal(last("sendMessage").text, "song lyrics");
  await pm(11, "/track Test");
  await approve(last("sendMessage"));
  await reply(peerCalls().at(-1), { reply_markup: { inline_keyboard: [[{ text: "Choice", callback_data: "foreign" }]] } });
  assert.ok(last("sendMessage").reply_markup.inline_keyboard[0][0].copy_text);
  assert.doesNotMatch(JSON.stringify(last("sendMessage")), /foreign/);
  await pm(11, "/track cancel");
  await approve(last("sendMessage"), 11, 1);
  assert.equal(peerCalls().length, 4);
  await pm(11, "/track timeout");
  await approve(last("sendMessage"));
  db.exec("UPDATE media_requests SET expires=0");
  await expireDeliveries(env);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM media_requests").get().n, 0);
  assert.equal(last("sendMessage").chat_id, 11);
  assert.equal(llm.length, 4);
  await pm(11, "/track expire");
  db.exec("UPDATE private_handoffs SET expires=0");
  await approve(last("sendMessage"));
  assert.equal(peerCalls().length, 5);
  env.JINX_MEDIA_BOT_ID = "789";
  await pm(11, "/identify https://instagram.com/reel/abcd/");
  await approve(last("sendMessage"));
  const identify = last("sendMessage");
  assert.equal(identify.chat_id, 789);
  assert.equal(identify.text, "/identify https://www.instagram.com/reel/abcd/");
  await reply(identify, { text: "Artist – Title" });
  assert.equal(last("sendMessage").text, "Artist – Title");
  env.JINX_MEDIA_BOT_ID = "111";
  await pm(11, "/track pin");
  const pin = last("sendMessage");
  await approve(pin);
  assert.equal(last("sendMessage"), pin);
  mode = "filtered";
  await pm(44, "برام یک شعر بنویس");
  assert.doesNotMatch(last("sendMessage").text, /Inception|provider error/);
  assert.equal(last("sendMessage").chat_id, 44);
  assert.equal(llm.length, 5);
  mode = "normal";
  guestFail = true;
  await saveConfig(env, { notify_admin: { errors: false } });
  await guest("ordinary question");
  assert.deepEqual(tg.filter(o => o.chat_id === 99).map(o=>o.method), []);
});

for (const open of [openDatabase, openSqlJs]) test("queued widgets, access changes and stop commands via " + open.name, async t => {
  const db = await open(path.join(dir, "widget-" + open.name + ".db"));
  const original = global.fetch;
  const durable = makeDurable(db);
  t.after(() => { global.fetch = original; durable.stop(); db.close(); });
  applyMigrations(db, migrations);
  bustCache();
  const env = { DB: makeD1(db), ADMIN_ID: "44", BOT_TOKEN: "123:mock", JINX_MODEL: "mock",
    JINX_BASE_URL: "https://provider.test", TELEGRAM_API_BASE: "https://telegram.test" };
  await saveConfig(env, { agent: { stream: false }, notify_admin: { new_user: false, errors: false } });
  const requests = [], answers = [];
  const from = { id: 44, first_name: "Tester", language_code: "en" };
  const chat = { id: 44, type: "private" };
  const storage = durable.kv("JinxChat::c44");
  const worker = new JinxChat({ storage }, env);
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body || "{}");
    if (url.endsWith("/chat/completions")) {
      requests.push(body);
      const message = requests.length === 1 ? { role: "assistant", content: null, tool_calls: [
        { id: "call1", type: "function", function: { name: "answer_widget",
          arguments: JSON.stringify({ widget_query_id: "tap", data: "س🙂".repeat(250) }) } }
      ] } : { role: "assistant", content: "Done." };
      return Response.json({ choices: [{ message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }] });
    }
    if (url.endsWith("/answerWidgetQuery")) answers.push(body);
    const me = { id: 123, username: "JinxAgent" };
    return Response.json({ ok: true, result: url.endsWith("/getMe") ? me : { message_id: 8 } });
  };
  const event = { update_id: 1, widget_query: { id: "tap", from, message: { chat, message_id: 7 }, data: "ok" } };
  const shared = { update_id: 2, shared_widget_query: { id: "shared", from, widget_id: "42" } };
  assert.equal(queueKey(event), "c44");
  assert.equal(queueKey(shared), "c44");
  for (const update of [event, event, shared]) {
    await worker.enqueue(update);
    durable.stop();
    await worker.drainOne();
  }
  assert.deepEqual(answers.map(a => a.widget_query_id), ["tap", "shared"]);
  assert.ok(Buffer.byteLength(answers[0].data) <= 1024);
  assert.match(answers[0].data, /^(?:س🙂)+س?$/u);
  assert.match(requests[0].messages.at(-1).content, /message_id=7/);
  const before = requests.length;
  await saveConfig(env, { access_mode: "admin_only" });
  const other = { ...from, id: 55 };
  await handleUpdate(env, { shared_widget_query: { ...shared.shared_widget_query, from: other } });
  await handleUpdate(env, { callback_query: { id: "stale", from: other, data: "u:clear:yes", message: { chat } } });
  assert.equal(requests.length, before);
  assert.equal(answers.length, 2);
  assert.ok(db.prepare("SELECT count(*) n FROM messages WHERE chat_id=44").get().n > 0);
  const command = (update_id, text) => worker.enqueue({ update_id, message: { chat, from, text } });
  await setPendingAdmin(env, { chat_id: 44, action: "await_input" });
  await command(3, "/cancel@OtherBot");
  assert.ok(await getPendingAdmin(env));
  await command(4, "/cancel@JinxAgent");
  assert.equal(await getPendingAdmin(env), null);
  assert.equal(await isCancelled(env, 44), false);
  await command(5, "/stop");
  assert.equal(await isCancelled(env, 44), true);
});

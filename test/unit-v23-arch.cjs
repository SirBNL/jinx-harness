#!/usr/bin/env node
// Jinx Harness v2.3 — Unit Tests for Core Architecture & Productivity Suite
// Covers: config validation, secret redaction & error classification, centralized access/token-budget gate,
// command registry, user reply prefs, chat export (md/json/html), /undo rewind, /pin & /pins, /doctor, scrubbed logs.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const mod = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

function makeTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  for (const mig of [
    'migrations/0001_init.sql',
    'migrations/0002_slots.sql',
    'migrations/0003_agent.sql',
    'migrations/0004_memory_scope.sql',
    'migrations/0005_tokens_analytics.sql'
  ]) {
    sqlite.exec(fs.readFileSync(path.join(ROOT, mig), 'utf8'));
  }
  const conv = (p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p);
  const d1 = {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const wrap = (args) => ({
        bind: (...more) => wrap(args.concat(more)),
        first: async () => stmt.get(...args.map(conv)) ?? null,
        all: async () => ({ results: stmt.all(...args.map(conv)) }),
        run: async () => {
          const r = stmt.run(...args.map(conv));
          return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
        }
      });
      return wrap([]);
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    }
  };
  return {
    sqlite,
    env: {
      DB: d1,
      BOT_TOKEN: '123456789:AAH_super_secret_bot_token_value_12345',
      JINX_API_KEY: 'sk-proj-secret-live-key-999999999999999',
      JINX_BASE_URL: 'https://api.openai.com/v1',
      JINX_MODEL: 'gpt-4o-mini',
      WEBHOOK_SECRET: 'custom-strong-secret-999',
      TIMEZONE: 'Asia/Tehran',
      DEFAULT_LANG: 'fa'
    }
  };
}

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log('  ✓ ' + name);
    passed++;
  } catch (e) {
    console.log('  ✗ ' + name + '\n    → ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e));
    failed++;
  }
}

(async () => {
  const errors = await mod('src/core/errors.js');
  const config = await mod('src/core/config.js');
  const access = await mod('src/core/access.js');
  const registry = await mod('src/core/command-registry.js');
  const prefs = await mod('src/core/prefs.js');
  const exp = await mod('src/core/export.js');
  const doctor = await mod('src/core/doctor.js');
  const log = await mod('src/lib/log.js');
  const tokens = await mod('src/lib/tokens.js');

  await check('redactSecrets & redactObject strip Telegram tokens, API keys, Bearer & query secrets', async () => {
    const raw = 'Failed calling https://api.telegram.org/bot123456789:AAH_abcDEF1234567890_xyz/sendMessage?t=supersecret999 with Bearer eyJhbGciOiJIUzI1NiJ9.payload and key sk-proj-abcdefgh1234567890';
    const clean = errors.redactSecrets(raw);
    assert.ok(!clean.includes('AAH_abcDEF1234567890_xyz'), 'bot token leaked');
    assert.ok(!clean.includes('supersecret999'), 'query secret leaked');
    assert.ok(!clean.includes('eyJhbGciOiJIUzI1NiJ9'), 'bearer leaked');
    assert.ok(!clean.includes('abcdefgh1234567890'), 'sk key leaked');
    const obj = errors.redactObject({ apiKey: 'sk-1234567890abcdef1234', nested: { token: 'secret-token-value', safe: 'ok' } });
    assert.equal(obj.nested.safe, 'ok');
    assert.ok(!JSON.stringify(obj).includes('secret-token-value'));
    assert.ok(!JSON.stringify(obj).includes('1234567890abcdef1234'));
  });

  await check('classifyError maps rate limits, billing 402, auth 401, overflow, and timeouts cleanly', async () => {
    assert.equal(errors.classifyError({ status: 429, message: 'Too Many Requests' }).code, 'RATE_LIMIT');
    assert.equal(errors.classifyError({ status: 402, message: 'Payment Required' }).code, 'BILLING_EXHAUSTED');
    assert.equal(errors.classifyError({ status: 401, message: 'Invalid API key' }).code, 'PROVIDER_AUTH');
    assert.equal(errors.classifyError(new Error('maximum context length exceeded')).code, 'CONTEXT_OVERFLOW');
    assert.equal(errors.classifyError(new Error('fetch failed ETIMEDOUT')).code, 'NETWORK_TIMEOUT');
  });

  await check('validateBootConfig catches missing keys and buildRuntimeEnv applies portable defaults', async () => {
    const bad = config.validateBootConfig({ BOT_TOKEN: '' });
    assert.equal(bad.ok, false);
    assert.ok(bad.missing.includes('BOT_TOKEN'));
    assert.ok(bad.missing.includes('JINX_API_KEY'));

    const good = config.validateBootConfig({ BOT_TOKEN: '123:ABC', JINX_API_KEYS: 'sk-pool-1, sk-pool-2', WEBHOOK_SECRET: 's' });
    assert.equal(good.ok, true);
    const env = config.buildRuntimeEnv({ BOT_TOKEN: '123:ABC', JINX_API_KEYS: 'sk-pool-1, sk-pool-2' });
    assert.equal(env.JINX_API_KEY, 'sk-pool-1');
    assert.equal(env.TIMEZONE, 'Asia/Tehran');
    assert.equal(env.JINX_SUBREQ_LIMIT, '1000000');

    const summary = config.safeConfigSummary({ BOT_TOKEN: '123:ABC', JINX_API_KEYS: 'sk-1,sk-2', PORTABLE_PORT: '9000' });
    assert.equal(summary.port, 9000);
    assert.equal(summary.keyPoolSize, 2);
    assert.ok(!JSON.stringify(summary).includes('123:ABC'));
  });

  await check('command-registry produces bilingual menu commands and /help markdown table', async () => {
    const faCmds = registry.telegramMenuCommands('fa');
    const enCmds = registry.telegramMenuCommands('en');
    assert.ok(faCmds.some((c) => c.command === 'tokens'));
    assert.ok(faCmds.some((c) => c.command === 'compact'));
    assert.ok(faCmds.some((c) => c.command === 'export'));
    assert.ok(faCmds.some((c) => c.command === 'mode'));
    assert.ok(faCmds.some((c) => c.command === 'undo'));
    assert.ok(faCmds.some((c) => c.command === 'pin'));
    assert.ok(!faCmds.some((c) => c.command === 'doctor'), 'admin-only command should not appear in public menu');
    assert.equal(faCmds.length, enCmds.length);

    const helpUser = registry.renderCommandsMarkdown(true, false);
    const helpAdmin = registry.renderCommandsMarkdown(true, true);
    assert.ok(!helpUser.includes('/doctor'));
    assert.ok(helpAdmin.includes('/doctor'));
  });

  await check('evaluateAccess enforces ban, maintenance, admin_only, and daily token budget', async () => {
    const { env } = makeTestEnv();
    const nowSec = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `INSERT INTO users (user_id, first_name, status, first_seen, last_seen, msg_count, prefs)
       VALUES (101, 'Ali', 'active', ?, ?, 1, '{}'), (102, 'Banned', 'banned', ?, ?, 1, '{}')`
    ).bind(nowSec, nowSec, nowSec, nowSec).run();

    const cfgBase = { maintenance: false, access_mode: 'everyone', quota: { msgs_per_hour: 20, tokens_per_day: 5000 } };

    // Banned user silently denied
    const rBan = await access.evaluateAccess(env, { user: { id: 102 }, chat: { id: 102 }, cfg: cfgBase, admin: false });
    assert.equal(rBan.allowed, false);
    assert.equal(rBan.code, 'BANNED');

    // Maintenance denies normal user, allows admin
    const rMaint = await access.evaluateAccess(env, { user: { id: 101 }, chat: { id: 101 }, cfg: { ...cfgBase, maintenance: true }, admin: false });
    assert.equal(rMaint.allowed, false);
    assert.equal(rMaint.code, 'MAINTENANCE');
    const rMaintAdmin = await access.evaluateAccess(env, { user: { id: 101 }, chat: { id: 101 }, cfg: { ...cfgBase, maintenance: true }, admin: true });
    assert.equal(rMaintAdmin.allowed, true);

    // Record 6,000 tokens for user 101 → exceeds 5,000 cap
    await tokens.recordTokenUsage(env, {
      userId: 101,
      chatId: 101,
      model: 'gpt-4o-mini',
      usage: { prompt_tokens: 4500, completion_tokens: 1500, total_tokens: 6000 }
    });
    const rCap = await access.evaluateAccess(env, { user: { id: 101 }, chat: { id: 101 }, cfg: cfgBase, admin: false, checkTokenBudget: true });
    assert.equal(rCap.allowed, false);
    assert.equal(rCap.code, 'TOKEN_BUDGET');
    assert.ok(rCap.replyText.includes('6,000'));

    // Admin bypasses token cap
    const rCapAdmin = await access.evaluateAccess(env, { user: { id: 101 }, chat: { id: 101 }, cfg: cfgBase, admin: true, checkTokenBudget: true });
    assert.equal(rCapAdmin.allowed, true);
  });

  await check('user prefs persist style & language in users.prefs and render prompt directives + picker', async () => {
    const { env } = makeTestEnv();
    const t = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      "INSERT INTO users (user_id, first_name, status, first_seen, last_seen, msg_count, prefs) VALUES (201, 'Sara', 'active', ?, ?, 0, '{}')"
    ).bind(t, t).run();

    const initial = await prefs.getUserPrefs(env, 201);
    assert.equal(initial.style, 'default');
    assert.equal(initial.lang, 'auto');

    const updated = await prefs.updateUserPrefs(env, 201, { style: 'code', lang: 'en' });
    assert.equal(updated.style, 'code');
    assert.equal(updated.lang, 'en');

    const reloaded = await prefs.getUserPrefs(env, 201);
    assert.equal(reloaded.style, 'code');
    assert.equal(prefs.resolveUserLang(reloaded, 'fa', 'fa'), 'en');

    const dir = prefs.stylePromptDirective(reloaded);
    assert.ok(dir.includes('CODE-FIRST'));
    assert.ok(dir.includes('English'));

    const picker = prefs.renderModePicker(reloaded, false);
    assert.ok(picker.text.includes('Code-First'));
    assert.ok(picker.reply_markup.inline_keyboard.length >= 4);
  });

  await check('exportChatHistory exports Markdown, JSON, and standalone HTML cleanly', async () => {
    const { env } = makeTestEnv();
    const t = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      "INSERT INTO messages (chat_id, user_id, role, content, ts) VALUES (301, 201, 'user', 'سلام دنیا', ?), (301, NULL, 'assistant', 'سلام! <script>alert(1)</script> کمک کنم؟', ?)"
    ).bind(t - 10, t).run();

    const md = await exp.exportChatHistory(env, 301, { format: 'md', chatTitle: 'Test Chat' });
    assert.equal(md.ok, true);
    assert.equal(md.count, 2);
    assert.ok(md.filename.endsWith('.md'));
    assert.ok(md.content.includes('سلام دنیا'));

    const json = await exp.exportChatHistory(env, 301, { format: 'json' });
    const parsed = JSON.parse(json.content);
    assert.equal(parsed.message_count, 2);
    assert.equal(parsed.messages[0].role, 'user');

    const html = await exp.exportChatHistory(env, 301, { format: 'html' });
    assert.ok(html.content.startsWith('<!doctype html>'));
    assert.ok(!html.content.includes('<script>alert(1)</script>'), 'HTML export must escape script tags');
    assert.ok(html.content.includes('&lt;script&gt;'));
  });

  await check('undoLastTurn cleanly rewinds the last user+assistant exchange without wiping earlier turns', async () => {
    const { env } = makeTestEnv();
    const t = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `INSERT INTO messages (chat_id, user_id, role, content, ts) VALUES
        (401, 1, 'user', 'Turn 1 question', ?),
        (401, NULL, 'assistant', 'Turn 1 answer', ?),
        (401, 1, 'user', 'Turn 2 typo question', ?),
        (401, NULL, 'assistant', 'Turn 2 answer', ?)`
    ).bind(t - 40, t - 30, t - 20, t - 10).run();

    const res = await exp.undoLastTurn(env, 401);
    assert.equal(res.ok, true);
    assert.equal(res.removed, 2);
    assert.equal(res.preview, 'Turn 2 typo question');

    const left = await env.DB.prepare('SELECT content FROM messages WHERE chat_id = 401 ORDER BY id ASC').all();
    assert.equal(left.results.length, 2);
    assert.equal(left.results[0].content, 'Turn 1 question');
    assert.equal(left.results[1].content, 'Turn 1 answer');
  });

  await check('addPinnedNote, listPinnedNotes, and removePinnedNote manage durable chat pins', async () => {
    const { env } = makeTestEnv();
    const added = await exp.addPinnedNote(env, 501, 1, 'Always use Node 22 built-in SQLite');
    assert.equal(added.ok, true);
    assert.ok(added.id > 0);

    const list = await exp.listPinnedNotes(env, 501);
    assert.equal(list.length, 1);
    assert.equal(list[0].content, 'Always use Node 22 built-in SQLite');

    const removed = await exp.removePinnedNote(env, 501, added.id);
    assert.equal(removed, true);
    const listAfter = await exp.listPinnedNotes(env, 501);
    assert.equal(listAfter.length, 0);
  });

  await check('logEvent automatically scrubs secrets before writing to SQLite events table', async () => {
    const { env } = makeTestEnv();
    await log.logEvent(env, {
      type: 'provider_error',
      actor: 1,
      detail: {
        error: 'Unauthorized with sk-live-supersecret9876543210',
        api_key: 'sk-live-anothersecret123456'
      }
    });
    const rows = await log.recentEvents(env, 5);
    assert.equal(rows.length, 1);
    assert.ok(!rows[0].detail.includes('supersecret9876543210'));
    assert.ok(!rows[0].detail.includes('anothersecret123456'));

    const summary = await log.recentErrorSummary(env, 24);
    assert.equal(summary.total, 1);
    assert.equal(summary.topTypes[0].type, 'provider_error');
  });

  await check('runDoctorDiagnostics and renderDoctorReport produce complete 6-point Rich HTML report', async () => {
    const { env } = makeTestEnv();
    const cfg = { agent: { model: 'gpt-4o-mini' }, quota: { tokens_per_day: 100000 } };
    const diag = await doctor.runDoctorDiagnostics(env, cfg, { skipNetwork: true });
    assert.equal(diag.total, 6);
    assert.equal(diag.ok, true);
    assert.equal(diag.passed, 6);

    const repFa = doctor.renderDoctorReport(diag, true);
    assert.ok(repFa.richHtml.includes('<table bordered striped compact>'));
    assert.ok(repFa.richHtml.includes('6/6'));
    assert.ok(repFa.fallbackHtml.includes('دیتابیس SQLite'));
  });

  console.log('─'.repeat(56));
  if (failed) {
    console.log(`❌ v2.3 core architecture: ${passed} passed, ${failed} failed`);
    process.exit(1);
  }
  console.log(`✅ v2.3 core architecture: ${passed}/${passed} checks passed`);
})();

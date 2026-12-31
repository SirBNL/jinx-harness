#!/usr/bin/env node
// Jinx Harness v2.4.0 — Unit + HTTP Integration Tests for 24/7 Proactive Autonomous Engine
// Covers: zero-eval JSONPath/condition evaluator, zero-token URL/RSS/JSON/Uptime sensors,
// SSRF rejection, content-hash deduplication, quiet hours (midnight wrap + urgent bypass),
// daily digest flush, circuit breaker, background token cap, [[SILENT]] suppression,
// long-horizon missions + persistent state_json, HMAC webhooks, native tools, and live
// /internal/heartbeat + /hooks/:id + /admin/api/autonomous HTTP routes.
'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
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
    'migrations/0005_tokens_analytics.sql',
    'migrations/0006_autonomous_247.sql'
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
      BOT_TOKEN: '123456:TEST_TOKEN',
      JINX_API_KEY: 'sk-test-key',
      WEBHOOK_SECRET: 'super-secret-v24-test',
      TIMEZONE: 'UTC',
      DEFAULT_LANG: 'fa',
      JINX_HEARTBEAT_MIN_GAP_MS: '0'
    }
  };
}

function mockResp(body, { status = 200, headers = {} } = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
}

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log('  ✓ ' + name);
    passed++;
  } catch (e) {
    console.log('  ✗ ' + name + '\n    → ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n      ') : e));
    failed++;
  }
}

(async () => {
  const auto = await mod('src/lib/autonomous.js');
  const tokens = await mod('src/lib/tokens.js');
  const toolsMod = await mod('src/tools/autonomous.js');
  const registry = await mod('src/core/command-registry.js');

  await check('zero-eval JSONPath & condition evaluator handles nested paths, operators, arrays & blocks prototype pollution', async () => {
    const sample = {
      bitcoin: { usd: 58400 },
      status: 'degraded',
      items: [{ title: 'Node v24.0 release' }, { title: 'Patch' }],
      active: true
    };
    assert.equal(auto.extractJsonPath(sample, 'bitcoin.usd'), 58400);
    assert.equal(auto.extractJsonPath(sample, '$.items[0].title'), 'Node v24.0 release');
    assert.equal(auto.extractJsonPath(sample, 'items.length'), 2);
    assert.equal(auto.extractJsonPath(sample, '__proto__.polluted'), undefined);
    assert.equal(auto.extractJsonPath(sample, 'constructor.prototype'), undefined);

    assert.equal(auto.evaluateCondition(sample, 'bitcoin.usd < 60000').matched, true);
    assert.equal(auto.evaluateCondition(sample, 'bitcoin.usd > 65000').matched, false);
    assert.equal(auto.evaluateCondition(sample, 'items.length >= 2 && active == true').matched, true);
    assert.equal(auto.evaluateCondition(sample, 'status == "ok" || items[0].title contains "release"').matched, true);
    assert.equal(auto.evaluateCondition(sample, 'bitcoin.usd changed', '62000').matched, true);
    assert.equal(auto.evaluateCondition(sample, 'bitcoin.usd changed', '58400').matched, false);
  });

  await check('URL watcher spends 0 LLM calls on baseline & unchanged pages, triggers only on real diff', async () => {
    const { env } = makeTestEnv();
    const created = await auto.createWatcher(env, {
      userId: 10, chatId: 10, name: 'Pricing Page', kind: 'url', targetUrl: 'https://example.com/pricing', intervalSec: 60
    });
    assert.equal(created.ok, true);

    let html = '<html><head><script>var t=123;</script></head><body><h1>Plan $19/mo</h1></body></html>';
    let agentCalls = 0;
    const fetcher = async () => mockResp(html);
    const agentRunner = async () => { agentCalls++; return { ok: true, finalText: 'Price changed!' }; };

    // Tick 1: baseline silently (0 LLM calls!)
    const t1 = await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(t1.watchersChecked, 1);
    assert.equal(t1.watchersTriggered, 0);
    assert.equal(agentCalls, 0);

    // Force due again with volatile script change only -> still 0 triggers!
    html = '<html><head><script>var t=999999;</script></head><body><h1>Plan $19/mo</h1></body></html>';
    await env.DB.prepare('UPDATE watchers SET next_check_at = 0').run();
    const t2 = await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(t2.watchersTriggered, 0);
    assert.equal(agentCalls, 0);

    // Real visible text change -> triggers agent once!
    html = '<html><body><h1>Plan $9/mo — 50% OFF</h1></body></html>';
    await env.DB.prepare('UPDATE watchers SET next_check_at = 0').run();
    const t3 = await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(t3.watchersTriggered, 1);
    assert.equal(t3.eventsProcessed, 1);
    assert.equal(agentCalls, 1);
  });

  await check('Budget exhaustion keeps unstarted watchers due for the next tick', async () => {
    const { env, sqlite } = makeTestEnv();
    for (let i = 0; i < 6; i++) {
      await auto.createWatcher(env, { userId: 10, chatId: 10, kind: 'url', targetUrl: 'https://example.com/' + i });
    }
    const original = Date.now;
    let clock = original();
    Date.now = () => clock;
    try {
      const first = await auto.autonomousTick(env, { budgetMs: 3000, fetcher: async () => {
        clock += 500;
        return mockResp('ok');
      } });
      assert.equal(first.watchersChecked, 4);
      assert.equal(sqlite.prepare('SELECT count(*) n FROM watchers WHERE next_check_at <= ?').get(Math.floor(clock / 1000)).n, 2);
      const next = await auto.autonomousTick(env, { fetcher: async () => mockResp('ok') });
      assert.equal(next.watchersChecked, 2);
    } finally { Date.now = original; sqlite.close(); }
  });

  await check('URL and RSS reuse validators on 304 and discard stale validators on 200', async () => {
    for (const kind of ['url', 'rss']) {
      const { env, sqlite } = makeTestEnv();
      await auto.createWatcher(env, { userId: 10, chatId: 10, kind, targetUrl: 'https://example.com/' });
      const body = kind === 'rss' ? '<rss><item><title>A</title><guid>' + 'x'.repeat(17000) + '</guid></item></rss>' : 'A';
      const validator = kind === 'url' ? { etag: '"a"' } : { 'last-modified': 'Wed, 21 Oct 2015 07:28:00 GMT' };
      const tick = async response => {
        sqlite.exec('UPDATE watchers SET next_check_at=0');
        let sent;
        const stats = await auto.autonomousTick(env, { fetcher: async (_, opts) => {
          sent = opts.headers;
          return response;
        } });
        assert.equal(stats.watchersFailed, 0);
        assert.equal(stats.watchersTriggered, 0);
        return sent;
      };
      await tick(mockResp(body, { headers: validator }));
      const state = () => ({ ...sqlite.prepare('SELECT last_hash,last_value,config_json FROM watchers').get() });
      const baseline = state();
      assert.ok(baseline.config_json.length < 16000);
      const h = await tick(new Response(null, { status: 304 }));
      assert.equal(h[kind === 'url' ? 'If-None-Match' : 'If-Modified-Since'], Object.values(validator)[0]);
      assert.deepEqual(state(), baseline);
      await tick(mockResp(body));
      const reset = await tick(mockResp(body));
      assert.ok(!reset['If-None-Match'] && !reset['If-Modified-Since']);
      sqlite.close();
    }
  });

  await check('RSS & Atom parser detects only newly published items across polls', async () => {
    const rss1 = `<rss><channel>
      <item><guid>id-1</guid><title>Post One</title><link>https://a.test/1</link></item>
    </channel></rss>`;
    const rss2 = `<rss><channel>
      <item><guid>id-2</guid><title>Post Two</title><link>https://a.test/2</link></item>
      <item><guid>id-1</guid><title>Post One</title><link>https://a.test/1</link></item>
    </channel></rss>`;
    const atom = `<feed><entry><id>atom-9</id><title>Release 9</title><link href="https://a.test/9"/></entry></feed>`;
    assert.equal(auto.parseFeedItems(atom)[0].guid, 'atom-9');

    const { env } = makeTestEnv();
    await auto.createWatcher(env, { userId: 11, chatId: 11, name: 'Blog RSS', kind: 'rss', targetUrl: 'https://a.test/feed.xml', intervalSec: 60 });
    let feed = rss1;
    let wakes = 0;
    const fetcher = async () => mockResp(feed);
    const agentRunner = async () => { wakes++; return { ok: true, finalText: 'New post!' }; };

    await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(wakes, 0, 'baseline RSS poll must not wake LLM');

    feed = rss2;
    await env.DB.prepare('UPDATE watchers SET next_check_at = 0').run();
    const r2 = await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(r2.watchersTriggered, 1);
    assert.equal(wakes, 1);
  });

  await check('JSON condition watcher uses edge-triggering (no repeat spam while condition stays true)', async () => {
    const { env } = makeTestEnv();
    await auto.createWatcher(env, {
      userId: 12, chatId: 12, name: 'BTC Alert', kind: 'json',
      targetUrl: 'https://api.example.com/price', conditionExpr: 'bitcoin.usd < 60000', intervalSec: 60
    });
    let price = 64000;
    let wakes = 0;
    const fetcher = async () => mockResp({ bitcoin: { usd: price } });
    const agentRunner = async () => { wakes++; return { ok: true, finalText: 'BTC dropped!' }; };

    await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(wakes, 0);

    // Drops below 60k -> wakes once
    price = 59000;
    await env.DB.prepare('UPDATE watchers SET next_check_at = 0').run();
    await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(wakes, 1);

    // Still 59000 on next tick -> edge-triggered, does NOT spam again!
    await env.DB.prepare('UPDATE watchers SET next_check_at = 0').run();
    await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(wakes, 1);
  });

  await check('Uptime watcher triggers urgent outage alert and recovery alert on state transition', async () => {
    const { env } = makeTestEnv();
    const { watcher } = await auto.createWatcher(env, {
      userId: 13, chatId: 13, name: 'Prod API', kind: 'uptime', targetUrl: 'https://api.example.com/health', intervalSec: 60
    });
    assert.equal(watcher.quiet_bypass, true);

    let statusCode = 200;
    const urgencies = [];
    const fetcher = async () => mockResp('ok', { status: statusCode });
    const agentRunner = async (_e, req) => { urgencies.push(req.jobGoal); return { ok: true, finalText: 'Alerted' }; };

    // First check UP -> quiet baseline
    await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(urgencies.length, 0);

    // Outage 503 -> triggers urgent alert
    statusCode = 503;
    await env.DB.prepare('UPDATE watchers SET next_check_at = 0').run();
    await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(urgencies.length, 1);
    assert.ok(urgencies[0].includes('OUTAGE'));

    // Recovers 200 -> triggers recovery alert
    statusCode = 200;
    await env.DB.prepare('UPDATE watchers SET next_check_at = 0').run();
    await auto.autonomousTick(env, { fetcher, agentRunner });
    assert.equal(urgencies.length, 2);
    assert.ok(urgencies[1].includes('Recovered'));
  });

  await check('createWatcher rejects private/loopback/metadata SSRF URLs', async () => {
    const { env } = makeTestEnv();
    const r1 = await auto.createWatcher(env, { userId: 1, chatId: 1, name: 'Bad1', kind: 'url', targetUrl: 'http://127.0.0.1:8080/secret' });
    const r2 = await auto.createWatcher(env, { userId: 1, chatId: 1, name: 'Bad2', kind: 'json', targetUrl: 'http://169.254.169.254/latest/meta-data/' });
    const r3 = await auto.createWatcher(env, { userId: 1, chatId: 1, name: 'Bad3', kind: 'url', targetUrl: 'file:///etc/passwd' });
    assert.equal(r1.ok, false);
    assert.equal(r2.ok, false);
    assert.equal(r3.ok, false);
  });

  await check('content-hash deduplication drops duplicate events within cooldown window', async () => {
    const { env } = makeTestEnv();
    const ev = {
      sourceType: 'watcher', sourceId: 'w_dup1', userId: 15, chatId: 15,
      dedupHash: 'same-hash-123', urgency: 'normal', title: 'Alert', summary: 'Body'
    };
    const a = await auto.enqueueAutonomousEvent(env, ev);
    const b = await auto.enqueueAutonomousEvent(env, ev);
    assert.equal(a.queued, true);
    assert.equal(b.queued, false);
    assert.equal(b.deduped, true);
  });

  await check('Quiet Hours handles midnight wrap, defers normal events to digest_queue, and lets urgent through', async () => {
    // 01:30 UTC is inside 23:00-07:30, 14:00 UTC is outside
    const t0130 = Math.floor(Date.UTC(2026, 5, 1, 1, 30, 0) / 1000);
    const t1400 = Math.floor(Date.UTC(2026, 5, 1, 14, 0, 0) / 1000);
    assert.equal(auto.isInQuietHours(t0130, 'UTC', '23:00', '07:30'), true);
    assert.equal(auto.isInQuietHours(t1400, 'UTC', '23:00', '07:30'), false);
    assert.equal(auto.isInQuietHours(t1400, 'UTC', '13:00', '15:00'), true);

    const { env } = makeTestEnv();
    // Set full-day quiet window around current UTC time so test is deterministic at any hour
    const clk = auto.getLocalClock(Math.floor(Date.now() / 1000), 'UTC');
    const startH = String((Math.floor(clk.minutes / 60) + 23) % 24).padStart(2, '0') + ':00';
    const endH = String((Math.floor(clk.minutes / 60) + 2) % 24).padStart(2, '0') + ':00';
    await auto.saveAutonomyPrefs(env, 20, 20, { quiet_start: startH, quiet_end: endH, timezone: 'UTC' });

    const norm = await auto.enqueueAutonomousEvent(env, {
      sourceType: 'watcher', sourceId: 'w_q1', userId: 20, chatId: 20,
      dedupHash: 'q-norm', urgency: 'normal', title: 'Normal news', summary: 'Can wait till morning'
    });
    const urg = await auto.enqueueAutonomousEvent(env, {
      sourceType: 'watcher', sourceId: 'w_q2', userId: 20, chatId: 20,
      dedupHash: 'q-urg', urgency: 'urgent', title: 'SERVER DOWN', summary: 'Wake up!'
    });

    let wakes = 0;
    const evNorm = await env.DB.prepare('SELECT * FROM autonomous_events WHERE id = ?').bind(norm.id).first();
    const evUrg = await env.DB.prepare('SELECT * FROM autonomous_events WHERE id = ?').bind(urg.id).first();
    const rNorm = await auto.processAutonomousEvent(env, evNorm, { agentRunner: async () => { wakes++; return { ok: true, finalText: 'hi' }; } });
    const rUrg = await auto.processAutonomousEvent(env, evUrg, { agentRunner: async () => { wakes++; return { ok: true, finalText: 'Server down!' }; } });

    assert.equal(rNorm.outcome, 'digest');
    assert.equal(rUrg.outcome, 'delivered');
    assert.equal(wakes, 1, 'normal event during quiet hours must NOT invoke LLM');

    const queued = await env.DB.prepare('SELECT COUNT(*) AS c FROM digest_queue WHERE user_id = 20 AND flushed_at IS NULL').first();
    assert.equal(Number(queued.c), 1);
  });

  await check('Circuit Breaker applies exponential backoff and auto-pauses watcher after 5 consecutive failures', async () => {
    const { env } = makeTestEnv();
    const { watcher } = await auto.createWatcher(env, {
      userId: 21, chatId: 21, name: 'Flaky API', kind: 'json', targetUrl: 'https://flaky.example.com/a', intervalSec: 60
    });
    assert.equal(auto.computeBackoffSec(60, 1), 60);
    assert.equal(auto.computeBackoffSec(60, 3), 240);

    for (let i = 1; i <= 5; i++) {
      const row = await env.DB.prepare('SELECT * FROM watchers WHERE id = ?').bind(watcher.id).first();
      const res = await auto.recordWatcherFailure(env, row, 'ECONNRESET');
      assert.equal(res.consecutiveErrors, i);
      assert.equal(res.tripped, i === 5);
    }
    const paused = await env.DB.prepare('SELECT enabled, paused_reason FROM watchers WHERE id = ?').bind(watcher.id).first();
    assert.equal(paused.enabled, 0);
    assert.ok(String(paused.paused_reason).includes('Circuit breaker'));

    // Resuming resets errors cleanly
    await auto.toggleWatcher(env, watcher.id, true, { userId: 21, chatId: 21 });
    const resumed = await env.DB.prepare('SELECT enabled, consecutive_errors FROM watchers WHERE id = ?').bind(watcher.id).first();
    assert.equal(resumed.enabled, 1);
    assert.equal(resumed.consecutive_errors, 0);
  });

  await check('Background token budget cap blocks runaway LLM wake-ups without affecting interactive chat', async () => {
    const { env } = makeTestEnv();
    await auto.saveAutonomyPrefs(env, 22, 22, { daily_bg_token_cap: 10000 });
    // Interactive tokens do NOT count toward background cap
    await tokens.recordTokenUsage(env, { userId: 22, chatId: 22, model: 'gpt-4o-mini', source: 'private', usage: { prompt_tokens: 40000, completion_tokens: 10000, total_tokens: 50000 } });
    const b1 = await auto.checkBackgroundTokenBudget(env, 22);
    assert.equal(b1.ok, true);

    // Background autonomous tokens hit the cap
    await tokens.recordTokenUsage(env, { userId: 22, chatId: 22, model: 'gpt-4o-mini', source: 'autonomous', usage: { prompt_tokens: 9000, completion_tokens: 2000, total_tokens: 11000 } });
    const b2 = await auto.checkBackgroundTokenBudget(env, 22);
    assert.equal(b2.ok, false);

    const enq = await auto.enqueueAutonomousEvent(env, {
      sourceType: 'watcher', sourceId: 'w_cap', userId: 22, chatId: 22,
      dedupHash: 'cap-h', urgency: 'normal', title: 'Alert', summary: 'Direct fallback'
    });
    let llmCalled = false;
    const evRow = await env.DB.prepare('SELECT * FROM autonomous_events WHERE id = ?').bind(enq.id).first();
    const previousFetch = globalThis.fetch;
    try {
      let delivered = false;
      globalThis.fetch = async (url, opts) => {
        assert.match(url, /\/sendMessage$/);
        const payload = JSON.parse(opts.body);
        assert.equal(payload.chat_id, 22);
        assert.match(payload.text, /Direct fallback/);
        delivered = true;
        return mockResp({ ok: true, result: { message_id: 1 } });
      };
      const r = await auto.processAutonomousEvent(env, evRow, { agentRunner: async () => { llmCalled = true; return { ok: true, finalText: 'x' }; } });
      assert.equal(llmCalled, false, 'LLM must not be called when background token budget is exhausted');
      assert.equal(delivered, true);
      assert.equal(r.outcome, 'budget_fallback');
    } finally { globalThis.fetch = previousFetch; }
  });

  await check('[[SILENT]] / [[NOOP]] suppression marks event silent without spamming user', async () => {
    assert.equal(auto.isSilentAgentReply('[[SILENT]]'), true);
    assert.equal(auto.isSilentAgentReply('  [[NOOP]]  '), true);
    assert.equal(auto.isSilentAgentReply('BTC hit $58,000!'), false);

    const { env } = makeTestEnv();
    const enq = await auto.enqueueAutonomousEvent(env, {
      sourceType: 'watcher', sourceId: 'w_sil', userId: 23, chatId: 23,
      dedupHash: 'sil-h', urgency: 'normal', title: 'Minor footer tweak', summary: 'Copyright year'
    });
    const evRow = await env.DB.prepare('SELECT * FROM autonomous_events WHERE id = ?').bind(enq.id).first();
    const r = await auto.processAutonomousEvent(env, evRow, {
      agentRunner: async () => ({ ok: true, silent: true, finalText: '[[SILENT]]' })
    });
    assert.equal(r.outcome, 'silent');
    const after = await env.DB.prepare('SELECT status FROM autonomous_events WHERE id = ?').bind(enq.id).first();
    assert.equal(after.status, 'silent');
  });

  await check('Long-Horizon Mission persists state_json across wake-ups and enforces daily run cap', async () => {
    const { env } = makeTestEnv();
    const created = await auto.createMission(env, {
      userId: 24, chatId: 24, title: 'Track AI releases', goal: 'Watch major labs daily',
      schedule: { interval_min: 30 }, maxRunsPerDay: 2, runImmediately: true
    });
    assert.equal(created.ok, true);

    const stUpd = await auto.updateMissionState(env, created.mission.id, { lastSeenSha: 'abc999', checked: 1 }, { userId: 24, chatId: 24 });
    assert.equal(stUpd.ok, true);
    assert.equal(stUpd.state.lastSeenSha, 'abc999');

    let seenPrompt = '';
    const m1 = await env.DB.prepare('SELECT * FROM missions WHERE id = ?').bind(created.mission.id).first();
    const r1 = await auto.runMissionStep(env, m1, { agentRunner: async (_e, req) => { seenPrompt = req.jobGoal; return { ok: true, silent: true }; } });
    assert.equal(r1.outcome, 'silent');
    assert.ok(seenPrompt.includes('abc999'), 'mission wake-up prompt must inject persistent state_json');

    // Run 2nd time -> allowed; 3rd time -> daily_cap reached!
    const m2 = await env.DB.prepare('SELECT * FROM missions WHERE id = ?').bind(created.mission.id).first();
    const r2 = await auto.runMissionStep(env, m2, { agentRunner: async () => ({ ok: true, finalText: 'Summary!' }) });
    assert.equal(r2.outcome, 'delivered');

    const m3 = await env.DB.prepare('SELECT * FROM missions WHERE id = ?').bind(created.mission.id).first();
    const r3 = await auto.runMissionStep(env, m3, { agentRunner: async () => ({ ok: true, finalText: 'Should not run' }) });
    assert.equal(r3.outcome, 'daily_cap');
  });

  await check('Inbound Webhook verifies HMAC-SHA256 & Bearer tokens, filters conditions, and rejects invalid/oversized payloads', async () => {
    const { env } = makeTestEnv();
    const { watcher } = await auto.createWatcher(env, {
      userId: 25, chatId: 25, name: 'GitHub Releases', kind: 'webhook', conditionExpr: 'action == "published"'
    });
    assert.ok(watcher.webhook_secret.startsWith('whsec_'));

    const body = JSON.stringify({ action: 'published', release: { tag_name: 'v2.4.0' } });
    const sig = 'sha256=' + crypto.createHmac('sha256', watcher.webhook_secret).update(body).digest('hex');

    // Bad signature -> 401
    const bad = await auto.ingestWebhook(env, watcher.id, { rawBody: body, headers: { 'x-hub-signature-256': 'sha256=deadbeef' } });
    assert.equal(bad.status, 401);

    // Filtered condition -> 200 filtered=true (not queued)
    const draftBody = JSON.stringify({ action: 'created' });
    const draftSig = 'sha256=' + crypto.createHmac('sha256', watcher.webhook_secret).update(draftBody).digest('hex');
    const filt = await auto.ingestWebhook(env, watcher.id, { rawBody: draftBody, headers: { 'x-hub-signature-256': draftSig } });
    assert.equal(filt.status, 200);
    assert.equal(filt.filtered, true);

    // Valid HMAC matching condition -> 202 queued
    const good = await auto.ingestWebhook(env, watcher.id, { rawBody: body, headers: { 'x-hub-signature-256': sig } });
    assert.equal(good.status, 202);
    assert.equal(good.queued, true);

    // Oversized body -> 413
    const huge = await auto.ingestWebhook(env, watcher.id, { rawBody: 'x'.repeat(140 * 1024), headers: { 'x-webhook-token': watcher.webhook_secret } });
    assert.equal(huge.status, 413);
  });

  await check('Native LLM autonomy tools & command-registry expose full v2.4 surface cleanly', async () => {
    const names = toolsMod.autonomousTools.map((t) => t.meta.name);
    for (const reqName of ['watch_create', 'watch_list', 'watch_toggle', 'watch_delete', 'mission_create', 'mission_list', 'mission_update_state', 'mission_stop', 'set_quiet_hours', 'digest_flush']) {
      assert.ok(names.includes(reqName), `missing tool ${reqName}`);
    }
    const faCmds = registry.telegramMenuCommands('fa').map((c) => c.command);
    for (const c of ['watch', 'mission', 'quiet', 'digest']) {
      assert.ok(faCmds.includes(c), `missing menu command /${c}`);
    }
    assert.ok(!faCmds.includes('heartbeat'), '/heartbeat is admin-only');
    assert.ok(registry.renderCommandsMarkdown(true, true).includes('/heartbeat'));
  });

  await check('Live compiled dist/portable.cjs serves /internal/heartbeat, /hooks/:id, and /admin/api/autonomous with auth', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jinx-v24-http-'));
    const dbFile = path.join(tmpDir, 'jinx.db');
    const secret = 'super-secret-v24-http';
    const hbToken = auto.resolveHeartbeatToken({ WEBHOOK_SECRET: secret });
    assert.ok(hbToken.startsWith('hb_'));
    assert.notEqual(hbToken, secret, 'heartbeat token must be derived, not equal to WEBHOOK_SECRET');

    // Minimal mock Telegram API server so portable.cjs boots in webhook mode offline
    const tgServer = http.createServer((req, res) => {
      req.resume();
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, result: { id: 1, is_bot: true, username: 'mock_jinx_bot' } }));
    });
    await new Promise((r) => tgServer.listen(0, '127.0.0.1', r));
    const tgPort = tgServer.address().port;
    const appPort = 19800 + Math.floor(Math.random() * 900);

    const child = spawn(process.execPath, [path.join(ROOT, 'dist', 'portable.cjs')], {
      cwd: tmpDir,
      env: {
        PATH: process.env.PATH,
        JINX_MCP_OFF: '1',
        BOT_TOKEN: '123456:MOCK_TOKEN',
        JINX_API_KEY: 'sk-mock-key',
        JINX_BASE_URL: `http://127.0.0.1:${tgPort}`,
        JINX_MODEL: 'gpt-4o-mini',
        TELEGRAM_API_BASE: `http://127.0.0.1:${tgPort}`,
        WEBHOOK_SECRET: secret,
        PORTABLE_MODE: 'webhook',
        PORTABLE_WEBHOOK_URL: `http://127.0.0.1:${appPort}/webhook`,
        PORTABLE_PORT: String(appPort),
        JINX_PORTABLE_DB: dbFile,
        JINX_HEARTBEAT_MIN_GAP_MS: '0'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const base = `http://127.0.0.1:${appPort}`;
    try {
      // Wait for /health to come online
      let ready = false;
      for (let i = 0; i < 60; i++) {
        try {
          const r = await fetch(`${base}/health`);
          if (r.ok) { ready = true; break; }
        } catch {}
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.ok(ready, 'compiled portable.cjs did not become healthy in time');

      // 1. /internal/heartbeat auth & live execution
      const r403 = await fetch(`${base}/internal/heartbeat`);
      assert.equal(r403.status, 403);

      const r200 = await fetch(`${base}/internal/heartbeat`, { headers: { 'X-Heartbeat-Token': hbToken } });
      assert.equal(r200.status, 200);
      const j200 = await r200.json();
      assert.equal(j200.ok, true);
      assert.equal(j200.heartbeat, true);
      assert.ok(j200.heartbeatCount >= 1);

      // 2. Seed a webhook watcher directly into the live SQLite DB and test POST /hooks/:id
      const liveDb = new DatabaseSync(dbFile);
      // The bot may still be consuming the accepted webhook on its own connection.
      liveDb.exec('PRAGMA busy_timeout = 5000');
      const postUpdate = body => fetch(base + '/webhook', {
        method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': secret }, body
      });
      assert.equal((await postUpdate('{')).status, 400);
      const payload = JSON.stringify({ update_id: 555, message: { chat: { id: 42, type: 'private' }, text: 'سلام' } });
      liveDb.exec("CREATE TRIGGER reject_test BEFORE INSERT ON do_kv WHEN NEW.k LIKE 'q:%' BEGIN SELECT RAISE(FAIL,'queue unavailable'); END");
      assert.equal((await postUpdate(payload)).status, 500);
      liveDb.exec("DROP TRIGGER reject_test");
      assert.equal((await postUpdate(payload)).status, 200);
      const whId = 'w_http_live_1';
      const whSec = 'whsec_live_test_secret_999';
      const tNow = Math.floor(Date.now() / 1000);
      liveDb.prepare(
        `INSERT INTO watchers (id, user_id, chat_id, name, kind, target_url, condition_expr, prompt_hint, config_json, interval_sec, enabled, next_check_at, webhook_secret, quiet_bypass, created_at, updated_at)
         VALUES (?, 42, 42, 'Live Hook', 'webhook', '', '', '', '{}', 0, 1, 0, ?, 0, ?, ?)`
      ).run(whId, whSec, tNow, tNow);
      liveDb.close();

      const hBody = JSON.stringify({ event: 'deploy_ok', sha: 'deadbeef' });
      const hSig = 'sha256=' + crypto.createHmac('sha256', whSec).update(hBody).digest('hex');

      const h401 = await fetch(`${base}/hooks/${whId}`, { method: 'POST', body: hBody, headers: { 'Content-Type': 'application/json' } });
      assert.equal(h401.status, 401);

      const h202 = await fetch(`${base}/hooks/${whId}`, {
        method: 'POST',
        body: hBody,
        headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': hSig }
      });
      assert.equal(h202.status, 202);
      const hj = await h202.json();
      assert.equal(hj.ok, true);
      assert.equal(hj.queued, true);

      // 3. GET /admin/api/autonomous
      const a403 = await fetch(`${base}/admin/api/autonomous`);
      assert.equal(a403.status, 403);
      const a200 = await fetch(`${base}/admin/api/autonomous?t=${encodeURIComponent(secret)}`);
      assert.equal(a200.status, 200);
      const aj = await a200.json();
      assert.equal(aj.ok, true);
      assert.ok(aj.watchersTotal >= 1);
      assert.ok(aj.heartbeatCount >= 1);
    } finally {
      try { child.kill('SIGTERM'); } catch {}
      await new Promise((r) => tgServer.close(r));
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  });

  console.log('─'.repeat(56));
  if (failed) {
    console.log(`❌ v2.4 autonomous 24/7: ${passed} passed, ${failed} failed`);
    process.exit(1);
  }
  console.log(`✅ v2.4 autonomous 24/7: ${passed}/${passed} checks passed`);
  process.exit(0);
})();

#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
//  Jinx Harness v2.2 — unit tests:
//    • Smart model context window auto-detection (catalog, live /models, overflow learning, override)
//    • Multi-script BPE-aware token estimator (Persian/Latin/Images/Tools/Cost)
//    • Multi-stage intelligent context compaction (Stage 0/1/2/3, atomic tool pairs, LLM & extractive)
//    • Precision per-user hourly token telemetry & Rich HTML report rendering
// ═══════════════════════════════════════════════════════════════════════════
'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (err) {
    failed++;
    console.log('  ✗ ' + name + ' — ' + (err && err.message ? err.message : String(err)));
  }
}

(async () => {
  const modelCtx = await import(pathToFileURL(path.join(ROOT, 'src', 'lib', 'model-context.js')).href);
  const compact = await import(pathToFileURL(path.join(ROOT, 'src', 'lib', 'compact.js')).href);
  const tokens = await import(pathToFileURL(path.join(ROOT, 'src', 'lib', 'tokens.js')).href);
  const { DatabaseSync } = require('node:sqlite');

  function makeTestD1(db) {
    const wrap = (sql, binds = []) => ({
      bind: (...args) => wrap(sql, args),
      first: async () => db.prepare(sql).get(...binds) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...binds) }),
      run: async () => {
        const r = db.prepare(sql).run(...binds);
        return { success: true, meta: { changes: Number(r.changes || 0), last_row_id: Number(r.lastInsertRowid || 0) } };
      }
    });
    return { prepare: (sql) => wrap(sql) };
  }

  // ── 1. Model context window detection ────────────────────────────────────
  console.log('\n── 1. Model Context Auto-Detection');

  await check('detects major model families from catalog accurately', () => {
    modelCtx.resetModelContextCachesForTests();
    assert.equal(modelCtx.resolveModelSpecSync({}, { agent: { model: 'gemini-2.5-pro' } }).contextTokens, 1048576);
    assert.equal(modelCtx.resolveModelSpecSync({}, { agent: { model: 'claude-sonnet-4-5' } }).contextTokens, 200000);
    assert.equal(modelCtx.resolveModelSpecSync({}, { agent: { model: 'gpt-4o-mini' } }).contextTokens, 128000);
    assert.equal(modelCtx.resolveModelSpecSync({}, { agent: { model: 'deepseek-r1' } }).contextTokens, 128000);
    assert.equal(modelCtx.resolveModelSpecSync({}, { agent: { model: 'gpt-4.1' } }).contextTokens, 1047576);
    assert.equal(modelCtx.resolveModelSpecSync({}, { agent: { model: 'llama-3.3-70b' } }).contextTokens, 131072);
    assert.equal(modelCtx.resolveModelSpecSync({}, { agent: { model: 'custom-model-64k' } }).contextTokens, 65536);
  });

  await check('falls back safely to 128000 for unknown tool-capable models', () => {
    modelCtx.resetModelContextCachesForTests();
    const spec = modelCtx.resolveModelSpecSync({}, { agent: { model: 'my-private-finetune-v1' } });
    assert.equal(spec.contextTokens, 128000);
    assert.equal(spec.source, 'fallback');
  });

  await check('explicit JINX_CONTEXT_WINDOW override takes top priority', async () => {
    modelCtx.resetModelContextCachesForTests();
    const spec = await modelCtx.detectModelContext(
      { JINX_CONTEXT_WINDOW: '48000', JINX_MODEL: 'gpt-4o' },
      { agent: { model: 'gpt-4o' } },
      { skipFetch: true }
    );
    assert.equal(spec.contextTokens, 48000);
    assert.equal(spec.source, 'override');
  });

  await check('parses and learns exact context limit from provider overflow errors', () => {
    modelCtx.resetModelContextCachesForTests();
    assert.equal(modelCtx.parseContextLimitFromError("This model's maximum context length is 32768 tokens."), 32768);
    assert.equal(modelCtx.parseContextLimitFromError('prompt is too long: 145000 tokens > 128000 maximum'), 128000);
    assert.equal(modelCtx.parseContextLimitFromError('context_length limit of 65,536 exceeded'), 65536);

    const learned = modelCtx.learnContextFromError('https://api.example.com/v1', 'mystery-llm', 'Error 400: maximum context length is 16384 tokens');
    assert.equal(learned, 16384);
    const spec = modelCtx.resolveModelSpecSync({ JINX_BASE_URL: 'https://api.example.com/v1' }, { agent: { model: 'mystery-llm' } });
    assert.equal(spec.contextTokens, 16384);
    assert.equal(spec.source, 'learned');
  });

  await check('queries live provider /models endpoint and caches context + pricing', async () => {
    modelCtx.resetModelContextCachesForTests();
    const srv = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          data: [
            {
              id: 'acme/super-agent-9',
              context_length: 262144,
              top_provider: { max_completion_tokens: 32768 },
              pricing: { prompt: '0.0000015', completion: '0.000006' }
            }
          ]
        }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    try {
      const spec = await modelCtx.detectModelContext(
        { JINX_BASE_URL: `http://127.0.0.1:${port}/v1`, JINX_API_KEY: 'test-key' },
        { agent: { model: 'acme/super-agent-9' } }
      );
      assert.equal(spec.contextTokens, 262144);
      assert.equal(spec.maxOutputTokens, 32768);
      assert.equal(spec.source, 'provider_api');
      assert.equal(spec.promptCostPer1M, 1.5);
      assert.equal(spec.completionCostPer1M, 6);
    } finally {
      srv.close();
    }
  });

  // ── 2. Multi-script BPE Token Estimation ─────────────────────────────────
  console.log('\n── 2. Multi-Script Token Estimation & Cost');

  await check('estimates Persian text with higher token density than equal-length English', () => {
    const en = 'a'.repeat(1000);
    const fa = 'س'.repeat(1000);
    const enTok = modelCtx.estimateStringTokens(en);
    const faTok = modelCtx.estimateStringTokens(fa);
    assert.ok(faTok > enTok * 1.8, `expected Persian (${faTok}) > 1.8x English (${enTok})`);
  });

  await check('does not over-count base64 data URI images as hundreds of thousands of tokens', () => {
    const fakeB64 = 'A'.repeat(200000);
    const msg = {
      role: 'user',
      content: [
        { type: 'text', text: 'این عکس چیه؟' },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + fakeB64 } }
      ]
    };
    const tok = modelCtx.estimateMessageTokens(msg);
    assert.ok(tok >= 1000 && tok < 1500, `expected image msg ~1110 tokens, got ${tok}`);
  });

  await check('computes USD cost with 75% discount on cached prompt tokens', () => {
    const spec = { promptCostPer1M: 2.0, completionCostPer1M: 8.0 };
    const fullCost = modelCtx.estimateCostUsd(spec, 100000, 10000, 0);
    const cachedCost = modelCtx.estimateCostUsd(spec, 100000, 10000, 80000);
    assert.ok(Math.abs(fullCost - 0.28) < 1e-5, `got ${fullCost}`);
    assert.ok(cachedCost < fullCost, `expected cached ${cachedCost} < full ${fullCost}`);
  });

  // ── 3. Multi-Stage Intelligent Compaction Engine ─────────────────────────
  console.log('\n── 3. Multi-Stage Intelligent Context Compaction');

  await check('Stage 0 (<72%) leaves healthy transcript completely untouched', async () => {
    const msgs = [
      { role: 'system', content: 'You are Jinx.' },
      { role: 'user', content: 'سلام خوبی؟' },
      { role: 'assistant', content: 'سلام! در خدمتم.' }
    ];
    const res = await compact.smartCompactTranscript(msgs, { contextTokens: 128000, maxOutputTokens: 8192 });
    assert.equal(res.compacted, false);
    assert.equal(res.stage, 0);
    assert.equal(msgs.length, 3);
  });

  await check('Stage 1 micro-compaction deduplicates repeated tool outputs, strips reasoning, preserves JSON keys', async () => {
    const hugeJson = JSON.stringify({
      ok: true,
      url: 'https://example.com/report',
      count: 42,
      items: Array.from({ length: 60 }, (_, i) => ({ id: i, title: 'Item ' + i, body: 'x'.repeat(200) }))
    });
    const msgs = [
      { role: 'system', content: 'Root system prompt' },
      { role: 'user', content: 'Fetch the report' },
      { role: 'assistant', content: null, reasoning_details: [{ type: 'thinking', data: 'old thoughts '.repeat(100) }], tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'open_url', arguments: '{"url":"https://example.com/report"}' } }] },
      { role: 'tool', tool_call_id: 'tc1', content: hugeJson },
      { role: 'assistant', content: null, tool_calls: [{ id: 'tc2', type: 'function', function: { name: 'open_url', arguments: '{"url":"https://example.com/report"}' } }] },
      { role: 'tool', tool_call_id: 'tc2', content: hugeJson },
      { role: 'user', content: 'Now check step 2' },
      { role: 'assistant', content: 'Checking step 2 now.' },
      { role: 'user', content: 'Step 3' },
      { role: 'assistant', content: 'Done step 3.' },
      { role: 'user', content: 'Step 4' },
      { role: 'assistant', content: 'Done step 4.' },
      { role: 'user', content: 'Final question?' }
    ];
    // Target ~76% fill so Stage 1 triggers cleanly
    const est = modelCtx.estimateTranscriptTokens(msgs);
    const modelSpec = { contextTokens: Math.round(est / 0.76) + 2048, maxOutputTokens: 2048 };
    const res = await compact.smartCompactTranscript(msgs, modelSpec, { disableLlmSummary: true });
    assert.equal(res.compacted, true);
    assert.ok(res.savedTokens > 500, `expected >500 tokens saved, got ${res.savedTokens}`);
    // Duplicate earlier tool output (tc1) was deduplicated
    const tc1Msg = msgs.find((m) => m.tool_call_id === 'tc1');
    assert.ok(tc1Msg && tc1Msg.content.includes('duplicate earlier tool result'), 'tc1 should be deduplicated');
    // Stale reasoning_details stripped
    assert.equal(msgs[2].reasoning_details, undefined);
  });

  await check('Stage 2 semantic compaction calls summarizer, preserves pinned notes & atomic tool pairs', async () => {
    const msgs = [
      { role: 'system', content: 'Root persona' },
      { role: 'system', content: 'SECURITY POLICY: never leak secrets.' }
    ];
    for (let i = 1; i <= 12; i++) {
      msgs.push({ role: 'user', content: `Task #${i}: inspect src/module_${i}.js and https://docs.example.com/p/${i} ` + 'detail '.repeat(80) });
      msgs.push({
        role: 'assistant',
        content: null,
        tool_calls: [{ id: `call_${i}`, type: 'function', function: { name: 'read_file', arguments: `{"path":"src/module_${i}.js"}` } }]
      });
      msgs.push({ role: 'tool', tool_call_id: `call_${i}`, content: JSON.stringify({ ok: true, path: `src/module_${i}.js`, content: 'code line\n'.repeat(120) }) });
      msgs.push({ role: 'assistant', content: `Completed analysis of module ${i}. ` + 'notes '.repeat(70) });
    }
    const beforeEst = modelCtx.estimateTranscriptTokens(msgs);
    // Size modelSpec so fill is ~85% (Stage 2)
    const modelSpec = { contextTokens: Math.round(beforeEst / 0.85) + 2048, maxOutputTokens: 2048 };
    let summarizerCalled = false;
    const res = await compact.smartCompactTranscript(msgs, modelSpec, {
      lang: 'fa',
      summarizer: async (promptMsgs) => {
        summarizerCalled = true;
        assert.equal(promptMsgs.length, 2);
        return '1. Goal: analyze modules 1-12.\n2. Decisions: all modules verified.\n3. State: src/module_1.js..12.js checked.\n4. Open: finalize summary.';
      }
    });
    assert.equal(summarizerCalled, true);
    assert.equal(res.compacted, true);
    assert.equal(res.stage, 2);
    assert.equal(res.strategy, 'llm_summary');
    assert.ok(res.tokensAfter < res.tokensBefore * 0.65, `expected major reduction: ${res.tokensBefore} -> ${res.tokensAfter}`);
    // Root system prompt, checkpoint, and pinned security note all preserved
    assert.equal(msgs[0].content, 'Root persona');
    assert.ok(msgs.some((m) => m.role === 'system' && m.content.includes('[CONTEXT CHECKPOINT #1')));
    assert.ok(msgs.some((m) => m.role === 'system' && m.content.includes('SECURITY POLICY')));
    // Zero orphaned tool messages (every tool message immediately follows its assistant tool_calls)
    for (let i = 0; i < msgs.length; i++) {
      if (msgs[i].role === 'tool') {
        let j = i - 1;
        while (j >= 0 && msgs[j].role === 'tool') j--;
        assert.ok(j >= 0 && msgs[j].role === 'assistant' && Array.isArray(msgs[j].tool_calls), 'no orphaned tool message');
      }
    }
  });

  await check('Stage 2 seamlessly falls back to extractive checkpoint if LLM summarizer fails', async () => {
    const msgs = [{ role: 'system', content: 'Root' }];
    for (let i = 1; i <= 10; i++) {
      msgs.push({ role: 'user', content: `Check https://api.site.org/v${i} and src/app/file_${i}.js ` + 'data '.repeat(120) });
      msgs.push({ role: 'assistant', content: `Result for v${i} is ready. ` + 'summary '.repeat(120) });
    }
    const beforeEst = modelCtx.estimateTranscriptTokens(msgs);
    const modelSpec = { contextTokens: Math.round(beforeEst / 0.86) + 2048, maxOutputTokens: 2048 };
    const res = await compact.smartCompactTranscript(msgs, modelSpec, {
      summarizer: async () => { throw new Error('Simulated LLM timeout'); }
    });
    assert.equal(res.compacted, true);
    assert.equal(res.strategy, 'extractive');
    const cp = msgs.find((m) => compact.isCheckpointMessage(m));
    assert.ok(cp, 'extractive checkpoint created');
    assert.ok(cp.content.includes('https://api.site.org/v1'), 'URLs preserved in extractive checkpoint');
    assert.ok(cp.content.includes('src/app/file_1.js'), 'file paths preserved in extractive checkpoint');
  });

  await check('Stage 3 emergency overflow compaction brings critical transcript safely under budget', async () => {
    const msgs = [{ role: 'system', content: 'Root' }];
    for (let i = 1; i <= 15; i++) {
      msgs.push({ role: 'user', content: `Turn ${i}: ` + 'متن فارسی طولانی برای تست فشرده‌سازی اضطراری '.repeat(40) });
      msgs.push({ role: 'assistant', content: `پاسخ ${i}: ` + 'توضیحات مفصل و کامل '.repeat(40) });
    }
    const modelSpec = { contextTokens: 8192, maxOutputTokens: 1024 };
    const res = await compact.smartCompactTranscript(msgs, modelSpec, { forceStage: 3, disableLlmSummary: true });
    assert.equal(res.compacted, true);
    assert.equal(res.stage, 3);
    assert.ok(res.tokensAfter < res.tokensBefore * 0.45, `expected sharp drop: ${res.tokensBefore} -> ${res.tokensAfter}`);
    assert.ok(res.tokensAfter < 8192, `expected under 8192 limit, got ${res.tokensAfter}`);
  });

  // ── 4. Precision Hourly Telemetry & Rich Reports (real SQLite DB) ────────
  console.log('\n── 4. Precision Per-User Hourly Telemetry & Rich Reports');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jinx-tok-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = new DatabaseSync(dbPath);
  db.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0001_init.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0005_tokens_analytics.sql'), 'utf8'));
  const env = { DB: makeTestD1(db), TIMEZONE: 'Asia/Tehran', JINX_MODEL: 'gpt-4o' };

  try {
    const baseTs = Math.floor(Date.now() / 1000);
    // Seed users
    await env.DB.prepare('INSERT INTO users (user_id, first_name, username, first_seen, last_seen, msg_count) VALUES (?, ?, ?, ?, ?, ?)').bind(101, 'Ali', 'ali_dev', baseTs - 7200, baseTs, 15).run();
    await env.DB.prepare('INSERT INTO users (user_id, first_name, username, first_seen, last_seen, msg_count) VALUES (?, ?, ?, ?, ?, ?)').bind(202, 'Sara', 'sara_ai', baseTs - 7200, baseTs, 8).run();

    await check('records exact API usage + cached + reasoning + cost across multiple hours and users', async () => {
      const spec4o = modelCtx.resolveModelSpecSync({}, { agent: { model: 'gpt-4o' } });
      // User 101 — 2 calls in current hour, 1 heavier call 3 hours ago
      await tokens.recordTokenUsage(env, {
        ts: baseTs - 300,
        userId: 101,
        chatId: 101,
        model: 'gpt-4o',
        modelSpec: spec4o,
        source: 'private',
        usage: { prompt_tokens: 4000, completion_tokens: 1000, prompt_tokens_details: { cached_tokens: 1500 }, completion_tokens_details: { reasoning_tokens: 200 } },
        contextTokens: 4000,
        contextLimit: 128000
      });
      await tokens.recordTokenUsage(env, {
        ts: baseTs - 120,
        userId: 101,
        chatId: 101,
        model: 'gpt-4o',
        modelSpec: spec4o,
        source: 'private',
        usage: { prompt_tokens: 6000, completion_tokens: 1500 },
        contextTokens: 6000,
        contextLimit: 128000
      });
      await tokens.recordTokenUsage(env, {
        ts: baseTs - 3 * 3600,
        userId: 101,
        chatId: 101,
        model: 'deepseek-r1',
        modelSpec: modelCtx.resolveModelSpecSync({}, { agent: { model: 'deepseek-r1' } }),
        source: 'subagent',
        usage: { prompt_tokens: 25000, completion_tokens: 5000 },
        contextTokens: 25000,
        contextLimit: 128000
      });
      // User 202 — estimated fallback (no usage object)
      await tokens.recordTokenUsage(env, {
        ts: baseTs - 600,
        userId: 202,
        chatId: 202,
        model: 'gpt-4o-mini',
        modelSpec: modelCtx.resolveModelSpecSync({}, { agent: { model: 'gpt-4o-mini' } }),
        source: 'private',
        usage: null,
        estimatedPrompt: 2000,
        estimatedCompletion: 500,
        contextTokens: 2000,
        contextLimit: 128000
      });

      await tokens.recordCompactionEvent(env, {
        ts: baseTs - 180,
        chatId: 101,
        userId: 101,
        model: 'gpt-4o',
        stage: 2,
        strategy: 'llm_summary',
        tokensBefore: 104000,
        tokensAfter: 32000,
        contextLimit: 128000,
        fillPctBefore: 86.2,
        messagesCompacted: 18
      });

      const u101 = await tokens.queryUserTokenStats(env, { userId: 101, chatId: 101, range: '24h', nowTs: baseTs });
      assert.equal(u101.totals.calls, 3);
      assert.equal(u101.totals.prompt, 35000);
      assert.equal(u101.totals.completion, 7500);
      assert.equal(u101.totals.cached, 1500);
      assert.equal(u101.totals.reasoning, 200);
      assert.equal(u101.totals.total, 42500);
      assert.equal(u101.models.length, 2);
      assert.equal(u101.compactions.count, 1);
      assert.equal(u101.compactions.savedTokens, 72000);
      assert.ok(u101.peakHour && u101.peakHour.total === 30000, 'peak hour accurately identified');

      const u202 = await tokens.queryUserTokenStats(env, { userId: 202, chatId: 202, range: '24h', nowTs: baseTs });
      assert.equal(u202.totals.total, 2500);
      assert.equal(u202.totals.estimatedCalls, 1);
    });

    await check('renders professional Telegram Rich HTML & fallback reports with hourly table and context gauge', async () => {
      const rep = await tokens.renderUserTokensReport(env, {
        userId: 101,
        chatId: 101,
        range: '24h',
        fa: true,
        includeCompactBtn: true
      });
      assert.ok(rep.richHtml.includes('<table bordered striped compact>'), 'rich report uses Bot API 10.3 tables');
      assert.ok(rep.richHtml.includes('<details'), 'rich report uses collapsible details');
      assert.ok(rep.richHtml.includes('42,500'), 'rich report displays exact token count');
      assert.ok(rep.richHtml.includes('128,000'), 'rich report displays detected context limit');
      assert.ok(rep.richHtml.includes('llm_summary'), 'rich report includes compaction history');
      assert.ok(rep.fallbackHtml.includes('<blockquote expandable>'), 'fallback HTML includes expandable hourly breakdown');
      assert.ok(rep.replyMarkup.inline_keyboard.length >= 2, 'interactive range + compact buttons present');
    });

    await check('renders admin multi-user leaderboard sorted by consumption with per-user drilldown buttons', async () => {
      const adminRep = await tokens.renderAdminTokensReport(env, { range: '24h', fa: true });
      assert.equal(adminRep.leaderboard.users.length, 2);
      assert.equal(adminRep.leaderboard.users[0].userId, 101);
      assert.equal(adminRep.leaderboard.users[1].userId, 202);
      assert.ok(adminRep.richHtml.includes('Ali') && adminRep.richHtml.includes('Sara'));
      assert.ok(adminRep.replyMarkup.inline_keyboard.some((row) => row.some((b) => b.callback_data === 'a:utok:101:24h')));
    });

    await check('compactStoredChatHistory compacts older SQLite messages into a single checkpoint row', async () => {
      for (let i = 1; i <= 12; i++) {
        await env.DB.prepare('INSERT INTO messages (chat_id, user_id, role, content, ts) VALUES (?, ?, ?, ?, ?)').bind(
          555,
          101,
          i % 2 ? 'user' : 'assistant',
          `Message #${i} discussing https://example.com/doc/${i} and src/core/engine.js ` + 'content '.repeat(60),
          baseTs - (20 - i) * 60
        ).run();
      }
      const res = await compact.compactStoredChatHistory(env, 555, { contextTokens: 128000 }, { disableLlmSummary: true });
      assert.equal(res.compacted, true);
      assert.ok(res.messagesCompacted >= 8);
      assert.ok(res.savedTokens > 0);
      const afterCount = await env.DB.prepare('SELECT COUNT(*) c FROM messages WHERE chat_id = 555').first();
      assert.equal(afterCount.c, res.keptRecent + 1);
    });
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log('\n' + '─'.repeat(56));
  if (failed) {
    console.log(`❌ ${passed} passed, ${failed} failed`);
    process.exit(1);
  } else {
    console.log(`✅ token telemetry & smart compaction: ${passed}/${passed} checks passed`);
  }
})();

#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push({ name, fn }); }

(async () => {
  const guardMod = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'ai', 'guard.js')).href);
  const {
    DELIVERY_GRACE_TOOLS,
    checkCompletionGate,
    classifyProviderError,
    createDraftController,
    createLoopGuard,
    detectLeakedToolPayload,
    diagnoseToolArgsError,
    extractInlineToolCalls,
    findBalancedJsonEnd,
    isBookkeepingTurn,
    isPrematureWorkingPromise,
    stripLeakedToolTail
  } = guardMod;

  const ALLOWED = new Set(['project_create', 'write_files', 'edit_files', 'check_syntax', 'export_project', 'web_search']);

  test('findBalancedJsonEnd handles nested braces and escaped quotes', () => {
    const s = '{"a":"hello \\"}\\" world","b":{"c":[1,2,3]}} trailing';
    const end = findBalancedJsonEnd(s, 0);
    assert.equal(s.slice(0, end), '{"a":"hello \\"}\\" world","b":{"c":[1,2,3]}}');
    assert.equal(findBalancedJsonEnd('{"a":"unclosed', 0), -1);
  });

  test('extractInlineToolCalls salvages complete bare inline tool call in Persian prose', () => {
    const raw = 'الان فایل اصلی را می‌سازم.{"name":"write_files","arguments":{"files":[{"path":"index.html","content":"<h1>سلام</h1>"}]}}';
    const res = extractInlineToolCalls(raw, ALLOWED);
    assert.equal(res.calls.length, 1);
    assert.equal(res.calls[0].function.name, 'write_files');
    const parsedArgs = JSON.parse(res.calls[0].function.arguments);
    assert.equal(parsedArgs.files[0].path, 'index.html');
    assert.equal(res.cleanText, 'الان فایل اصلی را می‌سازم.');
    assert.equal(res.truncatedTool, null);
    assert.equal(res.hasLeakedToolPayload, false);
  });

  test('extractInlineToolCalls salvages <tool_call> XML-wrapped JSON cleanly', () => {
    const raw = 'شروع می‌کنیم:\n<tool_call>\n{"name":"project_create","arguments":{"name":"madar-studio","description":"Demo"}}\n</tool_call>';
    const res = extractInlineToolCalls(raw, ALLOWED);
    assert.equal(res.calls.length, 1);
    assert.equal(res.calls[0].function.name, 'project_create');
    assert.equal(res.cleanText, 'شروع می‌کنیم:');
    assert.equal(res.hasLeakedToolPayload, false);
  });

  test('extractInlineToolCalls ignores JSON examples for non-allowed tool names', () => {
    const raw = 'نمونه خروجی API شما:\n{"name":"not_a_real_tool","arguments":{"foo":1}}';
    const res = extractInlineToolCalls(raw, ALLOWED);
    assert.equal(res.calls.length, 0);
    assert.equal(res.hasLeakedToolPayload, false);
  });

  test('extractInlineToolCalls & stripLeakedToolTail catch live truncated write_files leak', () => {
    const liveLeak =
      'الان دارم اسکلت و هویت بصری را می‌نویسم؛ خروجی کاملاً آفلاین است.' +
      '{"name":"write_files","arguments":{"files":[{"path":"index.html","content":"<!DOCTYPE html>\\n<html lang=\\"fa\\" dir=\\"rtl\\">\\n<head>';
    const res = extractInlineToolCalls(liveLeak, ALLOWED);
    assert.equal(res.calls.length, 0);
    assert.equal(res.truncatedTool, 'write_files');
    assert.equal(res.hasLeakedToolPayload, true);

    const stripped = stripLeakedToolTail(liveLeak, ALLOWED);
    assert.equal(stripped, 'الان دارم اسکلت و هویت بصری را می‌نویسم؛ خروجی کاملاً آفلاین است.');
    assert.equal(stripped.includes('write_files'), false);
  });

  test('detectLeakedToolPayload catches raw JSON-escaped HTML fragment spam', () => {
    const spamChunk =
      'hidden>در این دسته هنوز پروژه‌ای نیست.</p>\\n      </div>\\n    </section>\\n\\n    ' +
      '<section class=\\"section services\\" id=\\"services\\" aria-labelledby=\\"services-title\\">\\n      ' +
      '<div class=\\"container services-layout\\">\\n        <div class=\\"services-sticky reveal\\">' +
      '<p class=\\"section-kicker\\"><span>۰۰۲</span>چه کار می‌کنیم</p></div>\\n      </div>\\n    </section>';
    const det = detectLeakedToolPayload(spamChunk, ALLOWED);
    assert.equal(det.leaked, true);
    assert.equal(det.reason, 'escaped_json_fragment');
    assert.equal(stripLeakedToolTail(spamChunk, ALLOWED), '');
  });

  test('detectLeakedToolPayload does NOT false-positive on normal Markdown HTML code fences', () => {
    const normalReply =
      'این یک نمونه ساده HTML است:\n\n```html\n<!DOCTYPE html>\n<html lang="fa" dir="rtl">\n<head><title>تست</title></head>\n<body><section class="hero"><h1>سلام</h1></section></body>\n</html>\n```\n\nموفق باشی!';
    const det = detectLeakedToolPayload(normalReply, ALLOWED);
    assert.equal(det.leaked, false);
  });

  test('diagnoseToolArgsError provides split-file recovery instructions for truncated write_files', () => {
    const broken = '{"files":[{"path":"index.html","content":"<!DOCTYPE html>' + 'x'.repeat(3000);
    const diag = diagnoseToolArgsError('write_files', broken, 'length');
    assert.equal(diag.ok, false);
    assert.equal(diag.truncated, true);
    assert.match(diag.error, /ONE concise, complete file per write_files call/i);
    assert.match(diag.error, /index\.html/i);

    const okDiag = diagnoseToolArgsError('write_files', '{"files":[{"path":"a.js","content":"1"}]}', 'tool_calls');
    assert.equal(okDiag.ok, true);
    assert.equal(okDiag.args.files[0].path, 'a.js');
  });

  test('isPrematureWorkingPromise catches empty "I am building it now" exits without false positives', () => {
    assert.equal(
      isPrematureWorkingPromise(
        'هنوز خروجی قابل‌تحویلی نداری؛ الان دارم کاملش می‌کنم؛ تا ZIP واقعی تست و ارسال نشود، کار تمام‌شده حساب نمی‌شود.',
        { userText: 'خب چیشده', hadDeliveryTool: false }
      ),
      true
    );
    assert.equal(
      isPrematureWorkingPromise(
        'الان پروژه را از حالت نیمه‌کاره خارج کردم و در حال نوشتن نسخهٔ کامل هستم؛ خروجی شامل فایل‌های واقعی و ZIP خواهد بود.',
        { userText: 'یک سایت خیلی خفن در یک فایل zip برام بنویس.', hadDeliveryTool: false }
      ),
      true
    );
    // Must NOT trigger if a delivery tool already succeeded
    assert.equal(
      isPrematureWorkingPromise(
        'الان دارم کاملش می‌کنم.',
        { userText: 'سایت رو بفرست', hadDeliveryTool: true }
      ),
      false
    );
    // Must NOT trigger on real quota/API error replies
    assert.equal(
      isPrematureWorkingPromise(
        'خطای 429 rate limit رخ داد و در حال نوشتن متوقف شد.',
        { userText: 'خب چیشد', hadDeliveryTool: false }
      ),
      false
    );
  });

  test('createDraftController strictly serializes updates, deduplicates statuses, and blocks post-close races', async () => {
    const events = [];
    const ctrl = createDraftController({
      enabled: true,
      minStatusGapMs: 1000,
      sendStatusFn: async (slot, text) => {
        events.push(`start:status:${text}`);
        await new Promise((r) => setTimeout(r, 25));
        events.push(`end:status:${text}`);
      },
      sendPartialFn: async (text) => {
        events.push(`start:partial:${text}`);
        await new Promise((r) => setTimeout(r, 15));
        events.push(`end:partial:${text}`);
      }
    });

    // Fire concurrently (simulating unawaited callbacks)
    const p1 = ctrl.pushStatus('status.thinking', 'Thinking…', { force: true });
    // Duplicate status right after should be deduplicated
    const pDup = ctrl.pushStatus('status.thinking', 'Thinking…');
    // Rapid sub-status right after should be suppressed
    const pSub = ctrl.pushStatus('status.work', 'Sub status', { fromSubStatus: true });
    // Partial right after should wait for p1 to finish (strict FIFO!)
    const p2 = ctrl.pushPartial('سلام دنیا');

    await Promise.all([p1, pDup, pSub, p2]);
    assert.deepEqual(events, [
      'start:status:Thinking…',
      'end:status:Thinking…',
      'start:partial:سلام دنیا',
      'end:partial:سلام دنیا'
    ]);
    assert.equal(ctrl.isShown(), true);

    // Close before final delivery — any subsequent draft pushes must be completely ignored
    await ctrl.close();
    assert.equal(ctrl.isClosed(), true);
    await ctrl.pushPartial('stale after delivery');
    await ctrl.pushStatus('status.work', 'stale status', { force: true });
    assert.equal(events.length, 4);
  });

  test('isBookkeepingTurn credits planning/skill discovery turns without crediting coding or delivery turns', () => {
    assert.equal(isBookkeepingTurn([{ function: { name: 'search_skills' } }, { function: { name: 'load_skill' } }]), true);
    assert.equal(isBookkeepingTurn([{ function: { name: 'plan' } }, { function: { name: 'update_plan' } }]), true);
    assert.equal(isBookkeepingTurn([{ function: { name: 'load_skill' } }, { function: { name: 'write_files' } }]), false);
    assert.equal(isBookkeepingTurn([{ function: { name: 'export_project' } }]), false);
    assert.equal(isBookkeepingTurn([]), false);
    assert.equal(DELIVERY_GRACE_TOOLS.has('export_project'), true);
    assert.equal(DELIVERY_GRACE_TOOLS.has('send_file'), true);
    assert.equal(DELIVERY_GRACE_TOOLS.has('write_files'), false);
  });

  test('checkCompletionGate blocks unexported workspace ZIP exits and passes through after export', () => {
    const blocked = checkCompletionGate({
      content: 'سایت سامانیک کامل ساخته شد و فایل‌ها آماده‌اند.',
      userText: 'یک سایت حرفه ای برای معرفی smnic.ir بساز و در یک فایل زیپ بهم تحویلش بده.',
      createdProject: true,
      wroteWorkspaceFiles: true,
      deliveredViaTool: false
    });
    assert.equal(blocked.block, true);
    assert.equal(blocked.reason, 'unexported_workspace');
    assert.match(blocked.nudge, /export_project/);

    const allowed = checkCompletionGate({
      content: 'فایل ZIP سایت سامانیک ارسال شد.',
      userText: 'یک سایت حرفه ای برای معرفی smnic.ir بساز و در یک فایل زیپ بهم تحویلش بده.',
      createdProject: true,
      wroteWorkspaceFiles: true,
      deliveredViaTool: true
    });
    assert.equal(allowed.block, false);
  });

  test('checkCompletionGate blocks empty-project "say continue" exits and lets real quota errors pass', () => {
    const blocked = checkCompletionGate({
      content: 'پروژه خالی را ساختم؛ بودجهٔ ابزار تمام شد. فقط بنویس «ادامه بده» تا شروع کنم.',
      userText: 'یک سایت حرفه ای برای smnic.ir بساز در فایل زیپ تحویل بده',
      createdProject: true,
      wroteWorkspaceFiles: false,
      deliveredViaTool: false
    });
    assert.equal(blocked.block, true);
    assert.equal(blocked.reason, 'empty_project_promise');

    const quotaPass = checkCompletionGate({
      content: 'خطای 429 insufficient_quota رخ داد. لطفاً مدل را تغییر دهید.',
      userText: 'یک سایت در فایل زیپ بساز',
      createdProject: true,
      wroteWorkspaceFiles: true,
      deliveredViaTool: false
    });
    assert.equal(quotaPass.block, false);
  });

  test('classifyProviderError distinguishes hard 429 quota from transient 429 rate-limit, 401 auth, and 503 network errors', () => {
    const quota = classifyProviderError(
      new Error('AI provider error 429: {"error":{"type":"insufficient_quota","message":"Your free usage is used up. Resets at 2026-12-12T00:00:00Z"}}')
    );
    assert.equal(quota.kind, 'quota');
    assert.equal(quota.retriable, false);
    assert.match(quota.userFa, /سهمیه/);
    assert.match(quota.resetHint, /2026-12-12/);

    const rateLim = classifyProviderError(new Error('AI provider error 429: Too many requests, please slow down'));
    assert.equal(rateLim.kind, 'rate_limit');
    assert.equal(rateLim.retriable, true);

    const auth = classifyProviderError(new Error('AI provider error 401: Incorrect API key provided'));
    assert.equal(auth.kind, 'auth');
    assert.equal(auth.retriable, false);

    const net = classifyProviderError(new Error('AI provider error 503: Upstream gateway timeout'));
    assert.equal(net.kind, 'transient');
    assert.equal(net.retriable, true);
  });

  test('createLoopGuard detects 3x identical repeats, 4x failure thrashing, and verifies real forward progress', () => {
    const g1 = createLoopGuard();
    g1.record('project_create', '{"name":"smnic"}', true);
    g1.record('write_files', '{"files":[{"path":"index.html"}]}', true);
    assert.equal(g1.checkStuck().stuck, false);
    assert.equal(g1.hasRecentProgress(), true);

    const g2 = createLoopGuard();
    g2.record('open_url', '{"url":"https://smnic.ir"}', true);
    g2.record('open_url', '{"url":"https://smnic.ir"}', true);
    g2.record('open_url', '{"url":"https://smnic.ir"}', true);
    const rep = g2.checkStuck();
    assert.equal(rep.stuck, true);
    assert.equal(rep.reason, 'identical_repeat');
    assert.equal(g2.hasRecentProgress(), false);

    const g3 = createLoopGuard();
    g3.record('write_files', '{"a":1}', false);
    g3.record('write_files', '{"a":2}', false);
    g3.record('write_files', '{"a":3}', false);
    g3.record('write_files', '{"a":4}', false);
    const thrash = g3.checkStuck();
    assert.equal(thrash.stuck, true);
    assert.equal(thrash.reason, 'failure_thrash');
    assert.equal(g3.hasRecentProgress(), false);
  });

  for (const t of queue) {
    try {
      await t.fn();
      passed++;
      console.log(' ✓ ' + t.name);
    } catch (e) {
      failed++;
      console.log(' ✗ ' + t.name + '\n   ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n   ') : String(e)));
    }
  }

  console.log('─'.repeat(50));
  if (failed) {
    console.log(`❌ ${passed}/${passed + failed} checks passed (${failed} failed)`);
    process.exitCode = 1;
  } else {
    console.log(`✅ ${passed}/${passed} checks passed`);
  }
})();

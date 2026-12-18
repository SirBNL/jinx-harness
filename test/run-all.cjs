#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
//  Jinx Harness v2.1 — test runner
//    1. static checks   (syntax of every .cjs/.js file, bundle patches present)
//    2. unit tests      (MCP bridge: 38 checks — offline mocks)
//    3. unit v2.1       (self-connect, permission gate, OAuth: 43 checks)
//    4. E2E             (full loop: Telegram → agent → MCP → answer +
//                        agent-driven connect with permission + OAuth login)
//
//  Usage: node test/run-all.cjs        (alias: npm test)
// ═══════════════════════════════════════════════════════════════════════════
'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const sections = [];
let failed = 0;

function run(name, cmd, { timeoutMs = 180_000 } = {}) {
  const r = spawnSync(process.execPath, cmd, { cwd: ROOT, timeout: timeoutMs, encoding: 'utf8' });
  const out = (r.stdout || '') + (r.stderr || '');
  const ok = r.status === 0 && !r.signal;
  sections.push({ name, ok, out });
  if (!ok) failed++;
  return ok;
}

console.log('🧪 Jinx Harness v2.6.0 — full test suite\n' + '═'.repeat(56));

// 1. static syntax checks
const files = ['app.js', 'check.js', 'gateway.cjs', 'mcp-bridge.cjs', 'mcp-oauth.cjs', 'setup-server.cjs', 'fetch-shim.cjs',
  'test/mock-mcp-server.cjs', 'test/mock-telegram.cjs', 'test/mock-llm.cjs',
  'test/mock-telegram-sec.cjs', 'test/mock-llm-sec.cjs',
  'test/unit-bridge.cjs', 'test/unit-v21.cjs', 'test/unit-sec.cjs', 'test/unit-tokens-compact.cjs', 'test/unit-v23-arch.cjs', 'test/unit-v24-autonomous.cjs', 'test/unit-v25-skills-coding.cjs', 'test/unit-agent-guard.cjs', 'test/unit-knowledge.cjs', 'test/unit-scheduler.mjs', 'test/e2e.cjs', 'test/e2e-sec.cjs', 'dist/portable.cjs'];
let staticOk = true;
for (const f of files) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) { console.log('  ✗ missing: ' + f); staticOk = false; continue; }
  const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
  if (r.status !== 0) { console.log('  ✗ syntax error: ' + f + '\n' + (r.stderr || '').slice(0, 300)); staticOk = false; }
}
// bundle must carry the MCP hook v2 + the v2.1 engine patches
const bundle = fs.readFileSync(path.join(ROOT, 'dist', 'portable.cjs'), 'utf8');
const wired = bundle.includes('mcp-bridge.cjs").install') && bundle.includes('requestApproval: (c, n, a)') && bundle.includes('repairToolHistory');
if (!wired) { console.log('  ✗ dist/portable.cjs is not v2.1-patched (hook/OAuth route/tool-history fix missing?)'); staticOk = false; }
// bundle must carry the v2.1.1 security patches (channel-ownership enforcement)
const secWired = bundle.includes('JINX_ADMIN_ALL_CHATS') && bundle.includes('liveAuthorityStillValid') && bundle.includes('sec_channel_owner_unchanged');
if (!secWired) { console.log('  ✗ dist/portable.cjs is missing the v2.1.1 security patches (admin god-bypass / live ACL re-verification / ownership takeover guard)'); staticOk = false; }
// bundle must carry v2.2 token telemetry + model-aware smart compaction
const tokWired = bundle.includes('detectModelContext') && bundle.includes('smartCompactTranscript') && bundle.includes('renderUserTokensReport');
if (!tokWired) { console.log('  ✗ dist/portable.cjs is missing v2.2 token telemetry / smart compaction modules'); staticOk = false; }
// bundle must carry v2.3 core architecture + power-user suite
const v23Wired = bundle.includes('evaluateAccess') && bundle.includes('redactSecrets') && bundle.includes('runDoctorDiagnostics') && bundle.includes('exportChatHistory') && bundle.includes('telegramMenuCommands');
if (!v23Wired) { console.log('  ✗ dist/portable.cjs is missing v2.3 architecture / productivity modules'); staticOk = false; }
// bundle must carry v2.4 24/7 proactive autonomous engine (watchers, webhooks, missions, heartbeat)
const v24Wired = bundle.includes('autonomousTick') && bundle.includes('/internal/heartbeat') && bundle.includes('ingestWebhook') && bundle.includes('watch_create') && bundle.includes('mission_create');
if (!v24Wired) { console.log('  ✗ dist/portable.cjs is missing v2.4 24/7 proactive autonomous engine modules'); staticOk = false; }
// bundle must carry v2.5 Principal skills, official GitHub skill installer, IDE coding tools, and agent stream/tool guards
const v25Wired = bundle.includes('installSkillFromGitHub') && bundle.includes('auditSkillSafety') && bundle.includes('read_skill_resource') && bundle.includes('check_syntax') && bundle.includes('project_symbols') && bundle.includes('project_snapshot') && bundle.includes('project_rollback') && bundle.includes('extractInlineToolCalls') && bundle.includes('createDraftController') && bundle.includes('diagnoseToolArgsError') && bundle.includes('checkCompletionGate') && bundle.includes('classifyProviderError') && bundle.includes('createLoopGuard') && bundle.includes('isBookkeepingTurn') && bundle.includes('searchKnowledge') && bundle.includes('ingestDocument') && bundle.includes('kb_chunks_fts');
if (!v25Wired) { console.log('  ✗ dist/portable.cjs is missing v2.5/v2.6 skills / IDE coding / agent guard / Second-Brain KB modules'); staticOk = false; }
if (!['0008_task_claims.sql', 'runDueTasks', 'handleRemind', 'handleTaskCallback'].every(s => bundle.includes(s))) {
  console.log('  ✗ dist/portable.cjs is missing scheduler support. Run npm run build.');
  staticOk = false;
}
sections.push({ name: 'static: syntax + bundle wiring', ok: staticOk, out: '' });
if (!staticOk) failed++;
console.log((staticOk ? ' ✓' : ' ✗') + ' static: syntax (' + files.length + ' files) + bundle v2.6 wiring');

// 2. unit tests
console.log('\n── unit (MCP bridge) ' + '─'.repeat(34));
const unitOk = run('unit', ['test/unit-bridge.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 3. unit v2.1 (connect / permission / OAuth)
console.log('\n── unit v2.1 (connect • permission • OAuth) ' + '─'.repeat(12));
const unit21Ok = run('unit-v21', ['test/unit-v21.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 3b. unit 2.1.1 (channel-ownership security)
console.log('\n── unit sec (channel-ownership ACL) ' + '─'.repeat(19));
const unitSecOk = run('unit-sec', ['test/unit-sec.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 3c. unit v2.2 (token telemetry + intelligent context compaction)
console.log('\n── unit tok (token telemetry • smart compaction) ' + '─'.repeat(7));
const unitTokOk = run('unit-tokens-compact', ['test/unit-tokens-compact.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 3d. unit v2.3 (core architecture • prefs • export • undo • pins • doctor)
console.log('\n── unit v2.3 (core arch • export • pins • doctor) ' + '─'.repeat(6));
const unitV23Ok = run('unit-v23-arch', ['test/unit-v23-arch.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 3e. unit v2.4 (24/7 proactive autonomy • watchers • webhooks • missions • heartbeat)
console.log('\n── unit v2.4 (24/7 autonomy • watchers • webhooks) ' + '─'.repeat(5));
const unitV24Ok = run('unit-v24-autonomous', ['test/unit-v24-autonomous.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 3f. unit v2.5 (32 engineered skills • GitHub installer • IDE coding workspace)
console.log('\n── unit v2.5 (skills • GitHub installer • IDE coding) ' + '─'.repeat(2));
const unitV25Ok = run('unit-v25-skills-coding', ['test/unit-v25-skills-coding.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 3g. unit guard (inline tool salvage • leak prevention • truncation recovery • draft serialization)
console.log('\n── unit guard (tool salvage • leak guard • draft queue) ' + '─'.repeat(1));
const unitGuardOk = run('unit-agent-guard', ['test/unit-agent-guard.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 3h. unit knowledge (Second-Brain SQLite FTS5 + fuzzy + bilingual concept vector + PDF/DOCX/XLSX/PPTX)
console.log('\n── unit kb (Second-Brain FTS5 • fuzzy • concept vector) ' + '─'.repeat(1));
const unitKbOk = run('unit-knowledge', ['test/unit-knowledge.cjs']);
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

const sharedOk = run('shared hosting', ['test/unit-shared.mjs']);
console.log(sections.at(-1).out);

const schedulerOk = run('scheduler', ['--test', 'test/unit-scheduler.mjs']);
console.log('\n── scheduler ──────────────────────────────────────');
console.log(sections.at(-1).out.split('\n').filter(line => !line.includes('[portable] migration')).join('\n'));

const deliveryOk = run("telegram-delivery", ["--test", "test/telegram-delivery.mjs"]);
console.log(sections.at(-1).out.split("\n").filter(line => !line.includes("[portable] migration")).join("\n"));

// 4. E2E
console.log('\n── end-to-end (Telegram → agent → MCP → answer → OAuth connect) ' + '─'.repeat(4));
const e2eOk = run('e2e', ['test/e2e.cjs'], { timeoutMs: 360_000 });
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// 4b. security E2E (the channel-ownership incident regression)
console.log('\n── security E2E (channel ownership — incident regression) ' + '─'.repeat(1));
const e2eSecOk = run('e2e-sec', ['test/e2e-sec.cjs'], { timeoutMs: 360_000 });
for (const line of (sections[sections.length - 1].out || '').split('\n')) {
  if (/^[ ✓✗]|✅|❌|─{10,}/.test(line)) console.log(line.replace(/\u001b\[[0-9;]*m/g, ''));
}

// report
console.log('\n' + '═'.repeat(56));
console.log('  telegram delivery … ' + (deliveryOk ? '✓' : '✗'));
console.log('  scheduler … ' + (schedulerOk ? '✓' : '✗'));
console.log('  shared … ' + (sharedOk ? '✓' : '✗'));
console.log('  static … ' + (sections[0].ok ? '✓' : '✗'));
console.log('  unit  … ' + (unitOk ? '✓ (38 checks)' : '✗'));
console.log('  v2.1  … ' + (unit21Ok ? '✓ (43 checks)' : '✗'));
console.log('  sec   … ' + (unitSecOk ? '✓ (44 checks)' : '✗'));
console.log('  tok   … ' + (unitTokOk ? '✓ (17 checks)' : '✗'));
console.log('  v2.3  … ' + (unitV23Ok ? '✓ (11 checks)' : '✗'));
console.log('  v2.4  … ' + (unitV24Ok ? '✓ (17 checks)' : '✗'));
console.log('  v2.5  … ' + (unitV25Ok ? '✓ (20 checks)' : '✗'));
console.log('  guard … ' + (unitGuardOk ? '✓ (15 checks)' : '✗'));
console.log('  kb    … ' + (unitKbOk ? '✓ (8 checks)' : '✗'));
console.log('  e2e   … ' + (e2eOk ? '✓ (26 checks)' : '✗'));
console.log('  e2esc … ' + (e2eSecOk ? '✓ (13 checks)' : '✗'));
console.log('═'.repeat(56));
if (failed) {
  console.log('❌ failing sections: ' + sections.filter((s) => !s.ok).map((s) => s.name).join(', '));
  process.exitCode = 1;
} else {
  console.log('✅ Jinx Harness v2.6.0 — all ' + sections.length + ' test layers green');
}

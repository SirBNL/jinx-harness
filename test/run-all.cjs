#!/usr/bin/env node
// Offline test runner. Every failed child reports its signal, error and output.
'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const sections = [];
let failed = 0;

const version = require('../package.json').version;
console.log(`🧪 Jinx Harness v${version} — Node ${process.version}\n`);

function run(name, args, env = {}) {
  console.log('\n── ' + name + ' ' + '─'.repeat(40));
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT, timeout: name.startsWith('e2e') ? 360000 : 180000,
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, env: { ...process.env, ...env }
  });
  const ok = result.status === 0 && !result.signal && !result.error;
  sections.push({ name, ok });
  if (!ok) {
    failed++;
    console.error(result.error?.message || result.signal || 'Exit code ' + result.status);
    console.error(result.stdout || '', result.stderr || '');
  } else {
    const out = (result.stdout || '').split('\n').filter(line => !line.includes('[portable] migration'));
    console.log(out.join('\n').trimEnd());
  }
}

const files = ['app.js', 'check.js', 'gateway.cjs', 'mcp-bridge.cjs', 'mcp-oauth.cjs',
  'setup-server.cjs', 'fetch-shim.cjs', 'portable/config.cjs', 'portable/runtime.mjs', 'scripts/build.mjs',
  'dist/portable.cjs', ...fs.readdirSync(path.join(ROOT, 'test')).filter(f => /\.[cm]?js$/.test(f)).map(f => 'test/' + f)];
let staticOk = true;
for (const f of files) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) { console.log('  ✗ missing: ' + f); staticOk = false; continue; }
  const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8' });
  if (r.status !== 0) { console.log('  ✗ syntax error: ' + f + '\n' + (r.stderr || '').slice(0, 300)); staticOk = false; }
}
// bundle must carry the MCP hook v2 + the v2.1 engine patches
const bundleFile = path.join(ROOT, 'dist', 'portable.cjs');
const bundle = fs.existsSync(bundleFile) ? fs.readFileSync(bundleFile, 'utf8') : '';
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
if (!['0008_task_claims.sql', '0009_telegram_delivery.sql', 'runDueTasks', 'handleRemind', 'handleTaskCallback'].every(s => bundle.includes(s))) {
  console.log('  ✗ dist/portable.cjs is missing scheduler support. Run npm run build.');
  staticOk = false;
}
if (!['0010_studio.sql', '0011_project_runs.sql', 'startProjectWorker', 'studioCommand'].every(s => bundle.includes(s))) {
  console.log('  ✗ dist/portable.cjs is missing project or workspace support. Run npm run build.');
  staticOk = false;
}
if (!bundle.includes(`RUNTIME_VERSION = "${version}"`) || require('../package-lock.json').packages[''].version !== version) {
  console.log('  ✗ Package, lockfile and bundled runtime versions must match.');
  staticOk = false;
}
sections.push({ name: 'static: syntax + bundle wiring', ok: staticOk, out: '' });
if (!staticOk) failed++;
console.log((staticOk ? ' ✓' : ' ✗') + ' static: syntax (' + files.length + ' files) + bundle v' + version + ' wiring');

run('bundle matches source', ['scripts/build.mjs', '--check']);
run('portable self-tests', ['dist/portable.cjs'], {
  JINX_PATCH_TEST: '1', JINX_TEST_SQLJS: 'sql.js', JINX_MCP_OFF: '1'
});
for (const name of [
  'unit-bridge', 'unit-v21', 'unit-sec', 'unit-tokens-compact', 'unit-v23-arch',
  'unit-v24-autonomous', 'unit-v25-skills-coding', 'unit-agent-guard', 'unit-knowledge'
]) run(name, ['test/' + name + '.cjs']);
run('shared hosting', ['test/unit-shared.mjs']);
for (const name of ['runtime', 'unit-scheduler', 'telegram-delivery', 'studio', 'project-runs']) {
  run(name, ['--test', 'test/' + name + '.mjs']);
}
run('e2e', ['test/e2e.cjs']);
run('e2e-sec', ['test/e2e-sec.cjs']);

console.log('\n' + '═'.repeat(56));
for (const section of sections) console.log((section.ok ? ' ✓ ' : ' ✗ ') + section.name);
if (failed) {
  console.error('❌ failing sections: ' + sections.filter(s => !s.ok).map(s => s.name).join(', '));
  process.exitCode = 1;
} else {
  console.log(`✅ Jinx Harness v${version} — all ${sections.length} test layers green`);
}

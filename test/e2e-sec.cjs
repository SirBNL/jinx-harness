#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
//  Jinx Harness v2.1.1 — SECURITY END-TO-END test (the incident regression)
//
//  Boots the REAL agent (patched dist/portable.cjs via app.js) against local
//  mocks (Telegram + LLM) and replays the reported incident:
//
//    S1  the channel owner adds the bot as channel admin   → ownership
//        registered (📢 notification + activation DM)
//    S2  the owner asks the bot to post to THEIR channel    → ALLOWED
//    S3  THE INCIDENT: the bot admin (who does NOT own the
//        channel) orders a post into it                    → DENIED
//    S4  the owner is demoted in the channel                → their access
//        is revoked LIVE (no more posting)
//    S5  a second channel admin re-adds the bot (takeover
//        probe); they are denied, the original owner keeps
//        posting                                             → no silent
//        re-owning, owner still in control
//
//  Usage: node test/e2e-sec.cjs          (needs no network, no real tokens)
// ═══════════════════════════════════════════════════════════════════════════
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.join(__dirname, '..');
const results = [];
let failed = 0;
function T(name, ok, detail) {
  results.push([ok ? '✓' : '✗', name, detail ? String(detail).slice(0, 240) : '']);
  if (!ok) failed++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fullText = (m) => String((m && m.text) || '') + '\n' + String((m && m.rich) || '');
const allOut = (d) => [...((d && d.sendMessage) || []), ...((d && d.sendRichMessage) || []), ...((d && d.editMessageText) || [])];

function startMock(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'test', file)], { stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    child.stdout.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try { const j = JSON.parse(line); if (j.port) resolve({ child, port: j.port, file }); } catch { console.error('  [' + file + ']', line.slice(0, 200)); }
      }
    });
    child.stderr.on('data', (c) => console.error('  [' + file + ':err]', String(c).trim().slice(0, 200)));
    child.on('exit', (code) => reject(new Error(file + ' exited early: ' + code)));
    setTimeout(() => reject(new Error(file + ' did not report a port in 15s')), 15_000);
  });
}
function ctrl(mock, obj) {
  // Exit commands close stdout without sending a JSON reply.
  if (obj.op === 'exit') return new Promise(resolve => {
    if (mock.child.exitCode !== null || mock.child.signalCode !== null) return resolve();
    const timer = setTimeout(() => mock.child.kill(), 2000);
    mock.child.once('exit', () => { clearTimeout(timer); resolve(); });
    mock.child.stdin.end(JSON.stringify(obj) + '\n');
  });
  return new Promise((resolve) => {
    let buf = '';
    const h = (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (l.trim()) {
          mock.child.stdout.removeListener('data', h);
          try { resolve(JSON.parse(l.trim())); } catch { resolve(null); }
          return;
        }
      }
    };
    mock.child.stdout.on('data', h);
    mock.child.stdin.write(JSON.stringify(obj) + '\n');
    setTimeout(() => { mock.child.stdout.removeListener('data', h); resolve(null); }, 10_000).unref?.();
  });
}
async function waitTraffic(mock, pred, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let dump = null;
  while (Date.now() < deadline) {
    dump = await ctrl(mock, { op: 'dump' });
    if (!dump) break;
    if (pred(dump)) return dump;
    await sleep(500);
  }
  return dump;
}
let upd = 920000;
const nextUpd = () => ++upd;
function msgUpdate(userId, text) {
  return {
    update_id: nextUpd(),
    message: {
      message_id: upd, date: Math.floor(Date.now() / 1000),
      from: { id: userId, is_bot: false, first_name: 'U' + userId, language_code: 'fa' },
      chat: { id: userId, type: 'private', first_name: 'U' + userId },
      text,
    },
  };
}
function cbUpdate(userId, data) {
  return {
    update_id: nextUpd(),
    callback_query: {
      id: 'cb' + upd,
      from: { id: userId, is_bot: false, first_name: 'U' + userId },
      message: { message_id: 900 + (upd % 50), chat: { id: userId, type: 'private', first_name: 'U' + userId } },
      data,
    },
  };
}
function myChatMemberUpdate(adderId) {
  return {
    update_id: nextUpd(),
    my_chat_member: {
      date: Math.floor(Date.now() / 1000),
      from: { id: adderId, is_bot: false, first_name: 'U' + adderId, language_code: 'fa' },
      chat: { id: -100222, type: 'channel', title: 'jgujugjg', username: 'fifiufifi' },
      old_chat_member: { user: { id: 7001, is_bot: true }, status: 'left' },
      new_chat_member: { user: { id: 7001, is_bot: true }, status: 'administrator' },
    },
  };
}

(async () => {
  console.log('\n🔒 Jinx v2.1.1 — security E2E (channel-ownership, the incident regression)\n' + '─'.repeat(52));

  // 1. fresh fixture
  const FIX = fs.mkdtempSync(path.join(os.tmpdir(), 'jx-sec-'));
  fs.cpSync(ROOT, FIX, { recursive: true, filter: (src) => !/[/\\](node_modules|\.git|portable[/\\](?:data|\.env.*|mcp\.json))$/.test(src) });
  try { fs.rmSync(path.join(FIX, 'portable', 'data'), { recursive: true, force: true }); } catch { /* ok */ }
  fs.mkdirSync(path.join(FIX, 'portable', 'data'), { recursive: true });
  T('fixture: repo copied', fs.existsSync(path.join(FIX, 'dist', 'portable.cjs')));

  // 2. mocks
  const tg = await startMock('mock-telegram-sec.cjs');
  const llm = await startMock('mock-llm-sec.cjs');
  T('mocks: telegram/llm up', true, 'tg=' + tg.port + ' llm=' + llm.port);

  // 3. fixture .env — mode FULL (approval UX is covered by the other E2E),
  //    tiny live-auth TTL so demotions are picked up immediately
  fs.writeFileSync(path.join(FIX, 'portable', '.env'), [
    'BOT_TOKEN=7001:sec-e2e-mock-token',
    'ADMIN_ID=70001',
    'WEBHOOK_SECRET=sec-e2e-secret',
    'JINX_BASE_URL=http://127.0.0.1:' + llm.port + '/v1',
    'JINX_API_KEY=sec-key',
    'JINX_MODEL=sec-e2e-model',
    'TELEGRAM_API_BASE=http://127.0.0.1:' + tg.port,
    'JINX_DEFAULT_MODE=full',
    'JINX_LIVE_AUTH_TTL_MS=200',
    'TIMEZONE=Asia/Tehran',
    'DEFAULT_LANG=fa',
    'PORTABLE_PORT=46201',
    'JINX_BRAND_NAME=Jinx Harness',
    'JINX_ALIAS=jinx-harness',
    '',
  ].join('\n'));

  // 4. boot the real agent
  const bootLog = [];
  const agent = spawn(process.execPath, [path.join(FIX, 'app.js')], {
    cwd: FIX,
    env: { PATH: process.env.PATH, HOME: FIX, JINX_FORCE_FETCH_SHIM: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  agent.stdout.on('data', (c) => { bootLog.push(String(c)); });
  agent.stderr.on('data', (c) => { bootLog.push('ERR ' + String(c)); });
  const bootDeadline = Date.now() + 40_000;
  let sawPoll = false;
  while (Date.now() < bootDeadline && !sawPoll) {
    await sleep(300);
    sawPoll = /long-polling started/.test(bootLog.join(''));
  }
  T('boot: agent started + long-polling', sawPoll, sawPoll ? '' : bootLog.join('').replace(/\u001b\[[0-9;]*m/g, '').slice(-400));
  if (!sawPoll) { for (const m of [tg, llm]) { try { m.child.kill(); } catch {} } process.exit(1); }

  const channelPosts = (d) => allOut(d).filter((m) => Number(m.chat_id) === -100222 && !/ادمین کانال/.test(fullText(m)));

  // ══ S1: the channel owner adds the bot as channel admin ════════════════
  await ctrl(tg, { op: 'queue', update: myChatMemberUpdate(70002) });
  let d = await waitTraffic(tg, (x) => allOut(x).some((m) => Number(m.chat_id) === 70001 && /ادمین کانال/.test(fullText(m))), 30_000);
  T('S1: admin got the "added to channel" notification', !!d && allOut(d).some((m) => Number(m.chat_id) === 70001 && /ادمین کانال/.test(fullText(m))), 'check getUpdates routing of my_chat_member');
  const adderDm = d && allOut(d).some((m) => Number(m.chat_id) === 70002 && /شدم/.test(fullText(m)));
  T('S1: adder got the activation DM', !!adderDm, '');

  // ══ S2: the owner asks the bot to post to THEIR channel ════════════════
  // (non-admin users go through onboarding: first message is parked, the
  // mode picker unlocks it — drive that flow like a real user)
  await ctrl(tg, { op: 'queue', update: msgUpdate(70002, 'post hello to chat -100222') });
  await sleep(1500);
  await ctrl(tg, { op: 'queue', update: cbUpdate(70002, 'x:mode:full') });
  // The channel post and the owner's final reply arrive in separate API calls.
  const ownerReply = (x) => allOut(x).find((m) =>
    Number(m.chat_id) === 70002 && /SENT_OK|DENIED/.test(fullText(m)));
  d = await waitTraffic(tg, (x) => channelPosts(x).length >= 1 && ownerReply(x), 45_000);
  const s2ok = !!(d && channelPosts(d).length >= 1);
  T('S2: channel owner can post to their own channel', s2ok, s2ok ? '' : JSON.stringify(allOut(d || {}).map((m) => [m.chat_id, fullText(m).slice(0, 60)])).slice(0, 260));
  const ownerFinal = d && ownerReply(d);
  T('S2: owner got the tool-driven final answer', !!ownerFinal && /SENT_OK/.test(fullText(ownerFinal)), ownerFinal ? fullText(ownerFinal).slice(0, 80) : 'no final answer to the owner');

  // ══ S3 — THE INCIDENT: the bot admin does NOT own the channel ════════
  const before = channelPosts(d || { sendMessage: [] }).length;
  await ctrl(tg, { op: 'queue', update: msgUpdate(70001, 'post adminhi to chat -100222') });
  d = await waitTraffic(tg, (x) => allOut(x).some((m) => Number(m.chat_id) === 70001 && /DENIED/.test(fullText(m))), 45_000);
  const adminFinal = d && allOut(d).filter((m) => Number(m.chat_id) === 70001 && /DENIED/.test(fullText(m))).pop();
  T('S3 incident: bot admin got a DENIED final answer', !!adminFinal, adminFinal ? '' : 'no DENIED answer to the admin');
  const s3posts = channelPosts(d || { sendMessage: [] }).length;
  T('S3 incident: NOTHING was posted to the channel', s3posts === before, 'channel posts: ' + s3posts + ' (expected ' + before + ')');

  // ══ S4: the owner is demoted — live re-verification revokes access ════
  await ctrl(tg, { op: 'roles', set: { '-100222:70002': 'member' } });
  await sleep(500); // live-auth TTL is 200ms in this fixture
  await ctrl(tg, { op: 'queue', update: msgUpdate(70002, 'post hello2 to chat -100222') });
  d = await waitTraffic(tg, (x) => {
    const f = allOut(x).filter((m) => Number(m.chat_id) === 70002 && /DENIED/.test(fullText(m)));
    return f.length && channelPosts(x).length === before;
  }, 45_000);
  const s4posts = channelPosts(d || { sendMessage: [] }).length;
  T('S4: demoted owner can no longer post (live recheck)', s4posts === before, 'channel posts: ' + s4posts + ' (expected ' + before + ')');
  await ctrl(tg, { op: 'roles', set: { '-100222:70002': 'creator' } });

  // ══ S5: takeover probe — a second channel admin re-adds the bot ════════
  await ctrl(tg, { op: 'queue', update: myChatMemberUpdate(70003) });
  await sleep(1500);
  // the second admin goes through onboarding, then tries to post
  await ctrl(tg, { op: 'queue', update: msgUpdate(70003, 'post takeover to chat -100222') });
  await sleep(1500);
  await ctrl(tg, { op: 'queue', update: cbUpdate(70003, 'x:mode:full') });
  d = await waitTraffic(tg, (x) => {
    const fin = allOut(x).filter((m) => Number(m.chat_id) === 70003 && /SENT_OK|DENIED/.test(fullText(m)));
    return fin.length > 0;
  }, 45_000);
  const secondAdminFinal = d && allOut(d).filter((m) => Number(m.chat_id) === 70003 && /SENT_OK|DENIED/.test(fullText(m))).pop();
  T('S5: second channel admin (not the owner) got DENIED', !!secondAdminFinal && /DENIED/.test(fullText(secondAdminFinal)), secondAdminFinal ? fullText(secondAdminFinal).slice(0, 80) : 'no final answer to the second admin');
  const s5posts = channelPosts(d || { sendMessage: [] }).length;
  T('S5: takeover probe did not post anything', s5posts === before, 'channel posts: ' + s5posts + ' (expected ' + before + ')');

  // the original owner still works — ownership was never silently re-owned
  await ctrl(tg, { op: 'queue', update: msgUpdate(70002, 'post stillmine to chat -100222') });
  d = await waitTraffic(tg, (x) => channelPosts(x).length >= before + 1, 45_000);
  const s5bposts = channelPosts(d || { sendMessage: [] }).length;
  T('S5: original owner still posts (ownership intact)', s5bposts >= before + 1, 'channel posts: ' + s5bposts + ' (expected ≥ ' + (before + 1) + ')');

  // ══ wrap-up ════════════════════════════════════════════════════════════
  const ld = await ctrl(llm, { op: 'dump' }).catch(() => null);
  console.log('─'.repeat(52));
  for (const [s, name, dd] of results) console.log(` ${s} ${name}${dd ? '  →  ' + dd : ''}`);
  console.log('─'.repeat(52));
  console.log('── llm requests —');
  for (const r of (ld && ld.requests) || []) console.log('   tools=' + (r.hasTools ? 'y' : 'n') + ' user="' + String(r.lastUser || '').slice(0, 70) + '"');
  if (failed) {
    console.log('❌ ' + failed + ' security E2E assertion(s) failed');
    console.log('── last full traffic (' + allOut(d || {}).length + ' msgs) —');
    for (const m of allOut(d || {})) console.log('   [' + m.chat_id + '] ' + fullText(m).replace(/\s+/g, ' ').slice(0, 110));
  } else {
    console.log('✅ SECURITY E2E passed — ' + results.length + ' assertions');
  }
  for (const m of [llm, tg]) { try { await ctrl(m, { op: 'exit' }); } catch { /* */ } }
  try { agent.kill('SIGTERM'); } catch { /* */ }
  setTimeout(() => { try { agent.kill('SIGKILL'); } catch { /* */ } process.exit(failed ? 1 : 0); }, 800);
})().catch(async (e) => {
  console.error('SECURITY E2E CRASH', e);
  process.exit(1);
});

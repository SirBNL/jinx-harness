#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
//  Jinx Harness v2.1.1 — security unit tests (channel-ownership ACL)
//
//  Extracts the v2.1.1 security functions verbatim from the patched
//  dist/portable.cjs (same technique as unit-v21 section A) and drives them
//  against an in-memory DB + scripted Telegram roles:
//
//    A. recordOwnership — live-verified adder only; never silently re-owned
//    B. canTarget      — the incident: bot admin ≠ bypass for channels
//    C. ensureManageable — need-based gates + live re-verification
//
//  Usage: node test/unit-sec.cjs      (fully offline)
// ═══════════════════════════════════════════════════════════════════════════
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const results = [];
let failed = 0;
function T(name, ok, detail) {
  results.push([ok ? '✓' : '✗', name, detail ? String(detail).slice(0, 300) : '']);
  if (!ok) failed++;
}
function eq(a, b, name) { T(name, a === b, JSON.stringify(a) + ' vs ' + JSON.stringify(b)); }

// ── extract the patched functions verbatim from the bundle ───────────────
const bundle = fs.readFileSync(path.join(ROOT, 'dist', 'portable.cjs'), 'utf8');
function grab(re, label) {
  const m = bundle.match(re);
  T('extract: ' + label, !!m, m ? '' : 'not found in the patched bundle — was patch_sec.py run?');
  return m ? m[0] : null;
}
const fn = (name) => new RegExp('async function ' + name + '\\(([^)]*)\\) \\{[\\s\\S]*?\\n\\}');
const fnAt2 = (name) => new RegExp('([ \\t]*)async function ' + name + '\\(([^)]*)\\) \\{[\\s\\S]*?\\n\\1\\}');

const srcUserAuthorityOver = grab(fn('userAuthorityOver'), 'userAuthorityOver');
const srcLive = "var liveAuthCache = new Map();\n" + grab(fn('liveAuthorityStillValid'), 'liveAuthorityStillValid');
const srcBotMembership = grab(fn('botMembershipIn'), 'botMembershipIn');
const srcEnsure = grab(fn('ensureManageable'), 'ensureManageable');
const srcCanTarget = grab(fn('canTarget'), 'canTarget');
const srcChatRegistered = grab(fnAt2('chatRegistered'), 'chatRegistered (JinxSec)');
const srcChatAuthority = grab(fnAt2('chatAuthority'), 'chatAuthority (JinxSec)');
const srcRecordOwnership = grab(fnAt2('recordOwnership'), 'recordOwnership (JinxSec)');
const srcRightFlag = grab(/RIGHT_FLAG = \{[\s\S]*?\};/, 'RIGHT_FLAG');
// the incident fix must actually be in the bundle
T('bundle: admin god-bypass removed from canTarget', /const groupish = known\.type === "channel"/.test(srcCanTarget || ''), 'groupish check missing');
T('bundle: live re-verification wired', /liveAuthorityStillValid/.test(srcEnsure || ''), 'live check missing in ensureManageable');
T('bundle: ownership never silently re-owned', /sec_channel_owner_unchanged/.test(srcRecordOwnership || ''), 'no-overwrite guard missing');

// ── in-memory D1-ish stub (only the SQL shapes these functions use) ───────
function makeDb(seed = {}) {
  const chatAuth = new Map();   // chat_id -> { chat_id, owner_id, title, source, created_at }
  const chatGrants = new Map(); // "chat:user" -> { chat_id, user_id, level }
  const chats = new Map(seed.chats || []);
  for (const [cid, o] of Object.entries(seed.chat_auth || {})) chatAuth.set(Number(cid), { chat_id: Number(cid), ...o });
  for (const [k, g] of Object.entries(seed.chat_grants || {})) chatGrants.set(k, g);
  const db = {
    __chatAuth: chatAuth,
    prepare(sql) {
      const q = sql.replace(/\s+/g, ' ').trim();
      return {
        bind(...args) {
          const first = async () => {
            if (/^SELECT owner_id FROM chat_auth WHERE chat_id = \?$/.test(q) ||
                /^SELECT chat_id FROM chat_auth WHERE chat_id = \?$/.test(q)) return chatAuth.get(Number(args[0]));
            if (/^SELECT level FROM chat_grants WHERE chat_id = \? AND user_id = \?$/.test(q)) return chatGrants.get(args[0] + ':' + args[1]);
            if (/^SELECT chat_id, type FROM chats WHERE chat_id = \?$/.test(q)) return chats.get(Number(args[0]));
            throw new Error('unit-sec stub: unhandled first() SQL: ' + q.slice(0, 90));
          };
          const run = async () => {
            if (/^UPDATE chat_auth SET title = \? WHERE chat_id = \?$/.test(q)) {
              const row = chatAuth.get(Number(args[1]));
              if (row) row.title = args[0];
              return { changes: row ? 1 : 0 };
            }
            if (/^INSERT INTO chat_auth .*ON CONFLICT\(chat_id\) DO UPDATE SET owner_id = excluded\.owner_id, title = excluded\.title$/.test(q)) {
              const cid = Number(args[0]);
              const prev = chatAuth.get(cid) || { chat_id: cid };
              chatAuth.set(cid, { ...prev, owner_id: Number(args[1]), title: args[2], source: 'my_chat_member' });
              return { changes: 1 };
            }
            if (/^INSERT INTO chat_auth .*ON CONFLICT\(chat_id\) DO UPDATE SET title = excluded\.title$/.test(q)) {
              const cid = Number(args[0]);
              const prev = chatAuth.get(cid);
              if (!prev) chatAuth.set(cid, { chat_id: cid, owner_id: Number(args[1]), title: args[2], source: 'my_chat_member' });
              else prev.title = args[2];
              return { changes: 1 };
            }
            throw new Error('unit-sec stub: unhandled run() SQL: ' + q.slice(0, 90));
          };
          return { first, run, all: async () => ({ results: [] }), catch() {} };
        }
      };
    }
  };
  return db;
}

// ── eval the extracted code with stubs for its outer dependencies ─────────
const build = new Function('globalThis', `
  "use strict";
  const ts = () => Math.floor(Date.now() / 1000);
  const logEvent = async (env, e) => { (env.__events = env.__events || []).push(e); };
  const botIdentity = async () => ({ id: 7001, username: "jinx_sec_bot" });
  const getChatMember = async (env, chatId, userId) => {
    const r = (globalThis.__TEST_TG_ROLES__ || {})[chatId + ":" + userId];
    if (r === undefined) return { status: "left" };
    if (typeof r === "string") return { status: r };
    return { ...r };
  };
  const getAdminId = async (env) => env.__admin_id ?? null;
  let RIGHT_FLAG;
  ${srcRightFlag || ''}
  ${srcUserAuthorityOver || ''}
  ${srcLive || ''}
  ${srcBotMembership || ''}
  ${srcEnsure || ''}
  ${srcCanTarget || ''}
  const JinxSec = {
    chatRegistered: ${srcChatRegistered || 'async () => {}'},
    chatAuthority: ${srcChatAuthority || 'async () => {}'},
    recordOwnership: ${srcRecordOwnership || 'async () => {}'}
  };
  return { JinxSec, canTarget, ensureManageable, userAuthorityOver, liveAuthorityStillValid };
`);

// fresh copies of the (module-level) liveAuthCache per build
function freshModule() {
  globalThis.__TEST_TG_ROLES__ = { ...ROLES };
  const m = build(globalThis);
  return m;
}

// ── fixtures ──────────────────────────────────────────────────────────
const ADMIN = 70001, OWNER = 70002, ADDER2 = 70003, STRANGER = 70009, BOT = 7001;
const CH = -100222, GRP = -100333, PRIV = 888, UNREG = -100999, UNKNOWN = -100555;
// the bot's membership per chat (full member payload, admin rights)
const BOTMEMBER = { status: 'administrator', is_anonymous: false, can_post_messages: true, can_edit_messages: true, can_delete_messages: true, can_pin_messages: true, can_change_info: true, can_invite_users: true, can_promote_members: false, can_restrict_members: false, can_manage_video_calls: false };
const ROLES = {
  // bot membership
  [CH + ':' + BOT]: BOTMEMBER,
  [GRP + ':' + BOT]: BOTMEMBER,
  [UNREG + ':' + BOT]: BOTMEMBER,
  // people
  [CH + ':' + OWNER]: 'creator',
  [CH + ':' + ADDER2]: 'administrator',
  [CH + ':' + ADMIN]: 'member',
  [CH + ':' + STRANGER]: 'administrator',
  [UNREG + ':' + STRANGER]: 'administrator',
};

(async () => {
  console.log('\n🛡️  Jinx v2.1.1 — security unit tests (channel-ownership ACL)\n' + '─'.repeat(52));

  // ── A. recordOwnership ─────────────────────────────────────────────────
  {
    const { JinxSec } = freshModule();
    const env = { DB: makeDb(), __events: [] };
    // A1: live-verified creator on a fresh channel becomes the registered owner
    await JinxSec.recordOwnership(env, CH, { type: 'channel', title: 'jgujugjg' }, { id: OWNER, is_bot: false }, 'creator');
    eq(await JinxSec.chatAuthority(env, CH, OWNER), 'owner', 'A1: verified creator → registered owner');

    // A2: a different live admin re-adding the bot must NOT steal the channel
    await JinxSec.recordOwnership(env, CH, { type: 'channel', title: 'jgujugjg' }, { id: ADDER2, is_bot: false }, 'administrator');
    eq(await JinxSec.chatAuthority(env, CH, OWNER), 'owner', 'A2: original owner still registered');
    eq(await JinxSec.chatAuthority(env, CH, ADDER2), null, 'A2: second admin did NOT inherit ownership');
    T('A2: takeover attempt logged', env.__events.some((e) => e.type === 'sec_channel_owner_unchanged'), JSON.stringify(env.__events.map((e) => e.type)));

    // A3: an unverified adder (plain member) registers nothing
    const env3 = { DB: makeDb(), __events: [] };
    await JinxSec.recordOwnership(env3, CH, { type: 'channel', title: 'x' }, { id: STRANGER, is_bot: false }, 'member');
    eq(await JinxSec.chatRegistered(env3, CH), false, 'A3: unverified adder → chat stays unregistered');
    await JinxSec.recordOwnership(env3, CH, { type: 'channel', title: 'x' }, { id: STRANGER, is_bot: false }, null);
    eq(await JinxSec.chatRegistered(env3, CH), false, 'A3: unverified (null role) adder → still unregistered');

    // A4: the same owner re-adding keeps ownership and refreshes the title
    await JinxSec.recordOwnership(env, CH, { type: 'channel', title: 'renamed' }, { id: OWNER, is_bot: false }, 'creator');
    eq(await JinxSec.chatAuthority(env, CH, OWNER), 'owner', 'A4: same-owner re-add keeps ownership');

    // A5: a placeholder row (owner_id 0, e.g. from /grant) can be claimed by a verified adder
    const env5 = { DB: makeDb({ chat_auth: { [CH]: { owner_id: 0, title: 'old' } } }) };
    await JinxSec.recordOwnership(env5, CH, { type: 'channel', title: 't' }, { id: OWNER, is_bot: false }, 'administrator');
    eq(await JinxSec.chatAuthority(env5, CH, OWNER), 'owner', 'A5: placeholder owner_id 0 is upgradeable');

    // A6: a bot adder or missing from never takes ownership
    const env6 = { DB: makeDb(), __events: [] };
    await JinxSec.recordOwnership(env6, CH, { type: 'channel', title: 'x' }, { id: 999, is_bot: true }, 'creator');
    await JinxSec.recordOwnership(env6, CH, { type: 'channel', title: 'x' }, null, 'creator');
    eq(await JinxSec.chatRegistered(env6, CH), false, 'A6: bot/absent adders register nothing');
    // non-channel chats are ignored
    await JinxSec.recordOwnership(env6, GRP, { type: 'group', title: 'g' }, { id: OWNER, is_bot: false }, 'creator');
    eq(await JinxSec.chatRegistered(env6, GRP), false, 'A6: groups are never ownership-registered');
  }

  // ── B. canTarget — the incident ────────────────────────────────────────
  {
    const { canTarget } = freshModule();
    const baseSeed = {
      chats: [[CH, { chat_id: CH, type: 'channel' }], [GRP, { chat_id: GRP, type: 'supergroup' }], [PRIV, { chat_id: PRIV, type: 'private' }], [UNREG, { chat_id: UNREG, type: 'channel' }]],
      chat_auth: { [CH]: { owner_id: OWNER } },
    };
    const mk = (dbExtra = {}, envExtra = {}) => ({ DB: makeDb({ ...baseSeed, ...dbExtra }), __admin_id: ADMIN, ...envExtra });
    const ctx = (env, user, chatId) => ({ env, user: { id: user }, chat: { id: chatId }, admin: user === ADMIN && env.__admin_id === ADMIN });

    // B1 — THE INCIDENT: the bot admin directing a post into someone else's channel
    eq(await canTarget(ctx(mk(), ADMIN, ADMIN), CH), false, 'B1 incident: bot admin → channel owned by someone else = DENIED');
    // B2 — operator opt-back-in restores the old behavior
    eq(await canTarget(ctx(mk({}, { JINX_ADMIN_ALL_CHATS: '1' }), ADMIN, ADMIN), CH), true, 'B2: JINX_ADMIN_ALL_CHATS=1 → admin override works');
    // B3 — the admin keeps access to private chats (operator support path)
    eq(await canTarget(ctx(mk(), ADMIN, ADMIN), PRIV), true, 'B3: admin → private chat stays allowed');
    // B4 — the registered live owner keeps access
    eq(await canTarget(ctx(mk(), OWNER, OWNER), CH), true, 'B4: live channel owner allowed');
    // B5 — a demoted owner loses access immediately (live re-verification)
    const demoted = mk();
    const { canTarget: ct5 } = freshModule(); // fresh module → empty live cache
    globalThis.__TEST_TG_ROLES__[CH + ':' + OWNER] = 'member';
    eq(await ct5(ctx(demoted, OWNER, OWNER), CH), false, 'B5: demoted owner denied (live recheck)');
    globalThis.__TEST_TG_ROLES__[CH + ':' + OWNER] = 'creator';
    // B6 — a stranger with no ACL on a registered channel is blocked
    eq(await canTarget(ctx(mk(), STRANGER, STRANGER), CH), false, 'B6: stranger on registered channel denied');
    // B7 — an unregistered channel still lets its LIVE administrator through
    eq(await canTarget(ctx(mk(), STRANGER, STRANGER), UNREG), true, 'B7: live admin of unregistered channel allowed');
    // B8 — an unregistered channel still blocks non-admins
    globalThis.__TEST_TG_ROLES__[UNREG + ':' + 70005] = 'member';
    const { canTarget: ct8 } = freshModule();
    eq(await ct8(ctx(mk(), 70005, 70005), UNREG), false, 'B8: non-admin on unregistered channel denied');
    // B9 — unknown chats are always blocked
    eq(await canTarget(ctx(mk(), ADMIN, ADMIN), UNKNOWN), false, 'B9: unknown chat denied (even admin)');
    // B10 — grant levels flow through live checks
    const granted = mk({ chat_grants: { [CH + ':' + STRANGER]: { chat_id: CH, user_id: STRANGER, level: 'poster' } } });
    eq(await canTarget(ctx(granted, STRANGER, STRANGER), CH), true, 'B10: grant-poster allowed (live admin)');
    const { canTarget: ct10b } = freshModule(); // fresh live cache
    globalThis.__TEST_TG_ROLES__[CH + ':' + STRANGER] = 'member';
    eq(await ct10b(ctx(granted, STRANGER, STRANGER), CH), false, 'B10: grant-poster demoted → denied');
  }

  // ── C. ensureManageable ────────────────────────────────────────────────
  {
    const { ensureManageable, JinxSec } = freshModule();
    const seed = {
      chats: [[CH, { chat_id: CH, type: 'channel' }], [GRP, { chat_id: GRP, type: 'supergroup' }]],
      chat_auth: { [CH]: { owner_id: OWNER } },
    };
    const mk = (extra = {}) => ({ DB: makeDb(seed), __admin_id: ADMIN, ...extra });

    const r1 = await ensureManageable(mk(), CH, OWNER, false, 'post');
    T('C1: live owner + bot admin → post ok', r1.ok === true, JSON.stringify(r1).slice(0, 140));
    const r2 = await ensureManageable(mk(), CH, OWNER, false, 'pin');
    T('C2: owner + live bot with pin right → pin ok', r2.ok === true, JSON.stringify(r2).slice(0, 140));
    const { ensureManageable: em3 } = freshModule(); // fresh live cache
    globalThis.__TEST_TG_ROLES__[CH + ':' + OWNER] = 'member';
    const r3 = await em3(mk(), CH, OWNER, false, 'post');
    T('C3: registered owner demoted → live check denies', r3.ok === false && /Live check failed/.test(r3.error || ''), (r3.error || '').slice(0, 120));
    globalThis.__TEST_TG_ROLES__[CH + ':' + OWNER] = 'creator';

    const grantSeed = { chats: seed.chats, chat_auth: { [CH]: { owner_id: OWNER } }, chat_grants: { [CH + ':' + STRANGER]: { chat_id: CH, user_id: STRANGER, level: 'poster' } } };
    const g4 = await ensureManageable({ DB: makeDb(grantSeed) }, CH, STRANGER, false, 'post');
    T('C4: grant-poster posting ok', g4.ok === true, JSON.stringify(g4).slice(0, 140));
    const g5 = await ensureManageable({ DB: makeDb(grantSeed) }, CH, STRANGER, false, 'delete');
    T('C5: grant-poster managing denied', g5.ok === false && /Backend access list/.test(g5.error || ''), (g5.error || '').slice(0, 120));

    const r6 = await ensureManageable(mk(), CH, ADMIN, true, 'post');
    T('C6 incident: admin managing a channel they do NOT own → denied', r6.ok === false, JSON.stringify(r6).slice(0, 140));
    const r7 = await ensureManageable(mk({ JINX_ADMIN_ALL_CHATS: '1' }), CH, ADMIN, true, 'post');
    T('C7: explicit operator override works', r7.ok === true && r7.user_status === 'owner-override', JSON.stringify(r7).slice(0, 140));

    const r8 = await ensureManageable({ DB: makeDb({ chats: seed.chats }) }, UNREG, STRANGER, false, 'post');
    T('C8: live admin of an unregistered channel ok', r8.ok === true && r8.user_status === 'administrator', JSON.stringify(r8).slice(0, 140));
    const r9 = await ensureManageable({ DB: makeDb({ chats: seed.chats }) }, UNREG, 70005, false, 'post');
    T('C9: non-admin on an unregistered channel gets the ownership error', r9.ok === false && /not a creator\/administrator/.test(r9.error || ''), (r9.error || '').slice(0, 120));
    const r9b = await ensureManageable({ DB: makeDb({ chats: seed.chats, chat_auth: { [CH]: { owner_id: OWNER } } }) }, CH, 70005, false, 'post');
    T('C9b: stranger on a registered channel gets the ACL error', r9b.ok === false && /Backend access list/.test(r9b.error || ''), (r9b.error || '').slice(0, 120));

    // the recorded events during section C are irrelevant — sanity only
    T('C10: JinxSec.chatAuthority export intact', typeof JinxSec.chatAuthority === 'function', '');
  }

  // ── summary ────────────────────────────────────────────────────────────
  console.log('─'.repeat(52));
  for (const [s, name, d] of results) console.log(` ${s} ${name}${d ? '  →  ' + d : ''}`);
  console.log('─'.repeat(52));
  if (failed) {
    console.log(`❌ ${failed} security unit test(s) failed`);
    process.exit(1);
  }
  console.log(`✅ ${results.length} security unit tests passed`);
})().catch((e) => { console.error('UNIT-SEC CRASH', e); process.exit(1); });
